'use client';

/**
 * メニュー / オプションごとの「同時刻に予約できる枠数」の編集欄
 * メニュー編集・オプション編集・カテゴリー共通オプションの編集モーダルで、「対応時間設定」の下に出す。
 * 純粋ロジックは src/lib/menu-capacity.ts
 */
import React from 'react';
import { getThemeClasses, ThemeType } from '../FormEditorTheme';
import { MENU_CAPACITY_MAX, type MenuCapacityHost, type MenuCapacityMode } from '@/lib/menu-capacity';

export interface MenuCapacityValue {
  enabled: boolean;
  count: string;
  mode: MenuCapacityMode;
}

export function toMenuCapacityValue(item: MenuCapacityHost | null | undefined): MenuCapacityValue {
  return {
    enabled: item?.capacity_enabled === true,
    count: item?.capacity_count ? String(item.capacity_count) : '1',
    mode: item?.capacity_mode === 'own' ? 'own' : 'with_total',
  };
}

interface Props {
  value: MenuCapacityValue;
  onChange: (value: MenuCapacityValue) => void;
  /** 'menu' = メニュー（全体の枠数との関係を選べる）/ 'option' = オプション */
  kind: 'menu' | 'option';
  theme?: ThemeType;
}

export default function MenuCapacityEditor({ value, onChange, kind, theme = 'dark' }: Props) {
  const themeClasses = getThemeClasses(theme);
  const word = kind === 'menu' ? 'メニュー' : 'オプション';
  const set = (patch: Partial<MenuCapacityValue>) => onChange({ ...value, ...patch });

  return (
    <div className={`p-3 rounded-md ${themeClasses.card}`} data-slot="menu-capacity">
      <div className="flex items-center justify-between">
        <div>
          <h4 className={`text-sm font-medium ${themeClasses.text.primary}`}>この{word}の枠数設定</h4>
          <p className={`text-xs ${themeClasses.text.tertiary} mt-1`}>
            ONにすると、この{word}を同じ時間に予約できる件数を決められます。枠数に達した時間は、この{word}を選んだお客様のカレンダーで✕になります
          </p>
        </div>
        <label className="relative inline-flex items-center cursor-pointer ml-4 shrink-0">
          <input
            type="checkbox"
            checked={value.enabled}
            onChange={(e) => set({ enabled: e.target.checked })}
            className="sr-only"
            data-slot="menu-capacity-toggle"
          />
          <div className={`w-11 h-6 rounded-full transition-colors ${value.enabled ? themeClasses.toggle.enabled : themeClasses.toggle.disabled}`}>
            <div className={`w-5 h-5 bg-white rounded-full shadow-md transform transition-transform ${value.enabled ? 'translate-x-5' : 'translate-x-0'} mt-0.5 ml-0.5`}></div>
          </div>
        </label>
      </div>

      {value.enabled && (
        <div className="mt-3 space-y-3">
          <div className="flex items-center gap-2">
            <span className={`text-sm ${themeClasses.text.secondary}`}>同時刻に予約できる枠数</span>
            <input
              type="number"
              min={1}
              max={MENU_CAPACITY_MAX}
              value={value.count}
              onChange={(e) => set({ count: e.target.value.replace(/[^0-9]/g, '').slice(0, 2) })}
              onBlur={() => { if (!(parseInt(value.count, 10) >= 1)) set({ count: '1' }); }}
              className={`w-20 px-3 py-2 rounded-md ${themeClasses.input}`}
              data-slot="menu-capacity-count"
            />
            <span className={`text-sm ${themeClasses.text.secondary}`}>件</span>
          </div>

          {kind === 'menu' && (
            <div className="space-y-2" data-slot="menu-capacity-mode">
              <p className={`text-sm ${themeClasses.text.secondary}`}>
                全体の枠数（営業時間・ルールの「同時刻に埋まるイベント数」）との関係
              </p>
              <label className="flex items-start gap-2 cursor-pointer">
                <input
                  type="radio"
                  className="mt-1"
                  checked={value.mode !== 'own'}
                  onChange={() => set({ mode: 'with_total' })}
                />
                <span className={`text-sm ${themeClasses.text.primary}`}>
                  全体の枠数も守る
                  <span className={`block text-xs ${themeClasses.text.tertiary}`}>
                    全体の枠数の中で、このメニューだけさらに絞ります（例: 全体 3 件・このメニュー 1 件）
                  </span>
                </span>
              </label>
              <label className="flex items-start gap-2 cursor-pointer">
                <input
                  type="radio"
                  className="mt-1"
                  checked={value.mode === 'own'}
                  onChange={() => set({ mode: 'own' })}
                />
                <span className={`text-sm ${themeClasses.text.primary}`}>
                  このメニューの枠数だけで決める
                  <span className={`block text-xs ${themeClasses.text.tertiary}`}>
                    全体の枠数を見ません（例: 全体 1 件・グループレッスン 5 件）。Google カレンダーに手で入れた予定では✕になりません。スタッフ選択を使うフォームでは、スタッフの空きは今までどおり見ます
                  </span>
                </span>
              </label>
            </div>
          )}

          <p className={`text-xs ${themeClasses.text.tertiary}`}>
            数えるのは、このフォームから入った予約（キャンセルを除く）です。カレンダー表示モードのフォームで使えます。
          </p>
        </div>
      )}
    </div>
  );
}
