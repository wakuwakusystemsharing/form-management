import { describe, expect, it } from 'vitest';
import { AUTOMATION_CHECKIN_WINDOW_DAYS, buildCheckinFacts, checkinSinceDate, checkinTriggerMarkers, describeCheckinTrigger, normalizeCheckinTrigger } from '@/lib/broadcast-checkin';
import { AUTOMATION_TEMPLATES, describeAutomationTrigger, normalizeAutomationTrigger, pickAutomationTargets } from '@/lib/broadcast-automation';
import type { AudienceCustomer, CustomerFacts } from '@/types/broadcast';

const customer = (id: string, over: Partial<AudienceCustomer> = {}): AudienceCustomer => ({
  id, name: id, line_user_id: `U_${id}`, line_display_name: null, line_friend_flag: true, line_blocked_at: null, line_opt_out_at: null,
  tags: [], gender: null, birthday: null, total_visits: 1, total_spent: 0, first_visit_date: null, last_visit_date: null, ...over,
});
const facts = (checkins: Array<{ date: string; qr_id: string }>): CustomerFacts => ({ menus: [], formIds: [], hasUpcomingReservation: false, surveyAnswers: [], checkins });

describe('来店 QR のきっかけ: 形', () => {
  it('日数は 1〜365 に収め、QR の ID は重複を除く', () => {
    expect(normalizeCheckinTrigger({ days_after: 0, qr_ids: ['a', 'a', 1, '<x>'] })).toEqual({ type: 'checkin', days_after: 1, qr_ids: ['a'] });
    expect(normalizeCheckinTrigger({ days_after: 999 }).days_after).toBe(365);
    expect(normalizeCheckinTrigger({}).days_after).toBe(3);
    expect(normalizeAutomationTrigger({ type: 'checkin', days_after: 7 })).toEqual({ type: 'checkin', days_after: 7, qr_ids: [] });
  });

  it('説明とテンプレート', () => {
    expect(describeCheckinTrigger({ type: 'checkin', days_after: 3, qr_ids: [] })).toBe('来店 QR を読んだ 3 日後');
    expect(describeAutomationTrigger({ type: 'checkin', days_after: 3, qr_ids: ['q1'] }, { qrName: () => 'レジ横' })).toBe('来店 QR を読んだ 3 日後（レジ横）');
    expect(AUTOMATION_TEMPLATES.some((t) => t.id === 'checkin')).toBe(true);
  });
});

describe('来店 QR のきっかけ: 判定', () => {
  const t = { type: 'checkin' as const, days_after: 3, qr_ids: [] as string[] };

  it('読んだ日の N 日後から、決まった日数のあいだだけ対象', () => {
    const c = [{ date: '2026-12-01', qr_id: 'q1' }];
    expect(checkinTriggerMarkers(t, c, '2026-12-03')).toEqual([]);
    expect(checkinTriggerMarkers(t, c, '2026-12-04')).toEqual(['checkin:2026-12-01']);
    expect(checkinTriggerMarkers(t, c, `2026-12-${String(4 + AUTOMATION_CHECKIN_WINDOW_DAYS - 1).padStart(2, '0')}`)).toEqual(['checkin:2026-12-01']);
    expect(checkinTriggerMarkers(t, c, `2026-12-${String(4 + AUTOMATION_CHECKIN_WINDOW_DAYS).padStart(2, '0')}`)).toEqual([]);
    expect(checkinTriggerMarkers(t, undefined, '2026-12-04')).toEqual([]);
  });

  it('何回か読んでいれば、新しい読み取りが先。QR を選ぶとその QR だけ', () => {
    const c = [{ date: '2026-12-01', qr_id: 'q1' }, { date: '2026-12-03', qr_id: 'q2' }];
    expect(checkinTriggerMarkers(t, c, '2026-12-07')).toEqual(['checkin:2026-12-03', 'checkin:2026-12-01']);
    expect(checkinTriggerMarkers({ ...t, qr_ids: ['q1'] }, c, '2026-12-07')).toEqual(['checkin:2026-12-01']);
  });

  it('読む範囲の始まり', () => {
    expect(checkinSinceDate(t, '2026-12-20')).toBe('2026-12-03');
  });

  it('顧客 ID が無い記録は、LINE ユーザー ID で顧客に結び付ける', () => {
    const map = buildCheckinFacts(
      [{ customer_id: 'a', line_user_id: 'U_a', scanned_on: '2026-12-01', qr_id: 'q1' }, { customer_id: null, line_user_id: 'U_b', scanned_on: '2026-12-02', qr_id: 'q1' }, { customer_id: null, line_user_id: 'U_x', scanned_on: '2026-12-02', qr_id: 'q1' }],
      [{ id: 'a', line_user_id: 'U_a' }, { id: 'b', line_user_id: 'U_b' }]
    );
    expect([...map.keys()]).toEqual(['a', 'b']);
  });

  it('同じ読み取りには 1 回だけ。次に読めば、また送る。配信停止の人には送らない', () => {
    const now = new Date('2026-12-07T03:00:00Z');
    const customers = [customer('a'), customer('b', { line_opt_out_at: '2026-01-01T00:00:00Z' }), customer('c')];
    const f = new Map<string, CustomerFacts>([
      ['a', facts([{ date: '2026-12-01', qr_id: 'q1' }, { date: '2026-12-03', qr_id: 'q1' }])],
      ['b', facts([{ date: '2026-12-03', qr_id: 'q1' }])],
      ['c', facts([])],
    ]);
    const pick = (sends: Array<{ customer_id: string; marker: string; sent_at: string }>) => pickAutomationTargets({ trigger: t, audience: {}, resend_after_days: null, customers, facts: f, sends, now });
    expect(pick([]).map((x) => [x.customer.id, x.marker])).toEqual([['a', 'checkin:2026-12-03']]);
    expect(pick([{ customer_id: 'a', marker: 'checkin:2026-12-03', sent_at: '2026-12-06T03:00:00Z' }]).map((x) => x.marker)).toEqual(['checkin:2026-12-01']);
    expect(pick([{ customer_id: 'a', marker: 'checkin:2026-12-03', sent_at: '2026-12-06T03:00:00Z' }, { customer_id: 'a', marker: 'checkin:2026-12-01', sent_at: '2026-12-05T03:00:00Z' }])).toEqual([]);
  });
});
