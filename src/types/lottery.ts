/**
 * 抽選フォーム（LINE LIFF 専用）の型定義
 *
 * 設計書: docs/抽選フォーム_実装設計.md
 * - 即時抽選（instant）: その場でサーバーが抽選して結果を返す
 * - 後日抽選（deferred）: 応募を集め、締切後に管理画面で当選者を決めて Bot から通知する
 */
import type { StaticDeploy } from './form';
import type { SurveyQuestion } from './survey';

export type LotteryType = 'instant' | 'deferred';
export type LotteryRedeemMethod = 'code' | 'qr';
export type LotteryAnimation = 'scratch' | 'gacha' | 'omikuji' | 'roulette' | 'simple';
export type LotteryEntryLimit = 'once' | 'daily' | 'period_n';
export type LotteryScratchStyle = 'silver' | 'gold' | 'image';
export type LotteryFormStatus = 'active' | 'inactive' | 'paused';
export type LotteryDraftStatus = 'none' | 'draft' | 'ready_to_publish';
export type DeferredDrawStatus = 'accepting' | 'closed' | 'drawn' | 'notified';

/**
 * 抽選履歴 1 行のステータス
 * - entered:     後日抽選の応募（未抽選）
 * - provisional: 後日抽選の仮当選（確定前）
 * - drawn:       当選（引換コード発行済み。残念賞もここ）
 * - lost:        はずれ / 落選
 * - redeemed:    引換済み
 * - cancelled:   管理者が取り消し（在庫・回数のカウント対象外）
 */
export type LotteryEntryStatus = 'entered' | 'provisional' | 'drawn' | 'lost' | 'redeemed' | 'cancelled';
/** 表示用ステータス。`drawn` かつ有効期限切れは `expired` として扱う */
export type LotteryEntryEffectiveStatus = LotteryEntryStatus | 'expired';

export interface LotteryPrize {
  id: string;                 // 12 文字ランダム
  name: string;               // 例: A 賞
  description?: string;       // 例: お会計 30% OFF
  image_url?: string;
  rank_color?: string;        // HEX。未設定は順位で 金 / 銀 / 銅 / グレー
  probability: number;        // 0〜100（%）。即時抽選のみ使用。全賞品の合計 ≤ 100
  stock: number | null;       // null = 無制限。後日抽選では「当選数」として必須
  /** 在庫リセット: リセットした時点までに当選した数（その後の当選だけを在庫から引く。未設定 = リセットしていない。src/lib/lottery-engine.ts） */
  stock_reset_base?: number;
  expires_in_days?: number;   // 当選日から N 日で失効（expires_at と排他。両方あれば expires_at 優先）
  expires_at?: string;        // 固定の失効日 'YYYY-MM-DD'（その日の 23:59:59 JST まで有効）
  redeem_note?: string;       // 例: 店頭でこの画面をご提示ください
  /** 1 日の上限: その日（日本時間）に出る数（1 以上。未設定 = 上限なし。即時抽選だけ。src/lib/lottery-draw-rules.ts） */
  daily_max?: number;
  /** 同じ賞品は 1 人 1 回まで: もう当たった人には、この賞品を出さない（即時抽選だけ） */
  once_per_user?: boolean;
  /** この賞品に当たった人の顧客に付けるタグ（src/lib/lottery-prize-extras.ts） */
  tags?: string[];
  /** 使える日の開始: 当選した日（日本時間）の N 日後から使える（1 以上。未設定 = 当選した日から。即時抽選だけ） */
  valid_from_days?: number;
}

export interface LotteryConfig {
  lottery_type: LotteryType;             // 既定 'instant'
  redeem_method: LotteryRedeemMethod;    // 既定 'code'
  basic_info: {
    title: string;
    store_name?: string;
    liff_id: string;
    theme_color: string;
    logo_url?: string;
    notice?: string;
    /** 受付期間（ISO 8601）。未設定は無期限。後日抽選では end_at = 応募締切 */
    period?: { start_at?: string; end_at?: string };
    /** フォーム送信時に LIFF が 2 通目に流す固定テキスト（公式 LINE の完全一致応答用） */
    second_message?: { enabled: boolean; text: string };
  };
  /** 後日抽選の設定（lottery_type = 'deferred' のとき） */
  deferred?: {
    draw_scheduled_at?: string;          // 抽選予定日（お客様への表示用、ISO）
    entry_complete_text: string;         // 応募完了画面の文言
  };
  prizes: LotteryPrize[];
  /** 残念賞（はずれ時に必ず付与）。未設定なら純粋なはずれ */
  consolation_prize?: LotteryPrize;
  entry_rules: {
    limit: LotteryEntryLimit;            // 後日抽選は 'once' 固定
    period_max?: number;                 // limit = 'period_n' のときの上限回数（1 以上）
    require_friend: boolean;             // 友だち追加を必須にする
    when_sold_out: 'lose' | 'close';     // 全賞品在庫切れ時: はずれ扱い / 受付終了（即時のみ）
    pre_questions: SurveyQuestion[];     // 抽選前の質問（問数制限なし。アンケートの質問型を再利用）
    /** 参加した人（当たり・はずれに関係なく）の顧客に付けるタグ */
    entry_tags?: string[];
  };
  presentation: {
    animation: LotteryAnimation;
    scratch_style: LotteryScratchStyle;
    scratch_image_url?: string;
    show_probability: boolean;
    show_stock: boolean;
    /** フォームの「賞品」の並べ方。未設定 / row = 横に並べる（今までどおり）/ list = 縦 1 列（左に画像、右に名前と説明） */
    prize_layout?: 'row' | 'list';
    confetti: boolean;
    win_title: string;                   // 例: おめでとうございます！
    lose_title: string;                  // 例: 残念、今回ははずれでした
    lose_message?: string;
    /** お客様自身が当選画面から「使用済みにする」を押せるか（既定 true。店頭でスタッフだけが引換したい店舗は false） */
    allow_self_redeem: boolean;
  };
  messages: {
    /** 当選時に LIFF から送るテキスト。{賞品名} {引換コード} {有効期限} {店舗名} {LINE名} {抽選名} を差し込める */
    win_text: string;
    /** はずれ時に LIFF から送るテキスト */
    lose_text: string;
    /** 後日抽選の応募完了時に LIFF から送るテキスト。{抽選日} も使える */
    entry_text: string;
    push_flex_enabled: boolean;          // Bot からの当選カード push（店舗にチャネルアクセストークンが必要）
    /** 抽選を行ったら自動的に結果をチャットに送信する（既定 false。ON のとき「LINE に結果を送る」ボタンは出さない） */
    auto_send?: boolean;
    /** 期限前のお知らせ: 使っていない当選の有効期限が近づいたら、お客様の LINE に 1 回知らせる（未設定 = OFF。days_before = 1 / 3 / 7） */
    expiry_notice?: { enabled: boolean; days_before: number };
    flex_footer_button?: { label: string; url: string };
  };
  ui_settings: {
    submit_button_text: string;
    theme_color: string;
  };
  /** 詳細設定（賞品と確率タブ。即時抽選のみ） */
  advanced?: {
    /** はずれ 0%: はずれ分は残念賞 → 残っている賞品へ繰り上げ。全賞品の在庫合計 = 抽選できる合計回数。尽きたら「賞品がなくなったので抽選は終了いたしました。」 */
    no_lose: boolean;
    /** 賞品の在庫が 0 になったら、その確率を残っている賞品へ設定確率の比で上乗せする */
    redistribute_on_sold_out: boolean;
    /** 必ず当たる回: はずれ（残念賞を含む）が after_losses 回続いたら、次は必ず当選にする（未設定 = OFF） */
    guaranteed_win?: { enabled: boolean; after_losses: number };
  };
}

export interface LotteryForm {
  id: string;                 // 12 文字ランダム
  store_id: string;
  config: LotteryConfig;
  draft_config?: LotteryConfig | null;
  status: LotteryFormStatus;
  draft_status: LotteryDraftStatus;
  deferred_draw_status: DeferredDrawStatus;
  deferred_drawn_at?: string | null;
  deferred_notified_at?: string | null;
  created_at: string;
  updated_at: string;
  last_published_at?: string | null;
  static_deploy?: StaticDeploy | null;
}

/** 抽選履歴（1 行 = 1 回の抽選 / 1 口の応募） */
export interface LotteryEntry {
  id: string;
  lottery_form_id: string;
  store_id: string;
  line_user_id: string;
  line_display_name: string | null;
  line_friend_flag: boolean | null;
  customer_id: string | null;
  prize_id: string | null;               // null = はずれ / 未抽選
  prize_name: string | null;             // 当時の賞品名のスナップショット
  is_win: boolean;
  is_consolation: boolean;               // 残念賞
  redeem_code: string | null;            // 6 桁。店舗内ユニーク
  qr_token: string | null;               // QR 方式のみ。32 文字ランダム
  expires_at: string | null;
  status: LotteryEntryStatus;
  redeemed_at: string | null;
  redeemed_by: string | null;
  redeemed_note: string | null;
  answers: Record<string, unknown> | null; // 事前質問の回答
  message_sent: boolean;                 // LIFF sendMessages 完了
  push_sent: boolean;                    // Bot Flex push 完了
  /** 期限前のお知らせを送った日時（送っていなければ null / 列が無い環境では undefined） */
  expiry_notified_at?: string | null;
  user_agent: string | null;
  entered_at: string;
  created_at: string;
  updated_at: string;
}

/** 一覧表示用: 履歴に表示用ステータスと有効期限切れフラグを付けたもの */
export interface LotteryEntryView extends LotteryEntry {
  effective_status: LotteryEntryEffectiveStatus;
}

/** 抽選フォーム一覧カードに出す集計 */
export interface LotteryFormStats {
  entries: number;      // 参加（応募）数。cancelled は除く
  wins: number;         // 当選数（残念賞は含まない）
  redeemed: number;     // 引換済み数
  prize_counts: Record<string, number>; // prize_id → 発行数（cancelled 除く）
}

export interface LotteryFormWithStats extends LotteryForm {
  stats: LotteryFormStats;
}

/** 抽選 API（POST /api/lotteries/draw）がお客様に返す結果 */
export interface LotteryDrawResponse {
  entry: Pick<
    LotteryEntry,
    'id' | 'status' | 'is_win' | 'is_consolation' | 'prize_id' | 'prize_name' | 'redeem_code' | 'qr_token' | 'expires_at' | 'entered_at' | 'redeemed_at'
  >;
  /** 表示用: drawn かつ有効期限切れなら true */
  is_expired: boolean;
  /** 使える日の開始（ISO）。設定の無い賞品・はずれは null */
  valid_from?: string | null;
  /** まだ使えない（使える日の開始より前の、引換前の当選） */
  is_before_valid_from?: boolean;
  prize: LotteryPrize | null;
  message_text: string;
  second_message: { enabled: boolean; text: string } | null;
  /** 回数制限などで新規に引けず、前回の結果を返した場合 true */
  is_existing: boolean;
  /** このユーザーがあと何回抽選できるか（null = 制限なし / 不明）。0 なら「再度抽選する」を出さない */
  remaining_entries?: number | null;
}

/** 賞品ごとの在庫状況（GET /api/lotteries/[id]/stock） */
export interface LotteryPrizeStockStatus {
  id: string;
  stock: number | null;      // 設定上の在庫（null = 無制限）
  issued: number;            // 発行済み（cancelled を除く当選数）
  remaining: number | null;  // stock - issued（0 以上）。無制限は null
  /** 今日（日本時間）の当選数。1 日の上限を持つ賞品があるフォームだけ付く */
  issued_today?: number;
}
