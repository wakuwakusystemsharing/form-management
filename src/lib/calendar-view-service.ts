/**
 * カレンダーのタブに出すマイカレンダーを選ぶ（サーバー側。純粋ロジックは src/lib/extra-calendars.ts）
 *
 * - 使えるのは、「カレンダーに表示するマイカレンダーを選ぶ」（admin_visible_options.calendar_extra）が ON で、
 *   店舗の Google アカウントで連携している店舗だけ（運営は、連携していれば常に使える）
 * - 画面には Google カレンダーの ID を返さない。名札（key = 店舗 ID とカレンダーの ID から作る）でやりとりする
 * - 選んだカレンダーは、見る・予定を入れるためのもの。予約フォームの空きの判定には使わない
 */
import { createHash } from 'crypto';
import { getAppEnvironment } from '@/lib/env';
import { createAdminClient } from '@/lib/supabase';
import { getCalendarClientForStore } from '@/lib/google-calendar';
import { loadCalendarEventContext, type CalendarEventResult } from '@/lib/calendar-events-service';
import { EXTRA_CALENDAR_NOTE, pickExtraCalendars, type CalendarChoice } from '@/lib/extra-calendars';

const fail = (status: number, error: string): CalendarEventResult => ({ status, body: { error } });

/** 名札（店舗ごとに変わる。カレンダーの ID は逆算できない） */
export function extraCalendarKey(storeId: string, calendarId: string): string {
  return createHash('sha256').update(`${storeId}\n${calendarId}`).digest('hex').slice(0, 16);
}

interface AccountCalendar {
  key: string;
  id: string;
  name: string;
  primary: boolean;
}

type Loaded = { error: CalendarEventResult } | { account: AccountCalendar[]; inUse: Map<string, string>; selectedIds: Set<string> };

async function load(request: Request, storeId: string): Promise<Loaded> {
  if (getAppEnvironment() === 'local') return { error: { status: 200, body: { available: false, reason: 'ローカル環境では Google カレンダーを扱えません', calendars: [] } } };
  const ctx = await loadCalendarEventContext(request, storeId);
  if (!ctx) return { error: fail(404, '店舗が見つかりません') };
  if (!ctx.canManageExtra) {
    return { error: { status: 200, body: { available: false, reason: 'この店舗では、表示するカレンダーを選ぶ機能を使えません（店舗の Google アカウントでカレンダーを連携している店舗で、運営が許可したときに使えます）', calendars: [] } } };
  }
  const client = await getCalendarClientForStore(storeId);
  if (!client) return { error: fail(502, 'Google カレンダーに接続できませんでした') };
  let items: Array<{ id?: string | null; summary?: string | null; primary?: boolean | null; accessRole?: string | null }> = [];
  try {
    items = (await client.calendarList.list({ maxResults: 250 })).data.items || [];
  } catch (e) {
    console.error('[calendar-view] カレンダーの一覧の取得に失敗:', e instanceof Error ? e.message : e);
    return { error: fail(502, 'Google カレンダーの一覧を取得できませんでした。Google カレンダーの連携を確認してください') };
  }
  // 予定を入れられるカレンダーだけ（見るだけのカレンダー = 祝日など は出さない）
  const account = items
    .filter((c) => c.id && (c.accessRole === 'writer' || c.accessRole === 'owner'))
    .map((c) => ({ key: extraCalendarKey(storeId, c.id as string), id: c.id as string, name: (c.summary || '').trim() || 'マイカレンダー', primary: c.primary === true }));
  const inUse = new Map<string, string>();
  const selectedIds = new Set<string>();
  for (const c of ctx.calendars) {
    if (c.kind === 'extra') selectedIds.add(c.calendarId);
    else inUse.set(c.calendarId, c.note || '');
  }
  return { account, inUse, selectedIds };
}

function toChoices(loaded: { account: AccountCalendar[]; inUse: Map<string, string>; selectedIds: Set<string> }): CalendarChoice[] {
  return loaded.account.map((c) => {
    const inUse = loaded.inUse.has(c.id);
    return { key: c.key, name: c.name, primary: c.primary, inUse, selected: inUse || loaded.selectedIds.has(c.id), note: inUse ? loaded.inUse.get(c.id) || '' : EXTRA_CALENDAR_NOTE };
  });
}

/** 連携中の Google アカウントのマイカレンダーの一覧（どれを画面に出しているか・どの予約フォームと連携しているか） */
export async function getCalendarChoices(request: Request, storeId: string): Promise<CalendarEventResult> {
  const loaded = await load(request, storeId);
  if ('error' in loaded) return loaded.error;
  return { status: 200, body: { available: true, calendars: toChoices(loaded) } };
}

/** 画面に出すマイカレンダーを保存する（keys = 名札の一覧。すでに使っているカレンダーは保存しない） */
export async function saveCalendarChoices(request: Request, storeId: string, keys: unknown): Promise<CalendarEventResult> {
  const loaded = await load(request, storeId);
  if ('error' in loaded) return loaded.error.status === 200 ? fail(403, String(loaded.error.body.reason || 'この店舗では使えません')) : loaded.error;
  const picked = pickExtraCalendars(keys, loaded.account, new Set(loaded.inUse.keys()));
  if (!picked.ok) return fail(400, picked.error);
  const adminClient = createAdminClient();
  if (!adminClient) return fail(500, 'Supabase 接続エラー');
  const { error } = await (adminClient as any).from('stores').update({ calendar_view_calendars: picked.value }).eq('id', storeId);
  if (error) {
    console.error('[calendar-view] 保存に失敗:', error.message);
    const missing = error.code === '42703' || error.code === 'PGRST204' || /calendar_view_calendars/.test(error.message || '');
    return fail(missing ? 503 : 500, missing ? 'マイグレーションがまだ適用されていません（運営にご連絡ください）' : '表示するカレンダーを保存できませんでした');
  }
  return { status: 200, body: { available: true, calendars: toChoices({ ...loaded, selectedIds: new Set(picked.value.map((c) => c.id)) }) } };
}
