/**
 * フォームデータの正規化ユーティリティ
 * 旧形式と新形式の互換性を保つ
 */

import { normalizeExtraNotificationEmails } from './store-notification-emails';
import { Form, SpecialBusinessDay } from '@/types/form';
import { normalizeManualFormSettings } from './manual-form-settings';
import { sanitizeFormCalendar } from './form-calendar';
import { sanitizeFormDesign } from './form-designs';
import { resolveCancelRules } from './cancel-rules';
import { normalizeStaffSchedule } from './staff-schedule';
import { sanitizeNominationFee } from './nomination-fee';
import { sanitizeConditionalAdvanceRules } from './advance-rules';
import { sanitizeFewLeftMark } from './slot-mark';
import { sanitizeWaitlistSettings } from './waitlist';
import { sanitizeTicketBooking } from './ticket-booking';
import { sanitizeStaySettings } from './stay-pricing';
import { sanitizeCategoryDurations } from './visit-duration';

/**
 * ✕にする時間帯の曜日指定を検証する。
 * 値: 時刻("HH:MM") → 曜日(0〜6)配列。不正キー・不正値・空配列のエントリは除去
 * （エントリ無し = 全曜日✕ という既存挙動に戻る）
 */
export function sanitizeBlockedTimeWeekdays(raw: unknown): { [time: string]: number[] } {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const out: { [time: string]: number[] } = {};
  for (const [time, days] of Object.entries(raw as Record<string, unknown>)) {
    if (!/^\d{1,2}:\d{2}$/.test(time) || !Array.isArray(days)) continue;
    const valid = [...new Set(days.filter((d): d is number => typeof d === 'number' && Number.isInteger(d) && d >= 0 && d <= 6))]
      .sort((a, b) => a - b);
    // 空 = 意味を持たないので除去。7曜日すべて = エントリ無しと同義だが保存値は尊重して保持
    if (valid.length > 0) out[time] = valid;
  }
  return out;
}

/** メニュー画像の表示方法。不正値・未設定は従来どおり「ボタンには出さない」 */
function sanitizeMenuImageDisplay(raw: unknown): 'thumbnail' | 'hidden' {
  return raw === 'thumbnail' ? 'thumbnail' : 'hidden';
}

/**
 * フォーム構造を正規化する関数
 * 旧「フラット形式」(top-level form_name 等) と新 config.* 形式を統一
 */
/** 追加で表示する分: 0〜59 の整数だけを残し、重複を除いて昇順にする */
// 臨時営業日の正規化: "YYYY-MM-DD" + "HH:MM" のみ保持、終了 > 開始、日付で重複排除（先勝ち）、昇順
export function sanitizeSpecialBusinessDays(v: unknown): SpecialBusinessDay[] {
  if (!Array.isArray(v)) return [];
  const normTime = (t: unknown): string | null => {
    if (typeof t !== 'string') return null;
    const m = /^(\d{1,2}):(\d{2})$/.exec(t.trim());
    if (!m) return null;
    const h = parseInt(m[1], 10);
    const mi = parseInt(m[2], 10);
    if (h > 23 || mi > 59) return null;
    return `${String(h).padStart(2, '0')}:${m[2]}`;
  };
  const seen = new Set<string>();
  const out: SpecialBusinessDay[] = [];
  for (const raw of v) {
    if (!raw || typeof raw !== 'object') continue;
    const r = raw as { date?: unknown; open?: unknown; close?: unknown };
    const date = typeof r.date === 'string' ? r.date.trim() : '';
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) continue;
    const open = normTime(r.open);
    const close = normTime(r.close);
    if (!open || !close || close <= open) continue;
    if (seen.has(date)) continue;
    seen.add(date);
    out.push({ date, open, close });
  }
  return out.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
}

export function sanitizeExtraMinutes(v: unknown): number[] {
  if (!Array.isArray(v)) return [];
  const out = new Set<number>();
  for (const x of v) {
    const n = typeof x === 'number' ? x : typeof x === 'string' ? Number(x) : NaN;
    if (Number.isInteger(n) && n >= 0 && n <= 59) out.add(n);
  }
  return [...out].sort((a, b) => a - b);
}

export function normalizeForm(form: Form | Record<string, unknown>): Form {
  const rawForm = form as Record<string, unknown>;
  
  // Supabase からの JSONB は string になることがあるのでパース
  let existingConfig: Form['config'] | undefined = rawForm.config as Form['config'] | undefined;
  if (typeof existingConfig === 'string') {
    try {
      existingConfig = JSON.parse(existingConfig) as Form['config'];
    } catch {
      existingConfig = undefined;
    }
  }
  
  // rawFormの型を定義
  const typedRawForm = rawForm as {
    id?: string;
    store_id?: string;
    status?: 'active' | 'inactive' | 'paused';
    draft_status?: 'none' | 'draft' | 'ready_to_publish';
    created_at?: string;
    updated_at?: string;
    last_published_at?: string | null;
    form_name?: string;
    store_name?: string;
    liff_id?: string;
    config?: Form['config'] | Record<string, unknown>;
    basic_info?: Record<string, unknown>;
    ui_settings?: Record<string, unknown>;
    menu_structure?: Record<string, unknown>;
    business_rules?: Record<string, unknown>;
    line_settings?: Record<string, unknown>;
  };
  
  // デフォルト config 構造
  const defaultConfig = {
    basic_info: {
      form_name: 'フォーム',
      store_name: '',
      liff_id: '',
      theme_color: '#3B82F6',
      logo_url: undefined,
      second_message: { enabled: false, text: '' },
      line_only: true,
      submit_button_label: '',
      complete_message: ''
    },
    visit_options: [],
    gender_selection: {
      enabled: false,
      required: false,
      options: [
        { value: 'male', label: '男性' },
        { value: 'female', label: '女性' }
      ]
    },
    visit_count_selection: {
      enabled: false,
      required: false,
      options: [
        { value: 'first', label: '初回' },
        { value: 'repeat', label: '2回目以降' }
      ]
    },
    coupon_selection: {
      enabled: false,
      coupon_name: '',
      options: [
        { value: 'use', label: '利用する' },
        { value: 'not_use', label: '利用しない' }
      ]
    },
    menu_structure: {
      structure_type: 'category_based' as const,
      categories: [],
      allow_cross_category_selection: false,
      display_options: {
        show_price: true,
        show_duration: true,
        show_description: true,
        show_treatment_info: false,
        hide_detail_popup: false,
        menu_image_display: 'hidden' as const
      }
    },
    calendar_settings: {
      business_hours: {
        monday: { open: '09:00', close: '18:00', closed: false },
        tuesday: { open: '09:00', close: '18:00', closed: false },
        wednesday: { open: '09:00', close: '18:00', closed: false },
        thursday: { open: '09:00', close: '18:00', closed: false },
        friday: { open: '09:00', close: '18:00', closed: false },
        saturday: { open: '09:00', close: '18:00', closed: false },
        sunday: { open: '09:00', close: '18:00', closed: true }
      },
      min_advance_days: 0,
      min_advance_hours: 0,
      advance_booking_days: 30,
      max_concurrent_events: 1,
      max_concurrent_reservations_per_user: 0,
      time_interval: 30,
      show_customer_name: true,
      customer_name_label: '',
      require_customer_name: true,
      show_customer_phone: true,
      require_customer_phone: true,
      show_message_field: true,
      message_label: '',
      show_customer_email: false,
      hide_datetime_until_menu_selected: true,
      notification_email: '',
      notify_store_email_on_line: false,
      holidays_as_closed: false,
      excluded_holiday_types: []
    },
    staff_selection: {
      enabled: false,
      required: false,
      allow_no_preference: true,
      staff: []
    },
    reservation_summary: {
      show_total_price: false,
      show_total_duration: false,
      agreement: {
        enabled: false,
        text: '',
        required: false,
        hide_button: false
      }
    },
    ui_settings: {
      theme_color: '#3B82F6',
      button_style: 'rounded' as const,
      show_repeat_booking: false,
      show_side_nav: true
    },
    validation_rules: {
      required_fields: ['name', 'phone'],
      phone_format: 'japanese' as const,
      name_max_length: 50
    }
  };

  // 新しい簡易形式を従来のconfig形式に変換
  const typedConfig = typedRawForm.config as Form['config'] | Record<string, unknown> | undefined;
  const typedBasicInfo = typedRawForm.basic_info as Record<string, unknown> | undefined;
  const typedUiSettings = typedRawForm.ui_settings as Record<string, unknown> | undefined;
  const typedMenuStructure = typedRawForm.menu_structure as Record<string, unknown> | undefined;
  const typedBusinessRules = typedRawForm.business_rules as Record<string, unknown> | undefined;
  const typedLineSettings = typedRawForm.line_settings as Record<string, unknown> | undefined;
  
  const normalizedForm: Form = {
    id: typedRawForm.id as string,
    store_id: typedRawForm.store_id as string,
    status: (typedRawForm.status || 'inactive') as 'active' | 'inactive' | 'paused',
    draft_status: (typedRawForm.draft_status || 'none') as 'none' | 'draft' | 'ready_to_publish',
    created_at: typedRawForm.created_at as string,
    updated_at: typedRawForm.updated_at as string,
    last_published_at: (typedRawForm.last_published_at ?? undefined) as string | undefined,
    config: {
      basic_info: {
        // 正本は config.basic_info.form_name。旧フラット形式の最上位 form_name は config に名前が無いときだけ使う
        form_name: (existingConfig?.basic_info?.form_name as string) || (typedConfig?.basic_info as Form['config']['basic_info'])?.form_name || (typedRawForm.form_name as string) || 'フォーム',
        store_name: (existingConfig?.basic_info?.store_name as string) || (typedConfig?.basic_info as Form['config']['basic_info'])?.store_name || (typedBasicInfo?.store_name as string) || '',
        liff_id: (existingConfig?.basic_info?.liff_id as string) || (typedConfig?.basic_info as Form['config']['basic_info'])?.liff_id || (typedBasicInfo?.liff_id as string) || (typedLineSettings?.liff_id as string) || '',
        theme_color: (existingConfig?.basic_info?.theme_color as string) || (typedConfig?.basic_info as Form['config']['basic_info'])?.theme_color || (typedBasicInfo?.theme_color as string) || '#3B82F6',
        logo_url: (existingConfig?.basic_info?.logo_url as string | undefined) || (typedConfig?.basic_info as Form['config']['basic_info'])?.logo_url || (typedBasicInfo?.logo_url as string | undefined),
        notice: (existingConfig?.basic_info?.notice as string | undefined) || (typedConfig?.basic_info as Form['config']['basic_info'])?.notice || (typedBasicInfo?.notice as string | undefined),
        notice_buttons: (() => {
          const raw = existingConfig?.basic_info?.notice_buttons
            ?? (typedConfig?.basic_info as Form['config']['basic_info'])?.notice_buttons;
          if (!Array.isArray(raw)) return [];
          return raw
            .filter((b) => b && typeof b.label === 'string' && typeof b.url === 'string')
            .map((b) => ({
              id: typeof b.id === 'string' && b.id ? b.id : `nb_${Math.random().toString(36).slice(2, 9)}`,
              label: b.label,
              url: b.url
            }));
        })(),
        second_message: (() => {
          const raw = existingConfig?.basic_info?.second_message
            ?? (typedConfig?.basic_info as Form['config']['basic_info'])?.second_message;
          const enabled = !!(raw && typeof raw === 'object' && (raw as { enabled?: unknown }).enabled === true);
          const rawText = (raw as { text?: unknown } | undefined)?.text;
          const text = typeof rawText === 'string' ? rawText : '';
          return { enabled, text };
        })(),
        // 未設定（既存フォーム）は true = LINE アプリ外からの予約を制限する。明示的に false のときだけ許可
        line_only: (() => {
          const raw = existingConfig?.basic_info?.line_only
            ?? (typedConfig?.basic_info as Form['config']['basic_info'])?.line_only;
          return raw !== false;
        })(),
        submit_button_label: (() => {
          const raw = existingConfig?.basic_info?.submit_button_label
            ?? (typedConfig?.basic_info as Form['config']['basic_info'])?.submit_button_label;
          return typeof raw === 'string' ? raw : '';
        })(),
        complete_message: (() => {
          const raw = existingConfig?.basic_info?.complete_message
            ?? (typedConfig?.basic_info as Form['config']['basic_info'])?.complete_message;
          return typeof raw === 'string' ? raw : '';
        })(),
        // 送信完了時のメッセージを出さない / 出さないときにフォームを閉じない（どちらも false のときだけキーを持つ）
        ...(() => {
          const bi = (existingConfig?.basic_info ?? typedConfig?.basic_info) as Form['config']['basic_info'] | undefined;
          return {
            ...(bi?.complete_message_enabled === false ? { complete_message_enabled: false } : {}),
            ...(bi?.close_after_submit === false ? { close_after_submit: false } : {}),
          };
        })(),
        // フォームのデザイン（標準のフォームはキーを持たない）
        ...(() => {
          const fd = sanitizeFormDesign(
            existingConfig?.basic_info?.form_design
              ?? (typedConfig?.basic_info as Form['config']['basic_info'])?.form_design
          );
          return fd ? { form_design: fd } : {};
        })(),
        // このフォームと連携するマイカレンダー（未設定のフォームはキーを持たない）
        ...(() => {
          const fc = sanitizeFormCalendar(
            existingConfig?.basic_info?.form_calendar
              ?? (typedConfig?.basic_info as Form['config']['basic_info'])?.form_calendar
          );
          return fc ? { form_calendar: fc } : {};
        })()
      },
      visit_options: (existingConfig?.visit_options || typedConfig?.visit_options || []) as Form['config']['visit_options'],
      gender_selection: {
        enabled: existingConfig?.gender_selection?.enabled ?? (typedConfig?.gender_selection as Form['config']['gender_selection'])?.enabled ?? ((typedConfig?.basic_info as Record<string, unknown>)?.show_gender_selection as boolean) ?? ((typedBasicInfo?.show_gender_selection as boolean) ?? false),
        required: existingConfig?.gender_selection?.required ?? false,
        options: (existingConfig?.gender_selection?.options || (typedConfig?.gender_selection as Form['config']['gender_selection'])?.options || [
          { value: 'male', label: '男性' },
          { value: 'female', label: '女性' }
        ]) as Form['config']['gender_selection']['options']
      },
      visit_count_selection: {
        enabled: existingConfig?.visit_count_selection?.enabled ?? (typedConfig?.visit_count_selection as Form['config']['visit_count_selection'])?.enabled ?? ((typedConfig?.ui_settings as Record<string, unknown>)?.show_visit_count as boolean) ?? ((typedUiSettings?.show_visit_count as boolean) ?? false),
        required: existingConfig?.visit_count_selection?.required ?? false,
        // 選択するまでカテゴリーとメニューを非表示（未設定 = true）
        hide_menu_until_selected: (() => {
          const v = existingConfig?.visit_count_selection?.hide_menu_until_selected
            ?? (typedConfig?.visit_count_selection as Form['config']['visit_count_selection'])?.hide_menu_until_selected;
          return v !== false;
        })(),
        // 見出し（空 / 未設定 = 「ご来店回数」。表示側で既定にする）
        label: (() => {
          const v = existingConfig?.visit_count_selection?.label ?? (typedConfig?.visit_count_selection as Form['config']['visit_count_selection'])?.label;
          return typeof v === 'string' ? v : '';
        })(),
        options: (() => {
          const raw = existingConfig?.visit_count_selection?.options
            || (typedConfig?.visit_count_selection as Form['config']['visit_count_selection'])?.options;
          const arr = Array.isArray(raw) ? raw : [];
          const cleaned = arr
            .filter((op) => op && typeof op.value === 'string' && op.value && typeof op.label === 'string')
            .map((op) => ({
              value: op.value,
              label: op.label,
              duration: typeof op.duration === 'number' && Number.isFinite(op.duration) && op.duration > 0
                ? Math.floor(op.duration)
                : undefined,
              ...(sanitizeCategoryDurations(op.category_durations) ? { category_durations: sanitizeCategoryDurations(op.category_durations) } : {}),
              hidden_menu_ids: Array.isArray(op.hidden_menu_ids)
                ? op.hidden_menu_ids.filter((x): x is string => typeof x === 'string')
                : [],
              hidden_option_ids: Array.isArray(op.hidden_option_ids)
                ? op.hidden_option_ids.filter((x): x is string => typeof x === 'string')
                : [],
              hidden_custom_field_ids: Array.isArray(op.hidden_custom_field_ids)
                ? op.hidden_custom_field_ids.filter((x): x is string => typeof x === 'string')
                : []
            }));
          return cleaned.length > 0 ? cleaned : [
            { value: 'first', label: '初回', hidden_menu_ids: [], hidden_option_ids: [], hidden_custom_field_ids: [] },
            { value: 'repeat', label: '2回目以降', hidden_menu_ids: [], hidden_option_ids: [], hidden_custom_field_ids: [] }
          ];
        })() as Form['config']['visit_count_selection']['options']
      },
      coupon_selection: {
        enabled: existingConfig?.coupon_selection?.enabled ?? (typedConfig?.coupon_selection as Form['config']['coupon_selection'])?.enabled ?? ((typedConfig?.ui_settings as Record<string, unknown>)?.show_coupon_selection as boolean) ?? ((typedUiSettings?.show_coupon_selection as boolean) ?? false),
        coupon_name: (existingConfig?.coupon_selection?.coupon_name as string) || ((typedConfig?.coupon_selection as Form['config']['coupon_selection'])?.coupon_name as string) || '',
        options: (existingConfig?.coupon_selection?.options || (typedConfig?.coupon_selection as Form['config']['coupon_selection'])?.options || [
          { value: 'use', label: '利用する' },
          { value: 'not_use', label: '利用しない' }
        ]) as Form['config']['coupon_selection']['options']
      },
      menu_structure: {
        structure_type: (existingConfig?.menu_structure?.structure_type || (typedConfig?.menu_structure as Form['config']['menu_structure'])?.structure_type || 'category_based') as Form['config']['menu_structure']['structure_type'],
        categories: (existingConfig?.menu_structure?.categories || (typedConfig?.menu_structure as Form['config']['menu_structure'])?.categories || typedMenuStructure?.categories || []) as Form['config']['menu_structure']['categories'],
        allow_cross_category_selection: existingConfig?.menu_structure?.allow_cross_category_selection ?? (typedConfig?.menu_structure as Form['config']['menu_structure'])?.allow_cross_category_selection ?? (typedMenuStructure?.allow_cross_category_selection as boolean) ?? false,
        // 複数選択の上限（1 以上の整数。未設定 / 不正は 3）
        max_cross_category_selections: (() => {
          const v = existingConfig?.menu_structure?.max_cross_category_selections
            ?? (typedConfig?.menu_structure as Form['config']['menu_structure'])?.max_cross_category_selections;
          return typeof v === 'number' && Number.isFinite(v) && v >= 1 ? Math.floor(v) : 3;
        })(),
        display_options: {
          show_price: existingConfig?.menu_structure?.display_options?.show_price ?? true,
          show_duration: existingConfig?.menu_structure?.display_options?.show_duration ?? true,
          show_description: existingConfig?.menu_structure?.display_options?.show_description ?? true,
          show_treatment_info: existingConfig?.menu_structure?.display_options?.show_treatment_info ?? false,
          hide_detail_popup: existingConfig?.menu_structure?.display_options?.hide_detail_popup === true,
          menu_image_display: sanitizeMenuImageDisplay(existingConfig?.menu_structure?.display_options?.menu_image_display),
          menu_heading: typeof existingConfig?.menu_structure?.display_options?.menu_heading === 'string' ? existingConfig.menu_structure.display_options.menu_heading : undefined,
          options_heading: typeof existingConfig?.menu_structure?.display_options?.options_heading === 'string' ? existingConfig.menu_structure.display_options.options_heading : undefined,
          // 見出しの下のテキスト / 画像（文字列以外は捨てる。並び順は image_text 以外を既定扱い）
          menu_heading_text: typeof existingConfig?.menu_structure?.display_options?.menu_heading_text === 'string' ? existingConfig.menu_structure.display_options.menu_heading_text : undefined,
          menu_heading_image: typeof existingConfig?.menu_structure?.display_options?.menu_heading_image === 'string' ? existingConfig.menu_structure.display_options.menu_heading_image : undefined,
          menu_heading_order: existingConfig?.menu_structure?.display_options?.menu_heading_order === 'image_text' ? 'image_text' : undefined,
          options_heading_text: typeof existingConfig?.menu_structure?.display_options?.options_heading_text === 'string' ? existingConfig.menu_structure.display_options.options_heading_text : undefined,
          options_heading_image: typeof existingConfig?.menu_structure?.display_options?.options_heading_image === 'string' ? existingConfig.menu_structure.display_options.options_heading_image : undefined,
          options_heading_order: existingConfig?.menu_structure?.display_options?.options_heading_order === 'image_text' ? 'image_text' : undefined,
        }
      },
      custom_fields: (existingConfig?.custom_fields ?? (typedConfig as Form['config'])?.custom_fields ?? []) as Form['config']['custom_fields'],
      calendar_settings: {
        business_hours: (existingConfig?.calendar_settings?.business_hours || (typedConfig?.calendar_settings as Form['config']['calendar_settings'])?.business_hours || typedBusinessRules?.business_hours || defaultConfig.calendar_settings.business_hours) as Form['config']['calendar_settings']['business_hours'],
        min_advance_days: (() => {
          const v = existingConfig?.calendar_settings?.min_advance_days
            ?? (typedConfig?.calendar_settings as Form['config']['calendar_settings'])?.min_advance_days;
          const n = typeof v === 'number' && Number.isFinite(v) ? Math.floor(v) : 0;
          return n >= 0 ? n : 0;
        })(),
        min_advance_hours: (() => {
          const v = existingConfig?.calendar_settings?.min_advance_hours
            ?? (typedConfig?.calendar_settings as Form['config']['calendar_settings'])?.min_advance_hours;
          const n = typeof v === 'number' && Number.isFinite(v) ? Math.floor(v) : 0;
          return n >= 0 && n <= 168 ? n : 0;
        })(),
        conditional_advance_rules: sanitizeConditionalAdvanceRules(
          existingConfig?.calendar_settings?.conditional_advance_rules
            ?? (typedConfig?.calendar_settings as Form['config']['calendar_settings'])?.conditional_advance_rules
        ),
        advance_booking_days: (existingConfig?.calendar_settings?.advance_booking_days || (typedConfig?.calendar_settings as Form['config']['calendar_settings'])?.advance_booking_days || (typedBusinessRules?.advance_booking_days as number) || 30) as number,
        google_calendar_url: (existingConfig?.calendar_settings?.google_calendar_url || (typedConfig?.calendar_settings as Form['config']['calendar_settings'])?.google_calendar_url) as string | undefined,
        // 日時選択モードのデフォルト値設定
        booking_mode: (existingConfig?.calendar_settings?.booking_mode || (typedConfig?.calendar_settings as Form['config']['calendar_settings'])?.booking_mode || 'calendar') as Form['config']['calendar_settings']['booking_mode'],
        event_color_id: (() => {
          const v = existingConfig?.calendar_settings?.event_color_id
            ?? (typedConfig?.calendar_settings as Form['config']['calendar_settings'])?.event_color_id;
          // Google Calendar API の colorId は '1'〜'11' のみ有効。それ以外は既定色（空文字）
          return typeof v === 'string' && /^([1-9]|1[01])$/.test(v) ? v : '';
        })(),
        multiple_dates_settings: (() => {
          const existing = existingConfig?.calendar_settings?.multiple_dates_settings || (typedConfig?.calendar_settings as Form['config']['calendar_settings'])?.multiple_dates_settings;
          const base = existing || {
            time_interval: 30,
            date_range_days: 30,
            exclude_weekdays: [0], // 日曜日
            start_time: '09:00',
            end_time: '18:00'
          };
          // weekday_hours が未設定の場合、デフォルト値を補完
          if (!base.weekday_hours) {
            base.weekday_hours = {
              '0': { open: '09:00', close: '18:00', closed: true },   // 日曜
              '1': { open: '09:00', close: '18:00', closed: false },  // 月曜
              '2': { open: '09:00', close: '18:00', closed: false },  // 火曜
              '3': { open: '09:00', close: '18:00', closed: false },  // 水曜
              '4': { open: '09:00', close: '18:00', closed: false },  // 木曜
              '5': { open: '09:00', close: '18:00', closed: false },  // 金曜
              '6': { open: '09:00', close: '18:00', closed: false },  // 土曜
            };
          }
          // 追加で表示する分（不正値は除去）
          (base as { extra_minutes?: unknown }).extra_minutes = sanitizeExtraMinutes((base as { extra_minutes?: unknown }).extra_minutes);
          // 必須選択（未設定 = 全て必須、第一希望は常に必須）
          {
            const rcRaw = (base as { required_choices?: unknown }).required_choices;
            const rc = Array.isArray(rcRaw)
              ? rcRaw.filter((n): n is number => n === 1 || n === 2 || n === 3)
              : [1, 2, 3];
            if (!rc.includes(1)) rc.unshift(1);
            base.required_choices = [...new Set(rc)].sort();
          }
          // ✕にする時間帯の曜日指定（不正エントリは除去 = 全曜日✕の既存挙動に戻る）
          {
            const btwRaw = (base as { blocked_time_weekdays?: unknown }).blocked_time_weekdays;
            (base as Record<string, unknown>).blocked_time_weekdays = sanitizeBlockedTimeWeekdays(btwRaw);
          }
          // 祝日の受付時間（未設定 = OFF、曜日の設定に従う）
          {
            const hh = (base as { holiday_hours?: { enabled?: unknown; open?: unknown; close?: unknown; custom?: unknown; custom_slots?: unknown; extra_slots?: unknown } }).holiday_hours;
            (base as Record<string, unknown>).holiday_hours = {
              enabled: hh?.enabled === true,
              open: typeof hh?.open === 'string' && hh.open ? hh.open : '09:00',
              close: typeof hh?.close === 'string' && hh.close ? hh.close : '18:00',
              custom: hh?.custom === true,
              custom_slots: Array.isArray(hh?.custom_slots)
                ? hh.custom_slots.filter((x): x is string => typeof x === 'string')
                : [],
              extra_slots: Array.isArray(hh?.extra_slots)
                ? hh.extra_slots.filter((x): x is { label: string; after: string } => !!x && typeof x === 'object' && typeof (x as { label?: unknown }).label === 'string' && typeof (x as { after?: unknown }).after === 'string')
                : []
            };
          }
          // 臨時営業日（未設定 = なし）
          (base as Record<string, unknown>).special_business_days = sanitizeSpecialBusinessDays((base as { special_business_days?: unknown }).special_business_days);
          // 表示する希望日時（未設定 = 全て表示。最低1つは表示）
          {
            const vcRaw = (base as { visible_choices?: unknown }).visible_choices;
            const vc = Array.isArray(vcRaw)
              ? vcRaw.filter((n): n is number => n === 1 || n === 2 || n === 3)
              : [1, 2, 3];
            base.visible_choices = vc.length > 0 ? [...new Set(vc)].sort() : [1, 2, 3];
          }
          // デフォルトで✕にする時間帯（"HH:MM" のみ保持）
          {
            const btRaw = (base as { blocked_times?: unknown }).blocked_times;
            base.blocked_times = Array.isArray(btRaw)
              ? btRaw.filter((x): x is string => typeof x === 'string' && /^\d{1,2}:\d{2}$/.test(x))
              : [];
          }
          return base;
        })() as Form['config']['calendar_settings']['multiple_dates_settings'],
        allow_exceed_business_hours: existingConfig?.calendar_settings?.allow_exceed_business_hours ?? (typedConfig?.calendar_settings as Form['config']['calendar_settings'])?.allow_exceed_business_hours ?? false,
        max_concurrent_events: (() => {
          const v = existingConfig?.calendar_settings?.max_concurrent_events
            ?? (typedConfig?.calendar_settings as Form['config']['calendar_settings'])?.max_concurrent_events;
          const n = typeof v === 'number' && Number.isFinite(v) ? Math.floor(v) : 1;
          return n >= 1 ? n : 1;
        })(),
        // 予約が一定数で△で表示する（未設定ならキーを持たない。件数は「同時刻に埋まるイベント数 − 1」まで）
        ...(() => {
          const raw = existingConfig?.calendar_settings?.few_left_mark
            ?? (typedConfig?.calendar_settings as Form['config']['calendar_settings'])?.few_left_mark;
          const v = existingConfig?.calendar_settings?.max_concurrent_events
            ?? (typedConfig?.calendar_settings as Form['config']['calendar_settings'])?.max_concurrent_events;
          const max = typeof v === 'number' && Number.isFinite(v) && v >= 1 ? Math.floor(v) : 1;
          const mark = sanitizeFewLeftMark(raw, max);
          return mark ? { few_left_mark: mark } : {};
        })(),
        // 空き待ち（キャンセル待ち）。未設定ならキーを持たない（= OFF）
        ...(() => {
          const raw = existingConfig?.calendar_settings?.waitlist
            ?? (typedConfig?.calendar_settings as Form['config']['calendar_settings'])?.waitlist;
          const waitlist = sanitizeWaitlistSettings(raw);
          return waitlist ? { waitlist } : {};
        })(),
        // 予約フォームで回数券を使う。未設定ならキーを持たない（= OFF）
        ...(() => {
          const raw = (existingConfig?.calendar_settings as { ticket_booking?: unknown } | undefined)?.ticket_booking
            ?? (typedConfig?.calendar_settings as { ticket_booking?: unknown } | undefined)?.ticket_booking;
          const ticketBooking = sanitizeTicketBooking(raw);
          return ticketBooking ? { ticket_booking: ticketBooking } : {};
        })(),
        max_concurrent_reservations_per_user: (() => {
          const v = existingConfig?.calendar_settings?.max_concurrent_reservations_per_user
            ?? (typedConfig?.calendar_settings as Form['config']['calendar_settings'])?.max_concurrent_reservations_per_user;
          const n = typeof v === 'number' && Number.isFinite(v) ? Math.floor(v) : 0;
          return n >= 0 ? n : 0;
        })(),
        time_interval: (() => {
          const v = existingConfig?.calendar_settings?.time_interval
            ?? (typedConfig?.calendar_settings as Form['config']['calendar_settings'])?.time_interval;
          return v === 10 || v === 15 || v === 20 || v === 30 || v === 45 || v === 60 || v === 120 ? v : 30;
        })() as 10 | 15 | 20 | 30 | 45 | 60 | 120,
        extra_minutes: sanitizeExtraMinutes(
          existingConfig?.calendar_settings?.extra_minutes
            ?? (typedConfig?.calendar_settings as Form['config']['calendar_settings'])?.extra_minutes
        ),
        blocked_times: (() => {
          const v = existingConfig?.calendar_settings?.blocked_times
            ?? (typedConfig?.calendar_settings as Form['config']['calendar_settings'])?.blocked_times;
          return Array.isArray(v)
            ? v.filter((x): x is string => typeof x === 'string' && /^\d{1,2}:\d{2}$/.test(x))
            : [];
        })(),
        blocked_time_weekdays: (() => {
          const v = existingConfig?.calendar_settings?.blocked_time_weekdays
            ?? (typedConfig?.calendar_settings as Form['config']['calendar_settings'])?.blocked_time_weekdays;
          return sanitizeBlockedTimeWeekdays(v);
        })(),
        show_customer_name: existingConfig?.calendar_settings?.show_customer_name ?? (typedConfig?.calendar_settings as Form['config']['calendar_settings'])?.show_customer_name ?? true,
        show_customer_phone: existingConfig?.calendar_settings?.show_customer_phone ?? (typedConfig?.calendar_settings as Form['config']['calendar_settings'])?.show_customer_phone ?? true,
        // お名前 / 電話番号の見出し・必須、メッセージ欄の表示・見出し（未設定 = 従来どおり）
        ...(() => {
          const legacy = typedConfig?.calendar_settings as Form['config']['calendar_settings'] | undefined;
          const pick = <K extends keyof Form['config']['calendar_settings']>(key: K) =>
            existingConfig?.calendar_settings?.[key] ?? legacy?.[key];
          const str = (v: unknown) => (typeof v === 'string' ? v : '');
          return {
            customer_name_label: str(pick('customer_name_label')),
            require_customer_name: pick('require_customer_name') !== false,
            // お名前を顧客情報の顧客名に反映する（ON のときだけキーを持つ）
            ...(pick('sync_customer_name') === true ? { sync_customer_name: true } : {}),
            require_customer_phone: pick('require_customer_phone') !== false,
            show_message_field: pick('show_message_field') !== false,
            message_label: str(pick('message_label')),
          };
        })(),
        show_customer_email: existingConfig?.calendar_settings?.show_customer_email ?? (typedConfig?.calendar_settings as Form['config']['calendar_settings'])?.show_customer_email ?? false,
        hide_datetime_until_menu_selected: existingConfig?.calendar_settings?.hide_datetime_until_menu_selected
          ?? (typedConfig?.calendar_settings as Form['config']['calendar_settings'])?.hide_datetime_until_menu_selected
          ?? true,
        notification_email: (() => {
          const v = existingConfig?.calendar_settings?.notification_email
            ?? (typedConfig?.calendar_settings as Form['config']['calendar_settings'])?.notification_email;
          return typeof v === 'string' ? v : '';
        })(),
        ...(() => {
          const extras = normalizeExtraNotificationEmails(existingConfig?.calendar_settings?.notification_emails
            ?? (typedConfig?.calendar_settings as Form['config']['calendar_settings'])?.notification_emails);
          return extras.length > 0 ? { notification_emails: extras } : {};
        })(),
        notify_store_email_on_line: (existingConfig?.calendar_settings?.notify_store_email_on_line
          ?? (typedConfig?.calendar_settings as Form['config']['calendar_settings'])?.notify_store_email_on_line) === true,
        holidays_as_closed: existingConfig?.calendar_settings?.holidays_as_closed
          ?? (typedConfig?.calendar_settings as Form['config']['calendar_settings'])?.holidays_as_closed
          ?? false,
        excluded_holiday_types: (() => {
          const v = existingConfig?.calendar_settings?.excluded_holiday_types
            ?? (typedConfig?.calendar_settings as Form['config']['calendar_settings'])?.excluded_holiday_types;
          return Array.isArray(v) ? v.filter((s) => typeof s === 'string') : [];
        })(),
        holiday_hours: (() => {
          const v = existingConfig?.calendar_settings?.holiday_hours
            ?? (typedConfig?.calendar_settings as Form['config']['calendar_settings'])?.holiday_hours;
          return {
            enabled: v?.enabled === true,
            open: typeof v?.open === 'string' && v.open ? v.open : '09:00',
            close: typeof v?.close === 'string' && v.close ? v.close : '18:00'
          };
        })(),
        special_business_days: sanitizeSpecialBusinessDays(
          existingConfig?.calendar_settings?.special_business_days
            ?? (typedConfig?.calendar_settings as Form['config']['calendar_settings'])?.special_business_days
        ),
        // 宿泊モードの設定: 保存されていれば常に補完（モードを戻しても消えない）。宿泊モードなのに無ければ既定値を作る
        stay_settings: (() => {
          const cs = (existingConfig?.calendar_settings ?? (typedConfig?.calendar_settings as Form['config']['calendar_settings'])) as
            | { stay_settings?: unknown; booking_mode?: string }
            | undefined;
          const raw = existingConfig?.calendar_settings?.stay_settings
            ?? (typedConfig?.calendar_settings as Form['config']['calendar_settings'])?.stay_settings;
          if (raw === undefined && cs?.booking_mode !== 'stay') return undefined;
          return sanitizeStaySettings(raw);
        })()
      },
      staff_selection: (() => {
        const ss = existingConfig?.staff_selection
          ?? (typedConfig as Form['config'])?.staff_selection;
        const staffRaw = Array.isArray(ss?.staff) ? ss.staff : [];
        return {
          enabled: ss?.enabled === true,
          required: ss?.required === true,
          allow_no_preference: ss?.allow_no_preference !== false,
          max_staff_concurrent_enabled: ss?.max_staff_concurrent_enabled === true,
          max_staff_concurrent_events: (typeof ss?.max_staff_concurrent_events === 'number'
            && Number.isFinite(ss.max_staff_concurrent_events)
            && ss.max_staff_concurrent_events >= 1)
            ? Math.floor(ss.max_staff_concurrent_events)
            : 1,
          staff: staffRaw
            .filter((m) => m && typeof m.id === 'string' && m.id && typeof m.name === 'string')
            .map((m) => ({
              id: m.id,
              name: m.name,
              calendar_id: typeof m.calendar_id === 'string' ? m.calendar_id : '',
              calendar_name: typeof m.calendar_name === 'string' ? m.calendar_name : '',
              event_color_id: typeof m.event_color_id === 'string' && /^([1-9]|1[01])$/.test(m.event_color_id)
                ? m.event_color_id
                : '',
              hidden_menu_ids: Array.isArray(m.hidden_menu_ids)
                ? m.hidden_menu_ids.filter((x): x is string => typeof x === 'string')
                : [],
              hidden_option_ids: Array.isArray(m.hidden_option_ids)
                ? m.hidden_option_ids.filter((x): x is string => typeof x === 'string')
                : [],
              // 「指名なし」の自動割当の対象外（対象のときはキー自体を持たない）
              ...(m.no_preference_assignable === false ? { no_preference_assignable: false } : {}),
              // 指名料（設定があるときだけキーを持つ）
              ...(sanitizeNominationFee(m.nomination_fee) > 0 ? { nomination_fee: sanitizeNominationFee(m.nomination_fee) } : {}),
              // 希望日時設定（上書きが無ければキー自体を持たない）
              ...(() => { const sc = normalizeStaffSchedule(m.schedule); return sc ? { schedule: sc } : {}; })()
            }))
        };
      })(),
      notification_messages: (() => {
        const raw = existingConfig?.notification_messages
          ?? (typedConfig as Form['config'])?.notification_messages;
        const pick = (v: unknown) => (typeof v === 'string' && v.trim() ? v : undefined);
        return {
          confirmation_heading: pick(raw?.confirmation_heading),
          confirmation_footer: pick(raw?.confirmation_footer),
          cancel_select_prompt: pick(raw?.cancel_select_prompt),
          cancel_done_heading: pick(raw?.cancel_done_heading)
        };
      })(),
      // キャンセルルール設定（欠損は既定値: 制限なし / 表示なし / 通知なし）
      cancel_rules: resolveCancelRules({
        cancel_rules: existingConfig?.cancel_rules ?? (typedConfig as Form['config'])?.cancel_rules,
      }),
      // 店舗側手動予約フォームの設定（設定が 1 つも無ければキーを持たない）
      manual_form_settings: normalizeManualFormSettings(
        (existingConfig as { manual_form_settings?: unknown } | undefined)?.manual_form_settings
          ?? (typedConfig as { manual_form_settings?: unknown } | undefined)?.manual_form_settings
      ),
      content_blocks: (() => {
        const raw = existingConfig?.content_blocks
          ?? (typedConfig as Form['config'])?.content_blocks;
        if (!Array.isArray(raw)) return [];
        return raw
          .filter((b) => b && typeof b === 'object' && (b.type === 'text' || b.type === 'image'))
          .map((b) => ({
            id: typeof b.id === 'string' && b.id ? b.id : `cb_${Math.random().toString(36).slice(2, 9)}`,
            type: b.type,
            text: typeof b.text === 'string' ? b.text : '',
            image_url: typeof b.image_url === 'string' ? b.image_url : '',
            anchor: typeof b.anchor === 'string' && b.anchor ? b.anchor : 'name',
            position: b.position === 'below' ? 'below' as const : 'above' as const
          }));
      })(),
      line_message_items: (() => {
        const raw = (existingConfig?.line_message_items
          ?? (typedConfig as Form['config'])?.line_message_items) as Record<string, unknown> | undefined;
        const keys = ['name', 'phone', 'visit_count', 'staff', 'nomination_fee', 'menu', 'options', 'total_price',
          'total_duration', 'datetime', 'message', 'gender', 'coupon', 'custom_fields'] as const;
        const out: Record<string, unknown> = {};
        keys.forEach((k) => { out[k] = raw?.[k] !== false; });
        // オプション行の所要時間「(15分)」はデフォルト OFF（明示的に true のときだけ表示）
        out.option_duration = raw?.option_duration === true;
        // カテゴリー名見出しはデフォルト auto（複数カテゴリーから選んだときだけ表示）
        const mcd = raw?.menu_category_display;
        out.menu_category_display = mcd === 'show' || mcd === 'hide' ? mcd : 'auto';
        return out as Form['config']['line_message_items'];
      })(),
      reservation_summary: {
        show_total_price: existingConfig?.reservation_summary?.show_total_price
          ?? (typedConfig as Form['config'])?.reservation_summary?.show_total_price
          ?? false,
        show_total_duration: existingConfig?.reservation_summary?.show_total_duration
          ?? (typedConfig as Form['config'])?.reservation_summary?.show_total_duration
          ?? false,
        agreement: (() => {
          const a = existingConfig?.reservation_summary?.agreement
            ?? (typedConfig as Form['config'])?.reservation_summary?.agreement;
          return {
            enabled: a?.enabled === true,
            text: typeof a?.text === 'string' ? a.text : '',
            required: a?.required === true,
            hide_button: a?.hide_button === true
          };
        })()
      },
      ui_settings: {
        theme_color: (existingConfig?.ui_settings?.theme_color || (typedConfig?.basic_info as Form['config']['basic_info'])?.theme_color || (typedBasicInfo?.theme_color as string) || (typedConfig?.ui_settings as Form['config']['ui_settings'])?.theme_color || (typedUiSettings?.theme_color as string) || '#3B82F6') as string,
        button_style: (existingConfig?.ui_settings?.button_style || (typedConfig?.ui_settings as Form['config']['ui_settings'])?.button_style || (typedUiSettings?.button_style as string) || 'rounded') as 'rounded' | 'square',
        show_repeat_booking: existingConfig?.ui_settings?.show_repeat_booking ?? (typedConfig?.ui_settings as Form['config']['ui_settings'])?.show_repeat_booking ?? (typedUiSettings?.show_repeat_booking as boolean) ?? false,
        show_side_nav: existingConfig?.ui_settings?.show_side_nav !== undefined ? existingConfig?.ui_settings?.show_side_nav : ((typedConfig?.ui_settings as Form['config']['ui_settings'])?.show_side_nav !== undefined ? (typedConfig?.ui_settings as Form['config']['ui_settings'])?.show_side_nav : ((typedUiSettings?.show_side_nav as boolean) !== undefined ? typedUiSettings?.show_side_nav as boolean : true))
      },
      validation_rules: {
        required_fields: (existingConfig?.validation_rules?.required_fields || (typedConfig?.validation_rules as Form['config']['validation_rules'])?.required_fields || ['name', 'phone']) as Form['config']['validation_rules']['required_fields'],
        phone_format: (existingConfig?.validation_rules?.phone_format || (typedConfig?.validation_rules as Form['config']['validation_rules'])?.phone_format || 'japanese') as 'japanese' | 'international',
        name_max_length: (existingConfig?.validation_rules?.name_max_length || (typedConfig?.validation_rules as Form['config']['validation_rules'])?.name_max_length || 50) as number
      },
      form_type: (existingConfig?.form_type || (typedConfig as Form['config'])?.form_type) as Form['config']['form_type'],
    }
  };

  return normalizedForm;
}
