/**
 * 予約フォームの「回数券を使う」欄（生成 HTML と、埋め込む JS の動き）
 */
import { describe, expect, it } from 'vitest';
import { JSDOM } from 'jsdom';
import { StaticReservationGenerator } from '../static-generator-reservation';
import { normalizeForm } from '../form-normalizer';
import { TICKET_BOOKING_RUNTIME_JS, renderTicketBookingFieldHtml } from '../ticket-booking-runtime-js';
import type { Form } from '@/types/form';

const hours = { open: '09:00', close: '18:00', closed: false };

function buildForm(on: boolean, over: Record<string, unknown> = {}, formType = 'line'): Form {
  return normalizeForm({
    id: 'form_test',
    store_id: 'st0001',
    form_type: formType,
    config: {
      form_type: formType,
      basic_info: { form_name: 'テスト予約', store_name: 'テスト店', liff_id: '', theme_color: '#3B82F6' },
      menu_structure: { structure_type: 'category_based', categories: [{ id: 'cat1', name: 'カット', menus: [{ id: 'm1', name: 'カット', price: 4000, duration: 60 }] }] },
      calendar_settings: {
        booking_mode: 'calendar',
        business_hours: { monday: hours, tuesday: hours, wednesday: hours, thursday: hours, friday: hours, saturday: hours, sunday: hours },
        ...(on ? { ticket_booking: { enabled: true } } : {}),
        ...over,
      },
    },
  } as never);
}

const html = (form: Form, mode?: 'manual' | 'preview') => new StaticReservationGenerator().generateHTML(form.config, form.id, form.store_id, mode as never);

describe('生成 HTML', () => {
  it('ON のフォームだけ、欄と JS が入る', () => {
    const on = html(buildForm(true));
    expect(on).toContain('id="ticket-booking-field"');
    expect(on).toContain('const TICKET_BOOKING = {"enabled":true}');
    expect(on).toContain('function tbInit(');
    expect(on).toContain('use_ticket_id: TICKET_BOOKING.enabled ? tbSelectedId(this) : null');
    // 「ご予約内容」より後ろ（アプリ風ステップ式のデザインで、確認のステップに入るように）
    expect(on.indexOf('id="ticket-booking-field"')).toBeGreaterThan(on.indexOf('summary-box'));
  });

  it('OFF・手動予約フォーム・プレビュー・Web フォーム・第三希望日時では、欄も JS も入らない', () => {
    for (const out of [html(buildForm(false)), html(buildForm(true), 'manual'), html(buildForm(true), 'preview'), html(buildForm(true, {}, 'web')), html(buildForm(true, { booking_mode: 'multiple_dates' }))]) {
      expect(out).not.toContain('id="ticket-booking-field"');
      expect(out).not.toContain('function tbInit(');
      expect(out).toContain('const TICKET_BOOKING = {"enabled":false}');
    }
  });

  it('埋め込む JS に、バッククォート・バックスラッシュ・</script> を使わない', () => {
    expect(TICKET_BOOKING_RUNTIME_JS).not.toContain('`');
    expect(TICKET_BOOKING_RUNTIME_JS).not.toContain('\\');
    expect(TICKET_BOOKING_RUNTIME_JS.toLowerCase()).not.toContain('</script');
  });
});

describe('欄の動き', () => {
  const TICKETS = [
    { id: 't-any', name: 'どれでも券', remain: '残り 2 回', expires_on: null, menu_names: [] },
    { id: 't-cut', name: 'カット <b>券</b>', remain: '残り 1 回', expires_on: '2026-12-20', menu_names: ['カット'] },
  ];

  function setup(state: Record<string, unknown>, menus: Array<Record<string, unknown>>) {
    const dom = new JSDOM(`<body>${renderTicketBookingFieldHtml()}</body>`, { runScripts: 'outside-only' });
    const w = dom.window as unknown as Record<string, any>;
    w.eval(`var TICKET_BOOKING = { enabled: true }; var STORE_ID = 'st0001'; var FORM_ID = 'form_test';${TICKET_BOOKING_RUNTIME_JS}`);
    const form = { state: { lineUserId: 'U1', menuChangeMode: false, selectedDate: '', ...state }, buildSelectionPayload: () => ({ selectedMenus: menus }) };
    const doc = dom.window.document;
    const field = doc.getElementById('ticket-booking-field') as HTMLElement;
    const pick = (id: string) => {
      const input = doc.querySelector(`input[name="ticket-booking"][value="${id}"]`) as HTMLInputElement;
      input.checked = true;
      input.dispatchEvent(new dom.window.Event('change'));
    };
    return { w, form, doc, field, pick };
  }

  it('券が無いときは欄を出さない。あるときは「使わない」が選ばれた状態で出す', () => {
    const { w, form, field, doc } = setup({}, []);
    w.tbRender(form);
    expect(field.style.display).toBe('none');
    w.tbState.tickets = TICKETS;
    w.tbRender(form);
    expect(field.style.display).toBe('');
    expect(doc.querySelectorAll('input[name="ticket-booking"]').length).toBe(3);
    expect((doc.querySelector('input[name="ticket-booking"][value=""]') as HTMLInputElement).checked).toBe(true);
    expect(w.tbSelectedId(form)).toBeNull();
    // 券の名前は HTML として解釈しない
    expect(doc.querySelector('.ticket-booking-list b')).toBeNull();
    expect(field.textContent).toContain('カット <b>券</b>');
  });

  it('選ぶと送る ID になる。メニュー・日付で使えなくなった券は、選択が外れて押せなくなる', () => {
    const menus: Array<Record<string, unknown>> = [{ menu_name: 'カット' }];
    const { w, form, doc, pick } = setup({ selectedDate: '2026-12-15' }, menus);
    w.tbState.tickets = TICKETS;
    w.tbRender(form);
    pick('t-cut');
    expect(w.tbSelectedId(form)).toBe('t-cut');

    // 期限より後の日を選ぶ
    form.state.selectedDate = '2026-12-21';
    w.tbRender(form);
    expect(w.tbSelectedId(form)).toBeNull();
    expect((doc.querySelector('input[value="t-cut"]') as HTMLInputElement).disabled).toBe(true);
    expect(doc.querySelector('.ticket-booking-reason')?.textContent).toContain('期限');

    // 日付を戻して、使えないメニューにする
    form.state.selectedDate = '2026-12-15';
    w.tbRender(form);
    pick('t-cut');
    menus[0] = { menu_name: 'カラー' };
    w.tbRender(form);
    expect(w.tbSelectedId(form)).toBeNull();
    expect(doc.querySelector('.ticket-booking-reason')?.textContent).toContain('選んだメニューには使えません');
    // どのメニューにも使える券は選べる
    pick('t-any');
    expect(w.tbSelectedId(form)).toBe('t-any');
  });

  it('メニュー変更フォーム・LINE のユーザーが分からないときは、出さない・送らない', () => {
    const a = setup({ menuChangeMode: true }, []);
    a.w.tbState.tickets = TICKETS;
    a.w.tbState.selected = 't-any';
    a.w.tbRender(a.form);
    expect(a.field.style.display).toBe('none');
    expect(a.w.tbSelectedId(a.form)).toBeNull();
    const b = setup({ lineUserId: '' }, []);
    b.w.tbState.tickets = TICKETS;
    b.w.tbRender(b.form);
    expect(b.field.style.display).toBe('none');
  });
});
