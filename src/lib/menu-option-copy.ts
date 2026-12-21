/**
 * メニューオプションを、別のメニューにコピーする（メニュー編集 → メニューオプション → 「別のメニューにコピー」）純粋ロジック
 *
 * - コピーしたオプションには、新しい ID を振る（オプション本体・オプションのオプション・追加質問（入れ子を含む））。
 *   同じ ID のオプションが 2 つのメニューにあると、予約フォームで選択・枠数・追加質問の表示が混ざるため
 * - コピー元のデータとはつながらない（深くコピーする）。あとでどちらかを変えても、もう片方は変わらない
 * - コピー先にできるのは、サブメニューを使っていないメニューだけ（サブメニューのあるメニューは、オプション欄が無い）
 */
import type { AdditionalQuestion, MenuCategory, MenuOption } from '@/types/form';

export type OptionCopyMode = 'append' | 'replace';

/** 新しい ID を作る関数（prefix = option / subopt / aq） */
export type NewIdFn = (prefix: string) => string;

export const defaultNewId: NewIdFn = (prefix) => `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;

const deepClone = <T,>(value: T): T => JSON.parse(JSON.stringify(value)) as T;

function reissueQuestionIds(questions: AdditionalQuestion[] | undefined, newId: NewIdFn): AdditionalQuestion[] | undefined {
  if (!Array.isArray(questions)) return questions;
  return questions.map((q) => ({
    ...q,
    id: newId('aq'),
    ...(Array.isArray(q.options)
      ? { options: q.options.map((o) => (o.additional_questions ? { ...o, additional_questions: reissueQuestionIds(o.additional_questions, newId) } : o)) }
      : {}),
  }));
}

/** オプション 1 件を、新しい ID でコピーする */
export function cloneMenuOption(option: MenuOption, newId: NewIdFn = defaultNewId): MenuOption {
  const copy = deepClone(option);
  copy.id = newId('option');
  if (Array.isArray(copy.sub_options)) copy.sub_options = copy.sub_options.map((s) => ({ ...s, id: newId('subopt') }));
  if (Array.isArray(copy.additional_questions)) copy.additional_questions = reissueQuestionIds(copy.additional_questions, newId);
  return copy;
}

const nameKey = (name: unknown) => String(name ?? '').trim();

export interface OptionCopyTarget {
  id: string;
  name: string;
  option_count: number;
  /** コピー先にできない理由（できるときは null） */
  blocked: string | null;
}
export interface OptionCopyTargetGroup {
  category_id: string;
  category_name: string;
  menus: OptionCopyTarget[];
}

/** コピー先の候補（カテゴリーごと。開いているメニュー自身は出さない。メニューの無いカテゴリーは出さない） */
export function listOptionCopyTargets(categories: ReadonlyArray<MenuCategory>, currentMenuId?: string | null): OptionCopyTargetGroup[] {
  return (categories || [])
    .map((c) => ({
      category_id: c.id,
      category_name: c.display_name || c.name || '',
      menus: (c.menus || [])
        .filter((m) => m.id !== currentMenuId)
        .map((m) => ({
          id: m.id,
          name: m.name || '',
          option_count: (m.options || []).length,
          blocked: m.has_submenu ? 'サブメニューのあるメニューには、オプションを付けられません' : null,
        })),
    }))
    .filter((g) => g.menus.length > 0);
}

export interface OptionCopyResult {
  categories: MenuCategory[];
  /** コピー先ごとの結果（選んだ順ではなく、メニュー構成の並び順） */
  results: Array<{ menu_id: string; menu_name: string; added: number; skipped: number; removed: number }>;
}

/**
 * オプションを、選んだメニューにコピーする
 * - append: いまのオプションは残して、後ろに足す。**同じ名前のオプションがすでにあるものは足さない**（2 回押しても増えない）
 * - replace: いまのオプションを消して、コピーしたものだけにする
 * コピー元のメニュー自身（sourceMenuId）・サブメニューのあるメニュー・一覧に無いメニューは、選ばれていても変えない
 */
export function copyOptionsToMenus(
  categories: ReadonlyArray<MenuCategory>,
  sourceOptions: ReadonlyArray<MenuOption>,
  targetMenuIds: ReadonlyArray<string>,
  mode: OptionCopyMode,
  opts: { sourceMenuId?: string | null; newId?: NewIdFn } = {}
): OptionCopyResult {
  const newId = opts.newId || defaultNewId;
  const targets = new Set(targetMenuIds);
  const source = (sourceOptions || []).filter((o) => o && nameKey(o.name) !== '');
  const results: OptionCopyResult['results'] = [];

  const next = (categories || []).map((c) => {
    let changed = false;
    const menus = (c.menus || []).map((m) => {
      if (!targets.has(m.id) || m.id === opts.sourceMenuId || m.has_submenu || source.length === 0) return m;
      const current = m.options || [];
      let options: MenuOption[];
      let added = 0;
      let skipped = 0;
      let removed = 0;
      if (mode === 'replace') {
        options = source.map((o) => cloneMenuOption(o, newId));
        added = options.length;
        removed = current.length;
      } else {
        const names = new Set(current.map((o) => nameKey(o.name)));
        const extra: MenuOption[] = [];
        for (const o of source) {
          if (names.has(nameKey(o.name))) {
            skipped += 1;
            continue;
          }
          names.add(nameKey(o.name));
          extra.push(cloneMenuOption(o, newId));
        }
        added = extra.length;
        options = extra.length > 0 ? [...current, ...extra] : current;
      }
      results.push({ menu_id: m.id, menu_name: m.name || '', added, skipped, removed });
      if (options === current) return m;
      changed = true;
      return { ...m, options };
    });
    return changed ? { ...c, menus } : c;
  });
  return { categories: next, results };
}

/** 結果を 1 行の文にする（画面の案内用） */
export function describeOptionCopyResult(results: OptionCopyResult['results'], mode: OptionCopyMode): string {
  if (results.length === 0) return 'コピーできるメニューがありませんでした。';
  const added = results.reduce((n, r) => n + r.added, 0);
  const skipped = results.reduce((n, r) => n + r.skipped, 0);
  if (mode === 'replace') return `${results.length} つのメニューのオプションを、このメニューのオプションに置き換えました。`;
  if (added === 0) return '同じ名前のオプションがすでにあるため、足したオプションはありません。';
  return `${results.length} つのメニューにコピーしました（足したオプション 合計 ${added} 個${skipped > 0 ? `・同じ名前があって足さなかったもの ${skipped} 個` : ''}）。`;
}
