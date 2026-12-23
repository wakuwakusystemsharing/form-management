/**
 * 店舗一覧（テナント側のトップ）の「抽選フォームがあるか」の印と絞り込み（純粋ロジック）
 * 扱うのは店舗ごとの数だけ（フォームの名前・設定は持たない）。
 */

/** 店舗ごとの抽選フォームの数（total = 下書き・非公開を含む全部 / active = 公開中） */
export interface StoreLotterySummary {
  total: number;
  active: number;
}

export type StoreLotterySummaryMap = Record<string, StoreLotterySummary>;

export type StoreLotteryFilter = 'all' | 'with' | 'without';

export const STORE_LOTTERY_FILTERS: Array<{ id: StoreLotteryFilter; label: string }> = [
  { id: 'all', label: 'すべて' },
  { id: 'with', label: '抽選あり' },
  { id: 'without', label: '抽選なし' },
];

/** 抽選フォームの行（store_id / status）→ 店舗ごとの数。storeIds を渡すと、その店舗のぶんだけ */
export function summarizeLotteryForms(
  rows: Array<{ store_id?: unknown; status?: unknown }>,
  storeIds?: string[],
): StoreLotterySummaryMap {
  const allowed = storeIds ? new Set(storeIds) : null;
  const map: StoreLotterySummaryMap = {};
  for (const row of rows) {
    const storeId = typeof row?.store_id === 'string' ? row.store_id : '';
    if (!storeId || (allowed && !allowed.has(storeId))) continue;
    const entry = map[storeId] || (map[storeId] = { total: 0, active: 0 });
    entry.total += 1;
    if (row.status === 'active') entry.active += 1;
  }
  return map;
}

/** その店舗に抽選フォームが 1 つでもあるか（公開していなくても、作ってあれば「あり」） */
export function hasLotteryForm(summary: StoreLotterySummaryMap, storeId: string): boolean {
  return (summary[storeId]?.total ?? 0) > 0;
}

export function matchesLotteryFilter(summary: StoreLotterySummaryMap, storeId: string, filter: StoreLotteryFilter): boolean {
  if (filter === 'all') return true;
  return hasLotteryForm(summary, storeId) === (filter === 'with');
}

export function countStoresByLotteryFilter(summary: StoreLotterySummaryMap, storeIds: string[]): Record<StoreLotteryFilter, number> {
  const withCount = storeIds.filter((id) => hasLotteryForm(summary, id)).length;
  return { all: storeIds.length, with: withCount, without: storeIds.length - withCount };
}

/** アイコンに重ねたときの説明 */
export function lotteryIconTitle(s: StoreLotterySummary): string {
  return `抽選フォーム ${s.total} 件（${s.active > 0 ? `公開中 ${s.active} 件` : '公開中なし'}）`;
}
