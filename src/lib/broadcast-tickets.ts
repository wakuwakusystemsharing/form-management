/**
 * 配信の条件・自動配信のきっかけに「回数券」を使う（純粋ロジック。回数券の第 4 弾）
 *
 * - 配信先の条件 `BroadcastAudience.tickets`（リッチメニューの「お客様ごとの切り替え」も同じ条件を使う）
 *     have     … 使える回数券を持っている
 *     none     … 使える回数券を持っていない
 *     low      … 使える回数型の券の残りが N 回以下（通い放題は残りの回数が無いので含めない）
 *     expiring … 使える券の期限まで N 日以内（期限の日を含む。期限の無い券は含めない）
 *     ended    … 使い切った・期限が切れた券があり、使える券は持っていない（店舗が「終了」にした券は数えない）
 *   plan_ids を入れると、その種類の券だけを見る
 * - 自動配信のきっかけ `{ type: 'ticket' }`（1 日 1 回の判定の中で動く）
 *     low      … marker `ticket:low:{券ID}`（券ごとに 1 回）
 *     expiring … marker `ticket:exp:{券ID}:{期限}`（期限を延ばすと、新しい期限が近づいたときにもう一度）
 *     used_up  … marker `ticket:end:{券ID}`（使い切ってから AUTOMATION_TICKET_WINDOW_DAYS 日以内・使える券を持っていない人だけ）
 * - 券の状態は customer-tickets.ts の ticketState と同じ。日付は文字列（YYYY-MM-DD）のまま扱う
 */
import { ticketRemaining, ticketState, type CustomerTicket, type TicketState } from '@/lib/customer-tickets';
import type { AutomationTrigger, CustomerTicketFact, TicketAudience } from '@/types/broadcast';

export const TICKET_AUDIENCE_STATES: Array<{ id: TicketAudience['state']; label: string }> = [
  { id: 'have', label: '持っている' },
  { id: 'none', label: '持っていない' },
  { id: 'low', label: '残りが少ない' },
  { id: 'expiring', label: '期限が近い' },
  { id: 'ended', label: '使い切った・期限切れ' },
];

export const TICKET_REMAINING_DEFAULT = 1;
export const TICKET_REMAINING_MAX = 99;
export const TICKET_WITHIN_DAYS_DEFAULT = 30;
export const TICKET_WITHIN_DAYS_MAX = 365;
export const TICKET_PLAN_IDS_MAX = 20;
/** 「使い切ったとき」のきっかけ: 使い切ってからこの日数以内だけ送る（ON にした日に、昔の券へ一斉に送らない） */
export const AUTOMATION_TICKET_WINDOW_DAYS = 14;

const DAY_MS = 24 * 60 * 60 * 1000;

function int(v: unknown, min: number, max: number, fallback: number): number {
  const n = typeof v === 'number' ? v : typeof v === 'string' && v.trim() !== '' ? Number(v) : NaN;
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, Math.floor(n)));
}

function planIds(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const out: string[] = [];
  for (const v of raw) {
    const s = typeof v === 'string' ? v.trim() : '';
    if (s && !out.includes(s)) out.push(s);
    if (out.length >= TICKET_PLAN_IDS_MAX) break;
  }
  return out;
}

/** from から to までの日数（暦日。to が後なら正） */
function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY_MS);
}

function jstDate(value: unknown): string | null {
  if (typeof value !== 'string' || !value) return null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) return value;
  const t = Date.parse(value);
  return Number.isNaN(t) ? null : new Date(t + 9 * 60 * 60 * 1000).toISOString().slice(0, 10);
}

// ---------------------------------------------------------------------------
// 配信先の条件
// ---------------------------------------------------------------------------

/** 保存データを条件に整える（形がおかしければ undefined = 条件なし） */
export function normalizeTicketAudience(raw: unknown): TicketAudience | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const o = raw as Record<string, unknown>;
  const state = TICKET_AUDIENCE_STATES.find((s) => s.id === o.state)?.id;
  if (!state) return undefined;
  const out: TicketAudience = { state };
  if (state === 'low') out.remaining_max = int(o.remaining_max, 1, TICKET_REMAINING_MAX, TICKET_REMAINING_DEFAULT);
  if (state === 'expiring') out.within_days = int(o.within_days, 1, TICKET_WITHIN_DAYS_MAX, TICKET_WITHIN_DAYS_DEFAULT);
  const ids = planIds(o.plan_ids);
  if (ids.length > 0) out.plan_ids = ids;
  return out;
}

/** 判定に使う券の項目 */
export type FactTicket = Pick<CustomerTicket, 'id' | 'customer_id' | 'plan_id' | 'kind' | 'total_count' | 'used_count' | 'expires_on' | 'status'> & { updated_at?: string | null };

/** 券を、顧客 ID ごとの「判定に使う形」にまとめる（today = 日本時間の暦日） */
export function buildTicketFacts(tickets: FactTicket[], today: string): Map<string, CustomerTicketFact[]> {
  const map = new Map<string, CustomerTicketFact[]>();
  for (const t of tickets) {
    if (!t || !t.customer_id || !t.id) continue;
    const list = map.get(t.customer_id) ?? [];
    list.push({ id: t.id, plan_id: t.plan_id ?? null, state: ticketState(t, today), remaining: ticketRemaining(t), expires_on: t.expires_on ?? null, updated_on: jstDate(t.updated_at) });
    map.set(t.customer_id, list);
  }
  for (const list of map.values()) list.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  return map;
}

const ofPlans = (tickets: CustomerTicketFact[] | undefined, ids: string[] | undefined): CustomerTicketFact[] => {
  const list = tickets ?? [];
  return ids && ids.length > 0 ? list.filter((t) => !!t.plan_id && ids.includes(t.plan_id)) : list;
};
const isState = (state: TicketState) => (t: CustomerTicketFact) => t.state === state;
const isLow = (max: number) => (t: CustomerTicketFact) => t.state === 'active' && t.remaining !== null && t.remaining <= max;
const isExpiring = (days: number, today: string) => (t: CustomerTicketFact) => {
  if (t.state !== 'active' || !t.expires_on) return false;
  const left = daysBetween(today, t.expires_on);
  return left >= 0 && left <= days;
};

/** そのお客様の券が、条件に合うか */
export function matchTicketAudience(tickets: CustomerTicketFact[] | undefined, cond: TicketAudience, today: string): boolean {
  const list = ofPlans(tickets, cond.plan_ids);
  const hasActive = list.some(isState('active'));
  switch (cond.state) {
    case 'have':
      return hasActive;
    case 'none':
      return !hasActive;
    case 'low':
      return list.some(isLow(cond.remaining_max ?? TICKET_REMAINING_DEFAULT));
    case 'expiring':
      return list.some(isExpiring(cond.within_days ?? TICKET_WITHIN_DAYS_DEFAULT, today));
    case 'ended':
      return !hasActive && list.some((t) => t.state === 'used_up' || t.state === 'expired');
    default:
      return false;
  }
}

function plansText(ids: string[] | undefined, planName?: (id: string) => string): string {
  if (!ids || ids.length === 0) return '';
  return `（${ids.map((id) => `「${planName?.(id) ?? '回数券'}」`).join('・')}）`;
}

/** 一覧・確認に出す条件の要約 */
export function describeTicketAudience(cond: TicketAudience, planName?: (id: string) => string): string {
  const plans = plansText(cond.plan_ids, planName);
  switch (cond.state) {
    case 'have':
      return `回数券${plans}を持っている`;
    case 'none':
      return `回数券${plans}を持っていない`;
    case 'low':
      return `回数券${plans}の残り ${cond.remaining_max ?? TICKET_REMAINING_DEFAULT} 回以下`;
    case 'expiring':
      return `回数券${plans}の期限まで ${cond.within_days ?? TICKET_WITHIN_DAYS_DEFAULT} 日以内`;
    case 'ended':
      return `回数券${plans}を使い切った・期限切れ`;
    default:
      return '回数券';
  }
}

// ---------------------------------------------------------------------------
// 自動配信のきっかけ
// ---------------------------------------------------------------------------

export type TicketTrigger = Extract<AutomationTrigger, { type: 'ticket' }>;

export const TICKET_TRIGGER_EVENTS: Array<{ id: TicketTrigger['event']; label: string }> = [
  { id: 'low', label: '残りが少なくなったとき' },
  { id: 'expiring', label: '期限が近づいたとき' },
  { id: 'used_up', label: '使い切ったとき' },
];

export const TICKET_DEFAULT_TRIGGER: TicketTrigger = { type: 'ticket', event: 'low', remaining_max: 1, within_days: 14, plan_ids: [] };

export function normalizeTicketTrigger(raw: unknown): TicketTrigger | null {
  if (!raw || typeof raw !== 'object') return null;
  const o = raw as Record<string, unknown>;
  const event = TICKET_TRIGGER_EVENTS.find((e) => e.id === o.event)?.id;
  if (!event) return null;
  return {
    type: 'ticket',
    event,
    remaining_max: int(o.remaining_max, 1, TICKET_REMAINING_MAX, TICKET_DEFAULT_TRIGGER.remaining_max),
    within_days: int(o.within_days, 1, TICKET_WITHIN_DAYS_MAX, TICKET_DEFAULT_TRIGGER.within_days),
    plan_ids: planIds(o.plan_ids),
  };
}

/**
 * 今日そのお客様がきっかけに当たる券の marker（当たらなければ空）。
 * 券が 2 枚あれば 2 つ返す（呼び出し側が、まだ送っていない最初の 1 つを使う）
 */
export function ticketTriggerMarkers(trigger: TicketTrigger, tickets: CustomerTicketFact[] | undefined, today: string): string[] {
  const list = ofPlans(tickets, trigger.plan_ids);
  switch (trigger.event) {
    case 'low':
      return list.filter(isLow(trigger.remaining_max)).map((t) => `ticket:low:${t.id}`);
    case 'expiring':
      return list.filter(isExpiring(trigger.within_days, today)).map((t) => `ticket:exp:${t.id}:${t.expires_on}`);
    case 'used_up': {
      if (list.some(isState('active'))) return [];
      return list
        .filter((t) => {
          if (t.state !== 'used_up' || !t.updated_on) return false;
          const ago = daysBetween(t.updated_on, today);
          return ago >= 0 && ago < AUTOMATION_TICKET_WINDOW_DAYS;
        })
        .map((t) => `ticket:end:${t.id}`);
    }
    default:
      return [];
  }
}

export function describeTicketTrigger(t: TicketTrigger, planName?: (id: string) => string): string {
  const plans = plansText(t.plan_ids, planName);
  if (t.event === 'low') return `回数券${plans}の残りが ${t.remaining_max} 回以下になったとき`;
  if (t.event === 'expiring') return `回数券${plans}の期限まで ${t.within_days} 日以内になったとき`;
  return `回数券${plans}を使い切ったとき`;
}
