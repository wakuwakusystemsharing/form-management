/**
 * LINE の「予約を変更」のサーバー側処理（Supabase / Google カレンダー / メールに依存）。
 * 判定とカードの組み立ては純粋ロジック（reservation-change.ts / reservation-change-flex.ts）。
 *
 * - トーク内の変更（日時・時間）: `handleChangePostback` → 予約の行の日時を書き換える
 * - メニュー変更フォーム（「メニューを変更」で開く予約フォーム）: `changeReservationMenu` →
 *   予約の行のメニュー（と、いまの時間に入らず選び直したときだけ日時）を書き換える
 * どちらも新しい予約は作らない。書き換えたあとの処理（カレンダー・来店履歴・フォロー・店舗への通知）は共通
 */
import fs from 'fs';
import path from 'path';
import { getAppEnvironment } from '@/lib/env';
import { createAdminClient } from '@/lib/supabase';
import { normalizeForm } from '@/lib/form-normalizer';
import { listCalendarEventsAll, updateReservationEvent } from '@/lib/google-calendar';
import { buildEventParamsFromReservation } from '@/lib/reservation-event-params';
import { reservationNominationFee } from '@/lib/nomination-fee';
import { calculateTotalAmount, createCustomerVisit, deleteCustomerVisitByReservation, recalculateCustomerStats } from '@/lib/customer-utils';
import { rescheduleFollowMessageForReservation } from '@/lib/follow-message-repository';
import { sendEmail } from '@/lib/email-sender';
import { resolveStoreNotificationEmails, sendToStoreRecipients } from '@/lib/store-notification-emails';
import { formatDeadlineJst, resolveCancelRules } from '@/lib/cancel-rules';
import { hasDeployedFeature } from '@/lib/form-deploy-features';
import { mergeStaffSchedule } from '@/lib/staff-schedule';
import { dayBusinessHours, isSlotBookableForSettings } from '@/lib/staff-slot-rules';
import { resolveMaxConcurrentEvents, type CalendarEventLike } from '@/lib/staff-availability';
import { collectMenuCapacities, reservationCapacityKeys } from '@/lib/menu-capacity';
import { listMenuCapacityBookings } from '@/lib/menu-capacity-service';
import { formAvailabilityCalendarIds, reservationEventCalendarId } from '@/lib/form-calendar';
import type { FormConfig, StaticDeploy } from '@/types/form';
import { scheduleReservationNotify } from '@/lib/reservation-notify-service';
import {
  CHANGE_DATES_PAGE_DAYS,
  addDays,
  describeChangeBlock,
  evaluateChangeDays,
  evaluateDaySlots,
  formatDateTimeShortJa,
  isChangeActionEnabled,
  isSlotFreeByEvents,
  jstToday,
  listChangeWindowDates,
  parseChangePostback,
  reservationDurationMinutes,
  resolveChangeButtons,
  resolveChangeEligibility,
  resolveChangeWindowDays,
  resolveSameDayBlock,
  sameDayDenyText,
  type ChangeMenuCapacity,
  type ChangeSlotContext,
} from '@/lib/reservation-change';
import {
  buildChangeConfirmMessage,
  buildChangeDatesMessage,
  buildChangeDoneMessage,
  buildChangeMenuMessage,
  buildChangeSimpleMessage,
  buildChangeTimesMessage,
  buildMenuChangeDoneMessage,
  type ChangeMenuItem,
} from '@/lib/reservation-change-flex';


export interface ChangeStore {
  id: string;
  name?: string | null;
  phone?: string | null;
  owner_email?: string | null;
  google_calendar_id?: string | null;
  /** 'store_oauth' の店舗だけ、フォームごとのマイカレンダーを使う（src/lib/form-calendar.ts） */
  google_calendar_source?: string | null;
}

type Message = Record<string, unknown>;
interface LoadedForm {
  config: FormConfig;
  staticDeploy: StaticDeploy | null;
}

const LIST_HINT = '「予約を変更」と送ると、変更できるご予約を確認できます。';
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;

export async function loadForm(adminClient: any, storeId: string, formId: string | null | undefined): Promise<LoadedForm | null> {
  if (!formId) return null;
  try {
    const { data } = await adminClient
      .from('reservation_forms')
      .select('id, store_id, config, draft_config, static_deploy')
      .eq('store_id', storeId)
      .eq('id', formId)
      .maybeSingle();
    if (!data) return null;
    return { config: normalizeForm(data).config as FormConfig, staticDeploy: (data.static_deploy as StaticDeploy | null) || null };
  } catch (e) {
    console.error('[reservation-change] form load error:', e);
    return null;
  }
}

/**
 * メニュー変更フォームの URL（LINE フォームで LIFF ID があり、デプロイ済みの HTML が対応しているときだけ）。
 * 対応前の HTML（保存＆デプロイしていないフォーム）は通常の予約フォームとして開いてしまうので出さない
 */
export function buildChangeFormUrl(config: FormConfig | null | undefined, staticDeploy: StaticDeploy | null | undefined, reservationId: string): string | null {
  if (!config || (config as { form_type?: string }).form_type === 'web') return null;
  if (!hasDeployedFeature(staticDeploy, 'menu_change')) return null;
  const liffId = (config.basic_info?.liff_id || '').trim();
  if (liffId.length < 10) return null;
  return `https://liff.line.me/${liffId}?change=${encodeURIComponent(reservationId)}`;
}

/** 「予約を変更」と送られたとき: これからの予約を一覧にして、変更のボタンを出す */
export async function buildChangeMenuReply(adminClient: any, store: ChangeStore, userId: string, now: Date = new Date()): Promise<Message[]> {
  const { data: reservations } = await adminClient
    .from('reservations')
    .select('id,reservation_date,reservation_time,menu_name,submenu_name,staff_name,staff_no_preference,form_id,status,checkout_date')
    .eq('store_id', store.id)
    .eq('line_user_id', userId)
    .neq('status', 'cancelled')
    .gte('reservation_date', jstToday(now))
    .order('reservation_date', { ascending: true })
    .order('reservation_time', { ascending: true });

  const rows: any[] = Array.isArray(reservations) ? reservations : [];
  if (rows.length === 0) {
    return [buildChangeSimpleMessage('予約の変更', '現在変更できるご予約はありません。', store.name)];
  }
  const formCache = new Map<string, LoadedForm | null>();
  const items: ChangeMenuItem[] = [];
  for (const r of rows) {
    const key = r.form_id || '';
    if (!formCache.has(key)) formCache.set(key, await loadForm(adminClient, store.id, r.form_id));
    const form = formCache.get(key) || null;
    const e = resolveChangeEligibility(r, form?.config, now);
    // 予約変更設定: 出すボタンと、当日の扱い
    const buttons = resolveChangeButtons(e.rules.change_options, { reservationDate: String(r.reservation_date), today: jstToday(now) });
    items.push({
      reservation: r,
      allowed: e.allowed,
      blockText: e.allowed ? undefined : describeChangeBlock(e, store.phone),
      mode: e.mode,
      formUrl: e.allowed && buttons.menu ? buildChangeFormUrl(form?.config, form?.staticDeploy, r.id) : null,
      deadlineText: e.deadline ? formatDeadlineJst(e.deadline) : null,
      buttons: { date: buttons.date, time: buttons.time },
      note: buttons.sameDayDenied && e.mode === 'calendar' ? sameDayDenyText(store.phone) : undefined,
    });
  }
  return [buildChangeMenuMessage(store.name, items)];
}

async function fetchEvents(calendarId: string, fromDate: string, toDateExclusive: string, storeId: string, excludeEventId: string | null): Promise<CalendarEventLike[] | null> {
  try {
    const items = await listCalendarEventsAll(calendarId, `${fromDate}T00:00:00+09:00`, `${toDateExclusive}T00:00:00+09:00`, storeId);
    return (items as Array<CalendarEventLike & { id?: string | null }>).filter((ev) => !excludeEventId || ev.id !== excludeEventId);
  } catch (e) {
    console.error(`[reservation-change] events.list failed (calendar=${calendarId}):`, e instanceof Error ? e.message : e);
    return null;
  }
}

/**
 * メニュー / オプションごとの枠数の材料（その予約が選んでいる項目 + 同じフォームのほかの予約）。
 * 枠数を設定した項目を選んでいない予約では undefined（何も読まない）。
 * checkKeys = 枠数を数える項目（省略 = 選んでいる項目すべて）
 */
async function loadChangeMenuCapacity(
  storeId: string,
  reservation: any,
  config: FormConfig,
  fromDate: string,
  toDate: string,
  checkKeys?: string[]
): Promise<ChangeMenuCapacity | undefined> {
  const map = collectMenuCapacities(config);
  const keys = reservationCapacityKeys(reservation);
  if (!keys.some((k) => !!map[k])) return undefined;
  if (checkKeys && !checkKeys.some((k) => !!map[k])) return { map, keys, checkKeys, bookings: [] };
  let bookings: ChangeMenuCapacity['bookings'] = null;
  try {
    bookings = await listMenuCapacityBookings({
      storeId,
      formId: String(reservation.form_id || ''),
      map,
      calendarSettings: config.calendar_settings,
      // 前の日から日付をまたぐ予約も数える
      fromDate: addDays(fromDate, -1),
      toDate,
      excludeReservationId: reservation.id,
    });
  } catch (e) {
    // 読めなかったときは安全側（枠数のある項目を選んでいれば ✕）
    console.error('[reservation-change] menu capacity load error:', e);
  }
  return { map, keys, checkKeys, bookings };
}

/** 空きを判定する材料（設定 + カレンダーの予定 + メニューごとの枠数）。fromDate 〜 toDate（両端含む）の予定を取る */
async function buildSlotContext(store: ChangeStore, reservation: any, config: FormConfig, fromDate: string, toDate: string, capacityCheckKeys?: string[]): Promise<ChangeSlotContext> {
  const formCs = config.calendar_settings;
  const menuCapacity = await loadChangeMenuCapacity(store.id, reservation, config, fromDate, toDate, capacityCheckKeys);
  const durationMinutes = reservationDurationMinutes(reservation);
  const ownEventId: string | null = reservation.google_calendar_event_id || null;
  const toExclusive = addDays(toDate, 1);

  if (reservation.staff_calendar_id) {
    // スタッフのカレンダーに入っている予約: いまの担当スタッフのまま変更する
    const ss = config.staff_selection;
    const staff = Array.isArray(ss?.staff) ? ss!.staff : [];
    const member = staff.find((m) => m && m.id === reservation.staff_id);
    const cs = mergeStaffSchedule(formCs, member?.schedule);
    const events = await fetchEvents(reservation.staff_calendar_id, fromDate, toExclusive, store.id, ownEventId);
    const ssAny = ss as { enabled?: boolean; max_staff_concurrent_enabled?: boolean; max_staff_concurrent_events?: number } | undefined;
    let staffCap: number | null = null;
    let otherStaffEvents: Array<CalendarEventLike[] | null> | undefined;
    if (ssAny?.enabled === true && ssAny.max_staff_concurrent_enabled === true) {
      const v = ssAny.max_staff_concurrent_events;
      staffCap = typeof v === 'number' && Number.isFinite(v) && v >= 1 ? Math.floor(v) : 1;
      const others = staff.filter((m) => m && m.name && m.calendar_id && m.calendar_id !== reservation.staff_calendar_id);
      otherStaffEvents = await Promise.all(others.map((m) => fetchEvents(m.calendar_id, fromDate, toExclusive, store.id, ownEventId)));
    }
    return { cs, durationMinutes, events, staffMode: true, capacity: 1, staffCap, otherStaffEvents, menuCapacity };
  }

  // 店舗のカレンダー（フォームごとのマイカレンダーを使うフォームは、そのカレンダー + 設定によって店舗のカレンダー）
  const calendarIds = formAvailabilityCalendarIds(config, store);
  let events: CalendarEventLike[] | null | undefined;
  if (calendarIds.length > 0) {
    const lists = await Promise.all(calendarIds.map((id) => fetchEvents(id, fromDate, toExclusive, store.id, ownEventId)));
    events = lists.some((l) => l === null) ? null : lists.flatMap((l) => l || []);
  }
  return { cs: formCs, durationMinutes, events, staffMode: false, capacity: resolveMaxConcurrentEvents(formCs), menuCapacity };
}

const menuNamesOf = (r: { menu_name?: string | null; submenu_name?: string | null; selected_menus?: unknown }): string => {
  const list = Array.isArray(r.selected_menus) ? (r.selected_menus as Array<{ menu_name?: string; submenu_name?: string }>) : [];
  if (list.length > 0) {
    return list.map((m) => (m?.submenu_name ? `${m.menu_name || ''} > ${m.submenu_name}` : m?.menu_name || '')).filter(Boolean).join('、');
  }
  const menu = r.submenu_name ? `${r.menu_name || ''} > ${r.submenu_name}` : r.menu_name || '';
  return menu && menu !== '未選択' ? menu : '';
};

/** お客様が LINE で予約を変更したときに店舗へ送るメール */
export function buildChangeNotificationEmail(args: {
  storeName: string;
  before: { reservation_date: string; reservation_time?: string | null; menu_name?: string | null; submenu_name?: string | null; selected_menus?: unknown };
  after: { customer_name?: string | null; customer_phone?: string | null; reservation_date: string; reservation_time?: string | null; menu_name?: string | null; submenu_name?: string | null; selected_menus?: unknown; staff_name?: string | null };
  changedAt?: Date;
}): { subject: string; body: string } {
  const a = args.after;
  const beforeMenu = menuNamesOf(args.before);
  const afterMenu = menuNamesOf(a);
  const menuChanged = beforeMenu !== afterMenu;
  const lines = [
    '管理者各位',
    '',
    `「${args.storeName}」のご予約がお客様により変更されました（LINE から操作）。`,
    '',
    '──────────────────────',
    `■ 変更前　：${formatDateTimeShortJa(args.before.reservation_date, args.before.reservation_time)}${menuChanged && beforeMenu ? `　${beforeMenu}` : ''}`,
    `■ 変更後　：${formatDateTimeShortJa(a.reservation_date, a.reservation_time)}${menuChanged && afterMenu ? `　${afterMenu}` : ''}`,
    `■ お名前　：${a.customer_name || '-'}`,
    `■ 電話　　：${a.customer_phone || '-'}`,
  ];
  if (afterMenu && !menuChanged) lines.push(`■ メニュー：${afterMenu}`);
  if (a.staff_name) lines.push(`■ 担当　　：${a.staff_name}`);
  if (args.changedAt) lines.push(`■ 操作日時：${formatDeadlineJst(args.changedAt)}`);
  lines.push('──────────────────────');
  return {
    subject: `【予約変更】${a.customer_name || ''}様｜${formatDateTimeShortJa(a.reservation_date, a.reservation_time)}`,
    body: lines.join('\n'),
  };
}

async function notifyStoreOfChange(store: ChangeStore, config: FormConfig | null, before: any, after: any): Promise<void> {
  try {
    if (!config || (config.cancel_rules as { notify_store_on_cancel?: boolean } | undefined)?.notify_store_on_cancel !== true) return;
    const recipients = resolveStoreNotificationEmails(config.calendar_settings, store.owner_email);
    if (recipients.length === 0) return;
    const mail = buildChangeNotificationEmail({ storeName: store.name || '', before, after, changedAt: new Date() });
    await sendToStoreRecipients(
      recipients,
      (to) => sendEmail({ to, subject: mail.subject, body: mail.body, fromName: store.name || undefined }),
      { onResult: (_to, result) => { if (!result.ok) console.warn('[reservation-change] notify mail skipped/failed:', result.error); } },
    );
  } catch (e) {
    console.error('[reservation-change] notify mail error:', e);
  }
}

/**
 * 予約の行を書き換え、カレンダーの予定・来店履歴・フォローメッセージの予定・店舗への通知を合わせる。
 * patch = 書き換える列（日時 / メニューなど）
 */
async function applyReservationChange(adminClient: any, store: ChangeStore, reservation: any, config: FormConfig, patch: Record<string, unknown>): Promise<any | null> {
  const { data: updated, error } = await adminClient
    .from('reservations')
    .update({ ...patch, updated_at: new Date().toISOString() })
    .eq('id', reservation.id)
    .eq('store_id', store.id)
    .neq('status', 'cancelled')
    .select()
    .single();
  if (error || !updated) {
    console.error('[reservation-change] update error:', error);
    return null;
  }

  // Google カレンダーの予定（スタッフ選択の予約はスタッフのカレンダー、それ以外は店舗カレンダー）
  // スタッフのカレンダー → 予約に記録したカレンダー（フォームごとのマイカレンダー）→ 店舗カレンダー
  const calendarId: string | null = reservationEventCalendarId(updated, store.google_calendar_id);
  if (calendarId && updated.google_calendar_event_id) {
    try {
      await updateReservationEvent(updated.google_calendar_event_id, buildEventParamsFromReservation(updated, calendarId, config, null), store.id);
    } catch (e) {
      console.error('[reservation-change] calendar update error:', e);
    }
  }

  // 来店履歴を新しい内容で作り直す
  if (updated.customer_id) {
    try {
      await deleteCustomerVisitByReservation(updated.id);
      await createCustomerVisit({
        customer_id: updated.customer_id,
        store_id: updated.store_id,
        reservation_id: updated.id,
        visit_date: updated.reservation_date,
        visit_time: updated.reservation_time,
        visit_type: 'reservation',
        treatment_menus: updated.selected_menus,
        amount: calculateTotalAmount(updated.selected_menus, updated.selected_options, updated.customer_info),
      });
      await recalculateCustomerStats(updated.customer_id);
    } catch (e) {
      console.error('[reservation-change] visit sync error:', e);
    }
  }

  // フォローメッセージ: 予約日が変わったときだけ予定日を計算し直す
  if (updated.reservation_date !== reservation.reservation_date) {
    try {
      await rescheduleFollowMessageForReservation({
        id: updated.id,
        store_id: updated.store_id,
        line_user_id: updated.line_user_id,
        customer_id: updated.customer_id ?? null,
        reservation_date: updated.reservation_date,
        created_at: updated.created_at,
        status: updated.status,
      });
    } catch (e) {
      console.error('[reservation-change] follow reschedule error:', e);
    }
  }

  await notifyStoreOfChange(store, config, reservation, updated);
  // スタッフへのお知らせ（「予約が変更されたとき」が ON の店舗だけ。店舗への通知メールを送ったときは LINE だけ）
  scheduleReservationNotify({ storeId: store.id, kind: 'changed', reservation: updated, before: reservation, skipEmail: (config.cancel_rules as { notify_store_on_cancel?: boolean } | undefined)?.notify_store_on_cancel === true });

  // 空き待ち: 元の枠が空いたかもしれないので、この店舗の空き待ちを見回る（レスポンスを返したあとに実行）
  try {
    const { scheduleWaitlistCheck } = await import('@/lib/waitlist-service');
    scheduleWaitlistCheck(store.id);
  } catch (e) {
    console.error('[reservation-change] waitlist check error:', e);
  }
  return updated;
}

/**
 * 「予約を変更」のボタン（postback。data = `rc:...`）が押されたとき。
 * 押されるたびに、予約が本人のものか・変更できる期限内か・その枠がまだ空いているかを確認し直す
 * （トークに残った古いボタンを後から押されても、空いていない日時には変更しない）
 */
export async function handleChangePostback(adminClient: any, store: ChangeStore, userId: string, data: string, now: Date = new Date()): Promise<Message[] | null> {
  const action = parseChangePostback(data);
  if (!action) return null;
  const simple = (title: string, body: string) => [buildChangeSimpleMessage(title, body, store.name)];

  const { data: reservation } = await adminClient
    .from('reservations')
    .select('*')
    .eq('id', action.reservationId)
    .eq('store_id', store.id)
    .eq('line_user_id', userId)
    .maybeSingle();
  if (!reservation) return simple('予約の変更', `ご予約が見つかりませんでした。\n\n${LIST_HINT}`);

  const form = await loadForm(adminClient, store.id, reservation.form_id);
  const config = form?.config || null;
  const eligibility = resolveChangeEligibility(reservation, config, now);
  if (!eligibility.allowed || !config) return simple('予約の変更', describeChangeBlock(eligibility, store.phone));
  if (eligibility.mode !== 'calendar') {
    return simple('予約の変更', `このご予約の日時は LINE から変更できません。${store.phone ? `店舗（TEL: ${store.phone}）` : '店舗'}まで直接ご連絡ください。`);
  }

  const cs = config.calendar_settings;
  const windowDates = listChangeWindowDates(cs, now);
  const lastDate = windowDates[windowDates.length - 1];
  const current = { date: String(reservation.reservation_date), time: String(reservation.reservation_time || '').slice(0, 5) };

  // 予約変更設定: 非表示にした操作（トークに残った古いボタン）と、当日の扱い
  const changeOptions = eligibility.rules.change_options;
  const today = jstToday(now);
  if (!isChangeActionEnabled(changeOptions, action, current.date)) {
    return simple('予約の変更', `この変更は LINE から受け付けていません。${store.phone ? `店舗（TEL: ${store.phone}）` : '店舗'}まで直接ご連絡ください。`);
  }
  const sameDayBlock = resolveSameDayBlock(changeOptions, {
    reservationDate: current.date,
    targetDate: action.kind === 'dates' ? null : action.date,
    today,
    storePhone: store.phone,
  });
  if (sameDayBlock) {
    // message = 店舗が決めた文章を、そのままトークに返す（変更には進まない）
    return sameDayBlock.kind === 'message' ? [{ type: 'text', text: sameDayBlock.text }] : simple('予約の変更', sameDayBlock.text);
  }

  if (action.kind === 'dates') {
    const start = action.page * CHANGE_DATES_PAGE_DAYS;
    const pageDates = windowDates.slice(start, start + CHANGE_DATES_PAGE_DAYS);
    if (pageDates.length === 0) return simple('日時を変更', `これより先の日付には変更できません。\n\n${LIST_HINT}`);
    const ctx = await buildSlotContext(store, reservation, config, pageDates[0], pageDates[pageDates.length - 1]);
    // 当日の変更を「できない」にしているフォームでは、今日の日付を出さない
    const days = evaluateChangeDays(ctx, pageDates, now, current).map((d) =>
      changeOptions.same_day === 'deny' && d.date === today ? { ...d, status: 'closed' as const } : d
    );
    const nextPage = start + CHANGE_DATES_PAGE_DAYS < windowDates.length ? action.page + 1 : null;
    return [buildChangeDatesMessage({ storeName: store.name, reservation, days, windowDays: resolveChangeWindowDays(cs), lastDate, nextPage })];
  }

  if (!windowDates.includes(action.date)) {
    return simple('予約の変更', `その日付には変更できません（変更できるのは ${formatDateTimeShortJa(lastDate, '')} までです）。\n\n${LIST_HINT}`);
  }
  const ctx = await buildSlotContext(store, reservation, config, action.date, action.date);
  const slots = evaluateDaySlots(ctx, action.date, now);

  if (action.kind === 'times') {
    return [buildChangeTimesMessage({ storeName: store.name, reservation, date: action.date, slots })];
  }

  // confirm / apply: 選んだ時間がまだ空いているか
  const isCurrent = action.date === current.date && action.time === current.time;
  const slot = slots.find((s) => s.time === action.time);
  if (isCurrent) return simple('予約の変更', 'その日時は現在のご予約と同じです。');
  if (!slot || !slot.ok) {
    return [
      buildChangeSimpleMessage('予約の変更', '申し訳ありません。その時間は変更できなくなりました。別の時間をお選びください。', store.name),
      buildChangeTimesMessage({ storeName: store.name, reservation, date: action.date, slots }),
    ];
  }
  // 回数券を使っている予約: 回数券の期限より後の日には変えられない
  {
    const { ticketDateChangeBlocker } = await import('@/lib/ticket-booking-service');
    const ticketBlocker = await ticketDateChangeBlocker(store.id, reservation, action.date);
    if (ticketBlocker) return simple('予約の変更', ticketBlocker);
  }
  if (action.kind === 'confirm') {
    return [buildChangeConfirmMessage(store.name, reservation, action.date, action.time)];
  }

  const updated = await applyReservationChange(adminClient, store, reservation, config, { reservation_date: action.date, reservation_time: action.time });
  if (!updated) return simple('予約の変更', '予約を変更できませんでした。お手数ですが、時間をおいてもう一度お試しください。');
  return [buildChangeDoneMessage(store.name, reservation, updated)];
}

/**
 * メニュー変更フォームの送信後、フォームが LINE に送る「【メニュー変更】…」への返信（変更後の予約内容のカード）。
 * いちばん最近更新された、これからの予約を出す
 */
export async function buildMenuChangeDoneReply(adminClient: any, store: ChangeStore, userId: string, now: Date = new Date()): Promise<Message[] | null> {
  const { data } = await adminClient
    .from('reservations')
    .select('id,reservation_date,reservation_time,menu_name,submenu_name,selected_menus,selected_options,staff_name,staff_no_preference,updated_at')
    .eq('store_id', store.id)
    .eq('line_user_id', userId)
    .neq('status', 'cancelled')
    .gte('reservation_date', jstToday(now))
    .order('updated_at', { ascending: false })
    .limit(1);
  const r = Array.isArray(data) ? data[0] : null;
  return r ? [buildMenuChangeDoneMessage(store.name, r)] : null;
}

// ---- メニュー変更フォーム（「メニューを変更」で開く予約フォーム） ----

const DATA_DIR = path.join(process.cwd(), 'data');
const RESERVATIONS_FILE = path.join(DATA_DIR, 'reservations.json');

function readLocalReservations(): any[] {
  try {
    return fs.existsSync(RESERVATIONS_FILE) ? JSON.parse(fs.readFileSync(RESERVATIONS_FILE, 'utf-8')) : [];
  } catch {
    return [];
  }
}

export function loadLocalFormConfig(formId: string | null | undefined): FormConfig | null {
  if (!formId || !fs.existsSync(DATA_DIR)) return null;
  for (const file of fs.readdirSync(DATA_DIR).filter((f) => f.startsWith('forms') && f.endsWith('.json'))) {
    try {
      const arr = JSON.parse(fs.readFileSync(path.join(DATA_DIR, file), 'utf-8'));
      const found = Array.isArray(arr) ? arr.find((f: any) => f?.id === formId) : null;
      if (found) return normalizeForm(found).config as FormConfig;
    } catch {
      /* ignore */
    }
  }
  return null;
}

export type ChangeTargetCheck =
  | { ok: true; reservation: any; config: FormConfig | null; store: ChangeStore | null }
  | { ok: false; error: string };

/**
 * フォームからの変更を受け付けてよいか。
 * 予約が同じ店舗・同じ LINE ユーザーのもので、変更できる期限内であること（本人確認: 予約 ID + LINE ユーザー ID）
 */
export async function validateChangeTarget(args: {
  reservationId: string;
  storeId: string;
  lineUserId: string | null | undefined;
  now?: Date;
}): Promise<ChangeTargetCheck> {
  const now = args.now ?? new Date();
  const notFound = { ok: false as const, error: '変更するご予約が見つかりませんでした。公式LINEで「予約を変更」と送って、もう一度お試しください。' };
  if (!args.reservationId || !args.storeId || !args.lineUserId) return notFound;

  let reservation: any = null;
  let config: FormConfig | null = null;
  let store: ChangeStore | null = null;
  if (getAppEnvironment() === 'local') {
    reservation = readLocalReservations().find((r) => r && r.id === args.reservationId && r.store_id === args.storeId && r.line_user_id === args.lineUserId) || null;
    if (reservation) config = loadLocalFormConfig(reservation.form_id);
  } else {
    const adminClient = createAdminClient();
    if (!adminClient) return { ok: false, error: '予約を確認できませんでした。時間をおいてもう一度お試しください。' };
    const { data } = await (adminClient as any)
      .from('reservations')
      .select('*')
      .eq('id', args.reservationId)
      .eq('store_id', args.storeId)
      .eq('line_user_id', args.lineUserId)
      .maybeSingle();
    reservation = data || null;
    if (reservation) {
      config = (await loadForm(adminClient, args.storeId, reservation.form_id))?.config || null;
      const { data: storeRow } = await (adminClient as any)
        .from('stores')
        .select('id, name, phone, owner_email, google_calendar_id, google_calendar_source')
        .eq('id', args.storeId)
        .maybeSingle();
      store = storeRow || null;
    }
  }
  if (!reservation) return notFound;
  const e = resolveChangeEligibility(reservation, config, now);
  if (!e.allowed) return { ok: false, error: describeChangeBlock(e, store?.phone) };
  // 予約変更設定で「メニューを変更」を出していないフォーム（前に送られたリンクから開いたとき）
  if (!e.rules.change_options.show_menu) {
    return { ok: false, error: `このご予約のメニューは LINE から変更できません。${store?.phone ? `店舗（TEL: ${store.phone}）` : '店舗'}まで直接ご連絡ください。` };
  }
  return { ok: true, reservation, config, store };
}

export interface ChangeSourceForForm {
  id: string;
  date: string;
  time: string;
  date_text: string;
  menu_text: string;
  staff_id: string | null;
  staff_name: string | null;
  /** 予約時の指名料（円。無ければ 0）。メニュー変更フォームの合計金額に含める */
  nomination_fee: number;
  customer_name: string | null;
  customer_phone: string | null;
  selected_menus: unknown;
  selected_options: unknown;
  gender: string | null;
  visit_count: string | null;
  coupon: string | null;
  /** いまの予約の所要時間（分）。これより長くなるときだけ、いまの時間に入るかを確認する */
  duration: number;
  /** カレンダー表示モードか（それ以外は空きを確認しない） */
  calendar_mode: boolean;
}

/** メニュー変更フォームに見せる、いまの予約の内容 */
export async function getChangeSourceForForm(args: { reservationId: string; storeId: string; lineUserId: string | null | undefined }): Promise<
  { ok: true; reservation: ChangeSourceForForm } | { ok: false; error: string }
> {
  const check = await validateChangeTarget(args);
  if (!check.ok) return check;
  const r = check.reservation;
  const info = r.customer_info && typeof r.customer_info === 'object' ? r.customer_info : {};
  return {
    ok: true,
    reservation: {
      id: r.id,
      date: String(r.reservation_date),
      time: String(r.reservation_time || '').slice(0, 5),
      date_text: formatDateTimeShortJa(String(r.reservation_date), r.reservation_time),
      menu_text: menuNamesOf(r),
      staff_id: r.staff_id || null,
      staff_name: r.staff_name || null,
      nomination_fee: reservationNominationFee(r),
      customer_name: r.customer_name || null,
      customer_phone: r.customer_phone || null,
      selected_menus: Array.isArray(r.selected_menus) ? r.selected_menus : [],
      selected_options: Array.isArray(r.selected_options) ? r.selected_options : [],
      gender: r.gender || info.gender || null,
      visit_count: r.visit_count || info.visit_count || null,
      coupon: r.coupon || info.coupon || null,
      duration: reservationDurationMinutes(r),
      calendar_mode: (check.config?.calendar_settings?.booking_mode || 'calendar') === 'calendar',
    },
  };
}

export interface MenuChangeInput {
  reservationId: string;
  storeId: string;
  lineUserId: string | null | undefined;
  /** true = いまの時間に入るかだけを返す（書き換えない） */
  checkOnly?: boolean;
  selectedMenus?: unknown;
  selectedOptions?: unknown;
  totalDuration?: unknown;
  totalPrice?: unknown;
  /** 選び直した日時（省略 = いまの予約の日時のまま） */
  date?: unknown;
  time?: unknown;
  message?: unknown;
  customFields?: unknown;
  customFieldsLabeled?: unknown;
  now?: Date;
}

export type MenuChangeResult =
  | { ok: true; fits: boolean; reservation?: any }
  | { ok: false; status: number; error: string; code?: string };

const sumOf = (list: Array<Record<string, unknown>>, key: string) => list.reduce((s, x) => s + (Number(x?.[key]) || 0), 0);
const asObjects = (v: unknown): Array<Record<string, unknown>> =>
  Array.isArray(v) ? v.filter((x) => x && typeof x === 'object' && !Array.isArray(x)) : [];
const asRecord = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {});

/**
 * メニュー変更フォームの送信（と、送信前の「いまの時間に入るか」の確認）。
 * - 日時がそのまま: 所要時間が延びたときだけ、カレンダーの空き（自分の予定は除く）と営業時間の終わりを確認
 * - 日時を選び直した: フォームの規則（受付期間・営業時間など）とカレンダーの空きを確認
 * - メニュー / オプションごとの枠数: 枠数に達している項目には変えられない（日時がそのままなら、新しく足した項目だけを数える）
 * 入らなければ 409 slot_taken（フォームが日時の選び直しを出す）
 */
export async function changeReservationMenu(input: MenuChangeInput): Promise<MenuChangeResult> {
  const now = input.now ?? new Date();
  const check = await validateChangeTarget({ reservationId: input.reservationId, storeId: input.storeId, lineUserId: input.lineUserId, now });
  if (!check.ok) return { ok: false, status: 409, error: check.error, code: 'change_not_allowed' };
  const { reservation, config, store } = check;

  const menus = asObjects(input.selectedMenus);
  const options = asObjects(input.selectedOptions);
  if (!input.checkOnly && menus.length === 0) return { ok: false, status: 400, error: 'メニューを選択してください' };

  const requested = Number(input.totalDuration);
  const duration = Number.isFinite(requested) && requested > 0 ? Math.floor(requested) : sumOf(menus, 'duration') + sumOf(options, 'duration');
  const oldDuration = reservationDurationMinutes(reservation);
  const currentDate = String(reservation.reservation_date);
  const currentTime = String(reservation.reservation_time || '').slice(0, 5);
  const calendarMode = (config?.calendar_settings?.booking_mode || 'calendar') === 'calendar';

  let date = currentDate;
  let time = currentTime;
  if (calendarMode && !input.checkOnly && typeof input.date === 'string' && typeof input.time === 'string') {
    if (!DATE_RE.test(input.date) || !TIME_RE.test(input.time)) return { ok: false, status: 400, error: '日時の形式が正しくありません' };
    date = input.date;
    time = input.time;
  }
  const slotChanged = date !== currentDate || time !== currentTime;
  // 予約変更設定の当日の扱い: メニュー変更フォームで日時を選び直すときも、日時・時間の変更と同じ扱いにする
  if (slotChanged) {
    const sameDayBlock = resolveSameDayBlock(resolveCancelRules(config).change_options, {
      reservationDate: currentDate,
      targetDate: date,
      today: jstToday(now),
      storePhone: store?.phone,
    });
    if (sameDayBlock) return { ok: false, status: 409, error: sameDayBlock.text, code: 'change_not_allowed' };
  }

  // メニュー / オプションごとの枠数: 日時を選び直したときは選んだ項目すべて、
  // 日時がそのままのときは新しく足した項目だけを数える（いまの予約がもう持っている項目は数え直さない）
  const newKeys = reservationCapacityKeys({ selected_menus: menus, selected_options: options });
  const oldKeys = reservationCapacityKeys(reservation);
  const capacityCheckKeys = slotChanged ? newKeys : newKeys.filter((k) => !oldKeys.includes(k));
  const capacityMap = calendarMode && config ? collectMenuCapacities(config) : {};
  const needCapacity = capacityCheckKeys.some((k) => !!capacityMap[k]);
  // カレンダーの空き（local では見ない）
  const calendarStore = getAppEnvironment() !== 'local' && (slotChanged || duration > oldDuration) ? store : null;

  let fits = true;
  if (calendarMode && config && (calendarStore || needCapacity)) {
    const withNew = {
      ...reservation,
      ...(menus.length > 0 ? { selected_menus: menus, selected_options: options } : {}),
      customer_info: { ...asRecord(reservation.customer_info), total_duration: duration },
    };
    const ctx: ChangeSlotContext = calendarStore
      ? await buildSlotContext(calendarStore, withNew, config, date, date, capacityCheckKeys)
      : {
          // 枠数だけを確かめる（カレンダーの予定は見ない）
          cs: config.calendar_settings,
          durationMinutes: duration,
          events: undefined,
          staffMode: false,
          capacity: resolveMaxConcurrentEvents(config.calendar_settings),
          menuCapacity: await loadChangeMenuCapacity(input.storeId, withNew, config, date, date, capacityCheckKeys),
        };
    const free = isSlotFreeByEvents(ctx, date, time);
    if (!calendarStore) {
      fits = free;
    } else if (slotChanged) {
      fits = free && listChangeWindowDates(config.calendar_settings, now).includes(date) && isSlotBookableForSettings(ctx.cs, { date, time, durationMinutes: duration, now });
    } else {
      // 日時はそのまま: 受付期間などは見直さず、延びたぶんが営業時間と次の予定に収まるかだけを見る
      const [y, m, d] = date.split('-').map(Number);
      const { hours } = dayBusinessHours(ctx.cs, date, new Date(Date.UTC(y, m - 1, d)).getUTCDay());
      const startMin = Number(time.slice(0, 2)) * 60 + Number(time.slice(3, 5));
      const closeMatch = /^(\d{1,2}):(\d{2})/.exec(String(hours?.close || ''));
      const closeMin = closeMatch ? Number(closeMatch[1]) * 60 + Number(closeMatch[2]) : null;
      const exceedsClose = closeMin !== null && !(ctx.cs?.allow_exceed_business_hours || false) && startMin + duration > closeMin;
      fits = free && !exceedsClose && startMin + duration < 24 * 60;
    }
  }
  if (input.checkOnly) return { ok: true, fits };
  if (!fits) {
    return {
      ok: false,
      status: 409,
      code: 'slot_taken',
      error: slotChanged
        ? '申し訳ありません。選択された日時はご予約いただけません。別の日時をお選びください。'
        : '選んだメニューは、現在のお時間ではご予約いただけません。日時をお選びください。',
    };
  }

  // 回数券を使っている予約: 期限より後の日には変えられない。メニューを変えて使えるメニューでなくなったら、回数を戻して回数券なしの予約にする
  const ticketService = await import('@/lib/ticket-booking-service');
  if (slotChanged) {
    const ticketBlocker = await ticketService.ticketDateChangeBlocker(input.storeId, reservation, date);
    if (ticketBlocker) return { ok: false, status: 409, error: ticketBlocker, code: 'change_not_allowed' };
  }
  const nextTicketUse = await ticketService.ticketUseAfterMenuChange(input.storeId, reservation, menus).catch(() => null);
  const returnTicket = async () => {
    if (nextTicketUse?.status === 'returned') await ticketService.returnTicketForReservation(input.storeId, reservation.id, nextTicketUse.ticket_id, 'メニューの変更で戻しました');
  };

  const first = menus[0] || {};
  const oldInfo = asRecord(reservation.customer_info);
  const keptNominationFee = reservationNominationFee(reservation);
  const customerInfo = {
    ...oldInfo,
    ...(nextTicketUse ? { ticket_use: nextTicketUse } : {}),
    total_duration: duration,
    // 指名料のある予約は、指名料（予約時のまま）を必ず含めた金額にする（古い HTML のフォームは指名料を知らないため）
    total_price: keptNominationFee > 0
      ? sumOf(menus, 'price') + sumOf(options, 'price') + keptNominationFee
      : (Number.isFinite(Number(input.totalPrice)) ? Number(input.totalPrice) : sumOf(menus, 'price') + sumOf(options, 'price')),
    custom_fields: { ...asRecord(oldInfo.custom_fields), ...asRecord(input.customFields) },
    custom_fields_labeled: { ...asRecord(oldInfo.custom_fields_labeled), ...asRecord(input.customFieldsLabeled) },
  };
  const message = typeof input.message === 'string' && input.message.trim() ? input.message.trim().slice(0, 2000) : null;
  const patch: Record<string, unknown> = {
    selected_menus: menus,
    selected_options: options,
    menu_name: String(first.menu_name || first.name || '未選択'),
    submenu_name: first.submenu_name ? String(first.submenu_name) : null,
    customer_info: customerInfo,
    ...(message ? { message } : {}),
    ...(slotChanged ? { reservation_date: date, reservation_time: time } : {}),
  };

  if (getAppEnvironment() === 'local') {
    const all = readLocalReservations();
    const i = all.findIndex((r) => r && r.id === reservation.id);
    if (i < 0) return { ok: false, status: 404, error: '予約が見つかりません' };
    all[i] = { ...all[i], ...patch, updated_at: new Date().toISOString() };
    fs.writeFileSync(RESERVATIONS_FILE, JSON.stringify(all, null, 2));
    await returnTicket();
    return { ok: true, fits: true, reservation: all[i] };
  }

  const adminClient = createAdminClient();
  if (!adminClient || !store || !config) return { ok: false, status: 500, error: 'メニューを変更できませんでした。時間をおいてもう一度お試しください。' };
  const updated = await applyReservationChange(adminClient, store, reservation, config, patch);
  if (!updated) return { ok: false, status: 500, error: 'メニューを変更できませんでした。時間をおいてもう一度お試しください。' };
  await returnTicket();
  return { ok: true, fits: true, reservation: updated };
}

/** 空き状況 API 用: 変更元の予約のカレンダー予定 ID（その予定を除いて空きを見せる）。無ければ null */
export async function getChangeExcludeEventId(storeId: string, reservationId: string | null | undefined): Promise<string | null> {
  if (!reservationId || getAppEnvironment() === 'local') return null;
  try {
    const adminClient = createAdminClient();
    if (!adminClient) return null;
    const { data } = await (adminClient as any)
      .from('reservations')
      .select('google_calendar_event_id')
      .eq('id', reservationId)
      .eq('store_id', storeId)
      .neq('status', 'cancelled')
      .maybeSingle();
    return data?.google_calendar_event_id || null;
  } catch {
    return null;
  }
}
