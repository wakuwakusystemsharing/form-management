/**
 * 予約のお知らせ（スタッフへ）の純粋ロジックと、ホーム画面に追加する設定
 */
import { describe, expect, it } from 'vitest';
import {
  RESERVATION_NOTIFY_DEFAULTS,
  buildCalendarAdminUrl,
  buildReservationNotifyEmail,
  buildReservationNotifyLineText,
  formatNotifyDateTime,
  isReservationNotifyQuietTime,
  normalizeReservationNotifySettings,
  notifyMenuText,
  shouldNotifyReservation,
} from '@/lib/reservation-notify';
import { normalizeDigestSettings, validateDigestSettings } from '@/lib/store-digest';
import { buildStoreAppManifest, storeAppShortName } from '@/lib/store-app-manifest';

describe('設定', () => {
  it('未設定は OFF。項目は、未設定なら ON', () => {
    expect(normalizeReservationNotifySettings(undefined)).toEqual(RESERVATION_NOTIFY_DEFAULTS);
    expect(normalizeReservationNotifySettings({ enabled: true, cancelled: false })).toEqual({ enabled: true, created: true, cancelled: false, changed: true, quiet: { enabled: false, start: 22, end: 8 } });
  });

  it('夜間は LINE で知らせない: 既定は OFF。日付をまたぐ時間帯も判定する（日本時間）', () => {
    const at = (jstHour: number) => new Date(Date.UTC(2026, 11, 10, jstHour - 9, 30));
    expect(isReservationNotifyQuietTime(RESERVATION_NOTIFY_DEFAULTS, at(23))).toBe(false);
    const night = normalizeReservationNotifySettings({ enabled: true, quiet: { enabled: true } });
    expect(night.quiet).toEqual({ enabled: true, start: 22, end: 8 });
    expect(isReservationNotifyQuietTime(night, at(23))).toBe(true);
    expect(isReservationNotifyQuietTime(night, at(7))).toBe(true);
    expect(isReservationNotifyQuietTime(night, at(8))).toBe(false);
    expect(isReservationNotifyQuietTime(night, at(21))).toBe(false);
    const day = normalizeReservationNotifySettings({ quiet: { enabled: true, start: 12, end: 14 } });
    expect(isReservationNotifyQuietTime(day, at(13))).toBe(true);
    expect(isReservationNotifyQuietTime(day, at(14))).toBe(false);
    // おかしな値は既定の時刻にする
    expect(normalizeReservationNotifySettings({ quiet: { enabled: true, start: 99, end: 'x' } }).quiet).toEqual({ enabled: true, start: 22, end: 8 });
  });

  it('全体が ON で、その項目が ON のときだけ知らせる', () => {
    expect(shouldNotifyReservation(RESERVATION_NOTIFY_DEFAULTS, 'created')).toBe(false);
    const s = normalizeReservationNotifySettings({ enabled: true, changed: false });
    expect(shouldNotifyReservation(s, 'created')).toBe(true);
    expect(shouldNotifyReservation(s, 'changed')).toBe(false);
    expect(shouldNotifyReservation(null, 'created')).toBe(false);
  });

  it('まとめ・レポートの設定に入る。前からある設定（reservation なし）は OFF のまま', () => {
    const old = normalizeDigestSettings({ morning: { enabled: true, time: '09:00' }, channels: { email: true }, emails: ['a@example.com'] });
    expect(old.reservation.enabled).toBe(false);
    expect(old.morning).toEqual({ enabled: true, time: '09:00' });
  });

  it('ON にするには送り先が要る', () => {
    expect(validateDigestSettings({ reservation: { enabled: true } }).ok).toBe(false);
    expect(validateDigestSettings({ reservation: { enabled: true }, channels: { line: true } }).ok).toBe(true);
  });
});

describe('お知らせの文', () => {
  const reservation = {
    customer_name: '山田 花子',
    customer_phone: '090-1111-2222',
    reservation_date: '2026-12-10',
    reservation_time: '14:00:00',
    staff_name: '佐藤',
    selected_menus: [{ menu_name: 'カット' }, { menu_name: 'カラー', submenu_name: 'リタッチ' }],
    message: '髪が傷んでいるので相談したいです',
    customer_info: { allergies: 'ジアミン' },
  };
  const base = { storeName: 'A店', url: 'https://app.example.com/st0001/admin?tab=calendar' };

  it('日時は 月/日（曜日）時刻', () => {
    expect(formatNotifyDateTime('2026-12-10', '14:00:00')).toBe('12/10（木）14:00');
    expect(formatNotifyDateTime('2026-12-10', null)).toBe('12/10（木）');
    expect(formatNotifyDateTime(null, '14:00')).toBe('日時未定');
  });

  it('メニューは選んだものをつなぐ。無ければ menu_name', () => {
    expect(notifyMenuText(reservation)).toBe('カット、カラー > リタッチ');
    expect(notifyMenuText({ menu_name: 'パーマ', submenu_name: 'ロング' })).toBe('パーマ > ロング');
    expect(notifyMenuText({ menu_name: '未選択' })).toBe('');
  });

  it('新しい予約: お名前・日時・メニュー・担当と、カレンダーの URL', () => {
    const text = buildReservationNotifyLineText({ ...base, kind: 'created', reservation });
    expect(text).toContain('【新しい予約が入りました】');
    expect(text).toContain('お名前: 山田 花子 様');
    expect(text).toContain('日時: 12/10（木）14:00');
    expect(text).toContain('メニュー: カット、カラー > リタッチ');
    expect(text).toContain('担当: 佐藤');
    expect(text).toContain(base.url);
  });

  it('電話番号・メッセージの本文・アレルギーは載せない', () => {
    for (const kind of ['created', 'cancelled', 'changed'] as const) {
      const line = buildReservationNotifyLineText({ ...base, kind, reservation, before: reservation });
      const mail = buildReservationNotifyEmail({ ...base, kind, reservation, before: reservation });
      for (const s of [line, mail.subject, mail.body]) {
        expect(s).not.toContain('090');
        expect(s).not.toContain('傷んで');
        expect(s).not.toContain('ジアミン');
      }
    }
  });

  it('変更: 前と後の日時・メニューを出す', () => {
    const before = { ...reservation, reservation_date: '2026-12-09', reservation_time: '10:00', selected_menus: [{ menu_name: 'カット' }] };
    const text = buildReservationNotifyLineText({ ...base, kind: 'changed', reservation, before });
    expect(text).toContain('【予約が変更されました】');
    expect(text).toContain('日時: 12/9（水）10:00 → 12/10（木）14:00');
    expect(text).toContain('メニュー: カット → カット、カラー > リタッチ');
  });

  it('宿泊はチェックアウトの日まで出す', () => {
    const text = buildReservationNotifyLineText({ ...base, kind: 'cancelled', reservation: { customer_name: '田中', reservation_date: '2026-12-10', reservation_time: '15:00', checkout_date: '2026-12-12' } });
    expect(text).toContain('日時: 12/10（木）15:00 〜 12/12（土）');
  });

  it('メールの件名にお名前と日時', () => {
    const mail = buildReservationNotifyEmail({ ...base, kind: 'cancelled', reservation });
    expect(mail.subject).toBe('【予約がキャンセルされました】山田 花子 様｜12/10（木）14:00');
    expect(mail.body).toContain('A店');
  });

  it('管理画面のカレンダーの URL', () => {
    expect(buildCalendarAdminUrl('https://app.example.com/', 'st0001')).toBe('https://app.example.com/st0001/admin?tab=calendar');
  });
});

describe('ホーム画面に追加する設定', () => {
  it('その店舗の管理画面が開く', () => {
    const m = buildStoreAppManifest('abc123', 'ヘアサロン サンプル');
    expect(m.start_url).toBe('/abc123/admin');
    expect(m.scope).toBe('/abc123/');
    expect(m.display).toBe('standalone');
    expect(m.name).toBe('ヘアサロン サンプル 予約管理');
    expect(m.icons.some((i) => i.sizes === '512x512')).toBe(true);
  });

  it('店舗名が無い・長いとき', () => {
    expect(buildStoreAppManifest('abc123', null).name).toBe('予約管理');
    expect(storeAppShortName('とても長い名前のヘアサロン 渋谷店')).toHaveLength(12);
  });
});
