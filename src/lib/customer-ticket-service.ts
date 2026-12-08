/**
 * 回数券の業務ロジック — サーバー専用（保存先に依存。クライアントから import しない）
 */
import {
  TICKET_ACTIVE_MAX_PER_CUSTOMER,
  TICKET_NOTE_MAX,
  TICKET_PLAN_MAX,
  describeTicketAdjust,
  findReservationUse,
  isYmd,
  sortTickets,
  ticketState,
  ticketUseBlocker,
  validateTicketAdjustInput,
  validateTicketIssueInput,
  validateTicketPlanInput,
  type CustomerTicket,
  type TicketLog,
  type TicketPlan,
} from '@/lib/customer-tickets';
import {
  getStoreCustomer,
  getStoreCustomerNames,
  getTicket,
  getTicketLog,
  getTicketPlan,
  insertTicket,
  insertTicketLog,
  insertTicketPlan,
  listTicketLogs,
  listTicketUseLogs,
  listTicketPlans,
  listTickets,
  markTicketLogUndone,
  unmarkTicketLogUndone,
  updateTicketIfUnchanged,
  updateTicketPlan,
} from '@/lib/customer-ticket-repository';
import { jstToday } from '@/lib/reservation-calendar';
import { computeTicketAnalytics, type TicketAnalytics } from '@/lib/ticket-analytics';

export type TicketResult<T> = { ok: true; data: T } | { ok: false; status: number; error: string };

const fail = (status: number, error: string): { ok: false; status: number; error: string } => ({ ok: false, status, error });
const CONFLICT = 'ほかの操作と重なりました。画面を読み込み直してから、もう一度お試しください';
const note = (v: unknown) => (typeof v === 'string' ? v.trim().slice(0, TICKET_NOTE_MAX) : '');

/** お客様 1 人の券と履歴 */
export interface CustomerTicketsView {
  tickets: CustomerTicket[];
  logs: TicketLog[];
  /** 渡せる種類（停止していないもの） */
  plans: TicketPlan[];
  today: string;
}

/** 店舗の一覧に出す券（お客様の名前つき） */
export interface StoreTicketRow extends CustomerTicket {
  customer_name: string;
}

// ---------------------------------------------------------------------------
// 種類
// ---------------------------------------------------------------------------

export async function createTicketPlan(storeId: string, input: Record<string, unknown> | null): Promise<TicketResult<TicketPlan>> {
  const v = validateTicketPlanInput(input);
  if (!v.ok) return fail(400, v.error);
  const existing = await listTicketPlans(storeId);
  if (existing.length >= TICKET_PLAN_MAX) return fail(400, `回数券の種類は ${TICKET_PLAN_MAX} 個まで作成できます`);
  const created = await insertTicketPlan({ store_id: storeId, ...v.value, active: true });
  if ('error' in created) return fail(500, created.error);
  return { ok: true, data: created.plan };
}

/** 種類を変える（{ active } だけ = 停止 / 再開。それ以外は内容の変更）。渡し済みの券は変わらない */
export async function editTicketPlan(storeId: string, id: string, input: Record<string, unknown> | null): Promise<TicketResult<TicketPlan>> {
  const current = await getTicketPlan(storeId, id);
  if (!current) return fail(404, '回数券の種類が見つかりません');
  const raw = input || {};
  const onlyActive = Object.keys(raw).every((k) => k === 'active');
  if (raw.active !== undefined && typeof raw.active !== 'boolean') return fail(400, '停止 / 再開の値が正しくありません');
  let patch: Partial<TicketPlan> = {};
  if (!onlyActive) {
    // 形（回数型 / 期間型）は作ったあとに変えられない
    const v = validateTicketPlanInput({ ...raw, kind: current.kind });
    if (!v.ok) return fail(400, v.error);
    patch = { ...v.value };
  }
  if (typeof raw.active === 'boolean') patch.active = raw.active;
  let updated: TicketPlan | null;
  try {
    updated = await updateTicketPlan(storeId, id, patch);
  } catch (e) {
    return fail(500, e instanceof Error && e.message ? e.message : '回数券の種類の保存に失敗しました');
  }
  if (!updated) return fail(404, '回数券の種類が見つかりません');
  return { ok: true, data: updated };
}

// ---------------------------------------------------------------------------
// 一覧
// ---------------------------------------------------------------------------

export async function getCustomerTickets(storeId: string, customerId: string, now: Date = new Date()): Promise<TicketResult<CustomerTicketsView>> {
  const customer = await getStoreCustomer(storeId, customerId);
  if (!customer) return fail(404, '顧客が見つかりません');
  const today = jstToday(now);
  const [tickets, logs, plans] = await Promise.all([listTickets(storeId, { customerId }), listTicketLogs(storeId, { customerId }), listTicketPlans(storeId)]);
  return { ok: true, data: { tickets: sortTickets(tickets, today), logs, plans: plans.filter((p) => p.active), today } };
}

/** 店舗の種類と、終了していない券（お客様の名前つき。顧客が削除された券は出さない） */
export async function getStoreTicketOverview(storeId: string, now: Date = new Date()): Promise<{ plans: TicketPlan[]; tickets: StoreTicketRow[]; today: string; max_plans: number }> {
  const today = jstToday(now);
  const [plans, tickets] = await Promise.all([listTicketPlans(storeId), listTickets(storeId, { openOnly: true })]);
  const names = await getStoreCustomerNames(storeId, tickets.map((t) => t.customer_id));
  const rows = sortTickets(tickets, today)
    .filter((t) => names.has(t.customer_id))
    .map((t) => ({ ...t, customer_name: names.get(t.customer_id) || '' }));
  return { plans, tickets: rows, today, max_plans: TICKET_PLAN_MAX };
}

/** 回数券の分析（src/lib/ticket-analytics.ts。期間 = 渡した日・使った日） */
export async function getTicketAnalytics(storeId: string, opts: { dateFrom?: string | null; dateTo?: string | null } = {}, now: Date = new Date()): Promise<TicketAnalytics> {
  const [plans, tickets, logs] = await Promise.all([listTicketPlans(storeId), listTickets(storeId), listTicketUseLogs(storeId)]);
  return computeTicketAnalytics({ plans, tickets, logs, dateFrom: opts.dateFrom, dateTo: opts.dateTo, today: jstToday(now) });
}

// ---------------------------------------------------------------------------
// 渡す・使う・取り消す・手直し・終了
// ---------------------------------------------------------------------------

export async function issueTicket(storeId: string, input: Record<string, unknown> | null, byName: string, now: Date = new Date()): Promise<TicketResult<CustomerTicket>> {
  const raw = input || {};
  const customerId = typeof raw.customer_id === 'string' ? raw.customer_id : '';
  const customer = await getStoreCustomer(storeId, customerId);
  if (!customer) return fail(404, '顧客が見つかりません');
  const plan = await getTicketPlan(storeId, typeof raw.plan_id === 'string' ? raw.plan_id : '');
  if (!plan) return fail(400, '回数券の種類を選んでください');
  if (!plan.active) return fail(400, 'この回数券の種類は停止中です');
  const today = jstToday(now);
  const v = validateTicketIssueInput(raw, plan, today);
  if (!v.ok) return fail(400, v.error);
  const owned = await listTickets(storeId, { customerId, openOnly: true });
  if (owned.filter((t) => ticketState(t, today) === 'active').length >= TICKET_ACTIVE_MAX_PER_CUSTOMER) {
    return fail(400, `使える回数券は、1 人 ${TICKET_ACTIVE_MAX_PER_CUSTOMER} 枚までです`);
  }
  const created = await insertTicket(
    {
      store_id: storeId,
      customer_id: customerId,
      plan_id: plan.id,
      name: plan.name,
      kind: plan.kind,
      total_count: plan.kind === 'count' ? plan.count : null,
      used_count: 0,
      price: v.value.price,
      purchased_on: v.value.purchased_on,
      expires_on: v.value.expires_on,
      note: v.value.note,
      status: 'active',
      closed_reason: '',
      closed_at: null,
    },
    now
  );
  if ('error' in created) return fail(500, created.error);
  await insertTicketLog({ store_id: storeId, ticket_id: created.ticket.id, customer_id: customerId, action: 'issue', reservation_id: null, used_on: null, note: v.value.note, by_name: byName }, now);
  return { ok: true, data: created.ticket };
}

/** 1 回使う（回数型は残りが 1 減る。期間型は使った日を残す） */
export async function consumeTicket(storeId: string, ticketId: string, input: Record<string, unknown> | null, byName: string, now: Date = new Date()): Promise<TicketResult<CustomerTicket>> {
  const raw = input || {};
  const ticket = await getTicket(storeId, ticketId);
  if (!ticket) return fail(404, '回数券が見つかりません');
  const today = jstToday(now);
  const blocker = ticketUseBlocker(ticket, today);
  if (blocker) return fail(409, blocker);
  const usedOn = raw.used_on === undefined || raw.used_on === null || raw.used_on === '' ? today : raw.used_on;
  if (!isYmd(usedOn)) return fail(400, '使った日を正しく入力してください');
  const reservationId = typeof raw.reservation_id === 'string' && raw.reservation_id ? raw.reservation_id.slice(0, 100) : null;
  if (reservationId) {
    const logs = await listTicketLogs(storeId, { ticketId });
    if (findReservationUse(logs, reservationId, ticketId)) return fail(409, 'この予約では、すでにこの回数券を使っています');
  }
  const updated = await updateTicketIfUnchanged(ticket, { used_count: ticket.used_count + 1 }, now);
  if (!updated) return fail(409, CONFLICT);
  await insertTicketLog({ store_id: storeId, ticket_id: ticketId, customer_id: ticket.customer_id, action: 'use', reservation_id: reservationId, used_on: usedOn, note: note(raw.note), by_name: byName }, now);
  return { ok: true, data: updated };
}

/** 「使う」を取り消す（その記録に取り消しの印を付けて、回数を 1 戻す。終了した券でも戻せる） */
export async function undoTicketUse(storeId: string, ticketId: string, input: Record<string, unknown> | null, byName: string, now: Date = new Date()): Promise<TicketResult<CustomerTicket>> {
  const logId = typeof input?.log_id === 'string' ? input.log_id : '';
  const ticket = await getTicket(storeId, ticketId);
  if (!ticket) return fail(404, '回数券が見つかりません');
  const log = await getTicketLog(storeId, logId);
  if (!log || log.ticket_id !== ticketId || log.action !== 'use') return fail(404, '取り消す記録が見つかりません');
  if (log.undone_at) return fail(409, 'この記録は、すでに取り消されています');
  if (ticket.used_count < 1) return fail(409, CONFLICT);
  // 先に記録へ印を付ける（2 回押しても 1 回しか戻らない）
  if (!(await markTicketLogUndone(storeId, logId, now))) return fail(409, 'この記録は、すでに取り消されています');
  const updated = await updateTicketIfUnchanged(ticket, { used_count: ticket.used_count - 1 }, now);
  if (!updated) {
    await unmarkTicketLogUndone(storeId, logId);
    return fail(409, CONFLICT);
  }
  await insertTicketLog({ store_id: storeId, ticket_id: ticketId, customer_id: ticket.customer_id, action: 'undo', reservation_id: log.reservation_id, used_on: log.used_on, note: note(input?.note), by_name: byName }, now);
  return { ok: true, data: updated };
}

/** 手直し（残り回数・期限） */
export async function adjustTicket(storeId: string, ticketId: string, input: Record<string, unknown> | null, byName: string, now: Date = new Date()): Promise<TicketResult<CustomerTicket>> {
  const ticket = await getTicket(storeId, ticketId);
  if (!ticket) return fail(404, '回数券が見つかりません');
  if (ticket.status === 'closed') return fail(409, '終了した回数券は変えられません（先に終了を取り消してください）');
  const v = validateTicketAdjustInput(ticket, input);
  if (!v.ok) return fail(400, v.error);
  const updated = await updateTicketIfUnchanged(ticket, v.value, now);
  if (!updated) return fail(409, CONFLICT);
  const reason = note(input?.note);
  const change = describeTicketAdjust(ticket, v.value, jstToday(now));
  await insertTicketLog({ store_id: storeId, ticket_id: ticketId, customer_id: ticket.customer_id, action: 'adjust', reservation_id: null, used_on: null, note: reason ? `${change}（${reason}）`.slice(0, TICKET_NOTE_MAX * 2) : change, by_name: byName }, now);
  return { ok: true, data: updated };
}

/** 終了にする（途中解約など。理由は必須。返金の計算はしない） */
export async function closeTicket(storeId: string, ticketId: string, input: Record<string, unknown> | null, byName: string, now: Date = new Date()): Promise<TicketResult<CustomerTicket>> {
  const ticket = await getTicket(storeId, ticketId);
  if (!ticket) return fail(404, '回数券が見つかりません');
  if (ticket.status === 'closed') return fail(409, 'この回数券は、すでに終了しています');
  const reason = note(input?.reason);
  if (!reason) return fail(400, '終了にする理由を入力してください');
  const updated = await updateTicketIfUnchanged(ticket, { status: 'closed', closed_reason: reason, closed_at: now.toISOString() }, now);
  if (!updated) return fail(409, CONFLICT);
  await insertTicketLog({ store_id: storeId, ticket_id: ticketId, customer_id: ticket.customer_id, action: 'close', reservation_id: null, used_on: null, note: reason, by_name: byName }, now);
  return { ok: true, data: updated };
}

/** 終了を取り消す（まちがえて終了にしたとき） */
export async function reopenTicket(storeId: string, ticketId: string, byName: string, now: Date = new Date()): Promise<TicketResult<CustomerTicket>> {
  const ticket = await getTicket(storeId, ticketId);
  if (!ticket) return fail(404, '回数券が見つかりません');
  if (ticket.status !== 'closed') return fail(409, 'この回数券は終了していません');
  const updated = await updateTicketIfUnchanged(ticket, { status: 'active', closed_reason: '', closed_at: null }, now);
  if (!updated) return fail(409, CONFLICT);
  await insertTicketLog({ store_id: storeId, ticket_id: ticketId, customer_id: ticket.customer_id, action: 'reopen', reservation_id: null, used_on: null, note: '', by_name: byName }, now);
  return { ok: true, data: updated };
}

export type TicketAction = 'use' | 'undo' | 'adjust' | 'close' | 'reopen';

export async function applyTicketAction(storeId: string, ticketId: string, body: Record<string, unknown> | null, byName: string, now: Date = new Date()): Promise<TicketResult<CustomerTicket>> {
  switch (body?.action) {
    case 'use':
      return consumeTicket(storeId, ticketId, body, byName, now);
    case 'undo':
      return undoTicketUse(storeId, ticketId, body, byName, now);
    case 'adjust':
      return adjustTicket(storeId, ticketId, body, byName, now);
    case 'close':
      return closeTicket(storeId, ticketId, body, byName, now);
    case 'reopen':
      return reopenTicket(storeId, ticketId, byName, now);
    default:
      return fail(400, '操作の種類が正しくありません');
  }
}
