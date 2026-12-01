/**
 * メニュー / オプションごとの枠数: 同じフォームの予約を読み、判定に使う形（時間 + 項目のキー）にする。
 * サーバー専用（fs / Supabase）。純粋ロジックは src/lib/menu-capacity.ts
 */
import fs from 'fs';
import path from 'path';
import { getAppEnvironment } from './env';
import { createAdminClient } from './supabase';
import { fetchAllRows } from './supabase-fetch-all';
import { normalizeForm } from './form-normalizer';
import {
  collectMenuCapacities,
  toCapacityBookings,
  type CapacityBooking,
  type CapacityReservationRow,
  type MenuCapacityMap,
} from './menu-capacity';

const DATA_DIR = path.join(process.cwd(), 'data');

/** フォームの正規化済み設定（その店舗のフォームでなければ null） */
export async function loadFormConfigForCapacity(storeId: string, formId: string): Promise<any | null> {
  if (!storeId || !formId) return null;
  if (getAppEnvironment() === 'local') {
    try {
      if (!fs.existsSync(DATA_DIR)) return null;
      const files = fs.readdirSync(DATA_DIR).filter((f) => f.startsWith('forms') && f.endsWith('.json'));
      for (const file of files) {
        try {
          const arr = JSON.parse(fs.readFileSync(path.join(DATA_DIR, file), 'utf-8'));
          const found = Array.isArray(arr) ? arr.find((f: any) => f?.id === formId) : null;
          if (found) {
            if (found.store_id && found.store_id !== storeId) return null;
            return normalizeForm(found)?.config || null;
          }
        } catch {
          /* 1 つのファイルが読めなくても続ける */
        }
      }
    } catch {
      /* ignore */
    }
    return null;
  }
  const adminClient = createAdminClient();
  if (!adminClient) return null;
  const { data, error } = await (adminClient as any)
    .from('reservation_forms')
    .select('id, store_id, config')
    .eq('id', formId)
    .eq('store_id', storeId)
    .maybeSingle();
  if (error || !data) return null;
  return normalizeForm(data)?.config || null;
}

/**
 * fromDate 〜 toDate（予約日。YYYY-MM-DD）の、そのフォームの予約のうち、枠数を設定した項目を含むもの。
 * 読み込みに失敗したときは例外を投げる（呼び出し側が安全側に倒す）
 */
export async function listMenuCapacityBookings(params: {
  storeId: string;
  formId: string;
  map: MenuCapacityMap;
  calendarSettings: { time_interval?: unknown } | null | undefined;
  fromDate: string;
  toDate: string;
  excludeReservationId?: string | null;
}): Promise<CapacityBooking[]> {
  const { storeId, formId, map, calendarSettings, fromDate, toDate, excludeReservationId } = params;
  let rows: CapacityReservationRow[];
  if (getAppEnvironment() === 'local') {
    const file = path.join(DATA_DIR, 'reservations.json');
    const all = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf-8')) : [];
    rows = (Array.isArray(all) ? all : []).filter((r: any) =>
      r && r.store_id === storeId && r.form_id === formId
      && String(r.reservation_date || '') >= fromDate && String(r.reservation_date || '') <= toDate
    );
  } else {
    const adminClient = createAdminClient();
    if (!adminClient) throw new Error('Supabase 接続エラー');
    rows = await fetchAllRows<CapacityReservationRow>((from, to) =>
      (adminClient as any)
        .from('reservations')
        .select('id, status, reservation_date, reservation_time, selected_menus, selected_options, customer_info')
        .eq('store_id', storeId)
        .eq('form_id', formId)
        .neq('status', 'cancelled')
        .gte('reservation_date', fromDate)
        .lte('reservation_date', toDate)
        .order('id', { ascending: true })
        .range(from, to)
    );
  }
  return toCapacityBookings(rows, map, calendarSettings, excludeReservationId);
}

export { collectMenuCapacities };
