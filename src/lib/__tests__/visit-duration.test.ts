/** ご来店回数の追加時間（全メニュー共通 + カテゴリーごと） */
import { describe, expect, it } from 'vitest';
import { JSDOM, VirtualConsole } from 'jsdom';
import { StaticReservationGenerator } from '../static-generator-reservation';
import { normalizeForm } from '../form-normalizer';
import { categoryIdsOfSelection, resolveVisitDuration, sanitizeCategoryDurations, VISIT_DURATION_RUNTIME_JS } from '../visit-duration';
import type { Form } from '@/types/form';

const buildForm = (cross = true): Form => normalizeForm({
  id: 'form_visit', store_id: 'st0001', form_type: 'line',
  config: {
    basic_info: { form_name: 'テスト', store_name: 'テスト店', liff_id: '', theme_color: '#3B82F6' },
    visit_count_selection: {
      enabled: true, required: true,
      options: [
        { value: 'first', label: '初回', duration: 5, category_durations: [
          { category_ids: ['cut', 'color'], duration: 10 },
          { category_ids: ['color'], duration: 20 },
          { category_ids: [], duration: 99 },
        ] },
        { value: 'repeat', label: '2回目以降' },
      ],
    },
    menu_structure: {
      structure_type: 'category_based',
      allow_cross_category_selection: cross,
      categories: [
        { id: 'cut', name: 'カット', display_name: 'カット', selection_mode: 'single', menus: [{ id: 'm_cut', name: 'カット', price: 1, duration: 30 }], options: [] },
        { id: 'color', name: 'カラー', display_name: 'カラー', selection_mode: 'single', menus: [{ id: 'm_color', name: 'カラー', price: 1, duration: 60 }], options: [] },
        { id: 'spa', name: 'スパ', display_name: 'スパ', selection_mode: 'single', menus: [{ id: 'm_spa', name: 'スパ', price: 1, duration: 40 }], options: [{ id: 'o_spa', name: '炭酸', price: 1, duration: 10 }] },
      ],
    },
  },
} as unknown as Form);

describe('visit-duration: 純粋ロジック', () => {
  const js = new Function(`${VISIT_DURATION_RUNTIME_JS}; return resolveVisitDuration;`)() as typeof resolveVisitDuration;
  const sel = buildForm().config.visit_count_selection;
  const cases: Array<[string, unknown, unknown, string[], number]> = [
    ['対象外のカテゴリーは全メニュー共通だけ', sel, 'first', ['spa'], 5],
    ['対象のカテゴリー', sel, 'first', ['cut'], 15],
    ['当てはまる行はすべて足し、同じ行は 1 回だけ', sel, 'first', ['cut', 'color'], 35],
    ['設定の無い選択肢', sel, 'repeat', ['cut'], 0],
    ['未選択', sel, '', ['cut'], 0],
    ['ご来店回数選択が OFF', { ...sel, enabled: false }, 'first', ['cut'], 0],
    ['設定なし', undefined, 'first', ['cut'], 0],
  ];
  it.each(cases)('%s（TS 版と埋め込み JS が同じ）', (_n, s, v, ids, want) => {
    expect(resolveVisitDuration(s, v, ids)).toBe(want);
    expect(js(s, v, ids)).toBe(want);
  });
  it('空の行は保存しない。前からのフォームはキーを持たない', () => {
    expect(sanitizeCategoryDurations([{ category_ids: ['a', 'a', 1], duration: 10.5 }, { category_ids: [], duration: 5 }, { category_ids: ['b'], duration: 0 }, null])).toEqual([{ category_ids: ['a'], duration: 10 }]);
    expect(sel.options[0].category_durations).toHaveLength(2);
    expect('category_durations' in sel.options[1]).toBe(false);
  });
  it('予約データからカテゴリーを引く（共通オプションは category_id）', () => {
    const c = buildForm().config;
    expect(categoryIdsOfSelection(c, [{ menu_id: 'm_color' }], [{ option_id: 'o_spa', category_id: 'spa' }])).toEqual(['color', 'spa']);
    expect(categoryIdsOfSelection(c, null, undefined)).toEqual([]);
  });
});

describe('visit-duration: 生成したフォーム', () => {
  type BF = { buildSelectionPayload(): { totalDuration: number }; getVisitDuration(): number };
  const load = async (cross: boolean) => {
    const f = buildForm(cross);
    const errors: string[] = [];
    const virtualConsole = new VirtualConsole();
    virtualConsole.on('jsdomError', (e) => { if (!/Not implemented/.test(String(e))) errors.push(String(e)); });
    const dom = new JSDOM(new StaticReservationGenerator().generateHTML(f.config, f.id, f.store_id), { runScripts: 'dangerously', pretendToBeVisual: true, virtualConsole, url: 'https://example.com/' });
    await new Promise((r) => setTimeout(r, 50));
    const click = (s: string) => dom.window.document.querySelector<HTMLElement>(s)!.click();
    return { click, errors, form: (dom.window as unknown as { bookingForm: BF }).bookingForm };
  };
  it('カテゴリーまたぎの複数選択', async () => {
    const { click, form, errors } = await load(true);
    click('.visit-count-button[data-value="first"]');
    click('.menu-item[data-menu-id="m_spa"]');
    expect(form.buildSelectionPayload().totalDuration).toBe(45);
    click('.menu-item[data-menu-id="m_cut"]');
    expect(form.buildSelectionPayload().totalDuration).toBe(85);
    click('.menu-item[data-menu-id="m_cut"]');
    expect(form.getVisitDuration()).toBe(5);
    expect(errors).toEqual([]);
  });
  it('メニューを 1 つだけ選ぶフォーム', async () => {
    const { click, form } = await load(false);
    click('.visit-count-button[data-value="first"]');
    click('.menu-item[data-menu-id="m_cut"]');
    expect(form.buildSelectionPayload().totalDuration).toBe(45);
    click('.visit-count-button[data-value="repeat"]');
    expect(form.buildSelectionPayload().totalDuration).toBe(30);
  });
});
