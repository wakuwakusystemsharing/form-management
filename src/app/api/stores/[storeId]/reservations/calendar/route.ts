import { NextResponse } from 'next/server';
import fs from 'fs';
import path from 'path';
import { getAppEnvironment } from '@/lib/env';
import { createAdminClient } from '@/lib/supabase';
import { authorizeStoreAccess } from '@/lib/store-access';
import { fetchAllRows } from '@/lib/supabase-fetch-all';
import { listCalendarEventsAll } from '@/lib/google-calendar';
import { describeGoogleEvent, toEventTargets, type GoogleEventDetail } from '@/lib/calendar-events';
import { loadCalendarEventContext, loadExternalEventMap } from '@/lib/calendar-events-service';
import {
  STAY_LOOKBACK_DAYS,
  addDays,
  busyBlocksFromGoogle,
  reservationOverlapsRange,
  validateCalendarRange,
  type BusyBlock,
  type CalendarReservationInput,
} from '@/lib/reservation-calendar';

export const dynamic = 'force-dynamic';

const RESERVATIONS_FILE = path.join(process.cwd(), 'data', 'reservations.json');

type Row = CalendarReservationInput & { store_id?: string; google_calendar_event_id?: string | null };

function readLocalReservations(): Row[] {
  if (!fs.existsSync(RESERVATIONS_FILE)) return [];
  try {
    const parsed = JSON.parse(fs.readFileSync(RESERVATIONS_FILE, 'utf-8'));
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function sortRows(rows: Row[]): Row[] {
  return rows.sort((a, b) => {
    const da = String(a.reservation_date || '');
    const db = String(b.reservation_date || '');
    if (da !== db) return da < db ? -1 : 1;
    return String(a.reservation_time || '').localeCompare(String(b.reservation_time || ''));
  });
}

/**
 * GET /api/stores/{storeId}/reservations/calendar?from=YYYY-MM-DD&to=YYYY-MM-DD
 * 予約カレンダー用: その期間に掛かる予約（キャンセルを含む。宿泊はチェックアウト日まで）と、
 * 予約以外の予定（Google カレンダー）の灰色の帯を返す。期間は最大 62 日。
 *
 * - google: 'ok' = 予定を読めた / 'none' = カレンダー未設定（local を含む）/ 'error' = 読み込みに失敗（予約だけ返す）
 * - 予約以外の予定は、ふつうは時間だけを返す（タイトルなどの中身は返さない）。
 *   予定を入れる機能（calendar_events）か中身の表示（calendar_event_titles）を使う店舗では、帯に event（src/lib/calendar-events.ts の BusyEventInfo）を付ける。
 *   中身（タイトル・メモ）は、表示する設定の店舗と、このシステムから入れた予定だけ。外部予約（ホットペッパーなど）は媒体とお名前を付ける
 * - events: { can_edit, titles, targets } = 予定を入れられるか・中身を表示するか・入れる先のカレンダー（名札と名前。ID は返さない）
 * - staff=1（日表示のスタッフごとの列）: スタッフの Google カレンダーの予定を staff_busy（スタッフ名 → 帯）で返す。
 *   staff_google は 'ok' / 'none'（スタッフのカレンダーが無い）/ 'error'（1 つでも読めなかった）
 */
export async function GET(request: Request, { params }: { params: Promise<{ storeId: string }> }) {
  try {
    const { storeId } = await params;
    const auth = await authorizeStoreAccess(request, storeId);
    if (auth.response) return auth.response;

    const { searchParams } = new URL(request.url);
    const from = searchParams.get('from');
    const to = searchParams.get('to');
    const rangeError = validateCalendarRange(from, to);
    if (rangeError || !from || !to) {
      return NextResponse.json({ error: rangeError || '期間は YYYY-MM-DD 形式で指定してください' }, { status: 400 });
    }
    const headers = { 'Cache-Control': 'private, no-store' };
    // 宿泊は期間より前にチェックインした予約も掛かるので、少し前から読んでから絞り込む
    const readFrom = addDays(from, -STAY_LOOKBACK_DAYS);

    if (getAppEnvironment() === 'local') {
      const reservations = sortRows(readLocalReservations().filter((r) => r.store_id === storeId && reservationOverlapsRange(r, from, to)));
      return NextResponse.json({ from, to, reservations, busy: [], google: 'none', staff_busy: {}, staff_google: 'none', events: { can_edit: false, titles: false, targets: [], manage_calendars: false } }, { headers });
    }

    const adminClient = createAdminClient();
    if (!adminClient) return NextResponse.json({ error: 'Supabase 接続エラー' }, { status: 500 });

    const rows = await fetchAllRows<Row>((rangeFrom, rangeTo) =>
       
      (adminClient as any)
        .from('reservations')
        .select('*')
        .eq('store_id', storeId)
        .gte('reservation_date', readFrom)
        .lte('reservation_date', to)
        .order('reservation_date', { ascending: true })
        .order('id', { ascending: true })
        .range(rangeFrom, rangeTo)
    );
    const reservations = sortRows(rows.filter((r) => reservationOverlapsRange(r, from, to)));

    // 予約以外の予定（Google カレンダー）。読めなくても予約は返す
    let busy: BusyBlock[] = [];
    let google: 'ok' | 'none' | 'error' = 'none';
    // その店舗のカレンダー（店舗 → 予約フォームごとのマイカレンダー → スタッフ）と、見ている人が使える機能
    const ctx = await loadCalendarEventContext(request, storeId).catch((e) => {
      console.error('[API] reservations calendar: カレンダーの設定の取得に失敗:', e instanceof Error ? e.message : e);
      return null;
    });
    const canEdit = ctx?.canEdit === true;
    const showTitles = ctx?.showTitles === true;
    // 表示するマイカレンダーを選べる店舗では、どのカレンダーの予定かを帯に付ける（色・表示の切り替えのため。中身は設定どおり）
    const canManageExtra = ctx?.canManageExtra === true;
    const busyCalendars = (ctx?.calendars || []).filter((c) => c.kind !== 'staff');
    const staffCalendars = (ctx?.calendars || []).filter((c) => c.kind === 'staff');
    // このシステムの予約から作った予定は、予約として別に描くので除く（期間に掛からない予約のぶんも除くため、読んだ行すべてを見る）
    const reservationEventIds = rows.map((r) => r.google_calendar_event_id).filter((id): id is string => typeof id === 'string' && id.length > 0);
    // 外部予約メール連携（ホットペッパーなど）の予約は、媒体とお名前を出す
    const externalMap = busyCalendars.length > 0 ? await loadExternalEventMap(storeId, addDays(from, -1), to) : new Map();
    // 予定の中身を帯に付ける。予定を入れる機能も中身の表示も使わない店舗では、外部予約だけに付ける（ほかは今までどおり「予定あり」）
    const describeFor = (ref: string) => (ev: GoogleEventDetail) => {
      const external = ev.id ? externalMap.get(ev.id) || null : null;
      if (!canEdit && !showTitles && !canManageExtra && !external) return null;
      return describeGoogleEvent(ev, { ref, showTitles, canEdit, external });
    };
    const timeMin = `${from}T00:00:00+09:00`;
    const timeMax = `${addDays(to, 1)}T00:00:00+09:00`;
    if (busyCalendars.length > 0) {
      const results = await Promise.allSettled(busyCalendars.map((c) => listCalendarEventsAll(c.calendarId, timeMin, timeMax, storeId)));
      google = 'ok';
      results.forEach((result, i) => {
        if (result.status !== 'fulfilled') {
          // 1 つでも読めなければ「読み込めませんでした」と知らせる（読めたカレンダーの予定は出す）
          console.error('[API] reservations calendar: Google カレンダーの取得に失敗:', result.reason instanceof Error ? result.reason.message : result.reason);
          google = 'error';
          return;
        }
        busy = [...busy, ...busyBlocksFromGoogle(result.value as GoogleEventDetail[], { from, to, reservationEventIds, describe: describeFor(busyCalendars[i].ref) })];
      });
    }

    // スタッフごとの Google カレンダーの予定（日表示のスタッフごとの列で使う。頼まれたときだけ読む）
    const staffBusy: Record<string, BusyBlock[]> = {};
    let staffGoogle: 'ok' | 'none' | 'error' = 'none';
    if (searchParams.get('staff') === '1' && staffCalendars.length > 0) {
      const results = await Promise.allSettled(staffCalendars.map((c) => listCalendarEventsAll(c.calendarId, timeMin, timeMax, storeId)));
      staffGoogle = 'ok';
      results.forEach((result, i) => {
        if (result.status !== 'fulfilled') {
          console.error('[API] reservations calendar: スタッフのカレンダーの取得に失敗:', result.reason instanceof Error ? result.reason.message : result.reason);
          staffGoogle = 'error';
          return;
        }
        const blocks = busyBlocksFromGoogle(result.value as GoogleEventDetail[], { from, to, reservationEventIds, describe: describeFor(staffCalendars[i].ref) });
        for (const name of staffCalendars[i].names || []) staffBusy[name] = [...(staffBusy[name] || []), ...blocks];
      });
    }

    // 予定を入れる先（カレンダーの ID は返さない）。使えない店舗では空
    const events = { can_edit: canEdit && (ctx?.calendars.length || 0) > 0, titles: showTitles, targets: canEdit || showTitles || canManageExtra ? toEventTargets(ctx?.calendars || []) : [], manage_calendars: canManageExtra };

    return NextResponse.json({ from, to, reservations, busy, google, staff_busy: staffBusy, staff_google: staffGoogle, events }, { headers });
  } catch (error) {
    console.error('[API] reservations calendar error:', error);
    return NextResponse.json({ error: '予約カレンダーの取得に失敗しました' }, { status: 500 });
  }
}
