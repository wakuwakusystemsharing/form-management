/**
 * カレンダーの「予定」（予約以外の予定）の色（純粋ロジック）
 *
 * - 予定ごとの色: Google カレンダーの予定の色（colorId 1〜11）をそのまま使う = Google カレンダー側でも同じ色で見える。
 *   このシステムの DB には保存しない
 * - カレンダーごとの色: 店舗のカレンダーは灰色（今までどおり）。フォームごとのマイカレンダー・スタッフのカレンダーには、
 *   一覧の順に色を割り当てる（画面の中だけの色。Google カレンダー側の色とは別）
 * - 色を選んだ予定は、その色を優先する。選んでいない予定は、カレンダーの色
 * - 予約の帯の色（確認済み = 緑 / 保留中 = 黄 / 完了 = 灰）と、外部予約の紫は変えない
 */

export interface CalendarColor {
  bg: string;
  border: string;
  text: string;
}

/** 予定ごとに選べる色（id = Google カレンダーの colorId）。文字が読めるよう、薄い背景 + 濃い文字にする */
export const EVENT_COLORS: Array<CalendarColor & { id: string; label: string }> = [
  { id: '11', label: '赤', bg: '#fde2e1', border: '#f1aba7', text: '#8f1d18' },
  { id: '4', label: 'ピンク', bg: '#fce4ec', border: '#f2abc3', text: '#8e2450' },
  { id: '6', label: 'オレンジ', bg: '#fde8d3', border: '#f3bd8a', text: '#8a4208' },
  { id: '5', label: '黄', bg: '#fdf3c4', border: '#e8cf6b', text: '#6e5606' },
  { id: '2', label: '黄緑', bg: '#e1f3e3', border: '#a3d6a9', text: '#1f6630' },
  { id: '10', label: '緑', bg: '#d8ecdb', border: '#8fc59a', text: '#14532d' },
  { id: '7', label: '水色', bg: '#dcf0f7', border: '#96cfe3', text: '#0d566e' },
  { id: '9', label: '青', bg: '#dde6fb', border: '#a3b9ef', text: '#1e3a8a' },
  { id: '1', label: '薄紫', bg: '#e7e5fb', border: '#b6b1ee', text: '#3f378f' },
  { id: '3', label: '紫', bg: '#eedcf5', border: '#cc9fe0', text: '#6b2186' },
  { id: '8', label: '灰', bg: '#e5e7eb', border: '#b9bec7', text: '#374151' },
];

const BY_ID = new Map(EVENT_COLORS.map((c) => [c.id, c]));

export function isEventColorId(value: unknown): value is string {
  return typeof value === 'string' && BY_ID.has(value);
}

export function eventColor(id: string | null | undefined): CalendarColor | null {
  const c = id ? BY_ID.get(id) : undefined;
  return c ? { bg: c.bg, border: c.border, text: c.text } : null;
}

export function eventColorLabel(id: string | null | undefined): string {
  return (id && BY_ID.get(id)?.label) || '';
}

/** カレンダーごとの色に使う順番（となり合う色が似ないように並べる。赤は「休み」に使われやすいので入れない） */
const CALENDAR_COLOR_ORDER = ['9', '10', '6', '3', '7', '4', '5', '1', '2'];

/**
 * カレンダーの名札（ref）→ 色。店舗のカレンダーは null（= 灰色。今までどおり）。
 * 一覧の順に割り当てるので、カレンダーの並びが変わらないかぎり同じ色になる
 */
export function buildCalendarColorMap(targets: ReadonlyArray<{ ref: string; kind?: string }>): Record<string, CalendarColor | null> {
  const out: Record<string, CalendarColor | null> = {};
  let n = 0;
  for (const t of targets) {
    if (!t || !t.ref || t.ref in out) continue;
    if (t.kind === 'store' || t.ref === 'store') {
      out[t.ref] = null;
      continue;
    }
    out[t.ref] = eventColor(CALENDAR_COLOR_ORDER[n % CALENDAR_COLOR_ORDER.length]);
    n += 1;
  }
  return out;
}

/** その予定の帯の色。予定ごとの色 → カレンダーの色 → null（灰色） */
export function resolveBusyColor(info: { color?: string | null; ref?: string } | null | undefined, calendarColors: Record<string, CalendarColor | null>): CalendarColor | null {
  if (!info) return null;
  return eventColor(info.color) || (info.ref ? calendarColors[info.ref] ?? null : null);
}
