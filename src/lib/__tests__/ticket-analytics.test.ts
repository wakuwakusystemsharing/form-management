/**
 * 回数券の分析（純粋ロジック）
 */
import { describe, expect, it } from 'vitest';
import { computeTicketAnalytics, normalizeTicketAnalyticsPeriod } from '@/lib/ticket-analytics';
import type { CustomerTicket } from '@/lib/customer-tickets';

const TODAY = '2026-12-10';

function ticket(p: Partial<CustomerTicket> & { id: string; customer_id: string }): CustomerTicket {
  return {
    store_id: 'st1',
    plan_id: 'p-cut',
    name: 'カット 5 回券',
    kind: 'count',
    total_count: 5,
    used_count: 0,
    price: 20000,
    purchased_on: '2026-11-05',
    expires_on: null,
    note: '',
    status: 'active',
    closed_reason: '',
    closed_at: null,
    created_at: `${p.purchased_on ?? '2026-11-05'}T01:00:00Z`,
    updated_at: '2026-12-01T00:00:00Z',
    ...p,
  };
}
const usedOn = (used_on: string, over: Record<string, unknown> = {}) => ({ action: 'use' as const, used_on, undone_at: null, created_at: `${used_on}T03:00:00Z`, ...over });

const PLANS = [{ id: 'p-cut', name: 'カット 5 回券（新しい名前）' }, { id: 'p-pass', name: '通い放題' }];
const TICKETS = [
  ticket({ id: 't1', customer_id: 'a', used_count: 2 }), // 使える（残り 3）
  ticket({ id: 't2', customer_id: 'b', used_count: 5, purchased_on: '2026-10-01' }), // 使い切り
  ticket({ id: 't3', customer_id: 'b', purchased_on: '2026-12-01' }), // b が買い足した（使える。残り 5）
  ticket({ id: 't4', customer_id: 'c', used_count: 1, purchased_on: '2026-06-01', expires_on: '2026-11-30' }), // 期限切れ（4 回残した）
  ticket({ id: 't5', customer_id: 'd', plan_id: 'p-pass', name: '通い放題', kind: 'period', total_count: null, used_count: 12, price: 30000, expires_on: '2026-12-31' }), // 通い放題
  ticket({ id: 't6', customer_id: 'e', status: 'closed', price: 20000 }), // 店舗が終了にした
  ticket({ id: 't7', customer_id: 'f', plan_id: null, name: '昔の券', used_count: 3, total_count: 3, purchased_on: '2025-01-10', price: 0 }), // 種類の分からない古い券
];
const LOGS = [usedOn('2026-11-10'), usedOn('2026-11-20'), usedOn('2026-12-02'), usedOn('2026-12-03', { undone_at: '2026-12-03T05:00:00Z' }), usedOn('2026-10-15'), { action: 'issue' as const, used_on: null, undone_at: null, created_at: '2026-11-05T01:00:00Z' }];

describe('normalizeTicketAnalyticsPeriod', () => {
  it('形のおかしい日付は、制限なしにする', () => {
    expect(normalizeTicketAnalyticsPeriod('2026-11-01', '2026-11-30')).toEqual({ date_from: '2026-11-01', date_to: '2026-11-30' });
    expect(normalizeTicketAnalyticsPeriod('2026/11/01', null)).toEqual({ date_from: null, date_to: null });
    expect(normalizeTicketAnalyticsPeriod(undefined, "2026-11-30'; drop")).toEqual({ date_from: null, date_to: null });
  });
});

describe('computeTicketAnalytics', () => {
  const all = computeTicketAnalytics({ plans: PLANS, tickets: TICKETS, logs: LOGS, today: TODAY });

  it('全期間: 渡した枚数・金額・使われた回数（取り消し・渡した記録は数えない）', () => {
    expect(all.summary).toMatchObject({ issued: 7, issued_amount: 130000, uses: 4 });
  });

  it('いま使える回数券: 枚数・人数・回数型の残りの合計（通い放題の残りは足さない）', () => {
    expect(all.summary).toMatchObject({ active_tickets: 3, active_customers: 3, remaining_total: 8 });
  });

  it('状態の内訳と、回数を残して期限が切れた回数券', () => {
    expect(all.states).toEqual({ active: 3, used_up: 2, expired: 1, closed: 1 });
    expect(all.lapsed).toEqual({ tickets: 1, count: 4 });
  });

  it('種類ごと: 名前はいまの種類の名前。使われた割合は回数型だけ。枚数の多い順', () => {
    expect(all.by_plan.map((p) => [p.name, p.issued, p.amount, p.use_rate])).toEqual([
      ['カット 5 回券（新しい名前）', 5, 100000, 32], // (2 + 5 + 0 + 1 + 0) / 25
      ['通い放題', 1, 30000, null],
      ['昔の券', 1, 0, 100],
    ]);
  });

  it('買い足し: 使い切った・期限が切れたお客様のうち、そのあと別の回数券を持った人', () => {
    // b（使い切り → 買い足した）/ c（期限切れ）/ f（使い切り）。店舗が終了にした e は数えない
    expect(all.renewal).toEqual({ ended_customers: 3, renewed_customers: 1, rate: 33 });
    const none = computeTicketAnalytics({ plans: [], tickets: [TICKETS[0]], logs: [], today: TODAY });
    expect(none.renewal).toEqual({ ended_customers: 0, renewed_customers: 0, rate: null });
  });

  it('月ごと: 渡した枚数・金額・使われた回数', () => {
    expect(all.monthly).toEqual([
      { month: '2025-01', issued: 1, amount: 0, uses: 0 },
      { month: '2026-06', issued: 1, amount: 20000, uses: 0 },
      { month: '2026-10', issued: 1, amount: 20000, uses: 1 },
      { month: '2026-11', issued: 3, amount: 70000, uses: 2 },
      { month: '2026-12', issued: 1, amount: 20000, uses: 1 },
    ]);
  });

  it('期間でしぼる: 渡した日・使った日で見る。いま使える回数券と買い足しは変わらない', () => {
    const nov = computeTicketAnalytics({ plans: PLANS, tickets: TICKETS, logs: LOGS, dateFrom: '2026-11-01', dateTo: '2026-11-30', today: TODAY });
    expect(nov.summary).toMatchObject({ issued: 3, issued_amount: 70000, uses: 2, active_tickets: 3, remaining_total: 8 });
    expect(nov.states).toEqual({ active: 2, used_up: 0, expired: 0, closed: 1 });
    expect(nov.lapsed).toEqual({ tickets: 0, count: 0 });
    expect(nov.renewal).toEqual(all.renewal);
    expect(nov.monthly.map((m) => m.month)).toEqual(['2026-11']);
  });

  it('使った日の無い記録は、記録した日時（日本時間）で数える', () => {
    const r = computeTicketAnalytics({ plans: [], tickets: [], logs: [{ action: 'use', used_on: null, undone_at: null, created_at: '2026-11-30T16:00:00Z' }], dateFrom: '2026-12-01', dateTo: '2026-12-31', today: TODAY });
    expect(r.summary.uses).toBe(1);
  });

  it('お客様の名前・ID を返さない', () => {
    const json = JSON.stringify(all);
    expect(json).not.toContain('customer_id');
    expect(json).not.toContain('"t1"');
  });
});
