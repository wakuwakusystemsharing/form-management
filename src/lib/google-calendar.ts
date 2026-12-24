import { google, type calendar_v3 } from 'googleapis';
import { busyCalendarIdsFromEvents, withoutBirthdayEvents, type CalendarEventLike } from './staff-availability';
import { createAdminClient } from './supabase';
import { decryptRefreshToken } from './google-calendar-token';
import { getServiceAccountCredentials } from './google-service-account';
import { formatTotalPrice, formatYenRange, priceSpread } from './price-range';

const GOOGLE_CALENDAR_SCOPES = [
  'https://www.googleapis.com/auth/calendar',
  'https://www.googleapis.com/auth/calendar.acls'
];

/**
 * 店舗用カレンダー作成時に常に writer で共有する Google アカウント（サービス運用用）。
 * このメールで Google Calendar にログインすると「カレンダーを追加」で表示・編集できる。
 */
const DEFAULT_CALENDAR_SHARE_EMAIL = 'wakuwakusystemsharing@gmail.com';

async function getOAuthClientCredentials(): Promise<{ clientId: string; clientSecret: string } | null> {
  if (process.env.GOOGLE_OAUTH_CLIENT_ID && process.env.GOOGLE_OAUTH_CLIENT_SECRET) {
    return {
      clientId: process.env.GOOGLE_OAUTH_CLIENT_ID,
      clientSecret: process.env.GOOGLE_OAUTH_CLIENT_SECRET
    };
  }
  const adminClient = createAdminClient();
  if (!adminClient) return null;
  const { data: rows, error } = await (adminClient as any)
    .from('admin_settings')
    .select('key, value')
    .in('key', ['google_oauth_client_id', 'google_oauth_client_secret']);
  if (error || !rows?.length) return null;
  const map = (rows as { key: string; value: string | null }[]).reduce(
    (acc, r) => {
      acc[r.key] = r.value || '';
      return acc;
    },
    {} as Record<string, string>
  );
  const clientId = map.google_oauth_client_id?.trim();
  const clientSecret = map.google_oauth_client_secret?.trim();
  if (!clientId || !clientSecret) return null;
  return { clientId, clientSecret };
}

async function getServiceAccountCalendarClient() {
  const credentials = await getServiceAccountCredentials();
  if (!credentials) return null;

  const auth = new google.auth.JWT({
    email: credentials.client_email,
    key: credentials.private_key,
    scopes: GOOGLE_CALENDAR_SCOPES
  });

  return google.calendar({ version: 'v3', auth });
}

/**
 * Returns Calendar API client for the store. Uses store OAuth when store has google_calendar_source = 'store_oauth',
 * otherwise uses the service account client.
 */
export async function getCalendarClientForStore(storeId: string): Promise<ReturnType<typeof google.calendar> | null> {
  const adminClient = createAdminClient();
  if (!adminClient) return null;

  const { data: store, error } = await (adminClient as any)
    .from('stores')
    .select('google_calendar_source, google_calendar_refresh_token')
    .eq('id', storeId)
    .single();

  if (error || !store) return null;
  if (store.google_calendar_source === 'store_oauth' && store.google_calendar_refresh_token) {
    const creds = await getOAuthClientCredentials();
    if (!creds) return null;
    const refreshToken = decryptRefreshToken(store.google_calendar_refresh_token);
    if (!refreshToken) return null;
    const oauth2 = new google.auth.OAuth2(creds.clientId, creds.clientSecret, 'https://localhost/callback');
    oauth2.setCredentials({ refresh_token: refreshToken });
    return google.calendar({ version: 'v3', auth: oauth2 });
  }
  return getServiceAccountCalendarClient();
}

/**
 * Returns Calendar API client. When storeId is provided and the store uses store_oauth, uses that store's OAuth client; otherwise uses service account.
 */
async function getCalendarClient(storeId?: string) {
  if (storeId) {
    const client = await getCalendarClientForStore(storeId);
    if (client) return client;
  }
  return getServiceAccountCalendarClient();
}

function buildMenuLines(selectedMenus: Array<Record<string, any>> | undefined) {
  const menus = selectedMenus || [];
  return menus
    .map(menu => {
      const parts = [menu.category_name, menu.menu_name, menu.submenu_name]
        .map(v => (typeof v === 'string' ? v.trim() : ''))
        .filter(Boolean);
      return parts.join(' > ');
    })
    .filter(Boolean);
}

function calculateDurationMinutes(
  selectedMenus: Array<Record<string, any>> | undefined,
  selectedOptions: Array<Record<string, any>> | undefined
) {
  const menuMinutes = (selectedMenus || []).reduce((sum, menu) => sum + (menu.duration || 0), 0);
  const optionMinutes = (selectedOptions || []).reduce((sum, opt) => sum + (opt.duration || 0), 0);
  const total = menuMinutes + optionMinutes;
  return total > 0 ? total : 60;
}

function calculateTotalPrice(
  selectedMenus: Array<Record<string, any>> | undefined,
  selectedOptions: Array<Record<string, any>> | undefined
) {
  const menuYen = (selectedMenus || []).reduce((sum, menu) => sum + (menu.price || 0), 0);
  const optionYen = (selectedOptions || []).reduce((sum, opt) => sum + (opt.price || 0), 0);
  return menuYen + optionYen;
}

/**
 * 店舗用 Google カレンダーを作成し、指定メールとデフォルト運用アカウントに共有する。
 * @param storeName カレンダー名に使う店舗名
 * @param shareWithEmail 追加で共有するメール（例: 店舗オーナー）。省略時はデフォルト共有のみ。
 * @returns 作成したカレンダーID。共有に失敗してもIDは返す。
 */
export async function createStoreCalendar(storeName: string, shareWithEmail?: string | null) {
  const calendar = await getCalendarClient();
  if (!calendar) {
    throw new Error('Google Calendar APIの認証情報が設定されていません');
  }

  const response = await calendar.calendars.insert({
    requestBody: {
      summary: `予約 - ${storeName}`,
      timeZone: 'Asia/Tokyo'
    }
  });

  const calendarId = response.data.id || null;
  if (!calendarId) return null;

  const emailsToShare = new Set<string>([DEFAULT_CALENDAR_SHARE_EMAIL]);
  if (shareWithEmail && shareWithEmail.trim()) {
    emailsToShare.add(shareWithEmail.trim());
  }

  for (const email of emailsToShare) {
    try {
      await calendar.acl.insert({
        calendarId,
        requestBody: {
          role: 'writer',
          scope: { type: 'user', value: email }
        }
      });
    } catch (aclError) {
      console.error(`[GoogleCalendar] ACL insert failed for ${email}:`, aclError);
      // 共有失敗でもカレンダー作成は成功として扱う
    }
  }

  return calendarId;
}

export async function listCalendarEvents(
  calendarId: string,
  startIso: string,
  endIso: string,
  storeId?: string
) {
  const calendar = await getCalendarClient(storeId);
  if (!calendar) {
    throw new Error('Google Calendar APIの認証情報が設定されていません');
  }

  const response = await calendar.events.list({
    calendarId,
    timeMin: startIso,
    timeMax: endIso,
    singleEvents: true,
    orderBy: 'startTime'
  });

  // Google が自動で入れる誕生日の予定は、空きの判定にも表示にも使わない（その日が丸 1 日 ✕ になるため）
  return withoutBirthdayEvents(response.data.items);
}

/**
 * 期間内の予定をすべて取得する（ページをたどる）。listCalendarEvents は 1 ページ（最大 250 件）しか返さないため、
 * 数週間ぶんの空きをまとめて見るとき（LINE の「予約を変更」）はこちらを使う
 */
export async function listCalendarEventsAll(
  calendarId: string,
  startIso: string,
  endIso: string,
  storeId?: string
) {
  const calendar = await getCalendarClient(storeId);
  if (!calendar) {
    throw new Error('Google Calendar APIの認証情報が設定されていません');
  }
  const items: calendar_v3.Schema$Event[] = [];
  let pageToken: string | undefined;
  for (let page = 0; page < 20; page++) {
    const response = await calendar.events.list({
      calendarId,
      timeMin: startIso,
      timeMax: endIso,
      singleEvents: true,
      orderBy: 'startTime',
      maxResults: 2500,
      pageToken,
    });
    items.push(...withoutBirthdayEvents(response.data.items));
    pageToken = response.data.nextPageToken || undefined;
    if (!pageToken) break;
  }
  return items;
}

/**
 * 汎用のカレンダーイベント作成（外部予約メール連携用）。
 * createReservationEvent はフォーム予約専用の説明文を組み立てるため、
 * タイトル・説明・開始/終了を呼び出し側で自由に指定したい用途はこちらを使う。
 * @returns 作成したイベントID（失敗時は null）
 */
export async function createGenericCalendarEvent(
  params: {
    calendarId: string;
    title: string;
    description: string;
    startIso: string;  // 例: '2026-07-18T14:40:00+09:00'
    endIso: string;
  },
  storeId?: string
): Promise<string | null> {
  const calendar = await getCalendarClient(storeId);
  if (!calendar) {
    throw new Error('Google Calendar APIの認証情報が設定されていません');
  }
  const response = await calendar.events.insert({
    calendarId: params.calendarId,
    requestBody: {
      summary: params.title,
      description: params.description,
      start: { dateTime: params.startIso, timeZone: 'Asia/Tokyo' },
      end: { dateTime: params.endIso, timeZone: 'Asia/Tokyo' },
    },
  });
  return response.data.id || null;
}

/**
 * 複数カレンダーの指定時間帯の空きを一括照会し、「埋まっている」カレンダーIDの集合を返す。
 * freeBusy API を使うため1リクエストで済む（スタッフ選択の指名なし割当・直前再チェック用）。
 * 照会エラーになったカレンダーは安全側（埋まっている扱い）にする。
 */
export async function getBusyCalendars(
  calendarIds: string[],
  startIso: string,
  endIso: string,
  storeId?: string
): Promise<Set<string>> {
  const busy = new Set<string>();
  if (calendarIds.length === 0) return busy;
  const calendar = await getCalendarClient(storeId);
  if (!calendar) {
    throw new Error('Google Calendar APIの認証情報が設定されていません');
  }
  const response = await calendar.freebusy.query({
    requestBody: {
      timeMin: startIso,
      timeMax: endIso,
      items: calendarIds.map((id) => ({ id })),
    },
  });
  const calendars = response.data.calendars || {};
  for (const id of calendarIds) {
    const info = (calendars as Record<string, { busy?: unknown[]; errors?: unknown[] }>)[id];
    if (!info) {
      busy.add(id); // 情報が返らないカレンダーは安全側で埋まっている扱い
      continue;
    }
    if ((info.errors || []).length > 0 || (info.busy || []).length > 0) {
      busy.add(id);
    }
  }
  return busy;
}

/**
 * 予約枠と重なる予定があるカレンダー ID の集合を「予定一覧（events.list）」で求める。
 * getBusyCalendars（freeBusy）は Google カレンダーの終日予定（既定で「予定なし」扱い）を
 * 返さないため、スタッフの空き再確認にはこちらを使う（終日予定は JST の 1 日全体を埋まり扱い）。
 * 取得に失敗したカレンダーは安全側で埋まり扱い。認証情報が無いときは例外。
 */
export async function getBusyCalendarsByEvents(
  calendarIds: string[],
  slotStart: Date,
  slotEnd: Date,
  storeId?: string
): Promise<Set<string>> {
  if (calendarIds.length === 0) return new Set();
  const calendar = await getCalendarClient(storeId);
  if (!calendar) {
    throw new Error('Google Calendar APIの認証情報が設定されていません');
  }
  // 終日予定（start.date）も timeMin / timeMax に重なれば返る
  const eventsByCalendar: Record<string, CalendarEventLike[] | null> = {};
  await Promise.all(
    calendarIds.map(async (id) => {
      try {
        const response = await calendar.events.list({
          calendarId: id,
          timeMin: slotStart.toISOString(),
          timeMax: slotEnd.toISOString(),
          singleEvents: true,
          orderBy: 'startTime',
          maxResults: 250,
        });
        eventsByCalendar[id] = withoutBirthdayEvents(response.data.items) as CalendarEventLike[];
      } catch (e) {
        console.error(`[GoogleCalendar] events.list failed (calendar=${id}):`, e instanceof Error ? e.message : e);
        eventsByCalendar[id] = null;
      }
    })
  );
  return busyCalendarIdsFromEvents(eventsByCalendar, slotStart, slotEnd);
}

/**
 * 予約枠に掛かる店舗カレンダーの予定を返す（「同時刻に埋まるイベント数」の送信時の再確認用）。
 * 数えるのは呼び出し側: 複数のカレンダーを見るときは予定をまとめてから `peakEventsInSlot` に渡す
 * （カレンダーごとの件数を足すと、時間がずれている予定も同時として数えてしまう）。
 * 取得に失敗したら例外を投げる（呼び出し側で「確認できない = 止める」を判断）。
 */
export async function listStoreCalendarEventsInSlot(
  calendarId: string,
  slotStart: Date,
  slotEnd: Date,
  storeId?: string
): Promise<CalendarEventLike[]> {
  const calendar = await getCalendarClient(storeId);
  if (!calendar) {
    throw new Error('Google Calendar APIの認証情報が設定されていません');
  }
  const response = await calendar.events.list({
    calendarId,
    timeMin: slotStart.toISOString(),
    timeMax: slotEnd.toISOString(),
    singleEvents: true,
    orderBy: 'startTime',
    maxResults: 250,
  });
  return withoutBirthdayEvents(response.data.items) as CalendarEventLike[];
}

export interface ReservationEventParams {
  calendarId: string;
  reservationDate: string;
  reservationTime: string;
  customerName: string;
  customerPhone: string;
  lineUserId?: string | null;
  lineDisplayName?: string | null;
  message?: string | null;
  visitCount?: string | null;
  preferredDate2?: string | null;
  preferredTime2?: string | null;
  preferredDate3?: string | null;
  preferredTime3?: string | null;
  selectedMenus?: Array<Record<string, any>>;
  selectedOptions?: Array<Record<string, any>>;
  gender?: string | null;
  coupon?: string | null;
  customFields?: Record<string, string> | null;
  // Google Calendar の colorId '1'〜'11'。未指定はカレンダーの既定色
  eventColorId?: string | null;
  // 担当スタッフ名（スタッフ選択機能。イベントタイトルと説明文に含める）
  staffName?: string | null;
  // 追加所要時間（分）。ご来店回数の「＋◯◯分」などをイベントの長さに加算する
  extraDurationMinutes?: number | null;
  // 所要時間（分）を直接指定する（管理画面からの予約内容編集で終了時刻を指定したとき）
  durationMinutesOverride?: number | null;
  // 宿泊予約（booking_mode = 'stay'）: 終了はチェックアウト日のチェックアウト時刻。説明文はチェックイン / アウト / 泊数 / 人数 / 料金
  stay?: {
    checkoutDate: string;     // "YYYY-MM-DD"
    checkOutTime: string;     // "10:00"
    nights: number;
    guestText?: string | null;
    priceText?: string | null;
  } | null;
}

/**
 * 予約イベントの本文（タイトル・開始/終了・説明文）を組み立てる。
 * 作成（insert）と更新（patch）で同じ内容になるよう共通化
 */
function buildReservationEventBody(params: ReservationEventParams) {
  const extraMinutes = typeof params.extraDurationMinutes === 'number' && params.extraDurationMinutes > 0
    ? Math.floor(params.extraDurationMinutes)
    : 0;
  const durationMinutes = (typeof params.durationMinutesOverride === 'number' && params.durationMinutesOverride > 0)
    ? Math.floor(params.durationMinutesOverride)
    : calculateDurationMinutes(params.selectedMenus, params.selectedOptions) + extraMinutes;
  const totalPrice = calculateTotalPrice(params.selectedMenus, params.selectedOptions);
  const startDate = new Date(`${params.reservationDate}T${params.reservationTime}:00+09:00`);
  const stay = params.stay || null;
  const endDate = stay
    ? new Date(`${stay.checkoutDate}T${stay.checkOutTime}:00+09:00`)
    : new Date(startDate.getTime() + durationMinutes * 60 * 1000);

  const menuLines = buildMenuLines(params.selectedMenus);
  const menuText = menuLines.map(line => `・${line}`).join('\n');

  // 希望日時セクション（宿泊予約はチェックイン / チェックアウト / 泊数 / 人数 / 料金）
  const dateTimeLines: string[] = [];
  if (stay) {
    dateTimeLines.push(`≪チェックイン≫ ${params.reservationDate} ${params.reservationTime}`);
    dateTimeLines.push(`≪チェックアウト≫ ${stay.checkoutDate} ${stay.checkOutTime}`);
    dateTimeLines.push(`≪泊数≫ ${stay.nights}泊`);
    if (stay.guestText) dateTimeLines.push(`≪宿泊人数≫ ${stay.guestText}`);
    if (stay.priceText) dateTimeLines.push(`≪宿泊料金≫ ${stay.priceText}`);
  } else {
    dateTimeLines.push(`≪第一希望≫ ${params.reservationDate} ${params.reservationTime}`);
    if (params.preferredDate2 && params.preferredTime2) {
      dateTimeLines.push(`≪第二希望≫ ${params.preferredDate2} ${params.preferredTime2}`);
    }
    if (params.preferredDate3 && params.preferredTime3) {
      dateTimeLines.push(`≪第三希望≫ ${params.preferredDate3} ${params.preferredTime3}`);
    }
  }

  // セクションごとに組み立て、空のセクションはスキップ
  const sections: string[] = [];
  sections.push(dateTimeLines.join('\n'));

  const customerLines = [`≪お名前≫ ${params.customerName}`];
  if (params.lineDisplayName && params.lineDisplayName !== params.customerName) {
    customerLines.push(`≪LINE名≫ ${params.lineDisplayName}`);
  }
  customerLines.push(`≪電話番号≫ ${params.customerPhone}`);
  if (params.visitCount) {
    customerLines.push(`≪ご来店回数≫ ${params.visitCount}`);
  }
  if (params.staffName) {
    customerLines.push(`≪担当スタッフ≫ ${params.staffName}`);
  }
  sections.push(customerLines.join('\n'));

  if (menuText) {
    sections.push(`≪メニュー≫\n${menuText}`);
  }

  if (params.selectedOptions && params.selectedOptions.length > 0) {
    const optionLines = params.selectedOptions.map((opt: any) => {
      const name = opt.option_name || '';
      const priceText = Math.max(opt.price || 0, opt.price_max || 0) > 0 ? ` ${formatYenRange(opt.price, opt.price_max)}` : '';
      const durationText = (opt.duration || 0) > 0 ? ` (${opt.duration}分)` : '';
      return `・${name}${priceText}${durationText}`;
    }).join('\n');
    sections.push(`≪オプション≫\n${optionLines}`);
  }

  const totalLines: string[] = [];
  if (totalPrice > 0) totalLines.push(`≪合計金額≫ ${formatTotalPrice(totalPrice, priceSpread(params.selectedMenus, params.selectedOptions))}`);
  if (durationMinutes > 0) totalLines.push(`≪合計時間≫ ${durationMinutes}分`);
  if (totalLines.length > 0) sections.push(totalLines.join('\n'));

  const extraLines: string[] = [];
  if (params.gender) extraLines.push(`≪性別≫ ${params.gender}`);
  if (params.coupon) extraLines.push(`≪クーポン≫ ${params.coupon}`);
  extraLines.push(`≪メッセージ≫ ${params.message?.trim() || 'なし'}`);
  sections.push(extraLines.join('\n'));

  if (params.customFields) {
    const customLines = Object.entries(params.customFields)
      .filter(([, value]) => value && String(value).trim())
      .map(([key, value]) => `≪${key}≫ ${value}`);
    if (customLines.length > 0) sections.push(customLines.join('\n'));
  }

  const description = sections.join('\n\n');

  return {
    summary: stay
      ? `宿泊: ${params.customerName}（${stay.nights}泊${stay.guestText ? `・${stay.guestText}` : ''}）`
      : `予約: ${params.customerName}${params.staffName ? `（担当: ${params.staffName}）` : ''}`,
    start: {
      dateTime: startDate.toISOString(),
      timeZone: 'Asia/Tokyo'
    },
    end: {
      dateTime: endDate.toISOString(),
      timeZone: 'Asia/Tokyo'
    },
    description,
    location: params.lineUserId || undefined,
    colorId: params.eventColorId || undefined
  };
}

export async function createReservationEvent(
  params: ReservationEventParams,
  storeId?: string
) {
  const calendar = await getCalendarClient(storeId);
  if (!calendar) {
    throw new Error('Google Calendar APIの認証情報が設定されていません');
  }

  const response = await calendar.events.insert({
    calendarId: params.calendarId,
    requestBody: buildReservationEventBody(params)
  });

  return response.data.id || null;
}

/**
 * 既存の予約イベントを更新する（予約内容の編集用）。
 * タイトル・開始/終了時刻・説明文を作成時と同じ形式で作り直して patch する
 */
export async function updateReservationEvent(
  eventId: string,
  params: ReservationEventParams,
  storeId?: string
) {
  const calendar = await getCalendarClient(storeId);
  if (!calendar) {
    throw new Error('Google Calendar APIの認証情報が設定されていません');
  }

  await calendar.events.patch({
    calendarId: params.calendarId,
    eventId,
    requestBody: buildReservationEventBody(params)
  });
}

/** 予定を 1 件読む（無い・読めないときは null） */
export async function getCalendarEvent(calendarId: string, eventId: string, storeId?: string): Promise<calendar_v3.Schema$Event | null> {
  const calendar = await getCalendarClient(storeId);
  if (!calendar) {
    throw new Error('Google Calendar APIの認証情報が設定されていません');
  }
  try {
    const response = await calendar.events.get({ calendarId, eventId });
    return response.data || null;
  } catch (e) {
    const code = (e as { code?: number | string })?.code;
    if (code === 404 || code === 410 || code === '404' || code === '410') return null;
    throw e;
  }
}

/** 予定を言葉で探す（カレンダータブの検索。くり返しの予定は 1 回ずつ。開始の早い順に max 件まで） */
export async function searchCalendarEventsByText(calendarId: string, q: string, startIso: string, endIso: string, storeId?: string, max = 50): Promise<calendar_v3.Schema$Event[]> {
  const calendar = await getCalendarClient(storeId);
  if (!calendar) {
    throw new Error('Google Calendar APIの認証情報が設定されていません');
  }
  const response = await calendar.events.list({ calendarId, q, timeMin: startIso, timeMax: endIso, singleEvents: true, orderBy: 'startTime', maxResults: max });
  return response.data.items || [];
}

/** 予定を作る（カレンダータブの「予定を入れる」。本文は src/lib/calendar-events.ts の buildGoogleEventBody） */
export async function insertCalendarEvent(calendarId: string, requestBody: calendar_v3.Schema$Event, storeId?: string): Promise<string | null> {
  const calendar = await getCalendarClient(storeId);
  if (!calendar) {
    throw new Error('Google Calendar APIの認証情報が設定されていません');
  }
  const response = await calendar.events.insert({ calendarId, requestBody });
  return response.data.id || null;
}

/** 予定の一部を書き換える（送らなかった項目はそのまま） */
export async function patchCalendarEvent(calendarId: string, eventId: string, requestBody: calendar_v3.Schema$Event, storeId?: string): Promise<void> {
  const calendar = await getCalendarClient(storeId);
  if (!calendar) {
    throw new Error('Google Calendar APIの認証情報が設定されていません');
  }
  await calendar.events.patch({ calendarId, eventId, requestBody });
}

export async function deleteCalendarEvent(
  calendarId: string,
  eventId: string,
  storeId?: string
) {
  const calendar = await getCalendarClient(storeId);
  if (!calendar) {
    throw new Error('Google Calendar APIの認証情報が設定されていません');
  }

  await calendar.events.delete({
    calendarId,
    eventId
  });
}
