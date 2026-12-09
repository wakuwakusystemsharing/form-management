// @vitest-environment jsdom
/**
 * 「リマインド/フォローの設定」の中身（MessageSettingsForm）を実際に描いて、
 * 種類の切り替え・ON / OFF・文面の作り方の切り替えを確かめる
 */
import { createElement, useState } from 'react';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/client-auth', () => ({ fetchWithAuth: vi.fn().mockResolvedValue({ ok: false }) }));
vi.mock('@/components/line-flex/FlexPreview', () => ({
  default: ({ contents }: { contents: unknown }) => createElement('div', { 'data-slot': 'fake-preview' }, JSON.stringify(contents)),
}));
vi.mock('@/components/line-flex/LineFlexEditorDialog', () => ({ default: () => null }));

import { MessageSettingsForm } from '@/components/message-settings/MessageSettingsDialog';
import { pickMessageSettings, type MessageSettings } from '@/lib/message-settings';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: Root;
let initialValue: MessageSettings;
const onChange = vi.fn();
const onEditDesign = vi.fn();
/** いまの値（最後に onChange へ渡された値。まだ無ければ最初の値） */
const now = () => (onChange.mock.calls.at(-1)?.[0] as MessageSettings | undefined) ?? initialValue;

function Harness({ initial, hasToken }: { initial: MessageSettings; hasToken: boolean }) {
  const [value, setValue] = useState(initial);
  const change = (next: MessageSettings) => {
    onChange(next);
    setValue(next);
  };
  return createElement(MessageSettingsForm, { value, onChange: change, storeName: 'サンプル店', hasToken, onEditDesign });
}
async function render(store: Record<string, unknown> = {}, hasToken = true) {
  const initial = pickMessageSettings({ reminder_template: { body_text: '前日の文' }, ...store } as never);
  initialValue = initial;
  await act(async () => {
    root.render(createElement(Harness, { initial, hasToken }));
  });
}
const q = (slot: string) => container.querySelector(`[data-slot="${slot}"]`) as HTMLElement | null;
async function click(el: Element | null) {
  expect(el).toBeTruthy();
  await act(async () => {
    (el as HTMLElement).click();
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

describe('MessageSettingsForm', () => {
  it('4 つの種類が並び、それぞれの ON / OFF が出る', async () => {
    await render({ reminder_enabled: true, follow_enabled: false });
    const tabs = ['reminder', 'same_day', 'before_time', 'follow'].map((k) => q(`message-settings-tab-${k}`)!);
    expect(tabs.map((t) => t.textContent)).toEqual(['予約リマインダーON', '当日リマインダーOFF', '直前リマインダーOFF', 'フォローメッセージOFF']);
  });

  it('種類ごとに ON / OFF を切り替えられる', async () => {
    await render();
    await click(q('message-settings-tab-same_day'));
    await click(q('message-settings-toggle'));
    expect(now().reminder_same_day_enabled).toBe(true);
    expect(now().reminder_enabled).toBe(true);
    await click(q('message-settings-tab-follow'));
    await click(q('message-settings-toggle'));
    expect(now().follow_enabled).toBe(true);
  });

  it('トークンが無い店舗で ON にすると、送信されない旨を出す', async () => {
    await render({ reminder_enabled: true }, false);
    expect(container.textContent).toContain('アクセストークンが未設定');
  });

  it('当日・直前は「予約リマインダーと同じ」が最初に選ばれている。予約リマインダー・フォローには出ない', async () => {
    await render();
    expect(q('message-settings-mode-inherit')).toBeNull();
    expect(q('message-settings-mode-simple')!.getAttribute('aria-checked')).toBe('true');
    await click(q('message-settings-tab-before_time'));
    expect(q('message-settings-mode-inherit')!.getAttribute('aria-checked')).toBe('true');
    expect(q('message-settings-inherit-note')).toBeTruthy();
  });

  it('当日を かんたん にすると、予約リマインダーの文面を写した入力欄が出る（予約リマインダーの文面は変わらない）', async () => {
    await render();
    await click(q('message-settings-tab-same_day'));
    await click(q('message-settings-mode-simple'));
    expect(now().message_designs.same_day).toEqual({ mode: 'simple', simple: { body_text: '前日の文' } });
    const textarea = container.querySelector('textarea') as HTMLTextAreaElement;
    expect(textarea.value).toBe('前日の文');
    expect(now().reminder_template).toEqual({ body_text: '前日の文' });
  });

  it('自由に作る にすると、見本の予約を入れたプレビューと「デザインを編集」が出る', async () => {
    await render();
    await click(q('message-settings-mode-flex'));
    expect(now().message_designs.reminder?.mode).toBe('flex');
    const preview = q('fake-preview')!.textContent || '';
    expect(preview).toContain('前日の文');
    expect(preview).toContain('山田 花子様');
    expect(preview).not.toContain('{お名前}');
    await click(q('message-settings-edit-design'));
    expect(onEditDesign).toHaveBeenCalledWith('reminder');
  });

  it('予約リマインダーを自由に作ると、「同じ」の当日にもそのデザインのプレビューが出る', async () => {
    await render();
    await click(q('message-settings-mode-flex'));
    await click(q('message-settings-tab-same_day'));
    expect(q('message-settings-mode-inherit')!.getAttribute('aria-checked')).toBe('true');
    expect(q('fake-preview')!.textContent).toContain('前日の文');
    expect(q('message-settings-edit-design')).toBeNull();
  });
});
