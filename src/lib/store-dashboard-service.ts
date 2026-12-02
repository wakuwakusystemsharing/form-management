/**
 * 店舗管理者ページのダッシュボードのサーバー側（fs / Supabase に依存。クライアントから import しない）
 *
 * 新しい保存先は無い。朝の「今日の予約まとめ」・月次レポートと同じ読み込みを使う
 */
import { addDays, jstToday } from '@/lib/reservation-calendar';
import { DASHBOARD_WEEK_DAYS, buildStoreDashboard, type DashboardReservation, type StoreDashboard } from '@/lib/store-dashboard';
import { getDigestStore, listDigestCustomers, listDigestReservationsBetween, listPendingVisitNotes, listReportReservations } from '@/lib/store-digest-repository';
import { listWaitlistForStore } from '@/lib/waitlist-repository';

/** ダッシュボードの内容。店舗が無ければ null */
export async function getStoreDashboard(storeId: string, opts: { includeNotes?: boolean; now?: Date } = {}): Promise<StoreDashboard | null> {
  const store = await getDigestStore(storeId);
  if (!store) return null;
  const now = opts.now ?? new Date();
  const today = jstToday(now);
  const [all, upcoming] = await Promise.all([listReportReservations(storeId), listDigestReservationsBetween(storeId, today, addDays(today, DASHBOARD_WEEK_DAYS))]);
  // しるし・申し送りを付けるのは今日の予約だけ
  const todays = upcoming.filter((r) => String(r.reservation_date || '').slice(0, 10) === today && r.status !== 'cancelled');
  const uniq = (values: Array<string | null | undefined>) => [...new Set(values.filter((v): v is string => typeof v === 'string' && !!v))];
  const customers = await listDigestCustomers(storeId, uniq(todays.map((r) => r.customer_id)), uniq(todays.map((r) => r.line_user_id))).catch(() => []);
  const includeNotes = opts.includeNotes !== false;
  const [notes, waitlist] = await Promise.all([
    includeNotes ? listPendingVisitNotes(storeId, customers.map((c) => c.id)).catch(() => ({})) : Promise.resolve({}),
    listWaitlistForStore(storeId, { statuses: ['waiting', 'notified'], limit: 1000 }).catch(() => []),
  ]);
  return buildStoreDashboard({
    now,
    storeName: store.name,
    reservations: all,
    upcoming: upcoming as DashboardReservation[],
    customers,
    notes,
    waitlistToday: waitlist.filter((e) => e.reservation_date === today).length,
    includeNotes,
  });
}
