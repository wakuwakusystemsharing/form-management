/**
 * 予約フォームの「お名前を顧客情報の顧客名に反映する」（calendar_settings.sync_customer_name。既定 OFF）の純粋ロジック
 *
 * ON のフォームでは、お客様が予約のときに入力したお名前で、顧客管理の顧客名を置き換える。
 * 置き換えないのは:
 * - 店舗側手動予約フォーム・カレンダーからの登録（店舗が入れた名前）
 * - お名前の欄を出していないフォーム（LINE の表示名で補った名前）
 * - 「未記入」、お名前が任意のフォームで LINE の表示名と同じ名前（= 入力せずに補われた名前とみなす）
 */

export const CUSTOMER_NAME_MAX = 100;

export interface CustomerNameSyncSettings {
  sync_customer_name?: boolean | null;
  show_customer_name?: boolean | null;
  require_customer_name?: boolean | null;
}

/** 設定が ON か（未設定 = OFF = 今までどおり） */
export function isCustomerNameSyncEnabled(cs: CustomerNameSyncSettings | null | undefined): boolean {
  return cs?.sync_customer_name === true;
}

/** 顧客名に入れる名前（置き換えないときは null） */
export function resolveSyncedCustomerName(
  cs: CustomerNameSyncSettings | null | undefined,
  input: { name?: string | null; lineDisplayName?: string | null; manualEntry?: boolean; currentName?: string | null }
): string | null {
  if (!isCustomerNameSyncEnabled(cs) || input.manualEntry) return null;
  if (cs?.show_customer_name === false) return null;
  const name = String(input.name ?? '').trim().slice(0, CUSTOMER_NAME_MAX);
  if (!name || name === '未記入') return null;
  const display = String(input.lineDisplayName ?? '').trim();
  if (cs?.require_customer_name === false && display && name === display) return null;
  if (name === String(input.currentName ?? '').trim()) return null;
  return name;
}
