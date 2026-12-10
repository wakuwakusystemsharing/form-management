/**
 * 来店 QR の保存先 — サーバー専用（fs / Supabase に依存。クライアントから import しない）
 *
 * - local 環境は data/visit_qr.json（{ settings, codes, scans }）、それ以外は visit_qr_settings / visit_qr_codes / visit_qr_scans
 * - テーブルは API（service_role）からだけ読み書きする（RLS のポリシーは作らない）
 * - 読み取りの記録は「店舗 × LINE ユーザー × 日」で 1 行（同じ日の 2 回目は duplicate）
 * - マイグレーション未適用の環境では、一覧は空・保存は理由を返す
 */
import fs from 'fs';
import path from 'path';
import { randomUUID } from 'crypto';
import { getAppEnvironment } from '@/lib/env';
import { createAdminClient } from '@/lib/supabase';
import { fetchAllRows } from '@/lib/supabase-fetch-all';
import { generateSourceCode, pickSourceCode } from '@/lib/reservation-sources';
import type { VisitQrCode, VisitQrScan } from '@/lib/visit-qr';

const DATA_DIR = path.join(process.cwd(), 'data');
const localFile = () => path.join(DATA_DIR, 'visit_qr.json');
const isLocal = () => getAppEnvironment() === 'local';

interface LocalData {
  settings: Record<string, { liff_id: string | null }>;
  codes: VisitQrCode[];
  scans: VisitQrScan[];
}

function readLocal(): LocalData {
  try {
    if (!fs.existsSync(localFile())) return { settings: {}, codes: [], scans: [] };
    const d = JSON.parse(fs.readFileSync(localFile(), 'utf-8'));
    return {
      settings: d && typeof d.settings === 'object' && d.settings ? d.settings : {},
      codes: Array.isArray(d?.codes) ? d.codes : [],
      scans: Array.isArray(d?.scans) ? d.scans : [],
    };
  } catch {
    return { settings: {}, codes: [], scans: [] };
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

export const VISIT_QR_SCHEMA_MISSING_MESSAGE = '来店 QR のデータベース更新（マイグレーション）がまだ適用されていません';

export function isMissingVisitQrSchema(error: { code?: string; message?: string } | null | undefined): boolean {
  if (!error) return false;
  if (error.code === '42P01' || error.code === 'PGRST205') return true;
  const msg = (error.message || '').toLowerCase();
  return msg.includes('visit_qr') && (msg.includes('does not exist') || msg.includes('could not find') || msg.includes('schema cache'));
}

function toCode(row: any): VisitQrCode {
  return {
    id: String(row.id),
    store_id: String(row.store_id),
    name: String(row.name ?? ''),
    code: String(row.code),
    point_url: typeof row.point_url === 'string' && row.point_url ? row.point_url : null,
    active: row.active !== false,
    scan_count: Number(row.scan_count) || 0,
    created_at: String(row.created_at ?? ''),
    updated_at: String(row.updated_at ?? row.created_at ?? ''),
  };
}

function toScan(row: any): VisitQrScan {
  return {
    id: String(row.id),
    store_id: String(row.store_id),
    qr_id: String(row.qr_id),
    customer_id: row.customer_id ? String(row.customer_id) : null,
    line_user_id: String(row.line_user_id),
    scanned_on: String(row.scanned_on).slice(0, 10),
    scanned_at: String(row.scanned_at ?? ''),
  };
}

// ---------------------------------------------------------------------------
// 店舗（読み取りの画面・本人確認に使う項目だけ）
// ---------------------------------------------------------------------------

export interface VisitQrStore {
  id: string;
  name: string;
  line_channel_id: string | null;
  line_channel_access_token: string | null;
}

export async function getVisitQrStore(storeId: string): Promise<VisitQrStore | null> {
  const pick = (row: Record<string, unknown>): VisitQrStore => ({
    id: String(row.id),
    name: typeof row.name === 'string' ? row.name : '',
    line_channel_id: typeof row.line_channel_id === 'string' && row.line_channel_id ? row.line_channel_id : null,
    line_channel_access_token: typeof row.line_channel_access_token === 'string' && row.line_channel_access_token ? row.line_channel_access_token : null,
  });
  if (isLocal()) {
    try {
      const file = path.join(DATA_DIR, 'stores.json');
      if (!fs.existsSync(file)) return null;
      const stores = JSON.parse(fs.readFileSync(file, 'utf-8'));
      const s = Array.isArray(stores) ? stores.find((x: any) => x && x.id === storeId) : null;
      return s ? pick(s) : null;
    } catch {
      return null;
    }
  }
  const { data, error } = await client().from('stores').select('*').eq('id', storeId).maybeSingle();
  if (error) throw new Error(`店舗の取得に失敗しました: ${error.message}`);
  return data ? pick(data as Record<string, unknown>) : null;
}

// ---------------------------------------------------------------------------
// 設定（来店 QR 用の LIFF ID）
// ---------------------------------------------------------------------------

export async function getVisitQrLiffId(storeId: string): Promise<string | null> {
  if (isLocal()) return readLocal().settings[storeId]?.liff_id ?? null;
  const { data, error } = await client().from('visit_qr_settings').select('liff_id').eq('store_id', storeId).maybeSingle();
  if (error) {
    if (isMissingVisitQrSchema(error)) return null;
    throw new Error(error.message);
  }
  return data && typeof data.liff_id === 'string' && data.liff_id ? data.liff_id : null;
}

export async function saveVisitQrLiffId(storeId: string, liffId: string | null, now: Date = new Date()): Promise<{ ok: true } | { error: string }> {
  if (isLocal()) {
    const d = readLocal();
    d.settings[storeId] = { liff_id: liffId };
    writeLocal(d);
    return { ok: true };
  }
  const { error } = await client().from('visit_qr_settings').upsert({ store_id: storeId, liff_id: liffId, updated_at: now.toISOString() }, { onConflict: 'store_id' });
  if (error) {
    if (isMissingVisitQrSchema(error)) return { error: VISIT_QR_SCHEMA_MISSING_MESSAGE };
    console.error('[visit-qr] 設定の保存エラー:', error.message);
    return { error: '設定の保存に失敗しました' };
  }
  return { ok: true };
}

// ---------------------------------------------------------------------------
// QR
// ---------------------------------------------------------------------------

export async function listVisitQrCodes(storeId: string): Promise<VisitQrCode[]> {
  if (isLocal()) return readLocal().codes.filter((r) => r.store_id === storeId).sort((a, b) => a.created_at.localeCompare(b.created_at));
  const { data, error } = await client().from('visit_qr_codes').select('*').eq('store_id', storeId).order('created_at', { ascending: true }).order('id', { ascending: true }).limit(1000);
  if (error) {
    if (isMissingVisitQrSchema(error)) return [];
    throw new Error(error.message);
  }
  return (data ?? []).map(toCode);
}

export async function getVisitQrById(storeId: string, id: string): Promise<VisitQrCode | null> {
  if (isLocal()) return readLocal().codes.find((r) => r.store_id === storeId && r.id === id) ?? null;
  const { data, error } = await client().from('visit_qr_codes').select('*').eq('store_id', storeId).eq('id', id).maybeSingle();
  if (error) {
    if (isMissingVisitQrSchema(error) || error.code === '22P02') return null;
    throw new Error(error.message);
  }
  return data ? toCode(data) : null;
}

/** その店舗の QR を合言葉で探す（ほかの店舗の合言葉は null） */
export async function getVisitQrByCode(storeId: string, code: string): Promise<VisitQrCode | null> {
  if (!pickSourceCode(code)) return null;
  if (isLocal()) return readLocal().codes.find((r) => r.store_id === storeId && r.code === code) ?? null;
  const { data, error } = await client().from('visit_qr_codes').select('*').eq('store_id', storeId).eq('code', code).maybeSingle();
  if (error) {
    if (isMissingVisitQrSchema(error)) return null;
    throw new Error(error.message);
  }
  return data ? toCode(data) : null;
}

export async function insertVisitQr(input: { store_id: string; name: string; point_url: string | null }, now: Date = new Date()): Promise<{ qr: VisitQrCode } | { error: string }> {
  for (let attempt = 0; attempt < 5; attempt++) {
    const row: VisitQrCode = {
      id: randomUUID(),
      store_id: input.store_id,
      name: input.name,
      code: generateSourceCode(),
      point_url: input.point_url,
      active: true,
      scan_count: 0,
      created_at: now.toISOString(),
      updated_at: now.toISOString(),
    };
    if (isLocal()) {
      const d = readLocal();
      if (d.codes.some((r) => r.code === row.code)) continue;
      d.codes.push(row);
      writeLocal(d);
      return { qr: row };
    }
    const { data, error } = await client().from('visit_qr_codes').insert(row).select('*').single();
    if (!error && data) return { qr: toCode(data) };
    if (isMissingVisitQrSchema(error)) return { error: VISIT_QR_SCHEMA_MISSING_MESSAGE };
    if (error?.code === '23505') continue; // 合言葉の重複 → 作り直す
    console.error('[visit-qr] 作成エラー:', error?.message);
    return { error: 'QR の作成に失敗しました' };
  }
  return { error: 'QR の作成に失敗しました（もう一度お試しください）' };
}

export async function updateVisitQr(storeId: string, id: string, patch: { name?: string; point_url?: string | null; active?: boolean }, now: Date = new Date()): Promise<VisitQrCode | null> {
  const clean: Record<string, unknown> = { updated_at: now.toISOString() };
  if (patch.name !== undefined) clean.name = patch.name;
  if (patch.point_url !== undefined) clean.point_url = patch.point_url;
  if (patch.active !== undefined) clean.active = patch.active;
  if (isLocal()) {
    const d = readLocal();
    const i = d.codes.findIndex((r) => r.store_id === storeId && r.id === id);
    if (i < 0) return null;
    d.codes[i] = { ...d.codes[i], ...(clean as Partial<VisitQrCode>) };
    writeLocal(d);
    return d.codes[i];
  }
  const { data, error } = await client().from('visit_qr_codes').update(clean).eq('store_id', storeId).eq('id', id).select('*').maybeSingle();
  if (error) throw new Error(error.message);
  return data ? toCode(data) : null;
}

// ---------------------------------------------------------------------------
// 読み取りの記録
// ---------------------------------------------------------------------------

/**
 * 読み取りを記録する。同じ人のその日の 2 回目は duplicate（どの QR でも 1 日 1 回）。
 * 記録できたら、その QR の「読まれた数」も 1 増やす
 */
export async function insertVisitQrScan(
  input: { store_id: string; qr_id: string; customer_id: string | null; line_user_id: string; scanned_on: string },
  now: Date = new Date()
): Promise<{ status: 'created'; scan: VisitQrScan } | { status: 'duplicate' } | { status: 'error'; error: string }> {
  const row: VisitQrScan = { id: randomUUID(), ...input, scanned_at: now.toISOString() };
  if (isLocal()) {
    const d = readLocal();
    if (d.scans.some((s) => s.store_id === row.store_id && s.line_user_id === row.line_user_id && s.scanned_on === row.scanned_on)) return { status: 'duplicate' };
    d.scans.push(row);
    const i = d.codes.findIndex((c) => c.id === row.qr_id);
    if (i >= 0) d.codes[i] = { ...d.codes[i], scan_count: (d.codes[i].scan_count || 0) + 1 };
    writeLocal(d);
    return { status: 'created', scan: row };
  }
  const c = client();
  const { data, error } = await c.from('visit_qr_scans').insert(row).select('*').single();
  if (error || !data) {
    if (error?.code === '23505') return { status: 'duplicate' };
    if (isMissingVisitQrSchema(error)) return { status: 'error', error: VISIT_QR_SCHEMA_MISSING_MESSAGE };
    console.error('[visit-qr] 読み取りの記録エラー:', error?.message);
    return { status: 'error', error: '読み取りの記録に失敗しました' };
  }
  // 読んでから足して書く、だと同時に読まれたとき数がずれるので DB の関数で足す（失敗しても記録は成功のまま）
  try {
    await c.rpc('visit_qr_increment_scan', { p_id: row.qr_id });
  } catch (e) {
    console.warn('[visit-qr] 読まれた数の加算エラー:', e);
  }
  return { status: 'created', scan: toScan(data) };
}

/** 読み取りの記録（新しい順）。since = その日以降（YYYY-MM-DD）。表が無い環境では空 */
export async function listVisitQrScans(storeId: string, opts: { since?: string; customerId?: string; limit?: number } = {}): Promise<VisitQrScan[]> {
  if (isLocal()) {
    const rows = readLocal()
      .scans.filter((s) => s.store_id === storeId && (!opts.since || s.scanned_on >= opts.since) && (!opts.customerId || s.customer_id === opts.customerId))
      .sort((a, b) => b.scanned_at.localeCompare(a.scanned_at));
    return opts.limit ? rows.slice(0, opts.limit) : rows;
  }
  const c = client();
  const build = () => {
    let q = c.from('visit_qr_scans').select('*').eq('store_id', storeId);
    if (opts.since) q = q.gte('scanned_on', opts.since);
    if (opts.customerId) q = q.eq('customer_id', opts.customerId);
    return q.order('scanned_at', { ascending: false }).order('id', { ascending: true });
  };
  try {
    if (opts.limit) {
      const { data, error } = await build().limit(opts.limit);
      if (error) throw new Error(error.message);
      return (data ?? []).map(toScan);
    }
    const rows = await fetchAllRows<any>((from, to) => build().range(from, to));
    return rows.map(toScan);
  } catch (e) {
    if (isMissingVisitQrSchema({ message: e instanceof Error ? e.message : String(e) })) return [];
    throw e;
  }
}

/** 顧客の名前（その店舗の顧客だけ。読めなければ空） */
export async function getVisitQrCustomerNames(storeId: string, ids: string[]): Promise<Map<string, string>> {
  const map = new Map<string, string>();
  const unique = [...new Set(ids.filter(Boolean))];
  if (unique.length === 0) return map;
  try {
    if (isLocal()) {
      const file = path.join(DATA_DIR, 'customers.json');
      if (!fs.existsSync(file)) return map;
      const rows = JSON.parse(fs.readFileSync(file, 'utf-8'));
      for (const c of Array.isArray(rows) ? rows : []) {
        if (c && c.store_id === storeId && unique.includes(c.id)) map.set(String(c.id), typeof c.name === 'string' ? c.name : '');
      }
      return map;
    }
    const { data, error } = await client().from('customers').select('id, name').eq('store_id', storeId).in('id', unique);
    if (error) return map;
    for (const c of data ?? []) map.set(String(c.id), typeof c.name === 'string' ? c.name : '');
  } catch (e) {
    console.warn('[visit-qr] 顧客の名前の取得エラー:', e);
  }
  return map;
}

/** その顧客に、その日の来店履歴がすでにあるか（予約して来た人が QR も読んだとき、来店を二重に数えないため） */
export async function hasCustomerVisitOn(storeId: string, customerId: string, date: string): Promise<boolean> {
  if (isLocal()) {
    try {
      const file = path.join(DATA_DIR, 'customer_visits.json');
      if (!fs.existsSync(file)) return false;
      const rows = JSON.parse(fs.readFileSync(file, 'utf-8'));
      return Array.isArray(rows) && rows.some((v: any) => v && v.customer_id === customerId && String(v.visit_date).slice(0, 10) === date);
    } catch {
      return false;
    }
  }
  const { data, error } = await client().from('customer_visits').select('id').eq('store_id', storeId).eq('customer_id', customerId).eq('visit_date', date).limit(1);
  if (error) throw new Error(error.message);
  return !!data && data.length > 0;
}
