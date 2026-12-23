import type { Form } from './form';
import type { StoreAdminTabId, StoreAdminVisibleOptions } from '@/lib/store-admin-tabs';
import type { FlexContainer, LineFlexTemplate, LineFlexTemplateData } from '@/types/line-flex';

// LINE リマインダーの文面カスタマイズ（未設定 = デフォルト文面）
export interface ReminderTemplate {
  header_title?: string;   // ヘッダーのタイトル（空 = 【予約前日メッセージ】等の自動文言）
  header_color?: string;   // ヘッダー背景色（HEX。空 = #877059）
  body_text?: string;      // 本文（空 = デフォルト本文）。{LINE名} {お名前} {予約日時} {メニュー名} 等を差し込める
  text_color?: string;     // 本文の文字色（HEX。空 = #333333）
  show_details?: boolean;  // 日時・メニュー・担当・お名前の詳細ブロックを表示するか（デフォルト true）
  footer_text?: string;    // 末尾の一言（空 = 「心よりお待ちしております」）
  show_footer?: boolean;   // 末尾の一言を表示するか（デフォルト true）
}

/** LINE フォローメッセージの文面カスタマイズ（リマインダーと同じ形。デフォルト文言だけ異なる） */
export type FollowTemplate = ReminderTemplate;

/** 自動で送るメッセージの種類（予約リマインダー / 当日リマインダー / 直前リマインダー / フォローメッセージ） */
export type MessageDesignKind = 'reminder' | 'same_day' | 'before_time' | 'follow';

/** 「自由に作る」のデザイン（LINE メッセージと同じ テンプレート + 入力値 + 自由編集） */
export interface MessageDesignFlex {
  template: LineFlexTemplate;
  data: LineFlexTemplateData;
  flex_override?: FlexContainer | null;
  alt_text?: string; // 通知・トーク一覧に出る文（差し込み可）
}

/**
 * メッセージ 1 種類ぶんの文面の設定
 * - mode: inherit = 予約リマインダーと同じ（当日・直前だけ。既定）/ simple = かんたん（見出し・色・本文）/ flex = 自由に作る
 * - simple: 当日・直前の「かんたん」の文面（予約リマインダー・フォローは reminder_template / follow_template の列を使う）
 * - payload: 保存時にサーバーが組み立てた送信用メッセージ（差し込みの言葉は入ったまま。送るときに置き換える）
 */
export interface MessageDesign {
  mode: 'inherit' | 'simple' | 'flex';
  simple?: ReminderTemplate | null;
  flex?: MessageDesignFlex | null;
  payload?: Record<string, unknown> | null;
}

export type StoreMessageDesigns = Partial<Record<MessageDesignKind, MessageDesign>>;

/** フォローメッセージの基準日: 予約日（来店日）/ 予約受付日 */
export type FollowBase = 'reservation_date' | 'created_at';

export interface Store {
  id: string;                 // 6文字のランダム文字列 (全環境共通)
  name: string;
  description?: string;
  owner_name: string;
  owner_email: string;
  phone?: string;
  build_number?: number | null; // 構築ナンバー（1〜100。未設定 = null。店舗一覧のカードに表示。src/lib/store-build-number.ts）
  line_official_name?: string | null; // 公式LINE名（未設定 = null。店舗一覧のカードに表示・検索の対象。src/lib/store-line-official-name.ts）
  postal_code?: string;       // 郵便番号（例: 150-0021）。Web 予約のお客様確認メール本文に差し込み
  address?: string;
  website_url?: string;
  logo_url?: string;          // ロゴ画像URL
  theme_color?: string;       // テーマカラー（HEX形式）
  google_calendar_id?: string; // 店舗用GoogleカレンダーID
  /** 'system' = SA作成カレンダー, 'store_oauth' = 店舗連携のGoogleカレンダー */
  google_calendar_source?: 'system' | 'store_oauth';
  line_channel_access_token?: string; // LINEチャネルアクセストークン
  line_channel_id?: string | null;    // LINE ログインチャネル ID（抽選フォームの ID トークン検証用。空 = 環境変数を使用）
  reminder_enabled?: boolean;         // LINEリマインダー送信の有効/無効
  reminder_time?: string;             // リマインダー送信時刻（HH:00形式、デフォルト19:00）
  reminder_days_before?: number;      // リマインダーを予約の何日前に送るか（デフォルト1 = 前日）
  reminder_template?: ReminderTemplate | null; // リマインダー文面のカスタマイズ（null = デフォルト）
  reminder_same_day_enabled?: boolean;  // 当日リマインダー（予約当日の指定時刻に送信。前日などのリマインダーとは独立。既定 false）
  reminder_same_day_time?: string;      // 当日リマインダーの送信時刻（HH:00 形式、既定 09:00）。文面は reminder_template と共通
  reminder_before_time_enabled?: boolean; // 直前リマインダー（予約時間の N 分前に送信。前日・当日とは独立。既定 false）
  reminder_before_time_minutes?: number;  // 直前リマインダーの「何分前」（REMINDER_BEFORE_TIME_OPTIONS。既定 60）。文面は reminder_template と共通
  follow_enabled?: boolean;           // LINE フォローメッセージの有効/無効（既定 false）
  follow_base?: FollowBase;           // 基準日（既定 'reservation_date'）
  follow_days_after?: number;         // 基準日から何日後に送るか（1〜60。既定 7）
  follow_time?: string;               // 送信時刻（HH:00 形式、既定 12:00）
  follow_template?: FollowTemplate | null; // フォロー文面のカスタマイズ（null = デフォルト）
  message_designs?: StoreMessageDesigns | null; // リマインダー 3 種類・フォローの文面の設定（当日・直前の個別の文面 / 自由に作るデザイン。null = 今までどおり）
  admin_visible_tabs?: StoreAdminTabId[] | null; // 店舗管理者に表示するタブ（null = すべて表示。上位管理者には常に全表示）
  admin_visible_options?: StoreAdminVisibleOptions | null; // タブ内の項目単位の表示設定（未設定キーは親タブに連動）
  created_at: string;
  updated_at: string;
  status: 'active' | 'inactive';
}

export interface StoreWithForms extends Store {
  forms: Form[];
  total_forms: number;
  active_forms: number;
}
