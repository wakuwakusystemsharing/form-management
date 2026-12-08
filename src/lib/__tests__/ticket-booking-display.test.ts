/**
 * 回数券を使う予約の表示（フォームの金額・LINE メッセージ・カレンダーの帯・朝のまとめ）
 */
import { describe, expect, it } from 'vitest';
import { JSDOM } from 'jsdom';
import { StaticReservationGenerator } from '../static-generator-reservation';
import { normalizeForm } from '../form-normalizer';
import { TICKET_BOOKING_RUNTIME_JS, renderTicketBookingFieldHtml } from '../ticket-booking-runtime-js';
import { PRICE_RANGE_RUNTIME_JS } from '../price-range';
import { isTicketReservation, ticketCover, ticketUseCustomerText } from '../ticket-booking';
import { toCalendarEvents } from '../reservation-calendar';
import { buildCalendarPrintDays } from '../calendar-print';
import { DIGEST_MARK_LABELS, buildMorningDigest, buildMorningDigestLineMessage, renderMorningDigestEmail } from '../store-digest';
import type { Form } from '@/types/form';

const use = (status: string) => ({ ticket_use: { ticket_id: 't1', name: 'カット 5 回券', status, sales_exclude: 0 } });

describe('純粋ロジック', () => {
  it('回数券を使っている予約 = 回数を減らした予約だけ', () => {
    expect(isTicketReservation({ customer_info: use('used') })).toBe(true);
    expect(isTicketReservation({ customer_info: use('failed') })).toBe(false);
    expect(isTicketReservation({ customer_info: use('returned') })).toBe(false);
    expect(isTicketReservation({ customer_info: {} })).toBe(false);
    expect(isTicketReservation(null)).toBe(false);
  });

  it('回数券でまかなうメニュー = 使えるメニューに合う最初のメニュー（未設定なら最初のメニュー）', () => {
    const menus = [
      { menu_name: 'カラー', price: 6000 },
      { menu_name: 'カット', submenu_name: 'ロング', price: 5000, price_max: 7000 },
    ];
    expect(ticketCover([], menus)).toEqual({ menu: 'カラー', price: 6000, price_max: 6000 });
    expect(ticketCover(['カット'], menus)).toEqual({ menu: 'カット > ロング', price: 5000, price_max: 7000 });
    expect(ticketCover(['カット > ロング'], menus)?.price).toBe(5000);
    expect(ticketCover(['パーマ'], menus)).toBeNull();
    expect(ticketCover([], [])).toBeNull();
    expect(ticketUseCustomerText('カット 5 回券')).toBe('カット 5 回券を 1 回使用');
  });
});

describe('フォームの「ご予約内容」と LINE メッセージ', () => {
  const TICKETS = [
    { id: 't-any', name: 'どれでも券', remain: '残り 2 回', expires_on: null, menu_names: [] },
    { id: 't-cut', name: 'カット <b>券</b>', remain: '残り 1 回', expires_on: null, menu_names: ['カット'] },
  ];

  function setup(payload: Record<string, unknown>) {
    const dom = new JSDOM(`<body>${renderTicketBookingFieldHtml()}</body>`, { runScripts: 'outside-only' });
    const w = dom.window as unknown as Record<string, any>;
    w.eval(`var TICKET_BOOKING = { enabled: true }; var STORE_ID = 'st0001'; var FORM_ID = 'form_test';${PRICE_RANGE_RUNTIME_JS}${TICKET_BOOKING_RUNTIME_JS}`);
    let summaryCalls = 0;
    const form = {
      state: { lineUserId: 'U1', menuChangeMode: false, selectedDate: '' },
      buildSelectionPayload: () => payload,
      updateSummary() {
        summaryCalls += 1;
        w.tbRender(form);
      },
    };
    w.tbState.tickets = TICKETS;
    w.tbRender(form);
    const pick = (id: string) => {
      const input = dom.window.document.querySelector(`input[name="ticket-booking"][value="${id}"]`) as HTMLInputElement;
      input.checked = true;
      input.dispatchEvent(new dom.window.Event('change'));
    };
    return { w, form, pick, calls: () => summaryCalls };
  }

  const payload = {
    selectedMenus: [
      { menu_name: 'カラー', price: 6000 },
      { menu_name: 'カット', price: 5000, price_max: 7000 },
    ],
    totalPrice: 11500,
    totalPriceMax: 13500,
  };

  it('券を選んでいないときは、何も出さない', () => {
    const { w, form } = setup(payload);
    expect(w.tbUseInfo(form, payload, true)).toBeNull();
    expect(w.tbSummaryHtml(form, payload, true)).toBe('');
    expect(w.tbMessageText(null)).toBe('');
  });

  it('券を選ぶと、ご予約内容を描き直す', () => {
    const { pick, calls } = setup(payload);
    pick('t-cut');
    expect(calls()).toBe(1);
  });

  it('合計金額を出すフォーム: まかなうメニューの料金と、回数券ぶんを除く金額を出す（幅のある料金は幅のまま）', () => {
    const { w, form, pick } = setup(payload);
    pick('t-cut');
    const info = w.tbUseInfo(form, payload, true);
    expect(info.text).toBe('カット <b>券</b>を 1 回使用');
    expect(info.cover).toBe('「カット」の料金（¥5,000〜¥7,000）は回数券ぶんです');
    expect(info.rest).toBe('¥6,500');
    const html = w.tbSummaryHtml(form, payload, true);
    expect(html).toContain('回数券ぶんを除く金額: ¥6,500');
    expect(html).toContain('data-field="ticket-booking-field"');
    // 券の名前は HTML として解釈しない
    expect(html).not.toContain('<b>券</b>');
    expect(w.tbMessageText(info)).toBe('カット <b>券</b>を 1 回使用\n回数券ぶんを除く金額: ¥6,500');

    // どのメニューにも使える券は、最初のメニュー
    pick('t-any');
    const any = w.tbUseInfo(form, payload, true);
    expect(any.cover).toContain('「カラー」の料金（¥6,000）');
    expect(any.rest).toBe('¥5,500〜¥7,500');
  });

  it('合計金額を出さないフォーム・料金 0 円のメニューでは、金額を出さない', () => {
    const { w, form, pick } = setup(payload);
    pick('t-cut');
    const info = w.tbUseInfo(form, payload, false);
    expect(info.cover).toBe('');
    expect(info.rest).toBe('');
    expect(w.tbSummaryHtml(form, payload, false)).not.toContain('¥');
    expect(w.tbMessageText(info)).toBe('カット <b>券</b>を 1 回使用');

    const free = { selectedMenus: [{ menu_name: 'カット', price: 0 }], totalPrice: 0, totalPriceMax: 0 };
    const b = setup(free);
    b.pick('t-cut');
    expect(b.w.tbUseInfo(b.form, free, true).rest).toBe('');
  });

  it('生成 HTML: 回数を減らせた予約だけ《回数券》を送る', () => {
    const hours = { open: '09:00', close: '18:00', closed: false };
    const form = normalizeForm({
      id: 'form_test',
      store_id: 'st0001',
      form_type: 'line',
      config: {
        form_type: 'line',
        basic_info: { form_name: 'テスト予約', store_name: 'テスト店', liff_id: '', theme_color: '#3B82F6' },
        menu_structure: { structure_type: 'category_based', categories: [{ id: 'cat1', name: 'カット', menus: [{ id: 'm1', name: 'カット', price: 4000, duration: 60 }] }] },
        calendar_settings: {
          booking_mode: 'calendar',
          business_hours: { monday: hours, tuesday: hours, wednesday: hours, thursday: hours, friday: hours, saturday: hours, sunday: hours },
          ticket_booking: { enabled: true },
        },
      },
    } as never) as Form;
    const html = new StaticReservationGenerator().generateHTML(form.config, form.id, form.store_id);
    expect(html).toContain("ticketUsed = !!(createdTicket && createdTicket.status === 'used')");
    expect(html).toContain("if (ticketUsed && TICKET_BOOKING.enabled)");
    expect(html).toContain('《回数券》');
    expect(html).toContain('tbSummaryHtml(this, payload, showTotalPrice)');
  });
});

describe('カレンダーの帯', () => {
  const row = (id: string, info: Record<string, unknown>) => ({ id, reservation_date: '2026-12-10', reservation_time: '10:00', customer_name: '山田', status: 'confirmed', customer_info: info });

  it('回数券を使う予約にだけ印が付く', () => {
    const events = toCalendarEvents([row('a', use('used')), row('b', use('returned')), row('c', {})] as never);
    expect(events.find((e) => e.id === 'a')?.ticket).toBe(true);
    expect(events.find((e) => e.id === 'b')?.ticket).toBeUndefined();
    expect(events.find((e) => e.id === 'c')?.ticket).toBeUndefined();
  });

  it('印刷のメモにも出る', () => {
    const events = toCalendarEvents([row('a', use('used'))] as never);
    const days = buildCalendarPrintDays(['2026-12-10'], events, []);
    expect(JSON.stringify(days)).toContain('回数券');
  });
});

describe('朝の「今日の予約まとめ」', () => {
  it('回数券を使う予約に「回数券」のしるしが付く（メール・LINE にも出る）', () => {
    const digest = buildMorningDigest({
      date: '2026-12-10',
      storeName: 'A店',
      reservations: [
        { id: 'r1', reservation_date: '2026-12-10', reservation_time: '10:00', customer_name: '山田', status: 'confirmed', customer_id: 'c1', customer_info: use('used') },
        { id: 'r2', reservation_date: '2026-12-10', reservation_time: '11:00', customer_name: '佐藤', status: 'confirmed', customer_id: 'c1', customer_info: use('failed') },
      ] as never,
      customers: [{ id: 'c1', total_visits: 3, total_spent: 1000 }],
      notes: {},
      waitlistCount: 0,
    });
    expect(digest.rows[0].marks).toContain('ticket');
    expect(digest.rows[1].marks).not.toContain('ticket');
    expect(DIGEST_MARK_LABELS.ticket).toBe('回数券');
    expect(renderMorningDigestEmail(digest, 'https://example.com').body).toContain('[回数券]');
    expect(JSON.stringify(buildMorningDigestLineMessage(digest, 'https://example.com'))).toContain('回数券');
  });
});
