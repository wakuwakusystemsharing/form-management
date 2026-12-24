/** ヒアリングシート（アンケート）: 正規化・足りない所・アンケートの設定への変換・進み具合 */
import { describe, expect, it } from 'vitest';
import {
  buildSurveyConfigFromHearing,
  defaultSurveyHearing,
  normalizeSurveyHearing,
  summarizeSurveyHearing,
  SURVEY_PENDING_ITEMS,
  SURVEY_SECTION_GUIDES,
  surveyCustomerFieldChoices,
  surveyImportTodos,
  surveySectionStatuses,
  validateSurveyHearing,
} from '@/lib/hearing-survey';
import { normalizeHearingInput, validateHearingInput, hearingPendingLabel, HEARING_KINDS } from '@/lib/hearing-sheet';
import type { SurveyConfig } from '@/types/survey';
import type { SurveyHearingData } from '@/types/hearing';

let n = 0;
const idFor = (p: string) => `${p}_${++n}`;

function sample(): SurveyHearingData {
  return normalizeSurveyHearing({
    form_name: 'カウンセリングシート',
    notice: 'ご来店の前にお答えください',
    second_message: 'アンケート回答完了',
    memo: 'スプレッドシートにためたい',
    questions: [
      { title: 'お名前', type: 'text', required: true, customer_field: 'name' },
      { title: 'ご来店のきっかけ', type: 'radio', required: true, allow_other: true, options: [{ label: 'Instagram', tag: 'インスタ' }, { label: '紹介', follow_up: 'ご紹介者のお名前' }, { label: '' }] },
      { title: '', type: 'text' },
      { title: 'お誕生日', type: 'birthday', required: false },
    ],
  });
}

const base: SurveyConfig = {
  basic_info: { title: '仮', liff_id: '1234-abcd', theme_color: '#13ca5e', google_sheets: { spreadsheet_id: 'x' } },
  questions: [{ id: 'old', type: 'text', title: '前の質問', required: true }],
  content_blocks: [{ id: 'b', type: 'text', text: 't', anchor: 'old', position: 'above' }],
  ui_settings: { submit_button_text: '送信', theme_color: '#13ca5e' },
};

describe('normalizeSurveyHearing', () => {
  it('おかしな値を既定に直す。選択式でない質問は選択肢を持たない', () => {
    const d = normalizeSurveyHearing({ questions: [{ title: ' Q ', type: 'xxx', options: ['a'], allow_other: true, customer_field: 'gender' }, { title: 'A', type: 'select', options: ['い', { label: 'ろ' }] }] });
    expect(d.questions[0]).toMatchObject({ title: 'Q', type: 'text', options: [], allow_other: false, customer_field: '', required: true });
    expect(d.questions[1].options.map((o) => o.label)).toEqual(['い', 'ろ']);
    expect(normalizeSurveyHearing(null).questions).toHaveLength(1);
  });

  it('顧客情報に入れる先は、その答え方で選べるものだけ', () => {
    expect(surveyCustomerFieldChoices('text').map((c) => c.value)).toContain('name');
    expect(surveyCustomerFieldChoices('checkbox').map((c) => c.value)).not.toContain('name');
    expect(normalizeSurveyHearing({ questions: [{ title: 'x', type: 'checkbox', customer_field: 'name', options: ['a'] }] }).questions[0].customer_field).toBe('');
  });
});

describe('validateSurveyHearing', () => {
  it('フォーム名・質問・選択肢が要る。同じ質問文は 2 つ作れない', () => {
    expect(validateSurveyHearing(defaultSurveyHearing())).toEqual(['フォーム名を入れてください', '質問を 1 つ以上入れてください']);
    const d = sample();
    expect(validateSurveyHearing(d)).toEqual([]);
    d.questions[1].options = [];
    d.questions[3].title = 'お名前';
    const errors = validateSurveyHearing(d);
    expect(errors[0]).toContain('選択肢を 1 つ以上');
    expect(errors[1]).toContain('同じ質問文');
  });

  it('「あとで確認」を付けた欄は、足りなくても通す', () => {
    expect(validateSurveyHearing(defaultSurveyHearing(), ['survey_form', 'survey_questions'])).toEqual([]);
  });
});

describe('buildSurveyConfigFromHearing', () => {
  it('質問を入れ替え、LIFF ID・スプレッドシート連携は元のまま。base は変えない', () => {
    const config = buildSurveyConfigFromHearing(sample(), base, idFor);
    expect(config.basic_info).toMatchObject({ title: 'カウンセリングシート', liff_id: '1234-abcd', notice: 'ご来店の前にお答えください', second_message: { enabled: true, text: 'アンケート回答完了' }, google_sheets: { spreadsheet_id: 'x' } });
    expect(config.questions.map((q) => q.title)).toEqual(['お名前', 'ご来店のきっかけ', 'お誕生日']);
    expect(config.content_blocks).toEqual([]);
    expect(base.questions).toHaveLength(1);
    expect(new Set(config.questions.map((q) => q.id)).size).toBe(3);
  });

  it('選択肢のタグ・追加で聞く質問・その他・顧客情報に入れる先を入れる。空の選択肢は入れない', () => {
    const [name, why, birthday] = buildSurveyConfigFromHearing(sample(), base, idFor).questions;
    expect(name.customer_field).toEqual({ target: 'name' });
    expect(name.options).toBeUndefined();
    expect(why.allow_other).toBe(true);
    expect(why.options).toHaveLength(2);
    expect(why.options?.[0]).toMatchObject({ label: 'Instagram', value: 'Instagram', tags: ['インスタ'] });
    expect(why.options?.[1].follow_ups?.[0]).toMatchObject({ enabled: true, title: 'ご紹介者のお名前', type: 'text' });
    expect(why.options?.[0].follow_ups).toBeUndefined();
    expect(birthday).toMatchObject({ type: 'birthday', required: false });
    expect(birthday.customer_field).toBeUndefined();
  });

  it('注意書き・2 通目が空なら、キーを足さない', () => {
    const config = buildSurveyConfigFromHearing({ ...sample(), notice: '', second_message: '' }, base, idFor);
    expect('notice' in config.basic_info).toBe(false);
    expect('second_message' in config.basic_info).toBe(false);
  });
});

describe('確認の内容・やること・進み具合', () => {
  it('確認の内容に、質問・選択肢・タグ・追加で聞く質問が出る', () => {
    const text = summarizeSurveyHearing(sample()).map((s) => `${s.label}\n${s.lines.join('\n')}`).join('\n');
    expect(text).toContain('Q2. ご来店のきっかけ');
    expect(text).toContain('タグ: インスタ');
    expect(text).toContain('追加で聞く: ご紹介者のお名前');
    expect(text).toContain('顧客情報の「顧客名（お名前）」に入れる');
    expect(text).toContain('その他（自由に書く）');
  });

  it('やること: LIFF ID・応答メッセージ・要望・あとで確認', () => {
    const todos = surveyImportTodos({ survey: sample(), pending: ['survey_after'] });
    expect(todos[0]).toContain('LIFF ID');
    expect(todos.join('\n')).toContain('応答メッセージ');
    expect(todos.join('\n')).toContain(`あとで確認: ${SURVEY_PENDING_ITEMS.survey_after}`);
    expect(surveyImportTodos({ survey: { ...sample(), second_message: '', memo: '' }, pending: [] })).toHaveLength(1);
  });

  it('進み具合: 入力済み / まだ / あとで確認 / 任意', () => {
    const st = surveySectionStatuses({ store_name: '店', meeting_date: null, survey: defaultSurveyHearing(), pending: ['survey_questions'] });
    expect(st).toEqual({ meeting: 'todo', form: 'todo', questions: 'later', after: 'optional', memo: 'optional' });
    const done = surveySectionStatuses({ store_name: '店', meeting_date: '2026-12-04', survey: sample(), pending: [] });
    expect(Object.values(done).every((s) => s === 'done')).toBe(true);
  });

  it('すべての欄に「聞くこと」「注意点」がある', () => {
    for (const g of SURVEY_SECTION_GUIDES) {
      expect(g.ask.length, g.id).toBeGreaterThan(0);
      expect(g.notes.length, g.id).toBeGreaterThan(0);
    }
  });
});

describe('シート全体（kind = survey）', () => {
  it('アンケートの内容を持ち、題名はフォーム名。予約フォームの「あとで確認」のキーは受けない', () => {
    const input = normalizeHearingInput({ kind: 'survey', status: 'ready', store_name: '店', meeting_date: '2026-12-04', survey: sample(), pending: ['survey_after', 'form_name', 'zzz'] });
    expect(input.kind).toBe('survey');
    expect(input.title).toBe('カウンセリングシート');
    expect(input.survey?.questions).toHaveLength(4);
    expect(input.change).toBeNull();
    expect(input.pending).toEqual(['survey_after']);
    expect(validateHearingInput(input)).toEqual([]);
  });

  it('足りないと渡せない。種類の一覧・あとで確認の名前に出る', () => {
    const input = normalizeHearingInput({ kind: 'survey', status: 'ready', store_name: '店', meeting_date: '2026-12-04', survey: defaultSurveyHearing() });
    expect(validateHearingInput(input)).toContain('フォーム名を入れてください');
    expect(HEARING_KINDS.map((k) => k.id)).toContain('survey');
    expect(hearingPendingLabel('survey_questions')).toBe('質問');
  });
});
