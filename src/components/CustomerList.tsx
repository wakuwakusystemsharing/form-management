'use client';

import { ticketBadgeText, type CustomerTicket } from '@/lib/customer-tickets';
import { useState, useEffect, useCallback, useRef } from 'react';
import { Customer, CustomerSegment } from '@/types/form';
import { Button } from '@/components/ui/button';
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { SearchBar } from '@/components/ui/search-bar';
import { useToast } from '@/components/ui/use-toast';
import { useDebounce } from '@/hooks/use-debounce';
import { fetchWithAuth } from '@/lib/client-auth';
import { UserPlus, Plus, Tag, X, AlertTriangle } from 'lucide-react';
import { summarizeTags } from '@/lib/customer-chart';
import { readCustomerSort, readShowFriends, writeCustomerSort, writeShowFriends } from '@/lib/customer-list-prefs';
import { CUSTOMER_SORT_OPTIONS, DEFAULT_CUSTOMER_SORT, resolveCustomerSort, type CustomerSortKey } from '@/lib/customer-sort';
import { hasCustomerCaution, lastVisitLabel, segmentBadgeClass } from '@/lib/customer-list-view';
import { jstToday } from '@/lib/reservation-calendar';
import CustomerForm, { CustomerFormData } from '@/components/CustomerForm';
import MobileSheet from '@/components/customers/MobileSheet';
import { ChipFilter } from '@/components/customers/ChipTabs';
import { ListSkeleton } from '@/components/customers/ListSkeleton';

interface CustomerListProps {
  storeId: string;
  onCustomerClick?: (customer: Customer) => void;
  /** 件数が分かったときに親へ通知（スマホのヘッダー行に表示するため） */
  onTotalChange?: (total: number) => void;
  /** タグで絞り込み（親が制御する場合。顧客詳細のタグをタップしたときに親から渡す） */
  tagFilter?: string | null;
  onTagFilterChange?: (tag: string | null) => void;
  /** いま右の欄に出している顧客（行に印を付ける） */
  selectedId?: string | null;
  /** 数字が変わるたびに、いまの絞り込みのまま読み込み直す（顧客を更新・削除したあと） */
  reloadSignal?: number;
  /** 数字が変わるたびに「顧客を追加」を開く（ページの見出しのボタンから） */
  createSignal?: number;
  /** 検索・絞り込みを、スマホ・タブレットでスクロールしても上に残すか（右に詳細の欄を出す幅では false） */
  stickyFilters?: boolean;
  /** 回数券の印（「回数券 残り 2 回」）を出すか（回数券を表示している店舗だけ） */
  showTickets?: boolean;
}

const PAGE_SIZE = 50;

const SEGMENT_ITEMS: Array<{ value: 'all' | CustomerSegment; label: string }> = [
  { value: 'all', label: 'すべて' },
  { value: 'new', label: '新規' },
  { value: 'repeat', label: 'リピーター' },
  { value: 'vip', label: 'VIP' },
  { value: 'dormant', label: '休眠' },
];

// セグメント判定（簡易版。API 側の determineCustomerSegment と同じ基準）
export function determineSegmentForList(customer: Customer): CustomerSegment {
  const now = new Date();
  const lastVisit = customer.last_visit_date ? new Date(customer.last_visit_date) : null;
  if (lastVisit) {
    const daysSinceLastVisit = (now.getTime() - lastVisit.getTime()) / (1000 * 60 * 60 * 24);
    if (daysSinceLastVisit >= 90) return 'dormant';
  }
  if (customer.total_spent >= 50000 || customer.total_visits >= 10) return 'vip';
  const firstVisit = customer.first_visit_date ? new Date(customer.first_visit_date) : null;
  if (firstVisit) {
    const daysSinceFirstVisit = (now.getTime() - firstVisit.getTime()) / (1000 * 60 * 60 * 24);
    if (daysSinceFirstVisit <= 30) return 'new';
  }
  if (customer.total_visits >= 2) return 'repeat';
  return 'new';
}

export function getSegmentBadgeVariant(segment: CustomerSegment): 'default' | 'secondary' | 'destructive' | 'outline' {
  switch (segment) {
    case 'new': return 'default';
    case 'repeat': return 'secondary';
    case 'vip': return 'destructive';
    case 'dormant': return 'outline';
    default: return 'default';
  }
}

export function getSegmentLabel(segment: CustomerSegment): string {
  switch (segment) {
    case 'new': return '新規';
    case 'repeat': return 'リピーター';
    case 'vip': return 'VIP';
    case 'dormant': return '休眠';
    default: return '不明';
  }
}

const yenFmt = new Intl.NumberFormat('ja-JP', { style: 'currency', currency: 'JPY', maximumFractionDigits: 0 });

export default function CustomerList({ storeId, onCustomerClick, onTotalChange, tagFilter: tagFilterProp, onTagFilterChange, selectedId = null, reloadSignal = 0, createSignal = 0, stickyFilters = false, showTickets = false }: CustomerListProps) {
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const debouncedSearch = useDebounce(searchQuery.trim(), 300);
  const [segmentFilter, setSegmentFilter] = useState<'all' | CustomerSegment>('all');
  const [internalTagFilter, setInternalTagFilter] = useState<string | null>(null);
  // 店舗のタグ一覧（絞り込みのプルダウン用）
  const [storeTags, setStoreTags] = useState<string[]>([]);
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await fetchWithAuth(`/api/stores/${storeId}/customers/tags`);
        if (!res.ok || cancelled) return;
        const json = await res.json();
        if (!cancelled) setStoreTags(Array.isArray(json.tags) ? json.tags.map((t: { tag: string }) => t.tag) : []);
      } catch (e) {
        console.error('Failed to fetch store tags:', e);
      }
    })();
    return () => { cancelled = true; };
  }, [storeId]);
  // 回数券の印（顧客 ID → 「回数券 残り 2 回」）。読めなくても一覧は出す
  const [ticketBadges, setTicketBadges] = useState<Record<string, string>>({});
  useEffect(() => {
    if (!showTickets) {
      setTicketBadges({});
      return;
    }
    let cancelled = false;
    (async () => {
      try {
        const res = await fetchWithAuth(`/api/stores/${storeId}/tickets`);
        if (!res.ok || cancelled) return;
        const json = await res.json();
        const today = typeof json.today === 'string' ? json.today : '';
        const byCustomer = new Map<string, CustomerTicket[]>();
        for (const t of (Array.isArray(json.tickets) ? json.tickets : []) as CustomerTicket[]) {
          byCustomer.set(t.customer_id, [...(byCustomer.get(t.customer_id) ?? []), t]);
        }
        const next: Record<string, string> = {};
        for (const [id, list] of byCustomer) {
          const text = ticketBadgeText(list, today);
          if (text) next[id] = text;
        }
        if (!cancelled) setTicketBadges(next);
      } catch (e) {
        console.error('Failed to fetch tickets:', e);
      }
    })();
    return () => { cancelled = true; };
  }, [storeId, showTickets, reloadSignal]);
  const tagFilter = tagFilterProp !== undefined ? tagFilterProp : internalTagFilter;
  const setTagFilter = (tag: string | null) => {
    setInternalTagFilter(tag);
    onTagFilterChange?.(tag);
  };
  const [total, setTotal] = useState(0);
  // 予約なしの LINE 友だち（友だち登録だけで自動登録された顧客）は既定で隠す。切り替えで一覧に含める
  // チェックの状態は端末ごと・店舗ごとに覚える（ページを更新しても同じ状態で開く）
  const [showFriends, setShowFriendsState] = useState(() => readShowFriends(storeId));
  const setShowFriends = (value: boolean) => {
    setShowFriendsState(value);
    writeShowFriends(storeId, value);
  };
  // 並び替え（端末ごと・店舗ごとに覚える）
  const [sort, setSortState] = useState<CustomerSortKey>(() => readCustomerSort(storeId));
  const setSort = (value: CustomerSortKey) => {
    setSortState(value);
    writeCustomerSort(storeId, value);
  };
  const [friendOnlyCount, setFriendOnlyCount] = useState(0);
  const [showCreateDialog, setShowCreateDialog] = useState(false);
  const [isCreating, setIsCreating] = useState(false);
  const { toast } = useToast();
  const requestSeq = useRef(0);

  const fetchPage = useCallback(async (offset: number): Promise<{ customers: Customer[]; total: number } | null> => {
    const params = new URLSearchParams();
    if (debouncedSearch) params.append('search', debouncedSearch);
    if (segmentFilter !== 'all') params.append('segment', segmentFilter);
    if (tagFilter) params.append('tag', tagFilter);
    if (showFriends) params.append('include_friends', '1');
    if (sort !== DEFAULT_CUSTOMER_SORT) params.append('sort', sort);
    params.append('limit', String(PAGE_SIZE));
    if (offset > 0) params.append('offset', String(offset));
    const response = await fetchWithAuth(`/api/stores/${storeId}/customers?${params.toString()}`);
    if (response.ok) {
      const data = await response.json();
      setFriendOnlyCount(typeof data.friend_only_count === 'number' ? data.friend_only_count : 0);
      return { customers: data.customers || [], total: data.total || 0 };
    }
    if (response.status === 401) {
      console.warn('Failed to fetch customers: authentication required');
      return null;
    }
    const data = await response.json().catch(() => ({}));
    toast({ title: '顧客一覧の取得に失敗しました', description: data.error || `エラーコード: ${response.status}`, variant: 'destructive' });
    return null;
  }, [storeId, debouncedSearch, segmentFilter, tagFilter, showFriends, sort, toast]);

  const fetchCustomers = useCallback(async () => {
    const seq = ++requestSeq.current;
    setLoading(true);
    try {
      const page = await fetchPage(0);
      if (seq !== requestSeq.current) return; // 古いレスポンスは捨てる
      if (page) {
        setCustomers(page.customers);
        setTotal(page.total);
        onTotalChange?.(page.total);
      }
    } catch (error) {
      console.error('Failed to fetch customers:', error);
      toast({ title: '顧客一覧の取得に失敗しました', description: 'ネットワークエラー', variant: 'destructive' });
    } finally {
      if (seq === requestSeq.current) setLoading(false);
    }
  }, [fetchPage, onTotalChange, toast]);

  useEffect(() => {
    fetchCustomers();
    // reloadSignal が変わったときも、いまの絞り込みのまま読み込み直す
  }, [fetchCustomers, reloadSignal]);

  // ページの見出しの「顧客を追加」（最初の表示では開かない）
  const createSeen = useRef(createSignal);
  useEffect(() => {
    if (createSignal === createSeen.current) return;
    createSeen.current = createSignal;
    setShowCreateDialog(true);
  }, [createSignal]);

  const loadMore = async () => {
    setLoadingMore(true);
    try {
      const page = await fetchPage(customers.length);
      if (page) {
        setCustomers((prev) => [...prev, ...page.customers]);
        setTotal(page.total);
      }
    } catch (error) {
      console.error('Failed to load more customers:', error);
    } finally {
      setLoadingMore(false);
    }
  };

  const handleCreateCustomer = async (formData: CustomerFormData) => {
    setIsCreating(true);
    try {
      const response = await fetchWithAuth(`/api/stores/${storeId}/customers`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify(formData),
      });
      if (!response.ok) {
        const err = await response.json().catch(() => ({}));
        throw new Error(err.error || '顧客の作成に失敗しました');
      }
      toast({ title: '顧客を作成しました' });
      setShowCreateDialog(false);
      fetchCustomers();
    } finally {
      setIsCreating(false);
    }
  };

  const today = jstToday();
  const hasMore = customers.length < total;
  const isFiltered = !!debouncedSearch || segmentFilter !== 'all' || !!tagFilter;

  const renderTags = (customer: Customer, className = '') => {
    const { shown, rest } = summarizeTags(customer.tags, 2);
    if (shown.length === 0) return null;
    return (
      <span className={`inline-flex flex-wrap items-center gap-1 ${className}`} aria-label="タグ">
        {shown.map((t) => (
          <span key={t} className="inline-flex max-w-[9rem] items-center truncate rounded-full bg-muted px-2 text-[11px] leading-5 text-muted-foreground">{t}</span>
        ))}
        {rest > 0 && <span className="text-[11px] leading-5 text-muted-foreground">+{rest}</span>}
      </span>
    );
  };

  const listBody = (
    <>
      {loading ? (
        <ListSkeleton rows={5} />
      ) : customers.length === 0 ? (
        <div className="rounded-2xl bg-card px-4 py-10 text-center">
          <p className="text-muted-foreground">{isFiltered ? '条件に合う顧客が見つかりませんでした' : 'まだ顧客が登録されていません'}</p>
          <p className="mt-1 text-xs text-muted-foreground">
            {isFiltered ? '検索語や絞り込みを変えてみてください' : 'LINE 予約が入ると自動で登録されます。手動で追加することもできます'}
          </p>
          {isFiltered ? (
            <Button variant="outline" size="sm" className="mt-4" onClick={() => { setSearchQuery(''); setSegmentFilter('all'); setTagFilter(null); }}>
              絞り込みを解除
            </Button>
          ) : (
            <Button size="sm" className="mt-4" onClick={() => setShowCreateDialog(true)}>
              <UserPlus className="mr-2 h-4 w-4" aria-hidden="true" />
              顧客を追加
            </Button>
          )}
        </div>
      ) : (
        <>
          {/* 1 人 1 行（スマホ・パソコン共通） */}
          <ul className="divide-y overflow-hidden rounded-2xl bg-card" aria-label="顧客一覧" data-slot="customer-rows">
            {customers.map((customer) => {
              const segment = determineSegmentForList(customer);
              const selected = selectedId === customer.id;
              return (
                <li key={customer.id}>
                  <button
                    type="button"
                    data-slot="customer-row"
                    data-selected={selected ? 'true' : undefined}
                    aria-current={selected ? 'true' : undefined}
                    onClick={() => onCustomerClick?.(customer)}
                    className={`dash-row grid w-full min-h-[4.25rem] grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-3 px-3 py-2.5 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring sm:px-4 ${
                      selected ? 'bg-primary/10 shadow-[inset_3px_0_0_hsl(var(--primary))]' : 'hover:bg-muted/50 active:bg-muted/60'
                    }`}
                  >
                    <Avatar className="h-10 w-10 shrink-0">
                      {customer.line_picture_url && <AvatarImage src={customer.line_picture_url} alt="" />}
                      <AvatarFallback>{customer.name.charAt(0)}</AvatarFallback>
                    </Avatar>
                    <span className="min-w-0">
                      <span className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                        <span className="max-w-full truncate text-[15px] font-semibold">{customer.name}</span>
                        {customer.line_friend_only ? (
                          <span className="shrink-0 rounded-full bg-[#06C755]/10 px-2 text-[11px] font-semibold leading-5 text-[#06A94A]">LINE 友だち（予約なし）</span>
                        ) : (
                          <span className={`shrink-0 rounded-full px-2 text-[11px] font-semibold leading-5 ${segmentBadgeClass(segment)}`}>{getSegmentLabel(segment)}</span>
                        )}
                        {hasCustomerCaution(customer) && (
                          <span className="inline-flex shrink-0 items-center gap-0.5 text-[11px] font-semibold text-red-700" data-slot="customer-caution-mark" title="アレルギー・既往歴の登録があります（内容は顧客詳細で確認）">
                            <AlertTriangle className="h-3 w-3" aria-hidden="true" />
                            注意あり
                          </span>
                        )}
                        {ticketBadges[customer.id] && (
                          <span className="shrink-0 rounded-full bg-orange-50 px-2 text-[11px] font-semibold leading-5 text-orange-800" data-slot="customer-ticket-badge">{ticketBadges[customer.id]}</span>
                        )}
                      </span>
                      <span className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-muted-foreground">
                        <span className="tabular-nums">{customer.phone || '電話番号なし'}</span>
                        {renderTags(customer)}
                      </span>
                    </span>
                    <span className="shrink-0 text-right text-xs tabular-nums text-muted-foreground">
                      <span className="block text-[13px] font-semibold text-foreground">
                        {customer.total_visits} 回<span className="hidden sm:inline">・{yenFmt.format(customer.total_spent)}</span>
                      </span>
                      <span className="block sm:hidden">{yenFmt.format(customer.total_spent)}</span>
                      <span className="block">{lastVisitLabel(customer.last_visit_date, today)}</span>
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>

          {hasMore && (
            <div className="pt-3 text-center">
              <Button variant="outline" className="h-11 w-full rounded-full bg-card md:h-9 md:w-auto" onClick={loadMore} disabled={loadingMore}>
                {loadingMore ? '読み込み中…' : `さらに読み込む（残り ${total - customers.length} 件）`}
              </Button>
            </div>
          )}
        </>
      )}
    </>
  );

  const filters = (
    <div className="space-y-2" data-slot="customer-filters">
      {/* 検索・タグ・セグメント: スマホ・タブレットでは、スクロールしても上に残す */}
      <div className={`${stickyFilters ? 'admin-sticky admin-sticky-tools ' : ''}flex flex-col gap-2`} data-slot="customer-tools">
      <div className="flex items-center gap-2">
        <SearchBar
          value={searchQuery}
          onChange={setSearchQuery}
          placeholder="顧客名、電話番号、メール、タグで検索"
          ariaLabel="顧客を検索"
          className="min-w-0 flex-1 [&_input]:h-11 [&_input]:rounded-full [&_input]:border-0 [&_input]:bg-card md:[&_input]:h-10"
        />
        {/* タグで絞り込み（店舗にタグが 1 つでもあるとき） */}
        {(storeTags.length > 0 || tagFilter) && (
          <Select value={tagFilter || '__all__'} onValueChange={(v) => setTagFilter(v === '__all__' ? null : v)}>
            <SelectTrigger className="h-11 w-[8.5rem] shrink-0 rounded-full border-0 bg-card md:h-10 md:w-[200px]" aria-label="タグで絞り込み">
              <SelectValue placeholder="タグで絞り込み" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="__all__">タグ: すべて</SelectItem>
              {[...new Set([...(tagFilter ? [tagFilter] : []), ...storeTags])].map((t) => <SelectItem key={t} value={t}>{t}</SelectItem>)}
            </SelectContent>
          </Select>
        )}
      </div>
      {tagFilter && (
        <div className="flex items-center gap-2 text-sm">
          <span className="inline-flex items-center gap-1 rounded-full bg-card py-0.5 pl-2.5 pr-1 text-xs">
            <Tag className="h-3 w-3" aria-hidden="true" />
            <span className="max-w-[12rem] truncate">{tagFilter}</span>
            <button type="button" onClick={() => setTagFilter(null)} aria-label="タグの絞り込みを解除" className="inline-flex h-6 w-6 items-center justify-center rounded-full hover:bg-muted active:bg-muted">
              <X className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          </span>
          <span className="text-xs text-muted-foreground">のタグで絞り込み中</span>
        </div>
      )}
      <ChipFilter items={SEGMENT_ITEMS} value={segmentFilter} onChange={setSegmentFilter} ariaLabel="セグメントで絞り込み" />
      </div>
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 px-1 text-xs text-muted-foreground">
        <span className="flex items-center gap-2">
          <span className="tabular-nums" data-slot="customer-total">{loading ? '読み込み中…' : `${total} 件`}</span>
          {/* 並び替え（選んだ並びは端末ごとに覚える） */}
          <Select value={sort} onValueChange={(v) => setSort(resolveCustomerSort(v))}>
            <SelectTrigger className="h-9 w-[12.5rem] rounded-full border-0 bg-card text-xs text-foreground" aria-label="並び替え" data-slot="customer-sort">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {CUSTOMER_SORT_OPTIONS.map((o) => (
                <SelectItem key={o.value} value={o.value} title={o.hint} data-slot={`customer-sort-${o.value}`}>{o.label}</SelectItem>
              ))}
            </SelectContent>
          </Select>
        </span>
        {/* 予約なしの LINE 友だち（自動登録）がいるときだけ切り替えを出す */}
        {(friendOnlyCount > 0 || showFriends) && (
          <label className="flex items-center gap-2" data-slot="friends-toggle">
            <input type="checkbox" className="h-4 w-4" checked={showFriends} onChange={(e) => setShowFriends(e.target.checked)} />
            LINE 友だちのみも表示（{friendOnlyCount} 人）
          </label>
        )}
      </div>
    </div>
  );

  return (
    <>
      <div className="space-y-3" data-slot="customer-list">
        {filters}
        {listBody}
        {/* スマホ: 固定の「追加」ボタン（下のメニュー 56px + safe area の上）。パソコンはページの見出しのボタン */}
        <div className="fixed right-4 z-20 bottom-[calc(3.5rem+env(safe-area-inset-bottom)+0.75rem)] md:hidden">
          <Button type="button" data-slot="fab" className="h-12 rounded-full px-5 text-base shadow-lg" onClick={() => setShowCreateDialog(true)} aria-label="顧客を追加">
            <Plus className="mr-1 h-5 w-5" aria-hidden="true" />
            追加
          </Button>
        </div>
        {/* 固定ボタンに最後の行が隠れないよう余白 */}
        <div className="h-16 md:hidden" aria-hidden="true" />
      </div>

      {/* 顧客作成（スマホは全画面シート） */}
      <MobileSheet
        open={showCreateDialog}
        onOpenChange={setShowCreateDialog}
        title="新規顧客を追加"
        description="顧客情報を入力してください"
        leftLabel="キャンセル"
        desktopClassName="md:max-w-2xl"
        footer={
          <Button type="submit" form="customer-form" className="w-full h-12 md:h-10 text-base md:text-sm" disabled={isCreating}>
            {isCreating ? '保存中…' : '追加'}
          </Button>
        }
      >
        <div className="p-4 md:p-6">
          <CustomerForm
            formId="customer-form"
            onSubmit={handleCreateCustomer}
            onCancel={() => setShowCreateDialog(false)}
            submitLabel="追加"
            isSubmitting={isCreating}
            storeId={storeId}
            hideActions
          />
        </div>
      </MobileSheet>
    </>
  );
}
