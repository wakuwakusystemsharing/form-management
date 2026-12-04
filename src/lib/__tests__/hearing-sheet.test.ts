/** ヒアリングシート（純粋ロジック）: 入力の正規化・足りない所・予約フォームの設定への変換 */
import { describe, expect, it } from 'vitest';
import {
  buildReservationConfigFromHearing,
  defaultReservationHearing,
  hearingImportTodos,
  normalizeHearingInput,
  normalizeReservationHearing,
  summarizeReservationHearing,
  validateHearingInput,
  validateReservationHearing,
} from '@/lib/hearing-sheet';
import { normalizeForm } from '@/lib/form-normalizer';
import type { FormConfig } from '@/types/form';

function filled() {
  const d = defaultReservationHearing();
  d.form_name = 'カット予約';
  d.categories = [{ name: '', menus: [{ name: 'カット', price: 4400, duration: 60, description: '', options: [{ name: 'トリートメント', price: 1100, duration: 10 }, { name: '', price: 0, duration: 0 }] }, { name: '', price: 0, duration: 60, description: '', options: [] }] }];
  d.business_hours.sunday.closed = true;
  return d;
}

function baseConfig(): FormConfig {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return (normalizeForm({ id: 'f1', store_id: 's1', config: { basic_info: { form_name: '仮', liff_id: 'liff-keep' } } } as any) as any).config as FormConfig;
}

describe('normalizeReservationHearing', () => {
  it('空の入力は既定値になる', () => {
    const d = normalizeReservationHearing(null);
    expect(d.form_type).toBe('line');
    expect(d.time_interval).toBe(30);
    expect(d.business_hours.monday).toEqual({ open: '09:00', close: '18:00', closed: false });
    expect(d.categories).toHaveLength(1);
  });

  it('おかしな値は直す', () => {
    const d = normalizeReservationHearing({ time_interval: 7, theme_color: 'red;}', advance_booking_days: 9999, business_hours: { monday: { open: '25:00', close: '20:00' } }, categories: [{ name: 'A', menus: [{ name: ' x ', price: '3000', duration: -5 }] }] });
    expect(d.time_interval).toBe(30);
    expect(d.theme_color).toBe('#13ca5e');
    expect(d.advance_booking_days).toBe(365);
    expect(d.business_hours.monday).toEqual({ open: '09:00', close: '20:00', closed: false });
    expect(d.categories[0].menus[0]).toMatchObject({ name: 'x', price: 3000, duration: 0 });
  });
});

describe('validateReservationHearing', () => {
  it('最低限の内容がそろっていれば通る', () => {
    expect(validateReservationHearing(filled())).toEqual([]);
  });

  it('フォーム名・メニューが無いと止める。「あとで確認」を付けた項目は通す', () => {
    const d = defaultReservationHearing();
    expect(validateReservationHearing(d)).toEqual(['フォーム名を入れてください', 'メニューを 1 つ以上入れてください（名前・料金・所要時間）']);
    expect(validateReservationHearing(d, ['form_name', 'menus'])).toEqual([]);
  });

  it('営業時間の終了が開始より前・全部定休日は止める', () => {
    const d = filled();
    d.business_hours.monday = { open: '18:00', close: '09:00', closed: false };
    expect(validateReservationHearing(d)[0]).toContain('月曜日');
    for (const k of Object.keys(d.business_hours) as Array<keyof typeof d.business_hours>) d.business_hours[k].closed = true;
    expect(validateReservationHearing(d)).toContain('営業している曜日を 1 つ以上選んでください');
  });

  it('スタッフの指名・クーポンを ON にしたら名前が要る', () => {
    const d = filled();
    d.staff_enabled = true;
    d.ask_coupon = true;
    expect(validateReservationHearing(d)).toEqual(['指名できるスタッフの名前を 1 人以上入れてください', 'クーポンの名前を入れてください']);
  });
});

describe('normalizeHearingInput / validateHearingInput', () => {
  it('入力中は店舗名だけ、未反映にするときは内容も確かめる', () => {
    const draft = normalizeHearingInput({ status: 'draft', store_name: 'サンプル店', data: {} });
    expect(validateHearingInput(draft)).toEqual([]);
    expect(validateHearingInput(normalizeHearingInput({ status: 'draft', data: {} }))).toEqual(['店舗名を入れてください']);
    const ready = normalizeHearingInput({ status: 'ready', store_name: 'サンプル店', data: filled() });
    expect(validateHearingInput(ready)).toEqual(['ミーティングの日を入れてください']);
    expect(validateHearingInput({ ...ready, meeting_date: '2026-12-04' })).toEqual([]);
  });

  it('「反映済み」は画面から付けられない。知らない「あとで確認」は捨てる', () => {
    const input = normalizeHearingInput({ status: 'imported', store_name: 'A', pending: ['menus', 'menus', 'zzz'], data: filled(), store_id: '../x' });
    expect(input.status).toBe('draft');
    expect(input.pending).toEqual(['menus']);
    expect(input.store_id).toBeNull();
    expect(input.title).toBe('カット予約');
  });
});

describe('buildReservationConfigFromHearing', () => {
  let n = 0;
  const idFor = (p: string) => `${p}_${++n}`;

  it('メニュー・営業時間・受付のルールを設定に入れ、LIFF ID は元のまま', () => {
    const d = filled();
    d.max_concurrent = 2;
    d.cancel_deadline_hours = 24;
    d.cancel_policy_text = '前日までにご連絡ください';
    d.ask_gender = true;
    const base = baseConfig();
    const config = buildReservationConfigFromHearing(d, base, idFor);
    expect(config.basic_info.form_name).toBe('カット予約');
    expect(config.basic_info.liff_id).toBe('liff-keep');
    const cats = config.menu_structure.categories;
    expect(cats).toHaveLength(1);
    expect(cats[0].name).toBe('メニュー');
    // 名前の無い行は入れない
    expect(cats[0].menus.map((m) => m.name)).toEqual(['カット']);
    expect(cats[0].menus[0].options?.map((o) => o.name)).toEqual(['トリートメント']);
    expect(cats[0].menus[0].id).not.toBe(cats[0].menus[0].options?.[0].id);
    expect(config.calendar_settings.business_hours.sunday.closed).toBe(true);
    expect(config.calendar_settings.max_concurrent_events).toBe(2);
    expect(config.cancel_rules).toMatchObject({ deadline_hours: 24, policy_text: '前日までにご連絡ください', show_policy_on_form: true });
    expect(config.gender_selection.enabled).toBe(true);
    // 元の設定は変えない
    expect(base.basic_info.form_name).toBe('仮');
  });

  it('スタッフの指名は名前だけ入れて OFF のまま（カレンダーを設定してから ON にする）', () => {
    const d = filled();
    d.staff_enabled = true;
    d.staff_names = ['田中', '', '佐藤'];
    const config = buildReservationConfigFromHearing(d, baseConfig(), idFor);
    expect(config.staff_selection?.enabled).toBe(false);
    expect(config.staff_selection?.staff.map((s) => s.name)).toEqual(['田中', '佐藤']);
    expect(hearingImportTodos({ data: d, pending: ['cancel'] })).toEqual([
      'LIFF ID を入れてから「更新」する',
      'スタッフごとの Google カレンダーを設定してから、スタッフ選択を ON にする（取り込みでは OFF のまま名前だけ入ります）',
      'あとで確認: キャンセルの決まり',
    ]);
  });

  it('第三希望日時のときは、曜日別の受付時間にも入れる', () => {
    const d = filled();
    d.booking_mode = 'multiple_dates';
    const config = buildReservationConfigFromHearing(d, baseConfig(), idFor);
    expect(config.calendar_settings.booking_mode).toBe('multiple_dates');
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    expect((config.calendar_settings.multiple_dates_settings as any).weekday_hours['0'].closed).toBe(true);
  });

  it('作った設定は normalizeForm を通しても、メニューが残る', () => {
    const config = buildReservationConfigFromHearing(filled(), baseConfig(), idFor);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const again = (normalizeForm({ id: 'f1', store_id: 's1', config } as any) as any).config as FormConfig;
    expect(again.menu_structure.categories[0].menus[0]).toMatchObject({ name: 'カット', price: 4400, duration: 60 });
  });
});

describe('summarizeReservationHearing', () => {
  it('確認の画面に出す内容', () => {
    const s = summarizeReservationHearing(filled());
    expect(s.find((x) => x.label === 'メニュー')?.lines).toEqual(['カット 4,400円 / 60分', '　＋ トリートメント 1,100円 / 10分']);
    expect(s.find((x) => x.label === '日時')?.lines).toContain('日: 定休日');
  });
});
