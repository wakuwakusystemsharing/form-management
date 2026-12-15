/**
 * 店舗管理者ページのダッシュボードの計算（今日の予約・明日からの 1 週間・今月の数字・対応が必要なもの）
 */
import { describe, expect, it } from 'vitest';
import {
  DASHBOARD_WEEK_ROWS,
  buildDashboardTodos,
  buildStoreDashboard,
  dashboardHeadline,
  type DashboardReservation,
} from '@/lib/store-dashboard';
import { groupStoreAdminNav, splitBottomNav } from '@/lib/store-admin-tabs';

// 2026-12-02（水）14:10（日本時間）
const NOW = new Date('2026-12-02T05:10:00Z');

let seq = 0;
function rsv(patch: Partial<DashboardReservation>): DashboardReservation {
  seq += 1;
  return {
    id: `r${String(seq).padStart(3, '0')}`,
    status: 'confirmed',
    reservation_date: '2026-12-02',
    reservation_time: '10:00',
    customer_name: 'お客様',
    selected_menus: [{ menu_name: 'カット', price: 4000 }],
    selected_options: [],
    customer_info: { total_duration: 60 },
    ...patch,
  } as DashboardReservation;
}

function build(reservations: DashboardReservation[], extra: Partial<Parameters<typeof buildStoreDashboard>[0]> = {}) {
  return buildStoreDashboard({ now: NOW, storeName: 'テスト店', reservations, upcoming: reservations, customers: [], notes: {}, waitlistToday: 0, ...extra });
}

describe('今日の予約', () => {
  it('時刻順に並べ、終わった予約・次の予約・これからの予約を分ける', () => {
    const d = build([
      rsv({ reservation_time: '18:30', customer_name: '小林' }),
      rsv({ reservation_time: '10:00', customer_name: '田中' }),
      rsv({ reservation_time: '14:00', customer_name: '鈴木', customer_info: { total_duration: 90 } }),
      rsv({ reservation_time: '13:30', customer_name: '山本', customer_info: { total_duration: 30 } }),
    ]);
    expect(d.today.rows.map((r) => [r.time, r.name, r.phase])).toEqual([
      ['10:00', '田中', 'done'],
      ['13:30', '山本', 'done'],
      // 14:10 の時点で、14:00 から 90 分の予約はまだ終わっていない
      ['14:00', '鈴木', 'next'],
      ['18:30', '小林', 'later'],
    ]);
    expect(d.today.count).toBe(4);
    expect(d.today.rows[2].duration).toBe(90);
  });

  it('キャンセルした予約・ほかの日の予約は入れない。状態を持つ', () => {
    const d = build([
      rsv({ reservation_time: '15:00', status: 'pending' }),
      rsv({ reservation_time: '16:00', status: 'cancelled' }),
      rsv({ reservation_time: '16:00', reservation_date: '2026-12-03' }),
    ]);
    expect(d.today.rows.map((r) => r.status)).toEqual(['pending']);
  });

  it('しるし（新規・VIP・誕生月・注意あり）と申し送りを付ける。注意の中身は載せない', () => {
    const d = build([rsv({ reservation_time: '15:00', customer_id: 'c1', customer_name: '伊藤' })], {
      customers: [{ id: 'c1', name: '伊藤', total_visits: 12, total_spent: 1000, birthday: '1990-12-24', allergies: 'ジアミン', medical_history: null }],
      notes: { c1: '襟足は短め' },
    });
    const row = d.today.rows[0];
    expect(row.marks).toEqual(['vip', 'birthday']);
    expect(row.caution).toBe(true);
    expect(row.note).toBe('襟足は短め');
    expect(JSON.stringify(d)).not.toContain('ジアミン');
  });

  it('申し送りを出さない店舗では、申し送りを載せない', () => {
    const d = build([rsv({ customer_id: 'c1' })], { customers: [{ id: 'c1', total_visits: 3 }], notes: { c1: 'メモ' }, includeNotes: false });
    expect(d.today.rows[0].note).toBeNull();
  });

  it('時刻の無い予約は最後に置き、終わった扱いにしない', () => {
    const d = build([rsv({ reservation_time: null }), rsv({ reservation_time: '09:00' })]);
    expect(d.today.rows.map((r) => [r.time, r.phase])).toEqual([
      ['09:00', 'done'],
      ['', 'later'],
    ]);
  });

  it('今日の日時への空き待ちの件数を持つ', () => {
    expect(build([], { waitlistToday: 2 }).today.waitlist_count).toBe(2);
  });
});

describe('見出し', () => {
  it('次の予約があるとき', () => {
    const d = build([rsv({ reservation_time: '09:00' }), rsv({ reservation_time: '17:00', customer_name: '渡辺 健' })]);
    expect(dashboardHeadline(d)).toEqual({ lead: '今日の予約は', count: '2 件', tail: '。次は 17:00 の 渡辺 健 様です' });
  });
  it('すべて終わったとき / 予約が無いとき', () => {
    expect(dashboardHeadline(build([rsv({ reservation_time: '09:00' })]))).toEqual({ lead: '今日の予約は', count: '1 件', tail: '。すべて終わりました' });
    expect(dashboardHeadline(build([]))).toEqual({ lead: '今日の予約は', count: 'ありません', tail: '' });
  });
});

describe('明日からの 1 週間', () => {
  it('明日から 7 日ぶん。件数と、時刻順の予約（多い日は残りの件数）', () => {
    const many = Array.from({ length: DASHBOARD_WEEK_ROWS + 3 }, (_, i) => rsv({ reservation_date: '2026-12-04', reservation_time: `${String(9 + i).padStart(2, '0')}:00`, customer_name: `客${i}` }));
    const d = build([
      rsv({ reservation_date: '2026-12-03', reservation_time: '13:00', customer_name: '松本' }),
      rsv({ reservation_date: '2026-12-03', reservation_time: '10:00', customer_name: '佐々木' }),
      rsv({ reservation_date: '2026-12-03', reservation_time: '11:00', status: 'cancelled' }),
      rsv({ reservation_date: '2026-12-10', reservation_time: '10:00' }),
      ...many,
    ]);
    expect(d.week.map((w) => w.date)).toEqual(['2026-12-03', '2026-12-04', '2026-12-05', '2026-12-06', '2026-12-07', '2026-12-08', '2026-12-09']);
    expect(d.week.map((w) => w.weekday)).toEqual([4, 5, 6, 0, 1, 2, 3]);
    expect(d.week[0].count).toBe(2);
    expect(d.week[0].rows.map((r) => r.name)).toEqual(['佐々木', '松本']);
    expect(d.week[1].count).toBe(DASHBOARD_WEEK_ROWS + 3);
    expect(d.week[1].rows.length).toBe(DASHBOARD_WEEK_ROWS);
    expect(d.week[1].more).toBe(3);
    expect(d.week[2].count).toBe(0);
  });

  it('月をまたいでも日付がずれない', () => {
    const d = buildStoreDashboard({ now: new Date('2026-12-29T03:00:00Z'), storeName: '店', reservations: [], upcoming: [], customers: [], notes: {}, waitlistToday: 0 });
    expect(d.week.map((w) => w.date)).toEqual(['2026-12-30', '2026-12-31', '2027-01-01', '2027-01-02', '2027-01-03', '2027-01-04', '2027-01-05']);
  });
});

describe('今月の数字（今日まで）', () => {
  const all = [
    // 今月（今日まで）: 予約 2 件・キャンセル 1 件
    rsv({ reservation_date: '2026-12-01', customer_phone: '090-1', selected_menus: [{ menu_name: 'カット', price: 4000 }] }),
    rsv({ reservation_date: '2026-12-02', customer_phone: '090-2', selected_menus: [{ menu_name: 'カラー', price: 6000 }] }),
    rsv({ reservation_date: '2026-12-02', customer_phone: '090-3', status: 'cancelled' }),
    // 今月のこれからの予約: 数字には入れず、日ごとのグラフには入れる
    rsv({ reservation_date: '2026-12-20', customer_phone: '090-4' }),
    // 先月の同じ日まで: 1 件。先月の 3 日以降は比べる相手に入れない
    rsv({ reservation_date: '2026-11-02', customer_phone: '090-1', selected_menus: [{ menu_name: 'カット', price: 5000 }] }),
    rsv({ reservation_date: '2026-11-15', customer_phone: '090-5' }),
  ];

  it('予約数・売上・キャンセル・新規のお客様と、先月の同じ日までとの差', () => {
    const m = build(all).month;
    expect(m.month).toBe('2026-12');
    expect(m.through_day).toBe(2);
    expect(m.reservations).toBe(2);
    expect(m.revenue).toBe(10000);
    expect(m.cancelled).toBe(1);
    expect(m.cancel_rate).toBe(33.3);
    // 090-1 は先月も予約しているので、新規は 090-2 の 1 人
    expect(m.new_customers).toBe(1);
    expect(m.prev).toEqual({ reservations: 1, revenue: 5000, new_customers: 1 });
  });

  it('日ごとの予約数は、月の日数ぶん（これからの予約も入れる・キャンセルは除く）', () => {
    const m = build(all).month;
    expect(m.daily.length).toBe(31);
    expect(m.daily[0]).toBe(1);
    expect(m.daily[1]).toBe(1);
    expect(m.daily[19]).toBe(1);
    expect(m.daily.reduce((a, b) => a + b, 0)).toBe(3);
  });

  it('先月のほうが日数が少ない月末は、先月の末日までと比べる', () => {
    const d = buildStoreDashboard({
      now: new Date('2026-03-31T03:00:00Z'),
      storeName: '店',
      reservations: [rsv({ reservation_date: '2026-02-28' }), rsv({ reservation_date: '2026-03-31' })],
      upcoming: [],
      customers: [],
      notes: {},
      waitlistToday: 0,
    });
    expect(d.month.prev.reservations).toBe(1);
    expect(d.month.reservations).toBe(1);
  });
});

describe('対応が必要なもの', () => {
  it('保留中の予約は、今日からの・キャンセルしていない予約を数える', () => {
    const d = build([
      rsv({ status: 'pending', reservation_date: '2026-12-02' }),
      rsv({ status: 'pending', reservation_date: '2026-12-09' }),
      rsv({ status: 'pending', reservation_date: '2026-12-01' }),
      rsv({ status: 'confirmed', reservation_date: '2026-12-05' }),
    ]);
    expect(d.pending).toBe(2);
  });

  it('その店舗に出しているタブのものだけを、数のあるものだけ並べる', () => {
    const all = buildDashboardTodos({ pending: 2, chatUnread: 3, wallPending: 1, wallReview: 1, waitlistToday: 2 }, ['dashboard', 'reservations', 'chat', 'walls']);
    expect(all.map((t) => [t.id, t.count, t.tab])).toEqual([
      ['pending', 2, 'reservations'],
      ['chat', 3, 'chat'],
      ['wall', 2, 'walls'],
      ['waitlist', 2, 'reservations'],
    ]);
    expect(all[2].detail).toBe('承認待ち 1 件 / 通報で確認待ち 1 件');
    // タブを出していない店舗には出さない
    expect(buildDashboardTodos({ pending: 2, chatUnread: 3, wallPending: 1, wallReview: 0, waitlistToday: 2 }, ['dashboard', 'customers']).length).toBe(0);
    // 数が 0 のものは出さない
    expect(buildDashboardTodos({ pending: 0, chatUnread: 0, wallPending: 0, wallReview: 0, waitlistToday: 0 }, ['reservations', 'chat', 'walls'])).toEqual([]);
  });
});

describe('メニューのまとまり', () => {
  it('出しているタブだけを、まとまりごとに並べる。空のまとまりは出さない', () => {
    const groups = groupStoreAdminNav(['dashboard', 'reservations', 'calendar', 'customers', 'chat', 'surveys', 'lotteries', 'walls', 'broadcasts', 'linemessages', 'richmenu', 'guide', 'settings']);
    expect(groups.map((g) => [g.label, g.ids])).toEqual([
      ['毎日', ['dashboard', 'calendar', 'reservations', 'chat']],
      ['お客様', ['customers', 'surveys']],
      ['集客', ['broadcasts', 'linemessages', 'richmenu', 'lotteries', 'walls']],
      ['そのほか', ['guide', 'settings']],
    ]);
    expect(groupStoreAdminNav(['dashboard', 'settings']).map((g) => g.label)).toEqual(['毎日', 'そのほか']);
  });

  it('スマホの下のメニュー: 先頭の 4 つ + 残りは「その他」。5 つ以下ならすべて並べる', () => {
    const s = splitBottomNav(['dashboard', 'reservations', 'calendar', 'customers', 'chat', 'surveys', 'settings']);
    expect(s.main).toEqual(['dashboard', 'calendar', 'reservations', 'chat']);
    expect(s.rest).toEqual(['customers', 'surveys', 'settings']);
    expect(splitBottomNav(['dashboard', 'reservations', 'customers', 'surveys', 'settings'])).toEqual({ main: ['dashboard', 'reservations', 'customers', 'surveys', 'settings'], rest: [] });
  });
});
