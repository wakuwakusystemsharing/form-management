// @vitest-environment jsdom
/**
 * 顧客管理の「分析」（CustomerAnalytics + CustomerSurveyAnalytics）を実際に描いて、切り替えと数字の出方を確かめる。
 * グラフの中身は、読み上げ用の表（sr-only）から読む
 */
import { createElement } from 'react';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const fetchWithAuth = vi.fn();
vi.mock('@/lib/client-auth', () => ({ fetchWithAuth: (...args: unknown[]) => fetchWithAuth(...args) }));

import CustomerAnalytics from '@/components/CustomerAnalytics';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: Root;

const MONTHS = Array.from({ length: 12 }, (_, i) => ({ month: `2026-${String(i + 1).padStart(2, '0')}`, count: i === 10 ? 7 : i === 2 ? 3 : 0 }));

const DATA = {
  total_customers: 20,
  segment_distribution: { new: 4, repeat: 10, vip: 2, dormant: 4 },
  type_distribution: { new: 0, regular: 20, vip: 0, inactive: 0 },
  monthly_new_customers: MONTHS,
  gender_distribution: { male: 5, female: 12, other: 0, unknown: 3 },
  age_distribution: [
    { age_group: '20代', count: 6 },
    { age_group: '30代', count: 9 },
  ],
  line_friend_rate: 75,
  line_friend_connected: 9,
  line_linked_customers: 12,
  avg_visit_interval_days: 42,
  repeat_rate: 60,
  top_customers_by_revenue: [
    { customer_id: 'c1', name: '山田 花子', total_spent: 126500, total_visits: 14 },
    { customer_id: 'c2', name: '小林 由美', total_spent: 98000, total_visits: 11 },
  ],
  segment_avg_spending: [
    { segment: 'new', avg_spending: 6900, customer_count: 4 },
    { segment: 'vip', avg_spending: 84200, customer_count: 2 },
  ],
};

const SURVEY = {
  total_responses: 30,
  form_count: 2,
  total_customers: 20,
  line_linked: 12,
  responded: 6,
  response_rate: 50,
  unregistered_respondents: 3,
  by_form: [{ form_id: 'f1', name: '来店後アンケート', customers: 5, rate: 42 }],
  by_segment: [{ segment: 'vip', label: 'VIP', customers: 2, responded: 2, rate: 100 }],
  compare: { responded: { customers: 6, avg_visits: 6.2, avg_spent: 41300 }, not_responded: { customers: 6, avg_visits: 2.8, avg_spent: 17900 } },
};

const ok = (body: unknown) => ({ ok: true, status: 200, json: async () => body });
const calls = () => fetchWithAuth.mock.calls.map((c) => String(c[0]));

async function flush() {
  await act(async () => {
    for (let i = 0; i < 5; i++) await Promise.resolve();
  });
}
async function render(p: Record<string, unknown> = {}) {
  act(() => {
    root.render(createElement(CustomerAnalytics, { storeId: 's1', ...p } as never));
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
const chip = (text: string) => Array.from(container.querySelectorAll('[role="radio"]')).find((b) => b.textContent?.trim() === text);
const chips = () => Array.from(container.querySelectorAll('[role="radio"]')).map((b) => b.textContent?.trim());
const slot = (name: string) => container.querySelector(`[data-slot="${name}"]`);
const stats = () => Array.from(container.querySelectorAll('[data-slot="analytics-stat"]')).map((el) => el.textContent ?? '');
const tableRows = (el: Element | null) => Array.from(el?.querySelectorAll('table.sr-only tbody tr') ?? []).map((tr) => tr.textContent ?? '');

beforeEach(() => {
  fetchWithAuth.mockReset();
  fetchWithAuth.mockImplementation(async (url: string) => (url.includes('survey-analytics') ? ok(SURVEY) : ok(DATA)));
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

describe('顧客管理の「分析」', () => {
  it('上の数字: 顧客の数 / リピート率 / 平均来店間隔 / LINE 友だち追加率（人数つき）', async () => {
    await render();
    const s = stats();
    expect(s).toHaveLength(4);
    expect(s[0]).toContain('顧客の数');
    expect(s[0]).toContain('20人');
    expect(s[1]).toContain('リピート率');
    expect(s[1]).toContain('60%');
    expect(s[2]).toContain('42日');
    expect(s[3]).toContain('75%');
    expect(s[3]).toContain('9 / 12 人');
  });

  it('切り替えは 概要 / 顧客属性 / 売上 / アンケート（「来店パターン」は無い）', async () => {
    await render();
    expect(chips()).toEqual(['概要', '顧客属性', '売上', 'アンケート']);
  });

  it('showSurvey = false のときは「アンケート」を出さない', async () => {
    await render({ showSurvey: false });
    expect(chips()).toEqual(['概要', '顧客属性', '売上']);
  });

  it('概要: 新しいお客様の数を 12 か月ぶん、セグメントを 4 つ出す', async () => {
    await render();
    const rows = tableRows(slot('customer-new-trend'));
    expect(rows).toHaveLength(12);
    expect(rows[10]).toContain('2026年11月');
    expect(rows[10]).toContain('7 人');
    expect(rows[0]).toContain('0 人');
    const seg = slot('customer-segments')?.textContent ?? '';
    expect(seg).toContain('リピーター');
    expect(seg).toContain('10 人');
    expect(seg).toContain('50%');
    expect(seg.indexOf('新規')).toBeLessThan(seg.indexOf('休眠'));
    // 選んでいない内容は描かない
    expect(slot('customer-gender')).toBeNull();
    expect(slot('customer-ranking')).toBeNull();
  });

  it('顧客属性: 年代と性別', async () => {
    await render();
    await click(chip('顧客属性'));
    const ages = tableRows(slot('customer-ages'));
    expect(ages).toHaveLength(2);
    expect(ages[1]).toContain('30代');
    expect(ages[1]).toContain('9 人');
    const g = slot('customer-gender')?.textContent ?? '';
    expect(g).toContain('女性');
    expect(g).toContain('12 人');
    expect(g).toContain('60%');
    expect(slot('customer-new-trend')).toBeNull();
  });

  it('売上: 行を押すと onCustomerClick。セグメントごとの平均は多い順', async () => {
    const onCustomerClick = vi.fn();
    await render({ onCustomerClick });
    await click(chip('売上'));
    const ranking = slot('customer-ranking');
    expect(ranking?.textContent).toContain('山田 花子');
    expect(ranking?.textContent).toContain('14回来店');
    await click(ranking?.querySelectorAll('button')[1]);
    expect(onCustomerClick).toHaveBeenCalledWith('c2');
    const spend = slot('customer-segment-spending')?.textContent ?? '';
    expect(spend).toContain('VIP（2人）');
    expect(spend.indexOf('VIP')).toBeLessThan(spend.indexOf('新規'));
  });

  it('アンケート: 開いたときに読み込み、数字・割合・比べる表を出す', async () => {
    await render();
    expect(calls().some((u) => u.includes('survey-analytics'))).toBe(false);
    await click(chip('アンケート'));
    expect(calls().some((u) => u.includes('/customers/survey-analytics'))).toBe(true);
    const sv = container.querySelector('[data-slot-name="customer-survey-analytics"]');
    const s = Array.from(sv?.querySelectorAll('[data-slot="analytics-stat"]') ?? []).map((el) => el.textContent ?? '');
    expect(s).toHaveLength(4);
    expect(s[0]).toContain('6人');
    expect(s[1]).toContain('50%');
    expect(sv?.textContent).toContain('来店後アンケート');
    expect(sv?.textContent).toContain('2人 / 2人');
    const compare = sv?.querySelector('[data-slot-name="customer-survey-compare"]')?.textContent ?? '';
    expect(compare).toContain('6.2回');
    expect(compare).toContain('17,900');
  });

  it('アンケートの回答がまだ無いとき: 案内を出す', async () => {
    fetchWithAuth.mockImplementation(async (url: string) => (url.includes('survey-analytics') ? ok({ ...SURVEY, total_responses: 0 }) : ok(DATA)));
    await render();
    await click(chip('アンケート'));
    expect(container.querySelector('[data-slot-name="customer-survey-empty"]')?.textContent).toContain('回答がまだありません');
  });

  it('読み込めなかったとき: 「データが見つかりませんでした」', async () => {
    fetchWithAuth.mockImplementation(async () => ({ ok: false, status: 500, json: async () => ({}) }));
    await render();
    expect(container.textContent).toContain('データが見つかりませんでした');
  });
});
