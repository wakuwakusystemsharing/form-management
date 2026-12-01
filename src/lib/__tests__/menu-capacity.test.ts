/**
 * メニュー / オプションごとの「同時刻に予約できる枠数」
 */
import { describe, expect, it } from 'vitest';
import { JSDOM, VirtualConsole } from 'jsdom';
import { StaticReservationGenerator } from '../static-generator-reservation';
import { normalizeForm } from '../form-normalizer';
import {
  MENU_CAPACITY_RUNTIME_JS,
  checkMenuCapacity,
  collectMenuCapacities,
  menuCapacityFieldsToSave,
  reservationCapacityKeys,
  resolveMenuCapacity,
  toCapacityBookings,
  type CapacityBooking,
  type MenuCapacityCheck,
  type MenuCapacityMap,
} from '../menu-capacity';
import type { Form } from '@/types/form';

function buildForm(maxConcurrent = 1): Form {
  return normalizeForm({
    id: 'form_capacity',
    store_id: 'st0001',
    form_type: 'line',
    config: {
      basic_info: { form_name: 'テスト予約', store_name: 'テスト店', liff_id: '', theme_color: '#3B82F6' },
      calendar_settings: { max_concurrent_events: maxConcurrent },
      menu_structure: {
        structure_type: 'category_based',
        display_options: { show_price: true, show_duration: true, show_description: true, show_treatment_info: false },
        categories: [
          {
            id: 'cat1',
            name: 'メニュー',
            menus: [
              {
                id: 'm_limited', name: '着付け', price: 5000, duration: 60, capacity_enabled: true, capacity_count: 1,
                options: [
                  { id: 'o_limited', name: 'ヘアセット', price: 1000, duration: 0, capacity_enabled: true, capacity_count: 2, capacity_mode: 'own', sub_options: [{ id: 's1', name: 'アップ', price: 0, duration: 0 }] },
                  { id: 'o_free', name: 'メイク', price: 1000, duration: 0 },
                ],
              },
              { id: 'm_group', name: 'グループレッスン', price: 2000, duration: 60, capacity_enabled: true, capacity_count: 3, capacity_mode: 'own' },
              { id: 'm_free', name: 'カット', price: 3000, duration: 60 },
              { id: 'm_off', name: 'カラー', price: 3000, duration: 60, capacity_enabled: false, capacity_count: 5 },
            ],
            options: [{ id: 'c_limited', name: '個室', price: 500, duration: 0, capacity_enabled: true, capacity_count: 1, capacity_mode: 'own' }],
          },
        ],
      },
    },
  });
}

const T = (h: number, m = 0) => new Date(`2026-12-10T${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:00+09:00`).getTime();

describe('menu-capacity: 設定', () => {
  it('ON のときだけ有効。枠数は 1〜99 の整数に直す', () => {
    expect(resolveMenuCapacity(null)).toBeNull();
    expect(resolveMenuCapacity({ capacity_count: 3 })).toBeNull();
    expect(resolveMenuCapacity({ capacity_enabled: true })).toEqual({ count: 1, own: false });
    expect(resolveMenuCapacity({ capacity_enabled: true, capacity_count: 2.9, capacity_mode: 'own' })).toEqual({ count: 2, own: true });
    expect(resolveMenuCapacity({ capacity_enabled: true, capacity_count: 500 })).toEqual({ count: 99, own: false });
    expect(resolveMenuCapacity({ capacity_enabled: true, capacity_count: 2, capacity_mode: 'own' }, false)).toEqual({ count: 2, own: false });
  });

  it('編集画面の値 → 保存する項目', () => {
    expect(menuCapacityFieldsToSave({ enabled: false, count: '3', mode: 'own' })).toEqual({ capacity_enabled: undefined, capacity_count: undefined, capacity_mode: undefined });
    expect(menuCapacityFieldsToSave({ enabled: true, count: '3', mode: 'own' })).toEqual({ capacity_enabled: true, capacity_count: 3, capacity_mode: 'own' });
    expect(menuCapacityFieldsToSave({ enabled: true, count: '', mode: 'with_total' })).toEqual({ capacity_enabled: true, capacity_count: 1, capacity_mode: undefined });
    expect(menuCapacityFieldsToSave({ enabled: true, count: '3', mode: 'own' }, false).capacity_mode).toBeUndefined();
  });

  it('フォームの設定から一覧を作る（オプションは常に「全体の枠数も守る」）', () => {
    expect(collectMenuCapacities(buildForm().config)).toEqual({
      'm:m_limited': { count: 1, own: false },
      'o:o_limited': { count: 2, own: false },
      'm:m_group': { count: 3, own: true },
      'o:c_limited': { count: 1, own: false },
    });
    expect(collectMenuCapacities(null)).toEqual({});
  });
});

describe('menu-capacity: 判定（TS 版と埋め込み JS が同じ結果）', () => {
  const map: MenuCapacityMap = collectMenuCapacities(buildForm().config);
  const rt = new Function(`${MENU_CAPACITY_RUNTIME_JS}; return mcCheck;`)() as (
    m: MenuCapacityMap, k: string[], b: CapacityBooking[] | null, s: number, e: number
  ) => MenuCapacityCheck;
  const booked = (h: number, ids: string[]): CapacityBooking => ({ start: T(h), end: T(h + 1), ids });
  const cases: Array<{ name: string; keys: string[]; bookings: CapacityBooking[] | null; at: [number, number]; full: boolean; ignoreTotal: boolean }> = [
    { name: '枠数の設定が無いメニューは何も止めない', keys: ['m:m_free'], bookings: [booked(10, ['m:m_limited'])], at: [T(10), T(11)], full: false, ignoreTotal: false },
    { name: '同じメニューの予約が枠数ぶん入っていれば埋まり', keys: ['m:m_limited'], bookings: [booked(10, ['m:m_limited'])], at: [T(10), T(11)], full: true, ignoreTotal: false },
    { name: '時間が重ならなければ空き', keys: ['m:m_limited'], bookings: [booked(10, ['m:m_limited'])], at: [T(11), T(12)], full: false, ignoreTotal: false },
    { name: '一部でも重なれば数える', keys: ['m:m_limited'], bookings: [booked(10, ['m:m_limited'])], at: [T(10, 30), T(11, 30)], full: true, ignoreTotal: false },
    { name: '別のメニューの予約は数えない', keys: ['m:m_limited'], bookings: [booked(10, ['m:m_group'])], at: [T(10), T(11)], full: false, ignoreTotal: false },
    { name: '枠数 3 のメニューは 2 件までは空き', keys: ['m:m_group'], bookings: [booked(10, ['m:m_group']), booked(10, ['m:m_group'])], at: [T(10), T(11)], full: false, ignoreTotal: true },
    { name: '枠数 3 のメニューは 3 件で埋まり', keys: ['m:m_group'], bookings: [booked(10, ['m:m_group']), booked(10, ['m:m_group']), booked(10, ['m:m_group'])], at: [T(10), T(11)], full: true, ignoreTotal: true },
    { name: 'オプションの枠数', keys: ['m:m_free', 'o:c_limited'], bookings: [booked(10, ['o:c_limited'])], at: [T(10), T(11)], full: true, ignoreTotal: false },
    { name: '「枠数だけで決める」と通常のメニューを一緒に選ぶと、全体の枠数も見る', keys: ['m:m_group', 'm:m_free'], bookings: [], at: [T(10), T(11)], full: false, ignoreTotal: false },
    { name: '予約を取得できていないときは止めない', keys: ['m:m_limited'], bookings: null, at: [T(10), T(11)], full: false, ignoreTotal: false },
    { name: '何も選んでいない', keys: [], bookings: [booked(10, ['m:m_limited'])], at: [T(10), T(11)], full: false, ignoreTotal: false },
  ];
  for (const c of cases) {
    it(c.name, () => {
      const ts = checkMenuCapacity(map, c.keys, c.bookings, c.at[0], c.at[1]);
      expect(ts.full).toBe(c.full);
      expect(ts.ignoreTotal).toBe(c.ignoreTotal);
      expect(rt(map, c.keys, c.bookings, c.at[0], c.at[1])).toEqual(ts);
    });
  }
});

describe('menu-capacity: 予約 → 判定に使う形', () => {
  const map = collectMenuCapacities(buildForm().config);
  it('選んでいる項目のキー', () => {
    expect(reservationCapacityKeys({ selected_menus: [{ menu_id: 'a' }, { menu_id: 'a' }, {}], selected_options: [{ option_id: 'b' }] })).toEqual(['m:a', 'o:b']);
    expect(reservationCapacityKeys(null)).toEqual([]);
  });

  it('キャンセル・時刻なし・枠数を設定していない項目だけの予約は除く。所要時間ぶんの時間を持つ', () => {
    const rows = [
      { id: 'r1', status: 'confirmed', reservation_date: '2026-12-10', reservation_time: '10:00:00', selected_menus: [{ menu_id: 'm_limited' }, { menu_id: 'm_free' }], selected_options: [{ option_id: 'o_free' }], customer_info: { total_duration: 90 } },
      { id: 'r2', status: 'cancelled', reservation_date: '2026-12-10', reservation_time: '10:00', selected_menus: [{ menu_id: 'm_limited' }] },
      { id: 'r3', status: 'pending', reservation_date: '2026-12-10', reservation_time: '10:00', selected_menus: [{ menu_id: 'm_free' }] },
      { id: 'r4', status: 'pending', reservation_date: '2026-12-10', reservation_time: null, selected_menus: [{ menu_id: 'm_limited' }] },
      { id: 'r5', status: 'pending', reservation_date: '2026-12-10', reservation_time: '13:00', selected_menus: [{ menu_id: 'm_group' }] },
    ];
    expect(toCapacityBookings(rows, map, { time_interval: 30 })).toEqual([
      { start: T(10), end: T(11, 30), ids: ['m:m_limited'] },
      { start: T(13), end: T(13, 30), ids: ['m:m_group'] },
    ]);
    expect(toCapacityBookings(rows, map, { time_interval: 30 }, 'r1')).toHaveLength(1);
  });
});

async function loadDom(html: string) {
  const virtualConsole = new VirtualConsole();
  const errors: string[] = [];
  virtualConsole.on('jsdomError', (e) => errors.push(String(e)));
  const dom = new JSDOM(html, { runScripts: 'dangerously', pretendToBeVisual: true, virtualConsole, url: 'https://example.com/' });
  await new Promise((r) => setTimeout(r, 50));
  return { dom, errors };
}
type BF = { capacityBookings: CapacityBooking[] | null; availabilityData: unknown[] | null; businessDays: unknown[]; renderCalendar: () => void };

describe('予約フォーム: メニューごとの枠数', () => {
  const render = (form: Form) => new StaticReservationGenerator().generateHTML(form.config, form.id, form.store_id, 'preview');

  it('枠数の設定を埋め込む', () => {
    expect(render(buildForm())).toContain('"m:m_limited":{"count":1,"own":false}');
  });

  it('枠数に達した時間は、そのメニューを選んでいるときだけ ✕。「枠数だけで決める」は全体の枠数を見ない', async () => {
    const { dom, errors } = await loadDom(render(buildForm(1)));
    expect(errors).toEqual([]);
    const doc = dom.window.document;
    const bf = (dom.window as unknown as { bookingForm: BF }).bookingForm;
    const click = (sel: string) => (doc.querySelector(sel) as HTMLElement).click();
    const cellOf = (date: string, time: string) => doc.querySelector(`.calendar-cell[data-date="${date}"][data-time="${time}"]`) as HTMLElement;

    click('.menu-item[data-menu-id="m_limited"]');
    bf.renderCalendar();
    const open = doc.querySelector('.calendar-cell[data-mark="ok"]') as HTMLElement;
    expect(open).toBeTruthy();
    const date = open.dataset.date as string;
    const time = open.dataset.time as string;
    const [y, mo, d] = date.split('-').map(Number);
    const [hh, mm] = time.split(':').map(Number);
    const start = new dom.window.Date(y, mo - 1, d, hh, mm).getTime();
    const end = start + 60 * 60 * 1000;

    // 着付け（枠数 1）が 1 件入っている → 着付けを選んでいると ✕
    bf.capacityBookings = [{ start, end, ids: ['m:m_limited'] }];
    bf.renderCalendar();
    expect(cellOf(date, time).dataset.mark).toBe('ng');

    // カットに変えると、その時間は選べる
    click('.menu-item[data-menu-id="m_free"]');
    bf.renderCalendar();
    expect(cellOf(date, time).dataset.mark).toBe('ok');

    // カレンダーに予定が 1 件（全体の枠数 1）→ カットは ✕、グループレッスン（枠数だけで決める・3 件）は 〇
    bf.availabilityData = [{ title: '予約', summary: '予約', startTime: new Date(start).toISOString(), endTime: new Date(end).toISOString(), staff_id: null }];
    bf.businessDays = [];
    bf.capacityBookings = [{ start, end, ids: ['m:m_group'] }];
    bf.renderCalendar();
    expect(cellOf(date, time).dataset.mark).toBe('ng');
    click('.menu-item[data-menu-id="m_group"]');
    bf.renderCalendar();
    expect(cellOf(date, time).dataset.mark).toBe('ok');

    // グループレッスンが 3 件入ると ✕
    bf.capacityBookings = [1, 2, 3].map(() => ({ start, end, ids: ['m:m_group'] }));
    bf.renderCalendar();
    expect(cellOf(date, time).dataset.mark).toBe('ng');
  });
});
