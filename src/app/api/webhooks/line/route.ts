import { NextRequest, NextResponse } from 'next/server';
import { reservationEventCalendarId } from '@/lib/form-calendar';
import { createAdminClient } from '@/lib/supabase';
import { phoneForReservationLimit } from '@/lib/reservation-limit';
import { parseRichMenuPostback } from '@/lib/line-rich-menu';
import { lineLoadingSecondsForEvent, startLineLoading } from '@/lib/line-loading';
import { resolveRichMenuReply } from '@/lib/line-rich-menu-service';
import { createReservationEvent, deleteCalendarEvent, listCalendarEvents } from '@/lib/google-calendar';
import { normalizeForm } from '@/lib/form-normalizer';
import { flexText } from '@/lib/flex-colored-text';
import { deleteCustomerVisitByReservation, recalculateCustomerStats } from '@/lib/customer-utils';
import { cancelFollowMessageForReservation, restoreFollowMessageForUser } from '@/lib/follow-message-repository';
import { buildCancelDeadlineMessage, buildCancelNotificationEmail, isCancelAllowed, resolveCancelRules, type CancelRules } from '@/lib/cancel-rules';
import { resolveStayCancelFee } from '@/lib/stay-reservation';
import { sendEmail } from '@/lib/email-sender';
import { resolveStoreNotificationEmails, sendToStoreRecipients } from '@/lib/store-notification-emails';
import { findLineFlexReplyForText, handleLineFlexPostback, listLineFlexAttachments, listLineFlexGreetingMessages } from '@/lib/line-flex-service';
import { handleBroadcastOptCommand } from '@/lib/broadcast-opt-out';
import { STAFF_REGISTER_KEYWORD } from '@/lib/store-digest';
import { handleStaffLineCommand } from '@/lib/store-digest-service';
import { scheduleCancelOpeningBroadcast } from '@/lib/broadcast-automation-service';
import { scheduleReservationNotify } from '@/lib/reservation-notify-service';
import { ensureFriendCustomer } from '@/lib/line-friend-customers';
import { LINE_SIGNATURE_HEADER, decideWebhookSignature } from '@/lib/line-signature';
import { getStoreLineSecret } from '@/lib/line-secret-repository';
import { scheduleChatAutoReplyEvents, scheduleChatInbound } from '@/lib/chat-service';
import { noteChatReply, runWithChatReplyLog, setChatReplyTarget } from '@/lib/chat-reply-log';
import { CHANGE_KEYWORD, MENU_CHANGE_MESSAGE_HEAD, isChangePostback } from '@/lib/reservation-change';
import { buildChangeMenuReply, buildMenuChangeDoneReply, handleChangePostback } from '@/lib/reservation-change-service';
import { WAITLIST_KEYWORD, WAITLIST_MESSAGE_HEAD, isWaitlistPostback } from '@/lib/waitlist';
import { TICKET_KEYWORD } from '@/lib/customer-ticket-line';
import { syncReservationTicket } from '@/lib/ticket-booking-service';
import { buildTicketListReply } from '@/lib/customer-ticket-line-service';
import { buildWaitlistListReply, buildWaitlistRegisteredReply, handleWaitlistPostback, scheduleWaitlistCheck } from '@/lib/waitlist-service';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type LineEvent = {
  replyToken?: string;
  type?: string;
  timestamp?: number;
  message?: { type?: string; text?: string };
  postback?: { data?: string };
  source?: { userId?: string };
};

/**
 * follow / unfollow イベントを反映:
 *   follow   → line_friend_flag=true, line_friend_added_at をセット（未設定時のみ）
 *   unfollow → line_friend_flag=false, line_blocked_at をセット（follow で消す）
 *
 * 同一 LINE ユーザーが複数の予約で複数の customers レコードを持っている可能性は
 * unique_customers_store_line_user により低いが、安全のため update で複数件対応する。
 */
async function applyFriendshipChange(
  adminClient: any,
  storeId: string,
  lineUserId: string,
  isFollow: boolean,
  timestampMs?: number
): Promise<void> {
  const update: Record<string, any> = { line_friend_flag: isFollow };
  if (isFollow) {
    update.line_friend_added_at = timestampMs
      ? new Date(timestampMs).toISOString()
      : new Date().toISOString();
  }

  // line_friend_added_at は未設定時のみ更新したいので、まず既存値を見て分岐
  const { data: existing } = await adminClient
    .from('customers')
    .select('id, line_friend_added_at')
    .eq('store_id', storeId)
    .eq('line_user_id', lineUserId);

  if (!existing || existing.length === 0) {
    return; // この store でまだ顧客レコード未作成 → 予約時に新規作成される
  }

  for (const row of existing) {
    const perRowUpdate: Record<string, any> = { line_friend_flag: isFollow };
    if (isFollow && !row.line_friend_added_at) {
      perRowUpdate.line_friend_added_at = update.line_friend_added_at;
    }
    // ブロック（友だち解除）の記録。配信タブは「解除の通知が来た人」だけを配信先から外す（未追加のまま記録が無い人は外さない）
    const blockedAt = isFollow ? null : timestampMs ? new Date(timestampMs).toISOString() : new Date().toISOString();
    const res = await adminClient.from('customers').update({ ...perRowUpdate, line_blocked_at: blockedAt }).eq('id', row.id);
    // line_blocked_at 列が未適用の環境では、従来どおり友だちフラグだけ更新する
    if (res?.error) await adminClient.from('customers').update(perRowUpdate).eq('id', row.id);
  }
}

function formatDate(dateStr: string): string {
  const [year, month, day] = dateStr.split('-');
  const d = new Date(parseInt(year), parseInt(month) - 1, parseInt(day));
  const weekdays = ['日', '月', '火', '水', '木', '金', '土'];
  return `${year}年${parseInt(month)}月${parseInt(day)}日（${weekdays[d.getDay()]}）`;
}

/** 予約の日時表示。宿泊予約（checkout_date あり）は「11/1(日) 〜 11/4(月) 3泊」 */
function reservationDateText(r: { reservation_date: string; reservation_time?: string | null; checkout_date?: string | null; stay_nights?: number | null }): string {
  if (r.checkout_date) {
    const nights = Number(r.stay_nights) || Math.max(1, Math.round((Date.parse(r.checkout_date) - Date.parse(r.reservation_date)) / 86400000));
    return `${formatDate(r.reservation_date)} 〜 ${formatDate(r.checkout_date)}（${nights}泊）`;
  }
  const timeMinutes = r.reservation_time ? formatTime(r.reservation_time) : '';
  const [h, m] = timeMinutes.split(':');
  const timeText = h && m ? `${parseInt(h)}時${parseInt(m)}分` : timeMinutes;
  return `${formatDate(r.reservation_date)} ${timeText}`;
}

function formatTime(timeStr: string): string {
  return timeStr.slice(0, 5);
}

function parseDateTimeString(str: string): Date | null {
  // "2026年03月25日 09:00" or "第一希望：2026年03月25日 09:00" 形式に対応
  const match = str.match(/(\d{4})年(\d{1,2})月(\d{1,2})日(?:（.）)?\s+(\d{1,2}):(\d{2})/);
  if (!match) return null;
  return new Date(
    parseInt(match[1], 10),
    parseInt(match[2], 10) - 1,
    parseInt(match[3], 10),
    parseInt(match[4], 10),
    parseInt(match[5], 10)
  );
}

function parseReservationForm(text: string) {
  const lines = text.split('\n');
  const details: {
    name?: string;
    phone?: string;
    menus: string[];
    visitCount?: string;
    course?: string;
    message?: string;
    dateTime?: Date | null;
    dateTime2?: Date | null;
    dateTime3?: Date | null;
    // 宿泊予約（booking_mode = 'stay'）
    checkOut?: Date | null;
    stayNights?: string;
    stayGuests?: string;
    stayPrice?: string;
    // 予約フォームで回数券を使った予約（《回数券》）
    ticket: string[];
  } = {
    ticket: [],
    menus: [],
  };

  // 新フォーマット（《ラベル》\n値）を検出
  const isNewFormat = text.includes('《お名前》');

  if (isNewFormat) {
    let pendingLabel = '';
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i].trim();
      if (!line) { pendingLabel = ''; continue; }

      if (line === '《お名前》') { pendingLabel = 'name'; }
      else if (line === '《電話番号》') { pendingLabel = 'phone'; }
      else if (line === '《メニュー》') { pendingLabel = 'menu'; }
      else if (line === '《ご来店回数》') { pendingLabel = 'visitCount'; }
      else if (line === '《メッセージ》') { pendingLabel = 'message'; }
      else if (line === '《第一希望日》' || line === '《希望日》' || line === '《チェックイン》') { pendingLabel = 'date1'; }
      else if (line === '《第二希望日》') { pendingLabel = 'date2'; }
      else if (line === '《第三希望日》') { pendingLabel = 'date3'; }
      else if (line === '《チェックアウト》') { pendingLabel = 'checkout'; }
      else if (line === '《泊数》') { pendingLabel = 'stayNights'; }
      else if (line === '《宿泊人数》') { pendingLabel = 'stayGuests'; }
      else if (line === '《宿泊料金》') { pendingLabel = 'stayPrice'; }
      else if (line === '《回数券》') { pendingLabel = 'ticket'; }
      else if (line.startsWith('【') || line.startsWith('《')) {
        pendingLabel = '';
      } else if (pendingLabel) {
        switch (pendingLabel) {
          case 'name': details.name = line; pendingLabel = ''; break;
          case 'phone': details.phone = line; pendingLabel = ''; break;
          case 'menu':
            // 次の《...》ラベル or 空行までの全行を累積（カンマ分割しないので ¥7,800 のような価格も壊れない）
            details.menus.push(line);
            break;
          case 'visitCount': details.visitCount = line; pendingLabel = ''; break;
          case 'message': details.message = line; pendingLabel = ''; break;
          case 'date1': { const dt = parseDateTimeString(line); if (dt) details.dateTime = dt; pendingLabel = ''; break; }
          case 'date2': { const dt = parseDateTimeString(line); if (dt) details.dateTime2 = dt; pendingLabel = ''; break; }
          case 'date3': { const dt = parseDateTimeString(line); if (dt) details.dateTime3 = dt; pendingLabel = ''; break; }
          case 'checkout': { const dt = parseDateTimeString(line); if (dt) details.checkOut = dt; pendingLabel = ''; break; }
          case 'stayNights': details.stayNights = line; pendingLabel = ''; break;
          case 'stayGuests': details.stayGuests = line; pendingLabel = ''; break;
          case 'stayPrice': details.stayPrice = line; pendingLabel = ''; break;
          // 2 行まで（「〇〇を 1 回使用」「回数券ぶんを除く金額: …」）
          case 'ticket': if (details.ticket.length < 2) details.ticket.push(line); break;
        }
      }
    }
  } else {
    // 旧フォーマット（ラベル：値）
    let inDateSection = false;
    for (const line of lines) {
      if (line.startsWith('お名前：')) {
        details.name = line.replace('お名前：', '').trim();
        inDateSection = false;
      } else if (line.startsWith('電話番号：')) {
        details.phone = line.replace('電話番号：', '').trim();
        inDateSection = false;
      } else if (line.startsWith('メニュー：')) {
        const menuText = line.replace('メニュー：', '').trim();
        // カンマ分割しない（価格 ¥7,800 等で壊れるため）。1 行を 1 メニューとして扱う
        details.menus = menuText ? [menuText] : [];
        inDateSection = false;
      } else if (line.startsWith('ご来店回数：')) {
        details.visitCount = line.replace('ご来店回数：', '').trim();
        inDateSection = false;
      } else if (line.startsWith('コース：')) {
        details.course = line.replace('コース：', '').trim();
        inDateSection = false;
      } else if (line.startsWith('希望日時：')) {
        inDateSection = true;
      } else if (inDateSection && line.trim()) {
        const trimmed = line.trim();
        if (trimmed.startsWith('メッセージ：') || trimmed.startsWith('合計') || trimmed.startsWith('性別：') || trimmed.startsWith('クーポン：')) {
          inDateSection = false;
          if (trimmed.startsWith('メッセージ：')) {
            details.message = trimmed.replace('メッセージ：', '').trim();
          }
          continue;
        }
        const dt = parseDateTimeString(trimmed);
        if (dt) {
          if (trimmed.includes('第二希望')) {
            details.dateTime2 = dt;
          } else if (trimmed.includes('第三希望')) {
            details.dateTime3 = dt;
          } else {
            if (!details.dateTime) details.dateTime = dt;
          }
        }
      } else if (line.startsWith('メッセージ：')) {
        details.message = line.replace('メッセージ：', '').trim();
        inDateSection = false;
      }
    }
  }

  return details;
}

async function replyLineMessage(replyToken: string, accessToken: string, messages: Array<{ type: string; text: string }>) {
  const res = await fetch('https://api.line.me/v2/bot/message/reply', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json; charset=UTF-8',
      Authorization: `Bearer ${accessToken}`,
    },
    body: JSON.stringify({ replyToken, messages }),
  });
  // 1 対 1 トーク: 自動で返信した内容を書き留める（通知の処理が終わったところで、会話に 1 行で残す）
  if (res?.ok) noteChatReply(replyToken, messages);
}

/** 店舗が作った Flex Message（line_flex_messages.payload）など、組み立て済みのメッセージをそのまま返信する（最大 5 通） */
async function replyRawMessages(replyToken: string, accessToken: string, messages: Array<Record<string, unknown>>) {
  if (messages.length === 0) return;
  const res = await fetch('https://api.line.me/v2/bot/message/reply', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json; charset=UTF-8',
      Authorization: `Bearer ${accessToken}`,
    },
    body: JSON.stringify({ replyToken, messages: messages.slice(0, 5) }),
  });
  if (res?.ok) noteChatReply(replyToken, messages.slice(0, 5));
}

async function replyFlexMessage(replyToken: string, accessToken: string, altText: string, bubbles: object[], extraMessages: Array<Record<string, unknown>> = []) {
  await replyRawMessages(replyToken, accessToken, [
    {
      type: 'flex',
      altText,
      contents: { type: 'carousel', contents: bubbles }
    },
    ...extraMessages,
  ]);
}

const DEFAULT_HEADER_COLOR = '#f7a3a3';

function makeHeaderBox(title: string, storeName?: string, themeColor?: string) {
  const bgColor = themeColor || DEFAULT_HEADER_COLOR;
  const contents: object[] = [];
  if (storeName) {
    contents.push({ type: 'text', text: storeName, color: '#ffffffcc', size: 'xs' });
  }
  contents.push({ type: 'text', text: title, color: '#ffffff', size: 'lg', weight: 'bold' });
  return {
    type: 'box',
    layout: 'vertical',
    contents: [{
      type: 'box',
      layout: 'vertical',
      contents,
      spacing: 'xs'
    }],
    paddingAll: '20px',
    backgroundColor: bgColor,
    paddingTop: '15px',
    paddingBottom: '15px'
  };
}

function makeSimpleBubble(title: string, body: string, storeName?: string, themeColor?: string) {
  return {
    type: 'bubble',
    header: makeHeaderBox(title, storeName, themeColor),
    body: {
      type: 'box',
      layout: 'vertical',
      contents: [{ type: 'text', text: body, margin: 'md', wrap: true }],
      paddingAll: '20px'
    }
  };
}

// 通知編集: フォームごとにカスタマイズ可能な自動応答文言（未設定時のデフォルト）
const DEFAULT_NOTIFICATION_MESSAGES = {
  confirmation_heading: 'ご予約を承りました',
  confirmation_footer: '予約完了いたしました。\nご来店心よりお待ちしております。',
  cancel_select_prompt: 'キャンセルする予約を選択してください',
  cancel_done_heading: '予約をキャンセルしました',
};
type NotificationMessages = typeof DEFAULT_NOTIFICATION_MESSAGES;

function resolveNotificationMessages(config: any): NotificationMessages {
  const nm = config?.notification_messages || {};
  const pick = (v: unknown, def: string) => (typeof v === 'string' && v.trim() ? v.trim() : def);
  return {
    confirmation_heading: pick(nm.confirmation_heading, DEFAULT_NOTIFICATION_MESSAGES.confirmation_heading),
    confirmation_footer: pick(nm.confirmation_footer, DEFAULT_NOTIFICATION_MESSAGES.confirmation_footer),
    cancel_select_prompt: pick(nm.cancel_select_prompt, DEFAULT_NOTIFICATION_MESSAGES.cancel_select_prompt),
    cancel_done_heading: pick(nm.cancel_done_heading, DEFAULT_NOTIFICATION_MESSAGES.cancel_done_heading),
  };
}

// 予約レコードの form_id から正規化済みフォーム設定を取得（取得失敗時は null）
async function getFormConfigByFormId(adminClient: any, storeId: string, formId: string | null | undefined): Promise<any | null> {
  if (!adminClient || !formId) return null;
  try {
    const { data } = await adminClient
      .from('reservation_forms')
      .select('id, config, draft_config')
      .eq('store_id', storeId)
      .eq('id', formId)
      .single();
    return data ? normalizeForm(data).config : null;
  } catch {
    return null;
  }
}

// 予約レコードの form_id からフォームの通知文言を取得（取得失敗時はデフォルト）
async function getNotificationMessagesByFormId(
  adminClient: any,
  storeId: string,
  formId: string | null | undefined
): Promise<NotificationMessages> {
  const config = await getFormConfigByFormId(adminClient, storeId, formId);
  return config ? resolveNotificationMessages(config) : DEFAULT_NOTIFICATION_MESSAGES;
}

// キャンセルルール（フォームごと。取得失敗時は既定 = 制限なし）。同じ Webhook 内でフォームごとにキャッシュ
async function getCancelRulesByFormId(
  adminClient: any,
  storeId: string,
  formId: string | null | undefined,
  cache: Map<string, CancelRules>
): Promise<CancelRules> {
  const key = formId || '';
  const hit = cache.get(key);
  if (hit) return hit;
  const config = await getFormConfigByFormId(adminClient, storeId, formId);
  const rules = resolveCancelRules(config);
  cache.set(key, rules);
  return rules;
}

// 送信テキスト1行目の【フォーム名】からフォームの通知文言を取得（一致なしはデフォルト）
async function getNotificationMessagesByFormName(
  adminClient: any,
  storeId: string,
  formName: string
): Promise<NotificationMessages> {
  if (!adminClient || !formName.trim()) return DEFAULT_NOTIFICATION_MESSAGES;
  try {
    const { data } = await adminClient
      .from('reservation_forms')
      .select('id, config, draft_config')
      .eq('store_id', storeId);
    for (const row of Array.isArray(data) ? data : []) {
      try {
        const normalized = normalizeForm(row);
        if ((normalized.config?.basic_info?.form_name || '').trim() === formName.trim()) {
          return resolveNotificationMessages(normalized.config);
        }
      } catch {
        /* ignore single-form errors */
      }
    }
  } catch {
    /* fall through to defaults */
  }
  return DEFAULT_NOTIFICATION_MESSAGES;
}

/**
 * 店舗内の全フォームの max_concurrent_reservations_per_user の最大値を返す。
 * どのフォームも 0 または未設定なら 0。
 */
async function getMaxReservationLimitForStore(
  adminClient: any,
  storeId: string
): Promise<number> {
  if (!adminClient) return 0;
  const { data, error } = await adminClient
    .from('reservation_forms')
    .select('id, config, draft_config')
    .eq('store_id', storeId);
  if (error || !Array.isArray(data) || data.length === 0) return 0;
  let max = 0;
  for (const row of data) {
    try {
      const normalized = normalizeForm(row);
      const v = normalized?.config?.calendar_settings?.max_concurrent_reservations_per_user;
      if (typeof v === 'number' && v > max) max = Math.floor(v);
    } catch {
      /* ignore single-form errors */
    }
  }
  return max;
}

/**
 * 指定ユーザーの「未来かつ未キャンセル」の予約数を返す（webhook 用）。
 */
async function countActiveReservationsForUserInWebhook(
  adminClient: any,
  storeId: string,
  lineUserId: string | null | undefined,
  customerPhone: string | null | undefined
): Promise<number> {
  if (!adminClient) return 0;
  if (!lineUserId && !customerPhone) return 0;

  const now = new Date();
  const jstParts = new Date(now.toLocaleString('en-US', { timeZone: 'Asia/Tokyo' }));
  const todayStr = `${jstParts.getFullYear()}-${String(jstParts.getMonth() + 1).padStart(2, '0')}-${String(jstParts.getDate()).padStart(2, '0')}`;
  const nowMs = now.getTime();

  const orParts: string[] = [];
  if (lineUserId) orParts.push(`line_user_id.eq.${lineUserId}`);
  if (customerPhone) orParts.push(`customer_phone.eq.${customerPhone}`);

  const { data, error } = await adminClient
    .from('reservations')
    .select('reservation_date, reservation_time, status, line_user_id, customer_phone')
    .eq('store_id', storeId)
    .neq('status', 'cancelled')
    .gte('reservation_date', todayStr)
    .or(orParts.join(','));

  if (error || !Array.isArray(data)) return 0;

  return data.filter((r: any) => {
    if (!r?.reservation_date || !r?.reservation_time) return false;
    const dt = new Date(`${r.reservation_date}T${r.reservation_time}+09:00`).getTime();
    return Number.isFinite(dt) && dt > nowMs;
  }).length;
}

/**
 * LINE の Webhook の入口。
 * 中身は handleLineWebhook。ここでは、その処理の中で自動で返信した内容を書き留めておき、
 * 処理が終わったところで 1 対 1 トークの会話に 1 行で残す（トーク機能が ON の店舗・会話のあるお客様だけ）。
 * 記録は応答を返したあとに行い、失敗しても Webhook の結果は変えない
 */
export async function POST(req: NextRequest) {
  const { result, log } = await runWithChatReplyLog(() => handleLineWebhook(req));
  try {
    scheduleChatAutoReplyEvents(log.storeId, log.lineUserId, log.replies);
  } catch (e) {
    console.error('[LINE Webhook] 自動の返信の記録エラー:', e);
  }
  return result;
}

async function handleLineWebhook(req: NextRequest): Promise<NextResponse> {
  const url = new URL(req.url);
  const storeId = url.searchParams.get('storeId');
  if (!storeId) {
    console.warn('[LINE Webhook] storeId が未指定');
    return NextResponse.json({ error: 'storeId が必要です' }, { status: 400 });
  }

  const adminClient = createAdminClient();
  if (!adminClient) {
    console.error('[LINE Webhook] Supabase 接続エラー');
    return NextResponse.json({ error: 'Supabase 接続エラー' }, { status: 500 });
  }

  const { data: store, error: storeError } = await (adminClient as any)
    .from('stores')
    .select('id, name, line_channel_access_token, google_calendar_id, google_calendar_source, owner_email, phone')
    .eq('id', storeId)
    .single();

  if (storeError || !store) {
    console.error(`[LINE Webhook] 店舗が見つかりません: storeId=${storeId}`, storeError);
    return NextResponse.json({ error: '店舗が見つかりません' }, { status: 404 });
  }

  const accessToken = store.line_channel_access_token;
  if (!accessToken) {
    console.warn(`[LINE Webhook] LINEチャネルアクセストークン未設定: storeId=${storeId}`);
    return NextResponse.json({ error: 'LINEチャネルアクセストークンが未設定です' }, { status: 400 });
  }

  const themeColor = DEFAULT_HEADER_COLOR;

  // 署名チェック: 届いた内容は「文字列のまま」読む（JSON にしてから戻すと署名が合わなくなる）。
  // チャネルシークレットを登録した店舗だけ確認し、未登録の店舗は今までどおり通す。
  const rawBody = await req.text().catch(() => '');
  const secretState = await getStoreLineSecret(storeId);
  if (secretState.status === 'error') {
    // 登録済みかどうかを読み取れなかったとき。既存の店舗の応答を止めないよう、確認せずに通す（ログに残す）
    console.error(`[LINE Webhook] チャネルシークレットの読み取りに失敗（署名を確認せずに処理）: storeId=${storeId} ${secretState.message}`);
  }
  const signatureDecision = decideWebhookSignature({
    secret: secretState.status === 'set' ? secretState.secret : null,
    rawBody,
    signature: req.headers.get(LINE_SIGNATURE_HEADER),
  });
  if (signatureDecision === 'rejected') {
    console.warn(`[LINE Webhook] 署名が一致しないため受け付けません: storeId=${storeId}`);
    return NextResponse.json({ error: '署名が正しくありません' }, { status: 401 });
  }

  let body: { events?: unknown } | null = null;
  try {
    body = rawBody ? JSON.parse(rawBody) : null;
  } catch {
    body = null;
  }
  const events: LineEvent[] = Array.isArray(body?.events) ? (body.events as LineEvent[]) : [];

  // 1 対 1 トーク: お客様からのメッセージを会話に保存する（トーク機能が ON の店舗・署名を確認できた通知だけ）。
  // LINE への応答を返したあとに動かし、失敗しても以降の処理（予約確認などの応答）は変えない
  scheduleChatInbound(storeId, events, { verified: signatureDecision === 'verified', origin: url.origin });

  // follow / unfollow を全イベントについて先に反映（reply トークンに依存しない処理）。
  for (const ev of events) {
    const evUserId = ev.source?.userId;
    if (!evUserId) continue;
    if (ev.type === 'follow') {
      try {
        await applyFriendshipChange(adminClient, storeId, evUserId, true, ev.timestamp);
      } catch (e) {
        console.error('[LINE Webhook] follow apply error:', e);
      }
    } else if (ev.type === 'unfollow') {
      try {
        await applyFriendshipChange(adminClient, storeId, evUserId, false, ev.timestamp);
      } catch (e) {
        console.error('[LINE Webhook] unfollow apply error:', e);
      }
    }
  }

  // 友だち登録だけの人（予約もアンケートもしていない人）にも配信できるよう、顧客台帳に無ければ LINE の表示名で登録する。
  // 友だち追加・発言・リッチメニュー操作のどれかがあったユーザーが対象。失敗しても以降の処理は続ける
  const friendUserIds = [...new Set(events.filter((ev) => ev.type === 'follow' || ev.type === 'message' || ev.type === 'postback').map((ev) => ev.source?.userId).filter((id): id is string => !!id))];
  for (const friendUserId of friendUserIds) {
    const followEvent = events.find((ev) => ev.type === 'follow' && ev.source?.userId === friendUserId);
    await ensureFriendCustomer(adminClient, storeId, friendUserId, accessToken, { timestampMs: followEvent?.timestamp });
  }

  // 以下の reply 系処理は最初のメッセージ系イベントに対して実施
  const event = (events.find((e) => e.replyToken) || ({} as LineEvent));
  const replyToken = event.replyToken;
  const userId = event.source?.userId;
  // リッチメニューのボタン（postback）: 「文字を出さずに送る」のボタンは、その文字が送られてきたのと同じに扱う
  const richMenuPostback = event.type === 'postback' ? parseRichMenuPostback(event.postback?.data) : null;
  const messageText = richMenuPostback?.kind === 'command' ? richMenuPostback.text : event.message?.text || '';

  console.log(`[LINE Webhook] storeId=${storeId} eventCount=${events.length} type=${event.type || 'unknown'} userId=${userId ? 'yes' : 'no'} message=${messageText ? messageText.substring(0, 30) : '(empty)'}`);

  if (!replyToken || !userId) {
    return NextResponse.json({ success: true });
  }
  // 1 対 1 トーク: このあとの自動の返信を、この店舗・このお客様の会話に残す
  setChatReplyTarget(storeId, userId);

  // 返事を待つあいだのローディング（「予約を変更」の流れ・リッチメニューの文字を出さないボタン）。
  // 返信より後に届くと「…」が残るので、ここで待ってから進む（最長 1.5 秒で打ち切り。失敗しても返信は今までどおり）
  const loadingSeconds = lineLoadingSecondsForEvent(event);
  if (loadingSeconds) await startLineLoading(accessToken, userId, loadingSeconds);

  // あいさつメッセージ: 友だち追加（ブロック解除を含む）されたら、LINE メッセージの「友だち追加されたときに送る」が ON のものを返す
  if (event.type === 'follow') {
    const greeting = await listLineFlexGreetingMessages(storeId);
    if (greeting) await replyRawMessages(replyToken, accessToken, greeting);
    return NextResponse.json({ success: true });
  }

  // LINE メッセージの分岐ボタン（postback。data = `lf:{メッセージID}:{キー}`）: 回答を記録・タグ付けして、次のメッセージを返す
  if (event.type === 'postback' && richMenuPostback?.kind === 'reply') {
    // リッチメニューの「応答メッセージを返す」ボタン（data = rma:{メニューID}:{ボタンID}）
    const richReply = await resolveRichMenuReply(storeId, richMenuPostback.menuId, richMenuPostback.areaId);
    if (richReply) await replyRawMessages(replyToken, accessToken, richReply);
    return NextResponse.json({ success: true });
  }
  if (event.type === 'postback' && richMenuPostback?.kind !== 'command') {
    // 「予約を変更」のボタン（data = rc:...）: 日付 → 時間 → 確認 → 変更
    if (isChangePostback(event.postback?.data)) {
      try {
        const changeReply = await handleChangePostback(adminClient, store, userId, event.postback?.data ?? '');
        if (changeReply) await replyRawMessages(replyToken, accessToken, changeReply);
      } catch (e) {
        console.error('[LINE Webhook] 予約変更エラー:', e);
        await replyRawMessages(replyToken, accessToken, [{ type: 'text', text: '予約を変更できませんでした。お手数ですが、時間をおいてもう一度お試しください。' }]);
      }
      return NextResponse.json({ success: true });
    }
    // 空き待ちの「取り消す」ボタン（data = wl:x:{空き待ちID}）
    if (isWaitlistPostback(event.postback?.data)) {
      try {
        const waitlistReply = await handleWaitlistPostback(store, userId, event.postback?.data ?? '');
        if (waitlistReply) await replyRawMessages(replyToken, accessToken, waitlistReply);
      } catch (e) {
        console.error('[LINE Webhook] 空き待ちの取り消しエラー:', e);
        await replyRawMessages(replyToken, accessToken, [{ type: 'text', text: '空き待ちを取り消せませんでした。お手数ですが、時間をおいてもう一度お試しください。' }]);
      }
      return NextResponse.json({ success: true });
    }
    const branchReply = await handleLineFlexPostback(storeId, userId, event.postback?.data ?? '');
    if (branchReply) await replyRawMessages(replyToken, accessToken, branchReply.slice(0, 5));
    return NextResponse.json({ success: true });
  }

  // スタッフ登録（「スタッフ登録 合言葉」/「スタッフ登録解除」）: 今日の予約まとめ・月次レポートを LINE で受け取るスタッフ
  if (messageText.trim().startsWith(STAFF_REGISTER_KEYWORD)) {
    try {
      const staffReply = await handleStaffLineCommand(storeId, userId, messageText, async () => {
        const res = await fetch(`https://api.line.me/v2/bot/profile/${encodeURIComponent(userId)}`, { headers: { Authorization: `Bearer ${accessToken}` } });
        const profile = res.ok ? ((await res.json()) as { displayName?: string }) : null;
        return profile?.displayName || null;
      });
      if (staffReply) {
        await replyRawMessages(replyToken, accessToken, [{ type: 'text', text: staffReply }]);
        return NextResponse.json({ success: true });
      }
    } catch (e) {
      // テーブル未適用などで失敗しても、ほかの応答は止めない
      console.warn('[LINE Webhook] スタッフ登録の処理に失敗:', e);
    }
  }

  // 配信の停止 / 再開（配信タブ。既定「配信停止」「配信再開」。予約確認・リマインダーは止めない）
  const optReply = await handleBroadcastOptCommand(storeId, userId, messageText);
  if (optReply) {
    await replyRawMessages(replyToken, accessToken, [{ type: 'text', text: optReply }]);
    return NextResponse.json({ success: true });
  }

  if (messageText === '予約確認') {
    const today = new Date();
    const todayStr = today.toISOString().split('T')[0];
    const { data: reservations } = await (adminClient as any)
      .from('reservations')
      .select('reservation_date,reservation_time,menu_name,submenu_name,staff_name,staff_no_preference,checkout_date,stay_nights')
      .eq('store_id', storeId)
      .eq('line_user_id', userId)
      .neq('status', 'cancelled')
      .gte('reservation_date', todayStr)
      .order('reservation_date', { ascending: true })
      .order('reservation_time', { ascending: true });

    if (!reservations || reservations.length === 0) {
      await replyFlexMessage(replyToken, accessToken, '予約確認', [
        makeSimpleBubble('予約確認', '現在ご予約はありません。', store.name, themeColor)
      ]);
      return NextResponse.json({ success: true });
    }

    const bubbles = reservations.map((r: any, index: number) => {
      const menu = r.submenu_name ? `${r.menu_name} > ${r.submenu_name}` : r.menu_name;
      return {
        type: 'bubble',
        size: 'mega',
        header: makeHeaderBox(`【予約内容】${reservations.length > 1 ? ` ${index + 1}/${reservations.length}` : ''}`, store.name, themeColor),
        body: {
          type: 'box',
          layout: 'vertical',
          contents: [
            {
              type: 'box', layout: 'vertical', margin: 'lg', spacing: 'sm',
              contents: [
                { type: 'text', text: r.checkout_date ? '🏨 ご宿泊' : '📅 日時', size: 'sm', color: themeColor, weight: 'bold' },
                { type: 'text', text: reservationDateText(r), size: 'sm', wrap: true }
              ]
            },
            ...(menu && menu !== '未選択' ? [{
              type: 'box', layout: 'vertical', margin: 'lg', spacing: 'sm',
              contents: [
                { type: 'text', text: '📋 メニュー', size: 'sm', color: themeColor, weight: 'bold' },
                { type: 'text', text: `・${menu}`, size: 'sm', wrap: true }
              ]
            }] : []),
            ...(r.staff_name ? [{
              type: 'box', layout: 'vertical', margin: 'lg', spacing: 'sm',
              contents: [
                { type: 'text', text: '👤 担当', size: 'sm', color: themeColor, weight: 'bold' },
                { type: 'text', text: `${r.staff_name}${r.staff_no_preference ? '（指名なし）' : ''}`, size: 'sm', wrap: true }
              ]
            }] : [])
          ],
          paddingAll: '20px'
        }
      };
    });
    await replyFlexMessage(replyToken, accessToken, 'ご予約一覧', bubbles);
    return NextResponse.json({ success: true });
  }

  // 予約を変更: これからの予約ごとに「日時を変更 / 時間を変更 / メニューを変更」のカードを返す
  if (messageText === CHANGE_KEYWORD) {
    try {
      await replyRawMessages(replyToken, accessToken, await buildChangeMenuReply(adminClient, store, userId));
    } catch (e) {
      console.error('[LINE Webhook] 予約変更の一覧エラー:', e);
      await replyRawMessages(replyToken, accessToken, [{ type: 'text', text: '予約を確認できませんでした。お手数ですが、時間をおいてもう一度お試しください。' }]);
    }
    return NextResponse.json({ success: true });
  }

  // メニュー変更フォームの送信後にフォームが送ってくるメッセージ: 変更後の予約内容のカードを返す（変更は API で済んでいる）
  if (messageText.startsWith(MENU_CHANGE_MESSAGE_HEAD)) {
    try {
      const doneReply = await buildMenuChangeDoneReply(adminClient, store, userId);
      if (doneReply) await replyRawMessages(replyToken, accessToken, doneReply);
    } catch (e) {
      console.error('[LINE Webhook] メニュー変更の完了通知エラー:', e);
    }
    return NextResponse.json({ success: true });
  }

  // 回数券確認: 使える回数券の残りと期限を返す。回数券を使っていない店舗では何も返さず、下の応答（キーワード自動応答など）に任せる
  if (messageText === TICKET_KEYWORD) {
    try {
      const ticketReply = await buildTicketListReply(storeId, store.name, userId);
      if (ticketReply) {
        await replyRawMessages(replyToken, accessToken, ticketReply);
        return NextResponse.json({ success: true });
      }
    } catch (e) {
      console.error('[LINE Webhook] 回数券の確認エラー:', e);
    }
  }

  // 空き待ち確認: 登録中の空き待ち（キャンセル待ち）の一覧と「取り消す」ボタンを返す
  if (messageText === WAITLIST_KEYWORD) {
    try {
      await replyRawMessages(replyToken, accessToken, await buildWaitlistListReply(store, userId));
    } catch (e) {
      console.error('[LINE Webhook] 空き待ちの一覧エラー:', e);
      await replyRawMessages(replyToken, accessToken, [{ type: 'text', text: '空き待ちを確認できませんでした。お手数ですが、時間をおいてもう一度お試しください。' }]);
    }
    return NextResponse.json({ success: true });
  }

  // 予約フォームで空き待ちを登録したあとにフォームが送ってくるメッセージ: 受付のカードを返す（登録は API で済んでいる）
  if (messageText.startsWith(WAITLIST_MESSAGE_HEAD)) {
    try {
      const registeredReply = await buildWaitlistRegisteredReply(store, userId);
      if (registeredReply) await replyRawMessages(replyToken, accessToken, registeredReply);
    } catch (e) {
      console.error('[LINE Webhook] 空き待ちの受付通知エラー:', e);
    }
    return NextResponse.json({ success: true });
  }

  if (messageText === '予約をキャンセル' || messageText === 'キャンセル') {
    const today = new Date();
    const todayStr = today.toISOString().split('T')[0];
    const { data: reservations } = await (adminClient as any)
      .from('reservations')
      .select('reservation_date,reservation_time,menu_name,submenu_name,staff_name,staff_no_preference,form_id,checkout_date,stay_nights')
      .eq('store_id', storeId)
      .eq('line_user_id', userId)
      .neq('status', 'cancelled')
      .gte('reservation_date', todayStr)
      .order('reservation_date', { ascending: true })
      .order('reservation_time', { ascending: true });

    if (!reservations || reservations.length === 0) {
      await replyFlexMessage(replyToken, accessToken, '予約キャンセル', [
        makeSimpleBubble('予約をキャンセル', '現在キャンセルできるご予約はありません。', store.name, themeColor)
      ]);
      return NextResponse.json({ success: true });
    }

    // キャンセルルール: 期限を過ぎた予約はボタンを出さず案内文にする
    const rulesCache = new Map<string, CancelRules>();
    const cancelAllowedList: Array<{ allowed: boolean; rules: CancelRules }> = [];
    for (const r of reservations as any[]) {
      const rules = await getCancelRulesByFormId(adminClient, storeId, r.form_id, rulesCache);
      cancelAllowedList.push({ allowed: isCancelAllowed(rules, r.reservation_date, r.reservation_time).allowed, rules });
    }

    const eventList: object[] = [];
    reservations.forEach((r: any, index: number) => {
      const menu = r.submenu_name ? `${r.menu_name} > ${r.submenu_name}` : r.menu_name;
      const dateLabel = r.checkout_date ? '🏨 ご宿泊' : '📅 日時';
      const menuLines = menu && menu !== '未選択'
        ? [
          { type: 'text', text: '📋 メニュー', size: 'sm', color: themeColor, weight: 'bold', margin: 'md' },
          { type: 'text', text: `・${menu}`, size: 'sm', wrap: true },
        ]
        : [];
      if (index > 0) {
        eventList.push({ type: 'separator', margin: 'lg' });
      }
      const allowInfo = cancelAllowedList[index];
      if (allowInfo && !allowInfo.allowed) {
        eventList.push(
          {
            type: 'box', layout: 'vertical', margin: 'lg', spacing: 'sm',
            contents: [
              { type: 'text', text: dateLabel, size: 'sm', color: themeColor, weight: 'bold' },
              { type: 'text', text: reservationDateText(r), size: 'sm', wrap: true },
              ...menuLines,
              { type: 'text', text: `キャンセル期限（${allowInfo.rules.deadline_hours} 時間前）を過ぎています。${store.phone ? `店舗（TEL: ${store.phone}）` : '店舗'}まで直接ご連絡ください。`, size: 'xs', wrap: true, color: '#b45309', margin: 'md' }
            ]
          }
        );
        return;
      }
      eventList.push(
        {
          type: 'box', layout: 'vertical', margin: 'lg', spacing: 'sm',
          contents: [
            { type: 'text', text: dateLabel, size: 'sm', color: themeColor, weight: 'bold' },
            { type: 'text', text: reservationDateText(r), size: 'sm', wrap: true },
            ...menuLines,
            ...(r.staff_name ? [
              { type: 'text', text: '👤 担当', size: 'sm', color: themeColor, weight: 'bold', margin: 'md' },
              { type: 'text', text: `${r.staff_name}${r.staff_no_preference ? '（指名なし）' : ''}`, size: 'sm', wrap: true }
            ] : [])
          ]
        },
        {
          type: 'button',
          action: { type: 'message', label: `予約 ${index + 1} をキャンセル`, text: `キャンセル: ${index}` },
          color: themeColor,
          style: 'primary',
          margin: 'md',
          height: 'sm'
        }
      );
    });

    // 通知編集: 一覧先頭の予約のフォーム設定から案内文を取得
    const cancelListMessages = await getNotificationMessagesByFormId(
      adminClient,
      storeId,
      reservations[0]?.form_id
    );

    await replyFlexMessage(replyToken, accessToken, '予約をキャンセル', [{
      type: 'bubble',
      size: 'mega',
      header: makeHeaderBox('【予約キャンセル】', store.name, themeColor),
      body: {
        type: 'box',
        layout: 'vertical',
        contents: [
          flexText(cancelListMessages.cancel_select_prompt, { size: 'sm', align: 'center', margin: 'md', color: '#555555' }),
          { type: 'box', layout: 'vertical', spacing: 'sm', contents: eventList }
        ],
        paddingAll: '20px'
      }
    }]);
    return NextResponse.json({ success: true });
  }

  const cancelCommand = /^キャンセル(確定)?:\s*(\d+)\s*$/.exec(messageText) || ((messageText.startsWith('キャンセル:') || messageText.startsWith('キャンセル確定:')) ? [messageText, messageText.startsWith('キャンセル確定:') ? '確定' : undefined, 'NaN'] : null);
  if (cancelCommand) {
    const cancelConfirmed = cancelCommand[1] === '確定';
    const index = parseInt(String(cancelCommand[2]), 10);
    if (Number.isNaN(index)) {
      await replyFlexMessage(replyToken, accessToken, 'エラー', [
        makeSimpleBubble('エラー', 'キャンセル番号が正しくありません。\n\n「予約をキャンセル」と送ると予約一覧を確認できます。', store.name, themeColor)
      ]);
      return NextResponse.json({ success: true });
    }

    const today = new Date();
    const todayStr = today.toISOString().split('T')[0];
    const { data: reservations } = await (adminClient as any)
      .from('reservations')
      .select('*')
      .eq('store_id', storeId)
      .eq('line_user_id', userId)
      .neq('status', 'cancelled')
      .gte('reservation_date', todayStr)
      .order('reservation_date', { ascending: true })
      .order('reservation_time', { ascending: true });

    const target = reservations?.[index];
    if (!target) {
      await replyFlexMessage(replyToken, accessToken, 'エラー', [
        makeSimpleBubble('エラー', '指定された番号の予約が見つかりません。\n\n「予約をキャンセル」と送ると予約一覧を確認できます。', store.name, themeColor)
      ]);
      return NextResponse.json({ success: true });
    }

    // キャンセルルール: 期限を過ぎていれば案内して終了（店舗管理画面からのキャンセルには適用しない）
    const targetFormConfig = await getFormConfigByFormId(adminClient, storeId, (target as { form_id?: string | null }).form_id);
    const cancelRules = resolveCancelRules(targetFormConfig);
    const cancelCheck = isCancelAllowed(cancelRules, target.reservation_date, target.reservation_time);
    if (!cancelCheck.allowed) {
      await replyFlexMessage(replyToken, accessToken, 'キャンセル期限を過ぎています', [
        makeSimpleBubble('キャンセル期限を過ぎています', buildCancelDeadlineMessage(cancelRules, cancelCheck.deadline, store.phone), store.name, themeColor)
      ]);
      return NextResponse.json({ success: true });
    }

    // 段階式キャンセル料: かかる期間なら金額を提示して確認（「キャンセル確定: N」で取り消す）。設定が deny なら店舗へ誘導
    const cancelFee = resolveStayCancelFee(targetFormConfig, target);
    const cancelDateLabel = reservationDateText(target);
    if (cancelFee.percent > 0 && !cancelConfirmed) {
      const feeText = `キャンセル料 ${cancelFee.percent}%${cancelFee.amount > 0 ? `（¥${cancelFee.amount.toLocaleString()}）` : ''}`;
      if (cancelRules.self_cancel_with_fee === 'deny') {
        await replyFlexMessage(replyToken, accessToken, 'キャンセル料が発生します', [
          makeSimpleBubble(
            'キャンセル料が発生します',
            `このご予約（${cancelDateLabel}）のキャンセルには ${feeText} が発生します。\n\nこの期間のキャンセルは LINE では受け付けておりません。お手数ですが${store.phone ? `店舗（TEL: ${store.phone}）` : '店舗'}まで直接ご連絡ください。`,
            store.name,
            themeColor
          )
        ]);
        return NextResponse.json({ success: true });
      }
      await replyFlexMessage(replyToken, accessToken, 'キャンセル料の確認', [{
        type: 'bubble',
        size: 'mega',
        header: makeHeaderBox('【キャンセル料の確認】', store.name, themeColor),
        body: {
          type: 'box',
          layout: 'vertical',
          contents: [
            { type: 'text', text: 'このご予約のキャンセルにはキャンセル料が発生します。', size: 'sm', wrap: true, margin: 'md' },
            {
              type: 'box', layout: 'vertical', margin: 'lg', spacing: 'sm',
              contents: [
                { type: 'text', text: target.checkout_date ? '🏨 ご宿泊' : '📅 日時', size: 'sm', color: themeColor, weight: 'bold' },
                { type: 'text', text: cancelDateLabel, size: 'sm', wrap: true },
                { type: 'text', text: '💴 キャンセル料', size: 'sm', color: themeColor, weight: 'bold', margin: 'md' },
                { type: 'text', text: feeText, size: 'md', weight: 'bold', wrap: true },
              ]
            },
            { type: 'text', text: 'キャンセルする場合は下のボタンを押してください。キャンセル料のお支払い方法は店舗からご案内します。', size: 'xs', wrap: true, color: '#555555', margin: 'lg' },
            {
              type: 'button',
              action: { type: 'message', label: 'キャンセル料に同意してキャンセルする', text: `キャンセル確定: ${index}` },
              color: themeColor,
              style: 'primary',
              margin: 'md',
              height: 'sm'
            }
          ],
          paddingAll: '20px'
        }
      }]);
      return NextResponse.json({ success: true });
    }

    await (adminClient as any)
      .from('reservations')
      .update({
        status: 'cancelled',
        cancel_fee_percent: cancelFee.percent,
        cancel_fee_amount: cancelFee.amount,
        cancelled_at: new Date().toISOString(),
      })
      .eq('id', target.id);

    // 回数券を使っていた予約: 回数を戻す（失敗してもキャンセルは成功のまま）
    if (target.status !== 'cancelled') {
      await syncReservationTicket({ ...target, store_id: storeId, status: 'cancelled' }, { previousStatus: target.status });
    }

    // キャンセルルール: 店舗へメール通知（宛先: フォームの店舗側通知メール > オーナーのメール。失敗しても続行）
    if (cancelRules.notify_store_on_cancel) {
      // 送り先ごとに 1 通ずつ（1 つ目 + 追加のアドレス。どれも空ならオーナーのメール）
      try {
        const recipients = resolveStoreNotificationEmails(targetFormConfig?.calendar_settings, store.owner_email);
        if (recipients.length > 0) {
          const mail = buildCancelNotificationEmail({ storeName: store.name || '', reservation: target, cancelledAt: new Date(), cancelFee: cancelFee.percent > 0 ? cancelFee : null });
          await sendToStoreRecipients(
            recipients,
            (to) => sendEmail({ to, subject: mail.subject, body: mail.body, fromName: store.name || undefined }),
            { onResult: (_to, result) => { if (!result.ok) console.warn('[LINE Webhook] cancel notify mail skipped/failed:', result.error); } },
          );
        }
      } catch (e) {
        console.error('[LINE Webhook] cancel notify mail error:', e);
      }
    }

    // フォローメッセージの配信予定を取り消す（失敗しても続行）
    await cancelFollowMessageForReservation(target.id);
    await restoreFollowMessageForUser(storeId, target.line_user_id);

    // CRM 統計補正: visit を削除して再計算
    if (target.customer_id && target.status !== 'cancelled') {
      try {
        await deleteCustomerVisitByReservation(target.id);
        await recalculateCustomerStats(target.customer_id);
      } catch (e) {
        console.error('[LINE Webhook] CRM visit sync error:', e);
      }
    }

    // スタッフ選択予約はスタッフのカレンダーから、それ以外は店舗カレンダーから削除
    // （フォームごとのマイカレンダーに作った予定は、予約に記録したカレンダーから削除。src/lib/form-calendar.ts）
    const cancelCalendarId = reservationEventCalendarId(target, store.google_calendar_id);
    if (cancelCalendarId) {
      try {
        const eventIdToDelete = (target as { google_calendar_event_id?: string | null })
          .google_calendar_event_id || null;
        if (eventIdToDelete) {
          await deleteCalendarEvent(cancelCalendarId, eventIdToDelete, storeId);
        } else {
          // 旧予約: イベントID未保存の場合は日付範囲で検索して一致するイベントを削除
          const start = new Date(`${target.reservation_date}T00:00:00+09:00`).toISOString();
          const end = new Date(`${target.reservation_date}T23:59:59+09:00`).toISOString();
          const events = await listCalendarEvents(cancelCalendarId, start, end, storeId);
          const timeStr =
            typeof target.reservation_time === 'string'
              ? target.reservation_time.slice(0, 5)
              : '';
          const expectedStart = new Date(
            `${target.reservation_date}T${timeStr}:00+09:00`
          ).toISOString();
          const event = events.find((e) => {
            const matchSummary = (e.summary || '').includes(target.customer_name);
            const matchLocation = !userId || e.location === userId;
            const startDt = e.start?.dateTime ?? '';
            const matchTime = !startDt || startDt.startsWith(expectedStart.slice(0, 16));
            return matchSummary && (matchLocation || matchTime);
          });
          if (event?.id) {
            await deleteCalendarEvent(cancelCalendarId, event.id, storeId);
          }
        }
      } catch (calendarError) {
        console.error('[LINE] Calendar delete error:', calendarError);
      }
    }

    // 空き待ち: キャンセルで空いた枠を待っている人に知らせる（レスポンスを返したあとに実行。空き待ちが無い店舗では何もしない）
    scheduleWaitlistCheck(storeId);
    // 自動配信「予約フォームでキャンセルが出た時」: ON のルールがある店舗だけ、キャンセルした本人以外へ「空きが出ました」を送る
    scheduleCancelOpeningBroadcast({ storeId, reservation: target, source: 'customer', origin: new URL(req.url).origin });
    // スタッフへのお知らせ（「キャンセルされたとき」が ON の店舗だけ。店舗への通知メールを送ったときは LINE だけ）
    scheduleReservationNotify({ storeId, kind: 'cancelled', reservation: target, origin: new URL(req.url).origin, skipEmail: cancelRules.notify_store_on_cancel === true });

    const menu = target.submenu_name
      ? `${target.menu_name} > ${target.submenu_name}`
      : target.menu_name;
    const cancelDateText = cancelDateLabel;

    // 通知編集: キャンセルした予約のフォーム設定から完了文言を取得
    const cancelDoneMessages = await getNotificationMessagesByFormId(
      adminClient,
      storeId,
      (target as { form_id?: string | null }).form_id
    );

    await replyFlexMessage(replyToken, accessToken, 'キャンセル完了', [{
      type: 'bubble',
      size: 'mega',
      header: makeHeaderBox('【キャンセル完了】', store.name, themeColor),
      body: {
        type: 'box',
        layout: 'vertical',
        contents: [
          flexText(cancelDoneMessages.cancel_done_heading, { weight: 'bold', size: 'md', align: 'center', margin: 'lg' }),
          { type: 'separator', margin: 'lg' },
          {
            type: 'box', layout: 'vertical', margin: 'lg', spacing: 'sm',
            contents: [
              { type: 'text', text: '📅 キャンセルした予約', size: 'sm', color: themeColor, weight: 'bold' },
              { type: 'text', text: cancelDateText, size: 'sm', wrap: true },
              ...(menu && menu !== '未選択' ? [
                { type: 'text', text: '📋 メニュー', size: 'sm', color: themeColor, weight: 'bold', margin: 'md' },
                { type: 'text', text: `・${menu}`, size: 'sm', wrap: true }
              ] : []),
              ...(cancelFee.percent > 0 ? [
                { type: 'text', text: '💴 キャンセル料', size: 'sm', color: themeColor, weight: 'bold', margin: 'md' },
                { type: 'text', text: `${cancelFee.percent}%${cancelFee.amount > 0 ? `（¥${cancelFee.amount.toLocaleString()}）` : ''}。お支払い方法は店舗からご案内します。`, size: 'sm', wrap: true }
              ] : [])
            ]
          }
        ],
        paddingAll: '20px'
      }
    }]);
    return NextResponse.json({ success: true });
  }

  if (messageText.startsWith('【予約フォーム】') || (messageText.startsWith('【') && messageText.includes('《お名前》'))) {
    // 予約はフォームのAPI直接呼び出し（/api/reservations）で既に作成済み。
    // Webhookでは確認メッセージの返信のみ行う（二重予約防止）。
    const details = parseReservationForm(messageText);

    // 防御的チェック: API 側で同時予約数上限が超過したのを取りこぼした場合の保険。
    // 通常 API 側で 409 になり LIFF 送信もスキップされるため、このブランチに来るのは異常ケース。
    try {
      const maxLimit = await getMaxReservationLimitForStore(adminClient, storeId);
      if (maxLimit > 0) {
        const activeCount = await countActiveReservationsForUserInWebhook(
          adminClient,
          storeId,
          userId,
          // 「未記入」（電話番号なし）どうしを同じ人として数えない
          phoneForReservationLimit(details.phone)
        );
        if (activeCount > maxLimit) {
          await replyFlexMessage(replyToken, accessToken, '予約通知', [{
            type: 'bubble',
            size: 'mega',
            header: makeHeaderBox('【予約通知】', store.name, themeColor),
            body: {
              type: 'box',
              layout: 'vertical',
              contents: [{
                type: 'text',
                text: '既に予約があります。\n予約が過ぎるまで新しい予約はできません。',
                size: 'sm',
                wrap: true,
                margin: 'md',
                align: 'center',
              }],
              paddingAll: '20px',
            },
          }]);
          return NextResponse.json({ success: true });
        }
      }
    } catch (limitErr) {
      console.error('[LINE Webhook] 同時予約数チェックエラー:', limitErr);
      // チェック失敗は無視して通常の確認返信を続行
    }

    const weekdays = ['日', '月', '火', '水', '木', '金', '土'];
    const fmtDt = (dt: Date) => `${dt.getFullYear()}年${String(dt.getMonth() + 1).padStart(2, '0')}月${String(dt.getDate()).padStart(2, '0')}日（${weekdays[dt.getDay()]}）${dt.getHours()}時${String(dt.getMinutes()).padStart(2, '0')}分`;

    // 通知編集: 送信テキスト1行目の【フォーム名】から該当フォームのカスタム文言を取得
    const formNameMatch = /^【(.+?)】/.exec(messageText);
    const notifMessages = await getNotificationMessagesByFormName(
      adminClient,
      storeId,
      formNameMatch ? formNameMatch[1] : ''
    );

    const bodyContents: object[] = [];

    // タイトル
    bodyContents.push(flexText(notifMessages.confirmation_heading, { weight: 'bold', size: 'md', align: 'center', margin: 'lg' }));

    bodyContents.push({ type: 'separator', margin: 'lg' });

    // 宿泊セクション（《チェックイン》〜《宿泊料金》を送った宿泊予約）
    if (details.dateTime && details.checkOut) {
      bodyContents.push({
        type: 'box', layout: 'vertical', margin: 'lg', spacing: 'sm',
        contents: [
          { type: 'text', text: '🏨 ご宿泊', size: 'sm', color: themeColor, weight: 'bold' },
          { type: 'text', text: `チェックイン：${fmtDt(details.dateTime)}`, size: 'sm', wrap: true },
          { type: 'text', text: `チェックアウト：${fmtDt(details.checkOut)}`, size: 'sm', wrap: true },
          ...(details.stayNights ? [{ type: 'text', text: `泊数：${details.stayNights}`, size: 'sm', wrap: true }] : []),
          ...(details.stayGuests ? [{ type: 'text', text: `人数：${details.stayGuests}`, size: 'sm', wrap: true }] : []),
          ...(details.stayPrice ? [{ type: 'text', text: `宿泊料金：${details.stayPrice}`, size: 'sm', wrap: true }] : []),
        ]
      });
    } else if (details.dateTime) {
      bodyContents.push({
        type: 'box', layout: 'vertical', margin: 'lg', spacing: 'sm',
        contents: [
          { type: 'text', text: '📅 日時', size: 'sm', color: themeColor, weight: 'bold' },
          ...(details.dateTime2 || details.dateTime3 ? [
            { type: 'text', text: `・第一希望：${fmtDt(details.dateTime)}`, size: 'sm', wrap: true },
            ...(details.dateTime2 ? [{ type: 'text', text: `・第二希望：${fmtDt(details.dateTime2)}`, size: 'sm', wrap: true }] : []),
            ...(details.dateTime3 ? [{ type: 'text', text: `・第三希望：${fmtDt(details.dateTime3)}`, size: 'sm', wrap: true }] : [])
          ] : [
            { type: 'text', text: fmtDt(details.dateTime), size: 'sm', wrap: true }
          ])
        ]
      });
    }

    // メニューセクション
    if (details.menus.length > 0) {
      bodyContents.push({
        type: 'box', layout: 'vertical', margin: 'lg', spacing: 'sm',
        contents: [
          { type: 'text', text: '📋 メニュー', size: 'sm', color: themeColor, weight: 'bold' },
          // 送信テキストの《メニュー》は既に「・」「　└」「-（カテゴリー）-」付きの整形済み行のため、
          // 未整形の行にだけ「・」を付ける（「・・メニューA」のような二重付与を防ぐ）
          ...details.menus.map(m => {
            const t = m.trim();
            const isFormatted = t.startsWith('・') || t.startsWith('└') || t.startsWith('-（') || t.startsWith('-(');
            // 「└」はテキスト側の全角スペースインデントが trim で落ちるため付け直す
            const text = t.startsWith('└') ? `　${t}` : (isFormatted ? t : `・${t}`);
            return { type: 'text', text, size: 'sm', wrap: true };
          })
        ]
      });
    }

    // 回数券セクション（フォームが、回数を減らせた予約にだけ《回数券》を載せる）
    if (details.ticket.length > 0) {
      bodyContents.push({
        type: 'box', layout: 'vertical', margin: 'lg', spacing: 'sm',
        contents: [
          { type: 'text', text: '🎫 回数券', size: 'sm', color: themeColor, weight: 'bold' },
          ...details.ticket.map((t) => ({ type: 'text', text: t.slice(0, 120), size: 'sm', wrap: true })),
        ]
      });
    }

    // お名前セクション
    if (details.name) {
      bodyContents.push({
        type: 'box', layout: 'vertical', margin: 'lg', spacing: 'sm',
        contents: [
          { type: 'text', text: '👤 お名前', size: 'sm', color: themeColor, weight: 'bold' },
          { type: 'text', text: details.name, size: 'sm' }
        ]
      });
    }

    bodyContents.push({ type: 'separator', margin: 'xl' });

    // フッターメッセージ
    bodyContents.push(flexText(notifMessages.confirmation_footer, { size: 'sm', align: 'center', margin: 'lg', color: '#555555' }));

    // 店舗が「予約確認のあとに送る」にした Flex Message を続けて送る（LINE メッセージタブ）
    const flexAttachments = await listLineFlexAttachments(storeId, 'confirm');
    await replyFlexMessage(replyToken, accessToken, '予約通知', [{
      type: 'bubble',
      size: 'mega',
      header: makeHeaderBox('【ご予約確認】', store.name, themeColor),
      body: {
        type: 'box',
        layout: 'vertical',
        contents: bodyContents,
        paddingAll: '20px'
      }
    }], flexAttachments);
    return NextResponse.json({ success: true });
  }

  // 店舗が登録した Flex Message のキーワード自動応答（完全一致。LINE メッセージタブ）
  const flexReply = await findLineFlexReplyForText(storeId, messageText);
  if (flexReply) {
    await replyRawMessages(replyToken, accessToken, flexReply);
    return NextResponse.json({ success: true });
  }

  return NextResponse.json({ success: true });
}
