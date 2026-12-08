/**
 * 予約フォームで回数券を使う（回数券の第 3 弾）の純粋ロジック
 *
 * - お客様が LINE の予約フォームで「回数券を使う」を選ぶと、**予約した時点で 1 回減らす**。キャンセルで自動的に戻す
 * - どの券を使ったかは、予約の customer_info.ticket_use に残す（サーバーだけが書く。フォームから届いた値は捨てる）
 * - 使えるメニュー・売上に入れるかは、回数券の種類（TicketPlan）の設定をその時点で読む
 * - 売上: 「売上に入れない」種類の券で予約したときは、対象のメニュー 1 つの料金を売上から引く（オプション・指名料は引かない）
 * - 日付は文字列（YYYY-MM-DD）のまま扱う
 */
import { formatTicketDate, ticketRemaining, ticketUseBlocker, type CustomerTicket } from '@/lib/customer-tickets';

export const TICKET_PLAN_MENUS_MAX = 50;
const MENU_NAME_MAX = 120;

/** 営業時間・ルール → 「予約フォームで回数券を使う」（未設定 = OFF。キーを持たない） */
export interface TicketBookingSettings {
  enabled: boolean;
}

export function resolveTicketBooking(calendarSettings: unknown): TicketBookingSettings {
  const raw = calendarSettings && typeof calendarSettings === 'object' ? (calendarSettings as Record<string, unknown>).ticket_booking : null;
  return { enabled: !!raw && typeof raw === 'object' && (raw as Record<string, unknown>).enabled === true };
}

/** 保存する形（OFF はキーを持たない） */
export function sanitizeTicketBooking(raw: unknown): TicketBookingSettings | undefined {
  return raw && typeof raw === 'object' && (raw as Record<string, unknown>).enabled === true ? { enabled: true } : undefined;
}

/** 使えるのは LINE フォーム × カレンダー表示モードで ON のときだけ（予約がその場で決まるフォーム） */
export function isTicketBookingActive(config: unknown): boolean {
  if (!config || typeof config !== 'object') return false;
  const c = config as Record<string, unknown>;
  if (c.form_type === 'web') return false;
  const cs = c.calendar_settings as Record<string, unknown> | undefined;
  if (!cs || (cs.booking_mode || 'calendar') !== 'calendar') return false;
  return resolveTicketBooking(cs).enabled;
}

/** 回数券の種類の「使えるメニュー」（空 = どのメニューにも使える） */
export function normalizeTicketMenuNames(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const out: string[] = [];
  for (const v of raw) {
    if (typeof v !== 'string') continue;
    const name = v.trim().slice(0, MENU_NAME_MAX);
    if (name && !out.includes(name)) out.push(name);
    if (out.length >= TICKET_PLAN_MENUS_MAX) break;
  }
  return out;
}

type MenuLike = Record<string, unknown>;

const text = (v: unknown): string => (typeof v === 'string' ? v.trim() : '');

/** 予約のメニュー 1 つの呼び名（「メニュー」と「メニュー > サブメニュー」） */
export function selectedMenuLabels(menu: unknown): string[] {
  if (!menu || typeof menu !== 'object') return [];
  const m = menu as MenuLike;
  const name = text(m.menu_name) || text(m.name);
  if (!name) return [];
  const sub = text(m.submenu_name);
  return sub ? [name, `${name} > ${sub}`] : [name];
}

const asMenus = (menus: unknown): MenuLike[] => (Array.isArray(menus) ? menus.filter((m): m is MenuLike => !!m && typeof m === 'object') : []);

/** 回数券を当てるメニュー（使えるメニューが空なら最初のメニュー。合うメニューが無ければ null） */
export function findTicketMenu(menuNames: string[], selectedMenus: unknown): MenuLike | null {
  const menus = asMenus(selectedMenus);
  if (menuNames.length === 0) return menus[0] ?? null;
  return menus.find((m) => selectedMenuLabels(m).some((l) => menuNames.includes(l))) ?? null;
}

/** 選んでいるメニューに、この回数券を使えるか */
export function isTicketEligibleForMenus(menuNames: string[], selectedMenus: unknown): boolean {
  return menuNames.length === 0 || findTicketMenu(menuNames, selectedMenus) !== null;
}

export interface TicketPlanRule {
  menu_names: string[];
  /** true = 回数券で予約したメニューの料金を売上に入れる */
  count_sales: boolean;
}

export const DEFAULT_TICKET_PLAN_RULE: TicketPlanRule = { menu_names: [], count_sales: true };

/** 売上から引く金額（売上に入れる種類なら 0。入れない種類は、当てたメニュー 1 つの料金） */
export function ticketSalesExclude(rule: TicketPlanRule, selectedMenus: unknown): number {
  if (rule.count_sales) return 0;
  const menu = findTicketMenu(rule.menu_names, selectedMenus);
  const price = Number(menu?.price);
  return Number.isFinite(price) && price > 0 ? Math.floor(price) : 0;
}

/** その予約にこの回数券を使えない理由（使えるなら null） */
export function ticketBookingBlocker(ticket: CustomerTicket, rule: TicketPlanRule, args: { today: string; reservationDate: string; selectedMenus: unknown }): string | null {
  const blocker = ticketUseBlocker(ticket, args.today);
  if (blocker) return blocker;
  if (ticket.expires_on && args.reservationDate > ticket.expires_on) {
    return `この回数券の期限（${formatTicketDate(ticket.expires_on, '')}）より後の日のご予約には使えません`;
  }
  if (!isTicketEligibleForMenus(rule.menu_names, args.selectedMenus)) return 'この回数券は、選んだメニューには使えません';
  return null;
}

/** 予約に残す「回数券を使った」の記録（customer_info.ticket_use） */
export interface ReservationTicketUse {
  ticket_id: string;
  /** 券の名前（表示用） */
  name: string;
  /** used = 減らした / failed = 減らせなかった / returned = 戻した（キャンセル・メニュー変更） */
  status: 'used' | 'failed' | 'returned';
  /** 売上から引く金額（used のときだけ効く） */
  sales_exclude: number;
}

export function readReservationTicketUse(customerInfo: unknown): ReservationTicketUse | null {
  if (!customerInfo || typeof customerInfo !== 'object' || Array.isArray(customerInfo)) return null;
  const raw = (customerInfo as Record<string, unknown>).ticket_use;
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const ticketId = text(r.ticket_id);
  if (!ticketId) return null;
  const status = r.status === 'failed' || r.status === 'returned' ? r.status : 'used';
  const exclude = Number(r.sales_exclude);
  return { ticket_id: ticketId, name: text(r.name), status, sales_exclude: Number.isFinite(exclude) && exclude > 0 ? Math.floor(exclude) : 0 };
}

/** 売上・来店履歴の金額から引く額（回数券を使っている予約で、売上に入れない種類のときだけ） */
export function reservationTicketSalesExclude(reservation: { customer_info?: unknown } | null | undefined): number {
  const use = readReservationTicketUse(reservation?.customer_info);
  return use && use.status === 'used' ? use.sales_exclude : 0;
}

/** 回数券を使っている予約か（回数を減らした予約だけ。カレンダーの帯・朝のまとめの印に使う） */
export function isTicketReservation(reservation: { customer_info?: unknown } | null | undefined): boolean {
  return readReservationTicketUse(reservation?.customer_info)?.status === 'used';
}

/** 予約フォームに出す「回数券でまかなうメニュー」（フォームの tbCover と同じ規則。直すときは両方） */
export interface TicketCover {
  /** 「カット」「カット > ロング」 */
  menu: string;
  price: number;
  /** 幅のある料金の上限（幅が無ければ price と同じ） */
  price_max: number;
}

export function ticketCover(menuNames: string[], selectedMenus: unknown): TicketCover | null {
  const m = findTicketMenu(menuNames, selectedMenus);
  if (!m) return null;
  const labels = selectedMenuLabels(m);
  if (labels.length === 0) return null;
  const n = (v: unknown) => (Number.isFinite(Number(v)) && Number(v) > 0 ? Math.floor(Number(v)) : 0);
  const price = n(m.price);
  return { menu: labels[labels.length - 1], price, price_max: Math.max(price, n(m.price_max)) };
}

/** LINE メッセージの《回数券》と、ご予約内容に出す文 */
export function ticketUseCustomerText(ticketName: string): string {
  return `${ticketName || '回数券'}を 1 回使用`;
}

/** フォームから届いた ticket_use は捨てる（サーバーだけが書く） */
export function stripTicketUse<T>(info: T): T {
  if (info && typeof info === 'object' && !Array.isArray(info) && 'ticket_use' in (info as Record<string, unknown>)) {
    const { ticket_use: _removed, ...rest } = info as Record<string, unknown>;
    void _removed;
    return rest as T;
  }
  return info;
}

/** 管理画面の予約詳細に出す 1 行 */
export function ticketUseRowText(use: ReservationTicketUse): string {
  const name = use.name || '回数券';
  if (use.status === 'failed') return `${name}（回数を減らせませんでした。回数券の欄から「回数券を使う」を押してください）`;
  if (use.status === 'returned') return `${name}（回数を戻しました）`;
  return `${name}を 1 回使用${use.sales_exclude > 0 ? `（メニューの料金 ¥${use.sales_exclude.toLocaleString('ja-JP')} は売上に入れません）` : ''}`;
}

/** 予約フォームに出す、お客様の使える券 */
export interface BookingTicket {
  id: string;
  name: string;
  /** 「残り 2 回」「通い放題」 */
  remain: string;
  expires_on: string | null;
  menu_names: string[];
}

export function toBookingTicket(ticket: CustomerTicket, rule: TicketPlanRule): BookingTicket {
  const remaining = ticketRemaining(ticket);
  return { id: ticket.id, name: ticket.name, remain: remaining === null ? '通い放題' : `残り ${remaining} 回`, expires_on: ticket.expires_on, menu_names: rule.menu_names };
}

/** 食い違いの確認の 1 行 */
export interface TicketMismatch {
  kind: 'cancelled' | 'missing' | 'not_returned' | 'not_used' | 'after_expiry';
  ticket_id: string;
  ticket_name: string;
  customer_id: string;
  customer_name: string;
  reservation_id: string;
  reservation_date: string | null;
  text: string;
}

export const TICKET_MISMATCH_TEXT: Record<TicketMismatch['kind'], string> = {
  cancelled: 'キャンセルした予約で、回数を使ったままです',
  missing: '予約が見つからないのに、回数を使ったままです',
  not_returned: 'メニューの変更などで回数券を外した予約なのに、回数が戻っていません',
  not_used: '回数券を使う予約なのに、回数が減っていません',
  after_expiry: '回数券の期限より後の日の予約です',
};
