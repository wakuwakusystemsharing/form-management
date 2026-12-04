// @vitest-environment jsdom
/** ヒアリングシート（抽選）の入力画面: 賞品・確率の合計・後日抽選の切り替え・「詳細」・「あとで確認」 */
import { act, createElement, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import LotterySheetEditor, { type LotteryEditorValue } from '@/components/hearing/LotterySheetEditor';
import { defaultLotteryHearing } from '@/lib/hearing-lottery';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: Root;
const changed = vi.fn<(v: LotteryEditorValue) => void>();
const latest = () => changed.mock.calls[changed.mock.calls.length - 1][0];
const onSave = vi.fn();

function Host({ initial, readOnly }: { initial: LotteryEditorValue; readOnly?: boolean }) {
  const [value, setValue] = useState(initial);
  return createElement(LotterySheetEditor, { value, onChange: (next: LotteryEditorValue) => { changed(next); setValue(next); }, onSave, saving: false, readOnly });
}
const render = (initial: LotteryEditorValue, readOnly = false) => act(() => root.render(createElement(Host, { initial, readOnly })));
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
const empty = (): LotteryEditorValue => ({ store_name: 'サンプル店', meeting_date: '2026-12-04', staff_name: '', lottery: defaultLotteryHearing(), pending: [] });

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

describe('LotterySheetEditor', () => {
  it('名前・賞品・確率を入れると渡せる。確率の合計とはずれが出る', () => {
    render(empty());
    expect((q('[data-slot="hearing-save-ready"]') as HTMLButtonElement).disabled).toBe(true);
    type(q('#lt-form-name'), '周年抽選');
    type(q('[aria-label="賞品 1 の名前"]'), 'A賞');
    expect(q('[data-slot="hearing-missing"]')?.textContent).toContain('当たる確率を入れてください');
    type(q('[aria-label="賞品 1 の当たる確率"]'), '12.5');
    expect(q('[data-slot="lottery-odds"]')?.textContent).toContain('合計 12.5% / はずれ 87.5%');
    expect(q('[data-slot="hearing-missing"]')).toBeNull();
    click(q('[data-slot="hearing-save-ready"]'));
    expect(onSave).toHaveBeenCalledWith('ready');
  });

  it('確率の合計が 100% を超えると、赤く出て渡せない（あとで確認でも）', () => {
    render(empty());
    type(q('#lt-form-name'), '周年抽選');
    type(q('[aria-label="賞品 1 の名前"]'), 'A賞');
    type(q('[aria-label="賞品 1 の当たる確率"]'), '70');
    click(q('[data-slot="lottery-add-prize"]'));
    type(q('[aria-label="賞品 2 の名前"]'), 'B賞');
    type(q('[aria-label="賞品 2 の当たる確率"]'), '40');
    expect(q('[data-slot="lottery-odds"]')?.textContent).toContain('100% を超えています');
    click(q('[data-slot="hearing-pending-lottery_prizes"]'));
    expect((q('[data-slot="hearing-save-ready"]') as HTMLButtonElement).disabled).toBe(true);
  });

  it('「あとで抽選する」にすると、確率と演出の欄が消え、当選する人数と締切が要る', () => {
    render(empty());
    type(q('#lt-form-name'), '旅行券');
    type(q('[aria-label="賞品 1 の名前"]'), '旅行券');
    click(q('[data-slot="lottery-type-deferred"]'));
    expect(latest().lottery).toMatchObject({ lottery_type: 'deferred', limit: 'once' });
    expect(q('[aria-label="賞品 1 の当たる確率"]')).toBeNull();
    expect(q('[data-slot="lottery-odds"]')).toBeNull();
    expect(q('[data-slot="lottery-animation-gacha"]')).toBeNull();
    expect(q('[data-slot="lottery-limit-fixed"]')).not.toBeNull();
    const missing = q('[data-slot="hearing-missing"]')?.textContent || '';
    expect(missing).toContain('当選する人数');
    expect(missing).toContain('締切の日');
    type(q('[aria-label="賞品 1 の当選する人数"]'), '3');
    type(q('#lt-end'), '2026-12-31');
    expect(q('[data-slot="hearing-missing"]')).toBeNull();
  });

  it('賞品の「詳細」: 残念賞・はずれを作らない・使える日数', () => {
    render(empty());
    click(q('[data-slot="hearing-detail-prizes"]'));
    click(q('[data-slot="lottery-consolation"]'));
    type(q('[aria-label="残念賞の名前"]'), '参加賞');
    type(q('[aria-label="賞品 1 の使える日数"]'), '');
    expect(latest().lottery).toMatchObject({ consolation_enabled: true, consolation_name: '参加賞' });
    expect(latest().lottery.prizes[0].expires_in_days).toBeNull();
    click(q('[data-slot="lottery-no-lose"]'));
    expect(q('[data-slot="lottery-odds"]')?.textContent).toContain('はずれは作らない');
  });

  it('回数「期間中に決めた回数まで」で回数の欄が出る。参加の前の質問を足せる', () => {
    render(empty());
    click(q('[data-slot="lottery-limit-period_n"]'));
    type(q('[aria-label="期間中に参加できる回数"]'), '5');
    expect(latest().lottery).toMatchObject({ limit: 'period_n', period_max: 5 });
    click(q('[data-slot="hearing-detail-rules"]'));
    click(q('[data-slot="lottery-add-question"]'));
    type(q('[aria-label="参加の前の質問 1"]'), 'きっかけ');
    type(q('[aria-label="答え方"]'), 'radio');
    type(q('[aria-label="参加の前の質問 1 の選択肢"]'), 'Instagram、紹介');
    expect(latest().lottery.pre_questions[0]).toMatchObject({ title: 'きっかけ', type: 'radio', options_text: 'Instagram、紹介' });
    expect(all('[data-slot="lottery-question"]')).toHaveLength(1);
  });

  it('さわっている欄の「ヒアリングのポイント」が右に出る', () => {
    render(empty());
    act(() => { q('[aria-label="賞品 1 の名前"]')?.dispatchEvent(new FocusEvent('focusin', { bubbles: true })); });
    expect(q('[data-slot="hearing-guide-title"]')?.textContent).toBe('② 賞品');
    expect(q('[data-slot="hearing-guide"]')?.textContent).toContain('合計は 100% まで');
  });

  it('反映済みのシートは、変えられない・保存のボタンが出ない', () => {
    render(empty(), true);
    expect((q('#lt-form-name') as HTMLInputElement).matches(':disabled')).toBe(true);
    expect(q('[data-slot="hearing-actions"]')).toBeNull();
  });
});
