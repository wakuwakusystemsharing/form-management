/**
 * カレンダーの「予定」（予約以外の予定 = 休み・私用・外出など）の純粋ロジック
 *
 * - 予定の保存先は Google カレンダー（新しい保存先は無い）。予定を入れると、その時間は予約フォームで ✕ になる
 *   （空きの判定は、今までどおり Google カレンダーの予定で行う）
 * - 画面には Google カレンダーの ID（メールアドレス）を渡さない。代わりに「どのカレンダーか」の名札（ref）を渡し、
 *   サーバーが名札からカレンダーを引き直す（resolveEventCalendar）
 *     store        … 店舗のカレンダー
 *     form:{ID}    … 予約フォームごとのマイカレンダー
 *     staff:{名前} … スタッフのカレンダー
 * - 予定の中身（タイトル・メモ）を画面に返すかどうかは店舗ごとの設定（admin_visible_options.calendar_event_titles）。
 *   このシステムから入れた予定（NAS_EVENT_MARK の印つき）は、設定に関係なく中身を返す
 */
import { WEEKDAY_LABELS, addDays, diffDays, isValidYmd, parseYmd, timeToMinutes, weekdayOf, type GoogleEventInput } from '@/lib/reservation-calendar';
import { isEventColorId } from '@/lib/calendar-colors';
import { EXTRA_CALENDAR_NOTE, formLinkNote, staffCalendarNote, storeCalendarNote } from '@/lib/extra-calendars';

export const CALENDAR_EVENT_TITLE_MAX = 100;
export const CALENDAR_EVENT_MEMO_MAX = 1000;
/** 1 つの予定の長さの上限（日）。入力まちがいで何か月も ✕ にしないため */
export const CALENDAR_EVENT_MAX_DAYS = 62;
/** タイトルを入れなかったときの名前 */
export const CALENDAR_EVENT_DEFAULT_TITLE = '予定';
/** このシステムから入れた予定の印（Google カレンダーの extendedProperties.private のキー） */
export const NAS_EVENT_MARK = 'nas_event';

// ---------------------------------------------------------------------------
// カレンダーの名札（ref）
// ---------------------------------------------------------------------------

export type EventCalendarKind = 'store' | 'form' | 'staff' | 'extra';

export interface EventCalendar {
  ref: string;
  kind: EventCalendarKind;
  /** サーバーの中だけで使う。画面には返さない */
  calendarId: string;
  /** 画面に出す名前（店舗のカレンダー / フォーム名 / スタッフ名） */
  label: string;
  /** スタッフのカレンダーのときの、スタッフ名（同じカレンダーを使うスタッフが複数いることがある） */
  names?: string[];
  /** 「このカレンダーは〇〇予約フォームと連携しているカレンダーです」などの説明 */
  note?: string;
}

export const STORE_CALENDAR_REF = 'store';
export const STORE_CALENDAR_LABEL = '店舗のカレンダー';

/**
 * その店舗で予定を読み書きできるカレンダーの一覧（店舗 → フォームごとのマイカレンダー → スタッフ → 追加で表示するマイカレンダー の順。同じカレンダーは 1 回だけ）
 * - storeFormNames = 店舗のカレンダーで空きを見る予約フォームの名前（説明に使う）
 * - extraCalendars = 店舗管理者が「表示するカレンダー」で選んだマイカレンダー（空きには使わない）
 */
export function buildEventCalendars(input: {
  storeCalendarId?: string | null;
  formCalendars?: Array<{ formId: string; formName?: string | null; calendarId: string }>;
  staffCalendars?: Array<{ calendarId: string; names: string[] }>;
  storeFormNames?: string[];
  extraCalendars?: Array<{ key: string; calendarId: string; name: string }>;
}): EventCalendar[] {
  const out: EventCalendar[] = [];
  const seen = new Set<string>();
  const storeCalendarId = (input.storeCalendarId || '').trim();
  if (storeCalendarId) {
    out.push({ ref: STORE_CALENDAR_REF, kind: 'store', calendarId: storeCalendarId, label: STORE_CALENDAR_LABEL, note: storeCalendarNote(input.storeFormNames || []) });
    seen.add(storeCalendarId);
  }
  for (const f of input.formCalendars || []) {
    if (!f || !f.formId || !f.calendarId || seen.has(f.calendarId)) continue;
    seen.add(f.calendarId);
    // 同じマイカレンダーを使うフォームが複数あるときは、説明にすべての名前を出す
    const sharing = (input.formCalendars || []).filter((o) => o && o.calendarId === f.calendarId).map((o) => o.formName || 'フォーム');
    out.push({ ref: `form:${f.formId}`, kind: 'form', calendarId: f.calendarId, label: `${f.formName || 'フォーム'}のカレンダー`, note: formLinkNote(sharing) });
  }
  for (const s of input.staffCalendars || []) {
    if (!s || !s.calendarId || !Array.isArray(s.names) || s.names.length === 0 || seen.has(s.calendarId)) continue;
    seen.add(s.calendarId);
    out.push({ ref: `staff:${s.names[0]}`, kind: 'staff', calendarId: s.calendarId, label: `${s.names.join('・')}（スタッフ）`, names: [...s.names], note: staffCalendarNote(s.names) });
  }
  for (const x of input.extraCalendars || []) {
    if (!x || !x.key || !x.calendarId || seen.has(x.calendarId)) continue;
    seen.add(x.calendarId);
    out.push({ ref: `extra:${x.key}`, kind: 'extra', calendarId: x.calendarId, label: x.name || 'マイカレンダー', note: EXTRA_CALENDAR_NOTE });
  }
  return out;
}

/** 名札 → カレンダー。その店舗の一覧に無い名札は null（ほかの店舗のカレンダーを読み書きさせない） */
export function resolveEventCalendar(calendars: EventCalendar[], ref: unknown): EventCalendar | null {
  if (typeof ref !== 'string' || !ref) return null;
  return calendars.find((c) => c.ref === ref) || null;
}

/** 画面に返す形（カレンダーの ID を落とす） */
export function toEventTargets(calendars: EventCalendar[]): Array<{ ref: string; kind: EventCalendarKind; label: string; names?: string[]; note?: string }> {
  return calendars.map((c) => ({ ref: c.ref, kind: c.kind, label: c.label, ...(c.names ? { names: c.names } : {}), ...(c.note ? { note: c.note } : {}) }));
}

// ---------------------------------------------------------------------------
// 入力の検証
// ---------------------------------------------------------------------------

/** 画面から届く予定の内容。終日のとき end_date は「その日を含む」最後の日 */
export interface CalendarEventInput {
  title?: string;
  memo?: string;
  all_day: boolean;
  start_date: string;
  /** "HH:MM"。終日のときは使わない */
  start_time?: string;
  end_date: string;
  end_time?: string;
  /** くり返し（入れるときだけ。変更では使わない） */
  repeat?: EventRepeat;
  /** 予定の色（Google カレンダーの colorId）。'' = 色なし（カレンダーの色）。届かなかったときは変えない */
  color?: string;
}

export type CalendarEventValidation = { ok: true; value: CalendarEventInput } | { ok: false; error: string };

function cleanText(value: unknown, max: number): string | undefined {
  if (typeof value !== 'string') return undefined;
  return value.replace(/\r\n/g, '\n').trim().slice(0, max);
}

function hhmm(value: unknown): string | null {
  const min = timeToMinutes(value);
  if (min === null || min < 0 || min >= 1440) return null;
  return `${String(Math.floor(min / 60)).padStart(2, '0')}:${String(min % 60).padStart(2, '0')}`;
}

/**
 * 予定の入力を確かめて整える。
 * - タイトル・メモは「届いたときだけ」値に入れる（変更のとき、届かなかった項目はそのままにするため）
 * - 終日: 開始日 <= 終了日 / 時間あり: 開始 < 終了（日をまたいでもよい）
 */
export function validateCalendarEventInput(raw: unknown): CalendarEventValidation {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const allDay = r.all_day === true;
  const startDate = r.start_date;
  const endDate = r.end_date === undefined || r.end_date === null || r.end_date === '' ? startDate : r.end_date;
  if (!isValidYmd(startDate) || !isValidYmd(endDate)) return { ok: false, error: '日付を正しく入力してください' };
  if (endDate < startDate) return { ok: false, error: '終了は開始より後にしてください' };
  if (endDate > addDays(startDate, CALENDAR_EVENT_MAX_DAYS)) return { ok: false, error: `予定の長さは ${CALENDAR_EVENT_MAX_DAYS} 日までです` };

  const value: CalendarEventInput = { all_day: allDay, start_date: startDate, end_date: endDate };
  if (!allDay) {
    const start = hhmm(r.start_time);
    const end = hhmm(r.end_time);
    if (!start || !end) return { ok: false, error: '時刻を正しく入力してください' };
    if (startDate === endDate && end <= start) return { ok: false, error: '終了は開始より後にしてください' };
    value.start_time = start;
    value.end_time = end;
  }
  const title = cleanText(r.title, CALENDAR_EVENT_TITLE_MAX);
  if (title !== undefined) value.title = title;
  const memo = cleanText(r.memo, CALENDAR_EVENT_MEMO_MAX);
  if (memo !== undefined) value.memo = memo;
  if (r.color !== undefined && r.color !== null) {
    if (r.color !== '' && !isEventColorId(r.color)) return { ok: false, error: '色を選び直してください' };
    value.color = r.color as string;
  }
  const repeat = validateEventRepeat(r.repeat, value);
  if (!repeat.ok) return { ok: false, error: repeat.error };
  if (repeat.value) value.repeat = repeat.value;
  return { ok: true, value };
}

// ---------------------------------------------------------------------------
// くり返しの予定（毎週の定休・昼休みなど）
// ---------------------------------------------------------------------------

export type EventRepeatFreq = 'daily' | 'weekly' | 'monthly';

export interface EventRepeat {
  freq: EventRepeatFreq;
  /** 毎週のときの曜日（0 = 日 〜 6 = 土）。開始日の曜日は必ず入る */
  weekdays?: number[];
  /** この日まで（その日を含む）。無ければ、期限なし */
  until?: string;
}

export const EVENT_REPEAT_OPTIONS: Array<{ id: EventRepeatFreq; label: string }> = [
  { id: 'daily', label: '毎日' },
  { id: 'weekly', label: '毎週' },
  { id: 'monthly', label: '毎月' },
];
/** 「いつまで」に選べるのは、開始日からこの日数まで（約 3 年） */
export const EVENT_REPEAT_MAX_DAYS = 1100;

/**
 * くり返しの入力を確かめて整える（無ければ value = null）。
 * - くり返せるのは、1 日の中に収まる予定だけ（時間ありは、次の日にまたがるものまで）
 * - 毎週: 開始日の曜日は必ず入れる（入れないと、最初の 1 回の曜日が合わなくなる）
 * - 毎月: 29〜31 日に始まる予定は、その日が無い月には入らない
 */
export function validateEventRepeat(raw: unknown, event: Pick<CalendarEventInput, 'all_day' | 'start_date' | 'end_date'>): { ok: true; value: EventRepeat | null } | { ok: false; error: string } {
  if (raw === undefined || raw === null || raw === '') return { ok: true, value: null };
  const r = (typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const freq = r.freq;
  if (freq !== 'daily' && freq !== 'weekly' && freq !== 'monthly') return { ok: false, error: 'くり返しの種類を選んでください' };
  if (event.end_date > (event.all_day ? event.start_date : addDays(event.start_date, 1))) return { ok: false, error: '2 日以上にまたがる予定は、くり返しにできません' };
  const value: EventRepeat = { freq };
  if (freq === 'weekly') {
    const days = new Set<number>([weekdayOf(event.start_date)]);
    if (Array.isArray(r.weekdays)) for (const d of r.weekdays) if (Number.isInteger(d) && (d as number) >= 0 && (d as number) <= 6) days.add(d as number);
    value.weekdays = [...days].sort((a, b) => a - b);
  }
  if (r.until !== undefined && r.until !== null && r.until !== '') {
    if (!isValidYmd(r.until)) return { ok: false, error: 'くり返しの終わりの日付を正しく入力してください' };
    if (r.until < event.start_date) return { ok: false, error: 'くり返しの終わりは、開始日より後にしてください' };
    if (r.until > addDays(event.start_date, EVENT_REPEAT_MAX_DAYS)) return { ok: false, error: 'くり返しの終わりは、3 年以内にしてください' };
    value.until = r.until;
  }
  return { ok: true, value };
}

const RRULE_DAYS = ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA'];

/** Google カレンダーに送るくり返しの決まり（RRULE）。「いつまで」は、その日の終わり（日本時間）まで */
export function buildRecurrenceRule(repeat: EventRepeat, event: Pick<CalendarEventInput, 'all_day' | 'start_date'>): string {
  const parts = [`FREQ=${repeat.freq.toUpperCase()}`];
  if (repeat.freq === 'weekly') {
    const days = repeat.weekdays && repeat.weekdays.length > 0 ? repeat.weekdays : [weekdayOf(event.start_date)];
    parts.push(`BYDAY=${days.map((d) => RRULE_DAYS[d]).join(',')}`);
  }
  if (repeat.until) {
    const ymd = repeat.until.replace(/-/g, '');
    // 終日の予定は日付だけ。時間ありは UTC で書く決まりなので、日本時間 23:59:59 = UTC 14:59:59
    parts.push(event.all_day ? `UNTIL=${ymd}` : `UNTIL=${ymd}T145959Z`);
  }
  return `RRULE:${parts.join(';')}`;
}

/** 画面に出す文（例: 「毎週 月・木（3/31 まで）」） */
export function describeEventRepeat(repeat: EventRepeat, startDate: string): string {
  let text = '毎日';
  if (repeat.freq === 'weekly') text = `毎週 ${(repeat.weekdays && repeat.weekdays.length > 0 ? repeat.weekdays : [weekdayOf(startDate)]).map((d) => WEEKDAY_LABELS[d]).join('・')}`;
  if (repeat.freq === 'monthly') text = `毎月 ${parseYmd(startDate).day} 日`;
  if (!repeat.until) return text;
  const u = parseYmd(repeat.until);
  return `${text}（${u.year}/${u.month}/${u.day} まで）`;
}

/** くり返しの予定を変える・消す範囲（one = この日だけ / all = くり返しのすべて） */
export type EventScope = 'one' | 'all';

export function parseEventScope(raw: unknown): EventScope {
  return raw === 'all' ? 'all' : 'one';
}

/**
 * くり返しのすべてを変えるときに、元の予定（くり返しの親）へ送る内容。
 * - 変えられるのは タイトル・メモ・時刻。日付は変えない（親の最初の日のまま）
 * - 終日 ↔ 時間あり の切り替えはできない（「この日だけ」で行う）
 */
export function buildSeriesUpdateBody(master: GoogleEventDetail, value: CalendarEventInput): { ok: true; body: Partial<GoogleEventBody> } | { ok: false; error: string } {
  const masterAllDay = !!master.start?.date;
  if (masterAllDay !== value.all_day) return { ok: false, error: '終日と時間ありの切り替えは、「この日だけ」を選んで行ってください' };
  const body: Partial<GoogleEventBody> = {};
  if (!value.all_day) {
    const first = master.start?.dateTime ? jstDateTime(master.start.dateTime) : null;
    if (!first) return { ok: false, error: 'くり返しの元の予定を読めませんでした' };
    const span = Math.max(0, Math.min(1, diffDays(value.start_date, value.end_date)));
    body.start = { dateTime: `${first.date}T${value.start_time}:00+09:00`, timeZone: 'Asia/Tokyo', date: null };
    body.end = { dateTime: `${addDays(first.date, span)}T${value.end_time}:00+09:00`, timeZone: 'Asia/Tokyo', date: null };
  }
  if (value.title !== undefined) body.summary = value.title || CALENDAR_EVENT_DEFAULT_TITLE;
  if (value.memo !== undefined) body.description = value.memo;
  if (value.color !== undefined) body.colorId = value.color || null;
  return { ok: true, body };
}

// ---------------------------------------------------------------------------
// Google カレンダーに送る形
// ---------------------------------------------------------------------------

export interface GoogleEventBody {
  summary?: string;
  description?: string;
  start: { date?: string | null; dateTime?: string | null; timeZone?: string | null };
  end: { date?: string | null; dateTime?: string | null; timeZone?: string | null };
  extendedProperties?: { private: Record<string, string> };
  recurrence?: string[];
  colorId?: string | null;
}

/**
 * 予定の内容 → Google カレンダーの予定。
 * - mode 'create': タイトルが空なら「予定」。このシステムから入れた印を付ける
 * - mode 'update': タイトル・メモは、値に入っているときだけ送る（入っていない項目は変えない）。
 *   終日 ↔ 時間あり を切り替えられるよう、使わないほうの項目は null で消す
 * - 終日の終了日は、Google の決まり（その日を含まない）に合わせて 1 日足す
 */
export function buildGoogleEventBody(value: CalendarEventInput, mode: 'create' | 'update'): GoogleEventBody {
  const body: GoogleEventBody = value.all_day
    ? { start: { date: value.start_date, dateTime: null, timeZone: null }, end: { date: addDays(value.end_date, 1), dateTime: null, timeZone: null } }
    : {
        start: { dateTime: `${value.start_date}T${value.start_time}:00+09:00`, timeZone: 'Asia/Tokyo', date: null },
        end: { dateTime: `${value.end_date}T${value.end_time}:00+09:00`, timeZone: 'Asia/Tokyo', date: null },
      };
  if (mode === 'create') {
    body.summary = value.title || CALENDAR_EVENT_DEFAULT_TITLE;
    body.description = value.memo || '';
    body.extendedProperties = { private: { [NAS_EVENT_MARK]: '1' } };
    if (value.repeat) body.recurrence = [buildRecurrenceRule(value.repeat, value)];
    if (value.color) body.colorId = value.color;
    return body;
  }
  // 色: '' = 色を外す（null で消す）
  if (value.title !== undefined) body.summary = value.title || CALENDAR_EVENT_DEFAULT_TITLE;
  if (value.memo !== undefined) body.description = value.memo;
  if (value.color !== undefined) body.colorId = value.color || null;
  return body;
}

// ---------------------------------------------------------------------------
// Google カレンダーの予定 → 画面に返す形
// ---------------------------------------------------------------------------

/** Google カレンダーの予定のうち、ここで読む項目 */
export interface GoogleEventDetail extends GoogleEventInput {
  description?: string | null;
  colorId?: string | null;
  recurringEventId?: string | null;
  extendedProperties?: { private?: Record<string, string> | null } | null;
}

/** 外部予約メール連携（ホットペッパーなど）で入った予約 */
export interface ExternalEventInfo {
  source: string;
  name: string;
  menu: string;
  staff: string;
}

/** 灰色の帯に付ける、予定の中身 */
export interface BusyEventInfo {
  id: string;
  /** どのカレンダーの予定か（名札） */
  ref: string;
  /** null = 中身を表示しない設定（画面は「予定あり」） */
  title: string | null;
  memo: string | null;
  allDay: boolean;
  startDate: string;
  startTime: string | null;
  /** 終日のときは「その日を含む」最後の日 */
  endDate: string;
  endTime: string | null;
  /** 変更・削除できるか */
  editable: boolean;
  /** くり返しの予定の 1 回ぶんか */
  recurring: boolean;
  /** 予定ごとの色（Google カレンダーの colorId）。選んでいなければ null */
  color?: string | null;
  external?: ExternalEventInfo;
}

function jstDateTime(iso: string): { date: string; time: string } | null {
  const t = Date.parse(iso);
  if (Number.isNaN(t)) return null;
  const j = new Date(t + 9 * 60 * 60 * 1000);
  const pad = (n: number) => String(n).padStart(2, '0');
  return { date: `${j.getUTCFullYear()}-${pad(j.getUTCMonth() + 1)}-${pad(j.getUTCDate())}`, time: `${pad(j.getUTCHours())}:${pad(j.getUTCMinutes())}` };
}

export function isNasEvent(ev: GoogleEventDetail | null | undefined): boolean {
  return ev?.extendedProperties?.private?.[NAS_EVENT_MARK] === '1';
}

/**
 * Google カレンダーの予定 → 画面に返す中身。読めない予定は null。
 * - showTitles が false でも、このシステムから入れた予定はタイトル・メモを返す
 * - 外部予約メール連携の予約は、媒体とお名前を返す（予約なので、中身の設定に関係なく出す）。変更・削除はできない
 */
export function describeGoogleEvent(
  ev: GoogleEventDetail,
  opts: { ref: string; showTitles: boolean; canEdit: boolean; external?: ExternalEventInfo | null }
): BusyEventInfo | null {
  if (!ev || !ev.id) return null;
  let allDay = false;
  let startDate = '';
  let endDate = '';
  let startTime: string | null = null;
  let endTime: string | null = null;
  if (ev.start?.date && isValidYmd(ev.start.date)) {
    allDay = true;
    startDate = ev.start.date;
    const endExclusive = ev.end?.date && isValidYmd(ev.end.date) && ev.end.date > startDate ? ev.end.date : addDays(startDate, 1);
    endDate = addDays(endExclusive, -1);
  } else {
    const s = ev.start?.dateTime ? jstDateTime(ev.start.dateTime) : null;
    const e = ev.end?.dateTime ? jstDateTime(ev.end.dateTime) : null;
    if (!s || !e) return null;
    startDate = s.date;
    startTime = s.time;
    endDate = e.date;
    endTime = e.time;
  }
  const external = opts.external || undefined;
  const visible = opts.showTitles || isNasEvent(ev);
  return {
    id: ev.id,
    ref: opts.ref,
    title: visible ? (ev.summary || '').trim() || CALENDAR_EVENT_DEFAULT_TITLE : null,
    memo: visible ? (ev.description || '').trim() || null : null,
    allDay,
    startDate,
    startTime,
    endDate,
    endTime,
    editable: opts.canEdit && !external,
    recurring: !!ev.recurringEventId,
    color: isEventColorId(ev.colorId) ? ev.colorId : null,
    ...(external ? { external } : {}),
  };
}

/** 予定を変更・削除してよいか（サーバーが、変更の前に Google から読んだ予定で確かめる） */
export function eventEditBlocker(ev: GoogleEventDetail | null | undefined, opts: { isReservation: boolean; isExternal: boolean }): string | null {
  if (!ev || !ev.id || ev.status === 'cancelled') return '予定が見つかりません。すでに削除されている可能性があります';
  if (opts.isReservation) return 'この予定は予約です。予約を押して「予約内容を編集」から変更してください';
  if (opts.isExternal) return 'この予定は、外部の予約サイトから入った予約です。予約管理から操作してください';
  if ((ev.summary || '').includes('営業日')) return '「営業日」の予定は、ここでは変更できません';
  return null;
}

// ---------------------------------------------------------------------------
// 検索
// ---------------------------------------------------------------------------

export const EVENT_SEARCH_QUERY_MAX = 50;
/** 探す範囲: 今日からこの日数だけ前 〜 この日数だけ先 */
export const EVENT_SEARCH_DAYS_BACK = 31;
export const EVENT_SEARCH_DAYS_AHEAD = 366;
export const EVENT_SEARCH_MAX_RESULTS = 30;

/** 探す言葉を整える（空なら null） */
export function normalizeEventSearchQuery(raw: unknown): string | null {
  const q = typeof raw === 'string' ? raw.replace(/\s+/g, ' ').trim().slice(0, EVENT_SEARCH_QUERY_MAX) : '';
  return q || null;
}

/** 探す範囲（日本時間の日付） */
export function eventSearchRange(today: string): { from: string; to: string } {
  return { from: addDays(today, -EVENT_SEARCH_DAYS_BACK), to: addDays(today, EVENT_SEARCH_DAYS_AHEAD) };
}

/**
 * その予定が、探す言葉に合うか（空白で区切った言葉を、タイトル・メモがすべて含む。大文字・小文字は区別しない）。
 * 中身を見られない予定（title が null）・外部予約は、合わないものとして扱う（見えない中身を、検索で当てられないようにする）
 */
export function matchesEventSearch(info: BusyEventInfo | null | undefined, query: string): boolean {
  if (!info || info.title === null || info.external) return false;
  const text = `${info.title}\n${info.memo || ''}`.toLowerCase();
  const words = query.toLowerCase().split(' ').filter(Boolean);
  return words.length > 0 && words.every((w) => text.includes(w));
}

/** 検索の結果の並び: 今日から先を近い順 → 過ぎたものを新しい順 */
export function sortEventSearchResults<T extends { startDate: string; startTime?: string | null }>(items: T[], today: string): T[] {
  const key = (i: T) => `${i.startDate} ${i.startTime || '00:00'}`;
  const upcoming = items.filter((i) => i.startDate >= today).sort((a, b) => key(a).localeCompare(key(b)));
  const past = items.filter((i) => i.startDate < today).sort((a, b) => key(b).localeCompare(key(a)));
  return [...upcoming, ...past];
}

// ---------------------------------------------------------------------------
// 画面の表示
// ---------------------------------------------------------------------------

const EXTERNAL_SOURCE_LABELS: Record<string, string> = { salonboard: 'ホットペッパー', ekiten: 'エキテン' };

export function externalSourceLabel(source: string | null | undefined): string {
  return EXTERNAL_SOURCE_LABELS[source || ''] || '外部予約';
}

/** 帯に出す文字。中身を表示しない予定は「予定あり」 */
export function busyEventLabel(info: BusyEventInfo | null | undefined): string {
  if (!info) return '予定あり';
  if (info.external) return `${externalSourceLabel(info.external.source)} ${info.external.name ? `${info.external.name} 様` : ''}`.trim();
  return info.title || '予定あり';
}

/** ドラッグで動かせる予定か（1 日の中に収まる、時間の決まった予定だけ） */
export function isDraggableBusyEvent(info: BusyEventInfo | null | undefined): boolean {
  return !!info && info.editable && !info.allDay && info.startDate === info.endDate && !!info.startTime && !!info.endTime;
}

/** 予定を、長さを変えずに別の日時へ動かしたときの内容 */
export function movedEventInput(info: BusyEventInfo, date: string, startMin: number): CalendarEventInput | null {
  const s = timeToMinutes(info.startTime);
  const e = timeToMinutes(info.endTime);
  if (!isDraggableBusyEvent(info) || s === null || e === null) return null;
  const duration = e - s;
  const start = Math.max(0, Math.min(1440 - duration, startMin));
  const pad = (n: number) => String(n).padStart(2, '0');
  const fmt = (min: number) => `${pad(Math.floor(min / 60))}:${pad(min % 60)}`;
  const end = start + duration;
  // 24:00 ちょうどに終わる予定は、次の日の 00:00 として送る（24:00 という時刻は送れない）
  if (end >= 1440) return { all_day: false, start_date: date, start_time: fmt(start), end_date: addDays(date, 1), end_time: '00:00' };
  return { all_day: false, start_date: date, start_time: fmt(start), end_date: date, end_time: fmt(end) };
}

/** 下の端を動かして長さを変えたときに送る内容（開始はそのまま。タイトル・メモは送らない） */
export function resizedEventInput(info: BusyEventInfo, endMin: number): CalendarEventInput | null {
  const s = timeToMinutes(info.startTime);
  if (!isDraggableBusyEvent(info) || s === null || endMin <= s) return null;
  const pad = (n: number) => String(n).padStart(2, '0');
  const fmt = (min: number) => `${pad(Math.floor(min / 60))}:${pad(min % 60)}`;
  // 24:00 ちょうどに終わる予定は、次の日の 00:00 として送る
  if (endMin >= 1440) return { all_day: false, start_date: info.startDate, start_time: fmt(s), end_date: addDays(info.startDate, 1), end_time: '00:00' };
  return { all_day: false, start_date: info.startDate, start_time: fmt(s), end_date: info.startDate, end_time: fmt(endMin) };
}

/** 新しく入れる予定の初期値（押した所から 1 時間） */
export function defaultEventInput(date: string, startMin: number | null): CalendarEventInput {
  if (startMin === null) return { title: '', memo: '', all_day: true, start_date: date, end_date: date };
  const start = Math.max(0, Math.min(23 * 60, startMin));
  const pad = (n: number) => String(n).padStart(2, '0');
  const fmt = (min: number) => `${pad(Math.floor(min / 60))}:${pad(min % 60)}`;
  return { title: '', memo: '', all_day: false, start_date: date, start_time: fmt(start), end_date: date, end_time: fmt(Math.min(1439, start + 60)) };
}
