// @vitest-environment jsdom
/** ヒアリングシート（アンケート）の入力画面: 質問の足し引き・選択肢・「詳細」・「あとで確認」・ヒアリングのポイント */
import { act, createElement, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import SurveySheetEditor, { type SurveyEditorValue } from '@/components/hearing/SurveySheetEditor';
import { defaultSurveyHearing } from '@/lib/hearing-survey';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: Root;
const changed = vi.fn<(v: SurveyEditorValue) => void>();
const latest = () => changed.mock.calls[changed.mock.calls.length - 1][0];
const onSave = vi.fn();

function Host({ initial, readOnly }: { initial: SurveyEditorValue; readOnly?: boolean }) {
  const [value, setValue] = useState(initial);
  return createElement(SurveySheetEditor, { value, onChange: (next: SurveyEditorValue) => { changed(next); setValue(next); }, onSave, saving: false, readOnly });
}
const render = (initial: SurveyEditorValue, readOnly = false) => act(() => root.render(createElement(Host, { initial, readOnly })));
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

const empty = (): SurveyEditorValue => ({ store_name: 'サンプル店', meeting_date: '2026-12-04', staff_name: '', survey: defaultSurveyHearing(), pending: [] });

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

describe('SurveySheetEditor', () => {
  it('足りない所があると渡せず、理由が出る。入れると渡せる', () => {
    render(empty());
    expect((q('[data-slot="hearing-save-ready"]') as HTMLButtonElement).disabled).toBe(true);
    expect(q('[data-slot="hearing-missing"]')?.textContent).toContain('フォーム名を入れてください');
    type(q('#sv-form-name'), 'カウンセリングシート');
    type(q('[aria-label="質問 1"]'), 'お名前');
    expect(q('[data-slot="hearing-missing"]')).toBeNull();
    click(q('[data-slot="hearing-save-ready"]'));
    expect(onSave).toHaveBeenCalledWith('ready');
  });

  it('「1 つ選ぶ」にすると選択肢の欄が出る。選択肢が空だと渡せない', () => {
    render(empty());
    type(q('#sv-form-name'), 'アンケート');
    type(q('[aria-label="質問 1"]'), 'きっかけ');
    expect(all('[data-slot="survey-option"]')).toHaveLength(0);
    type(q('[aria-label="答え方"]'), 'radio');
    expect(all('[data-slot="survey-option"]')).toHaveLength(2);
    expect(q('[data-slot="hearing-missing"]')?.textContent).toContain('選択肢を 1 つ以上');
    type(q('[aria-label="選択肢 1"]'), 'Instagram');
    expect(q('[data-slot="hearing-missing"]')).toBeNull();
    click(q('[data-slot="survey-add-option"]'));
    expect(latest().survey.questions[0].options).toHaveLength(3);
  });

  it('「詳細」を開くと、追加で聞く質問・タグ・その他・顧客情報に入れる先が出る', () => {
    const v = empty();
    v.survey.questions[0] = { ...v.survey.questions[0], title: '性別', type: 'radio', options: [{ label: '女性', tag: '', follow_up: '' }] };
    render(v);
    expect(q('[data-slot="survey-question-detail-body"]')).toBeNull();
    click(q('[data-slot="survey-question-detail"]'));
    expect(q('[data-slot="survey-question-detail-body"]')?.textContent).toContain('その他');
    type(q('[aria-label="選択肢 1 を選んだ人に付けるタグ"]'), '女性客');
    type(q('[aria-label="選択肢 1 を選んだ人に追加で聞く質問"]'), 'ご希望は？');
    expect(latest().survey.questions[0].options[0]).toMatchObject({ tag: '女性客', follow_up: 'ご希望は？' });
    type(q('#sv-field-0'), 'gender');
    expect(latest().survey.questions[0].customer_field).toBe('gender');
    // 答え方を変えると、選べない入れ先は外れる
    type(q('[aria-label="答え方"]'), 'text');
    expect(latest().survey.questions[0]).toMatchObject({ customer_field: '', options: [] });
  });

  it('質問を足す・並べ替える・消す', () => {
    render(empty());
    type(q('[aria-label="質問 1"]'), 'A');
    click(q('[data-slot="survey-add-question"]'));
    type(q('[aria-label="質問 2"]'), 'B');
    click(all('[aria-label="上へ"]')[1]);
    expect(latest().survey.questions.map((x) => x.title)).toEqual(['B', 'A']);
    click(all('[aria-label="この質問を消す"]')[0]);
    expect(latest().survey.questions.map((x) => x.title)).toEqual(['A']);
    expect((q('[aria-label="この質問を消す"]') as HTMLButtonElement).disabled).toBe(true);
  });

  it('「あとで確認」を付けると、足りなくても渡せる', () => {
    render(empty());
    click(q('[data-slot="hearing-pending-survey_form"]'));
    click(q('[data-slot="hearing-pending-survey_questions"]'));
    expect(latest().pending).toEqual(['survey_form', 'survey_questions']);
    expect((q('[data-slot="hearing-save-ready"]') as HTMLButtonElement).disabled).toBe(false);
    expect(all('[data-slot="hearing-progress-item"][data-status="later"]')).toHaveLength(2);
  });

  it('さわっている欄の「ヒアリングのポイント」が右に出る', () => {
    render(empty());
    expect(q('[data-slot="hearing-guide-title"]')?.textContent).toBe('ミーティング');
    act(() => { q('[aria-label="質問 1"]')?.dispatchEvent(new FocusEvent('focusin', { bubbles: true })); });
    expect(q('[data-slot="hearing-guide-title"]')?.textContent).toBe('② 質問');
    expect(q('[data-slot="hearing-guide"]')?.textContent).toContain('10 問くらいまで');
  });

  it('反映済みのシートは、変えられない・保存のボタンが出ない', () => {
    render(empty(), true);
    expect((q('#sv-form-name') as HTMLInputElement).matches(':disabled')).toBe(true);
    expect(q('[data-slot="hearing-actions"]')).toBeNull();
  });
});
