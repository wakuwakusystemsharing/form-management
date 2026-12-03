/**
 * カレンダーの「予定」（予約以外の予定）のサーバー側の処理。純粋ロジックは src/lib/calendar-events.ts
 *
 * - 予定は Google カレンダーに保存する（このシステムの DB には保存しない）
 * - 画面から届くのはカレンダーの名札（ref）だけ。その店舗の一覧から引き直すので、ほかの店舗のカレンダーは読み書きできない
 * - 予約・外部予約の予定は、ここからは変更・削除できない（予約のほうの操作で変える）
 */
import { getAppEnvironment } from '@/lib/env';
import { createAdminClient } from '@/lib/supabase';
import { resolveStoreViewer } from '@/lib/store-access';
import { normalizeForm } from '@/lib/form-normalizer';
import { collectFormCalendarIds, resolveFormCalendar } from '@/lib/form-calendar';
import { getReservationFormName } from '@/lib/form-display-name';
import { collectStaffCalendars } from '@/lib/reservation-calendar';
import { resolveAdminVisibleOptions } from '@/lib/store-admin-tabs';
import { deleteCalendarEvent, getCalendarEvent, insertCalendarEvent, patchCalendarEvent, searchCalendarEventsByText } from '@/lib/google-calendar';
import { jstToday } from '@/lib/reservation-calendar';
import { normalizeExtraCalendars } from '@/lib/extra-calendars';
import {
  buildEventCalendars,
  buildGoogleEventBody,
  buildSeriesUpdateBody,
  describeGoogleEvent,
  eventSearchRange,
  matchesEventSearch,
  normalizeEventSearchQuery,
  sortEventSearchResults,
  EVENT_SEARCH_MAX_RESULTS,
  parseEventScope,
  eventEditBlocker,
  resolveEventCalendar,
  validateCalendarEventInput,
  type EventCalendar,
  type ExternalEventInfo,
  type GoogleEventDetail,
} from '@/lib/calendar-events';

export interface CalendarEventContext {
  /** 店舗のカレンダーの ID（無ければ空文字） */
  storeCalendarId: string;
  /** その店舗で予定を読み書きできるカレンダー（店舗 → フォームごと → スタッフ） */
  calendars: EventCalendar[];
  /** 予定を入れる・変更する を使えるか（admin_visible_options.calendar_events。運営は常に使える） */
  canEdit: boolean;
  /** 予定の中身を表示するか（admin_visible_options.calendar_event_titles。運営は常に表示） */
  showTitles: boolean;
  /** 表示するマイカレンダーを選べるか（admin_visible_options.calendar_extra + 店舗の Google アカウントで連携している店舗） */
  canManageExtra: boolean;
}

/** その店舗のカレンダーの一覧と、見ている人が使える機能を読む。店舗が無ければ null */
export async function loadCalendarEventContext(request: Request, storeId: string): Promise<CalendarEventContext | null> {
  const adminClient = createAdminClient();
  if (!adminClient) return null;
  const db = adminClient as any;
  const { data: store } = await db.from('stores').select('google_calendar_id, google_calendar_source, admin_visible_tabs, admin_visible_options').eq('id', storeId).maybeSingle();
  if (!store) return null;
  const storeCalendarId = typeof store.google_calendar_id === 'string' ? store.google_calendar_id : '';

  // フォームの設定が読めなくても、店舗のカレンダーは使えるようにする
  let rows: Array<{ id: string; config: unknown }> = [];
  try {
    const { data } = await db.from('reservation_forms').select('id, store_id, config').eq('store_id', storeId);
    rows = Array.isArray(data) ? data : [];
  } catch (e) {
    console.error('[calendar-events] フォームの設定の取得に失敗:', e instanceof Error ? e.message : e);
  }
  const forms = rows.map((row) => {
    try {
          const form = normalizeForm(row as any);
      return { id: row.id, config: form.config, name: getReservationFormName(form) };
    } catch {
      return null;
    }
  });
  const allowedFormCalendars = new Set(collectFormCalendarIds(forms.map((f) => f?.config ?? null), store));
  const formCalendars: Array<{ formId: string; formName: string; calendarId: string }> = [];
  for (const f of forms) {
    const fc = f ? resolveFormCalendar(f.config, store) : null;
    if (f && fc && allowedFormCalendars.has(fc.calendarId)) formCalendars.push({ formId: f.id, formName: f.name, calendarId: fc.calendarId });
  }
  const staffCalendars = collectStaffCalendars(rows.map((r) => r.config), { skipCalendarId: storeCalendarId || null });

  const viewer = await resolveStoreViewer(request, storeId);
  const options = resolveAdminVisibleOptions(store.admin_visible_tabs, store.admin_visible_options, viewer.viewer === 'upper');
  // 店舗のカレンダーで空きを見る予約フォーム（自分のマイカレンダーが無い / 店舗のカレンダーも数える）
  const storeFormNames: string[] = [];
  for (const f of forms) {
    if (!f) continue;
    const fc = resolveFormCalendar(f.config, store);
    if (!fc || fc.includeStore) storeFormNames.push(f.name);
  }
  // 追加で表示するマイカレンダー（選べる店舗だけ。列が未適用・読めないときは無いものとして扱う）
  const canManageExtra = options.calendar_extra && store.google_calendar_source === 'store_oauth';
  let extraCalendars: Array<{ key: string; calendarId: string; name: string }> = [];
  if (canManageExtra) {
    try {
      const { data, error } = await db.from('stores').select('calendar_view_calendars').eq('id', storeId).maybeSingle();
      if (!error) extraCalendars = normalizeExtraCalendars(data?.calendar_view_calendars).map((c) => ({ key: c.key, calendarId: c.id, name: c.name }));
    } catch {
      extraCalendars = [];
    }
  }
  return {
    storeCalendarId,
    calendars: buildEventCalendars({ storeCalendarId, formCalendars, staffCalendars, storeFormNames, extraCalendars }),
    canEdit: options.calendar_events,
    showTitles: options.calendar_event_titles,
    canManageExtra,
  };
}

/** 期間に掛かる外部予約（ホットペッパーなど）: Google カレンダーの予定の ID → 媒体とお名前。読めなければ空 */
export async function loadExternalEventMap(storeId: string, from: string, to: string): Promise<Map<string, ExternalEventInfo>> {
  const out = new Map<string, ExternalEventInfo>();
  const adminClient = createAdminClient();
  if (!adminClient) return out;
  try {
      const { data, error } = await (adminClient as any)
      .from('external_reservations')
      .select('source, customer_name, menu_text, staff_text, google_calendar_event_id, status, reservation_date')
      .eq('store_id', storeId)
      .not('google_calendar_event_id', 'is', null)
      .gte('reservation_date', from)
      .lte('reservation_date', to)
      .limit(2000);
    if (error) throw new Error(error.message);
    for (const row of Array.isArray(data) ? data : []) {
      if (typeof row.google_calendar_event_id !== 'string' || !row.google_calendar_event_id) continue;
      out.set(row.google_calendar_event_id, { source: String(row.source || ''), name: String(row.customer_name || ''), menu: String(row.menu_text || ''), staff: String(row.staff_text || '') });
    }
  } catch (e) {
    console.error('[calendar-events] 外部予約の取得に失敗:', e instanceof Error ? e.message : e);
  }
  return out;
}

export interface CalendarEventResult {
  status: number;
  body: Record<string, unknown>;
}

const fail = (status: number, error: string): CalendarEventResult => ({ status, body: { error } });

/** Google の失敗を、画面に出す文に直す */
function describeGoogleError(e: unknown): CalendarEventResult {
  const code = Number((e as { code?: number | string })?.code);
  console.error('[calendar-events] Google カレンダーの操作に失敗:', e instanceof Error ? e.message : e);
  if (code === 404 || code === 410) return fail(404, '予定が見つかりません。すでに削除されている可能性があります');
  if (code === 401 || code === 403) return fail(502, 'Google カレンダーに書き込めませんでした。カレンダーの連携（共有）の設定を確認してください');
  return fail(502, 'Google カレンダーの操作に失敗しました。時間をおいてもう一度お試しください');
}

async function prepare(request: Request, storeId: string, ref: unknown): Promise<{ error: CalendarEventResult } | { calendar: EventCalendar }> {
  if (getAppEnvironment() === 'local') return { error: fail(400, 'ローカル環境では Google カレンダーの予定を扱えません') };
  const ctx = await loadCalendarEventContext(request, storeId);
  if (!ctx) return { error: fail(404, '店舗が見つかりません') };
  if (!ctx.canEdit) return { error: fail(403, 'この店舗では、カレンダーから予定を入れる機能を使えません') };
  if (ctx.calendars.length === 0) return { error: fail(400, 'Google カレンダーが設定されていません') };
  const calendar = resolveEventCalendar(ctx.calendars, ref);
  if (!calendar) return { error: fail(400, '予定を入れるカレンダーを選んでください') };
  return { calendar };
}

/** その予定が、予約・外部予約から作られたものか */
async function eventOwner(storeId: string, eventId: string): Promise<{ isReservation: boolean; isExternal: boolean }> {
  const adminClient = createAdminClient();
  if (!adminClient) throw new Error('Supabase 接続エラー');
  const db = adminClient as any;
  const { data: rsv, error: rsvError } = await db.from('reservations').select('id').eq('store_id', storeId).eq('google_calendar_event_id', eventId).limit(1);
  if (rsvError) throw new Error(rsvError.message);
  let isExternal = false;
  try {
    const { data: ext } = await db.from('external_reservations').select('id').eq('store_id', storeId).eq('google_calendar_event_id', eventId).limit(1);
    isExternal = Array.isArray(ext) && ext.length > 0;
  } catch {
    // 外部予約のテーブルが無い環境では、外部予約は無いものとして扱う
  }
  return { isReservation: Array.isArray(rsv) && rsv.length > 0, isExternal };
}

/** 予定を入れる */
export async function createCalendarEvent(request: Request, storeId: string, raw: unknown): Promise<CalendarEventResult> {
  const input = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const checked = validateCalendarEventInput(input);
  if (!checked.ok) return fail(400, checked.error);
  const prepared = await prepare(request, storeId, input.ref);
  if ('error' in prepared) return prepared.error;
  try {
    const id = await insertCalendarEvent(prepared.calendar.calendarId, buildGoogleEventBody(checked.value, 'create'), storeId);
    if (!id) return fail(502, 'Google カレンダーに予定を作れませんでした');
    return { status: 200, body: { id, ref: prepared.calendar.ref } };
  } catch (e) {
    return describeGoogleError(e);
  }
}

async function loadEditableEvent(storeId: string, calendar: EventCalendar, eventId: string): Promise<{ error: CalendarEventResult } | { event: GoogleEventDetail }> {
  if (!eventId || eventId.length > 1024) return { error: fail(400, '予定の指定が正しくありません') };
  const [event, owner] = await Promise.all([getCalendarEvent(calendar.calendarId, eventId, storeId), eventOwner(storeId, eventId)]);
  const blocker = eventEditBlocker(event as GoogleEventDetail | null, owner);
  if (blocker) return { error: fail(event ? 409 : 404, blocker) };
  return { event: event as GoogleEventDetail };
}

/** 予定を変更する（届かなかったタイトル・メモはそのまま）。scope: 'all' = くり返しのすべて（タイトル・メモ・時刻だけ。日付は変えない） */
export async function updateCalendarEvent(request: Request, storeId: string, eventId: string, raw: unknown): Promise<CalendarEventResult> {
  const input = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const checked = validateCalendarEventInput(input);
  if (!checked.ok) return fail(400, checked.error);
  const prepared = await prepare(request, storeId, input.ref);
  if ('error' in prepared) return prepared.error;
  try {
    const loaded = await loadEditableEvent(storeId, prepared.calendar, eventId);
    if ('error' in loaded) return loaded.error;
    const masterId = parseEventScope(input.scope) === 'all' ? loaded.event.recurringEventId : null;
    if (masterId) {
      // くり返しのすべて: 元の予定（くり返しの親）を書き換える
      const master = await loadEditableEvent(storeId, prepared.calendar, masterId);
      if ('error' in master) return master.error;
      const series = buildSeriesUpdateBody(master.event, checked.value);
      if (!series.ok) return fail(400, series.error);
      await patchCalendarEvent(prepared.calendar.calendarId, masterId, series.body, storeId);
      return { status: 200, body: { id: eventId, ref: prepared.calendar.ref, scope: 'all' } };
    }
    // 変更では、くり返しの決まりは変えない
    const single = { ...checked.value };
    delete single.repeat;
    await patchCalendarEvent(prepared.calendar.calendarId, eventId, buildGoogleEventBody(single, 'update'), storeId);
    return { status: 200, body: { id: eventId, ref: prepared.calendar.ref } };
  } catch (e) {
    return describeGoogleError(e);
  }
}

/** 予定を消す。scope: 'all' = くり返しのすべて（元の予定ごと消す） */
export async function removeCalendarEvent(request: Request, storeId: string, eventId: string, ref: unknown, scope?: unknown): Promise<CalendarEventResult> {
  const prepared = await prepare(request, storeId, ref);
  if ('error' in prepared) return prepared.error;
  try {
    const loaded = await loadEditableEvent(storeId, prepared.calendar, eventId);
    if ('error' in loaded) return loaded.error;
    const masterId = parseEventScope(scope) === 'all' ? loaded.event.recurringEventId : null;
    if (masterId) {
      const master = await loadEditableEvent(storeId, prepared.calendar, masterId);
      if ('error' in master) return master.error;
      await deleteCalendarEvent(prepared.calendar.calendarId, masterId, storeId);
      return { status: 200, body: { ok: true, scope: 'all' } };
    }
    await deleteCalendarEvent(prepared.calendar.calendarId, eventId, storeId);
    return { status: 200, body: { ok: true } };
  } catch (e) {
    return describeGoogleError(e);
  }
}

/**
 * 予約以外の予定を、タイトル・メモで探す（1 か月前 〜 1 年先）。
 * - 返すのは、中身を見られる予定だけ（中身を表示しない設定の店舗では、このシステムから入れた予定だけ）
 * - 予約の予定・外部予約の予定・「営業日」の予定は返さない（予約は、予約の検索で探す）
 * - 読めなかったカレンダーがあっても、読めたぶんを返す（partial = true）
 */
export async function searchCalendarEvents(request: Request, storeId: string, rawQuery: unknown, now: Date = new Date()): Promise<CalendarEventResult> {
  const query = normalizeEventSearchQuery(rawQuery);
  if (!query) return fail(400, '探す言葉を入力してください');
  if (getAppEnvironment() === 'local') return { status: 200, body: { events: [], partial: false } };
  const ctx = await loadCalendarEventContext(request, storeId);
  if (!ctx) return fail(404, '店舗が見つかりません');
  if (ctx.calendars.length === 0 || (!ctx.canEdit && !ctx.showTitles)) return { status: 200, body: { events: [], partial: false } };

  const today = jstToday(now);
  const range = eventSearchRange(today);
  const results = await Promise.allSettled(
    ctx.calendars.map((c) => searchCalendarEventsByText(c.calendarId, query, `${range.from}T00:00:00+09:00`, `${range.to}T23:59:59+09:00`, storeId))
  );
  const found: Array<{ info: NonNullable<ReturnType<typeof describeGoogleEvent>>; label: string }> = [];
  let partial = false;
  results.forEach((r, i) => {
    if (r.status !== 'fulfilled') {
      partial = true;
      console.error('[calendar-events] 予定の検索に失敗:', r.reason instanceof Error ? r.reason.message : r.reason);
      return;
    }
    for (const ev of r.value as GoogleEventDetail[]) {
      if (!ev || ev.status === 'cancelled' || (ev.summary || '').includes('営業日')) continue;
      const info = describeGoogleEvent(ev, { ref: ctx.calendars[i].ref, showTitles: ctx.showTitles, canEdit: ctx.canEdit });
      if (info && matchesEventSearch(info, query)) found.push({ info, label: ctx.calendars[i].label });
    }
  });

  // 予約・外部予約から作られた予定は除く
  const ids = [...new Set(found.map((f) => f.info.id))];
  const owned = new Set<string>();
  const adminClient = createAdminClient();
  if (adminClient && ids.length > 0) {
    const db = adminClient as any;
    for (const table of ['reservations', 'external_reservations']) {
      try {
        const { data } = await db.from(table).select('google_calendar_event_id').eq('store_id', storeId).in('google_calendar_event_id', ids);
        for (const row of Array.isArray(data) ? data : []) if (row.google_calendar_event_id) owned.add(row.google_calendar_event_id);
      } catch {
        // 外部予約のテーブルが無い環境では、外部予約は無いものとして扱う
      }
    }
  }
  const events = sortEventSearchResults(
    found.filter((f) => !owned.has(f.info.id)).map((f) => ({ ...f.info, calendar: f.label })),
    today
  ).slice(0, EVENT_SEARCH_MAX_RESULTS);
  return { status: 200, body: { events, partial } };
}
