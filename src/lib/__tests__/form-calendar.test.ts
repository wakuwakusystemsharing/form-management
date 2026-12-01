/**
 * 予約フォームごとの「連携するマイカレンダー」: 設定の正規化・どのカレンダーに作るか / どのカレンダーで空きを見るか
 */
import { describe, expect, it } from 'vitest';
import {
  collectFormCalendarIds,
  countFormsWithOwnCalendar,
  describeFormCalendarStatus,
  evaluateFormCalendarStatus,
  formAvailabilityCalendarIds,
  formEventCalendarId,
  recordedEventCalendarId,
  reservationEventCalendarId,
  resolveFormCalendar,
  sanitizeFormCalendar,
  stripServerOnlyCustomerInfo,
} from '@/lib/form-calendar';
import { normalizeForm } from '@/lib/form-normalizer';
import { buildSyncedConfig } from '@/lib/form-sync';
import type { FormConfig } from '@/types/form';

const oauth = { google_calendar_id: 'store@example.com', google_calendar_source: 'store_oauth' };
const system = { google_calendar_id: 'sa-cal@group.calendar.google.com', google_calendar_source: 'system' };
const cfg = (form_calendar: unknown, booking_mode = 'calendar') => ({ basic_info: { form_calendar }, calendar_settings: { booking_mode } });
const on = { enabled: true, calendar_id: 'room-a@group.calendar.google.com' };

describe('設定の正規化', () => {
  it('OFF で ID も無いときはキーを持たない', () => {
    expect(sanitizeFormCalendar(undefined)).toBeUndefined();
    expect(sanitizeFormCalendar({ enabled: false })).toBeUndefined();
    expect(sanitizeFormCalendar('x')).toBeUndefined();
  });

  it('ON / ID / 名前 / 店舗のカレンダーも見る を残す。OFF にしても選んだ ID は覚えておく', () => {
    expect(sanitizeFormCalendar({ enabled: true, calendar_id: ' a@x ', calendar_name: ' 個室A ', include_store_calendar: true, other: 1 })).toEqual({
      enabled: true,
      calendar_id: 'a@x',
      calendar_name: '個室A',
      include_store_calendar: true,
    });
    expect(sanitizeFormCalendar({ enabled: false, calendar_id: 'a@x' })).toEqual({ enabled: false, calendar_id: 'a@x' });
  });

  it('normalizeForm が basic_info.form_calendar を残す（未設定のフォームはキーを持たない）', () => {
    const base = { id: 'f1', store_id: 's1', config: { basic_info: { form_name: 'A' } } };
    expect('form_calendar' in normalizeForm(base).config.basic_info).toBe(false);
    const withCal = normalizeForm({ ...base, config: { basic_info: { form_name: 'A', form_calendar: { ...on, include_store_calendar: true } } } });
    expect(withCal.config.basic_info.form_calendar).toEqual({ ...on, include_store_calendar: true });
  });
});

describe('どのカレンダーを使うか', () => {
  it('未設定・OFF・ID なしは店舗のカレンダー', () => {
    for (const fc of [undefined, { enabled: false, calendar_id: 'a@x' }, { enabled: true, calendar_id: '' }]) {
      expect(resolveFormCalendar(cfg(fc), oauth)).toBeNull();
      expect(formEventCalendarId(cfg(fc), oauth)).toBe('store@example.com');
      expect(formAvailabilityCalendarIds(cfg(fc), oauth)).toEqual(['store@example.com']);
    }
  });

  it('ON: 予定はフォームのカレンダーに作り、空きもそのカレンダーだけで見る', () => {
    expect(formEventCalendarId(cfg(on), oauth)).toBe(on.calendar_id);
    expect(formAvailabilityCalendarIds(cfg(on), oauth)).toEqual([on.calendar_id]);
  });

  it('「店舗のカレンダーの予定も見る」: 両方のカレンダーで空きを見る（同じカレンダーなら 1 つ）', () => {
    expect(formAvailabilityCalendarIds(cfg({ ...on, include_store_calendar: true }), oauth)).toEqual([on.calendar_id, 'store@example.com']);
    expect(formAvailabilityCalendarIds(cfg({ enabled: true, calendar_id: 'store@example.com', include_store_calendar: true }), oauth)).toEqual(['store@example.com']);
  });

  it('店舗が自分の Google アカウントを連携していない店舗では使わない', () => {
    expect(resolveFormCalendar(cfg(on), system)).toBeNull();
    expect(formEventCalendarId(cfg(on), system)).toBe(system.google_calendar_id);
    expect(formAvailabilityCalendarIds(cfg(on), null)).toEqual([]);
  });

  it('宿泊モードでは使わない', () => {
    expect(formEventCalendarId(cfg(on, 'stay'), oauth)).toBe('store@example.com');
  });

  it('店舗のカレンダーが未設定でも、フォームのカレンダーは使える', () => {
    const noStoreCal = { google_calendar_id: null, google_calendar_source: 'store_oauth' };
    expect(formEventCalendarId(cfg(on), noStoreCal)).toBe(on.calendar_id);
    expect(formAvailabilityCalendarIds(cfg({ ...on, include_store_calendar: true }), noStoreCal)).toEqual([on.calendar_id]);
  });
});

describe('予約の予定が入っているカレンダー', () => {
  it('スタッフのカレンダー → 予約に記録したカレンダー → 店舗のカレンダー', () => {
    expect(reservationEventCalendarId({ staff_calendar_id: 'staff@x', customer_info: { event_calendar_id: 'a@x' } }, 'store@x')).toBe('staff@x');
    expect(reservationEventCalendarId({ customer_info: { event_calendar_id: 'a@x' } }, 'store@x')).toBe('a@x');
    expect(reservationEventCalendarId({ customer_info: {} }, 'store@x')).toBe('store@x');
    expect(reservationEventCalendarId({ customer_info: null }, null)).toBeNull();
    expect(recordedEventCalendarId({ customer_info: { event_calendar_id: 5 } })).toBeNull();
  });

  it('お客様のフォームから届いた event_calendar_id は取り除く', () => {
    expect(stripServerOnlyCustomerInfo({ total_price: 100, event_calendar_id: 'evil@x' })).toEqual({ total_price: 100 });
    const same = { total_price: 100 };
    expect(stripServerOnlyCustomerInfo(same)).toBe(same);
  });
});

describe('更新して他のフォームにも反映', () => {
  it('基本情報を反映しても、連携するマイカレンダーは反映先のまま', () => {
    const source = normalizeForm({ id: 'a', store_id: 's', config: { basic_info: { form_name: 'A', form_calendar: on } } }).config as FormConfig;
    const targetCal = { enabled: true, calendar_id: 'room-b@group.calendar.google.com' };
    const target = normalizeForm({ id: 'b', store_id: 's', config: { basic_info: { form_name: 'B', form_calendar: targetCal } } }).config as FormConfig;
    const plain = normalizeForm({ id: 'c', store_id: 's', config: { basic_info: { form_name: 'C' } } }).config as FormConfig;
    expect(buildSyncedConfig(source, target, ['basic_display']).basic_info.form_calendar).toEqual(targetCal);
    expect(buildSyncedConfig(source, plain, ['basic_display']).basic_info.form_calendar).toBeUndefined();
  });
});

describe('お客様のフォーム', () => {
  it('空き状況の取得に、スタッフ選択を使っていなくても form_id を付ける', async () => {
    const { StaticReservationGenerator } = await import('@/lib/static-generator-reservation');
    const form = normalizeForm({ id: 'form12345678', store_id: 'st0001', config: { basic_info: { form_name: 'A', form_calendar: on } } });
    const html = new StaticReservationGenerator().generateHTML(form.config, form.id, form.store_id);
    expect(html).toContain('(FORM_ID ? `&form_id=${encodeURIComponent(FORM_ID)}` : \'\')');
    expect(html).toContain('(staffParam ? `&staff_id=${encodeURIComponent(staffParam)}` : \'\')');
    // カレンダーの ID はお客様のフォームに埋め込まない
    expect(html).not.toContain(on.calendar_id);
  });
});

describe('連携の状態（フォーム一覧の表示）', () => {
  it('ON にしていないフォーム・宿泊モードのフォームは何も出さない', () => {
    expect(evaluateFormCalendarStatus(cfg(undefined), oauth, [])).toBeNull();
    expect(evaluateFormCalendarStatus(cfg({ enabled: false, calendar_id: 'a@x' }), oauth, ['a@x'])).toBeNull();
    expect(evaluateFormCalendarStatus(cfg(on, 'stay'), oauth, [on.calendar_id])).toBeNull();
  });

  it('連携中のアカウントにあれば ok、無ければ missing、確認できなければ unknown', () => {
    const named = { ...on, calendar_name: '個室A' };
    expect(evaluateFormCalendarStatus(cfg(named), oauth, [on.calendar_id, 'x'])).toEqual({ status: 'ok', name: '個室A' });
    expect(evaluateFormCalendarStatus(cfg(named), oauth, ['x'])).toEqual({ status: 'missing', name: '個室A' });
    expect(evaluateFormCalendarStatus(cfg(named), oauth, null)).toEqual({ status: 'unknown', name: '個室A' });
  });

  it('カレンダーを選んでいない / 店舗が Google アカウントを連携していない', () => {
    expect(evaluateFormCalendarStatus(cfg({ enabled: true, calendar_id: '' }), oauth, [])?.status).toBe('not_selected');
    expect(evaluateFormCalendarStatus(cfg(on), system, [on.calendar_id])?.status).toBe('store_not_connected');
    expect(evaluateFormCalendarStatus(cfg(on), null, null)?.status).toBe('store_not_connected');
  });

  it('文言: 使えるときは灰色で名前、困るときは赤で理由', () => {
    expect(describeFormCalendarStatus({ status: 'ok', name: '個室A' })).toEqual({ tone: 'info', text: '連携: 個室A' });
    expect(describeFormCalendarStatus({ status: 'ok', name: '' }).text).toBe('連携: マイカレンダー');
    const missing = describeFormCalendarStatus({ status: 'missing', name: '個室A' });
    expect(missing.tone).toBe('warn');
    expect(missing.text).toContain('見つかりません');
    expect(missing.detail).toContain('予約を受け付けられません');
    expect(describeFormCalendarStatus({ status: 'not_selected', name: '' }).tone).toBe('warn');
    expect(describeFormCalendarStatus({ status: 'store_not_connected', name: '' }).tone).toBe('warn');
    expect(describeFormCalendarStatus({ status: 'unknown', name: '個室A' }).tone).toBe('info');
  });

  it('マイカレンダーを設定しているフォームの数', () => {
    expect(countFormsWithOwnCalendar([cfg(on), cfg(undefined), cfg({ enabled: false, calendar_id: 'a@x' }), cfg({ enabled: true, calendar_id: '' }), cfg(on, 'stay'), null])).toBe(1);
  });
});

describe('カレンダータブで読むマイカレンダー', () => {
  it('同じものは 1 回・店舗のカレンダーと同じものは除く', () => {
    const b = { enabled: true, calendar_id: 'room-b@group.calendar.google.com' };
    const same = { enabled: true, calendar_id: 'store@example.com' };
    expect(collectFormCalendarIds([cfg(on), cfg(b), cfg(on), cfg(same), cfg(undefined)], oauth)).toEqual([on.calendar_id, b.calendar_id]);
  });

  it('Google アカウントを連携していない店舗では読まない。上限は 10 個', () => {
    expect(collectFormCalendarIds([cfg(on)], system)).toEqual([]);
    const many = Array.from({ length: 15 }, (_, i) => cfg({ enabled: true, calendar_id: 'c' + i + '@x' }));
    expect(collectFormCalendarIds(many, oauth)).toHaveLength(10);
  });
});
