import { describe, it, expect } from 'vitest';
import {
  RESERVATION_SCOPES,
  countReservationScopes,
  filterReservationList,
  groupReservationsByDay,
  reservationDayLabel,
  reservationDurationMinutes,
  reservationMenuText,
  reservationScopeOf,
  resolveReservationView,
  type ReservationListItem,
} from '../reservation-list';

const TODAY = '2026-12-02';

function r(id: string, date: string, time: string, extra: Partial<ReservationListItem> = {}): ReservationListItem {
  return { id, form_id: 'f1', reservation_date: date, reservation_time: time, status: 'confirmed', ...extra };
}

describe('reservationScopeOf', () => {
  it('今日から先の予約は「これから」', () => {
    expect(reservationScopeOf(r('a', '2026-12-02', '09:00'), TODAY)).toBe('upcoming');
    expect(reservationScopeOf(r('a', '2026-12-10', '09:00'), TODAY)).toBe('upcoming');
  });
  it('昨日までの予約は「過去」', () => {
    expect(reservationScopeOf(r('a', '2026-12-01', '23:00'), TODAY)).toBe('past');
  });
  it('キャンセルした予約は、日付に関係なく「キャンセル」', () => {
    expect(reservationScopeOf(r('a', '2026-12-10', '09:00', { status: 'cancelled' }), TODAY)).toBe('cancelled');
    expect(reservationScopeOf(r('a', '2026-11-10', '09:00', { status: 'cancelled' }), TODAY)).toBe('cancelled');
  });
  it('宿泊中の予約（チェックアウトが今日から先）は「これから」', () => {
    expect(reservationScopeOf(r('a', '2026-11-30', '15:00', { checkout_date: '2026-12-03' }), TODAY)).toBe('upcoming');
    expect(reservationScopeOf(r('a', '2026-11-28', '15:00', { checkout_date: '2026-12-01' }), TODAY)).toBe('past');
  });
  it('日付が日時の形（2026-12-02T00:00:00）でも日付で判定する', () => {
    expect(reservationScopeOf(r('a', '2026-12-02T00:00:00+09:00', '09:00'), TODAY)).toBe('upcoming');
  });
  it('日付の無い・形のおかしい予約は「過去」に入れる（一覧から消さない）', () => {
    expect(reservationScopeOf(r('a', '', '09:00'), TODAY)).toBe('past');
    expect(reservationScopeOf(r('a', 'abc', '09:00'), TODAY)).toBe('past');
  });
});

describe('countReservationScopes / filterReservationList', () => {
  const list = [
    r('a', '2026-12-02', '10:00'),
    r('b', '2026-12-05', '10:00', { form_id: 'f2', status: 'pending' }),
    r('c', '2026-12-01', '10:00', { status: 'completed' }),
    r('d', '2026-12-05', '12:00', { status: 'cancelled' }),
    r('e', '2026-12-06', '12:00', { form_id: '', is_external: true }),
  ];
  it('まとまりごとの件数を数える。「すべて」は全部', () => {
    expect(countReservationScopes(list, TODAY, 'all')).toEqual({ upcoming: 3, past: 1, cancelled: 1, all: 5 });
  });
  it('フォームで絞り込んだ件数を数える', () => {
    expect(countReservationScopes(list, TODAY, 'f2')).toEqual({ upcoming: 1, past: 0, cancelled: 0, all: 1 });
  });
  it('まとまりとフォームで絞り込む', () => {
    expect(filterReservationList(list, { scope: 'upcoming', formId: 'all', today: TODAY }).map((x) => x.id)).toEqual(['a', 'b', 'e']);
    expect(filterReservationList(list, { scope: 'cancelled', formId: 'all', today: TODAY }).map((x) => x.id)).toEqual(['d']);
    expect(filterReservationList(list, { scope: 'all', formId: 'f1', today: TODAY }).map((x) => x.id)).toEqual(['a', 'c', 'd']);
  });
  it('「外部の予約」で絞り込める', () => {
    expect(filterReservationList(list, { scope: 'all', formId: 'external', today: TODAY }).map((x) => x.id)).toEqual(['e']);
  });
  it('まとまりは 4 つ', () => {
    expect(RESERVATION_SCOPES.map((s) => s.id)).toEqual(['upcoming', 'past', 'cancelled', 'all']);
  });
});

describe('groupReservationsByDay', () => {
  it('「これから」は近い日から・早い時刻から並べる', () => {
    const groups = groupReservationsByDay(
      [r('c', '2026-12-05', '10:00'), r('b', '2026-12-02', '15:00'), r('a', '2026-12-02', '09:30')],
      { today: TODAY, order: 'asc' }
    );
    expect(groups.map((g) => g.date)).toEqual(['2026-12-02', '2026-12-05']);
    expect(groups[0].items.map((x) => x.id)).toEqual(['a', 'b']);
    expect(groups[0].label).toBe('今日');
    expect(groups[0].sub).toBe('12/2（水）');
  });
  it('「過去」は新しい日から。同じ日の中は早い時刻から', () => {
    const groups = groupReservationsByDay(
      [r('a', '2026-11-30', '09:00'), r('b', '2026-12-01', '15:00'), r('c', '2026-12-01', '10:00')],
      { today: TODAY, order: 'desc' }
    );
    expect(groups.map((g) => g.date)).toEqual(['2026-12-01', '2026-11-30']);
    expect(groups[0].items.map((x) => x.id)).toEqual(['c', 'b']);
    expect(groups[0].label).toBe('昨日');
  });
  it('時刻の無い予約は、その日の先頭に置く', () => {
    const groups = groupReservationsByDay([r('a', '2026-12-02', '10:00'), r('b', '2026-12-02', '')], { today: TODAY, order: 'asc' });
    expect(groups[0].items.map((x) => x.id)).toEqual(['b', 'a']);
  });
  it('日付の無い予約は「日付なし」にまとめて最後に置く', () => {
    const groups = groupReservationsByDay([r('a', '', '10:00'), r('b', '2026-12-02', '10:00')], { today: TODAY, order: 'asc' });
    expect(groups.map((g) => g.label)).toEqual(['今日', '日付なし']);
  });
  it('元の配列を並べ替えない', () => {
    const list = [r('c', '2026-12-05', '10:00'), r('a', '2026-12-02', '09:30')];
    groupReservationsByDay(list, { today: TODAY, order: 'asc' });
    expect(list.map((x) => x.id)).toEqual(['c', 'a']);
  });
});

describe('reservationDayLabel', () => {
  it('今日・明日・昨日は言葉で、ほかは月日と曜日', () => {
    expect(reservationDayLabel('2026-12-02', TODAY)).toEqual({ label: '今日', sub: '12/2（水）' });
    expect(reservationDayLabel('2026-12-03', TODAY)).toEqual({ label: '明日', sub: '12/3（木）' });
    expect(reservationDayLabel('2026-12-01', TODAY)).toEqual({ label: '昨日', sub: '12/1（火）' });
    expect(reservationDayLabel('2026-12-05', TODAY)).toEqual({ label: '12月5日（土）', sub: '' });
  });
  it('年が違うときは年も出す', () => {
    expect(reservationDayLabel('2027-01-03', TODAY)).toEqual({ label: '2027年1月3日（日）', sub: '' });
  });
});

describe('reservationMenuText / reservationDurationMinutes', () => {
  it('menu_name があればそれを使い、サブメニューを続ける', () => {
    expect(reservationMenuText({ ...r('a', TODAY, '10:00'), menu_name: 'カット', submenu_name: 'ロング' })).toBe('カット - ロング');
  });
  it('selected_menus の名前を「, 」でつなぐ', () => {
    expect(reservationMenuText({ ...r('a', TODAY, '10:00'), selected_menus: [{ menu_name: 'カット' }, { name: 'カラー' }] })).toBe('カット, カラー');
  });
  it('メニューが無ければ空文字', () => {
    expect(reservationMenuText(r('a', TODAY, '10:00'))).toBe('');
    expect(reservationMenuText({ ...r('a', TODAY, '10:00'), selected_menus: [{}] })).toBe('');
  });
  it('所要時間は合計時間 → メニューとオプションの合計 → 無ければ null', () => {
    expect(reservationDurationMinutes({ ...r('a', TODAY, '10:00'), customer_info: { total_duration: 90 } })).toBe(90);
    expect(
      reservationDurationMinutes({ ...r('a', TODAY, '10:00'), selected_menus: [{ duration: 60 }], selected_options: [{ duration: 15 }] })
    ).toBe(75);
    expect(reservationDurationMinutes(r('a', TODAY, '10:00'))).toBeNull();
  });
});

describe('resolveReservationView', () => {
  it('view が forms / analytics のときだけそれを返し、ほかは一覧', () => {
    expect(resolveReservationView('forms', true)).toBe('forms');
    expect(resolveReservationView('analytics', true)).toBe('analytics');
    expect(resolveReservationView('list', true)).toBe('list');
    expect(resolveReservationView(null, true)).toBe('list');
    expect(resolveReservationView('xxx', true)).toBe('list');
  });
  it('フォーム管理を出していない店舗では、forms は一覧になる', () => {
    expect(resolveReservationView('forms', false)).toBe('list');
    expect(resolveReservationView('analytics', false)).toBe('analytics');
  });
});

describe('sortReservationList', () => {
  it('日付ごとの並びと同じ順に 1 列にする（先頭から切り出しても近い予約が残る）', async () => {
    const { sortReservationList } = await import('../reservation-list');
    const list = [r('far', '2027-01-10', '10:00'), r('mid', '2026-12-05', '10:00'), r('near2', '2026-12-02', '15:00'), r('near1', '2026-12-02', '09:00')];
    expect(sortReservationList(list, { today: TODAY, order: 'asc' }).map((x) => x.id)).toEqual(['near1', 'near2', 'mid', 'far']);
    expect(sortReservationList(list, { today: TODAY, order: 'desc' }).map((x) => x.id)).toEqual(['far', 'mid', 'near1', 'near2']);
    expect(sortReservationList(list, { today: TODAY, order: 'asc' }).slice(0, 2).map((x) => x.id)).toEqual(['near1', 'near2']);
  });
});
