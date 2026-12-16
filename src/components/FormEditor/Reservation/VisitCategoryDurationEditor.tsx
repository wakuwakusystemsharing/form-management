'use client';

/**
 * ご来店回数の選択肢ごとの「カテゴリーごとの追加時間」
 * 選んだカテゴリーのメニュー・オプションが予約に入っているときだけ、所要時間に足す。純粋ロジックは src/lib/visit-duration.ts
 */
import React from 'react';
import { getThemeClasses, ThemeType } from '../FormEditorTheme';
import { VISIT_DURATION_MAX, type VisitCategoryDuration } from '@/lib/visit-duration';

interface Props {
  value: VisitCategoryDuration[] | undefined;
  categories: Array<{ id: string; name: string }>;
  onChange: (value: VisitCategoryDuration[] | undefined) => void;
  theme?: ThemeType;
}

export default function VisitCategoryDurationEditor({ value, categories, onChange, theme = 'dark' }: Props) {
  const themeClasses = getThemeClasses(theme);
  const rules = value ?? [];
  const set = (next: VisitCategoryDuration[]) => onChange(next.length > 0 ? next : undefined);
  const update = (index: number, patch: Partial<VisitCategoryDuration>) => set(rules.map((r, i) => (i === index ? { ...r, ...patch } : r)));
  const selectedStyle = theme === 'light'
    ? 'border-[rgb(244,144,49)] text-[rgb(220,125,35)] bg-orange-50'
    : 'border-cyan-500 text-cyan-300 bg-cyan-950/40';

  return (
    <div className="mt-2 space-y-2" data-slot="visit-category-durations">
      {rules.map((rule, index) => {
        // 削除されたカテゴリーは数えない
        const picked = categories.filter((c) => rule.category_ids.includes(c.id));
        const problem = picked.length === 0
          ? '対象のカテゴリーを選んでください（選ばないと、この設定は効きません）'
          : rule.duration > 0 ? null : '追加時間を入れてください（0 分のままだと、この設定は効きません）';
        return (
          <div key={index} className={`p-2 rounded border ${themeClasses.divider} space-y-2`} data-slot="visit-category-duration-row">
            <div className="flex items-center gap-1 flex-wrap">
              <span className={`text-xs ${themeClasses.text.secondary}`}>カテゴリーごとの追加時間 ＋</span>
              <input
                type="number"
                min={0}
                max={VISIT_DURATION_MAX}
                step={5}
                value={rule.duration}
                aria-label="カテゴリーごとの追加時間（分）"
                onChange={(e) => {
                  const v = parseInt(e.target.value, 10);
                  update(index, { duration: Number.isFinite(v) && v > 0 ? Math.min(v, VISIT_DURATION_MAX) : 0 });
                }}
                className={`${themeClasses.input} text-sm w-20`}
              />
              <span className={`text-xs ${themeClasses.text.secondary}`}>分</span>
              <button
                type="button"
                onClick={() => set(rules.filter((_, i) => i !== index))}
                className="ml-auto px-2 py-1 text-xs text-red-400 hover:text-red-300"
              >
                削除
              </button>
            </div>
            <div>
              <p className={`text-xs ${themeClasses.text.secondary} mb-1`}>対象のカテゴリー（複数選べます）</p>
              <div className="flex flex-wrap gap-1.5">
                {categories.map((c) => {
                  const on = rule.category_ids.includes(c.id);
                  return (
                    <button
                      key={c.id}
                      type="button"
                      aria-pressed={on}
                      onClick={() => update(index, { category_ids: on ? rule.category_ids.filter((x) => x !== c.id) : [...rule.category_ids, c.id] })}
                      className={`px-2 py-1 text-xs rounded border ${on ? selectedStyle : themeClasses.button.secondary}`}
                    >
                      {on ? '✓ ' : ''}{c.name}
                    </button>
                  );
                })}
              </div>
            </div>
            {problem && <p className="text-xs text-red-400">{problem}</p>}
          </div>
        );
      })}
      {categories.length > 0 && (
        <button
          type="button"
          onClick={() => set([...rules, { category_ids: [], duration: 10 }])}
          className={`px-2 py-1 text-xs rounded-md ${themeClasses.button.secondary}`}
        >
          ＋ カテゴリーごとの追加時間を設定
        </button>
      )}
      {rules.length > 0 && (
        <p className={`text-xs ${themeClasses.text.tertiary}`}>
          選んだカテゴリーのメニューやオプションが予約に入っているときだけ足します。同じ設定の中で 2 つ以上選ばれても、足すのは 1 回です。
          上の「追加時間」は、どのメニューでも足します（カテゴリーだけに足したいときは 0 分にしてください）。
        </p>
      )}
    </div>
  );
}
