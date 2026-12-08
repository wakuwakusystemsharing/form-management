/**
 * 回数券（店舗側の台帳）の純粋ロジック
 *
 * - 券の形は 2 つ: 回数型（count = 使うたびに 1 回減る）/ 期間型（period = 期限まで何回でも。使った日だけ残す）
 * - 支払いは扱わない（店頭で売った券を、店舗が「渡す」で登録する。金額は記録だけ）
 * - 回数は店舗が手で減らす（予約のキャンセルでも自動では戻さない）
 * - 日付は文字列（YYYY-MM-DD）のまま扱う（new Date('2026-12-07') は使わない）
 */

export type TicketKind = 'count' | 'period';

export const TICKET_KINDS: Array<{ id: TicketKind; label: string; description: string }> = [
  { id: 'count', label: '回数型', description: '5 回券のように、使うたびに 1 回ずつ減ります' },
  { id: 'period', label: '期間型（通い放題）', description: '期限まで何回でも使えます。使った日だけを記録します' },
];

export const TICKET_PLAN_MAX = 50;
export const TICKET_NAME_MAX = 40;
export const TICKET_COUNT_MAX = 999;
export const TICKET_PRICE_MAX = 9_999_999;
export const TICKET_VALID_MONTHS_MAX = 120;
export const TICKET_NOTE_MAX = 200;
/** 1 人のお客様が同時に持てる「使える券」の数 */
export const TICKET_ACTIVE_MAX_PER_CUSTOMER = 20;

/** 回数券の種類（店舗ごと） */
export interface TicketPlan {
  id: string;
  store_id: string;
  name: string;
  kind: TicketKind;
  /** 回数型の回数（期間型は null） */
  count: number | null;
  /** 金額（円。記録だけ） */
  price: number;
  /** 買った日から何か月使えるか（null = 期限なし。期間型は必須） */
  valid_months: number | null;
  /** 使えるメニューなどのメモ（任意。判定には使わない） */
  usable_menus: string;
  /** 予約フォームでこの回数券を使えるメニューの名前（「メニュー」か「メニュー > サブメニュー」。空 = どのメニューにも使える） */
  menu_names: string[];
  /** 回数券で予約したメニューの料金を売上に入れるか（既定 true） */
  count_sales: boolean;
  /** false = 停止（新しく渡せない。渡し済みの券はそのまま使える） */
  active: boolean;
  created_at: string;
  updated_at: string;
}

/** お客様の持っている券（渡した時点の内容を持つ。あとで種類を変えても変わらない） */
export interface CustomerTicket {
  id: string;
  store_id: string;
  customer_id: string;
  plan_id: string | null;
  name: string;
  kind: TicketKind;
  /** 回数型の全部の回数（期間型は null） */
  total_count: number | null;
  /** 使った回数（期間型も数える） */
  used_count: number;
  price: number;
  purchased_on: string;
  expires_on: string | null;
  note: string;
  status: 'active' | 'closed';
  closed_reason: string;
  closed_at: string | null;
  /** 期限前のお知らせを送った期限（その期限については、もう知らせない。列が未適用の環境では無い） */
  expiry_notified_for?: string | null;
  created_at: string;
  updated_at: string;
}

export type TicketLogAction = 'issue' | 'use' | 'undo' | 'adjust' | 'close' | 'reopen';

export interface TicketLog {
  id: string;
  store_id: string;
  ticket_id: string;
  customer_id: string;
  action: TicketLogAction;
  /** 「使う」をどの予約で行ったか（予約と関係なく使ったときは null） */
  reservation_id: string | null;
  /** 使った日（use のとき） */
  used_on: string | null;
  note: string;
  /** 操作した人（メールアドレスなど。local は空） */
  by_name: string;
  /** use の行: 取り消された日時（取り消していなければ null） */
  undone_at: string | null;
  created_at: string;
}

export const TICKET_LOG_LABELS: Record<TicketLogAction, string> = {
  issue: '渡した',
  use: '使った',
  undo: '使用を取り消した',
  adjust: '手直し',
  close: '終了にした',
  reopen: '終了を取り消した',
};

/** 券のいまの状態。closed = 終了（途中解約など）/ expired = 期限切れ / used_up = 使い切り / active = 使える */
export type TicketState = 'active' | 'used_up' | 'expired' | 'closed';

export const TICKET_STATE_LABELS: Record<TicketState, string> = {
  active: '使える',
  used_up: '使い切り',
  expired: '期限切れ',
  closed: '終了',
};

type Result<T> = { ok: true; value: T } | { ok: false; error: string };

// ---------------------------------------------------------------------------
// 日付
// ---------------------------------------------------------------------------

const YMD_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

function daysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

/** 実在する日付の YYYY-MM-DD か */
export function isYmd(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  const m = YMD_RE.exec(value);
  if (!m) return false;
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const d = Number(m[3]);
  return y >= 2000 && y <= 2199 && mo >= 1 && mo <= 12 && d >= 1 && d <= daysInMonth(y, mo);
}

const pad = (n: number) => String(n).padStart(2, '0');

/** n か月後の同じ日（その月に無い日は月末）。例: 1/31 + 1 か月 = 2/28 */
export function addMonthsYmd(ymd: string, months: number): string {
  const m = YMD_RE.exec(ymd);
  if (!m) return ymd;
  const total = Number(m[1]) * 12 + (Number(m[2]) - 1) + months;
  const y = Math.floor(total / 12);
  const mo = (total % 12) + 1;
  const d = Math.min(Number(m[3]), daysInMonth(y, mo));
  return `${y}-${pad(mo)}-${pad(d)}`;
}

/** 買った日から数えた期限（有効期間の最後の日 = n か月後の前の日）。期限なしは null */
export function defaultTicketExpiry(validMonths: number | null, purchasedOn: string): string | null {
  if (!validMonths || !isYmd(purchasedOn)) return null;
  const next = addMonthsYmd(purchasedOn, validMonths);
  const m = YMD_RE.exec(next) as RegExpExecArray;
  const t = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])) - 24 * 60 * 60 * 1000;
  const d = new Date(t);
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
}

/** 3/31（今年でなければ 2027/3/31） */
export function formatTicketDate(ymd: string | null | undefined, today: string): string {
  const m = typeof ymd === 'string' ? YMD_RE.exec(ymd) : null;
  if (!m) return '';
  const md = `${Number(m[2])}/${Number(m[3])}`;
  return m[1] === today.slice(0, 4) ? md : `${m[1]}/${md}`;
}

// ---------------------------------------------------------------------------
// 入力の確認
// ---------------------------------------------------------------------------

function cleanText(value: unknown, max: number): string {
  return typeof value === 'string' ? value.trim().slice(0, max) : '';
}

/** 使えるメニューの名前（重複なし・50 個まで。src/lib/ticket-booking.ts の normalizeTicketMenuNames と同じ規則） */
function cleanMenuNames(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const out: string[] = [];
  for (const v of value) {
    const name = cleanText(v, 120);
    if (name && !out.includes(name)) out.push(name);
    if (out.length >= 50) break;
  }
  return out;
}

function toInt(value: unknown): number | null {
  if (value === null || value === undefined || value === '') return null;
  const n = typeof value === 'number' ? value : Number(String(value).trim());
  return Number.isInteger(n) ? n : null;
}

export interface TicketPlanInput {
  name: string;
  kind: TicketKind;
  count: number | null;
  price: number;
  valid_months: number | null;
  usable_menus: string;
  menu_names: string[];
  count_sales: boolean;
}

/** 回数券の種類の入力を確かめて、保存する形にする */
export function validateTicketPlanInput(input: Record<string, unknown> | null | undefined): Result<TicketPlanInput> {
  const raw = input || {};
  const name = cleanText(raw.name, TICKET_NAME_MAX);
  if (!name) return { ok: false, error: '回数券の名前を入力してください' };
  const kind = raw.kind === 'period' ? 'period' : raw.kind === 'count' ? 'count' : null;
  if (!kind) return { ok: false, error: '回数券の形を選んでください' };

  let count: number | null = null;
  if (kind === 'count') {
    count = toInt(raw.count);
    if (count === null || count < 1 || count > TICKET_COUNT_MAX) return { ok: false, error: `回数は 1〜${TICKET_COUNT_MAX} の数字で入力してください` };
  }

  const price = toInt(raw.price) ?? 0;
  if (price < 0 || price > TICKET_PRICE_MAX) return { ok: false, error: '金額を正しく入力してください' };

  const months = toInt(raw.valid_months);
  if (months !== null && (months < 1 || months > TICKET_VALID_MONTHS_MAX)) return { ok: false, error: `有効期限は 1〜${TICKET_VALID_MONTHS_MAX} か月で入力してください` };
  if (kind === 'period' && months === null) return { ok: false, error: '期間型（通い放題）は、有効期限を入力してください' };

  return { ok: true, value: { name, kind, count, price, valid_months: months, usable_menus: cleanText(raw.usable_menus, TICKET_NOTE_MAX), menu_names: cleanMenuNames(raw.menu_names), count_sales: raw.count_sales !== false } };
}

export interface TicketIssueInput {
  purchased_on: string;
  expires_on: string | null;
  price: number;
  note: string;
}

/**
 * 「回数券を渡す」の入力を確かめる。
 * - 買った日: 空なら今日。先の日付は不可
 * - 期限: 指定があればその日（買った日より前は不可）。指定が無ければ種類の有効期限から計算。'' / null を明示すると期限なし（期間型は不可）
 * - 金額: 指定が無ければ種類の金額
 */
export function validateTicketIssueInput(input: Record<string, unknown> | null | undefined, plan: Pick<TicketPlan, 'kind' | 'price' | 'valid_months'>, today: string): Result<TicketIssueInput> {
  const raw = input || {};
  const purchased = raw.purchased_on === undefined || raw.purchased_on === null || raw.purchased_on === '' ? today : raw.purchased_on;
  if (!isYmd(purchased)) return { ok: false, error: '買った日を正しく入力してください' };
  if (purchased > today) return { ok: false, error: '買った日に、先の日付は入れられません' };

  let expires: string | null;
  if (raw.expires_on === undefined) expires = defaultTicketExpiry(plan.valid_months, purchased);
  else if (raw.expires_on === null || raw.expires_on === '') expires = null;
  else if (isYmd(raw.expires_on)) expires = raw.expires_on;
  else return { ok: false, error: '期限を正しく入力してください' };
  if (expires && expires < purchased) return { ok: false, error: '期限は、買った日より後の日付にしてください' };
  if (plan.kind === 'period' && !expires) return { ok: false, error: '期間型（通い放題）は、期限を入力してください' };

  const price = raw.price === undefined || raw.price === null || raw.price === '' ? plan.price : toInt(raw.price);
  if (price === null || price < 0 || price > TICKET_PRICE_MAX) return { ok: false, error: '金額を正しく入力してください' };

  return { ok: true, value: { purchased_on: purchased, expires_on: expires, price, note: cleanText(raw.note, TICKET_NOTE_MAX) } };
}

export interface TicketAdjustPatch {
  total_count?: number;
  used_count?: number;
  expires_on?: string | null;
}

/**
 * 手直し（残り回数・期限）の入力を確かめる。変わる項目だけを返す。
 * - remaining: 回数型の残り（0〜）。全部の回数は「使った回数 + 残り」に直す（使った回数は変えない = 履歴と食い違わせない）
 * - expires_on: 期限（'' / null = 期限なし。期間型は不可）
 */
export function validateTicketAdjustInput(ticket: CustomerTicket, input: Record<string, unknown> | null | undefined): Result<TicketAdjustPatch> {
  const raw = input || {};
  const patch: TicketAdjustPatch = {};

  if (raw.remaining !== undefined && raw.remaining !== null && raw.remaining !== '') {
    if (ticket.kind !== 'count') return { ok: false, error: '期間型（通い放題）の回数は変えられません' };
    const remaining = toInt(raw.remaining);
    if (remaining === null || remaining < 0 || remaining > TICKET_COUNT_MAX) return { ok: false, error: `残り回数は 0〜${TICKET_COUNT_MAX} の数字で入力してください` };
    const total = ticket.used_count + remaining;
    if (total !== ticket.total_count) patch.total_count = total;
  }

  if (raw.expires_on !== undefined) {
    let expires: string | null;
    if (raw.expires_on === null || raw.expires_on === '') expires = null;
    else if (isYmd(raw.expires_on)) expires = raw.expires_on;
    else return { ok: false, error: '期限を正しく入力してください' };
    if (expires && expires < ticket.purchased_on) return { ok: false, error: '期限は、買った日より後の日付にしてください' };
    if (ticket.kind === 'period' && !expires) return { ok: false, error: '期間型（通い放題）は、期限を入力してください' };
    if (expires !== ticket.expires_on) patch.expires_on = expires;
  }

  if (Object.keys(patch).length === 0) return { ok: false, error: '変更する内容がありません' };
  return { ok: true, value: patch };
}

/** 手直しの内容を履歴に残す文（例: 「残り 2 回 → 3 回、期限 3/31 → 4/30」） */
export function describeTicketAdjust(before: CustomerTicket, patch: TicketAdjustPatch, today: string): string {
  const parts: string[] = [];
  if (patch.total_count !== undefined) {
    parts.push(`残り ${ticketRemaining(before) ?? 0} 回 → ${patch.total_count - before.used_count} 回`);
  }
  if (patch.expires_on !== undefined) {
    const text = (v: string | null) => (v ? formatTicketDate(v, today) : 'なし');
    parts.push(`期限 ${text(before.expires_on)} → ${text(patch.expires_on)}`);
  }
  return parts.join('、');
}

// ---------------------------------------------------------------------------
// 状態
// ---------------------------------------------------------------------------

/** 回数型の残り（期間型は null） */
export function ticketRemaining(ticket: Pick<CustomerTicket, 'kind' | 'total_count' | 'used_count'>): number | null {
  if (ticket.kind !== 'count') return null;
  return Math.max(0, (ticket.total_count ?? 0) - ticket.used_count);
}

export function ticketState(ticket: Pick<CustomerTicket, 'kind' | 'total_count' | 'used_count' | 'expires_on' | 'status'>, today: string): TicketState {
  if (ticket.status === 'closed') return 'closed';
  if (ticket.expires_on && ticket.expires_on < today) return 'expired';
  if (ticket.kind === 'count' && ticketRemaining(ticket) === 0) return 'used_up';
  return 'active';
}

/** 「使う」を押せない理由（押せるなら null） */
export function ticketUseBlocker(ticket: CustomerTicket, today: string): string | null {
  switch (ticketState(ticket, today)) {
    case 'closed':
      return 'この回数券は終了しています';
    case 'expired':
      return 'この回数券は期限が切れています（期限を延ばすときは「手直し」から）';
    case 'used_up':
      return 'この回数券は使い切っています';
    default:
      return null;
  }
}

/** 残りと期限の 1 行（例: 「残り 2 回 / 期限 3/31」「通い放題 / 期限 3/31」「期限切れ」） */
export function ticketStatusText(ticket: CustomerTicket, today: string): string {
  const state = ticketState(ticket, today);
  if (state === 'closed') return '終了';
  const expiry = ticket.expires_on ? `期限 ${formatTicketDate(ticket.expires_on, today)}` : '期限なし';
  if (state === 'expired') return `期限切れ（${formatTicketDate(ticket.expires_on, today)} まで）`;
  if (state === 'used_up') return '使い切り';
  const main = ticket.kind === 'count' ? `残り ${ticketRemaining(ticket)} 回` : '通い放題';
  return `${main} / ${expiry}`;
}

/** 期限まであと何日か（期限なし・期限切れは null） */
export function ticketDaysLeft(ticket: Pick<CustomerTicket, 'expires_on'>, today: string): number | null {
  const a = YMD_RE.exec(today);
  const b = ticket.expires_on ? YMD_RE.exec(ticket.expires_on) : null;
  if (!a || !b) return null;
  const diff = (Date.UTC(Number(b[1]), Number(b[2]) - 1, Number(b[3])) - Date.UTC(Number(a[1]), Number(a[2]) - 1, Number(a[3]))) / 86_400_000;
  return diff < 0 ? null : diff;
}

/** 期限が近い（30 日以内）か */
export const TICKET_EXPIRY_SOON_DAYS = 30;
export function isTicketExpiringSoon(ticket: CustomerTicket, today: string): boolean {
  if (ticketState(ticket, today) !== 'active') return false;
  const left = ticketDaysLeft(ticket, today);
  return left !== null && left <= TICKET_EXPIRY_SOON_DAYS;
}

const STATE_ORDER: Record<TicketState, number> = { active: 0, used_up: 1, expired: 2, closed: 3 };

/** 使える券が先（期限の近い順。期限なしは後ろ）→ 使い切り → 期限切れ → 終了。同じなら新しく渡したものが先 */
export function sortTickets<T extends CustomerTicket>(tickets: T[], today: string): T[] {
  return [...tickets].sort((a, b) => {
    const sa = STATE_ORDER[ticketState(a, today)];
    const sb = STATE_ORDER[ticketState(b, today)];
    if (sa !== sb) return sa - sb;
    if (sa === 0) {
      const ea = a.expires_on || '9999-12-31';
      const eb = b.expires_on || '9999-12-31';
      if (ea !== eb) return ea.localeCompare(eb);
    }
    return b.created_at.localeCompare(a.created_at);
  });
}

/**
 * 顧客一覧に出す印（使える券だけ）。例: 「回数券 残り 2 回」「通い放題」。2 枚以上は「+1」を添える。
 * 使える券が無ければ null
 */
export function ticketBadgeText(tickets: CustomerTicket[], today: string): string | null {
  const usable = sortTickets(tickets, today).filter((t) => ticketState(t, today) === 'active');
  if (usable.length === 0) return null;
  const first = usable[0];
  const main = first.kind === 'count' ? `回数券 残り ${ticketRemaining(first)} 回` : '通い放題';
  return usable.length > 1 ? `${main} +${usable.length - 1}` : main;
}

/** その予約で使っている（取り消していない）「使う」の記録 */
export function findReservationUse(logs: TicketLog[], reservationId: string, ticketId?: string): TicketLog | null {
  if (!reservationId) return null;
  return logs.find((l) => l.action === 'use' && !l.undone_at && l.reservation_id === reservationId && (!ticketId || l.ticket_id === ticketId)) ?? null;
}
