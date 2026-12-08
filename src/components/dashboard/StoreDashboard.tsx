'use client';

/**
 * 店舗管理者ページのダッシュボード（今日の予定が主役）
 *
 * - 上から: 見出し（今日の予約は N 件。次は…）→ 今日の予約 → 対応が必要なもの → よく使う操作 → 明日からの 1 週間 → 最近入った予約 → 今月の数字
 * - パソコンの広い幅では 2 列（左 = 今日・1 週間・最近 / 右 = 対応・操作・数字）。列の数は、この部品の横幅で決める
 * - 内容は GET /api/stores/{storeId}/dashboard から読む。「最近入った予約」だけは、ページが持っている一覧を受け取る
 * - その店舗に出しているタブ（nav）のものだけを出す
 */
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  AlertTriangle,
  BarChart3,
  CalendarDays,
  ChevronRight,
  Clock,
  FileText,
  MessagesSquare,
  NotebookPen,
  Plus,
  Send,
  StickyNote,
  Users,
  type LucideIcon,
} from 'lucide-react';
import { fetchWithAuth } from '@/lib/client-auth';
import { DIGEST_MARK_LABELS, yen, type DigestMark } from '@/lib/store-digest';
import { buildDashboardTodos, dashboardHeadline, type DashboardTodoId, type StoreDashboard as DashboardData } from '@/lib/store-dashboard';
import type { StoreAdminNavId } from '@/lib/store-admin-tabs';
import DashboardMonthChart from '@/components/dashboard/DashboardMonthChart';

const WEEKDAYS = ['日', '月', '火', '水', '木', '金', '土'];

export const RESERVATION_STATUS_LABELS: Record<string, string> = { pending: '保留中', confirmed: '確認済み', cancelled: 'キャンセル', completed: '完了' };

export function ReservationStatusChip({ status }: { status: string }) {
  const tone =
    status === 'pending' ? 'bg-amber-50 text-amber-800' : status === 'cancelled' ? 'bg-red-50 text-red-700' : status === 'completed' ? 'bg-slate-100 text-slate-600' : 'bg-emerald-50 text-emerald-800';
  return <span className={`shrink-0 whitespace-nowrap rounded-full px-2.5 py-0.5 text-xs font-semibold ${tone}`}>{RESERVATION_STATUS_LABELS[status] ?? '確認済み'}</span>;
}

const MARK_TONES: Record<DigestMark, string> = { new: 'bg-blue-50 text-blue-700', vip: 'bg-purple-50 text-purple-700', birthday: 'bg-pink-50 text-pink-700', ticket: 'bg-emerald-50 text-emerald-700' };

const TODO_ICONS: Record<DashboardTodoId, { icon: LucideIcon; tone: string }> = {
  pending: { icon: Clock, tone: 'bg-amber-50 text-amber-700' },
  chat: { icon: MessagesSquare, tone: 'bg-red-50 text-red-600' },
  wall: { icon: StickyNote, tone: 'bg-amber-50 text-amber-700' },
  waitlist: { icon: Users, tone: 'bg-amber-50 text-amber-700' },
};

export interface DashboardManualForm {
  id: string;
  name: string;
}

interface StoreDashboardProps {
  storeId: string;
  /** その店舗に出しているメニューの項目 */
  nav: StoreAdminNavId[];
  /** 申し送りを出すか（顧客詳細の予約履歴を出している店舗） */
  includeNotes: boolean;
  /** フォームの編集への近道を出すか */
  canEditForms: boolean;
  chatUnread: number;
  wall: { pending: number; review: number } | null;
  /** 店舗側手動予約フォームを開けるフォーム */
  manualForms: DashboardManualForm[];
  /** 予約詳細のダイアログが開いているか（閉じたときに読み込み直す = 変更・キャンセルを反映する） */
  detailOpen?: boolean;
  onNavigate: (query: string) => void;
  onOpenReservation: (reservationId: string) => void;
  /** 「最近入った予約」の検索欄と一覧 */
  recent: ReactNode;
}

function Panel({ title, aside, children, slot }: { title: string; aside?: ReactNode; children: ReactNode; slot: string }) {
  return (
    <section data-slot={slot} className="rounded-2xl bg-card p-4 sm:p-5">
      <div className="mb-3 flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <h2 className="text-[15px] font-semibold">{title}</h2>
        {aside}
      </div>
      {children}
    </section>
  );
}

function TextLink({ children, onClick }: { children: ReactNode; onClick: () => void }) {
  return (
    <button type="button" onClick={onClick} className="rounded text-[13px] font-semibold text-primary underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
      {children}
    </button>
  );
}

function Delta({ current, prev, unit, money }: { current: number; prev: number; unit: string; money?: boolean }) {
  const diff = current - prev;
  const tone = diff > 0 ? 'text-emerald-700' : diff < 0 ? 'text-red-600' : 'text-muted-foreground';
  const mark = diff > 0 ? '▲ +' : diff < 0 ? '▼ −' : '± ';
  const body = money ? yen(Math.abs(diff)) : `${Math.abs(diff)} ${unit}`;
  return (
    <p className="text-xs">
      <span className={`font-semibold ${tone}`}>
        {mark}
        {diff === 0 ? `0 ${money ? '円' : unit}` : body}
      </span>
      <span className="ml-1 text-muted-foreground">先月の同じ日まで</span>
    </p>
  );
}

function formatLongDate(ymd: string): string {
  const [y, m, d] = ymd.split('-').map(Number);
  const w = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
  return `${y}年${m}月${d}日（${WEEKDAYS[w]}）`;
}

export default function StoreDashboard({ storeId, nav, includeNotes, canEditForms, chatUnread, wall, manualForms, detailOpen = false, onNavigate, onOpenReservation, recent }: StoreDashboardProps) {
  const [data, setData] = useState<DashboardData | null>(null);
  const [failed, setFailed] = useState(false);
  const [weekIndex, setWeekIndex] = useState(0);
  const [manualOpen, setManualOpen] = useState(false);
  const lastLoad = useRef(0);

  const load = useCallback(async () => {
    lastLoad.current = Date.now();
    try {
      const res = await fetchWithAuth(`/api/stores/${storeId}/dashboard${includeNotes ? '' : '?notes=0'}`, { credentials: 'include', cache: 'no-store' });
      if (!res.ok) throw new Error(String(res.status));
      setData((await res.json()) as DashboardData);
      setFailed(false);
    } catch {
      setFailed(true);
    }
  }, [storeId, includeNotes]);

  useEffect(() => {
    if (!detailOpen) void load();
  }, [load, detailOpen]);

  // 別のタブ（手動予約フォームなど）から戻ってきたら読み込み直す。「次の予約」も進める
  useEffect(() => {
    const onFocus = () => {
      if (document.visibilityState === 'visible' && Date.now() - lastLoad.current > 60000) void load();
    };
    window.addEventListener('focus', onFocus);
    document.addEventListener('visibilitychange', onFocus);
    return () => {
      window.removeEventListener('focus', onFocus);
      document.removeEventListener('visibilitychange', onFocus);
    };
  }, [load]);

  const has = useCallback((id: StoreAdminNavId) => nav.includes(id), [nav]);
  const todos = useMemo(
    () =>
      buildDashboardTodos(
        { pending: data?.pending ?? 0, chatUnread, wallPending: wall?.pending ?? 0, wallReview: wall?.review ?? 0, waitlistToday: data?.today.waitlist_count ?? 0 },
        nav
      ),
    [data, chatUnread, wall, nav]
  );

  const openManual = (formId: string) => {
    window.open(`/api/stores/${storeId}/forms/${formId}/manual-form`, '_blank');
    setManualOpen(false);
  };
  const startManual = () => {
    if (manualForms.length === 1) openManual(manualForms[0].id);
    else setManualOpen((v) => !v);
  };

  const shortcuts: Array<{ id: string; label: string; icon: LucideIcon; onClick: () => void }> = [];
  if (manualForms.length > 0) shortcuts.push({ id: 'manual', label: '手動で予約を入れる', icon: Plus, onClick: startManual });
  if (has('calendar')) shortcuts.push({ id: 'calendar', label: 'カレンダーを開く', icon: CalendarDays, onClick: () => onNavigate('tab=calendar') });
  if (has('customers')) shortcuts.push({ id: 'customers', label: 'お客様を探す', icon: Users, onClick: () => onNavigate('tab=customers') });
  if (has('broadcasts')) shortcuts.push({ id: 'broadcasts', label: '配信を作る', icon: Send, onClick: () => onNavigate('tab=broadcasts') });
  if (has('reservations') && canEditForms) shortcuts.push({ id: 'forms', label: 'フォームを編集', icon: FileText, onClick: () => onNavigate('tab=reservations&view=forms') });
  if (has('reservations')) shortcuts.push({ id: 'analytics', label: '予約の分析', icon: BarChart3, onClick: () => onNavigate('tab=reservations&view=analytics') });

  if (!data) {
    return (
      <div className="p-4 lg:p-6" data-slot="store-dashboard">
        {failed ? (
          <div className="rounded-2xl bg-card p-6 text-sm">
            <p>ダッシュボードを読み込めませんでした。</p>
            <button type="button" onClick={() => void load()} className="mt-3 rounded-full bg-foreground px-4 py-2 text-sm font-semibold text-background">
              もう一度読み込む
            </button>
          </div>
        ) : (
          <div className="space-y-4" aria-busy="true" aria-label="読み込み中">
            <div className="h-16 w-2/3 max-w-xl animate-pulse rounded-2xl bg-card" />
            <div className="h-72 animate-pulse rounded-2xl bg-card" />
            <div className="h-40 animate-pulse rounded-2xl bg-card" />
          </div>
        )}
      </div>
    );
  }

  const headline = dashboardHeadline(data);
  const day = data.week[Math.min(weekIndex, data.week.length - 1)];
  const m = data.month;

  return (
    <div className="@container p-4 lg:p-6" data-slot="store-dashboard">
      <header className="mb-4 flex flex-wrap items-end justify-between gap-3">
        <div className="min-w-0">
          <p className="text-[13px] text-muted-foreground">{formatLongDate(data.date)}</p>
          <h1 className="mt-0.5 text-[22px] font-bold leading-snug @[46rem]:text-[28px]" data-slot="dashboard-headline">
            {headline.lead} <span className="text-primary">{headline.count}</span>
            {headline.tail}
          </h1>
        </div>
        <div className="flex flex-wrap gap-2">
          {has('calendar') && (
            <button
              type="button"
              onClick={() => onNavigate('tab=calendar')}
              className="dash-press inline-flex min-h-10 items-center gap-2 rounded-full bg-card px-4 text-sm font-semibold ring-1 ring-inset ring-border focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <CalendarDays className="h-4 w-4" aria-hidden="true" />
              カレンダー
            </button>
          )}
          {manualForms.length > 0 && (
            <button
              type="button"
              onClick={startManual}
              aria-expanded={manualForms.length > 1 ? manualOpen : undefined}
              className="dash-press inline-flex min-h-10 items-center gap-2 rounded-full bg-foreground px-4 text-sm font-semibold text-background focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
            >
              <Plus className="h-4 w-4" aria-hidden="true" />
              予約を入れる
            </button>
          )}
        </div>
      </header>

      {manualOpen && manualForms.length > 1 && (
        <div className="mb-4 rounded-2xl bg-card p-4" data-slot="dashboard-manual-forms">
          <p className="mb-2 text-sm font-semibold">どのフォームで予約を入れますか（新しいタブで開きます）</p>
          <div className="flex flex-wrap gap-2">
            {manualForms.map((f) => (
              <button key={f.id} type="button" onClick={() => openManual(f.id)} className="dash-press rounded-full bg-muted px-4 py-2 text-sm font-medium hover:bg-primary/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
                {f.name}
              </button>
            ))}
          </div>
        </div>
      )}

      {failed && <p className="mb-3 rounded-xl bg-amber-50 px-4 py-2 text-xs text-amber-900">最新の内容を読み込めませんでした。表示は前回読み込んだ内容です。</p>}

      <div className="grid grid-cols-1 gap-4 @[56rem]:grid-cols-[minmax(0,1.55fr)_minmax(0,1fr)]">
        <div className="contents @[56rem]:grid @[56rem]:min-w-0 @[56rem]:grid-cols-[minmax(0,1fr)] @[56rem]:content-start @[56rem]:gap-4">
          {/* 今日の予約 */}
          <div className="order-1 min-w-0">
            <Panel slot="dashboard-today" title="今日の予約" aside={has('reservations') ? <TextLink onClick={() => onNavigate('tab=reservations')}>すべて見る</TextLink> : undefined}>
              {data.today.rows.length === 0 ? (
                <p className="py-6 text-center text-sm text-muted-foreground">今日の予約はありません</p>
              ) : (
                <ul>
                  {data.today.rows.map((row, i) => {
                    const next = row.phase === 'next';
                    const afterNext = i > 0 && data.today.rows[i - 1].phase === 'next';
                    return (
                      <li key={row.reservation_id} className={i === 0 || next || afterNext ? '' : 'border-t border-border'}>
                        <button
                          type="button"
                          onClick={() => onOpenReservation(row.reservation_id)}
                          data-phase={row.phase}
                          className={`dash-row grid w-full grid-cols-[3.25rem_minmax(0,1fr)_auto] items-start gap-3 rounded-xl px-2 py-3 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
                            next ? 'bg-primary/10 shadow-[inset_3px_0_0_hsl(var(--primary))]' : ''
                          } ${row.phase === 'done' ? 'opacity-55' : ''}`}
                        >
                          <span className="tabular-nums">
                            <span className="block text-base font-bold leading-tight">{row.time || '時間未定'}</span>
                            {row.time && <span className="text-[11px] text-muted-foreground">{row.duration}分</span>}
                          </span>
                          <span className="min-w-0">
                            <span className="flex flex-wrap items-center gap-x-1.5 gap-y-1 font-semibold">
                              {row.name} 様
                              {row.marks.map((mark) => (
                                <span key={mark} className={`rounded-full px-2 text-[11px] font-semibold leading-5 ${MARK_TONES[mark]}`}>
                                  {DIGEST_MARK_LABELS[mark]}
                                </span>
                              ))}
                              {row.caution && (
                                <span className="inline-flex items-center gap-1 rounded-full bg-red-50 px-2 text-[11px] font-semibold leading-5 text-red-700">
                                  <AlertTriangle className="h-3 w-3" aria-hidden="true" />
                                  注意あり
                                </span>
                              )}
                            </span>
                            <span className="block text-[13px] text-muted-foreground">{[row.menu, row.staff ? `担当 ${row.staff}` : ''].filter(Boolean).join('・') || 'メニューの指定なし'}</span>
                            {row.note && (
                              <span className="mt-1.5 flex items-start gap-1.5 rounded-lg bg-amber-50 px-2.5 py-1.5 text-xs text-amber-900">
                                <NotebookPen className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                                <span className="min-w-0 break-words">申し送り: {row.note}</span>
                              </span>
                            )}
                          </span>
                          <ReservationStatusChip status={row.status} />
                        </button>
                      </li>
                    );
                  })}
                </ul>
              )}
            </Panel>
          </div>

          {/* 明日からの 1 週間 */}
          <div className="order-4 min-w-0">
            <Panel slot="dashboard-week" title="明日からの 1 週間" aside={<span className="text-xs text-muted-foreground">日付を押すと、その日の予約が出ます</span>}>
              <div className="grid grid-cols-7 gap-1.5">
                {data.week.map((w, i) => {
                  const active = i === weekIndex;
                  return (
                    <button
                      key={w.date}
                      type="button"
                      aria-pressed={active}
                      onClick={() => setWeekIndex(i)}
                      className={`dash-press rounded-xl px-1 py-2 text-center focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${active ? 'bg-foreground text-background' : 'bg-background'}`}
                    >
                      <span className={`block text-[11px] ${active ? '' : w.weekday === 0 ? 'text-red-600' : w.weekday === 6 ? 'text-blue-700' : 'text-muted-foreground'}`}>
                        {Number(w.date.slice(8, 10))}（{WEEKDAYS[w.weekday]}）
                      </span>
                      <span className="block text-lg font-bold leading-tight tabular-nums">
                        {w.count}
                        <span className="ml-0.5 text-[11px] font-normal">件</span>
                      </span>
                    </button>
                  );
                })}
              </div>
              {day && (
                <ul className="mt-3" data-slot="dashboard-week-rows">
                  {day.rows.length === 0 && <li className="border-t border-border py-4 text-center text-sm text-muted-foreground">この日の予約はまだありません</li>}
                  {day.rows.map((r) => (
                    <li key={r.reservation_id} className="border-t border-border">
                      <button type="button" onClick={() => onOpenReservation(r.reservation_id)} className="dash-row flex w-full gap-3 rounded-lg px-1 py-2 text-left text-[13px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
                        <span className="w-11 shrink-0 font-bold tabular-nums">{r.time || '未定'}</span>
                        <span className="min-w-0 truncate">
                          {r.name} 様<span className="ml-2 text-muted-foreground">{r.menu}</span>
                        </span>
                      </button>
                    </li>
                  ))}
                  {day.more > 0 && <li className="border-t border-border py-2 pl-1 text-[13px] text-muted-foreground">ほか {day.more} 件</li>}
                </ul>
              )}
            </Panel>
          </div>

          {/* 最近入った予約 */}
          <div className="order-5 min-w-0">
            <Panel slot="dashboard-recent" title="最近入った予約" aside={has('reservations') ? <TextLink onClick={() => onNavigate('tab=reservations')}>予約管理へ</TextLink> : undefined}>
              {recent}
            </Panel>
          </div>
        </div>

        <div className="contents @[56rem]:grid @[56rem]:min-w-0 @[56rem]:grid-cols-[minmax(0,1fr)] @[56rem]:content-start @[56rem]:gap-4">
          {/* 対応が必要なもの */}
          <div className="order-2 min-w-0">
            <Panel slot="dashboard-todos" title="対応が必要なもの" aside={todos.length > 0 ? <span className="text-xs text-muted-foreground">{todos.length} 件</span> : undefined}>
              {todos.length === 0 ? (
                <p className="py-4 text-center text-sm text-muted-foreground">いま対応が必要なものはありません</p>
              ) : (
                <ul className="grid gap-1">
                  {todos.map((t) => {
                    const Icon = TODO_ICONS[t.id].icon;
                    return (
                      <li key={t.id}>
                        <button type="button" onClick={() => onNavigate(`tab=${t.tab}`)} className="dash-row flex w-full items-center gap-3 rounded-xl p-2 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
                          <span className={`grid h-9 w-9 shrink-0 place-items-center rounded-xl ${TODO_ICONS[t.id].tone}`}>
                            <Icon className="h-[18px] w-[18px]" aria-hidden="true" />
                          </span>
                          <span className="min-w-0 flex-1">
                            <span className="block font-semibold leading-snug">{t.title}</span>
                            <span className="block text-xs text-muted-foreground">{t.detail}</span>
                          </span>
                          <span className="text-xl font-bold tabular-nums">{t.count}</span>
                          <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                        </button>
                      </li>
                    );
                  })}
                </ul>
              )}
            </Panel>
          </div>

          {/* よく使う操作 */}
          {shortcuts.length > 0 && (
            <div className="order-3 min-w-0">
              <Panel slot="dashboard-shortcuts" title="よく使う操作">
                <div className="grid grid-cols-2 gap-2 @[30rem]:grid-cols-3">
                  {shortcuts.map((s) => (
                    <button
                      key={s.id}
                      type="button"
                      onClick={s.onClick}
                      className="dash-press flex min-h-[4.5rem] flex-col justify-between gap-2 rounded-xl bg-background p-3 text-left text-[13px] font-semibold hover:bg-primary/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    >
                      <s.icon className="h-[18px] w-[18px] text-primary" aria-hidden="true" />
                      {s.label}
                    </button>
                  ))}
                </div>
              </Panel>
            </div>
          )}

          {/* 今月の数字 */}
          <div className="order-6 min-w-0">
            <Panel slot="dashboard-month" title={`${Number(m.month.slice(5, 7))} 月の数字（今日まで）`} aside={<TextLink onClick={() => onNavigate('tab=dashboard&report=')}>月次レポートを見る</TextLink>}>
              <div className="grid grid-cols-2 gap-2">
                <div className="rounded-xl bg-background p-3">
                  <p className="text-xs text-muted-foreground">予約数</p>
                  <p className="text-2xl font-bold leading-snug tabular-nums">
                    {m.reservations}
                    <span className="ml-0.5 text-[13px] font-semibold">件</span>
                  </p>
                  <Delta current={m.reservations} prev={m.prev.reservations} unit="件" />
                </div>
                <div className="rounded-xl bg-background p-3">
                  <p className="text-xs text-muted-foreground">売上</p>
                  <p className="text-2xl font-bold leading-snug tabular-nums">{yen(m.revenue)}</p>
                  <Delta current={m.revenue} prev={m.prev.revenue} unit="円" money />
                </div>
                <div className="rounded-xl bg-background p-3">
                  <p className="text-xs text-muted-foreground">キャンセル</p>
                  <p className="text-2xl font-bold leading-snug tabular-nums">
                    {m.cancelled}
                    <span className="ml-0.5 text-[13px] font-semibold">件</span>
                  </p>
                  <p className="text-xs text-muted-foreground">{m.cancel_rate === null ? 'キャンセル率 –' : `キャンセル率 ${m.cancel_rate}%`}</p>
                </div>
                <div className="rounded-xl bg-background p-3">
                  <p className="text-xs text-muted-foreground">新規のお客様</p>
                  <p className="text-2xl font-bold leading-snug tabular-nums">
                    {m.new_customers}
                    <span className="ml-0.5 text-[13px] font-semibold">人</span>
                  </p>
                  <Delta current={m.new_customers} prev={m.prev.new_customers} unit="人" />
                </div>
              </div>
              <p className="mb-1 mt-4 text-xs font-semibold">日ごとの予約数</p>
              <DashboardMonthChart month={m.month} daily={m.daily} today={m.through_day} />
            </Panel>
          </div>
        </div>
      </div>
    </div>
  );
}
