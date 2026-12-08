/**
 * 予約フォームで回数券を使う（回数券の第 3 弾）— サーバー専用（保存先に依存。クライアントから import しない）
 *
 * - 予約した時点で 1 回減らし、キャンセルで自動的に戻す。復元でもう一度減らす
 * - **予約の保存・キャンセル・変更の結果は変えない**（回数券の処理に失敗しても、予約は成功のまま。食い違いは「食い違いの確認」に出す）
 * - どの券を使ったかは予約の customer_info.ticket_use（src/lib/ticket-booking.ts の ReservationTicketUse）
 */
import { getAppEnvironment } from '@/lib/env';
import { createAdminClient } from '@/lib/supabase';
import { jstToday } from '@/lib/reservation-calendar';
import { findReservationUse, ticketState, type CustomerTicket } from '@/lib/customer-tickets';
import {
  DEFAULT_TICKET_PLAN_RULE,
  TICKET_MISMATCH_TEXT,
  isTicketBookingActive,
  isTicketEligibleForMenus,
  readReservationTicketUse,
  ticketBookingBlocker,
  ticketSalesExclude,
  toBookingTicket,
  type BookingTicket,
  type ReservationTicketUse,
  type TicketMismatch,
  type TicketPlanRule,
} from '@/lib/ticket-booking';
import {
  findStoreCustomerIdsByLine,
  getReservationForTicket,
  getStoreCustomerNames,
  getTicket,
  getTicketPlan,
  listActiveReservationUseLogs,
  listReservationsForTickets,
  listTicketLogs,
  listTicketPlans,
  listTickets,
  listUpcomingTicketReservations,
  saveReservationTicketUse,
} from '@/lib/customer-ticket-repository';
import { consumeTicket, undoTicketUse } from '@/lib/customer-ticket-service';
import { scheduleTicketUsedNotice } from '@/lib/customer-ticket-line-service';
import { loadForm, loadLocalFormConfig } from '@/lib/reservation-change-service';

/** 履歴の「操作した人」に入れる名前（お客様の予約で自動的に動いたもの） */
export const TICKET_BOOKING_BY_NAME = '予約フォーム（自動）';

async function planRuleOf(storeId: string, ticket: Pick<CustomerTicket, 'plan_id'>): Promise<TicketPlanRule> {
  if (!ticket.plan_id) return { ...DEFAULT_TICKET_PLAN_RULE };
  try {
    const plan = await getTicketPlan(storeId, ticket.plan_id);
    return plan ? { menu_names: plan.menu_names, count_sales: plan.count_sales } : { ...DEFAULT_TICKET_PLAN_RULE };
  } catch {
    return { ...DEFAULT_TICKET_PLAN_RULE };
  }
}

/** その店舗のフォームの設定（無ければ null） */
export async function loadTicketFormConfig(storeId: string, formId: string | null | undefined): Promise<unknown | null> {
  if (!formId) return null;
  try {
    if (getAppEnvironment() === 'local') return loadLocalFormConfig(formId);
    const adminClient = createAdminClient();
    if (!adminClient) return null;
    return (await loadForm(adminClient, storeId, formId))?.config ?? null;
  } catch {
    return null;
  }
}

/**
 * 予約フォームに出す、お客様の使える券（本人確認 = LINE ユーザー ID。フォームが「回数券を使う」を ON にしているときだけ）。
 * 返すのは 名前・残り・期限・使えるメニュー だけ（金額・店舗のメモは返さない）
 */
export async function listBookingTickets(storeId: string, formId: string, lineUserId: string, now: Date = new Date()): Promise<BookingTicket[]> {
  if (!storeId || !formId || !lineUserId) return [];
  if (!isTicketBookingActive(await loadTicketFormConfig(storeId, formId))) return [];
  const today = jstToday(now);
  const customerIds = await findStoreCustomerIdsByLine(storeId, lineUserId);
  if (customerIds.length === 0) return [];
  const plans = new Map((await listTicketPlans(storeId)).map((p) => [p.id, p]));
  const out: BookingTicket[] = [];
  for (const customerId of customerIds) {
    for (const ticket of await listTickets(storeId, { customerId, openOnly: true })) {
      if (ticketState(ticket, today) !== 'active') continue;
      const plan = ticket.plan_id ? plans.get(ticket.plan_id) : null;
      out.push(toBookingTicket(ticket, plan ? { menu_names: plan.menu_names, count_sales: plan.count_sales } : DEFAULT_TICKET_PLAN_RULE));
    }
  }
  return out.slice(0, 20);
}

export type PrepareTicketResult = { ok: true; use: ReservationTicketUse } | { ok: false; error: string };

/**
 * 予約を保存する前の確認: その回数券を、この予約に使えるか。
 * 使えるなら、予約に残す記録（customer_info.ticket_use）を返す。回数はまだ減らさない（予約を保存したあとに consumeTicketForReservation）
 */
export async function prepareTicketForBooking(args: {
  storeId: string;
  formConfig: unknown;
  ticketId: unknown;
  lineUserId: string | null | undefined;
  reservationDate: string;
  selectedMenus: unknown;
  now?: Date;
}): Promise<PrepareTicketResult> {
  const unavailable = { ok: false as const, error: '選んだ回数券を使えませんでした。「回数券を使わない」を選ぶか、時間をおいてもう一度お試しください。' };
  try {
    if (typeof args.ticketId !== 'string' || !args.ticketId || !args.lineUserId) return unavailable;
    if (!isTicketBookingActive(args.formConfig)) return { ok: false, error: 'このフォームでは、回数券を使ったご予約を受け付けていません。' };
    const ticket = await getTicket(args.storeId, args.ticketId);
    if (!ticket) return unavailable;
    const customerIds = await findStoreCustomerIdsByLine(args.storeId, args.lineUserId);
    if (!customerIds.includes(ticket.customer_id)) return unavailable;
    const rule = await planRuleOf(args.storeId, ticket);
    const blocker = ticketBookingBlocker(ticket, rule, { today: jstToday(args.now ?? new Date()), reservationDate: args.reservationDate, selectedMenus: args.selectedMenus });
    if (blocker) return { ok: false, error: blocker };
    return { ok: true, use: { ticket_id: ticket.id, name: ticket.name, status: 'used', sales_exclude: ticketSalesExclude(rule, args.selectedMenus) } };
  } catch (e) {
    console.error('[ticket-booking] 予約前の確認エラー:', e);
    return unavailable;
  }
}

/**
 * 予約を保存したあと: 回数を 1 回減らす（履歴に予約の ID を残す）。
 * 減らせなかったときは、予約の記録を failed にする（予約は成功のまま。予約詳細に出して、店舗が手で減らす）。
 * 渡した reservation の customer_info / updated_at は、書き換えたときに入れ直す
 */
export async function consumeTicketForReservation(storeId: string, reservation: any, opts: { now?: Date; notify?: boolean } = {}): Promise<'used' | 'failed' | 'none'> {
  const use = readReservationTicketUse(reservation?.customer_info);
  if (!use || use.status !== 'used' || !reservation?.id) return 'none';
  try {
    const result = await consumeTicket(storeId, use.ticket_id, { reservation_id: reservation.id, used_on: reservation.reservation_date, note: 'ご予約で使用' }, TICKET_BOOKING_BY_NAME, opts.now);
    if (result.ok) {
      if (opts.notify !== false) scheduleTicketUsedNotice(storeId, result.data);
      return 'used';
    }
    console.warn('[ticket-booking] 回数を減らせませんでした:', reservation.id, result.error);
  } catch (e) {
    console.error('[ticket-booking] 回数を減らす処理のエラー:', e);
  }
  await writeTicketUse(storeId, reservation, { ...use, status: 'failed', sales_exclude: 0 });
  return 'failed';
}

async function writeTicketUse(storeId: string, reservation: any, use: ReservationTicketUse): Promise<void> {
  const saved = await saveReservationTicketUse(storeId, reservation.id, { ...use });
  if (!saved) return;
  reservation.customer_info = saved.customer_info;
  if (saved.updated_at) reservation.updated_at = saved.updated_at;
}

/** その予約で使った回数を戻す（取り消していない「使った」の記録があるときだけ。戻せたら true） */
export async function returnTicketForReservation(storeId: string, reservationId: string, ticketId: string, note: string, now?: Date): Promise<boolean> {
  try {
    const log = findReservationUse(await listTicketLogs(storeId, { ticketId }), reservationId, ticketId);
    if (!log) return true; // 戻すものが無い（もう戻っている）
    const result = await undoTicketUse(storeId, ticketId, { log_id: log.id, note }, TICKET_BOOKING_BY_NAME, now);
    if (!result.ok) console.warn('[ticket-booking] 回数を戻せませんでした:', reservationId, result.error);
    return result.ok;
  } catch (e) {
    console.error('[ticket-booking] 回数を戻す処理のエラー:', e);
    return false;
  }
}

/**
 * 予約のキャンセル・復元・メニューの変更に、回数券を合わせる（管理画面の変更・LINE のキャンセルの、保存のあとに呼ぶ）。
 * - キャンセルした → 回数を戻す（記録は returned）
 * - キャンセルを取り消した → もう一度減らす（使えなければ failed）
 * - メニューを変えた → 使えるメニューでなくなったら回数を戻す。使えるままなら、売上から引く額を計算し直す
 * 渡した reservation の customer_info / updated_at は、書き換えたときに入れ直す（このあとの来店履歴の金額に使う）。例外を投げない
 */
export async function syncReservationTicket(reservation: any, change: { previousStatus?: string | null; menusChanged?: boolean; now?: Date }): Promise<void> {
  try {
    const use = readReservationTicketUse(reservation?.customer_info);
    if (!use || !reservation?.id || !reservation?.store_id) return;
    const storeId = String(reservation.store_id);
    const cancelled = reservation.status === 'cancelled';
    const wasCancelled = change.previousStatus === 'cancelled';

    if (cancelled) {
      if (use.status !== 'used') return;
      await returnTicketForReservation(storeId, reservation.id, use.ticket_id, '予約のキャンセルで戻しました', change.now);
      await writeTicketUse(storeId, reservation, { ...use, status: 'returned' });
      return;
    }

    if (wasCancelled && use.status === 'returned') {
      const ticket = await getTicket(storeId, use.ticket_id);
      const rule = ticket ? await planRuleOf(storeId, ticket) : DEFAULT_TICKET_PLAN_RULE;
      const blocker = ticket ? ticketBookingBlocker(ticket, rule, { today: jstToday(change.now ?? new Date()), reservationDate: String(reservation.reservation_date), selectedMenus: reservation.selected_menus }) : 'not found';
      if (blocker) {
        await writeTicketUse(storeId, reservation, { ...use, status: 'failed', sales_exclude: 0 });
        return;
      }
      await writeTicketUse(storeId, reservation, { ...use, status: 'used', sales_exclude: ticketSalesExclude(rule, reservation.selected_menus) });
      await consumeTicketForReservation(storeId, reservation, { now: change.now, notify: false });
      return;
    }

    if (change.menusChanged && use.status === 'used') {
      const next = await ticketUseAfterMenuChange(storeId, reservation, reservation.selected_menus);
      if (!next) return;
      if (next.status === 'returned') await returnTicketForReservation(storeId, reservation.id, use.ticket_id, 'メニューの変更で戻しました', change.now);
      if (next.status !== use.status || next.sales_exclude !== use.sales_exclude) await writeTicketUse(storeId, reservation, next);
    }
  } catch (e) {
    console.error('[ticket-booking] 予約の変更に合わせる処理のエラー:', e);
  }
}

/**
 * メニューを変えたあとの記録（回数券を使っていない予約は null）。
 * 使えるメニューでなくなったら returned（呼ぶ側が、予約を保存したあとに returnTicketForReservation で回数を戻す）
 */
export async function ticketUseAfterMenuChange(storeId: string, reservation: any, newMenus: unknown): Promise<ReservationTicketUse | null> {
  const use = readReservationTicketUse(reservation?.customer_info);
  if (!use || use.status !== 'used') return null;
  const ticket = await getTicket(storeId, use.ticket_id);
  const rule = ticket ? await planRuleOf(storeId, ticket) : DEFAULT_TICKET_PLAN_RULE;
  if (!isTicketEligibleForMenus(rule.menu_names, newMenus)) return { ...use, status: 'returned', sales_exclude: 0 };
  return { ...use, sales_exclude: ticketSalesExclude(rule, newMenus) };
}

/** お客様が予約の日を変えるとき: 回数券の期限より後の日には変えられない（変えられるなら null） */
export async function ticketDateChangeBlocker(storeId: string, reservation: any, newDate: string): Promise<string | null> {
  try {
    const use = readReservationTicketUse(reservation?.customer_info);
    if (!use || use.status !== 'used') return null;
    const ticket = await getTicket(storeId, use.ticket_id);
    if (ticket?.expires_on && newDate > ticket.expires_on) {
      return `このご予約は回数券「${ticket.name}」を使っているため、回数券の期限より後の日には変更できません。お手数ですが、店舗へご連絡ください。`;
    }
    return null;
  } catch {
    return null;
  }
}

/**
 * 食い違いの確認: 回数券の記録と予約が合っていないものを探す。
 * - 回数を使ったまま: キャンセルした予約 / 見つからない予約 / 回数券を外した予約
 * - 回数が減っていない: 回数券を使う予約（今日から先）
 * - 期限より後の日の予約（今日から先）
 */
export async function findTicketMismatches(storeId: string, now: Date = new Date()): Promise<TicketMismatch[]> {
  const today = jstToday(now);
  const [logs, upcoming] = await Promise.all([listActiveReservationUseLogs(storeId), listUpcomingTicketReservations(storeId, today)]);
  const reservations = await listReservationsForTickets(storeId, logs.map((l) => String(l.reservation_id)));
  for (const r of upcoming) if (!reservations.has(String(r.id))) reservations.set(String(r.id), r);
  const tickets = new Map((await listTickets(storeId)).map((t) => [t.id, t]));

  const found: Array<Omit<TicketMismatch, 'customer_name' | 'text'>> = [];
  const push = (kind: TicketMismatch['kind'], ticketId: string, customerId: string, reservation: any | null, reservationId: string) =>
    found.push({ kind, ticket_id: ticketId, ticket_name: tickets.get(ticketId)?.name ?? '', customer_id: customerId, reservation_id: reservationId, reservation_date: reservation?.reservation_date ? String(reservation.reservation_date) : null });

  const usedKeys = new Set<string>();
  for (const log of logs) {
    const reservationId = String(log.reservation_id);
    usedKeys.add(`${reservationId}:${log.ticket_id}`);
    const reservation = reservations.get(reservationId) ?? null;
    if (!reservation) {
      // 過去の予約が消えただけのものは出さない（使った日が今日から先のものだけ）
      if ((log.used_on ?? '') >= today) push('missing', log.ticket_id, log.customer_id, null, reservationId);
      continue;
    }
    const use = readReservationTicketUse(reservation.customer_info);
    if (reservation.status === 'cancelled') {
      if (String(reservation.reservation_date ?? '') >= today || use) push('cancelled', log.ticket_id, log.customer_id, reservation, reservationId);
      continue;
    }
    if (use && use.ticket_id === log.ticket_id && use.status === 'returned') push('not_returned', log.ticket_id, log.customer_id, reservation, reservationId);
  }
  for (const reservation of upcoming) {
    if (reservation.status === 'cancelled') continue;
    const use = readReservationTicketUse(reservation.customer_info);
    if (!use) continue;
    const ticket = tickets.get(use.ticket_id);
    const customerId = ticket?.customer_id ?? String(reservation.customer_id ?? '');
    if (use.status === 'failed' || (use.status === 'used' && !usedKeys.has(`${reservation.id}:${use.ticket_id}`))) push('not_used', use.ticket_id, customerId, reservation, String(reservation.id));
    else if (use.status === 'used' && ticket?.expires_on && String(reservation.reservation_date) > ticket.expires_on) push('after_expiry', use.ticket_id, customerId, reservation, String(reservation.id));
  }

  const names = await getStoreCustomerNames(storeId, found.map((f) => f.customer_id));
  return found.map((f) => ({ ...f, ticket_name: f.ticket_name || '回数券', customer_name: names.get(f.customer_id) || '', text: TICKET_MISMATCH_TEXT[f.kind] }));
}

export { getReservationForTicket };
