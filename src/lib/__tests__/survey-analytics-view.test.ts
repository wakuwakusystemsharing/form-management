// @vitest-environment jsdom
/**
 * アンケートの分析（SurveyAnalytics）を実際に描いて、切り替えと数字の出方を確かめる。
 * グラフの中身は、読み上げ用の表（sr-only）から読む
 */
import { createElement } from 'react';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const fetchWithAuth = vi.fn();
vi.mock('@/lib/client-auth', () => ({ fetchWithAuth: (...args: unknown[]) => fetchWithAuth(...args) }));

import SurveyAnalytics from '@/components/SurveyAnalytics';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: Root;

const FORM_A = { id: 'A', name: '来店後アンケート' };
const FORM_B = { id: 'B', name: '初回カウンセリング' };

const QUESTIONS = [
  {
    title: '本日の満足度',
    type: 'radio',
    kind: 'choice',
    answered: 10,
    answer_rate: 100,
    rows: [
      { label: 'とても満足', count: 6, percent: 60 },
      { label: '満足', count: 4, percent: 40 },
      { label: '不満', count: 0, percent: 0 },
    ],
  },
  { title: 'ご意見', type: 'textarea', kind: 'text', answered: 2, answer_rate: 20, samples: [{ text: '丁寧でよかったです', submitted_at: '2026-12-01T03:00:00Z' }, { text: 'また来ます', submitted_at: '2026-11-20T03:00:00Z' }] },
  { title: 'お誕生日', type: 'birthday', kind: 'age', answered: 4, answer_rate: 40, average_age: 34, rows: [{ label: '30代', count: 4, percent: 100 }] },
  { title: 'ご来店日', type: 'date', kind: 'other', answered: 3, answer_rate: 30 },
  { title: '前に使っていた質問', type: 'extra', kind: 'text', answered: 1, answer_rate: 10, samples: [{ text: '古い回答', submitted_at: '2026-10-01T03:00:00Z' }], extra: true },
];

function body(over: Record<string, unknown> = {}) {
  return {
    summary: { total: 14, respondents: 11, repeat_respondents: 2, anonymous: 1, linked_customers: 7, last_submitted_at: '2026-12-02T03:00:00Z' },
    by_form: [
      { form_id: 'A', name: '来店後アンケート', count: 10, respondents: 8, last_submitted_at: '2026-12-02T03:00:00Z' },
      { form_id: 'B', name: '初回カウンセリング', count: 3, respondents: 3, last_submitted_at: '2026-11-10T03:00:00Z' },
      { form_id: 'gone', name: '削除されたアンケート', count: 1, respondents: 1, last_submitted_at: '2026-09-10T03:00:00Z' },
    ],
    monthly: [
      { month: '2026-09', count: 1 },
      { month: '2026-11', count: 5 },
      { month: '2026-12', count: 8 },
    ],
    daily: [
      { date: '2026-11-30', count: 2 },
      { date: '2026-12-02', count: 8 },
    ],
    weekday: ['日', '月', '火', '水', '木', '金', '土'].map((label, i) => ({ weekday: i, label, count: i === 3 ? 9 : i === 6 ? 5 : 0 })),
    hourly: Array.from({ length: 24 }, (_, hour) => ({ hour, count: hour === 12 ? 6 : hour === 20 ? 8 : 0 })),
    questions: null,
    forms: [FORM_A, FORM_B],
    period: { date_from: '2025-12-04', date_to: '2026-12-03' },
    form_id: null,
    ...over,
  };
}

const ok = (b: unknown) => ({ ok: true, status: 200, json: async () => b });
const calls = () => fetchWithAuth.mock.calls.map((c) => String(c[0]));
const formIdOf = (url: string) => new URL(url, 'http://x').searchParams.get('form_id');

/** フォームを選んだ呼び出しには、質問ごとの集計を付けて返す */
function serve(forms = [FORM_A, FORM_B]) {
  fetchWithAuth.mockImplementation(async (url: string) => {
    const id = formIdOf(url);
    return ok(body({ forms, form_id: id, questions: id ? QUESTIONS : null }));
  });
}

async function flush() {
  await act(async () => {
    for (let i = 0; i < 6; i++) await Promise.resolve();
  });
}
async function render() {
  act(() => {
    root.render(createElement(SurveyAnalytics, { storeId: 's1' }));
  });
  await flush();
}
async function click(el: Element | null | undefined) {
  if (!el) throw new Error('押す要素が見つかりません');
  await act(async () => {
    el.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    await Promise.resolve();
  });
  await flush();
}
const slot = (name: string) => container.querySelector(`[data-slot="${name}"]`);
const slots = (name: string) => Array.from(container.querySelectorAll(`[data-slot="${name}"]`));
const chip = (text: string) => Array.from(container.querySelectorAll('[aria-label="分析の内容"] [role="radio"]')).find((b) => b.textContent?.trim() === text);
const chips = () => Array.from(container.querySelectorAll('[aria-label="分析の内容"] [role="radio"]')).map((b) => `${b.textContent?.trim()}${b.getAttribute('aria-checked') === 'true' ? '*' : ''}`);
const stats = () => slots('analytics-stat').map((el) => el.textContent ?? '');
const tableRows = (el: Element | null) => Array.from(el?.querySelectorAll('table.sr-only tbody tr') ?? []).map((tr) => tr.textContent ?? '');
const button = (text: string, scope: ParentNode = container) => Array.from(scope.querySelectorAll('button')).find((b) => b.textContent?.trim() === text);

beforeEach(() => {
  fetchWithAuth.mockReset();
  serve();
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

describe('アンケートの分析', () => {
  it('上の数字: 回答数 / 回答した人数（顧客の人数つき）/ 2 回以上答えた人 / 最後の回答', async () => {
    await render();
    const s = stats();
    expect(s).toHaveLength(4);
    expect(s[0]).toContain('回答数');
    expect(s[0]).toContain('14件');
    expect(s[1]).toContain('11人');
    expect(s[1]).toContain('うち顧客 7 人');
    expect(s[2]).toContain('2人');
    expect(s[3]).toContain('2026/12/2');
    expect(slot('survey-analytics')?.textContent).toContain('LINE の外から答えた回答が 1 件');
  });

  it('最初に出すのは「質問ごとの回答」。アンケートが 2 つ以上なら、選ぶ案内を出す', async () => {
    await render();
    expect(chips()).toEqual(['概要', '質問ごとの回答*', '回答のタイミング']);
    expect(calls()).toHaveLength(1);
    expect(formIdOf(calls()[0])).toBeNull();
    const pick = slot('survey-pick-form');
    expect(pick?.textContent).toContain('アンケートを 1 つ選ぶと見られます');
    expect(pick?.textContent).toContain('来店後アンケート（10件）');
    expect(slot('survey-question-stat')).toBeNull();
  });

  it('案内のボタンでアンケートを選ぶと、そのアンケートで読み込み直して質問ごとの集計を出す', async () => {
    await render();
    await click(Array.from(slot('survey-pick-form')?.querySelectorAll('button') ?? [])[0]);
    expect(formIdOf(calls()[calls().length - 1])).toBe('A');
    const cards = slots('survey-question-stat');
    expect(cards).toHaveLength(5);
    expect(cards[0].textContent).toContain('Q1. 本日の満足度');
    expect(cards[0].textContent).toContain('単一選択');
    expect(cards[0].textContent).toContain('回答 10 件（回答率 100%）');
    expect(cards[0].textContent).toContain('とても満足');
    expect(cards[0].textContent).toContain('6 件');
    expect(cards[0].textContent).toContain('60%');
    // 選ばれなかった選択肢も出す
    expect(cards[0].textContent).toContain('不満');
    expect(cards[1].textContent).toContain('丁寧でよかったです');
    expect(cards[1].textContent).toContain('2026/12/1');
    expect(cards[2].textContent).toContain('平均 34 歳');
    expect(cards[3].textContent).toContain('回答数だけを集計しています');
    // 質問の一覧に無い回答項目は、番号を付けずに後ろへ
    expect(cards[4].textContent).toContain('前に使っていた質問');
    expect(cards[4].textContent).not.toContain('Q5');
    expect(slot('survey-questions')?.textContent).toContain('そのほかの回答項目');
  });

  it('アンケートが 1 つだけの店舗では、最初からそのアンケートを選んだ状態にする', async () => {
    serve([FORM_A]);
    await render();
    expect(calls().map(formIdOf)).toEqual([null, 'A']);
    expect(slot('survey-pick-form')).toBeNull();
    expect(slots('survey-question-stat').length).toBeGreaterThan(0);
  });

  it('1 つだけの店舗でも、「すべてのアンケート」に戻したあとは選び直さない', async () => {
    serve([FORM_A]);
    await render();
    await click(chip('概要'));
    await click(button('来店後アンケート', slot('survey-by-form')!));
    expect(formIdOf(calls()[calls().length - 1])).toBeNull();
    await flush();
    expect(calls().map(formIdOf)).toEqual([null, 'A', null]);
  });

  it('概要: 回答数の移り変わり（月ごと = 間の月を 0 で埋める / 日ごと）とアンケートごとの回答数', async () => {
    await render();
    await click(chip('概要'));
    expect(chips()).toEqual(['概要*', '質問ごとの回答', '回答のタイミング']);
    const months = tableRows(slot('survey-trend'));
    expect(months).toHaveLength(4);
    expect(months[0]).toContain('2026年9月');
    expect(months[1]).toContain('0 件');
    expect(months[3]).toContain('8 件');
    await click(button('日ごと', slot('survey-trend')!));
    const days = tableRows(slot('survey-trend'));
    expect(days).toHaveLength(3);
    expect(days[2]).toContain('12/2');
    expect(days[2]).toContain('8 件');

    const byForm = slot('survey-by-form');
    expect(byForm?.textContent).toContain('初回カウンセリング');
    expect(byForm?.textContent).toContain('3 件');
    // 消えたアンケートは押せない
    expect(button('削除されたアンケート', byForm!)).toBeUndefined();
    expect(byForm?.textContent).toContain('削除されたアンケート');
    expect(slot('survey-question-stat')).toBeNull();
  });

  it('概要: アンケートの名前を押すと絞り込み、もう一度押すと外す', async () => {
    await render();
    await click(chip('概要'));
    await click(button('初回カウンセリング', slot('survey-by-form')!));
    expect(formIdOf(calls()[calls().length - 1])).toBe('B');
    expect(button('初回カウンセリング', slot('survey-by-form')!)?.getAttribute('aria-pressed')).toBe('true');
    await click(button('初回カウンセリング', slot('survey-by-form')!));
    expect(formIdOf(calls()[calls().length - 1])).toBeNull();
  });

  it('回答のタイミング: 曜日は 7 つ、時間帯は回答のあった時間のあいだ。いちばん多い所を出す', async () => {
    await render();
    await click(chip('回答のタイミング'));
    const weekdays = tableRows(slot('survey-weekday'));
    expect(weekdays).toHaveLength(7);
    expect(weekdays[3]).toContain('水曜日');
    expect(weekdays[3]).toContain('9 件');
    expect(slot('survey-weekday')?.textContent).toContain('いちばん多いのは 水曜日');
    const hours = tableRows(slot('survey-hourly'));
    expect(hours).toHaveLength(9);
    expect(hours[0]).toContain('12時台');
    expect(hours[8]).toContain('20時台');
    expect(slot('survey-hourly')?.textContent).toContain('いちばん多いのは 20時台');
  });

  it('回答が無い期間: 質問ごとの回答に案内を出す', async () => {
    fetchWithAuth.mockImplementation(async () =>
      ok(body({ forms: [FORM_A], form_id: 'A', questions: [], summary: { total: 0, respondents: 0, repeat_respondents: 0, anonymous: 0, linked_customers: 0, last_submitted_at: null }, by_form: [], monthly: [], daily: [], hourly: Array.from({ length: 24 }, (_, hour) => ({ hour, count: 0 })) }))
    );
    await render();
    expect(slot('survey-questions')?.textContent).toContain('この期間の回答はありません');
    expect(stats()[3]).toContain('—');
  });

  it('読み込めなかったとき: 理由を出す', async () => {
    fetchWithAuth.mockImplementation(async () => ({ ok: false, status: 500, json: async () => ({ error: 'アンケートの分析を取得できませんでした' }) }));
    await render();
    expect(container.textContent).toContain('アンケートの分析を取得できませんでした');
  });
});
