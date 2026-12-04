'use client';

 
import { useState, useEffect, useCallback } from 'react';
import { useParams, useRouter, useSearchParams } from 'next/navigation';
import { Store } from '@/types/store';
import { Form } from '@/types/form';
import { SurveyForm } from '@/types/survey';
import FormEditModal, { type EditableForm, isLotteryForm } from '@/components/FormEditor/FormEditModal';
import LotteryFormList from '@/components/LotteryFormList';
import LotteryEntryList from '@/components/LotteryEntryList';
import LotteryDeferredPanel from '@/components/LotteryDeferredPanel';
import type { LotteryFormWithStats } from '@/types/lottery';
import StoreAdminManager from '@/components/StoreAdminManager';
import StoreAdminMenuSettings from '@/components/StoreAdminMenuSettings';
import StoreDigestSettings from '@/components/StoreDigestSettings';
import LineWebhookSecretSettings from '@/components/LineWebhookSecretSettings';
import ChatSettingsCard from '@/components/ChatSettingsCard';
import FormHistoryDialog from '@/components/FormHistoryDialog';
import ReminderTemplateEditor from '@/components/ReminderTemplateEditor';
import { REMINDER_BEFORE_TIME_OPTIONS, formatMinutesJa } from '@/lib/follow-message-scheduler';
import FollowTemplateEditor from '@/components/FollowTemplateEditor';
import { FOLLOW_DAYS_AFTER_OPTIONS } from '@/lib/follow-message-scheduler';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Badge } from '@/components/ui/badge';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import WallAdminPanel from '@/components/wall/WallAdminPanel';
import LineFlexPanel from '@/components/line-flex/LineFlexPanel';
import BroadcastPanel from '@/components/broadcast/BroadcastPanel';
import ReservationCalendar from '@/components/ReservationCalendar';
import RichMenuPanel from '@/components/rich-menu/RichMenuPanel';
import ChatPanel from '@/components/chat/ChatPanel';
import ChatNotificationSettings from '@/components/chat/ChatNotificationSettings';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { useToast } from '@/components/ui/use-toast';
import { getBaseUrl } from '@/lib/env';
import {
  ArrowLeft,
  Edit,
  Trash2,
  Plus,
  FileText,
  ClipboardList,
  Calendar,
  Settings,
  ExternalLink,
  Copy,
  CopyPlus,
  UserCog,
  Store as StoreIcon,
  AlertTriangle,
  MessageCircle,
  Info,
  HelpCircle,
  Mail,
  History
} from 'lucide-react';
import { getStoreSetupStatus } from '@/lib/store-setup-status';
import { countFormsWithOwnCalendar, describeFormCalendarStatus, type FormCalendarStatus } from '@/lib/form-calendar';
import ReservationInfoRows from '@/components/ReservationInfoRows';
import SurveyAnalytics from '@/components/SurveyAnalytics';
import { formatShortDateJa, formatStayRangeShort, isStayReservation, stayCheckoutDate } from '@/lib/stay-display';
import { createDefaultStaySettings } from '@/lib/stay-pricing';
import type { AdminReservationInput } from '@/lib/reservation-detail-items';
import Link from 'next/link';

import { getReservationFormName } from '@/lib/form-display-name';
import { fetchWithAuth } from '@/lib/client-auth';
import ManualFormSettingsDialog from '@/components/ManualFormSettingsDialog';
import HearingImportDialog from '@/components/hearing/HearingImportDialog';
import { countPendingSheetsForStore } from '@/lib/hearing-sheet';
function InfoTooltip({ text }: { text: string }) {
  return (
    <span className="relative group inline-flex items-center">
      <Info className="h-3.5 w-3.5 text-muted-foreground cursor-help" />
      <span className="pointer-events-none absolute bottom-full left-1/2 z-50 mb-1.5 w-64 -translate-x-1/2 rounded-md border border-border bg-popover px-3 py-2 text-xs text-popover-foreground shadow-md opacity-0 transition-opacity group-hover:opacity-100">
        {text}
      </span>
    </span>
  );
}

// アンケートテンプレート定義（既存のまま）
const SURVEY_TEMPLATES = {
  counseling: {
    name: '📋 カウンセリングシート',
    description: '初回来店時の詳細なヒアリング用',
    config: {
      questions: [
        { id: 'q1', type: 'text', title: 'ご来店日(例:西暦記載 ○年○月○日)', required: true },
        { id: 'q2', type: 'text', title: 'お名前(漢字フルネーム/ふりがな)', required: true },
        { id: 'q3', type: 'date', title: 'ご来店日(例:西暦記載 ○年○月○日)', required: true },
        { id: 'q4', type: 'date', title: '生年月日(例:西暦記載 ○年○月○日)', required: true },
        { id: 'q5', type: 'text', title: '電話番号', required: true },
        { id: 'q6', type: 'text', title: 'お住まい(都道府県/市区町村まで)', required: true },
        { id: 'q7', type: 'radio', title: 'ご職業', required: true, options: [
          { label: '会社員', value: '会社員' },
          { label: 'パート・アルバイト', value: 'パート・アルバイト' },
          { label: '学生', value: '学生' },
          { label: '専業主婦', value: '専業主婦' },
          { label: 'その他', value: 'その他' }
        ]},
        { id: 'q8', type: 'radio', title: '来店動機', required: true, options: [
          { label: 'HP', value: 'HP' },
          { label: 'Instagram', value: 'Instagram' },
          { label: 'Google等での検索', value: 'Google等での検索' },
          { label: 'ホットペッパービューティー', value: 'ホットペッパービューティー' },
          { label: '知人の紹介', value: '知人の紹介' },
          { label: '通りすがり', value: '通りすがり' },
          { label: 'その他', value: 'その他' }
        ]},
        { id: 'q9', type: 'text', title: '"知人の紹介"を選択された方は、紹介者のお名前をご記入ください。', required: false },
        { id: 'q10', type: 'radio', title: '来店頻度(ネイルサロンにどのくらいの頻度で通っているか)', required: true, options: [
          { label: '2週間に1度', value: '2週間に1度' },
          { label: '3週間に1度', value: '3週間に1度' },
          { label: '1ヵ月に1度', value: '1ヵ月に1度' },
          { label: '2〜3カ月に1度', value: '2〜3カ月に1度' }
        ]},
        { id: 'q11', type: 'radio', title: '薬品/ネイルでのアレルギー', required: true, options: [
          { label: '薬品アレルギー有り', value: '薬品アレルギー有り' },
          { label: '薬品アレルギー無し', value: '薬品アレルギー無し' }
        ]},
        { id: 'q12', type: 'radio', title: '重要項目の同意', required: true, 
          description: `①トークでのご予約の受付・変更・キャンセルについては承っておりません。全てTELにてお願いいたします😊✨ 
\n②当店では施術後の返金対応は致しかねます。気になる箇所がございましたら、お直しは施術後１週間以内のご来店ですと無料(※１週間超えてのご来店ですと本数分計算の有料)で承っておりますのでお気軽にご相談ください。
お問い合わせに関しましては、トークに詳細と合わせ状態のお写真なども添えていただけるとスムーズなやり取りとご案内ができます。
また、TELでも承っており、その場でのご案内が可能です。
※トークの場合、施術対応中などでご返信が遅くなることがございます。
\n③お持ち込みネイルのお問い合わせに関しましては、リピーター様のみ受付ており、全てこちらのLINEにてご対応させて頂きます。 ご予約される前にこちらのLINEに持ち込みデザイン画像とご要望の送信をお願い致します。持ち込みデザインについてのご相談をさせていただきます。また、施術にかかるお時間、料金、ご予約時選択するメニュー等なども合わせてご連絡させていただきます。 
\n④LINEお問い合わせのご対応時間について 営業時間中の10:00〜20:00とさせていただきます。 それ以外の時間のご返信は致しかねますことご了承を願います。 また、営業時間中につきましても施術対応中などにより返信が遅くなる場合がありますことも重ねてご了承を願います。`,
          options: [
            { label: '同意する', value: '同意する' },
            { label: '同意しない', value: '同意しない' }
          ]
        }
      ]
    }
  },
  simple: {
    name: '📝 簡易アンケート',
    description: '基本情報のみのシンプルなアンケート',
    config: {
      questions: [
        { id: 'q1', type: 'text', title: 'お名前', required: true },
        { id: 'q2', type: 'text', title: '電話番号', required: true },
        { id: 'q3', type: 'text', title: 'ご要望', required: false }
      ]
    }
  }
};

// テンプレート定義
const FORM_TEMPLATES = {
  basic: {
    name: '📝 基本',
    description: 'シンプルなメニュー選択のみ',
    config: {
      basic_info: { show_gender_selection: false },
      menu_structure: {
        structure_type: 'category_based',
        categories: [{
          id: 'cat1',
          name: 'メニュー',
          display_name: 'メニュー',
          selection_mode: 'single',
          gender_condition: 'all',
          menus: [{
            id: 'menu1',
            name: 'カット',
            price: 3000,
            duration: 60,
            description: 'スタンダードカット'
          }],
          options: []
        }],
        display_options: {
          show_price: true,
          show_duration: true,
          show_description: true,
          show_treatment_info: false
        }
      },
      ui_settings: {
        show_visit_count: false,
        show_coupon_selection: false,
        show_repeat_booking: false
      }
    }
  },
  standard: {
    name: '👫 スタンダード',
    description: '基本 + 性別選択',
    config: {
      basic_info: { show_gender_selection: true },
      menu_structure: {
        structure_type: 'category_based',
        categories: [
          {
            id: 'cat_male',
            name: 'メンズメニュー',
            display_name: 'メンズメニュー',
            selection_mode: 'single',
            gender_condition: 'male',
            menus: [{
              id: 'menu_m1',
              name: 'メンズカット',
              price: 3000,
              duration: 60,
              description: 'スタンダードカット',
              target_gender: ['male']
            }],
            options: []
          },
          {
            id: 'cat_female',
            name: 'レディースメニュー',
            display_name: 'レディースメニュー',
            selection_mode: 'single',
            gender_condition: 'female',
            menus: [{
              id: 'menu_f1',
              name: 'レディースカット',
              price: 3500,
              duration: 60,
              description: 'スタンダードカット',
              target_gender: ['female']
            }],
            options: []
          }
        ],
        display_options: {
          show_price: true,
          show_duration: true,
          show_description: true,
          show_treatment_info: false
        }
      },
      ui_settings: {
        show_visit_count: false,
        show_coupon_selection: false,
        show_repeat_booking: false
      }
    }
  },
  premium: {
    name: '⭐ プレミアム',
    description: 'スタンダード + サブメニュー（長さ別など）',
    config: {
      basic_info: { show_gender_selection: true },
      menu_structure: {
        structure_type: 'category_based',
        categories: [
          {
            id: 'cat_cut',
            name: 'カット',
            display_name: '◆カット◆',
            selection_mode: 'single',
            gender_condition: 'all',
            menus: [
              {
                id: 'menu_cut1',
                name: 'カット',
                price: 3000,
                duration: 60,
                description: '長さ別料金あり',
                has_submenu: true,
                sub_menu_items: [
                  { id: 'sub_short', name: 'ショート', price: 3000, duration: 60 },
                  { id: 'sub_mid', name: 'ミディアム', price: 3500, duration: 70 },
                  { id: 'sub_long', name: 'ロング', price: 4000, duration: 80 }
                ],
                options: []
              }
            ],
            options: []
          },
          {
            id: 'cat_color',
            name: 'カラー',
            display_name: '◆カラー◆',
            selection_mode: 'single',
            gender_condition: 'all',
            menus: [
              {
                id: 'menu_color1',
                name: 'フルカラー',
                price: 8000,
                duration: 120,
                description: '全体カラー',
                has_submenu: false,
                options: []
              }
            ],
            options: []
          }
        ],
        display_options: {
          show_price: true,
          show_duration: true,
          show_description: true,
          show_treatment_info: false
        }
      },
      ui_settings: {
        show_visit_count: false,
        show_coupon_selection: false,
        show_repeat_booking: false
      }
    }
  },
  complete: {
    name: '💎 コンプリート',
    description: 'プレミアム + オプション + 来店回数',
    config: {
      basic_info: { show_gender_selection: true },
      menu_structure: {
        structure_type: 'category_based',
        categories: [
          {
            id: 'cat_cut',
            name: 'カット',
            display_name: '◆カット◆',
            selection_mode: 'single',
            gender_condition: 'all',
            menus: [
              {
                id: 'menu_cut1',
                name: 'カット',
                price: 3000,
                duration: 60,
                description: '長さ別料金あり',
                has_submenu: true,
                sub_menu_items: [
                  { id: 'sub_short', name: 'ショート', price: 3000, duration: 60 },
                  { id: 'sub_mid', name: 'ミディアム', price: 3500, duration: 70 },
                  { id: 'sub_long', name: 'ロング', price: 4000, duration: 80 }
                ],
                options: [
                  { id: 'opt_shampoo', name: 'シャンプー込み', price: 0, duration: 15, is_default: true },
                  { id: 'opt_quick', name: 'クイック仕上げ', price: 500, duration: 10, is_default: false }
                ]
              }
            ],
            options: []
          },
          {
            id: 'cat_color',
            name: 'カラー',
            display_name: '◆カラー◆',
            selection_mode: 'single',
            gender_condition: 'all',
            menus: [
              {
                id: 'menu_color1',
                name: 'フルカラー',
                price: 8000,
                duration: 120,
                description: '全体カラー',
                has_submenu: false,
                options: [
                  { id: 'opt_tone', name: 'トーンアップ', price: 500, duration: 0, is_default: false }
                ]
              }
            ],
            options: []
          }
        ],
        display_options: {
          show_price: true,
          show_duration: true,
          show_description: true,
          show_treatment_info: false
        }
      },
      visit_count_selection: {
        enabled: true,
        required: false,
        options: [
          { value: 'first', label: '初回（+30分）', duration: 30 },
          { value: 'repeat', label: '2回目以降', duration: 0 }
        ]
      },
      ui_settings: {
        show_visit_count: true,
        show_coupon_selection: false,
        show_repeat_booking: false
      }
    }
  },
  stay: {
    name: '🏨 宿泊（1 部屋）',
    description: 'チェックイン〜チェックアウトの日程で予約。人数別の料金表・連泊割引・段階式キャンセル料。作成後に「営業時間・ルール」で料金などを入力',
    config: {
      basic_info: { show_gender_selection: false },
      menu_structure: { structure_type: 'category_based', categories: [] },
      ui_settings: { show_visit_count: false, show_coupon_selection: false, show_repeat_booking: false },
      calendar_settings: {
        booking_mode: 'stay',
        advance_booking_days: 365,
        min_advance_days: 1,
        conditional_advance_rules: [{ id: 'stay_noon', from_time: '12:00', min_days: 2 }],
        hide_datetime_until_menu_selected: false,
        stay_settings: createDefaultStaySettings(),
      },
      cancel_rules: {
        show_policy_on_form: true,
        policy_text: '',
        fee_tiers: [{ days_before: 7, percent: 0 }, { days_before: 2, percent: 50 }, { days_before: 0, percent: 100 }],
        fee_base: 'stay',
        self_cancel_with_fee: 'confirm',
      },
    }
  },
  ultimate: {
    name: '🚀 アルティメット',
    description: 'コンプリート + クーポン + リピート予約',
    config: {
      basic_info: { show_gender_selection: true },
      menu_structure: {
        structure_type: 'category_based',
        categories: [
          {
            id: 'cat_cut',
            name: 'カット',
            display_name: '◆カット◆',
            selection_mode: 'single',
            gender_condition: 'all',
            menus: [
              {
                id: 'menu_cut1',
                name: 'カット',
                price: 3000,
                duration: 60,
                description: '長さ別料金あり',
                has_submenu: true,
                sub_menu_items: [
                  { id: 'sub_short', name: 'ショート', price: 3000, duration: 60 },
                  { id: 'sub_mid', name: 'ミディアム', price: 3500, duration: 70 },
                  { id: 'sub_long', name: 'ロング', price: 4000, duration: 80 }
                ],
                options: [
                  { id: 'opt_shampoo', name: 'シャンプー込み', price: 0, duration: 15, is_default: true },
                  { id: 'opt_quick', name: 'クイック仕上げ', price: 500, duration: 10, is_default: false }
                ]
              }
            ],
            options: []
          },
          {
            id: 'cat_color',
            name: 'カラー',
            display_name: '◆カラー◆',
            selection_mode: 'single',
            gender_condition: 'all',
            menus: [
              {
                id: 'menu_color1',
                name: 'フルカラー',
                price: 8000,
                duration: 120,
                description: '全体カラー',
                has_submenu: false,
                options: [
                  { id: 'opt_tone', name: 'トーンアップ', price: 500, duration: 0, is_default: false }
                ]
              }
            ],
            options: []
          }
        ],
        display_options: {
          show_price: true,
          show_duration: true,
          show_description: true,
          show_treatment_info: false
        }
      },
      visit_count_selection: {
        enabled: true,
        required: false,
        options: [
          { value: 'first', label: '初回（+30分）', duration: 30 },
          { value: 'repeat', label: '2回目以降', duration: 0 }
        ]
      },
      ui_settings: {
        show_visit_count: true,
        show_coupon_selection: true,
        show_repeat_booking: true,
        coupon_name: '初回限定クーポン'
      }
    }
  },
  debug: {
    name: '🐛 デバッグ用（全機能・画像付き）',
    description: '性別・来店回数・クーポン・カテゴリ横断・カスタム項目・画像付きメニューを全て含むテンプレート',
    liff_id: '2008098784-5ZQ1LRn3',
    config: {
      basic_info: { show_gender_selection: true },
      menu_structure: {
        structure_type: 'category_based',
        allow_cross_category_selection: true,
        categories: [
          {
            id: 'cat_cut',
            name: 'カット',
            display_name: '◆カット◆',
            selection_mode: 'multiple',
            menus: [
              {
                id: 'menu_cut_std',
                name: 'スタンダードカット',
                price: 3000,
                duration: 60,
                description: '基本的なカットメニュー',
                image: 'https://placehold.co/400x300/e2e8f0/64748b?text=スタンダードカット',
                has_submenu: true,
                sub_menu_items: [
                  { id: 'sub_short', name: 'ショート', price: 3000, duration: 60 },
                  { id: 'sub_mid', name: 'ミディアム', price: 3500, duration: 70 },
                  { id: 'sub_long', name: 'ロング', price: 4000, duration: 80 }
                ],
                options: [
                  { id: 'opt_quick', name: 'クイック仕上げ', price: 500, duration: 10, is_default: false },
                  { id: 'opt_set', name: 'セット（シャンプー込）', price: 0, duration: 15, is_default: true }
                ]
              },
              {
                id: 'menu_cut_premium',
                name: 'プレミアムカット',
                price: 5000,
                duration: 90,
                description: 'トップスタイリストによる丁寧なカット',
                image: 'https://placehold.co/400x300/cbd5e1/475569?text=プレミアムカット',
                has_submenu: false,
                options: [
                  { id: 'opt_scalp', name: '頭皮ケア', price: 1000, duration: 15, is_default: false }
                ]
              }
            ],
            options: []
          },
          {
            id: 'cat_color',
            name: 'カラー',
            display_name: '◆カラー◆',
            selection_mode: 'multiple',
            menus: [
              {
                id: 'menu_color_full',
                name: 'フルカラー',
                price: 8000,
                duration: 120,
                description: '全体カラー',
                image: 'https://placehold.co/400x300/fce7f3/9d174d?text=フルカラー',
                has_submenu: false,
                options: [
                  { id: 'opt_tone', name: 'トーンアップ', price: 500, duration: 0, is_default: false }
                ]
              },
              {
                id: 'menu_color_highlight',
                name: 'ハイライト',
                price: 6000,
                duration: 90,
                description: '部分ハイライト',
                image: 'https://placehold.co/400x300/fde68a/854d0e?text=ハイライト',
                has_submenu: false,
                options: []
              }
            ],
            options: []
          },
          {
            id: 'cat_treatment',
            name: 'トリートメント',
            display_name: '◆トリートメント◆',
            selection_mode: 'multiple',
            menus: [
              {
                id: 'menu_treat_basic',
                name: 'ベーシックトリートメント',
                price: 2000,
                duration: 30,
                description: '髪質改善',
                image: 'https://placehold.co/400x300/d1fae5/065f46?text=トリートメント',
                has_submenu: false,
                options: []
              }
            ],
            options: []
          }
        ],
        display_options: {
          show_price: true,
          show_duration: true,
          show_description: true,
          show_treatment_info: true
        }
      },
      visit_count_selection: {
        enabled: true,
        required: false,
        options: [
          { value: 'first', label: '初回（+30分）', duration: 30 },
          { value: 'repeat', label: '2回目以降', duration: 0 }
        ]
      },
      custom_fields: [
        { id: 'cf1', type: 'text', title: 'ご希望の時間帯', required: false, placeholder: '例：午前中' },
        { id: 'cf2', type: 'textarea', title: 'ご要望・備考', required: false, placeholder: '自由記入' },
        { id: 'cf3', type: 'radio', title: '施術のご希望', required: false, options: [{ label: 'ゆったり', value: 'relax' }, { label: '手早く', value: 'quick' }] },
        { id: 'cf4', type: 'checkbox', title: 'オプション希望', required: false, options: [{ label: 'ドライ付き', value: 'dry' }, { label: 'セット付き', value: 'set' }] }
      ],
      ui_settings: {
        show_visit_count: true,
        show_coupon_selection: true,
        show_repeat_booking: true,
        coupon_name: '2周年記念'
      }
    }
  }
};

export default function StoreDetailPage() {
  const params = useParams();
  const router = useRouter();
  const tenantSlug = params.tenantSlug as string;
  const storeId = params.storeId as string;
  const { toast } = useToast();
  
  const [store, setStore] = useState<Store | null>(null);
  const [forms, setForms] = useState<Form[]>([]);
  // 店舗側手動予約フォームの設定ダイアログ（開いているフォーム）
  const [manualSettingsTarget, setManualSettingsTarget] = useState<{ id: string; name: string } | null>(null);
  // 予約フォームごとのマイカレンダーがいまも使えるか（フォーム一覧の表示用。src/lib/form-calendar.ts）
  const [formCalendarStatuses, setFormCalendarStatuses] = useState<Record<string, { status: FormCalendarStatus; name: string }>>({});
  // マイカレンダーの設定が変わったときだけ確認し直す（設定しているフォームが無ければ問い合わせない）
  const formCalendarKey = forms
    .filter((f) => f.config?.basic_info?.form_calendar?.enabled === true)
    .map((f) => `${f.id}:${f.config?.basic_info?.form_calendar?.calendar_id || ''}`)
    .join('|');
  useEffect(() => {
    let cancelled = false;
    (async () => {
      if (!formCalendarKey) {
        setFormCalendarStatuses({});
        return;
      }
      try {
        const res = await fetchWithAuth(`/api/stores/${storeId}/form-calendars`);
        if (!res.ok || cancelled) return;
        const json = await res.json();
        const next: Record<string, { status: FormCalendarStatus; name: string }> = {};
        for (const row of Array.isArray(json?.forms) ? json.forms : []) {
          if (row && typeof row.form_id === 'string') next[row.form_id] = { status: row.status, name: row.calendar_name || '' };
        }
        if (!cancelled) setFormCalendarStatuses(next);
      } catch {
        /* 確認できなくても一覧は出す */
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [storeId, formCalendarKey, store?.google_calendar_source]);
  const [surveyForms, setSurveyForms] = useState<SurveyForm[]>([]);
  const [surveyResponses, setSurveyResponses] = useState<any[]>([]);
  const [selectedSurveyFormId, setSelectedSurveyFormId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [showCreateForm, setShowCreateForm] = useState(false);
  const [showHearingImport, setShowHearingImport] = useState(false);
  const [hearingImportTab, setHearingImportTab] = useState<'reservation' | 'survey' | 'lottery' | 'wall' | 'richmenu' | 'change'>('reservation');
  // ヒアリングシートからリッチメニューの下書きを作ったあと、リッチメニューのタブを読み込み直す
  const [richMenuPanelKey, setRichMenuPanelKey] = useState(0);
  // ヒアリングシートから寄せ書きの設定に反映したあと、寄せ書きのタブを読み込み直す
  const [wallPanelKey, setWallPanelKey] = useState(0);
  // ヒアリングシートのうち、この店舗の名前で、まだ取り込んでいない / 対応していない件数（ボタンに出す）
  const [hearingCounts, setHearingCounts] = useState({ reservation: 0, survey: 0, lottery: 0, wall: 0, richmenu: 0, change: 0 });
  const storeNameForHearing = store?.name || '';
  const loadHearingCounts = useCallback(async () => {
    if (!storeNameForHearing) return;
    try {
      const res = await fetchWithAuth(`/api/hearing-sheets?tenant=${encodeURIComponent(tenantSlug)}&status=ready`, { credentials: 'include' });
      if (!res.ok) return;
      const json = await res.json();
      setHearingCounts(countPendingSheetsForStore(json.sheets || [], storeNameForHearing));
    } catch {
      // 件数が出ないだけ（一覧は開ける）
    }
  }, [tenantSlug, storeNameForHearing]);
  useEffect(() => { void loadHearingCounts(); }, [loadHearingCounts]);
  const [submitting, setSubmitting] = useState(false);
  const [editingForm, setEditingForm] = useState<EditableForm | null>(null);
  const [lotteryForms, setLotteryForms] = useState<LotteryFormWithStats[]>([]);
  const [lotteryRefreshKey, setLotteryRefreshKey] = useState(0);
  const [showCreateLotteryForm, setShowCreateLotteryForm] = useState(false);
  const [newLotteryData, setNewLotteryData] = useState({ form_name: '', liff_id: '', lottery_type: 'instant' as 'instant' | 'deferred' });
  const [showEditModal, setShowEditModal] = useState(false);
  const [newFormData, setNewFormData] = useState({
    form_name: '',
    form_type: 'line' as 'line' | 'web',
    liff_id: '',
    template: 'basic'
  });
  const [showCreateSurveyForm, setShowCreateSurveyForm] = useState(false);
  const [newSurveyData, setNewSurveyData] = useState({
    form_name: '',
    liff_id: '',
    template: 'counseling'
  });
  const [showStoreEditModal, setShowStoreEditModal] = useState(false);
  const [editingStore, setEditingStore] = useState<Store | null>(null);
  const [deletingFormId, setDeletingFormId] = useState<string | null>(null);
  const [duplicatingFormId, setDuplicatingFormId] = useState<string | null>(null);
  // 操作履歴ダイアログ（管理者側のみ表示）
  const [historyTarget, setHistoryTarget] = useState<{ formId: string; formType: 'reservation' | 'survey' | 'lottery'; formName: string } | null>(null);
  const [showDuplicateDialog, setShowDuplicateDialog] = useState(false);
  const [duplicateTargetFormId, setDuplicateTargetFormId] = useState<string | null>(null);
  const [showDeleteConfirm, setShowDeleteConfirm] = useState(false);
  const [recentReservations, setRecentReservations] = useState<any[]>([]);
  const [loadingReservations, setLoadingReservations] = useState(false);
  const [selectedReservation, setSelectedReservation] = useState<any | null>(null);
  const [showReservationDetail, setShowReservationDetail] = useState(false);
  const [creatingCalendar, setCreatingCalendar] = useState(false);
  const [disconnectingCalendar, setDisconnectingCalendar] = useState(false);
  // 「連携を解除」の確認ダイアログ（1 クリックで解除されないようにする）
  const [disconnectConfirmOpen, setDisconnectConfirmOpen] = useState(false);
  const [calendarPickerOpen, setCalendarPickerOpen] = useState(false);
  const [calendarList, setCalendarList] = useState<Array<{ id: string; summary: string; primary: boolean; accessRole: string; backgroundColor: string | null }>>([]);
  const [loadingCalendarList, setLoadingCalendarList] = useState(false);
  const [selectedCalendarId, setSelectedCalendarId] = useState<string>('');
  const [savingCalendarId, setSavingCalendarId] = useState(false);
  const searchParams = useSearchParams();

  // 抽選フォーム一覧（参加数・当選数付き）。引換や保存のあとは lotteryRefreshKey を進めて再取得
  useEffect(() => {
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
  }, [storeId, lotteryRefreshKey]);

  useEffect(() => {
    const fetchData = async () => {
      try {
        setLoading(true);
        
        const storeResponse = await fetchWithAuth(`/api/stores/${storeId}?full=1`, {
          credentials: 'include',
        });
        if (!storeResponse.ok) {
          if (storeResponse.status === 404) {
            setError('店舗が見つかりません');
          } else {
            setError('店舗の取得に失敗しました');
          }
          return;
        }
        const storeData = await storeResponse.json();
        setStore(storeData);
        
        const formsResponse = await fetchWithAuth(`/api/stores/${storeId}/forms`, {
          credentials: 'include',
        });
        if (formsResponse.ok) {
          const formsData = await formsResponse.json();
          setForms(formsData);
        }

        const surveysResponse = await fetchWithAuth(`/api/stores/${storeId}/surveys`, {
          credentials: 'include',
        });
        if (surveysResponse.ok) {
          const surveysData = await surveysResponse.json();
          setSurveyForms(surveysData);
        }

        const surveyResponsesResponse = await fetch(`/api/stores/${storeId}/surveys/responses`, {
          credentials: 'include',
        });
        if (surveyResponsesResponse.ok) {
          const surveyResponsesData = await surveyResponsesResponse.json();
          setSurveyResponses(surveyResponsesData);
        }

        const reservationsResponse = await fetchWithAuth(`/api/stores/${storeId}/reservations`, {
          credentials: 'include',
        });
        if (reservationsResponse.ok) {
          const reservationsData = await reservationsResponse.json();
          setRecentReservations(reservationsData.slice(0, 10));
        }
        
      } catch (err) {
        console.error('Data fetch error:', err);
        setError('データの取得に失敗しました');
      } finally {
        setLoading(false);
      }
    };

    if (storeId) {
      fetchData();
    }
  }, [storeId]);

  useEffect(() => {
    const status = searchParams.get('google_calendar');
    const message = searchParams.get('message');
    if (!status || !storeId) return;
    if (status === 'connected') {
      toast({ title: '連携完了', description: '店舗のGoogleカレンダーと連携しました' });
    } else if (status === 'error') {
      const descriptions: Record<string, string> = {
        config: 'Google OAuthの設定がありません。管理者設定を確認してください。',
        unauthorized: 'ログインしてください。',
        forbidden: 'この店舗へのアクセス権限がありません。',
        no_code: '認証がキャンセルされました。',
        no_refresh_token: 'リフレッシュトークンを取得できませんでした。再度お試しください。',
        exchange: 'トークン取得に失敗しました。',
        encryption: 'トークンの保存に失敗しました。',
        save: '店舗の更新に失敗しました。',
        invalid_state: '無効なリクエストです。',
        local: 'ローカル環境では利用できません。',
        server: 'サーバーエラーが発生しました。',
      };
      toast({
        title: 'Googleカレンダー連携エラー',
        description: (message && descriptions[message]) || '連携に失敗しました。',
        variant: 'destructive',
      });
    }
    router.replace(`/tenant/${tenantSlug}/admin/${storeId}`, { scroll: false });
  }, [searchParams, storeId, router, toast]);

  const handleCreateForm = async () => {
    if (!newFormData.form_name.trim()) {
      toast({
        title: 'エラー',
        description: 'フォーム名を入力してください',
        variant: 'destructive',
      });
      return;
    }

    setSubmitting(true);

    try {
      const selectedTemplate = FORM_TEMPLATES[newFormData.template as keyof typeof FORM_TEMPLATES];
      
      const response = await fetchWithAuth(`/api/stores/${storeId}/forms`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({
          form_name: newFormData.form_name.trim(),
          form_type: newFormData.form_type,
          liff_id: newFormData.form_type === 'line' ? (newFormData.liff_id.trim() || undefined) : undefined,
          template: selectedTemplate
        }),
      });

      if (response.ok) {
        const newForm = await response.json();
        setForms([...forms, newForm]);
        setNewFormData({ form_name: '', form_type: 'line', liff_id: '', template: 'basic' });
        setShowCreateForm(false);
        const formName = newForm.config?.basic_info?.form_name || newFormData.form_name.trim();
        toast({
          title: '成功',
          description: `フォーム「${formName}」を作成しました`,
        });
      } else {
        const error = await response.json();
        toast({
          title: 'エラー',
          description: error.error || 'フォーム作成に失敗しました',
          variant: 'destructive',
        });
      }
    } catch (error) {
      console.error('Form creation error:', error);
      toast({
        title: 'エラー',
        description: 'フォーム作成に失敗しました',
        variant: 'destructive',
      });
    } finally {
      setSubmitting(false);
    }
  };

  const handleCreateSurveyForm = async () => {
    if (!newSurveyData.form_name.trim()) {
      toast({
        title: 'エラー',
        description: 'フォーム名を入力してください',
        variant: 'destructive',
      });
      return;
    }

    setSubmitting(true);
    try {
      const selectedTemplate = SURVEY_TEMPLATES[newSurveyData.template as keyof typeof SURVEY_TEMPLATES];
      const response = await fetchWithAuth(`/api/stores/${storeId}/surveys`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({
          form_name: newSurveyData.form_name.trim(),
          liff_id: newSurveyData.liff_id.trim(),
          template_config: selectedTemplate.config
        }),
      });

      if (response.ok) {
        const newForm = await response.json();
        setSurveyForms([...surveyForms, newForm]);
        setNewSurveyData({ form_name: '', liff_id: '', template: 'counseling' });
        setShowCreateSurveyForm(false);
        toast({
          title: '成功',
          description: `アンケートフォーム「${newForm.config.basic_info.title}」を作成しました`,
        });
      } else {
        const error = await response.json();
        toast({
          title: 'エラー',
          description: error.error || 'アンケート作成に失敗しました',
          variant: 'destructive',
        });
      }
    } catch (error) {
      console.error('Survey creation error:', error);
      toast({
        title: 'エラー',
        description: 'アンケート作成に失敗しました',
        variant: 'destructive',
      });
    } finally {
      setSubmitting(false);
    }
  };

  const handleDeleteSurveyForm = async (formId: string) => {
    if (!confirm('本当にこのアンケートフォームを削除しますか？\nこの操作は取り消せません。')) {
      return;
    }

    try {
      const response = await fetchWithAuth(`/api/surveys/${formId}`, {
        method: 'DELETE',
        credentials: 'include',
      });

      if (response.ok) {
        setSurveyForms(surveyForms.filter(f => f.id !== formId));
        toast({
          title: '成功',
          description: 'アンケートフォームを削除しました',
        });
      } else {
        const error = await response.json();
        toast({
          title: 'エラー',
          description: error.error || '削除に失敗しました',
          variant: 'destructive',
        });
      }
    } catch (error) {
      console.error('Delete error:', error);
      toast({
        title: 'エラー',
        description: '削除に失敗しました',
        variant: 'destructive',
      });
    }
  };

  const handleEditForm = (form: EditableForm) => {
    setEditingForm(form);
    setShowEditModal(true);
  };

  const openDuplicateDialog = (formId: string) => {
    setDuplicateTargetFormId(formId);
    setShowDuplicateDialog(true);
  };

  const handleDuplicateWithType = async (targetFormType: 'line' | 'web') => {
    const formId = duplicateTargetFormId;
    setShowDuplicateDialog(false);
    if (!formId) return;

    setDuplicatingFormId(formId);
    try {
      const response = await fetchWithAuth(`/api/forms/${formId}/duplicate`, {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ target_form_type: targetFormType }),
      });

      if (response.ok) {
        const newForm = await response.json();
        setForms(prev => [newForm, ...prev]);
        toast({
          title: '成功',
          description: `${targetFormType === 'web' ? 'Web予約' : 'LINE'}フォームとして複製しました`,
        });
        handleEditForm(newForm);
      } else {
        const error = await response.json();
        toast({
          title: 'エラー',
          description: error.error || 'フォームの複製に失敗しました',
          variant: 'destructive',
        });
      }
    } catch (error) {
      console.error('Form duplicate error:', error);
      toast({
        title: 'エラー',
        description: 'フォームの複製に失敗しました',
        variant: 'destructive',
      });
    } finally {
      setDuplicatingFormId(null);
    }
  };

  const handleDuplicateSurveyForm = async (formId: string) => {
    setDuplicatingFormId(formId);
    try {
      const response = await fetchWithAuth(`/api/surveys/${formId}/duplicate`, {
        method: 'POST',
        credentials: 'include',
      });

      if (response.ok) {
        const newForm = await response.json();
        setSurveyForms(prev => [newForm, ...prev]);
        toast({
          title: '成功',
          description: 'アンケートフォームを複製しました',
        });
        handleEditForm(newForm);
      } else {
        const error = await response.json();
        toast({
          title: 'エラー',
          description: error.error || 'アンケートフォームの複製に失敗しました',
          variant: 'destructive',
        });
      }
    } catch (error) {
      console.error('Survey duplicate error:', error);
      toast({
        title: 'エラー',
        description: 'アンケートフォームの複製に失敗しました',
        variant: 'destructive',
      });
    } finally {
      setDuplicatingFormId(null);
    }
  };

  const handleCreateLotteryForm = async () => {
    if (!newLotteryData.form_name.trim()) {
      toast({ title: 'エラー', description: 'フォーム名を入力してください', variant: 'destructive' });
      return;
    }
    setSubmitting(true);
    try {
      const response = await fetch(`/api/stores/${storeId}/lotteries`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({
          form_name: newLotteryData.form_name.trim(),
          liff_id: newLotteryData.liff_id.trim(),
          lottery_type: newLotteryData.lottery_type,
        }),
      });
      const data = await response.json().catch(() => ({}));
      if (response.ok) {
        setNewLotteryData({ form_name: '', liff_id: '', lottery_type: 'instant' });
        setShowCreateLotteryForm(false);
        setLotteryRefreshKey((k) => k + 1);
        toast({ title: '成功', description: `抽選フォーム「${data.config?.basic_info?.title || ''}」を作成しました。賞品と確率を設定して公開してください` });
        handleEditForm({ ...data, stats: { entries: 0, wins: 0, redeemed: 0, prize_counts: {} } });
      } else {
        toast({ title: 'エラー', description: data.error || '抽選フォームの作成に失敗しました', variant: 'destructive' });
      }
    } catch (error) {
      console.error('Lottery creation error:', error);
      toast({ title: 'エラー', description: '抽選フォームの作成に失敗しました', variant: 'destructive' });
    } finally {
      setSubmitting(false);
    }
  };

  const handleDeleteLotteryForm = async (formId: string) => {
    if (!confirm('本当にこの抽選フォームを削除しますか？\n抽選履歴もすべて削除され、この操作は取り消せません。')) return;
    try {
      const response = await fetch(`/api/lotteries/${formId}`, { method: 'DELETE', credentials: 'include' });
      const data = await response.json().catch(() => ({}));
      if (response.ok) {
        setLotteryForms((prev) => prev.filter((f) => f.id !== formId));
        toast({ title: '成功', description: '抽選フォームを削除しました' });
      } else {
        toast({ title: 'エラー', description: data.error || '削除に失敗しました', variant: 'destructive' });
      }
    } catch (error) {
      console.error('Lottery delete error:', error);
      toast({ title: 'エラー', description: '削除に失敗しました', variant: 'destructive' });
    }
  };

  const handleDuplicateLotteryForm = async (formId: string) => {
    setDuplicatingFormId(formId);
    try {
      const response = await fetch(`/api/lotteries/${formId}/duplicate`, { method: 'POST', credentials: 'include' });
      const data = await response.json().catch(() => ({}));
      if (response.ok) {
        setLotteryRefreshKey((k) => k + 1);
        toast({ title: '成功', description: '抽選フォームを複製しました' });
        handleEditForm({ ...data, stats: { entries: 0, wins: 0, redeemed: 0, prize_counts: {} } });
      } else {
        toast({ title: 'エラー', description: data.error || '抽選フォームの複製に失敗しました', variant: 'destructive' });
      }
    } catch (error) {
      console.error('Lottery duplicate error:', error);
      toast({ title: 'エラー', description: '抽選フォームの複製に失敗しました', variant: 'destructive' });
    } finally {
      setDuplicatingFormId(null);
    }
  };

  const handleEditStore = () => {
    if (store) {
      setEditingStore({ ...store });
      setShowStoreEditModal(true);
    }
  };

  const handleSaveStore = async () => {
    if (!editingStore) return;
    
    try {
      const response = await fetchWithAuth(`/api/stores/${storeId}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify(editingStore),
      });

      if (response.ok) {
        const updatedStore = await response.json();
        setStore(updatedStore);
        setShowStoreEditModal(false);
        setEditingStore(null);
        toast({
          title: '成功',
          description: '店舗情報を更新しました',
        });
      } else {
        const error = await response.json();
        toast({
          title: 'エラー',
          description: error.error || '更新に失敗しました',
          variant: 'destructive',
        });
      }
    } catch (error) {
      console.error('Store update error:', error);
      toast({
        title: 'エラー',
        description: '店舗情報の更新に失敗しました',
        variant: 'destructive',
      });
    }
  };

  const handleCreateCalendar = async () => {
    if (!store) return;
    setCreatingCalendar(true);
    try {
      const response = await fetchWithAuth(`/api/stores/${storeId}/calendar`, {
        method: 'POST',
        credentials: 'include',
      });
      const data = await response.json().catch(() => ({}));
      if (response.ok && data.google_calendar_id) {
        setStore({ ...store, google_calendar_id: data.google_calendar_id });
        toast({
          title: '成功',
          description: 'Googleカレンダーを作成し、店舗に紐づけました',
        });
      } else {
        toast({
          title: 'エラー',
          description: data.error || 'カレンダーの作成に失敗しました',
          variant: 'destructive',
        });
      }
    } catch (error) {
      console.error('Create calendar error:', error);
      toast({
        title: 'エラー',
        description: 'カレンダーの作成に失敗しました',
        variant: 'destructive',
      });
    } finally {
      setCreatingCalendar(false);
    }
  };

  const handleDisconnectCalendar = async () => {
    if (!storeId || !store) return;
    setDisconnectingCalendar(true);
    try {
      const response = await fetch(`/api/stores/${storeId}/calendar/disconnect`, {
        method: 'POST',
        credentials: 'include',
      });
      if (response.ok) {
        setStore({
          ...store,
          google_calendar_id: '',
          google_calendar_source: 'system',
        });
        toast({ title: '連携を解除しました' });
      } else {
        const data = await response.json().catch(() => ({}));
        toast({
          title: 'エラー',
          description: data.error || '連携の解除に失敗しました',
          variant: 'destructive',
        });
      }
    } catch (error) {
      console.error('Disconnect calendar error:', error);
      toast({
        title: 'エラー',
        description: '連携の解除に失敗しました',
        variant: 'destructive',
      });
    } finally {
      setDisconnectingCalendar(false);
    }
  };

  const openCalendarPicker = async () => {
    if (!storeId) return;
    setCalendarPickerOpen(true);
    setLoadingCalendarList(true);
    setCalendarList([]);
    try {
      const response = await fetch(`/api/stores/${storeId}/calendar/list`, {
        credentials: 'include',
      });
      const data = await response.json().catch(() => ({}));
      if (response.ok) {
        setCalendarList(data.calendars || []);
        setSelectedCalendarId(data.current_calendar_id || '');
      } else {
        toast({
          title: 'エラー',
          description: data.error || 'カレンダー一覧の取得に失敗しました',
          variant: 'destructive',
        });
        setCalendarPickerOpen(false);
      }
    } catch (error) {
      console.error('Fetch calendar list error:', error);
      toast({
        title: 'エラー',
        description: 'カレンダー一覧の取得に失敗しました',
        variant: 'destructive',
      });
      setCalendarPickerOpen(false);
    } finally {
      setLoadingCalendarList(false);
    }
  };

  const handleSaveCalendarSelection = async () => {
    if (!storeId || !store || !selectedCalendarId) return;
    if (selectedCalendarId === store.google_calendar_id) {
      setCalendarPickerOpen(false);
      return;
    }
    setSavingCalendarId(true);
    try {
      const response = await fetchWithAuth(`/api/stores/${storeId}/calendar`, {
        method: 'PUT',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ google_calendar_id: selectedCalendarId }),
      });
      const data = await response.json().catch(() => ({}));
      if (response.ok) {
        setStore({ ...store, google_calendar_id: data.google_calendar_id });
        toast({ title: 'カレンダーを変更しました' });
        setCalendarPickerOpen(false);
      } else {
        toast({
          title: 'エラー',
          description: data.error || 'カレンダーの変更に失敗しました',
          variant: 'destructive',
        });
      }
    } catch (error) {
      console.error('Save calendar selection error:', error);
      toast({
        title: 'エラー',
        description: 'カレンダーの変更に失敗しました',
        variant: 'destructive',
      });
    } finally {
      setSavingCalendarId(false);
    }
  };

  const handleDeleteForm = (formId: string) => {
    setDeletingFormId(formId);
    setShowDeleteConfirm(true);
  };

  const confirmDeleteForm = async () => {
    if (!deletingFormId) return;

    try {
      const response = await fetchWithAuth(`/api/forms/${deletingFormId}`, {
        method: 'DELETE',
        credentials: 'include',
      });

      if (response.ok) {
        setForms(forms.filter(form => form.id !== deletingFormId));
        setShowDeleteConfirm(false);
        setDeletingFormId(null);
        toast({
          title: '成功',
          description: 'フォームを削除しました',
        });
      } else {
        const error = await response.json();
        toast({
          title: 'エラー',
          description: error.error || '削除に失敗しました',
          variant: 'destructive',
        });
      }
    } catch (error) {
      console.error('Form deletion error:', error);
      toast({
        title: 'エラー',
        description: 'フォームの削除に失敗しました',
        variant: 'destructive',
      });
    }
  };

  const cancelDeleteForm = () => {
    setShowDeleteConfirm(false);
    setDeletingFormId(null);
  };

  const handleDeleteStore = async () => {
    try {
      const response = await fetchWithAuth(`/api/stores/${storeId}`, {
        method: 'DELETE',
        credentials: 'include',
      });

      if (response.ok) {
        toast({
          title: '成功',
          description: '店舗を削除しました',
        });
        router.push(`/tenant/${tenantSlug}/admin`);
      } else {
        const error = await response.json();
        toast({
          title: 'エラー',
          description: error.error || '削除に失敗しました',
          variant: 'destructive',
        });
      }
    } catch (error) {
      console.error('Store deletion error:', error);
      toast({
        title: 'エラー',
        description: '店舗の削除に失敗しました',
        variant: 'destructive',
      });
    }
  };

  const copyToClipboard = (text: string) => {
    navigator.clipboard.writeText(text);
    toast({
      title: 'コピーしました',
      description: 'URLをクリップボードにコピーしました',
    });
  };

  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-background">
        <div className="text-center">
          <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-primary mx-auto"></div>
          <p className="mt-4 text-muted-foreground">読み込み中...</p>
        </div>
      </div>
    );
  }

  if (error || !store) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-background p-4">
        <Card className="w-full max-w-md border-border">
          <CardContent className="pt-6">
            <div className="text-center text-destructive">
              {error || '店舗が見つかりません'}
            </div>
            <div className="mt-4 text-center">
              <Button onClick={() => router.back()} variant="outline">
                <ArrowLeft className="mr-2 h-4 w-4" />
                戻る
              </Button>
            </div>
          </CardContent>
        </Card>
      </div>
    );
  }

  return (
    <div className="admin-page min-h-screen bg-background">
      {/* ── ナビゲーションバー ── */}
      <header className="sticky top-0 z-40 border-b border-border bg-background/80 backdrop-blur-sm">
        <div className="max-w-7xl mx-auto px-4 lg:px-8 h-14 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <Button
              variant="ghost"
              size="sm"
              onClick={() => router.push(`/tenant/${tenantSlug}/admin`)}
              className="text-muted-foreground hover:text-foreground h-8 px-2 shrink-0"
            >
              <ArrowLeft className="h-4 w-4 mr-1" />
              <span className="hidden sm:inline text-xs">店舗一覧</span>
            </Button>
            <div className="h-4 w-px bg-border" />
            <div className="flex items-center gap-2 min-w-0">
              <div className="w-6 h-6 rounded-md bg-primary/10 border border-primary/20 flex items-center justify-center shrink-0">
                <StoreIcon className="w-3.5 h-3.5 text-primary" />
              </div>
              <span className="font-semibold text-foreground text-sm truncate">{store.name}</span>
              <Badge className="bg-violet-600 hover:bg-violet-600 text-white border-0 text-xs px-1.5 py-0 shrink-0 cursor-default">
                サービス管理者
              </Badge>
            </div>
          </div>
          <div className="flex items-center gap-1 shrink-0">
            <Button
              variant="ghost"
              size="sm"
              onClick={() => router.push(`/tenant/${tenantSlug}/admin/help?storeId=${storeId}`)}
              className="text-muted-foreground hover:text-foreground text-xs h-8"
              title="セットアップガイド"
            >
              <HelpCircle className="h-3.5 w-3.5" />
            </Button>
            <Button
              variant="ghost"
              size="sm"
              onClick={() => router.push(`/tenant/${tenantSlug}/admin/${storeId}/reservations`)}
              className="text-muted-foreground hover:text-foreground text-xs h-8"
            >
              <Calendar className="h-3.5 w-3.5 mr-1" />
              <span className="hidden sm:inline">予約一覧</span>
            </Button>
            <Button
              variant="ghost"
              size="sm"
              onClick={() => router.push(`/tenant/${tenantSlug}/admin/${storeId}/mail-integration`)}
              className="text-muted-foreground hover:text-foreground text-xs h-8"
            >
              <Mail className="h-3.5 w-3.5 mr-1" />
              <span className="hidden sm:inline">メール連携</span>
            </Button>
            <Button
              variant="ghost"
              size="sm"
              onClick={() => router.push(`/${storeId}/admin`)}
              className="text-muted-foreground hover:text-green-600 text-xs h-8"
            >
              <StoreIcon className="h-3.5 w-3.5 mr-1" />
              <span className="hidden sm:inline">店舗管理者</span>
            </Button>
          </div>
        </div>
      </header>

      <div className="max-w-7xl mx-auto px-4 lg:px-8 py-6 space-y-6">
        {/* ── 店舗ヘッダーカード ── */}
        <Card className="border-border bg-card">
          <CardContent className="p-5">
            <div className="flex flex-col sm:flex-row sm:items-start gap-4">
              <div className="flex-1 min-w-0">
                <div className="flex items-center gap-2 flex-wrap">
                  <h1 className="text-xl font-bold text-foreground">{store.name}</h1>
                  {store.google_calendar_id && (
                    <Badge className="bg-green-500/20 text-green-700 border border-green-500/30 text-xs">
                      カレンダー連携中
                    </Badge>
                  )}
                </div>
                <p className="text-xs text-muted-foreground font-mono mt-1">ID: {store.id}</p>
              </div>
              <div className="flex flex-wrap gap-2 items-center">
                {store.google_calendar_id ? (
                  <>
                    <Button variant="outline" size="sm"
                      onClick={() => window.open(`https://calendar.google.com/calendar/u/0/r?cid=${encodeURIComponent(store.google_calendar_id ?? '')}`, '_blank')}
                      className="border-border h-8 text-xs"
                    >
                      <ExternalLink className="mr-1 h-3.5 w-3.5" />
                      カレンダーを開く
                    </Button>
                    {store.google_calendar_source === 'store_oauth' ? (
                      <>
                        <Button variant="outline" size="sm"
                          onClick={openCalendarPicker}
                          className="border-border h-8 text-xs"
                        >
                          <Calendar className="mr-1 h-3.5 w-3.5" />
                          カレンダーを変更
                        </Button>
                        <Button variant="outline" size="sm" disabled={disconnectingCalendar}
                          onClick={() => setDisconnectConfirmOpen(true)}
                          className="border-border h-8 text-xs"
                        >
                          {disconnectingCalendar ? '解除中...' : '連携を解除'}
                        </Button>
                      </>
                    ) : (
                      <div className="flex items-center gap-1">
                        <Button variant="outline" size="sm"
                          onClick={() => { window.location.href = `/api/integrations/google-calendar/connect?store_id=${storeId}`; }}
                          className="border-border h-8 text-xs"
                        >
                          <Calendar className="mr-1 h-3.5 w-3.5" />
                          Googleカレンダー連携
                        </Button>
                        <Button variant="ghost" size="sm" className="h-8 w-8 p-0"
                          onClick={() => copyToClipboard(`${getBaseUrl()}/api/integrations/google-calendar/connect?store_id=${storeId}`)}
                          title="連携用URLをコピー"
                        >
                          <Copy className="h-3.5 w-3.5" />
                        </Button>
                        <InfoTooltip text="店舗オーナーのGoogleアカウントでOAuth認証を行い、そのカレンダーに予約を自動登録します。コピーボタンで連携URLを取得し、店舗オーナーに共有してください。" />
                      </div>
                    )}
                  </>
                ) : (
                  <>
                    <div className="flex items-center gap-1">
                      <Button variant="outline" size="sm" disabled={creatingCalendar}
                        onClick={handleCreateCalendar}
                        className="border-border h-8 text-xs"
                      >
                        <Calendar className="mr-1 h-3.5 w-3.5" />
                        {creatingCalendar ? '作成中...' : 'カレンダーを作成'}
                      </Button>
                      <InfoTooltip text="サービスアカウント経由でGoogleカレンダーを新規作成します。作成したカレンダーに予約が自動登録されます。店舗オーナーのGoogleアカウントとは連携しません。" />
                    </div>
                    <div className="flex items-center gap-1">
                      <Button variant="outline" size="sm"
                        onClick={() => { window.location.href = `/api/integrations/google-calendar/connect?store_id=${storeId}`; }}
                        className="border-border h-8 text-xs"
                      >
                        <Calendar className="mr-1 h-3.5 w-3.5" />
                        Googleカレンダーと連携
                      </Button>
                      <Button variant="ghost" size="sm" className="h-8 w-8 p-0"
                        onClick={() => copyToClipboard(`${getBaseUrl()}/api/integrations/google-calendar/connect?store_id=${storeId}`)}
                        title="連携用URLをコピー"
                      >
                        <Copy className="h-3.5 w-3.5" />
                      </Button>
                      <InfoTooltip text="店舗オーナーのGoogleアカウントでOAuth認証を行い、そのカレンダーに予約を自動登録します。コピーボタンで連携URLを取得し、店舗オーナーに共有してください。" />
                    </div>
                  </>
                )}
              </div>
            </div>
          </CardContent>
        </Card>

        {/* ── タブナビゲーション ── */}
        <Tabs defaultValue="overview" className="space-y-6">
          <TabsList className="h-auto lg:h-10 bg-card border border-border p-1 w-full lg:w-auto grid grid-cols-4 sm:grid-cols-6 lg:inline-flex">
            <TabsTrigger value="overview" className="text-xs data-[state=active]:bg-primary data-[state=active]:text-primary-foreground data-[state=active]:shadow-none">概要</TabsTrigger>
            <TabsTrigger value="calendar" className="text-xs data-[state=active]:bg-primary data-[state=active]:text-primary-foreground data-[state=active]:shadow-none">カレンダー</TabsTrigger>
            <TabsTrigger value="forms" className="text-xs data-[state=active]:bg-primary data-[state=active]:text-primary-foreground data-[state=active]:shadow-none">予約フォーム{hearingCounts.reservation + hearingCounts.change > 0 && <span className="ml-1.5 rounded-full bg-red-600 px-1.5 py-0.5 text-[11px] font-semibold leading-none text-white" data-slot="hearing-tab-count" title="ヒアリングシート（未反映・未対応）">{hearingCounts.reservation + hearingCounts.change}</span>}</TabsTrigger>
            <TabsTrigger value="surveys" className="text-xs data-[state=active]:bg-primary data-[state=active]:text-primary-foreground data-[state=active]:shadow-none">アンケート{hearingCounts.survey > 0 && <span className="ml-1.5 rounded-full bg-red-600 px-1.5 py-0.5 text-[11px] font-semibold leading-none text-white" data-slot="hearing-survey-tab-count" title="ヒアリングシート（未反映）">{hearingCounts.survey}</span>}</TabsTrigger>
            <TabsTrigger value="lotteries" className="text-xs data-[state=active]:bg-primary data-[state=active]:text-primary-foreground data-[state=active]:shadow-none">抽選フォーム{hearingCounts.lottery > 0 && <span className="ml-1.5 rounded-full bg-red-600 px-1.5 py-0.5 text-[11px] font-semibold leading-none text-white" data-slot="hearing-lottery-tab-count" title="ヒアリングシート（未反映）">{hearingCounts.lottery}</span>}</TabsTrigger>
            <TabsTrigger value="walls" className="text-xs data-[state=active]:bg-primary data-[state=active]:text-primary-foreground data-[state=active]:shadow-none">寄せ書き{hearingCounts.wall > 0 && <span className="ml-1.5 rounded-full bg-red-600 px-1.5 py-0.5 text-[11px] font-semibold leading-none text-white" data-slot="hearing-wall-tab-count" title="ヒアリングシート（未反映）">{hearingCounts.wall}</span>}</TabsTrigger>
            <TabsTrigger value="line_messages" className="text-xs data-[state=active]:bg-primary data-[state=active]:text-primary-foreground data-[state=active]:shadow-none">LINE メッセージ</TabsTrigger>
            <TabsTrigger value="broadcasts" className="text-xs data-[state=active]:bg-primary data-[state=active]:text-primary-foreground data-[state=active]:shadow-none">配信</TabsTrigger>
            <TabsTrigger value="richmenu" className="text-xs data-[state=active]:bg-primary data-[state=active]:text-primary-foreground data-[state=active]:shadow-none">リッチメニュー{hearingCounts.richmenu > 0 && <span className="ml-1.5 rounded-full bg-red-600 px-1.5 py-0.5 text-[11px] font-semibold leading-none text-white" data-slot="hearing-richmenu-tab-count" title="ヒアリングシート（未反映）">{hearingCounts.richmenu}</span>}</TabsTrigger>
            <TabsTrigger value="chat" className="text-xs data-[state=active]:bg-primary data-[state=active]:text-primary-foreground data-[state=active]:shadow-none">トーク</TabsTrigger>
            <TabsTrigger value="settings" className="text-xs data-[state=active]:bg-primary data-[state=active]:text-primary-foreground data-[state=active]:shadow-none">設定</TabsTrigger>
          </TabsList>

          {/* 概要タブ */}
          <TabsContent value="overview" className="space-y-6">
            {/* LINE Messaging API Webhook URL */}
            <div className="rounded-lg border bg-card p-4 space-y-2">
              <div className="flex items-center gap-2">
                <MessageCircle className="h-4 w-4 text-muted-foreground shrink-0" />
                <span className="text-sm font-medium">LINE Webhook URL</span>
                {!store?.line_channel_access_token && (
                  <span className="text-xs text-yellow-700 bg-yellow-50 border border-yellow-200 rounded px-2 py-0.5 flex items-center gap-1">
                    <AlertTriangle className="h-3 w-3" /> トークン未設定
                  </span>
                )}
              </div>
              <div className="flex items-center gap-2">
                <code className="text-xs bg-muted px-2 py-1 rounded flex-1 min-w-0 truncate">
                  {getBaseUrl()}/api/webhooks/line?storeId={storeId}
                </code>
                <Button
                  size="sm"
                  variant="outline"
                  className="h-7 w-7 p-0 shrink-0"
                  onClick={() => {
                    const webhookUrl = `${getBaseUrl()}/api/webhooks/line?storeId=${storeId}`;
                    copyToClipboard(webhookUrl);
                  }}
                  aria-label="Webhook URLをコピー"
                >
                  <Copy className="h-3.5 w-3.5" />
                </Button>
              </div>
            </div>

            {/* フォームURL一覧 + 基本情報 横並び */}
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
              <Card className="flex flex-col">
                <CardHeader className="pb-3">
                  <CardTitle className="text-base">フォームURL一覧</CardTitle>
                  <CardDescription>顧客向けの公開URL</CardDescription>
                </CardHeader>
                <CardContent className="flex-1">
                  {forms.length === 0 && surveyForms.length === 0 ? (
                    <p className="text-center text-muted-foreground py-6 text-sm">
                      まだフォームが作成されていません
                    </p>
                  ) : (
                    <div className="space-y-1">
                      {forms.length > 0 && (
                        <>
                          <p className="text-xs font-medium text-muted-foreground px-1 pb-0.5">予約フォーム</p>
                          {forms.map((form) => {
                            const deployInfo = (form as any).static_deploy;
                            let formUrl = deployInfo?.deploy_url || deployInfo?.storage_url || `/preview/${storeId}/forms/${form.id}`;
                            if (formUrl.startsWith('/') && !formUrl.startsWith('//')) {
                              formUrl = `${getBaseUrl()}${formUrl}`;
                            }
                            return (
                              <div key={form.id} className="flex items-center gap-2 px-2 py-1.5 rounded-md hover:bg-muted/50 group">
                                <FileText className="h-3.5 w-3.5 text-muted-foreground shrink-0" />
                                <span className="text-sm font-medium truncate flex-1 min-w-0">
                                  {getReservationFormName(form)}
                                </span>
                                <Badge variant={form.status === 'active' ? 'default' : 'secondary'} className="text-xs shrink-0">
                                  {form.status === 'active' ? '公開中' : '非公開'}
                                </Badge>
                                <Button size="sm" variant="ghost" className="h-6 w-6 p-0 shrink-0 opacity-50 group-hover:opacity-100" onClick={() => window.open(formUrl, '_blank')}>
                                  <ExternalLink className="h-3 w-3" />
                                </Button>
                                <Button size="sm" variant="ghost" className="h-6 w-6 p-0 shrink-0 opacity-50 group-hover:opacity-100" onClick={() => copyToClipboard(formUrl)}>
                                  <Copy className="h-3 w-3" />
                                </Button>
                              </div>
                            );
                          })}
                        </>
                      )}
                      {surveyForms.length > 0 && (
                        <>
                          <p className="text-xs font-medium text-muted-foreground px-1 pt-2 pb-0.5">アンケートフォーム</p>
                          {surveyForms.map((form) => {
                            const deployInfo = form.static_deploy;
                            let formUrl = deployInfo?.deploy_url || deployInfo?.storage_url || `/preview/${storeId}/surveys/${form.id}`;
                            if (formUrl.startsWith('/') && !formUrl.startsWith('//')) {
                              formUrl = `${getBaseUrl()}${formUrl}`;
                            }
                            return (
                              <div key={form.id} className="flex items-center gap-2 px-2 py-1.5 rounded-md hover:bg-muted/50 group">
                                <ClipboardList className="h-3.5 w-3.5 text-muted-foreground shrink-0" />
                                <span className="text-sm font-medium truncate flex-1 min-w-0">
                                  {form.config.basic_info.title}
                                </span>
                                <Badge variant={form.status === 'active' ? 'default' : 'secondary'} className="text-xs shrink-0">
                                  {form.status === 'active' ? '公開中' : '非公開'}
                                </Badge>
                                <Button size="sm" variant="ghost" className="h-6 w-6 p-0 shrink-0 opacity-50 group-hover:opacity-100" onClick={() => window.open(formUrl, '_blank')}>
                                  <ExternalLink className="h-3 w-3" />
                                </Button>
                                <Button size="sm" variant="ghost" className="h-6 w-6 p-0 shrink-0 opacity-50 group-hover:opacity-100" onClick={() => copyToClipboard(formUrl)}>
                                  <Copy className="h-3 w-3" />
                                </Button>
                              </div>
                            );
                          })}
                        </>
                      )}
                    </div>
                  )}
                </CardContent>
              </Card>

              {/* 店舗基本情報 */}
              <Card className="flex flex-col">
                <CardHeader className="pb-3">
                  <div className="flex items-center justify-between">
                    <CardTitle className="text-base">基本情報</CardTitle>
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={handleEditStore}
                      className="text-muted-foreground hover:text-foreground h-7 w-7 p-0"
                      aria-label="店舗情報編集"
                    >
                      <Edit className="h-3.5 w-3.5" />
                    </Button>
                  </div>
                </CardHeader>
                <CardContent className="flex-1">
                  <div className="grid grid-cols-2 gap-x-4 gap-y-3">
                    <div>
                      <Label className="text-xs text-muted-foreground">店舗名</Label>
                      <p className="text-sm font-medium mt-0.5">{store.name}</p>
                    </div>
                    <div>
                      <Label className="text-xs text-muted-foreground">オーナー名</Label>
                      <p className="text-sm font-medium mt-0.5">{store.owner_name}</p>
                    </div>
                    <div className="col-span-2">
                      <Label className="text-xs text-muted-foreground">メールアドレス</Label>
                      <p className="text-sm font-medium mt-0.5 break-all">{store.owner_email}</p>
                    </div>
                    <div>
                      <Label className="text-xs text-muted-foreground">電話番号</Label>
                      <p className="text-sm font-medium mt-0.5">{store.phone || '未設定'}</p>
                    </div>
                    <div>
                      <Label className="text-xs text-muted-foreground">ウェブサイト</Label>
                      <p className="text-sm font-medium mt-0.5 truncate">{store.website_url || '未設定'}</p>
                    </div>
                    <div className="col-span-2">
                      <Label className="text-xs text-muted-foreground">住所</Label>
                      <p className="text-sm font-medium mt-0.5">
                        {store.postal_code ? `〒${store.postal_code} ` : ''}{store.address || '未設定'}
                      </p>
                    </div>
                    {store.description && (
                      <div className="col-span-2">
                        <Label className="text-xs text-muted-foreground">説明</Label>
                        <p className="text-sm font-medium mt-0.5">{store.description}</p>
                      </div>
                    )}
                  </div>
                </CardContent>
              </Card>
            </div>

            {/* 最近の予約 */}
            <Card>
              <CardHeader>
                <div className="flex items-center justify-between">
                  <CardTitle>最近の予約</CardTitle>
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => router.push(`/tenant/${tenantSlug}/admin/${storeId}/reservations`)}
                  >
                    すべて見る
                  </Button>
        </div>
              </CardHeader>
              <CardContent>
                {loadingReservations ? (
                  <p className="text-center text-muted-foreground py-8 text-sm">読み込み中...</p>
                ) : recentReservations.length === 0 ? (
                  <p className="text-center text-muted-foreground py-8 text-sm">まだ予約がありません</p>
                ) : (
                  <div className="divide-y divide-border -mx-6">
                    {recentReservations.map((reservation) => {
                      const selectedMenus = reservation.selected_menus || [];
                      const menuInfo = selectedMenus.length > 0 ? selectedMenus[0] : null;
                      const menuName = menuInfo?.menu_name || reservation.menu_name || '未選択';
                      const submenuName = menuInfo?.submenu_name || reservation.submenu_name;
                      const fullMenuName = submenuName ? `${menuName} > ${submenuName}` : menuName;
                      const statusMap: Record<string, { label: string; className: string }> = {
                        confirmed: { label: '確認済み', className: 'bg-blue-50 text-blue-700 border-blue-200' },
                        pending:   { label: '保留中',   className: 'bg-amber-50 text-amber-700 border-amber-200' },
                        cancelled: { label: 'キャンセル', className: 'bg-red-50 text-red-600 border-red-200' },
                        completed: { label: '完了',     className: 'bg-green-50 text-green-700 border-green-200' },
                      };
                      const status = statusMap[reservation.status] ?? statusMap.pending;

                      return (
                        <div
                          key={reservation.id}
                          className="flex items-center gap-3 px-6 py-3 cursor-pointer hover:bg-muted/40 transition-colors"
                          onClick={() => {
                            setSelectedReservation(reservation);
                            setShowReservationDetail(true);
                          }}
                        >
                          {/* 日時ブロック */}
                          <div className="shrink-0 w-16 text-center">
                            <p className="text-xs font-semibold text-foreground leading-tight">
                              {new Date(reservation.reservation_date).toLocaleDateString('ja-JP', { month: 'numeric', day: 'numeric' })}
                            </p>
                            <p className="text-xs text-muted-foreground">{isStayReservation(reservation) ? `〜${formatShortDateJa(stayCheckoutDate(reservation) || '')}` : reservation.reservation_time}</p>
                          </div>
                          {/* 縦線 */}
                          <div className="w-px h-8 bg-border shrink-0" />
                          {/* 顧客・メニュー */}
                          <div className="flex-1 min-w-0">
                            <p className="text-sm font-medium truncate">{reservation.customer_name}</p>
                            <p className="text-xs text-muted-foreground truncate">{fullMenuName}</p>
                          </div>
                          {/* ステータスバッジ */}
                          <span className={`shrink-0 text-xs px-2 py-0.5 rounded-full border font-medium ${status.className}`}>
                            {status.label}
                          </span>
                        </div>
                      );
                    })}
                  </div>
                )}
              </CardContent>
            </Card>
          </TabsContent>

          {/* 予約フォームタブ */}
          <TabsContent value="forms" className="space-y-6">
            <Card>
              <CardHeader>
                <div className="flex items-center justify-between">
                  <CardTitle>予約フォーム</CardTitle>
                  <div className="flex flex-wrap items-center gap-2">
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => { setHearingImportTab('change'); setShowHearingImport(true); }}
                    data-slot="hearing-change-button"
                  >
                    変更の依頼
                    {hearingCounts.change > 0 && <span className="ml-1.5 rounded-full bg-red-600 px-1.5 py-0.5 text-[11px] font-semibold leading-none text-white" data-slot="hearing-change-count">{hearingCounts.change}</span>}
                  </Button>
                  <Button
              onClick={() => setShowCreateForm(!showCreateForm)}
                    className="w-full sm:w-auto"
            >
                    <Plus className="mr-2 h-4 w-4" />
              {showCreateForm ? 'キャンセル' : '新規フォーム作成'}
                    {!showCreateForm && hearingCounts.reservation > 0 && <span className="ml-1.5 rounded-full bg-red-600 px-1.5 py-0.5 text-[11px] font-semibold leading-none text-white" data-slot="hearing-new-count" title="未反映のヒアリングシート">{hearingCounts.reservation}</span>}
                  </Button>
                  </div>
          </div>
              </CardHeader>
              <CardContent className="space-y-6">
          {/* フォーム作成フォーム */}
          {showCreateForm && (
                  <Card className="border-primary/50">
                    <CardHeader>
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <CardTitle className="text-lg">新しいフォームを作成</CardTitle>
                        <Button type="button" variant="outline" size="sm" onClick={() => { setHearingImportTab('reservation'); setShowHearingImport(true); }} data-slot="hearing-import-button">
                          未反映の新規フォーム一覧
                          {hearingCounts.reservation > 0 && <span className="ml-1.5 rounded-full bg-red-600 px-1.5 py-0.5 text-[11px] font-semibold leading-none text-white">{hearingCounts.reservation}</span>}
                        </Button>
                      </div>
                    </CardHeader>
                    <CardContent className="space-y-4">
                      <div className="space-y-2">
                        <Label htmlFor="form_name">
                          フォーム名 <span className="text-destructive">*</span>
                        </Label>
                        <Input
                          id="form_name"
                    value={newFormData.form_name}
                    onChange={(e) => setNewFormData({...newFormData, form_name: e.target.value})}
                    placeholder="例：カット＆カラー予約フォーム"
                  />
                </div>
                      <div className="space-y-2">
                        <Label>フォームの種類</Label>
                        <div className="flex gap-4">
                          <label className="flex items-center gap-2 cursor-pointer">
                            <input
                              type="radio"
                              name="form_type"
                              checked={newFormData.form_type === 'line'}
                              onChange={() => setNewFormData({ ...newFormData, form_type: 'line' })}
                              className="rounded-full border-primary text-primary"
                            />
                            <span>LINE予約フォーム</span>
                          </label>
                          <label className="flex items-center gap-2 cursor-pointer">
                            <input
                              type="radio"
                              name="form_type"
                              checked={newFormData.form_type === 'web'}
                              onChange={() => setNewFormData({ ...newFormData, form_type: 'web' })}
                              className="rounded-full border-primary text-primary"
                            />
                            <span>Web予約フォーム</span>
                          </label>
                        </div>
                        <p className="text-xs text-muted-foreground">
                          {newFormData.form_type === 'web'
                            ? 'URLだけで予約可能（LIFF ID不要）'
                            : 'LINEアプリ内で開く予約フォーム'}
                        </p>
                      </div>
                      <div className="space-y-2">
                        <Label>テンプレート選択 <span className="text-destructive">*</span></Label>
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                    {Object.entries(FORM_TEMPLATES).map(([key, template]) => (
                      <div key={key} className="relative">
                        <input
                          type="radio"
                          id={`template-${key}`}
                          name="template"
                          value={key}
                          checked={newFormData.template === key}
                          onChange={(e) => {
                            const selectedKey = e.target.value;
                            const selectedTemplate = FORM_TEMPLATES[selectedKey as keyof typeof FORM_TEMPLATES];
                            const updatedData: typeof newFormData = {
                              ...newFormData,
                              template: selectedKey
                            };
                            
                            if (selectedKey === 'debug') {
                              const debugTemplate = selectedTemplate as any;
                              if (debugTemplate.liff_id) {
                                updatedData.liff_id = debugTemplate.liff_id;
                              }
                            }
                            
                            setNewFormData(updatedData);
                          }}
                          className="sr-only"
                        />
                        <label
                          htmlFor={`template-${key}`}
                                className={`block p-4 border-2 rounded-lg cursor-pointer transition-all ${
                            newFormData.template === key
                                    ? 'border-primary bg-primary/10'
                                    : 'border-border hover:border-primary/50'
                          }`}
                        >
                          <div className="flex items-start space-x-3">
                              <div className={`w-5 h-5 rounded-full border-2 ${
                                newFormData.template === key
                                      ? 'border-primary bg-primary'
                                      : 'border-muted-foreground'
                                  } flex items-center justify-center mt-0.5`}>
                                {newFormData.template === key && (
                                  <div className="w-2 h-2 bg-white rounded-full"></div>
                                )}
                              </div>
                                  <div className="flex-1">
                                    <h4 className="text-sm font-medium">{template.name}</h4>
                                    <p className="text-xs text-muted-foreground mt-1">{template.description}</p>
                            </div>
                          </div>
                        </label>
                      </div>
                    ))}
                  </div>
                    </div>
                      {newFormData.form_type === 'line' && (
                        <div className="space-y-2">
                          <Label htmlFor="liff_id">LIFF ID</Label>
                          <Input
                            id="liff_id"
                            value={newFormData.liff_id}
                            onChange={(e) => setNewFormData({ ...newFormData, liff_id: e.target.value })}
                            placeholder="例：1234567890-abcdefgh"
                          />
                          <p className="text-xs text-muted-foreground">LINE Developersで作成したLIFF IDを入力（任意）</p>
                        </div>
                      )}
                      <div className="flex gap-3">
                        <Button
                  onClick={handleCreateForm}
                  disabled={submitting}
                          className="flex-1 sm:flex-none"
                >
                  {submitting ? '作成中...' : 'フォームを作成'}
                        </Button>
                        <Button
                          variant="outline"
                  onClick={() => setShowCreateForm(false)}
                          className="flex-1 sm:flex-none"
                >
                  キャンセル
                        </Button>
              </div>
                    </CardContent>
                  </Card>
          )}

                {/* フォーム一覧 */}
          <div className="space-y-3">
            {forms.length === 0 ? (
                    <p className="text-center text-muted-foreground py-8">
                まだ予約フォームが作成されていません
                    </p>
            ) : (
              (() => {
                const setupStatus = getStoreSetupStatus(store);
                return forms.map((form) => {
                const deployInfo = (form as any).static_deploy;
                let formUrl = deployInfo?.deploy_url || deployInfo?.storage_url || `/preview/${storeId}/forms/${form.id}`;
                if (formUrl.startsWith('/') && !formUrl.startsWith('//')) {
                  formUrl = `${getBaseUrl()}${formUrl}`;
                }
                return (
                      <Card key={form.id}>
                        <CardContent className="p-4 space-y-2">
                  <div className="flex items-center justify-between">
                            <div className="flex-1 min-w-0">
                              <div className="flex items-center gap-2 mb-1 flex-wrap">
                                <h3 className="font-medium truncate">
{getReservationFormName(form)}
                                </h3>
                                <Badge variant="outline" className={`shrink-0 ${(form.config?.form_type ?? 'line') === 'web' ? 'text-blue-600 border-blue-600 dark:text-blue-400 dark:border-blue-400' : 'text-green-600 border-green-600 dark:text-green-400 dark:border-green-400'}`}>
                                  {(form.config?.form_type ?? 'line') === 'web' ? 'Web' : 'LINE'}
                                </Badge>
                        {form.draft_status === 'draft' && (
                                  <Badge variant="outline" className="text-orange-600 border-orange-600 shrink-0">
                                    下書き
                                  </Badge>
                                )}
                                <Badge variant={form.status === 'active' ? 'default' : 'secondary'} className="shrink-0">
                                  {form.status === 'active' ? '公開中' : '非公開'}
                                </Badge>
                              </div>
                              {/* 設定ステータスバッジ */}
                              {(() => {
                                const formType = form.config?.form_type ?? 'line';
                                const missing = setupStatus.getMissingFor(formType as 'line' | 'web');
                                if (missing.length > 0) {
                                  return (
                                    <div className="flex gap-1.5 flex-wrap mt-0.5">
                                      {missing.map((item) => (
                                        <Link
                                          key={item.key}
                                          href={`/tenant/${tenantSlug}/admin/help?storeId=${storeId}#${item.helpAnchor}`}
                                          className="inline-flex items-center gap-1 bg-amber-100 text-amber-800 dark:bg-amber-900/30 dark:text-amber-400 px-2 py-0.5 rounded-full text-[11px] hover:bg-amber-200 dark:hover:bg-amber-900/50 transition-colors"
                                        >
                                          <AlertTriangle className="h-3 w-3" />
                                          {item.label}未設定
                                        </Link>
                                      ))}
                                    </div>
                                  );
                                }
                                return (
                                  <div className="flex gap-1.5 mt-0.5">
                                    <span className="inline-flex items-center gap-1 bg-green-100 text-green-800 dark:bg-green-900/30 dark:text-green-400 px-2 py-0.5 rounded-full text-[11px]">
                                      ✓ 設定完了
                                    </span>
                                  </div>
                                );
                              })()}
                              {/* このフォームと連携するマイカレンダー（設定しているフォームだけ） */}
                              {(() => {
                                const calendarStatus = formCalendarStatuses[form.id];
                                if (!calendarStatus) return null;
                                const d = describeFormCalendarStatus(calendarStatus);
                                return (
                                  <div className="mt-1" data-slot="form-calendar-status" data-status={calendarStatus.status}>
                                    <span
                                      className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] ${
                                        d.tone === 'warn'
                                          ? 'bg-red-100 text-red-800 dark:bg-red-900/30 dark:text-red-400'
                                          : 'bg-muted text-muted-foreground'
                                      }`}
                                    >
                                      {d.tone === 'warn' ? <AlertTriangle className="h-3 w-3" /> : <Calendar className="h-3 w-3" />}
                                      {d.text}
                                    </span>
                                    {d.detail && <p className="text-[11px] text-red-700 dark:text-red-400 mt-0.5">{d.detail}</p>}
                                  </div>
                                );
                              })()}
                              <p className="text-xs text-muted-foreground font-mono truncate">
                                ID: {form.id}
                      </p>
                    </div>
                            <div className="flex gap-2 shrink-0">
                              <Button
                                size="sm"
                                variant="outline"
                                onClick={() => setHistoryTarget({ formId: form.id, formType: 'reservation', formName: getReservationFormName(form, '') })}
                                title="操作履歴（誰がいつ何を変更したか）"
                              >
                                <History className="mr-2 h-4 w-4" />
                                履歴
                              </Button>
                              <Button
                                size="sm"
                                variant="outline"
                        onClick={() => handleEditForm(form)}
                              >
                                <Edit className="mr-2 h-4 w-4" />
                                編集
                              </Button>
                              {(form.config?.form_type ?? 'line') === 'line' && (
                                <Button
                                  size="sm"
                                  variant="outline"
                                  data-slot="manual-form-settings-button"
                                  onClick={() => setManualSettingsTarget({ id: form.id, name: getReservationFormName(form, '') })}
                                  title="店舗側手動予約フォーム（スタッフ用）の設定"
                                >
                                  <UserCog className="mr-2 h-4 w-4" />
                                  手動予約の設定
                                </Button>
                              )}
                              <Button
                                size="sm"
                                variant="outline"
                                onClick={() => openDuplicateDialog(form.id)}
                                disabled={duplicatingFormId === form.id}
                              >
                                <CopyPlus className="mr-2 h-4 w-4" />
                                {duplicatingFormId === form.id ? '複製中...' : '複製'}
                              </Button>
                              <Button
                                size="sm"
                                variant="destructive"
                        onClick={() => handleDeleteForm(form.id)}
                      >
                                <Trash2 className="mr-2 h-4 w-4" />
                        削除
                              </Button>
                    </div>
                  </div>
                          <div className="flex items-center gap-1.5 rounded-md bg-muted/50 px-2 py-1">
                            <code className="text-xs text-muted-foreground truncate flex-1 min-w-0">{formUrl}</code>
                            <Button size="sm" variant="ghost" className="h-6 w-6 p-0 shrink-0" onClick={() => window.open(formUrl, '_blank')} title="開く">
                              <ExternalLink className="h-3 w-3" />
                            </Button>
                            <Button size="sm" variant="ghost" className="h-6 w-6 p-0 shrink-0" onClick={() => copyToClipboard(formUrl)} title="コピー">
                              <Copy className="h-3 w-3" />
                            </Button>
                          </div>
                          {(form.config?.form_type ?? 'line') === 'line' && form.config?.basic_info?.liff_id && (
                            <div className="flex items-center gap-1.5 rounded-md bg-muted/50 px-2 py-1">
                              <span className="text-[11px] text-muted-foreground shrink-0">公式LINE設定用URL</span>
                              <code className="text-xs text-muted-foreground truncate flex-1 min-w-0">{`https://liff.line.me/${form.config.basic_info.liff_id}`}</code>
                              <Button size="sm" variant="ghost" className="h-6 w-6 p-0 shrink-0" onClick={() => copyToClipboard(`https://liff.line.me/${form.config!.basic_info!.liff_id}`)} title="コピー">
                                <Copy className="h-3 w-3" />
                              </Button>
                            </div>
                          )}
                        </CardContent>
                      </Card>
                );
              });
              })()
            )}
          </div>
              </CardContent>
            </Card>
          </TabsContent>

          {/* 操作履歴ダイアログ（予約フォーム / アンケート共通） */}
          <FormHistoryDialog
            open={!!historyTarget}
            onOpenChange={(open) => { if (!open) setHistoryTarget(null); }}
            storeId={storeId}
            formId={historyTarget?.formId || null}
            formType={historyTarget?.formType || 'reservation'}
            formName={historyTarget?.formName}
          />

          {/* アンケートタブ */}
          <TabsContent value="surveys" className="space-y-6">
            <Card>
              <CardHeader>
                <div className="flex items-center justify-between">
                  <CardTitle>アンケートフォーム</CardTitle>
                  <div className="flex flex-wrap gap-2">
                  <Button
                    variant="outline"
                    onClick={() => { setHearingImportTab('survey'); setShowHearingImport(true); }}
                    data-slot="hearing-survey-import-open"
                  >
                    <ClipboardList className="mr-2 h-4 w-4" />
                    未反映の新規アンケート一覧
                    {hearingCounts.survey > 0 && <span className="ml-1.5 rounded-full bg-red-600 px-1.5 py-0.5 text-[11px] font-semibold leading-none text-white" data-slot="hearing-survey-count">{hearingCounts.survey}</span>}
                  </Button>
                  <Button
              onClick={() => setShowCreateSurveyForm(!showCreateSurveyForm)}
                    className="w-full sm:w-auto"
            >
                    <Plus className="mr-2 h-4 w-4" />
              {showCreateSurveyForm ? 'キャンセル' : '新規アンケート作成'}
                  </Button>
                  </div>
          </div>
              </CardHeader>
              <CardContent className="space-y-6">
          {/* アンケート作成フォーム */}
          {showCreateSurveyForm && (
                  <Card className="border-primary/50">
                    <CardHeader>
                      <CardTitle className="text-lg">新しいアンケートを作成</CardTitle>
                    </CardHeader>
                    <CardContent className="space-y-4">
                      <div className="space-y-2">
                        <Label htmlFor="survey_form_name">
                          フォーム名 <span className="text-destructive">*</span>
                        </Label>
                        <Input
                          id="survey_form_name"
                    value={newSurveyData.form_name}
                    onChange={(e) => setNewSurveyData({...newSurveyData, form_name: e.target.value})}
                    placeholder="例：初回カウンセリングシート"
                  />
                </div>
                      <div className="space-y-2">
                        <Label>テンプレート選択</Label>
                  <div className="grid grid-cols-1 gap-3">
                    {Object.entries(SURVEY_TEMPLATES).map(([key, template]) => (
                      <div
                        key={key}
                        onClick={() => setNewSurveyData({ ...newSurveyData, template: key })}
                        className={`cursor-pointer border rounded-lg p-3 transition-colors ${
                          newSurveyData.template === key
                                  ? 'border-primary bg-primary/10'
                                  : 'border-border hover:border-primary/50'
                        }`}
                      >
                        <div className="flex items-center justify-between mb-1">
                                <span className="font-medium">{template.name}</span>
                          {newSurveyData.template === key && (
                                  <span className="text-primary">✓</span>
                          )}
                        </div>
                              <p className="text-xs text-muted-foreground">{template.description}</p>
                      </div>
                    ))}
                  </div>
                </div>
                      <div className="space-y-2">
                        <Label htmlFor="survey_liff_id">LIFF ID</Label>
                        <Input
                          id="survey_liff_id"
                    value={newSurveyData.liff_id}
                    onChange={(e) => setNewSurveyData({...newSurveyData, liff_id: e.target.value})}
                    placeholder="例：1234567890-abcdefgh"
                  />
                        <p className="text-xs text-muted-foreground">LINE Developersで作成したLIFF IDを入力（任意）</p>
                </div>
                      <div className="flex gap-3">
                        <Button
                  onClick={handleCreateSurveyForm}
                  disabled={submitting}
                          className="flex-1 sm:flex-none"
                >
                  {submitting ? '作成中...' : 'アンケートを作成'}
                        </Button>
                        <Button
                          variant="outline"
                  onClick={() => setShowCreateSurveyForm(false)}
                          className="flex-1 sm:flex-none"
                >
                  キャンセル
                        </Button>
              </div>
                    </CardContent>
                  </Card>
          )}

          {/* アンケート一覧 */}
          <div className="space-y-3">
            {surveyForms.length === 0 ? (
                    <p className="text-center text-muted-foreground py-8">
                まだアンケートが作成されていません
                    </p>
            ) : (
              surveyForms.map((form) => {
                const deployInfo = form.static_deploy;
                let formUrl = deployInfo?.deploy_url || deployInfo?.storage_url || `/preview/${storeId}/surveys/${form.id}`;
                if (formUrl.startsWith('/') && !formUrl.startsWith('//')) {
                  formUrl = `${getBaseUrl()}${formUrl}`;
                }
                return (
                      <Card key={form.id}>
                        <CardContent className="p-4 space-y-2">
                  <div className="flex items-center justify-between">
                            <div className="flex-1 min-w-0">
                              <div className="flex items-center gap-2 mb-1 flex-wrap">
                                <h3 className="font-medium truncate">{form.config.basic_info.title}</h3>
                        {form.draft_status === 'draft' && (
                                  <Badge variant="outline" className="text-orange-600 border-orange-600 shrink-0">
                                    下書き
                                  </Badge>
                                )}
                                <Badge variant={form.status === 'active' ? 'default' : 'secondary'} className="shrink-0">
                                  {form.status === 'active' ? '公開中' : '非公開'}
                                </Badge>
                              </div>
                              <p className="text-xs text-muted-foreground font-mono truncate">
                                ID: {form.id}
                      </p>
                    </div>
                            <div className="flex gap-2 shrink-0">
                              <Button
                                size="sm"
                                variant="outline"
                                onClick={() => setHistoryTarget({ formId: form.id, formType: 'survey', formName: form.config.basic_info.title || '' })}
                                title="操作履歴（誰がいつ何を変更したか）"
                              >
                                <History className="mr-2 h-4 w-4" />
                                履歴
                              </Button>
                              <Button
                                size="sm"
                                variant="outline"
                        onClick={() => handleEditForm(form)}
                              >
                                <Edit className="mr-2 h-4 w-4" />
                                編集
                              </Button>
                              <Button
                                size="sm"
                                variant="outline"
                                onClick={() => handleDuplicateSurveyForm(form.id)}
                                disabled={duplicatingFormId === form.id}
                              >
                                <CopyPlus className="mr-2 h-4 w-4" />
                                {duplicatingFormId === form.id ? '複製中...' : '複製'}
                              </Button>
                              <Button
                                size="sm"
                                variant="destructive"
                        onClick={() => handleDeleteSurveyForm(form.id)}
                      >
                                <Trash2 className="mr-2 h-4 w-4" />
                        削除
                              </Button>
                    </div>
                  </div>
                          <div className="flex items-center gap-1.5 rounded-md bg-muted/50 px-2 py-1">
                            <code className="text-xs text-muted-foreground truncate flex-1 min-w-0">{formUrl}</code>
                            <Button size="sm" variant="ghost" className="h-6 w-6 p-0 shrink-0" onClick={() => window.open(formUrl, '_blank')} title="開く">
                              <ExternalLink className="h-3 w-3" />
                            </Button>
                            <Button size="sm" variant="ghost" className="h-6 w-6 p-0 shrink-0" onClick={() => copyToClipboard(formUrl)} title="コピー">
                              <Copy className="h-3 w-3" />
                            </Button>
                          </div>
                          {form.config?.basic_info?.liff_id && (
                            <div className="flex items-center gap-1.5 rounded-md bg-muted/50 px-2 py-1">
                              <span className="text-[11px] text-muted-foreground shrink-0">公式LINE設定用URL</span>
                              <code className="text-xs text-muted-foreground truncate flex-1 min-w-0">{`https://liff.line.me/${form.config.basic_info.liff_id}`}</code>
                              <Button size="sm" variant="ghost" className="h-6 w-6 p-0 shrink-0" onClick={() => copyToClipboard(`https://liff.line.me/${form.config!.basic_info!.liff_id}`)} title="コピー">
                                <Copy className="h-3 w-3" />
                              </Button>
                            </div>
                          )}
                        </CardContent>
                      </Card>
                );
              })
            )}
          </div>
              </CardContent>
            </Card>

          {/* アンケートの分析 */}
          <Card>
            <CardHeader>
              <CardTitle>分析</CardTitle>
            </CardHeader>
            <CardContent>
              <SurveyAnalytics storeId={storeId} />
            </CardContent>
          </Card>

          {/* アンケート回答一覧 */}
          <Card>
            <CardHeader>
              <div className="flex items-center justify-between">
                <CardTitle>回答一覧</CardTitle>
                {surveyForms.length > 0 && (
                  <Select
                    value={selectedSurveyFormId || 'all'}
                    onValueChange={(v) => setSelectedSurveyFormId(v === 'all' ? null : v)}
                  >
                    <SelectTrigger className="w-[200px]">
                      <SelectValue placeholder="すべてのアンケート" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="all">すべてのアンケート</SelectItem>
                      {surveyForms.map(form => (
                        <SelectItem key={form.id} value={form.id}>
                          {form.config?.basic_info?.title || 'アンケート'}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                )}
              </div>
            </CardHeader>
            <CardContent>
              {(() => {
                const filtered = selectedSurveyFormId
                  ? surveyResponses.filter((r: any) => r.survey_form_id === selectedSurveyFormId)
                  : surveyResponses;

                if (filtered.length === 0) {
                  return (
                    <div className="text-center py-12 text-muted-foreground">
                      <ClipboardList className="h-12 w-12 mx-auto mb-4 opacity-50" />
                      <p className="text-lg font-medium mb-2">まだ回答がありません</p>
                      <p className="text-sm">アンケートフォームを公開すると、回答がここに表示されます</p>
                    </div>
                  );
                }

                return (
                  <div className="space-y-4">
                    {filtered.map((response: any) => {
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
          </TabsContent>

          {/* 設定タブ */}
          <TabsContent value="lotteries" className="space-y-6">
            <Card>
              <CardHeader>
                <div className="flex items-center justify-between">
                  <CardTitle>抽選フォーム</CardTitle>
                  <div className="flex flex-wrap gap-2">
                  <Button variant="outline" onClick={() => { setHearingImportTab('lottery'); setShowHearingImport(true); }} data-slot="hearing-lottery-import-open">
                    <ClipboardList className="mr-2 h-4 w-4" />
                    未反映の新規抽選一覧
                    {hearingCounts.lottery > 0 && <span className="ml-1.5 rounded-full bg-red-600 px-1.5 py-0.5 text-[11px] font-semibold leading-none text-white" data-slot="hearing-lottery-count">{hearingCounts.lottery}</span>}
                  </Button>
                  <Button onClick={() => setShowCreateLotteryForm(!showCreateLotteryForm)} className="w-full sm:w-auto">
                    <Plus className="mr-2 h-4 w-4" />
                    {showCreateLotteryForm ? 'キャンセル' : '新規抽選フォーム作成'}
                  </Button>
                  </div>
                </div>
                <CardDescription>LINE から参加できる抽選。結果は公式 LINE のトークに届き、当選の引換状況を履歴で管理できます</CardDescription>
              </CardHeader>
              <CardContent className="space-y-6">
                {showCreateLotteryForm && (
                  <Card className="border-primary/50">
                    <CardHeader>
                      <CardTitle className="text-lg">新しい抽選フォームを作成</CardTitle>
                    </CardHeader>
                    <CardContent className="space-y-4">
                      <div className="space-y-2">
                        <Label htmlFor="lottery_form_name">フォーム名 <span className="text-destructive">*</span></Label>
                        <Input
                          id="lottery_form_name"
                          value={newLotteryData.form_name}
                          onChange={(e) => setNewLotteryData({ ...newLotteryData, form_name: e.target.value })}
                          placeholder="例：夏の来店感謝くじ"
                        />
                      </div>
                      <div className="space-y-2">
                        <Label>抽選方式</Label>
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                          {([
                            { id: 'instant', name: '🎯 即時抽選', description: 'その場で結果が出る。スクラッチ / ガチャ / おみくじ / シンプルの演出' },
                            { id: 'deferred', name: '📮 後日抽選', description: '応募を集めて締切後に抽選し、当選者へ LINE で通知（チャネルアクセストークンが必要）' },
                          ] as const).map((t) => (
                            <div
                              key={t.id}
                              onClick={() => setNewLotteryData({ ...newLotteryData, lottery_type: t.id })}
                              className={`cursor-pointer border rounded-lg p-3 transition-colors ${newLotteryData.lottery_type === t.id ? 'border-primary bg-primary/10' : 'border-border hover:border-primary/50'}`}
                            >
                              <div className="flex items-center justify-between mb-1">
                                <span className="font-medium">{t.name}</span>
                                {newLotteryData.lottery_type === t.id && <span className="text-primary">✓</span>}
                              </div>
                              <p className="text-xs text-muted-foreground">{t.description}</p>
                            </div>
                          ))}
                        </div>
                      </div>
                      <div className="space-y-2">
                        <Label htmlFor="lottery_liff_id">LIFF ID</Label>
                        <Input
                          id="lottery_liff_id"
                          value={newLotteryData.liff_id}
                          onChange={(e) => setNewLotteryData({ ...newLotteryData, liff_id: e.target.value })}
                          placeholder="例：1234567890-abcdefgh"
                        />
                        <p className="text-xs text-muted-foreground">LINE Developers で作成した LIFF ID（あとから編集画面でも設定できます。公開には必須）</p>
                      </div>
                      <div className="flex gap-3">
                        <Button onClick={handleCreateLotteryForm} disabled={submitting} className="flex-1 sm:flex-none">
                          {submitting ? '作成中...' : '抽選フォームを作成'}
                        </Button>
                        <Button variant="outline" onClick={() => setShowCreateLotteryForm(false)} className="flex-1 sm:flex-none">
                          キャンセル
                        </Button>
                      </div>
                    </CardContent>
                  </Card>
                )}

                <LotteryFormList
                  storeId={storeId}
                  forms={lotteryForms}
                  onEdit={(form) => handleEditForm(form)}
                  onDuplicate={(form) => handleDuplicateLotteryForm(form.id)}
                  onDelete={(form) => handleDeleteLotteryForm(form.id)}
                  onHistory={(form) => setHistoryTarget({ formId: form.id, formType: 'lottery', formName: form.config.basic_info.title || '' })}
                  onCopy={copyToClipboard}
                  duplicatingId={duplicatingFormId}
                />
              </CardContent>
            </Card>


            {lotteryForms.filter((f) => f.config.lottery_type === 'deferred').map((f) => (
              <LotteryDeferredPanel key={f.id} storeId={storeId} form={f} onChanged={() => setLotteryRefreshKey((k) => k + 1)} />
            ))}

            <LotteryEntryList
              storeId={storeId}
              forms={lotteryForms}
              onChanged={() => setLotteryRefreshKey((k) => k + 1)}
            />
          </TabsContent>

          <TabsContent value="walls" className="space-y-6">
            <div className="flex justify-end">
              <Button variant="outline" onClick={() => { setHearingImportTab('wall'); setShowHearingImport(true); }} data-slot="hearing-wall-import-open">
                <ClipboardList className="mr-2 h-4 w-4" />
                未反映の寄せ書きシート一覧
                {hearingCounts.wall > 0 && <span className="ml-1.5 rounded-full bg-red-600 px-1.5 py-0.5 text-[11px] font-semibold leading-none text-white" data-slot="hearing-wall-count">{hearingCounts.wall}</span>}
              </Button>
            </div>
            <WallAdminPanel key={wallPanelKey} storeId={storeId} showGuide={false} />
          </TabsContent>

          {/* カレンダー（予約を 月 / 週 / 日 で見る） */}
          <TabsContent value="calendar" className="space-y-6">
            <ReservationCalendar
              storeId={storeId}
              forms={forms.map((f: any) => ({
                id: f.id,
                name: getReservationFormName(f),
                timeInterval: f.config?.calendar_settings?.time_interval ?? null,
                // 店舗側手動予約フォームは LINE タイプのフォームだけ
                manual: (f.config?.form_type ?? 'line') === 'line',
                // スタッフ選択を使っているフォームのスタッフ（スタッフごとの列と、担当の変更に使う）
                staff: f.config?.staff_selection?.enabled ? (f.config.staff_selection.staff || []).map((m: any) => ({ id: m.id, name: m.name })) : [],
              }))}
              onSelectReservation={(reservation) => {
                setSelectedReservation(reservation);
                setShowReservationDetail(true);
              }}
            />
          </TabsContent>

          {/* LINE メッセージ（公式 LINE 向け Flex Message） */}
          <TabsContent value="line_messages" className="space-y-6">
            <LineFlexPanel storeId={storeId} />
          </TabsContent>

          {/* 配信（セグメント配信） */}
          <TabsContent value="broadcasts" className="space-y-6">
            <BroadcastPanel storeId={storeId} />
          </TabsContent>

          {/* リッチメニュー（公式 LINE のトーク画面の下に出るメニュー） */}
          <TabsContent value="richmenu" className="space-y-6">
            <div className="flex justify-end">
              <Button variant="outline" onClick={() => { setHearingImportTab('richmenu'); setShowHearingImport(true); }} data-slot="hearing-richmenu-import-open">
                <ClipboardList className="mr-2 h-4 w-4" />
                未反映のリッチメニューシート一覧
                {hearingCounts.richmenu > 0 && <span className="ml-1.5 rounded-full bg-red-600 px-1.5 py-0.5 text-[11px] font-semibold leading-none text-white" data-slot="hearing-richmenu-count">{hearingCounts.richmenu}</span>}
              </Button>
            </div>
            <RichMenuPanel key={richMenuPanelKey} storeId={storeId} />
          </TabsContent>

          {/* トーク（お客様が公式 LINE に送ったメッセージを読んで返信する） */}
          <TabsContent value="chat" className="space-y-6">
            <ChatPanel storeId={storeId} canDelete />
          </TabsContent>

          <TabsContent value="settings" className="space-y-6">
            {/* 店舗管理者管理 */}
            <StoreAdminManager storeId={storeId} />

            {/* 店舗管理者に表示するメニュー */}
            <StoreAdminMenuSettings storeId={storeId} />

            {/* 今日の予約まとめ・月次レポート（スタッフへメール / LINE で自動送信） */}
            <StoreDigestSettings storeId={storeId} />

            {/* LINE 通知の署名チェック（チャネルシークレットの登録。運営だけ） */}
            <LineWebhookSecretSettings storeId={storeId} />

            {/* 1 対 1 トーク（ON / OFF・保存期間。運営だけ） */}
            <ChatSettingsCard storeId={storeId} />

            {/* 1 対 1 トークの新着の通知（スタッフの LINE・メール。店舗管理者も変えられる） */}
            <ChatNotificationSettings storeId={storeId} />

            {/* 危険ゾーン */}
            <Card className="border-destructive/50">
              <CardHeader>
                <div className="flex items-center gap-2">
                  <AlertTriangle className="h-5 w-5 text-destructive" />
                  <CardTitle className="text-destructive">危険ゾーン</CardTitle>
                        </div>
                <CardDescription>
              この操作は取り消すことができません。店舗を削除すると、関連する全てのフォームと予約データも削除されます。
                </CardDescription>
              </CardHeader>
              <CardContent>
                <Button
                  variant="destructive"
            onClick={() => {
              if (confirm(`店舗「${store.name}」を本当に削除しますか？\n\nこの操作は取り消せません。関連する全てのフォームと予約データも削除されます。`)) {
                handleDeleteStore();
              }
            }}
          >
                  <Trash2 className="mr-2 h-4 w-4" />
            この店舗を削除する
                </Button>
              </CardContent>
            </Card>
          </TabsContent>
        </Tabs>
      </div>

      {/* 店舗編集モーダル */}
      <Dialog open={showStoreEditModal} onOpenChange={setShowStoreEditModal}>
        <DialogContent className="max-w-3xl max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>店舗情報編集: {editingStore?.name}</DialogTitle>
          </DialogHeader>
          {editingStore && (
            <div className="space-y-4">
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div className="space-y-2">
                  <Label htmlFor="edit_name">
                    店舗名 <span className="text-destructive">*</span>
                  </Label>
                  <Input
                    id="edit_name"
                      value={editingStore.name}
                    onChange={(e) => setEditingStore({...editingStore, name: e.target.value})}
                    />
                  </div>
                <div className="space-y-2">
                  <Label htmlFor="edit_owner_name">
                    オーナー名 <span className="text-destructive">*</span>
                  </Label>
                  <Input
                    id="edit_owner_name"
                      value={editingStore.owner_name}
                    onChange={(e) => setEditingStore({...editingStore, owner_name: e.target.value})}
                    />
                  </div>
                <div className="space-y-2">
                  <Label htmlFor="edit_owner_email">メールアドレス</Label>
                  <Input
                    id="edit_owner_email"
                      type="email"
                      value={editingStore.owner_email}
                    onChange={(e) => setEditingStore({...editingStore, owner_email: e.target.value})}
                    />
                  </div>
                <div className="space-y-2">
                  <Label htmlFor="edit_phone">電話番号</Label>
                  <Input
                    id="edit_phone"
                      type="tel"
                      value={editingStore.phone || ''}
                    onChange={(e) => setEditingStore({...editingStore, phone: e.target.value})}
                    />
                  </div>
                <div className="space-y-2">
                  <Label htmlFor="edit_postal_code">郵便番号</Label>
                  <Input
                    id="edit_postal_code"
                    placeholder="150-0021"
                    value={editingStore.postal_code || ''}
                    onChange={(e) => setEditingStore({...editingStore, postal_code: e.target.value})}
                  />
                </div>
                <div className="md:col-span-2 space-y-2">
                  <Label htmlFor="edit_address">住所</Label>
                  <Input
                    id="edit_address"
                      value={editingStore.address || ''}
                    onChange={(e) => setEditingStore({...editingStore, address: e.target.value})}
                    />
                  </div>
                <div className="md:col-span-2 space-y-2">
                  <Label htmlFor="edit_website_url">ウェブサイトURL</Label>
                  <Input
                    id="edit_website_url"
                      type="url"
                      value={editingStore.website_url || ''}
                    onChange={(e) => setEditingStore({...editingStore, website_url: e.target.value})}
                    />
                  </div>
                <div className="md:col-span-2 space-y-2">
                  <Label htmlFor="edit_description">店舗説明</Label>
                    <textarea
                    id="edit_description"
                    className="flex min-h-[80px] w-full rounded-md border border-input bg-background px-3 py-2 text-sm ring-offset-background placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-50"
                      value={editingStore.description || ''}
                    onChange={(e) => setEditingStore({...editingStore, description: e.target.value})}
                    />
                  </div>
                <div className="md:col-span-2 space-y-2">
                  <Label htmlFor="edit_line_channel_access_token">LINE チャネルアクセストークン（任意）</Label>
                  <Input
                    id="edit_line_channel_access_token"
                    type="password"
                    placeholder="未設定の場合は空欄のまま"
                    value={editingStore.line_channel_access_token || ''}
                    onChange={(e) => setEditingStore({...editingStore, line_channel_access_token: e.target.value})}
                    autoComplete="off"
                  />
                  <p className="text-xs text-muted-foreground">
                    Webhook・リマインドで使用します。
                  </p>
                </div>
                <div className="md:col-span-2 space-y-2">
                  <Label htmlFor="edit_line_channel_id">LINE ログインチャネル ID（抽選フォーム・寄せ書き用・任意）</Label>
                  <Input
                    id="edit_line_channel_id"
                    placeholder="例：1234567890（未設定時はシステム共通のチャネル ID を使用）"
                    value={editingStore.line_channel_id || ''}
                    onChange={(e) => setEditingStore({...editingStore, line_channel_id: e.target.value || null})}
                    autoComplete="off"
                  />
                  <p className="text-xs text-muted-foreground">
                    抽選フォームと寄せ書きの本人確認（LINE ID トークン検証）に使います。抽選・寄せ書きの LIFF アプリを作成した LINE ログインチャネルの「チャネル ID」を入れてください。両方の LIFF は同じチャネルに作る必要があります。
                  </p>
                </div>

                {/* リマインダー設定（2カラムグリッドの中で横いっぱいに使う） */}
                <div className="md:col-span-2 space-y-3 rounded-md border p-3">
                <div className="space-y-2">
                  <Label>予約リマインダー</Label>
                  <div className="flex items-center gap-3">
                    <button
                      type="button"
                      role="switch"
                      aria-checked={editingStore.reminder_enabled !== false}
                      onClick={() => setEditingStore({...editingStore, reminder_enabled: editingStore.reminder_enabled === false ? true : false})}
                      className={`relative inline-flex h-6 w-11 items-center rounded-full transition-colors ${editingStore.reminder_enabled !== false ? 'bg-primary' : 'bg-gray-300'}`}
                    >
                      <span className={`inline-block h-4 w-4 transform rounded-full bg-white transition-transform ${editingStore.reminder_enabled !== false ? 'translate-x-6' : 'translate-x-1'}`} />
                    </button>
                    <span className="text-sm text-muted-foreground">
                      {editingStore.reminder_enabled !== false ? '有効' : '無効'}
                    </span>
                  </div>
                  <p className="text-xs text-muted-foreground">
                    設定した日数前にLINEリマインドメッセージを送信します（通数を1消費します）
                  </p>
                  {(editingStore.reminder_enabled !== false || editingStore.reminder_same_day_enabled === true || editingStore.reminder_before_time_enabled === true) && !(editingStore.line_channel_access_token || '').trim() && (
                    <p className="text-xs text-red-600 font-medium">
                      ⚠ LINE チャネルアクセストークンが未設定のため、この店舗にはリマインダーが送信されません。上の「LINE チャネルアクセストークン」を設定してください。
                    </p>
                  )}
                </div>
                {editingStore.reminder_enabled !== false && (
                  <div className="flex items-start gap-4">
                    <div className="space-y-2">
                      <Label>何日前設定</Label>
                      <Select
                        value={String(editingStore.reminder_days_before || 1)}
                        onValueChange={(value) => setEditingStore({...editingStore, reminder_days_before: parseInt(value)})}
                      >
                        <SelectTrigger className="w-[140px]">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          {Array.from({ length: 7 }, (_, i) => {
                            const days = i + 1;
                            return <SelectItem key={days} value={String(days)}>{days === 1 ? '前日（1日前）' : `${days}日前`}</SelectItem>;
                          })}
                        </SelectContent>
                      </Select>
                    </div>
                    <div className="space-y-2">
                      <Label>リマインダー送信時刻</Label>
                      <Select
                        value={editingStore.reminder_time || '19:00'}
                        onValueChange={(value) => setEditingStore({...editingStore, reminder_time: value})}
                      >
                        <SelectTrigger className="w-[140px]">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          {Array.from({ length: 15 }, (_, i) => {
                            const hour = i + 7;
                            const value = `${String(hour).padStart(2, '0')}:00`;
                            return <SelectItem key={value} value={value}>{value}</SelectItem>;
                          })}
                        </SelectContent>
                      </Select>
                    </div>
                  </div>
                )}
                {editingStore.reminder_enabled !== false && (
                  <div className="text-xs text-muted-foreground space-y-1">
                    <p>
                      {(editingStore.reminder_days_before || 1) === 1
                        ? '翌日の予約がある顧客にリマインドが送信されます'
                        : `${editingStore.reminder_days_before}日後の予約がある顧客にリマインドが送信されます`}
                    </p>
                    <p>※ 送信は毎時 0 分にまとめて行います。設定時刻から数分以内に届きます。同じ予約には 1 回だけ送信されます。</p>
                  </div>
                )}

                {/* 当日リマインダー（前日などのリマインダーとは独立。reminder_same_day_enabled / reminder_same_day_time） */}
                <div className="space-y-2 border-t pt-3">
                  <Label>当日リマインダー</Label>
                  <div className="flex items-center gap-3">
                    <button
                      type="button"
                      role="switch"
                      aria-checked={editingStore.reminder_same_day_enabled === true}
                      onClick={() => setEditingStore({...editingStore, reminder_same_day_enabled: editingStore.reminder_same_day_enabled !== true})}
                      className={`relative inline-flex h-6 w-11 items-center rounded-full transition-colors ${editingStore.reminder_same_day_enabled === true ? 'bg-primary' : 'bg-gray-300'}`}
                    >
                      <span className={`inline-block h-4 w-4 transform rounded-full bg-white transition-transform ${editingStore.reminder_same_day_enabled === true ? 'translate-x-6' : 'translate-x-1'}`} />
                    </button>
                    <span className="text-sm text-muted-foreground">
                      {editingStore.reminder_same_day_enabled === true ? '有効' : '無効'}
                    </span>
                  </div>
                  <p className="text-xs text-muted-foreground">
                    予約当日の指定時刻に「本日の予約」をお知らせします。上の予約リマインダー（前日など）とは別に送信されるため、両方 ON なら前日と当日の 2 回届きます（それぞれ通数を 1 消費します）
                  </p>
                  {editingStore.reminder_same_day_enabled === true && (
                    <>
                      <div className="space-y-2">
                        <Label>当日の送信時刻</Label>
                        <Select
                          value={editingStore.reminder_same_day_time || '09:00'}
                          onValueChange={(value) => setEditingStore({...editingStore, reminder_same_day_time: value})}
                        >
                          <SelectTrigger className="w-[140px]">
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            {Array.from({ length: 16 }, (_, i) => {
                              const hour = i + 6;
                              const value = `${String(hour).padStart(2, '0')}:00`;
                              return <SelectItem key={value} value={value}>{value}</SelectItem>;
                            })}
                          </SelectContent>
                        </Select>
                      </div>
                      <div className="text-xs text-muted-foreground space-y-1">
                        <p>当日に予約がある顧客へ {editingStore.reminder_same_day_time || '09:00'} に送信します。送信時刻の時点で予約時刻を過ぎている予約には送りません</p>
                        <p>※ 送信時刻より後に入った当日予約には、次の送信（10 分おき）で届きます。文面は下の「文面を編集」と共通です（既定の見出しだけ「【予約当日メッセージ】」になります）</p>
                      </div>
                    </>
                  )}
                </div>

                {/* 直前リマインダー（予約時間の N 分前。前日・当日とは独立。reminder_before_time_enabled / reminder_before_time_minutes） */}
                <div className="space-y-2 border-t pt-3">
                  <Label>直前リマインダー（予約時間の〇分前）</Label>
                  <div className="flex items-center gap-3">
                    <button
                      type="button"
                      role="switch"
                      aria-checked={editingStore.reminder_before_time_enabled === true}
                      onClick={() => setEditingStore({...editingStore, reminder_before_time_enabled: editingStore.reminder_before_time_enabled !== true})}
                      className={`relative inline-flex h-6 w-11 items-center rounded-full transition-colors ${editingStore.reminder_before_time_enabled === true ? 'bg-primary' : 'bg-gray-300'}`}
                    >
                      <span className={`inline-block h-4 w-4 transform rounded-full bg-white transition-transform ${editingStore.reminder_before_time_enabled === true ? 'translate-x-6' : 'translate-x-1'}`} />
                    </button>
                    <span className="text-sm text-muted-foreground">
                      {editingStore.reminder_before_time_enabled === true ? '有効' : '無効'}
                    </span>
                  </div>
                  <p className="text-xs text-muted-foreground">
                    予約時間の指定した時間前に「まもなくご予約のお時間です」とお知らせします。前日・当日のリマインダーとは別に送信されます（通数を 1 消費します）
                  </p>
                  {editingStore.reminder_before_time_enabled === true && (
                    <>
                      <div className="space-y-2">
                        <Label>何分前に送るか</Label>
                        <Select
                          value={String(editingStore.reminder_before_time_minutes || 60)}
                          onValueChange={(value) => setEditingStore({...editingStore, reminder_before_time_minutes: parseInt(value)})}
                        >
                          <SelectTrigger className="w-[160px]">
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            {REMINDER_BEFORE_TIME_OPTIONS.map((m) => (
                              <SelectItem key={m} value={String(m)}>{formatMinutesJa(m)}前</SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      </div>
                      <div className="text-xs text-muted-foreground space-y-1">
                        <p>予約時間の {formatMinutesJa(editingStore.reminder_before_time_minutes || 60)}前に送信します（送信は 10 分おきなので、最大 10 分ほど遅れることがあります）</p>
                        <p>※ 送信予定時刻を過ぎてから入った予約、時刻の無い予約には送りません。文面は下の「文面を編集」と共通です（既定の見出しだけ「【ご予約{formatMinutesJa(editingStore.reminder_before_time_minutes || 60)}前のお知らせ】」になります）</p>
                      </div>
                    </>
                  )}
                </div>

                {(editingStore.reminder_enabled !== false || editingStore.reminder_same_day_enabled === true || editingStore.reminder_before_time_enabled === true) && (
                  <ReminderTemplateEditor
                    storeName={editingStore.name}
                    daysBefore={editingStore.reminder_enabled !== false ? (editingStore.reminder_days_before || 1) : 0}
                    beforeMinutes={editingStore.reminder_enabled === false && editingStore.reminder_same_day_enabled !== true && editingStore.reminder_before_time_enabled === true ? (editingStore.reminder_before_time_minutes || 60) : undefined}
                    value={editingStore.reminder_template}
                    onChange={(next) => setEditingStore({ ...editingStore, reminder_template: next })}
                  />
                )}
                </div>

                {/* フォローメッセージ設定（予約リマインダーの直下。reminder_* とは独立した follow_* 設定） */}
                <div className="md:col-span-2 space-y-3 rounded-md border p-3">
                <div className="space-y-2">
                  <Label>フォローメッセージ</Label>
                  <div className="flex items-center gap-3">
                    <button
                      type="button"
                      role="switch"
                      aria-checked={editingStore.follow_enabled === true}
                      onClick={() => setEditingStore({...editingStore, follow_enabled: editingStore.follow_enabled !== true})}
                      className={`relative inline-flex h-6 w-11 items-center rounded-full transition-colors ${editingStore.follow_enabled === true ? 'bg-primary' : 'bg-gray-300'}`}
                    >
                      <span className={`inline-block h-4 w-4 transform rounded-full bg-white transition-transform ${editingStore.follow_enabled === true ? 'translate-x-6' : 'translate-x-1'}`} />
                    </button>
                    <span className="text-sm text-muted-foreground">
                      {editingStore.follow_enabled === true ? '有効' : '無効'}
                    </span>
                  </div>
                  <p className="text-xs text-muted-foreground">
                    予約から設定した日数後に、お礼・次回予約のご案内を LINE で自動送信します（通数を1消費します）
                  </p>
                  {editingStore.follow_enabled === true && !(editingStore.line_channel_access_token || '').trim() && (
                    <p className="text-xs text-red-600 font-medium">
                      ⚠ LINE チャネルアクセストークンが未設定のため、この店舗にはフォローメッセージが送信されません。
                    </p>
                  )}
                </div>
                {editingStore.follow_enabled === true && (
                  <>
                    <div className="space-y-2">
                      <Label>基準日</Label>
                      <div className="flex flex-wrap gap-4 text-sm">
                        <label className="flex items-center gap-2 cursor-pointer">
                          <input
                            type="radio"
                            name="follow_base"
                            className="h-4 w-4"
                            checked={(editingStore.follow_base || 'reservation_date') === 'reservation_date'}
                            onChange={() => setEditingStore({...editingStore, follow_base: 'reservation_date'})}
                          />
                          予約日（来店日）から
                        </label>
                        <label className="flex items-center gap-2 cursor-pointer">
                          <input
                            type="radio"
                            name="follow_base"
                            className="h-4 w-4"
                            checked={editingStore.follow_base === 'created_at'}
                            onChange={() => setEditingStore({...editingStore, follow_base: 'created_at'})}
                          />
                          予約受付日（フォーム送信日）から
                        </label>
                      </div>
                    </div>
                    <div className="flex items-start gap-4">
                      <div className="space-y-2">
                        <Label>何日後に送る</Label>
                        <Select
                          value={String(editingStore.follow_days_after || 7)}
                          onValueChange={(value) => setEditingStore({...editingStore, follow_days_after: parseInt(value)})}
                        >
                          <SelectTrigger className="w-[140px]">
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            {FOLLOW_DAYS_AFTER_OPTIONS.map((days) => (
                              <SelectItem key={days} value={String(days)}>{days === 1 ? '翌日（1日後）' : `${days}日後`}</SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      </div>
                      <div className="space-y-2">
                        <Label>フォロー送信時刻</Label>
                        <Select
                          value={editingStore.follow_time || '12:00'}
                          onValueChange={(value) => setEditingStore({...editingStore, follow_time: value})}
                        >
                          <SelectTrigger className="w-[140px]">
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            {Array.from({ length: 15 }, (_, i) => {
                              const hour = i + 7;
                              const value = `${String(hour).padStart(2, '0')}:00`;
                              return <SelectItem key={value} value={value}>{value}</SelectItem>;
                            })}
                          </SelectContent>
                        </Select>
                      </div>
                    </div>
                    <div className="text-xs text-muted-foreground space-y-1">
                      <p>
                        {(editingStore.follow_base || 'reservation_date') === 'reservation_date' ? '予約日（来店日）' : '予約受付日'}
                        の{editingStore.follow_days_after || 7}日後 {editingStore.follow_time || '12:00'} にフォローメッセージが送信されます
                      </p>
                      <p>※ 送信は毎時 5 分にまとめて行います。設定時刻から 10 分以内に届きます。</p>
                      <p>※ 送信日までに次の予約が入っている方には送りません。次の予約を基準に改めてフォローが予定されます。</p>
                      <p>※ 予約リマインダーと同じ日になる場合はフォローを送りません。</p>
                      <p>※ 有効にすると、今日以降の LINE 予約にもフォローが予定されます。基準日・日数・時刻を変えると未送信の予定も新しい設定で計算し直します。</p>
                    </div>
                    <FollowTemplateEditor
                      storeName={editingStore.name}
                      value={editingStore.follow_template}
                      onChange={(next) => setEditingStore({ ...editingStore, follow_template: next })}
                    />
                  </>
                )}
                </div>
                </div>
              </div>
          )}
          <DialogFooter>
            <Button variant="outline" onClick={() => setShowStoreEditModal(false)}>
                キャンセル
            </Button>
            <Button onClick={handleSaveStore}>
              保存
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* 店舗側手動予約フォームの設定 */}
      <ManualFormSettingsDialog
        open={!!manualSettingsTarget}
        onOpenChange={(v) => { if (!v) setManualSettingsTarget(null); }}
        formId={manualSettingsTarget?.id ?? null}
        formName={manualSettingsTarget?.name}
        onSaved={(saved) => setForms((prev) => prev.map((f) => (f.id === saved.id ? saved : f)))}
      />

      {/* ヒアリングシートから予約フォームを作る */}
      <HearingImportDialog
        open={showHearingImport}
        onOpenChange={setShowHearingImport}
        storeId={storeId}
        storeName={store?.name || ''}
        tenantSlug={tenantSlug}
        initialTab={hearingImportTab}
        onChanged={loadHearingCounts}
        onWallImported={() => setWallPanelKey((k) => k + 1)}
        onRichMenuImported={() => setRichMenuPanelKey((k) => k + 1)}
        forms={forms.map((f) => ({ id: f.id, name: getReservationFormName(f) }))}
        onLotteryImported={(created) => {
          // 一覧（参加数つき）を読み込み直す。作れたときは、LIFF ID を続けて設定できるよう編集画面を開く
          setLotteryRefreshKey((k) => k + 1);
          if (created) handleEditForm(created);
        }}
        onSurveyImported={(created) => {
          setSurveyForms((prev) => [...prev.filter((f) => f.id !== created.id), created]);
          // LIFF ID を続けて設定できるよう、編集画面を開く
          handleEditForm(created);
        }}
        onImported={(created) => {
          setForms((prev) => [...prev.filter((f) => f.id !== created.id), created]);
          setShowCreateForm(false);
          // LIFF ID などを続けて設定できるよう、編集画面を開く
          handleEditForm(created as EditableForm);
        }}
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
            const isSurvey = !isLottery && updatedForm.config && 'questions' in updatedForm.config;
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
                 setSurveyForms(surveyForms.map(f => f.id === savedForm.id ? (savedForm as SurveyForm) : f));
              } else {
                 setForms(forms.map(f => f.id === savedForm.id ? (savedForm as Form) : f));
              }
              toast({
                title: '成功',
                description: 'フォームを保存しました',
              });
            } else {
              const err = await response.json().catch(() => ({}));
              const detail = Array.isArray(err.details) ? `\n${err.details.join('\n')}` : '';
              throw new Error((err.error || '保存に失敗しました') + detail);
            }
          }}
          theme="light"
          userRole="service_admin"
        />
      )}

      {/* フォーム削除確認ダイアログ */}
      {/* フォーム複製タイプ選択ダイアログ */}
      <Dialog open={showDuplicateDialog} onOpenChange={setShowDuplicateDialog}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>フォームを複製</DialogTitle>
            <DialogDescription>
              複製先のフォームタイプを選択してください
            </DialogDescription>
          </DialogHeader>
          <div className="grid grid-cols-2 gap-3 py-4">
            <Button
              variant="outline"
              className="flex flex-col items-center gap-2 h-auto py-4 border-2 hover:border-green-500 hover:bg-green-50 hover:text-green-700 dark:hover:bg-green-950/20 dark:hover:text-green-300"
              onClick={() => handleDuplicateWithType('line')}
            >
              <MessageCircle className="h-6 w-6 text-green-600" />
              <span className="font-medium">LINEフォーム</span>
              <span className="text-xs text-muted-foreground">LIFF経由で利用</span>
            </Button>
            <Button
              variant="outline"
              className="flex flex-col items-center gap-2 h-auto py-4 border-2 hover:border-blue-500 hover:bg-blue-50 hover:text-blue-700 dark:hover:bg-blue-950/20 dark:hover:text-blue-300"
              onClick={() => handleDuplicateWithType('web')}
            >
              <ExternalLink className="h-6 w-6 text-blue-600" />
              <span className="font-medium">Web予約フォーム</span>
              <span className="text-xs text-muted-foreground">ブラウザから直接利用</span>
            </Button>
          </div>
        </DialogContent>
      </Dialog>

      <Dialog open={showDeleteConfirm} onOpenChange={setShowDeleteConfirm}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>フォームを削除</DialogTitle>
            <DialogDescription>
              この操作は取り消せません
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4">
            <p>
Form「{getReservationFormName(forms.find(f => f.id === deletingFormId), '')}」を削除しますか？
                </p>
            <p className="text-sm text-muted-foreground">
                  削除すると、このフォームに関連する予約データも全て削除されます。
                </p>
              </div>
          <DialogFooter>
            <Button variant="outline" onClick={cancelDeleteForm}>
                  キャンセル
            </Button>
            <Button variant="destructive" onClick={confirmDeleteForm}>
              削除する
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* 予約詳細モーダル */}
      <Dialog open={showReservationDetail} onOpenChange={setShowReservationDetail}>
        <DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>予約詳細</DialogTitle>
            <DialogDescription>
              {selectedReservation && (
                <>予約ID: {selectedReservation.id}</>
              )}
            </DialogDescription>
          </DialogHeader>
          {selectedReservation && (
            <div className="space-y-4">
              {/* 基本情報 */}
              <Card>
                <CardHeader>
                  <CardTitle className="text-lg">基本情報</CardTitle>
                </CardHeader>
                <CardContent className="space-y-3">
                  <div className="grid grid-cols-2 gap-4">
                    <div>
                      <Label className="text-sm text-muted-foreground">顧客名</Label>
                      <p className="font-medium">{selectedReservation.customer_name}</p>
                    </div>
                    <div>
                      <Label className="text-sm text-muted-foreground">電話番号</Label>
                      <p className="font-medium">{selectedReservation.customer_phone}</p>
                    </div>
                    {selectedReservation.customer_email && (
                      <div>
                        <Label className="text-sm text-muted-foreground">メールアドレス</Label>
                        <p className="font-medium">{selectedReservation.customer_email}</p>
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
                        <span className={`text-xs px-2 py-0.5 rounded-full font-medium border ${
                          selectedReservation.status === 'confirmed' ? 'bg-blue-50 text-blue-700 border-blue-200' :
                          selectedReservation.status === 'pending' ? 'bg-amber-50 text-amber-700 border-amber-200' :
                          selectedReservation.status === 'cancelled' ? 'bg-red-50 text-red-600 border-red-200' :
                          'bg-green-50 text-green-700 border-green-200'
                        }`}>
                          {selectedReservation.status === 'pending' ? '保留中' :
                           selectedReservation.status === 'confirmed' ? '確認済み' :
                           selectedReservation.status === 'cancelled' ? 'キャンセル' : '完了'}
                        </span>
                      </div>
                    </div>
                    <div>
                      <Label className="text-sm text-muted-foreground">フォーム</Label>
                      <p className="font-medium">
                        {forms.find(f => f.id === selectedReservation.form_id)
                          ? getReservationFormName(forms.find(f => f.id === selectedReservation.form_id))
                          : 'フォーム不明'}
                      </p>
                      <p className="text-xs text-muted-foreground font-mono">{selectedReservation.form_id}</p>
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
                <div className="flex gap-2 pt-2 border-t">
                  {selectedReservation.status !== 'confirmed' && (
                    <Button
                      size="sm"
                      variant="outline"
                      className="text-blue-600 border-blue-200 hover:bg-blue-50"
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
                            setRecentReservations(prev => prev.map(r => r.id === selectedReservation.id ? { ...r, status: 'confirmed' } : r));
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
                    className="text-red-600 border-red-200 hover:bg-red-50"
                    onClick={async () => {
                      if (!confirm('この予約をキャンセルしますか？')) return;
                      try {
                        const res = await fetchWithAuth(`/api/reservations/${selectedReservation.id}`, {
                          method: 'PATCH',
                          headers: { 'Content-Type': 'application/json' },
                          credentials: 'include',
                          body: JSON.stringify({ status: 'cancelled' }),
                        });
                        if (res.ok) {
                          setSelectedReservation({ ...selectedReservation, status: 'cancelled' });
                          setRecentReservations(prev => prev.map(r => r.id === selectedReservation.id ? { ...r, status: 'cancelled' } : r));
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

      {/* Googleカレンダー選択ダイアログ */}
      <Dialog open={calendarPickerOpen} onOpenChange={setCalendarPickerOpen}>
        <DialogContent className="max-w-md overflow-hidden">
          <DialogHeader>
            <DialogTitle>連携するカレンダーを選択</DialogTitle>
            <DialogDescription>
              予約イベントを登録するカレンダーを選んでください。書き込み可能なカレンダーのみ表示しています。
            </DialogDescription>
          </DialogHeader>
          <div className="py-2 min-w-0">
            {loadingCalendarList ? (
              <p className="text-sm text-muted-foreground text-center py-6">読み込み中...</p>
            ) : calendarList.length === 0 ? (
              <p className="text-sm text-muted-foreground text-center py-6">
                書き込み可能なカレンダーが見つかりませんでした
              </p>
            ) : (
              <div className="flex flex-col gap-1.5 max-h-80 overflow-y-auto overflow-x-hidden min-w-0">
                {calendarList.map((cal) => {
                  const selected = cal.id === selectedCalendarId;
                  return (
                    <button
                      key={cal.id}
                      type="button"
                      onClick={() => setSelectedCalendarId(cal.id)}
                      className={`w-full min-w-0 flex items-center gap-3 text-left px-3 py-2.5 rounded-md border transition-colors ${
                        selected ? 'border-primary bg-primary/5' : 'border-border hover:bg-accent/30'
                      }`}
                    >
                      <span
                        className="inline-block w-3 h-3 rounded-full flex-shrink-0"
                        style={{ backgroundColor: cal.backgroundColor || '#9ca3af' }}
                      />
                      <span className="flex-1 min-w-0 overflow-hidden">
                        <span className="flex items-center gap-2 min-w-0">
                          <span className="text-sm font-medium truncate min-w-0">{cal.summary || cal.id}</span>
                          {cal.primary && (
                            <Badge variant="secondary" className="text-[10px] px-1.5 py-0 flex-shrink-0">メイン</Badge>
                          )}
                        </span>
                        <span className="block text-xs text-muted-foreground truncate w-full">{cal.id}</span>
                      </span>
                      {selected && (
                        <span className="text-primary text-sm flex-shrink-0">✓</span>
                      )}
                    </button>
                  );
                })}
              </div>
            )}
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setCalendarPickerOpen(false)} disabled={savingCalendarId}>
              キャンセル
            </Button>
            <Button
              onClick={handleSaveCalendarSelection}
              disabled={
                savingCalendarId ||
                loadingCalendarList ||
                !selectedCalendarId ||
                selectedCalendarId === store?.google_calendar_id
              }
            >
              {savingCalendarId ? '保存中...' : '保存'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Google カレンダー「連携を解除」の確認 */}
      <Dialog open={disconnectConfirmOpen} onOpenChange={(open) => { if (!disconnectingCalendar) setDisconnectConfirmOpen(open); }}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>本当に連携を解除してもいいですか？</DialogTitle>
            <DialogDescription>
              Google カレンダーとの連携を解除します。解除すると、予約フォームの空き状況の表示や、予約の Google カレンダーへの登録ができなくなります。
              元に戻すには、もう一度 Google アカウントで連携し直す必要があります。
              {countFormsWithOwnCalendar(forms.map((f) => f.config)) > 0 && (
                <span className="block mt-2 text-red-600 dark:text-red-400" data-slot="form-calendar-disconnect-note">
                  マイカレンダーを設定している予約フォームが {countFormsWithOwnCalendar(forms.map((f) => f.config))} 件あります。
                  別の Google アカウントで連携し直した場合は、各フォームの編集画面（基本情報）でマイカレンダーを選び直してください。選び直すまで、そのフォームは予約を受け付けられません。
                </span>
              )}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setDisconnectConfirmOpen(false)} disabled={disconnectingCalendar}>
              キャンセル
            </Button>
            <Button
              variant="destructive"
              data-testid="calendar-disconnect-confirm"
              disabled={disconnectingCalendar}
              onClick={async () => {
                await handleDisconnectCalendar();
                setDisconnectConfirmOpen(false);
              }}
            >
              {disconnectingCalendar ? '解除中...' : '解除する'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
