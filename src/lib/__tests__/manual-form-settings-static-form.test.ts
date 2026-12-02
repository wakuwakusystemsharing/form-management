/**
 * 店舗側手動予約フォームの設定が、手動予約フォームの HTML にだけ効くこと
 * （お客様に公開する通常のフォームは変わらない）
 */
import { describe, expect, it } from 'vitest';
import { JSDOM, VirtualConsole } from 'jsdom';
import { StaticReservationGenerator } from '../static-generator-reservation';
import { normalizeForm } from '../form-normalizer';
import type { Form } from '@/types/form';

function buildForm(manual: Record<string, unknown> | undefined, calendar: Record<string, unknown> = {}): Form {
  return normalizeForm({
    id: 'form_test',
    store_id: 'st0001',
    form_type: 'line',
    config: {
      basic_info: { form_name: 'テスト予約', store_name: 'テスト店', liff_id: '', theme_color: '#3B82F6' },
      calendar_settings: {
        booking_mode: 'calendar',
        advance_booking_days: 30,
        min_advance_days: 2,
        max_concurrent_reservations_per_user: 1,
        ...calendar,
      },
      ...(manual ? { manual_form_settings: manual } : {}),
    },
  });
}

const optsOf = (html: string) => {
  const m = /const MANUAL_OPTS = (\{[^\n]*\});/.exec(html);
  if (!m) throw new Error('MANUAL_OPTS が見つかりません');
  return JSON.parse(m[1]);
};

async function loadDom(html: string) {
  const dom = new JSDOM(html, { runScripts: 'dangerously', pretendToBeVisual: true, virtualConsole: new VirtualConsole(), url: 'https://example.com/api/stores/st0001/forms/form_test/manual-form' });
  await new Promise((r) => setTimeout(r, 50));
  return dom;
}

describe('手動予約フォームの設定（HTML）', () => {
  const gen = new StaticReservationGenerator();

  it('通常のフォーム・プレビューでは、手動予約の設定はすべて効かない', () => {
    const form = buildForm({ skip_required: true, allow_full_slots: true, ignore_booking_period: true, ignore_business_hours: true });
    for (const mode of [undefined, 'preview'] as const) {
      const html = gen.generateHTML(form.config, form.id, form.store_id, mode);
      expect(optsOf(html)).toEqual({ skipRequired: false, allowFull: false, continuous: false });
      expect(html).toContain('"advance_booking_days": 30');
      expect(html).toContain('"min_advance_days": 2');
      expect(html).not.toContain('legend-item-manual-full');
    }
  });

  it('未設定の手動予約フォーム: 続けて登録だけ ON、ほかは今までどおり', () => {
    const form = buildForm(undefined);
    const html = gen.generateHTML(form.config, form.id, form.store_id, 'manual');
    expect(optsOf(html)).toEqual({ skipRequired: false, allowFull: false, continuous: true });
    expect(html).toContain('"advance_booking_days": 30');
    expect(html).toContain('"min_advance_days": 2');
    expect(html).not.toContain('legend-item-manual-full');
  });

  it('受付期間の制限を外す: 手動予約フォームだけ 当日から 365 日先まで', () => {
    const form = buildForm({ ignore_booking_period: true });
    const html = gen.generateHTML(form.config, form.id, form.store_id, 'manual');
    expect(html).toContain('"advance_booking_days": 365');
    expect(html).toContain('"min_advance_days": 0');
    // 元の設定は書き換えない
    expect(form.config.calendar_settings.advance_booking_days).toBe(30);
    expect(form.config.calendar_settings.min_advance_days).toBe(2);
  });

  it('営業時間外・定休日も選べる: 全曜日を指定の範囲で開ける', async () => {
    const form = buildForm({ ignore_business_hours: true, hours_open: '08:00', hours_close: '22:00' }, {
      business_hours: {
        monday: { open: '10:00', close: '19:00', closed: false },
        tuesday: { open: '10:00', close: '19:00', closed: true },
        wednesday: { open: '10:00', close: '19:00', closed: false },
        thursday: { open: '10:00', close: '19:00', closed: false },
        friday: { open: '10:00', close: '19:00', closed: false },
        saturday: { open: '10:00', close: '19:00', closed: false },
        sunday: { open: '10:00', close: '19:00', closed: true },
      },
    });
    const dom = await loadDom(gen.generateHTML(form.config, form.id, form.store_id, 'manual'));
    const cfg = (dom.window as unknown as { bookingForm: { config: Form['config'] } }).bookingForm.config;
    expect(cfg.calendar_settings.business_hours.sunday).toEqual({ open: '08:00', close: '22:00', closed: false });
    expect(cfg.calendar_settings.business_hours.tuesday).toEqual({ open: '08:00', close: '22:00', closed: false });
    expect(cfg.calendar_settings.allow_exceed_business_hours).toBe(true);
    expect(form.config.calendar_settings.business_hours.sunday.closed).toBe(true);
  });

  it('満席の時間にも登録できる: 凡例に「満」を出す（手動予約フォームだけ）', () => {
    const form = buildForm({ allow_full_slots: true, skip_required: true });
    const html = gen.generateHTML(form.config, form.id, form.store_id, 'manual');
    expect(optsOf(html)).toEqual({ skipRequired: true, allowFull: true, continuous: true });
    expect(html).toContain('legend-item-manual-full');
  });

  it('満席の時間にも登録できる: 予定で埋まった時間が「満」になり選べる（OFF のフォームは ✕ のまま）', async () => {
    type BF = {
      bookingForm: {
        state: Record<string, unknown>;
        availabilityData: unknown[];
        getWeekStart: (d: Date) => Date;
        renderCalendar: () => void;
      };
      document: Document;
    };
    const target = new Date();
    target.setDate(target.getDate() + 5);
    target.setHours(0, 0, 0, 0);
    const ymd = `${target.getFullYear()}-${String(target.getMonth() + 1).padStart(2, '0')}-${String(target.getDate()).padStart(2, '0')}`;
    const cellOf = async (manual: Record<string, unknown>) => {
      const form = buildForm({ ignore_business_hours: true, hours_open: '09:00', hours_close: '18:00', ...manual });
      const dom = await loadDom(gen.generateHTML(form.config, form.id, form.store_id, 'manual'));
      const win = dom.window as unknown as BF;
      const bf = win.bookingForm;
      const start = new Date(target); start.setHours(10, 0, 0, 0);
      const end = new Date(target); end.setHours(11, 0, 0, 0);
      bf.availabilityData = [{ startTime: start.toISOString(), endTime: end.toISOString(), title: '予約' }];
      bf.state.currentWeekStart = bf.getWeekStart(target);
      bf.renderCalendar();
      return {
        full: win.document.querySelector(`.calendar-cell[data-date="${ymd}"][data-time="10:00"]`) as HTMLElement,
        free: win.document.querySelector(`.calendar-cell[data-date="${ymd}"][data-time="13:00"]`) as HTMLElement,
      };
    };

    const on = await cellOf({ allow_full_slots: true });
    expect(on.full.textContent).toBe('満');
    expect(on.full.classList.contains('manual-full')).toBe(true);
    expect(on.full.classList.contains('unavailable')).toBe(false);
    expect(on.full.getAttribute('onclick')).toContain(`'10:00', true`);
    expect(on.free.textContent).toBe('○');

    const off = await cellOf({});
    expect(off.full.textContent).toBe('×');
    expect(off.full.classList.contains('unavailable')).toBe(true);
    expect(off.free.textContent).toBe('○');
  });

  it('同じお客様で続けて登録: 手動予約フォームで出せる。OFF・宿泊・通常のフォームでは出さない', async () => {
    type BF = { bookingForm: { canContinueManualBooking: () => boolean } };
    const on = await loadDom(gen.generateHTML(buildForm(undefined).config, 'form_test', 'st0001', 'manual'));
    expect((on.window as unknown as BF).bookingForm.canContinueManualBooking()).toBe(true);
    const off = await loadDom(gen.generateHTML(buildForm({ continuous_booking: false }).config, 'form_test', 'st0001', 'manual'));
    expect((off.window as unknown as BF).bookingForm.canContinueManualBooking()).toBe(false);
    const normal = await loadDom(gen.generateHTML(buildForm(undefined).config, 'form_test', 'st0001'));
    expect((normal.window as unknown as BF).bookingForm.canContinueManualBooking()).toBe(false);
  });

  it('続けて登録する: 隠したフォームを戻し、日時の選択だけを消す', async () => {
    const dom = await loadDom(gen.generateHTML(buildForm(undefined).config, 'form_test', 'st0001', 'manual'));
    const win = dom.window as unknown as {
      bookingForm: { state: Record<string, unknown>; continueManualBooking: () => void; fetchAvailability: () => Promise<void>; renderCalendar: () => void };
      document: Document;
    };
    const bf = win.bookingForm;
    bf.fetchAvailability = () => Promise.resolve();
    const content = win.document.querySelector('.form-content') as HTMLElement;
    const first = content.children[0] as HTMLElement;
    // 登録完了の状態を作る（フォームを隠して完了の案内を足す）
    Array.from(content.children).forEach((el) => {
      (el as HTMLElement).setAttribute('data-manual-prev-display', (el as HTMLElement).style.display || '');
      (el as HTMLElement).style.display = 'none';
    });
    const panel = win.document.createElement('div');
    panel.id = 'manual-done-panel';
    content.appendChild(panel);
    bf.state.name = '佐藤';
    bf.state.selectedDate = '2026-12-20';
    bf.state.selectedTime = '10:00';
    bf.state.isSubmitting = true;

    bf.continueManualBooking();

    expect(win.document.getElementById('manual-done-panel')).toBeNull();
    expect(first.style.display).not.toBe('none');
    expect(first.hasAttribute('data-manual-prev-display')).toBe(false);
    expect(bf.state.selectedDate).toBe('');
    expect(bf.state.selectedTime).toBe('');
    expect(bf.state.isSubmitting).toBe(false);
    expect(bf.state.name).toBe('佐藤');
  });
});
