import { describe, it, expect } from 'vitest';
import { hasCustomerCaution, lastVisitLabel, resolveCustomersView, segmentBadgeClass } from '../customer-list-view';

describe('customer-list-view', () => {
  it('resolveCustomersView: analytics だけ分析。ほかは一覧', () => {
    expect(resolveCustomersView('analytics')).toBe('analytics');
    expect(resolveCustomersView('list')).toBe('list');
    expect(resolveCustomersView(null)).toBe('list');
    expect(resolveCustomersView('x')).toBe('list');
    // 回数券は、表示している店舗だけ
    expect(resolveCustomersView('tickets')).toBe('list');
    expect(resolveCustomersView('tickets', { tickets: true })).toBe('tickets');
  });
  it('hasCustomerCaution: アレルギー・既往歴のどちらかに中身があるときだけ', () => {
    expect(hasCustomerCaution({ allergies: 'ジアミン' })).toBe(true);
    expect(hasCustomerCaution({ medical_history: '腰痛' })).toBe(true);
    expect(hasCustomerCaution({ allergies: '  ', medical_history: '' })).toBe(false);
    expect(hasCustomerCaution({ allergies: null, medical_history: null })).toBe(false);
    expect(hasCustomerCaution({})).toBe(false);
  });
  it('segmentBadgeClass: セグメントごとに違う色', () => {
    const all = (['new', 'repeat', 'vip', 'dormant'] as const).map(segmentBadgeClass);
    expect(new Set(all).size).toBe(4);
  });
  it('lastVisitLabel: 今年は月日だけ、ほかの年は年も。無ければ「来店なし」', () => {
    expect(lastVisitLabel('2026-11-12', '2026-12-02')).toBe('最終来店 11/12');
    expect(lastVisitLabel('2025-03-08T00:00:00Z', '2026-12-02')).toBe('最終来店 2025/3/8');
    expect(lastVisitLabel(null, '2026-12-02')).toBe('来店なし');
    expect(lastVisitLabel('abc', '2026-12-02')).toBe('来店なし');
  });
});
