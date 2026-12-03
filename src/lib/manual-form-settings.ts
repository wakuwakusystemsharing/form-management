/**
 * 店舗側手動予約フォーム（スタッフの代理登録）だけに効く設定。
 * お客様に公開している予約フォームには影響しない。
 *
 * - 保存する形の正規化: normalizeManualFormSettings（normalizeForm が適用）
 * - 既定値を入れた形: resolveManualFormSettings
 * - 「受付期間の制限を外す」「営業時間外・定休日も選べる」を設定に反映: applyManualFormOverrides
 *   （手動予約フォームの HTML を作るときと、予約 API が手動予約を受け付けるときの両方で同じものを使う）
 */
import type { FormConfig, ManualFormSettings } from '@/types/form';

/** 「受付期間の制限を外す」のとき、何日先まで選べるようにするか */
export const MANUAL_MAX_ADVANCE_DAYS = 365;
/** 手動予約での「同一ユーザーの同時予約数の上限」の最大値 */
export const MANUAL_LIMIT_MAX = 99;

const BOOLEAN_KEYS = [
  'show_customer_name',
  'require_customer_name',
  'show_customer_phone',
  'require_customer_phone',
  'continuous_booking',
  'ignore_booking_period',
  'ignore_business_hours',
  'skip_required',
  'allow_full_slots',
] as const;

const WEEKDAY_KEYS = ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday'];

/** "HH:00"（00:00〜24:00）だけを通す */
export function normalizeManualHour(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const m = /^(\d{1,2}):00$/.exec(value.trim());
  if (!m) return undefined;
  const h = Number(m[1]);
  if (h < 0 || h > 24) return undefined;
  return String(h).padStart(2, '0') + ':00';
}

function hourOf(value: string): number {
  return Number(value.split(':')[0]);
}

/** 保存する形に整える。設定が 1 つも無ければ undefined（キーを持たない） */
export function normalizeManualFormSettings(raw: unknown): ManualFormSettings | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const r = raw as Record<string, unknown>;
  const out: ManualFormSettings = {};
  for (const key of BOOLEAN_KEYS) {
    if (typeof r[key] === 'boolean') out[key] = r[key] as boolean;
  }
  const limit = r.max_concurrent_reservations_per_user;
  if (typeof limit === 'number' && Number.isFinite(limit) && limit > 0) {
    out.max_concurrent_reservations_per_user = Math.min(MANUAL_LIMIT_MAX, Math.floor(limit));
  }
  const open = normalizeManualHour(r.hours_open);
  const close = normalizeManualHour(r.hours_close);
  // 開始 < 終了 のときだけ使う（片方だけ・逆転は捨てる = 営業時間のいちばん広い範囲に戻る）
  if (open && close && hourOf(open) < hourOf(close)) {
    out.hours_open = open;
    out.hours_close = close;
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

export interface ResolvedManualFormSettings {
  /** 手動予約での同時予約数の上限（0 = 制限なし） */
  maxPerUser: number;
  /** 登録のあと「同じお客様で続けて登録する」を出す（既定 ON） */
  continuousBooking: boolean;
  ignoreBookingPeriod: boolean;
  ignoreBusinessHours: boolean;
  hoursOpen: string | null;
  hoursClose: string | null;
  skipRequired: boolean;
  allowFullSlots: boolean;
}

/** 既定値を入れた形（未設定 = 上限なし・続けて登録あり・それ以外は OFF） */
export function resolveManualFormSettings(raw: unknown): ResolvedManualFormSettings {
  const s = normalizeManualFormSettings(raw) || {};
  return {
    maxPerUser: s.max_concurrent_reservations_per_user || 0,
    continuousBooking: s.continuous_booking !== false,
    ignoreBookingPeriod: s.ignore_booking_period === true,
    ignoreBusinessHours: s.ignore_business_hours === true,
    hoursOpen: s.hours_open || null,
    hoursClose: s.hours_close || null,
    skipRequired: s.skip_required === true,
    allowFullSlots: s.allow_full_slots === true,
  };
}

/** 営業時間のいちばん早い開始〜いちばん遅い終了（時単位に広げる）。営業日が無ければ 09:00〜18:00 */
export function defaultManualHoursRange(calendarSettings: unknown): { open: string; close: string } {
  const bh = (calendarSettings as { business_hours?: Record<string, { open?: string; close?: string; closed?: boolean }> } | null | undefined)?.business_hours;
  let openMin: number | null = null;
  let closeMin: number | null = null;
  const toMin = (t: unknown): number | null => {
    if (typeof t !== 'string') return null;
    const m = /^(\d{1,2}):(\d{2})$/.exec(t.trim());
    if (!m) return null;
    return Number(m[1]) * 60 + Number(m[2]);
  };
  if (bh && typeof bh === 'object') {
    for (const day of WEEKDAY_KEYS) {
      const h = bh[day];
      if (!h || h.closed) continue;
      const o = toMin(h.open);
      const c = toMin(h.close);
      if (o === null || c === null || c <= o) continue;
      if (openMin === null || o < openMin) openMin = o;
      if (closeMin === null || c > closeMin) closeMin = c;
    }
  }
  if (openMin === null || closeMin === null) return { open: '09:00', close: '18:00' };
  const openH = Math.floor(openMin / 60);
  const closeH = Math.min(24, Math.ceil(closeMin / 60));
  return { open: String(openH).padStart(2, '0') + ':00', close: String(closeH).padStart(2, '0') + ':00' };
}

/** 手動予約で選べる時間の範囲（設定が無ければ営業時間のいちばん広い範囲） */
export function manualHoursRange(config: Pick<FormConfig, 'calendar_settings' | 'manual_form_settings'> | null | undefined): { open: string; close: string } {
  const s = resolveManualFormSettings(config?.manual_form_settings);
  if (s.hoursOpen && s.hoursClose) return { open: s.hoursOpen, close: s.hoursClose };
  return defaultManualHoursRange(config?.calendar_settings);
}

const PERIOD_KEYS = ['min_advance_days', 'min_advance_hours', 'conditional_advance_rules', 'advance_booking_days'];
const HOURS_KEYS = [
  'business_hours',
  'holiday_hours',
  'special_business_days',
  'blocked_times',
  'blocked_time_weekdays',
  'holidays_as_closed',
  'excluded_holiday_types',
  'allow_exceed_business_hours',
];

/** メニュー / オプションの「対応時間設定」を外す（入れ子をたどる） */
function clearTimeWindows(node: unknown, depth = 0): void {
  if (!node || typeof node !== 'object' || depth > 8) return;
  if (Array.isArray(node)) {
    node.forEach((child) => clearTimeWindows(child, depth + 1));
    return;
  }
  const obj = node as Record<string, unknown>;
  if (obj.time_window_enabled === true) obj.time_window_enabled = false;
  for (const value of Object.values(obj)) {
    if (value && typeof value === 'object') clearTimeWindows(value, depth + 1);
  }
}

/** メニュー / オプションの「予約フォームに表示する期間」「予約できる日の期間」を外す（入れ子をたどる。src/lib/menu-availability.ts） */
function clearItemPeriods(node: unknown, depth = 0): void {
  if (!node || typeof node !== 'object' || depth > 8) return;
  if (Array.isArray(node)) {
    node.forEach((child) => clearItemPeriods(child, depth + 1));
    return;
  }
  const obj = node as Record<string, unknown>;
  for (const key of ['display_period', 'booking_period']) {
    const period = obj[key] as { enabled?: unknown } | undefined;
    if (period && typeof period === 'object' && period.enabled === true) period.enabled = false;
  }
  for (const [key, value] of Object.entries(obj)) {
    if (key === 'display_period' || key === 'booking_period') continue;
    if (value && typeof value === 'object') clearItemPeriods(value, depth + 1);
  }
}

/**
 * 手動予約フォームの設定（受付期間の制限を外す / 営業時間外・定休日も選べる）を、フォームの設定に反映する。
 * **渡した config を書き換える**（呼び出し側でコピーしてから渡すこと）。どちらも OFF なら何も変えない。
 */
export function applyManualFormOverrides<T extends Partial<FormConfig>>(config: T): T {
  if (!config || typeof config !== 'object') return config;
  const s = resolveManualFormSettings(config.manual_form_settings);
  if (!s.ignoreBookingPeriod && !s.ignoreBusinessHours) return config;
  const cs = config.calendar_settings as Record<string, unknown> | undefined;
  if (!cs) return config;
  const staff = ((config.staff_selection as { staff?: Array<{ schedule?: Record<string, unknown> }> } | undefined)?.staff) || [];
  const dropStaffKeys = (keys: string[]) => {
    for (const member of staff) {
      if (!member || !member.schedule || typeof member.schedule !== 'object') continue;
      for (const key of keys) delete member.schedule[key];
    }
  };
  const md = cs.multiple_dates_settings as Record<string, unknown> | undefined;

  if (s.ignoreBookingPeriod) {
    cs.min_advance_days = 0;
    cs.min_advance_hours = 0;
    cs.conditional_advance_rules = [];
    cs.advance_booking_days = MANUAL_MAX_ADVANCE_DAYS;
    if (md) md.date_range_days = MANUAL_MAX_ADVANCE_DAYS;
    dropStaffKeys(PERIOD_KEYS);
    // メニュー / オプションごとの期間（表示する期間・予約できる日の期間）も見ない
    clearItemPeriods((config.menu_structure as { categories?: unknown } | undefined)?.categories);
  }

  if (s.ignoreBusinessHours) {
    // 範囲は書き換える前の営業時間から決める
    const range = manualHoursRange(config as Pick<FormConfig, 'calendar_settings' | 'manual_form_settings'>);
    const businessHours: Record<string, { open: string; close: string; closed: boolean }> = {};
    for (const day of WEEKDAY_KEYS) businessHours[day] = { open: range.open, close: range.close, closed: false };
    cs.business_hours = businessHours;
    cs.holiday_hours = { enabled: false, open: range.open, close: range.close };
    cs.special_business_days = [];
    cs.blocked_times = [];
    cs.blocked_time_weekdays = {};
    cs.holidays_as_closed = false;
    cs.allow_exceed_business_hours = true;
    if (md) {
      const weekdayHours: Record<string, { open: string; close: string; closed: boolean }> = {};
      for (let d = 0; d <= 6; d++) weekdayHours[String(d)] = { open: range.open, close: range.close, closed: false };
      md.weekday_hours = weekdayHours;
      md.exclude_weekdays = [];
      md.start_time = range.open;
      md.end_time = range.close;
      md.holiday_hours = { enabled: false, open: range.open, close: range.close };
      md.special_business_days = [];
      md.blocked_times = [];
      md.blocked_time_weekdays = {};
    }
    dropStaffKeys(HOURS_KEYS);
    clearTimeWindows(config.menu_structure);
  }
  return config;
}
