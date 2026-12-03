import { describe, expect, it } from 'vitest';
import {
  attachSurveyRespondents,
  filterSurveyResponses,
  groupSurveyResponsesByDay,
  matchesSurveyResponseSearch,
  resolveSurveysView,
  surveyAnswerEntries,
  surveyAnswerPreview,
  surveyRespondentName,
  surveySubmittedParts,
} from '@/lib/survey-response-list';

describe('resolveSurveysView', () => {
  it('既定は回答一覧。知らない値も回答一覧', () => {
    expect(resolveSurveysView(null, { forms: true, analytics: true })).toBe('list');
    expect(resolveSurveysView('xxx', { forms: true, analytics: true })).toBe('list');
    expect(resolveSurveysView('forms', { forms: true, analytics: true })).toBe('forms');
    expect(resolveSurveysView('analytics', { forms: true, analytics: true })).toBe('analytics');
  });

  it('出していない「フォーム」「分析」は回答一覧になる', () => {
    expect(resolveSurveysView('forms', { forms: false, analytics: true })).toBe('list');
    expect(resolveSurveysView('analytics', { forms: true, analytics: false })).toBe('list');
  });
});

describe('surveyAnswerEntries', () => {
  it('質問と回答を上から順に。文字列の JSON も読む', () => {
    expect(surveyAnswerEntries({ id: 'a', responses: { 満足度: 'とても満足', ご意見: '丁寧でした' } })).toEqual([
      { label: '満足度', value: 'とても満足' },
      { label: 'ご意見', value: '丁寧でした' },
    ]);
    expect(surveyAnswerEntries({ id: 'a', answers: '{"Q1":"はい"}' })).toEqual([{ label: 'Q1', value: 'はい' }]);
  });

  it('配列は「, 」でつなぎ、数字は文字にする。空の回答は空文字', () => {
    expect(surveyAnswerEntries({ id: 'a', responses: { 好きなもの: ['A', 'B'], 人数: 3, 空: null, 箱: { a: 1 } } })).toEqual([
      { label: '好きなもの', value: 'A, B' },
      { label: '人数', value: '3' },
      { label: '空', value: '' },
      { label: '箱', value: '{"a":1}' },
    ]);
  });

  it('読めない内容は空の一覧（画面を止めない）', () => {
    expect(surveyAnswerEntries({ id: 'a', responses: '{こわれた' })).toEqual([]);
    expect(surveyAnswerEntries({ id: 'a' })).toEqual([]);
    expect(surveyAnswerEntries({ id: 'a', responses: ['x'] })).toEqual([]);
  });
});

describe('surveyAnswerPreview', () => {
  it('回答のある最初の 2 つを「質問: 回答」でつなぐ', () => {
    expect(surveyAnswerPreview({ id: 'a', responses: { 空: '', 満足度: 'とても満足', ご意見: '丁寧でした', 三つ目: 'x' } })).toBe('満足度: とても満足 / ご意見: 丁寧でした');
  });

  it('改行は空白にする。回答が無ければ空文字', () => {
    expect(surveyAnswerPreview({ id: 'a', responses: { ご意見: '一行目\n二行目' } })).toBe('ご意見: 一行目 二行目');
    expect(surveyAnswerPreview({ id: 'a', responses: {} })).toBe('');
  });
});

describe('surveyRespondentName', () => {
  it('顧客の名前 → LINE の表示名 → 空文字', () => {
    expect(surveyRespondentName({ id: 'a', customer_name: '山田 花子', line_display_name: 'はな' })).toBe('山田 花子');
    expect(surveyRespondentName({ id: 'a', line_display_name: ' はな ' })).toBe('はな');
    expect(surveyRespondentName({ id: 'a' })).toBe('');
  });
});

describe('surveySubmittedParts', () => {
  it('日本時間の日付と時刻にする（UTC の 15 時は、日本の翌日 0 時）', () => {
    expect(surveySubmittedParts('2026-12-02T15:05:00Z')).toEqual({ date: '2026-12-03', time: '00:05' });
    expect(surveySubmittedParts('2026-12-03T05:20:00+09:00')).toEqual({ date: '2026-12-03', time: '05:20' });
  });

  it('読めない日時は空', () => {
    expect(surveySubmittedParts('')).toEqual({ date: '', time: '' });
    expect(surveySubmittedParts(undefined)).toEqual({ date: '', time: '' });
  });
});

describe('groupSurveyResponsesByDay', () => {
  const rows = [
    { id: 'old', submitted_at: '2026-11-20T03:00:00Z' },
    { id: 't1', submitted_at: '2026-12-03T02:00:00Z' },
    { id: 't2', submitted_at: '2026-12-03T05:00:00Z' },
    { id: 'y', submitted_at: '2026-12-02T05:00:00Z' },
    { id: 'none' },
  ];

  it('新しい日から。同じ日の中は新しい回答から。日時の無い回答は最後の「日付なし」', () => {
    const groups = groupSurveyResponsesByDay(rows, '2026-12-03');
    expect(groups.map((g) => g.label)).toEqual(['今日', '昨日', '11月20日（金）', '日付なし']);
    expect(groups[0].items.map((r) => r.id)).toEqual(['t2', 't1']);
    expect(groups[0].sub).toBe('12/3（木）');
    expect(groups[3].items.map((r) => r.id)).toEqual(['none']);
  });
});

describe('filterSurveyResponses', () => {
  const rows = [
    { id: 'a', survey_form_id: 'f1' },
    { id: 'b', survey_form_id: 'f2' },
  ];
  it('アンケートで絞り込む（all はすべて）', () => {
    expect(filterSurveyResponses(rows, 'all').map((r) => r.id)).toEqual(['a', 'b']);
    expect(filterSurveyResponses(rows, 'f2').map((r) => r.id)).toEqual(['b']);
  });
});

describe('attachSurveyRespondents', () => {
  const customers = [
    { id: 'c1', name: '山田 花子', line_user_id: 'U1' },
    { id: 'c2', name: 'LINE の人', line_user_id: 'U2', line_friend_only: true },
  ];

  it('LINE のユーザー ID が同じ顧客の ID と名前を付ける', () => {
    const out = attachSurveyRespondents([{ id: 'a', line_user_id: 'U1' }], customers);
    expect(out[0]).toMatchObject({ id: 'a', customer_id: 'c1', customer_name: '山田 花子' });
  });

  it('友だちだけの顧客・見つからない人・LINE の外からの回答には付けない', () => {
    const out = attachSurveyRespondents([{ id: 'a', line_user_id: 'U2' }, { id: 'b', line_user_id: 'U9' }, { id: 'c', line_user_id: null }], customers);
    for (const row of out) {
      expect(row.customer_id).toBeNull();
      expect(row.customer_name).toBeNull();
    }
  });

  it('元の行は書き換えない', () => {
    const row = { id: 'a', line_user_id: 'U1' };
    attachSurveyRespondents([row], customers);
    expect(row).toEqual({ id: 'a', line_user_id: 'U1' });
  });
});

describe('matchesSurveyResponseSearch', () => {
  const row = { id: 'a', responses: { ご意見: 'カラーがよかった' }, line_display_name: 'はな', customer_name: '山田 花子' };
  it('回答の内容・顧客の名前・LINE の表示名のどれかに含まれれば一致（大文字小文字は区別しない）', () => {
    expect(matchesSurveyResponseSearch(row, 'カラー')).toBe(true);
    expect(matchesSurveyResponseSearch(row, '山田')).toBe(true);
    expect(matchesSurveyResponseSearch(row, 'はな')).toBe(true);
    expect(matchesSurveyResponseSearch({ id: 'b', responses: { Q: 'ABC' } }, 'abc')).toBe(true);
    expect(matchesSurveyResponseSearch(row, 'パーマ')).toBe(false);
  });
});
