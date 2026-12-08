/**
 * 配信の条件・自動配信のきっかけ「回数券」（純粋ロジック）
 */
import { describe, expect, it } from 'vitest';
import {
  buildTicketFacts,
  describeTicketAudience,
  describeTicketTrigger,
  matchTicketAudience,
  normalizeTicketAudience,
  normalizeTicketTrigger,
  ticketTriggerMarkers,
  type FactTicket,
} from '@/lib/broadcast-tickets';
import { buildCustomerFacts, describeAudience, isAudienceUnfiltered, matchAudience, normalizeAudience, selectAudience } from '@/lib/broadcast-audience';
import { AUTOMATION_TEMPLATES, describeAutomationTrigger, normalizeAutomationTrigger, pickAutomationTargets } from '@/lib/broadcast-automation';
import type { AudienceCustomer } from '@/types/broadcast';

const TODAY = '2026-12-10';
const NOW = new Date('2026-12-10T03:00:00Z');

function ticket(p: Partial<FactTicket> & { id: string; customer_id: string }): FactTicket {
  return { plan_id: 'p-cut', kind: 'count', total_count: 5, used_count: 0, expires_on: null, status: 'active', updated_at: '2026-12-01T00:00:00Z', ...p };
}

function customer(id: string, n: number): AudienceCustomer {
  return { id, name: id, line_user_id: `U${String(n).padStart(32, '0')}`, line_display_name: null, line_friend_flag: true, line_opt_out_at: null, tags: [], gender: null, birthday: null, total_visits: 1, total_spent: 0, first_visit_date: null, last_visit_date: null };
}

const TICKETS: FactTicket[] = [
  ticket({ id: 't1', customer_id: 'full', used_count: 0 }), // 残り 5
  ticket({ id: 't2', customer_id: 'low', used_count: 4 }), // 残り 1
  ticket({ id: 't3', customer_id: 'used', used_count: 5, updated_at: '2026-12-08T03:00:00Z' }), // 使い切り（2 日前）
  ticket({ id: 't4', customer_id: 'expired', expires_on: '2026-12-09' }), // 期限切れ
  ticket({ id: 't5', customer_id: 'soon', expires_on: '2026-12-20' }), // 期限まで 10 日
  ticket({ id: 't6', customer_id: 'pass', plan_id: 'p-pass', kind: 'period', total_count: null, used_count: 30, expires_on: '2026-12-31' }), // 通い放題
  ticket({ id: 't7', customer_id: 'closed', status: 'closed' }), // 店舗が終了にした
  ticket({ id: 't8', customer_id: 'renewed', used_count: 5, updated_at: '2026-12-08T03:00:00Z' }), // 使い切ったが…
  ticket({ id: 't9', customer_id: 'renewed', used_count: 0 }), // 新しい券を持っている
  ticket({ id: 't10', customer_id: 'last-day', expires_on: TODAY }), // 期限の日（まだ使える）
];
const facts = buildTicketFacts(TICKETS, TODAY);
const of = (id: string) => facts.get(id);

describe('normalizeTicketAudience', () => {
  it('形のおかしいものは条件なし。数字は範囲に収め、いらない項目は落とす', () => {
    expect(normalizeTicketAudience(null)).toBeUndefined();
    expect(normalizeTicketAudience({ state: 'nope' })).toBeUndefined();
    expect(normalizeTicketAudience({ state: 'have', remaining_max: 3, within_days: 5 })).toEqual({ state: 'have' });
    expect(normalizeTicketAudience({ state: 'low' })).toEqual({ state: 'low', remaining_max: 1 });
    expect(normalizeTicketAudience({ state: 'low', remaining_max: 500 })).toEqual({ state: 'low', remaining_max: 99 });
    expect(normalizeTicketAudience({ state: 'expiring', within_days: '14' })).toEqual({ state: 'expiring', within_days: 14 });
    expect(normalizeTicketAudience({ state: 'ended', plan_ids: ['a', 'a', '', 3, 'b'] })).toEqual({ state: 'ended', plan_ids: ['a', 'b'] });
  });

  it('配信先の条件として保存でき、絞り込みに数える', () => {
    const a = normalizeAudience({ tickets: { state: 'low', remaining_max: 2 } });
    expect(a).toEqual({ tickets: { state: 'low', remaining_max: 2 } });
    expect(isAudienceUnfiltered(a)).toBe(false);
    expect(isAudienceUnfiltered(normalizeAudience({ tickets: { state: 'x' } }))).toBe(true);
  });
});

describe('matchTicketAudience', () => {
  const who = (cond: Parameters<typeof matchTicketAudience>[1]) => ['full', 'low', 'used', 'expired', 'soon', 'pass', 'closed', 'renewed', 'last-day', 'nobody'].filter((id) => matchTicketAudience(of(id), cond, TODAY));

  it('持っている / 持っていない = いま使える券があるか（期限の日はまだ使える）', () => {
    expect(who({ state: 'have' })).toEqual(['full', 'low', 'soon', 'pass', 'renewed', 'last-day']);
    expect(who({ state: 'none' })).toEqual(['used', 'expired', 'closed', 'nobody']);
  });

  it('残りが少ない = 使える回数型の券だけ（通い放題・使い切りは含めない）', () => {
    expect(who({ state: 'low', remaining_max: 1 })).toEqual(['low']);
    expect(who({ state: 'low', remaining_max: 5 })).toEqual(['full', 'low', 'soon', 'renewed', 'last-day']);
  });

  it('期限が近い = 使える券の期限まで N 日以内（期限の無い券・切れた券は含めない）', () => {
    expect(who({ state: 'expiring', within_days: 7 })).toEqual(['last-day']);
    expect(who({ state: 'expiring', within_days: 10 })).toEqual(['soon', 'last-day']);
    expect(who({ state: 'expiring', within_days: 30 })).toEqual(['soon', 'pass', 'last-day']);
  });

  it('使い切った・期限切れ = 使える券を持っていない人だけ（店舗が終了にした券は数えない）', () => {
    expect(who({ state: 'ended' })).toEqual(['used', 'expired']);
  });

  it('種類で絞ると、その種類の券だけを見る', () => {
    expect(who({ state: 'have', plan_ids: ['p-pass'] })).toEqual(['pass']);
    expect(who({ state: 'none', plan_ids: ['p-pass'] })).not.toContain('pass');
    expect(who({ state: 'none', plan_ids: ['p-pass'] })).toContain('full');
  });

  it('配信先の判定に組み込まれる（券を読み込んでいないときは、持っていない扱い）', () => {
    const customers = [customer('full', 1), customer('low', 2), customer('used', 3)];
    const withTickets = buildCustomerFacts({ customers, reservations: [], visits: [], surveys: [], tickets: TICKETS, today: TODAY });
    const a = normalizeAudience({ tickets: { state: 'low', remaining_max: 1 } });
    expect(selectAudience(customers, withTickets, a, NOW).recipients.map((c) => c.id)).toEqual(['low']);
    const noTickets = buildCustomerFacts({ customers, reservations: [], visits: [], surveys: [], today: TODAY });
    expect(matchAudience(customers[1], noTickets.get('low'), a, NOW)).toBe(false);
    expect(matchAudience(customers[1], noTickets.get('low'), normalizeAudience({ tickets: { state: 'none' } }), NOW)).toBe(true);
  });
});

describe('表示', () => {
  it('条件の要約', () => {
    const name = (id: string) => (id === 'p-cut' ? 'カット 5 回券' : id);
    expect(describeTicketAudience({ state: 'have' })).toBe('回数券を持っている');
    expect(describeTicketAudience({ state: 'low', remaining_max: 2, plan_ids: ['p-cut'] }, name)).toBe('回数券（「カット 5 回券」）の残り 2 回以下');
    expect(describeTicketAudience({ state: 'expiring', within_days: 14 })).toBe('回数券の期限まで 14 日以内');
    expect(describeAudience({ tickets: { state: 'ended' }, upcoming_reservation: false })).toBe('今後の予約なし / 回数券を使い切った・期限切れ');
  });
});

describe('自動配信のきっかけ', () => {
  it('テンプレートに入っていて、保存する形に整えられる', () => {
    expect(AUTOMATION_TEMPLATES.some((t) => t.id === 'ticket')).toBe(true);
    expect(normalizeAutomationTrigger({ type: 'ticket', event: 'low' })).toEqual({ type: 'ticket', event: 'low', remaining_max: 1, within_days: 14, plan_ids: [] });
    expect(normalizeAutomationTrigger({ type: 'ticket', event: 'nope' })).toBeNull();
    expect(normalizeTicketTrigger({ event: 'expiring', within_days: 9999, plan_ids: ['a'] })).toEqual({ type: 'ticket', event: 'expiring', remaining_max: 1, within_days: 365, plan_ids: ['a'] });
    expect(describeAutomationTrigger({ type: 'ticket', event: 'low', remaining_max: 1, within_days: 14, plan_ids: [] })).toBe('回数券の残りが 1 回以下になったとき');
    expect(describeTicketTrigger({ type: 'ticket', event: 'used_up', remaining_max: 1, within_days: 14, plan_ids: ['p-cut'] }, () => 'カット 5 回券')).toBe('回数券（「カット 5 回券」）を使い切ったとき');
  });

  it('券ごとの marker を返す', () => {
    const t = (event: 'low' | 'expiring' | 'used_up', over: Record<string, unknown> = {}) => ({ type: 'ticket' as const, event, remaining_max: 1, within_days: 14, plan_ids: [] as string[], ...over });
    expect(ticketTriggerMarkers(t('low'), of('low'), TODAY)).toEqual(['ticket:low:t2']);
    expect(ticketTriggerMarkers(t('low'), of('full'), TODAY)).toEqual([]);
    expect(ticketTriggerMarkers(t('low'), of('pass'), TODAY)).toEqual([]);
    expect(ticketTriggerMarkers(t('expiring'), of('soon'), TODAY)).toEqual(['ticket:exp:t5:2026-12-20']);
    expect(ticketTriggerMarkers(t('expiring', { within_days: 5 }), of('soon'), TODAY)).toEqual([]);
    // 使い切った: 直近だけ。新しい券を持っている人・昔に使い切った人には送らない
    expect(ticketTriggerMarkers(t('used_up'), of('used'), TODAY)).toEqual(['ticket:end:t3']);
    expect(ticketTriggerMarkers(t('used_up'), of('renewed'), TODAY)).toEqual([]);
    expect(ticketTriggerMarkers(t('used_up'), of('used'), '2026-12-22')).toEqual([]);
    expect(ticketTriggerMarkers(t('used_up'), of('expired'), TODAY)).toEqual([]);
    expect(ticketTriggerMarkers(t('low', { plan_ids: ['p-pass'] }), of('low'), TODAY)).toEqual([]);
    expect(ticketTriggerMarkers(t('low'), undefined, TODAY)).toEqual([]);
  });

  it('対象者: 券ごとに 1 回。2 枚目の券が当たれば、もう一度送る', () => {
    const customers = [customer('two', 1), customer('full', 2)];
    const tickets = [ticket({ id: 'a1', customer_id: 'two', used_count: 4 }), ticket({ id: 'a2', customer_id: 'two', used_count: 5, total_count: 6 }), ticket({ id: 't1', customer_id: 'full' })];
    const f = buildCustomerFacts({ customers, reservations: [], visits: [], surveys: [], tickets, today: TODAY });
    const base = { trigger: { type: 'ticket' as const, event: 'low' as const, remaining_max: 1, within_days: 14, plan_ids: [] }, audience: {}, resend_after_days: null, customers, facts: f, now: NOW };
    expect(pickAutomationTargets({ ...base, sends: [] })).toEqual([{ customer: customers[0], marker: 'ticket:low:a1' }]);
    const sent1 = [{ customer_id: 'two', marker: 'ticket:low:a1', sent_at: '2026-12-09T03:00:00Z' }];
    expect(pickAutomationTargets({ ...base, sends: sent1 }).map((x) => x.marker)).toEqual(['ticket:low:a2']);
    const sent2 = [...sent1, { customer_id: 'two', marker: 'ticket:low:a2', sent_at: '2026-12-09T03:00:00Z' }];
    expect(pickAutomationTargets({ ...base, sends: sent2 })).toEqual([]);
    // 再送の間隔を入れると、別の券でもその日数は送らない
    expect(pickAutomationTargets({ ...base, resend_after_days: 7, sends: sent1 })).toEqual([]);
  });
});
