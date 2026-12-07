/**
 * 回数券の LINE 連携（第 2 弾）の純粋ロジック
 *
 * - お客様が公式 LINE で「回数券確認」と送ると、使える券の残りと期限を返す（reply = 通数を使わない）
 * - 店舗が「回数券を使う」を押したあとのお知らせ・期限前のお知らせ（push = 公式 LINE の通数を使う。どちらも既定は OFF）
 * - カードの見た目は、空き待ちのカード（waitlist-flex.ts）に合わせる
 */
import { formatTicketDate, sortTickets, ticketDaysLeft, ticketRemaining, ticketState, type CustomerTicket } from './customer-tickets';

/** お客様が残りを確かめる言葉（完全一致） */
export const TICKET_KEYWORD = '回数券確認';

export const TICKET_THEME_COLOR = '#f7a3a3';
const NOTE = '#555555';

/** 期限の何日前に知らせるか */
export const TICKET_EXPIRY_NOTICE_DAYS = [7, 14, 30] as const;
export const TICKET_EXPIRY_NOTICE_DEFAULT = 14;

export interface TicketNotifySettings {
  /** 店舗が「回数券を使う」を押したあと、お客様に知らせる */
  notify_use: boolean;
  /** 期限の前に、お客様に知らせる（1 枚の券の、1 つの期限につき 1 回） */
  notify_expiry: boolean;
  /** 期限の何日前から知らせるか */
  expiry_days: number;
}

export const TICKET_NOTIFY_DEFAULTS: TicketNotifySettings = { notify_use: false, notify_expiry: false, expiry_days: TICKET_EXPIRY_NOTICE_DEFAULT };

/** 保存値・入力をそろえる（知らない値は既定に戻す） */
export function normalizeTicketNotifySettings(raw: unknown): TicketNotifySettings {
  const o = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const days = Number(o.expiry_days);
  return {
    notify_use: o.notify_use === true,
    notify_expiry: o.notify_expiry === true,
    expiry_days: (TICKET_EXPIRY_NOTICE_DAYS as readonly number[]).includes(days) ? days : TICKET_EXPIRY_NOTICE_DEFAULT,
  };
}

/** 設定の入力を確かめる（形のおかしい値は保存しない） */
export function validateTicketNotifySettings(raw: unknown): { ok: true; value: TicketNotifySettings } | { ok: false; error: string } {
  const o = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : null;
  if (!o) return { ok: false, error: '設定の内容が正しくありません' };
  if (typeof o.notify_use !== 'boolean' || typeof o.notify_expiry !== 'boolean') return { ok: false, error: 'お知らせの ON / OFF が正しくありません' };
  if (!(TICKET_EXPIRY_NOTICE_DAYS as readonly number[]).includes(Number(o.expiry_days))) return { ok: false, error: '期限の何日前に知らせるかを選んでください' };
  return { ok: true, value: normalizeTicketNotifySettings(o) };
}

/**
 * 期限前のお知らせを送る券か。
 * 使える券で、期限まで expiry_days 日以内、かつその期限についてまだ知らせていない（期限を延ばすと、新しい期限でもう一度知らせる）
 */
export function isTicketExpiryNoticeDue(ticket: CustomerTicket, settings: TicketNotifySettings, today: string): boolean {
  if (!settings.notify_expiry || !ticket.expires_on) return false;
  if (ticketState(ticket, today) !== 'active') return false;
  if (ticket.expiry_notified_for === ticket.expires_on) return false;
  const left = ticketDaysLeft(ticket, today);
  return left !== null && left <= settings.expiry_days;
}

// ---------------------------------------------------------------------------
// カード
// ---------------------------------------------------------------------------

type Obj = Record<string, unknown>;

function bubble(title: string, storeName: string | null | undefined, contents: Obj[]): Obj {
  const head: Obj[] = [];
  if (storeName) head.push({ type: 'text', text: storeName, color: '#ffffffcc', size: 'xs' });
  head.push({ type: 'text', text: title, color: '#ffffff', size: 'lg', weight: 'bold' });
  return {
    type: 'bubble',
    size: 'mega',
    header: { type: 'box', layout: 'vertical', contents: [{ type: 'box', layout: 'vertical', contents: head, spacing: 'xs' }], paddingAll: '20px', backgroundColor: TICKET_THEME_COLOR, paddingTop: '15px', paddingBottom: '15px' },
    body: { type: 'box', layout: 'vertical', contents, paddingAll: '20px' },
  };
}

const flex = (altText: string, content: Obj): Obj => ({ type: 'flex', altText: altText.slice(0, 400), contents: content });
const note = (text: string): Obj => ({ type: 'text', text, size: 'xs', color: NOTE, wrap: true, margin: 'md' });

/** 残り（「残り 2 回」/「通い放題」/「使い切りました」） */
export function ticketRemainText(ticket: CustomerTicket): string {
  if (ticket.kind !== 'count') return '通い放題';
  const left = ticketRemaining(ticket) ?? 0;
  return left > 0 ? `残り ${left} 回` : '使い切りました';
}

/** 期限（「2027年3月31日まで」/「期限なし」） */
export function ticketExpiryText(ticket: CustomerTicket): string {
  const m = ticket.expires_on ? /^(\d{4})-(\d{2})-(\d{2})$/.exec(ticket.expires_on) : null;
  return m ? `${m[1]}年${Number(m[2])}月${Number(m[3])}日まで` : '期限なし';
}

function ticketLines(ticket: CustomerTicket): Obj[] {
  return [
    { type: 'text', text: `🎫 ${ticket.name}`, size: 'sm', color: TICKET_THEME_COLOR, weight: 'bold', wrap: true },
    {
      type: 'box',
      layout: 'horizontal',
      margin: 'sm',
      contents: [
        { type: 'text', text: ticketRemainText(ticket), size: 'lg', weight: 'bold', flex: 0 },
        { type: 'text', text: ticketExpiryText(ticket), size: 'xs', color: NOTE, align: 'end', gravity: 'bottom', wrap: true },
      ],
    },
  ];
}

/** 一覧に出す券の上限 */
export const TICKET_LIST_MAX = 10;

/** 「回数券確認」と送ったとき: 使える券の残りと期限（1 枚のカードに並べる）。使える券が無ければ、その旨を返す */
export function buildTicketListMessage(storeName: string | null | undefined, tickets: CustomerTicket[], today: string): Obj {
  const usable = sortTickets(tickets, today).filter((t) => ticketState(t, today) === 'active');
  if (usable.length === 0) {
    return flex('回数券', bubble('回数券', storeName, [{ type: 'text', text: '現在、お使いいただける回数券はありません。', size: 'sm', wrap: true }]));
  }
  const shown = usable.slice(0, TICKET_LIST_MAX);
  const contents: Obj[] = [];
  shown.forEach((t, i) => {
    if (i > 0) contents.push({ type: 'separator', margin: 'lg' });
    contents.push({ type: 'box', layout: 'vertical', margin: i > 0 ? 'lg' : 'none', contents: ticketLines(t) });
  });
  if (usable.length > shown.length) contents.push(note(`ほか ${usable.length - shown.length} 枚`));
  contents.push({ type: 'separator', margin: 'lg' });
  contents.push(note(`${formatTicketDate(today, '')} 時点の内容です。`));
  const first = shown[0];
  return flex(`回数券: ${first.name} ${ticketRemainText(first)}`, bubble('回数券の残り', storeName, contents));
}

/** 店舗が「回数券を使う」を押したあと: 「1 回分を使いました。残り 2 回です」 */
export function buildTicketUsedMessage(storeName: string | null | undefined, ticket: CustomerTicket): Obj {
  const lead = ticket.kind === 'count' ? '回数券を 1 回分ご利用いただきました。' : '回数券をご利用いただきました。';
  return flex(`回数券のご利用: ${ticket.name} ${ticketRemainText(ticket)}`, bubble('回数券のご利用', storeName, [
    { type: 'text', text: lead, size: 'sm', wrap: true },
    { type: 'separator', margin: 'lg' },
    { type: 'box', layout: 'vertical', margin: 'lg', contents: ticketLines(ticket) },
    note(`「${TICKET_KEYWORD}」と送ると、いつでも残りを確認できます。`),
  ]));
}

/** 期限の前: 「回数券の期限が近づいています」 */
export function buildTicketExpiryMessage(storeName: string | null | undefined, ticket: CustomerTicket, today: string): Obj {
  const left = ticketDaysLeft(ticket, today);
  const when = left === 0 ? '本日まで' : left === null ? '' : `あと ${left} 日`;
  return flex(`回数券の期限が近づいています（${ticket.name}）`, bubble('回数券の期限のお知らせ', storeName, [
    { type: 'text', text: `お持ちの回数券の期限が近づいています${when ? `（${when}）` : ''}。`, size: 'sm', wrap: true },
    { type: 'separator', margin: 'lg' },
    { type: 'box', layout: 'vertical', margin: 'lg', contents: ticketLines(ticket) },
    note('期限を過ぎると、お使いいただけなくなります。お早めにご予約ください。'),
  ]));
}

/** 1 対 1 トークの会話に残す 1 行 */
export function ticketEventText(type: 'used' | 'expiry'): string {
  return type === 'used' ? '回数券の「ご利用」のお知らせを送信しました' : '回数券の「期限が近い」お知らせを送信しました';
}
