// @vitest-environment jsdom
/**
 * 顧客詳細（CustomerDetail）を「その場に描く」形（一覧の右の欄）と、今までの重ねて開く形で描いて確かめる
 */
import { createElement } from 'react';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const fetchWithAuth = vi.fn();
vi.mock('@/lib/client-auth', () => ({ fetchWithAuth: (...args: unknown[]) => fetchWithAuth(...args) }));
vi.mock('@/components/ui/use-toast', () => {
  const toast = () => {};
  return { useToast: () => ({ toast }) };
});
vi.mock('@/components/line-flex/CustomerLineAnswers', () => ({ default: () => null }));
vi.mock('@/components/CustomerForm', () => ({
  default: () => createElement('div', { 'data-slot': 'fake-form' }),
  customerToFormData: (c: unknown) => c,
}));
vi.mock('@/components/customers/MobileSheet', () => ({
  default: (p: { open: boolean; title: string; children: unknown }) =>
    p.open ? createElement('div', { 'data-slot': 'fake-sheet', 'data-title': p.title }, p.children as never) : null,
}));

import CustomerDetail from '@/components/CustomerDetail';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: Root;

const CUSTOMER = {
  id: 'c1',
  store_id: 's1',
  name: '山田 花子',
  name_kana: 'ヤマダ ハナコ',
  phone: '090-0000-1001',
  email: null,
  tags: ['カラー会員'],
  total_visits: 14,
  total_spent: 126500,
  first_visit_date: '2025-03-08',
  last_visit_date: '2026-11-12',
  allergies: 'ジアミン（カラー剤）',
  medical_history: null,
  notes: '駐車場を使う',
  line_user_id: null,
};
const VISITS = [{ id: 'v1', customer_id: 'c1', visit_date: '2026-11-12', visit_time: '10:30', amount: 4400, treatment_menus: [{ menu_name: 'カット' }], next_visit_note: 'トーンを 1 段明るく', next_visit_note_by: '佐藤', next_visit_note_acknowledged_at: null }];
const RESERVATIONS = [{ id: 'r1', reservation_date: '2026-12-08', reservation_time: '14:00', menu_name: 'カット + カラー', status: 'confirmed' }];

const ok = (body: unknown) => ({ ok: true, status: 200, json: async () => body });

async function flush() {
  await act(async () => {
    for (let i = 0; i < 5; i++) await Promise.resolve();
  });
}
async function render(p: Record<string, unknown>) {
  act(() => {
    root.render(createElement(CustomerDetail, { storeId: 's1', customerId: 'c1', open: true, onClose: () => {}, ...p } as never));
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
const byText = (text: string) => Array.from(container.querySelectorAll('button')).find((b) => b.textContent?.trim() === text);

beforeEach(() => {
  fetchWithAuth.mockReset();
  fetchWithAuth.mockImplementation(async (url: string) => {
    if (url.includes('/lotteries/entries')) return ok({ entries: [] });
    return ok({ customer: CUSTOMER, reservations: RESERVATIONS, visits: VISITS });
  });
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

describe('CustomerDetail（その場に描く）', () => {
  it('重ねて開く部品を使わずに、名前・赤い帯・申し送り・数字・メモ・予約を出す', async () => {
    await render({ inline: true });
    expect(container.querySelector('[data-slot="fake-sheet"]')).toBeNull();
    const pane = container.querySelector('[data-slot="customer-detail-inline"]');
    const text = pane?.textContent ?? '';
    expect(text).toContain('顧客詳細');
    expect(text).toContain('山田 花子');
    expect(text).toContain('VIP');
    expect(pane?.querySelector('[data-slot="caution"]')?.textContent).toContain('ジアミン');
    expect(pane?.querySelector('[data-slot="handoff"]')?.textContent).toContain('トーンを 1 段明るく');
    expect(text).toContain('14回');
    expect(text).toContain('駐車場を使う');
    expect(text).toContain('カット + カラー');
  });

  it('「編集」で編集の画面に、閉じるボタンで onClose', async () => {
    const onClose = vi.fn();
    await render({ inline: true, onClose });
    await click(byText('編集'));
    expect(container.querySelector('[data-slot="fake-form"]')).not.toBeNull();
    expect(container.textContent).toContain('顧客を編集');
    expect(byText('編集')).toBeUndefined();
    await click(byText('キャンセル'));
    expect(container.querySelector('[data-slot="fake-form"]')).toBeNull();
    await click(container.querySelector('[aria-label="顧客詳細を閉じる"]'));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('予約を押すと onOpenReservation、タグを押すと onTagClick', async () => {
    const onOpenReservation = vi.fn();
    const onTagClick = vi.fn();
    await render({ inline: true, onOpenReservation, onTagClick });
    await click(container.querySelector('[title="予約詳細を開く"]'));
    expect(onOpenReservation).toHaveBeenCalledWith(expect.objectContaining({ id: 'r1' }));
    await click(container.querySelector('[title="このタグで一覧を絞り込む"]'));
    expect(onTagClick).toHaveBeenCalledWith('カラー会員');
  });

  it('予約管理を出していない店舗（showReservationHistory = false）では、数字と申し送りを出さない', async () => {
    await render({ inline: true, showReservationHistory: false });
    expect(container.textContent).not.toContain('総利用金額');
    expect(container.querySelector('[data-slot="handoff"]')).toBeNull();
    expect(container.querySelector('[data-slot="caution"]')).not.toBeNull();
  });

  it('inline を付けないときは、今までどおり重ねて開く部品の中に描く', async () => {
    await render({});
    const sheet = container.querySelector('[data-slot="fake-sheet"]');
    expect(sheet?.getAttribute('data-title')).toBe('顧客詳細');
    expect(sheet?.textContent).toContain('山田 花子');
    expect(container.querySelector('[data-slot="customer-detail-inline"]')).toBeNull();
    expect(container.querySelector('[aria-label="顧客詳細を閉じる"]')).toBeNull();
  });
});
