/**
 * カレンダーの予定の色・検索・印刷の純粋ロジック
 */
import { describe, expect, it } from 'vitest';
import { EVENT_COLORS, buildCalendarColorMap, eventColor, isEventColorId, resolveBusyColor } from '@/lib/calendar-colors';
import {
  buildGoogleEventBody,
  buildSeriesUpdateBody,
  describeGoogleEvent,
  eventSearchRange,
  matchesEventSearch,
  normalizeEventSearchQuery,
  sortEventSearchResults,
  validateCalendarEventInput,
  type BusyEventInfo,
} from '@/lib/calendar-events';
import { buildCalendarPrintDays, countPrintReservations } from '@/lib/calendar-print';
import type { BusyBlock, CalendarEvent } from '@/lib/reservation-calendar';

const base = { all_day: false, start_date: '2026-12-10', start_time: '10:00', end_date: '2026-12-10', end_time: '11:00' };

describe('予定の色', () => {
  it('選べる色は Google カレンダーの 11 色。ID が重ならない', () => {
    expect(EVENT_COLORS).toHaveLength(11);
    expect(new Set(EVENT_COLORS.map((c) => c.id)).size).toBe(11);
    expect(EVENT_COLORS.map((c) => Number(c.id)).sort((a, b) => a - b)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]);
    expect(isEventColorId('11')).toBe(true);
    expect(isEventColorId('12')).toBe(false);
    expect(isEventColorId(11)).toBe(false);
    expect(eventColor('99')).toBeNull();
  });

  it('入力: 色なし（空）と 11 色だけを受け付ける。届かなかったときは値に入れない', () => {
    const none = validateCalendarEventInput(base);
    expect(none.ok && 'color' in none.value).toBe(false);
    const red = validateCalendarEventInput({ ...base, color: '11' });
    expect(red.ok && red.value.color).toBe('11');
    const clear = validateCalendarEventInput({ ...base, color: '' });
    expect(clear.ok && clear.value.color).toBe('');
    expect(validateCalendarEventInput({ ...base, color: 'red' }).ok).toBe(false);
  });

  it('Google に送る: 入れるときは選んだ色だけ。変えるときは、届いたときだけ（空 = 色を外す）', () => {
    expect(buildGoogleEventBody({ ...base, color: '11' }, 'create').colorId).toBe('11');
    expect('colorId' in buildGoogleEventBody({ ...base, color: '' }, 'create')).toBe(false);
    expect('colorId' in buildGoogleEventBody(base, 'update')).toBe(false);
    expect(buildGoogleEventBody({ ...base, color: '9' }, 'update').colorId).toBe('9');
    expect(buildGoogleEventBody({ ...base, color: '' }, 'update').colorId).toBeNull();
    const series = buildSeriesUpdateBody({ id: 'm', start: { dateTime: '2026-11-02T10:00:00+09:00' }, end: { dateTime: '2026-11-02T11:00:00+09:00' } }, { ...base, color: '3' });
    expect(series.ok && series.body.colorId).toBe('3');
  });

  it('読む: Google の色をそのまま返す。知らない色は null。中身を表示しない予定にも色は付く', () => {
    const ev = { id: 'e1', summary: '私用', colorId: '4', start: { dateTime: '2026-12-10T10:00:00+09:00' }, end: { dateTime: '2026-12-10T11:00:00+09:00' } };
    const info = describeGoogleEvent(ev, { ref: 'store', showTitles: false, canEdit: true });
    expect(info?.title).toBeNull();
    expect(info?.color).toBe('4');
    expect(describeGoogleEvent({ ...ev, colorId: '99' }, { ref: 'store', showTitles: true, canEdit: true })?.color).toBeNull();
  });

  it('カレンダーごとの色: 店舗のカレンダーは色なし（灰色）。ほかは一覧の順に、ちがう色', () => {
    const map = buildCalendarColorMap([
      { ref: 'store', kind: 'store' },
      { ref: 'form:f1', kind: 'form' },
      { ref: 'staff:佐藤', kind: 'staff' },
    ]);
    expect(map.store).toBeNull();
    expect(map['form:f1']).not.toBeNull();
    expect(map['staff:佐藤']).not.toBeNull();
    expect(map['form:f1']?.bg).not.toBe(map['staff:佐藤']?.bg);
    // 並びが同じなら、同じ色になる
    expect(buildCalendarColorMap([{ ref: 'store', kind: 'store' }, { ref: 'form:f1', kind: 'form' }])['form:f1']).toEqual(map['form:f1']);
  });

  it('帯の色: 予定ごとの色 → カレンダーの色 → なし', () => {
    const map = buildCalendarColorMap([{ ref: 'store', kind: 'store' }, { ref: 'form:f1', kind: 'form' }]);
    expect(resolveBusyColor({ color: '11', ref: 'form:f1' }, map)).toEqual(eventColor('11'));
    expect(resolveBusyColor({ color: null, ref: 'form:f1' }, map)).toEqual(map['form:f1']);
    expect(resolveBusyColor({ color: null, ref: 'store' }, map)).toBeNull();
    expect(resolveBusyColor(null, map)).toBeNull();
  });
});

describe('予定の検索', () => {
  const info = (over: Partial<BusyEventInfo>): BusyEventInfo => ({ id: 'e', ref: 'store', title: '歯医者', memo: '午後から', allDay: false, startDate: '2026-12-10', startTime: '10:00', endDate: '2026-12-10', endTime: '11:00', editable: true, recurring: false, ...over });

  it('探す言葉を整える', () => {
    expect(normalizeEventSearchQuery('  休み　 外出 ')).toBe('休み 外出');
    expect(normalizeEventSearchQuery('   ')).toBeNull();
    expect(normalizeEventSearchQuery(null)).toBeNull();
    expect(normalizeEventSearchQuery('あ'.repeat(80))).toHaveLength(50);
  });

  it('範囲は 31 日前 〜 366 日先', () => {
    expect(eventSearchRange('2026-12-10')).toEqual({ from: '2026-11-09', to: '2027-12-11' });
  });

  it('タイトル・メモが、言葉をすべて含む予定だけ', () => {
    expect(matchesEventSearch(info({}), '歯医者')).toBe(true);
    expect(matchesEventSearch(info({}), '歯医者 午後')).toBe(true);
    expect(matchesEventSearch(info({}), '歯医者 午前')).toBe(false);
    expect(matchesEventSearch(info({ title: 'Lunch' }), 'lunch')).toBe(true);
  });

  it('中身を見られない予定・外部予約は、検索に出さない', () => {
    expect(matchesEventSearch(info({ title: null, memo: null }), '歯医者')).toBe(false);
    expect(matchesEventSearch(info({ external: { source: 'salonboard', name: '歯医者', menu: '', staff: '' } }), '歯医者')).toBe(false);
  });

  it('並び: 今日から先を近い順 → 過ぎたものを新しい順', () => {
    const items = ['2026-12-01', '2026-12-20', '2026-12-10', '2026-11-20'].map((startDate) => ({ startDate, startTime: '10:00' }));
    expect(sortEventSearchResults(items, '2026-12-10').map((i) => i.startDate)).toEqual(['2026-12-10', '2026-12-20', '2026-12-01', '2026-11-20']);
  });
});

describe('印刷の内容', () => {
  const ev = (over: Partial<CalendarEvent>): CalendarEvent => ({ id: 'r', kind: 'timed', date: '2026-12-10', endDate: '2026-12-10', startMin: 600, endMin: 660, durationMinutes: 60, title: '山田 花子', subtitle: 'カット', staffName: '佐藤', staffId: null, formId: null, status: 'confirmed', cancelled: false, ...over });
  const block = (over: Partial<BusyBlock>): BusyBlock => ({ date: '2026-12-10', startMin: 720, endMin: 780, allDay: false, ...over });

  it('その日の予約と予定を、時刻順に並べる（終日・時間未定は上）', () => {
    const [day] = buildCalendarPrintDays(
      ['2026-12-10'],
      [ev({ id: 'r2', startMin: 840, endMin: 900, title: '田中' }), ev({}), ev({ id: 'r3', kind: 'untimed', startMin: null, endMin: null, title: '鈴木' })],
      [block({ event: { id: 'e1', ref: 'store', title: '昼休み', memo: null, allDay: false, startDate: '2026-12-10', startTime: '12:00', endDate: '2026-12-10', endTime: '13:00', editable: true, recurring: false } }), block({ allDay: true, startMin: 0, endMin: 1440 })]
    );
    expect(day.items.map((i) => `${i.time} ${i.title}`)).toEqual(['時間未定 鈴木 様', '終日 予定あり', '10:00〜11:00 山田 花子 様', '12:00〜13:00 昼休み', '14:00〜15:00 田中 様']);
    expect(day.items[2]).toMatchObject({ kind: 'reservation', sub: 'カット', staff: '佐藤', note: '' });
  });

  it('ほかの日の予約・予定は入れない。宿泊は、チェックアウトの日まで毎日入れる', () => {
    const days = buildCalendarPrintDays(['2026-12-10', '2026-12-11', '2026-12-12'], [ev({ kind: 'stay', endDate: '2026-12-11', startMin: null, endMin: null })], [block({ date: '2026-12-12' })]);
    expect(days.map((d) => d.items.length)).toEqual([1, 1, 1]);
    expect(days[0].items[0].time).toBe('宿泊');
    expect(days[2].items[0].kind).toBe('event');
  });

  it('保留中・キャンセルは印を付ける。件数にキャンセルは数えない', () => {
    const days = buildCalendarPrintDays(['2026-12-10'], [ev({ status: 'pending' }), ev({ id: 'c', cancelled: true, status: 'cancelled', startMin: 660, endMin: 720 })], []);
    expect(days[0].items.map((i) => i.note)).toEqual(['保留中', 'キャンセル']);
    expect(countPrintReservations(days)).toBe(1);
  });

  it('スタッフの予定はスタッフ名つき。同じ予定を 2 回出さない', () => {
    const b = block({ event: { id: 'e9', ref: 'staff:佐藤', title: '研修', memo: null, allDay: false, startDate: '2026-12-10', startTime: '12:00', endDate: '2026-12-10', endTime: '13:00', editable: true, recurring: false } });
    const [day] = buildCalendarPrintDays(['2026-12-10'], [], [], { 佐藤: [b, b], 鈴木: [b] });
    expect(day.items.map((i) => `${i.title} ${i.staff}`)).toEqual(['研修 佐藤', '研修 鈴木']);
  });
});
