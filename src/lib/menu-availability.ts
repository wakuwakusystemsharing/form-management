/**
 * メニュー / オプションごとの「いつ選べるか」の設定。
 *
 * 1. 対応時間設定（前からある項目の拡張）
 *    - time_window_mode = 'all'（既定）: 毎日同じ時間帯（time_window_start〜time_window_end）
 *    - time_window_mode = 'weekday'   : 曜日ごと（+ 祝日）に「対応する / しない」と時間帯（いくつでも）
 *      例: 土曜・日曜だけ 8:00〜21:00、平日は対応しない
 *    その項目を選んでいるお客様のカレンダーで、時間帯の外の時間を ✕ にする
 * 2. 予約フォームに表示する期間（display_period）
 *    - 「○月○日 ○時から」「○月○日 ○時まで」（どちらも任意。日本時間）。期間の外では、その項目をフォームに出さない
 * 3. 予約できる日の期間（booking_period）
 *    - 「○月○日から」「○月○日まで」（どちらも任意）。項目は出したまま、カレンダーで選べる予約日をその期間だけにする
 *
 * 対象: メニュー / メニューオプション / カテゴリー共通オプション。
 * 1・3 はカレンダー表示モードのフォームだけ（第三希望日時・宿泊では使わない）。2 はどのモードでも効く。
 * どれもフォームの中の判定で、サーバー側の確認は無い（前からある対応時間設定と同じ）。
 *
 * 生成 HTML には下の MENU_AVAILABILITY_RUNTIME_JS に同じ実装（ma〜）を持つ。**直すときは両方**
 */

export interface MenuTimeRange {
  start: string; // "08:00"
  end: string;   // "21:00"
}

export interface MenuDayWindow {
  enabled: boolean;         // false = この曜日は対応しない
  ranges: MenuTimeRange[];  // 対応する時間帯（いくつでも）
}

export const MENU_WINDOW_WEEKDAYS = ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday'] as const;
export type MenuWindowWeekday = (typeof MENU_WINDOW_WEEKDAYS)[number];
export type MenuWindowDayKey = MenuWindowWeekday | 'holiday';

export const MENU_WINDOW_DAY_LABELS: Record<MenuWindowDayKey, string> = {
  monday: '月',
  tuesday: '火',
  wednesday: '水',
  thursday: '木',
  friday: '金',
  saturday: '土',
  sunday: '日',
  holiday: '祝日',
};

/** Date#getDay()（0 = 日曜）→ 曜日のキー */
const DAY_INDEX_KEYS: MenuWindowWeekday[] = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];

export const MENU_DAY_RANGES_MAX = 5;

export interface MenuPeriod {
  enabled: boolean;
  from?: string;
  until?: string;
}

export interface MenuAvailabilityHost {
  time_window_enabled?: boolean;
  time_window_start?: string;
  time_window_end?: string;
  time_window_mode?: 'all' | 'weekday';
  /** 曜日ごとの対応時間。holiday が無いとき、祝日はその日の曜日の設定を使う */
  time_window_days?: Partial<Record<MenuWindowDayKey, MenuDayWindow>>;
  /** 予約フォームに表示する期間（from / until = "YYYY-MM-DDTHH:MM"。日本時間） */
  display_period?: MenuPeriod;
  /** 予約できる日（予約日）の期間（from / until = "YYYY-MM-DD"） */
  booking_period?: MenuPeriod;
}

/** 分に直した時間帯 */
export interface MinuteRange {
  start: number;
  end: number;
}

const HHMM = /^([0-9]{1,2}):([0-9]{2})$/;
const YMD = /^[0-9]{4}-[0-9]{2}-[0-9]{2}$/;
const YMD_HM = /^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}$/;

/** "HH:MM" → 分（読めなければ null） */
export function parseTimeToMinutes(value: unknown): number | null {
  const m = HHMM.exec(typeof value === 'string' ? value : '');
  if (!m) return null;
  const h = parseInt(m[1], 10);
  const min = parseInt(m[2], 10);
  if (h > 24 || min > 59) return null;
  return h * 60 + min;
}

function toMinuteRanges(ranges: unknown): MinuteRange[] {
  if (!Array.isArray(ranges)) return [];
  const out: MinuteRange[] = [];
  for (const r of ranges) {
    if (!r || typeof r !== 'object') continue;
    const start = parseTimeToMinutes((r as MenuTimeRange).start);
    const end = parseTimeToMinutes((r as MenuTimeRange).end);
    if (start === null || end === null || end <= start) continue;
    out.push({ start, end });
  }
  return out;
}

/**
 * その日に、この項目が対応する時間帯。
 * null = 制限なし（対応時間設定が OFF）/ [] = その日は対応しない
 * @param dayIndex Date#getDay()（0 = 日曜）
 */
export function itemDayRanges(item: MenuAvailabilityHost | null | undefined, dayIndex: number, isHoliday: boolean): MinuteRange[] | null {
  if (!item || item.time_window_enabled !== true) return null;
  const baseStart = parseTimeToMinutes(item.time_window_start);
  const baseEnd = parseTimeToMinutes(item.time_window_end);
  const start = baseStart === null ? 0 : baseStart;
  const end = baseEnd === null ? 24 * 60 : baseEnd;
  // 毎日同じ時間帯（今までどおり。終了が開始より前の設定は「制限なし」として扱う）
  const base: MinuteRange[] | null = end > start ? [{ start, end }] : null;
  if (item.time_window_mode !== 'weekday') return base;
  const days = item.time_window_days;
  if (!days || typeof days !== 'object') return base;
  const key = DAY_INDEX_KEYS[dayIndex];
  const day = (isHoliday && days.holiday) ? days.holiday : days[key];
  if (!day || typeof day !== 'object') return base;
  if (day.enabled !== true) return [];
  return toMinuteRanges(day.ranges);
}

/** 選んでいる項目すべてが、その日のその時刻（分）に対応しているか */
export function isSlotWithinItemWindows(
  items: Array<MenuAvailabilityHost | null | undefined>,
  dayIndex: number,
  isHoliday: boolean,
  slotMin: number
): boolean {
  for (const item of items) {
    const ranges = itemDayRanges(item, dayIndex, isHoliday);
    if (ranges === null) continue;
    if (!ranges.some((r) => slotMin >= r.start && slotMin < r.end)) return false;
  }
  return true;
}

/** 曜日ごとの設定で「祝日」の行を使っている項目があるか（祝日の判定が要るか） */
export function itemsUseHolidayRow(items: Array<MenuAvailabilityHost | null | undefined>): boolean {
  return items.some((item) => !!item && item.time_window_enabled === true && item.time_window_mode === 'weekday' && !!item.time_window_days && !!item.time_window_days.holiday);
}

/** 予約日（"YYYY-MM-DD"）が、この項目の「予約できる日の期間」に入っているか */
export function isDateInBookingPeriod(item: MenuAvailabilityHost | null | undefined, ymd: string): boolean {
  const p = item ? item.booking_period : null;
  if (!p || p.enabled !== true) return true;
  if (typeof p.from === 'string' && YMD.test(p.from) && ymd < p.from) return false;
  if (typeof p.until === 'string' && YMD.test(p.until) && ymd > p.until) return false;
  return true;
}

/** 予約日が、選んでいる項目すべての「予約できる日の期間」に入っているか */
export function isDateBookableForItems(items: Array<MenuAvailabilityHost | null | undefined>, ymd: string): boolean {
  return items.every((item) => isDateInBookingPeriod(item, ymd));
}

/** "YYYY-MM-DDTHH:MM"（日本時間）→ ミリ秒（読めなければ null） */
export function parseJstDateTime(value: unknown): number | null {
  if (typeof value !== 'string' || !YMD_HM.test(value)) return null;
  const ms = Date.parse(value + ':00+09:00');
  return Number.isFinite(ms) ? ms : null;
}

/** いま、この項目を予約フォームに表示するか（表示する期間の外なら false） */
export function isItemDisplayedNow(item: MenuAvailabilityHost | null | undefined, nowMs: number): boolean {
  const p = item ? item.display_period : null;
  if (!p || p.enabled !== true) return true;
  const from = parseJstDateTime(p.from);
  const until = parseJstDateTime(p.until);
  if (from !== null && nowMs < from) return false;
  if (until !== null && nowMs >= until) return false;
  return true;
}

interface CategoryLike {
  menus?: Array<(MenuAvailabilityHost & { id?: string; options?: Array<MenuAvailabilityHost & { id?: string }> }) | null>;
  options?: Array<(MenuAvailabilityHost & { id?: string }) | null>;
}

/** 表示する期間の外にある項目の ID（メニュー / オプション = メニューオプションとカテゴリー共通オプション） */
export function collectPeriodHiddenIds(categories: CategoryLike[] | null | undefined, nowMs: number): { menus: string[]; options: string[] } {
  const menus: string[] = [];
  const options: string[] = [];
  for (const cat of categories || []) {
    if (!cat) continue;
    for (const menu of cat.menus || []) {
      if (!menu) continue;
      if (menu.id && !isItemDisplayedNow(menu, nowMs)) menus.push(menu.id);
      for (const op of menu.options || []) {
        if (op && op.id && !isItemDisplayedNow(op, nowMs)) options.push(op.id);
      }
    }
    for (const op of cat.options || []) {
      if (op && op.id && !isItemDisplayedNow(op, nowMs)) options.push(op.id);
    }
  }
  return { menus, options };
}

/** 表示する期間を設定している項目が 1 つでもあるか */
export function hasDisplayPeriods(categories: CategoryLike[] | null | undefined): boolean {
  const on = (item: MenuAvailabilityHost | null | undefined) => !!item && !!item.display_period && item.display_period.enabled === true;
  return (categories || []).some((cat) => !!cat && (
    (cat.menus || []).some((m) => on(m) || ((m && m.options) || []).some(on)) || (cat.options || []).some(on)
  ));
}

// ---------------------------------------------------------------------------
// 編集画面
// ---------------------------------------------------------------------------

export interface MenuAvailabilityValue {
  timeWindowEnabled: boolean;
  timeWindowStart: string;
  timeWindowEnd: string;
  timeWindowMode: 'all' | 'weekday';
  days: Record<MenuWindowWeekday, MenuDayWindow>;
  /** follow = その日の曜日の設定どおり / custom = 祝日用の時間帯 / off = 祝日は対応しない */
  holidayMode: 'follow' | 'custom' | 'off';
  holidayRanges: MenuTimeRange[];
  displayEnabled: boolean;
  displayFrom: string;
  displayUntil: string;
  bookingEnabled: boolean;
  bookingFrom: string;
  bookingUntil: string;
}

function cleanRanges(ranges: unknown, fallback: MenuTimeRange): MenuTimeRange[] {
  const out: MenuTimeRange[] = [];
  if (Array.isArray(ranges)) {
    for (const r of ranges) {
      if (!r || typeof r !== 'object') continue;
      const start = typeof (r as MenuTimeRange).start === 'string' ? (r as MenuTimeRange).start : '';
      const end = typeof (r as MenuTimeRange).end === 'string' ? (r as MenuTimeRange).end : '';
      out.push({ start, end });
      if (out.length >= MENU_DAY_RANGES_MAX) break;
    }
  }
  return out.length > 0 ? out : [{ ...fallback }];
}

/** 保存済みの項目 → 編集画面の値 */
export function toMenuAvailabilityValue(item: MenuAvailabilityHost | null | undefined): MenuAvailabilityValue {
  const start = item?.time_window_start || '09:00';
  const end = item?.time_window_end || '18:00';
  const base: MenuTimeRange = { start, end };
  const saved = (item?.time_window_days && typeof item.time_window_days === 'object') ? item.time_window_days : {};
  const days = {} as Record<MenuWindowWeekday, MenuDayWindow>;
  for (const key of MENU_WINDOW_WEEKDAYS) {
    const d = saved[key];
    days[key] = d && typeof d === 'object'
      ? { enabled: d.enabled === true, ranges: cleanRanges(d.ranges, base) }
      : { enabled: true, ranges: [{ ...base }] };
  }
  const holiday = saved.holiday;
  return {
    timeWindowEnabled: item?.time_window_enabled === true,
    timeWindowStart: start,
    timeWindowEnd: end,
    timeWindowMode: item?.time_window_mode === 'weekday' ? 'weekday' : 'all',
    days,
    holidayMode: holiday && typeof holiday === 'object' ? (holiday.enabled === true ? 'custom' : 'off') : 'follow',
    holidayRanges: cleanRanges(holiday?.ranges, base),
    displayEnabled: item?.display_period?.enabled === true,
    displayFrom: item?.display_period?.from || '',
    displayUntil: item?.display_period?.until || '',
    bookingEnabled: item?.booking_period?.enabled === true,
    bookingFrom: item?.booking_period?.from || '',
    bookingUntil: item?.booking_period?.until || '',
  };
}

function validRanges(ranges: MenuTimeRange[]): MenuTimeRange[] {
  return ranges.filter((r) => {
    const s = parseTimeToMinutes(r.start);
    const e = parseTimeToMinutes(r.end);
    return s !== null && e !== null && e > s;
  }).slice(0, MENU_DAY_RANGES_MAX);
}

/** 編集画面の値で保存できない所（無ければ null） */
export function validateMenuAvailability(value: MenuAvailabilityValue): string | null {
  if (value.timeWindowEnabled) {
    if (value.timeWindowMode === 'weekday') {
      const rows: Array<{ label: string; enabled: boolean; ranges: MenuTimeRange[] }> = MENU_WINDOW_WEEKDAYS.map((key) => ({
        label: MENU_WINDOW_DAY_LABELS[key] + '曜日',
        enabled: value.days[key].enabled,
        ranges: value.days[key].ranges,
      }));
      if (value.holidayMode === 'custom') rows.push({ label: '祝日', enabled: true, ranges: value.holidayRanges });
      for (const row of rows) {
        if (!row.enabled) continue;
        if (validRanges(row.ranges).length !== row.ranges.length || row.ranges.length === 0) {
          return `対応時間設定の${row.label}の時間帯を確認してください（終了は開始より後の時刻にしてください）`;
        }
      }
      if (!rows.some((row) => row.enabled)) return '対応時間設定で、対応する曜日を 1 つ以上選んでください';
    } else {
      const s = parseTimeToMinutes(value.timeWindowStart);
      const e = parseTimeToMinutes(value.timeWindowEnd);
      if (s === null || e === null || e <= s) return '対応時間設定の終了は、開始より後の時刻にしてください';
    }
  }
  if (value.displayEnabled) {
    if (!value.displayFrom && !value.displayUntil) return '予約フォームに表示する期間の「開始」か「終了」を入れてください';
    const from = value.displayFrom ? parseJstDateTime(value.displayFrom) : null;
    const until = value.displayUntil ? parseJstDateTime(value.displayUntil) : null;
    if ((value.displayFrom && from === null) || (value.displayUntil && until === null)) return '予約フォームに表示する期間の日時を確認してください';
    if (from !== null && until !== null && until <= from) return '予約フォームに表示する期間の終了は、開始より後にしてください';
  }
  if (value.bookingEnabled) {
    if (!value.bookingFrom && !value.bookingUntil) return '予約できる日の期間の「開始」か「終了」を入れてください';
    if ((value.bookingFrom && !YMD.test(value.bookingFrom)) || (value.bookingUntil && !YMD.test(value.bookingUntil))) return '予約できる日の期間の日付を確認してください';
    if (value.bookingFrom && value.bookingUntil && value.bookingUntil < value.bookingFrom) return '予約できる日の期間の終了は、開始と同じ日か後の日にしてください';
  }
  return null;
}

/** 編集画面の値 → 保存する項目（OFF のものはキーを持たない） */
export function menuAvailabilityFieldsToSave(value: MenuAvailabilityValue): MenuAvailabilityHost {
  const out: MenuAvailabilityHost = {
    time_window_enabled: undefined,
    time_window_start: undefined,
    time_window_end: undefined,
    time_window_mode: undefined,
    time_window_days: undefined,
    display_period: undefined,
    booking_period: undefined,
  };
  if (value.timeWindowEnabled) {
    out.time_window_enabled = true;
    out.time_window_start = value.timeWindowStart;
    out.time_window_end = value.timeWindowEnd;
    if (value.timeWindowMode === 'weekday') {
      out.time_window_mode = 'weekday';
      const days: Partial<Record<MenuWindowDayKey, MenuDayWindow>> = {};
      for (const key of MENU_WINDOW_WEEKDAYS) {
        const d = value.days[key];
        days[key] = { enabled: d.enabled, ranges: validRanges(d.ranges) };
      }
      if (value.holidayMode === 'custom') days.holiday = { enabled: true, ranges: validRanges(value.holidayRanges) };
      else if (value.holidayMode === 'off') days.holiday = { enabled: false, ranges: [] };
      out.time_window_days = days;
    }
  }
  if (value.displayEnabled && (value.displayFrom || value.displayUntil)) {
    out.display_period = {
      enabled: true,
      ...(value.displayFrom ? { from: value.displayFrom } : {}),
      ...(value.displayUntil ? { until: value.displayUntil } : {}),
    };
  }
  if (value.bookingEnabled && (value.bookingFrom || value.bookingUntil)) {
    out.booking_period = {
      enabled: true,
      ...(value.bookingFrom ? { from: value.bookingFrom } : {}),
      ...(value.bookingUntil ? { until: value.bookingUntil } : {}),
    };
  }
  return out;
}

// ---------------------------------------------------------------------------
// 「この予約フォームの営業時間設定を反映」
// ---------------------------------------------------------------------------

/** 営業時間・ルールの設定のうち、営業時間に関わる所だけ */
export interface BusinessHoursSource {
  booking_mode?: string;
  /** カレンダー表示モードの営業時間（monday〜sunday） */
  business_hours?: Record<string, { open?: string; close?: string; closed?: boolean } | undefined> | null;
  holiday_hours?: { enabled?: boolean; open?: string; close?: string } | null;
  /** 第三希望日時モードの受付時間（"0" = 日曜 〜 "6" = 土曜） */
  multiple_dates_settings?: {
    weekday_hours?: Record<string, { open?: string; close?: string; closed?: boolean } | undefined> | null;
    holiday_hours?: { enabled?: boolean; open?: string; close?: string } | null;
  } | null;
}

/**
 * その予約フォームの営業時間設定（営業時間・ルール → 日時選択モードの営業時間）を、対応時間設定に入れる。
 * - 曜日ごとの設定にする（定休日 = 「対応しない」。営業日 = 開始〜終了の時間帯 1 つ）
 * - 祝日: 祝日の営業時間が ON ならその時間帯、OFF なら「その日の曜日の設定どおり」
 * - 日時選択モードが第三希望日時のフォームでは、そのモードの曜日別の受付時間を使う
 * - 表示する期間・予約できる日の期間は変えない
 * 営業している曜日が 1 つも無い・時刻が読めないときは error を返す（値は変えない）
 */
export function applyBusinessHoursToAvailability(
  value: MenuAvailabilityValue,
  source: BusinessHoursSource | null | undefined
): { ok: true; value: MenuAvailabilityValue } | { ok: false; error: string } {
  const multiple = source?.booking_mode === 'multiple_dates';
  const hours = multiple ? source?.multiple_dates_settings?.weekday_hours : source?.business_hours;
  const holiday = multiple ? source?.multiple_dates_settings?.holiday_hours : source?.holiday_hours;
  if (!hours || typeof hours !== 'object') return { ok: false, error: 'この予約フォームには、営業時間が設定されていません（「営業時間・ルール」で設定してください）' };
  const days = {} as Record<MenuWindowWeekday, MenuDayWindow>;
  let earliest: number | null = null;
  let latest: number | null = null;
  let earliestText = '';
  let latestText = '';
  for (const key of MENU_WINDOW_WEEKDAYS) {
    // 第三希望日時モードは Date#getDay() の数字がキー
    const day = hours[multiple ? String(DAY_INDEX_KEYS.indexOf(key)) : key];
    const start = parseTimeToMinutes(day?.open);
    const end = parseTimeToMinutes(day?.close);
    if (!day || day.closed === true || start === null || end === null || end <= start) {
      days[key] = { enabled: false, ranges: [{ start: value.timeWindowStart, end: value.timeWindowEnd }] };
      continue;
    }
    days[key] = { enabled: true, ranges: [{ start: day.open as string, end: day.close as string }] };
    if (earliest === null || start < earliest) { earliest = start; earliestText = day.open as string; }
    if (latest === null || end > latest) { latest = end; latestText = day.close as string; }
  }
  if (earliest === null || latest === null) return { ok: false, error: 'この予約フォームの営業時間設定に、営業している曜日がありません' };
  const hStart = parseTimeToMinutes(holiday?.open);
  const hEnd = parseTimeToMinutes(holiday?.close);
  const holidayOn = !!holiday && holiday.enabled === true && hStart !== null && hEnd !== null && hEnd > hStart;
  return {
    ok: true,
    value: {
      ...value,
      timeWindowEnabled: true,
      timeWindowMode: 'weekday',
      // 「毎日同じ時間帯」に切り替えたときのために、いちばん広い範囲を入れておく
      timeWindowStart: earliestText,
      timeWindowEnd: latestText,
      days,
      holidayMode: holidayOn ? 'custom' : 'follow',
      holidayRanges: holidayOn ? [{ start: holiday!.open as string, end: holiday!.close as string }] : value.holidayRanges,
    },
  };
}

function formatYmdJa(ymd: string): string {
  const [y, m, d] = ymd.split('-').map((v) => parseInt(v, 10));
  return `${y}年${m}月${d}日`;
}

/** 一覧などに出す短い説明（設定が無ければ空の配列） */
export function describeMenuAvailability(item: MenuAvailabilityHost | null | undefined): string[] {
  const out: string[] = [];
  if (!item) return out;
  const dp = item.display_period;
  if (dp && dp.enabled === true && (dp.from || dp.until)) {
    const f = (v?: string) => (v && YMD_HM.test(v) ? `${formatYmdJa(v.slice(0, 10))} ${v.slice(11)}` : '');
    out.push(`表示: ${f(dp.from)}〜${f(dp.until)}`);
  }
  const bp = item.booking_period;
  if (bp && bp.enabled === true && (bp.from || bp.until)) {
    const f = (v?: string) => (v && YMD.test(v) ? formatYmdJa(v) : '');
    out.push(`予約日: ${f(bp.from)}〜${f(bp.until)}`);
  }
  return out;
}

// ---------------------------------------------------------------------------
// 生成 HTML に埋め込む JS（上の TS 版と同じ実装。バッククォート・バックスラッシュは使わない）
// ---------------------------------------------------------------------------

export const MENU_AVAILABILITY_RUNTIME_JS = `
var MA_DAY_KEYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
function maParseMin(value) {
    var m = /^([0-9]{1,2}):([0-9]{2})$/.exec(typeof value === 'string' ? value : '');
    if (!m) return null;
    var h = parseInt(m[1], 10);
    var min = parseInt(m[2], 10);
    if (h > 24 || min > 59) return null;
    return h * 60 + min;
}
function maRanges(ranges) {
    var out = [];
    if (!Array.isArray(ranges)) return out;
    for (var i = 0; i < ranges.length; i++) {
        var r = ranges[i];
        if (!r || typeof r !== 'object') continue;
        var start = maParseMin(r.start);
        var end = maParseMin(r.end);
        if (start === null || end === null || end <= start) continue;
        out.push({ start: start, end: end });
    }
    return out;
}
function maDayRanges(item, dayIndex, isHoliday) {
    if (!item || item.time_window_enabled !== true) return null;
    var baseStart = maParseMin(item.time_window_start);
    var baseEnd = maParseMin(item.time_window_end);
    var start = baseStart === null ? 0 : baseStart;
    var end = baseEnd === null ? 24 * 60 : baseEnd;
    var base = end > start ? [{ start: start, end: end }] : null;
    if (item.time_window_mode !== 'weekday') return base;
    var days = item.time_window_days;
    if (!days || typeof days !== 'object') return base;
    var day = (isHoliday && days.holiday) ? days.holiday : days[MA_DAY_KEYS[dayIndex]];
    if (!day || typeof day !== 'object') return base;
    if (day.enabled !== true) return [];
    return maRanges(day.ranges);
}
function maSlotWithin(items, dayIndex, isHoliday, slotMin) {
    for (var i = 0; i < items.length; i++) {
        var ranges = maDayRanges(items[i], dayIndex, isHoliday);
        if (ranges === null) continue;
        var ok = false;
        for (var j = 0; j < ranges.length; j++) {
            if (slotMin >= ranges[j].start && slotMin < ranges[j].end) { ok = true; break; }
        }
        if (!ok) return false;
    }
    return true;
}
function maUsesHolidayRow(items) {
    for (var i = 0; i < items.length; i++) {
        var item = items[i];
        if (item && item.time_window_enabled === true && item.time_window_mode === 'weekday' && item.time_window_days && item.time_window_days.holiday) return true;
    }
    return false;
}
function maDateInPeriod(item, ymd) {
    var p = item ? item.booking_period : null;
    if (!p || p.enabled !== true) return true;
    var re = /^[0-9]{4}-[0-9]{2}-[0-9]{2}$/;
    if (typeof p.from === 'string' && re.test(p.from) && ymd < p.from) return false;
    if (typeof p.until === 'string' && re.test(p.until) && ymd > p.until) return false;
    return true;
}
function maDateBookable(items, ymd) {
    for (var i = 0; i < items.length; i++) {
        if (!maDateInPeriod(items[i], ymd)) return false;
    }
    return true;
}
function maParseJst(value) {
    if (typeof value !== 'string' || !/^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}$/.test(value)) return null;
    var ms = Date.parse(value + ':00+09:00');
    return isFinite(ms) ? ms : null;
}
function maIsDisplayed(item, nowMs) {
    var p = item ? item.display_period : null;
    if (!p || p.enabled !== true) return true;
    var from = maParseJst(p.from);
    var until = maParseJst(p.until);
    if (from !== null && nowMs < from) return false;
    if (until !== null && nowMs >= until) return false;
    return true;
}
function maPeriodHidden(categories, nowMs) {
    var menus = [];
    var options = [];
    (categories || []).forEach(function (cat) {
        if (!cat) return;
        (cat.menus || []).forEach(function (menu) {
            if (!menu) return;
            if (menu.id && !maIsDisplayed(menu, nowMs)) menus.push(menu.id);
            (menu.options || []).forEach(function (op) {
                if (op && op.id && !maIsDisplayed(op, nowMs)) options.push(op.id);
            });
        });
        (cat.options || []).forEach(function (op) {
            if (op && op.id && !maIsDisplayed(op, nowMs)) options.push(op.id);
        });
    });
    return { menus: menus, options: options };
}
`;
