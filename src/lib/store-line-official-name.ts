/**
 * 公式LINE名（店舗の公式 LINE アカウントの名前。運営が店舗情報の編集で入れる。未設定 = null）
 * テナント側の店舗一覧のカードに出し、検索でも探せる。LINE から自動で取ることはしない（手で入れた文字）。
 */

export const LINE_OFFICIAL_NAME_MAX = 50;

/** 保存されている値 → 公式LINE名（空・文字でないものは null = 未設定） */
export function resolveLineOfficialName(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed ? trimmed : null;
}

/** 保存のときの確認: 空 = 未設定（null）/ 50 文字まで */
export function parseLineOfficialNameInput(value: unknown): { value: string | null; error?: undefined } | { value?: undefined; error: string } {
  if (value === null || value === undefined) return { value: null };
  if (typeof value !== 'string') return { error: '公式LINE名は文字で指定してください' };
  const trimmed = value.trim();
  if (!trimmed) return { value: null };
  if (trimmed.length > LINE_OFFICIAL_NAME_MAX) return { error: `公式LINE名は ${LINE_OFFICIAL_NAME_MAX} 文字までで指定してください` };
  return { value: trimmed };
}

export interface StoreSearchTarget {
  name?: string | null;
  owner_name?: string | null;
  owner_email?: string | null;
  phone?: string | null;
  address?: string | null;
  line_official_name?: string | null;
}

/** 店舗一覧の検索: 店舗名・オーナー名・メール・電話・住所・公式LINE名 のどれかに言葉が含まれるか（大文字・小文字は区別しない） */
export function matchesStoreSearch(store: StoreSearchTarget, query: string): boolean {
  const q = (query || '').toLowerCase().trim();
  if (!q) return true;
  return [store.name, store.owner_name, store.owner_email, store.phone, store.address, store.line_official_name]
    .some((v) => typeof v === 'string' && v.toLowerCase().includes(q));
}
