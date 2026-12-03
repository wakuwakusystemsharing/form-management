/**
 * 予約が入った・キャンセルされた・変更されたときの、スタッフへのお知らせ（サーバー側。純粋ロジックは src/lib/reservation-notify.ts）
 *
 * - 設定と送り先は「今日の予約まとめ・月次レポート」と共通（store_digest_settings / store_digest_staff）
 * - 例外を投げない（お知らせに失敗しても、予約・キャンセル・変更の結果は変えない）
 * - LINE は push = 公式 LINE の通数を使う（1 回 × スタッフの人数）
 */
import { after } from 'next/server';
import { getBaseUrl } from '@/lib/env';
import { sendEmail as defaultSendEmail } from '@/lib/email-sender';
import { pushLineMessages } from '@/lib/line-push';
import { getDigestSettingsRow, getDigestStore, listDigestStaff } from '@/lib/store-digest-repository';
import {
  buildCalendarAdminUrl,
  buildReservationNotifyEmail,
  buildReservationNotifyLineText,
  isReservationNotifyQuietTime,
  shouldNotifyReservation,
  type ReservationNotifyContent,
  type ReservationNotifyInfo,
  type ReservationNotifyKind,
} from '@/lib/reservation-notify';

/** 送信の差し替え口（テスト用） */
export interface ReservationNotifySenders {
  sendEmail: (p: { to: string; subject: string; body: string; fromName?: string }) => Promise<{ ok: boolean; error?: string }>;
  pushLine: (token: string, to: string, messages: Array<Record<string, unknown>>) => Promise<{ ok: boolean; status: number; body: string }>;
}
const defaultSenders: ReservationNotifySenders = { sendEmail: defaultSendEmail, pushLine: (token, to, messages) => pushLineMessages(token, to, messages) };

export interface ReservationNotifyInput {
  storeId: string;
  kind: ReservationNotifyKind;
  reservation: ReservationNotifyInfo & { line_user_id?: string | null };
  before?: ReservationNotifyInfo | null;
  origin?: string | null;
  /** 同じ出来事のメールを、ほかの仕組み（Web 予約の店舗通知・キャンセル / 変更の店舗通知）がすでに送っているとき。メールは送らない */
  skipEmail?: boolean;
  /** いまの時刻（テスト用） */
  now?: Date;
}

export interface ReservationNotifyResult {
  email_sent: number;
  line_sent: number;
  failed_count: number;
  skipped?: 'off' | 'no_store';
  /** 夜間のため、LINE を送らなかった */
  quiet?: boolean;
}

async function deliver(storeId: string, content: Omit<ReservationNotifyContent, 'storeName' | 'url'>, opts: { origin?: string | null; skipEmail?: boolean; excludeLineUserId?: string | null; requireEnabled: boolean; now?: Date }, senders: ReservationNotifySenders): Promise<ReservationNotifyResult> {
  const out: ReservationNotifyResult = { email_sent: 0, line_sent: 0, failed_count: 0 };
  const row = await getDigestSettingsRow(storeId);
  const settings = row?.settings;
  if (!settings || (opts.requireEnabled && !shouldNotifyReservation(settings.reservation, content.kind))) return { ...out, skipped: 'off' };
  const store = await getDigestStore(storeId);
  if (!store) return { ...out, skipped: 'no_store' };
  const full: ReservationNotifyContent = { ...content, storeName: store.name, url: buildCalendarAdminUrl(opts.origin || getBaseUrl(), storeId) };

  if (settings.channels.email && !opts.skipEmail) {
    const mail = buildReservationNotifyEmail(full);
    for (const to of settings.emails) {
      const r = await senders.sendEmail({ to, subject: mail.subject, body: mail.body, fromName: store.name }).catch(() => ({ ok: false }));
      if (r.ok) out.email_sent += 1;
      else out.failed_count += 1;
    }
  }
  // 夜間は LINE で知らせない（メールは送る。テスト送信は時間帯を見ない）
  const quiet = opts.requireEnabled && isReservationNotifyQuietTime(settings.reservation, opts.now ?? new Date());
  if (quiet) out.quiet = true;
  if (settings.channels.line && store.line_channel_access_token && !quiet) {
    const text = buildReservationNotifyLineText(full);
    for (const s of await listDigestStaff(storeId)) {
      // 予約した本人がスタッフのときは、その人には送らない
      if (opts.excludeLineUserId && s.line_user_id === opts.excludeLineUserId) continue;
      const r = await senders.pushLine(store.line_channel_access_token, s.line_user_id, [{ type: 'text', text }]).catch(() => ({ ok: false }));
      if (r.ok) out.line_sent += 1;
      else out.failed_count += 1;
    }
  }
  return out;
}

/** その出来事を、設定に従ってスタッフに知らせる。例外を投げない */
export async function notifyReservationEvent(input: ReservationNotifyInput, senders: ReservationNotifySenders = defaultSenders): Promise<ReservationNotifyResult> {
  try {
    return await deliver(
      input.storeId,
      { kind: input.kind, reservation: input.reservation, before: input.before ?? null },
      { origin: input.origin, skipEmail: input.skipEmail, excludeLineUserId: input.reservation.line_user_id || null, requireEnabled: true, now: input.now },
      senders
    );
  } catch (e) {
    console.error('[reservation-notify] お知らせに失敗:', e instanceof Error ? e.message : e);
    return { email_sent: 0, line_sent: 0, failed_count: 0 };
  }
}

/** レスポンスを返したあとに知らせる（予約・キャンセルの応答を遅くしない） */
export function scheduleReservationNotify(input: ReservationNotifyInput): void {
  try {
    after(() => notifyReservationEvent(input).then(() => undefined));
  } catch {
    // after() が使えない所（テストなど）では、その場で流す
    void notifyReservationEvent(input);
  }
}

/** テストのお知らせ（保存済みの送り先へ、見本の内容を送る。ON / OFF は見ない） */
export async function sendReservationNotifyTest(storeId: string, origin: string | null, now: Date = new Date(), senders: ReservationNotifySenders = defaultSenders): Promise<{ ok: true; value: ReservationNotifyResult & { detail: string | null } } | { ok: false; status: number; error: string }> {
  const row = await getDigestSettingsRow(storeId);
  if (!row || (!row.settings.channels.email && !row.settings.channels.line)) return { ok: false, status: 400, error: '送り先（メール / LINE）を選んで、先に「保存」を押してください' };
  const date = new Date(now.getTime() + 9 * 3600 * 1000).toISOString().slice(0, 10);
  const result = await deliver(
    storeId,
    { kind: 'created', reservation: { customer_name: 'テスト', reservation_date: date, reservation_time: '14:00', menu_name: 'テストのメニュー' } },
    { origin, requireEnabled: false },
    senders
  );
  if (result.skipped === 'no_store') return { ok: false, status: 404, error: '店舗が見つかりません' };
  const sent = result.email_sent + result.line_sent;
  return { ok: true, value: { ...result, detail: sent === 0 ? '送れた送り先がありません（LINE のスタッフの登録・メールアドレスを確認してください）' : result.failed_count > 0 ? `${result.failed_count} 件は送れませんでした` : null } };
}
