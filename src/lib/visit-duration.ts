/**
 * ご来店回数選択の「追加時間」（メニュー構成 → 詳細設定 → ご来店回数選択 → 選択肢）
 *
 * - `options[].duration`                … どのメニューを選んでも足す時間（分）
 * - `options[].category_durations[]`    … 選んだカテゴリーのメニュー・オプションが予約に入っているときだけ足す時間（分）
 *
 * カテゴリーごとの設定は、1 行につき予約 1 件で 1 回だけ足す（対象のカテゴリーから 2 つ以上選んでも 1 回）。
 * 行が 2 つ以上あれば、当てはまる行をすべて足す。全メニュー共通の追加時間とも合計する。
 *
 * 生成 HTML には下の VISIT_DURATION_RUNTIME_JS に同じ実装を持つ。直すときは両方
 */
import type { FormConfig } from '@/types/form';

export interface VisitCategoryDuration {
  category_ids: string[];
  duration: number;
}

export const VISIT_DURATION_MAX = 600;

const minutes = (v: unknown): number => {
  const n = Math.floor(Number(v));
  return Number.isFinite(n) && n > 0 ? n : 0;
};

/** 保存する形に整える（カテゴリーか時間が空の行は除く。1 つも無ければ undefined = キーを持たない） */
export function sanitizeCategoryDurations(raw: unknown): VisitCategoryDuration[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const out: VisitCategoryDuration[] = [];
  for (const r of raw as Array<Partial<VisitCategoryDuration> | null>) {
    const ids = Array.isArray(r?.category_ids)
      ? [...new Set(r.category_ids.filter((x): x is string => typeof x === 'string' && x !== ''))]
      : [];
    const duration = Math.min(minutes(r?.duration), VISIT_DURATION_MAX);
    if (ids.length > 0 && duration > 0) out.push({ category_ids: ids, duration });
  }
  return out.length > 0 ? out : undefined;
}

/** 選んだ来店回数と、選択中のメニュー・オプションのカテゴリーから、足す時間（分）を出す */
export function resolveVisitDuration(
  visitSelection: unknown,
  visitValue: unknown,
  selectedCategoryIds: ReadonlyArray<string>
): number {
  const sel = visitSelection as { enabled?: unknown; options?: Array<Record<string, unknown> | null> } | null | undefined;
  if (!sel || sel.enabled !== true || !visitValue || !Array.isArray(sel.options)) return 0;
  const opt = sel.options.find((o) => o && o.value === visitValue);
  if (!opt) return 0;
  let total = minutes(opt.duration);
  for (const r of Array.isArray(opt.category_durations) ? opt.category_durations : []) {
    if (!r || !Array.isArray(r.category_ids)) continue;
    if (r.category_ids.some((id: string) => selectedCategoryIds.includes(id))) total += minutes(r.duration);
  }
  return total;
}

/** 予約データ（selected_menus / selected_options）から、選ばれたカテゴリーの ID を引く（サーバー用） */
export function categoryIdsOfSelection(
  config: Pick<FormConfig, 'menu_structure'> | null | undefined,
  selectedMenus: unknown,
  selectedOptions: unknown
): string[] {
  const menus = (Array.isArray(selectedMenus) ? selectedMenus : []) as Array<{ menu_id?: unknown } | null>;
  const options = (Array.isArray(selectedOptions) ? selectedOptions : []) as Array<{ category_id?: unknown } | null>;
  const menuIds = new Set(menus.map((m) => m?.menu_id));
  // カテゴリー共通オプションは category_id を持つ（メニューのオプションは、親のメニューのカテゴリーに入る）
  const optionCategoryIds = new Set(options.map((o) => o?.category_id));
  return (config?.menu_structure?.categories ?? [])
    .filter((c) => c && (optionCategoryIds.has(c.id) || (c.menus ?? []).some((m) => m && menuIds.has(m.id))))
    .map((c) => c.id);
}

/**
 * 生成 HTML に埋め込む JS（バッククォート・テンプレート記法は使わない）
 * - resolveVisitDuration(visitSelection, visitValue, selectedCategoryIds) → 分
 */
export const VISIT_DURATION_RUNTIME_JS = `
function resolveVisitDuration(sel, visitValue, selectedCategoryIds) {
    function minutes(v) { var n = Math.floor(Number(v)); return isFinite(n) && n > 0 ? n : 0; }
    if (!sel || sel.enabled !== true || !visitValue || !Array.isArray(sel.options)) return 0;
    var opt = sel.options.filter(function (o) { return o && o.value === visitValue; })[0];
    if (!opt) return 0;
    var total = minutes(opt.duration);
    (Array.isArray(opt.category_durations) ? opt.category_durations : []).forEach(function (r) {
        if (!r || !Array.isArray(r.category_ids)) return;
        if (r.category_ids.some(function (id) { return selectedCategoryIds.indexOf(id) !== -1; })) total += minutes(r.duration);
    });
    return total;
}
`;
