'use client';

/**
 * 店舗管理者ページの「予約管理」タブ
 *
 * - 上の切り替えで「予約一覧 / フォーム / 分析」に分ける（開くとすぐ予約の一覧）
 * - 予約一覧は日付ごとにまとめ、「これから / 過去 / キャンセル / すべて」で切り替える
 * - この部品の横幅が広いときは、一覧の右に予約の詳細を並べる（狭いときは親がダイアログで開く）
 * - 予約の読み込み・保存は親（ページ）が行う。ここは表示と絞り込みだけ
 */
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { CalendarDays, Copy, Edit, ExternalLink, Eye, FileText, Plus, Settings as SettingsIcon, UserPlus } from 'lucide-react';
import { stickyTabsClass, stickyToolsClass } from '@/lib/admin-sticky';
import GuidePillTabs from '@/components/feature-guide/GuidePillTabs';
import { GuideHint } from '@/components/StoreAdminGuide';
import WaitlistPanel from '@/components/WaitlistPanel';
import { SearchBar } from '@/components/ui/search-bar';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { ReservationStatusChip } from '@/components/dashboard/StoreDashboard';
import { ExternalBadge, ManualEntryBadge } from '@/components/reservations/ReservationBadges';
import { STORE_ADMIN_HINTS } from '@/lib/store-admin-guide';
import { getReservationFormName } from '@/lib/form-display-name';
import { formatStayRangeShort, isStayReservation } from '@/lib/stay-display';
import { jstToday } from '@/lib/reservation-calendar';
import {
  RESERVATION_SCOPES,
  countReservationScopes,
  filterReservationList,
  groupReservationsByDay,
  reservationDurationMinutes,
  reservationMenuText,
  sortReservationList,
  type ReservationScope,
  type ReservationView,
} from '@/lib/reservation-list';


/** 一覧の右に詳細を並べる、この部品の横幅（px） */
export const RESERVATION_PANE_MIN_WIDTH = 960;
/** 一度に出す予約の件数（「さらに表示」で足す） */
export const RESERVATION_PAGE_SIZE = 100;

const VIEW_LABELS: Record<ReservationView, string> = { list: '予約一覧', forms: 'フォーム', analytics: '分析' };

const FORM_STATUS: Record<string, { label: string; tone: string }> = {
  active: { label: '公開中', tone: 'bg-emerald-50 text-emerald-800' },
  inactive: { label: '非公開', tone: 'bg-slate-100 text-slate-600' },
  paused: { label: '一時停止', tone: 'bg-amber-50 text-amber-800' },
};

export interface ReservationsTabProps {
  storeId: string;
  view: ReservationView;
  onViewChange: (view: ReservationView) => void;
  /** 「フォーム」を出すか（店舗管理者に表示するメニューの「フォーム管理」） */
  canSeeForms: boolean;
  /** 「カレンダーで見る」を出すか */
  showCalendar: boolean;
  onOpenCalendar: () => void;

  reservations: any[];
  forms: any[];
  search: string;
  onSearchChange: (value: string) => void;
  /** 読み込みに使った検索の言葉（入力が落ち着いたあとの値） */
  appliedSearch: string;

  /** 右の欄に出している予約の ID（無ければ null） */
  selectedId: string | null;
  /** 予約を押したとき。inline = 右の欄に出す（false のときは親がダイアログで開く） */
  onSelect: (reservation: any, inline: boolean) => void;
  /** 右の欄の中身（選んだ予約の詳細）。予約を選んでいなければ null */
  detail: ReactNode;

  onEditForm: (form: any) => void;
  onManualSettings: (form: { id: string; name: string }) => void;
  onCopyFormUrl: (form: any) => void;
  /** 「分析」の中身 */
  analytics: ReactNode;
}

const isLineForm = (form: any) => (form?.config?.form_type ?? 'line') === 'line';

export default function ReservationsTab(props: ReservationsTabProps) {
  const { storeId, view, onViewChange, canSeeForms, showCalendar, onOpenCalendar, reservations, forms } = props;
  const rootRef = useRef<HTMLDivElement>(null);
  const [wide, setWide] = useState(false);
  const [scope, setScope] = useState<ReservationScope>('upcoming');
  const [formFilter, setFormFilter] = useState('all');
  const [limit, setLimit] = useState(RESERVATION_PAGE_SIZE);
  const [manualOpen, setManualOpen] = useState(false);

  // この部品の横幅で、右の欄を出すかを決める（画面の幅ではない。メニューのぶん狭いため）
  useEffect(() => {
    const el = rootRef.current;
    if (!el) return;
    const update = () => setWide(el.clientWidth >= RESERVATION_PANE_MIN_WIDTH);
    update();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(update);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const today = jstToday();
  const hasExternal = useMemo(() => reservations.some((r) => r?.is_external === true), [reservations]);
  const formNameById = useMemo(() => {
    const map = new Map<string, string>();
    for (const f of forms) map.set(f.id, getReservationFormName(f));
    return map;
  }, [forms]);
  // 選んでいたフォームが無くなったら「すべて」として扱う
  const activeFormFilter = formFilter === 'all' || (formFilter === 'external' ? hasExternal : formNameById.has(formFilter)) ? formFilter : 'all';

  const counts = useMemo(() => countReservationScopes(reservations, today, activeFormFilter), [reservations, today, activeFormFilter]);
  const filtered = useMemo(
    () => filterReservationList(reservations, { scope, formId: activeFormFilter, today }),
    [reservations, scope, activeFormFilter, today]
  );
  const groups = useMemo(() => {
    const order = scope === 'upcoming' ? 'asc' : 'desc';
    // 並べてから切り出す（切り出してから並べると、「これから」で遠い予約が先に出る）
    return groupReservationsByDay(sortReservationList(filtered, { today, order }).slice(0, limit), { today, order });
  }, [filtered, limit, today, scope]);

  const changeScope = (next: ReservationScope) => {
    setScope(next);
    setLimit(RESERVATION_PAGE_SIZE);
  };
  const changeSearch = (value: string) => {
    // 探しているあいだは、過去・キャンセルの予約も見つかるように「すべて」にする
    if (value.trim() && !props.search.trim()) changeScope('all');
    if (!value.trim() && props.search.trim()) changeScope('upcoming');
    props.onSearchChange(value);
  };

  const views = (['list', ...(canSeeForms ? ['forms'] : []), 'analytics'] as ReservationView[]).map((id) => ({ id, label: VIEW_LABELS[id] }));
  const manualForms = forms.filter(isLineForm);
  const openManual = (formId: string) => {
    setManualOpen(false);
    window.open(`/api/stores/${storeId}/forms/${formId}/manual-form`, '_blank');
  };
  const showPane = wide && view === 'list';
  const selectedVisible = showPane && props.selectedId !== null && filtered.some((r) => r.id === props.selectedId);

  return (
    <div ref={rootRef} className="p-4 lg:p-6" data-slot="reservations-tab">
      <header className="mb-4 flex flex-wrap items-end justify-between gap-3">
        <div className="min-w-0">
          <h1 className="admin-page-title text-[22px] font-bold leading-snug">予約管理</h1>
          <p className="text-[13px] text-muted-foreground">お客様からの予約を確認・変更します</p>
        </div>
        <div className="flex flex-wrap gap-2">
          {showCalendar && (
            <button
              type="button"
              onClick={onOpenCalendar}
              className="dash-press inline-flex min-h-10 items-center gap-2 rounded-full bg-card px-4 text-sm font-semibold ring-1 ring-inset ring-border focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <CalendarDays className="h-4 w-4" aria-hidden="true" />
              カレンダーで見る
            </button>
          )}
          {manualForms.length > 0 && (
            <button
              type="button"
              onClick={() => (manualForms.length === 1 ? openManual(manualForms[0].id) : setManualOpen((v) => !v))}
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
        <div className="mb-4 rounded-2xl bg-card p-4" data-slot="reservations-manual-forms">
          <p className="mb-2 text-sm font-semibold">どのフォームで予約を入れますか（新しいタブで開きます）</p>
          <div className="flex flex-wrap gap-2">
            {manualForms.map((f) => (
              <button
                key={f.id}
                type="button"
                onClick={() => openManual(f.id)}
                className="dash-press rounded-full bg-muted px-4 py-2 text-sm font-medium hover:bg-primary/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                {getReservationFormName(f)}
              </button>
            ))}
          </div>
        </div>
      )}

      <div className={stickyTabsClass(!wide)} data-slot="reservations-view-tabs">
        <GuidePillTabs items={views} value={view} onChange={onViewChange} label="予約管理の表示" />
      </div>

      {view === 'forms' && (
        <section data-slot="reservations-forms">
          <div className="mb-3">
            <GuideHint text={STORE_ADMIN_HINTS.reservationForms} />
          </div>
          {forms.length === 0 ? (
            <div className="rounded-2xl bg-card py-10 text-center text-sm text-muted-foreground">
              <FileText className="mx-auto mb-2 h-8 w-8 opacity-50" aria-hidden="true" />
              まだフォームが作成されていません
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-3 md:grid-cols-2 2xl:grid-cols-3">
              {forms.map((form) => {
                const status = FORM_STATUS[form.status] ?? { label: '不明', tone: 'bg-slate-100 text-slate-600' };
                const name = getReservationFormName(form);
                const deployUrl: string | undefined = form.static_deploy?.deploy_url;
                return (
                  <article key={form.id} className="flex flex-col gap-3 rounded-2xl bg-card p-4" data-slot="reservation-form-card">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <h3 className="break-words text-[15px] font-semibold">{name}</h3>
                        <p className="text-xs text-muted-foreground">
                          {isLineForm(form) ? 'LINE フォーム' : 'Web フォーム'}・最終更新 {new Date(form.updated_at).toLocaleDateString('ja-JP')}
                        </p>
                      </div>
                      <div className="flex shrink-0 flex-col items-end gap-1">
                        <span className={`whitespace-nowrap rounded-full px-2.5 py-0.5 text-xs font-semibold ${status.tone}`}>{status.label}</span>
                        {form.draft_status === 'draft' && <span className="whitespace-nowrap rounded-full bg-primary/10 px-2.5 py-0.5 text-xs font-semibold text-primary">下書きあり</span>}
                      </div>
                    </div>

                    {deployUrl ? (
                      <div className="flex items-center justify-between gap-2 rounded-xl bg-background py-1.5 pl-3 pr-1.5">
                        <span className="text-[13px] font-medium">公開中URL</span>
                        <span className="flex gap-1.5">
                          <button
                            type="button"
                            onClick={() => window.open(deployUrl, '_blank')}
                            className="dash-press inline-flex min-h-8 items-center gap-1 rounded-full bg-card px-3 text-xs font-semibold ring-1 ring-inset ring-border focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                          >
                            <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                            開く
                          </button>
                          <button
                            type="button"
                            onClick={() => props.onCopyFormUrl(form)}
                            className="dash-press inline-flex min-h-8 items-center gap-1 rounded-full bg-card px-3 text-xs font-semibold ring-1 ring-inset ring-border focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                          >
                            <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                            コピー
                          </button>
                        </span>
                      </div>
                    ) : (
                      <p className="rounded-xl bg-amber-50 px-3 py-2 text-xs text-amber-900">準備中 - 数秒後にページを再読み込みしてください</p>
                    )}

                    <div className="mt-auto flex flex-wrap gap-2">
                      <button
                        type="button"
                        onClick={() => props.onEditForm(form)}
                        className="dash-press inline-flex min-h-9 items-center gap-1.5 rounded-full bg-foreground px-4 text-[13px] font-semibold text-background focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
                      >
                        <Edit className="h-4 w-4" aria-hidden="true" />
                        編集
                      </button>
                      <button
                        type="button"
                        onClick={() => window.open(`/preview/${storeId}/forms/${form.id}`, '_blank')}
                        className="dash-press inline-flex min-h-9 items-center gap-1.5 rounded-full bg-card px-4 text-[13px] font-semibold ring-1 ring-inset ring-border focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                      >
                        <Eye className="h-4 w-4" aria-hidden="true" />
                        プレビュー
                      </button>
                    </div>

                    {/* 店舗側手動予約フォーム（LINE タイプのみ） */}
                    {isLineForm(form) && (
                      <div className="flex flex-wrap items-center gap-2 border-t pt-3">
                        <button
                          type="button"
                          onClick={() => openManual(form.id)}
                          className="dash-press inline-flex min-h-9 min-w-0 flex-1 items-center justify-center gap-1.5 rounded-full bg-primary/10 px-4 text-[13px] font-semibold text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                        >
                          <UserPlus className="h-4 w-4 shrink-0" aria-hidden="true" />
                          店舗側手動予約フォーム
                        </button>
                        <button
                          type="button"
                          data-slot="manual-form-settings-button"
                          title="店舗側手動予約フォームの設定"
                          onClick={() => props.onManualSettings({ id: form.id, name })}
                          className="dash-press inline-flex min-h-9 shrink-0 items-center gap-1 rounded-full bg-card px-3 text-[13px] font-semibold ring-1 ring-inset ring-border focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                        >
                          <SettingsIcon className="h-4 w-4" aria-hidden="true" />
                          設定
                        </button>
                      </div>
                    )}
                  </article>
                );
              })}
            </div>
          )}
        </section>
      )}

      {view === 'analytics' && <section data-slot="reservations-analytics">{props.analytics}</section>}

      {view === 'list' && (
        <section data-slot="reservations-list">
          <div className="mb-3">
            <GuideHint text={STORE_ADMIN_HINTS.reservationList} />
          </div>
          {/* 空き待ち（キャンセル待ち）。1 件も無い店舗では表示されない */}
          <WaitlistPanel storeId={storeId} />

          <div className={stickyToolsClass(!wide, 'mt-3')} data-slot="reservations-tools">
          <div className="flex flex-wrap items-center gap-2">
            <div className="min-w-[9rem] flex-1 sm:min-w-[14rem]">
              <SearchBar value={props.search} onChange={changeSearch} placeholder="顧客名 / メール / 電話番号で検索…" ariaLabel="予約を検索" />
            </div>
            {(forms.length > 1 || hasExternal) && (
              <Select value={activeFormFilter} onValueChange={(v) => { setFormFilter(v); setLimit(RESERVATION_PAGE_SIZE); }}>
                <SelectTrigger className="w-[8.5rem] max-w-full sm:w-[12.5rem]" aria-label="フォームで絞り込み">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">すべてのフォーム</SelectItem>
                  {forms.map((f) => (
                    <SelectItem key={f.id} value={f.id}>
                      {getReservationFormName(f)}
                    </SelectItem>
                  ))}
                  {hasExternal && <SelectItem value="external">外部の予約（メール連携）</SelectItem>}
                </SelectContent>
              </Select>
            )}
          </div>

          <div className="guide-no-scrollbar flex gap-1.5 overflow-x-auto" role="group" aria-label="予約の絞り込み">
            {RESERVATION_SCOPES.map((s) => {
              const active = s.id === scope;
              return (
                <button
                  key={s.id}
                  type="button"
                  aria-pressed={active}
                  onClick={() => changeScope(s.id)}
                  className={`dash-press whitespace-nowrap rounded-full px-3.5 py-1.5 text-[13px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
                    active ? 'bg-foreground font-semibold text-background' : 'bg-card text-muted-foreground'
                  }`}
                >
                  {s.label}
                  <span className="ml-1 text-[11px] tabular-nums opacity-70">{counts[s.id]}</span>
                </button>
              );
            })}
          </div>
          </div>

          <div className={showPane ? 'grid grid-cols-[minmax(0,1.5fr)_minmax(21rem,1fr)] items-start gap-4' : ''}>
            <div className="min-w-0">
              {filtered.length === 0 ? (
                <div className="rounded-2xl bg-card px-4 py-10 text-center text-sm text-muted-foreground" data-slot="reservations-empty">
                  {props.appliedSearch
                    ? `「${props.appliedSearch}」に一致する予約が見つかりませんでした`
                    : counts.all === 0
                      ? '予約がありません'
                      : `「${RESERVATION_SCOPES.find((s) => s.id === scope)?.label}」の予約はありません`}
                </div>
              ) : (
                <>
                  {groups.map((group) => (
                    <div key={group.date || 'none'} className="mb-3" data-slot="reservations-day">
                      <h2 className="flex items-baseline gap-2 px-1 pb-1.5 pt-1 text-[13px] font-bold">
                        {group.label}
                        {group.sub && <span className="font-normal text-muted-foreground">{group.sub}</span>}
                        <span className="font-normal text-muted-foreground">{group.items.length} 件</span>
                      </h2>
                      <ul className="rounded-2xl bg-card p-1.5">
                        {group.items.map((reservation, i) => {
                          const current = selectedVisible && reservation.id === props.selectedId;
                          const prevCurrent = selectedVisible && i > 0 && group.items[i - 1].id === props.selectedId;
                          const stay = isStayReservation(reservation);
                          const time = String(reservation.reservation_time || '').slice(0, 5);
                          const duration = reservationDurationMinutes(reservation);
                          const menu = stay ? formatStayRangeShort(reservation) : reservationMenuText(reservation);
                          const staff = typeof reservation.staff_name === 'string' && reservation.staff_name ? `担当 ${reservation.staff_name}` : '';
                          const formName = reservation.is_external ? '' : activeFormFilter === 'all' && forms.length > 1 ? formNameById.get(reservation.form_id) ?? '' : '';
                          return (
                            <li key={reservation.id} className={i === 0 || current || prevCurrent ? '' : 'border-t border-border'}>
                              <button
                                type="button"
                                aria-current={current ? 'true' : undefined}
                                onClick={() => props.onSelect(reservation, showPane)}
                                className={`dash-row grid w-full grid-cols-[3.25rem_minmax(0,1fr)_auto] items-start gap-3 rounded-xl px-2 py-3 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
                                  current ? 'bg-primary/10 shadow-[inset_3px_0_0_hsl(var(--primary))]' : ''
                                }`}
                                data-phase={current ? 'next' : undefined}
                              >
                                <span className="tabular-nums">
                                  <span className={`block text-base font-bold leading-tight ${reservation.status === 'cancelled' ? 'text-muted-foreground line-through' : ''}`}>{time || '未定'}</span>
                                  {!stay && duration && <span className="text-[11px] text-muted-foreground">{duration}分</span>}
                                  {stay && <span className="text-[11px] text-muted-foreground">宿泊</span>}
                                </span>
                                <span className="min-w-0">
                                  <span className={`flex flex-wrap items-center gap-x-1.5 gap-y-1 font-semibold ${reservation.status === 'cancelled' ? 'text-muted-foreground' : ''}`}>
                                    {reservation.customer_name} 様
                                    <ExternalBadge reservation={reservation} />
                                    <ManualEntryBadge reservation={reservation} />
                                  </span>
                                  <span className="block break-words text-[13px] text-muted-foreground">{[menu, staff, formName].filter(Boolean).join('・') || 'メニュー不明'}</span>
                                </span>
                                <ReservationStatusChip status={reservation.status} />
                              </button>
                            </li>
                          );
                        })}
                      </ul>
                    </div>
                  ))}
                  {filtered.length > limit && (
                    <div className="py-2 text-center">
                      <button
                        type="button"
                        onClick={() => setLimit((n) => n + RESERVATION_PAGE_SIZE)}
                        className="dash-press rounded-full bg-card px-5 py-2 text-sm font-semibold ring-1 ring-inset ring-border focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                      >
                        さらに表示（残り {filtered.length - limit} 件）
                      </button>
                    </div>
                  )}
                </>
              )}
            </div>

            {showPane && (
              <aside className="sticky top-4 max-h-[calc(100dvh-2rem)] overflow-y-auto rounded-2xl bg-card p-5" data-slot="reservations-pane" aria-label="予約の詳細">
                {selectedVisible && props.detail ? props.detail : <p className="py-16 text-center text-sm text-muted-foreground">予約を選ぶと、ここに内容が出ます</p>}
              </aside>
            )}
          </div>
        </section>
      )}
    </div>
  );
}
