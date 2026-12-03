import { describe, expect, it } from 'vitest';
import type { FormConfig } from '@/types/form';
import { QUICK_BOOKING_NO_PHONE, buildQuickBookingPayload, buildQuickMenuCatalog, buildQuickSelection, quickBookingBlocker, quickBookingDuration, toggleQuickMenu } from '@/lib/quick-booking';
import { resizeTarget } from '@/lib/reservation-calendar';
import { describeGoogleEvent, resizedEventInput, validateCalendarEventInput } from '@/lib/calendar-events';

const config = {
  form_type: 'line',
  calendar_settings: { booking_mode: 'calendar' },
  menu_structure: {
    allow_cross_category_selection: true,
    max_cross_category_selections: 2,
    categories: [
      {
        id: 'c1',
        name: 'カット',
        menus: [
          { id: 'm1', name: 'カット', price: 4000, duration: 60, options: [{ id: 'o1', name: 'シャンプー', price: 500, duration: 10, sub_options: [{ id: 'so1', name: '炭酸', price: 300, duration: 5 }] }] },
          { id: 'm2', name: 'カラー', price: 6000, price_max: 8000, duration: 90, sub_menu_items: [{ id: 's1', name: 'リタッチ', price: 5000, duration: 60 }] },
        ],
        options: [{ id: 'co1', name: 'ヘッドスパ', price: 2000, duration: 20 }],
      },
      { id: 'c2', name: 'ネイル', menus: [{ id: 'm3', name: 'ネイル', price: 3000, duration: 45 }], options: [{ id: 'co2', name: 'ケア', price: 1000, duration: 15 }] },
    ],
  },
} as unknown as FormConfig;

describe('quickBookingBlocker', () => {
  it('カレンダー表示モードの LINE フォームだけ登録できる', () => {
    expect(quickBookingBlocker(config)).toBeNull();
    expect(quickBookingBlocker({ ...config, form_type: 'web' } as FormConfig)).toContain('Web');
    expect(quickBookingBlocker({ ...config, calendar_settings: { booking_mode: 'stay' } } as unknown as FormConfig)).toContain('宿泊');
    expect(quickBookingBlocker({ ...config, calendar_settings: { booking_mode: 'multiple_dates' } } as unknown as FormConfig)).toContain('手動予約フォーム');
    expect(quickBookingBlocker(null)).toContain('読み込めません');
  });
});

describe('メニューの一覧と選択', () => {
  const catalog = buildQuickMenuCatalog(config);

  it('メニュー・サブメニュー・オプション（オプションのオプションは親の名前つき）を並べる', () => {
    expect(catalog.menus.map((m) => m.id)).toEqual(['m1', 'm2', 'm3']);
    expect(catalog.menus[0].options.map((o) => o.name)).toEqual(['シャンプー', 'シャンプー（炭酸）']);
    expect(catalog.menus[1].subMenus[0]).toMatchObject({ id: 's1', price: 5000, duration: 60 });
    expect(catalog.menus[1].priceMax).toBe(8000);
    expect(catalog.categoryOptions.map((o) => o.id)).toEqual(['co1', 'co2']);
    expect(catalog).toMatchObject({ multiple: true, maxMenus: 2 });
    expect(buildQuickMenuCatalog(null)).toEqual({ menus: [], categoryOptions: [], multiple: false, maxMenus: 1 });
  });

  it('合計: サブメニューを選んだらサブメニューの料金と時間。幅のある料金は上限も残す', () => {
    const sel = buildQuickSelection(catalog, { menuIds: ['m1', 'm2'], subMenuIds: {}, optionIds: ['o1', 'co1'] });
    expect(sel).toMatchObject({ duration: 60 + 10 + 90 + 20, price: 4000 + 500 + 6000 + 2000, priceMax: 4000 + 500 + 8000 + 2000 });
    expect(sel.menus[1]).toMatchObject({ menu_id: 'm2', menu_name: 'カラー', category_name: 'カット', price: 6000, price_max: 8000, duration: 90 });
    expect(sel.options).toEqual([
      { option_id: 'o1', option_name: 'シャンプー', menu_id: 'm1', price: 500, duration: 10 },
      { option_id: 'co1', option_name: 'ヘッドスパ', category_id: 'c1', price: 2000, duration: 20 },
    ]);
    const sub = buildQuickSelection(catalog, { menuIds: ['m2'], subMenuIds: { m2: 's1' }, optionIds: [] });
    expect(sub.menus[0]).toEqual({ menu_id: 'm2', menu_name: 'カラー', category_name: 'カット', price: 5000, duration: 60, submenu_id: 's1', submenu_name: 'リタッチ' });
  });

  it('選んでいないメニューのオプション・ほかのカテゴリーの共通オプションは数えない', () => {
    const sel = buildQuickSelection(catalog, { menuIds: ['m3'], subMenuIds: {}, optionIds: ['o1', 'co1', 'co2'] });
    expect(sel.options.map((o) => o.option_id)).toEqual(['co2']);
    expect(sel.duration).toBe(60);
  });

  it('メニューの選び方: 上限まで。1 つだけのフォームは入れ替え', () => {
    expect(toggleQuickMenu(catalog, ['m1'], 'm2')).toEqual(['m1', 'm2']);
    expect(toggleQuickMenu(catalog, ['m1', 'm2'], 'm3')).toEqual(['m1', 'm2']);
    expect(toggleQuickMenu(catalog, ['m1', 'm2'], 'm1')).toEqual(['m2']);
    expect(toggleQuickMenu({ ...catalog, multiple: false, maxMenus: 1 }, ['m1'], 'm2')).toEqual(['m2']);
  });
});

describe('buildQuickBookingPayload', () => {
  const catalog = buildQuickMenuCatalog(config);
  const selection = buildQuickSelection(catalog, { menuIds: ['m1'], subMenuIds: {}, optionIds: [] });
  const base = { storeId: 'st1', formId: 'f1', name: ' 田中 ', date: '2026-12-10', time: '14:00', selection };

  it('店舗側手動予約フォームと同じ形で送る。電話番号が無ければ「未記入」', () => {
    const r = buildQuickBookingPayload(base);
    expect(r.ok && r.body).toMatchObject({
      form_id: 'f1', store_id: 'st1', customer_name: '田中', customer_phone: QUICK_BOOKING_NO_PHONE, reservation_date: '2026-12-10', reservation_time: '14:00',
      total_duration: 60, total_price: 4000, customer_info: { total_price: 4000, total_duration: 60 }, manual_entry: true, booking_mode: 'calendar', staff_id: null, staff_no_preference: false, line_user_id: null, message: null,
    });
  });

  it('担当: スタッフの ID / 指名なし。顧客を選んだときは LINE のユーザー ID を付ける', () => {
    expect(buildQuickBookingPayload({ ...base, staff: 'sf1', lineUserId: 'U1' })).toMatchObject({ body: { staff_id: 'sf1', staff_no_preference: false, line_user_id: 'U1' } });
    expect(buildQuickBookingPayload({ ...base, staff: 'none' })).toMatchObject({ body: { staff_id: null, staff_no_preference: true } });
  });

  it('所要時間: 手で決めた値 → メニューの合計 → メニューなしは 60 分', () => {
    expect(buildQuickBookingPayload({ ...base, durationOverride: 90 })).toMatchObject({ duration: 90, body: { total_duration: 90, customer_info: { total_duration: 90 } } });
    const empty = buildQuickSelection(catalog, { menuIds: [], subMenuIds: {}, optionIds: [] });
    expect(quickBookingDuration(empty)).toBe(60);
    expect(buildQuickBookingPayload({ ...base, selection: empty })).toMatchObject({ body: { selected_menus: [], total_duration: 60 } });
  });

  it('足りない入力は送らない', () => {
    const err = (patch: Record<string, unknown>) => {
      const r = buildQuickBookingPayload({ ...base, ...patch });
      return r.ok ? null : r.error;
    };
    expect(err({ name: '  ' })).toBe('お名前を入力してください');
    expect(err({ time: '25:00' })).toBe('日時を正しく入力してください');
    expect(err({ date: '12/10' })).toBe('日時を正しく入力してください');
    expect(err({ phone: '123' })).toContain('電話番号');
    expect(err({ phone: '090-1234-5678' })).toBeNull();
  });
});

describe('下の端を動かして長さを変える', () => {
  it('刻みに丸める。開始から 1 刻みより短くしない・24:00 まで', () => {
    expect(resizeTarget({ pointerMin: 14 * 60 + 52, startMin: 14 * 60, snapMinutes: 15 })).toBe(14 * 60 + 45);
    expect(resizeTarget({ pointerMin: 13 * 60, startMin: 14 * 60, snapMinutes: 15 })).toBe(14 * 60 + 15);
    expect(resizeTarget({ pointerMin: 2000, startMin: 14 * 60, snapMinutes: 10 })).toBe(1440);
  });

  it('予定: 開始はそのまま、終了だけを送る。24:00 は次の日の 00:00', () => {
    const info = describeGoogleEvent({ id: 'e1', summary: '外出', start: { dateTime: '2026-12-10T13:00:00+09:00' }, end: { dateTime: '2026-12-10T14:00:00+09:00' } }, { ref: 'store', showTitles: true, canEdit: true })!;
    expect(resizedEventInput(info, 15 * 60 + 30)).toEqual({ all_day: false, start_date: '2026-12-10', start_time: '13:00', end_date: '2026-12-10', end_time: '15:30' });
    const late = resizedEventInput(info, 1440);
    expect(late).toMatchObject({ end_date: '2026-12-11', end_time: '00:00' });
    expect(validateCalendarEventInput(late).ok).toBe(true);
    expect(resizedEventInput(info, 13 * 60)).toBeNull();
    expect(resizedEventInput({ ...info, editable: false }, 15 * 60)).toBeNull();
  });
});

describe('カレンダーから予約を入れる: 所要時間の選択肢', () => {
  it('10 分刻みと 15 分刻みの両方を、10 分から 800 分まで選べる', async () => {
    const { QUICK_BOOKING_DURATIONS, QUICK_BOOKING_DURATION_MAX } = await import('@/lib/quick-booking');
    expect(QUICK_BOOKING_DURATION_MAX).toBe(800);
    expect(QUICK_BOOKING_DURATIONS.slice(0, 8)).toEqual([10, 15, 20, 30, 40, 45, 50, 60]);
    expect(QUICK_BOOKING_DURATIONS[QUICK_BOOKING_DURATIONS.length - 1]).toBe(800);
    // 今までの選択肢はすべて残っている
    for (const d of [15, 30, 45, 60, 75, 90, 120, 150, 180, 240]) expect(QUICK_BOOKING_DURATIONS).toContain(d);
    for (const d of [70, 100, 110, 135, 250, 465, 790]) expect(QUICK_BOOKING_DURATIONS).toContain(d);
    // 10 でも 15 でも割り切れない数は入らない・小さい順・重複なし
    expect(QUICK_BOOKING_DURATIONS.every((d) => d % 10 === 0 || d % 15 === 0)).toBe(true);
    expect([...new Set(QUICK_BOOKING_DURATIONS)].sort((a, b) => a - b)).toEqual(QUICK_BOOKING_DURATIONS);
  });

  it('60 分以上は「○時間○分」も横に出す', async () => {
    const { quickDurationLabel } = await import('@/lib/quick-booking');
    expect(quickDurationLabel(10)).toBe('10 分');
    expect(quickDurationLabel(50)).toBe('50 分');
    expect(quickDurationLabel(60)).toBe('60 分（1時間）');
    expect(quickDurationLabel(75)).toBe('75 分（1時間15分）');
    expect(quickDurationLabel(240)).toBe('240 分（4時間）');
    expect(quickDurationLabel(800)).toBe('800 分（13時間20分）');
  });

  it('800 分を選んでも、そのまま送る', () => {
    const selection = buildQuickSelection(buildQuickMenuCatalog(config), { menuIds: [], subMenuIds: {}, optionIds: [] });
    expect(quickBookingDuration(selection, 800)).toBe(800);
  });
});
