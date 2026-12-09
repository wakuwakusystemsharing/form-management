// @vitest-environment jsdom
/**
 * クイックリプライの入力欄（QuickReplyEditor）を実際に描いて、ボタンの追加・動きの切り替え・並べ替え・削除の渡し方を確かめる
 */
import { createElement } from 'react';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/client-auth', () => ({ fetchWithAuth: vi.fn().mockResolvedValue({ ok: false }) }));

import QuickReplyEditor from '@/components/line-flex/QuickReplyEditor';
import { QUICK_REPLY_MAX, type QuickReplyButton } from '@/lib/line-quick-reply';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: Root;
const onChange = vi.fn();

type Props = Parameters<typeof QuickReplyEditor>[0];
async function render(props: Partial<Props> = {}) {
  await act(async () => {
    root.render(createElement(QuickReplyEditor, { value: [], onChange, messages: [{ id: 'couponcoupon', name: 'クーポン' }], ...props }));
  });
}
const last = () => onChange.mock.calls.at(-1)![0] as QuickReplyButton[];
const rows = () => Array.from(container.querySelectorAll('[data-slot="quick-reply-row"]')) as HTMLElement[];

async function setValue(el: HTMLInputElement | HTMLSelectElement, value: string) {
  const proto = el instanceof HTMLSelectElement ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
  const setter = Object.getOwnPropertyDescriptor(proto, 'value')!.set!;
  await act(async () => {
    setter.call(el, value);
    el.dispatchEvent(new Event(el instanceof HTMLSelectElement ? 'change' : 'input', { bubbles: true }));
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

const A: QuickReplyButton = { id: 'qra', label: '予約確認', action: 'message' };
const B: QuickReplyButton = { id: 'qrb', label: '興味あり', action: 'next', message_id: 'couponcoupon', tags: ['興味あり'] };

describe('QuickReplyEditor', () => {
  it('「ボタンを足す」で、文字を送るボタンを 1 つ足す', async () => {
    await render();
    await act(async () => {
      (container.querySelector('[data-slot="quick-reply-add"]') as HTMLElement).click();
    });
    expect(last()).toHaveLength(1);
    expect(last()[0]).toMatchObject({ label: '', action: 'message' });
    expect(last()[0].id).toMatch(/^[A-Za-z0-9_-]{1,40}$/);
  });

  it('ボタンの文字を入れると渡す。動きを変えると、前の動きの入力は持たない', async () => {
    await render({ value: [A, B] });
    expect(rows()).toHaveLength(2);
    await setValue(rows()[0].querySelector('input') as HTMLInputElement, '予約する');
    expect(last()[0]).toMatchObject({ id: 'qra', label: '予約する' });
    await setValue(rows()[1].querySelector('select') as HTMLSelectElement, 'url');
    expect(last()[1]).toEqual({ id: 'qrb', label: '興味あり', action: 'url' });
  });

  it('次のメッセージを返すボタンには、返す LINE メッセージとタグの欄が出る', async () => {
    await render({ value: [B] });
    const selects = rows()[0].querySelectorAll('select');
    expect(selects).toHaveLength(2);
    expect((selects[1] as HTMLSelectElement).value).toBe('couponcoupon');
    expect(rows()[0].textContent).toContain('興味あり');
    await setValue(selects[1] as HTMLSelectElement, '');
    expect(last()[0].message_id).toBeUndefined();
  });

  it('リッチメニューでは「次のメッセージを返す」を選べない', async () => {
    await render({ value: [A], allowNext: false });
    const options = Array.from(rows()[0].querySelectorAll('select option')).map((o) => (o as HTMLOptionElement).value);
    expect(options).toEqual(['message', 'url']);
  });

  it('並べ替えと削除', async () => {
    await render({ value: [A, B] });
    await act(async () => {
      (rows()[0].querySelector('[aria-label="下へ"]') as HTMLElement).click();
    });
    expect(last().map((b) => b.id)).toEqual(['qrb', 'qra']);
    await act(async () => {
      (rows()[0].querySelector('[data-slot="quick-reply-remove"]') as HTMLElement).click();
    });
    expect(last().map((b) => b.id)).toEqual(['qrb']);
  });

  it('13 個あるときは足せない', async () => {
    await render({ value: Array.from({ length: QUICK_REPLY_MAX }, (_, i) => ({ id: `q${i}`, label: `b${i}`, action: 'message' as const })) });
    expect(container.querySelector('[data-slot="quick-reply-add"]')).toBeNull();
    expect(container.textContent).toContain(`${QUICK_REPLY_MAX} 個まで`);
  });
});
