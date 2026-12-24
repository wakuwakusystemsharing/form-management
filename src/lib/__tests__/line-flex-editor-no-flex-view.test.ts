// @vitest-environment jsdom
/**
 * LINE メッセージの編集画面: 「送る内容の並び」の Flex Message の ✖ で、テキストなどだけを送るメッセージに切り替わることを確かめる
 */
import { createElement } from 'react';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const fetchWithAuth = vi.fn();
vi.mock('@/lib/client-auth', () => ({ fetchWithAuth: (...args: unknown[]) => fetchWithAuth(...args) }));
const toast = vi.fn();
vi.mock('@/components/ui/use-toast', () => ({ useToast: () => ({ toast }) }));

import LineFlexEditorDialog from '@/components/line-flex/LineFlexEditorDialog';
import type { LineFlexMessage } from '@/types/line-flex';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
class RO {
  observe() {}
  unobserve() {}
  disconnect() {}
}
(globalThis as unknown as { ResizeObserver: unknown }).ResizeObserver = (globalThis as unknown as { ResizeObserver?: unknown }).ResizeObserver ?? RO;

let container: HTMLDivElement;
let root: Root;
const onSaved = vi.fn();

async function render(initial: LineFlexMessage | null) {
  await act(async () => {
    root.render(createElement(LineFlexEditorDialog, { storeId: 'st0001', store: null, forms: [], others: [], open: true, initial, onClose: () => {}, onSaved }));
  });
}
const q = (sel: string) => document.querySelector(sel) as HTMLElement | null;
async function click(el: HTMLElement | null) {
  expect(el).not.toBeNull();
  await act(async () => {
    el!.click();
  });
}
async function type(el: HTMLInputElement | HTMLTextAreaElement, value: string) {
  const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  const setter = Object.getOwnPropertyDescriptor(proto, 'value')!.set!;
  await act(async () => {
    setter.call(el, value);
    el.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

describe('LINE メッセージの編集画面（Flex Message なし）', () => {
  it('✖ で Flex Message を消すと、テキストだけを設定できる形に切り替わり、そのまま保存できる', async () => {
    fetchWithAuth.mockResolvedValue({ ok: true, json: async () => ({ message: { id: 'abcdefghij12' } }) });
    await render(null);
    expect(q('#flex_alt')).not.toBeNull();
    expect(q('[data-slot="flex-item-add-main"]')).toBeNull();

    await click(q('[data-slot="flex-item-remove-main"]'));
    // Flex の入力（通知の文）が消え、並びにテキストが 1 通入る
    expect(q('[data-slot="flex-item-remove-main"]')).toBeNull();
    expect(q('#flex_alt')).toBeNull();
    const area = q('[data-slot="line-flex-items"] textarea') as HTMLTextAreaElement;
    expect(area).not.toBeNull();
    expect(q('[data-slot="flex-item-add-main"]')).not.toBeNull();

    await type(q('#flex_name') as HTMLInputElement, '営業時間');
    await type(area, '平日 10:00〜19:00 です');
    await click(q('[data-slot="line-flex-save"]'));
    const post = fetchWithAuth.mock.calls.find((c) => (c[1] as { method?: string } | undefined)?.method === 'POST');
    expect(post).toBeTruthy();
    const body = JSON.parse((post![1] as { body: string }).body);
    expect(body.items).toHaveLength(1);
    expect(body.items[0]).toMatchObject({ type: 'text', text: '平日 10:00〜19:00 です' });
    expect(onSaved).toHaveBeenCalled();
  });

  it('「＋ Flex Message」で Flex を戻せる', async () => {
    await render(null);
    await click(q('[data-slot="flex-item-remove-main"]'));
    await click(q('[data-slot="flex-item-add-main"]'));
    expect(q('[data-slot="flex-item-remove-main"]')).not.toBeNull();
    expect(q('#flex_alt')).not.toBeNull();
    expect(document.querySelectorAll('[data-slot="flex-item"]')).toHaveLength(2);
  });

  it('保存済みの Flex なしのメッセージを開くと、テキストだけの形で開く', async () => {
    const saved = {
      id: 'abcdefghij12', store_id: 'st0001', name: '営業時間', template: 'booking_card', data: {}, flex_override: null, alt_text: '営業時間', keywords: [],
      attach_confirm: false, attach_reminder: false, attach_follow: false, enabled: true, track_taps: true, items: [{ key: 't1', type: 'text', text: 'こんにちは' }],
      payload: { type: 'text', text: 'こんにちは' }, payloads: [{ type: 'text', text: 'こんにちは' }], links: {}, reply_count: 0, tap_counts: {}, branches: {}, branch_payloads: {},
      created_at: '2026-01-01T00:00:00.000Z', updated_at: '2026-01-01T00:00:00.000Z',
    } as unknown as LineFlexMessage;
    await render(saved);
    expect(q('#flex_alt')).toBeNull();
    expect((q('[data-slot="line-flex-items"] textarea') as HTMLTextAreaElement).value).toBe('こんにちは');
    // 最後の 1 通は消せない
    expect(Array.from(document.querySelectorAll('[data-slot="flex-item"] button')).some((b) => b.textContent === '削除')).toBe(false);
  });
});
