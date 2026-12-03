import { describe, expect, it } from 'vitest';
import {
  CALENDAR_EVENT_MAX_DAYS,
  NAS_EVENT_MARK,
  buildEventCalendars,
  buildGoogleEventBody,
  busyEventLabel,
  defaultEventInput,
  describeGoogleEvent,
  eventEditBlocker,
  isDraggableBusyEvent,
  movedEventInput,
  resolveEventCalendar,
  toEventTargets,
  validateCalendarEventInput,
  type GoogleEventDetail,
} from '@/lib/calendar-events';
import { addDays, busyBlocksFromGoogle } from '@/lib/reservation-calendar';

describe('カレンダーの名札（ref）', () => {
  const calendars = buildEventCalendars({
    storeCalendarId: 'store@group.calendar.google.com',
    formCalendars: [
      { formId: 'f1', formName: '個室A', calendarId: 'room-a@group.calendar.google.com' },
      { formId: 'f2', formName: '個室Aのコピー', calendarId: 'room-a@group.calendar.google.com' },
      { formId: 'f3', formName: '店舗と同じ', calendarId: 'store@group.calendar.google.com' },
    ],
    staffCalendars: [
      { calendarId: 'sato@example.com', names: ['佐藤', '佐藤（店長）'] },
      { calendarId: 'room-a@group.calendar.google.com', names: ['個室担当'] },
    ],
  });

  it('店舗 → フォームごと → スタッフ の順。同じカレンダーは 1 回だけ', () => {
    expect(calendars.map((c) => c.ref)).toEqual(['store', 'form:f1', 'staff:佐藤']);
    expect(calendars[2].label).toBe('佐藤・佐藤（店長）（スタッフ）');
  });

  it('画面に返す形には、カレンダーの ID を入れない', () => {
    const targets = toEventTargets(calendars);
    expect(JSON.stringify(targets)).not.toContain('@');
    expect(targets[2]).toMatchObject({ ref: 'staff:佐藤', kind: 'staff', label: '佐藤・佐藤（店長）（スタッフ）', names: ['佐藤', '佐藤（店長）'] });
  });

  it('その店舗の一覧に無い名札は引けない（カレンダーの ID をそのまま渡しても通らない）', () => {
    expect(resolveEventCalendar(calendars, 'store')?.calendarId).toBe('store@group.calendar.google.com');
    expect(resolveEventCalendar(calendars, 'form:f1')?.calendarId).toBe('room-a@group.calendar.google.com');
    expect(resolveEventCalendar(calendars, 'form:other')).toBeNull();
    expect(resolveEventCalendar(calendars, 'someone@example.com')).toBeNull();
    expect(resolveEventCalendar(calendars, '')).toBeNull();
    expect(resolveEventCalendar(calendars, null)).toBeNull();
    expect(buildEventCalendars({ storeCalendarId: '' })).toEqual([]);
  });
});

describe('validateCalendarEventInput', () => {
  it('時間のある予定: 時刻を HH:MM にそろえる', () => {
    const r = validateCalendarEventInput({ title: ' 休憩 ', all_day: false, start_date: '2026-12-10', start_time: '9:00', end_time: '10:30' });
    expect(r).toEqual({ ok: true, value: { title: '休憩', all_day: false, start_date: '2026-12-10', end_date: '2026-12-10', start_time: '09:00', end_time: '10:30' } });
  });

  it('終日: 時刻は入れない。終了日を省くと開始日と同じ', () => {
    const r = validateCalendarEventInput({ all_day: true, start_date: '2026-12-10', start_time: '09:00' });
    expect(r).toEqual({ ok: true, value: { all_day: true, start_date: '2026-12-10', end_date: '2026-12-10' } });
  });

  it('届かなかったタイトル・メモは値に入れない（変更のとき、そのままにするため）', () => {
    const r = validateCalendarEventInput({ all_day: true, start_date: '2026-12-10', memo: '' });
    expect(r.ok && 'title' in r.value).toBe(false);
    expect(r.ok && r.value.memo).toBe('');
  });

  it('おかしな入力は受け付けない', () => {
    const bad = (raw: unknown) => {
      const r = validateCalendarEventInput(raw);
      return r.ok ? null : r.error;
    };
    expect(bad(null)).toBe('日付を正しく入力してください');
    expect(bad({ all_day: true, start_date: '2026-02-30' })).toBe('日付を正しく入力してください');
    expect(bad({ all_day: true, start_date: '2026-12-10', end_date: '2026-12-09' })).toBe('終了は開始より後にしてください');
    expect(bad({ all_day: false, start_date: '2026-12-10', start_time: '10:00', end_time: '10:00' })).toBe('終了は開始より後にしてください');
    expect(bad({ all_day: false, start_date: '2026-12-10', start_time: '10:00' })).toBe('時刻を正しく入力してください');
    expect(bad({ all_day: true, start_date: '2026-12-10', end_date: addDays('2026-12-10', CALENDAR_EVENT_MAX_DAYS + 1) })).toContain('日までです');
  });

  it('日をまたぐ予定は、終了の時刻が開始より前でもよい', () => {
    expect(validateCalendarEventInput({ all_day: false, start_date: '2026-12-10', start_time: '22:00', end_date: '2026-12-11', end_time: '02:00' }).ok).toBe(true);
  });

  it('タイトル・メモは長さで切る', () => {
    const r = validateCalendarEventInput({ all_day: true, start_date: '2026-12-10', title: 'あ'.repeat(300), memo: 'い'.repeat(3000) });
    expect(r.ok && r.value.title?.length).toBe(100);
    expect(r.ok && r.value.memo?.length).toBe(1000);
  });
});

describe('buildGoogleEventBody', () => {
  it('作るとき: 日本時間で送り、このシステムから入れた印を付ける。タイトルが空なら「予定」', () => {
    const body = buildGoogleEventBody({ all_day: false, start_date: '2026-12-10', start_time: '09:00', end_date: '2026-12-10', end_time: '10:30', title: '' }, 'create');
    expect(body.summary).toBe('予定');
    expect(body.start).toEqual({ dateTime: '2026-12-10T09:00:00+09:00', timeZone: 'Asia/Tokyo', date: null });
    expect(body.end.dateTime).toBe('2026-12-10T10:30:00+09:00');
    expect(body.extendedProperties).toEqual({ private: { [NAS_EVENT_MARK]: '1' } });
  });

  it('終日: 終了日は 1 日足して送る（Google は「その日を含まない」）', () => {
    const body = buildGoogleEventBody({ all_day: true, start_date: '2026-12-30', end_date: '2026-12-31', title: '冬休み' }, 'create');
    expect(body.start).toEqual({ date: '2026-12-30', dateTime: null, timeZone: null });
    expect(body.end.date).toBe('2027-01-01');
  });

  it('変えるとき: 届かなかったタイトル・メモは送らない（元の内容を消さない）。印も付け直さない', () => {
    const body = buildGoogleEventBody({ all_day: true, start_date: '2026-12-10', end_date: '2026-12-10' }, 'update');
    expect('summary' in body).toBe(false);
    expect('description' in body).toBe(false);
    expect('extendedProperties' in body).toBe(false);
    expect(buildGoogleEventBody({ all_day: true, start_date: '2026-12-10', end_date: '2026-12-10', title: '外出', memo: '' }, 'update')).toMatchObject({ summary: '外出', description: '' });
  });
});

describe('describeGoogleEvent', () => {
  const timed: GoogleEventDetail = { id: 'e1', summary: '歯医者', description: '14 時に出る', start: { dateTime: '2026-12-10T05:00:00Z' }, end: { dateTime: '2026-12-10T06:30:00Z' } };

  it('中身を表示する店舗: タイトル・メモと、日本時間の日時を返す', () => {
    expect(describeGoogleEvent(timed, { ref: 'store', showTitles: true, canEdit: true })).toEqual({
      id: 'e1', ref: 'store', title: '歯医者', memo: '14 時に出る', allDay: false, startDate: '2026-12-10', startTime: '14:00', endDate: '2026-12-10', endTime: '15:30', editable: true, recurring: false, color: null,
    });
  });

  it('中身を表示しない店舗: タイトル・メモを返さない', () => {
    const info = describeGoogleEvent(timed, { ref: 'store', showTitles: false, canEdit: true });
    expect(info?.title).toBeNull();
    expect(info?.memo).toBeNull();
    expect(JSON.stringify(info)).not.toContain('歯医者');
    expect(busyEventLabel(info)).toBe('予定あり');
  });

  it('このシステムから入れた予定は、表示しない店舗でも中身を返す', () => {
    const nas = { ...timed, extendedProperties: { private: { [NAS_EVENT_MARK]: '1' } } };
    expect(describeGoogleEvent(nas, { ref: 'store', showTitles: false, canEdit: false })?.title).toBe('歯医者');
  });

  it('終日: 終了日は「その日を含む」最後の日に直す', () => {
    const info = describeGoogleEvent({ id: 'e2', summary: '冬休み', start: { date: '2026-12-30' }, end: { date: '2027-01-01' } }, { ref: 'store', showTitles: true, canEdit: true });
    expect(info).toMatchObject({ allDay: true, startDate: '2026-12-30', endDate: '2026-12-31', startTime: null, endTime: null });
  });

  it('外部の予約サイトから入った予約: 媒体とお名前を付け、変更はできない', () => {
    const info = describeGoogleEvent(timed, { ref: 'store', showTitles: false, canEdit: true, external: { source: 'salonboard', name: '田中', menu: 'カット', staff: '' } });
    expect(info?.editable).toBe(false);
    expect(busyEventLabel(info)).toBe('ホットペッパー 田中 様');
  });

  it('くり返しの予定の 1 回ぶん・読めない予定', () => {
    expect(describeGoogleEvent({ ...timed, recurringEventId: 'base' }, { ref: 'store', showTitles: true, canEdit: true })?.recurring).toBe(true);
    expect(describeGoogleEvent({ summary: 'ID なし', start: { date: '2026-12-10' } }, { ref: 'store', showTitles: true, canEdit: true })).toBeNull();
    expect(describeGoogleEvent({ id: 'x' }, { ref: 'store', showTitles: true, canEdit: true })).toBeNull();
  });
});

describe('busyBlocksFromGoogle に予定の中身を付ける', () => {
  const events: GoogleEventDetail[] = [
    { id: 'e1', summary: '外出', start: { dateTime: '2026-12-10T13:00:00+09:00' }, end: { dateTime: '2026-12-10T14:00:00+09:00' } },
    { id: 'e2', summary: '研修', start: { date: '2026-12-11' }, end: { date: '2026-12-13' } },
  ];

  it('describe を渡すと、日ごとに分けた帯すべてに同じ予定が付く', () => {
    const blocks = busyBlocksFromGoogle(events, { from: '2026-12-10', to: '2026-12-12', describe: (ev) => describeGoogleEvent(ev, { ref: 'store', showTitles: true, canEdit: true }) });
    expect(blocks.map((b) => [b.date, b.event?.id])).toEqual([['2026-12-10', 'e1'], ['2026-12-11', 'e2'], ['2026-12-12', 'e2']]);
  });

  it('describe を渡さない・null を返すときは、今までどおり中身の無い帯', () => {
    expect(busyBlocksFromGoogle(events, { from: '2026-12-10', to: '2026-12-12' }).every((b) => !('event' in b))).toBe(true);
    expect(busyBlocksFromGoogle(events, { from: '2026-12-10', to: '2026-12-12', describe: () => null }).every((b) => !('event' in b))).toBe(true);
  });
});

describe('eventEditBlocker', () => {
  const ev: GoogleEventDetail = { id: 'e1', summary: '外出', start: { date: '2026-12-10' } };
  const free = { isReservation: false, isExternal: false };

  it('ふつうの予定は変更できる', () => {
    expect(eventEditBlocker(ev, free)).toBeNull();
  });

  it('予約・外部予約・営業日・消えた予定は変更できない', () => {
    expect(eventEditBlocker(ev, { isReservation: true, isExternal: false })).toContain('予約です');
    expect(eventEditBlocker(ev, { isReservation: false, isExternal: true })).toContain('外部の予約サイト');
    expect(eventEditBlocker({ ...ev, summary: '営業日 10-19' }, free)).toContain('営業日');
    expect(eventEditBlocker(null, free)).toContain('見つかりません');
    expect(eventEditBlocker({ ...ev, status: 'cancelled' }, free)).toContain('見つかりません');
  });
});

describe('ドラッグで動かす・新しく入れる', () => {
  const info = describeGoogleEvent({ id: 'e1', summary: '外出', start: { dateTime: '2026-12-10T13:00:00+09:00' }, end: { dateTime: '2026-12-10T14:30:00+09:00' } }, { ref: 'store', showTitles: true, canEdit: true })!;

  it('長さを変えずに動かす。タイトル・メモは送らない', () => {
    expect(movedEventInput(info, '2026-12-12', 9 * 60 + 15)).toEqual({ all_day: false, start_date: '2026-12-12', start_time: '09:15', end_date: '2026-12-12', end_time: '10:45' });
    // 1 日の終わりからはみ出さない
    // 1 日の終わりからはみ出さない。24:00 に終わるときは、次の日の 00:00 として送る（そのまま保存できる形）
    const late = movedEventInput(info, '2026-12-12', 23 * 60 + 30);
    expect(late).toEqual({ all_day: false, start_date: '2026-12-12', start_time: '22:30', end_date: '2026-12-13', end_time: '00:00' });
    expect(validateCalendarEventInput(late).ok).toBe(true);
  });

  it('動かせるのは、変更できる・1 日の中に収まる・時間の決まった予定だけ', () => {
    expect(isDraggableBusyEvent(info)).toBe(true);
    expect(isDraggableBusyEvent({ ...info, editable: false })).toBe(false);
    expect(isDraggableBusyEvent({ ...info, allDay: true, startTime: null, endTime: null })).toBe(false);
    expect(isDraggableBusyEvent({ ...info, endDate: '2026-12-11' })).toBe(false);
    expect(isDraggableBusyEvent(null)).toBe(false);
    expect(movedEventInput({ ...info, editable: false }, '2026-12-12', 600)).toBeNull();
  });

  it('新しい予定の初期値: 押した所から 1 時間。時刻が無ければ終日', () => {
    expect(defaultEventInput('2026-12-10', 14 * 60 + 30)).toMatchObject({ all_day: false, start_time: '14:30', end_time: '15:30', start_date: '2026-12-10', end_date: '2026-12-10' });
    expect(defaultEventInput('2026-12-10', null)).toMatchObject({ all_day: true, start_date: '2026-12-10', end_date: '2026-12-10' });
  });
});

// ---------------------------------------------------------------------------
// くり返しの予定
// ---------------------------------------------------------------------------
import { buildRecurrenceRule, buildSeriesUpdateBody, describeEventRepeat, parseEventScope, validateEventRepeat } from '@/lib/calendar-events';

describe('くり返しの予定', () => {
  // 2026-12-07 は月曜日
  const timed = { all_day: false, start_date: '2026-12-07', start_time: '12:00', end_date: '2026-12-07', end_time: '13:00' };
  const allDay = { all_day: true, start_date: '2026-12-07', end_date: '2026-12-07' };

  it('くり返しなし', () => {
    expect(validateEventRepeat(undefined, timed)).toEqual({ ok: true, value: null });
    const v = validateCalendarEventInput({ ...timed });
    expect(v.ok && v.value.repeat).toBeUndefined();
  });

  it('毎週: 開始日の曜日は必ず入る。おかしな曜日は捨てる', () => {
    const r = validateEventRepeat({ freq: 'weekly', weekdays: [4, 9, 'x', 4] }, timed);
    expect(r).toEqual({ ok: true, value: { freq: 'weekly', weekdays: [1, 4] } });
    expect(validateEventRepeat({ freq: 'weekly' }, timed)).toEqual({ ok: true, value: { freq: 'weekly', weekdays: [1] } });
  });

  it('種類・終わりの日を確かめる', () => {
    expect(validateEventRepeat({ freq: 'yearly' }, timed).ok).toBe(false);
    expect(validateEventRepeat({ freq: 'daily', until: '2026-12-01' }, timed).ok).toBe(false);
    expect(validateEventRepeat({ freq: 'daily', until: '2031-01-01' }, timed).ok).toBe(false);
    expect(validateEventRepeat({ freq: 'daily', until: 'abc' }, timed).ok).toBe(false);
    expect(validateEventRepeat({ freq: 'daily', until: '2027-03-31' }, timed)).toEqual({ ok: true, value: { freq: 'daily', until: '2027-03-31' } });
  });

  it('2 日以上にまたがる予定は、くり返しにできない', () => {
    expect(validateEventRepeat({ freq: 'daily' }, { all_day: true, start_date: '2026-12-07', end_date: '2026-12-08' }).ok).toBe(false);
    expect(validateEventRepeat({ freq: 'daily' }, { all_day: false, start_date: '2026-12-07', end_date: '2026-12-08' }).ok).toBe(true);
    expect(validateEventRepeat({ freq: 'daily' }, { all_day: false, start_date: '2026-12-07', end_date: '2026-12-09' }).ok).toBe(false);
  });

  it('Google に送る決まり（RRULE）', () => {
    expect(buildRecurrenceRule({ freq: 'daily' }, timed)).toBe('RRULE:FREQ=DAILY');
    expect(buildRecurrenceRule({ freq: 'weekly', weekdays: [1, 4] }, timed)).toBe('RRULE:FREQ=WEEKLY;BYDAY=MO,TH');
    expect(buildRecurrenceRule({ freq: 'monthly', until: '2027-03-31' }, timed)).toBe('RRULE:FREQ=MONTHLY;UNTIL=20270331T145959Z');
    expect(buildRecurrenceRule({ freq: 'weekly', until: '2027-03-31' }, allDay)).toBe('RRULE:FREQ=WEEKLY;BYDAY=MO;UNTIL=20270331');
  });

  it('入れるときだけ、くり返しを付ける', () => {
    const v = validateCalendarEventInput({ ...timed, title: '昼休み', repeat: { freq: 'weekly', weekdays: [2] } });
    if (!v.ok) throw new Error(v.error);
    expect(buildGoogleEventBody(v.value, 'create').recurrence).toEqual(['RRULE:FREQ=WEEKLY;BYDAY=MO,TU']);
    expect(buildGoogleEventBody(v.value, 'update').recurrence).toBeUndefined();
  });

  it('画面に出す文', () => {
    expect(describeEventRepeat({ freq: 'weekly', weekdays: [1, 4] }, '2026-12-07')).toBe('毎週 月・木');
    expect(describeEventRepeat({ freq: 'monthly', until: '2027-03-31' }, '2026-12-07')).toBe('毎月 7 日（2027/3/31 まで）');
    expect(describeEventRepeat({ freq: 'daily' }, '2026-12-07')).toBe('毎日');
  });

  it('範囲の指定: all のほかは「この日だけ」', () => {
    expect(parseEventScope('all')).toBe('all');
    expect(parseEventScope('following')).toBe('one');
    expect(parseEventScope(undefined)).toBe('one');
  });

  it('くり返しのすべてを変える: 日付は元の予定のまま、時刻・タイトルだけ変える', () => {
    const master = { id: 'm1', start: { dateTime: '2026-11-02T12:00:00+09:00' }, end: { dateTime: '2026-11-02T13:00:00+09:00' } };
    const r = buildSeriesUpdateBody(master, { ...timed, start_time: '12:30', end_time: '13:30', title: '昼休み' });
    if (!r.ok) throw new Error(r.error);
    expect(r.body.start?.dateTime).toBe('2026-11-02T12:30:00+09:00');
    expect(r.body.end?.dateTime).toBe('2026-11-02T13:30:00+09:00');
    expect(r.body.summary).toBe('昼休み');
    expect('description' in r.body).toBe(false);
  });

  it('くり返しのすべてを変える: 終日は日付を送らない。終日 ↔ 時間あり は切り替えられない', () => {
    const master = { id: 'm1', start: { date: '2026-11-02' }, end: { date: '2026-11-03' } };
    const r = buildSeriesUpdateBody(master, { ...allDay, memo: '定休日' });
    expect(r).toEqual({ ok: true, body: { description: '定休日' } });
    expect(buildSeriesUpdateBody(master, timed).ok).toBe(false);
  });
});
