/**
 * 回数券の分析（純粋ロジック。回数券の第 5 弾）
 *
 * - 期間は「渡した日」（customer_tickets.purchased_on）と「使った日」（履歴の used_on）で見る。日付は文字列（YYYY-MM-DD）のまま扱う
 * - 金額は、回数券を渡したときに記録した金額（支払いは扱っていないので、記録の合計）
 * - 使われた回数は、取り消していない「使った」の履歴だけを数える
 * - 「いま使える券」「買い足し」は、期間に関係なく、いまの状態で出す
 * - お客様の名前・ID は返さない（件数と金額だけ）
 */
import { ticketRemaining, ticketState, type CustomerTicket, type TicketLog, type TicketPlan, type TicketState } from '@/lib/customer-tickets';

export interface TicketAnalyticsPlanRow {
  /** 種類の ID（種類の分からない券は名前） */
  key: string;
  name: string;
  /** 期間に渡した枚数 */
  issued: number;
  amount: number;
  /** 回数型の券の、全部の回数の合計・使った回数の合計 */
  total_count: number;
  used_count: number;
  /** 使われた割合（%。回数型の券が無ければ null） */
  use_rate: number | null;
}

export interface TicketAnalytics {
  period: { date_from: string | null; date_to: string | null };
  summary: {
    /** 期間に渡した枚数・金額の合計 */
    issued: number;
    issued_amount: number;
    /** 期間に使われた回数 */
    uses: number;
    /** いま使える券の枚数・持っているお客様の数・回数型の残りの回数の合計（期間に関係なく） */
    active_tickets: number;
    active_customers: number;
    remaining_total: number;
  };
  /** 種類ごと（期間に渡した券。枚数の多い順） */
  by_plan: TicketAnalyticsPlanRow[];
  /** 期間に渡した券の、いまの状態 */
  states: Record<TicketState, number>;
  /** 期間に渡した券のうち、回数を残して期限が切れたもの（枚数と、残った回数の合計） */
  lapsed: { tickets: number; count: number };
  /** 買い足し（全期間）: 使い切った・期限が切れた券のあるお客様のうち、そのあと別の券を持った人 */
  renewal: { ended_customers: number; renewed_customers: number; rate: number | null };
  /** 月ごと（渡した枚数・金額・使われた回数。どれかがある月だけ） */
  monthly: Array<{ month: string; issued: number; amount: number; uses: number }>;
}

const YMD = /^\d{4}-\d{2}-\d{2}/;

function ymdOf(value: unknown): string | null {
  if (typeof value !== 'string' || !value) return null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) return value;
  const t = Date.parse(value);
  if (Number.isNaN(t)) return YMD.test(value) ? value.slice(0, 10) : null;
  // 日時は日本時間の暦日に直す
  return new Date(t + 9 * 60 * 60 * 1000).toISOString().slice(0, 10);
}

/** 期間の指定（形のおかしい日付は null = 制限なし） */
export function normalizeTicketAnalyticsPeriod(dateFrom: unknown, dateTo: unknown): { date_from: string | null; date_to: string | null } {
  const ok = (v: unknown) => (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : null);
  return { date_from: ok(dateFrom), date_to: ok(dateTo) };
}

const pct = (part: number, whole: number): number | null => (whole > 0 ? Math.round((part / whole) * 100) : null);

export function computeTicketAnalytics(input: {
  plans: Array<Pick<TicketPlan, 'id' | 'name'>>;
  tickets: CustomerTicket[];
  /** 「使った」の履歴（取り消したものが混ざっていてもよい） */
  logs: Array<Pick<TicketLog, 'action' | 'used_on' | 'undone_at' | 'created_at'>>;
  dateFrom?: string | null;
  dateTo?: string | null;
  /** 日本時間の今日 */
  today: string;
}): TicketAnalytics {
  const period = normalizeTicketAnalyticsPeriod(input.dateFrom, input.dateTo);
  const inPeriod = (date: string | null): boolean => !!date && (!period.date_from || date >= period.date_from) && (!period.date_to || date <= period.date_to);
  const planNames = new Map(input.plans.map((p) => [p.id, p.name]));

  const months = new Map<string, { issued: number; amount: number; uses: number }>();
  const monthOf = (date: string) => {
    const key = date.slice(0, 7);
    let m = months.get(key);
    if (!m) {
      m = { issued: 0, amount: 0, uses: 0 };
      months.set(key, m);
    }
    return m;
  };

  const summary = { issued: 0, issued_amount: 0, uses: 0, active_tickets: 0, active_customers: 0, remaining_total: 0 };
  const states: Record<TicketState, number> = { active: 0, used_up: 0, expired: 0, closed: 0 };
  const lapsed = { tickets: 0, count: 0 };
  const byPlan = new Map<string, TicketAnalyticsPlanRow>();
  const activeCustomers = new Set<string>();
  const byCustomer = new Map<string, Array<{ ticket: CustomerTicket; state: TicketState }>>();

  for (const t of input.tickets) {
    const state = ticketState(t, input.today);
    const remaining = ticketRemaining(t);
    const list = byCustomer.get(t.customer_id) ?? [];
    list.push({ ticket: t, state });
    byCustomer.set(t.customer_id, list);

    if (state === 'active') {
      summary.active_tickets += 1;
      activeCustomers.add(t.customer_id);
      if (remaining !== null) summary.remaining_total += remaining;
    }

    const bought = ymdOf(t.purchased_on);
    if (!inPeriod(bought)) continue;
    const price = Number.isFinite(t.price) && t.price > 0 ? t.price : 0;
    summary.issued += 1;
    summary.issued_amount += price;
    states[state] += 1;
    const m = monthOf(bought as string);
    m.issued += 1;
    m.amount += price;
    if (state === 'expired' && remaining !== null && remaining > 0) {
      lapsed.tickets += 1;
      lapsed.count += remaining;
    }

    const key = t.plan_id || `name:${t.name}`;
    let row = byPlan.get(key);
    if (!row) {
      row = { key, name: (t.plan_id && planNames.get(t.plan_id)) || t.name || '回数券', issued: 0, amount: 0, total_count: 0, used_count: 0, use_rate: null };
      byPlan.set(key, row);
    }
    row.issued += 1;
    row.amount += price;
    if (t.kind === 'count') {
      const total = Math.max(0, t.total_count ?? 0);
      row.total_count += total;
      row.used_count += Math.min(total, Math.max(0, t.used_count));
    }
  }
  summary.active_customers = activeCustomers.size;

  for (const log of input.logs) {
    if (log.action !== 'use' || log.undone_at) continue;
    const date = ymdOf(log.used_on) ?? ymdOf(log.created_at);
    if (!inPeriod(date)) continue;
    summary.uses += 1;
    monthOf(date as string).uses += 1;
  }

  // 買い足し: 使い切った・期限が切れた券より後に作られた券が、そのお客様にあるか
  let ended = 0;
  let renewed = 0;
  for (const list of byCustomer.values()) {
    const endedTickets = list.filter((x) => x.state === 'used_up' || x.state === 'expired');
    if (endedTickets.length === 0) continue;
    ended += 1;
    const first = endedTickets.reduce((a, b) => (a.ticket.created_at <= b.ticket.created_at ? a : b));
    if (list.some((x) => x.ticket.id !== first.ticket.id && x.ticket.created_at > first.ticket.created_at)) renewed += 1;
  }

  const by_plan = [...byPlan.values()]
    .map((r) => ({ ...r, use_rate: pct(r.used_count, r.total_count) }))
    .sort((a, b) => b.issued - a.issued || b.amount - a.amount || a.name.localeCompare(b.name, 'ja'));

  const monthly = [...months.entries()].sort((a, b) => (a[0] < b[0] ? -1 : 1)).map(([month, v]) => ({ month, ...v }));

  return { period, summary, by_plan, states, lapsed, renewal: { ended_customers: ended, renewed_customers: renewed, rate: pct(renewed, ended) }, monthly };
}
