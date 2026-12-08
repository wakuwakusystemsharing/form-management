/**
 * ヒアリングシート（ミーティングで聞いた内容を入力し、あとでフォームとして取り込む）
 * 純粋ロジックは src/lib/hearing-sheet.ts
 */

/** シートの種類: reservation = 予約フォームの新規作成 / survey = アンケートフォームの新規作成 / change = 既存のフォームなどの変更の依頼（自動では反映しない） */
export type HearingKind = 'reservation' | 'survey' | 'lottery' | 'wall' | 'richmenu' | 'change';

/** draft = 入力中 / ready = 未反映（取り込み待ち）/ imported = 反映済み */
export type HearingStatus = 'draft' | 'ready' | 'imported';

export type HearingWeekday = 'monday' | 'tuesday' | 'wednesday' | 'thursday' | 'friday' | 'saturday' | 'sunday';

export interface HearingOption {
  name: string;
  price: number;
  duration: number;
}

export interface HearingMenu {
  name: string;
  price: number;
  duration: number;
  description: string;
  options: HearingOption[];
}

export interface HearingCategory {
  name: string;
  menus: HearingMenu[];
}

export interface HearingDayHours {
  open: string;
  close: string;
  closed: boolean;
}

/** お客様に聞く、追加の質問（予約フォームのカスタム項目になる） */
export type HearingCustomFieldType = 'text' | 'textarea' | 'radio' | 'checkbox' | 'select' | 'date' | 'birthday' | 'address';

export interface HearingCustomField {
  label: string;
  type: HearingCustomFieldType;
  required: boolean;
  /** 選択式（radio / checkbox / select）の選択肢 */
  options: string[];
}

/** 変更の依頼: 何の（target）・どの部分を（area）・どうしたいか（action + detail） */
export type ChangeTargetKind = 'reservation' | 'survey' | 'lottery' | 'wall' | 'richmenu' | 'line' | 'other';
export type ChangeAction = 'change' | 'add' | 'remove';

export interface ChangeRequestItem {
  area: string;
  action: ChangeAction;
  detail: string;
}

export interface ChangeRequestData {
  target_kind: ChangeTargetKind;
  /** 変更するフォームなどの名前（文字で入れる） */
  target_name: string;
  items: ChangeRequestItem[];
  /** いつまでに（任意。文字で） */
  due: string;
  memo: string;
}

/** アンケートの質問の答え方 */
export type SurveyHearingType = 'text' | 'textarea' | 'radio' | 'checkbox' | 'select' | 'date' | 'birthday' | 'address';

export interface SurveyHearingOption {
  label: string;
  /** この選択肢を選んだ人に付ける顧客タグ（任意。1 つ） */
  tag: string;
  /** この選択肢を選んだ人にだけ、追加で聞く質問（任意。1 行で書いてもらう） */
  follow_up: string;
}

export interface SurveyHearingQuestion {
  title: string;
  type: SurveyHearingType;
  required: boolean;
  /** 選択式（radio / checkbox / select）の選択肢 */
  options: SurveyHearingOption[];
  // ---- 詳細 ----
  /** 質問の下に出す説明（同意文など） */
  description: string;
  /** 選択肢の最後に「その他」を足す */
  allow_other: boolean;
  /** 回答を顧客情報のどこに入れるか（'' = 入れない。誕生日・住所は自動で入る） */
  customer_field: string;
}

export interface LotteryHearingPrize {
  name: string;
  /** 賞品の内容（例: お会計 10% OFF） */
  description: string;
  /** 当たる確率（%）。その場で結果を出す抽選だけ使う */
  probability: number;
  /** 用意する数（null = 数を決めない）。後日抽選では当選する人数 */
  stock: number | null;
  /** 当選した日から何日使えるか（null = 期限なし） */
  expires_in_days: number | null;
}

export interface LotteryHearingQuestion {
  title: string;
  type: SurveyHearingType;
  required: boolean;
  /** 選択肢（「、」か改行で区切って入れる） */
  options_text: string;
}

/** 抽選フォームのヒアリング内容 */
export interface LotteryHearingData {
  form_name: string;
  /** instant = その場で結果が出る / deferred = 応募を集めて、あとで抽選する */
  lottery_type: 'instant' | 'deferred';
  prizes: LotteryHearingPrize[];
  // ---- 賞品の詳細 ----
  consolation_enabled: boolean;
  consolation_name: string;
  consolation_description: string;
  /** はずれを作らない（必ず何かが当たる） */
  no_lose: boolean;
  // ---- 参加のルール ----
  limit: 'once' | 'daily' | 'period_n';
  period_max: number;
  /** 受付の期間（YYYY-MM-DD。'' = 決めない）。後日抽選は終わりの日が必須 */
  period_start: string;
  period_end: string;
  /** 抽選する予定の日（後日抽選。YYYY-MM-DD） */
  draw_date: string;
  require_friend: boolean;
  pre_questions: LotteryHearingQuestion[];
  // ---- 見せ方 ----
  animation: 'scratch' | 'gacha' | 'omikuji' | 'roulette' | 'simple';
  show_probability: boolean;
  show_stock: boolean;
  auto_send: boolean;
  /** 引き換えの方法: code = 画面のコードを見せる / qr = QR コードを店舗が読み取る */
  redeem_method: 'code' | 'qr';
  /** お客様が自分で「使用済みにする」を押せる */
  allow_self_redeem: boolean;
  notice: string;
  memo: string;
}

/** 寄せ書き（1 店舗に 1 つ。取り込みは「その店舗の設定に反映する」）のヒアリング内容 */
export interface WallHearingData {
  /** ボードの見出し・説明・書くときの例文 */
  title: string;
  subtitle: string;
  placeholder: string;
  // ---- 見た目（詳細） ----
  preset: 'cork' | 'wood' | 'paper' | 'chalkboard';
  font: 'rounded' | 'standard' | 'handwriting';
  note_shape: 'square' | 'rounded' | 'landscape';
  note_pin: 'pin' | 'tape' | 'magnet' | 'none';
  // ---- 投稿のルール ----
  /** instant = 貼るとすぐ表示 / approval = お店が確認してから表示 */
  moderation: 'instant' | 'approval';
  /** 1 人が 1 日に貼れる枚数（1〜10） */
  daily_max: number;
  access_mode: 'login' | 'friend_to_post' | 'friend_only';
  /** 追加の NG ワード（「、」か改行で区切って入れる） */
  ng_words_text: string;
  // ---- 追加の機能 ----
  empathy_enabled: boolean;
  empathy_show_count: boolean;
  customer_pick_enabled: boolean;
  /** 最初のお題（任意。題が空なら作らない） */
  topic_title: string;
  topic_description: string;
  topic_starts_on: string;
  topic_ends_on: string;
  memo: string;
}

/**
 * リッチメニューのボタン 1 つ。
 * action: form = 予約フォームを開く（value = フォームの名前。取り込むときにフォームを選ぶ）/ uri = URL を開く / tel = 電話をかける /
 * keyword = 予約確認などを返す（value = 言葉）/ message = 文字を送る / reply = 決まった文章を返す / none = 何もしない
 */
export interface RichMenuHearingButton {
  /** ボタンに書く言葉・絵（画像を作るときのメモ。例: 予約する） */
  label: string;
  action: 'form' | 'uri' | 'tel' | 'keyword' | 'message' | 'reply' | 'none';
  value: string;
}

/** リッチメニュー（取り込むと下書きができる。画像はあとから入れ、公式 LINE には反映しない）のヒアリング内容 */
export interface RichMenuHearingData {
  name: string;
  size: 'large' | 'small';
  /** ボタンの並びの型（src/lib/line-rich-menu.ts の RICH_MENU_LAYOUTS の id） */
  layout_id: string;
  /** 型のボタンの数ぶん（左上から右下の順） */
  buttons: RichMenuHearingButton[];
  // ---- 詳細 ----
  /** メニューを開くバーの文言（14 文字まで。空 = 「メニュー」） */
  chat_bar_text: string;
  /** トークを開いたとき、メニューを最初から開いておく */
  open_by_default: boolean;
  // ---- 画像 ----
  /** 画像をだれが用意するか */
  image_by: 'us' | 'store' | 'undecided';
  /** 画像のご希望（色・雰囲気・入れたい写真など） */
  image_note: string;
  memo: string;
}

/** アンケートフォームのヒアリング内容 */
export interface SurveyHearingData {
  form_name: string;
  /** 回答にあたっての注意（フォームの上に出す） */
  notice: string;
  questions: SurveyHearingQuestion[];
  /** 送信したあと、トークに続けて送る 2 通目の文（公式 LINE の応答メッセージと組み合わせるとき） */
  second_message: string;
  memo: string;
}

/** 予約フォームのヒアリング内容。上が「最低限」、下が各項目の「詳細」 */
export interface ReservationHearingData {
  // ---- 最低限 ----
  form_name: string;
  form_type: 'line' | 'web';
  categories: HearingCategory[];
  booking_mode: 'calendar' | 'multiple_dates';
  time_interval: 10 | 15 | 20 | 30 | 45 | 60 | 120;
  business_hours: Record<HearingWeekday, HearingDayHours>;
  // ---- 詳細 ----
  /** メニューを 2 つ以上選べるようにする */
  multiple_selection: boolean;
  /** 祝日を休みにする */
  holidays_closed: boolean;
  /** 何日先まで予約できるか */
  advance_booking_days: number;
  /** 何日後から予約できるか（0 = 当日から） */
  min_advance_days: number;
  /** 同じ時間に受けられる予約の数 */
  max_concurrent: number;
  /** お客様に聞く項目 */
  ask_gender: boolean;
  ask_visit_count: boolean;
  /** 追加の質問（自由に作る項目） */
  custom_fields: HearingCustomField[];
  ask_phone: boolean;
  ask_email: boolean;
  ask_message: boolean;
  /** スタッフの指名 */
  staff_enabled: boolean;
  staff_names: string[];
  staff_allow_no_preference: boolean;
  /** キャンセル: LINE から何時間前までキャンセルできるか（0 = いつでも）と、フォームに出す規定の文 */
  cancel_deadline_hours: number;
  cancel_policy_text: string;
  /** フォームの上に出す注意書き */
  notice: string;
  theme_color: string;
  /** そのほかの要望（構築する人へ） */
  memo: string;
}

export interface HearingSheet {
  id: string;
  org_slug: string;
  kind: HearingKind;
  status: HearingStatus;
  /** 一覧に出す名前（フォーム名など） */
  title: string;
  /** 既存の店舗を選んだとき。まだ無い店舗は null */
  store_id: string | null;
  store_name: string;
  /** "YYYY-MM-DD" */
  meeting_date: string | null;
  /** ミーティングを担当した人 */
  staff_name: string;
  /** 予約フォームの内容（kind = reservation のとき。change のときは初期値のまま） */
  data: ReservationHearingData;
  /** 変更の依頼の内容（kind = change のときだけ） */
  change: ChangeRequestData | null;
  /** アンケートフォームの内容（kind = survey のときだけ） */
  survey: SurveyHearingData | null;
  /** 抽選フォームの内容（kind = lottery のときだけ） */
  lottery: LotteryHearingData | null;
  /** 寄せ書きの内容（kind = wall のときだけ） */
  wall: WallHearingData | null;
  /** リッチメニューの内容（kind = richmenu のときだけ） */
  richmenu: RichMenuHearingData | null;
  /** 「あとで確認」の印を付けた項目のキー */
  pending: string[];
  /** 構築する人だけが見るメモ（ヒアリングシートの画面には出さない） */
  internal_note: string;
  imported_store_id: string | null;
  imported_form_id: string | null;
  imported_at: string | null;
  created_by: string | null;
  created_by_email: string | null;
  created_at: string;
  updated_at: string;
}
