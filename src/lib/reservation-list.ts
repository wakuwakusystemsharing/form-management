/**
 * 予約管理タブの予約一覧（まとまり・絞り込み・日付ごとの並び）。
 *
 * 純粋ロジック。日付は文字列（YYYY-MM-DD）のまま扱う（`new Date('2026-12-02')` は使わない）。
 */
import { addDays, weekdayOf } from './reservation-calendar';

/** 一覧に出す予約の、ここで使う項目だけ */
export interface ReservationListItem {
  id: string;
  form_id?: string | null;
  reservation_date?: string | null;
  reservation_time?: string | null;
  status?: string | null;
  /** 宿泊の予約のチェックアウト日 */
  checkout_date?: string | null;
  /** 外部予約メール連携で入った予約 */
  is_external?: boolean;
  menu_name?: string | null;
  submenu_name?: string | null;
  selected_menus?: unknown;
  selected_options?: unknown;
  customer_info?: unknown;
}

export type ReservationScope = 'upcoming' | 'past' | 'cancelled' | 'all';

export const RESERVATION_SCOPES: Array<{ id: ReservationScope; label: string }> = [
  { id: 'upcoming', label: 'これから' },
  { id: 'past', label: '過去' },
  { id: 'cancelled', label: 'キャンセル' },
  { id: 'all', label: 'すべて' },
];

/** フォームの絞り込みの値（'all' = すべて / 'external' = 外部予約メール連携 / それ以外 = フォーム ID） */
export type ReservationFormFilter = string;

const YMD = /^\d{4}-\d{2}-\d{2}/;
const WEEKDAYS = ['日', '月', '火', '水', '木', '金', '土'];

/** 予約日（YYYY-MM-DD）。読めなければ空文字 */
export function reservationDateOf(r: ReservationListItem): string {
  const raw = typeof r.reservation_date === 'string' ? r.reservation_date : '';
  return YMD.test(raw) ? raw.slice(0, 10) : '';
}

/** 予約が終わる日（宿泊はチェックアウト日。それ以外は予約日） */
function endDateOf(r: ReservationListItem): string {
  const start = reservationDateOf(r);
  const out = typeof r.checkout_date === 'string' && YMD.test(r.checkout_date) ? r.checkout_date.slice(0, 10) : '';
  return out && out > start ? out : start;
}

/** その予約が、どのまとまりに入るか（'all' は返さない） */
export function reservationScopeOf(r: ReservationListItem, today: string): Exclude<ReservationScope, 'all'> {
  if (r.status === 'cancelled') return 'cancelled';
  const end = endDateOf(r);
  if (!end) return 'past';
  return end >= today ? 'upcoming' : 'past';
}

function matchesForm(r: ReservationListItem, formId: ReservationFormFilter): boolean {
  if (!formId || formId === 'all') return true;
  if (formId === 'external') return r.is_external === true;
  return !r.is_external && r.form_id === formId;
}

/** まとまりごとの件数（フォームの絞り込みを掛けたあと） */
export function countReservationScopes(
  list: ReservationListItem[],
  today: string,
  formId: ReservationFormFilter
): Record<ReservationScope, number> {
  const counts: Record<ReservationScope, number> = { upcoming: 0, past: 0, cancelled: 0, all: 0 };
  for (const r of list) {
    if (!matchesForm(r, formId)) continue;
    counts[reservationScopeOf(r, today)] += 1;
    counts.all += 1;
  }
  return counts;
}

/** まとまりとフォームで絞り込む（並びは変えない） */
export function filterReservationList<T extends ReservationListItem>(
  list: T[],
  options: { scope: ReservationScope; formId: ReservationFormFilter; today: string }
): T[] {
  return list.filter(
    (r) => matchesForm(r, options.formId) && (options.scope === 'all' || reservationScopeOf(r, options.today) === options.scope)
  );
}

/** 日付の見出し。今日・明日・昨日は言葉で出し、月日を添える */
export function reservationDayLabel(date: string, today: string): { label: string; sub: string } {
  const [y, m, d] = date.split('-').map(Number);
  const wd = WEEKDAYS[weekdayOf(date)];
  const short = `${m}/${d}（${wd}）`;
  if (date === today) return { label: '今日', sub: short };
  if (date === addDays(today, 1)) return { label: '明日', sub: short };
  if (date === addDays(today, -1)) return { label: '昨日', sub: short };
  const sameYear = date.slice(0, 4) === today.slice(0, 4);
  return { label: `${sameYear ? '' : `${y}年`}${m}月${d}日（${wd}）`, sub: '' };
}

export interface ReservationDayGroup<T> {
  /** YYYY-MM-DD。日付の無い予約のまとまりは空文字 */
  date: string;
  label: string;
  sub: string;
  items: T[];
}

function timeKey(r: ReservationListItem): string {
  return typeof r.reservation_time === 'string' ? r.reservation_time.slice(0, 5) : '';
}

/**
 * 予約日ごとにまとめる。
 * order = 'asc'（近い日から）/ 'desc'（新しい日から）。同じ日の中は、どちらでも早い時刻から。
 * 日付の無い予約は「日付なし」として最後に置く。
 */
export function groupReservationsByDay<T extends ReservationListItem>(
  list: T[],
  options: { today: string; order: 'asc' | 'desc' }
): ReservationDayGroup<T>[] {
  const byDate = new Map<string, T[]>();
  for (const r of list) {
    const date = reservationDateOf(r);
    const bucket = byDate.get(date);
    if (bucket) bucket.push(r);
    else byDate.set(date, [r]);
  }
  const dates = [...byDate.keys()].filter((d) => d !== '').sort();
  if (options.order === 'desc') dates.reverse();
  const groups: ReservationDayGroup<T>[] = dates.map((date) => ({
    date,
    ...reservationDayLabel(date, options.today),
    items: sortByTime(byDate.get(date) ?? []),
  }));
  const undated = byDate.get('');
  if (undated && undated.length > 0) groups.push({ date: '', label: '日付なし', sub: '', items: sortByTime(undated) });
  return groups;
}

function sortByTime<T extends ReservationListItem>(items: T[]): T[] {
  // 同じ時刻は元の順のまま（Array.prototype.sort は安定）
  return [...items].sort((a, b) => (timeKey(a) < timeKey(b) ? -1 : timeKey(a) > timeKey(b) ? 1 : 0));
}

function asArray(value: unknown): Array<Record<string, unknown>> {
  return Array.isArray(value) ? value.filter((v): v is Record<string, unknown> => !!v && typeof v === 'object') : [];
}

/** 一覧の行に出すメニューの文字（無ければ空文字） */
export function reservationMenuText(r: ReservationListItem): string {
  const fromMenus = asArray(r.selected_menus)
    .map((m) => (typeof m.menu_name === 'string' && m.menu_name ? m.menu_name : typeof m.name === 'string' ? m.name : ''))
    .filter(Boolean)
    .join(', ');
  const base = (typeof r.menu_name === 'string' && r.menu_name) || fromMenus;
  if (!base) return '';
  return typeof r.submenu_name === 'string' && r.submenu_name ? `${base} - ${r.submenu_name}` : base;
}

/** 所要時間（分）。合計時間 → メニューとオプションの合計 → 分からなければ null */
export function reservationDurationMinutes(r: ReservationListItem): number | null {
  const info = r.customer_info && typeof r.customer_info === 'object' ? (r.customer_info as Record<string, unknown>) : {};
  const total = Number(info.total_duration);
  if (Number.isFinite(total) && total > 0) return total;
  const sum = [...asArray(r.selected_menus), ...asArray(r.selected_options)].reduce((acc, x) => {
    const n = Number(x.duration);
    return acc + (Number.isFinite(n) && n > 0 ? n : 0);
  }, 0);
  return sum > 0 ? sum : null;
}

export type ReservationView = 'list' | 'forms' | 'analytics';

/** URL の view から、出す画面を決める（フォーム管理を出していない店舗では forms は一覧） */
export function resolveReservationView(view: string | null | undefined, canSeeForms: boolean): ReservationView {
  if (view === 'analytics') return 'analytics';
  if (view === 'forms' && canSeeForms) return 'forms';
  return 'list';
}

/**
 * 日付ごとの並びと同じ順に、1 列に並べる（「さらに表示」で先頭から切り出すため。
 * 切り出してから並べると、「これから」で近い予約ではなく遠い予約が先に出てしまう）
 */
export function sortReservationList<T extends ReservationListItem>(list: T[], options: { today: string; order: 'asc' | 'desc' }): T[] {
  return groupReservationsByDay(list, options).flatMap((g) => g.items);
}
