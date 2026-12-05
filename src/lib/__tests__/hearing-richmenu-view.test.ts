// @vitest-environment jsdom
/** ヒアリングシート（リッチメニュー）の入力画面: 大きさ・並び・ボタンの動き・「詳細」・ヒアリングのポイント */
import { act, createElement, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import RichMenuSheetEditor, { type RichMenuEditorValue } from '@/components/hearing/RichMenuSheetEditor';
import { defaultRichMenuHearing } from '@/lib/hearing-richmenu';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: Root;
const changed = vi.fn<(v: RichMenuEditorValue) => void>();
const latest = () => changed.mock.calls[changed.mock.calls.length - 1][0];
const onSave = vi.fn();

function Host({ initial, readOnly }: { initial: RichMenuEditorValue; readOnly?: boolean }) {
  const [value, setValue] = useState(initial);
  return createElement(RichMenuSheetEditor, { value, onChange: (next: RichMenuEditorValue) => { changed(next); setValue(next); }, onSave, saving: false, readOnly });
}
const render = (initial: RichMenuEditorValue, readOnly = false) => act(() => root.render(createElement(Host, { initial, readOnly })));
const q = (sel: string) => container.querySelector(sel) as HTMLElement | null;
const all = (sel: string) => Array.from(container.querySelectorAll(sel)) as HTMLElement[];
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
const empty = (): RichMenuEditorValue => ({ store_name: 'サンプル店', meeting_date: '2026-12-04', staff_name: '', richmenu: defaultRichMenuHearing(), pending: [] });
const button = (n: number) => all('[data-slot="richmenu-button"]')[n - 1];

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

describe('RichMenuSheetEditor', () => {
  it('最初は 6 個のボタン。名前と動きが無いと渡せない', () => {
    render(empty());
    expect(all('[data-slot="richmenu-button"]')).toHaveLength(6);
    expect(q('[data-slot="hearing-missing"]')?.textContent).toContain('メニューの名前を入れてください');
    expect((q('[data-slot="hearing-save-ready"]') as HTMLButtonElement).disabled).toBe(true);
  });

  it('名前とボタンの動きを入れると渡せる', () => {
    render(empty());
    type(q('#rm-name'), '通常メニュー');
    type(button(1).querySelector('input'), '予約する');
    type(button(1).querySelector('select'), 'form');
    type(button(1).querySelector('input[aria-label="ボタン 1 のどのフォームか（名前）"]'), 'カットの予約');
    expect(latest().richmenu.buttons[0]).toEqual({ label: '予約する', action: 'form', value: 'カットの予約' });
    expect(q('[data-slot="hearing-missing"]')).toBeNull();
    click(q('[data-slot="hearing-save-ready"]'));
    expect(onSave).toHaveBeenCalledWith('ready');
  });

  it('大きさ・並びを変えると、ボタンの数が変わる（入力済みのボタンは上から順に残る）', () => {
    render(empty());
    type(button(1).querySelector('input'), '予約');
    click(q('[data-slot="richmenu-size-small"]'));
    expect(latest().richmenu).toMatchObject({ size: 'small', layout_id: 'c3' });
    expect(all('[data-slot="richmenu-button"]')).toHaveLength(3);
    type(q('#rm-layout'), 's5');
    expect(all('[data-slot="richmenu-button"]')).toHaveLength(5);
    expect(latest().richmenu.buttons[0].label).toBe('予約');
    // 小さいメニューでは、大きいメニューの型は選べない
    expect(Array.from((q('#rm-layout') as HTMLSelectElement).options).some((o) => o.value === 'l6')).toBe(false);
  });

  it('「予約の確認・変更などを返す」は、決まった言葉から選ぶ。「何もしない」では内容の欄が出ない', () => {
    render(empty());
    expect(button(2).querySelectorAll('input')).toHaveLength(1);
    type(button(2).querySelector('select'), 'keyword');
    expect(latest().richmenu.buttons[1]).toMatchObject({ action: 'keyword', value: '予約確認' });
    type(button(2).querySelector('select[aria-label="ボタン 2 の返す内容"]'), '予約を変更');
    expect(latest().richmenu.buttons[1].value).toBe('予約を変更');
    type(button(2).querySelector('select'), 'reply');
    expect(button(2).querySelector('textarea')).not.toBeNull();
    expect(latest().richmenu.buttons[1].value).toBe('');
  });

  it('URL の形がおかしいと渡せない', () => {
    render(empty());
    type(q('#rm-name'), '通常');
    type(button(1).querySelector('select'), 'uri');
    type(button(1).querySelector('input[aria-label="ボタン 1 の開く URL"]'), 'example.com');
    expect(q('[data-slot="hearing-missing"]')?.textContent).toContain('ボタン 1: URL は https:// で始まるもの');
  });

  it('「詳細」: メニューバーの文言・最初から開くか。画像を用意する人', () => {
    render(empty());
    expect(q('#rm-bar')).toBeNull();
    click(q('[data-slot="hearing-detail-menu"]'));
    type(q('#rm-bar'), 'ご予約はこちら');
    click(q('[data-slot="richmenu-open-default"]'));
    click(q('[data-slot="richmenu-image-store"]'));
    expect(latest().richmenu).toMatchObject({ chat_bar_text: 'ご予約はこちら', open_by_default: false, image_by: 'store' });
  });

  it('「あとで確認」を付けると、名前・ボタンが空でも渡せる', () => {
    render(empty());
    click(q('[data-slot="hearing-pending-richmenu_menu"]'));
    click(q('[data-slot="hearing-pending-richmenu_buttons"]'));
    expect(q('[data-slot="hearing-missing"]')).toBeNull();
    expect(latest().pending).toEqual(['richmenu_menu', 'richmenu_buttons']);
  });

  it('図のボタンを押すと、その番号を選ぶ。ヒアリングのポイントは、さわっている欄のもの', () => {
    render(empty());
    const cells = all('[data-slot="hearing-section-buttons"] [data-slot="richmenu-diagram-cell"]');
    expect(cells).toHaveLength(6);
    click(cells[3]);
    expect(button(4).className).toContain('ring-2');
    act(() => { q('#rm-image-note')?.dispatchEvent(new FocusEvent('focusin', { bubbles: true })); });
    expect(q('[data-slot="hearing-guide-title"]')?.textContent).toContain('③ 画像');
    expect(q('[data-slot="hearing-guide"]')?.textContent).toContain('横 2500 × 縦 1686');
  });

  it('画面に、フォームの一覧・LIFF ID・構築する人のメモは出ない', () => {
    render(empty());
    const text = container.textContent || '';
    expect(text).not.toContain('LIFF');
    expect(text).not.toContain('社内');
    expect(container.querySelectorAll('select option[value^="form_"]')).toHaveLength(0);
  });

  it('反映済みのシートは、保存のボタンが出ない', () => {
    render(empty(), true);
    expect(q('[data-slot="hearing-actions"]')).toBeNull();
  });
});
