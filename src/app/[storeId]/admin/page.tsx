'use client';

import { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import { useParams, useSearchParams, useRouter } from 'next/navigation';
import Image from 'next/image';
import { getSupabaseClient } from '@/lib/supabase';
import ReservationInfoRows from '@/components/ReservationInfoRows';
import { formatStayRangeShort, isStayReservation } from '@/lib/stay-display';
import StoreAdminGuide, { GuideHint } from '@/components/StoreAdminGuide';
import { STORE_ADMIN_HINTS } from '@/lib/store-admin-guide';
import type { AdminReservationInput } from '@/lib/reservation-detail-items';
import { User } from '@supabase/supabase-js';
import { Store } from '@/types/store';
import { Form } from '@/types/form';
import { SurveyForm } from '@/types/survey';
import FormEditModal, { type EditableForm, isLotteryForm } from '@/components/FormEditor/FormEditModal';
import LotteryFormList from '@/components/LotteryFormList';
import LotteryEntryList from '@/components/LotteryEntryList';
import LotteryDeferredPanel from '@/components/LotteryDeferredPanel';
import WallAdminPanel from '@/components/wall/WallAdminPanel';
import BroadcastPanel from '@/components/broadcast/BroadcastPanel';
import type { WallStats } from '@/types/wall';
import type { LotteryFormWithStats } from '@/types/lottery';
import StoreAdminLayout from '@/components/StoreAdminLayout';
import UiStyleSettings from '@/components/UiStyleSettings';
import StoreDigestSettings from '@/components/StoreDigestSettings';
import MonthlyReportView from '@/components/MonthlyReportView';
import { buildStoreAdminNav, resolveAdminVisibleOptions, resolveVisibleTabs } from '@/lib/store-admin-tabs';
import ReservationCalendar from '@/components/ReservationCalendar';
import RichMenuPanel from '@/components/rich-menu/RichMenuPanel';
import StoreFeatureGuide from '@/components/feature-guide/StoreFeatureGuide';
import ChatPanel from '@/components/chat/ChatPanel';
import ChatNotificationSettings from '@/components/chat/ChatNotificationSettings';
import ReservationAnalytics from '@/components/ReservationAnalytics';
import WaitlistPanel from '@/components/WaitlistPanel';
import CustomerList from '@/components/CustomerList';
import CustomerDetail from '@/components/CustomerDetail';
import CustomerAnalytics from '@/components/CustomerAnalytics';
import SurveyAnalytics from '@/components/SurveyAnalytics';
import { ChipFilter } from '@/components/customers/ChipTabs';
import ReservationEditForm from '@/components/ReservationEditForm';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Badge } from '@/components/ui/badge';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { useToast } from '@/components/ui/use-toast';
import ManualFormSettingsDialog from '@/components/ManualFormSettingsDialog';
import { ToastAction } from '@/components/ui/toast';
import { AUTH_REQUIRED_EVENT, syncAuthCookie, fetchWithAuth } from '@/lib/client-auth';
import { storeAdminAccessCheckUrl, storeAdminAccessError } from '@/lib/store-admin-access';
import { SearchBar } from '@/components/ui/search-bar';
import { useDebounce } from '@/hooks/use-debounce';
import { getReservationFormName } from '@/lib/form-display-name';
import {
  Search,
  Edit,
  Eye,
  Copy,
  ExternalLink,
  Calendar,
  FileText,
  ClipboardList,
  Settings as SettingsIcon,
  LogOut,
  Users,
  UserPlus
} from 'lucide-react';

interface Reservation {
  id: string;
  form_id: string;
  store_id: string;
  customer_name: string;
  customer_phone: string;
  customer_email?: string;
  reservation_date: string;
  reservation_time: string;
  status: 'pending' | 'confirmed' | 'cancelled' | 'completed';
  created_at: string;
  selected_menus?: unknown[];
  selected_options?: unknown[];
  customer_info?: unknown;
  source_medium?: string | null;
}

// 外部予約メール連携（媒体）バッジ
const EXTERNAL_SOURCE_LABELS: Record<string, string> = {
  salonboard: 'ホットペッパー',
  ekiten: 'エキテン',
};
function externalBadge(reservation: unknown) {
  const r = reservation as { is_external?: boolean; external_source?: string };
  if (!r.is_external) return null;
  return (
    <span className="text-[10px] px-1.5 py-0.5 rounded-full font-medium bg-purple-50 text-purple-700 border border-purple-200 whitespace-nowrap">
      {EXTERNAL_SOURCE_LABELS[r.external_source || ''] || '外部'}予約
    </span>
  );
}

// 店舗側手動予約フォーム（スタッフの代理登録）で作成された予約のバッジ
function manualEntryBadge(reservation: unknown) {
  const r = reservation as { customer_info?: { entry_source?: string }; line_user_id?: string | null };
  if (r.customer_info?.entry_source !== 'staff_manual') return null;
  return (
    <span className="text-[10px] px-1.5 py-0.5 rounded-full font-medium bg-[rgb(254,225,190)] text-[rgb(200,100,10)] border border-[rgb(244,144,49)]/40 whitespace-nowrap">
      店舗登録{r.line_user_id ? '' : '（LINEなし）'}
    </span>
  );
}

export default function StoreAdminPage() {
  const params = useParams();
  const searchParams = useSearchParams();
  const storeId = params.storeId as string;
  const { toast } = useToast();
  // 店舗側手動予約フォームの設定ダイアログ（開いているフォーム）
  const [manualSettingsTarget, setManualSettingsTarget] = useState<{ id: string; name: string } | null>(null);
  
  const [user, setUser] = useState<User | null>(null);
  const [store, setStore] = useState<Store | null>(null);
  const [forms, setForms] = useState<Form[]>([]);
  const [surveyForms, setSurveyForms] = useState<SurveyForm[]>([]);
  const [reservations, setReservations] = useState<Reservation[]>([]);
  const [surveyResponses, setSurveyResponses] = useState<any[]>([]);
  const [selectedSurveyFormId, setSelectedSurveyFormId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [editingForm, setEditingForm] = useState<EditableForm | null>(null);
  const [lotteryForms, setLotteryForms] = useState<LotteryFormWithStats[]>([]);
  const [lotteryRefreshKey, setLotteryRefreshKey] = useState(0);
  const [lotteryTodayCount, setLotteryTodayCount] = useState<number | null>(null);
  // ダッシュボード用: 寄せ書きの確認待ち（公開中の店舗のみ）
  const [wallStats, setWallStats] = useState<WallStats | null>(null);
  const [showEditModal, setShowEditModal] = useState(false);
  const [selectedReservation, setSelectedReservation] = useState<Reservation | null>(null);
  // 予約詳細モーダルの「予約内容を編集」モード
  const [isEditingReservation, setIsEditingReservation] = useState(false);
  const [showReservationDetail, setShowReservationDetail] = useState(false);

  // ログイン関連
  const [loginForm, setLoginForm] = useState({ email: '', password: '' });
  const [loginError, setLoginError] = useState('');
  const [isLoggingIn, setIsLoggingIn] = useState(false);
  const [checkingAuth, setCheckingAuth] = useState(true);
  
  // タブとフィルター
  const requestedTab = searchParams.get('tab') || 'dashboard';
  const [formSearchQuery, setFormSearchQuery] = useState('');
  const [reservationFilterStatus, setReservationFilterStatus] = useState<string>('all');
  const [reservationSearchQuery, setReservationSearchQuery] = useState<string>('');
  const debouncedReservationSearch = useDebounce(reservationSearchQuery, 300);
  const [surveyResponseSearchQuery, setSurveyResponseSearchQuery] = useState<string>('');
  const debouncedSurveyResponseSearch = useDebounce(surveyResponseSearchQuery, 300);
  const [dashboardReservationSearch, setDashboardReservationSearch] = useState<string>('');
  const debouncedDashboardReservationSearch = useDebounce(dashboardReservationSearch, 300);
  const router = useRouter();
  const reservationView = searchParams.get('view') || 'list';

  // 顧客管理関連
  const [selectedCustomerId, setSelectedCustomerId] = useState<string | null>(null);
  const [showCustomerDetail, setShowCustomerDetail] = useState(false);
  const [customersRefreshKey, setCustomersRefreshKey] = useState(0);
  const [customersTotal, setCustomersTotal] = useState<number | null>(null);
  // 顧客一覧のタグ絞り込み（顧客詳細のタグをタップしたときに設定）
  const [customersTagFilter, setCustomersTagFilter] = useState<string | null>(null);
  // アンケート管理: 回答一覧 / 分析 の切り替え
  const [surveyView, setSurveyView] = useState<'list' | 'analytics'>('list');
  // ディープリンク: ?tab=customers&customerId=... で顧客詳細を直接開く（抽選履歴の「顧客情報を見る」など）
  const customerIdParam = searchParams.get('customerId');
  useEffect(() => {
    if (customerIdParam) {
      setSelectedCustomerId(customerIdParam);
      setShowCustomerDetail(true);
    }
  }, [customerIdParam]);
  const customersView = searchParams.get('customersView') || 'list';

  // マスター/システム管理者として開いているか（店舗ごとのタブ表示制御を受けない）
  const [isUpperAdminUser, setIsUpperAdminUser] = useState(false);
  const [upperAdminRole, setUpperAdminRole] = useState<'master' | 'system' | null>(null);
  // 上位管理者が「店舗管理者の見え方」で確認するモード（同じブラウザで店舗管理者の表示を確認するため。端末内にだけ保持）
  const [previewAsStoreAdmin, setPreviewAsStoreAdmin] = useState(false);
  useEffect(() => {
    try { setPreviewAsStoreAdmin(sessionStorage.getItem(`store_admin_preview_${storeId}`) === '1'); } catch {}
  }, [storeId]);
  const togglePreviewAsStoreAdmin = (on: boolean) => {
    setPreviewAsStoreAdmin(on);
    try { on ? sessionStorage.setItem(`store_admin_preview_${storeId}`, '1') : sessionStorage.removeItem(`store_admin_preview_${storeId}`); } catch {}
  };

  // 店舗設定（admin_visible_tabs）で非表示のタブは描画しない（レイアウト側で先頭の表示タブへ移動する）
  // 店舗設定を適用するか: 店舗管理者本人、または上位管理者が「店舗管理者の見え方」で確認中
  const applyStoreSettings = !isUpperAdminUser || previewAsStoreAdmin;
  const visibleTabsForUser = applyStoreSettings ? (store?.admin_visible_tabs ?? null) : null;
  const visibleTabIds = resolveVisibleTabs(visibleTabsForUser);
  // タブ内の項目単位の表示（フォーム管理 / 顧客詳細の履歴）。上位管理者はすべて表示
  const adminOptions = resolveAdminVisibleOptions(visibleTabsForUser, store?.admin_visible_options ?? null, !applyStoreSettings);
  // メニューに出す項目（タブ + カレンダー。カレンダーは未設定なら「予約管理」に連動）
  // トーク: 表示の設定（admin_visible_options.chat。未設定は非表示）が ON で、運営がトーク機能を ON にした店舗だけ出す
  const [chatState, setChatState] = useState<{ enabled: boolean; unread: number }>({ enabled: false, unread: 0 });
  const chatOptionOn = adminOptions.chat;
  useEffect(() => {
    if (!storeId || !user || !chatOptionOn) return;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const check = async () => {
      if (stopped) return;
      // 画面が見えているときだけ確かめる（30 秒おき。トークを開いているあいだは、トークの画面が 15 秒おきに更新する）
      if (document.visibilityState === 'visible') {
        try {
          const res = await fetchWithAuth(`/api/stores/${storeId}/chat/unread`, { credentials: 'include', cache: 'no-store' });
          if (res.ok) {
            const json = await res.json();
            if (!stopped) setChatState({ enabled: json.enabled === true, unread: Number(json.unread) || 0 });
          }
        } catch {}
      }
      if (!stopped) timer = setTimeout(check, 30000);
    };
    void check();
    return () => {
      stopped = true;
      if (timer) clearTimeout(timer);
    };
  }, [storeId, user, chatOptionOn]);
  const showChat = chatOptionOn && chatState.enabled;
  const navIds = buildStoreAdminNav(visibleTabIds, { calendar: adminOptions.calendar, richMenu: adminOptions.rich_menu, chat: showChat, guide: adminOptions.feature_guide });
  const activeTab = navIds.includes(requestedTab as (typeof navIds)[number]) ? requestedTab : navIds[0];
  const wallTabVisible = visibleTabIds.includes('walls');

  // ダッシュボード用: 本日（JST）の抽選参加数
  useEffect(() => {
    if (!storeId || !user) return;
    let cancelled = false;
    (async () => {
      try {
        const jstNow = new Date(Date.now() + 9 * 60 * 60 * 1000);
        const start = new Date(Date.UTC(jstNow.getUTCFullYear(), jstNow.getUTCMonth(), jstNow.getUTCDate()) - 9 * 60 * 60 * 1000);
        const res = await fetch(`/api/stores/${storeId}/lotteries/entries?from=${encodeURIComponent(start.toISOString())}&limit=1`, { credentials: 'include' });
        if (!res.ok || cancelled) return;
        const json = await res.json();
        if (!cancelled) setLotteryTodayCount(typeof json.total === 'number' ? json.total : 0);
      } catch (e) {
        console.error('Lottery today count fetch error:', e);
      }
    })();
    return () => { cancelled = true; };
  }, [storeId, user, lotteryRefreshKey]);

  // ダッシュボード用: 寄せ書きの承認待ち / 通報で確認待ち
  useEffect(() => {
    if (!storeId || !user || activeTab !== 'dashboard') return;
    let cancelled = false;
    fetch(`/api/stores/${storeId}/wall/stats`, { credentials: 'include', cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : null))
      .then((json) => { if (!cancelled && json?.stats) setWallStats(json.stats); })
      .catch(() => {});
    return () => { cancelled = true; };
  }, [storeId, user, activeTab]);

  // 抽選フォームの集計を更新（引換・保存のあと）
  useEffect(() => {
    if (!storeId || !user || lotteryRefreshKey === 0) return;
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch(`/api/stores/${storeId}/lotteries`, { credentials: 'include' });
        if (!res.ok || cancelled) return;
        const data = await res.json();
        if (!cancelled) setLotteryForms(Array.isArray(data) ? data : []);
      } catch (e) {
        console.error('Lottery forms fetch error:', e);
      }
    })();
    return () => { cancelled = true; };
  }, [storeId, user, lotteryRefreshKey]);

  // 認証チェック
  useEffect(() => {
    const checkAuth = async () => {
      try {
        const supabase = getSupabaseClient();
        if (!supabase) {
          setUser(null);
          setCheckingAuth(false);
          return;
        }
        const { data: { session } } = await supabase.auth.getSession();
        
        if (session?.user) {
          // サーバー API はクッキー（sb-access-token）を最優先で認証するため、
          // 同じブラウザで別アカウント（テナント管理者など）のクッキーが残っていると
          // ロール判定やアクセス権限チェックが別人の結果になる。
          // 復元したセッションのトークンでクッキーを同期してから API を呼ぶ。
          await syncAuthCookie();
          setUser(session.user);
        } else {
          setUser(null);
        }
      } catch (err) {
        console.error('Auth check error:', err);
        setUser(null);
      } finally {
        setCheckingAuth(false);
      }
    };

    checkAuth();
  }, []);

  // ログイン処理
  const handleSignIn = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsLoggingIn(true);
    setLoginError('');

    try {
      const supabase = getSupabaseClient();
      if (!supabase) {
        setLoginError('Supabaseクライアントの初期化に失敗しました。環境変数が正しく設定されているか確認してください。');
        setIsLoggingIn(false);
        return;
      }

      // 入力値のバリデーション
      if (!loginForm.email || !loginForm.password) {
        setLoginError('メールアドレスとパスワードを入力してください');
        setIsLoggingIn(false);
        return;
      }

      console.log('[Login] Attempting to sign in with email:', loginForm.email);
      
      const { data, error } = await supabase.auth.signInWithPassword({
        email: loginForm.email.trim(),
        password: loginForm.password,
      });

      if (error) {
        console.error('[Login] Supabase auth error:', {
          message: error.message,
          status: error.status,
          name: error.name,
        });
        
        // エラーメッセージを日本語化
        let errorMessage = 'ログインに失敗しました';
        if (error.message.includes('Invalid login credentials')) {
          errorMessage = 'メールアドレスまたはパスワードが正しくありません';
        } else if (error.message.includes('Email not confirmed')) {
          errorMessage = 'メールアドレスの確認が完了していません。メールを確認してください';
        } else if (error.message.includes('User not found')) {
          errorMessage = 'ユーザーが見つかりません';
        } else if (error.status === 400) {
          errorMessage = `認証エラー: ${error.message}`;
        } else {
          errorMessage = error.message || 'ログインに失敗しました';
        }
        
        setLoginError(errorMessage);
        setIsLoggingIn(false);
        return;
      }

      if (!data.session) {
        console.error('[Login] No session returned');
        setLoginError('セッションの取得に失敗しました');
        setIsLoggingIn(false);
        return;
      }

      if (data.user) {
        console.log('[Login] Login successful for user:', data.user.email);
        setUser(data.user);
        
        // クッキーにアクセストークンを設定
        try {
          const cookieResponse = await fetch('/api/auth/set-cookie', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            credentials: 'include',
            body: JSON.stringify({ accessToken: data.session.access_token }),
          });

          if (!cookieResponse.ok) {
            const cookieError = await cookieResponse.json().catch(() => ({}));
            console.error('[Login] Failed to set cookie:', cookieError);
          }
        } catch (err) {
          console.error('[Login] Failed to set cookie:', err);
        }
        
        window.location.reload();
      } else {
        setLoginError('ユーザー情報の取得に失敗しました');
        setIsLoggingIn(false);
      }
    } catch (err) {
      console.error('[Login] Unexpected error:', err);
      setLoginError('予期しないエラーが発生しました。もう一度お試しください');
      setIsLoggingIn(false);
    }
  };

  // トークン自動更新時にサーバー用クッキーも追従させる（約 1 時間で失効するため）
  useEffect(() => {
    const supabase = getSupabaseClient();
    if (!supabase) return;
    const { data: { subscription } } = supabase.auth.onAuthStateChange((event) => {
      if (event === 'TOKEN_REFRESHED' || event === 'SIGNED_IN') {
        syncAuthCookie();
      }
    });
    return () => subscription.unsubscribe();
  }, []);

  // ログアウト処理
  const handleSignOut = async () => {
    try {
      const supabase = getSupabaseClient();
      if (supabase) {
        await supabase.auth.signOut();
      }
      document.cookie = 'sb-access-token=; path=/; expires=Thu, 01 Jan 1970 00:00:00 GMT';
      setUser(null);
      setStore(null);
      setForms([]);
      setSurveyForms([]);
      setReservations([]);
    } catch (err) {
      console.error('Logout error:', err);
    }
  };

  // API が再試行後も 401 を返した場合: 再ログインへ誘導するトーストを表示
  const signOutRef = useRef<() => void>(() => {});
  useEffect(() => {
    signOutRef.current = handleSignOut;
  });
  useEffect(() => {
    const onAuthRequired = () => {
      toast({
        title: '認証が必要です',
        description: 'ログインの有効期限が切れました。再度ログインしてください。',
        variant: 'destructive',
        duration: 15000,
        action: (
          <ToastAction altText="ログイン画面へ移動" onClick={() => signOutRef.current()}>
            ログインはこちら
          </ToastAction>
        ),
      });
    };
    window.addEventListener(AUTH_REQUIRED_EVENT, onAuthRequired);
    return () => window.removeEventListener(AUTH_REQUIRED_EVENT, onAuthRequired);
  }, [toast]);

  // データ取得（ログイン前でも店舗情報は取得）
  useEffect(() => {
    const fetchStore = async () => {
      try {
        const storeResponse = await fetch(`/api/stores/${storeId}`);
        if (storeResponse.ok) {
          const storeData = await storeResponse.json();
          setStore(storeData);
        }
      } catch (err) {
        console.error('Store fetch error:', err);
      }
    };

    if (storeId) {
      fetchStore();
    }
  }, [storeId]);

  // ユーザー認証後のデータ取得とアクセス権限チェック
  useEffect(() => {
    const fetchData = async () => {
      if (!user) return;
      
      try {
        setLoading(true);
        
        // アクセス権限チェック（マスター/システム管理者はスキップ）
        let isUpperAdmin = false;
        try {
          const roleRes = await fetch('/api/auth/role', { credentials: 'include' });
          if (roleRes.ok) {
            const roleData = await roleRes.json();
            // ロール判定が「今ログインしているユーザー本人」の結果であることを確認する
            // （クッキーが別アカウントのままだと別人のロールが返るため）
            const sameUser = !roleData.userId || roleData.userId === user.id;
            if (!sameUser) {
              console.warn('[Auth] role API user mismatch; treating as store admin', { roleUser: roleData.userId, sessionUser: user.id });
            }
            isUpperAdmin = sameUser && (roleData.role === 'master' || roleData.role === 'system');
            setUpperAdminRole(isUpperAdmin ? roleData.role : null);
          }
        } catch {}
        setIsUpperAdminUser(isUpperAdmin);

        // アクセス権限の確認を兼ねて店舗情報を取る。
        // ?full=1 は、マスター / 同じテナントのシステム管理者 / この店舗の店舗管理者なら 200、別の店舗は 403、未ログインは 401。
        // （店舗管理者の一覧の API は運営だけが呼べるので、ここの確認には使わない）
        const storeResponse = await fetchWithAuth(storeAdminAccessCheckUrl(storeId));
        const accessError = storeAdminAccessError(storeResponse.status);
        if (accessError) {
          setError(accessError);
          return;
        }
        const storeData = await storeResponse.json();
        setStore(storeData);
        
        const formsResponse = await fetchWithAuth(`/api/stores/${storeId}/forms`);
        if (formsResponse.ok) {
          const formsData = await formsResponse.json();
          setForms(formsData);
        }
        
        const surveysResponse = await fetchWithAuth(`/api/stores/${storeId}/surveys`);
        if (surveysResponse.ok) {
          const surveysData = await surveysResponse.json();
          setSurveyForms(surveysData);
        }

        const lotteriesResponse = await fetch(`/api/stores/${storeId}/lotteries`, { credentials: 'include' });
        if (lotteriesResponse.ok) {
          const lotteriesData = await lotteriesResponse.json();
          setLotteryForms(Array.isArray(lotteriesData) ? lotteriesData : []);
        }
        
      } catch (err) {
        console.error('Data fetch error:', err);
        setError('データの取得に失敗しました');
      } finally {
        setLoading(false);
      }
    };

    if (storeId && user) {
      fetchData();
    }
  }, [storeId, user]);

  // 予約一覧 fetch（検索クエリ変化時に再フェッチ）
  // ダッシュボードと予約タブで検索ボックスが独立しているため、現在の active タブのクエリを使う。
  useEffect(() => {
    if (!storeId || !user) return;
    const activeSearch = activeTab === 'dashboard'
      ? debouncedDashboardReservationSearch
      : debouncedReservationSearch;
    const params = new URLSearchParams();
    if (activeSearch) params.append('search', activeSearch);
    params.append('include_external', '1'); // 外部予約メール連携の予約もマージ
    fetchWithAuth(`/api/stores/${storeId}/reservations?${params.toString()}`, { credentials: 'include' })
      .then((r) => (r.ok ? r.json() : []))
      .then((data) => setReservations(data))
      .catch((err) => console.error('Reservations fetch error:', err));
  }, [storeId, user, activeTab, debouncedReservationSearch, debouncedDashboardReservationSearch]);

  // アンケート回答 fetch（検索クエリ変化時に再フェッチ）
  useEffect(() => {
    if (!storeId || !user) return;
    const params = new URLSearchParams();
    if (debouncedSurveyResponseSearch) params.append('search', debouncedSurveyResponseSearch);
    fetch(`/api/stores/${storeId}/surveys/responses?${params.toString()}`, { credentials: 'include' })
      .then((r) => (r.ok ? r.json() : []))
      .then((data) => setSurveyResponses(data))
      .catch((err) => console.error('Survey responses fetch error:', err));
  }, [storeId, user, debouncedSurveyResponseSearch]);

  const getFormStatusColor = (status: string) => {
    switch (status) {
      case 'active': return 'bg-[rgb(209,241,209)] text-[rgb(55,114,58)]';
      case 'inactive': return 'bg-gray-100 text-gray-800';
      case 'paused': return 'bg-yellow-100 text-yellow-800';
      default: return 'bg-gray-100 text-gray-800';
    }
  };

  const getFormStatusText = (status: string) => {
    switch (status) {
      case 'active': return '公開中';
      case 'inactive': return '非公開';
      case 'paused': return '一時停止';
      default: return '不明';
    }
  };

  const copyToClipboard = useCallback((text: string) => {
    navigator.clipboard.writeText(text);
    toast({
      title: 'コピーしました',
      description: 'URLをクリップボードにコピーしました',
    });
  }, [toast]);

  // コピー用URL: LINEフォーム（LIFF ID設定済み）は公式LINE設定用のLIFF URL、
  // WebフォームやLIFF ID未設定のフォームは従来どおり公開URL（デプロイURL）
  const getFormCopyUrl = (form: {
    config?: { form_type?: string; basic_info?: { liff_id?: string } };
    static_deploy?: { deploy_url?: string };
  }) => {
    const isLineForm = (form?.config?.form_type ?? 'line') === 'line';
    const liffId = form?.config?.basic_info?.liff_id;
    if (isLineForm && typeof liffId === 'string' && liffId.trim()) {
      return `https://liff.line.me/${liffId.trim()}`;
    }
    return form?.static_deploy?.deploy_url || '';
  };

  // フォームIDからフォーム名を取得
  const getFormName = useCallback((formId: string) => {
    const form = forms.find(f => f.id === formId);
    if (form) {
      return getReservationFormName(form);
    }
    return 'フォーム不明';
  }, [forms]);

  // フィルタリング
  const filteredForms = forms.filter(form => {
    if (!formSearchQuery) return true;
    const query = formSearchQuery.toLowerCase();
    const formName = getReservationFormName(form, '');
    return formName.toLowerCase().includes(query);
  });

  const filteredReservations = reservations.filter(reservation => {
    if (reservationFilterStatus === 'all') return true;
    return reservation.status === reservationFilterStatus;
  });

  // 統計情報（早期リターンの前に定義）
  const stats = useMemo(() => ({
    total: forms.length,
    active: forms.filter(f => f.status === 'active').length,
    draft: forms.filter(f => f.draft_status === 'draft').length,
    surveys: surveyForms.length,
    reservations: reservations.length,
    recentReservations: reservations.slice(0, 5),
  }), [forms, surveyForms, reservations]);

  // タブコンテンツ（早期リターンの前に定義）
  const renderTabContent = useMemo(() => {
    switch (activeTab) {
      case 'dashboard': {
    const dashboardReservations = debouncedDashboardReservationSearch
      ? reservations.slice(0, 50)
      : stats.recentReservations;
    // 月次レポート（?tab=dashboard&report=YYYY-MM。メール・LINE のリンクからも開く。空 = 先月）
    const reportParam = searchParams.get('report');
    if (reportParam !== null) {
      return (
        <MonthlyReportView
          storeId={storeId}
          month={reportParam || null}
          onMonthChange={(m) => router.push(`/${storeId}/admin?tab=dashboard&report=${m}`)}
          onBack={() => router.push(`/${storeId}/admin?tab=dashboard`)}
        />
      );
    }
    return (
          <div className="space-y-5 p-4 lg:p-6">
            <StoreAdminGuide tab="dashboard" />
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border bg-card px-4 py-3" data-slot="card">
              <div className="min-w-0">
                <p className="text-sm font-semibold">月次レポート</p>
                <p className="text-xs text-muted-foreground">{STORE_ADMIN_HINTS.monthlyReport}</p>
              </div>
              <Button type="button" variant="outline" size="sm" onClick={() => router.push(`/${storeId}/admin?tab=dashboard&report=`)}>月次レポートを見る</Button>
            </div>
            {/* 統計カード */}
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
              <Card className="shadow-sm">
                <CardContent className="p-4">
                  <p className="text-xs font-medium text-muted-foreground mb-1" title="作成済みの予約フォームの数">フォーム数</p>
                  <div className="text-2xl font-bold text-[rgb(55,114,58)]">{stats.total}</div>
                </CardContent>
              </Card>
              <Card className="shadow-sm">
                <CardContent className="p-4">
                  <p className="text-xs font-medium text-muted-foreground mb-1" title="お客様が実際に使える状態の予約フォームの数">公開中</p>
                  <div className="text-2xl font-bold text-[rgb(55,114,58)]">{stats.active}</div>
                </CardContent>
              </Card>
              <Card className="shadow-sm">
                <CardContent className="p-4">
                  <p className="text-xs font-medium text-muted-foreground mb-1" title="作成済みのアンケートフォームの数">アンケート</p>
                  <div className="text-2xl font-bold text-[rgb(55,114,58)]">{stats.surveys}</div>
                </CardContent>
              </Card>
              <Card className="shadow-sm">
                <CardContent className="p-4">
                  <p className="text-xs font-medium text-muted-foreground mb-1" title="これまでに受け付けた予約の合計（キャンセルを除く）">予約数</p>
                  <div className="text-2xl font-bold text-[rgb(55,114,58)]">{stats.reservations}</div>
                </CardContent>
              </Card>
              {lotteryForms.length > 0 && (
                <Card className="shadow-sm">
                  <CardContent className="p-4">
                    <p className="text-xs font-medium text-muted-foreground mb-1" title="今日、抽選に参加したお客様の数">本日の抽選参加</p>
                    <div className="text-2xl font-bold text-[rgb(55,114,58)]">{lotteryTodayCount ?? '–'}</div>
                  </CardContent>
                </Card>
              )}
          </div>

            {wallStats?.enabled && wallTabVisible && wallStats.pending + wallStats.review > 0 && (
              <a
                href={`/${storeId}/admin?tab=walls`}
                className="flex items-center justify-between gap-3 rounded-lg border border-orange-300 bg-orange-50 px-4 py-3 text-sm text-orange-900"
              >
                <span>寄せ書きに確認が必要な付箋があります（承認待ち {wallStats.pending} 件 / 通報で確認待ち {wallStats.review} 件）</span>
                <span className="shrink-0 font-medium underline">確認する</span>
              </a>
            )}

            {/* 最近の予約 */}
            <Card className="shadow-sm">
              <CardHeader>
          <div className="flex items-center justify-between">
                  <CardTitle className="text-base">最近の予約</CardTitle>
                  <a href={`/${storeId}/admin?tab=reservations`}>
                    <Button variant="outline" size="sm">
                      すべて見る
                    </Button>
                  </a>
        </div>
                <GuideHint text={STORE_ADMIN_HINTS.dashboardRecent} className="mt-2" />
              </CardHeader>
              <CardContent>
                <div className="mb-3">
                  <SearchBar
                    value={dashboardReservationSearch}
                    onChange={setDashboardReservationSearch}
                    placeholder="顧客名 / メール / 電話番号で検索…"
                    ariaLabel="ダッシュボードから予約を検索"
                  />
                </div>
                {dashboardReservations.length === 0 ? (
                  <p className="text-sm text-muted-foreground text-center py-4">
                    {debouncedDashboardReservationSearch
                      ? `「${debouncedDashboardReservationSearch}」に一致する予約が見つかりませんでした`
                      : 'まだ予約がありません'}
                  </p>
                ) : (
                  <div className="space-y-2">
                    {dashboardReservations.map((reservation) => (
                      <button
                        key={reservation.id}
                        type="button"
                        className="w-full flex items-center justify-between p-3 border rounded-lg cursor-pointer hover:bg-[rgb(244,144,49)]/10 transition-[background-color] duration-150 text-left focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:outline-none"
                        onClick={() => {
                          setSelectedReservation(reservation);
                          setShowReservationDetail(true);
                        }}
                      >
                        <div className="flex-1 min-w-0">
                          <p className="font-medium flex items-center gap-1.5">{reservation.customer_name}{manualEntryBadge(reservation)}</p>
                          <p className="text-sm text-muted-foreground">
                            {isStayReservation(reservation) ? formatStayRangeShort(reservation) : `${new Intl.DateTimeFormat('ja-JP').format(new Date(reservation.reservation_date))} ${reservation.reservation_time}`}
                          </p>
      </div>
                        <span data-slot="status-chip" className={`text-xs px-2 py-0.5 rounded-full font-medium border ${
                          reservation.status === 'confirmed' ? 'bg-[rgb(209,241,209)] text-[rgb(55,114,58)] border-[rgb(55,114,58)]/20' :
                          reservation.status === 'pending' ? 'bg-amber-50 text-amber-700 border-amber-200' :
                          reservation.status === 'cancelled' ? 'bg-red-50 text-red-600 border-red-200' :
                          'bg-[rgb(209,241,209)] text-[rgb(55,114,58)] border-[rgb(55,114,58)]/20'
                        }`}>
                          {reservation.status === 'pending' ? '保留中' :
                           reservation.status === 'confirmed' ? '確認済み' :
                           reservation.status === 'cancelled' ? 'キャンセル' : '完了'}
                        </span>
                      </button>
                    ))}
          </div>
                )}
              </CardContent>
            </Card>
          </div>
        );
      }

      case 'forms':
  return (
          <div className="space-y-5 p-4 lg:p-6">
            <Card className="shadow-sm">
              <CardHeader className="pb-4">
                <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
            <div>
                    <CardTitle className="text-base">フォーム管理</CardTitle>
                    <CardDescription>予約フォームの編集・管理を行います</CardDescription>
            </div>
                  <div className="relative w-full sm:w-auto">
                    <Search className="absolute left-3 top-1/2 transform -translate-y-1/2 h-4 w-4 text-muted-foreground" />
                    <Input
                      placeholder="フォームを検索…"
                      value={formSearchQuery}
                      onChange={(e) => setFormSearchQuery(e.target.value)}
                      className="pl-10"
                    />
            </div>
          </div>
              </CardHeader>
              <CardContent>
                {filteredForms.length === 0 ? (
                  <div className="text-center py-12 text-muted-foreground">
                    <FileText className="h-12 w-12 mx-auto mb-4 opacity-50" />
                    <p className="text-lg font-medium mb-2">
                      {formSearchQuery ? '検索結果が見つかりませんでした' : 'まだフォームが作成されていません'}
                    </p>
                    {!formSearchQuery && (
                      <p className="text-sm">サービス管理者にフォーム作成を依頼してください</p>
                    )}
        </div>
            ) : (
                  <div className="space-y-3">
                    {filteredForms.map((form) => (
                      <Card key={form.id} className="shadow-sm hover:shadow-md transition-shadow border-border/60">
                        <CardContent className="p-4">
                          <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-4">
                            <div className="flex-1 space-y-3">
                              <div className="flex flex-wrap items-center gap-2">
                                <h3 className="text-lg font-semibold">
                          {getReservationFormName(form)}
                        </h3>
                                <Badge className={getFormStatusColor(form.status)}>
                          {getFormStatusText(form.status)}
                                </Badge>
                        {form.draft_status === 'draft' && (
                                  <Badge variant="outline" className="text-[rgb(244,144,49)] border-[rgb(244,144,49)]">
                            下書きあり
                                  </Badge>
                        )}
          </div>
          
                              <div className="grid grid-cols-2 gap-2 text-sm text-muted-foreground">
                        <div>
                                  <span className="font-medium">フォームID:</span>
                                  <p className="text-xs font-mono">{form.id}</p>
            </div>
                        <div>
                                  <span className="font-medium">作成日:</span>
                                  <span className="ml-2">{new Date(form.created_at).toLocaleDateString('ja-JP')}</span>
                                  <span className="ml-4 font-medium">最終更新:</span>
                                  <span className="ml-2">{new Date(form.updated_at).toLocaleDateString('ja-JP')}</span>
                        </div>
          </div>
          
                              {/* 店舗側手動予約フォーム（LINEタイプのみ） */}
                              {(form.config?.form_type ?? 'line') === 'line' && (
                                <div className="flex gap-2">
                                  <Button
                                    size="sm"
                                    variant="outline"
                                    className="flex-1 min-w-0 border-[rgb(244,144,49)]/60 text-[rgb(200,100,10)] hover:bg-[rgb(254,225,190)]"
                                    onClick={() => window.open(`/api/stores/${storeId}/forms/${form.id}/manual-form`, '_blank')}
                                  >
                                    <UserPlus className="mr-2 h-4 w-4" />
                                    店舗側手動予約フォーム
                                  </Button>
                                  <Button
                                    size="sm"
                                    variant="outline"
                                    className="shrink-0 border-[rgb(244,144,49)]/60 text-[rgb(200,100,10)] hover:bg-[rgb(254,225,190)]"
                                    data-slot="manual-form-settings-button"
                                    title="店舗側手動予約フォームの設定"
                                    onClick={() => setManualSettingsTarget({ id: form.id, name: getReservationFormName(form) })}
                                  >
                                    <SettingsIcon className="mr-1.5 h-4 w-4" />
                                    設定
                                  </Button>
                                </div>
                              )}

                              {/* デプロイURL */}
                      {(form as any).static_deploy?.deploy_url ? (
                                <div className="space-y-3">
                                    <div className="flex items-center">
                            <span className="text-sm font-medium">顧客向け本番URL</span>
          </div>
                                    <div className="flex flex-col sm:flex-row gap-2">
                                      <Button
                                        size="sm"
                                        variant="outline"
                                        className="flex-1"
                                        onClick={() => window.open(form.static_deploy?.deploy_url, '_blank')}
                                      >
                                        <ExternalLink className="mr-2 h-4 w-4" />
                                        開く
                                      </Button>
                                      <Button
                                        size="sm"
                                        variant="outline"
                                        className="flex-1"
                                        onClick={() => copyToClipboard(getFormCopyUrl(form))}
                                      >
                                        <Copy className="mr-2 h-4 w-4" />
                                        コピー
                                      </Button>
        </div>
                                </div>
                              ) : (
                                <Card className="bg-[rgb(254,225,190)] border-[rgb(244,144,49)]/30">
                                  <CardContent className="p-4">
                                    <p className="text-sm text-[rgb(200,100,10)]">
                                      📝 準備中 - 数秒後にページを再読み込みしてください
                                    </p>
                                  </CardContent>
                                </Card>
                              )}
                      
                              <div className="flex flex-wrap gap-2">
                                <Button
                                  variant="outline"
                                  size="sm"
                        onClick={() => {
                          setEditingForm(form);
                          setShowEditModal(true);
                        }}
                                >
                                  <Edit className="mr-2 h-4 w-4" />
                                  編集
                                </Button>
                                <Button
                                  variant="outline"
                                  size="sm"
                        onClick={() => window.open(`/preview/${storeId}/forms/${form.id}`, '_blank')}
                      >
                                  <Eye className="mr-2 h-4 w-4" />
                        プレビュー
                                </Button>
            </div>
          </div>
                </div>
                        </CardContent>
                      </Card>
                    ))}
                </div>
                )}
              </CardContent>
            </Card>
                    </div>
        );

      case 'reservations':
        return (
          <div className="space-y-5 p-4 lg:p-6">
            <StoreAdminGuide tab="reservations" />
            <Card className="shadow-sm">
              <CardHeader className="pb-4">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="space-y-1.5">
                    <CardTitle className="text-base">予約管理</CardTitle>
                    <CardDescription>予約の確認・管理を行います</CardDescription>
                  </div>
                  {adminOptions.calendar && (
                    <Button type="button" variant="outline" size="sm" onClick={() => router.push(`/${storeId}/admin?tab=calendar`)}>
                      カレンダーで見る
                    </Button>
                  )}
                </div>
              </CardHeader>
              <CardContent className="space-y-6">
                {/* フォーム管理セクション */}
                {adminOptions.reservation_forms && (
                <div className="space-y-4">
                  <h3 className="text-lg font-semibold">フォーム管理</h3>
                  <GuideHint text={STORE_ADMIN_HINTS.reservationForms} />
                  {filteredForms.length === 0 ? (
                    <div className="text-center py-8 text-muted-foreground">
                      <FileText className="h-8 w-8 mx-auto mb-2 opacity-50" />
                      <p className="text-sm">まだフォームが作成されていません</p>
              </div>
            ) : (
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                      {filteredForms.map((form) => (
                        <Card key={form.id} className="shadow-sm hover:shadow-md transition-shadow border-border/60">
                          <CardContent className="p-4">
                            <div className="space-y-2.5">
                              {/* フォーム名とステータス */}
                              <div className="space-y-1">
                                <div className="flex items-center gap-2 flex-wrap">
                                  <h4 className="text-sm font-semibold">
                          {getReservationFormName(form)}
                                  </h4>
                                  <Badge className={getFormStatusColor(form.status)}>
                          {getFormStatusText(form.status)}
                                  </Badge>
                        {form.draft_status === 'draft' && (
                                    <Badge variant="outline" className="text-[rgb(244,144,49)] border-[rgb(244,144,49)]">
                            下書きあり
                                    </Badge>
                        )}
                      </div>
                                <div className="hidden md:flex items-center gap-3 text-xs text-muted-foreground">
                        <div>
                                    <span className="font-medium">フォームID:</span>
                                    <span className="ml-1 font-mono">{form.id}</span>
                        </div>
                        <div>
                                    <span className="font-medium">作成日:</span>
                                    <span className="ml-1">{new Date(form.created_at).toLocaleDateString('ja-JP')}</span>
                        </div>
                        <div>
                                    <span className="font-medium">最終更新:</span>
                                    <span className="ml-1">{new Date(form.updated_at).toLocaleDateString('ja-JP')}</span>
                        </div>
                        </div>
                      </div>
                      
                              {/* 店舗側手動予約フォーム（LINEタイプのみ） */}
                              {(form.config?.form_type ?? 'line') === 'line' && (
                                <div className="flex gap-2">
                                  <Button
                                    size="sm"
                                    variant="outline"
                                    className="flex-1 min-w-0 h-8 text-xs border-[rgb(244,144,49)]/60 text-[rgb(200,100,10)] hover:bg-[rgb(254,225,190)]"
                                    onClick={() => window.open(`/api/stores/${storeId}/forms/${form.id}/manual-form`, '_blank')}
                                  >
                                    <UserPlus className="mr-1.5 h-3.5 w-3.5" />
                                    店舗側手動予約フォーム
                                  </Button>
                                  <Button
                                    size="sm"
                                    variant="outline"
                                    className="shrink-0 h-8 text-xs border-[rgb(244,144,49)]/60 text-[rgb(200,100,10)] hover:bg-[rgb(254,225,190)]"
                                    data-slot="manual-form-settings-button"
                                    title="店舗側手動予約フォームの設定"
                                    onClick={() => setManualSettingsTarget({ id: form.id, name: getReservationFormName(form) })}
                                  >
                                    <SettingsIcon className="mr-1 h-3.5 w-3.5" />
                                    設定
                                  </Button>
                                </div>
                              )}

                              {/* 公開中URL */}
                      {(form as any).static_deploy?.deploy_url ? (
                                <div className="space-y-2">
                                  <div className="flex items-center justify-between">
                                    <span className="text-sm font-medium">公開中URL</span>
                                    <div className="flex gap-1">
                                      <Button
                                        variant="outline"
                                        className="h-7 px-2 text-xs"
                                        onClick={() => window.open(form.static_deploy?.deploy_url, '_blank')}
                                      >
                                        <ExternalLink className="h-3 w-3 mr-1" />
                                        開く
                                      </Button>
                                      <Button
                                        variant="outline"
                                        className="h-7 px-2 text-xs"
                                        onClick={() => copyToClipboard(getFormCopyUrl(form))}
                                      >
                                        <Copy className="h-3 w-3 mr-1" />
                                        コピー
                                      </Button>
                            </div>
                          </div>
                                </div>
                              ) : (
                                <div className="text-xs text-muted-foreground bg-[rgb(254,225,190)] border border-[rgb(244,144,49)]/30 rounded p-2 text-[rgb(200,100,10)]">
                                  📝 準備中 - 数秒後にページを再読み込みしてください
                                </div>
                              )}
                              
                              {/* 編集・プレビューボタン */}
                              <div className="flex gap-2">
                                <Button
                                  variant="outline"
                                  size="sm"
                                  className="flex-1 h-9"
                              onClick={() => {
                                    setEditingForm(form);
                                    setShowEditModal(true);
                                  }}
                                >
                                  <Edit className="mr-2 h-4 w-4" />
                                  編集
                                </Button>
                                <Button
                                  variant="outline"
                                  size="sm"
                                  className="flex-1 h-9"
                                  onClick={() => window.open(`/preview/${storeId}/forms/${form.id}`, '_blank')}
                                >
                                  <Eye className="mr-2 h-4 w-4" />
                                  プレビュー
                                </Button>
                              </div>
                            </div>
                          </CardContent>
                        </Card>
                      ))}
                    </div>
                  )}
                          </div>
                )}
                          
                {/* 一覧・分析タブ */}
                <div className="border-t pt-6">
                  <Tabs value={reservationView === 'forms' ? 'list' : reservationView} onValueChange={(v) => {
                    const params = new URLSearchParams(searchParams.toString());
                    params.set('view', v);
                    router.push(`/${storeId}/admin?tab=reservations&${params.toString()}`);
                  }} className="space-y-6">
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <TabsList>
                        <TabsTrigger value="list">
                          <ClipboardList className="mr-2 h-4 w-4" />
                          一覧
                        </TabsTrigger>
                        <TabsTrigger value="analytics">
                          <Calendar className="mr-2 h-4 w-4" />
                          分析
                        </TabsTrigger>
                      </TabsList>
                      <Select value={reservationFilterStatus} onValueChange={setReservationFilterStatus}>
                        <SelectTrigger className="w-[140px]" aria-label="ステータスで絞り込み">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="all">すべて</SelectItem>
                          <SelectItem value="pending">保留中</SelectItem>
                          <SelectItem value="confirmed">確認済み</SelectItem>
                          <SelectItem value="cancelled">キャンセル</SelectItem>
                          <SelectItem value="completed">完了</SelectItem>
                        </SelectContent>
                      </Select>
                    </div>

                    <TabsContent value="analytics" className="space-y-6">
                      <ReservationAnalytics storeId={storeId} />
                    </TabsContent>

                    <TabsContent value="list" className="space-y-6">
                      <GuideHint text={STORE_ADMIN_HINTS.reservationList} />
                      {/* 空き待ち（キャンセル待ち）。1 件も無い店舗では表示されない */}
                      <WaitlistPanel storeId={storeId} />
                      <div className="mb-2">
                        <SearchBar
                          value={reservationSearchQuery}
                          onChange={setReservationSearchQuery}
                          placeholder="顧客名 / メール / 電話番号で検索…"
                          ariaLabel="予約を検索"
                        />
                      </div>
                      {filteredReservations.length === 0 ? (
                        <div className="text-center text-muted-foreground py-8">
                          {debouncedReservationSearch
                            ? `「${debouncedReservationSearch}」に一致する予約が見つかりませんでした`
                            : '予約がありません'}
                        </div>
                      ) : (
                        <>
                          {/* モバイル: カードリスト */}
                          <div className="space-y-3 md:hidden">
                            {filteredReservations.map((reservation) => (
                              <div
                                key={reservation.id}
                                data-slot="list-item"
                                className="border rounded-lg p-3 cursor-pointer hover:bg-[rgb(244,144,49)]/10 transition-colors"
                                onClick={() => {
                                  setSelectedReservation(reservation);
                                  setShowReservationDetail(true);
                                }}
                              >
                                <div className="flex items-center justify-between mb-2">
                                  <span className="font-medium text-sm flex items-center gap-1.5">{reservation.customer_name}{externalBadge(reservation)}{manualEntryBadge(reservation)}</span>
                                  <span data-slot="status-chip" className={`text-xs px-2 py-0.5 rounded-full font-medium border ${
                                    reservation.status === 'confirmed' ? 'bg-[rgb(209,241,209)] text-[rgb(55,114,58)] border-[rgb(55,114,58)]/20' :
                                    reservation.status === 'pending' ? 'bg-amber-50 text-amber-700 border-amber-200' :
                                    reservation.status === 'cancelled' ? 'bg-red-50 text-red-600 border-red-200' :
                                    'bg-[rgb(209,241,209)] text-[rgb(55,114,58)] border-[rgb(55,114,58)]/20'
                                  }`}>
                                    {reservation.status === 'pending' ? '保留中' :
                                     reservation.status === 'confirmed' ? '確認済み' :
                                     reservation.status === 'cancelled' ? 'キャンセル' : '完了'}
                                  </span>
                                </div>
                                <div className="grid grid-cols-2 gap-1 text-xs text-muted-foreground">
                                  <div>
                                    <span className="font-medium">予約日時: </span>
                                    {isStayReservation(reservation) ? formatStayRangeShort(reservation) : `${new Date(reservation.reservation_date).toLocaleDateString('ja-JP')} ${reservation.reservation_time}`}
                                  </div>
                                  <div>
                                    <span className="font-medium">電話: </span>
                                    {reservation.customer_phone}
                                  </div>
                                  <div className="col-span-2">
                                    <span className="font-medium">メニュー: </span>
                                    {(reservation as any).menu_name || (reservation.selected_menus && Array.isArray(reservation.selected_menus) && reservation.selected_menus.length > 0
                                      ? (reservation.selected_menus as any[]).map((m: any) => m.menu_name || m.name).join(', ')
                                      : 'メニュー不明')}
                                    {(reservation as any).submenu_name && ` - ${(reservation as any).submenu_name}`}
                                  </div>
                                </div>
                              </div>
                            ))}
                          </div>

                          {/* デスクトップ: テーブル */}
                          <div className="hidden md:block overflow-x-auto">
                            <Table>
                              <TableHeader>
                                <TableRow>
                                  <TableHead>顧客名</TableHead>
                                  <TableHead>フォーム</TableHead>
                                  <TableHead>電話番号</TableHead>
                                  <TableHead>予約日時</TableHead>
                                  <TableHead>メニュー</TableHead>
                                  <TableHead>ステータス</TableHead>
                                </TableRow>
                              </TableHeader>
                              <TableBody>
                                {filteredReservations.map((reservation) => (
                                  <TableRow
                                    key={reservation.id}
                                    className="cursor-pointer hover:bg-[rgb(244,144,49)]/10"
                                    onClick={() => {
                                      setSelectedReservation(reservation);
                                      setShowReservationDetail(true);
                                    }}
                                  >
                                    <TableCell className="font-medium"><span className="flex items-center gap-1.5">{reservation.customer_name}{manualEntryBadge(reservation)}</span></TableCell>
                                    <TableCell>
                                      {(reservation as any).is_external ? (
                                        <div className="text-sm">
                                          {externalBadge(reservation)}
                                          <div className="text-xs text-muted-foreground mt-1">メール連携で自動登録</div>
                                        </div>
                                      ) : (
                                        <div className="text-sm">
                                          <div className="font-medium">{getFormName(reservation.form_id)}</div>
                                          <div className="text-xs text-muted-foreground font-mono">{reservation.form_id}</div>
                                        </div>
                                      )}
                                    </TableCell>
                                    <TableCell>{reservation.customer_phone}</TableCell>
                                    <TableCell>
                                      {isStayReservation(reservation) ? formatStayRangeShort(reservation) : `${new Date(reservation.reservation_date).toLocaleDateString('ja-JP')} ${reservation.reservation_time}`}
                                    </TableCell>
                                    <TableCell>
                                      {(reservation as any).menu_name || (reservation.selected_menus && Array.isArray(reservation.selected_menus) && reservation.selected_menus.length > 0
                                        ? (reservation.selected_menus as any[]).map((m: any) => m.menu_name || m.name).join(', ')
                                        : 'メニュー不明')}
                                      {(reservation as any).submenu_name && ` - ${(reservation as any).submenu_name}`}
                                    </TableCell>
                                    <TableCell>
                                      <span data-slot="status-chip" className={`text-xs px-2 py-0.5 rounded-full font-medium border ${
                                        reservation.status === 'confirmed' ? 'bg-[rgb(209,241,209)] text-[rgb(55,114,58)] border-[rgb(55,114,58)]/20' :
                                        reservation.status === 'pending' ? 'bg-amber-50 text-amber-700 border-amber-200' :
                                        reservation.status === 'cancelled' ? 'bg-red-50 text-red-600 border-red-200' :
                                        'bg-[rgb(209,241,209)] text-[rgb(55,114,58)] border-[rgb(55,114,58)]/20'
                                      }`}>
                                        {reservation.status === 'pending' ? '保留中' :
                                         reservation.status === 'confirmed' ? '確認済み' :
                                         reservation.status === 'cancelled' ? 'キャンセル' : '完了'}
                                      </span>
                                    </TableCell>
                                  </TableRow>
                                ))}
                              </TableBody>
                            </Table>
                          </div>
                        </>
                      )}
                    </TabsContent>
                  </Tabs>
                            </div>
              </CardContent>
            </Card>
                          </div>
        );

      case 'surveys':
        return (
          <div className="space-y-5 p-4 lg:p-6">
            <div>
              <h2 className="text-lg font-semibold">アンケート管理</h2>
              <p className="text-sm text-muted-foreground">アンケートフォームの編集・管理を行います</p>
            </div>
            <StoreAdminGuide tab="surveys" />
            <div className="space-y-6">
              {/* フォーム管理セクション */}
              {adminOptions.survey_forms && (
              <div className="space-y-4">
                <h3 className="text-sm font-semibold text-muted-foreground">フォーム管理</h3>
                <GuideHint text={STORE_ADMIN_HINTS.surveyForms} />
                  {surveyForms.filter(survey => {
                    if (!formSearchQuery) return true;
                    const query = formSearchQuery.toLowerCase();
                    const surveyTitle = survey.config?.basic_info?.title || '';
                    return surveyTitle.toLowerCase().includes(query);
                  }).length === 0 ? (
                    <div className="text-center py-8 text-muted-foreground">
                      <FileText className="h-8 w-8 mx-auto mb-2 opacity-50" />
                      <p className="text-sm">まだアンケートが作成されていません</p>
                    </div>
                  ) : (
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                      {surveyForms.filter(survey => {
                        if (!formSearchQuery) return true;
                        const query = formSearchQuery.toLowerCase();
                        const surveyTitle = survey.config?.basic_info?.title || '';
                        return surveyTitle.toLowerCase().includes(query);
                      }).map((survey) => (
                        <Card key={survey.id} className="shadow-sm hover:shadow-md transition-shadow border-border/60">
                          <CardContent className="p-4">
                            <div className="space-y-2.5">
                              {/* アンケート名とステータス */}
                              <div className="space-y-1">
                                <div className="flex items-center gap-2 flex-wrap">
                                  <h4 className="text-sm font-semibold">
                                    {survey.config?.basic_info?.title || 'アンケート'}
                                  </h4>
                                  <Badge className={getFormStatusColor(survey.status)}>
                                    {getFormStatusText(survey.status)}
                                  </Badge>
                                  {survey.draft_status === 'draft' && (
                                    <Badge variant="outline" className="text-[rgb(244,144,49)] border-[rgb(244,144,49)]">
                                      下書きあり
                                    </Badge>
                                  )}
                                </div>
                                <div className="hidden md:flex items-center gap-3 text-xs text-muted-foreground">
                                  <div>
                                    <span className="font-medium">アンケートID:</span>
                                    <span className="ml-1 font-mono">{survey.id}</span>
                                  </div>
                                  <div>
                                    <span className="font-medium">作成日:</span>
                                    <span className="ml-1">{new Date(survey.created_at).toLocaleDateString('ja-JP')}</span>
                                  </div>
                                  <div>
                                    <span className="font-medium">最終更新:</span>
                                    <span className="ml-1">{new Date(survey.updated_at).toLocaleDateString('ja-JP')}</span>
                                  </div>
                                </div>
                              </div>
                              
                              {/* 公開中URL */}
                              {(survey as any).static_deploy?.deploy_url ? (
                                <div className="space-y-2">
                                  <div className="flex items-center justify-between">
                                    <span className="text-sm font-medium">公開中URL</span>
                                    <div className="flex gap-1">
                                      <Button
                                        variant="outline"
                                        className="h-7 px-2 text-xs"
                                        onClick={() => window.open(survey.static_deploy?.deploy_url, '_blank')}
                                      >
                                        <ExternalLink className="h-3 w-3 mr-1" />
                                        開く
                                      </Button>
                                      <Button
                                        variant="outline"
                                        className="h-7 px-2 text-xs"
                                        onClick={() => copyToClipboard(getFormCopyUrl(survey))}
                                      >
                                        <Copy className="h-3 w-3 mr-1" />
                                        コピー
                                      </Button>
                                    </div>
                                  </div>
                                </div>
                              ) : (
                                <div className="text-xs text-muted-foreground bg-[rgb(254,225,190)] border border-[rgb(244,144,49)]/30 rounded p-2 text-[rgb(200,100,10)]">
                                  📝 準備中 - 数秒後にページを再読み込みしてください
                                </div>
                              )}
                              
                              {/* 編集・プレビューボタン */}
                              <div className="flex gap-2">
                                <Button
                                  variant="outline"
                                  size="sm"
                                  className="flex-1 h-9"
                                  onClick={() => {
                                    setEditingForm(survey);
                                    setShowEditModal(true);
                                  }}
                                >
                                  <Edit className="mr-2 h-4 w-4" />
                                  編集
                                </Button>
                                <Button
                                  variant="outline"
                                  size="sm"
                                  className="flex-1 h-9"
                                  onClick={() => window.open(`/preview/${storeId}/surveys/${survey.id}`, '_blank')}
                                >
                                  <Eye className="mr-2 h-4 w-4" />
                                  プレビュー
                                </Button>
                              </div>
                            </div>
                          </CardContent>
                        </Card>
                      ))}
                    </div>
                  )}
                </div>
              )}

                {/* 回答一覧 / 分析 の切り替え（分析を表示する店舗だけ） */}
                {adminOptions.survey_analytics && (
                  <div className="border-t pt-5 space-y-4" data-slot-name="survey-view">
                    <ChipFilter
                      ariaLabel="アンケートの表示"
                      items={[{ value: 'list', label: '回答一覧' }, { value: 'analytics', label: '分析' }]}
                      value={surveyView}
                      onChange={setSurveyView}
                    />
                    {surveyView === 'analytics' && (
                      <>
                        <GuideHint text={STORE_ADMIN_HINTS.surveyAnalytics} />
                        <SurveyAnalytics storeId={storeId} />
                      </>
                    )}
                  </div>
                )}

                {/* 回答一覧セクション */}
                <div className={adminOptions.survey_analytics ? (surveyView === 'analytics' ? 'hidden' : '') : 'border-t pt-5'}>
                  <Card className="shadow-sm border-border/60">
                    <CardHeader className="pb-4">
                      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
                        <div>
                      <CardTitle className="text-base">回答一覧</CardTitle>
                      <CardDescription>{STORE_ADMIN_HINTS.surveyResponses}</CardDescription>
                        </div>
                        <Select 
                          value={selectedSurveyFormId || 'all'} 
                          onValueChange={(value) => setSelectedSurveyFormId(value === 'all' ? null : value)}
                        >
                          <SelectTrigger className="w-[200px]">
                            <SelectValue placeholder="すべてのアンケート" />
                          </SelectTrigger>
                          <SelectContent>
                            <SelectItem value="all">すべてのアンケート</SelectItem>
                            {surveyForms.map((form) => (
                              <SelectItem key={form.id} value={form.id}>
                                {form.config?.basic_info?.title || 'アンケート'}
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      </div>
                    </CardHeader>
                    <CardContent>
                      <div className="mb-4">
                        <SearchBar
                          value={surveyResponseSearchQuery}
                          onChange={setSurveyResponseSearchQuery}
                          placeholder="回答内容 / 回答者で検索…"
                          ariaLabel="アンケート回答を検索"
                        />
                      </div>
                      {(() => {
                        const filteredResponses = selectedSurveyFormId
                          ? surveyResponses.filter((r: any) => r.survey_form_id === selectedSurveyFormId)
                          : surveyResponses;

                        if (filteredResponses.length === 0) {
                          return (
                      <div className="text-center py-12 text-muted-foreground">
                        <ClipboardList className="h-12 w-12 mx-auto mb-4 opacity-50" />
                        <p className="text-lg font-medium mb-2">
                          {debouncedSurveyResponseSearch
                            ? `「${debouncedSurveyResponseSearch}」に一致する回答が見つかりませんでした`
                            : 'まだ回答がありません'}
                        </p>
                        <p className="text-sm">
                          {debouncedSurveyResponseSearch
                            ? '別のキーワードでお試しください'
                            : 'アンケートフォームを公開すると、回答がここに表示されます'}
                        </p>
                            </div>
                          );
                        }

                        return (
                          <div className="space-y-4">
                            {filteredResponses.map((response: any) => {
                              const surveyForm = surveyForms.find(f => f.id === response.survey_form_id);
                              const rawAnswers = response.answers || response.responses;
                              const responses = typeof rawAnswers === 'string'
                                ? JSON.parse(rawAnswers)
                                : rawAnswers;

                              return (
                                <Card key={response.id} className="shadow-sm hover:shadow-md transition-shadow border-border/60">
                                  <CardHeader className="pb-3">
                                    <div className="flex items-center justify-between">
                                      <div>
                                        <CardTitle className="text-sm">
                                          {surveyForm?.config?.basic_info?.title || 'アンケート'}
                                        </CardTitle>
                                        <CardDescription className="mt-1">
                                          送信日時: {new Date(response.submitted_at).toLocaleString('ja-JP')}
                                        </CardDescription>
                                      </div>
                                      <Badge variant="outline">
                                        ID: {response.id.substring(0, 8)}...
                                      </Badge>
                                    </div>
                                  </CardHeader>
                                  <CardContent>
                                    <div className="space-y-3">
                                      {Object.entries(responses).map(([key, value]: [string, any]) => (
                                        <div key={key} className="border-b pb-2 last:border-0">
                                          <div className="font-medium text-sm text-muted-foreground mb-1">
                                            {key}
                                          </div>
                                          <div className="text-sm">
                                            {typeof value === 'string' ? value : JSON.stringify(value)}
                                          </div>
                                        </div>
                                      ))}
                      </div>
                    </CardContent>
                  </Card>
                              );
                            })}
                          </div>
                        );
                      })()}
                    </CardContent>
                  </Card>
                </div>
              </div>
          </div>
        );

      case 'customers': {
        const openCustomer = (customerId: string) => {
          setSelectedCustomerId(customerId);
          setShowCustomerDetail(true);
        };
        const customersTabs = (
          <Tabs value={customersView} onValueChange={(v) => {
            const params = new URLSearchParams(searchParams.toString());
            params.set('customersView', v);
            router.push(`/${storeId}/admin?tab=customers&${params.toString()}`);
          }} className="space-y-3 md:space-y-6">
            <StoreAdminGuide tab="customers" />
            {/* 切替 + 件数を 1 行に（スマホ: 高さ 44px） */}
            <div className="flex items-center justify-between gap-3">
              <TabsList className="h-11 md:h-10 flex-1 md:flex-none grid grid-cols-2 md:inline-flex">
                <TabsTrigger value="list" className="min-h-9">
                  <Users className="mr-2 h-4 w-4" />
                  一覧
                </TabsTrigger>
                <TabsTrigger value="analytics" className="min-h-9">
                  <Calendar className="mr-2 h-4 w-4" />
                  分析
                </TabsTrigger>
              </TabsList>
              {customersView === 'list' && customersTotal !== null && (
                <p className="text-sm text-muted-foreground tabular-nums shrink-0 md:hidden">{customersTotal} 件</p>
              )}
            </div>

            <TabsContent value="list" className="mt-0 md:mt-2">
              <CustomerList
                key={customersRefreshKey}
                storeId={storeId}
                onCustomerClick={(customer) => openCustomer(customer.id)}
                onTotalChange={setCustomersTotal}
                tagFilter={customersTagFilter}
                onTagFilterChange={setCustomersTagFilter}
              />
            </TabsContent>

            <TabsContent value="analytics" className="mt-0 md:mt-2">
              <CustomerAnalytics storeId={storeId} onCustomerClick={openCustomer} showSurvey={adminOptions.customer_survey_history} />
            </TabsContent>
          </Tabs>
        );
        return (
          <>
            {/* スマホ: 外側の Card なし・左右 16px */}
            <div className="md:hidden px-4 pt-3 pb-4">{customersTabs}</div>
            {/* PC: 従来の Card */}
            <div className="hidden md:block space-y-5 p-4 lg:p-6">
              <Card className="shadow-sm">
                <CardHeader className="pb-4">
                  <CardTitle className="text-base">顧客管理</CardTitle>
                  <CardDescription>顧客情報の確認・管理を行います</CardDescription>
                </CardHeader>
                <CardContent>{customersTabs}</CardContent>
              </Card>
            </div>
          </>
        );
      }

      case 'lotteries':
        return (
          <div className="space-y-5 p-4 lg:p-6">
            <div>
              <h2 className="text-lg font-semibold">抽選管理</h2>
              <p className="text-sm text-muted-foreground">抽選フォームの編集と、抽選履歴・当選の引換を行います</p>
            </div>
            <StoreAdminGuide tab="lotteries" />
            <div className="grid grid-cols-3 gap-3">
              {(() => {
                const totals = lotteryForms.reduce(
                  (acc, f) => ({ entries: acc.entries + f.stats.entries, wins: acc.wins + f.stats.wins, redeemed: acc.redeemed + f.stats.redeemed }),
                  { entries: 0, wins: 0, redeemed: 0 }
                );
                const winRate = totals.entries > 0 ? Math.round((totals.wins / totals.entries) * 100) : 0;
                const redeemRate = totals.wins > 0 ? Math.round((totals.redeemed / totals.wins) * 100) : 0;
                return (
                  <>
                    <Card className="shadow-sm"><CardContent className="p-4"><p className="text-xs font-medium text-muted-foreground mb-1" title="すべての抽選フォームの参加（応募）数の合計">参加数</p><div className="text-2xl font-bold text-[rgb(55,114,58)]">{totals.entries}</div></CardContent></Card>
                    <Card className="shadow-sm"><CardContent className="p-4"><p className="text-xs font-medium text-muted-foreground mb-1" title="当選した数と、参加数に対する割合">当選数（当選率）</p><div className="text-2xl font-bold text-[rgb(55,114,58)]">{totals.wins}<span className="text-sm font-normal text-muted-foreground ml-1">{winRate}%</span></div></CardContent></Card>
                    <Card className="shadow-sm"><CardContent className="p-4"><p className="text-xs font-medium text-muted-foreground mb-1" title="店頭で引き換え済みの数と、当選数に対する割合">引換数（引換率）</p><div className="text-2xl font-bold text-[rgb(55,114,58)]">{totals.redeemed}<span className="text-sm font-normal text-muted-foreground ml-1">{redeemRate}%</span></div></CardContent></Card>
                  </>
                );
              })()}
            </div>
            {adminOptions.lottery_forms && (
            <div className="space-y-4">
              <h3 className="text-sm font-semibold text-muted-foreground">フォーム管理</h3>
              <GuideHint text={STORE_ADMIN_HINTS.lotteryForms} />
              <LotteryFormList
                storeId={storeId}
                forms={lotteryForms}
                onEdit={(form) => { setEditingForm(form); setShowEditModal(true); }}
                onCopy={copyToClipboard}
                emptyText="抽選フォームはまだありません（テナント管理者が作成できます）"
              />
            </div>
            )}

            {lotteryForms.filter((f) => f.config.lottery_type === 'deferred').map((f) => (
              <LotteryDeferredPanel key={f.id} storeId={storeId} form={f} onChanged={() => setLotteryRefreshKey((k) => k + 1)} />
            ))}
            <div className="border-t pt-5 space-y-3">
              <GuideHint text={STORE_ADMIN_HINTS.lotteryEntries} />
              <LotteryEntryList
                storeId={storeId}
                forms={lotteryForms}
                scanHref={`/${storeId}/admin/lottery-scan`}
                onChanged={() => setLotteryRefreshKey((k) => k + 1)}
              />
            </div>
          </div>
        );

      case 'calendar':
        return (
          <div className="space-y-5 p-4 lg:p-6">
            <StoreAdminGuide tab="calendar" />
            <div>
              <h2 className="text-lg font-semibold">カレンダー</h2>
              <p className="text-sm text-muted-foreground">{STORE_ADMIN_HINTS.calendar}</p>
            </div>
            <ReservationCalendar
              storeId={storeId}
              reloadSignal={reservations}
              forms={forms.map((f: any) => ({
                id: f.id,
                name: getReservationFormName(f),
                timeInterval: f.config?.calendar_settings?.time_interval ?? null,
                // 店舗側手動予約フォームは LINE タイプのフォームだけ
                manual: (f.config?.form_type ?? 'line') === 'line',
                // スタッフ選択を使っているフォームのスタッフ（スタッフごとの列と、担当の変更に使う）
                staff: f.config?.staff_selection?.enabled ? (f.config.staff_selection.staff || []).map((m: any) => ({ id: m.id, name: m.name })) : [],
              }))}
              onReservationChanged={(updated) => setReservations((prev) => prev.map((r) => (r.id === updated.id ? { ...r, ...updated } : r)))}
              onSelectReservation={(reservation) => {
                setSelectedReservation(reservation as Reservation);
                setIsEditingReservation(false);
                setShowReservationDetail(true);
              }}
            />
          </div>
        );

      case 'chat':
        return (
          <div className="space-y-4 p-4 lg:p-6">
            <StoreAdminGuide tab="chat" />
            <ChatPanel
              storeId={storeId}
              initialCustomerId={searchParams.get('chatCustomer')}
              canDelete={isUpperAdminUser && !previewAsStoreAdmin}
              customerHref={visibleTabIds.includes('customers') ? (customerId) => `/${storeId}/admin?tab=customers&customerId=${encodeURIComponent(customerId)}` : undefined}
              onUnreadChange={(unread) => setChatState((prev) => (prev.unread === unread ? prev : { ...prev, unread }))}
            />
          </div>
        );

      case 'guide':
        return (
          <div className="space-y-5 p-4 lg:p-6 [--guide-bottom:8.5rem] lg:[--guide-bottom:1rem]">
            <div>
              <h2 className="text-lg font-semibold">機能ガイド</h2>
              <p className="text-sm text-muted-foreground">このシステムでできることの一覧です</p>
            </div>
            <StoreAdminGuide tab="guide" />
            {/* トークは「表示の設定が ON」かつ「運営がトーク機能を ON にした店舗」のときだけ載せる */}
            <StoreFeatureGuide storeId={storeId} storeName={store?.name} scope={{ tabs: visibleTabIds, options: { ...adminOptions, chat: showChat } }} />
          </div>
        );

      case 'richmenu':
        return (
          <div className="space-y-5 p-4 lg:p-6">
            <StoreAdminGuide tab="richmenu" />
            <RichMenuPanel storeId={storeId} />
          </div>
        );

      case 'walls':
        return (
          <div className="space-y-5 p-4 lg:p-6">
            <div>
              <h2 className="text-lg font-semibold">寄せ書き</h2>
              <p className="text-sm text-muted-foreground">お客様が匿名で貼った付箋の確認と、寄せ書きボードの設定を行います</p>
            </div>
            <WallAdminPanel storeId={storeId} />
          </div>
        );

      case 'broadcasts':
        return (
          <div className="space-y-5 p-4 lg:p-6">
            <div>
              <h2 className="text-lg font-semibold">配信</h2>
              <p className="text-sm text-muted-foreground">公式 LINE の友だちへ、タグや予約したメニューなどで絞り込んでメッセージを送ります</p>
            </div>
            <StoreAdminGuide tab="broadcasts" />
            <BroadcastPanel storeId={storeId} showGuide={false} />
          </div>
        );

      case 'settings':
        return (
          <div className="space-y-4 p-4 lg:p-6">
            <StoreAdminGuide tab="settings" />
            <UiStyleSettings />
            {adminOptions.store_digest && <StoreDigestSettings storeId={storeId} />}
            {/* トークの新着の通知（トークのタブが出ている店舗だけ） */}
            {showChat && <ChatNotificationSettings storeId={storeId} />}
            <Card className="shadow-sm">
              <CardHeader className="pb-4">
                <CardTitle className="text-base">店舗設定</CardTitle>
                <CardDescription>店舗の基本情報を確認します。{STORE_ADMIN_HINTS.storeSettings}</CardDescription>
              </CardHeader>
              <CardContent>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            <div>
                    <h3 className="font-medium mb-2">基本情報</h3>
                    <div className="space-y-2 text-sm">
                <div><span className="font-medium">店舗名:</span> {store?.name}</div>
                <div><span className="font-medium">オーナー:</span> {store?.owner_name}</div>
                <div><span className="font-medium">メール:</span> {store?.owner_email}</div>
                <div><span className="font-medium">電話:</span> {store?.phone || '未設定'}</div>
              </div>
            </div>
            <div>
                    <h3 className="font-medium mb-2">アカウント情報</h3>
                    <div className="space-y-2 text-sm">
                      <div><span className="font-medium">ログイン中:</span> {user?.email}</div>
                      <div><span className="font-medium">店舗ID:</span> {store?.id}</div>
              </div>
            </div>
          </div>
              </CardContent>
            </Card>
        </div>
        );

      default:
        return null;
    }
  }, [activeTab, stats, filteredForms, filteredReservations, reservations, surveyForms, storeId, store, user, formSearchQuery, reservationFilterStatus, reservationSearchQuery, debouncedReservationSearch, surveyResponseSearchQuery, debouncedSurveyResponseSearch, dashboardReservationSearch, debouncedDashboardReservationSearch, reservationView, router, searchParams, copyToClipboard, getFormName, selectedSurveyFormId, surveyResponses, surveyView, customersView, customersRefreshKey, customersTotal, customersTagFilter, lotteryForms, lotteryTodayCount, adminOptions, wallStats, wallTabVisible]);

  // 認証チェック中
  if (checkingAuth) {
    return (
      <div className="min-h-screen flex items-center justify-center">
        <div className="text-center">
          <div data-slot="loading" className="animate-spin rounded-full h-8 w-8 border-b-2 border-primary mx-auto"></div>
          <p className="mt-4 text-muted-foreground">読み込み中…</p>
      </div>
      </div>
    );
  }

  // 未認証の場合はログインフォーム
  if (!user) {
    return (
      <div 
        className="min-h-screen flex items-center justify-center p-4"
        style={{
          background: store?.theme_color 
            ? `linear-gradient(to bottom, ${store.theme_color}15, white)`
            : 'linear-gradient(to bottom, #eff6ff, white)'
        }}
      >
        <Card className="w-full max-w-md">
          <CardHeader className="text-center">
            {store?.logo_url ? (
              <div className="w-20 h-20 mx-auto mb-4 flex items-center justify-center">
                <Image
                  src={store.logo_url}
                  alt={store.name || '店舗ロゴ'}
                  width={80}
                  height={80}
                  unoptimized
                  className="max-w-full max-h-full object-contain"
                />
              </div>
            ) : (
              <div 
                className="w-16 h-16 rounded-full flex items-center justify-center mx-auto mb-4"
                style={{
                  backgroundColor: store?.theme_color ? `${store.theme_color}20` : '#dbeafe',
                }}
              >
                <SettingsIcon 
                  className="w-8 h-8" 
                  style={{ color: store?.theme_color || '#2563eb' }}
                />
              </div>
            )}
            <CardTitle className="text-2xl">店舗管理ログイン</CardTitle>
            <CardDescription>店舗ID: {storeId}</CardDescription>
          </CardHeader>
          <CardContent>
            <form onSubmit={handleSignIn} className="space-y-4">
              <div className="space-y-2">
                <Label htmlFor="email">メールアドレス</Label>
                <Input
                  id="email"
                  type="email"
                  required
                  value={loginForm.email}
                  onChange={(e) => setLoginForm(prev => ({ ...prev, email: e.target.value }))}
                  placeholder="your-email@example.com"
                />
              </div>

              <div className="space-y-2">
                <Label htmlFor="password">パスワード</Label>
                <Input
                  id="password"
                  type="password"
                  required
                  value={loginForm.password}
                  onChange={(e) => setLoginForm(prev => ({ ...prev, password: e.target.value }))}
                />
          </div>

              {loginError && (
                <div className="text-sm text-destructive text-center">{loginError}</div>
              )}

              <Button type="submit" className="w-full" disabled={isLoggingIn}>
                {isLoggingIn ? 'ログイン中…' : 'ログイン'}
              </Button>
            </form>

            <div className="mt-6 text-xs text-muted-foreground text-center">
              <p>「店舗運営にとって「Need（必要不可欠）」な予約システム」</p>
        </div>
          </CardContent>
        </Card>
      </div>
    );
  }

  // ローディング中
  if (loading) {
  return (
      <StoreAdminLayout
        storeId={storeId}
        storeName={store?.name}
        userEmail={user.email}
        onLogout={handleSignOut}
        themeColor={store?.theme_color}
        visibleTabs={visibleTabsForUser}
        showCalendar={adminOptions.calendar}
        showRichMenu={adminOptions.rich_menu}
        showChat={showChat}
        showGuide={adminOptions.feature_guide}
        chatUnread={chatState.unread}
      >
        <div className="flex items-center justify-center h-full">
          <div className="text-center">
            <div data-slot="loading" className="animate-spin rounded-full h-8 w-8 border-b-2 border-primary mx-auto"></div>
            <p className="mt-4 text-muted-foreground">読み込み中…</p>
          </div>
        </div>
      </StoreAdminLayout>
    );
  }

  // エラー
  if (error || !store) {
    return (
      <StoreAdminLayout
        storeId={storeId}
        storeName={store?.name}
        userEmail={user.email}
        onLogout={handleSignOut}
        themeColor={store?.theme_color}
        visibleTabs={visibleTabsForUser}
        showCalendar={adminOptions.calendar}
        showRichMenu={adminOptions.rich_menu}
        showChat={showChat}
        showGuide={adminOptions.feature_guide}
        chatUnread={chatState.unread}
      >
        <div className="flex items-center justify-center h-full p-4">
          <Card className="w-full max-w-md">
            <CardContent className="pt-6">
              <div className="text-center text-destructive">
                {error || '店舗が見つかりません'}
            </div>
            </CardContent>
          </Card>
        </div>
      </StoreAdminLayout>
    );
  }

  return (
    <StoreAdminLayout
      storeId={storeId}
      storeName={store.name}
      userEmail={user.email}
      onLogout={handleSignOut}
      themeColor={store.theme_color}
      visibleTabs={visibleTabsForUser}
      showCalendar={adminOptions.calendar}
      showRichMenu={adminOptions.rich_menu}
      showChat={showChat}
      showGuide={adminOptions.feature_guide}
      chatUnread={chatState.unread}
    >
      {isUpperAdminUser && (
        <div className={`px-4 lg:px-6 pt-3 ${previewAsStoreAdmin ? '' : ''}`}>
          <div className={`flex flex-col sm:flex-row sm:items-center gap-2 rounded-md border px-3 py-2 text-xs ${previewAsStoreAdmin ? 'border-blue-300 bg-blue-50 text-blue-900' : 'border-amber-300 bg-amber-50 text-amber-900'}`} role="status">
            <p className="flex-1 min-w-0">
              {previewAsStoreAdmin ? (
                <>店舗管理者の見え方で確認中です（<span className="font-medium">{user.email}</span> は{upperAdminRole === 'master' ? 'マスター管理者' : 'システム管理者'}）。「店舗管理者に表示するメニュー」の設定を適用して表示しています。</>
              ) : (
                <>{upperAdminRole === 'master' ? 'マスター管理者' : 'システム管理者'}（<span className="font-medium">{user.email}</span>）として閲覧中のため、「店舗管理者に表示するメニュー」の設定は適用されず、すべてのメニューを表示しています。店舗管理者の見え方を確認するには右のボタンを押してください。</>
              )}
            </p>
            <div className="flex items-center gap-2 shrink-0">
              <Button type="button" size="sm" variant={previewAsStoreAdmin ? 'outline' : 'default'} className="h-8 text-xs" onClick={() => togglePreviewAsStoreAdmin(!previewAsStoreAdmin)}>
                {previewAsStoreAdmin ? 'すべて表示に戻す' : '店舗管理者の見え方で確認'}
              </Button>
              <Button type="button" size="sm" variant="ghost" className="h-8 text-xs" onClick={handleSignOut}>別のアカウントでログイン</Button>
            </div>
          </div>
        </div>
      )}
      {renderTabContent}

      {/* 店舗側手動予約フォームの設定 */}
      <ManualFormSettingsDialog
        open={!!manualSettingsTarget}
        onOpenChange={(v) => { if (!v) setManualSettingsTarget(null); }}
        formId={manualSettingsTarget?.id ?? null}
        formName={manualSettingsTarget?.name}
        onSaved={(saved) => setForms((prev) => prev.map((f) => (f.id === saved.id ? saved : f)))}
      />

      {/* フォーム編集モーダル */}
      {editingForm && (
        <FormEditModal
          isOpen={showEditModal}
          onClose={() => {
            setShowEditModal(false);
            setEditingForm(null);
          }}
          form={editingForm}
          storeId={storeId}
          onSave={async (updatedForm) => {
            const isLottery = isLotteryForm(updatedForm);
            const isSurvey = !isLottery && 'questions' in updatedForm.config;
            const endpoint = isLottery
              ? `/api/lotteries/${updatedForm.id}`
              : isSurvey
                ? `/api/surveys/${updatedForm.id}`
                : `/api/forms/${updatedForm.id}`;

            const response = await fetchWithAuth(endpoint, {
              method: 'PUT',
              headers: { 'Content-Type': 'application/json' },
              credentials: 'include',
              body: JSON.stringify(updatedForm),
            });

            if (response.ok) {
              const savedForm = await response.json();
              if (isLottery) {
                setLotteryForms((prev) => prev.map((f) => (f.id === savedForm.id ? { ...savedForm, stats: f.stats } : f)));
                setEditingForm((prev) => (prev && prev.id === savedForm.id ? { ...prev, ...savedForm } : prev));
              } else if (isSurvey) {
                setSurveyForms(surveyForms.map(f => f.id === savedForm.id ? savedForm : f));
              } else {
              setForms(forms.map(f => f.id === savedForm.id ? savedForm : f));
              }
              toast({
                title: '保存しました',
                description: 'フォームの変更を保存しました',
              });
            } else {
              const err = await response.json().catch(() => ({}));
              const detail = Array.isArray(err.details) ? `\n${err.details.join('\n')}` : '';
              throw new Error((err.error || '保存に失敗しました') + detail);
            }
          }}
          theme="light"
          userRole="store_admin"
        />
      )}

      {/* 予約詳細モーダル */}
      <Dialog open={showReservationDetail} onOpenChange={(open) => { setShowReservationDetail(open); if (!open) setIsEditingReservation(false); }}>
        <DialogContent className="store-admin-bg max-w-2xl max-h-[90vh] overflow-y-auto bg-gray-50">
          <DialogHeader>
            <DialogTitle>{isEditingReservation ? '予約内容を編集' : '予約詳細'}</DialogTitle>
            <DialogDescription>
              {selectedReservation && (
                <>予約ID: {selectedReservation.id}</>
              )}
            </DialogDescription>
          </DialogHeader>
          {selectedReservation && isEditingReservation && (
            <ReservationEditForm
              reservation={selectedReservation}
              formConfig={forms.find(f => f.id === selectedReservation.form_id)?.config}
              onCancel={() => setIsEditingReservation(false)}
              onSaved={(updated) => {
                const merged = { ...selectedReservation, ...updated } as Reservation;
                setSelectedReservation(merged);
                setReservations(prev => prev.map(r => r.id === merged.id ? { ...r, ...updated } : r));
                setIsEditingReservation(false);
              }}
            />
          )}
          {selectedReservation && !isEditingReservation && (
            <div className="space-y-4">
              {/* 基本情報 */}
              <Card>
                <CardHeader>
                  <CardTitle className="text-lg">基本情報</CardTitle>
                </CardHeader>
                <CardContent className="space-y-3">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <Label className="text-sm text-muted-foreground">顧客名</Label>
                      <p className="font-medium">{selectedReservation.customer_name}</p>
                    </div>
                    <div>
                      <Label className="text-sm text-muted-foreground">電話番号</Label>
                      <p className="font-medium">{selectedReservation.customer_phone}</p>
                    </div>
                    {selectedReservation.customer_email && (
                      <div className="sm:col-span-2">
                        <Label className="text-sm text-muted-foreground">メールアドレス</Label>
                        <p className="font-medium text-sm break-all">{selectedReservation.customer_email}</p>
                      </div>
                    )}
                    <div>
                      <Label className="text-sm text-muted-foreground">{isStayReservation(selectedReservation) ? 'ご宿泊' : '予約日時'}</Label>
                      <p className="font-medium">
                        {isStayReservation(selectedReservation)
                          ? `${formatStayRangeShort(selectedReservation)}（チェックイン ${String(selectedReservation.reservation_time || '').slice(0, 5)}）`
                          : `${new Date(selectedReservation.reservation_date).toLocaleDateString('ja-JP')} ${selectedReservation.reservation_time}`}
                      </p>
                    </div>
                    <div>
                      <Label className="text-sm text-muted-foreground">ステータス</Label>
                      <div className="mt-1">
                        <span data-slot="status-chip" className={`text-xs px-2 py-0.5 rounded-full font-medium border ${
                          selectedReservation.status === 'confirmed' ? 'bg-[rgb(209,241,209)] text-[rgb(55,114,58)] border-[rgb(55,114,58)]/20' :
                          selectedReservation.status === 'pending' ? 'bg-amber-50 text-amber-700 border-amber-200' :
                          selectedReservation.status === 'cancelled' ? 'bg-red-50 text-red-600 border-red-200' :
                          'bg-[rgb(209,241,209)] text-[rgb(55,114,58)] border-[rgb(55,114,58)]/20'
                        }`}>
                          {selectedReservation.status === 'pending' ? '保留中' :
                           selectedReservation.status === 'confirmed' ? '確認済み' :
                           selectedReservation.status === 'cancelled' ? 'キャンセル' : '完了'}
                        </span>
                      </div>
                    </div>
                    <div>
                      <Label className="text-sm text-muted-foreground">{(selectedReservation as any).is_external ? '予約媒体' : 'フォーム'}</Label>
                      {(selectedReservation as any).is_external ? (
                        <div className="mt-1 space-y-1">
                          {externalBadge(selectedReservation)}
                          {(selectedReservation as any).reservation_number && (
                            <p className="text-xs text-muted-foreground">予約番号: {(selectedReservation as any).reservation_number}</p>
                          )}
                        </div>
                      ) : (
                        <>
                          <p className="font-medium">{getFormName(selectedReservation.form_id)}</p>
                          <p className="text-xs text-muted-foreground font-mono break-all">{selectedReservation.form_id}</p>
                        </>
                      )}
                    </div>
                    {selectedReservation.source_medium && (
                      <div>
                        <Label className="text-sm text-muted-foreground">流入経路</Label>
                        <p className="font-medium">
                          {({
                            line: 'LINE',
                            instagram: 'Instagram',
                            facebook: 'Facebook',
                            x_twitter: 'X（旧Twitter）',
                            google_maps: 'Googleマップ',
                            google_search: 'Google検索',
                            yahoo_search: 'Yahoo!検索',
                            direct: '直接アクセス',
                          } as Record<string, string>)[selectedReservation.source_medium] || selectedReservation.source_medium}
                        </p>
                      </div>
                    )}
                  </div>
                  {/* 予約内容（担当スタッフ・性別・ご来店回数・クーポン・カスタム項目・合計・第二/第三希望日・メッセージ） */}
                  <ReservationInfoRows
                    formConfig={forms.find(f => f.id === selectedReservation.form_id)?.config}
                    reservation={selectedReservation as unknown as AdminReservationInput}
                  />
                </CardContent>
              </Card>

              {/* 選択メニュー */}
              {(() => {
                const menus = selectedReservation.selected_menus;
                return menus && Array.isArray(menus) && menus.length > 0 ? (
                  <Card>
                    <CardHeader>
                      <CardTitle className="text-lg">選択メニュー</CardTitle>
                    </CardHeader>
                    <CardContent>
                      <div className="space-y-2">
                        {(menus as any[]).map((menu: any, index: number) => (
                          <div key={index} className="p-3 border rounded-lg">
                            <div className="font-medium">{menu.menu_name || menu.name || 'メニュー'}</div>
                            {menu.submenu_name && (
                              <div className="text-sm text-muted-foreground">サブメニュー: {menu.submenu_name}</div>
                            )}
                            {menu.price && (
                              <div className="text-sm text-muted-foreground">料金: ¥{menu.price.toLocaleString()}</div>
                            )}
                            {menu.duration && (
                              <div className="text-sm text-muted-foreground">所要時間: {menu.duration}分</div>
                            )}
                          </div>
                        ))}
                      </div>
                    </CardContent>
                  </Card>
                ) : null;
              })()}

              {/* 選択オプション */}
              {(() => {
                const options = selectedReservation.selected_options;
                return options && Array.isArray(options) && options.length > 0 ? (
                  <Card>
                    <CardHeader>
                      <CardTitle className="text-lg">選択オプション</CardTitle>
                    </CardHeader>
                    <CardContent>
                      <div className="space-y-2">
                        {(options as any[]).map((option: any, index: number) => (
                          <div key={index} className="p-3 border rounded-lg">
                            <div className="font-medium">{option.option_name || option.name || 'オプション'}</div>
                            {option.price && (
                              <div className="text-sm text-muted-foreground">料金: ¥{option.price.toLocaleString()}</div>
                            )}
                            {option.duration && (
                              <div className="text-sm text-muted-foreground">所要時間: {option.duration}分</div>
                            )}
                          </div>
                        ))}
                      </div>
                    </CardContent>
                  </Card>
                ) : null;
              })()}

              {/* 作成日時 */}
              <div className="text-xs text-muted-foreground">
                作成日時: {new Date(selectedReservation.created_at).toLocaleString('ja-JP')}
              </div>

              {/* ステータス変更ボタン */}
              {selectedReservation.status !== 'cancelled' && (
                <div className="flex gap-2 pt-2 border-t flex-wrap">
                  {!(selectedReservation as any).is_external && (
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => setIsEditingReservation(true)}
                    >
                      <Edit className="mr-2 h-4 w-4" />
                      予約内容を編集
                    </Button>
                  )}
                  {selectedReservation.status !== 'confirmed' && !(selectedReservation as any).is_external && (
                    <Button
                      size="sm"
                      variant="outline"
                      className="bg-[rgb(209,241,209)] text-[rgb(55,114,58)] border-[rgb(55,114,58)]/20 hover:bg-[rgb(55,114,58)] hover:text-white"
                      onClick={async () => {
                        if (!confirm('この予約を確認済みにしますか？')) return;
                        try {
                          const res = await fetchWithAuth(`/api/reservations/${selectedReservation.id}`, {
                            method: 'PATCH',
                            headers: { 'Content-Type': 'application/json' },
                            credentials: 'include',
                            body: JSON.stringify({ status: 'confirmed' }),
                          });
                          if (res.ok) {
                            setSelectedReservation({ ...selectedReservation, status: 'confirmed' });
                            setReservations(prev => prev.map(r => r.id === selectedReservation.id ? { ...r, status: 'confirmed' } : r));
                          } else {
                            alert('ステータスの更新に失敗しました');
                          }
                        } catch { alert('ステータスの更新に失敗しました'); }
                      }}
                    >
                      確認済みにする
                    </Button>
                  )}
                  <Button
                    size="sm"
                    variant="outline"
                    className="bg-red-50 text-red-600 border-red-200 hover:bg-red-600 hover:text-white"
                    onClick={async () => {
                      const isExternal = (selectedReservation as any).is_external === true;
                      const confirmMsg = isExternal
                        ? 'この予約をキャンセルしますか？（Googleカレンダーのイベントも削除されます。媒体側の予約は別途キャンセルしてください）'
                        : 'この予約をキャンセルしますか？';
                      if (!confirm(confirmMsg)) return;
                      try {
                        const cancelUrl = isExternal
                          ? `/api/stores/${storeId}/external-reservations/${(selectedReservation as any).external_id}`
                          : `/api/reservations/${selectedReservation.id}`;
                        const res = await fetchWithAuth(cancelUrl, {
                          method: 'PATCH',
                          headers: { 'Content-Type': 'application/json' },
                          credentials: 'include',
                          body: JSON.stringify({ status: 'cancelled' }),
                        });
                        if (res.ok) {
                          setSelectedReservation({ ...selectedReservation, status: 'cancelled' });
                          setReservations(prev => prev.map(r => r.id === selectedReservation.id ? { ...r, status: 'cancelled' } : r));
                        } else {
                          alert('キャンセルに失敗しました');
                        }
                      } catch { alert('キャンセルに失敗しました'); }
                    }}
                  >
                    キャンセルする
                  </Button>
                </div>
              )}
            </div>
          )}
        </DialogContent>
      </Dialog>

      {/* 顧客詳細モーダル */}
      <CustomerDetail
        storeId={storeId}
        customerId={selectedCustomerId}
        open={showCustomerDetail}
        showReservationHistory={adminOptions.customer_reservation_history}
        showLotteryHistory={adminOptions.customer_lottery_history}
        showSurveyHistory={adminOptions.customer_survey_history}
        chatHref={showChat ? `/${storeId}/admin?tab=chat&chatCustomer=${encodeURIComponent(selectedCustomerId ?? '')}` : undefined}
        onTagClick={(tag) => {
          setCustomersTagFilter(tag);
          const params = new URLSearchParams(searchParams.toString());
          params.set('customersView', 'list');
          router.push(`/${storeId}/admin?tab=customers&${params.toString()}`);
          setShowCustomerDetail(false);
          setSelectedCustomerId(null);
        }}
        onClose={() => {
          setShowCustomerDetail(false);
          setSelectedCustomerId(null);
        }}
        onUpdated={() => {
          // 顧客一覧を強制再描画して更新を反映
          setCustomersRefreshKey((k) => k + 1);
        }}
        onDeleted={() => {
          setCustomersRefreshKey((k) => k + 1);
        }}
        onOpenReservation={(reservation) => {
          // 一覧に同じ予約があればそちら（最新の編集状態）を優先
          const fromList = reservations.find(r => r.id === reservation.id);
          setSelectedReservation((fromList || reservation) as Reservation);
          setIsEditingReservation(false);
          setShowReservationDetail(true);
        }}
      />
    </StoreAdminLayout>
  );
}
