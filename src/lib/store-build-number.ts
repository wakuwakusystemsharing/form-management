/**
 * 構築ナンバー（店舗ごとの番号。運営が店舗情報の編集で 1〜100 から選ぶ。未設定 = null）
 * テナント側の店舗一覧で、店舗のアイコンの代わりにこの番号を出す。
 */

export const BUILD_NUMBER_MIN = 1;
export const BUILD_NUMBER_MAX = 100;

/** プルダウンの選択肢（1〜100） */
export const BUILD_NUMBER_OPTIONS: number[] = Array.from(
  { length: BUILD_NUMBER_MAX - BUILD_NUMBER_MIN + 1 },
  (_, i) => BUILD_NUMBER_MIN + i,
);

/** 保存されている値 → 番号（1〜100 の整数でなければ null = 未設定） */
export function resolveBuildNumber(value: unknown): number | null {
  if (value === null || value === undefined || value === '') return null;
  const n = typeof value === 'number' ? value : typeof value === 'string' && /^\d+$/.test(value.trim()) ? Number(value.trim()) : NaN;
  if (!Number.isInteger(n) || n < BUILD_NUMBER_MIN || n > BUILD_NUMBER_MAX) return null;
  return n;
}

/** 保存のときの確認: 空 = 未設定（null）/ 1〜100 = その番号 / それ以外 = エラー */
export function parseBuildNumberInput(value: unknown): { value: number | null; error?: undefined } | { value?: undefined; error: string } {
  if (value === null || value === undefined || value === '') return { value: null };
  const n = resolveBuildNumber(value);
  if (n === null) return { error: `構築ナンバーは ${BUILD_NUMBER_MIN}〜${BUILD_NUMBER_MAX} の数字で指定してください` };
  return { value: n };
}
