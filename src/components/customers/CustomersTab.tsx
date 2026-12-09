'use client';

/**
 * 店舗管理者ページの「顧客管理」タブ（見出し・上の切り替え・一覧・右の欄）
 *
 * - 上の切り替えで「一覧」「分析」「回数券」（表示している店舗だけ）を分ける
 * - この部品の横幅が広いとき（CUSTOMER_PANE_MIN_WIDTH 以上）は、顧客詳細を一覧の右に並べる。
 *   狭いときは今までどおり重ねて開く（どちらで開くかは onSelect の inline で親に伝える）
 * - 選んでいる顧客・顧客詳細の中身は親（ページ）が持つ。ここは置き場所だけを決める
 */
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { UserPlus } from 'lucide-react';
import type { Customer } from '@/types/form';
import CustomerList from '@/components/CustomerList';
import { stickyTabsClass } from '@/lib/admin-sticky';
import GuidePillTabs from '@/components/feature-guide/GuidePillTabs';
import { CUSTOMER_PANE_MIN_WIDTH, type CustomersView } from '@/lib/customer-list-view';

export interface CustomersTabProps {
  storeId: string;
  view: CustomersView;
  onViewChange: (view: CustomersView) => void;
  /** 顧客を選んだとき。inline = 右の欄に出す（false なら重ねて開く） */
  onSelect: (customerId: string, inline: boolean) => void;
  /** 右の欄に出している顧客（重ねて開いているときは null を渡す） */
  paneCustomerId: string | null;
  /** 右の欄の中身（顧客詳細）。広い画面で paneCustomerId があるときだけ呼ぶ */
  renderPane: (customerId: string) => ReactNode;
  tagFilter: string | null;
  onTagFilterChange: (tag: string | null) => void;
  /** 数字が変わるたびに一覧を読み込み直す（顧客を更新・削除したあと） */
  reloadSignal: number;
  /** 「分析」の中身 */
  analytics: ReactNode;
  /** 「回数券」を出すか（回数券を表示している店舗だけ） */
  showTickets?: boolean;
  /** 「回数券」の中身 */
  tickets?: ReactNode;
  /** 「来店 QR」を出すか（来店 QR を表示している店舗だけ） */
  showVisitQr?: boolean;
  /** 「来店 QR」の中身 */
  visitQr?: ReactNode;
}

const VIEWS: Array<{ id: CustomersView; label: string }> = [
  { id: 'list', label: '一覧' },
  { id: 'analytics', label: '分析' },
];
function viewsFor(opts: { tickets?: boolean; visitQr?: boolean }): Array<{ id: CustomersView; label: string }> {
  const out = [...VIEWS];
  if (opts.tickets) out.push({ id: 'tickets', label: '回数券' });
  if (opts.visitQr) out.push({ id: 'visitqr', label: '来店 QR' });
  return out;
}

export default function CustomersTab(props: CustomersTabProps) {
  const { view, paneCustomerId } = props;
  const rootRef = useRef<HTMLDivElement>(null);
  const [wide, setWide] = useState(false);
  const [createSignal, setCreateSignal] = useState(0);

  // 画面の幅ではなく、この部品の横幅で決める（左のメニューのぶん狭くなるため）
  useEffect(() => {
    const el = rootRef.current;
    if (!el) return;
    const update = () => setWide(el.clientWidth >= CUSTOMER_PANE_MIN_WIDTH);
    update();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(update);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const canPane = wide && view === 'list';
  const showPane = canPane && !!paneCustomerId;

  return (
    <div ref={rootRef} className="w-full px-4 pb-6 pt-3 lg:px-6 lg:pt-5" data-slot="customers-tab">
      <div className="mb-3 flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className="admin-page-title text-[22px] font-bold leading-tight">顧客管理</h2>
          <p className="text-[13px] text-muted-foreground">お客様の情報と、これまでの予約・来店を確認します</p>
        </div>
        {view === 'list' && (
          <button
            type="button"
            onClick={() => setCreateSignal((n) => n + 1)}
            className="dash-press hidden min-h-10 items-center gap-1.5 rounded-full bg-foreground px-4 text-sm font-semibold text-background focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 md:inline-flex"
          >
            <UserPlus className="h-4 w-4" aria-hidden="true" />
            顧客を追加
          </button>
        )}
      </div>

      <div className={stickyTabsClass(!wide)} data-slot="customers-view-tabs">
        <GuidePillTabs items={viewsFor({ tickets: props.showTickets, visitQr: props.showVisitQr })} value={view} onChange={props.onViewChange} label="顧客管理の表示" />
      </div>

      {view === 'list' ? (
        <div className={showPane ? 'grid grid-cols-[minmax(0,1fr)_clamp(26rem,36%,36rem)] items-start gap-4' : ''} data-slot="customers-list-layout">
          <div className="min-w-0">
            <CustomerList
              storeId={props.storeId}
              onCustomerClick={(customer: Customer) => props.onSelect(customer.id, canPane)}
              tagFilter={props.tagFilter}
              onTagFilterChange={props.onTagFilterChange}
              selectedId={showPane ? paneCustomerId : null}
              reloadSignal={props.reloadSignal}
              createSignal={createSignal}
              stickyFilters={!wide}
              showTickets={props.showTickets}
            />
          </div>
          {showPane && paneCustomerId && (
            <aside className="sticky top-4 max-h-[calc(100dvh-2rem)] overflow-y-auto rounded-2xl bg-card" data-slot="customers-pane" aria-label="顧客の詳細">
              {props.renderPane(paneCustomerId)}
            </aside>
          )}
        </div>
      ) : view === 'tickets' && props.showTickets ? (
        <section data-slot="customers-tickets">{props.tickets}</section>
      ) : view === 'visitqr' && props.showVisitQr ? (
        <section data-slot="customers-visit-qr">{props.visitQr}</section>
      ) : (
        <section data-slot="customers-analytics">{props.analytics}</section>
      )}
    </div>
  );
}
