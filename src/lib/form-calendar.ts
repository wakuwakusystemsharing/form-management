/**
 * 予約フォームごとの「連携するマイカレンダー」（`config.basic_info.form_calendar`）。
 *
 * 既定では、予約フォームはすべて店舗のカレンダー（`stores.google_calendar_id` = テナント側 店舗ページの
 * 「連携するカレンダーを選択」で選んだもの）に予定を作り、そのカレンダーの予定で空きを判定する。
 * ON にしたフォームは、店舗が連携している Google アカウントの別のマイカレンダーに予定を作り、
 * そのカレンダーの予定で空きを判定する（`include_store_calendar` が ON なら店舗のカレンダーの予定も数える）。
 *
 * - 使えるのは、店舗が自分の Google アカウントを連携している店舗だけ（`google_calendar_source = 'store_oauth'`）。
 *   それ以外の店舗では設定があっても使わない（店舗のカレンダーのまま）
 * - スタッフ選択（スタッフごとのカレンダー）の予約は、今までどおりスタッフのカレンダー。宿泊モードでは使わない
 * - 予定を作ったカレンダーは予約に記録する（`customer_info.event_calendar_id`）。フォームの設定をあとで変えても、
 *   前の予約の変更・キャンセルは、予定を作ったカレンダーに対して行う
 */

export interface FormCalendarSettings {
  enabled: boolean;
  /** 連携するマイカレンダーの ID */
  calendar_id: string;
  /** 編集画面に出す名前（選んだときの名前。判定には使わない） */
  calendar_name?: string;
  /** 店舗のカレンダーの予定も空きの判定に数える（既定 false = このカレンダーの予定だけ） */
  include_store_calendar?: boolean;
}

export interface FormCalendarStore {
  google_calendar_id?: string | null;
  google_calendar_source?: string | null;
}

interface ConfigLike {
  basic_info?: { form_calendar?: unknown } | null;
  calendar_settings?: { booking_mode?: unknown } | null;
}

const CALENDAR_ID_MAX = 300;
const CALENDAR_NAME_MAX = 100;

/** 保存する形に整える（OFF で ID も無いときは undefined = キーを持たない） */
export function sanitizeFormCalendar(raw: unknown): FormCalendarSettings | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const r = raw as Record<string, unknown>;
  const calendarId = typeof r.calendar_id === 'string' ? r.calendar_id.trim().slice(0, CALENDAR_ID_MAX) : '';
  const enabled = r.enabled === true;
  if (!enabled && !calendarId) return undefined;
  const name = typeof r.calendar_name === 'string' ? r.calendar_name.trim().slice(0, CALENDAR_NAME_MAX) : '';
  return {
    enabled,
    calendar_id: calendarId,
    ...(name ? { calendar_name: name } : {}),
    ...(r.include_store_calendar === true ? { include_store_calendar: true } : {}),
  };
}

export interface ResolvedFormCalendar {
  calendarId: string;
  includeStore: boolean;
}

/** そのフォームが自分のマイカレンダーを使うか（使わないときは null = 店舗のカレンダー） */
export function resolveFormCalendar(config: ConfigLike | null | undefined, store: FormCalendarStore | null | undefined): ResolvedFormCalendar | null {
  if (!store || store.google_calendar_source !== 'store_oauth') return null;
  if (config?.calendar_settings?.booking_mode === 'stay') return null;
  const fc = sanitizeFormCalendar(config?.basic_info?.form_calendar);
  if (!fc || !fc.enabled || !fc.calendar_id) return null;
  return { calendarId: fc.calendar_id, includeStore: fc.include_store_calendar === true };
}

/** 予約の予定を作るカレンダー（スタッフのカレンダーに作る予約は、呼び出し側でそちらを優先する） */
export function formEventCalendarId(config: ConfigLike | null | undefined, store: FormCalendarStore | null | undefined): string | null {
  return resolveFormCalendar(config, store)?.calendarId || store?.google_calendar_id || null;
}

/** 空きの判定で予定を数えるカレンダー（重複なし。フォームのカレンダー → 店舗のカレンダーの順） */
export function formAvailabilityCalendarIds(config: ConfigLike | null | undefined, store: FormCalendarStore | null | undefined): string[] {
  const storeId = store?.google_calendar_id || null;
  const fc = resolveFormCalendar(config, store);
  if (!fc) return storeId ? [storeId] : [];
  const ids = [fc.calendarId];
  if (fc.includeStore && storeId && storeId !== fc.calendarId) ids.push(storeId);
  return ids;
}

/** 予約に記録した「予定を作ったカレンダー」（フォームのマイカレンダーに作ったときだけ入っている） */
export function recordedEventCalendarId(reservation: { customer_info?: unknown } | null | undefined): string | null {
  const info = reservation?.customer_info;
  if (!info || typeof info !== 'object' || Array.isArray(info)) return null;
  const v = (info as { event_calendar_id?: unknown }).event_calendar_id;
  return typeof v === 'string' && v.trim() ? v.trim() : null;
}

/**
 * その予約の予定が入っているカレンダー:
 * スタッフのカレンダー → 予約に記録したカレンダー → 店舗のカレンダー
 */
export function reservationEventCalendarId(
  reservation: { staff_calendar_id?: string | null; customer_info?: unknown } | null | undefined,
  storeCalendarId: string | null | undefined
): string | null {
  return reservation?.staff_calendar_id || recordedEventCalendarId(reservation) || storeCalendarId || null;
}

/** お客様のフォームから届いた customer_info から、サーバーだけが書く項目を取り除く */
export function stripServerOnlyCustomerInfo<T extends Record<string, unknown>>(info: T): T {
  if (info && typeof info === 'object' && 'event_calendar_id' in info) {
    const { event_calendar_id: _removed, ...rest } = info as Record<string, unknown>;
    void _removed;
    return rest as T;
  }
  return info;
}
