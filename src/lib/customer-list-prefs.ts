/**
 * 顧客一覧の「LINE 友だちのみも表示」のチェックを、端末ごと・店舗ごとに覚える。
 * DB には保存しない（localStorage）。保存先が使えないとき（プライベートウィンドウなど）は覚えないだけで、画面は今までどおり動く。
 */

import { DEFAULT_CUSTOMER_SORT, resolveCustomerSort, type CustomerSortKey } from '@/lib/customer-sort';

type PrefStorage = Pick<Storage, 'getItem' | 'setItem'>;

export function showFriendsStorageKey(storeId: string): string {
  return `customer_list_show_friends_${storeId}`;
}

function browserStorage(): PrefStorage | null {
  try {
    return typeof window === 'undefined' ? null : window.localStorage;
  } catch {
    return null;
  }
}

/** 覚えている値を読む。覚えていない・読めないときは false（既定 = 表示しない） */
export function readShowFriends(storeId: string, storage: PrefStorage | null = browserStorage()): boolean {
  if (!storage) return false;
  try {
    return storage.getItem(showFriendsStorageKey(storeId)) === '1';
  } catch {
    return false;
  }
}

export function customerSortStorageKey(storeId: string): string {
  return `customer_list_sort_${storeId}`;
}

/** 覚えている並び替えを読む（覚えていない・知らない値は既定 = 最終来店が新しい順） */
export function readCustomerSort(storeId: string, storage: PrefStorage | null = browserStorage()): CustomerSortKey {
  if (!storage) return DEFAULT_CUSTOMER_SORT;
  try {
    return resolveCustomerSort(storage.getItem(customerSortStorageKey(storeId)));
  } catch {
    return DEFAULT_CUSTOMER_SORT;
  }
}

/** 選んだ並び替えを覚える */
export function writeCustomerSort(storeId: string, value: CustomerSortKey, storage: PrefStorage | null = browserStorage()): void {
  if (!storage) return;
  try {
    storage.setItem(customerSortStorageKey(storeId), value);
  } catch {
    // 保存できなくても、画面の動きは変えない
  }
}

/** チェックの状態を覚える（入れた = '1' / 外した = '0'） */
export function writeShowFriends(storeId: string, value: boolean, storage: PrefStorage | null = browserStorage()): void {
  if (!storage) return;
  try {
    storage.setItem(showFriendsStorageKey(storeId), value ? '1' : '0');
  } catch {
    // 保存できなくても、画面の動きは変えない
  }
}
