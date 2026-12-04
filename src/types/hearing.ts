/**
 * ヒアリングシート（ミーティングで聞いた内容を入力し、あとでフォームとして取り込む）
 * 純粋ロジックは src/lib/hearing-sheet.ts
 */

/** シートの種類（いま入力できるのは reservation。ほかは順に足す） */
export type HearingKind = 'reservation';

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
  ask_coupon: boolean;
  coupon_name: string;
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
  data: ReservationHearingData;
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
