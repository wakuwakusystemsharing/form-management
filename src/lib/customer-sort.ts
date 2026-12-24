/**
 * 顧客一覧の並び替え（純粋ロジック。画面と API の両方で使う）
 *
 * - local（JSON）は sortCustomers、Supabase は customerSortOrders の順で order を重ねる = 同じ並びになる
 * - 値の無い人（来店なし・フリガナなし）は、どの並びでも後ろに置く
 */

export type CustomerSortKey =
  | 'last_visit_desc'
  | 'last_visit_asc'
  | 'created_desc'
  | 'created_asc'
  | 'visits_desc'
  | 'spent_desc'
  | 'name_asc';

export const DEFAULT_CUSTOMER_SORT: CustomerSortKey = 'last_visit_desc';

export const CUSTOMER_SORT_OPTIONS: Array<{ value: CustomerSortKey; label: string; hint: string }> = [
  { value: 'last_visit_desc', label: '最終来店が新しい順', hint: '最近来店したお客様から' },
  { value: 'last_visit_asc', label: '最終来店が古い順', hint: 'しばらく来店していないお客様から' },
  { value: 'created_desc', label: '追加が新しい順', hint: '顧客管理に追加された順（新しい人から）' },
  { value: 'created_asc', label: '追加が古い順', hint: '顧客管理に追加された順（古い人から）' },
  { value: 'visits_desc', label: '来店回数が多い順', hint: 'よく来店するお客様から' },
  { value: 'spent_desc', label: '利用金額が多い順', hint: '利用金額の合計が多いお客様から' },
  { value: 'name_asc', label: '名前順', hint: 'フリガナのあるお客様を五十音順で先に。フリガナが無い人は名前の文字の順' },
];

const KEYS = new Set<string>(CUSTOMER_SORT_OPTIONS.map((o) => o.value));

/** 知らない値・空は既定の並び（最終来店が新しい順） */
export function resolveCustomerSort(value: unknown): CustomerSortKey {
  return typeof value === 'string' && KEYS.has(value) ? (value as CustomerSortKey) : DEFAULT_CUSTOMER_SORT;
}

export interface CustomerSortOrder {
  column: 'last_visit_date' | 'created_at' | 'total_visits' | 'total_spent' | 'name_kana' | 'name' | 'id';
  ascending: boolean;
}

/** Supabase に重ねる order（上から順。値の無い行は常に後ろ = nullsFirst: false）。最後は必ず id で順番を決める（ページ送りで同じ人が 2 回出ないように） */
export function customerSortOrders(sort: CustomerSortKey): CustomerSortOrder[] {
  const tail: CustomerSortOrder[] = [{ column: 'created_at', ascending: false }, { column: 'id', ascending: true }];
  switch (sort) {
    case 'last_visit_asc':
      return [{ column: 'last_visit_date', ascending: true }, ...tail];
    case 'created_desc':
      return [{ column: 'created_at', ascending: false }, { column: 'id', ascending: true }];
    case 'created_asc':
      return [{ column: 'created_at', ascending: true }, { column: 'id', ascending: true }];
    case 'visits_desc':
      return [{ column: 'total_visits', ascending: false }, { column: 'last_visit_date', ascending: false }, ...tail];
    case 'spent_desc':
      return [{ column: 'total_spent', ascending: false }, { column: 'last_visit_date', ascending: false }, ...tail];
    case 'name_asc':
      return [{ column: 'name_kana', ascending: true }, { column: 'name', ascending: true }, { column: 'id', ascending: true }];
    default:
      return [{ column: 'last_visit_date', ascending: false }, ...tail];
  }
}

type SortableCustomer = {
  id?: string | null;
  name?: string | null;
  name_kana?: string | null;
  created_at?: string | null;
  last_visit_date?: string | null;
  total_visits?: number | null;
  total_spent?: number | null;
};

function valueOf(c: SortableCustomer, column: CustomerSortOrder['column']): string | number | null {
  const v = c[column];
  if (v === null || v === undefined) return null;
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  const s = String(v);
  return s.trim() === '' ? null : s;
}

function compareValues(a: string | number | null, b: string | number | null, ascending: boolean): number {
  if (a === null && b === null) return 0;
  if (a === null) return 1; // 値の無い人は後ろ
  if (b === null) return -1;
  const d = typeof a === 'number' && typeof b === 'number' ? a - b : String(a) < String(b) ? -1 : String(a) > String(b) ? 1 : 0;
  return ascending ? d : -d;
}

/** local（JSON）用: customerSortOrders と同じ順に並べた新しい配列を返す */
export function sortCustomers<T extends SortableCustomer>(customers: T[], sort: CustomerSortKey): T[] {
  const orders = customerSortOrders(sort);
  return [...customers].sort((a, b) => {
    for (const o of orders) {
      const d = compareValues(valueOf(a, o.column), valueOf(b, o.column), o.ascending);
      if (d !== 0) return d;
    }
    return 0;
  });
}
