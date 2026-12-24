import type { MenuDayWindow, MenuPeriod, MenuWindowDayKey } from '@/lib/menu-availability';
// メニュー / オプションが選択されたときにフォーム上へ表示される追加質問
// （詳細設定のカスタムフィールドと同じ回答タイプをサポート）
// 回答タイプ（カスタムフィールド / 追加質問 共通）。address = 住所入力（郵便番号から町名までを自動入力。値は 1 つの文字列。src/lib/address-field.ts）。birthday = 誕生日選択（年 / 月 / 日を別々のプルダウンで選択。値は "YYYY-MM-DD"）
export type CustomFieldType = 'text' | 'textarea' | 'radio' | 'checkbox' | 'date' | 'datetime' | 'birthday' | 'address' | 'select';

// ドロップダウン選択（select）の検索・絞り込み機能（純粋ロジック: src/lib/searchable-select.ts）
import type { SelectSearchSettings } from '@/lib/searchable-select';
import type { ChoiceSize, ChoiceStyle } from '@/lib/choice-style';
import type { CategoryContentBlock } from '@/lib/category-content-blocks';

/**
 * 選択肢（メニュー / サブメニュー / オプション / カスタム項目・追加質問・アンケートの選択肢）が選ばれた状態で
 * フォームが送信されたとき、LINE トークへ追加で送る固定テキスト（基本情報の「2 通目のメッセージ」と同じ形）。
 * 1 回の送信で送れるのは本文を含めて最大 5 通（純粋ロジック: src/lib/extra-messages.ts）
 */
export interface OptionExtraMessage {
  enabled: boolean;
  text: string;
}

export interface AdditionalQuestion {
  id: string;
  type: CustomFieldType;
  title: string;
  required: boolean;
  options?: Array<{
    label: string;
    value: string;
    // この選択肢が選ばれた状態で送信されたときに LINE トークへ追加で送るメッセージ
    extra_message?: OptionExtraMessage;
    // この選択肢が選ばれたときだけ表示する追加質問（追加質問の追加質問。深さは ADDITIONAL_QUESTION_MAX_DEPTH 段まで。src/lib/additional-question-tree.ts）
    additional_questions?: AdditionalQuestion[];
  }>;
  placeholder?: string;
  // radio / checkbox の表示形式（未設定 = ボタン式。'checkbox' = チェックボックス式 1 列）と大きさ（未設定 = 中）。純粋ロジック: src/lib/choice-style.ts
  choice_style?: ChoiceStyle;
  choice_size?: ChoiceSize;
  // checkbox（複数選択）で選べる数の上限（未設定 = 制限なし。src/lib/max-select.ts）
  max_select?: number;
  // 選択したボタン（メニュー / オプション / カスタム項目の選択肢）のすぐ下に表示する（既定 false = 項目の後ろにまとめて表示）
  show_below_choice?: boolean;
}

// メニューオプションの型定義
/** オプションのオプション（追加のオプション）1 件。料金・所要時間は合計に上乗せされる */
export interface MenuSubOption {
  id: string;
  name: string;
  price: number;
  duration: number;          // 分単位
  description?: string;
  hide_price?: boolean;
  hide_duration?: boolean;
  price_max?: number;        // 料金の上限（price より大きいときだけ「¥5,000〜¥7,000」と出す。src/lib/price-range.ts）
  price_label?: string;      // 料金の表示を自由に書く（あればこちらを出す。計算には使わない）
}

export interface MenuOption {
  id: string;
  name: string;
  price: number;
  duration: number;          // 分単位
  description?: string;
  is_default?: boolean;      // デフォルトで選択されるか
  required?: boolean;        // このメニューを選んだら、このオプションを必ず選ぶ（src/lib/required-options.ts）
  hide_price?: boolean;      // 料金を非表示にするか
  price_max?: number;        // 料金の上限（price より大きいときだけ「¥5,000〜¥7,000」と出す。src/lib/price-range.ts）
  price_label?: string;      // 料金の表示を自由に書く（あればこちらを出す。計算には使わない）
  hide_duration?: boolean;   // 所要時間を非表示にするか
  // 対応時間設定: ON なら選択時に指定時間帯のみ予約カレンダーで〇になる（時間帯外は✕）
  time_window_enabled?: boolean;
  time_window_start?: string;   // "09:00"
  time_window_end?: string;     // "15:00"
  // 対応時間設定を曜日ごと（+ 祝日）に決める（weekday のとき time_window_days を使う。src/lib/menu-availability.ts）
  time_window_mode?: 'all' | 'weekday';
  time_window_days?: Partial<Record<MenuWindowDayKey, MenuDayWindow>>;
  // 予約フォームに表示する期間（期間の外ではフォームに出さない。from / until = "YYYY-MM-DDTHH:MM"・日本時間）
  display_period?: MenuPeriod;
  // 予約できる日（予約日）の期間（項目は出したまま、カレンダーで選べる日を絞る。from / until = "YYYY-MM-DD"）
  booking_period?: MenuPeriod;
  // 同時刻に予約できる枠数（ON のとき、この項目を選んだ予約が同じ時間に capacity_count 件入ると ✕。src/lib/menu-capacity.ts）
  capacity_enabled?: boolean;
  capacity_count?: number;
  capacity_mode?: 'with_total' | 'own';  // メニューだけ。own = このメニューの枠数だけで決める（全体の枠数を見ない）
  additional_questions?: AdditionalQuestion[];  // 選択時に表示される追加質問
  extra_message?: OptionExtraMessage;  // 選択した状態で送信されたときに LINE トークへ追加で送るメッセージ
  // オプションのオプション（このオプションを選んだときに、さらに選べる追加のオプション。src/lib/sub-options.ts）
  sub_options?: MenuSubOption[];
  sub_options_mode?: 'multiple' | 'single';  // multiple = 複数選べる（既定）/ single = 1 つだけ
  sub_options_required?: boolean;             // true = 親を選んだら 1 つ以上選ぶ必要がある
  sub_options_label?: string;                 // 追加のオプション欄の見出し（空 = 追加オプション）
  sub_options_hint?: string;                  // 見出しの横の補足（空 = 「複数選べます」/「1つ選べます」）
  sub_options_hint_hidden?: boolean;          // true = 補足を出さない
}

// サブメニューの型定義
export interface SubMenuItem {
  id: string;
  name: string;
  price: number;
  duration: number;          // 分単位
  description?: string;
  image?: string;            // 画像URL
  hide_price?: boolean;      // 料金を非表示にするか
  price_max?: number;        // 料金の上限（price より大きいときだけ「¥5,000〜¥7,000」と出す。src/lib/price-range.ts）
  price_label?: string;      // 料金の表示を自由に書く（あればこちらを出す。計算には使わない）
  hide_duration?: boolean;   // 所要時間を非表示にするか
  extra_message?: OptionExtraMessage;  // 選択した状態で送信されたときに LINE トークへ追加で送るメッセージ
}

// 予約フォームの型定義
export interface MenuItem {
  id: string;
  name: string;
  price?: number;            // サブメニュー使用時は任意
  duration?: number;         // サブメニュー使用時は任意
  description?: string;
  image?: string;            // 画像URL
  category_id?: string;      // カテゴリー構造の場合のみ必要
  treatment_id?: string;     // treatmentId対応
  image_url?: string;        // 画像URL（旧）
  image_name?: string;       // 画像ファイル名（旧）
  gender_filter?: 'male' | 'female' | 'both';  // 性別フィルター
  options?: MenuOption[];    // メニューオプション
  options_required?: boolean; // このメニューを選んだら、メニューオプションを 1 つ以上選ぶ（src/lib/required-options.ts）
  options_heading?: string;   // このメニューのオプション欄の見出し（空 = 全体の見出し。src/lib/menu-headings.ts）
  has_submenu?: boolean;     // サブメニューを使用するかどうか
  sub_menu_items?: SubMenuItem[];  // サブメニュー項目
  hide_price?: boolean;      // 料金を非表示にするか
  price_max?: number;        // 料金の上限（price より大きいときだけ「¥5,000〜¥7,000」と出す。src/lib/price-range.ts）
  price_label?: string;      // 料金の表示を自由に書く（あればこちらを出す。計算には使わない）
  hide_duration?: boolean;   // 所要時間を非表示にするか
  // 対応時間設定: ON なら選択時に指定時間帯のみ予約カレンダーで〇になる（時間帯外は✕）
  time_window_enabled?: boolean;
  time_window_start?: string;   // "09:00"
  time_window_end?: string;     // "15:00"
  // 対応時間設定を曜日ごと（+ 祝日）に決める（weekday のとき time_window_days を使う。src/lib/menu-availability.ts）
  time_window_mode?: 'all' | 'weekday';
  time_window_days?: Partial<Record<MenuWindowDayKey, MenuDayWindow>>;
  // 予約フォームに表示する期間（期間の外ではフォームに出さない。from / until = "YYYY-MM-DDTHH:MM"・日本時間）
  display_period?: MenuPeriod;
  // 予約できる日（予約日）の期間（項目は出したまま、カレンダーで選べる日を絞る。from / until = "YYYY-MM-DD"）
  booking_period?: MenuPeriod;
  // 同時刻に予約できる枠数（ON のとき、この項目を選んだ予約が同じ時間に capacity_count 件入ると ✕。src/lib/menu-capacity.ts）
  capacity_enabled?: boolean;
  capacity_count?: number;
  capacity_mode?: 'with_total' | 'own';  // メニューだけ。own = このメニューの枠数だけで決める（全体の枠数を見ない）
  additional_questions?: AdditionalQuestion[];  // 選択時に表示される追加質問
  extra_message?: OptionExtraMessage;  // 選択した状態で送信されたときに LINE トークへ追加で送るメッセージ
  // ↓ カテゴリー共通オプション（MenuCategory.options）として使うときだけ意味を持つ
  // オプションのオプション（このオプションを選んだときに、さらに選べる追加のオプション。src/lib/sub-options.ts）
  sub_options?: MenuSubOption[];
  sub_options_mode?: 'multiple' | 'single';  // multiple = 複数選べる（既定）/ single = 1 つだけ
  sub_options_required?: boolean;             // true = 親を選んだら 1 つ以上選ぶ必要がある
  sub_options_label?: string;                 // 追加のオプション欄の見出し（空 = 追加オプション）
  sub_options_hint?: string;                  // 見出しの横の補足（空 = 「複数選べます」/「1つ選べます」）
  sub_options_hint_hidden?: boolean;          // true = 補足を出さない
}

export interface MenuCategory {
  id: string;
  name: string;
  display_name: string;      // ◆ブライダルコース◆形式
  image?: string;            // カテゴリー画像URL（予約フォームのカテゴリー見出し下に表示）
  menus: MenuItem[];
  options: MenuItem[];       // オプションメニュー
  options_heading?: string;  // このカテゴリーの共通オプション欄の見出し（空 = 全体の見出し。src/lib/menu-headings.ts）
  selection_mode: 'single' | 'multiple';
  gender_condition?: 'male' | 'female' | 'all';  // 性別による表示条件
  // このカテゴリーのメニュー欄 / 共通オプション欄に置くテキスト・画像ブロック（src/lib/category-content-blocks.ts）
  content_blocks?: CategoryContentBlock[];
}

export interface VisitOption {
  id: string;
  label: string;             // "1回目〈30分〉"
  duration: number;
  price: number;
  is_default?: boolean;
}

export interface BusinessHours {
  [key: string]: {
    open: string;
    close: string;
    closed: boolean;
  };
}

// 臨時営業日: 特定の日付を、曜日設定が定休でも指定時間で受付する
export interface SpecialBusinessDay {
  date: string;   // "YYYY-MM-DD"
  open: string;   // "09:00"
  close: string;  // "18:00"
}

// 条件付き予約受付開始時間: 「現在時刻が from_time 以降（until_time より前）なら min_days 日後の start_time から」。
// 予約受付開始日（min_advance_days）と合わせていちばん先になるものを採用。純粋ロジックは src/lib/advance-rules.ts
export interface ConditionalAdvanceRule {
  id: string;
  from_time?: string;    // "HH:MM" 現在時刻がこれ以降のとき適用（未設定 = 条件なし）
  until_time?: string;   // "HH:MM" 現在時刻がこれより前のとき適用（未設定 = 条件なし）
  min_days: number;      // 何日後から（0 = 当日）
  start_time?: string;   // その日の "HH:MM" から（未設定 = 営業開始から）
}

// ---- 宿泊モード（booking_mode = 'stay'。純粋ロジックは src/lib/stay-pricing.ts / src/lib/stay-availability.ts）----
// 宿泊人数の区分（店舗が自由に作る。例: 6歳以上 / 0〜5歳 / 小学生）
export interface StayGuestCategory {
  id: string;
  label: string;                                   // フォームに出す見出し
  charge: 'adult' | 'free' | 'fixed_per_night';    // 有料人数に数える / 無料 / 1 人 1 泊 price 円を加算
  price?: number;                                  // fixed_per_night のときの 1 人 1 泊の加算額
  min: number;                                     // 選べる最小
  max: number;                                     // 選べる最大
  counts_toward_capacity: boolean;                 // 定員に数える
}

// 料金表: by_count = 有料人数ごとの 1 泊料金 / per_person = 1 人あたり単価 × 有料人数
export interface StayRateTable {
  id: string;
  name: string;
  mode: 'by_count' | 'per_person';
  prices: { [count: string]: number };             // by_count: "1": 14000, "2": 20000 …
  per_person_price?: number;                       // per_person
  extra_person_price?: number;                     // by_count で表の最大人数を超えた 1 人あたりの加算（未設定 = 受けない）
}

export interface StaySeason {
  id: string;
  name: string;
  start: string;          // "YYYY-MM-DD"（含む）
  end: string;            // "YYYY-MM-DD"（含む）
  rate_table_id: string;
}

export interface StayLongStayDiscount {
  min_nights: number;                              // この泊数以上で適用
  type: 'percent' | 'per_night' | 'total';         // 合計の % 引き / 1 泊あたり value 円引き / 合計から value 円引き
  value: number;
}

export interface StayPricing {
  rate_tables: StayRateTable[];                    // 最低 1 つ
  default_rate_table_id: string;                   // どの条件にも当たらない夜に使う料金表
  weekday_rate_table_ids?: { [dow: string]: string };  // "0"〜"6" → 料金表 ID（未設定の曜日は基本）
  holiday_eve_rate_table_id?: string;              // 翌日が祝日の夜
  holiday_rate_table_id?: string;                  // 祝日当日の夜
  seasons?: StaySeason[];                          // 期間は重ならない（保存時に拒否）
  date_rate_table_ids?: Array<{ date: string; rate_table_id: string }>;  // 特定日（最優先）
  long_stay_discounts?: StayLongStayDiscount[];
}

export interface StaySettings {
  check_in_time: string;                           // "15:00"（お客様は選ばない）
  check_out_time: string;                          // "10:00"
  check_in_time_options?: string[];                // 設定するとお客様がチェックイン時刻を選ぶ（空 = 固定表示）
  min_nights: number;                              // 既定 1
  max_nights: number;                              // 0 = 無制限
  room_count: number;                              // 同じ夜に受けられる数。既定 1
  closed_weekdays?: number[];                      // 休業の曜日（0=日〜6）。その夜は泊まれない
  closed_dates?: string[];                         // 休業の特定日 "YYYY-MM-DD"
  closed_ranges?: Array<{ start: string; end: string; label?: string }>;  // 休業の期間（両端含む）
  total_capacity?: number;                         // 定員（counts_toward_capacity の区分の合計上限。未設定 = 各区分の max の合計）
  guest_categories: StayGuestCategory[];           // 最低 1 つ（charge = 'adult' を 1 つ以上）
  pricing: StayPricing;
  show_price_on_calendar: boolean;                 // 既定 true（false = ◯ / 空室なし のみ）
  price_note?: string;                             // 料金の注記（税込・1 室あたり 等）
  block_calendar_ids?: string[];                   // 空き判定に含める追加の Google カレンダー ID（他媒体の iCal を購読したカレンダー等）
}

// 段階式キャンセル料（純粋ロジックは src/lib/cancel-rules.ts の resolveCancelFee）
export interface CancelFeeTier {
  days_before: number;    // チェックイン日（予約日）の何日前から（日付差。例: 7）
  until_time?: string;    // "HH:MM" その日の何時まで（未設定 = その日いっぱい）
  percent: number;        // 0〜100
}

// スタッフごとの「希望日時設定」: カレンダー表示モードの受付時間・予約ルールをスタッフ単位で上書きする。
// 各項目は undefined = フォーム（営業時間・ルールタブ）の設定を使う。純粋ロジックは src/lib/staff-schedule.ts
export interface StaffScheduleSettings {
  business_hours?: BusinessHours;                 // 営業時間設定（曜日別）
  holiday_hours?: { enabled: boolean; open: string; close: string };  // 祝日の営業時間
  special_business_days?: SpecialBusinessDay[];   // 臨時営業日
  blocked_times?: string[];                       // デフォルトで✕にする時間帯（blocked_time_weekdays とセット）
  blocked_time_weekdays?: { [time: string]: number[] };
  time_interval?: 10 | 15 | 20 | 30 | 45 | 60 | 120;
  extra_minutes?: number[];
  min_advance_days?: number;                      // 予約受付開始日
  min_advance_hours?: number;                     // 予約受付開始時間
  conditional_advance_rules?: ConditionalAdvanceRule[];  // 条件付き予約受付開始時間設定
  advance_booking_days?: number;                  // 事前予約可能日数
  holidays_as_closed?: boolean;                   // 祝日を予約不可にする（excluded_holiday_types とセット）
  excluded_holiday_types?: string[];
  allow_exceed_business_hours?: boolean;          // 営業時間を超える予約を許可
}

// 店舗側手動予約フォーム（スタッフの代理登録）だけに効く設定。正規化・既定値は src/lib/manual-form-settings.ts
export interface ManualFormSettings {
  show_customer_name?: boolean;     // 既定 true（未設定 = 表示）
  require_customer_name?: boolean;  // 既定 true（false = 任意）
  show_customer_phone?: boolean;    // 既定: 通常フォームの show_customer_phone に従う
  require_customer_phone?: boolean; // 既定 true（false = 任意）
  // 手動予約での「同一ユーザーの同時予約数の上限」。未設定 = 制限なし（予約フォームの上限は手動予約には掛けない）
  max_concurrent_reservations_per_user?: number;
  continuous_booking?: boolean;     // 登録のあと「同じお客様で続けて登録する」を出す（既定 true）
  ignore_booking_period?: boolean;  // 受付期間の制限（事前予約可能日数・予約受付開始日 / 時間・条件付き）を外す
  ignore_business_hours?: boolean;  // 営業時間外・定休日・祝日・✕にする時間帯も選べる
  hours_open?: string;              // ↑ のとき選べる時間の範囲（"HH:00"。未設定 = 営業時間のいちばん広い範囲）
  hours_close?: string;
  skip_required?: boolean;          // メニュー・カスタム項目などの必須チェックをしない
  allow_full_slots?: boolean;       // 満席（✕）の時間にも登録できる
}

export interface FormConfig {
  basic_info: {
    form_name: string;
    store_name: string;
    liff_id?: string;  // オプショナル：Web予約フォームの場合は不要
    theme_color: string;
    logo_url?: string;
    notice?: string;   // フォーム上部に表示する注意書き（任意）
    // 注意書きの下に表示するリンクボタン（例: ホームページ / tel:電話番号）
    notice_buttons?: Array<{
      id: string;
      label: string;   // ボタン名
      url: string;     // リンク先（https:// / tel: / mailto: など）
    }>;
    // フォーム送信時に LIFF が 2 通目に流すテキスト（公式 LINE の完全一致応答メッセージ用）
    second_message?: {
      enabled: boolean;
      text: string;
    };
    // LINE フォーム（form_type: 'line'）を公式 LINE（LINE アプリ内）以外のブラウザで開いたとき、
    // 案内画面を表示して予約を受け付けない（デフォルト true。web フォーム・プレビュー・店舗側手動予約では無効）
    line_only?: boolean;
    // フォームのデザイン（未設定 = 標準。src/lib/form-designs.ts）
    form_design?: {
      id: 'default' | 'polish' | 'salon' | 'pop' | 'minimal' | 'cards' | 'app';
      use_theme_color?: boolean;  // デザインの色ではなく、テーマカラーをメインの色に使う
    };
    // このフォームと連携するマイカレンダー（未設定 / OFF = 店舗のカレンダー。src/lib/form-calendar.ts）
    form_calendar?: {
      enabled: boolean;
      calendar_id: string;
      calendar_name?: string;
      include_store_calendar?: boolean;  // 店舗のカレンダーの予定も空きの判定に数える
    };
    // 「予約する」ボタンの文言（未設定 / 空は既定の「予約する」。店舗側手動予約フォームでは使わない）
    submit_button_label?: string;
    // 送信完了後（LINE メッセージ送信成功後）に表示するメッセージ（未設定 / 空は既定の「当日キャンセルは無いようにお願いいたします。」）
    complete_message?: string;
    // 送信完了後のメッセージを表示するか（未設定 = 表示する。OFF のときだけ false を保存）
    complete_message_enabled?: boolean;
    // メッセージを表示しないとき、送信後にフォームを閉じるか（未設定 = 閉じる。閉じないときだけ false を保存。メッセージを表示するときは常に閉じる）
    close_after_submit?: boolean;
  };
  
  visit_options: VisitOption[];
  
  gender_selection: {
    enabled: boolean;           // 性別選択を有効にするか
    required: boolean;          // 性別選択を必須にするか
    options: Array<{
      value: 'male' | 'female';
      label: string;           // "男性", "女性"
    }>;
  };
  
  visit_count_selection: {
    enabled: boolean;           // ご来店回数選択を有効にするか
    required: boolean;          // ご来店回数選択を必須にするか
    label?: string;             // フォームに表示する見出し（空 / 未設定 = 「ご来店回数」。ご予約内容・LINE メッセージ・メールにも使う）
    // 選択するまでカテゴリーとメニューを非表示にする（未設定 = true。ご来店回数選択が ON のときだけ意味を持つ）
    hide_menu_until_selected?: boolean;
    options: Array<{
      value: string;            // "first", "repeat"
      label: string;            // "初回", "2回目以降"（編集可能）
      duration?: number;        // 追加所要時間（分）。選択時に合計時間・カレンダーイベントの長さへ加算
      // カテゴリーごとの追加所要時間（そのカテゴリーのメニュー・オプションを選んだときだけ加算。src/lib/visit-duration.ts）
      category_durations?: Array<{ category_ids: string[]; duration: number }>;
      hidden_menu_ids?: string[];   // この選択肢のとき非表示にするメニューID（空 = 全表示）
      hidden_option_ids?: string[]; // この選択肢のとき非表示にするオプションID
      hidden_custom_field_ids?: string[]; // この選択肢のとき非表示にするカスタムフィールドID（空 = 全表示）
    }>;
  };
  
  coupon_selection: {
    enabled: boolean;           // クーポン利用選択を有効にするか
    coupon_name?: string;       // クーポン名（例：「2周年記念」）
    options: Array<{
      value: 'use' | 'not_use';
      label: string;            // "利用する", "利用しない"
    }>;
  };
  
  // 店舗側手動予約フォーム（スタッフ用）だけに適用する設定。通常の予約フォームには影響しない（src/lib/manual-form-settings.ts）
  manual_form_settings?: ManualFormSettings;
  custom_fields?: Array<{
    id: string;
    type: CustomFieldType;
    title: string;
    required: boolean;
    options?: Array<{
      label: string;
      value: string;
      // ふりがな（任意）。ドロップダウン選択の検索・絞り込み機能で五十音の判定と名前検索に使う
      kana?: string;
      // この選択肢が選ばれたときに表示される追加質問（アンケートの追加質問と同じ考え方。入れ子は不可）
      additional_questions?: AdditionalQuestion[];
      // この選択肢が選ばれた状態で送信されたときに LINE トークへ追加で送るメッセージ
      extra_message?: OptionExtraMessage;
      // この選択肢を選んで予約した人（予約に紐付いた顧客）に付与するタグ（アンケートの選択肢タグと同じ）
      tags?: string[];
    }>;
    placeholder?: string;
    // radio / checkbox の表示形式（未設定 = ボタン式。'checkbox' = チェックボックス式 1 列・行全体をタップ）と大きさ（未設定 = 中）
    choice_style?: ChoiceStyle;
    choice_size?: ChoiceSize;
    // 入力/選択内容を端末の localStorage に保存し、再訪時に復元する（他ユーザーには共有されない）
    restore_enabled?: boolean;
    // type = 'select' のとき: 名前検索 + 五十音ボタンで絞り込み、「不明」を独立したボタンで表示する（選択肢が多いとき用）
    select_search?: SelectSearchSettings;
    // 表示位置の変更（未設定 = 標準の位置。anchor は画像orテキスト設置と同じセクション指定）
    placement?: { anchor: string; position: 'above' | 'below' };
    // フォームを開いたときは非表示にし、show_triggers が成立したら表示する（非表示の間は必須チェック・送信内容の対象外）
    hidden_by_default?: boolean;
    // 表示トリガー。value は対象の ID / 選択肢の value。
    // type = 'custom_field' は「別のカスタム項目（field_id）で value の選択肢が選ばれていたら」（その項目が非表示なら不成立）
    show_triggers?: Array<{
      type: 'visit_count' | 'menu' | 'option' | 'staff' | 'gender' | 'coupon' | 'custom_field';
      value: string;
      field_id?: string;
    }>;
    // 複数トリガーの判定（未設定 = 'any' = いずれか 1 つでも成立で表示。'all' = すべて成立で表示）
    show_triggers_mode?: 'any' | 'all';
    // 項目に添える画像（https の URL）と位置（未設定 = 'above' = 質問名の上。'middle' = 質問名と入力欄の間、'below' = 入力欄の下）
    image_url?: string;
    image_position?: 'above' | 'middle' | 'below';
    // 質問名の下に表示する説明テキスト（[color=#xxxxxx]〜[/color] タグで部分文字色に対応）
    description?: string;
    // 回答欄の下に表示するリンクボタン（注意書きのリンクボタンと同じ見た目）
    link_buttons?: Array<{
      id: string;
      label: string;   // ボタン名
      url: string;     // リンク先（https:// / tel: / mailto: など）
    }>;
  }>;
  
  menu_structure: {
    structure_type: 'category_based' | 'simple';
    categories: MenuCategory[];
    menus?: MenuItem[];  // Simple structure用のメニューリスト
    allow_cross_category_selection?: boolean;  // カテゴリーまたいでの複数選択を許可
    // 複数選択できるメニューの上限（allow_cross_category_selection が ON のとき。未設定 = 3。1 以上）
    max_cross_category_selections?: number;
    display_options: {
      show_price: boolean;
      show_duration: boolean;
      show_description: boolean;
      show_treatment_info: boolean;  // 治療説明表示
      // メニュー/オプション/サブメニューをタップしたときの詳細モーダル（説明・画像）を出さない
      hide_detail_popup?: boolean;
      // メニューボタン上の画像: hidden=ボタンには出さない（従来。詳細モーダルのみ）/ thumbnail=ボタンの左側に小さく表示
      menu_image_display?: 'thumbnail' | 'hidden';
      // フォームの見出し文言（空 / 未設定 = 既定。src/lib/menu-headings.ts）
      menu_heading?: string;     // メニュー欄の見出し（既定「メニューをお選びください」）
      options_heading?: string;  // メニュー直下のオプション / カテゴリー共通オプションの見出し（既定「オプション」）
      // 見出しの下に表示するテキスト（[color=#rrggbb] の色タグ可）/ 画像（https のみ）/ 両方あるときの並び順（既定 text_image）
      menu_heading_text?: string;
      menu_heading_image?: string;
      menu_heading_order?: 'text_image' | 'image_text';
      options_heading_text?: string;     // メニュー直下・カテゴリー共通の両方のオプション欄に同じ内容が出る
      options_heading_image?: string;
      options_heading_order?: 'text_image' | 'image_text';
    };
  };
  
  calendar_settings: {
    business_hours: BusinessHours;
    // 予約受付開始日: 何日後から予約可能か（0 = 当日から、1 = 翌日から。未設定 = 0）。カレンダー/第三希望日時の両モードに適用
    min_advance_days?: number;
    // 予約受付開始時間: 現在時刻から何時間後以降のみ予約可能か（0 = 制限なし）。両モードに適用
    min_advance_hours?: number;
    // 条件付き予約受付開始時間設定（現在時刻の条件 → N 日後の◯時から）。両モードに適用
    conditional_advance_rules?: ConditionalAdvanceRule[];
    advance_booking_days: number;
    google_calendar_url?: string;
    // 日時選択モード
    booking_mode?: 'calendar' | 'multiple_dates' | 'stay';  // カレンダー表示 / 第三希望日時選択 / 宿泊（チェックイン〜チェックアウト）
    // 宿泊モード専用の設定（normalizeForm が sanitizeStaySettings で補完。他モードでも保持）
    stay_settings?: StaySettings;
    // 予約イベントの色（Google Calendar の colorId '1'〜'11'。空/未設定 = カレンダーの既定色）
    event_color_id?: string;
    // カレンダー表示モードの時間間隔（分）。デフォルト 30
    time_interval?: 10 | 15 | 20 | 30 | 45 | 60 | 120;
    // 追加で表示する分（0〜59）。時間間隔の行に加えて、営業時間内の毎時この分の行も表示する（例: [10] → 09:10, 10:10, …）
    extra_minutes?: number[];
    // 店舗側手動予約フォームの生成時にだけ立つ内部フラグ（manual_form_settings から算出。保存はしない）
    customer_name_optional?: boolean;
    customer_phone_optional?: boolean;
    // デフォルトで✕にする時間帯（"HH:MM"）。カレンダー表示モードで該当スロットを常に✕にする
    blocked_times?: string[];
    // ✕にする時間帯の曜日指定: 時刻("HH:MM") → 適用する曜日(0=日〜6=土)の配列。
    // エントリが無い時刻は全曜日✕（既存挙動）。空配列は無効値として全曜日扱い
    blocked_time_weekdays?: { [time: string]: number[] };
    // 祝日を予約不可（✕）にする（false / 未設定 = OFF、既存挙動）
    holidays_as_closed?: boolean;
    // マスタートグル ON 時に ✕ にしない祝日タイプの ID 配列（空配列 = 全祝日 ✕）
    excluded_holiday_types?: string[];
    // 祝日の営業時間（カレンダー表示モード）。enabled のとき祝日は曜日設定より優先して
    // この時間で受付する。OFF = 曜日の設定に従う（既存挙動）。
    // 「祝日を予約不可にする」とは独立の機能で、予約不可設定が優先される
    holiday_hours?: {
      enabled: boolean;
      open: string;    // "09:00"
      close: string;   // "18:00"
    };
    // 臨時営業日（カレンダー表示モード）。指定した日付は曜日設定が定休でも、
    // 「祝日を予約不可にする」の対象祝日でも、この時間で受付する（曜日・祝日設定より優先）
    special_business_days?: SpecialBusinessDay[];
    // 第三希望日時モード用設定
    multiple_dates_settings?: {
      time_interval: 10 | 15 | 20 | 30 | 45 | 60 | 120;   // 時間間隔（分）
      extra_minutes?: number[];           // 追加で表示する分（0〜59）。時間選択の選択肢に毎時この分を追加
      blocked_times?: string[];           // デフォルトで✕にする時間帯（"HH:MM"）。時間選択の選択肢から除外
      // ✕にする時間帯の曜日指定: 時刻 → 適用曜日(0=日〜6=土)。エントリ無し = 全曜日（既存挙動）
      blocked_time_weekdays?: { [time: string]: number[] };
      date_range_days: number;            // 選択可能日数（本日から何日後まで）
      required_choices?: number[];        // 必須にする希望日時（1〜3）。未設定 = [1,2,3]（全て必須）。第一希望(1)は常に必須
      exclude_weekdays: number[];         // 除外曜日 (0:日曜, 1:月曜, ...) - レガシー互換
      start_time: string;                 // 開始時間 "09:00" - レガシー互換
      end_time: string;                   // 終了時間 "18:00" - レガシー互換
      weekday_hours?: {                   // 曜日別の時間設定（優先）
        [key: string]: {                  // "0":日曜 ~ "6":土曜 (getDay() 形式)
          open: string;                   // "09:00"
          close: string;                  // "18:00"
          closed: boolean;                // 定休日
          custom?: boolean;               // カスタム受付時間（自由入力の時間帯を選択肢にする）
          custom_slots?: string[];        // 例: ["10:00~12:00", "16:00以降"]
          // 通常の時間リストに差し込む追加の時間帯（例: 午前中 / 午後 / 16:00以降）。
          // after: 'start' = 先頭、'end' = 末尾、'HH:MM' = その時刻の直後（その時刻が✕で消えている場合は次の時刻の前）
          extra_slots?: Array<{ label: string; after: string }>;
        };
      };
      // 祝日の受付時間。enabled のとき祝日は曜日設定より優先してこの時間で受付する
      // （OFF = 曜日の設定に従う。「祝日を予約不可にする」が ON の場合はそちらが優先）
      holiday_hours?: {
        enabled: boolean;
        open: string;                     // "09:00"
        close: string;                    // "18:00"
        custom?: boolean;                 // カスタム受付時間（自由入力の時間帯を選択肢にする）
        custom_slots?: string[];          // 例: ["10:00~12:00", "16:00以降"]
        extra_slots?: Array<{ label: string; after: string }>;  // 曜日別と同じ「追加の時間帯」
      };
      // 臨時営業日（第三希望日時モード）。曜日・祝日設定より優先してこの時間で受付する
      special_business_days?: SpecialBusinessDay[];
      // 表示する希望日時（1〜3）。未設定 = 全て表示。非表示の希望は必須選択でも送信時に無視される
      visible_choices?: number[];
    };
    allow_exceed_business_hours?: boolean;  // 営業時間超過の予約を許可
    // 同時刻に何件のイベントがあれば予約不可にするか（1以上）。デフォルト1（1件で埋まる）
    max_concurrent_events?: number;
    // 予約が一定数で△で表示する（カレンダー表示モード・同時刻に埋まるイベント数が 2 以上のとき）。
    // 重なる予定が count 件以上・max_concurrent_events 件未満の時間帯を △（予約はできる）で表示。src/lib/slot-mark.ts
    few_left_mark?: { enabled: boolean; count: number; label?: string };
    // 予約フォームで回数券を使う（未設定 = OFF。LINE フォーム × カレンダー表示モードだけ。src/lib/ticket-booking.ts）
    ticket_booking?: { enabled: boolean };
    // 空き待ち（キャンセル待ち）。未設定 = OFF。LINE フォーム × カレンダー表示モードだけ（src/lib/waitlist.ts）
    waitlist?: {
      enabled: boolean;
      max_per_user: number;
      deadline_hours: number;
      /** 夜間に送らない（日本時間の start 時 〜 end 時の前まで） */
      quiet_hours?: { enabled: boolean; start: number; end: number };
      /** 通知の文面（空 = 既定）。`{日時}` `{メニュー}` `{店名}` `{予約URL}` を差し込める */
      messages?: { registered?: string; slot_opened?: string; slot_filled?: string };
    };
    // 同一ユーザーが同時に持てる未来予約の最大数（0以下/未設定 = 制限なし）
    max_concurrent_reservations_per_user?: number;
    // 「お名前」フィールドの表示（未設定 = true）。false の場合: LIFF 表示名 or「未記入」を自動セット
    show_customer_name?: boolean;
    // 「お名前」フィールドの見出し（空 / 未設定 = 「お名前」）。フォームの入力欄・ご予約内容・未入力アラートに使う。
    // LINE メッセージの《お名前》・メール・管理画面の項目名は Webhook の解析に使うため固定
    customer_name_label?: string;
    // 「お名前」を必須にする（未設定 = true）。false = 任意（空なら LIFF 表示名 or「未記入」で補う）
    require_customer_name?: boolean;
    /** お客様が入力したお名前で、顧客管理の顧客名を置き換える（未設定 = false = 今までどおり。src/lib/customer-name-sync.ts） */
    sync_customer_name?: boolean;
    // 「電話番号」フィールドの表示（未設定 = true）。false の場合: 「未記入」を自動セット
    show_customer_phone?: boolean;
    // 「電話番号」を必須にする（未設定 = true）。false = 任意（空なら「未記入」で補う）
    require_customer_phone?: boolean;
    // 「メッセージ（任意）」フィールドの表示（未設定 = true）。false の場合: 入力欄を出さず LINE / メールにも《メッセージ》を載せない
    show_message_field?: boolean;
    // 「メッセージ」フィールドの見出し（空 / 未設定 = 「メッセージ」。フォームでは「〜（任意）」と表示）
    message_label?: string;
    // 「メールアドレス」フィールドの表示（Web 予約フォーム向け、デフォルト false）。true で確認用 2 欄 + 一致検証 + localStorage 保存
    show_customer_email?: boolean;
    // 希望日時エリアをメニュー選択まで非表示にする（未設定 = true）。false の場合: メニュー選択に関わらず常に表示
    hide_datetime_until_menu_selected?: boolean;
    // 店舗側通知メールの宛先（空 / 未設定時は store.owner_email にフォールバック）
    notification_email?: string;
    // 店舗側通知メールの追加の宛先（2 つ目から。1 つ目と合わせて 5 件まで。未設定 = 追加なし = キーを持たない）
    notification_emails?: string[];
    // LINE 予約フォームでも予約のメールを送る（未設定 = false）。true のとき、お客様が LINE 予約フォームから予約すると
    // 店舗（notification_email > owner_email）へ通知メール、メールアドレスの入力があればお客様へ確認メールを送る。
    // 店舗側手動予約フォームからの登録では送らない。Web 予約フォームはこの設定に関係なく常に送る
    notify_store_email_on_line?: boolean;
  };

  // スタッフ選択（メニュー選択の後に単一選択ボタンを表示。
  // カレンダーモードでは選択スタッフのカレンダーで空き判定し、そのカレンダーへイベント作成する）
  staff_selection?: {
    enabled: boolean;
    required?: boolean;             // 必須にするか（未選択だと予約送信不可）
    allow_no_preference?: boolean;  // 「指名なし」ボタンを表示するか（未設定 = true）
    // スタッフ同時刻に埋まるイベント数: ON のとき、同時刻に埋まっているスタッフ数が
    // max_staff_concurrent_events に達した時間帯は空いているスタッフも含め全員 ✕ になる
    max_staff_concurrent_enabled?: boolean;
    max_staff_concurrent_events?: number;   // 1 以上（デフォルト 1）
    staff: Array<{
      id: string;                   // スタッフID（ランダム生成）
      name: string;                 // 表示名
      calendar_id: string;          // 紐付ける Google カレンダーID
      calendar_name?: string;       // 編集画面表示用のカレンダー名
      event_color_id?: string;      // 予約イベントの色（colorId '1'〜'11'。空 = カレンダーの既定色）
      hidden_menu_ids?: string[];   // このスタッフ選択時に非表示にするメニューID（空 = 全メニュー表示）
      hidden_option_ids?: string[]; // このスタッフ選択時に非表示にするオプションID（メニュー内・カテゴリー共通）
      // 「指名なし」の自動割当の対象にするか（未設定 = true。false = 指名されたときだけ担当する）
      no_preference_assignable?: boolean;
      // 指名料（円。未設定 = なし）。このスタッフを指名した予約の合計金額に 1 回だけ足す（指名なしの自動割当では足さない）。src/lib/nomination-fee.ts
      nomination_fee?: number;
      // 希望日時設定（カレンダー表示モードのみ。未設定 / 各項目 undefined = フォームの営業時間・ルール設定）
      schedule?: StaffScheduleSettings;
    }>;
  };

  // 通知編集: LINE 自動応答メッセージ内のテキストカスタマイズ（未設定/空 = デフォルト文言）
  // Webhook がサーバー側で参照するため、保存のみで反映される（フォームの再デプロイ不要）
  notification_messages?: {
    confirmation_heading?: string;   // 【ご予約確認】内の見出し（デフォルト: ご予約を承りました）
    confirmation_footer?: string;    // 【ご予約確認】内のフッター（デフォルト: 予約完了いたしました。\nご来店心よりお待ちしております。）
    cancel_select_prompt?: string;   // 【予約キャンセル】内の案内文（デフォルト: キャンセルする予約を選択してください）
    cancel_done_heading?: string;    // 【キャンセル完了】内の見出し（デフォルト: 予約をキャンセルしました）
  };

  // キャンセルルール設定（営業時間・ルール → 予約ルール設定とご予約内容の間）。純粋ロジックは src/lib/cancel-rules.ts
  cancel_rules?: {
    deadline_hours?: number;          // 予約日時の何時間前までお客様自身（LINE）でキャンセルできるか。0 / 未設定 = いつでも
    policy_text?: string;             // キャンセル規定の文言（フォームの送信ボタンの上に表示）
    show_policy_on_form?: boolean;    // 上の文言をフォームに表示する
    notify_store_on_cancel?: boolean; // お客様が LINE でキャンセル・変更したとき店舗へメール通知（notification_email > owner_email）
    /** 予約変更設定（カードに出すボタン・当日の扱い。未設定 = すべて表示・当日も変更できる。src/lib/cancel-rules.ts の ChangeOptions） */
    change_options?: {
      show_date?: boolean;
      show_time?: boolean;
      show_menu?: boolean;
      same_day?: 'allow' | 'deny' | 'message';
      same_day_message?: string;
    };
    allow_change?: boolean;           // お客様が LINE の「予約を変更」で日時・メニューを変更できるか（未設定 = できる。期限は deadline_hours と同じ）
    fee_tiers?: CancelFeeTier[];      // 段階式キャンセル料（days_before の大きい順に判定。空 = キャンセル料なし）
    fee_base?: 'stay' | 'total';      // キャンセル料の基準（宿泊料金のみ / オプション込みの合計）。既定 'stay'
    self_cancel_with_fee?: 'confirm' | 'deny'; // キャンセル料がかかる期間の LINE キャンセル: 金額を確認して取り消す / 受け付けず店舗へ誘導。既定 'confirm'
  };

  // フォーム上の任意の位置に表示する画像/テキストブロック（詳細設定 → 画像orテキスト設置）
  content_blocks?: Array<{
    id: string;
    type: 'text' | 'image';
    text?: string;        // type=text の表示テキスト
    image_url?: string;   // type=image の画像URL
    // 表示位置の基準となるセクション: 'name' | 'phone' | 'email' | 'staff' | 'menu' | 'datetime' | 'message' | 'summary' | 'submit'
    anchor: string;
    position: 'above' | 'below';  // 基準セクションの上か下か
  }>;

  // 送信時の項目編集: 予約送信時に LINE トークへ送るテキストの項目ごとの表示設定
  // false = 非表示（未設定 = 表示）。LINE メッセージと Web 予約メールの予約内容に適用（DB保存・Googleカレンダーには影響しない）
  line_message_items?: {
    name?: boolean;            // 《お名前》
    phone?: boolean;           // 《電話番号》
    visit_count?: boolean;     // 《ご来店回数》
    staff?: boolean;           // 《担当スタッフ》
    nomination_fee?: boolean;  // 《指名料》（指名料のあるスタッフを指名したときだけ）
    menu?: boolean;            // 《メニュー》
    options?: boolean;         // 《メニュー》内のオプション「　└ 名前 ¥価格」行
    total_price?: boolean;     // 《合計金額》
    total_duration?: boolean;  // 《合計時間》
    datetime?: boolean;        // 【希望日時】《希望日》/《第一〜第三希望日》
    message?: boolean;         // 《メッセージ》
    gender?: boolean;          // 《性別》
    coupon?: boolean;          // 《クーポン》
    custom_fields?: boolean;   // カスタム項目（《項目名》すべて）
    option_duration?: boolean; // オプション行の所要時間「(15分)」（デフォルト OFF = 非表示）
    // 《メニュー》のカテゴリー名見出し: auto = 2カテゴリー以上から選んだときだけ表示 / show = 常に表示 / hide = 常に非表示
    menu_category_display?: 'auto' | 'show' | 'hide';
  };

  // フォーム上の「ご予約内容」（サマリー）表示設定
  reservation_summary?: {
    show_total_price?: boolean;    // 合計金額を表示（未設定 = false: 非表示）
    show_total_duration?: boolean; // 合計時間を表示（未設定 = false: 非表示）
    // 同意事項（ご予約内容の下に表示。required 時は「同意する」を押さないと予約送信不可）
    agreement?: {
      enabled?: boolean;
      text?: string;
      required?: boolean;
      // 「同意する」ボタンを非表示にする（テキスト表示のみ。ON時は required の送信ブロックも無効）
      hide_button?: boolean;
    };
  };

  ui_settings: {
    theme_color: string;
    button_style: 'rounded' | 'square';
    show_repeat_booking: boolean;    // 前回と同じメニュー
    show_side_nav: boolean;
    custom_css?: string;
  };
  
  validation_rules: {
    required_fields: string[];
    phone_format: 'japanese' | 'international';
    name_max_length: number;
  };

  // Web予約フォーム用の設定
  form_type?: 'line' | 'web'; // フォームタイプ（LINE予約フォーム or Web予約フォーム）
}

export type AppEnvironment = 'local' | 'staging' | 'production';

export interface StaticDeploy {
  deployed_at: string;
  deploy_url: string;
  storage_url?: string;  // Supabase Storage URL
  blob_url?: string;     // 旧Vercel Blob URL（後方互換性のため）
  status: 'deployed' | 'failed' | 'pending';
  environment?: AppEnvironment;
  /** デプロイした HTML が持っている機能の印（src/lib/form-deploy-features.ts）。古いデプロイには無い */
  features?: string[];
}

/** 第三希望日時選択の設定（予約フォームの calendar_settings.multiple_dates_settings と、アンケートの質問型で共用） */
export type MultipleDatesSettings = NonNullable<FormConfig['calendar_settings']['multiple_dates_settings']>;

export interface Form {
  id: string;          // 16文字のランダム英数文字列
  store_id: string;    // 6文字のランダム文字列 (全環境共通)
  config: FormConfig;
  draft_config?: FormConfig;  // 下書き設定
  status: 'active' | 'inactive' | 'paused';
  draft_status: 'none' | 'draft' | 'ready_to_publish';  // 下書きステータス
  created_at: string;
  updated_at: string;
  last_published_at?: string;  // 最終公開日時
  static_deploy?: StaticDeploy;  // 静的デプロイ情報
}

// 顧客情報
export interface CustomerInfo {
  name: string;
  phone: string;
  message?: string;
}

// メニュー選択状態
export interface MenuSelections {
  visit_option: VisitOption | null;
  gender?: 'male' | 'female';       // 選択された性別
  visit_count?: string;             // 選択されたご来店回数
  coupon_usage?: 'use' | 'not_use'; // クーポン利用有無
  selected_menus: MenuItem[];
  selected_menu_options: { [menuId: string]: MenuOption[] };  // メニューIDごとの選択されたオプション
  selected_options: MenuItem[];     // カテゴリーオプション（従来のもの）
  customer_info: CustomerInfo;
  selected_datetime: Date | null;
  // 第三希望日時対応
  selected_datetime_2?: Date | null;  // 第二希望日時
  selected_datetime_3?: Date | null;  // 第三希望日時
  booking_mode?: 'calendar' | 'multiple_dates';  // 選択モード
}

// 料金計算結果
export interface PriceCalculation {
  menu_price: number;
  options_price: number;
  visit_fee: number;
  total_price: number;
  duration_minutes: number;
}

// カレンダー関連
export interface TimeSlot {
  time: string;              // "09:00"
  available: boolean;
  reason?: string;           // 不可理由
}

export interface CalendarDay {
  date: string;              // ISO形式
  day_of_week: number;       // 0-6
  is_holiday: boolean;
  is_business_day: boolean;
  time_slots: TimeSlot[];
}

// Google Calendar APIレスポンス
export interface GoogleCalendarEvent {
  summary: string;
  startTime: string;
  endTime: string;
  title?: string;
}

// Supabase Database型
export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[]

export interface Database {
  public: {
    Tables: {
      stores: {
        Row: {
          id: string;
          name: string;
          owner_name: string;
          owner_email: string;
          phone: string | null;
          address: string | null;
          website_url: string | null;
          description: string | null;
          status: 'active' | 'inactive';
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id: string;
          name: string;
          owner_name: string;
          owner_email: string;
          phone?: string | null;
          address?: string | null;
          website_url?: string | null;
          description?: string | null;
          status?: 'active' | 'inactive';
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          name?: string;
          owner_name?: string;
          owner_email?: string;
          phone?: string | null;
          address?: string | null;
          website_url?: string | null;
          description?: string | null;
          status?: 'active' | 'inactive';
          created_at?: string;
          updated_at?: string;
        };
      };
      forms: {
        Row: {
          id: string;
          store_id: string;
          config: Json;
          draft_config: Json | null;
          status: 'active' | 'inactive' | 'paused';
          draft_status: 'none' | 'draft' | 'ready_to_publish';
          created_at: string;
          updated_at: string;
          last_published_at: string | null;
        };
        Insert: {
          id: string;
          store_id: string;
          config: Json;
          draft_config?: Json | null;
          status?: 'active' | 'inactive' | 'paused';
          draft_status?: 'none' | 'draft' | 'ready_to_publish';
          created_at?: string;
          updated_at?: string;
          last_published_at?: string | null;
        };
        Update: {
          id?: string;
          store_id?: string;
          config?: Json;
          draft_config?: Json | null;
          status?: 'active' | 'inactive' | 'paused';
          draft_status?: 'none' | 'draft' | 'ready_to_publish';
          created_at?: string;
          updated_at?: string;
          last_published_at?: string | null;
        };
      };
      reservations: {
        Row: {
          id: string;
          form_id: string;
          store_id: string;
          customer_name: string;
          customer_phone: string;
          customer_email: string | null;
          selected_menus: Json;
          selected_options: Json;
          reservation_date: string;
          reservation_time: string;
          customer_info: Json;
          line_user_id: string | null; // LINEユーザーID
          customer_id: string | null; // 顧客ID (CRM連携)
          source_medium: string | null; // 流入経路（web予約のみ）
          status: 'pending' | 'confirmed' | 'cancelled';
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id: string;
          form_id: string;
          store_id: string;
          customer_name: string;
          customer_phone: string;
          customer_email?: string | null;
          selected_menus: Json;
          selected_options: Json;
          reservation_date: string;
          reservation_time: string;
          customer_info: Json;
          line_user_id?: string | null; // LINEユーザーID
          customer_id?: string | null; // 顧客ID (CRM連携)
          source_medium?: string | null; // 流入経路（web予約のみ）
          status?: 'pending' | 'confirmed' | 'cancelled';
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          form_id?: string;
          store_id?: string;
          customer_name?: string;
          customer_phone?: string;
          customer_email?: string | null;
          selected_menus?: Json;
          selected_options?: Json;
          reservation_date?: string;
          reservation_time?: string;
          customer_info?: Json;
          line_user_id?: string | null; // LINEユーザーID
          customer_id?: string | null; // 顧客ID (CRM連携)
          source_medium?: string | null; // 流入経路（web予約のみ）
          status?: 'pending' | 'confirmed' | 'cancelled';
          created_at?: string;
          updated_at?: string;
        };
      };
      customers: {
        Row: {
          id: string;
          store_id: string;
          line_user_id: string | null;
          // 基本情報
          name: string;
          name_kana: string | null;
          phone: string | null;
          email: string | null;
          birthday: string | null;
          gender: 'male' | 'female' | 'other' | 'unknown' | null;
          // LINE連携情報
          line_display_name: string | null;
          line_picture_url: string | null;
          line_status_message: string | null;
          line_email: string | null;
          line_friend_flag: boolean;
          line_friend_added_at: string | null;
          line_opt_out_at?: string | null; // 配信停止した日時（null / 無し = 配信する。配信タブ）
          line_friend_only?: boolean; // 予約なしの LINE 友だちとして自動登録した顧客（顧客一覧では既定で除外。予約すると false）
          line_blocked_at?: string | null; // ブロック（友だち解除）された日時（null = ブロックされていない / 不明）
          line_language: string | null;
          line_os: 'ios' | 'android' | 'web' | null;
          // 顧客属性
          customer_type: 'new' | 'regular' | 'vip' | 'inactive';
          preferred_contact_method: string | null;
          allergies: string | null;
          medical_history: string | null;
          address?: string | null; // 住所（20261201000000_add_customer_address.sql。未適用の環境では列が無い）
          notes: string | null;
          tags: string[] | null;
          // 統計情報
          total_visits: number;
          total_spent: number;
          first_visit_date: string | null;
          last_visit_date: string | null;
          average_visit_interval_days: number | null;
          // タイムスタンプ
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          store_id: string;
          line_user_id?: string | null;
          // 基本情報
          name: string;
          name_kana?: string | null;
          phone?: string | null;
          email?: string | null;
          birthday?: string | null;
          gender?: 'male' | 'female' | 'other' | 'unknown' | null;
          // LINE連携情報
          line_display_name?: string | null;
          line_picture_url?: string | null;
          line_status_message?: string | null;
          line_email?: string | null;
          line_friend_flag?: boolean;
          line_friend_added_at?: string | null;
          line_opt_out_at?: string | null;
          line_friend_only?: boolean;
          line_blocked_at?: string | null;
          line_language?: string | null;
          line_os?: 'ios' | 'android' | 'web' | null;
          // 顧客属性
          customer_type?: 'new' | 'regular' | 'vip' | 'inactive';
          preferred_contact_method?: string | null;
          allergies?: string | null;
          medical_history?: string | null;
          address?: string | null;
          notes?: string | null;
          tags?: string[] | null;
          // 統計情報
          total_visits?: number;
          total_spent?: number;
          first_visit_date?: string | null;
          last_visit_date?: string | null;
          average_visit_interval_days?: number | null;
          // タイムスタンプ
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          store_id?: string;
          line_user_id?: string | null;
          // 基本情報
          name?: string;
          name_kana?: string | null;
          phone?: string | null;
          email?: string | null;
          birthday?: string | null;
          gender?: 'male' | 'female' | 'other' | 'unknown' | null;
          // LINE連携情報
          line_display_name?: string | null;
          line_picture_url?: string | null;
          line_status_message?: string | null;
          line_email?: string | null;
          line_friend_flag?: boolean;
          line_friend_added_at?: string | null;
          line_opt_out_at?: string | null;
          line_friend_only?: boolean;
          line_blocked_at?: string | null;
          line_language?: string | null;
          line_os?: 'ios' | 'android' | 'web' | null;
          // 顧客属性
          customer_type?: 'new' | 'regular' | 'vip' | 'inactive';
          preferred_contact_method?: string | null;
          allergies?: string | null;
          medical_history?: string | null;
          address?: string | null;
          notes?: string | null;
          tags?: string[] | null;
          // 統計情報
          total_visits?: number;
          total_spent?: number;
          first_visit_date?: string | null;
          last_visit_date?: string | null;
          average_visit_interval_days?: number | null;
          // タイムスタンプ
          created_at?: string;
          updated_at?: string;
        };
      };
      customer_visits: {
        Row: {
          id: string;
          customer_id: string;
          store_id: string;
          reservation_id: string | null;
          // 来店情報
          visit_date: string;
          visit_time: string | null;
          visit_type: 'reservation' | 'walk_in' | 'follow_up';
          // 施術情報
          treatment_menus: Json | null;
          treatment_notes: string | null;
          therapist_name: string | null;
          satisfaction_score: number | null;
          // 金額情報
          amount: number | null;
          payment_method: string | null;
          // 次回への申し送り（カルテ）
          next_visit_note: string | null;
          next_visit_note_by: string | null;
          next_visit_note_acknowledged_at: string | null;
          // タイムスタンプ
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          customer_id: string;
          store_id: string;
          reservation_id?: string | null;
          // 来店情報
          visit_date: string;
          visit_time?: string | null;
          visit_type?: 'reservation' | 'walk_in' | 'follow_up';
          // 施術情報
          treatment_menus?: Json | null;
          treatment_notes?: string | null;
          therapist_name?: string | null;
          satisfaction_score?: number | null;
          // 金額情報
          amount?: number | null;
          payment_method?: string | null;
          // 次回への申し送り（カルテ）
          next_visit_note?: string | null;
          next_visit_note_by?: string | null;
          next_visit_note_acknowledged_at?: string | null;
          // タイムスタンプ
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          customer_id?: string;
          store_id?: string;
          reservation_id?: string | null;
          // 来店情報
          visit_date?: string;
          visit_time?: string | null;
          visit_type?: 'reservation' | 'walk_in' | 'follow_up';
          // 施術情報
          treatment_menus?: Json | null;
          treatment_notes?: string | null;
          therapist_name?: string | null;
          satisfaction_score?: number | null;
          // 金額情報
          amount?: number | null;
          payment_method?: string | null;
          // 次回への申し送り（カルテ）
          next_visit_note?: string | null;
          next_visit_note_by?: string | null;
          next_visit_note_acknowledged_at?: string | null;
          // タイムスタンプ
          created_at?: string;
          updated_at?: string;
        };
      };
      customer_interactions: {
        Row: {
          id: string;
          customer_id: string;
          store_id: string;
          // やり取り情報
          interaction_type: 'call' | 'email' | 'line_message' | 'sms' | 'note' | 'reminder';
          direction: 'inbound' | 'outbound' | null;
          subject: string | null;
          content: string | null;
          // LINE連携
          line_message_id: string | null;
          // 作成者
          created_by: string | null;
          created_at: string;
        };
        Insert: {
          id?: string;
          customer_id: string;
          store_id: string;
          // やり取り情報
          interaction_type: 'call' | 'email' | 'line_message' | 'sms' | 'note' | 'reminder';
          direction?: 'inbound' | 'outbound' | null;
          subject?: string | null;
          content?: string | null;
          // LINE連携
          line_message_id?: string | null;
          // 作成者
          created_by?: string | null;
          created_at?: string;
        };
        Update: {
          id?: string;
          customer_id?: string;
          store_id?: string;
          // やり取り情報
          interaction_type?: 'call' | 'email' | 'line_message' | 'sms' | 'note' | 'reminder';
          direction?: 'inbound' | 'outbound' | null;
          subject?: string | null;
          content?: string | null;
          // LINE連携
          line_message_id?: string | null;
          // 作成者
          created_by?: string | null;
          created_at?: string;
        };
      };
    };
  };
}

// CRM関連の型定義
export type Customer = Database['public']['Tables']['customers']['Row'];
export type CustomerInsert = Database['public']['Tables']['customers']['Insert'];
export type CustomerUpdate = Database['public']['Tables']['customers']['Update'];

export type CustomerVisit = Database['public']['Tables']['customer_visits']['Row'];
export type CustomerVisitInsert = Database['public']['Tables']['customer_visits']['Insert'];
export type CustomerVisitUpdate = Database['public']['Tables']['customer_visits']['Update'];

export type CustomerInteraction = Database['public']['Tables']['customer_interactions']['Row'];
export type CustomerInteractionInsert = Database['public']['Tables']['customer_interactions']['Insert'];
export type CustomerInteractionUpdate = Database['public']['Tables']['customer_interactions']['Update'];

export type CustomerType = 'new' | 'regular' | 'vip' | 'inactive';
export type CustomerSegment = 'new' | 'repeat' | 'vip' | 'dormant';
export type VisitType = 'reservation' | 'walk_in' | 'follow_up';
export type InteractionType = 'call' | 'email' | 'line_message' | 'sms' | 'note' | 'reminder';
