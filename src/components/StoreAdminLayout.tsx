'use client';

import { useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { useRouter } from 'next/navigation';
import {
  LayoutDashboard,
  BookOpen,
  FileText,
  Calendar,
  CalendarDays,
  PanelBottom,
  MessageSquareText,
  MessagesSquare,
  ClipboardList,
  Gift,
  StickyNote,
  Send,
  Settings,
  MoreHorizontal,
  LogOut,
  ChevronLeft,
  ChevronRight,
  Users
} from 'lucide-react';
import { Sheet, SheetContent, SheetTrigger, SheetTitle } from '@/components/ui/sheet';
import { cn } from '@/lib/utils';
import { applyStoreAdminUi, clearStoreAdminUi } from '@/lib/ui-style';
import { buildStoreAdminNav, groupStoreAdminNav, resolveVisibleTabs, splitBottomNav, type StoreAdminNavId, type StoreAdminTabId } from '@/lib/store-admin-tabs';

interface StoreAdminLayoutProps {
  children: React.ReactNode;
  storeId: string;
  storeName?: string;
  userEmail?: string;
  onLogout?: () => void;
  /** 表示するタブ（stores.admin_visible_tabs）。null / 未指定 = すべて表示 */
  visibleTabs?: StoreAdminTabId[] | null;
  /** 「カレンダー」をメニューに出すか（admin_visible_options.calendar の判定結果） */
  showCalendar?: boolean;
  /** 「リッチメニュー」をメニューに出すか（admin_visible_options.rich_menu の判定結果） */
  showRichMenu?: boolean;
  /** 「LINE メッセージ」をメニューに出すか（admin_visible_options.line_messages の判定結果。未設定は非表示） */
  showLineMessages?: boolean;
  /** 「トーク」をメニューに出すか（表示の設定が ON で、トーク機能が ON の店舗） */
  showChat?: boolean;
  /** 「機能ガイド」をメニューに出すか（admin_visible_options.feature_guide の判定結果。未設定は非表示） */
  showGuide?: boolean;
  /** トークの未読の合計（メニューにバッジで出す） */
  chatUnread?: number;
}

const allMenuItems: { id: StoreAdminNavId; label: string; icon: typeof LayoutDashboard }[] = [
  { id: 'dashboard', label: 'ダッシュボード', icon: LayoutDashboard },
  { id: 'reservations', label: '予約管理', icon: Calendar },
  { id: 'calendar', label: 'カレンダー', icon: CalendarDays },
  { id: 'customers', label: '顧客管理', icon: Users },
  { id: 'chat', label: 'トーク', icon: MessagesSquare },
  { id: 'surveys', label: 'アンケート管理', icon: ClipboardList },
  { id: 'lotteries', label: '抽選管理', icon: Gift },
  { id: 'walls', label: '寄せ書き', icon: StickyNote },
  { id: 'broadcasts', label: '配信', icon: Send },
  { id: 'linemessages', label: 'LINE メッセージ', icon: MessageSquareText },
  { id: 'richmenu', label: 'リッチメニュー', icon: PanelBottom },
  { id: 'guide', label: '機能ガイド', icon: BookOpen },
  { id: 'settings', label: '設定', icon: Settings },
];

type MenuItem = (typeof allMenuItems)[number];

/** スマホの下のメニューでは、短い名前で出す */
const BOTTOM_NAV_LABELS: Partial<Record<StoreAdminNavId, string>> = { dashboard: 'ホーム', reservations: '予約', customers: '顧客', surveys: 'アンケート', lotteries: '抽選' };

/** スマホの上の帯に画面の名前を出し始めるスクロールの量（画面の見出しが隠れるあたり） */
const TOPBAR_TITLE_AFTER_PX = 48;

function NavBadge({ count, className }: { count: number; className?: string }) {
  if (count <= 0) return null;
  return (
    <span data-slot="nav-badge" aria-label={`未読 ${count} 件`} className={cn('rounded-full bg-red-500 px-1.5 py-0.5 text-[10px] font-bold leading-none text-white', className)}>
      {count > 99 ? '99+' : count}
    </span>
  );
}

interface NavListProps {
  groups: { label: string; items: MenuItem[] }[];
  activeTab: string;
  onTabChange: (tabId: string) => void;
  isCollapsed?: boolean;
  /** メニューの項目に出す数（未読など） */
  badges?: Partial<Record<StoreAdminNavId, number>>;
}

/** まとまり（毎日 / お客様 / 集客 / そのほか）ごとに並べたメニュー */
function NavList({ groups, activeTab, onTabChange, isCollapsed = false, badges }: NavListProps) {
  return (
    <>
      {groups.map((group, index) => (
        <div key={group.label} role="group" aria-label={group.label} data-slot="admin-nav-group">
          {isCollapsed ? index > 0 && <div className="mx-2 my-2 border-t border-border" /> : <p className={cn('px-2.5 pb-1 text-[11px] text-muted-foreground', index === 0 ? 'pt-1' : 'pt-4')}>{group.label}</p>}
          {group.items.map((item) => {
            const Icon = item.icon;
            const isActive = activeTab === item.id;
            const badge = badges?.[item.id] ?? 0;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => onTabChange(item.id)}
                title={isCollapsed ? item.label : undefined}
                aria-current={isActive ? 'page' : undefined}
                className={cn(
                  'admin-nav-item relative flex w-full items-center rounded-[10px] text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                  isCollapsed ? 'justify-center px-2 py-2.5' : 'gap-2.5 px-2.5 py-2',
                  isActive ? 'bg-card font-semibold text-foreground shadow-sm' : 'text-muted-foreground'
                )}
              >
                <Icon className={cn('h-[18px] w-[18px] shrink-0', isActive && 'text-primary')} aria-hidden="true" />
                {!isCollapsed && <span className="min-w-0 truncate">{item.label}</span>}
                <NavBadge count={badge} className={isCollapsed ? 'absolute right-0.5 top-0.5' : 'ml-auto'} />
              </button>
            );
          })}
        </div>
      ))}
    </>
  );
}

function StoreMark({ storeName, size }: { storeName?: string; size: 'sm' | 'md' }) {
  return (
    <span aria-hidden="true" className={cn('grid shrink-0 place-items-center bg-primary font-bold text-primary-foreground', size === 'md' ? 'h-9 w-9 rounded-[11px]' : 'h-8 w-8 rounded-[10px] text-sm')}>
      {storeName?.charAt(0) || 'S'}
    </span>
  );
}

export default function StoreAdminLayout({
  children,
  storeId,
  storeName,
  userEmail,
  onLogout,
  visibleTabs,
  showCalendar = false,
  showRichMenu = false,
  showLineMessages = false,
  showChat = false,
  showGuide = false,
  chatUnread = 0,
}: StoreAdminLayoutProps) {
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const searchParams = useSearchParams();
  const router = useRouter();

  // 店舗設定で非表示にされたタブを除外（null = すべて表示）
  const visibleIds = buildStoreAdminNav(resolveVisibleTabs(visibleTabs), { calendar: showCalendar, richMenu: showRichMenu, lineMessages: showLineMessages, chat: showChat, guide: showGuide });
  const menuItems = allMenuItems.filter((item) => visibleIds.includes(item.id));
  const badges: Partial<Record<StoreAdminNavId, number>> = { chat: chatUnread };

  // 店舗管理者ページだけの決まり（スマホの全画面ダイアログなど）の目印を <html> に付け、離れるときに外す
  useEffect(() => {
    applyStoreAdminUi();
    return () => clearStoreAdminUi();
  }, []);

  // スマホの上の帯: 中身をスクロールしたら、いまの画面の名前を出す
  const mainRef = useRef<HTMLElement>(null);
  const [scrolled, setScrolled] = useState(false);
  const handleMainScroll = () => {
    const next = (mainRef.current?.scrollTop ?? 0) > TOPBAR_TITLE_AFTER_PX;
    setScrolled((prev) => (prev === next ? prev : next));
  };

  // 現在のアクティブなタブを判定
  const activeTab = searchParams.get('tab') || 'dashboard';

  // 非表示タブに URL で直接アクセスされた場合は、表示可能な先頭のタブへ移動
  const firstVisible = menuItems[0]?.id;
  const activeTabHidden = !menuItems.some((item) => item.id === activeTab);
  useEffect(() => {
    if (activeTabHidden && firstVisible) {
      router.replace(`/${storeId}/admin?tab=${firstVisible}`);
    }
  }, [activeTabHidden, firstVisible, router, storeId]);
  
  // 別の画面に移ったら、いちばん上から見せる
  useEffect(() => {
    if (mainRef.current) mainRef.current.scrollTop = 0;
    setScrolled(false);
  }, [activeTab]);

  const handleTabChange = (tabId: string) => {
    router.push(`/${storeId}/admin?tab=${tabId}`);
    setMobileMenuOpen(false);
  };

  const itemOf = (id: StoreAdminNavId) => allMenuItems.find((item) => item.id === id);
  const toGroups = (ids: StoreAdminNavId[]) =>
    groupStoreAdminNav(ids).map((g) => ({ label: g.label, items: g.ids.map(itemOf).filter((item): item is MenuItem => !!item) }));
  const groups = toGroups(visibleIds);
  // スマホの下のメニュー: 毎日使うものを先頭に 4 つ + 残りは「その他」
  const bottom = splitBottomNav(visibleIds);
  const bottomItems = bottom.main.map(itemOf).filter((item): item is MenuItem => !!item);
  const restGroups = toGroups(bottom.rest);
  const restActive = bottom.rest.includes(activeTab as StoreAdminNavId);
  const restBadge = bottom.rest.reduce((sum, id) => sum + (badges[id] ?? 0), 0);
  const activeLabel = itemOf(activeTab as StoreAdminNavId)?.label ?? '';

  return (
    <div className="store-admin-bg flex h-dvh bg-background" data-slot="store-admin-root">
      {/* パソコン: 左のメニュー（背景は画面と同じ色。選んでいる項目だけ白く浮かせる） */}
      <div className={cn('relative hidden shrink-0 transition-[width] duration-200 lg:flex lg:flex-col', sidebarCollapsed ? 'lg:w-[4.25rem]' : 'lg:w-[14.5rem]')} data-slot="admin-sidebar">
        <div className={cn('flex items-center gap-2.5 pb-3 pt-4', sidebarCollapsed ? 'justify-center px-2' : 'px-5')}>
          <StoreMark storeName={storeName} size="md" />
          {!sidebarCollapsed && (
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm font-semibold leading-tight">{storeName || '店舗'}</p>
              <p className="text-[11px] text-muted-foreground">店舗管理</p>
            </div>
          )}
        </div>
        <nav className="flex-1 overflow-y-auto px-3 pb-3" aria-label="メニュー">
          <NavList groups={groups} activeTab={activeTab} onTabChange={handleTabChange} isCollapsed={sidebarCollapsed} badges={badges} />
        </nav>
        <div className={cn('grid gap-1 pb-3', sidebarCollapsed ? 'px-2' : 'px-3')}>
          {!sidebarCollapsed && userEmail && <p className="truncate px-2.5 text-[11px] text-muted-foreground">{userEmail}</p>}
          {onLogout && (
            <button type="button" onClick={onLogout} title={sidebarCollapsed ? 'ログアウト' : undefined} className={cn('admin-nav-item flex w-full items-center rounded-[10px] text-sm text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring', sidebarCollapsed ? 'justify-center px-2 py-2.5' : 'gap-2.5 px-2.5 py-2')}>
              <LogOut className="h-[18px] w-[18px]" aria-hidden="true" />
              {!sidebarCollapsed && <span>ログアウト</span>}
            </button>
          )}
          <button
            type="button"
            onClick={() => setSidebarCollapsed(!sidebarCollapsed)}
            aria-label={sidebarCollapsed ? 'サイドバーを展開' : 'サイドバーを折りたたむ'}
            className={cn('admin-nav-item flex w-full items-center rounded-[10px] text-sm text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring', sidebarCollapsed ? 'justify-center px-2 py-2.5' : 'gap-2.5 px-2.5 py-2')}
          >
            {sidebarCollapsed ? <ChevronRight className="h-[18px] w-[18px]" aria-hidden="true" /> : <ChevronLeft className="h-[18px] w-[18px]" aria-hidden="true" />}
            {!sidebarCollapsed && <span>メニューをたたむ</span>}
          </button>
        </div>
      </div>

      {/* メインコンテンツ */}
      <div className="flex-1 min-w-0 w-full flex flex-col overflow-hidden">
        {/* スマホ: 上の帯（店舗名。スクロールすると、いまの画面の名前が真ん中に入る） */}
        <header className="admin-topbar relative z-10 flex items-center gap-2 px-4 pb-2 pt-[calc(0.5rem+env(safe-area-inset-top))] lg:hidden" data-slot="admin-topbar" data-scrolled={scrolled ? 'true' : 'false'}>
          <StoreMark storeName={storeName} size="sm" />
          <p className={cn('min-w-0 truncate text-[13px] font-semibold text-muted-foreground', scrolled ? 'max-w-[32%]' : 'flex-1')}>{storeName || '店舗管理'}</p>
          <p className="admin-topbar-title pointer-events-none absolute bottom-2.5 left-1/2 max-w-[44%] truncate text-base font-bold" data-slot="admin-topbar-title" aria-hidden={scrolled ? undefined : true}>
            {activeLabel}
          </p>
        </header>

        {/* コンテンツエリア */}
        <main ref={mainRef} onScroll={handleMainScroll} className="flex-1 min-w-0 overflow-y-auto overflow-x-hidden overscroll-y-contain">
          {children}
        </main>

        {/* スマホ: 下のメニュー（毎日使うもの + 「その他」） */}
        <nav className="shrink-0 border-t border-border bg-card px-2 pb-[env(safe-area-inset-bottom)] lg:hidden" aria-label="主要メニュー" data-slot="admin-bottom-nav">
          <ul className="grid" style={{ gridTemplateColumns: `repeat(${bottomItems.length + (bottom.rest.length > 0 ? 1 : 0)}, minmax(0, 1fr))` }}>
            {bottomItems.map((item) => {
              const Icon = item.icon;
              const isActive = activeTab === item.id;
              return (
                <li key={item.id}>
                  <button
                    type="button"
                    onClick={() => handleTabChange(item.id)}
                    aria-current={isActive ? 'page' : undefined}
                    className={cn('flex min-h-14 w-full flex-col items-center justify-center gap-0.5 px-1 py-1.5 text-[11px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring', isActive ? 'font-semibold text-foreground' : 'text-muted-foreground')}
                  >
                    <span className={cn('relative grid h-7 w-[3.25rem] place-items-center rounded-full transition-colors', isActive && 'bg-primary/15 text-primary')}>
                      <Icon className="h-5 w-5" aria-hidden="true" />
                      <NavBadge count={badges[item.id] ?? 0} className="absolute -top-1 right-0" />
                    </span>
                    <span className="max-w-full truncate">{BOTTOM_NAV_LABELS[item.id] ?? item.label}</span>
                  </button>
                </li>
              );
            })}
            {bottom.rest.length > 0 && (
              <li>
                <Sheet open={mobileMenuOpen} onOpenChange={setMobileMenuOpen}>
                  <SheetTrigger asChild>
                    <button type="button" aria-label="その他のメニューを開く" className={cn('flex min-h-14 w-full flex-col items-center justify-center gap-0.5 px-1 py-1.5 text-[11px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring', restActive ? 'font-semibold text-foreground' : 'text-muted-foreground')}>
                      <span className={cn('relative grid h-7 w-[3.25rem] place-items-center rounded-full transition-colors', restActive && 'bg-primary/15 text-primary')}>
                        <MoreHorizontal className="h-5 w-5" aria-hidden="true" />
                        <NavBadge count={restBadge} className="absolute -top-1 right-0" />
                      </span>
                      <span>その他</span>
                    </button>
                  </SheetTrigger>
                  <SheetContent side="bottom" className="store-admin-bg max-h-[85dvh] overflow-y-auto rounded-t-2xl bg-background p-4 pb-[calc(1rem+env(safe-area-inset-bottom))]" data-slot="admin-more-sheet">
                    <SheetTitle className="sr-only">その他のメニュー</SheetTitle>
                    <NavList groups={restGroups} activeTab={activeTab} onTabChange={handleTabChange} badges={badges} />
                    <div className="mt-4 border-t border-border pt-3">
                      {userEmail && <p className="truncate px-2.5 pb-1 text-[11px] text-muted-foreground">{userEmail}</p>}
                      {onLogout && (
                        <button type="button" onClick={onLogout} className={cn('admin-nav-item flex w-full items-center rounded-[10px] text-sm text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring', 'gap-2.5 px-2.5 py-2')}>
                          <LogOut className="h-[18px] w-[18px]" aria-hidden="true" />
                          ログアウト
                        </button>
                      )}
                    </div>
                  </SheetContent>
                </Sheet>
              </li>
            )}
          </ul>
        </nav>
      </div>
    </div>
  );
}
