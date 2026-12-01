/**
 * メニュー / オプションごとの「同時刻に予約できる枠数」。
 *
 * - メニュー・メニューオプション・カテゴリー共通オプションの編集画面で ON にすると、
 *   その項目を選んだ予約が同じ時間に N 件入った時点で、その項目を選んでいるお客様のカレンダーを ✕ にする
 * - 数えるのは **同じフォームの予約**（キャンセルを除く）。Google カレンダーに手で入れた予定は数えない
 * - メニューだけ「全体の枠数との関係」を選べる
 *     with_total（既定）= 全体の枠数（営業時間・ルールの「同時刻に埋まるイベント数」）も守る
 *     own               = このメニューの枠数だけで決める（全体の枠数は見ない）
 *   own が効くのは、選んでいるメニューがすべて own のときだけ。スタッフ選択（スタッフごとのカレンダー）の
 *   フォームでは、スタッフの空きを必ず見る（own でも変わらない）
 *
 * 生成 HTML には下の MENU_CAPACITY_RUNTIME_JS に同じ実装（mcCheck）を持つ。**直すときは両方**
 */
import { resolveReservationSlotWindow } from './staff-availability';

export type MenuCapacityMode = 'with_total' | 'own';

export interface MenuCapacityHost {
  capacity_enabled?: boolean;
  capacity_count?: number;
  capacity_mode?: MenuCapacityMode;
}

export const MENU_CAPACITY_MAX = 99;

export interface MenuCapacityRule {
  count: number;
  own: boolean;
}
/** キー = `m:{メニューID}` / `o:{オプションID}` */
export type MenuCapacityMap = Record<string, MenuCapacityRule>;

export interface CapacityBooking {
  start: number; // ms
  end: number;   // ms
  ids: string[]; // 枠数を設定している項目のキーだけ
}

function cleanCount(value: unknown): number {
  const n = Math.floor(Number(value));
  if (!Number.isFinite(n) || n < 1) return 1;
  return Math.min(n, MENU_CAPACITY_MAX);
}

/** 枠数の設定（OFF・未設定は null）。allowOwn = false（オプション）では常に「全体の枠数も守る」 */
export function resolveMenuCapacity(item: MenuCapacityHost | null | undefined, allowOwn = true): MenuCapacityRule | null {
  if (!item || item.capacity_enabled !== true) return null;
  return { count: cleanCount(item.capacity_count), own: allowOwn && item.capacity_mode === 'own' };
}

/** 編集画面の値 → 保存する項目（OFF のときはキーを持たない） */
export function menuCapacityFieldsToSave(
  value: { enabled: boolean; count: string | number; mode: MenuCapacityMode },
  allowOwn = true
): MenuCapacityHost {
  if (!value.enabled) return { capacity_enabled: undefined, capacity_count: undefined, capacity_mode: undefined };
  return {
    capacity_enabled: true,
    capacity_count: cleanCount(value.count),
    capacity_mode: allowOwn && value.mode === 'own' ? 'own' : undefined,
  };
}

/** フォームの設定から、枠数を設定している項目の一覧を作る（オプションのオプションは対象外） */
export function collectMenuCapacities(config: unknown): MenuCapacityMap {
  const map: MenuCapacityMap = {};
  const categories = (config as { menu_structure?: { categories?: unknown } } | null | undefined)?.menu_structure?.categories;
  if (!Array.isArray(categories)) return map;
  const addOption = (opt: unknown) => {
    const o = opt as (MenuCapacityHost & { id?: string; parent_option_id?: string }) | null;
    if (!o || !o.id || o.parent_option_id) return;
    const rule = resolveMenuCapacity(o, false);
    if (rule) map[`o:${o.id}`] = rule;
  };
  for (const cat of categories as Array<{ menus?: unknown; options?: unknown }>) {
    if (Array.isArray(cat?.menus)) {
      for (const menu of cat.menus as Array<MenuCapacityHost & { id?: string; options?: unknown }>) {
        if (!menu || !menu.id) continue;
        const rule = resolveMenuCapacity(menu, true);
        if (rule) map[`m:${menu.id}`] = rule;
        if (Array.isArray(menu.options)) menu.options.forEach(addOption);
      }
    }
    if (Array.isArray(cat?.options)) cat.options.forEach(addOption);
  }
  return map;
}

export function hasMenuCapacities(map: MenuCapacityMap): boolean {
  return Object.keys(map).length > 0;
}

/** 予約（送信データ / 保存済みの行）が選んでいるメニュー・オプションのキー */
export function reservationCapacityKeys(reservation: { selected_menus?: unknown; selected_options?: unknown } | null | undefined): string[] {
  const keys: string[] = [];
  const push = (k: string) => { if (!keys.includes(k)) keys.push(k); };
  if (Array.isArray(reservation?.selected_menus)) {
    for (const m of reservation.selected_menus as Array<{ menu_id?: unknown }>) {
      if (m && typeof m.menu_id === 'string' && m.menu_id) push(`m:${m.menu_id}`);
    }
  }
  if (Array.isArray(reservation?.selected_options)) {
    for (const o of reservation.selected_options as Array<{ option_id?: unknown }>) {
      if (o && typeof o.option_id === 'string' && o.option_id) push(`o:${o.option_id}`);
    }
  }
  return keys;
}

export interface CapacityReservationRow {
  id?: string;
  status?: string | null;
  reservation_date?: string | null;
  reservation_time?: string | null;
  selected_menus?: unknown;
  selected_options?: unknown;
  customer_info?: { total_duration?: unknown } | null;
}

/** 予約の行 → 枠数の判定に使う形（キャンセル・時刻の無い予約・枠数を設定した項目を含まない予約は除く） */
export function toCapacityBookings(
  rows: CapacityReservationRow[],
  map: MenuCapacityMap,
  calendarSettings: { time_interval?: unknown } | null | undefined,
  excludeReservationId?: string | null
): CapacityBooking[] {
  const out: CapacityBooking[] = [];
  for (const row of rows) {
    if (!row || row.status === 'cancelled') continue;
    if (excludeReservationId && row.id === excludeReservationId) continue;
    const ids = reservationCapacityKeys(row).filter((k) => !!map[k]);
    if (ids.length === 0) continue;
    const window = resolveReservationSlotWindow(
      String(row.reservation_date || ''),
      String(row.reservation_time || '').slice(0, 5),
      row.customer_info?.total_duration,
      calendarSettings
    );
    if (!window) continue;
    out.push({ start: window.slotStart.getTime(), end: window.slotEnd.getTime(), ids });
  }
  return out;
}

export interface MenuCapacityCheck {
  /** 選んでいる項目のどれかが、その時間で枠数に達している */
  full: boolean;
  /** 枠数に達した項目のキー（無ければ null） */
  fullKey: string | null;
  /** 全体の枠数を見ない（選んでいるメニューがすべて「このメニューの枠数だけで決める」） */
  ignoreTotal: boolean;
}

/** 選んでいる項目について、[startMs, endMs) の時間に枠が残っているか */
export function checkMenuCapacity(
  map: MenuCapacityMap,
  selectedKeys: string[],
  bookings: CapacityBooking[] | null | undefined,
  startMs: number,
  endMs: number
): MenuCapacityCheck {
  const menuKeys = selectedKeys.filter((k) => k.indexOf('m:') === 0);
  const ignoreTotal = menuKeys.length > 0 && menuKeys.every((k) => !!map[k] && map[k].own === true);
  let fullKey: string | null = null;
  if (Array.isArray(bookings)) {
    for (const key of selectedKeys) {
      const rule = map[key];
      if (!rule) continue;
      let n = 0;
      for (const b of bookings) {
        if (b.start < endMs && startMs < b.end && b.ids.indexOf(key) !== -1) n++;
      }
      if (n >= rule.count) { fullKey = key; break; }
    }
  }
  return { full: fullKey !== null, fullKey, ignoreTotal };
}

/** 生成 HTML 用（checkMenuCapacity と同じ実装。バッククォート・バックスラッシュ不使用） */
export const MENU_CAPACITY_RUNTIME_JS = `
function mcCheck(map, selectedKeys, bookings, startMs, endMs) {
    var menuKeys = selectedKeys.filter(function (k) { return k.indexOf('m:') === 0; });
    var ignoreTotal = menuKeys.length > 0 && menuKeys.every(function (k) { return !!map[k] && map[k].own === true; });
    var fullKey = null;
    if (Array.isArray(bookings)) {
        for (var i = 0; i < selectedKeys.length; i++) {
            var key = selectedKeys[i];
            var rule = map[key];
            if (!rule) continue;
            var n = 0;
            for (var j = 0; j < bookings.length; j++) {
                var b = bookings[j];
                if (b.start < endMs && startMs < b.end && b.ids.indexOf(key) !== -1) n++;
            }
            if (n >= rule.count) { fullKey = key; break; }
        }
    }
    return { full: fullKey !== null, fullKey: fullKey, ignoreTotal: ignoreTotal };
}
`;
