'use client';

import React, { useState } from 'react';
import { Form } from '@/types/form';
import { getThemeClasses, ThemeType } from '../FormEditorTheme';
import { InfoTooltip } from './MultipleDatesSettingsEditor';
import {
  DEFAULT_SAME_DAY_MESSAGE,
  SAME_DAY_CHANGE_OPTIONS,
  SAME_DAY_MESSAGE_MAX,
  resolveCancelRules,
  type CancelRules,
  type ChangeOptions,
  type SameDayChangeMode,
} from '@/lib/cancel-rules';

const BUTTONS: Array<{ key: 'show_date' | 'show_time' | 'show_menu'; label: string; hint: string }> = [
  { key: 'show_date', label: '「日時を変更」ボタン', hint: '別の日・別の時間に変更する（日付 → 時間 の順に選ぶ）' },
  { key: 'show_time', label: '「時間を変更（同じ日）」ボタン', hint: '同じ日のまま、時間だけを変更する' },
  { key: 'show_menu', label: '「メニューを変更」ボタン', hint: '予約フォームを開いて、メニュー・オプションを選び直す' },
];

/**
 * 営業時間・ルール → 「予約変更設定」。
 * お客様が公式 LINE で「予約を変更」と送ったときのカードに出すボタンと、当日の予約の扱いを決める。
 * Webhook がサーバー側で設定を読むので、保存するだけで効く（保存＆デプロイは不要）
 */
const ChangeSettingsEditor: React.FC<{
  form: Form;
  onUpdate: (form: Form) => void;
  theme?: ThemeType;
}> = ({ form, onUpdate, theme = 'dark' }) => {
  const themeClasses = getThemeClasses(theme);
  const [open, setOpen] = useState(false);
  const rules = resolveCancelRules(form.config);
  const options = rules.change_options;
  const mode = form.config?.calendar_settings?.booking_mode || 'calendar';
  const isStay = mode === 'stay';
  const isCalendarMode = mode === 'calendar';

  const updateRules = (patch: Partial<CancelRules>) => {
    onUpdate({ ...form, config: { ...form.config, cancel_rules: { ...rules, ...patch } } });
  };
  const updateOptions = (patch: Partial<ChangeOptions>) => updateRules({ change_options: { ...options, ...patch } });

  const toggle = (checked: boolean, onClick: () => void, testId: string, disabled = false) => (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      data-testid={testId}
      disabled={disabled}
      onClick={onClick}
      className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors disabled:opacity-50 ${checked ? themeClasses.toggle.enabled : themeClasses.toggle.disabled}`}
    >
      <span className={`inline-block h-4 w-4 transform rounded-full bg-white transition-transform ${checked ? 'translate-x-6' : 'translate-x-1'}`} />
    </button>
  );

  const allHidden = !options.show_date && !options.show_time && !options.show_menu;
  const sameDayHint = SAME_DAY_CHANGE_OPTIONS.find((o) => o.value === options.same_day)?.hint || '';

  return (
    <div className={themeClasses.card} data-slot="change-settings">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className={`w-full flex items-center justify-between p-4 text-left transition-colors ${theme === 'light' ? 'hover:bg-gray-100' : 'hover:bg-gray-700'}`}
      >
        <div className="flex items-center space-x-2">
          <svg className={`w-5 h-5 ${themeClasses.text.primary}`} fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 4v5h.6m14.8 2A8 8 0 004.6 9m0 0H9m11 11v-5h-.6m0 0a8 8 0 01-15.4-2m15.4 2H15" />
          </svg>
          <h3 className={`text-lg font-medium ${themeClasses.text.primary}`}>予約変更設定</h3>
          <span className={`text-xs px-2 py-0.5 rounded-full ${rules.allow_change && !isStay ? 'bg-green-100 text-green-700' : 'bg-gray-200 text-gray-600'}`}>
            {rules.allow_change && !isStay ? 'ON' : 'OFF'}
          </span>
        </div>
        <svg className={`w-5 h-5 ${themeClasses.text.secondary} transform transition-transform ${open ? 'rotate-180' : ''}`} fill="none" stroke="currentColor" viewBox="0 0 24 24">
          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" />
        </svg>
      </button>
      {open && (
        <div className={`p-4 border-t ${themeClasses.divider} space-y-5`}>
          <p className={`text-xs ${themeClasses.text.secondary}`}>
            お客様が公式 LINE で「予約を変更」と送ったときに出る、【予約の変更】のカードの設定です。出すボタンと、当日の予約の扱いを決められます。
            保存するだけで効きます（保存＆デプロイは不要）。店舗管理画面からの変更には制限はかかりません。
          </p>

          {isStay && (
            <p className="text-xs text-amber-700 bg-amber-50 border border-amber-200 rounded p-2">宿泊の予約は、LINE からの予約変更の対象外です。</p>
          )}

          {/* LINE からの予約変更 */}
          <div className="space-y-1">
            <div className="flex items-center justify-between gap-3">
              <div className="flex items-center gap-1.5">
                <label className={`block text-sm font-medium ${themeClasses.text.secondary}`}>LINE からの予約変更を受け付ける</label>
                <InfoTooltip
                  theme={theme}
                  text={'ONにすると、お客様が公式 LINE で「予約を変更」と送ったときに、日時・時間・メニューを自分で変更できます。\n・変更できる期限は、キャンセルルール設定のキャンセル期限と同じです。\n・変更先に選べる日付は、今日から「事前予約可能日数」までです。\n・空いている時間だけ選べます（予約フォームのカレンダーと同じ 〇 ✕）。\n・「メニューを変更」は予約フォームが開き、選び直して送信すると元の予約と置き換わります。\nOFF にすると「店舗へご連絡ください」と案内します。宿泊の予約は対象外です。'}
                />
              </div>
              {toggle(rules.allow_change, () => updateRules({ allow_change: !rules.allow_change }), 'cancel-rules-allow-change')}
            </div>
            <p className={`text-xs ${themeClasses.text.tertiary}`}>
              {rules.allow_change
                ? `お客様は公式 LINE で「予約を変更」と送ると、${rules.deadline_hours > 0 ? `予約の ${rules.deadline_hours} 時間前まで` : '予約の時刻まで'}変更できます。リッチメニューに「予約を変更」と送るボタンを置くと便利です。`
                : 'お客様は LINE から予約を変更できません（「店舗へご連絡ください」と案内します）。'}
            </p>
          </div>

          {rules.allow_change && (
            <>
              {/* カードに出すボタン */}
              <div className="space-y-2" data-slot="change-settings-buttons">
                <div className="flex items-center gap-1.5">
                  <label className={`block text-sm font-medium ${themeClasses.text.secondary}`}>カードに出すボタン</label>
                  <InfoTooltip theme={theme} text={'OFF にしたボタンは【予約の変更】のカードに出ません。前に送られたカードのボタンを押されても、その変更には進みません。\n「日時を変更」と「時間を変更」の両方を OFF にすると、日時は LINE から変更できなくなります。'} />
                </div>
                {BUTTONS.map((b) => (
                  <div key={b.key} className="flex items-center justify-between gap-3 ml-4">
                    <div>
                      <span className={`block text-sm ${themeClasses.text.secondary}`}>{b.label}</span>
                      <span className={`block text-xs ${themeClasses.text.tertiary}`}>{b.hint}</span>
                    </div>
                    {toggle(options[b.key], () => updateOptions({ [b.key]: !options[b.key] }), `change-settings-${b.key}`)}
                  </div>
                ))}
                {!isCalendarMode && !isStay && (
                  <p className={`text-xs ${themeClasses.text.tertiary} ml-4`}>このフォームは「第三希望日時選択」のため、もともと「メニューを変更」だけが出ます（日時の変更は店舗へ連絡）。</p>
                )}
                {allHidden && (
                  <p className="text-xs text-amber-700 bg-amber-50 border border-amber-200 rounded p-2 ml-4">
                    すべてのボタンが OFF です。カードには「LINE から変更できません。店舗まで直接ご連絡ください」と出ます。
                  </p>
                )}
              </div>

              {/* 当日の変更 */}
              <div className="space-y-2" data-slot="change-settings-same-day">
                <div className="flex items-center gap-1.5">
                  <label className={`block text-sm font-medium ${themeClasses.text.secondary}`}>当日の日時・時間の変更</label>
                  <InfoTooltip theme={theme} text={'予約日が今日の予約について、「日時を変更」「時間を変更」をどう扱うかを決めます。別の日の予約を今日に移すことも同じ扱いです。\n「メニューを変更」は当日でも今までどおり使えます（メニューを変えて時間が足りず、日時を選び直すときは、この設定に従います）。\nキャンセル期限を過ぎた予約は、この設定に関係なく変更できません。'} />
                </div>
                <select
                  value={options.same_day}
                  data-testid="change-settings-same-day"
                  onChange={(e) => updateOptions({ same_day: e.target.value as SameDayChangeMode })}
                  className={themeClasses.input}
                >
                  {SAME_DAY_CHANGE_OPTIONS.map((o) => (
                    <option key={o.value} value={o.value}>{o.label}</option>
                  ))}
                </select>
                <p className={`text-xs ${themeClasses.text.tertiary}`}>{sameDayHint}</p>
                {options.same_day === 'message' && (
                  <div className="space-y-1">
                    <label className={`block text-sm ${themeClasses.text.secondary}`}>返す文章</label>
                    <textarea
                      value={options.same_day_message}
                      data-testid="change-settings-same-day-message"
                      onChange={(e) => updateOptions({ same_day_message: e.target.value.slice(0, SAME_DAY_MESSAGE_MAX) })}
                      rows={3}
                      maxLength={SAME_DAY_MESSAGE_MAX}
                      placeholder={DEFAULT_SAME_DAY_MESSAGE}
                      className={`w-full ${themeClasses.textarea} text-sm rounded-md px-3 py-2`}
                    />
                    <p className={`text-xs ${themeClasses.text.tertiary}`}>
                      当日の予約で「日時を変更」「時間を変更」が押されたら、この文章をトークに返します（{options.same_day_message.length} / {SAME_DAY_MESSAGE_MAX} 文字。空のときは「{DEFAULT_SAME_DAY_MESSAGE}」）。
                    </p>
                  </div>
                )}
              </div>
            </>
          )}
        </div>
      )}
    </div>
  );
};

export default ChangeSettingsEditor;
