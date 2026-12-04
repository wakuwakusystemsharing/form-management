// @vitest-environment jsdom
/** ヒアリングシートの入力画面を描いて、「詳細」・「あとで確認」・保存ボタンの動きを確かめる */
import { act, createElement, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import HearingSheetEditor, { type HearingEditorValue } from '@/components/hearing/HearingSheetEditor';
import { matchesStoreName } from '@/components/hearing/HearingImportDialog';
import { defaultReservationHearing } from '@/lib/hearing-sheet';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: Root;
const changed = vi.fn<(v: HearingEditorValue) => void>();
/** いちばん新しい入力の内容 */
const latest = () => changed.mock.calls[changed.mock.calls.length - 1][0];
const onSave = vi.fn();

function Host({ initial, readOnly }: { initial: HearingEditorValue; readOnly?: boolean }) {
  const [value, setValue] = useState(initial);
  const onChange = (next: HearingEditorValue) => {
    changed(next);
    setValue(next);
  };
  return createElement(HearingSheetEditor, { value, onChange, onSave, saving: false, readOnly });
}

function render(initial: HearingEditorValue, readOnly = false) {
  act(() => root.render(createElement(Host, { initial, readOnly })));
}
const q = (sel: string) => container.querySelector(sel) as HTMLElement | null;
const click = (el: Element | null) => {
  if (!el) throw new Error('押す要素が見つかりません');
  act(() => { el.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
};

function empty(): HearingEditorValue {
  return { store_name: 'サンプル店', meeting_date: '2026-12-04', staff_name: '', data: defaultReservationHearing(), pending: [] };
}
function filled(): HearingEditorValue {
  const v = empty();
  v.data.form_name = 'ご予約';
  v.data.categories[0].menus[0].name = 'カット';
  return v;
}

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

describe('HearingSheetEditor', () => {
  it('足りない所があると「保存して構築に渡す」は押せず、理由が出る。「途中で保存」は押せる', () => {
    render(empty());
    expect((q('[data-slot="hearing-save-ready"]') as HTMLButtonElement).disabled).toBe(true);
    expect(q('[data-slot="hearing-missing"]')?.textContent).toContain('フォーム名を入れてください');
    click(q('[data-slot="hearing-save-draft"]'));
    expect(onSave).toHaveBeenCalledWith('draft');
  });

  it('「あとで確認」を付けると、足りなくても渡せる', () => {
    render(empty());
    click(q('[data-slot="hearing-pending-form_name"]'));
    click(q('[data-slot="hearing-pending-menus"]'));
    expect(latest().pending).toEqual(['form_name', 'menus']);
    expect(q('[data-slot="hearing-missing"]')).toBeNull();
    click(q('[data-slot="hearing-save-ready"]'));
    expect(onSave).toHaveBeenCalledWith('ready');
  });

  it('「詳細」は押すまで閉じている', () => {
    render(filled());
    expect(container.textContent).not.toContain('祝日は休みにする');
    click(q('[data-slot="hearing-detail-hours"]'));
    expect(container.textContent).toContain('祝日は休みにする');
  });

  it('メニュー・オプションを足せる', () => {
    render(filled());
    click(q('[data-slot="hearing-add-menu"]'));
    click(q('[data-slot="hearing-add-option"]'));
    expect(latest().data.categories[0].menus).toHaveLength(2);
    expect(latest().data.categories[0].menus[0].options).toHaveLength(1);
  });

  it('右の「ヒアリングのポイント」は、さわった欄の内容に変わる。左の進み具合は入力に合わせて変わる', () => {
    render(empty());
    expect(q('[data-slot="hearing-guide-title"]')?.textContent).toBe('ミーティング');
    act(() => { q('[data-slot="hearing-section-hours"]')!.dispatchEvent(new Event('pointerdown', { bubbles: true })); });
    expect(q('[data-slot="hearing-guide-title"]')?.textContent).toBe('④ 営業時間');
    expect(q('[data-slot="hearing-guide"]')?.textContent).toContain('定休日はありますか？');
    const status = () => Array.from(container.querySelectorAll('[data-slot="hearing-progress-item"]')).map((b) => b.getAttribute('data-status'));
    expect(status().slice(0, 3)).toEqual(['done', 'todo', 'todo']);
    click(q('[data-slot="hearing-pending-menus"]'));
    expect(status()[2]).toBe('later');
  });

  it('「第一〜第三希望を出す」を選ぶと、受付のルール・スタッフの指名・キャンセルの決まりが消え、番号が詰まる', () => {
    render(filled());
    expect(q('[data-slot="hearing-section-rules"]')).not.toBeNull();
    const modes = q('[data-slot="hearing-booking-mode"]')!.querySelectorAll('button');
    click(modes[1]);
    for (const id of ['rules', 'staff', 'cancel']) expect(q(`[data-slot="hearing-section-${id}"]`)).toBeNull();
    expect(q('[data-slot="hearing-section-customer"] h2')?.textContent).toBe('⑤ お客様に聞く項目');
    expect(container.querySelectorAll('[data-slot="hearing-progress-item"]')).toHaveLength(8);
    click(modes[0]);
    expect(q('[data-slot="hearing-section-customer"] h2')?.textContent).toBe('⑥ お客様に聞く項目');
  });

  it('お客様に聞く項目の「詳細」に、クーポンは無く、質問を自由に足せる', () => {
    render(filled());
    click(q('[data-slot="hearing-detail-customer"]'));
    expect(q('[data-slot="hearing-section-customer"]')?.textContent).not.toContain('クーポン');
    click(q('[data-slot="hearing-add-custom-field"]'));
    expect(latest().data.custom_fields).toEqual([{ label: '', type: 'text', required: false, options: [] }]);
    expect(container.querySelectorAll('[data-slot="hearing-custom-field"]')).toHaveLength(1);
  });

  it('運営向けの項目（LIFF ID・構築のメモ）は画面に無い', () => {
    render(filled());
    expect(container.textContent).not.toMatch(/LIFF|構築のメモ/);
  });

  it('反映済みのシートは見るだけ（保存ボタンが無い）', () => {
    render(filled(), true);
    expect(q('[data-slot="hearing-actions"]')).toBeNull();
    expect((q('#hs-form-name') as HTMLInputElement).closest('fieldset')?.disabled).toBe(true);
  });
});

describe('matchesStoreName', () => {
  it('空白のちがい・一部だけの名前でも、同じ店舗として先に並べる', () => {
    expect(matchesStoreName('ヘアサロン サンプル', 'ヘアサロンサンプル')).toBe(true);
    expect(matchesStoreName('サンプル', 'ヘアサロン サンプル 渋谷店')).toBe(true);
    expect(matchesStoreName('', 'A')).toBe(false);
    expect(matchesStoreName('B店', 'A店')).toBe(false);
  });
});
