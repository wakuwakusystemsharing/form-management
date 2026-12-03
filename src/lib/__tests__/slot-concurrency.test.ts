import { describe, expect, it } from 'vitest';
import { JSDOM, VirtualConsole } from 'jsdom';
import { SLOT_CONCURRENCY_RUNTIME_JS, peakOverlapCount, type TimeRange } from '../slot-concurrency';
import { countEventsOverlappingSlot, isSlotFull, peakEventsInSlot } from '../staff-availability';
import { isSlotFreeByEvents, type ChangeSlotContext } from '../reservation-change';
import { StaticReservationGenerator } from '../static-generator-reservation';
import { normalizeForm } from '../form-normalizer';
import type { Form } from '@/types/form';

const H = 3600000;
const M = 60000;
/** その日の 0:00 からの「時:分」をミリ秒にする */
const t = (hm: string) => Number(hm.split(':')[0]) * H + Number(hm.split(':')[1]) * M;
const r = (from: string, to: string): TimeRange => [t(from), t(to)];

describe('peakOverlapCount（同時に重なる件数の最大値）', () => {
  it('時間がずれている予定は別々に数えない（18:30 から 60 分の例）', () => {
    const ranges = [r('18:00', '18:20'), r('18:30', '18:50'), r('19:00', '19:20'), r('00:00', '24:00')];
    // 18:30〜19:30 に重なるのは 3 件だが、同時にあるのは 終日 + どちらか の 2 件まで
    expect(peakOverlapCount(ranges, t('18:30'), t('19:30'))).toBe(2);
    expect(peakOverlapCount(ranges, t('18:00'), t('19:00'))).toBe(2);
  });

  it('同じ時間に重なっている予定は、その数だけ数える', () => {
    const ranges = [r('13:00', '14:00'), r('13:00', '14:00'), r('13:30', '14:30')];
    expect(peakOverlapCount(ranges, t('13:00'), t('14:00'))).toBe(3);
    expect(peakOverlapCount(ranges, t('13:00'), t('13:30'))).toBe(2);
    expect(peakOverlapCount(ranges, t('14:00'), t('15:00'))).toBe(1);
  });

  it('終わりと始まりが同じ時刻の予定は、同時とは数えない', () => {
    const ranges = [r('13:00', '13:30'), r('13:30', '14:00')];
    expect(peakOverlapCount(ranges, t('13:00'), t('14:00'))).toBe(1);
  });

  it('枠の外の予定・枠に接しているだけの予定は数えない', () => {
    const ranges = [r('12:00', '13:00'), r('14:00', '15:00')];
    expect(peakOverlapCount(ranges, t('13:00'), t('14:00'))).toBe(0);
    expect(peakOverlapCount([], t('13:00'), t('14:00'))).toBe(0);
  });

  it('枠の外でだけ重なっている予定は、同時とは数えない', () => {
    // 2 件は 12:00〜12:50 に重なっているが、枠（13:00〜14:00）の中では 1 件ずつ
    const ranges = [r('12:00', '13:10'), r('12:00', '12:50'), r('13:20', '13:40')];
    expect(peakOverlapCount(ranges, t('13:00'), t('14:00'))).toBe(1);
  });

  it('長さ 0 の予定・読めない予定があっても壊れない', () => {
    expect(peakOverlapCount([r('13:10', '13:10')], t('13:00'), t('14:00'))).toBe(1);
    expect(peakOverlapCount([[NaN, NaN], r('13:00', '13:30')], t('13:00'), t('14:00'))).toBe(1);
  });

  it('1 件でも重なれば 1 以上・重なる件数を超えない（上限 1 の店舗は結果が変わらない）', () => {
    let seed = 7;
    const rand = (n: number) => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed % n; };
    for (let i = 0; i < 300; i += 1) {
      const ranges: TimeRange[] = [];
      const n = rand(7);
      for (let k = 0; k < n; k += 1) {
        const s = rand(48) * 10 * M;
        ranges.push([s, s + rand(13) * 10 * M]);
      }
      const start = rand(40) * 10 * M;
      const end = start + (1 + rand(12)) * 10 * M;
      const overlapping = ranges.filter((x) => x[0] < end && start < x[1]).length;
      const peak = peakOverlapCount(ranges, start, end);
      expect(peak >= 1).toBe(overlapping >= 1);
      expect(peak).toBeLessThanOrEqual(overlapping);
    }
  });

  it('埋め込み JS は TS 版と同じ結果になる', () => {
    const dom = new JSDOM(`<html><body><script>${SLOT_CONCURRENCY_RUNTIME_JS}</script></body></html>`, { runScripts: 'dangerously' });
    const w = dom.window as unknown as { scPeak: typeof peakOverlapCount };
    let seed = 11;
    const rand = (n: number) => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed % n; };
    for (let i = 0; i < 300; i += 1) {
      const ranges: TimeRange[] = [];
      const n = rand(8);
      for (let k = 0; k < n; k += 1) {
        const s = rand(48) * 10 * M;
        ranges.push([s, s + rand(13) * 10 * M]);
      }
      const start = rand(40) * 10 * M;
      const end = start + (1 + rand(12)) * 10 * M;
      expect(w.scPeak(ranges, start, end)).toBe(peakOverlapCount(ranges, start, end));
    }
    expect(w.scPeak([[NaN, NaN], r('13:00', '13:30')], t('13:00'), t('14:00'))).toBe(1);
    expect(SLOT_CONCURRENCY_RUNTIME_JS).not.toContain('`');
    expect(SLOT_CONCURRENCY_RUNTIME_JS).not.toContain('\\');
  });
});

// ---- サーバー側（予約 API の再確認・LINE の予約変更・空き待ち・自動配信）----

const ev = (date: string, from: string, to: string, summary = '予約') => ({
  start: { dateTime: `${date}T${from}:00+09:00` },
  end: { dateTime: `${date}T${to}:00+09:00` },
  summary,
});
const D = '2026-12-10';
const scenario = [
  ev(D, '18:00', '18:20'),
  ev(D, '18:30', '18:50'),
  ev(D, '19:00', '19:20'),
  { start: { date: D }, end: { date: '2026-12-11' }, summary: '終日の予定' },
];
const at = (hm: string) => new Date(`${D}T${hm}:00+09:00`);

describe('peakEventsInSlot / isSlotFull', () => {
  it('上限 3: 18:30 から 60 分は、重なる予定が 3 件でも同時には 2 件なので埋まりではない', () => {
    expect(countEventsOverlappingSlot(scenario, at('18:30'), at('19:30'))).toBe(3);
    expect(peakEventsInSlot(scenario, at('18:30'), at('19:30'))).toBe(2);
    expect(isSlotFull(scenario, at('18:30'), at('19:30'), 3)).toBe(false);
    expect(isSlotFull(scenario, at('18:30'), at('19:30'), 2)).toBe(true);
  });

  it('「営業日」の予定は数えない', () => {
    const events = [ev(D, '09:00', '20:00', '営業日'), ev(D, '18:30', '18:50')];
    expect(peakEventsInSlot(events, at('18:30'), at('19:30'))).toBe(1);
  });

  it('上限 1 は今までどおり: 1 件でも重なれば埋まり', () => {
    expect(isSlotFull([ev(D, '18:30', '18:50')], at('18:00'), at('19:00'), 1)).toBe(true);
    expect(isSlotFull([ev(D, '17:00', '18:00')], at('18:00'), at('19:00'), 1)).toBe(false);
  });

  it('複数のカレンダーの予定は、まとめてから数える', () => {
    const storeCalendar = [ev(D, '18:30', '19:00')];
    const formCalendar = [ev(D, '18:40', '19:10'), ev(D, '19:10', '19:30')];
    expect(peakEventsInSlot([...storeCalendar, ...formCalendar], at('18:30'), at('19:30'))).toBe(2);
  });
});

describe('isSlotFreeByEvents（LINE の予約変更・空き待ち・自動配信）', () => {
  const day = { open: '09:00', close: '21:00', closed: false };
  const ctx = (over: Partial<ChangeSlotContext> = {}): ChangeSlotContext => ({
    cs: {
      booking_mode: 'calendar',
      time_interval: 30,
      advance_booking_days: 60,
      business_hours: { monday: day, tuesday: day, wednesday: day, thursday: day, friday: day, saturday: day, sunday: day },
    } as ChangeSlotContext['cs'],
    durationMinutes: 60,
    events: scenario,
    staffMode: false,
    capacity: 3,
    ...over,
  });

  it('上限 3: 時間がずれている予定は別々に数えず、18:00・18:30 から 60 分は空き', () => {
    expect(isSlotFreeByEvents(ctx(), D, '18:00')).toBe(true);
    expect(isSlotFreeByEvents(ctx(), D, '18:30')).toBe(true);
  });

  it('上限 2 なら、終日 + 1 件で埋まり', () => {
    expect(isSlotFreeByEvents(ctx({ capacity: 2 }), D, '18:30')).toBe(false);
    expect(isSlotFreeByEvents(ctx({ capacity: 2 }), D, '20:00')).toBe(true);
  });

  it('同じ時間に 3 件重なっていれば、上限 3 でも埋まり', () => {
    const events = [...scenario, ev(D, '18:30', '19:00')];
    expect(isSlotFreeByEvents(ctx({ events }), D, '18:30')).toBe(false);
    expect(isSlotFreeByEvents(ctx({ events }), D, '19:00')).toBe(true);
  });

  it('スタッフのカレンダーは今までどおり、1 件でも重なれば ✕', () => {
    expect(isSlotFreeByEvents(ctx({ staffMode: true, events: [ev(D, '18:30', '18:50')] }), D, '18:00')).toBe(false);
  });
});

// ---- 生成した予約フォームのカレンダー ----

function buildForm(calendar: Record<string, unknown>): Form {
  const day = { open: '09:00', close: '18:00', closed: false };
  return normalizeForm({
    id: 'form_test',
    store_id: 'st0001',
    form_type: 'line',
    config: {
      basic_info: { form_name: 'テスト予約', store_name: 'テスト店', liff_id: '', theme_color: '#3B82F6' },
      calendar_settings: {
        booking_mode: 'calendar',
        business_hours: { monday: day, tuesday: day, wednesday: day, thursday: day, friday: day, saturday: day, sunday: day },
        advance_booking_days: 60,
        // メニューを選んでいないときの枠の幅 = 時間間隔。60 分の枠で確かめる
        time_interval: 60,
        ...calendar,
      },
    },
  });
}

type BookingForm = {
  state: { selectedDate: string; selectedTime: string };
  recheckSelectedSlot: () => Promise<boolean>;
};

function target() {
  const d = new Date();
  d.setDate(d.getDate() + 7);
  const date = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  const event = (from: string, to: string, title = '予約') => {
    const stamp = (hm: string) => {
      const x = new Date(d);
      x.setHours(Number(hm.split(':')[0]), Number(hm.split(':')[1]), 0, 0);
      return x.toISOString();
    };
    return { title, summary: title, startTime: stamp(from), endTime: stamp(to) };
  };
  return { date, event };
}

async function openCalendar(html: string, events: unknown[], date: string) {
  const dom = new JSDOM(html, { runScripts: 'dangerously', pretendToBeVisual: true, virtualConsole: new VirtualConsole(), url: 'https://example.com/' });
  const win = dom.window as unknown as { fetch: unknown; bookingForm: BookingForm };
  win.fetch = async () => ({ ok: true, json: async () => events }) as Response;
  await new Promise((res) => setTimeout(res, 80));
  const bf = win.bookingForm;
  bf.state.selectedDate = date;
  bf.state.selectedTime = '09:00';
  await bf.recheckSelectedSlot();
  const cell = (time: string) => dom.window.document.querySelector(`.calendar-cell[data-date="${date}"][data-time="${time}"]`) as HTMLElement;
  return { cell };
}

const generate = (form: Form) => new StaticReservationGenerator().generateHTML(form.config, form.id, form.store_id);

describe('予約フォームのカレンダー: 同時に重なる件数の最大値で 〇✕ を決める', () => {
  it('上限 3: 時間がずれている 2 件 + 終日 は 〇。同じ時間に 3 件なら ✕', async () => {
    const { date, event } = target();
    const { cell } = await openCalendar(generate(buildForm({ max_concurrent_events: 3 })), [
      event('00:00', '23:59', '終日の予定'),
      // 12:00〜13:00 の枠: ずれた 2 件
      event('12:00', '12:20'),
      event('12:30', '12:50'),
      // 14:00〜15:00 の枠: 同じ時間に 2 件
      event('14:00', '14:30'),
      event('14:10', '14:40'),
    ], date);
    expect(cell('11:00').textContent).toBe('○');
    expect(cell('12:00').textContent).toBe('○');
    expect(cell('14:00').textContent).toBe('×');
    expect(cell('15:00').textContent).toBe('○');
  });

  it('上限 1 は今までどおり: 1 件でも重なれば ✕', async () => {
    const { date, event } = target();
    const { cell } = await openCalendar(generate(buildForm({ max_concurrent_events: 1 })), [
      event('12:30', '12:50'),
    ], date);
    expect(cell('11:00').textContent).toBe('○');
    expect(cell('12:00').textContent).toBe('×');
    expect(cell('13:00').textContent).toBe('○');
  });

  it('△ も同時に重なる件数で決める（上限 3・△ 2: ずれた 2 件は 〇、同時に 2 件で △）', async () => {
    const { date, event } = target();
    const form = buildForm({ max_concurrent_events: 3, few_left_mark: { enabled: true, count: 2 } });
    const { cell } = await openCalendar(generate(form), [
      event('12:00', '12:20'),
      event('12:30', '12:50'),
      event('14:00', '14:30'),
      event('14:10', '14:40'),
    ], date);
    expect(cell('12:00').textContent).toBe('○');
    expect(cell('14:00').textContent).toBe('△');
  });
});
