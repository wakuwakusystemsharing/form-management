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

const PLANS = 'ticket_plans';
const TICKETS = 'customer_tickets';
const LOGS = 'customer_ticket_logs';
const DATA_DIR = path.join(process.cwd(), 'data');
const localFile = () => path.join(DATA_DIR, 'customer_tickets.json');
const isLocal = () => getAppEnvironment() === 'local';

interface LocalData {
  plans: TicketPlan[];
  tickets: CustomerTicket[];
  logs: TicketLog[];
}

function readLocal(): LocalData {
  try {
    if (!fs.existsSync(localFile())) return { plans: [], tickets: [], logs: [] };
    const data = JSON.parse(fs.readFileSync(localFile(), 'utf-8'));
    return {
      plans: Array.isArray(data?.plans) ? data.plans : [],
      tickets: Array.isArray(data?.tickets) ? data.tickets : [],
      logs: Array.isArray(data?.logs) ? data.logs : [],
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
  if (error.code === '42P01' || error.code === 'PGRST205') return true;
  const msg = (error.message || '').toLowerCase();
  return [PLANS, TICKETS, LOGS].some((t) => msg.includes(t)) && (msg.includes('does not exist') || msg.includes('could not find') || msg.includes('schema cache'));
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

export async function listTicketPlans(storeId: string): Promise<TicketPlan[]> {
  if (isLocal()) return readLocal().plans.filter((p) => p.store_id === storeId).sort((a, b) => a.created_at.localeCompare(b.created_at));
  const { data, error } = await client().from(PLANS).select('*').eq('store_id', storeId).order('created_at', { ascending: true }).order('id', { ascending: true }).limit(1000);
  if (error) {
    if (isMissingTicketSchema(error)) return [];
    throw new Error(error.message);
  }
  return (data ?? []).map(toPlan);
}

export async function getTicketPlan(storeId: string, id: string): Promise<TicketPlan | null> {
  if (isLocal()) return readLocal().plans.find((p) => p.store_id === storeId && p.id === id) ?? null;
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
  const { data, error } = await client().from(PLANS).insert(row).select('*').single();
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
    return data.plans[i];
  }
  const { data, error } = await client().from(PLANS).update(clean).eq('store_id', storeId).eq('id', id).select('*').maybeSingle();
  if (error) {
    if (error.code === '22P02') return null;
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
