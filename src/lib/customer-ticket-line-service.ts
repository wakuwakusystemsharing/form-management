/**
 * 回数券の LINE 連携（第 2 弾）— サーバー専用（保存先・通信に依存。クライアントから import しない）
 *
 * - 「回数券確認」の返信（Webhook から呼ぶ。reply = 通数を使わない）
 * - 「回数券を使う」のあとのお知らせ・期限前のお知らせ（push = 通数を使う。店舗ごとの設定が ON のときだけ）
 * - **例外を投げない / 失敗しても元の操作の結果は変えない**（お知らせは、できたら送るもの）
 * - local 環境は LINE と通信しない（テストでは push を差し替える）
 */
import { after } from 'next/server';
import { getAppEnvironment } from '@/lib/env';
import { pushLineMessages, type LinePushResult } from '@/lib/line-push';
import { recordChatSystemEventsSafe } from '@/lib/chat-service';
import { jstToday } from '@/lib/reservation-calendar';
import type { CustomerTicket } from '@/lib/customer-tickets';
import {
  buildTicketExpiryMessage,
  buildTicketListMessage,
  buildTicketUsedMessage,
  isTicketExpiryNoticeDue,
  ticketEventText,
  validateTicketNotifySettings,
  type TicketNotifySettings,
} from '@/lib/customer-ticket-line';
import {
  claimTicketExpiryNotice,
  findStoreCustomerIdsByLine,
  getStoreLineCustomers,
  getTicketNotifySettings,
  getTicketStore,
  listStoresWithExpiryNotice,
  listTicketPlans,
  listTickets,
  saveTicketNotifySettings,
} from '@/lib/customer-ticket-repository';

type Push = (accessToken: string, to: string, messages: Array<Record<string, unknown>>) => Promise<LinePushResult>;

/** local は送らない（push を渡したとき = テストだけ送る） */
function resolvePush(push?: Push): Push | null {
  if (push) return push;
  return getAppEnvironment() === 'local' ? null : pushLineMessages;
}

/**
 * 「回数券確認」への返信。
 * 回数券を使っていない店舗（種類が 1 つも無い）では null = Webhook は何も返さず、ほかの応答（キーワード自動応答など）に任せる
 */
export async function buildTicketListReply(storeId: string, storeName: string | null | undefined, lineUserId: string, now: Date = new Date()): Promise<Array<Record<string, unknown>> | null> {
  const plans = await listTicketPlans(storeId);
  if (plans.length === 0) return null;
  const today = jstToday(now);
  const customerIds = await findStoreCustomerIdsByLine(storeId, lineUserId);
  const tickets: CustomerTicket[] = [];
  for (const customerId of customerIds) tickets.push(...(await listTickets(storeId, { customerId, openOnly: true })));
  return [buildTicketListMessage(storeName, tickets, today)];
}

export type TicketNoticeResult = 'sent' | 'off' | 'no_line' | 'no_token' | 'local' | 'failed';

/** 「回数券を使う」のあとのお知らせを送る（設定が ON・お客様が LINE と連携しているときだけ） */
export async function sendTicketUsedNotice(storeId: string, ticket: CustomerTicket, opts: { push?: Push; now?: Date } = {}): Promise<TicketNoticeResult> {
  try {
    const settings = await getTicketNotifySettings(storeId);
    if (!settings.notify_use) return 'off';
    const push = resolvePush(opts.push);
    if (!push) return 'local';
    const customer = (await getStoreLineCustomers(storeId, [ticket.customer_id])).get(ticket.customer_id);
    if (!customer?.line_user_id || customer.blocked) return 'no_line';
    const store = await getTicketStore(storeId);
    if (!store?.line_channel_access_token) return 'no_token';
    const result = await push(store.line_channel_access_token, customer.line_user_id, [buildTicketUsedMessage(store.name, ticket)]);
    if (!result.ok) return 'failed';
    const at = opts.now ?? new Date();
    await recordChatSystemEventsSafe(storeId, [{ line_user_id: customer.line_user_id, kind: 'ticket', text: ticketEventText('used'), source_key: `ticket:used:${ticket.id}:${ticket.used_count}:${at.getTime()}`, at }]);
    return 'sent';
  } catch (e) {
    console.error('[customer-ticket] 利用のお知らせエラー:', e);
    return 'failed';
  }
}

/** レスポンスを返したあとに、利用のお知らせを送る（API のルートから呼ぶ） */
export function scheduleTicketUsedNotice(storeId: string, ticket: CustomerTicket): void {
  const run = async () => {
    await sendTicketUsedNotice(storeId, ticket);
  };
  try {
    after(run);
  } catch {
    void run();
  }
}

export interface TicketExpiryRunSummary {
  /** 見た券の数 */
  checked: number;
  sent: number;
  failed: number;
  /** LINE と連携していない・ブロックされているお客様の券 */
  skipped: number;
  /** 時間切れで次の回に回した店舗があるか */
  deferred: boolean;
}

/**
 * 期限前のお知らせの見回り（1 日 1 回）。
 * 期限前のお知らせが ON の店舗の、使える券のうち、期限まで N 日以内でまだ知らせていないものに送る。
 * **先に「知らせた」と記録してから送る**（見回りが重なっても二重に送らない。送れなかった券には、送り直さない = 通数を無駄にしない）
 */
export async function runTicketExpiryNotices(opts: { storeId?: string | null; now?: Date; deadlineMs?: number; push?: Push } = {}): Promise<TicketExpiryRunSummary> {
  const now = opts.now ?? new Date();
  const today = jstToday(now);
  const summary: TicketExpiryRunSummary = { checked: 0, sent: 0, failed: 0, skipped: 0, deferred: false };
  const push = resolvePush(opts.push);
  if (!push) return summary;
  const storeIds = opts.storeId ? [opts.storeId] : await listStoresWithExpiryNotice();
  for (const storeId of storeIds) {
    if (opts.deadlineMs && Date.now() > opts.deadlineMs) {
      summary.deferred = true;
      break;
    }
    try {
      const settings = await getTicketNotifySettings(storeId);
      if (!settings.notify_expiry) continue;
      const tickets = (await listTickets(storeId, { openOnly: true })).filter((t) => isTicketExpiryNoticeDue(t, settings, today));
      if (tickets.length === 0) continue;
      const store = await getTicketStore(storeId);
      if (!store?.line_channel_access_token) continue;
      const customers = await getStoreLineCustomers(storeId, tickets.map((t) => t.customer_id));
      for (const ticket of tickets) {
        if (opts.deadlineMs && Date.now() > opts.deadlineMs) {
          summary.deferred = true;
          break;
        }
        summary.checked++;
        const customer = customers.get(ticket.customer_id);
        if (!customer?.line_user_id || customer.blocked) {
          summary.skipped++;
          continue;
        }
        if (!(await claimTicketExpiryNotice(ticket))) continue;
        const result = await push(store.line_channel_access_token, customer.line_user_id, [buildTicketExpiryMessage(store.name, ticket, today)]);
        if (result.ok) {
          summary.sent++;
          await recordChatSystemEventsSafe(storeId, [{ line_user_id: customer.line_user_id, kind: 'ticket', text: ticketEventText('expiry'), source_key: `ticket:expiry:${ticket.id}:${ticket.expires_on}`, at: now }]);
        } else {
          summary.failed++;
        }
      }
    } catch (e) {
      console.error('[customer-ticket] 期限のお知らせエラー:', storeId, e);
    }
  }
  return summary;
}

export async function loadTicketNotifySettings(storeId: string): Promise<TicketNotifySettings> {
  return getTicketNotifySettings(storeId);
}

export async function updateTicketNotifySettings(storeId: string, raw: unknown): Promise<{ ok: true; data: TicketNotifySettings } | { ok: false; status: number; error: string }> {
  const v = validateTicketNotifySettings(raw);
  if (!v.ok) return { ok: false, status: 400, error: v.error };
  const saved = await saveTicketNotifySettings(storeId, v.value);
  if ('error' in saved) return { ok: false, status: 500, error: saved.error };
  return { ok: true, data: v.value };
}
