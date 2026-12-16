/** 追加質問の「選択できる最大数」 */
import { describe, expect, it } from 'vitest';
import { JSDOM, VirtualConsole } from 'jsdom';
import { StaticReservationGenerator } from '../static-generator-reservation';
import { normalizeForm } from '../form-normalizer';
import { resolveMaxSelect } from '../max-select';
import { countReservationMaxLineMessages } from '../extra-messages';
import type { Form } from '@/types/form';

const msg = { enabled: true, text: 'x' };
const opts = ['A', 'B', 'C'].map((v) => ({ label: v, value: v, extra_message: msg }));
const build = (max_select?: number, choice_style?: string): Form => normalizeForm({
  id: 'f', store_id: 'st0001', form_type: 'line',
  config: {
    basic_info: { form_name: 'テスト', store_name: 'テスト店', liff_id: '', theme_color: '#3B82F6' },
    menu_structure: { structure_type: 'category_based', categories: [{ id: 'c', name: 'c', display_name: 'c', selection_mode: 'single', options: [], menus: [
      { id: 'm', name: 'm', price: 1, duration: 30, additional_questions: [{ id: 'q', type: 'checkbox', title: '気になる所', required: false, options: opts, max_select, choice_style }] },
    ] }] },
  },
} as unknown as Form);

describe('max-select', () => {
  it('複数選択で、選択肢より少ない数のときだけ効く', () => {
    const q = { type: 'checkbox', options: opts };
    expect(resolveMaxSelect({ ...q, max_select: 2 })).toBe(2);
    for (const v of [undefined, 0, -1, 3, 'x']) expect(resolveMaxSelect({ ...q, max_select: v })).toBeNull();
    expect(resolveMaxSelect({ ...q, type: 'radio', max_select: 2 })).toBeNull();
  });
  it('LINE の送信数も、上限の数までで数える', () => {
    expect(countReservationMaxLineMessages(build().config)).toBe(4);
    expect(countReservationMaxLineMessages(build(2).config)).toBe(3);
  });
  it.each([undefined, 'checkbox'])('フォーム: 上限を超えたぶんは選ばれない（表示形式 %s）', async (style) => {
    for (const max of [2, undefined]) {
      const f = build(max, style);
      const dom = new JSDOM(new StaticReservationGenerator().generateHTML(f.config, f.id, f.store_id), { runScripts: 'dangerously', pretendToBeVisual: true, virtualConsole: new VirtualConsole(), url: 'https://example.com/' });
      await new Promise((r) => setTimeout(r, 50));
      const doc = dom.window.document;
      const alerts: string[] = [];
      dom.window.alert = (m?: string) => { alerts.push(String(m)); };
      doc.querySelector<HTMLElement>('.menu-item[data-menu-id="m"]')!.click();
      const boxes = [...doc.querySelectorAll<HTMLInputElement>('input[data-field-id="q"]')];
      boxes.forEach((b) => b.click());
      const state = (dom.window as unknown as { bookingForm: { state: { customFields: Record<string, unknown> } } }).bookingForm.state;
      expect(state.customFields.q).toEqual(max ? ['A', 'B'] : ['A', 'B', 'C']);
      expect(doc.querySelectorAll('#aq-wrap-q .choice-label.selected')).toHaveLength(max ? 2 : 3);
      expect(alerts).toHaveLength(max ? 1 : 0);
      expect(doc.querySelector('#aq-wrap-q')!.textContent!.includes('2つまで選択できます')).toBe(!!max);
      if (max) {
        // 1 つ外せば、別のものを選べる
        boxes[0].click(); boxes[2].click();
        expect(state.customFields.q).toEqual(['B', 'C']);
      }
    }
  });
});
