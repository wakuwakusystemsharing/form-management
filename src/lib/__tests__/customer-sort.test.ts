import { describe, expect, it } from 'vitest';
import { CUSTOMER_SORT_OPTIONS, DEFAULT_CUSTOMER_SORT, customerSortOrders, resolveCustomerSort, sortCustomers } from '@/lib/customer-sort';

const c = (id: string, o: Record<string, unknown> = {}) => ({ id, name: id, name_kana: null, created_at: '2026-01-01T00:00:00Z', last_visit_date: null, total_visits: 0, total_spent: 0, ...o });
const ids = (list: Array<{ id: string }>) => list.map((x) => x.id).join(',');

describe('顧客一覧の並び替え', () => {
  it('知らない値・空は「最終来店が新しい順」', () => {
    expect(DEFAULT_CUSTOMER_SORT).toBe('last_visit_desc');
    expect(resolveCustomerSort(null)).toBe('last_visit_desc');
    expect(resolveCustomerSort('drop table')).toBe('last_visit_desc');
    expect(resolveCustomerSort('created_desc')).toBe('created_desc');
    expect(CUSTOMER_SORT_OPTIONS).toHaveLength(7);
  });

  it('どの並びも、最後は id で順番が決まる（ページ送りで重ならない）', () => {
    for (const o of CUSTOMER_SORT_OPTIONS) {
      const orders = customerSortOrders(o.value);
      expect(orders[orders.length - 1]).toEqual({ column: 'id', ascending: true });
    }
  });

  const list = [
    c('a', { last_visit_date: '2026-11-01', total_visits: 3, total_spent: 9000, created_at: '2026-02-01T00:00:00Z', name: '山田', name_kana: 'ヤマダ' }),
    c('b', { last_visit_date: '2026-12-01', total_visits: 1, total_spent: 30000, created_at: '2026-03-01T00:00:00Z', name: '青木', name_kana: 'アオキ' }),
    c('c', { created_at: '2026-04-01T00:00:00Z', name: 'たなか' }),
    c('d', { last_visit_date: '2026-06-01', total_visits: 8, total_spent: 12000, created_at: '2026-01-15T00:00:00Z', name: 'かとう' }),
  ];

  it('最終来店: 新しい順 / 古い順（来店なしはどちらも後ろ）', () => {
    expect(ids(sortCustomers(list, 'last_visit_desc'))).toBe('b,a,d,c');
    expect(ids(sortCustomers(list, 'last_visit_asc'))).toBe('d,a,b,c');
  });

  it('追加された順', () => {
    expect(ids(sortCustomers(list, 'created_desc'))).toBe('c,b,a,d');
    expect(ids(sortCustomers(list, 'created_asc'))).toBe('d,a,b,c');
  });

  it('来店回数・利用金額が多い順', () => {
    expect(ids(sortCustomers(list, 'visits_desc'))).toBe('d,a,b,c');
    expect(ids(sortCustomers(list, 'spent_desc'))).toBe('b,d,a,c');
  });

  it('名前順: フリガナのある人が五十音順で先、無い人は名前の文字の順', () => {
    expect(ids(sortCustomers(list, 'name_asc'))).toBe('b,a,d,c');
  });

  it('元の配列は変えない', () => {
    const before = ids(list);
    sortCustomers(list, 'spent_desc');
    expect(ids(list)).toBe(before);
  });
});
