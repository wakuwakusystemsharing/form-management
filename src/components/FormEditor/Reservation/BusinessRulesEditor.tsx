'use client';

import React, { useRef, useState } from 'react';
import { ColoredTextToolbar } from '@/components/FormEditor/Survey/SurveyContentBlockEditor';
import { renderColoredTextHtml } from '@/lib/colored-text';
import { Form, BusinessHours, SpecialBusinessDay } from '@/types/form';
import { GOOGLE_EVENT_COLORS } from '@/lib/google-event-colors';
import { getThemeClasses, ThemeType } from '../FormEditorTheme';
import { CANCEL_DEADLINE_OPTIONS, resolveCancelRules, type CancelRules } from '@/lib/cancel-rules';
import { DEFAULT_FEW_LEFT_LABEL, FEW_LEFT_LABEL_MAX, maxFewLeftCount, resolveFewLeftMark, usesStaffCalendars } from '@/lib/slot-mark';
import MultipleDatesSettingsEditor, { ExtraMinutesPicker, InfoTooltip } from './MultipleDatesSettingsEditor';
import type { MultipleDatesSettings } from '@/types/form';
import { HOLIDAY_TYPES } from '@/lib/holiday-types';
import ConditionalAdvanceRulesEditor from './ConditionalAdvanceRulesEditor';
import StaySettingsEditor from './StaySettingsEditor';
import CancelFeeTiersEditor from './CancelFeeTiersEditor';
import WaitlistSettingsEditor from './WaitlistSettingsEditor';
import TicketBookingSettingsEditor from './TicketBookingSettingsEditor';
import { STORE_NOTIFICATION_EMAILS_MAX, isNotificationEmailFormat, resolveStoreNotificationEmails } from '@/lib/store-notification-emails';

// ON / OFF トグル（お名前 / 電話番号 / メッセージ欄の設定で使用）
const ToggleSwitch: React.FC<{ checked: boolean; onChange: (v: boolean) => void; theme: ThemeType; disabled?: boolean }> = ({ checked, onChange, theme, disabled }) => {
  const themeClasses = getThemeClasses(theme);
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={() => { if (!disabled) onChange(!checked); }}
      className={`relative inline-flex h-6 w-11 items-center rounded-full transition-colors shrink-0 ${
        checked ? themeClasses.toggle.enabled : themeClasses.toggle.disabled
      } ${disabled ? 'opacity-50 cursor-not-allowed' : ''}`}
    >
      <span className={`inline-block h-4 w-4 transform rounded-full bg-white transition-transform ${checked ? 'translate-x-6' : 'translate-x-1'}`} />
    </button>
  );
};

interface BusinessRulesEditorProps {
  form: Form;
  onUpdate: (form: Form) => void;
  theme?: ThemeType;
}

const BusinessRulesEditor: React.FC<BusinessRulesEditorProps> = ({ form, onUpdate, theme = 'dark' }) => {
  const themeClasses = getThemeClasses(theme);
  const accentClasses = theme === 'light'
    ? 'accent-[rgb(244,144,49)] focus:ring-[rgb(244,144,49)]'
    : 'accent-cyan-500 focus:ring-cyan-500';

  // calendar_settings の 1 キーだけを更新（お名前 / 電話番号 / メッセージ欄の設定で使う）
  const updateCalendarSetting = <K extends keyof NonNullable<Form['config']['calendar_settings']>>(
    key: K,
    value: NonNullable<Form['config']['calendar_settings']>[K],
  ) => {
    onUpdate({
      ...form,
      config: {
        ...form.config,
        calendar_settings: { ...form.config?.calendar_settings, [key]: value },
      },
    });
  };


  const [businessHours, setBusinessHours] = useState<BusinessHours>(
    form.config?.calendar_settings?.business_hours || {
      monday: { open: '09:00', close: '18:00', closed: false },
      tuesday: { open: '09:00', close: '18:00', closed: false },
      wednesday: { open: '09:00', close: '18:00', closed: false },
      thursday: { open: '09:00', close: '18:00', closed: false },
      friday: { open: '09:00', close: '18:00', closed: false },
      saturday: { open: '09:00', close: '17:00', closed: false },
      sunday: { open: '10:00', close: '16:00', closed: false }
    }
  );

  const [advanceBookingDays, setAdvanceBookingDays] = useState(
    form.config?.calendar_settings?.advance_booking_days || 30
  );

  const [minAdvanceDays, setMinAdvanceDays] = useState(
    form.config?.calendar_settings?.min_advance_days ?? 0
  );

  const [minAdvanceHours, setMinAdvanceHours] = useState(
    form.config?.calendar_settings?.min_advance_hours ?? 0
  );

  const [maxConcurrentEvents, setMaxConcurrentEvents] = useState(
    form.config?.calendar_settings?.max_concurrent_events || 1
  );

  const [maxConcurrentReservationsPerUser, setMaxConcurrentReservationsPerUser] = useState(
    form.config?.calendar_settings?.max_concurrent_reservations_per_user ?? 0
  );

  const [holidaysAsClosed, setHolidaysAsClosed] = useState<boolean>(
    !!form.config?.calendar_settings?.holidays_as_closed
  );
  const [excludedHolidayTypes, setExcludedHolidayTypes] = useState<string[]>(
    Array.isArray(form.config?.calendar_settings?.excluded_holiday_types)
      ? (form.config!.calendar_settings!.excluded_holiday_types as string[])
      : []
  );

  // 'stay'（宿泊）は第 5 段階で専用 UI を追加予定。現時点では型だけ受け付ける
  const [bookingMode, setBookingMode] = useState<'calendar' | 'multiple_dates' | 'stay'>(
    form.config?.calendar_settings?.booking_mode || 'calendar'
  );

  const [calendarTimeInterval, setCalendarTimeInterval] = useState<10 | 15 | 20 | 30 | 45 | 60 | 120>(
    (form.config?.calendar_settings?.time_interval as 10 | 15 | 20 | 30 | 45 | 60 | 120) || 30
  );

  // 通常の時間リストに差し込む追加の時間帯（after: 'start' | 'end' | 'HH:MM'）
  type ExtraSlot = { label: string; after: string };
  const defaultWeekdayHours: { [key: string]: { open: string; close: string; closed: boolean; custom?: boolean; custom_slots?: string[]; extra_slots?: ExtraSlot[] } } = {
    '0': { open: '09:00', close: '18:00', closed: true },
    '1': { open: '09:00', close: '18:00', closed: false },
    '2': { open: '09:00', close: '18:00', closed: false },
    '3': { open: '09:00', close: '18:00', closed: false },
    '4': { open: '09:00', close: '18:00', closed: false },
    '5': { open: '09:00', close: '18:00', closed: false },
    '6': { open: '09:00', close: '18:00', closed: false },
  };

  const [multipleDatesSettings, setMultipleDatesSettings] = useState<{
    time_interval: 10 | 15 | 20 | 30 | 45 | 60 | 120;
    extra_minutes?: number[];
    date_range_days: number;
    exclude_weekdays: number[];
    start_time: string;
    end_time: string;
    weekday_hours?: { [key: string]: { open: string; close: string; closed: boolean; custom?: boolean; custom_slots?: string[]; extra_slots?: ExtraSlot[] } };
    holiday_hours?: { enabled: boolean; open: string; close: string; custom?: boolean; custom_slots?: string[]; extra_slots?: ExtraSlot[] };
    special_business_days?: SpecialBusinessDay[];
    required_choices?: number[];
    visible_choices?: number[];
    blocked_times?: string[];
    blocked_time_weekdays?: { [time: string]: number[] };
  }>(
    (() => {
      const existing = form.config?.calendar_settings?.multiple_dates_settings;
      return {
        time_interval: existing?.time_interval || 30,
        extra_minutes: existing?.extra_minutes || [],
        date_range_days: existing?.date_range_days || 30,
        exclude_weekdays: existing?.exclude_weekdays || [0],
        start_time: existing?.start_time || '09:00',
        end_time: existing?.end_time || '18:00',
        weekday_hours: existing?.weekday_hours || defaultWeekdayHours,
        required_choices: existing?.required_choices || [1, 2, 3],
        visible_choices: existing?.visible_choices || [1, 2, 3],
        blocked_times: existing?.blocked_times || [],
        blocked_time_weekdays: existing?.blocked_time_weekdays || {},
        holiday_hours: existing?.holiday_hours || { enabled: false, open: '09:00', close: '18:00', custom: false, custom_slots: [] },
        special_business_days: existing?.special_business_days || [],
      };
    })()
  );

  const [expandedSections, setExpandedSections] = useState({
    businessHours: true,
    bookingRules: true,
    dateTimeMode: true,
    cancelRules: true,
    reservationSummary: true
  });

  const dayLabels = {
    monday: '月曜日',
    tuesday: '火曜日',
    wednesday: '水曜日',
    thursday: '木曜日',
    friday: '金曜日',
    saturday: '土曜日',
    sunday: '日曜日'
  };


  // ✕にする時間帯の曜日指定ヘルパー（エントリ無し = 全曜日✕）
  const blockedWeekdayOrder = [1, 2, 3, 4, 5, 6, 0];  // 月〜日の表示順
  const blockedWeekdayShort = ['日', '月', '火', '水', '木', '金', '土'];
  const getBlockedWeekdaysFor = (map: { [time: string]: number[] } | undefined, time: string): number[] => {
    const arr = map?.[time];
    return Array.isArray(arr) && arr.length > 0 ? arr : [0, 1, 2, 3, 4, 5, 6];
  };
  // 曜日トグル後の新しいマップを返す（最低1曜日は必須。全曜日選択はエントリ削除 = 従来挙動）
  const toggleBlockedWeekday = (
    map: { [time: string]: number[] } | undefined,
    time: string,
    day: number
  ): { [time: string]: number[] } | null => {
    const cur = getBlockedWeekdaysFor(map, time);
    const next = cur.includes(day) ? cur.filter(d => d !== day) : [...cur, day];
    if (next.length === 0) {
      alert('少なくとも1つの曜日を選択してください（✕にしない場合はこの時間帯を削除してください）');
      return null;
    }
    const newMap = { ...(map || {}) };
    if (next.length === 7) delete newMap[time];
    else newMap[time] = next.sort((a, b) => a - b);
    return newMap;
  };
  // 時刻の変更・削除に曜日指定のキーを追随させる
  const renameBlockedWeekdayKey = (
    map: { [time: string]: number[] } | undefined,
    oldTime: string,
    newTime: string
  ): { [time: string]: number[] } => {
    const newMap = { ...(map || {}) };
    if (newMap[oldTime]) {
      newMap[newTime] = newMap[oldTime];
      delete newMap[oldTime];
    }
    return newMap;
  };
  const removeBlockedWeekdayKey = (
    map: { [time: string]: number[] } | undefined,
    time: string,
    remainingTimes: string[]
  ): { [time: string]: number[] } => {
    const newMap = { ...(map || {}) };
    // 同じ時刻の行が他に残っていない場合のみキーを削除
    if (!remainingTimes.includes(time)) delete newMap[time];
    return newMap;
  };

  const handleBusinessHoursChange = (day: string, field: 'open' | 'close' | 'closed', value: string | boolean) => {
    const updatedHours = {
      ...businessHours,
      [day]: {
        ...businessHours[day],
        [field]: value
      }
    };
    setBusinessHours(updatedHours);
    
    const updatedForm = {
      ...form,
      config: {
        ...form.config,
        calendar_settings: {
          ...form.config?.calendar_settings,
          business_hours: updatedHours
        }
      }
    };
    onUpdate(updatedForm);
  };

  // 月曜日の営業時間設定をすべての曜日にコピー
  const copyMondayHoursToAll = () => {
    if (!window.confirm('月曜日の設定（営業/時間）をすべての曜日にコピーしますか？')) return;
    const monday = businessHours['monday'] || { open: '09:00', close: '18:00', closed: false };
    const updatedHours: BusinessHours = { ...businessHours };
    Object.keys(dayLabels).forEach((day) => {
      updatedHours[day] = { ...monday };
    });
    setBusinessHours(updatedHours);
    onUpdate({
      ...form,
      config: {
        ...form.config,
        calendar_settings: {
          ...form.config?.calendar_settings,
          business_hours: updatedHours
        }
      }
    });
  };

  const handleAdvanceBookingDaysChange = (days: number) => {
    setAdvanceBookingDays(days);

    const updatedForm = {
      ...form,
      config: {
        ...form.config,
        calendar_settings: {
          ...form.config?.calendar_settings,
          advance_booking_days: days
        }
      }
    };
    onUpdate(updatedForm);
  };

  const handleMinAdvanceDaysChange = (days: number) => {
    const safeValue = Number.isFinite(days) && days >= 0 ? Math.floor(days) : 0;
    setMinAdvanceDays(safeValue);

    const updatedForm = {
      ...form,
      config: {
        ...form.config,
        calendar_settings: {
          ...form.config?.calendar_settings,
          min_advance_days: safeValue
        }
      }
    };
    onUpdate(updatedForm);
  };

  const handleMinAdvanceHoursChange = (hours: number) => {
    const safeValue = Number.isFinite(hours) && hours >= 0 && hours <= 168 ? Math.floor(hours) : 0;
    setMinAdvanceHours(safeValue);

    const updatedForm = {
      ...form,
      config: {
        ...form.config,
        calendar_settings: {
          ...form.config?.calendar_settings,
          min_advance_hours: safeValue
        }
      }
    };
    onUpdate(updatedForm);
  };

  const handleCalendarTimeIntervalChange = (value: 10 | 15 | 20 | 30 | 45 | 60 | 120) => {
    setCalendarTimeInterval(value);

    const updatedForm = {
      ...form,
      config: {
        ...form.config,
        calendar_settings: {
          ...form.config?.calendar_settings,
          time_interval: value
        }
      }
    };
    onUpdate(updatedForm);
  };

  const handleMaxConcurrentEventsChange = (value: number) => {
    const safeValue = Number.isFinite(value) && value >= 1 ? Math.floor(value) : 1;
    setMaxConcurrentEvents(safeValue);

    const updatedForm = {
      ...form,
      config: {
        ...form.config,
        calendar_settings: {
          ...form.config?.calendar_settings,
          max_concurrent_events: safeValue,
          // △ にする件数は「同時刻に埋まるイベント数 − 1」まで
          ...(form.config?.calendar_settings?.few_left_mark
            ? {
                few_left_mark: {
                  ...form.config.calendar_settings.few_left_mark,
                  count: Math.min(form.config.calendar_settings.few_left_mark.count || 1, maxFewLeftCount(safeValue)),
                },
              }
            : {}),
        }
      }
    };
    onUpdate(updatedForm);
  };

  // 予約が一定数で△で表示する（カレンダー表示モード・同時刻に埋まるイベント数が 2 以上のとき）
  const fewLeftMark = resolveFewLeftMark(form.config?.calendar_settings);
  const fewLeftRaw = form.config?.calendar_settings?.few_left_mark;
  const handleFewLeftMarkChange = (patch: { enabled?: boolean; count?: number; label?: string }) => {
    const next = {
      enabled: fewLeftRaw?.enabled === true,
      count: fewLeftMark.count,
      label: fewLeftRaw?.label,
      ...patch,
    };
    const count = Number.isFinite(next.count) && next.count >= 1 ? Math.floor(next.count) : 1;
    const label = (next.label || '').slice(0, FEW_LEFT_LABEL_MAX);
    onUpdate({
      ...form,
      config: {
        ...form.config,
        calendar_settings: {
          ...form.config?.calendar_settings,
          few_left_mark: {
            enabled: next.enabled,
            count: Math.min(count, maxFewLeftCount(maxConcurrentEvents)),
            ...(label ? { label } : {}),
          },
        },
      },
    });
  };

  const handleMaxConcurrentReservationsPerUserChange = (value: number) => {
    const safeValue = Number.isFinite(value) && value >= 0 ? Math.floor(value) : 0;
    setMaxConcurrentReservationsPerUser(safeValue);

    const updatedForm = {
      ...form,
      config: {
        ...form.config,
        calendar_settings: {
          ...form.config?.calendar_settings,
          max_concurrent_reservations_per_user: safeValue
        }
      }
    };
    onUpdate(updatedForm);
  };

  const handleHolidaysAsClosedChange = (value: boolean) => {
    setHolidaysAsClosed(value);
    onUpdate({
      ...form,
      config: {
        ...form.config,
        calendar_settings: {
          ...form.config?.calendar_settings,
          holidays_as_closed: value
        }
      }
    });
  };

  const updateExcludedHolidayTypes = (next: string[]) => {
    setExcludedHolidayTypes(next);
    onUpdate({
      ...form,
      config: {
        ...form.config,
        calendar_settings: {
          ...form.config?.calendar_settings,
          excluded_holiday_types: next
        }
      }
    });
  };

  const toggleExcludedHolidayType = (typeId: string) => {
    const next = excludedHolidayTypes.includes(typeId)
      ? excludedHolidayTypes.filter((t) => t !== typeId)
      : [...excludedHolidayTypes, typeId];
    updateExcludedHolidayTypes(next);
  };


  const handleBookingModeChange = (mode: 'calendar' | 'multiple_dates' | 'stay') => {
    setBookingMode(mode);
    
    const updatedForm = {
      ...form,
      config: {
        ...form.config,
        calendar_settings: {
          ...form.config?.calendar_settings,
          booking_mode: mode
        }
      }
    };
    onUpdate(updatedForm);
  };

  // 時間間隔 × 営業時間から、フォームに表示される時間スロット一覧を生成
  // （デフォルトで✕にする時間帯 のプルダウン選択肢用。営業中の曜日の最も早い開始〜最も遅い終了）
  const generateSlotOptions = (
    hours: Array<{ open?: string; close?: string; closed?: boolean }>,
    interval: number,
    extraMinutes: number[] = []
  ): string[] => {
    const toMin = (t: string) => {
      const [h, m] = t.split(':').map(Number);
      return (Number.isFinite(h) ? h : 0) * 60 + (Number.isFinite(m) ? m : 0);
    };
    const openDays = hours.filter(h => h && !h.closed);
    if (openDays.length === 0) return [];
    const start = Math.min(...openDays.map(h => toMin(h.open || '09:00')));
    const end = Math.max(...openDays.map(h => toMin(h.close || '18:00')));
    const mins = new Set<number>();
    for (let m = start; m < end; m += interval) mins.add(m);
    for (let h = Math.floor(start / 60); h * 60 < end; h++) {
      extraMinutes.forEach((mm) => { const m = h * 60 + mm; if (m >= start && m < end) mins.add(m); });
    }
    return [...mins].sort((a, b) => a - b).map((m) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`);
  };

  // 祝日の営業時間（カレンダー表示モード）。OFF = 曜日の設定に従う（既存挙動）
  const handleHolidayHoursChange = (patch: Partial<{ enabled: boolean; open: string; close: string }>) => {
    const current = form.config?.calendar_settings?.holiday_hours || { enabled: false, open: '09:00', close: '18:00' };
    onUpdate({
      ...form,
      config: {
        ...form.config,
        calendar_settings: {
          ...form.config?.calendar_settings,
          holiday_hours: { ...current, ...patch }
        }
      }
    });
  };

  // 臨時営業日（カレンダー表示モード）: 曜日・祝日設定より優先して指定日を指定時間で受付
  const handleSpecialBusinessDaysChange = (next: SpecialBusinessDay[]) => {
    onUpdate({
      ...form,
      config: {
        ...form.config,
        calendar_settings: {
          ...form.config?.calendar_settings,
          special_business_days: next
        }
      }
    });
  };

  // 臨時営業日の編集 UI（両モード共通）
  const renderSpecialBusinessDays = (days: SpecialBusinessDay[], onChange: (next: SpecialBusinessDay[]) => void, noteSuffix: string) => {
    const update = (index: number, patch: Partial<SpecialBusinessDay>) => {
      onChange(days.map((d, i) => (i === index ? { ...d, ...patch } : d)));
    };
    const dateLabel = (ymd: string): string => {
      const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(ymd);
      if (!m) return '';
      const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
      if (Number.isNaN(d.getTime())) return '';
      return `（${['日', '月', '火', '水', '木', '金', '土'][d.getDay()]}）`;
    };
    return (
      <div className={`rounded-lg p-3 ${
        theme === 'light'
          ? 'border border-gray-300 bg-gray-50'
          : 'border border-gray-700 bg-gray-900/50'
      }`}>
        <div className="flex flex-col sm:flex-row sm:items-start gap-3 sm:gap-4">
          <div className={`w-full sm:w-16 text-sm font-medium ${themeClasses.text.secondary} flex-shrink-0 sm:pt-1.5`}>
            臨時営業日
          </div>
          <div className="flex-1 min-w-0 space-y-2">
            {days.length === 0 && (
              <span className={`inline-block px-2 py-1 text-xs rounded ${
                theme === 'light'
                  ? 'bg-gray-200 text-gray-600 border border-gray-300'
                  : 'bg-gray-700 text-gray-400 border border-gray-600'
              }`}>
                未設定
              </span>
            )}
            {days.map((day, index) => {
              const invalid = !!day.open && !!day.close && day.close <= day.open;
              return (
                <div key={index} className="flex flex-col sm:flex-row sm:items-center gap-2 sm:gap-1">
                  <div className="flex items-center gap-1 flex-shrink-0">
                    <input
                      type="date"
                      value={day.date}
                      onChange={(e) => update(index, { date: e.target.value })}
                      className={`${themeClasses.timeInput} w-full sm:w-auto min-w-0 flex-shrink-0`}
                    />
                    <span className={`text-sm ${themeClasses.text.secondary} w-8 flex-shrink-0`}>{dateLabel(day.date)}</span>
                  </div>
                  <div className="flex items-center gap-1 flex-shrink-0">
                    <input
                      type="time"
                      value={day.open}
                      onChange={(e) => update(index, { open: e.target.value })}
                      className={`${themeClasses.timeInput} w-full sm:w-auto min-w-0 flex-shrink-0`}
                    />
                    <span className={`text-sm ${themeClasses.text.secondary}`}>〜</span>
                    <input
                      type="time"
                      value={day.close}
                      onChange={(e) => update(index, { close: e.target.value })}
                      className={`${themeClasses.timeInput} w-full sm:w-auto min-w-0 flex-shrink-0`}
                    />
                    <button
                      type="button"
                      onClick={() => onChange(days.filter((_, i) => i !== index))}
                      className={`ml-1 p-1.5 rounded ${theme === 'light' ? 'text-gray-500 hover:text-red-600 hover:bg-red-50' : 'text-gray-400 hover:text-red-400 hover:bg-red-900/30'}`}
                      title="削除"
                      aria-label="臨時営業日を削除"
                    >
                      <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" /></svg>
                    </button>
                  </div>
                  {invalid && (
                    <span className="text-xs text-red-500">終了時間は開始時間より後にしてください</span>
                  )}
                </div>
              );
            })}
            <button
              type="button"
              onClick={() => onChange([...days, { date: '', open: '09:00', close: '18:00' }])}
              className={`px-2 py-1 text-xs rounded transition-colors ${
                theme === 'light'
                  ? 'border border-[rgb(244,144,49)]/40 text-[rgb(200,100,10)] hover:bg-[rgb(244,144,49)] hover:text-white'
                  : 'border border-cyan-500/40 text-cyan-300 hover:bg-cyan-600 hover:text-white'
              }`}
            >
              ＋ 臨時営業日を追加
            </button>
          </div>
        </div>
        <p className={`text-xs ${themeClasses.text.tertiary} mt-2`}>
          追加した日付は、上の曜日設定が定休日でも、祝日設定や「祝日を予約不可にする」の対象でも、指定した時間で{noteSuffix}。
          日付または時間が未入力の行は保存時に無視されます。
        </p>
      </div>
    );
  };

  const toggleSection = (section: 'businessHours' | 'bookingRules' | 'dateTimeMode' | 'cancelRules' | 'reservationSummary') => {
    setExpandedSections(prev => ({
      ...prev,
      [section]: !prev[section]
    }));
  };

  // キャンセルルール設定
  const cancelRules = resolveCancelRules(form.config);
  const handleCancelRulesChange = (patch: Partial<CancelRules>) => {
    onUpdate({
      ...form,
      config: {
        ...form.config,
        cancel_rules: { ...cancelRules, ...patch }
      }
    });
  };

  // 通知編集: LINE 自動応答メッセージの文言（空欄 = デフォルト文言）
  const [notifModalOpen, setNotifModalOpen] = useState(false);
  const handleNotificationMessageChange = (
    key: 'confirmation_heading' | 'confirmation_footer' | 'cancel_select_prompt' | 'cancel_done_heading',
    value: string
  ) => {
    onUpdate({
      ...form,
      config: {
        ...form.config,
        notification_messages: {
          ...(form.config?.notification_messages || {}),
          [key]: value
        }
      }
    });
  };

  return (
    <div className="space-y-6">
      <div className="flex items-center space-x-2 mb-6">
        <svg className={`w-6 h-6 ${themeClasses.text.primary}`} fill="none" stroke="currentColor" viewBox="0 0 24 24">
          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 12l2 2 4-4m6 2a9 9 0 11-18 0 9 9 0 0118 0z" />
        </svg>
        <h2 className={`text-xl font-semibold ${themeClasses.text.primary}`}>営業時間・ルール設定</h2>
      </div>

      {/* 通知編集（LINE 自動応答メッセージの文言カスタマイズ） */}
      <div className={themeClasses.card}>
        <div className="flex items-center justify-between p-4 gap-3">
          <div className="min-w-0">
            <div className="flex items-center space-x-2">
              <svg className={`w-5 h-5 ${themeClasses.text.primary} flex-shrink-0`} fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 17h5l-1.405-1.405A2.032 2.032 0 0118 14.158V11a6.002 6.002 0 00-4-5.659V5a2 2 0 10-4 0v.341C7.67 6.165 6 8.388 6 11v3.159c0 .538-.214 1.055-.595 1.436L4 17h5m6 0v1a3 3 0 11-6 0v-1m6 0H9" />
              </svg>
              <h3 className={`text-lg font-medium ${themeClasses.text.primary}`}>通知メッセージ</h3>
            </div>
            <p className={`text-xs ${themeClasses.text.tertiary} mt-1`}>
              予約時に LINE で自動応答する【ご予約確認】【予約キャンセル】内の文言をこのフォーム専用にカスタマイズできます
            </p>
          </div>
          <button
            type="button"
            onClick={() => setNotifModalOpen(true)}
            className={`px-4 py-2 rounded-md text-sm flex-shrink-0 ${themeClasses.button.primary}`}
          >
            通知編集
          </button>
        </div>
      </div>

      {/* 通知編集モーダル */}
      {notifModalOpen && (
        <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50">
          <div className={`w-full max-w-lg mx-4 p-6 rounded-lg shadow-xl max-h-[90vh] overflow-y-auto ${theme === 'light' ? 'bg-white' : 'bg-gray-800'}`}>
            <div className="flex items-center justify-between mb-1">
              <h3 className={`text-lg font-semibold ${themeClasses.text.primary}`}>通知編集</h3>
              <button onClick={() => setNotifModalOpen(false)} className={themeClasses.text.tertiary}>
                <svg className="w-6 h-6" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
                </svg>
              </button>
            </div>
            <p className={`text-xs ${themeClasses.text.tertiary} mb-4`}>
              空欄の項目は標準の文言が使われます。保存するだけで反映されます（フォームの「更新」は不要）。改行はそのまま LINE に反映され、長い文は自動で折り返します。文字色は変えたい部分を選択してから色を押してください。
            </p>

            <div className="space-y-5">
              <div>
                <h4 className={`text-sm font-semibold ${themeClasses.text.primary} border-b ${themeClasses.divider} pb-1 mb-3`}>
                  【ご予約確認】（予約完了時の自動応答）
                </h4>
                <div className="space-y-3">
                  <NotificationMessageField
                    label="見出し"
                    value={form.config?.notification_messages?.confirmation_heading || ''}
                    placeholder={'ご予約を承りました'}
                    rows={2}
                    onChange={(v) => handleNotificationMessageChange('confirmation_heading', v)}
                    themeClasses={themeClasses}
                  />
                  <NotificationMessageField
                    label="フッターメッセージ"
                    value={form.config?.notification_messages?.confirmation_footer || ''}
                    placeholder={'予約完了いたしました。\nご来店心よりお待ちしております。'}
                    rows={3}
                    onChange={(v) => handleNotificationMessageChange('confirmation_footer', v)}
                    themeClasses={themeClasses}
                  />
                </div>
              </div>

              <div>
                <h4 className={`text-sm font-semibold ${themeClasses.text.primary} border-b ${themeClasses.divider} pb-1 mb-3`}>
                  【予約キャンセル】（「予約をキャンセル」への自動応答）
                </h4>
                <div className="space-y-3">
                  <NotificationMessageField
                    label="キャンセル選択の案内文"
                    value={form.config?.notification_messages?.cancel_select_prompt || ''}
                    placeholder={'キャンセルする予約を選択してください'}
                    rows={2}
                    onChange={(v) => handleNotificationMessageChange('cancel_select_prompt', v)}
                    themeClasses={themeClasses}
                  />
                  <NotificationMessageField
                    label="キャンセル完了メッセージ"
                    value={form.config?.notification_messages?.cancel_done_heading || ''}
                    placeholder={'予約をキャンセルしました'}
                    rows={2}
                    onChange={(v) => handleNotificationMessageChange('cancel_done_heading', v)}
                    themeClasses={themeClasses}
                  />
                </div>
              </div>
            </div>

            <div className="flex justify-end mt-6">
              <button
                type="button"
                onClick={() => setNotifModalOpen(false)}
                className={`px-4 py-2 rounded-md text-sm ${themeClasses.button.primary}`}
              >
                閉じる
              </button>
            </div>
          </div>
        </div>
      )}

        {/* 日時選択モード設定 */}
      <div className={themeClasses.card}>
        <button
          onClick={() => toggleSection('dateTimeMode')}
          className={`w-full flex items-center justify-between p-4 text-left transition-colors ${
            theme === 'light' ? 'hover:bg-gray-100' : 'hover:bg-gray-700'
          }`}
        >
          <div className="flex items-center space-x-2">
            <svg className={`w-5 h-5 ${themeClasses.text.primary}`} fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M8 7V3m8 4V3m-9 8h10M5 21h14a2 2 0 002-2V7a2 2 0 00-2-2H5a2 2 0 00-2 2v12a2 2 0 002 2z" />
            </svg>
            <h3 className={`text-lg font-medium ${themeClasses.text.primary}`}>日時選択モード</h3>
          </div>
          <svg 
            className={`w-5 h-5 ${themeClasses.text.secondary} transform transition-transform ${expandedSections.dateTimeMode ? 'rotate-180' : ''}`} 
            fill="none" 
            stroke="currentColor" 
            viewBox="0 0 24 24"
          >
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" />
          </svg>
        </button>

        {expandedSections.dateTimeMode && (
          <div className={`p-4 border-t ${themeClasses.divider} space-y-6`}>
            {/* モード選択 */}
            <div>
              <label className={`block text-sm font-medium ${themeClasses.text.secondary} mb-3`}>
                予約日時の選択方式
              </label>
              <div className="space-y-3">
                <label className="flex items-center space-x-3">
                  <input
                    type="radio"
                    value="calendar"
                    checked={bookingMode === 'calendar'}
                    onChange={(e) => handleBookingModeChange(e.target.value as 'calendar')}
                    className={accentClasses}
                  />
                  <div>
                    <div className={`font-medium ${themeClasses.text.primary}`}>カレンダー表示</div>
                    <div className={`text-sm ${themeClasses.text.secondary}`}>Google Calendarと連携してリアルタイムの空き状況を表示</div>
                  </div>
                </label>
                <label className="flex items-center space-x-3">
                  <input
                    type="radio"
                    value="multiple_dates"
                    checked={bookingMode === 'multiple_dates'}
                    onChange={(e) => handleBookingModeChange(e.target.value as 'multiple_dates')}
                    className={accentClasses}
                  />
                  <div>
                    <div className={`font-medium ${themeClasses.text.primary}`}>第三希望日時選択</div>
                    <div className={`text-sm ${themeClasses.text.secondary}`}>第一〜第三希望日時を選択（Google Calendar連携なし）</div>
                  </div>
                </label>
                <label className="flex items-center space-x-3">
                  <input
                    type="radio"
                    value="stay"
                    checked={bookingMode === 'stay'}
                    onChange={(e) => handleBookingModeChange(e.target.value as 'stay')}
                    className={accentClasses}
                  />
                  <div>
                    <div className={`font-medium ${themeClasses.text.primary}`}>宿泊（チェックイン〜チェックアウト）</div>
                    <div className={`text-sm ${themeClasses.text.secondary}`}>宿泊施設向け。日付の範囲を選び、人数別の料金表・連泊割引で宿泊料金を自動計算（空きは予約 DB + Google カレンダーで判定）</div>
                  </div>
                </label>
              </div>
            </div>

            {/* 宿泊モード設定 */}
            {bookingMode === 'stay' && (
              <StaySettingsEditor form={form} onUpdate={onUpdate} theme={theme} />
            )}

            {/* Google カレンダー連携モード設定 */}
            {bookingMode === 'calendar' && (
              <div className={`${themeClasses.highlight} rounded-lg p-4`}>
                <h4 className={`text-sm font-medium mb-4 ${theme === 'light' ? 'text-[rgb(244,144,49)]' : 'text-cyan-300'}`}>Googleカレンダー連携モード設定</h4>

                <div className="max-w-xs">
                  <div className="flex items-center gap-1.5 mb-2">
                    <label className={`block text-sm font-medium ${themeClasses.text.secondary}`}>
                      時間間隔
                    </label>
                    <InfoTooltip
                      theme={theme}
                      text="予約フォームのカレンダーに表示する時間スロットの間隔"
                    />
                  </div>
                  <select
                    value={calendarTimeInterval}
                    onChange={(e) => handleCalendarTimeIntervalChange(parseInt(e.target.value) as 10 | 15 | 20 | 30 | 45 | 60 | 120)}
                    className={themeClasses.input}
                  >
                    <option value={10}>10分間隔</option>
                    <option value={15}>15分間隔</option>
                    <option value={20}>20分間隔</option>
                    <option value={30}>30分間隔</option>
                    <option value={45}>45分間隔</option>
                    <option value={60}>60分間隔</option>
                    <option value={120}>120分間隔</option>
                  </select>
                </div>

                {/* 追加で表示する分 */}
                <div className="mt-4">
                  <div className="flex items-center gap-1.5 mb-2">
                    <label className={`block text-sm font-medium ${themeClasses.text.secondary}`}>追加で表示する分</label>
                    <InfoTooltip theme={theme} text={'時間間隔の行に加えて、営業時間内の毎時この分の行もカレンダーに表示します。\n例: 30分間隔 + 10分 → 09:00, 09:10, 09:30, 10:00, 10:10, …'} />
                  </div>
                  <ExtraMinutesPicker
                    value={form.config?.calendar_settings?.extra_minutes || []}
                    interval={calendarTimeInterval}
                    theme={theme}
                    onChange={(mins) => onUpdate({ ...form, config: { ...form.config, calendar_settings: { ...form.config?.calendar_settings, extra_minutes: mins } } })}
                  />
                </div>

                {/* デフォルトで✕にする時間帯 */}
                <div className="mt-4 max-w-xs">
                  <div className="flex items-center gap-1.5 mb-2">
                    <label className={`block text-sm font-medium ${themeClasses.text.secondary}`}>
                      デフォルトで✕にする時間帯
                    </label>
                    <InfoTooltip
                      theme={theme}
                      text={'設定した時刻のスロットは、予約フォームのカレンダーで✕になります。\n例: 13:00 を追加 → 毎日 13:00 の枠が✕\n曜日ボタンで✕にする曜日を絞れます（例: 月〜金のみ✕、土日は〇）'}
                    />
                  </div>
                  <div className="space-y-2">
                    {(form.config?.calendar_settings?.blocked_times || []).map((t, idx) => (
                      <div key={idx} className="space-y-1">
                        <div className="flex items-center gap-2">
                        <select
                          value={t}
                          onChange={(e) => {
                            const next = [...(form.config?.calendar_settings?.blocked_times || [])];
                            next[idx] = e.target.value;
                            const nextMap = renameBlockedWeekdayKey(form.config?.calendar_settings?.blocked_time_weekdays, t, e.target.value);
                            onUpdate({ ...form, config: { ...form.config, calendar_settings: { ...form.config?.calendar_settings, blocked_times: next, blocked_time_weekdays: nextMap } } });
                          }}
                          className={themeClasses.input}
                        >
                          {(() => {
                            const slots = generateSlotOptions(Object.values(businessHours), calendarTimeInterval, form.config?.calendar_settings?.extra_minutes || []);
                            // 時間間隔や営業時間の変更で選択肢から外れた保存済みの値も表示は維持
                            const opts = slots.includes(t) || !t ? slots : [t, ...slots];
                            return opts.map(slot => (
                              <option key={slot} value={slot}>{slot}</option>
                            ));
                          })()}
                        </select>
                        <button
                          type="button"
                          onClick={() => {
                            const next = (form.config?.calendar_settings?.blocked_times || []).filter((_, i) => i !== idx);
                            const nextMap = removeBlockedWeekdayKey(form.config?.calendar_settings?.blocked_time_weekdays, t, next);
                            onUpdate({ ...form, config: { ...form.config, calendar_settings: { ...form.config?.calendar_settings, blocked_times: next, blocked_time_weekdays: nextMap } } });
                          }}
                          title="削除"
                          className={`p-1.5 rounded text-red-400 hover:text-red-300 ${theme === 'light' ? 'hover:bg-gray-100' : 'hover:bg-gray-700'}`}
                        >
                          <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" /></svg>
                        </button>
                        </div>
                        {/* ✕にする曜日（全選択 = 毎日✕、既存挙動） */}
                        <div className="flex items-center gap-1 flex-wrap">
                          {blockedWeekdayOrder.map((day) => {
                            const selected = getBlockedWeekdaysFor(form.config?.calendar_settings?.blocked_time_weekdays, t).includes(day);
                            return (
                              <button
                                key={day}
                                type="button"
                                onClick={() => {
                                  const nextMap = toggleBlockedWeekday(form.config?.calendar_settings?.blocked_time_weekdays, t, day);
                                  if (nextMap) onUpdate({ ...form, config: { ...form.config, calendar_settings: { ...form.config?.calendar_settings, blocked_time_weekdays: nextMap } } });
                                }}
                                title={`${blockedWeekdayShort[day]}曜日を✕にする`}
                                className={`w-7 h-7 text-xs rounded-full border transition-colors ${
                                  selected
                                    ? (theme === 'light' ? 'bg-[rgb(244,144,49)] border-[rgb(244,144,49)] text-white' : 'bg-cyan-600 border-cyan-600 text-white')
                                    : (theme === 'light' ? 'bg-white border-gray-300 text-gray-400' : 'bg-gray-800 border-gray-600 text-gray-500')
                                }`}
                              >
                                {blockedWeekdayShort[day]}
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    ))}
                    <button
                      type="button"
                      onClick={() => {
                        const slots = generateSlotOptions(Object.values(businessHours), calendarTimeInterval, form.config?.calendar_settings?.extra_minutes || []);
                        const used = form.config?.calendar_settings?.blocked_times || [];
                        const nextSlot = slots.find(slot => !used.includes(slot)) || slots[0] || '12:00';
                        onUpdate({ ...form, config: { ...form.config, calendar_settings: { ...form.config?.calendar_settings, blocked_times: [...used, nextSlot] } } });
                      }}
                      className={`px-2 py-1 text-xs rounded-md ${themeClasses.button.secondary}`}
                    >
                      ＋ 時間帯を追加
                    </button>
                  </div>
                </div>

                {/* 予約イベントの色変更 */}
                <div className="mt-4">
                  <div className="flex items-center gap-1.5 mb-2">
                    <label className={`block text-sm font-medium ${themeClasses.text.secondary}`}>
                      予約イベントの色変更
                    </label>
                    <InfoTooltip
                      theme={theme}
                      text={'予約が入ったときに Google カレンダーへ作成される予定の色を選べます。\n「デフォルト」はカレンダー自体の色（従来どおり）です。\n\n※ Google カレンダーの仕様上、予定に指定できる色はこの11色です。'}
                    />
                  </div>
                  {form.config?.staff_selection?.enabled === true ? (
                    <p className={`text-xs p-3 rounded ${theme === 'light' ? 'bg-amber-50 text-amber-700 border border-amber-200' : 'bg-amber-900/30 text-amber-300 border border-amber-700'}`}>
                      スタッフ選択が有効なため、予約イベントの色は<strong>スタッフごと</strong>に設定します。
                      <br />メニュー構成 → 詳細設定 → スタッフ選択の各スタッフで色を選んでください。
                    </p>
                  ) : (
                  <>
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => onUpdate({
                        ...form,
                        config: {
                          ...form.config,
                          calendar_settings: {
                            ...form.config?.calendar_settings,
                            event_color_id: ''
                          }
                        }
                      })}
                      className={`px-2.5 h-8 rounded-full border-2 text-xs font-medium transition-all ${
                        !(form.config?.calendar_settings?.event_color_id)
                          ? (theme === 'light' ? 'border-[rgb(244,144,49)] text-[rgb(244,144,49)]' : 'border-cyan-400 text-cyan-300')
                          : (theme === 'light' ? 'border-gray-300 text-gray-500 hover:border-gray-400' : 'border-gray-600 text-gray-400 hover:border-gray-500')
                      }`}
                    >
                      デフォルト
                    </button>
                    {GOOGLE_EVENT_COLORS.map((color) => {
                      const selected = form.config?.calendar_settings?.event_color_id === color.id;
                      return (
                        <button
                          key={color.id}
                          type="button"
                          title={color.name}
                          onClick={() => onUpdate({
                            ...form,
                            config: {
                              ...form.config,
                              calendar_settings: {
                                ...form.config?.calendar_settings,
                                event_color_id: color.id
                              }
                            }
                          })}
                          className={`w-8 h-8 rounded-full transition-all ${
                            selected
                              ? 'ring-2 ring-offset-2 scale-110 ' + (theme === 'light' ? 'ring-[rgb(244,144,49)] ring-offset-white' : 'ring-cyan-400 ring-offset-gray-800')
                              : 'hover:scale-105'
                          }`}
                          style={{ backgroundColor: color.hex }}
                        />
                      );
                    })}
                  </div>
                  <p className={`text-xs ${themeClasses.text.secondary} mt-2`}>
                    選択中: {
                      GOOGLE_EVENT_COLORS.find(c => c.id === form.config?.calendar_settings?.event_color_id)?.name
                      || 'デフォルト（カレンダーの色）'
                    }
                  </p>
                  </>
                  )}
                </div>

                {/* 営業時間設定（カレンダー表示モードの受付時間） */}
                <div className="mt-4">
                  <div className="flex items-center gap-1.5 mb-2">
                    <label className={`block text-sm font-medium ${themeClasses.text.secondary}`}>
                      営業時間設定
                    </label>
                    <InfoTooltip
                      theme={theme}
                      text={'カレンダーに〇が表示される受付時間を曜日別に設定します。\n「営業」のチェックを外した曜日は終日✕になります。'}
                    />
                  </div>
            <div className="space-y-3">
              {Object.entries(dayLabels).map(([day, label]) => (
                <div key={day} className={`rounded-lg p-3 ${
                  theme === 'light' 
                    ? 'border border-gray-300 bg-gray-50' 
                    : 'border border-gray-700 bg-gray-900/50'
                }`}>
                  <div className="flex flex-col sm:flex-row sm:items-center gap-3 sm:gap-4">
                    <div className={`w-full sm:w-16 text-sm font-medium ${themeClasses.text.secondary} flex-shrink-0`}>
                      {label}
                    </div>
                    
                    <label className="flex items-center space-x-2 flex-shrink-0">
                      <input
                        type="checkbox"
                        checked={!businessHours[day]?.closed}
                        onChange={(e) => handleBusinessHoursChange(day, 'closed', !e.target.checked)}
                        className={`rounded ${accentClasses} ${
                          theme === 'light'
                            ? 'border-gray-300 bg-gray-100'
                            : 'border-gray-600 bg-gray-700'
                        }`}
                      />
                      <span className={`text-sm ${themeClasses.text.secondary}`}>営業</span>
                    </label>

                    {!businessHours[day]?.closed && (
                      <div className="flex-1 flex flex-col sm:flex-row items-start sm:items-center gap-2 sm:gap-1">
                        <input
                          type="time"
                          value={businessHours[day]?.open || '09:00'}
                          onChange={(e) => handleBusinessHoursChange(day, 'open', e.target.value)}
                          className={`${themeClasses.timeInput} w-full sm:w-auto min-w-0 flex-shrink-0`}
                        />
                        <span className={`text-sm ${themeClasses.text.secondary} hidden sm:inline`}>〜</span>
                        <input
                          type="time"
                          value={businessHours[day]?.close || '18:00'}
                          onChange={(e) => handleBusinessHoursChange(day, 'close', e.target.value)}
                          className={`${themeClasses.timeInput} w-full sm:w-auto min-w-0 flex-shrink-0`}
                        />
                      </div>
                    )}

                    {businessHours[day]?.closed && (
                      <span className={`px-2 py-1 text-xs rounded ${
                        theme === 'light'
                          ? 'bg-gray-200 text-gray-600 border border-gray-300'
                          : 'bg-gray-700 text-gray-400 border border-gray-600'
                      }`}>
                        定休日
                      </span>
                    )}

                    {day === 'monday' && (
                      <button
                        type="button"
                        onClick={copyMondayHoursToAll}
                        title="月曜日の設定を他のすべての曜日にコピー"
                        className={`px-2 py-1 text-xs rounded-md flex-shrink-0 ml-auto ${
                          theme === 'light'
                            ? 'border border-[rgb(244,144,49)]/40 text-[rgb(200,100,10)] hover:bg-[rgb(244,144,49)] hover:text-white'
                            : 'border border-cyan-500/40 text-cyan-300 hover:bg-cyan-600 hover:text-white'
                        }`}
                      >
                        時間設定コピー
                      </button>
                    )}
                  </div>
                </div>
              ))}

              {/* 祝日の営業時間（ONのとき祝日は曜日設定より優先） */}
              <div className={`rounded-lg p-3 ${
                theme === 'light'
                  ? 'border border-gray-300 bg-gray-50'
                  : 'border border-gray-700 bg-gray-900/50'
              }`}>
                <div className="flex flex-col sm:flex-row sm:items-center gap-3 sm:gap-4">
                  <div className={`w-full sm:w-16 text-sm font-medium ${themeClasses.text.secondary} flex-shrink-0`}>
                    祝日
                  </div>

                  <label className="flex items-center space-x-2 flex-shrink-0">
                    <input
                      type="checkbox"
                      checked={form.config?.calendar_settings?.holiday_hours?.enabled === true}
                      onChange={(e) => handleHolidayHoursChange({ enabled: e.target.checked })}
                      className={`rounded ${accentClasses} ${
                        theme === 'light'
                          ? 'border-gray-300 bg-gray-100'
                          : 'border-gray-600 bg-gray-700'
                      }`}
                    />
                    <span className={`text-sm ${themeClasses.text.secondary}`}>祝日設定を使う</span>
                  </label>

                  {form.config?.calendar_settings?.holiday_hours?.enabled === true ? (
                    <div className="flex-1 flex flex-col sm:flex-row items-start sm:items-center gap-2 sm:gap-1">
                      <input
                        type="time"
                        value={form.config?.calendar_settings?.holiday_hours?.open || '09:00'}
                        onChange={(e) => handleHolidayHoursChange({ open: e.target.value })}
                        className={`${themeClasses.timeInput} w-full sm:w-auto min-w-0 flex-shrink-0`}
                      />
                      <span className={`text-sm ${themeClasses.text.secondary} hidden sm:inline`}>〜</span>
                      <input
                        type="time"
                        value={form.config?.calendar_settings?.holiday_hours?.close || '18:00'}
                        onChange={(e) => handleHolidayHoursChange({ close: e.target.value })}
                        className={`${themeClasses.timeInput} w-full sm:w-auto min-w-0 flex-shrink-0`}
                      />
                    </div>
                  ) : (
                    <span className={`px-2 py-1 text-xs rounded ${
                      theme === 'light'
                        ? 'bg-gray-200 text-gray-600 border border-gray-300'
                        : 'bg-gray-700 text-gray-400 border border-gray-600'
                    }`}>
                      曜日の設定に従う
                    </span>
                  )}
                </div>
                <p className={`text-xs ${themeClasses.text.tertiary} mt-2`}>
                  ONにすると、祝日（振替休日含む）は曜日の設定より優先してこの時間で受付します。
                  予約ルール設定の「祝日を予約不可にする」がONの祝日はそちらが優先され✕になります。
                </p>
              </div>

              {/* 臨時営業日（曜日・祝日設定より優先して営業） */}
              {renderSpecialBusinessDays(
                form.config?.calendar_settings?.special_business_days || [],
                handleSpecialBusinessDaysChange,
                '営業（〇）になります'
              )}
            </div>
                </div>
              </div>
            )}

            {/* 第三希望日時モード用設定（アンケートの質問型「第三希望日時選択」と共通の UI） */}
            {bookingMode === 'multiple_dates' && (
              <MultipleDatesSettingsEditor
                settings={multipleDatesSettings as MultipleDatesSettings}
                theme={theme}
                onChange={(next) => {
                  setMultipleDatesSettings(next as typeof multipleDatesSettings);
                  onUpdate({
                    ...form,
                    config: {
                      ...form.config,
                      calendar_settings: {
                        ...form.config?.calendar_settings,
                        multiple_dates_settings: next
                      }
                    }
                  });
                }}
              />
            )}
          </div>
        )}
      </div>

      {/* 予約ルール設定 */}
      <div className={themeClasses.card}>
        <button
          onClick={() => toggleSection('bookingRules')}
          className={`w-full flex items-center justify-between p-4 text-left transition-colors ${
            theme === 'light' ? 'hover:bg-gray-100' : 'hover:bg-gray-700'
          }`}
        >
          <div className="flex items-center space-x-2">
            <svg className={`w-5 h-5 ${themeClasses.text.primary}`} fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 8v4l3 3m6-3a9 9 0 11-18 0 9 9 0 0118 0z" />
            </svg>
            <h3 className={`text-lg font-medium ${themeClasses.text.primary}`}>予約ルール設定</h3>
          </div>
          <svg 
            className={`w-5 h-5 ${themeClasses.text.secondary} transform transition-transform ${expandedSections.bookingRules ? 'rotate-180' : ''}`} 
            fill="none" 
            stroke="currentColor" 
            viewBox="0 0 24 24"
          >
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" />
          </svg>
        </button>        {expandedSections.bookingRules && (
          <div className={`p-4 border-t ${themeClasses.divider} space-y-4`}>
            <div className="max-w-xs">
              <div className="flex items-center gap-1.5 mb-2">
                <label className={`block text-sm font-medium ${themeClasses.text.secondary}`}>
                  予約受付開始日
                </label>
                <InfoTooltip
                  theme={theme}
                  text={'何日後から予約を受け付けるかを設定します。\n\n「0」= 当日から予約可能（従来どおり）\n「1」= 翌日から予約可能\n「2」= 2日後から予約可能\n\nカレンダー表示・第三希望日時選択・宿泊のすべてのモードに適用されます。宿泊の「前日の午前中まで翌日の予約を受ける」は、これを 1 にして下の条件付き設定で「12:00 以降は 2 日後から」を追加します。'}
                />
              </div>
              <input
                type="number"
                min="0"
                max="365"
                value={minAdvanceDays}
                onChange={(e) => handleMinAdvanceDaysChange(parseInt(e.target.value) || 0)}
                className={themeClasses.input}
              />
              <p className={`text-xs ${themeClasses.text.secondary} mt-1`}>
                {minAdvanceDays === 0 ? '当日から予約可能' : `${minAdvanceDays}日後から予約可能`}
              </p>
            </div>

            {bookingMode !== 'stay' && (
            <div className="max-w-xs">
              <div className="flex items-center gap-1.5 mb-2">
                <label className={`block text-sm font-medium ${themeClasses.text.secondary}`}>
                  予約受付開始時間
                </label>
                <InfoTooltip
                  theme={theme}
                  text={'現在時刻から何時間後以降の枠を予約可能にするかを設定します。\n\n「0」= 制限なし（直前でも予約可能）\n「1」= 1時間後以降の枠のみ予約可能\n「2」= 2時間後以降の枠のみ予約可能\n\n例: 今が14:00で「2」の場合、16:00より前の枠は✕になります。\nカレンダー表示・第三希望日時選択の両モードに適用されます。'}
                />
              </div>
              <input
                type="number"
                min="0"
                max="168"
                value={minAdvanceHours}
                onChange={(e) => handleMinAdvanceHoursChange(parseInt(e.target.value) || 0)}
                className={themeClasses.input}
              />
              <p className={`text-xs ${themeClasses.text.secondary} mt-1`}>
                {minAdvanceHours === 0 ? '制限なし（直前でも予約可能）' : `現在時刻の${minAdvanceHours}時間後から予約可能`}
              </p>
            </div>
            )}

            {/* 条件付き予約受付開始時間設定（現在時刻の条件 → N 日後の◯時から） */}
            <ConditionalAdvanceRulesEditor
              rules={form.config?.calendar_settings?.conditional_advance_rules || []}
              theme={theme}
              onChange={(next) => updateCalendarSetting('conditional_advance_rules', next)}
            />

            <div className="max-w-xs">
              <div className="flex items-center gap-1.5 mb-2">
                <label className={`block text-sm font-medium ${themeClasses.text.secondary}`}>
                  事前予約可能日数
                </label>
                <InfoTooltip theme={theme} text="何日先まで予約を受け付けるかを設定します" />
              </div>
              <input
                type="number"
                min="1"
                max="365"
                value={advanceBookingDays}
                onChange={(e) => handleAdvanceBookingDaysChange(parseInt(e.target.value) || 30)}
                className={themeClasses.input}
              />
            </div>

            {bookingMode !== 'stay' && (
            <div className="max-w-xs">
              <div className="flex items-center gap-1.5 mb-2">
                <label className={`block text-sm font-medium ${themeClasses.text.secondary}`}>
                  同時刻に埋まるイベント数
                </label>
                <InfoTooltip
                  theme={theme}
                  text={'Googleカレンダー上でこの件数以上のイベントが重なる時間帯は予約不可（✕）になります。\n\n例: 「2」に設定 → 2件のイベントが重なる時間帯から✕。「1」は現状（1件で✕）。\n\n数えるのは、予約の時間の中で「同時に」重なっているイベントの数です。時間がずれているイベント（18:30〜18:50 と 19:00〜19:20）は、別々には数えません。終日のイベントは 1 件として数えます。'}
                />
              </div>
              <input
                type="number"
                min="1"
                max="99"
                value={maxConcurrentEvents}
                onChange={(e) => handleMaxConcurrentEventsChange(parseInt(e.target.value) || 1)}
                className={themeClasses.input}
              />
            </div>
            )}

            {/* 予約が一定数で△で表示する（カレンダー表示モード・同時刻に埋まるイベント数が 2 以上のときだけ） */}
            {bookingMode === 'calendar' && maxConcurrentEvents >= 2 && (
            <div className="max-w-md space-y-3">
              <div className="flex items-center gap-1.5">
                <label className="flex items-center space-x-2">
                  <input
                    type="checkbox"
                    checked={fewLeftRaw?.enabled === true}
                    onChange={(e) => handleFewLeftMarkChange({ enabled: e.target.checked })}
                    className={`rounded ${accentClasses} ${
                      theme === 'light'
                        ? 'border-gray-300 bg-gray-100'
                        : 'border-gray-600 bg-gray-700'
                    }`}
                  />
                  <span className={`text-sm font-medium ${themeClasses.text.secondary}`}>予約が一定数で△で表示する</span>
                </label>
                <InfoTooltip
                  theme={theme}
                  text={'その時間に同時に重なる予約・Googleカレンダーのイベントがこの件数以上になると、カレンダーのセルを △ で表示します（△ の時間帯も予約できます）。\n\n例: 同時刻に埋まるイベント数「2」・△「1」→ 予定 0 件 = 〇、1 件 = △、2 件 = ✕。'}
                />
              </div>

              {fewLeftRaw?.enabled === true && (
                <div className="space-y-3 pl-6">
                  <div>
                    <label className={`block text-sm ${themeClasses.text.secondary} mb-1`}>
                      △ にするイベント数（1 〜 {maxFewLeftCount(maxConcurrentEvents)}）
                    </label>
                    <div className="flex items-center gap-2">
                      <input
                        type="number"
                        min="1"
                        max={maxFewLeftCount(maxConcurrentEvents)}
                        value={fewLeftMark.count}
                        onChange={(e) => handleFewLeftMarkChange({ count: parseInt(e.target.value) || 1 })}
                        className={`${themeClasses.input} max-w-[6rem]`}
                      />
                      <span className={`text-sm ${themeClasses.text.secondary}`}>件以上で △</span>
                    </div>
                    <p className={`text-xs ${themeClasses.text.tertiary} mt-1`}>
                      {fewLeftMark.count > 1 ? `予定 0〜${fewLeftMark.count - 1} 件 = 〇、` : '予定 0 件 = 〇、'}
                      {fewLeftMark.count === maxConcurrentEvents - 1 ? `${fewLeftMark.count} 件 = △、` : `${fewLeftMark.count}〜${maxConcurrentEvents - 1} 件 = △、`}
                      {maxConcurrentEvents} 件以上 = ✕
                    </p>
                  </div>
                  <div>
                    <label className={`block text-sm ${themeClasses.text.secondary} mb-1`}>
                      △ の説明（カレンダーの上の凡例に表示）
                    </label>
                    <input
                      type="text"
                      maxLength={FEW_LEFT_LABEL_MAX}
                      value={fewLeftRaw?.label || ''}
                      placeholder={DEFAULT_FEW_LEFT_LABEL}
                      onChange={(e) => handleFewLeftMarkChange({ label: e.target.value })}
                      className={themeClasses.input}
                    />
                  </div>
                  {usesStaffCalendars(form.config) && (
                    <p className="text-xs text-amber-600">
                      スタッフ選択（スタッフごとのカレンダー）を使っているフォームでは、スタッフ 1 人につき予定 1 件で ✕ になるため △ は表示されません。
                    </p>
                  )}
                </div>
              )}
            </div>
            )}

            <div className="max-w-xs">
              <div className="flex items-center gap-1.5 mb-2">
                <label className={`block text-sm font-medium ${themeClasses.text.secondary}`}>
                  同一ユーザーの同時予約数の上限
                </label>
                <InfoTooltip
                  theme={theme}
                  text={'同一ユーザー（LINE ID または電話番号で判定）が同時に持てる未来予約の最大数。\n\n「0」=制限なし。\n「1」=既に1件予約があると2件目はブロックされ、フォーム上にエラーメッセージが表示されます。\n\n予約日時が過ぎるか、予約をキャンセルするとカウントが減ります。'}
                />
              </div>
              <input
                type="number"
                min="0"
                max="99"
                value={maxConcurrentReservationsPerUser}
                onChange={(e) => handleMaxConcurrentReservationsPerUserChange(parseInt(e.target.value) || 0)}
                className={themeClasses.input}
              />
            </div>

            {/* 祝日設定 */}
            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-1.5">
                  <label className={`block text-sm font-medium ${themeClasses.text.secondary}`}>
                    祝日を予約不可にする
                  </label>
                  <InfoTooltip
                    theme={theme}
                    text="ONにすると日本の祝日（1980〜2099年対応）はカレンダーで✕表示になります"
                  />
                </div>
                <button
                  type="button"
                  onClick={() => handleHolidaysAsClosedChange(!holidaysAsClosed)}
                  className={`relative inline-flex h-6 w-11 items-center rounded-full transition-colors shrink-0 ${
                    holidaysAsClosed ? themeClasses.toggle.enabled : themeClasses.toggle.disabled
                  }`}
                >
                  <span className={`inline-block h-4 w-4 transform rounded-full bg-white transition-transform ${
                    holidaysAsClosed ? 'translate-x-6' : 'translate-x-1'
                  }`} />
                </button>
              </div>

              {holidaysAsClosed && (
                <div className={`${themeClasses.highlight} rounded-lg p-4`}>
                  <div className="flex items-center justify-between mb-3 flex-wrap gap-2">
                    <p className={`text-xs ${themeClasses.text.secondary}`}>
                      ✕ にする祝日を選択（チェックを外すと営業可）
                    </p>
                    <div className="flex gap-2">
                      <button
                        type="button"
                        onClick={() => updateExcludedHolidayTypes([])}
                        className={`text-xs px-2 py-0.5 rounded border ${theme === 'light' ? 'border-gray-300 text-gray-700 hover:bg-gray-100' : 'border-gray-600 text-gray-300 hover:bg-gray-700'}`}
                      >
                        すべて選択
                      </button>
                      <button
                        type="button"
                        onClick={() => updateExcludedHolidayTypes(HOLIDAY_TYPES.map((h) => h.id))}
                        className={`text-xs px-2 py-0.5 rounded border ${theme === 'light' ? 'border-gray-300 text-gray-700 hover:bg-gray-100' : 'border-gray-600 text-gray-300 hover:bg-gray-700'}`}
                      >
                        すべて解除
                      </button>
                    </div>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    {HOLIDAY_TYPES.map((h) => {
                      const checked = !excludedHolidayTypes.includes(h.id);
                      return (
                        <label key={h.id} className="flex items-center gap-2 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() => toggleExcludedHolidayType(h.id)}
                            className={`cursor-pointer ${accentClasses}`}
                          />
                          <span className={`text-sm ${themeClasses.text.primary}`}>
                            {h.label}
                            <span className={`ml-1 text-xs ${themeClasses.text.secondary}`}>({h.rule})</span>
                          </span>
                        </label>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>

            {bookingMode !== 'stay' && (
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-1.5">
                <label className={`block text-sm font-medium ${themeClasses.text.secondary}`}>
                  営業時間を超える予約を許可
                </label>
                <InfoTooltip
                  theme={theme}
                  text="ONにすると、施術終了時間が閉店時間を超えても予約可能になります"
                />
              </div>
              <button
                type="button"
                onClick={() => {
                  const newValue = !(form.config?.calendar_settings?.allow_exceed_business_hours || false);
                  onUpdate({
                    ...form,
                    config: {
                      ...form.config,
                      calendar_settings: {
                        ...form.config?.calendar_settings,
                        allow_exceed_business_hours: newValue
                      }
                    }
                  });
                }}
                className={`relative inline-flex h-6 w-11 items-center rounded-full transition-colors shrink-0 ${
                  form.config?.calendar_settings?.allow_exceed_business_hours
                    ? themeClasses.toggle.enabled
                    : themeClasses.toggle.disabled
                }`}
              >
                <span
                  className={`inline-block h-4 w-4 transform rounded-full bg-white transition-transform ${
                    form.config?.calendar_settings?.allow_exceed_business_hours ? 'translate-x-6' : 'translate-x-1'
                  }`}
                />
              </button>
            </div>
            )}

            <div className="flex items-center justify-between">
              <div className="flex items-center gap-1.5">
                <label className={`block text-sm font-medium ${themeClasses.text.secondary}`}>
                  希望日時をデフォルトで非表示
                </label>
                <InfoTooltip
                  theme={theme}
                  text={'ONにすると、メニューが選択されるまで希望日時エリアを非表示にします。メニューを選択すると表示され、選択を解除すると再度非表示になります。\n\nOFFにすると、メニューの選択にかかわらず希望日時エリアが常に表示されます。'}
                />
              </div>
              <button
                type="button"
                onClick={() => {
                  const current = form.config?.calendar_settings?.hide_datetime_until_menu_selected !== false;
                  const newValue = !current;
                  onUpdate({
                    ...form,
                    config: {
                      ...form.config,
                      calendar_settings: {
                        ...form.config?.calendar_settings,
                        hide_datetime_until_menu_selected: newValue
                      }
                    }
                  });
                }}
                className={`relative inline-flex h-6 w-11 items-center rounded-full transition-colors shrink-0 ${
                  form.config?.calendar_settings?.hide_datetime_until_menu_selected !== false
                    ? themeClasses.toggle.enabled
                    : themeClasses.toggle.disabled
                }`}
              >
                <span
                  className={`inline-block h-4 w-4 transform rounded-full bg-white transition-transform ${
                    form.config?.calendar_settings?.hide_datetime_until_menu_selected !== false ? 'translate-x-6' : 'translate-x-1'
                  }`}
                />
              </button>
            </div>

            {/* お名前 / 電話番号 / メッセージ欄の表示・見出し・必須（営業時間・ルール） */}
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-1.5">
                <label className={`block text-sm font-medium ${themeClasses.text.secondary}`}>
                  「お名前」フィールドを表示
                </label>
                <InfoTooltip
                  theme={theme}
                  text="OFF にすると入力欄を非表示。LINE 表示名を自動で記録（Web フォームの場合は「未記入」）"
                />
              </div>
              <ToggleSwitch
                theme={theme}
                checked={form.config?.calendar_settings?.show_customer_name !== false}
                onChange={(v) => updateCalendarSetting('show_customer_name', v)}
              />
            </div>
            {form.config?.calendar_settings?.show_customer_name !== false && (
              <div className="ml-4 space-y-3">
                <div className="flex items-center justify-between gap-3">
                  <div className="flex items-center gap-1.5 shrink-0">
                    <label className={`block text-sm ${themeClasses.text.secondary}`}>項目の見出し</label>
                    <InfoTooltip theme={theme} text={'予約フォームの入力欄・ご予約内容・未入力時の案内に使う見出しです（例: 氏名 / お名前（フルネーム））。\n空のときは「お名前」。LINE メッセージ・メール・管理画面の項目名は「お名前」のまま変わりません'} />
                  </div>
                  <input
                    type="text"
                    value={form.config?.calendar_settings?.customer_name_label || ''}
                    onChange={(e) => updateCalendarSetting('customer_name_label', e.target.value)}
                    placeholder="お名前"
                    maxLength={30}
                    className={`${themeClasses.input} w-48 max-w-full text-sm`}
                  />
                </div>
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-1.5">
                    <label className={`block text-sm ${themeClasses.text.secondary}`}>「お名前」を必須にする</label>
                    <InfoTooltip theme={theme} text="OFF にすると「（任意）」と表示し、空のまま予約できます（LINE 表示名、無ければ「未記入」で登録します）" />
                  </div>
                  <ToggleSwitch
                theme={theme}
                    checked={form.config?.calendar_settings?.require_customer_name !== false}
                    onChange={(v) => updateCalendarSetting('require_customer_name', v)}
                  />
                </div>
              </div>
            )}

            <div className="flex items-center justify-between">
              <div className="flex items-center gap-1.5">
                <label className={`block text-sm font-medium ${themeClasses.text.secondary}`}>
                  「電話番号」フィールドを表示
                </label>
                <InfoTooltip
                  theme={theme}
                  text="OFF にすると入力欄を非表示。電話番号は「未記入」として保存されます"
                />
              </div>
              <ToggleSwitch
                theme={theme}
                checked={form.config?.calendar_settings?.show_customer_phone !== false}
                onChange={(v) => updateCalendarSetting('show_customer_phone', v)}
              />
            </div>
            {form.config?.calendar_settings?.show_customer_phone !== false && (
              <div className="ml-4 flex items-center justify-between">
                <div className="flex items-center gap-1.5">
                  <label className={`block text-sm ${themeClasses.text.secondary}`}>「電話番号」を必須にする</label>
                  <InfoTooltip theme={theme} text="OFF にすると「（任意）」と表示し、空のまま予約できます（「未記入」で登録します）" />
                </div>
                <ToggleSwitch
                theme={theme}
                  checked={form.config?.calendar_settings?.require_customer_phone !== false}
                  onChange={(v) => updateCalendarSetting('require_customer_phone', v)}
                />
              </div>
            )}

            <div className="flex items-center justify-between">
              <div className="flex items-center gap-1.5">
                <label className={`block text-sm font-medium ${themeClasses.text.secondary}`}>
                  「メッセージ（任意）」フィールドを表示
                </label>
                <InfoTooltip
                  theme={theme}
                  text="OFF にすると自由記入のメッセージ欄を非表示にします。LINE メッセージ・メール・管理画面にも《メッセージ》を載せません"
                />
              </div>
              <ToggleSwitch
                theme={theme}
                checked={form.config?.calendar_settings?.show_message_field !== false}
                onChange={(v) => updateCalendarSetting('show_message_field', v)}
              />
            </div>
            {form.config?.calendar_settings?.show_message_field !== false && (
              <div className="ml-4 flex items-center justify-between gap-3">
                <div className="flex items-center gap-1.5 shrink-0">
                  <label className={`block text-sm ${themeClasses.text.secondary}`}>項目の見出し</label>
                  <InfoTooltip theme={theme} text={'予約フォームでは「見出し（任意）」と表示します（例: ご要望 → ご要望（任意））。\n空のときは「メッセージ」。LINE メッセージ・メール・管理画面の項目名は「メッセージ」のまま変わりません'} />
                </div>
                <input
                  type="text"
                  value={form.config?.calendar_settings?.message_label || ''}
                  onChange={(e) => updateCalendarSetting('message_label', e.target.value)}
                  placeholder="メッセージ"
                  maxLength={30}
                  className={`${themeClasses.input} w-48 max-w-full text-sm`}
                />
              </div>
            )}



            <div className="flex items-center justify-between">
              <div className="flex items-center gap-1.5">
                <label className={`block text-sm font-medium ${themeClasses.text.secondary}`}>
                  「メールアドレス」フィールドを表示（Web 予約用）
                  {form.config?.form_type === 'web' && (
                    <span className="ml-2 text-xs text-green-600 dark:text-green-400">必須</span>
                  )}
                </label>
                <InfoTooltip
                  theme={theme}
                  text={form.config?.form_type === 'web'
                    ? 'Web 予約フォームでは予約確認メールが唯一の通知手段のため、メールアドレス欄は常に必須で表示されます。\n（このトグルは LINE 予約フォーム用です）'
                    : 'ON にすると予約フォームに「メールアドレス」と「確認用」の 2 欄を表示します。\nWeb 予約フォーム送信時に予約確認メールを自動送信します（LINE 予約には影響なし）。'}
                />
              </div>
              <button
                type="button"
                disabled={form.config?.form_type === 'web'}
                onClick={() => {
                  if (form.config?.form_type === 'web') return;
                  const current = form.config?.calendar_settings?.show_customer_email === true;
                  const newValue = !current;
                  onUpdate({
                    ...form,
                    config: {
                      ...form.config,
                      calendar_settings: {
                        ...form.config?.calendar_settings,
                        show_customer_email: newValue
                      }
                    }
                  });
                }}
                className={`relative inline-flex h-6 w-11 items-center rounded-full transition-colors shrink-0 ${
                  form.config?.calendar_settings?.show_customer_email === true || form.config?.form_type === 'web'
                    ? themeClasses.toggle.enabled
                    : themeClasses.toggle.disabled
                } ${form.config?.form_type === 'web' ? 'opacity-70 cursor-not-allowed' : ''}`}
              >
                <span
                  className={`inline-block h-4 w-4 transform rounded-full bg-white transition-transform ${
                    form.config?.calendar_settings?.show_customer_email === true || form.config?.form_type === 'web' ? 'translate-x-6' : 'translate-x-1'
                  }`}
                />
              </button>
            </div>

            <div>
              <div className="flex items-center gap-1.5 mb-2">
                <label className={`block text-sm font-medium ${themeClasses.text.secondary}`}>
                  店舗側通知メール（Web 予約用）
                </label>
                <InfoTooltip
                  theme={theme}
                  text={'Web 予約が入った際の店舗側通知メールの送信先。\n「メールアドレスを追加」で、送り先を増やせます（合わせて 10 件まで）。\n空のときは店舗オーナーのメールアドレス（基本情報）に送信されます。\nLINE 予約フォームでは、下の「LINE予約フォームでも店舗通知メールを送る」を ON にしたときに使います。'}
                />
              </div>
              <input
                type="email"
                placeholder="未設定時は店舗オーナーのメール宛"
                value={form.config?.calendar_settings?.notification_email || ''}
                onChange={(e) => {
                  onUpdate({
                    ...form,
                    config: {
                      ...form.config,
                      calendar_settings: {
                        ...form.config?.calendar_settings,
                        notification_email: e.target.value
                      }
                    }
                  });
                }}
                className={themeClasses.input}
              />
              {/* 追加の送り先（2 つ目から。1 つ目と合わせて STORE_NOTIFICATION_EMAILS_MAX 件まで） */}
              {(() => {
                const extras = Array.isArray(form.config?.calendar_settings?.notification_emails) ? form.config.calendar_settings.notification_emails : [];
                const setExtras = (next: string[]) => {
                  const calendar = { ...form.config?.calendar_settings } as Form['config']['calendar_settings'];
                  if (next.length > 0) calendar.notification_emails = next;
                  else delete calendar.notification_emails;
                  onUpdate({ ...form, config: { ...form.config, calendar_settings: calendar } });
                };
                const canAdd = extras.length < STORE_NOTIFICATION_EMAILS_MAX - 1;
                return (
                  <div data-slot="notification-emails-extra">
                    {extras.map((email, i) => {
                      const invalid = email.trim() !== '' && !isNotificationEmailFormat(email);
                      return (
                        <div key={i} className="mt-2">
                          <div className="flex items-center gap-2">
                            <input
                              type="email"
                              placeholder={`追加のメールアドレス（${i + 2} つ目）`}
                              aria-label={`店舗側通知メール ${i + 2} つ目`}
                              value={email}
                              onChange={(e) => setExtras(extras.map((v, j) => (j === i ? e.target.value : v)))}
                              className={themeClasses.input}
                              data-slot="notification-email-extra-input"
                            />
                            <button
                              type="button"
                              onClick={() => setExtras(extras.filter((_, j) => j !== i))}
                              className={`shrink-0 text-xs underline ${themeClasses.text.secondary}`}
                              data-slot="notification-email-extra-remove"
                            >
                              削除
                            </button>
                          </div>
                          {invalid && <p className="mt-1 text-xs text-red-500">メールアドレスの形を確認してください</p>}
                        </div>
                      );
                    })}
                    <div className="mt-2 flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        disabled={!canAdd}
                        onClick={() => setExtras([...extras, ''])}
                        className={`rounded-md border px-3 py-1.5 text-xs font-medium disabled:opacity-50 ${themeClasses.text.secondary}`}
                        data-slot="notification-email-add"
                      >
                        ＋ メールアドレスを追加
                      </button>
                      <span className={`text-xs ${themeClasses.text.secondary}`}>
                        {canAdd ? `合わせて ${STORE_NOTIFICATION_EMAILS_MAX} 件まで。入れたアドレスすべてに同じ通知メールが届きます。` : `送り先は ${STORE_NOTIFICATION_EMAILS_MAX} 件までです。`}
                      </span>
                    </div>
                  </div>
                );
              })()}
              {/* LINE 予約フォームでも店舗通知メールを送る（LINE タイプのフォームだけ。Web 予約フォームは常に送る） */}
              {form.config?.form_type !== 'web' && (
                <div className="flex items-center justify-between mt-3" data-slot="notify-store-email-on-line">
                  <div className="flex items-center gap-1.5">
                    <label className={`block text-sm font-medium ${themeClasses.text.secondary}`}>
                      LINE予約フォームでも店舗通知メールを送る
                    </label>
                    <InfoTooltip
                      theme={theme}
                      text={'ON にすると、お客様が LINE 予約フォームから予約したときも、上のメールアドレス（空のときは店舗オーナーのメールアドレス）に予約通知メールを送ります。\n「メールアドレス」フィールドを表示していて、お客様の入力があるときは、お客様にも予約確認メールを送ります。\nスタッフが店舗側手動予約フォームから登録した予約では送りません。\n保存するだけで反映されます（デプロイは不要）。'}
                    />
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={form.config?.calendar_settings?.notify_store_email_on_line === true}
                    aria-label="LINE予約フォームでも店舗通知メールを送る"
                    onClick={() => {
                      const current = form.config?.calendar_settings?.notify_store_email_on_line === true;
                      onUpdate({
                        ...form,
                        config: {
                          ...form.config,
                          calendar_settings: {
                            ...form.config?.calendar_settings,
                            notify_store_email_on_line: !current
                          }
                        }
                      });
                    }}
                    className={`relative inline-flex h-6 w-11 items-center rounded-full transition-colors shrink-0 ${
                      form.config?.calendar_settings?.notify_store_email_on_line === true
                        ? themeClasses.toggle.enabled
                        : themeClasses.toggle.disabled
                    }`}
                  >
                    <span
                      className={`inline-block h-4 w-4 transform rounded-full bg-white transition-transform ${
                        form.config?.calendar_settings?.notify_store_email_on_line === true ? 'translate-x-6' : 'translate-x-1'
                      }`}
                    />
                  </button>
                </div>
              )}
            </div>

            {/* 店舗側手動予約フォームの設定は、フォームの一覧の「手動予約の設定」に移した（src/components/ManualFormSettingsDialog.tsx） */}
            <div className={`rounded-lg border p-4 ${theme === 'light' ? 'border-gray-200 bg-gray-50' : 'border-gray-700 bg-gray-900/40'}`} data-slot="manual-form-settings-note">
              <h4 className={`text-sm font-medium ${themeClasses.text.primary}`}>店舗側手動予約フォームの設定</h4>
              <p className={`text-xs ${themeClasses.text.tertiary} mt-0.5`}>
                スタッフが使う「店舗側手動予約フォーム」の設定（お名前・電話番号の表示、同時予約数の上限、選べる日時など）は、フォームの一覧の「手動予約の設定」（店舗管理者ページでは「店舗側手動予約フォーム」の右の「設定」）から行います。
              </p>
            </div>

            <div className={`${themeClasses.highlight} rounded-lg p-4`}>
              <h4 className={`text-sm font-medium mb-2 ${theme === 'light' ? 'text-[rgb(244,144,49)]' : 'text-cyan-300'}`}>現在の設定:</h4>
              <p className={`text-sm ${theme === 'light' ? 'text-[rgb(220,125,35)]' : 'text-cyan-200'}`}>
                • 予約受付開始: {minAdvanceDays === 0 ? '当日から' : `${minAdvanceDays}日後から`}
              </p>
              <p className={`text-sm ${theme === 'light' ? 'text-[rgb(220,125,35)]' : 'text-cyan-200'}`}>
                • 事前予約: {advanceBookingDays}日先まで
              </p>
              <p className={`text-sm ${theme === 'light' ? 'text-[rgb(220,125,35)]' : 'text-cyan-200'}`}>
                • 営業時間超過: {form.config?.calendar_settings?.allow_exceed_business_hours ? '許可' : '不可'}
              </p>
              <p className={`text-sm ${theme === 'light' ? 'text-[rgb(220,125,35)]' : 'text-cyan-200'}`}>
                • 同時刻の予約不可閾値: {maxConcurrentEvents}件
              </p>
              <p className={`text-sm ${theme === 'light' ? 'text-[rgb(220,125,35)]' : 'text-cyan-200'}`}>
                • 同一ユーザー同時予約上限: {maxConcurrentReservationsPerUser === 0 ? '制限なし' : `${maxConcurrentReservationsPerUser}件まで`}
              </p>
              <p className={`text-sm ${theme === 'light' ? 'text-[rgb(220,125,35)]' : 'text-cyan-200'}`}>
                • 希望日時エリア: {form.config?.calendar_settings?.hide_datetime_until_menu_selected !== false ? 'メニュー選択後に表示' : '常に表示'}
              </p>
              <p className={`text-sm ${theme === 'light' ? 'text-[rgb(220,125,35)]' : 'text-cyan-200'}`}>
                • お名前フィールド: {form.config?.calendar_settings?.show_customer_name !== false
                  ? `表示（見出し「${(form.config?.calendar_settings?.customer_name_label || '').trim() || 'お名前'}」・${form.config?.calendar_settings?.require_customer_name !== false ? '必須' : '任意'}）`
                  : '非表示'}
              </p>
              <p className={`text-sm ${theme === 'light' ? 'text-[rgb(220,125,35)]' : 'text-cyan-200'}`}>
                • 電話番号フィールド: {form.config?.calendar_settings?.show_customer_phone !== false
                  ? `表示（${form.config?.calendar_settings?.require_customer_phone !== false ? '必須' : '任意'}）`
                  : '非表示'}
              </p>
              <p className={`text-sm ${theme === 'light' ? 'text-[rgb(220,125,35)]' : 'text-cyan-200'}`}>
                • メッセージフィールド: {form.config?.calendar_settings?.show_message_field !== false
                  ? `表示（見出し「${(form.config?.calendar_settings?.message_label || '').trim() || 'メッセージ'}（任意）」）`
                  : '非表示'}
              </p>
              <p className={`text-sm ${theme === 'light' ? 'text-[rgb(220,125,35)]' : 'text-cyan-200'}`}>
                • メールアドレスフィールド: {(form.config?.calendar_settings?.show_customer_email === true || form.config?.form_type === 'web') ? `表示（送信時に確認メール自動送信）${form.config?.form_type === 'web' ? '・Web予約は必須' : ''}` : '非表示'}
              </p>
              {resolveStoreNotificationEmails(form.config?.calendar_settings, '').length > 0 && (
                <p className={`text-sm ${theme === 'light' ? 'text-[rgb(220,125,35)]' : 'text-cyan-200'}`}>
                  • 店舗側通知メール: {resolveStoreNotificationEmails(form.config?.calendar_settings, '').join(' / ')}
                </p>
              )}
              {form.config?.form_type !== 'web' && (
                <p className={`text-sm ${theme === 'light' ? 'text-[rgb(220,125,35)]' : 'text-cyan-200'}`}>
                  • LINE予約での店舗通知メール: {form.config?.calendar_settings?.notify_store_email_on_line === true ? '送る' : '送らない'}
                </p>
              )}
            </div>
          </div>
        )}
      </div>

      {/* キャンセルルール設定 */}
      <div className={themeClasses.card} data-slot="cancel-rules">
        <button
          onClick={() => toggleSection('cancelRules')}
          className={`w-full flex items-center justify-between p-4 text-left transition-colors ${
            theme === 'light' ? 'hover:bg-gray-100' : 'hover:bg-gray-700'
          }`}
        >
          <div className="flex items-center space-x-2">
            <svg className={`w-5 h-5 ${themeClasses.text.primary}`} fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 8v4l3 3m6-3a9 9 0 11-18 0 9 9 0 0118 0z" />
            </svg>
            <h3 className={`text-lg font-medium ${themeClasses.text.primary}`}>キャンセルルール設定</h3>
          </div>
          <svg
            className={`w-5 h-5 ${themeClasses.text.secondary} transform transition-transform ${expandedSections.cancelRules ? 'rotate-180' : ''}`}
            fill="none"
            stroke="currentColor"
            viewBox="0 0 24 24"
          >
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" />
          </svg>
        </button>
        {expandedSections.cancelRules && (
          <div className={`p-4 border-t ${themeClasses.divider} space-y-5`}>
            <p className={`text-xs ${themeClasses.text.secondary}`}>
              お客様が公式 LINE の「予約をキャンセル」「予約を変更」で行うキャンセル・変更のルールです。店舗管理画面からのキャンセルには制限はかかりません。
            </p>

            {/* キャンセル期限 */}
            <div>
              <div className="flex items-center gap-1.5 mb-2">
                <label className={`block text-sm font-medium ${themeClasses.text.secondary}`}>キャンセル期限</label>
                <InfoTooltip
                  theme={theme}
                  text={'予約日時の何時間前までお客様自身でキャンセルできるかを設定します。\n期限を過ぎた予約は LINE の一覧でキャンセルボタンが出ず、「店舗へご連絡ください」と案内します（店舗の電話番号が登録されていれば番号も表示）。'}
                />
              </div>
              <select
                value={cancelRules.deadline_hours}
                onChange={(e) => handleCancelRulesChange({ deadline_hours: parseInt(e.target.value, 10) || 0 })}
                className={themeClasses.input}
              >
                {CANCEL_DEADLINE_OPTIONS.map((o) => (
                  <option key={o.value} value={o.value}>{o.label}</option>
                ))}
              </select>
              <p className={`text-xs ${themeClasses.text.tertiary} mt-1`}>
                {cancelRules.deadline_hours > 0
                  ? `例: 予約が 9/20（土）14:00 の場合、${cancelRules.deadline_hours} 時間前の ${(() => {
                      const d = new Date(Date.UTC(2026, 8, 20, 14 - 9, 0) - cancelRules.deadline_hours * 3600000);
                      const jst = new Date(d.getTime() + 9 * 3600000);
                      const dow = ['日', '月', '火', '水', '木', '金', '土'][jst.getUTCDay()];
                      return `${jst.getUTCMonth() + 1}/${jst.getUTCDate()}（${dow}）${String(jst.getUTCHours()).padStart(2, '0')}:${String(jst.getUTCMinutes()).padStart(2, '0')}`;
                    })()} まで LINE からキャンセルできます`
                  : 'お客様はいつでも LINE からキャンセルできます'}
              </p>
            </div>

            {/* LINE からの予約変更 */}
            <div className="space-y-1">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-1.5">
                  <label className={`block text-sm font-medium ${themeClasses.text.secondary}`}>LINE からの予約変更を受け付ける</label>
                  <InfoTooltip
                    theme={theme}
                    text={'ONにすると、お客様が公式 LINE で「予約を変更」と送ったときに、日時・時間・メニューを自分で変更できます。\n・変更できる期限は、上のキャンセル期限と同じです。\n・変更先に選べる日付は、今日から「事前予約可能日数」までです。\n・空いている時間だけ選べます（予約フォームのカレンダーと同じ 〇 ✕）。\n・「メニューを変更」は予約フォームが開き、選び直して送信すると元の予約と置き換わります。\nOFF にすると「店舗へご連絡ください」と案内します。宿泊の予約は対象外です。'}
                  />
                </div>
                <button
                  type="button"
                  data-testid="cancel-rules-allow-change"
                  onClick={() => handleCancelRulesChange({ allow_change: !cancelRules.allow_change })}
                  className={`relative inline-flex h-6 w-11 items-center rounded-full transition-colors ${
                    cancelRules.allow_change ? themeClasses.toggle.enabled : themeClasses.toggle.disabled
                  }`}
                >
                  <span className={`inline-block h-4 w-4 transform rounded-full bg-white transition-transform ${
                    cancelRules.allow_change ? 'translate-x-6' : 'translate-x-1'
                  }`} />
                </button>
              </div>
              <p className={`text-xs ${themeClasses.text.tertiary}`}>
                {cancelRules.allow_change
                  ? `お客様は公式 LINE で「予約を変更」と送ると、${cancelRules.deadline_hours > 0 ? `予約の ${cancelRules.deadline_hours} 時間前まで` : '予約の時刻まで'}日時・メニューを変更できます。リッチメニューに「予約を変更」と送るボタンを置くと便利です。`
                  : 'お客様は LINE から予約を変更できません（「店舗へご連絡ください」と案内します）。'}
              </p>
            </div>

            {/* キャンセル規定の表示 */}
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-1.5">
                  <label className={`block text-sm font-medium ${themeClasses.text.secondary}`}>キャンセル規定をフォームに表示</label>
                  <InfoTooltip
                    theme={theme}
                    text={'ONにすると、予約フォームの「予約する」ボタンの上に「キャンセルについて」として下の文言を表示します。\nキャンセル期限を設定していれば「LINE からのキャンセルは○時間前まで」も自動で添えます。'}
                  />
                </div>
                <button
                  type="button"
                  onClick={() => handleCancelRulesChange({ show_policy_on_form: !cancelRules.show_policy_on_form })}
                  className={`relative inline-flex h-6 w-11 items-center rounded-full transition-colors ${
                    cancelRules.show_policy_on_form ? themeClasses.toggle.enabled : themeClasses.toggle.disabled
                  }`}
                >
                  <span className={`inline-block h-4 w-4 transform rounded-full bg-white transition-transform ${
                    cancelRules.show_policy_on_form ? 'translate-x-6' : 'translate-x-1'
                  }`} />
                </button>
              </div>
              <textarea
                value={cancelRules.policy_text}
                onChange={(e) => handleCancelRulesChange({ policy_text: e.target.value })}
                rows={3}
                placeholder={'例: 当日のキャンセルはキャンセル料（施術料金の 50%）を頂戴します。\nご予定が変わった場合はお早めにご連絡ください。'}
                className={`w-full ${themeClasses.textarea} text-sm rounded-md px-3 py-2`}
              />
              <p className={`text-xs ${themeClasses.text.tertiary}`}>
                キャンセル料の有無や連絡方法など、お客様に予約前に知っておいてほしいことを書いてください（改行できます）。
                空のままでも、下の「キャンセル料の段階」があればそこから自動で作った文をフォームに表示します。
              </p>
            </div>

            {/* 段階式キャンセル料（○日前まで ○%。LINE キャンセル時に金額を提示して確認 / 店舗へ誘導） */}
            <CancelFeeTiersEditor rules={cancelRules} onChange={handleCancelRulesChange} theme={theme} />

            {/* キャンセル時の店舗通知 */}
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-1.5">
                <label className={`block text-sm font-medium ${themeClasses.text.secondary}`}>お客様がキャンセル・変更したら店舗にメールで通知</label>
                <InfoTooltip
                  theme={theme}
                  text={'ONにすると、お客様が LINE の「予約をキャンセル」でキャンセルしたとき、店舗側通知メールの宛先（未設定ならオーナーのメール）へ「【予約キャンセル】」のメールを送ります。「予約を変更」で変更したときは「【予約変更】」のメールを送ります。\n空き枠にすぐ気づけるので、キャンセル待ちのお客様への連絡に役立ちます。'}
                />
              </div>
              <button
                type="button"
                onClick={() => handleCancelRulesChange({ notify_store_on_cancel: !cancelRules.notify_store_on_cancel })}
                className={`relative inline-flex h-6 w-11 items-center rounded-full transition-colors ${
                  cancelRules.notify_store_on_cancel ? themeClasses.toggle.enabled : themeClasses.toggle.disabled
                }`}
              >
                <span className={`inline-block h-4 w-4 transform rounded-full bg-white transition-transform ${
                  cancelRules.notify_store_on_cancel ? 'translate-x-6' : 'translate-x-1'
                }`} />
              </button>
            </div>
            {cancelRules.notify_store_on_cancel && (
              <p className={`text-xs ${themeClasses.text.tertiary}`}>
                通知先: {resolveStoreNotificationEmails(form.config?.calendar_settings, '').join(' / ') || '店舗オーナーのメールアドレス（店舗設定）'}
              </p>
            )}
          </div>
        )}
      </div>

      {/* 空き待ち（キャンセル待ち）設定 */}
      <WaitlistSettingsEditor form={form} onUpdate={onUpdate} theme={theme} />
      <TicketBookingSettingsEditor form={form} onUpdate={onUpdate} theme={theme} />

      {/* ご予約内容 */}
      <div className={themeClasses.card}>
        <button
          onClick={() => toggleSection('reservationSummary')}
          className={`w-full flex items-center justify-between p-4 text-left transition-colors ${
            theme === 'light' ? 'hover:bg-gray-100' : 'hover:bg-gray-700'
          }`}
        >
          <div className="flex items-center space-x-2">
            <svg className={`w-5 h-5 ${themeClasses.text.primary}`} fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5H7a2 2 0 00-2 2v12a2 2 0 002 2h10a2 2 0 002-2V7a2 2 0 00-2-2h-2M9 5a2 2 0 002 2h2a2 2 0 002-2M9 5a2 2 0 012-2h2a2 2 0 012 2m-6 9l2 2 4-4" />
            </svg>
            <h3 className={`text-lg font-medium ${themeClasses.text.primary}`}>ご予約内容</h3>
          </div>
          <svg
            className={`w-5 h-5 ${themeClasses.text.secondary} transform transition-transform ${expandedSections.reservationSummary ? 'rotate-180' : ''}`}
            fill="none"
            stroke="currentColor"
            viewBox="0 0 24 24"
          >
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" />
          </svg>
        </button>
        {expandedSections.reservationSummary && (
          <div className={`p-4 border-t ${themeClasses.divider} space-y-4`}>
            <p className={`text-xs ${themeClasses.text.secondary}`}>
              予約フォームの「ご予約内容」欄の表示に関する設定です。
            </p>

            <div className="flex items-center justify-between">
              <div className="flex items-center gap-1.5">
                <label className={`block text-sm font-medium ${themeClasses.text.secondary}`}>
                  合計金額を表示
                </label>
                <InfoTooltip
                  theme={theme}
                  text="ONにすると「ご予約内容」欄に選択メニュー・オプションの合計金額を表示します"
                />
              </div>
              <button
                type="button"
                onClick={() => {
                  const newValue = !(form.config?.reservation_summary?.show_total_price === true);
                  onUpdate({
                    ...form,
                    config: {
                      ...form.config,
                      reservation_summary: {
                        ...form.config?.reservation_summary,
                        show_total_price: newValue
                      }
                    }
                  });
                }}
                className={`relative inline-flex h-6 w-11 items-center rounded-full transition-colors shrink-0 ${
                  form.config?.reservation_summary?.show_total_price === true
                    ? themeClasses.toggle.enabled
                    : themeClasses.toggle.disabled
                }`}
              >
                <span
                  className={`inline-block h-4 w-4 transform rounded-full bg-white transition-transform ${
                    form.config?.reservation_summary?.show_total_price === true ? 'translate-x-6' : 'translate-x-1'
                  }`}
                />
              </button>
            </div>

            <div className="flex items-center justify-between">
              <div className="flex items-center gap-1.5">
                <label className={`block text-sm font-medium ${themeClasses.text.secondary}`}>
                  合計時間を表示
                </label>
                <InfoTooltip
                  theme={theme}
                  text="ONにすると「ご予約内容」欄に選択メニュー・オプションの合計所要時間を表示します"
                />
              </div>
              <button
                type="button"
                onClick={() => {
                  const newValue = !(form.config?.reservation_summary?.show_total_duration === true);
                  onUpdate({
                    ...form,
                    config: {
                      ...form.config,
                      reservation_summary: {
                        ...form.config?.reservation_summary,
                        show_total_duration: newValue
                      }
                    }
                  });
                }}
                className={`relative inline-flex h-6 w-11 items-center rounded-full transition-colors shrink-0 ${
                  form.config?.reservation_summary?.show_total_duration === true
                    ? themeClasses.toggle.enabled
                    : themeClasses.toggle.disabled
                }`}
              >
                <span
                  className={`inline-block h-4 w-4 transform rounded-full bg-white transition-transform ${
                    form.config?.reservation_summary?.show_total_duration === true ? 'translate-x-6' : 'translate-x-1'
                  }`}
                />
              </button>
            </div>

            {/* 同意事項 */}
            <div className={`pt-3 border-t ${themeClasses.divider} space-y-3`}>
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-1.5">
                  <label className={`block text-sm font-medium ${themeClasses.text.secondary}`}>
                    同意事項
                  </label>
                  <InfoTooltip
                    theme={theme}
                    text={'ONにすると、予約フォームのご予約内容の下に同意事項テキストと「同意する」ボタンを表示します。\n\n「必須項目にする」をONにすると、「同意する」ボタンをタップしないと予約を送信できなくなります。'}
                  />
                </div>
                <button
                  type="button"
                  onClick={() => {
                    const current = form.config?.reservation_summary?.agreement;
                    onUpdate({
                      ...form,
                      config: {
                        ...form.config,
                        reservation_summary: {
                          ...form.config?.reservation_summary,
                          agreement: {
                            enabled: !(current?.enabled === true),
                            text: typeof current?.text === 'string' ? current.text : '',
                            required: current?.required === true,
                            hide_button: current?.hide_button === true
                          }
                        }
                      }
                    });
                  }}
                  className={`relative inline-flex h-6 w-11 items-center rounded-full transition-colors shrink-0 ${
                    form.config?.reservation_summary?.agreement?.enabled === true
                      ? themeClasses.toggle.enabled
                      : themeClasses.toggle.disabled
                  }`}
                >
                  <span
                    className={`inline-block h-4 w-4 transform rounded-full bg-white transition-transform ${
                      form.config?.reservation_summary?.agreement?.enabled === true ? 'translate-x-6' : 'translate-x-1'
                    }`}
                  />
                </button>
              </div>

              {form.config?.reservation_summary?.agreement?.enabled === true && (
                <div className="space-y-3">
                  <div>
                    <label className={`block text-xs ${themeClasses.text.secondary} mb-1`}>同意事項テキスト</label>
                    <textarea
                      value={form.config?.reservation_summary?.agreement?.text || ''}
                      onChange={(e) => {
                        const current = form.config?.reservation_summary?.agreement;
                        onUpdate({
                          ...form,
                          config: {
                            ...form.config,
                            reservation_summary: {
                              ...form.config?.reservation_summary,
                              agreement: {
                                enabled: true,
                                text: e.target.value,
                                required: current?.required === true,
                                hide_button: current?.hide_button === true
                              }
                            }
                          }
                        });
                      }}
                      rows={4}
                      placeholder="例：キャンセルは前日までにご連絡ください。当日キャンセルはキャンセル料が発生する場合があります。"
                      className={`w-full ${themeClasses.input} text-sm`}
                    />
                  </div>
                  <label className="flex items-center space-x-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={form.config?.reservation_summary?.agreement?.required === true}
                      onChange={(e) => {
                        const current = form.config?.reservation_summary?.agreement;
                        onUpdate({
                          ...form,
                          config: {
                            ...form.config,
                            reservation_summary: {
                              ...form.config?.reservation_summary,
                              agreement: {
                                enabled: true,
                                text: typeof current?.text === 'string' ? current.text : '',
                                required: e.target.checked,
                                hide_button: current?.hide_button === true
                              }
                            }
                          }
                        });
                      }}
                      className={`h-4 w-4 text-blue-600 focus:ring-blue-500 rounded ${
                        theme === 'light'
                          ? 'bg-gray-100 border-gray-300'
                          : 'bg-gray-700 border-gray-600'
                      }`}
                    />
                    <span className={`text-sm ${themeClasses.text.secondary}`}>
                      必須項目にする（「同意する」をタップしないと予約送信できません）
                    </span>
                  </label>
                  <label className="flex items-center space-x-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={form.config?.reservation_summary?.agreement?.hide_button === true}
                      onChange={(e) => {
                        const current = form.config?.reservation_summary?.agreement;
                        onUpdate({
                          ...form,
                          config: {
                            ...form.config,
                            reservation_summary: {
                              ...form.config?.reservation_summary,
                              agreement: {
                                enabled: true,
                                text: typeof current?.text === 'string' ? current.text : '',
                                required: current?.required === true,
                                hide_button: e.target.checked
                              }
                            }
                          }
                        });
                      }}
                      className={`h-4 w-4 text-blue-600 focus:ring-blue-500 rounded ${
                        theme === 'light'
                          ? 'bg-gray-100 border-gray-300'
                          : 'bg-gray-700 border-gray-600'
                      }`}
                    />
                    <span className={`text-sm ${themeClasses.text.secondary}`}>
                      「同意する」ボタンを非表示にする（テキスト表示のみ）
                    </span>
                  </label>
                  {form.config?.reservation_summary?.agreement?.hide_button === true
                    && form.config?.reservation_summary?.agreement?.required === true && (
                    <p className={`text-xs ${theme === 'light' ? 'text-amber-600' : 'text-amber-400'}`}>
                      ※ ボタン非表示のため「必須項目にする」は動作しません（同意操作ができないため、送信ブロックは行われません）
                    </p>
                  )}
                </div>
              )}
            </div>

            <div className={`${themeClasses.highlight} rounded-lg p-4`}>
              <h4 className={`text-sm font-medium mb-2 ${theme === 'light' ? 'text-[rgb(244,144,49)]' : 'text-cyan-300'}`}>現在の設定:</h4>
              <p className={`text-sm ${theme === 'light' ? 'text-[rgb(220,125,35)]' : 'text-cyan-200'}`}>
                • 合計金額: {form.config?.reservation_summary?.show_total_price === true ? '表示' : '非表示'}
              </p>
              <p className={`text-sm ${theme === 'light' ? 'text-[rgb(220,125,35)]' : 'text-cyan-200'}`}>
                • 合計時間: {form.config?.reservation_summary?.show_total_duration === true ? '表示' : '非表示'}
              </p>
              <p className={`text-sm ${theme === 'light' ? 'text-[rgb(220,125,35)]' : 'text-cyan-200'}`}>
                • 同意事項: {form.config?.reservation_summary?.agreement?.enabled === true
                  ? (form.config?.reservation_summary?.agreement?.hide_button === true
                    ? '表示（テキストのみ・ボタンなし）'
                    : form.config?.reservation_summary?.agreement?.required === true ? '表示（同意必須）' : '表示（任意）')
                  : '非表示'}
              </p>
            </div>
          </div>
        )}
      </div>

      {/* 送信時の項目編集 */}
      <div className={themeClasses.card}>
        <div className="p-4">
          <div className="flex items-center space-x-2 mb-1">
            <svg className={`w-5 h-5 ${themeClasses.text.primary}`} fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M8 10h.01M12 10h.01M16 10h.01M9 16H5a2 2 0 01-2-2V6a2 2 0 012-2h14a2 2 0 012 2v8a2 2 0 01-2 2h-5l-5 5v-5z" />
            </svg>
            <h3 className={`text-lg font-medium ${themeClasses.text.primary}`}>送信時の項目編集</h3>
          </div>
          <p className={`text-xs ${themeClasses.text.secondary} mb-1`}>
            「予約する」タップ時に公式LINEのトークへ送信されるテキストの項目ごとの表示 / 非表示を設定します。
          </p>
          <p className={`text-xs ${theme === 'light' ? 'text-amber-600' : 'text-amber-400'} mb-3`}>
            ※ 送信テキストの見た目だけの設定です。非表示にしても予約データの保存・Googleカレンダー登録・メール通知の内容は変わりません。
          </p>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-2">
            {([
              { key: 'name', label: '《お名前》' },
              { key: 'phone', label: '《電話番号》' },
              { key: 'visit_count', label: '《ご来店回数》' },
              { key: 'staff', label: '《担当スタッフ》' },
              { key: 'nomination_fee', label: '《指名料》（指名料のあるスタッフを指名したとき）' },
              { key: 'menu', label: '《メニュー》' },
              { key: 'options', label: 'オプション（メニュー直下の「└」行）' },
              { key: 'total_price', label: '《合計金額》' },
              { key: 'total_duration', label: '《合計時間》' },
              { key: 'datetime', label: '【希望日時】（希望日/第一〜第三希望日）' },
              { key: 'message', label: '《メッセージ》' },
              { key: 'gender', label: '《性別》' },
              { key: 'coupon', label: '《クーポン》' },
              { key: 'custom_fields', label: 'カスタム項目（追加した項目すべて）' },
              { key: 'option_duration', label: 'オプション行の所要時間「(15分)」', defaultOn: false },
            ] as Array<{ key: keyof NonNullable<Form['config']['line_message_items']>; label: string; defaultOn?: boolean }>).map((item) => {
              // 通常の項目は未設定 = 表示。defaultOn: false の項目（所要時間）は明示的に ON のときだけ表示
              const visible = item.defaultOn === false
                ? form.config?.line_message_items?.[item.key] === true
                : form.config?.line_message_items?.[item.key] !== false;
              return (
                <div key={item.key} className="flex items-center justify-between gap-2">
                  <span className={`text-sm ${themeClasses.text.secondary}`}>{item.label}</span>
                  <label className="relative inline-flex items-center cursor-pointer shrink-0">
                    <input
                      type="checkbox"
                      checked={visible}
                      onChange={(e) => onUpdate({
                        ...form,
                        config: {
                          ...form.config,
                          line_message_items: {
                            ...form.config?.line_message_items,
                            [item.key]: e.target.checked
                          }
                        }
                      })}
                      className="sr-only"
                    />
                    <div className={`w-9 h-5 rounded-full transition-colors ${visible ? (theme === 'light' ? 'bg-[rgb(244,144,49)]' : 'bg-cyan-500') : (theme === 'light' ? 'bg-gray-300' : 'bg-gray-600')}`}>
                      <div className={`w-4 h-4 bg-white rounded-full shadow-md transform transition-transform ${visible ? 'translate-x-4' : 'translate-x-0'} mt-0.5 ml-0.5`}></div>
                    </div>
                  </label>
                </div>
              );
            })}
          </div>
          <div className={`mt-4 pt-3 border-t ${theme === 'light' ? 'border-gray-200' : 'border-gray-700'} flex items-center justify-between gap-3 flex-wrap`}>
            <div>
              <span className={`text-sm ${themeClasses.text.secondary}`}>《メニュー》のカテゴリー名見出し「-（カテゴリー名）-」</span>
              <p className={`text-xs ${themeClasses.text.secondary} opacity-80 mt-0.5`}>
                「自動」は 2 つ以上のカテゴリーからメニューを選んだ予約のときだけ表示します
              </p>
            </div>
            <select
              value={form.config?.line_message_items?.menu_category_display || 'auto'}
              onChange={(e) => onUpdate({
                ...form,
                config: {
                  ...form.config,
                  line_message_items: {
                    ...form.config?.line_message_items,
                    menu_category_display: e.target.value as 'auto' | 'show' | 'hide'
                  }
                }
              })}
              className={`text-sm border rounded-md px-2 py-1.5 shrink-0 ${theme === 'light' ? 'bg-white border-gray-300 text-gray-800' : 'bg-gray-700 border-gray-600 text-white'}`}
            >
              <option value="auto">自動</option>
              <option value="show">常に表示</option>
              <option value="hide">常に非表示</option>
            </select>
          </div>
        </div>
      </div>
    </div>
  );
};

export default BusinessRulesEditor;

/** 通知編集の 1 項目: 複数行 + 文字色ツールバー + LINE での表示イメージ */
function NotificationMessageField({
  label,
  value,
  placeholder,
  rows,
  onChange,
  themeClasses,
}: {
  label: string;
  value: string;
  placeholder: string;
  rows: number;
  onChange: (v: string) => void;
  themeClasses: { text: { secondary: string }; textarea: string };
}) {
  const ref = useRef<HTMLTextAreaElement | null>(null);
  return (
    <div className="space-y-1.5">
      <label className={`block text-xs ${themeClasses.text.secondary}`}>{label}</label>
      <textarea
        ref={ref}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        rows={rows}
        className={`w-full ${themeClasses.textarea} text-sm`}
      />
      <ColoredTextToolbar getTextarea={() => ref.current} value={value} onChange={onChange} />
      {value.trim() && (
        <div>
          <p className="text-[10px] text-muted-foreground mb-1">LINE での表示イメージ:</p>
          <div
            className="text-sm rounded border p-3 leading-relaxed text-center bg-white text-[#333]"
            dangerouslySetInnerHTML={{ __html: renderColoredTextHtml(value) }}
          />
        </div>
      )}
    </div>
  );
}
