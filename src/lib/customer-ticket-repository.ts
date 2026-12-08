/**
 * 回数券の保存先 — サーバー専用（fs / Supabase に依存。クライアントから import しない）
 *
 * - local 環境は data/customer_tickets.json（{ plans, tickets, logs }）、それ以外は ticket_plans / customer_tickets / customer_ticket_logs
 * - テーブルは API（service_role）からだけ読み書きする（RLS のポリシーは作らない）
 * - テーブルが未適用の環境では、一覧は空を返し、保存しようとすると理由を返す（既存の機能は止めない）
 */
import fs from 'fs';
import path from 'path';
import { randomUUID } from 'crypto';
import { getAppEnvironment } from '@/lib/env';
import { createAdminClient } from '@/lib/supabase';
import { fetchAllRows } from '@/lib/supabase-fetch-all';
import type { CustomerTicket, TicketLog, TicketPlan } from '@/lib/customer-tickets';
import { TICKET_NOTIFY_DEFAULTS, normalizeTicketNotifySettings, type TicketNotifySettings } from '@/lib/customer-ticket-line';

const PLANS = 'ticket_plans';
const TICKETS = 'customer_tickets';
const LOGS = 'customer_ticket_logs';
const SETTINGS = 'ticket_settings';
const DATA_DIR = path.join(process.cwd(), 'data');
const localFile = () => path.join(DATA_DIR, 'customer_tickets.json');
const isLocal = () => getAppEnvironment() === 'local';

interface LocalData {
  plans: TicketPlan[];
  tickets: CustomerTicket[];
  logs: TicketLog[];
  /** 店舗 ID → お客様へのお知らせの設定 */
  settings?: Record<string, TicketNotifySettings>;
}

function readLocal(): LocalData {
  try {
    if (!fs.existsSync(localFile())) return { plans: [], tickets: [], logs: [] };
    const data = JSON.parse(fs.readFileSync(localFile(), 'utf-8'));
    return {
      plans: Array.isArray(data?.plans) ? data.plans : [],
      tickets: Array.isArray(data?.tickets) ? data.tickets : [],
      logs: Array.isArray(data?.logs) ? data.logs : [],
      settings: data?.settings && typeof data.settings === 'object' ? data.settings : {},
    };
  } catch {
    return { plans: [], tickets: [], logs: [] };
  }
}

function writeLocal(data: LocalData): void {
  if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.writeFileSync(localFile(), JSON.stringify(data, null, 2));
}

function client(): any {
  const c = createAdminClient();
  if (!c) throw new Error('Supabase 接続エラー');
  return c;
}

/** テーブルが無い（マイグレーション未適用）ときのエラーか */
export function isMissingTicketSchema(error: { code?: string; message?: string } | null | undefined): boolean {
  if (!error) return false;
  if (error.code === '42P01' || error.code === '42703' || error.code === 'PGRST205' || error.code === 'PGRST204') return true;
  const msg = (error.message || '').toLowerCase();
  return [PLANS, TICKETS, LOGS, SETTINGS, 'expiry_notified_for'].some((t) => msg.includes(t)) && (msg.includes('does not exist') || msg.includes('could not find') || msg.includes('schema cache'));
}

export const TICKET_SCHEMA_MISSING_MESSAGE = '回数券のデータベース更新（マイグレーション）がまだ適用されていません';

const ymd = (v: unknown): string => (typeof v === 'string' ? v.slice(0, 10) : '');

function toPlan(row: any): TicketPlan {
  return {
    id: String(row.id),
    store_id: String(row.store_id),
    name: String(row.name ?? ''),
    kind: row.kind === 'period' ? 'period' : 'count',
    count: row.count === null || row.count === undefined ? null : Number(row.count),
    price: Number(row.price) || 0,
    valid_months: row.valid_months === null || row.valid_months === undefined ? null : Number(row.valid_months),
    usable_menus: String(row.usable_menus ?? ''),
    menu_names: Array.isArray(row.menu_names) ? row.menu_names.filter((v: unknown) => typeof v === 'string') : [],
    count_sales: row.count_sales !== false,
    active: row.active !== false,
    created_at: String(row.created_at ?? ''),
    updated_at: String(row.updated_at ?? row.created_at ?? ''),
  };
}

function toTicket(row: any): CustomerTicket {
  return {
    id: String(row.id),
    store_id: String(row.store_id),
    customer_id: String(row.customer_id),
    plan_id: row.plan_id ? String(row.plan_id) : null,
    name: String(row.name ?? ''),
    kind: row.kind === 'period' ? 'period' : 'count',
    total_count: row.total_count === null || row.total_count === undefined ? null : Number(row.total_count),
    used_count: Number(row.used_count) || 0,
    price: Number(row.price) || 0,
    purchased_on: ymd(row.purchased_on),
    expires_on: row.expires_on ? ymd(row.expires_on) : null,
    note: String(row.note ?? ''),
    status: row.status === 'closed' ? 'closed' : 'active',
    closed_reason: String(row.closed_reason ?? ''),
    closed_at: row.closed_at ? String(row.closed_at) : null,
    expiry_notified_for: row.expiry_notified_for ? ymd(row.expiry_notified_for) : null,
    created_at: String(row.created_at ?? ''),
    updated_at: String(row.updated_at ?? row.created_at ?? ''),
  };
}

function toLog(row: any): TicketLog {
  return {
    id: String(row.id),
    store_id: String(row.store_id),
    ticket_id: String(row.ticket_id),
    customer_id: String(row.customer_id),
    action: row.action,
    reservation_id: row.reservation_id ? String(row.reservation_id) : null,
    used_on: row.used_on ? ymd(row.used_on) : null,
    note: String(row.note ?? ''),
    by_name: String(row.by_name ?? ''),
    undone_at: row.undone_at ? String(row.undone_at) : null,
    created_at: String(row.created_at ?? ''),
  };
}

// ---------------------------------------------------------------------------
// 種類
// ---------------------------------------------------------------------------

/**
 * 第 3 弾の列（menu_names / count_sales）は、既定の値（空・売上に入れる）のときは送らない
 * = 列が未適用の環境でも、種類の作成・変更が今までどおり動く。外すものが無ければ、渡したものをそのまま返す
 */
function planColumns<T extends object>(row: T): T {
  const r = row as { menu_names?: unknown; count_sales?: unknown };
  const emptyMenus = Array.isArray(r.menu_names) && r.menu_names.length === 0;
  const defaultSales = r.count_sales === true;
  if (!emptyMenus && !defaultSales) return row;
  const out = { ...row } as Record<string, unknown>;
  if (emptyMenus) delete out.menu_names;
  if (defaultSales) delete out.count_sales;
  return out as T;
}

export async function listTicketPlans(storeId: string): Promise<TicketPlan[]> {
  if (isLocal()) return readLocal().plans.filter((p) => p.store_id === storeId).map(toPlan).sort((a, b) => a.created_at.localeCompare(b.created_at));
  const { data, error } = await client().from(PLANS).select('*').eq('store_id', storeId).order('created_at', { ascending: true }).order('id', { ascending: true }).limit(1000);
  if (error) {
    if (isMissingTicketSchema(error)) return [];
    throw new Error(error.message);
  }
  return (data ?? []).map(toPlan);
}

export async function getTicketPlan(storeId: string, id: string): Promise<TicketPlan | null> {
  if (isLocal()) {
    const found = readLocal().plans.find((p) => p.store_id === storeId && p.id === id);
    return found ? toPlan(found) : null;
  }
  const { data, error } = await client().from(PLANS).select('*').eq('store_id', storeId).eq('id', id).maybeSingle();
  if (error) {
    if (isMissingTicketSchema(error) || error.code === '22P02') return null;
    throw new Error(error.message);
  }
  return data ? toPlan(data) : null;
}

export async function insertTicketPlan(input: Omit<TicketPlan, 'id' | 'created_at' | 'updated_at'>, now: Date = new Date()): Promise<{ plan: TicketPlan } | { error: string }> {
  const row: TicketPlan = { ...input, id: randomUUID(), created_at: now.toISOString(), updated_at: now.toISOString() };
  if (isLocal()) {
    const data = readLocal();
    data.plans.push(row);
    writeLocal(data);
    return { plan: row };
  }
  const { data, error } = await client().from(PLANS).insert(planColumns(row)).select('*').single();
  if (error || !data) {
    if (isMissingTicketSchema(error)) return { error: TICKET_SCHEMA_MISSING_MESSAGE };
    console.error('[customer-ticket] 種類の作成エラー:', error?.message);
    return { error: '回数券の種類の作成に失敗しました' };
  }
  return { plan: toPlan(data) };
}

export async function updateTicketPlan(storeId: string, id: string, patch: Partial<Omit<TicketPlan, 'id' | 'store_id' | 'created_at' | 'updated_at'>>, now: Date = new Date()): Promise<TicketPlan | null> {
  const clean = { ...patch, updated_at: now.toISOString() };
  if (isLocal()) {
    const data = readLocal();
    const i = data.plans.findIndex((p) => p.store_id === storeId && p.id === id);
    if (i < 0) return null;
    data.plans[i] = { ...data.plans[i], ...clean };
    writeLocal(data);
    return toPlan(data.plans[i]);
  }
  let { data, error } = await client().from(PLANS).update(clean).eq('store_id', storeId).eq('id', id).select('*').maybeSingle();
  // 第 3 弾の列（menu_names / count_sales）が未適用の環境: 既定の値のままなら、その列を外して保存し直す
  if (error && isMissingTicketSchema(error) && planColumns(clean) !== clean) {
    ({ data, error } = await client().from(PLANS).update(planColumns(clean)).eq('store_id', storeId).eq('id', id).select('*').maybeSingle());
  }
  if (error) {
    if (error.code === '22P02') return null;
    if (isMissingTicketSchema(error)) throw new Error(TICKET_SCHEMA_MISSING_MESSAGE);
    throw new Error(error.message);
  }
  return data ? toPlan(data) : null;
}

// ---------------------------------------------------------------------------
// お客様の券
// ---------------------------------------------------------------------------

/** その店舗の券（customerId を渡すとそのお客様の券だけ。openOnly = 終了していない券だけ） */
export async function listTickets(storeId: string, opts: { customerId?: string; openOnly?: boolean } = {}): Promise<CustomerTicket[]> {
  if (isLocal()) {
    return readLocal().tickets.filter((t) => t.store_id === storeId && (!opts.customerId || t.customer_id === opts.customerId) && (!opts.openOnly || t.status === 'active'));
  }
  const c = client();
  try {
    const rows = await fetchAllRows<any>((from, to) => {
      let q = c.from(TICKETS).select('*').eq('store_id', storeId);
      if (opts.customerId) q = q.eq('customer_id', opts.customerId);
      if (opts.openOnly) q = q.eq('status', 'active');
      return q.order('created_at', { ascending: false }).order('id', { ascending: true }).range(from, to);
    });
    return rows.map(toTicket);
  } catch (e) {
    if (isMissingTicketSchema({ message: e instanceof Error ? e.message : String(e) })) return [];
    throw e;
  }
}

export async function getTicket(storeId: string, id: string): Promise<CustomerTicket | null> {
  if (isLocal()) return readLocal().tickets.find((t) => t.store_id === storeId && t.id === id) ?? null;
  const { data, error } = await client().from(TICKETS).select('*').eq('store_id', storeId).eq('id', id).maybeSingle();
  if (error) {
    if (isMissingTicketSchema(error) || error.code === '22P02') return null;
    throw new Error(error.message);
  }
  return data ? toTicket(data) : null;
}

export async function insertTicket(input: Omit<CustomerTicket, 'id' | 'created_at' | 'updated_at'>, now: Date = new Date()): Promise<{ ticket: CustomerTicket } | { error: string }> {
  const row: CustomerTicket = { ...input, id: randomUUID(), created_at: now.toISOString(), updated_at: now.toISOString() };
  if (isLocal()) {
    const data = readLocal();
    data.tickets.push(row);
    writeLocal(data);
    return { ticket: row };
  }
  const { data, error } = await client().from(TICKETS).insert(row).select('*').single();
  if (error || !data) {
    if (isMissingTicketSchema(error)) return { error: TICKET_SCHEMA_MISSING_MESSAGE };
    console.error('[customer-ticket] 券の作成エラー:', error?.message);
    return { error: '回数券の登録に失敗しました' };
  }
  return { ticket: toTicket(data) };
}

/**
 * 券を書き換える。**読んだときの updated_at のままのときだけ**書き換える（2 回押し・同時の操作で回数がずれないように）。
 * ほかの操作が先に入っていたら null を返す（呼び出し側は読み込み直しを促す）
 */
export async function updateTicketIfUnchanged(
  current: CustomerTicket,
  patch: Partial<Pick<CustomerTicket, 'total_count' | 'used_count' | 'expires_on' | 'status' | 'closed_reason' | 'closed_at'>>,
  now: Date = new Date()
): Promise<CustomerTicket | null> {
  // 同じミリ秒に 2 回書いても updated_at が必ず変わるようにする
  const nextMs = Math.max(now.getTime(), new Date(current.updated_at).getTime() + 1);
  const clean = { ...patch, updated_at: new Date(nextMs).toISOString() };
  if (isLocal()) {
    const data = readLocal();
    const i = data.tickets.findIndex((t) => t.store_id === current.store_id && t.id === current.id);
    if (i < 0 || data.tickets[i].updated_at !== current.updated_at) return null;
    data.tickets[i] = { ...data.tickets[i], ...clean };
    writeLocal(data);
    return data.tickets[i];
  }
  const { data, error } = await client().from(TICKETS).update(clean).eq('store_id', current.store_id).eq('id', current.id).eq('updated_at', current.updated_at).select('*').maybeSingle();
  if (error) throw new Error(error.message);
  return data ? toTicket(data) : null;
}

// ---------------------------------------------------------------------------
// 履歴
// ---------------------------------------------------------------------------

/** 履歴（新しい順）。ticketIds を渡すとその券のぶんだけ */
export async function listTicketLogs(storeId: string, opts: { customerId?: string; ticketId?: string } = {}): Promise<TicketLog[]> {
  if (isLocal()) {
    return readLocal()
      .logs.filter((l) => l.store_id === storeId && (!opts.customerId || l.customer_id === opts.customerId) && (!opts.ticketId || l.ticket_id === opts.ticketId))
      .sort((a, b) => b.created_at.localeCompare(a.created_at));
  }
  let q = client().from(LOGS).select('*').eq('store_id', storeId);
  if (opts.customerId) q = q.eq('customer_id', opts.customerId);
  if (opts.ticketId) q = q.eq('ticket_id', opts.ticketId);
  const { data, error } = await q.order('created_at', { ascending: false }).order('id', { ascending: true }).limit(1000);
  if (error) {
    if (isMissingTicketSchema(error)) return [];
    throw new Error(error.message);
  }
  return (data ?? []).map(toLog);
}

export async function getTicketLog(storeId: string, id: string): Promise<TicketLog | null> {
  if (isLocal()) return readLocal().logs.find((l) => l.store_id === storeId && l.id === id) ?? null;
  const { data, error } = await client().from(LOGS).select('*').eq('store_id', storeId).eq('id', id).maybeSingle();
  if (error) {
    if (isMissingTicketSchema(error) || error.code === '22P02') return null;
    throw new Error(error.message);
  }
  return data ? toLog(data) : null;
}

export async function insertTicketLog(input: Omit<TicketLog, 'id' | 'created_at' | 'undone_at'>, now: Date = new Date()): Promise<TicketLog> {
  const row: TicketLog = { ...input, id: randomUUID(), undone_at: null, created_at: now.toISOString() };
  if (isLocal()) {
    const data = readLocal();
    data.logs.push(row);
    writeLocal(data);
    return row;
  }
  const { data, error } = await client().from(LOGS).insert(row).select('*').single();
  if (error || !data) throw new Error(error?.message || '履歴の保存に失敗しました');
  return toLog(data);
}

/** 「使う」の記録に、取り消した印を付ける（まだ取り消していないときだけ。付けられたら true） */
export async function markTicketLogUndone(storeId: string, id: string, now: Date = new Date()): Promise<boolean> {
  if (isLocal()) {
    const data = readLocal();
    const i = data.logs.findIndex((l) => l.store_id === storeId && l.id === id && l.action === 'use' && !l.undone_at);
    if (i < 0) return false;
    data.logs[i] = { ...data.logs[i], undone_at: now.toISOString() };
    writeLocal(data);
    return true;
  }
  const { data, error } = await client().from(LOGS).update({ undone_at: now.toISOString() }).eq('store_id', storeId).eq('id', id).eq('action', 'use').is('undone_at', null).select('id').maybeSingle();
  if (error) throw new Error(error.message);
  return !!data;
}

/** 取り消した印を外す（券の書き換えに失敗したときに元へ戻す用） */
export async function unmarkTicketLogUndone(storeId: string, id: string): Promise<void> {
  if (isLocal()) {
    const data = readLocal();
    const i = data.logs.findIndex((l) => l.store_id === storeId && l.id === id);
    if (i >= 0) {
      data.logs[i] = { ...data.logs[i], undone_at: null };
      writeLocal(data);
    }
    return;
  }
  await client().from(LOGS).update({ undone_at: null }).eq('store_id', storeId).eq('id', id);
}

// ---------------------------------------------------------------------------
// 顧客（その店舗の顧客か・名前）
// ---------------------------------------------------------------------------

export interface TicketCustomer {
  id: string;
  name: string;
}

function readLocalCustomers(): any[] {
  try {
    const file = path.join(DATA_DIR, 'customers.json');
    if (!fs.existsSync(file)) return [];
    const rows = JSON.parse(fs.readFileSync(file, 'utf-8'));
    return Array.isArray(rows) ? rows : [];
  } catch {
    return [];
  }
}

/** その店舗の顧客なら返す（ほかの店舗の顧客・居ない顧客は null） */
export async function getStoreCustomer(storeId: string, customerId: string): Promise<TicketCustomer | null> {
  if (!customerId) return null;
  if (isLocal()) {
    const c = readLocalCustomers().find((r) => r && r.id === customerId && r.store_id === storeId);
    return c ? { id: String(c.id), name: String(c.name ?? '') } : null;
  }
  const { data, error } = await client().from('customers').select('id, name').eq('store_id', storeId).eq('id', customerId).maybeSingle();
  if (error || !data) return null;
  return { id: String(data.id), name: String(data.name ?? '') };
}

/** 顧客 ID → 名前（その店舗の顧客だけ） */
export async function getStoreCustomerNames(storeId: string, customerIds: string[]): Promise<Map<string, string>> {
  const ids = [...new Set(customerIds.filter(Boolean))];
  const map = new Map<string, string>();
  if (ids.length === 0) return map;
  if (isLocal()) {
    for (const c of readLocalCustomers()) {
      if (c && c.store_id === storeId && ids.includes(c.id)) map.set(String(c.id), String(c.name ?? ''));
    }
    return map;
  }
  const c = client();
  for (let i = 0; i < ids.length; i += 200) {
    const { data, error } = await c.from('customers').select('id, name').eq('store_id', storeId).in('id', ids.slice(i, i + 200));
    if (error) throw new Error(error.message);
    for (const row of data ?? []) map.set(String(row.id), String(row.name ?? ''));
  }
  return map;
}

// ---------------------------------------------------------------------------
// LINE 連携（第 2 弾）: お知らせの設定・期限前のお知らせの確保・宛先
// ---------------------------------------------------------------------------

/** お客様へのお知らせの設定（行が無い・テーブルが未適用なら、すべて OFF） */
export async function getTicketNotifySettings(storeId: string): Promise<TicketNotifySettings> {
  if (isLocal()) return normalizeTicketNotifySettings(readLocal().settings?.[storeId]);
  try {
    const { data, error } = await client().from(SETTINGS).select('notify_use, notify_expiry, expiry_days').eq('store_id', storeId).maybeSingle();
    if (error || !data) return { ...TICKET_NOTIFY_DEFAULTS };
    return normalizeTicketNotifySettings(data);
  } catch {
    return { ...TICKET_NOTIFY_DEFAULTS };
  }
}

export async function saveTicketNotifySettings(storeId: string, settings: TicketNotifySettings, now: Date = new Date()): Promise<{ ok: true } | { error: string }> {
  if (isLocal()) {
    const data = readLocal();
    data.settings = { ...(data.settings ?? {}), [storeId]: settings };
    writeLocal(data);
    return { ok: true };
  }
  const { error } = await client().from(SETTINGS).upsert({ store_id: storeId, ...settings, updated_at: now.toISOString() }, { onConflict: 'store_id' });
  if (error) {
    if (isMissingTicketSchema(error)) return { error: TICKET_SCHEMA_MISSING_MESSAGE };
    console.error('[customer-ticket] お知らせの設定の保存エラー:', error.message);
    return { error: 'お知らせの設定の保存に失敗しました' };
  }
  return { ok: true };
}

/** 期限前のお知らせが ON の店舗の ID */
export async function listStoresWithExpiryNotice(): Promise<string[]> {
  if (isLocal()) {
    return Object.entries(readLocal().settings ?? {}).filter(([, v]) => normalizeTicketNotifySettings(v).notify_expiry).map(([id]) => id);
  }
  try {
    const { data, error } = await client().from(SETTINGS).select('store_id').eq('notify_expiry', true).limit(5000);
    if (error) return [];
    return (data ?? []).map((r: { store_id: string }) => String(r.store_id));
  } catch {
    return [];
  }
}

/**
 * 期限前のお知らせを送る前に、その期限について「知らせた」と記録する（まだ記録していないときだけ。記録できたら true）。
 * 先に記録してから送るので、見回りが重なっても二重に送らない。列が未適用の環境では false（送らない）
 */
export async function claimTicketExpiryNotice(ticket: CustomerTicket): Promise<boolean> {
  if (!ticket.expires_on) return false;
  if (isLocal()) {
    const data = readLocal();
    const i = data.tickets.findIndex((t) => t.store_id === ticket.store_id && t.id === ticket.id);
    if (i < 0 || data.tickets[i].expires_on !== ticket.expires_on || data.tickets[i].expiry_notified_for === ticket.expires_on) return false;
    data.tickets[i] = { ...data.tickets[i], expiry_notified_for: ticket.expires_on };
    writeLocal(data);
    return true;
  }
  try {
    const { data, error } = await client()
      .from(TICKETS)
      .update({ expiry_notified_for: ticket.expires_on })
      .eq('store_id', ticket.store_id)
      .eq('id', ticket.id)
      .eq('expires_on', ticket.expires_on)
      .or(`expiry_notified_for.is.null,expiry_notified_for.neq.${ticket.expires_on}`)
      .select('id')
      .maybeSingle();
    if (error) return false;
    return !!data;
  } catch {
    return false;
  }
}

export interface TicketLineCustomer {
  id: string;
  name: string;
  line_user_id: string | null;
  /** 友だちを解除（ブロック）された人には送らない */
  blocked: boolean;
}

function toLineCustomer(row: any): TicketLineCustomer {
  return { id: String(row.id), name: String(row.name ?? ''), line_user_id: row.line_user_id ? String(row.line_user_id) : null, blocked: row.line_friend_flag !== true && !!row.line_blocked_at };
}

/** 顧客 ID → LINE の宛先（その店舗の顧客だけ） */
export async function getStoreLineCustomers(storeId: string, customerIds: string[]): Promise<Map<string, TicketLineCustomer>> {
  const ids = [...new Set(customerIds.filter(Boolean))];
  const map = new Map<string, TicketLineCustomer>();
  if (ids.length === 0) return map;
  if (isLocal()) {
    for (const c of readLocalCustomers()) {
      if (c && c.store_id === storeId && ids.includes(c.id)) map.set(String(c.id), toLineCustomer(c));
    }
    return map;
  }
  const c = client();
  for (let i = 0; i < ids.length; i += 200) {
    let res = await c.from('customers').select('id, name, line_user_id, line_friend_flag, line_blocked_at').eq('store_id', storeId).in('id', ids.slice(i, i + 200));
    // line_blocked_at の列が未適用の環境では、列なしで読み直す
    if (res.error) res = await c.from('customers').select('id, name, line_user_id, line_friend_flag').eq('store_id', storeId).in('id', ids.slice(i, i + 200));
    if (res.error) throw new Error(res.error.message);
    for (const row of res.data ?? []) map.set(String(row.id), toLineCustomer(row));
  }
  return map;
}

/** LINE のユーザー ID → その店舗の顧客の ID（居なければ空） */
export async function findStoreCustomerIdsByLine(storeId: string, lineUserId: string): Promise<string[]> {
  if (!lineUserId) return [];
  if (isLocal()) return readLocalCustomers().filter((c) => c && c.store_id === storeId && c.line_user_id === lineUserId).map((c) => String(c.id));
  const { data, error } = await client().from('customers').select('id').eq('store_id', storeId).eq('line_user_id', lineUserId).limit(10);
  if (error) throw new Error(error.message);
  return (data ?? []).map((r: { id: string }) => String(r.id));
}

export interface TicketStore {
  id: string;
  name: string;
  line_channel_access_token: string;
}

/** 店舗の名前と、公式 LINE に送るための鍵（サーバーの中だけで使う。画面・API には返さない） */
export async function getTicketStore(storeId: string): Promise<TicketStore | null> {
  if (isLocal()) {
    try {
      const file = path.join(DATA_DIR, 'stores.json');
      if (!fs.existsSync(file)) return null;
      const rows = JSON.parse(fs.readFileSync(file, 'utf-8'));
      const s = Array.isArray(rows) ? rows.find((r: any) => r && r.id === storeId) : null;
      return s ? { id: String(s.id), name: String(s.name ?? ''), line_channel_access_token: String(s.line_channel_access_token ?? '') } : null;
    } catch {
      return null;
    }
  }
  const { data, error } = await client().from('stores').select('id, name, line_channel_access_token').eq('id', storeId).maybeSingle();
  if (error || !data) return null;
  return { id: String(data.id), name: String(data.name ?? ''), line_channel_access_token: String(data.line_channel_access_token ?? '') };
}

// ---------------------------------------------------------------------------
// 予約フォームで回数券を使う（第 3 弾）: 予約とのひも付け
// ---------------------------------------------------------------------------

const reservationsFile = () => path.join(DATA_DIR, 'reservations.json');

function readLocalReservations(): any[] {
  try {
    if (!fs.existsSync(reservationsFile())) return [];
    const rows = JSON.parse(fs.readFileSync(reservationsFile(), 'utf-8'));
    return Array.isArray(rows) ? rows : [];
  } catch {
    return [];
  }
}

const RESERVATION_TICKET_COLUMNS = 'id, store_id, form_id, status, reservation_date, reservation_time, customer_id, customer_name, line_user_id, selected_menus, customer_info, updated_at';

/** 回数券の処理に使う予約の項目（その店舗の予約だけ） */
export async function getReservationForTicket(storeId: string, reservationId: string): Promise<any | null> {
  if (!reservationId) return null;
  if (isLocal()) return readLocalReservations().find((r) => r && r.id === reservationId && r.store_id === storeId) ?? null;
  const { data, error } = await client().from('reservations').select(RESERVATION_TICKET_COLUMNS).eq('store_id', storeId).eq('id', reservationId).maybeSingle();
  if (error) return null;
  return data ?? null;
}

export async function listReservationsForTickets(storeId: string, reservationIds: string[]): Promise<Map<string, any>> {
  const ids = [...new Set(reservationIds.filter(Boolean))];
  const map = new Map<string, any>();
  if (ids.length === 0) return map;
  if (isLocal()) {
    for (const r of readLocalReservations()) if (r && r.store_id === storeId && ids.includes(r.id)) map.set(String(r.id), r);
    return map;
  }
  const c = client();
  for (let i = 0; i < ids.length; i += 200) {
    const { data, error } = await c.from('reservations').select(RESERVATION_TICKET_COLUMNS).eq('store_id', storeId).in('id', ids.slice(i, i + 200));
    if (error) throw new Error(error.message);
    for (const row of data ?? []) map.set(String(row.id), row);
  }
  return map;
}

/**
 * 予約の customer_info.ticket_use を書き換える（ほかの項目はそのまま）。
 * 予約の updated_at が変わるので、新しい updated_at を返す（画面が持っている予約が「古い」と判定されないように、呼ぶ側が入れ直す）
 */
export async function saveReservationTicketUse(storeId: string, reservationId: string, ticketUse: Record<string, unknown> | null): Promise<{ customer_info: Record<string, unknown>; updated_at: string } | null> {
  const merge = (info: unknown): Record<string, unknown> => {
    const base: Record<string, unknown> = info && typeof info === 'object' && !Array.isArray(info) ? { ...(info as Record<string, unknown>) } : {};
    if (ticketUse) base.ticket_use = ticketUse;
    else delete base.ticket_use;
    return base;
  };
  try {
    if (isLocal()) {
      const rows = readLocalReservations();
      const i = rows.findIndex((r) => r && r.id === reservationId && r.store_id === storeId);
      if (i < 0) return null;
      rows[i] = { ...rows[i], customer_info: merge(rows[i].customer_info) };
      fs.writeFileSync(reservationsFile(), JSON.stringify(rows, null, 2));
      return { customer_info: rows[i].customer_info, updated_at: String(rows[i].updated_at ?? '') };
    }
    const c = client();
    const { data: current, error: readError } = await c.from('reservations').select('customer_info').eq('store_id', storeId).eq('id', reservationId).maybeSingle();
    if (readError || !current) return null;
    const { data, error } = await c.from('reservations').update({ customer_info: merge(current.customer_info) }).eq('store_id', storeId).eq('id', reservationId).select('customer_info, updated_at').maybeSingle();
    if (error || !data) return null;
    return { customer_info: data.customer_info ?? {}, updated_at: String(data.updated_at ?? '') };
  } catch (e) {
    console.error('[customer-ticket] 予約への記録エラー:', e);
    return null;
  }
}

/** 取り消していない「使った」の記録を全件（分析用。読めなかったときは空） */
export async function listTicketUseLogs(storeId: string): Promise<TicketLog[]> {
  if (isLocal()) return readLocal().logs.filter((l) => l.store_id === storeId && l.action === 'use' && !l.undone_at);
  try {
    const rows = await fetchAllRows<any>((from, to) =>
      client().from(LOGS).select('*').eq('store_id', storeId).eq('action', 'use').is('undone_at', null).order('created_at', { ascending: false }).order('id', { ascending: true }).range(from, to)
    );
    return rows.map(toLog);
  } catch {
    return [];
  }
}

/** 予約とひも付いた「使った」の記録のうち、取り消していないもの（食い違いの確認用） */
export async function listActiveReservationUseLogs(storeId: string): Promise<TicketLog[]> {
  if (isLocal()) return readLocal().logs.filter((l) => l.store_id === storeId && l.action === 'use' && !l.undone_at && !!l.reservation_id);
  try {
    const rows = await fetchAllRows<any>((from, to) =>
      client().from(LOGS).select('*').eq('store_id', storeId).eq('action', 'use').is('undone_at', null).not('reservation_id', 'is', null).order('created_at', { ascending: false }).order('id', { ascending: true }).range(from, to)
    );
    return rows.map(toLog);
  } catch {
    return [];
  }
}

/** 今日から先の予約のうち、回数券を使う予約（customer_info.ticket_use がある）。食い違いの確認用 */
export async function listUpcomingTicketReservations(storeId: string, today: string): Promise<any[]> {
  if (isLocal()) {
    return readLocalReservations().filter((r) => r && r.store_id === storeId && String(r.reservation_date ?? '') >= today && r.customer_info && typeof r.customer_info === 'object' && r.customer_info.ticket_use);
  }
  try {
    return await fetchAllRows<any>((from, to) =>
      client().from('reservations').select(RESERVATION_TICKET_COLUMNS).eq('store_id', storeId).gte('reservation_date', today).not('customer_info->ticket_use', 'is', null).order('reservation_date', { ascending: true }).order('id', { ascending: true }).range(from, to)
    );
  } catch {
    return [];
  }
}
