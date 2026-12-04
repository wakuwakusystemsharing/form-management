// @vitest-environment jsdom
/** ヒアリングシート（寄せ書き）の入力画面: 空でも渡せる・お題の期間・「詳細」・ヒアリングのポイント */
import { act, createElement, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import WallSheetEditor, { type WallEditorValue } from '@/components/hearing/WallSheetEditor';
import { defaultWallHearing } from '@/lib/hearing-wall';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: Root;
const changed = vi.fn<(v: WallEditorValue) => void>();
const latest = () => changed.mock.calls[changed.mock.calls.length - 1][0];
const onSave = vi.fn();

function Host({ initial, readOnly }: { initial: WallEditorValue; readOnly?: boolean }) {
  const [value, setValue] = useState(initial);
  return createElement(WallSheetEditor, { value, onChange: (next: WallEditorValue) => { changed(next); setValue(next); }, onSave, saving: false, readOnly });
}
const render = (initial: WallEditorValue, readOnly = false) => act(() => root.render(createElement(Host, { initial, readOnly })));
const q = (sel: string) => container.querySelector(sel) as HTMLElement | null;
const click = (el: Element | null) => {
  if (!el) throw new Error('押す要素が見つかりません');
  act(() => { el.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
};
function type(el: Element | null, text: string) {
  if (!el) throw new Error('入力欄が見つかりません');
  const proto = el instanceof HTMLSelectElement ? HTMLSelectElement.prototype : el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  const setter = Object.getOwnPropertyDescriptor(proto, 'value')!.set!;
  act(() => {
    setter.call(el, text);
    el.dispatchEvent(new Event(el instanceof HTMLSelectElement ? 'change' : 'input', { bubbles: true }));
  });
}
const empty = (): WallEditorValue => ({ store_name: 'サンプル店', meeting_date: '2026-12-04', staff_name: '', wall: defaultWallHearing(), pending: [] });

beforeEach(() => {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  onSave.mockClear();
  changed.mockClear();
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

describe('WallSheetEditor', () => {
  it('店舗名と日付だけで渡せる（文言は空でよい）', () => {
    render(empty());
    expect(q('[data-slot="hearing-missing"]')).toBeNull();
    click(q('[data-slot="hearing-save-ready"]'));
    expect(onSave).toHaveBeenCalledWith('ready');
  });

  it('文言・見た目・ルールを選べる', () => {
    render(empty());
    type(q('#wl-title'), 'お客様の声');
    click(q('[data-slot="wall-preset-chalkboard"]'));
    click(q('[data-slot="wall-moderation-approval"]'));
    type(q('#wl-daily'), '3');
    click(q('[data-slot="wall-access-friend_to_post"]'));
    expect(latest().wall).toMatchObject({ title: 'お客様の声', preset: 'chalkboard', moderation: 'approval', daily_max: 3, access_mode: 'friend_to_post' });
  });

  it('「詳細」: 文字・付箋の形・NG ワード', () => {
    render(empty());
    expect(q('[data-slot="wall-font-handwriting"]')).toBeNull();
    click(q('[data-slot="hearing-detail-board"]'));
    click(q('[data-slot="wall-font-handwriting"]'));
    click(q('[data-slot="wall-pin-tape"]'));
    click(q('[data-slot="hearing-detail-rules"]'));
    type(q('#wl-ng'), '他店、本名');
    expect(latest().wall).toMatchObject({ font: 'handwriting', note_pin: 'tape', ng_words_text: '他店、本名' });
  });

  it('「わかる！」を使うと、数を見せるかの欄が出る', () => {
    render(empty());
    expect(q('[data-slot="wall-empathy-count"]')).toBeNull();
    click(q('[data-slot="wall-empathy"]'));
    click(q('[data-slot="wall-empathy-count"]'));
    click(q('[data-slot="wall-pick"]'));
    expect(latest().wall).toMatchObject({ empathy_enabled: true, empathy_show_count: false, customer_pick_enabled: true });
  });

  it('お題を入れると期間の欄が出て、期間が無いと渡せない。「あとで確認」で渡せる', () => {
    render(empty());
    expect(q('#wl-topic-start')).toBeNull();
    type(q('[aria-label="お題"]'), '今年のひとこと');
    expect(q('[data-slot="hearing-missing"]')?.textContent).toContain('始まりの日と終わりの日');
    click(q('[data-slot="hearing-pending-wall_extras"]'));
    expect(q('[data-slot="hearing-missing"]')).toBeNull();
    click(q('[data-slot="hearing-pending-wall_extras"]'));
    type(q('#wl-topic-start'), '2026-12-10');
    type(q('#wl-topic-end'), '2026-12-01');
    expect(q('[data-slot="hearing-missing"]')?.textContent).toContain('始まりの日より前');
    type(q('#wl-topic-end'), '2026-12-31');
    expect(q('[data-slot="hearing-missing"]')).toBeNull();
  });

  it('さわっている欄の「ヒアリングのポイント」が右に出る', () => {
    render(empty());
    act(() => { q('#wl-daily')?.dispatchEvent(new FocusEvent('focusin', { bubbles: true })); });
    expect(q('[data-slot="hearing-guide-title"]')?.textContent).toBe('② 投稿のルール');
    expect(q('[data-slot="hearing-guide"]')?.textContent).toContain('140 文字まで');
  });

  it('反映済みのシートは、変えられない・保存のボタンが出ない', () => {
    render(empty(), true);
    expect((q('#wl-title') as HTMLInputElement).matches(':disabled')).toBe(true);
    expect(q('[data-slot="hearing-actions"]')).toBeNull();
  });
});
