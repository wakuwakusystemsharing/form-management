// @vitest-environment jsdom
/**
 * 予約管理の「分析」（ReservationAnalytics）を実際に描いて、切り替えと数字の出方を確かめる
 */
import { createElement } from 'react';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const fetchWithAuth = vi.fn();
vi.mock('@/lib/client-auth', () => ({ fetchWithAuth: (...args: unknown[]) => fetchWithAuth(...args) }));
vi.mock('@/components/ReservationSourcesPanel', () => ({
  default: (p: { storeId: string; dateFrom: string | null; formId: string | null }) =>
    createElement('div', { 'data-slot': 'fake-sources', 'data-form': p.formId ?? '', 'data-from': p.dateFrom ?? '' }),
}));

import ReservationAnalytics from '@/components/ReservationAnalytics';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: Root;

const DATA = {
  summary: { total: 9, cancelled: 1, total_revenue: 50000, average_revenue: 5556 },
  daily_stats: [
    { date: '2026-11-29', count: 2 },
    { date: '2026-12-02', count: 1 },
  ],
  monthly_stats: [
    { month: '2026-09', count: 3 },
    { month: '2026-11', count: 6 },
  ],
  menu_popularity: [
    { menu_name: 'カット', category_name: 'ヘア', count: 6, revenue: 12000 },
    { menu_name: 'カラー', category_name: '', count: 3, revenue: 30000 },
  ],
  option_popularity: [{ option_name: '炭酸シャンプー', count: 4, revenue: 4400 }],
  time_slot_distribution: [
    { time: '10:00', count: 2 },
    { time: '14:00', count: 6 },
  ],
  customer_demographics: { gender: { 女性: 6, 男性: 2 }, visit_count: { 初回: 3 }, coupon_usage: {} },
  status_distribution: { cancelled: 1, confirmed: 7, pending: 2 },
  revenue_analysis: {
    total_revenue: 50000,
    by_menu: [
      { menu_name: 'カラー', revenue: 30000 },
      { menu_name: 'カット', revenue: 12000 },
    ],
    by_month: [{ month: '2026-11', revenue: 50000 }],
  },
  by_form: [
    { form_id: 'f1', form_name: 'ご予約フォーム', count: 6, cancelled: 1, revenue: 40000 },
    { form_id: 'f2', form_name: 'ヘッドスパ専用', count: 3, cancelled: 0, revenue: 10000 },
  ],
  forms: [
    { id: 'f1', name: 'ご予約フォーム' },
    { id: 'f2', name: 'ヘッドスパ専用' },
  ],
  period: { date_from: '2026-01-01', date_to: '2026-12-31' },
  form_id: null,
};

const ok = (body: unknown) => ({ ok: true, json: async () => body });

async function flush() {
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
  });
}

async function render() {
  act(() => {
    root.render(createElement(ReservationAnalytics, { storeId: 's1' }));
  });
  await flush();
}

const q = (sel: string) => container.querySelector(sel);
/** フォームの表の中のフォーム名（絞り込み中は、上のプルダウンにも同じ名前が出るので表の中だけを探す） */
const formLink = (text: string) => Array.from(container.querySelectorAll('table button')).find((b) => b.textContent?.trim() === text);
const byText = (text: string) => Array.from(container.querySelectorAll('button')).find((b) => b.textContent?.trim() === text);

async function click(el: Element | null | undefined) {
  if (!el) throw new Error('押す要素が見つかりません');
  await act(async () => {
    el.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    await Promise.resolve();
  });
  await flush();
}

/** 読み上げ用の表から、グラフの中身を「名前: 数字」で読む */
const chartRows = (scope: Element | null) =>
  Array.from(scope?.querySelectorAll('[data-slot="analytics-column-chart"] table tr') ?? []).map((tr) => `${tr.querySelector('th')?.textContent}: ${tr.querySelector('td')?.textContent}`);

beforeEach(() => {
  fetchWithAuth.mockReset();
  fetchWithAuth.mockResolvedValue(ok(DATA));
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

describe('ReservationAnalytics', () => {
  it('最初の読み込み: 期間を付けて API を呼び、上の数字とキャンセル率を出す', async () => {
    await render();
    const url = String(fetchWithAuth.mock.calls[0][0]);
    expect(url).toContain('/api/stores/s1/reservations/analytics?');
    expect(url).toContain('date_from=');
    expect(url).not.toContain('form_id=');
    const stats = Array.from(container.querySelectorAll('[data-slot="analytics-stat"]')).map((el) => el.textContent);
    expect(stats[0]).toContain('予約数');
    expect(stats[0]).toContain('9件');
    expect(stats[1]).toContain('1件');
    expect(stats[1]).toContain('キャンセル率 10%');
    expect(stats[2]).toMatch(/50,000/);
    expect(stats[3]).toMatch(/5,556/);
    expect(container.textContent).toContain('集計対象: 2026/1/1 〜 2026/12/31');
  });

  it('概要: 月ごとのグラフは、予約の無い月も 0 件で並べる。日ごとに切り替えられる', async () => {
    await render();
    const overview = q('[data-slot="analytics-overview"]');
    expect(chartRows(overview)).toEqual(['2026年9月: 3 件', '2026年10月: 0 件', '2026年11月: 6 件']);
    await click(byText('日ごと'));
    expect(chartRows(q('[data-slot="analytics-overview"]'))).toEqual(['11/29: 2 件', '11/30: 0 件', '12/1: 0 件', '12/2: 1 件']);
  });

  it('概要: ステータスは 確認済み → 保留中 → キャンセル の順に、割合つきで出す', async () => {
    await render();
    const rows = Array.from(container.querySelectorAll('[data-slot="analytics-share-list"] li')).map((li) => li.textContent);
    expect(rows).toHaveLength(3);
    expect(rows[0]).toContain('確認済み');
    expect(rows[0]).toContain('7件');
    expect(rows[0]).toContain('70%');
    expect(rows[1]).toContain('保留中');
    expect(rows[2]).toContain('キャンセル');
  });

  it('概要: フォーム名を押すと、そのフォームで取り直す。もう一度押すと解除', async () => {
    await render();
    await click(formLink('ヘッドスパ専用'));
    expect(String(fetchWithAuth.mock.calls.at(-1)?.[0])).toContain('form_id=f2');
    await click(formLink('ヘッドスパ専用'));
    expect(String(fetchWithAuth.mock.calls.at(-1)?.[0])).not.toContain('form_id=');
  });

  it('メニュー: 予約数の多い順 → 「売上」に切り替えると売上の多い順', async () => {
    await render();
    await click(byText('メニュー'));
    const menuCard = () => container.querySelectorAll('[data-slot="analytics-menus"] [data-slot="analytics-rank-bars"]')[0];
    const names = () => Array.from(menuCard().querySelectorAll('li')).map((li) => li.querySelector('span')?.textContent);
    expect(names()).toEqual(['ヘア > カット', 'カラー']);
    expect(menuCard().textContent).toContain('6 件');
    expect(menuCard().textContent).toContain('67%');
    const toggle = container.querySelector('[aria-label="メニューの並べ方"]');
    await click(Array.from(toggle?.querySelectorAll('button') ?? []).find((b) => b.textContent === '売上'));
    expect(names()).toEqual(['カラー', 'ヘア > カット']);
    expect(menuCard().textContent).toMatch(/30,000/);
    // オプションの欄は別に切り替える（メニューを売上にしても、オプションは選ばれた数のまま）
    const optionCard = container.querySelectorAll('[data-slot="analytics-menus"] [data-slot="analytics-rank-bars"]')[1];
    expect(optionCard.textContent).toContain('炭酸シャンプー');
    expect(optionCard.textContent).toContain('4 件');
  });

  it('時間帯: いちばん多い時間帯を出し、予約の無い時刻も 0 件で並べる', async () => {
    await render();
    await click(byText('時間帯'));
    expect(q('[data-slot="analytics-peak"]')?.textContent).toContain('14 時台');
    expect(q('[data-slot="analytics-peak"]')?.textContent).toContain('6 件（75%）');
    const rows = chartRows(q('[data-slot="analytics-time"]'));
    expect(rows).toHaveLength(5);
    expect(rows[0]).toBe('10 時台: 2 件');
    expect(rows[1]).toBe('11 時台: 0 件');
  });

  it('顧客属性: 3 つの欄を出し、データの無い欄は「データがありません」', async () => {
    await render();
    await click(byText('顧客属性'));
    const pane = q('[data-slot="analytics-customers"]');
    expect(pane?.textContent).toContain('女性');
    expect(pane?.textContent).toContain('75%');
    expect(pane?.textContent).toContain('初回');
    expect(pane?.textContent).toContain('データがありません');
  });

  it('売上: 月ごとの売上・メニューごとの売上・フォームごとの売上を出す', async () => {
    await render();
    await click(byText('売上'));
    const pane = q('[data-slot="analytics-revenue"]');
    expect(chartRows(pane)[0]).toMatch(/2026年11月: .*50,000/);
    expect(pane?.textContent).toContain('メニュー別売上');
    expect(pane?.textContent).toContain('フォーム別売上');
    expect(pane?.textContent).toMatch(/40,000/);
  });

  it('流入経路: 上の期間とフォームをそのまま渡す', async () => {
    await render();
    await click(formLink('ヘッドスパ専用'));
    await click(byText('流入経路'));
    const panel = q('[data-slot="fake-sources"]');
    expect(panel?.getAttribute('data-form')).toBe('f2');
    expect(panel?.getAttribute('data-from')).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });

  it('期間を変えると取り直す（全期間は日付を付けない）', async () => {
    await render();
    const before = fetchWithAuth.mock.calls.length;
    await click(Array.from(container.querySelectorAll('[role="radio"]')).find((b) => b.textContent === '全期間'));
    expect(fetchWithAuth.mock.calls.length).toBe(before + 1);
    expect(String(fetchWithAuth.mock.calls.at(-1)?.[0])).not.toContain('date_from=');
  });

  it('予約が 1 件も無いとき: 落ちずに「データがありません」を出し、キャンセル率は出さない', async () => {
    fetchWithAuth.mockResolvedValue(
      ok({
        ...DATA,
        summary: { total: 0, cancelled: 0, total_revenue: 0, average_revenue: 0 },
        daily_stats: [],
        monthly_stats: [],
        menu_popularity: [],
        option_popularity: [],
        time_slot_distribution: [],
        customer_demographics: { gender: {}, visit_count: {}, coupon_usage: {} },
        status_distribution: {},
        revenue_analysis: { total_revenue: 0, by_menu: [], by_month: [] },
        by_form: [],
      })
    );
    await render();
    expect(container.textContent).not.toContain('キャンセル率');
    expect(container.textContent).toContain('データがありません');
    for (const tab of ['メニュー', '時間帯', '顧客属性', '売上']) {
      await click(byText(tab));
      expect(container.textContent).toContain('データがありません');
    }
    expect(q('[data-slot="analytics-peak"]')).toBeNull();
  });

  it('読み込みに失敗したら、理由を出す', async () => {
    fetchWithAuth.mockResolvedValue({ ok: false, json: async () => ({ error: 'この店舗へのアクセス権限がありません' }) });
    await render();
    expect(container.textContent).toContain('この店舗へのアクセス権限がありません');
  });
});
