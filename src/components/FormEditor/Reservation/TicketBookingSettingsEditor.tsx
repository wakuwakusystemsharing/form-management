'use client';

import React, { useState } from 'react';
import type { Form } from '@/types/form';
import { getThemeClasses, type ThemeType } from '../FormEditorTheme';
import { resolveTicketBooking } from '@/lib/ticket-booking';

/**
 * 営業時間・ルール → 「回数券で予約（予約フォームで回数券を使う）」
 * ON のフォームでは、回数券を持っているお客様に「回数券を使う」の欄を出す。予約した時点で 1 回減り、キャンセルで自動的に戻る。
 * 既定は OFF。LINE フォーム × カレンダー表示モードのときだけ使える
 */
const TicketBookingSettingsEditor: React.FC<{
  form: Form;
  onUpdate: (form: Form) => void;
  theme?: ThemeType;
}> = ({ form, onUpdate, theme = 'dark' }) => {
  const themeClasses = getThemeClasses(theme);
  const [open, setOpen] = useState(false);
  const cs = form.config?.calendar_settings;
  const enabled = resolveTicketBooking(cs).enabled;
  const isWeb = (form.config as { form_type?: string } | undefined)?.form_type === 'web';
  const isCalendarMode = (cs?.booking_mode || 'calendar') === 'calendar';
  const usable = !isWeb && isCalendarMode;

  const setEnabled = (value: boolean) => {
    const next = { ...(form.config?.calendar_settings || {}) } as Record<string, unknown>;
    if (value) next.ticket_booking = { enabled: true };
    else delete next.ticket_booking;
    onUpdate({ ...form, config: { ...form.config, calendar_settings: next as Form['config']['calendar_settings'] } });
  };

  return (
    <div className={themeClasses.card} data-slot="ticket-booking-settings">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className={`w-full flex items-center justify-between p-4 text-left transition-colors ${theme === 'light' ? 'hover:bg-gray-100' : 'hover:bg-gray-700'}`}
      >
        <div className="flex items-center space-x-2">
          <svg className={`w-5 h-5 ${themeClasses.text.primary}`} fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 5v2m0 4v2m0 4v2M5 5a2 2 0 00-2 2v3a2 2 0 110 4v3a2 2 0 002 2h14a2 2 0 002-2v-3a2 2 0 110-4V7a2 2 0 00-2-2H5z" />
          </svg>
          <h3 className={`text-lg font-medium ${themeClasses.text.primary}`}>回数券で予約（予約フォームで回数券を使う）</h3>
          <span className={`text-xs px-2 py-0.5 rounded-full ${enabled && usable ? 'bg-green-100 text-green-700' : 'bg-gray-200 text-gray-600'}`}>{enabled && usable ? 'ON' : 'OFF'}</span>
        </div>
        <svg className={`w-5 h-5 ${themeClasses.text.secondary} transform transition-transform ${open ? 'rotate-180' : ''}`} fill="none" stroke="currentColor" viewBox="0 0 24 24">
          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" />
        </svg>
      </button>
      {open && (
        <div className={`p-4 border-t ${themeClasses.divider} space-y-3`}>
          <p className={`text-xs ${themeClasses.text.secondary}`}>
            回数券を持っているお客様が予約フォームを開くと、「回数券を使う」の欄が出ます。選んで予約すると、その時点で回数が 1 回減ります。予約をキャンセルすると、回数は自動で戻ります。回数券を持っていないお客様には、何も出ません。
          </p>
          {!usable && (
            <p className="text-xs text-amber-700 bg-amber-50 border border-amber-200 rounded p-2">
              {isWeb ? '回数券での予約は LINE の予約フォームだけで使えます（Web 予約フォームでは使えません）。' : '回数券での予約は、日時選択モードが「Googleカレンダー連携」のときだけ使えます。'}
            </p>
          )}
          <label className="flex items-start gap-2 cursor-pointer">
            <input type="checkbox" className="mt-1 h-4 w-4" checked={enabled} onChange={(e) => setEnabled(e.target.checked)} data-slot="ticket-booking-enabled" />
            <span className={`text-sm ${themeClasses.text.primary}`}>予約フォームで回数券を使えるようにする</span>
          </label>
          <ul className={`text-xs ${themeClasses.text.secondary} list-disc pl-5 space-y-1`}>
            <li>回数券の種類・お客様に渡す操作は、店舗管理者ページの 顧客管理 →「回数券」で行います。</li>
            <li>使えるメニュー・メニューの料金を売上に入れるかは、回数券の種類ごとに決められます。</li>
            <li>無断キャンセルのときは、回数は減ったままです。戻すときは、回数券の履歴の「取り消す」を押します。</li>
            <li>変更したあとは「更新」（保存＆デプロイ）が必要です。</li>
          </ul>
        </div>
      )}
    </div>
  );
};

export default TicketBookingSettingsEditor;
