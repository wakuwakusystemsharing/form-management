/**
 * 予約フォーム（生成した HTML）での、メニュー / オプションごとの
 * - 対応時間設定（曜日ごと・時間帯を複数）
 * - 予約フォームに表示する期間
 * - 予約できる日の期間
 */
import { describe, expect, it } from 'vitest';
import { JSDOM, VirtualConsole } from 'jsdom';
import { StaticReservationGenerator } from '../static-generator-reservation';
import { normalizeForm } from '../form-normalizer';
import { applyManualFormOverrides } from '../manual-form-settings';
import type { Form } from '@/types/form';

const pad = (n: number) => String(n).padStart(2, '0');
const localYmd = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
/** 今日から 3 日後（予約できる日の期間の開始に使う） */
const BOOKING_FROM = (() => {
  const d = new Date();
  d.setDate(d.getDate() + 3);
  return localYmd(d);
})();

const OFF = { enabled: false, ranges: [] };
const WEEKEND_RANGES = [{ start: '10:00', end: '12:00' }, { start: '15:00', end: '17:00' }];

function buildForm(): Form {
  const hours: Record<string, { open: string; close: string; closed: boolean }> = {};
  for (const day of ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday']) {
    hours[day] = { open: '09:00', close: '18:00', closed: false };
  }
  return normalizeForm({
    id: 'form_availability',
    store_id: 'st0001',
    form_type: 'line',
    config: {
      basic_info: { form_name: 'テスト予約', store_name: 'テスト店', liff_id: '', theme_color: '#3B82F6' },
      calendar_settings: { booking_mode: 'calendar', business_hours: hours, time_interval: 30, advance_booking_days: 30, min_advance_days: 0, min_advance_hours: 0 },
      menu_structure: {
        structure_type: 'category_based',
        display_options: { show_price: true, show_duration: true, show_description: true, show_treatment_info: false },
        categories: [
          {
            id: 'cat1',
            name: 'メニュー',
            menus: [
              {
                id: 'm_free', name: 'カット', price: 3000, duration: 30,
                options: [
                  { id: 'o_ok', name: 'シャンプー', price: 500, duration: 0 },
                  { id: 'o_future', name: '新オプション', price: 500, duration: 0, display_period: { enabled: true, from: '2099-01-01T00:00' } },
                ],
              },
              {
                id: 'm_weekend', name: '土日限定', price: 3000, duration: 30,
                time_window_enabled: true, time_window_start: '09:00', time_window_end: '18:00', time_window_mode: 'weekday',
                time_window_days: {
                  monday: OFF, tuesday: OFF, wednesday: OFF, thursday: OFF, friday: OFF,
                  saturday: { enabled: true, ranges: WEEKEND_RANGES },
                  sunday: { enabled: true, ranges: WEEKEND_RANGES },
                },
              },
              { id: 'm_future', name: '来世紀のメニュー', price: 3000, duration: 30, display_period: { enabled: true, from: '2099-01-01T00:00' } },
              { id: 'm_ended', name: '終わったメニュー', price: 3000, duration: 30, display_period: { enabled: true, until: '2000-01-01T00:00' } },
              { id: 'm_shown', name: '表示中のメニュー', price: 3000, duration: 30, display_period: { enabled: true, from: '2000-01-01T00:00', until: '2099-01-01T00:00' } },
              { id: 'm_period', name: '3日後から', price: 3000, duration: 30, booking_period: { enabled: true, from: BOOKING_FROM } },
            ],
            options: [
              { id: 'c_ok', name: '眉カット', price: 500, duration: 0 },
              { id: 'c_ended', name: '終わった共通オプション', price: 500, duration: 0, display_period: { enabled: true, until: '2000-01-01T00:00' } },
            ],
          },
        ],
      },
    },
  });
}

const render = (form: Form, mode: 'preview' | 'manual' = 'preview') =>
  new StaticReservationGenerator().generateHTML(form.config, form.id, form.store_id, mode);

async function loadDom(html: string) {
  const virtualConsole = new VirtualConsole();
  const errors: string[] = [];
  virtualConsole.on('jsdomError', (e) => errors.push(String(e)));
  const dom = new JSDOM(html, { runScripts: 'dangerously', pretendToBeVisual: true, virtualConsole, url: 'https://example.com/' });
  await new Promise((r) => setTimeout(r, 50));
  return { dom, errors };
}

type BF = { renderCalendar: () => void; state: { selectedMenu: { id: string } | null; menuChangeMode?: boolean }; applyPeriodVisibility: () => void; getHiddenOptionIds: () => string[] };

function marks(doc: Document): Map<string, string> {
  const out = new Map<string, string>();
  doc.querySelectorAll('.calendar-cell[data-date][data-time]').forEach((el) => {
    const cell = el as HTMLElement;
    out.set(`${cell.dataset.date} ${cell.dataset.time}`, cell.dataset.mark || '');
  });
  return out;
}

describe('予約フォーム: 予約フォームに表示する期間', () => {
  it('期間の外のメニュー・オプションは出さない。期間の中のものは出す', async () => {
    const { dom, errors } = await loadDom(render(buildForm()));
    expect(errors).toEqual([]);
    const doc = dom.window.document;
    const shown = (sel: string) => (doc.querySelector(sel) as HTMLElement).style.display !== 'none';

    expect(shown('.menu-item[data-menu-id="m_free"]')).toBe(true);
    expect(shown('.menu-item[data-menu-id="m_shown"]')).toBe(true);
    expect(shown('.menu-item[data-menu-id="m_future"]')).toBe(false);
    expect(shown('.menu-item[data-menu-id="m_ended"]')).toBe(false);
    expect(shown('.menu-option-item[data-option-id="o_ok"]')).toBe(true);
    expect(shown('.menu-option-item[data-option-id="o_future"]')).toBe(false);
    expect(shown('.category-option-item[data-option-id="c_ok"]')).toBe(true);
    expect(shown('.category-option-item[data-option-id="c_ended"]')).toBe(false);

    // 隠れているオプションは「必須」の確認の対象外になる
    const bf = (dom.window as unknown as { bookingForm: BF }).bookingForm;
    expect(bf.getHiddenOptionIds()).toEqual(expect.arrayContaining(['o_future', 'c_ended']));
  });

  it('メニュー変更フォームでは隠さない（いまの予約のメニューを残せるように）', async () => {
    const { dom } = await loadDom(render(buildForm()));
    const doc = dom.window.document;
    const bf = (dom.window as unknown as { bookingForm: BF }).bookingForm;
    bf.state.menuChangeMode = true;
    bf.applyPeriodVisibility();
    expect((doc.querySelector('.menu-item[data-menu-id="m_ended"]') as HTMLElement).style.display).not.toBe('none');
    expect((doc.querySelector('.menu-option-item[data-option-id="o_future"]') as HTMLElement).style.display).not.toBe('none');
  });

  it('期間を設定していないフォームでは、何も隠さない', async () => {
    const form = buildForm();
    const cat = form.config.menu_structure.categories[0];
    cat.menus = cat.menus.filter((m) => m.id === 'm_free' || m.id === 'm_weekend').map((m) => ({ ...m, options: (m.options || []).filter((o) => o.id === 'o_ok') }));
    cat.options = (cat.options || []).filter((o) => o.id === 'c_ok');
    const { dom, errors } = await loadDom(render(form));
    expect(errors).toEqual([]);
    const hidden = Array.from(dom.window.document.querySelectorAll('.menu-item, .menu-option-item, .category-option-item')).filter((el) => (el as HTMLElement).style.display === 'none');
    expect(hidden).toHaveLength(0);
  });
});

describe('予約フォーム: カレンダーの〇✕', () => {
  it('曜日ごとの対応時間: 土日の指定した時間帯だけ〇（ほかは✕）', async () => {
    const { dom, errors } = await loadDom(render(buildForm()));
    expect(errors).toEqual([]);
    const doc = dom.window.document;
    const bf = (dom.window as unknown as { bookingForm: BF }).bookingForm;
    const click = (sel: string) => (doc.querySelector(sel) as HTMLElement).click();

    click('.menu-item[data-menu-id="m_free"]');
    bf.renderCalendar();
    const baseline = marks(doc);
    expect(Array.from(baseline.values())).toContain('ok');

    click('.menu-item[data-menu-id="m_weekend"]');
    expect(bf.state.selectedMenu?.id).toBe('m_weekend');
    bf.renderCalendar();
    const now = marks(doc);
    expect(now.size).toBe(baseline.size);
    let weekendOk = 0;
    for (const [key, mark] of now) {
      const [date, time] = key.split(' ');
      const [y, mo, d] = date.split('-').map(Number);
      const dow = new Date(y, mo - 1, d).getDay();
      const inRange = (time >= '10:00' && time < '12:00') || (time >= '15:00' && time < '17:00');
      const allowed = (dow === 0 || dow === 6) && inRange;
      expect(mark, key).toBe(allowed && baseline.get(key) === 'ok' ? 'ok' : 'ng');
      if (mark === 'ok') weekendOk++;
    }
    // 今週の土日がすでに過ぎている曜日（日曜の夜など）以外では、〇が残る
    const hasFutureWeekendSlot = Array.from(baseline).some(([key, mark]) => {
      const [date, time] = key.split(' ');
      const [y, mo, d] = date.split('-').map(Number);
      const dow = new Date(y, mo - 1, d).getDay();
      return mark === 'ok' && (dow === 0 || dow === 6) && ((time >= '10:00' && time < '12:00') || (time >= '15:00' && time < '17:00'));
    });
    expect(weekendOk > 0).toBe(hasFutureWeekendSlot);
  });

  it('予約できる日の期間: 開始の日より前は✕', async () => {
    const { dom, errors } = await loadDom(render(buildForm()));
    expect(errors).toEqual([]);
    const doc = dom.window.document;
    const bf = (dom.window as unknown as { bookingForm: BF }).bookingForm;
    const click = (sel: string) => (doc.querySelector(sel) as HTMLElement).click();

    click('.menu-item[data-menu-id="m_free"]');
    bf.renderCalendar();
    const baseline = marks(doc);

    click('.menu-item[data-menu-id="m_period"]');
    bf.renderCalendar();
    for (const [key, mark] of marks(doc)) {
      const date = key.split(' ')[0];
      expect(mark, key).toBe(date >= BOOKING_FROM && baseline.get(key) === 'ok' ? 'ok' : 'ng');
    }
  });
});

describe('店舗側手動予約フォーム', () => {
  it('「受付期間を見ない」のとき、メニューごとの期間も見ない', () => {
    const form = buildForm();
    const config = JSON.parse(JSON.stringify(form.config));
    config.manual_form_settings = { ignore_booking_period: true };
    applyManualFormOverrides(config);
    const menus = config.menu_structure.categories[0].menus as Array<{ id: string; display_period?: { enabled: boolean }; booking_period?: { enabled: boolean }; options?: Array<{ id: string; display_period?: { enabled: boolean } }> }>;
    expect(menus.find((m) => m.id === 'm_future')?.display_period?.enabled).toBe(false);
    expect(menus.find((m) => m.id === 'm_period')?.booking_period?.enabled).toBe(false);
    expect(menus.find((m) => m.id === 'm_free')?.options?.find((o) => o.id === 'o_future')?.display_period?.enabled).toBe(false);
    expect(config.menu_structure.categories[0].options.find((o: { id: string }) => o.id === 'c_ended').display_period.enabled).toBe(false);
  });

  it('設定が無ければ、手動予約フォームでも期間は効く', () => {
    const config = JSON.parse(JSON.stringify(buildForm().config));
    applyManualFormOverrides(config);
    expect(config.menu_structure.categories[0].menus.find((m: { id: string }) => m.id === 'm_future').display_period.enabled).toBe(true);
  });
});
