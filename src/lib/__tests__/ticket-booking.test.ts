import { describe, expect, it } from 'vitest';
import {
  findTicketMenu,
  isTicketBookingActive,
  isTicketEligibleForMenus,
  normalizeTicketMenuNames,
  readReservationTicketUse,
  reservationTicketSalesExclude,
  sanitizeTicketBooking,
  stripTicketUse,
  ticketBookingBlocker,
  ticketSalesExclude,
  ticketUseRowText,
  toBookingTicket,
} from '../ticket-booking';
import type { CustomerTicket } from '../customer-tickets';
import { reservationAmount } from '../reservation-analytics';
import { calculateTotalAmount } from '../customer-utils';
import { normalizeForm } from '../form-normalizer';
import { buildAdminReservationRows } from '../reservation-detail-items';

const TODAY = '2026-12-07';
const ticket = (over: Partial<CustomerTicket> = {}): CustomerTicket => ({
  id: 't1', store_id: 's1', customer_id: 'c1', plan_id: 'p1', name: 'カット 5 回券', kind: 'count', total_count: 5, used_count: 3, price: 20000,
  purchased_on: '2026-10-01', expires_on: '2026-12-20', note: '店頭で現金', status: 'active', closed_reason: '', closed_at: null, created_at: '', updated_at: '',
  ...over,
});
const CUT = { menu_name: 'カット', price: 5000 };
const COLOR = { menu_name: 'カラー', submenu_name: 'リタッチ', price: 7000 };
const ANY = { menu_names: [], count_sales: true };

describe('フォームの設定', () => {
  it('既定は OFF。LINE フォーム × カレンダー表示モードで ON のときだけ使える', () => {
    const on = { ticket_booking: { enabled: true } };
    expect(isTicketBookingActive({ form_type: 'line', calendar_settings: { booking_mode: 'calendar', ...on } })).toBe(true);
    expect(isTicketBookingActive({ form_type: 'line', calendar_settings: { ...on } })).toBe(true);
    expect(isTicketBookingActive({ form_type: 'line', calendar_settings: { booking_mode: 'calendar' } })).toBe(false);
    expect(isTicketBookingActive({ form_type: 'web', calendar_settings: { booking_mode: 'calendar', ...on } })).toBe(false);
    expect(isTicketBookingActive({ form_type: 'line', calendar_settings: { booking_mode: 'multiple_dates', ...on } })).toBe(false);
    expect(isTicketBookingActive({ form_type: 'line', calendar_settings: { booking_mode: 'stay', ...on } })).toBe(false);
    expect(isTicketBookingActive(null)).toBe(false);
  });

  it('保存する形: OFF はキーを持たない（normalizeForm も同じ）', () => {
    expect(sanitizeTicketBooking({ enabled: true })).toEqual({ enabled: true });
    expect(sanitizeTicketBooking({ enabled: false })).toBeUndefined();
    expect(sanitizeTicketBooking('yes')).toBeUndefined();
    const base = { id: 'f1', store_id: 's1', config: { basic_info: { form_name: 'a' }, calendar_settings: { ticket_booking: { enabled: true, x: 1 } } } };
    expect((normalizeForm(base as never).config.calendar_settings as { ticket_booking?: unknown }).ticket_booking).toEqual({ enabled: true });
    const off = { ...base, config: { ...base.config, calendar_settings: {} } };
    expect('ticket_booking' in (normalizeForm(off as never).config.calendar_settings as object)).toBe(false);
  });
});

describe('使えるメニュー', () => {
  it('名前をそろえる（空・重複を除く）', () => {
    expect(normalizeTicketMenuNames([' カット ', 'カット', '', 3, 'カラー > リタッチ'])).toEqual(['カット', 'カラー > リタッチ']);
    expect(normalizeTicketMenuNames('カット')).toEqual([]);
  });

  it('未設定はどのメニューにも使える。設定があれば「メニュー」か「メニュー > サブメニュー」が合うときだけ', () => {
    expect(isTicketEligibleForMenus([], [CUT])).toBe(true);
    expect(isTicketEligibleForMenus([], [])).toBe(true);
    expect(isTicketEligibleForMenus(['カット'], [COLOR, CUT])).toBe(true);
    expect(isTicketEligibleForMenus(['カット'], [COLOR])).toBe(false);
    expect(isTicketEligibleForMenus(['カラー > リタッチ'], [COLOR])).toBe(true);
    expect(isTicketEligibleForMenus(['カラー'], [COLOR])).toBe(true);
    expect(isTicketEligibleForMenus(['カラー > 全体'], [COLOR])).toBe(false);
    expect(findTicketMenu(['カット'], [COLOR, CUT])).toBe(CUT);
    expect(findTicketMenu([], [COLOR, CUT])).toBe(COLOR);
  });
});

describe('その予約に使えるか', () => {
  const args = { today: TODAY, reservationDate: '2026-12-15', selectedMenus: [CUT] };
  it('使える券・期限内の日・使えるメニューなら使える', () => {
    expect(ticketBookingBlocker(ticket(), ANY, args)).toBeNull();
    expect(ticketBookingBlocker(ticket(), ANY, { ...args, reservationDate: '2026-12-20' })).toBeNull();
    expect(ticketBookingBlocker(ticket({ expires_on: null }), ANY, { ...args, reservationDate: '2027-06-01' })).toBeNull();
  });

  it('使い切り・期限切れ・終了・期限より後の日・使えないメニューは使えない', () => {
    expect(ticketBookingBlocker(ticket({ used_count: 5 }), ANY, args)).toContain('使い切');
    expect(ticketBookingBlocker(ticket({ expires_on: '2026-12-01' }), ANY, args)).toContain('期限');
    expect(ticketBookingBlocker(ticket({ status: 'closed' }), ANY, args)).toContain('終了');
    expect(ticketBookingBlocker(ticket(), ANY, { ...args, reservationDate: '2026-12-21' })).toContain('期限');
    expect(ticketBookingBlocker(ticket(), { menu_names: ['カラー'], count_sales: true }, args)).toContain('メニュー');
  });
});

describe('売上', () => {
  it('売上に入れる種類は引かない。入れない種類は、当てたメニュー 1 つの料金を引く', () => {
    expect(ticketSalesExclude({ menu_names: [], count_sales: true }, [CUT, COLOR])).toBe(0);
    expect(ticketSalesExclude({ menu_names: [], count_sales: false }, [CUT, COLOR])).toBe(5000);
    expect(ticketSalesExclude({ menu_names: ['カラー'], count_sales: false }, [CUT, COLOR])).toBe(7000);
    expect(ticketSalesExclude({ menu_names: [], count_sales: false }, [])).toBe(0);
  });

  it('予約の売上・来店履歴の金額から引く（減らした予約だけ。オプション・指名料は引かない。0 より小さくならない）', () => {
    const use = (status: string, sales_exclude: number) => ({ ticket_use: { ticket_id: 't1', name: 'カット 5 回券', status, sales_exclude }, nomination_fee: 500 });
    const r = (info: unknown) => ({ status: 'confirmed', selected_menus: [CUT], selected_options: [{ price: 1000 }], customer_info: info });
    expect(reservationAmount(r({ nomination_fee: 500 }) as never)).toBe(6500);
    expect(reservationAmount(r(use('used', 5000)) as never)).toBe(1500);
    expect(reservationAmount(r(use('used', 0)) as never)).toBe(6500);
    expect(reservationAmount(r(use('returned', 5000)) as never)).toBe(6500);
    expect(reservationAmount(r(use('failed', 5000)) as never)).toBe(6500);
    expect(reservationAmount(r(use('used', 999999)) as never)).toBe(0);
    expect(calculateTotalAmount([CUT], [{ price: 1000 }], use('used', 5000))).toBe(1500);
    expect(calculateTotalAmount([CUT], [{ price: 1000 }], { nomination_fee: 500 })).toBe(6500);
    expect(reservationTicketSalesExclude(null)).toBe(0);
  });
});

describe('予約に残す記録', () => {
  it('読み取り: 形のおかしいものは無いものとして扱う', () => {
    expect(readReservationTicketUse({ ticket_use: { ticket_id: 't1', name: 'x', status: 'used', sales_exclude: 300 } })).toEqual({ ticket_id: 't1', name: 'x', status: 'used', sales_exclude: 300 });
    expect(readReservationTicketUse({ ticket_use: { name: 'x' } })).toBeNull();
    expect(readReservationTicketUse({ ticket_use: 'yes' })).toBeNull();
    expect(readReservationTicketUse(null)).toBeNull();
    expect(readReservationTicketUse({ ticket_use: { ticket_id: 't1', sales_exclude: -5 } })?.sales_exclude).toBe(0);
  });

  it('フォームから届いた記録は捨てる', () => {
    expect(stripTicketUse({ a: 1, ticket_use: { ticket_id: 'x' } })).toEqual({ a: 1 });
    const same = { a: 1 };
    expect(stripTicketUse(same)).toBe(same);
  });

  it('管理画面の予約詳細に「回数券」の行が出る', () => {
    expect(ticketUseRowText({ ticket_id: 't1', name: 'カット 5 回券', status: 'used', sales_exclude: 0 })).toBe('カット 5 回券を 1 回使用');
    expect(ticketUseRowText({ ticket_id: 't1', name: 'カット 5 回券', status: 'used', sales_exclude: 5000 })).toContain('¥5,000 は売上に入れません');
    expect(ticketUseRowText({ ticket_id: 't1', name: 'カット 5 回券', status: 'failed', sales_exclude: 0 })).toContain('減らせませんでした');
    expect(ticketUseRowText({ ticket_id: 't1', name: 'カット 5 回券', status: 'returned', sales_exclude: 0 })).toContain('戻しました');
    const rows = buildAdminReservationRows({} as never, { customer_name: 'a', customer_phone: '1', reservation_date: '2026-12-15', reservation_time: '10:00', selected_menus: [CUT], customer_info: { ticket_use: { ticket_id: 't1', name: 'カット 5 回券', status: 'used', sales_exclude: 0 } } } as never);
    expect(rows.find((x) => x.label === '回数券')?.value).toBe('カット 5 回券を 1 回使用');
    const none = buildAdminReservationRows({} as never, { customer_name: 'a', customer_phone: '1', reservation_date: '2026-12-15', reservation_time: '10:00', selected_menus: [CUT], customer_info: {} } as never);
    expect(none.find((x) => x.label === '回数券')).toBeUndefined();
  });
});

describe('予約フォームに出す券', () => {
  it('名前・残り・期限・使えるメニューだけ（金額・店舗のメモ・顧客の ID は入れない）', () => {
    const b = toBookingTicket(ticket(), { menu_names: ['カット'], count_sales: false });
    expect(b).toEqual({ id: 't1', name: 'カット 5 回券', remain: '残り 2 回', expires_on: '2026-12-20', menu_names: ['カット'] });
    expect(toBookingTicket(ticket({ kind: 'period', total_count: null }), ANY).remain).toBe('通い放題');
    expect(JSON.stringify(b)).not.toContain('20000');
    expect(JSON.stringify(b)).not.toContain('店頭で現金');
    expect(JSON.stringify(b)).not.toContain('c1');
  });
});
