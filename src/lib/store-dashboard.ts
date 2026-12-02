/**
 * 店舗管理者ページのダッシュボードの計算（純粋ロジック。Vitest 対象）
 *
 * - 今日の予約: 朝の「今日の予約まとめ」と同じ行（しるし・注意あり・申し送り）に、状態と「終わった / 次 / これから」を足す
 * - 明日からの 1 週間: 日ごとの件数と、時刻順の予約
 * - 今月の数字: 「今日まで」の予約数・売上・キャンセル・新規のお客様を、先月の同じ日までと比べる
 * - 日付は文字列（YYYY-MM-DD）のまま、日本時間で計算する
 */
import { isCancelledReservation } from '@/lib/reservation-analytics';
import { addDays, addMonths, jstNowMinutes, jstToday, weekdayOf } from '@/lib/reservation-calendar';
import {
  buildMorningDigest,
  computeMonthlyReport,
  type DigestCustomer,
  type DigestReservation,
  type MorningDigestRow,
  type ReportReservation,
} from '@/lib/store-digest';
import type { StoreAdminNavId } from '@/lib/store-admin-tabs';

/** 明日からの 1 週間で、1 日に出す予約の数（残りは「ほか N 件」） */
export const DASHBOARD_WEEK_ROWS = 5;
export const DASHBOARD_WEEK_DAYS = 7;
/** 所要時間が分からない予約の長さ（分） */
const DEFAULT_DURATION = 60;

export type DashboardReservation = DigestReservation & ReportReservation;

/** done = 終わった / next = 次（いま対応中を含む）/ later = これから */
export type DashboardPhase = 'done' | 'next' | 'later';

export interface DashboardTodayRow extends MorningDigestRow {
  status: string;
  /** 所要時間（分） */
  duration: number;
  phase: DashboardPhase;
}

export interface DashboardWeekDay {
  date: string;
  /** 曜日（0 = 日 … 6 = 土） */
  weekday: number;
  count: number;
  rows: Array<{ reservation_id: string; time: string; name: string; menu: string }>;
  /** rows に入りきらなかった件数 */
  more: number;
}

export interface DashboardMonth {
  month: string;
  /** 今日が何日か（数字は 1 日 〜 この日まで） */
  through_day: number;
  reservations: number;
  revenue: number;
  cancelled: number;
  /** キャンセル率（%。小数 1 桁。予約が無ければ null） */
  cancel_rate: number | null;
  new_customers: number;
  /** 先月の同じ日まで */
  prev: { reservations: number; revenue: number; new_customers: number };
  /** その月の日ごとの予約数（1 日 〜 月末。これからの予約も入れる。キャンセルは除く） */
  daily: number[];
}

export interface StoreDashboard {
  date: string;
  store_name: string;
  today: { count: number; rows: DashboardTodayRow[]; waitlist_count: number };
  week: DashboardWeekDay[];
  month: DashboardMonth;
  /** 保留中の予約（今日から先・キャンセルを除く） */
  pending: number;
}

const dateOf = (r: { reservation_date?: string | null }): string => (typeof r.reservation_date === 'string' ? r.reservation_date.slice(0, 10) : '');

function minutesOf(time: string): number | null {
  const m = /^(\d{1,2}):(\d{2})/.exec(time);
  return m ? Number(m[1]) * 60 + Number(m[2]) : null;
}

function durationOf(r: DashboardReservation | undefined): number {
  const v = Number((r?.customer_info as Record<string, unknown> | null | undefined)?.total_duration);
  return Number.isFinite(v) && v > 0 ? Math.round(v) : DEFAULT_DURATION;
}

export function buildStoreDashboard(input: {
  now: Date;
  storeName: string;
  /** 店舗のすべての予約（今月の数字・保留中の件数に使う） */
  reservations: ReportReservation[];
  /** 今日 〜 7 日後の予約（お名前・メニューを持つ行） */
  upcoming: DashboardReservation[];
  customers: DigestCustomer[];
  /** 顧客 ID → 未確認の申し送り */
  notes: Record<string, string>;
  waitlistToday: number;
  /** 申し送りを載せるか（顧客詳細の予約履歴を出していない店舗では載せない） */
  includeNotes?: boolean;
}): StoreDashboard {
  const today = jstToday(input.now);
  const nowMin = jstNowMinutes(input.now);
  const byId = new Map(input.upcoming.map((r) => [r.id, r]));
  const notes = input.includeNotes === false ? {} : input.notes;

  // 今日
  const digest = buildMorningDigest({ date: today, storeName: input.storeName, reservations: input.upcoming, customers: input.customers, notes, waitlistCount: input.waitlistToday });
  let nextFound = false;
  const todayRows = digest.rows.map((row): DashboardTodayRow => {
    const source = byId.get(row.reservation_id);
    const duration = durationOf(source);
    const start = minutesOf(row.time);
    let phase: DashboardPhase = 'later';
    if (start !== null && start + duration <= nowMin) phase = 'done';
    else if (start !== null && !nextFound) {
      phase = 'next';
      nextFound = true;
    }
    return { ...row, status: typeof source?.status === 'string' && source.status ? source.status : 'confirmed', duration, phase };
  });

  // 明日からの 1 週間
  const week: DashboardWeekDay[] = [];
  for (let i = 1; i <= DASHBOARD_WEEK_DAYS; i += 1) {
    const date = addDays(today, i);
    const rows = buildMorningDigest({ date, storeName: input.storeName, reservations: input.upcoming, customers: [], notes: {}, waitlistCount: 0 }).rows;
    week.push({
      date,
      weekday: weekdayOf(date),
      count: rows.length,
      rows: rows.slice(0, DASHBOARD_WEEK_ROWS).map((r) => ({ reservation_id: r.reservation_id, time: r.time, name: r.name, menu: r.menu })),
      more: Math.max(0, rows.length - DASHBOARD_WEEK_ROWS),
    });
  }

  // 今月（今日まで）と、先月の同じ日まで
  const month = today.slice(0, 7);
  const prevDay = addMonths(today, -1);
  const current = computeMonthlyReport(
    input.reservations.filter((r) => dateOf(r) <= today),
    month
  );
  const prev = computeMonthlyReport(
    input.reservations.filter((r) => dateOf(r) <= prevDay),
    prevDay.slice(0, 7)
  );
  const days = Number(addDays(addMonths(`${month}-01`, 1), -1).slice(8, 10));
  const daily = Array.from({ length: days }, () => 0);
  let pending = 0;
  for (const r of input.reservations) {
    if (isCancelledReservation(r)) continue;
    const d = dateOf(r);
    if (d.slice(0, 7) === month) {
      const idx = Number(d.slice(8, 10)) - 1;
      if (idx >= 0 && idx < days) daily[idx] += 1;
    }
    if (r.status === 'pending' && d >= today) pending += 1;
  }

  return {
    date: today,
    store_name: input.storeName,
    today: { count: todayRows.length, rows: todayRows, waitlist_count: digest.waitlist_count },
    week,
    month: {
      month,
      through_day: Number(today.slice(8, 10)),
      reservations: current.reservations,
      revenue: current.revenue,
      cancelled: current.cancelled,
      cancel_rate: current.cancel_rate,
      new_customers: current.new_customers,
      prev: { reservations: prev.reservations, revenue: prev.revenue, new_customers: prev.new_customers },
      daily,
    },
    pending,
  };
}

/** 見出し（「今日の予約は」+「6 件」+「。次は 14:00 の 鈴木 様です」） */
export function dashboardHeadline(d: Pick<StoreDashboard, 'today'>): { lead: string; count: string; tail: string } {
  const lead = '今日の予約は';
  if (d.today.count === 0) return { lead, count: 'ありません', tail: '' };
  const next = d.today.rows.find((r) => r.phase === 'next');
  const count = `${d.today.count} 件`;
  if (next) return { lead, count, tail: `。次は ${next.time} の ${next.name} 様です` };
  if (d.today.rows.every((r) => r.phase === 'done')) return { lead, count, tail: '。すべて終わりました' };
  return { lead, count, tail: '' };
}

// ---------------------------------------------------------------------------
// 対応が必要なもの
// ---------------------------------------------------------------------------

export type DashboardTodoId = 'pending' | 'chat' | 'wall' | 'waitlist';

export interface DashboardTodo {
  id: DashboardTodoId;
  title: string;
  detail: string;
  count: number;
  /** 押したときに開くタブ */
  tab: StoreAdminNavId;
}

/** その店舗に出しているタブのものだけを、数のあるものだけ並べる */
export function buildDashboardTodos(
  counts: { pending: number; chatUnread: number; wallPending: number; wallReview: number; waitlistToday: number },
  nav: StoreAdminNavId[]
): DashboardTodo[] {
  const has = (id: StoreAdminNavId) => nav.includes(id);
  const all: Array<DashboardTodo & { show: boolean }> = [
    { id: 'pending', title: '保留中の予約', detail: '内容を確かめて「確認済み」にしてください', count: counts.pending, tab: 'reservations', show: has('reservations') },
    { id: 'chat', title: 'トークの未読', detail: 'お客様からのメッセージ', count: counts.chatUnread, tab: 'chat', show: has('chat') },
    {
      id: 'wall',
      title: '寄せ書きの確認待ち',
      detail: `承認待ち ${counts.wallPending} 件 / 通報で確認待ち ${counts.wallReview} 件`,
      count: counts.wallPending + counts.wallReview,
      tab: 'walls',
      show: has('walls'),
    },
    { id: 'waitlist', title: '今日の日時への空き待ち', detail: '空きが出たら、自動でお知らせします', count: counts.waitlistToday, tab: 'reservations', show: has('reservations') },
  ];
  return all.filter((t) => t.show && t.count > 0).map((t) => ({ id: t.id, title: t.title, detail: t.detail, count: t.count, tab: t.tab }));
}
