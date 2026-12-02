import { describe, expect, it } from 'vitest';
import {
  MANUAL_MAX_ADVANCE_DAYS,
  applyManualFormOverrides,
  defaultManualHoursRange,
  manualHoursRange,
  normalizeManualFormSettings,
  resolveManualFormSettings,
} from './manual-form-settings';

const baseConfig = () => ({
  manual_form_settings: {} as Record<string, unknown>,
  calendar_settings: {
    booking_mode: 'calendar',
    advance_booking_days: 30,
    min_advance_days: 2,
    min_advance_hours: 3,
    conditional_advance_rules: [{ id: 'r1', min_days: 2 }],
    holidays_as_closed: true,
    allow_exceed_business_hours: false,
    blocked_times: ['12:00'],
    blocked_time_weekdays: { '12:00': [1] },
    special_business_days: [{ date: '2026-12-29', open: '10:00', close: '15:00' }],
    business_hours: {
      monday: { open: '10:00', close: '19:30', closed: false },
      tuesday: { open: '09:30', close: '18:00', closed: false },
      wednesday: { open: '10:00', close: '19:00', closed: true },
      thursday: { open: '10:00', close: '19:00', closed: false },
      friday: { open: '10:00', close: '19:00', closed: false },
      saturday: { open: '10:00', close: '17:00', closed: false },
      sunday: { open: '06:00', close: '23:00', closed: true },
    },
    multiple_dates_settings: {
      time_interval: 30,
      date_range_days: 14,
      exclude_weekdays: [0],
      start_time: '10:00',
      end_time: '18:00',
      blocked_times: ['13:00'],
      weekday_hours: { '0': { open: '10:00', close: '18:00', closed: true } },
    },
  },
  staff_selection: {
    enabled: true,
    staff: [
      { id: 's1', name: '佐藤', schedule: { min_advance_days: 5, business_hours: { monday: { open: '12:00', close: '15:00', closed: false } }, time_interval: 20 } },
      { id: 's2', name: '鈴木' },
    ],
  },
  menu_structure: {
    categories: [{
      id: 'c1',
      menus: [{ id: 'm1', time_window_enabled: true, time_window_start: '10:00', options: [{ id: 'o1', time_window_enabled: true }] }],
      options: [{ id: 'co1', time_window_enabled: true }],
    }],
  },
});

describe('normalizeManualFormSettings', () => {
  it('設定が無ければ undefined（キーを持たない）', () => {
    expect(normalizeManualFormSettings(undefined)).toBeUndefined();
    expect(normalizeManualFormSettings({})).toBeUndefined();
    expect(normalizeManualFormSettings({ show_customer_name: 'yes', unknown: true })).toBeUndefined();
  });

  it('真偽値の項目はそのまま残す（前からあるお名前・電話番号の設定も）', () => {
    expect(normalizeManualFormSettings({
      show_customer_name: false,
      require_customer_phone: false,
      continuous_booking: false,
      ignore_booking_period: true,
      ignore_business_hours: true,
      skip_required: true,
      allow_full_slots: true,
    })).toEqual({
      show_customer_name: false,
      require_customer_phone: false,
      continuous_booking: false,
      ignore_booking_period: true,
      ignore_business_hours: true,
      skip_required: true,
      allow_full_slots: true,
    });
  });

  it('上限は 1 以上の整数だけ残す（0・負・数字以外は「制限なし」= キーなし）', () => {
    expect(normalizeManualFormSettings({ max_concurrent_reservations_per_user: 5.8 })).toEqual({ max_concurrent_reservations_per_user: 5 });
    expect(normalizeManualFormSettings({ max_concurrent_reservations_per_user: 500 })).toEqual({ max_concurrent_reservations_per_user: 99 });
    expect(normalizeManualFormSettings({ max_concurrent_reservations_per_user: 0 })).toBeUndefined();
    expect(normalizeManualFormSettings({ max_concurrent_reservations_per_user: -1 })).toBeUndefined();
    expect(normalizeManualFormSettings({ max_concurrent_reservations_per_user: '3' })).toBeUndefined();
  });

  it('時間の範囲は「HH:00」で 開始 < 終了 のときだけ残す', () => {
    expect(normalizeManualFormSettings({ hours_open: '7:00', hours_close: '24:00' })).toEqual({ hours_open: '07:00', hours_close: '24:00' });
    expect(normalizeManualFormSettings({ hours_open: '20:00', hours_close: '08:00' })).toBeUndefined();
    expect(normalizeManualFormSettings({ hours_open: '08:00' })).toBeUndefined();
    expect(normalizeManualFormSettings({ hours_open: '08:30', hours_close: '20:00' })).toBeUndefined();
    expect(normalizeManualFormSettings({ hours_open: '08:00', hours_close: '25:00' })).toBeUndefined();
  });
});

describe('resolveManualFormSettings', () => {
  it('未設定のフォームは 上限なし・続けて登録あり・それ以外は OFF', () => {
    expect(resolveManualFormSettings(undefined)).toEqual({
      maxPerUser: 0,
      continuousBooking: true,
      ignoreBookingPeriod: false,
      ignoreBusinessHours: false,
      hoursOpen: null,
      hoursClose: null,
      skipRequired: false,
      allowFullSlots: false,
    });
  });

  it('保存した値を返す', () => {
    const s = resolveManualFormSettings({ max_concurrent_reservations_per_user: 5, continuous_booking: false, allow_full_slots: true });
    expect(s.maxPerUser).toBe(5);
    expect(s.continuousBooking).toBe(false);
    expect(s.allowFullSlots).toBe(true);
  });
});

describe('選べる時間の範囲', () => {
  it('既定は営業時間のいちばん早い開始〜いちばん遅い終了（定休日は見ない・時単位に広げる）', () => {
    expect(defaultManualHoursRange(baseConfig().calendar_settings)).toEqual({ open: '09:00', close: '20:00' });
  });

  it('営業日が無ければ 09:00〜18:00', () => {
    expect(defaultManualHoursRange(undefined)).toEqual({ open: '09:00', close: '18:00' });
    expect(defaultManualHoursRange({ business_hours: { monday: { open: '10:00', close: '19:00', closed: true } } })).toEqual({ open: '09:00', close: '18:00' });
  });

  it('設定した範囲があればそれを使う', () => {
    const config = baseConfig();
    config.manual_form_settings = { hours_open: '07:00', hours_close: '23:00' };
    expect(manualHoursRange(config as never)).toEqual({ open: '07:00', close: '23:00' });
  });
});

describe('applyManualFormOverrides', () => {
  it('どちらも OFF なら何も変えない', () => {
    const config = baseConfig();
    config.manual_form_settings = { skip_required: true, allow_full_slots: true };
    const before = JSON.stringify(config);
    applyManualFormOverrides(config as never);
    expect(JSON.stringify(config)).toBe(before);
  });

  it('受付期間の制限を外す: 当日の直前から 365 日先まで。営業時間はそのまま', () => {
    const config = baseConfig();
    config.manual_form_settings = { ignore_booking_period: true };
    applyManualFormOverrides(config as never);
    const cs = config.calendar_settings;
    expect(cs.min_advance_days).toBe(0);
    expect(cs.min_advance_hours).toBe(0);
    expect(cs.conditional_advance_rules).toEqual([]);
    expect(cs.advance_booking_days).toBe(MANUAL_MAX_ADVANCE_DAYS);
    expect(cs.multiple_dates_settings.date_range_days).toBe(MANUAL_MAX_ADVANCE_DAYS);
    // 営業時間・祝日・✕にする時間帯は変えない
    expect(cs.business_hours.wednesday.closed).toBe(true);
    expect(cs.holidays_as_closed).toBe(true);
    expect(cs.blocked_times).toEqual(['12:00']);
    // スタッフごとの受付期間の上書きも外す（営業時間の上書きは残す）
    const schedule = config.staff_selection.staff[0].schedule as Record<string, unknown>;
    expect(schedule.min_advance_days).toBeUndefined();
    expect(schedule.business_hours).toBeDefined();
    expect(schedule.time_interval).toBe(20);
  });

  it('営業時間外・定休日も選べる: 全曜日を同じ範囲で開け、祝日・✕にする時間帯・対応時間設定を外す', () => {
    const config = baseConfig();
    config.manual_form_settings = { ignore_business_hours: true, hours_open: '08:00', hours_close: '22:00' };
    applyManualFormOverrides(config as never);
    const cs = config.calendar_settings;
    for (const day of ['monday', 'wednesday', 'sunday'] as const) {
      expect(cs.business_hours[day]).toEqual({ open: '08:00', close: '22:00', closed: false });
    }
    expect(cs.holidays_as_closed).toBe(false);
    expect(cs.allow_exceed_business_hours).toBe(true);
    expect(cs.blocked_times).toEqual([]);
    expect(cs.special_business_days).toEqual([]);
    // 受付期間はそのまま
    expect(cs.min_advance_days).toBe(2);
    expect(cs.advance_booking_days).toBe(30);
    // 第三希望日時モード
    const md = cs.multiple_dates_settings as Record<string, unknown>;
    expect((md.weekday_hours as Record<string, unknown>)['0']).toEqual({ open: '08:00', close: '22:00', closed: false });
    expect(md.exclude_weekdays).toEqual([]);
    expect(md.blocked_times).toEqual([]);
    // スタッフごとの営業時間の上書きを外す（受付期間の上書き・時間間隔は残す）
    const schedule = config.staff_selection.staff[0].schedule as Record<string, unknown>;
    expect(schedule.business_hours).toBeUndefined();
    expect(schedule.min_advance_days).toBe(5);
    expect(schedule.time_interval).toBe(20);
    // メニュー / オプションの対応時間設定
    const category = config.menu_structure.categories[0];
    expect(category.menus[0].time_window_enabled).toBe(false);
    expect(category.menus[0].options[0].time_window_enabled).toBe(false);
    expect(category.options[0].time_window_enabled).toBe(false);
  });

  it('範囲の指定が無ければ、営業時間のいちばん広い範囲を全曜日に使う', () => {
    const config = baseConfig();
    config.manual_form_settings = { ignore_business_hours: true };
    applyManualFormOverrides(config as never);
    expect(config.calendar_settings.business_hours.sunday).toEqual({ open: '09:00', close: '20:00', closed: false });
  });
});
