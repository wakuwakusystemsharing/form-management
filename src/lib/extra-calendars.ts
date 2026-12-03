/**
 * カレンダーのタブに出すマイカレンダー（純粋ロジック）
 *
 * - 店舗管理者が、連携中の Google アカウントのマイカレンダーから「この画面に出すもの」を選ぶ（stores.calendar_view_calendars）
 * - 選んだカレンダーは、見る・予定を入れるためのもの。**予約フォームの空きの判定には使わない**
 *   （空きに使うのは、今までどおり 店舗のカレンダー・フォームごとのマイカレンダー・スタッフのカレンダー）
 * - 画面には Google カレンダーの ID（メールアドレスの形）を渡さない。名札（key）でやりとりする
 */

export const EXTRA_CALENDAR_MAX = 10;
export const EXTRA_CALENDAR_NAME_MAX = 100;

export interface ExtraCalendar {
  /** 名札（店舗 ID とカレンダーの ID から作る。画面とのやりとりに使う） */
  key: string;
  /** Google カレンダーの ID（サーバーの中だけ） */
  id: string;
  name: string;
}

const KEY_RE = /^[a-f0-9]{16}$/;

export function isExtraCalendarKey(value: unknown): value is string {
  return typeof value === 'string' && KEY_RE.test(value);
}

/** 保存してある一覧を読む（形のおかしい行は捨てる。同じカレンダーは 1 回。10 個まで） */
export function normalizeExtraCalendars(raw: unknown): ExtraCalendar[] {
  if (!Array.isArray(raw)) return [];
  const out: ExtraCalendar[] = [];
  const seen = new Set<string>();
  for (const v of raw) {
    const r = (v && typeof v === 'object' ? v : {}) as Record<string, unknown>;
    const id = typeof r.id === 'string' ? r.id.trim() : '';
    if (!isExtraCalendarKey(r.key) || !id || id.length > 320 || seen.has(id)) continue;
    seen.add(id);
    out.push({ key: r.key, id, name: (typeof r.name === 'string' ? r.name.trim() : '').slice(0, EXTRA_CALENDAR_NAME_MAX) || 'マイカレンダー' });
    if (out.length >= EXTRA_CALENDAR_MAX) break;
  }
  return out;
}

/** Google アカウントのカレンダー 1 つ（画面に返す形。ID は入れない） */
export interface CalendarChoice {
  key: string;
  name: string;
  /** Google アカウントのメインのカレンダーか */
  primary: boolean;
  /** この画面に出すものとして選んでいるか */
  selected: boolean;
  /** 予約フォームなどですでに使っているカレンダー（選ばなくても画面に出る。外せない） */
  inUse: boolean;
  /** 「このカレンダーは〇〇予約フォームと連携しているカレンダーです」などの説明 */
  note: string;
}

/**
 * 画面から届いた名札の一覧 → 保存する一覧。
 * - Google アカウントにあるカレンダーだけ（無い名札は捨てる）
 * - すでに使っているカレンダー（店舗・フォーム・スタッフ）は保存しない（選ばなくても出るため）
 */
export function pickExtraCalendars(
  keys: unknown,
  available: ReadonlyArray<{ key: string; id: string; name: string }>,
  inUseIds: ReadonlySet<string>
): { ok: true; value: ExtraCalendar[] } | { ok: false; error: string } {
  if (!Array.isArray(keys)) return { ok: false, error: '表示するカレンダーを選んでください' };
  const wanted = new Set(keys.filter(isExtraCalendarKey));
  const value = available.filter((c) => wanted.has(c.key) && !inUseIds.has(c.id)).map((c) => ({ key: c.key, id: c.id, name: c.name.slice(0, EXTRA_CALENDAR_NAME_MAX) || 'マイカレンダー' }));
  if (value.length > EXTRA_CALENDAR_MAX) return { ok: false, error: `追加で表示できるカレンダーは ${EXTRA_CALENDAR_MAX} 個までです` };
  return { ok: true, value };
}

// ---------------------------------------------------------------------------
// 「このカレンダーは〇〇予約フォームと連携しているカレンダーです」
// ---------------------------------------------------------------------------

const quoteNames = (names: string[]) => names.map((n) => `「${n}」`).join('');

/** 予約フォームと連携しているカレンダーの説明 */
export function formLinkNote(formNames: string[]): string {
  const names = [...new Set(formNames.map((n) => (n || '').trim()).filter(Boolean))];
  if (names.length === 0) return '';
  const shown = names.slice(0, 3);
  return `このカレンダーは${quoteNames(shown)}${names.length > shown.length ? ` ほか ${names.length - shown.length} つの` : ''}予約フォームと連携しているカレンダーです`;
}

/** 店舗のカレンダーの説明（formNames = 店舗のカレンダーで空きを見る予約フォーム） */
export function storeCalendarNote(formNames: string[]): string {
  return formLinkNote(formNames) || 'この店舗のカレンダーです（連携している予約フォームは、まだありません）';
}

export function staffCalendarNote(staffNames: string[]): string {
  return `このカレンダーはスタッフ${quoteNames(staffNames)}のカレンダーです（スタッフを選ぶ予約フォームの空きに使います）`;
}

export const EXTRA_CALENDAR_NOTE = 'このカレンダーは、どの予約フォームとも連携していません（予約フォームの空きには影響しません）';

// ---------------------------------------------------------------------------
// 表示・非表示の切り替え（端末ごとに覚える）
// ---------------------------------------------------------------------------

export function hiddenCalendarsStorageKey(storeId: string): string {
  return `reservation_calendar_hidden_${storeId}`;
}

/** 覚えている「隠しているカレンダー」のうち、いまの一覧にあるものだけ */
export function parseHiddenCalendarRefs(raw: string | null | undefined, refs: ReadonlyArray<string>): string[] {
  if (!raw) return [];
  try {
    const list = JSON.parse(raw);
    return Array.isArray(list) ? list.filter((r): r is string => typeof r === 'string' && refs.includes(r)) : [];
  } catch {
    return [];
  }
}

export function toggleHiddenCalendarRef(hidden: ReadonlyArray<string>, ref: string): string[] {
  return hidden.includes(ref) ? hidden.filter((r) => r !== ref) : [...hidden, ref];
}
