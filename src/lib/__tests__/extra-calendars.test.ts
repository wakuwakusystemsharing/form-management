/**
 * カレンダーのタブに出すマイカレンダー（選ぶ・説明の文・表示の切り替え）の純粋ロジック
 */
import { describe, expect, it } from 'vitest';
import {
  EXTRA_CALENDAR_MAX,
  EXTRA_CALENDAR_NOTE,
  formLinkNote,
  normalizeExtraCalendars,
  parseHiddenCalendarRefs,
  pickExtraCalendars,
  staffCalendarNote,
  storeCalendarNote,
  toggleHiddenCalendarRef,
} from '@/lib/extra-calendars';
import { buildEventCalendars, resolveEventCalendar, toEventTargets } from '@/lib/calendar-events';
import { buildCalendarColorMap } from '@/lib/calendar-colors';
import { extraCalendarKey } from '@/lib/calendar-view-service';

const key = (n: number) => n.toString(16).padStart(16, '0');

describe('保存してある一覧', () => {
  it('形のおかしい行・同じカレンダーは捨てる。10 個まで', () => {
    const list = normalizeExtraCalendars([
      { key: key(1), id: 'a@group.calendar.google.com', name: ' 個室A ' },
      { key: key(2), id: 'a@group.calendar.google.com', name: '重複' },
      { key: 'bad', id: 'b@group.calendar.google.com', name: 'x' },
      { key: key(3), id: '', name: 'x' },
      { key: key(4), id: 'c@group.calendar.google.com' },
      null,
    ]);
    expect(list).toEqual([
      { key: key(1), id: 'a@group.calendar.google.com', name: '個室A' },
      { key: key(4), id: 'c@group.calendar.google.com', name: 'マイカレンダー' },
    ]);
    expect(normalizeExtraCalendars(Array.from({ length: 20 }, (_, i) => ({ key: key(i + 1), id: `c${i}@x`, name: 'n' })))).toHaveLength(EXTRA_CALENDAR_MAX);
    expect(normalizeExtraCalendars(null)).toEqual([]);
  });
});

describe('選んだ名札 → 保存する一覧', () => {
  const available = [
    { key: key(1), id: 'store@x', name: '店舗' },
    { key: key(2), id: 'room-a@x', name: '個室A' },
    { key: key(3), id: 'room-b@x', name: '個室B' },
  ];

  it('Google アカウントにあるカレンダーだけ。すでに使っているカレンダーは保存しない', () => {
    const r = pickExtraCalendars([key(1), key(2), key(9), 'x', 5], available, new Set(['store@x']));
    expect(r).toEqual({ ok: true, value: [{ key: key(2), id: 'room-a@x', name: '個室A' }] });
  });

  it('空の一覧 = すべて外す。一覧でないものは受け付けない', () => {
    expect(pickExtraCalendars([], available, new Set())).toEqual({ ok: true, value: [] });
    expect(pickExtraCalendars('all', available, new Set()).ok).toBe(false);
  });

  it('10 個を超えると保存できない', () => {
    const many = Array.from({ length: 11 }, (_, i) => ({ key: key(i + 1), id: `c${i}@x`, name: `c${i}` }));
    expect(pickExtraCalendars(many.map((c) => c.key), many, new Set()).ok).toBe(false);
  });
});

describe('名札', () => {
  it('店舗ごとに変わり、カレンダーの ID を含まない', () => {
    const a = extraCalendarKey('storea', 'room-a@group.calendar.google.com');
    expect(a).toMatch(/^[a-f0-9]{16}$/);
    expect(a).toBe(extraCalendarKey('storea', 'room-a@group.calendar.google.com'));
    expect(a).not.toBe(extraCalendarKey('storeb', 'room-a@group.calendar.google.com'));
    expect(a).not.toContain('room');
  });
});

describe('「このカレンダーは〇〇予約フォームと連携しているカレンダーです」', () => {
  it('予約フォームの名前を出す。同じ名前は 1 回。4 つ以上は「ほか N つ」', () => {
    expect(formLinkNote(['カット予約'])).toBe('このカレンダーは「カット予約」予約フォームと連携しているカレンダーです');
    expect(formLinkNote(['A', 'B', 'A'])).toBe('このカレンダーは「A」「B」予約フォームと連携しているカレンダーです');
    expect(formLinkNote(['A', 'B', 'C', 'D', 'E'])).toBe('このカレンダーは「A」「B」「C」 ほか 2 つの予約フォームと連携しているカレンダーです');
    expect(formLinkNote([])).toBe('');
  });

  it('店舗のカレンダー・スタッフ・どことも連携していないカレンダー', () => {
    expect(storeCalendarNote(['カット予約'])).toContain('「カット予約」予約フォームと連携している');
    expect(storeCalendarNote([])).toContain('連携している予約フォームは、まだありません');
    expect(staffCalendarNote(['佐藤', '鈴木'])).toContain('スタッフ「佐藤」「鈴木」のカレンダー');
    expect(EXTRA_CALENDAR_NOTE).toContain('どの予約フォームとも連携していません');
  });

  it('カレンダーの一覧に説明が付く。同じマイカレンダーを使うフォームは、まとめて出す', () => {
    const calendars = buildEventCalendars({
      storeCalendarId: 'store@x',
      storeFormNames: ['カット予約'],
      formCalendars: [
        { formId: 'f1', formName: '個室A 予約', calendarId: 'room-a@x' },
        { formId: 'f2', formName: '個室A 体験', calendarId: 'room-a@x' },
      ],
      staffCalendars: [{ calendarId: 'sato@x', names: ['佐藤'] }],
      extraCalendars: [
        { key: key(7), calendarId: 'private@x', name: '打ち合わせ' },
        { key: key(8), calendarId: 'room-a@x', name: '個室A' },
      ],
    });
    expect(calendars.map((c) => c.ref)).toEqual(['store', 'form:f1', 'staff:佐藤', `extra:${key(7)}`]);
    expect(calendars[0].note).toBe('このカレンダーは「カット予約」予約フォームと連携しているカレンダーです');
    expect(calendars[1].note).toBe('このカレンダーは「個室A 予約」「個室A 体験」予約フォームと連携しているカレンダーです');
    expect(calendars[3]).toMatchObject({ kind: 'extra', label: '打ち合わせ', note: EXTRA_CALENDAR_NOTE });
    // 画面に返す形: 説明は入れる。カレンダーの ID は入れない
    const targets = toEventTargets(calendars);
    expect(targets[1].note).toContain('個室A 予約');
    expect(JSON.stringify(targets)).not.toContain('@x');
    // 足したカレンダーにも予定を入れられる（名札で引ける）。色も付く
    expect(resolveEventCalendar(calendars, `extra:${key(7)}`)?.calendarId).toBe('private@x');
    expect(buildCalendarColorMap(targets)[`extra:${key(7)}`]).not.toBeNull();
  });
});

describe('表示の切り替え（端末ごと）', () => {
  it('覚えている名札のうち、いまの一覧にあるものだけ', () => {
    expect(parseHiddenCalendarRefs('["store","extra:gone",5]', ['store', 'form:f1'])).toEqual(['store']);
    expect(parseHiddenCalendarRefs('こわれた値', ['store'])).toEqual([]);
    expect(parseHiddenCalendarRefs(null, ['store'])).toEqual([]);
  });

  it('チェックで出し入れ', () => {
    expect(toggleHiddenCalendarRef([], 'store')).toEqual(['store']);
    expect(toggleHiddenCalendarRef(['store', 'form:f1'], 'store')).toEqual(['form:f1']);
  });
});
