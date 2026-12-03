// @vitest-environment jsdom
/**
 * 顧客管理タブ（CustomersTab + CustomerList）を実際に描いて、一覧の出方・絞り込み・右の欄の出し分けを確かめる
 */
import { createElement } from 'react';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const fetchWithAuth = vi.fn();
vi.mock('@/lib/client-auth', () => ({ fetchWithAuth: (...args: unknown[]) => fetchWithAuth(...args) }));
// 本物と同じく、toast は描くたびに変わらない同じ関数にする（変わると一覧が読み込みを繰り返す）
vi.mock('@/components/ui/use-toast', () => {
  const toast = () => {};
  return { useToast: () => ({ toast }) };
});
vi.mock('@/hooks/use-debounce', () => ({ useDebounce: (v: unknown) => v }));
vi.mock('@/components/customers/MobileSheet', () => ({
  default: (p: { open: boolean; title: string }) => (p.open ? createElement('div', { 'data-slot': 'fake-sheet' }, p.title) : null),
}));
vi.mock('@/components/CustomerForm', () => ({ default: () => null }));

import CustomersTab, { type CustomersTabProps } from '@/components/customers/CustomersTab';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: Root;
let width = 0;
const originalClientWidth = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'clientWidth');

const customer = (over: Record<string, unknown>) => ({
  id: 'c1',
  store_id: 's1',
  name: '山田 花子',
  phone: '090-0000-1001',
  tags: [],
  total_visits: 14,
  total_spent: 126500,
  first_visit_date: '2025-03-08',
  last_visit_date: new Date(Date.now() - 5 * 86400000).toISOString().slice(0, 10),
  allergies: null,
  medical_history: null,
  line_friend_only: false,
  ...over,
});

const CUSTOMERS = [
  customer({ id: 'c1', allergies: 'ジアミン（カラー剤）', tags: ['カラー会員', '平日午前', '紹介'] }),
  customer({ id: 'c2', name: '鈴木 一郎', phone: '', total_visits: 1, total_spent: 4400, first_visit_date: null, last_visit_date: null }),
  customer({ id: 'c3', name: 'LINE の人', line_friend_only: true, total_visits: 0, total_spent: 0, last_visit_date: null }),
];

const ok = (body: unknown) => ({ ok: true, status: 200, json: async () => body });
const listCalls = () => fetchWithAuth.mock.calls.map((c) => String(c[0])).filter((u) => u.includes('/customers?'));

function props(over: Partial<CustomersTabProps> = {}): CustomersTabProps {
  return {
    storeId: 's1',
    view: 'list',
    onViewChange: vi.fn(),
    onSelect: vi.fn(),
    paneCustomerId: null,
    renderPane: (id) => createElement('div', { 'data-slot': 'fake-detail' }, `詳細 ${id}`),
    tagFilter: null,
    onTagFilterChange: vi.fn(),
    reloadSignal: 0,
    analytics: createElement('div', { 'data-slot': 'fake-analytics' }, '分析の中身'),
    ...over,
  };
}

async function flush() {
  await act(async () => {
    for (let i = 0; i < 4; i++) await Promise.resolve();
  });
}
async function render(p: CustomersTabProps) {
  act(() => {
    root.render(createElement(CustomersTab, p));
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
const rows = () => Array.from(container.querySelectorAll('[data-slot="customer-row"]'));
const byText = (text: string, sel = 'button') => Array.from(container.querySelectorAll(sel)).find((b) => b.textContent?.trim() === text);

beforeEach(() => {
  width = 0;
  Object.defineProperty(HTMLElement.prototype, 'clientWidth', { configurable: true, get: () => width });
  fetchWithAuth.mockReset();
  fetchWithAuth.mockImplementation(async (url: string) => {
    if (url.includes('/customers/tags')) return ok({ tags: [{ tag: 'カラー会員', count: 2 }] });
    return ok({ customers: CUSTOMERS, total: 60, friend_only_count: 1 });
  });
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  if (originalClientWidth) Object.defineProperty(HTMLElement.prototype, 'clientWidth', originalClientWidth);
});

describe('顧客管理タブ', () => {
  it('一覧: 名前・セグメント・電話番号・来店回数・タグ（2 個 + 残り）を 1 人 1 行で出す', async () => {
    await render(props());
    expect(rows()).toHaveLength(3);
    const first = rows()[0].textContent ?? '';
    expect(first).toContain('山田 花子');
    expect(first).toContain('VIP');
    expect(first).toContain('090-0000-1001');
    expect(first).toContain('14 回');
    expect(first).toContain('カラー会員');
    expect(first).toContain('平日午前');
    expect(first).not.toContain('紹介');
    expect(first).toContain('+1');
    expect(first).toContain('最終来店');
    expect(rows()[1].textContent).toContain('電話番号なし');
    expect(rows()[1].textContent).toContain('来店なし');
    expect(rows()[2].textContent).toContain('LINE 友だち（予約なし）');
    expect(container.querySelector('[data-slot="customer-total"]')?.textContent).toBe('60 件');
  });

  it('「注意あり」は登録のあるお客様だけ。アレルギーの中身は一覧に出さない', async () => {
    await render(props());
    expect(rows()[0].querySelector('[data-slot="customer-caution-mark"]')).not.toBeNull();
    expect(rows()[1].querySelector('[data-slot="customer-caution-mark"]')).toBeNull();
    expect(container.innerHTML).not.toContain('ジアミン');
  });

  it('狭いとき: 切り替えと検索・セグメントを上に貼り付ける', async () => {
    const sticky = (name: string) => container.querySelector(`[data-slot="${name}"]`)?.classList.contains('admin-sticky');
    await render(props());
    expect(sticky('customers-view-tabs')).toBe(true);
    expect(sticky('customer-tools')).toBe(true);
    const tools = container.querySelector('[data-slot="customer-tools"]')!;
    expect(tools.querySelector('input')).not.toBeNull();
    expect(tools.querySelector('[aria-label="セグメントで絞り込み"]')).not.toBeNull();
    // 件数の行と一覧は、貼り付く入れ物の外
    expect(tools.querySelector('[data-slot="customer-total"]')).toBeNull();
    expect(tools.querySelector('[data-slot="customer-row"]')).toBeNull();
  });

  it('広いとき（右に詳細の欄を出す幅）は貼り付けない', async () => {
    const sticky = (name: string) => container.querySelector(`[data-slot="${name}"]`)?.classList.contains('admin-sticky');
    width = 1200;
    await render(props());
    expect(sticky('customers-view-tabs')).toBe(false);
    expect(sticky('customer-tools')).toBe(false);
  });

  it('狭いとき: 行を押すと重ねて開く（inline = false）。右の欄は出さない', async () => {
    const onSelect = vi.fn();
    await render(props({ onSelect, paneCustomerId: 'c1' }));
    await click(rows()[1]);
    expect(onSelect).toHaveBeenCalledWith('c2', false);
    expect(container.querySelector('[data-slot="customers-pane"]')).toBeNull();
  });

  it('広いとき: 行を押すと右の欄に出す（inline = true）。選んだ行に印が付く', async () => {
    width = 1200;
    const onSelect = vi.fn();
    await render(props({ onSelect }));
    expect(container.querySelector('[data-slot="customers-pane"]')).toBeNull();
    await click(rows()[0]);
    expect(onSelect).toHaveBeenCalledWith('c1', true);
    await render(props({ onSelect, paneCustomerId: 'c1' }));
    expect(container.querySelector('[data-slot="customers-pane"]')?.textContent).toBe('詳細 c1');
    expect(rows()[0].getAttribute('data-selected')).toBe('true');
    expect(rows()[1].getAttribute('data-selected')).toBeNull();
  });

  it('セグメントのチップを押すと、その条件で取り直す', async () => {
    await render(props());
    await click(byText('VIP', '[role="radio"]'));
    expect(listCalls().at(-1)).toContain('segment=vip');
  });

  it('reloadSignal が変わると、いまの絞り込みのまま取り直す', async () => {
    await render(props());
    await click(byText('休眠', '[role="radio"]'));
    const before = listCalls().length;
    await render(props({ reloadSignal: 1 }));
    expect(listCalls().length).toBe(before + 1);
    expect(listCalls().at(-1)).toContain('segment=dormant');
  });

  it('タグの絞り込み（親から渡す）は API に付き、解除を押すと親に知らせる', async () => {
    const onTagFilterChange = vi.fn();
    await render(props({ tagFilter: 'カラー会員', onTagFilterChange }));
    expect(listCalls().at(-1)).toContain('tag=' + encodeURIComponent('カラー会員'));
    await click(container.querySelector('[aria-label="タグの絞り込みを解除"]'));
    expect(onTagFilterChange).toHaveBeenCalledWith(null);
  });

  it('「LINE 友だちのみも表示」を入れると include_friends=1 で取り直す', async () => {
    await render(props());
    const box = container.querySelector('[data-slot="friends-toggle"] input') as HTMLInputElement;
    await click(box);
    expect(listCalls().at(-1)).toContain('include_friends=1');
  });

  it('「さらに読み込む」は続きを offset 付きで取り、後ろに足す', async () => {
    await render(props());
    await click(Array.from(container.querySelectorAll('button')).find((b) => b.textContent?.includes('さらに読み込む')));
    expect(listCalls().at(-1)).toContain('offset=3');
    expect(rows()).toHaveLength(6);
  });

  it('見出しの「顧客を追加」で追加の画面を開く（最初は開いていない）', async () => {
    await render(props());
    expect(container.querySelector('[data-slot="fake-sheet"]')).toBeNull();
    await click(byText('顧客を追加'));
    expect(container.querySelector('[data-slot="fake-sheet"]')?.textContent).toBe('新規顧客を追加');
  });

  it('「分析」では一覧を描かず、分析の中身を出す。切り替えは親に知らせる', async () => {
    const onViewChange = vi.fn();
    await render(props({ view: 'analytics', onViewChange }));
    expect(container.querySelector('[data-slot="fake-analytics"]')).not.toBeNull();
    expect(rows()).toHaveLength(0);
    expect(byText('顧客を追加')).toBeUndefined();
    await click(byText('一覧'));
    expect(onViewChange).toHaveBeenCalledWith('list');
  });

  it('顧客がいないとき: 案内を出す', async () => {
    fetchWithAuth.mockImplementation(async (url: string) => (url.includes('/tags') ? ok({ tags: [] }) : ok({ customers: [], total: 0, friend_only_count: 0 })));
    await render(props());
    expect(container.textContent).toContain('まだ顧客が登録されていません');
  });
});
