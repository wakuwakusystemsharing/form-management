import { describe, it, expect } from 'vitest';
import {
  itemDayRanges,
  isSlotWithinItemWindows,
  itemsUseHolidayRow,
  isDateInBookingPeriod,
  isDateBookableForItems,
  isItemDisplayedNow,
  collectPeriodHiddenIds,
  hasDisplayPeriods,
  toMenuAvailabilityValue,
  validateMenuAvailability,
  menuAvailabilityFieldsToSave,
  applyBusinessHoursToAvailability,
  describeMenuAvailability,
  parseJstDateTime,
  MENU_AVAILABILITY_RUNTIME_JS,
  type MenuAvailabilityHost,
} from '../menu-availability';

const SUN = 0, MON = 1, SAT = 6;
const min = (h: number, m = 0) => h * 60 + m;

/** 土日だけ 8:00〜21:00（依頼の例） */
const weekendOnly: MenuAvailabilityHost = {
  time_window_enabled: true,
  time_window_start: '09:00',
  time_window_end: '18:00',
  time_window_mode: 'weekday',
  time_window_days: {
    monday: { enabled: false, ranges: [] },
    tuesday: { enabled: false, ranges: [] },
    wednesday: { enabled: false, ranges: [] },
    thursday: { enabled: false, ranges: [] },
    friday: { enabled: false, ranges: [] },
    saturday: { enabled: true, ranges: [{ start: '08:00', end: '21:00' }] },
    sunday: { enabled: true, ranges: [{ start: '08:00', end: '21:00' }] },
  },
};

describe('itemDayRanges', () => {
  it('対応時間設定が OFF なら制限なし', () => {
    expect(itemDayRanges({}, MON, false)).toBeNull();
    expect(itemDayRanges({ time_window_enabled: false, time_window_mode: 'weekday' }, MON, false)).toBeNull();
    expect(itemDayRanges(null, MON, false)).toBeNull();
  });

  it('毎日同じ時間帯（今までどおり）', () => {
    const item = { time_window_enabled: true, time_window_start: '09:00', time_window_end: '15:00' };
    expect(itemDayRanges(item, MON, false)).toEqual([{ start: min(9), end: min(15) }]);
    expect(itemDayRanges(item, SUN, true)).toEqual([{ start: min(9), end: min(15) }]);
    // 終了が開始より前の設定は、今までどおり制限なし
    expect(itemDayRanges({ time_window_enabled: true, time_window_start: '18:00', time_window_end: '09:00' }, MON, false)).toBeNull();
  });

  it('曜日ごと: 土日だけ 8:00〜21:00', () => {
    expect(itemDayRanges(weekendOnly, SAT, false)).toEqual([{ start: min(8), end: min(21) }]);
    expect(itemDayRanges(weekendOnly, SUN, false)).toEqual([{ start: min(8), end: min(21) }]);
    expect(itemDayRanges(weekendOnly, MON, false)).toEqual([]);
  });

  it('曜日ごと: 1 つの曜日に時間帯を複数入れられる（読めない時間帯は捨てる）', () => {
    const item: MenuAvailabilityHost = {
      time_window_enabled: true,
      time_window_mode: 'weekday',
      time_window_days: { saturday: { enabled: true, ranges: [{ start: '08:00', end: '12:00' }, { start: '17:00', end: '21:00' }, { start: '22:00', end: '20:00' }] } },
    };
    expect(itemDayRanges(item, SAT, false)).toEqual([{ start: min(8), end: min(12) }, { start: min(17), end: min(21) }]);
  });

  it('祝日の行が無ければ、祝日もその日の曜日の設定を使う', () => {
    expect(itemDayRanges(weekendOnly, MON, true)).toEqual([]);
    expect(itemDayRanges(weekendOnly, SAT, true)).toEqual([{ start: min(8), end: min(21) }]);
  });

  it('祝日の行があれば、祝日はその設定を使う', () => {
    const withHoliday: MenuAvailabilityHost = {
      ...weekendOnly,
      time_window_days: { ...weekendOnly.time_window_days, holiday: { enabled: true, ranges: [{ start: '10:00', end: '16:00' }] } },
    };
    expect(itemDayRanges(withHoliday, MON, true)).toEqual([{ start: min(10), end: min(16) }]);
    expect(itemDayRanges(withHoliday, MON, false)).toEqual([]);
    const holidayOff: MenuAvailabilityHost = {
      ...weekendOnly,
      time_window_days: { ...weekendOnly.time_window_days, holiday: { enabled: false, ranges: [] } },
    };
    expect(itemDayRanges(holidayOff, SAT, true)).toEqual([]);
    expect(itemsUseHolidayRow([weekendOnly])).toBe(false);
    expect(itemsUseHolidayRow([weekendOnly, withHoliday])).toBe(true);
  });

  it('曜日の設定が欠けている日は、毎日同じ時間帯の設定を使う', () => {
    const item: MenuAvailabilityHost = { time_window_enabled: true, time_window_start: '09:00', time_window_end: '18:00', time_window_mode: 'weekday', time_window_days: {} };
    expect(itemDayRanges(item, MON, false)).toEqual([{ start: min(9), end: min(18) }]);
  });
});

describe('isSlotWithinItemWindows', () => {
  it('時間帯の中だけ〇（終了の時刻ちょうどは✕）', () => {
    expect(isSlotWithinItemWindows([weekendOnly], SAT, false, min(8))).toBe(true);
    expect(isSlotWithinItemWindows([weekendOnly], SAT, false, min(20, 30))).toBe(true);
    expect(isSlotWithinItemWindows([weekendOnly], SAT, false, min(21))).toBe(false);
    expect(isSlotWithinItemWindows([weekendOnly], SAT, false, min(7, 30))).toBe(false);
    expect(isSlotWithinItemWindows([weekendOnly], MON, false, min(10))).toBe(false);
  });

  it('選んでいる項目すべての時間帯に入っているときだけ〇', () => {
    const morning = { time_window_enabled: true, time_window_start: '08:00', time_window_end: '12:00' };
    expect(isSlotWithinItemWindows([weekendOnly, morning], SAT, false, min(9))).toBe(true);
    expect(isSlotWithinItemWindows([weekendOnly, morning], SAT, false, min(13))).toBe(false);
    expect(isSlotWithinItemWindows([{}, null], MON, false, min(3))).toBe(true);
    expect(isSlotWithinItemWindows([], MON, false, min(3))).toBe(true);
  });
});

describe('予約できる日の期間', () => {
  it('開始だけ / 終了だけ / 両方', () => {
    const from = { booking_period: { enabled: true, from: '2026-12-20' } };
    expect(isDateInBookingPeriod(from, '2026-12-19')).toBe(false);
    expect(isDateInBookingPeriod(from, '2026-12-20')).toBe(true);
    const until = { booking_period: { enabled: true, until: '2026-12-31' } };
    expect(isDateInBookingPeriod(until, '2026-12-31')).toBe(true);
    expect(isDateInBookingPeriod(until, '2027-01-01')).toBe(false);
    const both = { booking_period: { enabled: true, from: '2026-12-20', until: '2026-12-31' } };
    expect(isDateInBookingPeriod(both, '2026-12-25')).toBe(true);
    expect(isDateInBookingPeriod(both, '2027-01-01')).toBe(false);
  });

  it('OFF・未設定・形のおかしい日付は制限なし', () => {
    expect(isDateInBookingPeriod({}, '2026-01-01')).toBe(true);
    expect(isDateInBookingPeriod({ booking_period: { enabled: false, from: '2026-12-20' } }, '2026-01-01')).toBe(true);
    expect(isDateInBookingPeriod({ booking_period: { enabled: true, from: '12/20' } }, '2026-01-01')).toBe(true);
    expect(isDateBookableForItems([{}, { booking_period: { enabled: true, from: '2026-12-20' } }], '2026-12-01')).toBe(false);
    expect(isDateBookableForItems([], '2026-12-01')).toBe(true);
  });
});

describe('予約フォームに表示する期間', () => {
  const at = (s: string) => Date.parse(s);

  it('日時は日本時間として読む', () => {
    expect(parseJstDateTime('2026-12-20T00:00')).toBe(at('2026-12-19T15:00:00Z'));
    expect(parseJstDateTime('2026-12-20')).toBeNull();
    expect(parseJstDateTime('')).toBeNull();
  });

  it('開始より前・終了以降は表示しない', () => {
    const item = { display_period: { enabled: true, from: '2026-12-20T00:00', until: '2026-12-31T18:00' } };
    expect(isItemDisplayedNow(item, at('2026-12-19T23:59:00+09:00'))).toBe(false);
    expect(isItemDisplayedNow(item, at('2026-12-20T00:00:00+09:00'))).toBe(true);
    expect(isItemDisplayedNow(item, at('2026-12-31T17:59:00+09:00'))).toBe(true);
    expect(isItemDisplayedNow(item, at('2026-12-31T18:00:00+09:00'))).toBe(false);
  });

  it('OFF・未設定は常に表示', () => {
    expect(isItemDisplayedNow({}, 0)).toBe(true);
    expect(isItemDisplayedNow({ display_period: { enabled: false, from: '2099-01-01T00:00' } }, 0)).toBe(true);
    expect(isItemDisplayedNow(null, 0)).toBe(true);
  });

  it('期間の外にあるメニュー・オプションの ID を集める', () => {
    const future = { enabled: true, from: '2099-01-01T00:00' };
    const categories = [{
      menus: [
        { id: 'm1', display_period: future, options: [{ id: 'o1' }] },
        { id: 'm2', options: [{ id: 'o2', display_period: future }, { id: 'o3' }] },
      ],
      options: [{ id: 'co1', display_period: future }, { id: 'co2' }],
    }];
    expect(collectPeriodHiddenIds(categories, at('2026-12-01T00:00:00+09:00'))).toEqual({ menus: ['m1'], options: ['o2', 'co1'] });
    expect(collectPeriodHiddenIds(categories, at('2099-06-01T00:00:00+09:00'))).toEqual({ menus: [], options: [] });
    expect(hasDisplayPeriods(categories)).toBe(true);
    expect(hasDisplayPeriods([{ menus: [{ id: 'm1' }] }])).toBe(false);
  });
});

describe('編集画面の値', () => {
  it('未設定の項目は OFF。保存してもキーを持たない', () => {
    const value = toMenuAvailabilityValue(null);
    expect(value.timeWindowEnabled).toBe(false);
    expect(value.timeWindowMode).toBe('all');
    expect(value.holidayMode).toBe('follow');
    expect(validateMenuAvailability(value)).toBeNull();
    const saved = menuAvailabilityFieldsToSave(value);
    expect(JSON.parse(JSON.stringify(saved))).toEqual({});
  });

  it('毎日同じ時間帯の保存は今までと同じ形', () => {
    const value = { ...toMenuAvailabilityValue(null), timeWindowEnabled: true, timeWindowStart: '09:00', timeWindowEnd: '15:00' };
    expect(JSON.parse(JSON.stringify(menuAvailabilityFieldsToSave(value)))).toEqual({
      time_window_enabled: true, time_window_start: '09:00', time_window_end: '15:00',
    });
  });

  it('曜日ごとの設定は、読み込んで保存しても変わらない', () => {
    const withHoliday: MenuAvailabilityHost = {
      ...weekendOnly,
      time_window_days: { ...weekendOnly.time_window_days, holiday: { enabled: true, ranges: [{ start: '10:00', end: '16:00' }] } },
    };
    const saved = menuAvailabilityFieldsToSave(toMenuAvailabilityValue(withHoliday));
    expect(saved.time_window_mode).toBe('weekday');
    expect(saved.time_window_days?.saturday).toEqual({ enabled: true, ranges: [{ start: '08:00', end: '21:00' }] });
    expect(saved.time_window_days?.monday?.enabled).toBe(false);
    expect(saved.time_window_days?.holiday).toEqual({ enabled: true, ranges: [{ start: '10:00', end: '16:00' }] });
    // 祝日 = その日の曜日どおり のときは holiday を持たない
    expect(menuAvailabilityFieldsToSave(toMenuAvailabilityValue(weekendOnly)).time_window_days?.holiday).toBeUndefined();
    // 祝日は対応しない
    const off = menuAvailabilityFieldsToSave({ ...toMenuAvailabilityValue(weekendOnly), holidayMode: 'off' });
    expect(off.time_window_days?.holiday).toEqual({ enabled: false, ranges: [] });
  });

  it('保存できない設定を知らせる', () => {
    const base = toMenuAvailabilityValue(weekendOnly);
    expect(validateMenuAvailability(base)).toBeNull();
    const badRange = { ...base, days: { ...base.days, saturday: { enabled: true, ranges: [{ start: '21:00', end: '08:00' }] } } };
    expect(validateMenuAvailability(badRange)).toContain('土曜日');
    const allOff = { ...base, days: { ...base.days, saturday: { enabled: false, ranges: [] }, sunday: { enabled: false, ranges: [] } } };
    expect(validateMenuAvailability(allOff)).toContain('1 つ以上');
    expect(validateMenuAvailability({ ...toMenuAvailabilityValue(null), displayEnabled: true })).toContain('表示する期間');
    expect(validateMenuAvailability({ ...toMenuAvailabilityValue(null), displayEnabled: true, displayFrom: '2026-12-20T10:00', displayUntil: '2026-12-20T09:00' })).toContain('終了');
    expect(validateMenuAvailability({ ...toMenuAvailabilityValue(null), bookingEnabled: true, bookingFrom: '2026-12-20', bookingUntil: '2026-12-19' })).toContain('終了');
    expect(validateMenuAvailability({ ...toMenuAvailabilityValue(null), bookingEnabled: true, bookingFrom: '2026-12-20', bookingUntil: '2026-12-20' })).toBeNull();
  });

  it('期間の保存と説明', () => {
    const saved = menuAvailabilityFieldsToSave({
      ...toMenuAvailabilityValue(null),
      displayEnabled: true, displayFrom: '2026-12-20T09:00',
      bookingEnabled: true, bookingFrom: '2026-12-20', bookingUntil: '2026-12-31',
    });
    expect(saved.display_period).toEqual({ enabled: true, from: '2026-12-20T09:00' });
    expect(saved.booking_period).toEqual({ enabled: true, from: '2026-12-20', until: '2026-12-31' });
    expect(describeMenuAvailability(saved)).toEqual(['表示: 2026年12月20日 09:00〜', '予約日: 2026年12月20日〜2026年12月31日']);
    expect(describeMenuAvailability({})).toEqual([]);
    // 読み込み直しても同じ
    expect(JSON.parse(JSON.stringify(menuAvailabilityFieldsToSave(toMenuAvailabilityValue(saved))))).toEqual(JSON.parse(JSON.stringify(saved)));
  });
});

describe('埋め込み JS は TS 版と同じ結果を返す', () => {
  const rt = new Function(MENU_AVAILABILITY_RUNTIME_JS + '; return { maDayRanges: maDayRanges, maSlotWithin: maSlotWithin, maUsesHolidayRow: maUsesHolidayRow, maDateBookable: maDateBookable, maIsDisplayed: maIsDisplayed, maPeriodHidden: maPeriodHidden };')();

  it('バッククォート・バックスラッシュを含まない', () => {
    expect(MENU_AVAILABILITY_RUNTIME_JS.includes('`')).toBe(false);
    expect(MENU_AVAILABILITY_RUNTIME_JS.includes('\\')).toBe(false);
  });

  it('対応時間', () => {
    const items: MenuAvailabilityHost[] = [
      weekendOnly,
      { time_window_enabled: true, time_window_start: '09:00', time_window_end: '15:00' },
      { time_window_enabled: true, time_window_mode: 'weekday', time_window_days: { saturday: { enabled: true, ranges: [{ start: '08:00', end: '12:00' }, { start: '17:00', end: '21:00' }] }, holiday: { enabled: false, ranges: [] } } },
      {},
    ];
    for (const item of items) {
      for (let day = 0; day < 7; day++) {
        for (const holiday of [false, true]) {
          expect(rt.maDayRanges(item, day, holiday)).toEqual(itemDayRanges(item, day, holiday));
          for (const slot of [0, min(8), min(11, 30), min(12), min(16), min(20, 30), min(21)]) {
            expect(rt.maSlotWithin([item], day, holiday, slot)).toBe(isSlotWithinItemWindows([item], day, holiday, slot));
          }
        }
      }
    }
    expect(rt.maUsesHolidayRow(items)).toBe(itemsUseHolidayRow(items));
    expect(rt.maUsesHolidayRow([weekendOnly])).toBe(false);
  });

  it('期間', () => {
    const items: MenuAvailabilityHost[] = [
      { booking_period: { enabled: true, from: '2026-12-20', until: '2026-12-31' }, display_period: { enabled: true, from: '2026-12-20T00:00', until: '2026-12-31T18:00' } },
      { booking_period: { enabled: false, from: '2026-12-20' } },
      {},
    ];
    for (const ymd of ['2026-12-19', '2026-12-20', '2026-12-31', '2027-01-01']) {
      expect(rt.maDateBookable(items, ymd)).toBe(isDateBookableForItems(items, ymd));
    }
    for (const iso of ['2026-12-19T23:59:00+09:00', '2026-12-20T00:00:00+09:00', '2026-12-31T18:00:00+09:00']) {
      const now = Date.parse(iso);
      for (const item of items) expect(rt.maIsDisplayed(item, now)).toBe(isItemDisplayedNow(item, now));
    }
    const categories = [{ menus: [{ id: 'm1', display_period: { enabled: true, from: '2099-01-01T00:00' }, options: [{ id: 'o1', display_period: { enabled: true, until: '2000-01-01T00:00' } }] }], options: [{ id: 'co1' }] }];
    expect(rt.maPeriodHidden(categories, Date.now())).toEqual(collectPeriodHiddenIds(categories, Date.now()));
  });
});

describe('この予約フォームの営業時間設定を反映', () => {
  const base = toMenuAvailabilityValue(null);
  const hours = {
    monday: { open: '10:00', close: '19:00', closed: false },
    tuesday: { open: '10:00', close: '19:00', closed: true },
    wednesday: { open: '10:00', close: '19:00', closed: false },
    thursday: { open: '10:00', close: '19:00', closed: false },
    friday: { open: '10:00', close: '21:00', closed: false },
    saturday: { open: '09:00', close: '18:00', closed: false },
    sunday: { open: '09:00', close: '17:00', closed: false },
  };

  it('カレンダー表示モード: 曜日ごとの営業時間をそのまま入れる（定休日 = 対応しない）', () => {
    const r = applyBusinessHoursToAvailability(base, { booking_mode: 'calendar', business_hours: hours });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.value.timeWindowEnabled).toBe(true);
    expect(r.value.timeWindowMode).toBe('weekday');
    expect(r.value.days.monday).toEqual({ enabled: true, ranges: [{ start: '10:00', end: '19:00' }] });
    expect(r.value.days.tuesday.enabled).toBe(false);
    expect(r.value.days.friday.ranges).toEqual([{ start: '10:00', end: '21:00' }]);
    expect(r.value.days.sunday.ranges).toEqual([{ start: '09:00', end: '17:00' }]);
    // 「毎日同じ時間帯」に切り替えたときのための、いちばん広い範囲
    expect([r.value.timeWindowStart, r.value.timeWindowEnd]).toEqual(['09:00', '21:00']);
    expect(r.value.holidayMode).toBe('follow');
    // そのまま保存できる
    expect(validateMenuAvailability(r.value)).toBeNull();
    const saved = menuAvailabilityFieldsToSave(r.value);
    expect(saved.time_window_days?.tuesday?.enabled).toBe(false);
    expect(saved.time_window_days?.saturday).toEqual({ enabled: true, ranges: [{ start: '09:00', end: '18:00' }] });
  });

  it('祝日の営業時間が ON なら祝日の行に入れる。表示する期間・予約できる日の期間は変えない', () => {
    const value = { ...base, displayEnabled: true, displayFrom: '2026-12-20T09:00', holidayMode: 'off' as const };
    const r = applyBusinessHoursToAvailability(value, { business_hours: hours, holiday_hours: { enabled: true, open: '10:00', close: '15:00' } });
    expect(r.ok && r.value.holidayMode).toBe('custom');
    expect(r.ok && r.value.holidayRanges).toEqual([{ start: '10:00', end: '15:00' }]);
    expect(r.ok && r.value.displayFrom).toBe('2026-12-20T09:00');
    // 祝日の営業時間が OFF なら、その日の曜日の設定どおり
    const off = applyBusinessHoursToAvailability(value, { business_hours: hours, holiday_hours: { enabled: false, open: '10:00', close: '15:00' } });
    expect(off.ok && off.value.holidayMode).toBe('follow');
  });

  it('第三希望日時モード: そのモードの曜日別の受付時間（"0" = 日曜）を使う', () => {
    const r = applyBusinessHoursToAvailability(base, {
      booking_mode: 'multiple_dates',
      business_hours: hours,
      multiple_dates_settings: {
        weekday_hours: {
          '0': { open: '11:00', close: '16:00', closed: false },
          '1': { open: '12:00', close: '20:00', closed: false },
          '2': { open: '12:00', close: '20:00', closed: true },
        },
      },
    });
    expect(r.ok && r.value.days.sunday).toEqual({ enabled: true, ranges: [{ start: '11:00', end: '16:00' }] });
    expect(r.ok && r.value.days.monday.ranges).toEqual([{ start: '12:00', end: '20:00' }]);
    expect(r.ok && r.value.days.tuesday.enabled).toBe(false);
    expect(r.ok && r.value.days.saturday.enabled).toBe(false); // 設定の無い曜日
  });

  it('営業時間が無い・営業している曜日が無いときは、理由を返して何も変えない', () => {
    expect(applyBusinessHoursToAvailability(base, null).ok).toBe(false);
    expect(applyBusinessHoursToAvailability(base, { business_hours: null }).ok).toBe(false);
    const allClosed = Object.fromEntries(Object.entries(hours).map(([k, v]) => [k, { ...v, closed: true }]));
    const r = applyBusinessHoursToAvailability(base, { business_hours: allClosed });
    expect(r).toMatchObject({ ok: false });
    // 終了が開始より前の曜日は「対応しない」
    const broken = applyBusinessHoursToAvailability(base, { business_hours: { ...hours, monday: { open: '19:00', close: '10:00', closed: false } } });
    expect(broken.ok && broken.value.days.monday.enabled).toBe(false);
  });
});
