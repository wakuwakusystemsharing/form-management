// @vitest-environment jsdom
/**
 * LINE メッセージの編集画面: JSON の間違いの知らせ方・「更新」ボタンの上の設定漏れの一覧・「テスト送信とは？」の説明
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

const FLEX = { type: 'bubble', body: { type: 'box', layout: 'vertical', contents: [{ type: 'text', text: 'こんにちは' }] } };
function message(patch: Record<string, unknown> = {}): LineFlexMessage {
  return {
    id: 'abcdefghij12', store_id: 'st0001', name: 'ご案内', template: 'custom', data: {}, flex_override: FLEX, alt_text: 'ご案内です', keywords: ['案内'],
    attach_confirm: false, attach_reminder: false, attach_follow: false, enabled: true, track_taps: true, items: [{ key: 'main', type: 'main' }],
    payload: { type: 'flex', altText: 'ご案内です', contents: FLEX }, payloads: [{ type: 'flex', altText: 'ご案内です', contents: FLEX }], links: {}, reply_count: 0, tap_counts: {}, branches: {}, branch_payloads: {},
    created_at: '2026-01-01T00:00:00.000Z', updated_at: '2026-01-01T00:00:00.000Z',
    ...patch,
  } as unknown as LineFlexMessage;
}

async function render(initial: LineFlexMessage | null, others: LineFlexMessage[] = []) {
  await act(async () => {
    root.render(createElement(LineFlexEditorDialog, { storeId: 'st0001', store: null, forms: [], others, open: true, initial, onClose: () => {}, onSaved }));
  });
}
const q = (sel: string) => document.querySelector(sel) as HTMLElement | null;
const all = (sel: string) => Array.from(document.querySelectorAll(sel)) as HTMLElement[];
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
const jsonArea = () => q('[data-slot="line-flex-json"] textarea') as HTMLTextAreaElement;
const saved = () => fetchWithAuth.mock.calls.some((c) => ['POST', 'PUT'].includes((c[1] as { method?: string } | undefined)?.method ?? ''));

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

describe('JSON を直接編集: 間違いの知らせ方', () => {
  it('書き間違いは、何行目か・その行・直し方を出して、保存を止める', async () => {
    await render(message());
    expect(q('[data-slot="flex-json-ok"]')?.textContent).toContain('正しく読み取れました');
    expect(q('[data-slot="line-flex-checklist"]')?.getAttribute('data-state')).toBe('ok');

    await type(jsonArea(), '{\n  "type": "bubble"\n  "body": {}\n}');
    const box = q('[data-slot="flex-json-error"]');
    expect(box?.textContent).toContain('2 行目');
    expect(box?.textContent).toContain('カンマ「,」が抜けています');
    expect(q('[data-slot="flex-json-error-excerpt"]')?.textContent).toContain('"type": "bubble"');
    expect(box?.textContent).toContain('直し方');
    // 設定漏れの一覧にも出て、JSON の欄を指す
    const item = q('[data-slot="line-flex-checklist-item"][data-level="error"]');
    expect(item?.getAttribute('data-target')).toBe('json');
    expect(item?.textContent).toContain('JSON に間違いがあります');

    await click(q('[data-slot="line-flex-save"]'));
    expect(saved()).toBe(false);
    expect(toast).toHaveBeenCalledWith(expect.objectContaining({ variant: 'destructive' }));
  });

  it('JSON としては正しいが LINE で送れない所は、場所つきで出して保存を止める。直すと保存できる', async () => {
    fetchWithAuth.mockResolvedValue({ ok: true, json: async () => ({ message: message() }) });
    await render(message());
    await type(jsonArea(), JSON.stringify({ type: 'bubble', body: { type: 'box', layout: 'vertical', contents: [{ type: 'text', text: '' }, { type: 'button', action: { type: 'uri', label: '予約', uri: 'example.com' } }] } }));
    const issues = q('[data-slot="flex-json-issues"]');
    expect(issues?.textContent).toContain('このままでは保存できません');
    expect(issues?.textContent).toContain('body（本文） › 上から 1 番目（text）: 文字（text）が空です');
    expect(issues?.textContent).toContain('button「予約」');
    await click(q('[data-slot="line-flex-save"]'));
    expect(saved()).toBe(false);

    await type(jsonArea(), JSON.stringify({ type: 'bubble', body: { type: 'box', layout: 'vertical', contents: [{ type: 'text', text: '直しました' }] } }));
    expect(q('[data-slot="flex-json-issues"]')).toBeNull();
    expect(q('[data-slot="flex-json-ok"]')).not.toBeNull();
    await click(q('[data-slot="line-flex-save"]'));
    const put = fetchWithAuth.mock.calls.find((c) => (c[1] as { method?: string } | undefined)?.method === 'PUT');
    expect(put).toBeTruthy();
    expect(JSON.parse((put![1] as { body: string }).body).flex_override.body.contents[0].text).toBe('直しました');
  });

  it('「見やすく整える」で改行と字下げが入る', async () => {
    await render(message());
    await type(jsonArea(), JSON.stringify(FLEX));
    await click(q('[data-slot="flex-json-format"]'));
    expect(jsonArea().value).toBe(JSON.stringify(FLEX, null, 2));
  });
});

describe('「更新」ボタンの上の設定漏れの一覧', () => {
  it('新しく作るとき: まだ入っていない所を赤で、念のための注意を黄で出す。押すと保存せずに知らせる', async () => {
    await render(null);
    const errors = all('[data-slot="line-flex-checklist-item"][data-level="error"]').map((x) => x.textContent ?? '');
    expect(errors.some((t) => t.includes('管理用の名前'))).toBe(true);
    expect(errors.some((t) => t.includes('代替テキスト'))).toBe(true);
    const warnings = all('[data-slot="line-flex-checklist-item"][data-level="warning"]').map((x) => x.textContent ?? '');
    expect(warnings.some((t) => t.includes('ボタン「予約する」のリンク先が入っていません'))).toBe(true);
    expect(warnings.some((t) => t.includes('「送り方」が 1 つも設定されていません'))).toBe(true);
    expect(q('[data-slot="line-flex-checklist-errors"]')?.textContent).toContain('「保存」できません');

    await click(q('[data-slot="line-flex-save"]'));
    expect(saved()).toBe(false);
    expect(toast).toHaveBeenCalledWith(expect.objectContaining({ title: expect.stringContaining('管理用の名前') }));
  });

  it('入力すると一覧から消える。項目を押すと、その入力欄に移る', async () => {
    await render(null);
    await click(q('[data-slot="line-flex-checklist-item"][data-target="name"]'));
    await act(async () => {
      await new Promise((r) => setTimeout(r, 10));
    });
    expect(document.activeElement).toBe(q('#flex_name'));

    await type(q('#flex_name') as HTMLInputElement, 'ご案内');
    await type(q('#flex_alt') as HTMLInputElement, 'ご案内です');
    expect(all('[data-slot="line-flex-checklist-item"][data-level="error"]')).toHaveLength(0);
    expect(q('[data-slot="line-flex-checklist"]')?.getAttribute('data-state')).toBe('warning');
    expect(q('[data-slot="line-flex-checklist-warnings"]')?.textContent).toContain('「保存」はできます');
  });

  it('ほかのメッセージと同じキーワードは、保存の前に知らせる', async () => {
    await render(message(), [message({ id: 'zzzzzzzzzz99', name: '料金表', keywords: ['案内'] })]);
    const item = q('[data-slot="line-flex-checklist-item"][data-level="error"]');
    expect(item?.textContent).toContain('キーワード「案内」は、「料金表」で使われています');
    expect(item?.getAttribute('data-target')).toBe('send');
  });
});

describe('「テスト送信とは？」', () => {
  it('押すと、だれに・何が送られるかの説明が開く', async () => {
    await render(message());
    expect(q('[data-slot="line-flex-test-help"]')).toBeNull();
    await click(q('[data-slot="line-flex-test-help-button"]'));
    const help = q('[data-slot="line-flex-test-help"]');
    expect(help?.textContent).toContain('自分で選んだ 1 人だけ');
    expect(help?.textContent).toContain('最後に保存した内容');
    expect(help?.textContent).toContain('通数');
    await click(q('[data-slot="line-flex-test-help-button"]'));
    expect(q('[data-slot="line-flex-test-help"]')).toBeNull();
  });

  it('まだ保存していないメッセージでも説明は読めて、先に保存するよう案内する', async () => {
    await render(null);
    await click(q('[data-slot="line-flex-test-help-button"]'));
    expect(q('[data-slot="line-flex-test-help"]')?.textContent).toContain('まだ保存していないので、テスト送信できません');
  });

  it('送信先の検索は、友だち追加だけの人も含める', async () => {
    fetchWithAuth.mockResolvedValue({ ok: true, json: async () => ({ customers: [] }) });
    await render(message());
    const button = all('button').find((b) => b.textContent?.trim() === 'テスト送信');
    await click(button ?? null);
    expect(fetchWithAuth.mock.calls.some((c) => String(c[0]).includes('include_friends=1'))).toBe(true);
    expect(q('[data-slot="line-flex-test-panel"]')?.textContent).toContain('選んだ人にだけ');
  });
});
