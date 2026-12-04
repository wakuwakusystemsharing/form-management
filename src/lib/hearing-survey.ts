/**
 * ヒアリングシート: アンケートフォーム（純粋ロジック）
 *
 * 予約フォームのシート（src/lib/hearing-sheet.ts）と同じ考え方:
 * - 入力の形（SurveyHearingData）は「最低限」= フォーム名・質問（質問文・答え方・選択肢・必須）+ 質問ごとの「詳細」
 * - 取り込むときに buildSurveyConfigFromHearing でアンケートの設定（SurveyConfig）に直す（LIFF ID などは元のまま）
 * - 入力の画面は店舗の担当者にも見える（社内向けの言い方・ほかの店舗の話は書かない）
 */
import type { SurveyConfig, SurveyQuestion, SurveyQuestionOption } from '@/types/survey';
import type { SurveyHearingData, SurveyHearingOption, SurveyHearingQuestion, SurveyHearingType } from '@/types/hearing';
import { customerFieldTargetsFor, SURVEY_CUSTOMER_FIELD_OPTIONS } from '@/lib/survey-customer-fields';

export const SURVEY_HEARING_LIMITS = { questions: 50, options: 30, name: 60, title: 200, text: 1000, memo: 3000 } as const;

export const SURVEY_HEARING_TYPES: Array<{ id: SurveyHearingType; label: string; choice?: boolean }> = [
  { id: 'text', label: '1 行で書く' },
  { id: 'textarea', label: '文章で書く' },
  { id: 'radio', label: '1 つ選ぶ', choice: true },
  { id: 'checkbox', label: 'いくつでも選ぶ', choice: true },
  { id: 'select', label: 'プルダウンから選ぶ', choice: true },
  { id: 'date', label: '日付' },
  { id: 'birthday', label: '誕生日' },
  { id: 'address', label: '住所' },
];

export const isSurveyChoiceType = (type: SurveyHearingType) => SURVEY_HEARING_TYPES.some((t) => t.id === type && t.choice);

/** 「あとで確認」を付けられる欄 */
export const SURVEY_PENDING_ITEMS: Record<string, string> = {
  survey_form: 'フォーム名・注意書き',
  survey_questions: '質問',
  survey_after: '送信したあと',
};

const str = (v: unknown, max: number): string => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const text = (v: unknown, max: number): string => (typeof v === 'string' ? v.replace(/\r\n/g, '\n').slice(0, max) : '');
const obj = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {});

export function emptySurveyOption(): SurveyHearingOption {
  return { label: '', tag: '', follow_up: '' };
}

export function emptySurveyQuestion(): SurveyHearingQuestion {
  return { title: '', type: 'text', required: true, options: [], description: '', allow_other: false, customer_field: '' };
}

export function defaultSurveyHearing(): SurveyHearingData {
  return { form_name: '', notice: '', questions: [emptySurveyQuestion()], second_message: '', memo: '' };
}

/** その答え方の質問で選べる「顧客情報に入れる先」（値 → 名前） */
export function surveyCustomerFieldChoices(type: SurveyHearingType): Array<{ value: string; label: string }> {
  const allowed = customerFieldTargetsFor(type);
  return SURVEY_CUSTOMER_FIELD_OPTIONS.filter((o) => allowed.includes(o.value)).map((o) => ({ value: o.value, label: o.label }));
}

function normalizeOption(raw: unknown): SurveyHearingOption {
  // 文字だけで届いたとき（選択肢の名前だけ）も受ける
  if (typeof raw === 'string') return { ...emptySurveyOption(), label: str(raw, SURVEY_HEARING_LIMITS.name) };
  const r = obj(raw);
  return { label: str(r.label, SURVEY_HEARING_LIMITS.name), tag: str(r.tag, 30), follow_up: str(r.follow_up, SURVEY_HEARING_LIMITS.title) };
}

function normalizeQuestion(raw: unknown): SurveyHearingQuestion {
  const r = obj(raw);
  const type = SURVEY_HEARING_TYPES.some((t) => t.id === r.type) ? (r.type as SurveyHearingType) : 'text';
  const choice = isSurveyChoiceType(type);
  const field = typeof r.customer_field === 'string' && surveyCustomerFieldChoices(type).some((c) => c.value === r.customer_field) ? r.customer_field : '';
  return {
    title: str(r.title, SURVEY_HEARING_LIMITS.title),
    type,
    required: r.required !== false,
    options: choice ? (Array.isArray(r.options) ? r.options : []).slice(0, SURVEY_HEARING_LIMITS.options).map(normalizeOption) : [],
    description: text(r.description, SURVEY_HEARING_LIMITS.text),
    allow_other: choice && r.allow_other === true,
    customer_field: field,
  };
}

export function normalizeSurveyHearing(raw: unknown): SurveyHearingData {
  const r = obj(raw);
  const questions = (Array.isArray(r.questions) ? r.questions : []).slice(0, SURVEY_HEARING_LIMITS.questions).map(normalizeQuestion);
  return {
    form_name: str(r.form_name, SURVEY_HEARING_LIMITS.name),
    notice: text(r.notice, SURVEY_HEARING_LIMITS.text),
    questions: questions.length > 0 ? questions : defaultSurveyHearing().questions,
    second_message: text(r.second_message, SURVEY_HEARING_LIMITS.text),
    memo: text(r.memo, SURVEY_HEARING_LIMITS.memo),
  };
}

/** 質問文の入っている質問だけ（選択肢も、空の行は除く） */
export function filledSurveyQuestions(data: SurveyHearingData): SurveyHearingQuestion[] {
  return data.questions.filter((q) => q.title).map((q) => ({ ...q, options: q.options.filter((o) => o.label) }));
}

/** 構築する人へ渡すのに足りない所（無ければ空）。「あとで確認」を付けた欄は、足りなくても通す */
export function validateSurveyHearing(data: SurveyHearingData, pending: string[] = []): string[] {
  const errors: string[] = [];
  const later = (key: string) => pending.includes(key);
  if (!data.form_name && !later('survey_form')) errors.push('フォーム名を入れてください');
  if (!later('survey_questions')) {
    const questions = filledSurveyQuestions(data);
    if (questions.length === 0) errors.push('質問を 1 つ以上入れてください');
    for (const q of questions) {
      if (isSurveyChoiceType(q.type) && q.options.length === 0) errors.push(`質問「${q.title}」の選択肢を 1 つ以上入れてください`);
    }
    const titles = questions.map((q) => q.title);
    const dup = titles.find((t, i) => titles.indexOf(t) !== i);
    if (dup) errors.push(`同じ質問文が 2 つあります（「${dup}」）。回答を見分けられるよう、質問文を変えてください`);
  }
  return errors;
}

/** ヒアリングの質問 → アンケートの質問（ID は idFor で新しく振る） */
export function surveyQuestionsFromHearing(data: SurveyHearingData, idFor: (prefix: string) => string): SurveyQuestion[] {
  return filledSurveyQuestions(data).map((q) => {
    const choice = isSurveyChoiceType(q.type);
    const options: SurveyQuestionOption[] = q.options.map((o) => ({
      label: o.label,
      value: o.label,
      ...(o.tag ? { tags: [o.tag] } : {}),
      ...(o.follow_up ? { follow_ups: [{ id: idFor('fu'), enabled: true, title: o.follow_up, type: 'text' as const, required: false }] } : {}),
    }));
    return {
      id: idFor('q'),
      type: q.type,
      title: q.title,
      required: q.required,
      ...(q.description ? { description: q.description } : {}),
      ...(choice ? { options } : {}),
      ...(choice && q.allow_other ? { allow_other: true } : {}),
      ...(q.customer_field ? { customer_field: { target: q.customer_field } } : {}),
    } as SurveyQuestion;
  });
}

/**
 * ヒアリングの内容を、作ったばかりのアンケートの設定（base）に入れる。base は変えない。
 * LIFF ID・色・スプレッドシート連携などは base のまま（取り込んだあとに運営が設定する）
 */
export function buildSurveyConfigFromHearing(data: SurveyHearingData, base: SurveyConfig, idFor: (prefix: string) => string): SurveyConfig {
  return {
    ...base,
    basic_info: {
      ...base.basic_info,
      title: data.form_name || base.basic_info.title,
      ...(data.notice ? { notice: data.notice } : {}),
      ...(data.second_message ? { second_message: { enabled: true, text: data.second_message } } : {}),
    },
    questions: surveyQuestionsFromHearing(data, idFor),
    // 質問を入れ替えるので、前の質問に付いていたテキスト / 画像は外す
    content_blocks: [],
  };
}

/** 取り込んだあとに、構築する人が手でやること */
export function surveyImportTodos(sheet: { survey: SurveyHearingData; pending: string[] }): string[] {
  const todos = ['LIFF ID を入れてから「更新」する'];
  if (sheet.survey.second_message) todos.push('2 通目のメッセージに合わせて、公式 LINE の応答メッセージを設定する');
  if (sheet.survey.memo) todos.push('「そのほかの要望」を読んで、必要な設定を足す');
  for (const key of sheet.pending) todos.push(`あとで確認: ${SURVEY_PENDING_ITEMS[key] || key}`);
  return todos;
}

/** 確認の画面に出す内容（見出し → 行） */
export function summarizeSurveyHearing(data: SurveyHearingData): Array<{ label: string; lines: string[] }> {
  const out: Array<{ label: string; lines: string[] }> = [{ label: 'フォーム', lines: [data.form_name || '（フォーム名なし）'] }];
  if (data.notice) out.push({ label: '注意書き', lines: [data.notice] });
  filledSurveyQuestions(data).forEach((q, i) => {
    const type = SURVEY_HEARING_TYPES.find((t) => t.id === q.type)?.label || '';
    const field = q.customer_field ? SURVEY_CUSTOMER_FIELD_OPTIONS.find((o) => o.value === q.customer_field)?.label : '';
    const lines = [`${type}${q.required ? '・必須' : '・任意'}${field ? `・顧客情報の「${field}」に入れる` : ''}`];
    for (const o of q.options) lines.push(`・${o.label}${o.tag ? `（タグ: ${o.tag}）` : ''}${o.follow_up ? ` → 追加で聞く: ${o.follow_up}` : ''}`);
    if (q.allow_other) lines.push('・その他（自由に書く）');
    if (q.description) lines.push(`説明: ${q.description}`);
    out.push({ label: `Q${i + 1}. ${q.title}`, lines });
  });
  if (data.second_message) out.push({ label: '送信したあとの 2 通目', lines: [data.second_message] });
  if (data.memo) out.push({ label: 'そのほかの要望', lines: [data.memo] });
  return out;
}

// ---------------------------------------------------------------------------
// 入力の画面の横に出す「進み具合」と「聞くこと・注意点」
// ---------------------------------------------------------------------------

export type SurveySectionId = 'meeting' | 'form' | 'questions' | 'after' | 'memo';

export interface SurveySectionGuide {
  id: SurveySectionId;
  heading: string;
  pendingKey: string | null;
  ask: string[];
  notes: string[];
}

export const SURVEY_SECTION_GUIDES: SurveySectionGuide[] = [
  {
    id: 'meeting', heading: 'ミーティング', pendingKey: null,
    ask: ['店舗名（正式な表記）', '今日の日付と、担当者の名前'],
    notes: ['店舗名は、お客様に見える表記と同じにします'],
  },
  {
    id: 'form', heading: '① フォーム', pendingKey: 'survey_form',
    ask: ['このアンケートは、いつ・だれに答えてもらいますか？（初めての来店の前 / 来店のあと / 友だち追加のとき など）', 'フォームの名前（例: カウンセリングシート / ご来店後アンケート）', '答える前に、読んでおいてほしいことはありますか？'],
    notes: [
      '使う場面が違うアンケートは、フォームを分けて作れます。シートも 1 つずつ作ります',
      '注意書きは、最初の質問の上に目立つ形で出ます',
    ],
  },
  {
    id: 'questions', heading: '② 質問', pendingKey: 'survey_questions',
    ask: ['聞きたいことを、上から順に教えてください', '選んでもらう質問は、選択肢も教えてください', '必ず答えてほしい質問はどれですか？', 'お名前・電話番号・誕生日など、顧客情報として残したい質問はありますか？', '同意をもらう文（注意事項・個人情報の取り扱いなど）はありますか？'],
    notes: [
      '質問が多いほど、途中でやめる方が増えます。10 問くらいまでがおすすめです',
      '集計したい質問は「1 つ選ぶ」「いくつでも選ぶ」にします（文章で書く質問は、割合を出せません）',
      '同じ質問文を 2 つ作ると、回答を見分けられません。質問文は変えます',
      '「詳細」で、選んだ人にだけ追加で聞く質問・選んだ人に付けるタグ・顧客情報に入れる先を決められます',
      'アレルギー・既往歴など体のことを聞くときは、何に使うかをお客様に伝えて、同意をもらう文を入れます',
    ],
  },
  {
    id: 'after', heading: '③ 送信したあと', pendingKey: 'survey_after',
    ask: ['答えてくれた方に、そのあと自動で送りたいもの（お礼・クーポン・予約の案内）はありますか？'],
    notes: [
      '回答の内容は、送信すると公式 LINE のトークに届きます',
      '2 通目の文を決めておくと、公式 LINE の応答メッセージと組み合わせて、お礼やクーポンを自動で返せます',
      '回答を Google スプレッドシートにためたいときは、「そのほかの要望」に書きます',
    ],
  },
  {
    id: 'memo', heading: 'そのほかの要望', pendingKey: null,
    ask: ['ここまでの項目に無いご要望はありますか？', 'いま紙や別のフォームで聞いている内容はありますか？', 'いつから使い始めたいですか？'],
    notes: ['「ある答えを選んだ人にだけ、この質問を出す」のような細かい出し分けも、ここに書いておきます'],
  },
];

export type SurveySectionStatus = 'done' | 'todo' | 'later' | 'optional';

/** 欄ごとの進み具合 */
export function surveySectionStatuses(v: { store_name: string; meeting_date: string | null; survey: SurveyHearingData; pending: string[] }): Record<SurveySectionId, SurveySectionStatus> {
  const s = v.survey;
  const questions = filledSurveyQuestions(s);
  const done: Partial<Record<SurveySectionId, boolean>> = {
    meeting: !!v.store_name.trim() && !!v.meeting_date,
    form: !!s.form_name.trim(),
    questions: questions.length > 0 && questions.every((q) => !isSurveyChoiceType(q.type) || q.options.length > 0),
  };
  const out = {} as Record<SurveySectionId, SurveySectionStatus>;
  for (const g of SURVEY_SECTION_GUIDES) {
    if (g.pendingKey && v.pending.includes(g.pendingKey)) out[g.id] = 'later';
    else if (g.id in done) out[g.id] = done[g.id] ? 'done' : 'todo';
    else out[g.id] = (g.id === 'after' ? s.second_message.trim() : s.memo.trim()) ? 'done' : 'optional';
  }
  return out;
}
