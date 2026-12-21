/**
 * メニューオプションを別のメニューにコピーする
 */
import { describe, expect, it } from 'vitest';
import { cloneMenuOption, copyOptionsToMenus, describeOptionCopyResult, listOptionCopyTargets } from '@/lib/menu-option-copy';
import type { MenuCategory, MenuOption } from '@/types/form';

const counter = () => {
  let n = 0;
  return (prefix: string) => `${prefix}_new${++n}`;
};

const source: MenuOption[] = [
  {
    id: 'opt_a',
    name: 'トリートメント',
    price: 1000,
    duration: 10,
    required: true,
    price_max: 2000,
    sub_options: [{ id: 'sub_1', name: 'ロング', price: 500, duration: 5 }],
    additional_questions: [
      {
        id: 'aq_1',
        type: 'radio',
        title: '髪の長さ',
        required: true,
        options: [
          { label: '長い', value: 'long', additional_questions: [{ id: 'aq_2', type: 'text', title: 'くわしく', required: false }] },
          { label: '短い', value: 'short' },
        ],
      },
    ],
  },
  { id: 'opt_b', name: 'ヘッドスパ', price: 2000, duration: 20 },
];

const categories = (): MenuCategory[] =>
  [
    {
      id: 'cat1',
      name: 'カット',
      menus: [
        { id: 'm_src', name: 'カット', price: 4000, duration: 60, options: source },
        { id: 'm_empty', name: 'カラー', price: 6000, duration: 90 },
        { id: 'm_has', name: 'パーマ', price: 8000, duration: 120, options: [{ id: 'opt_x', name: ' ヘッドスパ ', price: 1500, duration: 15 }, { id: 'opt_y', name: '炭酸', price: 500, duration: 5 }] },
      ],
      options: [{ id: 'catopt', name: '共通', price: 0, duration: 0 }],
    },
    {
      id: 'cat2',
      name: 'セット',
      display_name: 'セットメニュー',
      menus: [{ id: 'm_sub', name: 'セット', price: 0, duration: 0, has_submenu: true, sub_menu_items: [] }],
      options: [],
    },
    { id: 'cat3', name: '空', menus: [], options: [] },
  ] as unknown as MenuCategory[];

const allIds = (value: unknown, out: string[] = []): string[] => {
  if (Array.isArray(value)) value.forEach((v) => allIds(v, out));
  else if (value && typeof value === 'object') {
    for (const [k, v] of Object.entries(value)) {
      if (k === 'id' && typeof v === 'string') out.push(v);
      else allIds(v, out);
    }
  }
  return out;
};

describe('cloneMenuOption', () => {
  it('オプション・オプションのオプション・追加質問（入れ子）すべてに新しい ID を振り、中身はそのまま', () => {
    const copy = cloneMenuOption(source[0], counter());
    const ids = allIds(copy);
    expect(ids).toHaveLength(4);
    expect(ids.some((id) => allIds(source[0]).includes(id))).toBe(false);
    expect(new Set(ids).size).toBe(4);
    expect(copy).toMatchObject({ name: 'トリートメント', price: 1000, duration: 10, required: true, price_max: 2000 });
    expect(copy.sub_options![0]).toMatchObject({ name: 'ロング', price: 500 });
    expect(copy.additional_questions![0].options![0].additional_questions![0].title).toBe('くわしく');
    expect(copy.additional_questions![0].options![1]).toEqual({ label: '短い', value: 'short' });
  });

  it('コピー元とつながっていない（コピーを変えても元は変わらない）', () => {
    const copy = cloneMenuOption(source[0], counter());
    copy.sub_options![0].name = '変更';
    copy.additional_questions![0].options![0].label = '変更';
    expect(source[0].sub_options![0].name).toBe('ロング');
    expect(source[0].additional_questions![0].options![0].label).toBe('長い');
    expect(source[0].id).toBe('opt_a');
  });
});

describe('listOptionCopyTargets', () => {
  it('開いているメニューは出さない。サブメニューのあるメニューは選べない。メニューの無いカテゴリーは出さない', () => {
    const groups = listOptionCopyTargets(categories(), 'm_src');
    expect(groups.map((g) => g.category_name)).toEqual(['カット', 'セットメニュー']);
    expect(groups[0].menus).toEqual([
      { id: 'm_empty', name: 'カラー', option_count: 0, blocked: null },
      { id: 'm_has', name: 'パーマ', option_count: 2, blocked: null },
    ]);
    expect(groups[1].menus[0].blocked).toContain('サブメニュー');
    // まだ保存していない新しいメニューから開いたときは、すべてのメニューが出る
    expect(listOptionCopyTargets(categories(), undefined)[0].menus).toHaveLength(3);
  });
});

describe('copyOptionsToMenus', () => {
  it('足す: いまのオプションは残し、同じ名前のものは足さない。2 回やっても増えない', () => {
    const before = categories();
    const first = copyOptionsToMenus(before, source, ['m_empty', 'm_has'], 'append', { sourceMenuId: 'm_src', newId: counter() });
    const menus = first.categories[0].menus;
    expect(menus[1].options!.map((o) => o.name)).toEqual(['トリートメント', 'ヘッドスパ']);
    expect(menus[2].options!.map((o) => o.name)).toEqual([' ヘッドスパ ', '炭酸', 'トリートメント']);
    expect(menus[2].options![0].id).toBe('opt_x');
    expect(first.results).toEqual([
      { menu_id: 'm_empty', menu_name: 'カラー', added: 2, skipped: 0, removed: 0 },
      { menu_id: 'm_has', menu_name: 'パーマ', added: 1, skipped: 1, removed: 0 },
    ]);
    const second = copyOptionsToMenus(first.categories, source, ['m_empty', 'm_has'], 'append', { sourceMenuId: 'm_src', newId: counter() });
    expect(second.categories[0].menus[1].options).toHaveLength(2);
    expect(second.categories[0].menus[2].options).toHaveLength(3);
    expect(describeOptionCopyResult(second.results, 'append')).toContain('足したオプションはありません');
  });

  it('フォーム全体で ID が重ならない。コピー元・ほかのカテゴリー・元のデータは変えない', () => {
    const before = categories();
    const snapshot = JSON.stringify(before);
    const { categories: after } = copyOptionsToMenus(before, source, ['m_empty', 'm_has'], 'append', { sourceMenuId: 'm_src' });
    expect(JSON.stringify(before)).toBe(snapshot);
    const ids = allIds(after);
    expect(new Set(ids).size).toBe(ids.length);
    expect(after[0].menus[0]).toBe(before[0].menus[0]);
    expect(after[0].options).toBe(before[0].options);
    expect(after[1]).toBe(before[1]);
  });

  it('置き換える: いまのオプションを消して、コピーしたものだけにする', () => {
    const { categories: after, results } = copyOptionsToMenus(categories(), source, ['m_has'], 'replace', { sourceMenuId: 'm_src', newId: counter() });
    expect(after[0].menus[2].options!.map((o) => o.name)).toEqual(['トリートメント', 'ヘッドスパ']);
    expect(after[0].menus[2].options!.map((o) => o.id)).not.toContain('opt_x');
    expect(results).toEqual([{ menu_id: 'm_has', menu_name: 'パーマ', added: 2, skipped: 0, removed: 2 }]);
    expect(describeOptionCopyResult(results, 'replace')).toContain('置き換えました');
  });

  it('コピー元のメニュー・サブメニューのあるメニュー・知らないメニューは、選ばれていても変えない。オプションが無ければ何もしない', () => {
    const before = categories();
    const r = copyOptionsToMenus(before, source, ['m_src', 'm_sub', 'zzz'], 'replace', { sourceMenuId: 'm_src' });
    expect(r.results).toEqual([]);
    expect(r.categories[0]).toBe(before[0]);
    expect(r.categories[1]).toBe(before[1]);
    expect(describeOptionCopyResult(r.results, 'replace')).toContain('ありませんでした');
    const none = copyOptionsToMenus(before, [], ['m_has'], 'replace', { sourceMenuId: 'm_src' });
    expect(none.results).toEqual([]);
    expect(none.categories[0].menus[2].options).toHaveLength(2);
  });

  it('名前の無いオプションはコピーしない', () => {
    const r = copyOptionsToMenus(categories(), [{ id: 'e', name: '  ', price: 0, duration: 0 }, source[1]], ['m_empty'], 'append', { newId: counter() });
    expect(r.categories[0].menus[1].options!.map((o) => o.name)).toEqual(['ヘッドスパ']);
  });
});
