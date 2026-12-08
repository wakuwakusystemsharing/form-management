import { describe, expect, it } from 'vitest';
import {
  addMonthsYmd,
  defaultTicketExpiry,
  describeTicketAdjust,
  findReservationUse,
  formatTicketDate,
  isTicketExpiringSoon,
  isYmd,
  sortTickets,
  ticketBadgeText,
  ticketRemaining,
  ticketState,
  ticketStatusText,
  ticketUseBlocker,
  validateTicketAdjustInput,
  validateTicketIssueInput,
  validateTicketPlanInput,
  type CustomerTicket,
  type TicketLog,
} from '../customer-tickets';

const TODAY = '2026-12-07';

function ticket(over: Partial<CustomerTicket> = {}): CustomerTicket {
  return {
    id: 't1',
    store_id: 's1',
    customer_id: 'c1',
    plan_id: 'p1',
    name: 'カット 5 回券',
    kind: 'count',
    total_count: 5,
    used_count: 3,
    price: 20000,
    purchased_on: '2026-10-01',
    expires_on: '2027-03-31',
    note: '',
    status: 'active',
    closed_reason: '',
    closed_at: null,
    created_at: '2026-10-01T01:00:00.000Z',
    updated_at: '2026-10-01T01:00:00.000Z',
    ...over,
  };
}

describe('日付', () => {
  it('isYmd: 実在する日付だけ', () => {
    expect(isYmd('2026-12-07')).toBe(true);
    expect(isYmd('2026-02-30')).toBe(false);
    expect(isYmd('2026-1-5')).toBe(false);
    expect(isYmd(20261207)).toBe(false);
  });

  it('addMonthsYmd: その月に無い日は月末。年をまたぐ', () => {
    expect(addMonthsYmd('2026-01-31', 1)).toBe('2026-02-28');
    expect(addMonthsYmd('2026-11-15', 3)).toBe('2027-02-15');
    expect(addMonthsYmd('2028-01-31', 1)).toBe('2028-02-29');
  });

  it('defaultTicketExpiry: 買ってから n か月 = n か月後の前の日。期限なしは null', () => {
    expect(defaultTicketExpiry(6, '2026-12-07')).toBe('2027-06-06');
    expect(defaultTicketExpiry(1, '2026-12-01')).toBe('2026-12-31');
    expect(defaultTicketExpiry(1, '2026-01-31')).toBe('2026-02-27');
    expect(defaultTicketExpiry(null, '2026-12-07')).toBeNull();
  });

  it('formatTicketDate: 今年は月日だけ', () => {
    expect(formatTicketDate('2026-12-31', TODAY)).toBe('12/31');
    expect(formatTicketDate('2027-03-31', TODAY)).toBe('2027/3/31');
    expect(formatTicketDate(null, TODAY)).toBe('');
  });
});

describe('種類の入力', () => {
  it('回数型: 名前と回数が要る。期限は空でもよい', () => {
    const v = validateTicketPlanInput({ name: ' カット 5 回券 ', kind: 'count', count: '5', price: '20000', valid_months: '' });
    expect(v).toEqual({ ok: true, value: { name: 'カット 5 回券', kind: 'count', count: 5, price: 20000, valid_months: null, usable_menus: '', menu_names: [], count_sales: true } });
    expect(validateTicketPlanInput({ name: 'a', kind: 'count', count: 5, menu_names: [' カット ', 'カット', 3], count_sales: false })).toMatchObject({ ok: true, value: { menu_names: ['カット'], count_sales: false } });
    expect(validateTicketPlanInput({ name: '', kind: 'count', count: 5 }).ok).toBe(false);
    expect(validateTicketPlanInput({ name: 'x', kind: 'count', count: 0 }).ok).toBe(false);
    expect(validateTicketPlanInput({ name: 'x', kind: 'count', count: 2.5 }).ok).toBe(false);
    expect(validateTicketPlanInput({ name: 'x', kind: 'other', count: 5 }).ok).toBe(false);
  });

  it('期間型: 回数は持たず、有効期限が要る', () => {
    const v = validateTicketPlanInput({ name: '1 か月通い放題', kind: 'period', count: 9, valid_months: 1 });
    expect(v.ok && v.value.count).toBeNull();
    expect(v.ok && v.value.valid_months).toBe(1);
    expect(validateTicketPlanInput({ name: 'x', kind: 'period' }).ok).toBe(false);
  });

  it('金額・期限の範囲', () => {
    expect(validateTicketPlanInput({ name: 'x', kind: 'count', count: 5, price: -1 }).ok).toBe(false);
    expect(validateTicketPlanInput({ name: 'x', kind: 'count', count: 5, valid_months: 0 }).ok).toBe(false);
    expect(validateTicketPlanInput({ name: 'x', kind: 'count', count: 5, valid_months: 121 }).ok).toBe(false);
  });
});

describe('渡すときの入力', () => {
  const plan = { kind: 'count' as const, price: 20000, valid_months: 6 };

  it('何も指定しなければ、今日・種類の期限・種類の金額', () => {
    expect(validateTicketIssueInput({}, plan, TODAY)).toEqual({ ok: true, value: { purchased_on: TODAY, expires_on: '2027-06-06', price: 20000, note: '' } });
  });

  it('期限は日付で直せる。空を明示すると期限なし（回数型だけ）', () => {
    const v = validateTicketIssueInput({ purchased_on: '2026-12-01', expires_on: '2027-01-31', note: ' 現金 ' }, plan, TODAY);
    expect(v).toEqual({ ok: true, value: { purchased_on: '2026-12-01', expires_on: '2027-01-31', price: 20000, note: '現金' } });
    const none = validateTicketIssueInput({ expires_on: '' }, plan, TODAY);
    expect(none.ok && none.value.expires_on).toBeNull();
    expect(validateTicketIssueInput({ expires_on: '' }, { kind: 'period', price: 0, valid_months: 1 }, TODAY).ok).toBe(false);
  });

  it('先の日付の購入・買った日より前の期限は不可', () => {
    expect(validateTicketIssueInput({ purchased_on: '2026-12-08' }, plan, TODAY).ok).toBe(false);
    expect(validateTicketIssueInput({ purchased_on: '2026-12-01', expires_on: '2026-11-30' }, plan, TODAY).ok).toBe(false);
    expect(validateTicketIssueInput({ purchased_on: 'x' }, plan, TODAY).ok).toBe(false);
  });
});

describe('状態', () => {
  it('残り・状態・使えない理由', () => {
    expect(ticketRemaining(ticket())).toBe(2);
    expect(ticketState(ticket(), TODAY)).toBe('active');
    expect(ticketUseBlocker(ticket(), TODAY)).toBeNull();

    const usedUp = ticket({ used_count: 5 });
    expect(ticketState(usedUp, TODAY)).toBe('used_up');
    expect(ticketUseBlocker(usedUp, TODAY)).toContain('使い切');

    const expired = ticket({ expires_on: '2026-12-06' });
    expect(ticketState(expired, TODAY)).toBe('expired');
    expect(ticketUseBlocker(expired, TODAY)).toContain('期限');

    const closed = ticket({ status: 'closed' });
    expect(ticketState(closed, TODAY)).toBe('closed');
    expect(ticketUseBlocker(closed, TODAY)).toContain('終了');
  });

  it('期限の日は、まだ使える', () => {
    expect(ticketState(ticket({ expires_on: TODAY }), TODAY)).toBe('active');
  });

  it('期間型は回数で止まらない', () => {
    const period = ticket({ kind: 'period', total_count: null, used_count: 40, expires_on: '2026-12-31' });
    expect(ticketRemaining(period)).toBeNull();
    expect(ticketState(period, TODAY)).toBe('active');
    expect(ticketStatusText(period, TODAY)).toBe('通い放題 / 期限 12/31');
  });

  it('1 行の表示', () => {
    expect(ticketStatusText(ticket(), TODAY)).toBe('残り 2 回 / 期限 2027/3/31');
    expect(ticketStatusText(ticket({ expires_on: null }), TODAY)).toBe('残り 2 回 / 期限なし');
    expect(ticketStatusText(ticket({ used_count: 5 }), TODAY)).toBe('使い切り');
    expect(ticketStatusText(ticket({ expires_on: '2026-11-30' }), TODAY)).toBe('期限切れ（11/30 まで）');
    expect(ticketStatusText(ticket({ status: 'closed' }), TODAY)).toBe('終了');
  });

  it('期限が近い = 使える券で、30 日以内', () => {
    expect(isTicketExpiringSoon(ticket({ expires_on: '2027-01-06' }), TODAY)).toBe(true);
    expect(isTicketExpiringSoon(ticket({ expires_on: '2027-01-07' }), TODAY)).toBe(false);
    expect(isTicketExpiringSoon(ticket({ expires_on: null }), TODAY)).toBe(false);
    expect(isTicketExpiringSoon(ticket({ expires_on: '2026-12-10', used_count: 5 }), TODAY)).toBe(false);
  });

  it('並び: 使える券（期限の近い順）→ 使い切り → 期限切れ → 終了', () => {
    const list = [
      ticket({ id: 'closed', status: 'closed' }),
      ticket({ id: 'far', expires_on: '2027-06-30' }),
      ticket({ id: 'expired', expires_on: '2026-01-01' }),
      ticket({ id: 'none', expires_on: null }),
      ticket({ id: 'near', expires_on: '2026-12-20' }),
      ticket({ id: 'used', used_count: 5 }),
    ];
    expect(sortTickets(list, TODAY).map((t) => t.id)).toEqual(['near', 'far', 'none', 'used', 'expired', 'closed']);
  });

  it('一覧の印: 使える券だけ。2 枚以上は +N', () => {
    expect(ticketBadgeText([ticket()], TODAY)).toBe('回数券 残り 2 回');
    expect(ticketBadgeText([ticket({ id: 'a', expires_on: '2026-12-20' }), ticket({ id: 'b', kind: 'period', total_count: null, expires_on: '2026-12-10' })], TODAY)).toBe('通い放題 +1');
    expect(ticketBadgeText([ticket({ used_count: 5 }), ticket({ status: 'closed' })], TODAY)).toBeNull();
    expect(ticketBadgeText([], TODAY)).toBeNull();
  });
});

describe('手直し', () => {
  it('残りを変えると、全部の回数を直す（使った回数は変えない）', () => {
    const v = validateTicketAdjustInput(ticket(), { remaining: '4' });
    expect(v).toEqual({ ok: true, value: { total_count: 7 } });
    expect(v.ok && describeTicketAdjust(ticket(), v.value, TODAY)).toBe('残り 2 回 → 4 回');
  });

  it('期限を変える・なくす', () => {
    const v = validateTicketAdjustInput(ticket(), { expires_on: '2027-04-30' });
    expect(v).toEqual({ ok: true, value: { expires_on: '2027-04-30' } });
    expect(v.ok && describeTicketAdjust(ticket(), v.value, TODAY)).toBe('期限 2027/3/31 → 2027/4/30');
    expect(validateTicketAdjustInput(ticket(), { expires_on: '' })).toEqual({ ok: true, value: { expires_on: null } });
  });

  it('変わらない・おかしい入力は通さない', () => {
    expect(validateTicketAdjustInput(ticket(), { remaining: 2, expires_on: '2027-03-31' }).ok).toBe(false);
    expect(validateTicketAdjustInput(ticket(), { remaining: -1 }).ok).toBe(false);
    expect(validateTicketAdjustInput(ticket(), { expires_on: '2026-09-30' }).ok).toBe(false);
    const period = ticket({ kind: 'period', total_count: null });
    expect(validateTicketAdjustInput(period, { remaining: 3 }).ok).toBe(false);
    expect(validateTicketAdjustInput(period, { expires_on: '' }).ok).toBe(false);
  });
});

describe('予約で使った記録', () => {
  const log = (over: Partial<TicketLog>): TicketLog => ({ id: 'l1', store_id: 's1', ticket_id: 't1', customer_id: 'c1', action: 'use', reservation_id: 'r1', used_on: TODAY, note: '', by_name: '', undone_at: null, created_at: '', ...over });

  it('取り消していない「使った」だけを返す', () => {
    expect(findReservationUse([log({})], 'r1')?.id).toBe('l1');
    expect(findReservationUse([log({ undone_at: '2026-12-07T00:00:00Z' })], 'r1')).toBeNull();
    expect(findReservationUse([log({ action: 'undo' })], 'r1')).toBeNull();
    expect(findReservationUse([log({})], 'r2')).toBeNull();
    expect(findReservationUse([log({})], 'r1', 't2')).toBeNull();
    expect(findReservationUse([log({})], '')).toBeNull();
  });
});
