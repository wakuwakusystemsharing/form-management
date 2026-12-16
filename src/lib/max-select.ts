/**
 * 追加質問の「複数選択（ボタン / チェックボックス）」で選べる数の上限（`AdditionalQuestion.max_select`）
 *
 * 未設定 = 制限なし。上限が選択肢の数以上のときも、制限なしと同じ（案内も出さない）。
 * 生成 HTML では、選択肢の入れ物の `data-max-select` に入れ、フォームの JS はその値だけを見る。
 */
export function resolveMaxSelect(q: unknown): number | null {
  const f = q as { type?: unknown; max_select?: unknown; options?: unknown } | null | undefined;
  if (!f || f.type !== 'checkbox' || !Array.isArray(f.options)) return null;
  const n = Math.floor(Number(f.max_select));
  return Number.isFinite(n) && n >= 1 && n < f.options.length ? n : null;
}

/** 質問名の下に出す案内 */
export const maxSelectHint = (n: number): string => `${n}つまで選択できます`;
