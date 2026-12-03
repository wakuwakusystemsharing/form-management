/**
 * アンケート管理タブの回答一覧（上の切り替え・回答の読み方・日付ごとの並び・回答者）。
 *
 * 純粋ロジック。回答した日時は日本時間の日付・時刻に直して扱う。
 */
import { reservationDayLabel } from './reservation-list';

/** 回答の中身を一覧の右に並べる、部品の横幅の下限（px）。これより狭いときは重ねて開く */
export const SURVEY_PANE_MIN_WIDTH = 960;
/** 一度に出す回答の件数（「さらに表示」で足す） */
export const SURVEY_RESPONSE_PAGE_SIZE = 100;

/** アンケート管理の上の切り替え */
export type SurveysView = 'list' | 'forms' | 'analytics';

/** 既定は回答一覧。その店舗に出していない「フォーム」「分析」と、知らない値も回答一覧 */
export function resolveSurveysView(view: string | null | undefined, can: { forms: boolean; analytics: boolean }): SurveysView {
  if (view === 'forms' && can.forms) return 'forms';
  if (view === 'analytics' && can.analytics) return 'analytics';
  return 'list';
}

/** 回答の 1 行（API が返す行のうち、ここで使う項目だけ） */
export interface SurveyResponseRow {
  id: string;
  survey_form_id?: string | null;
  submitted_at?: string | null;
  responses?: unknown;
  answers?: unknown;
  line_user_id?: string | null;
  line_display_name?: string | null;
  /** 回答した人の顧客 ID（LINE のユーザー ID が同じ顧客がいるとき。API が付ける） */
  customer_id?: string | null;
  customer_name?: string | null;
}

function valueText(value: unknown): string {
  if (value === null || value === undefined) return '';
  if (typeof value === 'string') return value;
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  if (Array.isArray(value)) return value.map(valueText).join(', ');
  try {
    return JSON.stringify(value);
  } catch {
    return '';
  }
}

/** 質問と回答を、保存されている順に並べる（読めない内容は空の一覧） */
export function surveyAnswerEntries(row: SurveyResponseRow): Array<{ label: string; value: string }> {
  let raw: unknown = row.answers ?? row.responses;
  if (typeof raw === 'string') {
    try {
      raw = JSON.parse(raw);
    } catch {
      return [];
    }
  }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return [];
  return Object.entries(raw as Record<string, unknown>).map(([label, value]) => ({ label, value: valueText(value) }));
}

/** 一覧の 1 行に出す、回答の出だし（回答のある最初の max 個） */
export function surveyAnswerPreview(row: SurveyResponseRow, max = 2): string {
  return surveyAnswerEntries(row)
    .filter((e) => e.value.trim() !== '')
    .slice(0, max)
    .map((e) => `${e.label}: ${e.value.replace(/\s+/g, ' ').trim()}`)
    .join(' / ');
}

/** 回答した人の名前（顧客の名前 → LINE の表示名 → 空文字 = 名前なし） */
export function surveyRespondentName(row: SurveyResponseRow): string {
  const pick = (v: unknown) => (typeof v === 'string' ? v.trim() : '');
  return pick(row.customer_name) || pick(row.line_display_name);
}

/** 回答した日時 → 日本時間の日付（YYYY-MM-DD）と時刻（HH:MM）。読めなければ空 */
export function surveySubmittedParts(iso: string | null | undefined): { date: string; time: string } {
  const t = typeof iso === 'string' && iso ? Date.parse(iso) : NaN;
  if (Number.isNaN(t)) return { date: '', time: '' };
  const d = new Date(t + 9 * 60 * 60 * 1000);
  const p = (n: number) => String(n).padStart(2, '0');
  return {
    date: `${d.getUTCFullYear()}-${p(d.getUTCMonth() + 1)}-${p(d.getUTCDate())}`,
    time: `${p(d.getUTCHours())}:${p(d.getUTCMinutes())}`,
  };
}

export interface SurveyResponseDayGroup<T> {
  /** YYYY-MM-DD。日時の無い回答のまとまりは空文字 */
  date: string;
  label: string;
  sub: string;
  items: T[];
}

const timeOf = (row: SurveyResponseRow) => {
  const t = typeof row.submitted_at === 'string' ? Date.parse(row.submitted_at) : NaN;
  return Number.isNaN(t) ? 0 : t;
};

/** 新しい回答から並べる（同じ日時は元の順のまま） */
export function sortSurveyResponses<T extends SurveyResponseRow>(rows: T[]): T[] {
  return [...rows].sort((a, b) => timeOf(b) - timeOf(a));
}

/** 日付ごとにまとめる（新しい日から。日時の無い回答は最後の「日付なし」） */
export function groupSurveyResponsesByDay<T extends SurveyResponseRow>(rows: T[], today: string): Array<SurveyResponseDayGroup<T>> {
  const byDate = new Map<string, T[]>();
  for (const row of sortSurveyResponses(rows)) {
    const { date } = surveySubmittedParts(row.submitted_at);
    const list = byDate.get(date);
    if (list) list.push(row);
    else byDate.set(date, [row]);
  }
  const dates = [...byDate.keys()].filter((d) => d !== '').sort((a, b) => (a < b ? 1 : a > b ? -1 : 0));
  const groups: Array<SurveyResponseDayGroup<T>> = dates.map((date) => ({ date, ...reservationDayLabel(date, today), items: byDate.get(date) ?? [] }));
  const undated = byDate.get('');
  if (undated && undated.length > 0) groups.push({ date: '', label: '日付なし', sub: '', items: undated });
  return groups;
}

/** アンケートで絞り込む（'all' = すべて） */
export function filterSurveyResponses<T extends SurveyResponseRow>(rows: T[], formId: string): T[] {
  return formId === 'all' ? rows : rows.filter((r) => r.survey_form_id === formId);
}

/**
 * 回答に、回答した人の顧客 ID と名前を付ける（LINE のユーザー ID が同じ顧客）。
 * 友だちだけの顧客（顧客一覧に出ない人）には付けない。元の行は書き換えない
 */
export function attachSurveyRespondents<T extends { line_user_id?: string | null }>(
  rows: T[],
  customers: Array<{ id: string; name?: string | null; line_user_id?: string | null; line_friend_only?: boolean | null }>
): Array<T & { customer_id: string | null; customer_name: string | null }> {
  const byLine = new Map<string, { id: string; name: string | null }>();
  for (const c of customers) {
    if (!c.line_user_id || c.line_friend_only === true) continue;
    if (!byLine.has(c.line_user_id)) byLine.set(c.line_user_id, { id: c.id, name: typeof c.name === 'string' && c.name.trim() ? c.name : null });
  }
  return rows.map((row) => {
    const hit = row.line_user_id ? byLine.get(row.line_user_id) : undefined;
    return { ...row, customer_id: hit?.id ?? null, customer_name: hit?.name ?? null };
  });
}

/** 検索の言葉が、回答の内容・顧客の名前・LINE の表示名のどれかに含まれるか */
export function matchesSurveyResponseSearch(row: SurveyResponseRow, search: string): boolean {
  const q = search.trim().toLowerCase();
  if (!q) return true;
  const raw = row.responses ?? row.answers ?? {};
  const answers = (typeof raw === 'string' ? raw : JSON.stringify(raw)).toLowerCase();
  if (answers.includes(q)) return true;
  return [row.customer_name, row.line_display_name].some((v) => typeof v === 'string' && v.toLowerCase().includes(q));
}
