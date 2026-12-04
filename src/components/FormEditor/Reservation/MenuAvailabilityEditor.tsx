'use client';

/**
 * メニュー / オプションごとの「いつ選べるか」の編集欄
 * - 対応時間設定（毎日同じ時間帯 / 曜日ごと + 祝日。1 つの曜日に時間帯をいくつでも）
 * - 予約フォームに表示する期間
 * - 予約できる日の期間
 * メニュー編集・オプション編集・カテゴリー共通オプションの編集モーダルで使う。
 * 純粋ロジックは src/lib/menu-availability.ts
 */
import React, { useState } from 'react';
import { getThemeClasses, ThemeType } from '../FormEditorTheme';
import {
  MENU_DAY_RANGES_MAX,
  MENU_WINDOW_DAY_LABELS,
  MENU_WINDOW_WEEKDAYS,
  applyBusinessHoursToAvailability,
  type BusinessHoursSource,
  type MenuAvailabilityValue,
  type MenuTimeRange,
  type MenuWindowWeekday,
} from '@/lib/menu-availability';

interface Props {
  value: MenuAvailabilityValue;
  onChange: (value: MenuAvailabilityValue) => void;
  /** 'menu' = メニュー / 'option' = オプション（見出しの言葉だけが変わる） */
  kind: 'menu' | 'option';
  /** 保存できない所の説明（あれば赤字で出す） */
  error?: string | null;
  theme?: ThemeType;
  /** その予約フォームの「営業時間・ルール」の設定。渡したときだけ「この予約フォームの営業時間設定を反映」ボタンを出す */
  calendarSettings?: BusinessHoursSource | null;
}

interface ToggleProps {
  checked: boolean;
  onChange: (checked: boolean) => void;
  label: string;
  slot: string;
  themeClasses: ReturnType<typeof getThemeClasses>;
}

function Toggle({ checked, onChange, label, slot, themeClasses }: ToggleProps) {
  return (
    <label className="relative inline-flex items-center cursor-pointer ml-4 shrink-0">
      <input
        type="checkbox"
        checked={checked}
        onChange={(e) => onChange(e.target.checked)}
        className="sr-only"
        aria-label={label}
        data-slot={slot}
      />
      <div className={`w-11 h-6 rounded-full transition-colors ${checked ? themeClasses.toggle.enabled : themeClasses.toggle.disabled}`}>
        <div className={`w-5 h-5 bg-white rounded-full shadow-md transform transition-transform ${checked ? 'translate-x-5' : 'translate-x-0'} mt-0.5 ml-0.5`}></div>
      </div>
    </label>
  );
}

interface RangesProps {
  ranges: MenuTimeRange[];
  onChange: (ranges: MenuTimeRange[]) => void;
  label: string;
  themeClasses: ReturnType<typeof getThemeClasses>;
}

/** 1 つの曜日の時間帯（いくつでも足せる） */
function RangesEditor({ ranges, onChange, label, themeClasses }: RangesProps) {
  const setAt = (index: number, patch: Partial<MenuTimeRange>) =>
    onChange(ranges.map((r, i) => (i === index ? { ...r, ...patch } : r)));
  return (
    <div className="space-y-2">
      {ranges.map((range, index) => (
        <div key={index} className="flex flex-wrap items-center gap-2">
          <input
            type="time"
            value={range.start}
            onChange={(e) => setAt(index, { start: e.target.value })}
            aria-label={`${label} 開始 ${index + 1}`}
            className={`px-2 py-1.5 rounded-md ${themeClasses.input}`}
          />
          <span className={themeClasses.text.secondary}>〜</span>
          <input
            type="time"
            value={range.end}
            onChange={(e) => setAt(index, { end: e.target.value })}
            aria-label={`${label} 終了 ${index + 1}`}
            className={`px-2 py-1.5 rounded-md ${themeClasses.input}`}
          />
          {ranges.length > 1 && (
            <button
              type="button"
              onClick={() => onChange(ranges.filter((_, i) => i !== index))}
              className={`px-2 py-1 text-xs rounded-md ${themeClasses.button.secondary}`}
              aria-label={`${label} の時間帯 ${index + 1} を削除`}
            >
              削除
            </button>
          )}
        </div>
      ))}
      {ranges.length < MENU_DAY_RANGES_MAX && (
        <button
          type="button"
          onClick={() => {
            const last = ranges[ranges.length - 1];
            onChange([...ranges, { start: last?.end || '09:00', end: '21:00' }]);
          }}
          className={`px-2 py-1 text-xs rounded-md ${themeClasses.button.secondary}`}
          data-slot="menu-window-add-range"
        >
          ＋ 時間帯を追加
        </button>
      )}
    </div>
  );
}

export default function MenuAvailabilityEditor({ value, onChange, kind, error, theme = 'dark', calendarSettings }: Props) {
  const themeClasses = getThemeClasses(theme);
  // 「この予約フォームの営業時間設定を反映」の結果（反映した / できなかった理由）
  const [copyNote, setCopyNote] = useState<{ ok: boolean; text: string } | null>(null);
  const copyBusinessHours = () => {
    const result = applyBusinessHoursToAvailability(value, calendarSettings);
    if (!result.ok) {
      setCopyNote({ ok: false, text: result.error });
      return;
    }
    onChange(result.value);
    setCopyNote({ ok: true, text: '営業時間設定を反映しました（曜日ごとの設定になります。下の「保存」を押すまで確定しません）' });
  };
  const word = kind === 'menu' ? 'メニュー' : 'オプション';
  const set = (patch: Partial<MenuAvailabilityValue>) => onChange({ ...value, ...patch });
  const setDay = (key: MenuWindowWeekday, patch: Partial<MenuAvailabilityValue['days'][MenuWindowWeekday]>) =>
    set({ days: { ...value.days, [key]: { ...value.days[key], ...patch } } });

  /** 「曜日ごと」に切り替えたとき、まだ曜日ごとの設定を触っていなければ、いまの時間帯を全曜日に入れて始める */
  const switchToWeekday = () => {
    if (value.timeWindowMode === 'weekday') return;
    const untouched = MENU_WINDOW_WEEKDAYS.every((key) => value.days[key].enabled && value.days[key].ranges.length === 1);
    if (!untouched) {
      set({ timeWindowMode: 'weekday' });
      return;
    }
    const days = { ...value.days };
    for (const key of MENU_WINDOW_WEEKDAYS) {
      days[key] = { enabled: true, ranges: [{ start: value.timeWindowStart, end: value.timeWindowEnd }] };
    }
    set({ timeWindowMode: 'weekday', days });
  };

  const dateInput = `px-3 py-2 rounded-md ${themeClasses.input}`;

  return (
    <div className="space-y-3" data-slot="menu-availability">
      {/* 対応時間設定 */}
      <div className={`p-3 rounded-md ${themeClasses.card}`} data-slot="menu-time-window">
        <div className="flex items-center justify-between">
          <div>
            <h4 className={`text-sm font-medium ${themeClasses.text.primary}`}>この{word}の対応時間設定</h4>
            <p className={`text-xs ${themeClasses.text.tertiary} mt-1`}>
              ONにすると、選択時は指定した時間帯だけ予約カレンダーで〇になります（時間帯外は✕）
            </p>
          </div>
          <Toggle
            checked={value.timeWindowEnabled}
            onChange={(checked) => set({ timeWindowEnabled: checked })}
            label={`この${word}の対応時間設定`}
            slot="menu-time-window-toggle"
            themeClasses={themeClasses}
          />
        </div>

        {calendarSettings !== undefined && (
          <div className="mt-3" data-slot="menu-time-window-copy">
            <button
              type="button"
              onClick={copyBusinessHours}
              className={`px-3 py-1.5 text-xs rounded-md ${themeClasses.button.secondary}`}
              data-slot="menu-time-window-copy-button"
            >
              この予約フォームの営業時間設定を反映
            </button>
            <p className={`text-xs ${themeClasses.text.tertiary} mt-1`}>
              「営業時間・ルール」の日時選択モードの営業時間（曜日ごとの時間・定休日・祝日の営業時間）を、そのままこの{word}の対応時間に入れます。いまの対応時間の内容は置き換わります。
            </p>
            {copyNote && (
              <p className={`text-xs mt-1 ${copyNote.ok ? 'text-emerald-500' : 'text-red-500'}`} role="status" data-slot="menu-time-window-copy-note">
                {copyNote.text}
              </p>
            )}
          </div>
        )}

        {value.timeWindowEnabled && (
          <div className="mt-3 space-y-3">
            <div className="flex flex-wrap gap-x-5 gap-y-2" data-slot="menu-time-window-mode">
              <label className="flex items-center gap-2 cursor-pointer">
                <input type="radio" checked={value.timeWindowMode !== 'weekday'} onChange={() => set({ timeWindowMode: 'all' })} />
                <span className={`text-sm ${themeClasses.text.primary}`}>毎日同じ時間帯</span>
              </label>
              <label className="flex items-center gap-2 cursor-pointer">
                <input type="radio" checked={value.timeWindowMode === 'weekday'} onChange={switchToWeekday} />
                <span className={`text-sm ${themeClasses.text.primary}`}>曜日ごとに設定する</span>
              </label>
            </div>

            {value.timeWindowMode !== 'weekday' ? (
              <div className="flex items-center gap-2">
                <input
                  type="time"
                  value={value.timeWindowStart}
                  onChange={(e) => set({ timeWindowStart: e.target.value })}
                  aria-label="対応時間の開始"
                  className={dateInput}
                />
                <span className={themeClasses.text.secondary}>〜</span>
                <input
                  type="time"
                  value={value.timeWindowEnd}
                  onChange={(e) => set({ timeWindowEnd: e.target.value })}
                  aria-label="対応時間の終了"
                  className={dateInput}
                />
              </div>
            ) : (
              <div className="space-y-2" data-slot="menu-time-window-days">
                {MENU_WINDOW_WEEKDAYS.map((key) => {
                  const day = value.days[key];
                  const label = MENU_WINDOW_DAY_LABELS[key] + '曜日';
                  return (
                    <div key={key} className={`flex flex-wrap items-start gap-3 py-2 border-t ${themeClasses.divider}`} data-slot="menu-time-window-day" data-day={key}>
                      <label className="flex items-center gap-2 cursor-pointer w-24 shrink-0 pt-1.5">
                        <input
                          type="checkbox"
                          checked={day.enabled}
                          onChange={(e) => setDay(key, { enabled: e.target.checked })}
                          aria-label={`${label}に対応する`}
                        />
                        <span className={`text-sm ${themeClasses.text.primary}`}>{label}</span>
                      </label>
                      {day.enabled ? (
                        <RangesEditor ranges={day.ranges} onChange={(ranges) => setDay(key, { ranges })} label={label} themeClasses={themeClasses} />
                      ) : (
                        <span className={`text-sm pt-1.5 ${themeClasses.text.tertiary}`}>対応しない（この曜日は✕）</span>
                      )}
                    </div>
                  );
                })}

                <div className={`flex flex-wrap items-start gap-3 py-2 border-t ${themeClasses.divider}`} data-slot="menu-time-window-day" data-day="holiday">
                  <span className={`text-sm w-24 shrink-0 pt-1.5 ${themeClasses.text.primary}`}>祝日</span>
                  <div className="space-y-2">
                    <select
                      value={value.holidayMode}
                      onChange={(e) => set({ holidayMode: e.target.value as MenuAvailabilityValue['holidayMode'] })}
                      aria-label="祝日の対応時間"
                      className={dateInput}
                    >
                      <option value="follow">その日の曜日の設定どおり</option>
                      <option value="custom">祝日用の時間帯を設定する</option>
                      <option value="off">対応しない（祝日は✕）</option>
                    </select>
                    {value.holidayMode === 'custom' && (
                      <RangesEditor ranges={value.holidayRanges} onChange={(ranges) => set({ holidayRanges: ranges })} label="祝日" themeClasses={themeClasses} />
                    )}
                  </div>
                </div>

                <p className={`text-xs ${themeClasses.text.tertiary}`}>
                  例: 土曜日と日曜日だけチェックを入れて 08:00〜21:00 にすると、この{word}は土日の 8 時〜21 時だけ予約できます。
                  店舗の営業時間・定休日（営業時間・ルール）は今までどおり効きます。
                </p>
              </div>
            )}
          </div>
        )}
      </div>

      {/* 予約フォームに表示する期間 */}
      <div className={`p-3 rounded-md ${themeClasses.card}`} data-slot="menu-display-period">
        <div className="flex items-center justify-between">
          <div>
            <h4 className={`text-sm font-medium ${themeClasses.text.primary}`}>この{word}を予約フォームに表示する期間</h4>
            <p className={`text-xs ${themeClasses.text.tertiary} mt-1`}>
              ONにすると、指定した期間だけ、この{word}を予約フォームに出します（期間の外では表示されず、選べません）
            </p>
          </div>
          <Toggle
            checked={value.displayEnabled}
            onChange={(checked) => set({ displayEnabled: checked })}
            label={`この${word}を予約フォームに表示する期間`}
            slot="menu-display-period-toggle"
            themeClasses={themeClasses}
          />
        </div>
        {value.displayEnabled && (
          <div className="mt-3 space-y-2">
            <div className="flex flex-wrap items-center gap-2">
              <span className={`text-sm w-16 ${themeClasses.text.secondary}`}>表示開始</span>
              <input
                type="datetime-local"
                value={value.displayFrom}
                onChange={(e) => set({ displayFrom: e.target.value.slice(0, 16) })}
                aria-label="表示を始める日時"
                className={dateInput}
                data-slot="menu-display-from"
              />
              <span className={`text-sm ${themeClasses.text.secondary}`}>から</span>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <span className={`text-sm w-16 ${themeClasses.text.secondary}`}>表示終了</span>
              <input
                type="datetime-local"
                value={value.displayUntil}
                onChange={(e) => set({ displayUntil: e.target.value.slice(0, 16) })}
                aria-label="表示を終える日時"
                className={dateInput}
                data-slot="menu-display-until"
              />
              <span className={`text-sm ${themeClasses.text.secondary}`}>まで</span>
            </div>
            <p className={`text-xs ${themeClasses.text.tertiary}`}>
              開始だけ・終了だけでも設定できます（空の側は制限なし）。日時は日本時間です。その日時になると自動で切り替わります（保存＆デプロイし直す必要はありません）。
            </p>
          </div>
        )}
      </div>

      {/* 予約できる日の期間 */}
      <div className={`p-3 rounded-md ${themeClasses.card}`} data-slot="menu-booking-period">
        <div className="flex items-center justify-between">
          <div>
            <h4 className={`text-sm font-medium ${themeClasses.text.primary}`}>この{word}を予約できる日の期間</h4>
            <p className={`text-xs ${themeClasses.text.tertiary} mt-1`}>
              ONにすると、この{word}は予約フォームに出したまま、予約カレンダーで選べる日（予約日）を指定した期間だけにします（期間の外の日は✕）
            </p>
          </div>
          <Toggle
            checked={value.bookingEnabled}
            onChange={(checked) => set({ bookingEnabled: checked })}
            label={`この${word}を予約できる日の期間`}
            slot="menu-booking-period-toggle"
            themeClasses={themeClasses}
          />
        </div>
        {value.bookingEnabled && (
          <div className="mt-3 space-y-2">
            <div className="flex flex-wrap items-center gap-2">
              <span className={`text-sm w-16 ${themeClasses.text.secondary}`}>予約日</span>
              <input
                type="date"
                value={value.bookingFrom}
                onChange={(e) => set({ bookingFrom: e.target.value })}
                aria-label="予約できる最初の日"
                className={dateInput}
                data-slot="menu-booking-from"
              />
              <span className={`text-sm ${themeClasses.text.secondary}`}>から</span>
              <input
                type="date"
                value={value.bookingUntil}
                onChange={(e) => set({ bookingUntil: e.target.value })}
                aria-label="予約できる最後の日"
                className={dateInput}
                data-slot="menu-booking-until"
              />
              <span className={`text-sm ${themeClasses.text.secondary}`}>まで</span>
            </div>
            <p className={`text-xs ${themeClasses.text.tertiary}`}>
              開始だけ・終了だけでも設定できます（空の側は制限なし）。カレンダー表示モードのフォームで使えます（対応時間設定も同じです）。
            </p>
          </div>
        )}
      </div>

      {error && (
        <p className="text-sm text-red-500" role="alert" data-slot="menu-availability-error">{error}</p>
      )}
    </div>
  );
}
