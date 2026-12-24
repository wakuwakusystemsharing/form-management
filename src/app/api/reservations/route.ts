import { promoteFriendOnlyPatch } from '@/lib/line-friend-customers';
import { resolveSyncedCustomerName } from '@/lib/customer-name-sync';
import { NextResponse, after } from 'next/server';
import fs from 'fs';
import path from 'path';
import { getAppEnvironment } from '@/lib/env';
import { phoneForReservationLimit } from '@/lib/reservation-limit';
import { applyManualFormOverrides, resolveManualFormSettings, type ResolvedManualFormSettings } from '@/lib/manual-form-settings';
import { isVerifiedManualEntry } from '@/lib/manual-form-auth';
import { createAdminClient } from '@/lib/supabase';
import { fetchAllRows } from '@/lib/supabase-fetch-all';
import { getAccessibleStoreIds, resolveStoreScope } from '@/lib/admin-store-scope';
import { createReservationEvent, getBusyCalendarsByEvents, listStoreCalendarEventsInSlot } from '@/lib/google-calendar';
import { peakEventsInSlot, resolveMaxConcurrentEvents, resolveReservationSlotWindow } from '@/lib/staff-availability';
import { checkMenuCapacity, collectMenuCapacities, reservationCapacityKeys } from '@/lib/menu-capacity';
import { formAvailabilityCalendarIds, formEventCalendarId, stripServerOnlyCustomerInfo } from '@/lib/form-calendar';
import { listMenuCapacityBookings } from '@/lib/menu-capacity-service';
import { filterNoPreferenceStaffByRules } from '@/lib/staff-slot-rules';
import { normalizeForm } from '@/lib/form-normalizer';
import { sendReservationEmails } from '@/lib/reservation-email';
import { shouldSendReservationEmails } from '@/lib/reservation-email-policy';
import { scheduleFollowMessageForReservation } from '@/lib/follow-message-repository';
import { onReservationCreatedForWaitlist } from '@/lib/waitlist-service';
import { scheduleRichMenuSync } from '@/lib/line-rich-menu-service';
import { scheduleReservationNotify } from '@/lib/reservation-notify-service';
import { applyReservationCustomFieldTags } from '@/lib/reservation-tags-apply';
import { attachReservationSource, resolveActiveSourceCode } from '@/lib/reservation-source-repository';
import { stripTicketUse } from '@/lib/ticket-booking';
import { consumeTicketForReservation, prepareTicketForBooking } from '@/lib/ticket-booking-service';
import { applyNominationFeeToCustomerInfo } from '@/lib/nomination-fee';
import { isStayMode, prepareStayReservation, type StayPrepared } from '@/lib/stay-reservation';
import { sanitizeStaySettings } from '@/lib/stay-pricing';
import { categoryIdsOfSelection, resolveVisitDuration } from '@/lib/visit-duration';
import { occupiedCountByNight } from '@/lib/stay-availability';
import { checkStayNightsFree, insertStayReservationChecked, newStayReservationId } from '@/lib/stay-service';
import {
  findCustomerByLineOrPhone,
  createCustomer,
  updateCustomer,
  createCustomerVisit,
  recalculateCustomerStats,
  calculateTotalAmount,
} from '@/lib/customer-utils';

// 予約データの型定義
interface SelectedMenu {
  menu_id: string;
  menu_name: string;
  submenu_id?: string;
  submenu_name?: string;
}

interface SelectedOption {
  option_id: string;
  option_name: string;
  value: string;
}

interface Reservation {
  id: string;
  form_id: string;
  store_id: string;
  customer_name: string;
  customer_phone: string;
  customer_email?: string;
  selected_menus: SelectedMenu[];
  selected_options?: SelectedOption[];
  reservation_date: string;
  reservation_time: string;
  customer_info?: Record<string, string>;
  line_user_id?: string | null; // LINEユーザーID
  source_medium?: string | null; // 流入経路（web予約のみ）
  status: 'pending' | 'confirmed' | 'cancelled' | 'completed';
  created_at: string;
  updated_at: string;
  // 宿泊予約（booking_mode = 'stay'）のみ
  checkout_date?: string | null;
  stay_nights?: number | null;
  guest_counts?: Record<string, number> | null;
  guest_count?: number | null;
  stay_price_total?: number | null;
}

const VALID_SOURCE_MEDIUMS = ['line', 'instagram', 'facebook', 'x_twitter', 'google_maps', 'google_search', 'yahoo_search', 'direct'] as const;

// 一時的なJSONファイルでのデータ保存（開発用）
const DATA_DIR = path.join(process.cwd(), 'data');
const RESERVATIONS_FILE = path.join(DATA_DIR, 'reservations.json');

// データディレクトリとファイルの初期化
function initializeDataFile() {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
  
  if (!fs.existsSync(RESERVATIONS_FILE)) {
    fs.writeFileSync(RESERVATIONS_FILE, JSON.stringify([], null, 2));
  }
}

// 予約データの読み込み
function readReservations(): Reservation[] {
  initializeDataFile();
  const data = fs.readFileSync(RESERVATIONS_FILE, 'utf-8');
  return JSON.parse(data);
}

// 予約データの保存
function writeReservations(reservations: Reservation[]) {
  initializeDataFile();
  fs.writeFileSync(RESERVATIONS_FILE, JSON.stringify(reservations, null, 2));
}

/**
 * フォーム ID から正規化済み calendar_settings を取得。
 * フォームが見つからなければ null。
 */
async function getFormCalendarSettings(formId: string): Promise<any | null> {
  if (!formId) return null;
  const env = getAppEnvironment();

  if (env === 'local') {
    // ローカル: data/forms.json と data/forms_*.json から検索
    try {
      if (!fs.existsSync(DATA_DIR)) return null;
      const files = fs.readdirSync(DATA_DIR).filter((f) => f.startsWith('forms') && f.endsWith('.json'));
      for (const file of files) {
        try {
          const data = fs.readFileSync(path.join(DATA_DIR, file), 'utf-8');
          const arr = JSON.parse(data);
          if (Array.isArray(arr)) {
            const found = arr.find((f: any) => f?.id === formId);
            if (found) {
              const normalized = normalizeForm(found);
              return normalized?.config?.calendar_settings || null;
            }
          }
        } catch {
          /* ignore single-file parse errors */
        }
      }
    } catch (err) {
      console.error('[reservations] getFormCalendarSettings local error:', err);
    }
    return null;
  }

  // staging/production: Supabase
  const adminClient = createAdminClient();
  if (!adminClient) return null;
  const { data, error } = await (adminClient as any)
    .from('reservation_forms')
    .select('id, config, draft_config')
    .eq('id', formId)
    .single();
  if (error || !data) return null;
  const normalized = normalizeForm(data);
  return normalized?.config?.calendar_settings || null;
}

/**
 * フォーム ID から正規化済み form.config 全体を取得（form_type 等含む）。
 * フォームが見つからなければ null。
 */
async function getFormConfig(formId: string): Promise<any | null> {
  if (!formId) return null;
  const env = getAppEnvironment();

  if (env === 'local') {
    try {
      if (!fs.existsSync(DATA_DIR)) return null;
      const files = fs.readdirSync(DATA_DIR).filter((f) => f.startsWith('forms') && f.endsWith('.json'));
      for (const file of files) {
        try {
          const data = fs.readFileSync(path.join(DATA_DIR, file), 'utf-8');
          const arr = JSON.parse(data);
          if (Array.isArray(arr)) {
            const found = arr.find((f: any) => f?.id === formId);
            if (found) {
              const normalized = normalizeForm(found);
              return normalized?.config || null;
            }
          }
        } catch {
          /* ignore single-file parse errors */
        }
      }
    } catch (err) {
      console.error('[reservations] getFormConfig local error:', err);
    }
    return null;
  }

  const adminClient = createAdminClient();
  if (!adminClient) return null;
  const { data, error } = await (adminClient as any)
    .from('reservation_forms')
    .select('id, config, draft_config')
    .eq('id', formId)
    .single();
  if (error || !data) return null;
  const normalized = normalizeForm(data);
  return normalized?.config || null;
}

/**
 * 店舗 ID から、メールテンプレ差し込みに必要な店舗情報を取得（local / supabase 両対応）。
 */
async function getStoreForEmail(storeId: string): Promise<{
  name: string;
  address?: string | null;
  phone?: string | null;
  postal_code?: string | null;
  owner_email?: string | null;
} | null> {
  if (!storeId) return null;
  const env = getAppEnvironment();

  if (env === 'local') {
    try {
      const file = path.join(DATA_DIR, 'stores.json');
      if (!fs.existsSync(file)) return null;
      const arr = JSON.parse(fs.readFileSync(file, 'utf-8'));
      const found = Array.isArray(arr) ? arr.find((s: any) => s?.id === storeId) : null;
      if (!found) return null;
      return {
        name: found.name || '',
        address: found.address || null,
        phone: found.phone || null,
        postal_code: found.postal_code || null,
        owner_email: found.owner_email || null,
      };
    } catch (err) {
      console.error('[reservations] getStoreForEmail local error:', err);
      return null;
    }
  }

  const adminClient = createAdminClient();
  if (!adminClient) return null;
  const { data, error } = await (adminClient as any)
    .from('stores')
    .select('name, address, phone, postal_code, owner_email')
    .eq('id', storeId)
    .single();
  if (error || !data) return null;
  return data;
}

/**
 * フォーム ID から calendar_settings.max_concurrent_reservations_per_user を取得。
 * 互換性のため既存呼び出しを維持。
 */
async function getReservationLimitForForm(formId: string): Promise<number> {
  const settings = await getFormCalendarSettings(formId);
  const v = settings?.max_concurrent_reservations_per_user;
  return typeof v === 'number' && v > 0 ? Math.floor(v) : 0;
}

/**
 * 指定ユーザーの「未来かつ未キャンセル」の予約数を返す。
 * 判定: line_user_id がマッチする OR customer_phone がマッチする（OR 条件）。
 * 未来判定: reservation_date + reservation_time（JST）> NOW()。
 */
async function countActiveReservationsForUser(
  storeId: string,
  lineUserId: string | null | undefined,
  customerPhone: string | null | undefined
): Promise<number> {
  if (!lineUserId && !customerPhone) return 0;
  const env = getAppEnvironment();

  // JST の今（new Date は UTC ベースで保持されるが、+09:00 でフォーマットすれば良い）
  const now = new Date();
  // 日付絞り込み用の JST 日付文字列
  const jstParts = new Date(now.toLocaleString('en-US', { timeZone: 'Asia/Tokyo' }));
  const todayStr = `${jstParts.getFullYear()}-${String(jstParts.getMonth() + 1).padStart(2, '0')}-${String(jstParts.getDate()).padStart(2, '0')}`;
  const nowMs = now.getTime();

  const isFutureAndMatchUser = (r: {
    reservation_date?: string | null;
    reservation_time?: string | null;
    status?: string | null;
    line_user_id?: string | null;
    customer_phone?: string | null;
    store_id?: string | null;
  }): boolean => {
    if (!r) return false;
    if (r.store_id !== storeId) return false;
    if (r.status === 'cancelled') return false;
    const matchUser =
      (lineUserId && r.line_user_id && r.line_user_id === lineUserId) ||
      (customerPhone && r.customer_phone && r.customer_phone === customerPhone);
    if (!matchUser) return false;
    if (!r.reservation_date || !r.reservation_time) return false;
    const dt = new Date(`${r.reservation_date}T${r.reservation_time}+09:00`).getTime();
    return Number.isFinite(dt) && dt > nowMs;
  };

  if (env === 'local') {
    try {
      const all = readReservations();
      return all.filter(isFutureAndMatchUser).length;
    } catch (err) {
      console.error('[reservations] countActiveReservationsForUser local error:', err);
      return 0;
    }
  }

  const adminClient = createAdminClient();
  if (!adminClient) return 0;
  const orParts: string[] = [];
  if (lineUserId) orParts.push(`line_user_id.eq.${lineUserId}`);
  if (customerPhone) orParts.push(`customer_phone.eq.${customerPhone}`);
  const { data, error } = await (adminClient as any)
    .from('reservations')
    .select('reservation_date, reservation_time, status, line_user_id, customer_phone, store_id')
    .eq('store_id', storeId)
    .neq('status', 'cancelled')
    .gte('reservation_date', todayStr)
    .or(orParts.join(','));
  if (error || !data) return 0;
  return (data as any[]).filter(isFutureAndMatchUser).length;
}

/**
 * GET /api/reservations
 * サービス管理者用: 全店舗の予約一覧を取得
 * 
 * クエリパラメータ:
 * - store_id: 店舗IDでフィルタ
 * - status: ステータスでフィルタ
 * - date_from: 開始日（YYYY-MM-DD）
 * - date_to: 終了日（YYYY-MM-DD）
 */
export async function GET(request: Request) {
  try {
    const { searchParams } = new URL(request.url);
    const storeId = searchParams.get('store_id');
    const status = searchParams.get('status');
    const dateFrom = searchParams.get('date_from');
    const dateTo = searchParams.get('date_to');
    const env = getAppEnvironment();

    // ローカル環境: JSON から読み込み
    if (env === 'local') {
      let reservations = readReservations();

      // フィルタリング
      if (storeId) {
        reservations = reservations.filter(r => r.store_id === storeId);
      }

      if (status) {
        reservations = reservations.filter(r => r.status === status);
      }

      if (dateFrom) {
        reservations = reservations.filter(r => r.reservation_date >= dateFrom);
      }

      if (dateTo) {
        reservations = reservations.filter(r => r.reservation_date <= dateTo);
      }

      // 予約日時でソート（新しい順）
      reservations.sort((a, b) => {
        const dateA = new Date(`${a.reservation_date}T${a.reservation_time}`);
        const dateB = new Date(`${b.reservation_date}T${b.reservation_time}`);
        return dateB.getTime() - dateA.getTime();
      });

      return NextResponse.json(reservations);
    }

    // staging/production: Supabase から取得
    const adminClient = createAdminClient();
    if (!adminClient) {
      return NextResponse.json(
        { error: 'Supabase 接続エラー' },
        { status: 500 }
      );
    }

    // 見てよい店舗だけに絞る（マスター = 全店舗 / システム管理者 = 同じテナント / 店舗管理者 = 自分の店舗）
    const access = await getAccessibleStoreIds(request, adminClient);
    if (!access.ok) {
      return NextResponse.json({ error: access.error }, { status: access.status });
    }
    const scope = resolveStoreScope(access.storeIds, storeId);
    if (!scope.ok) {
      return NextResponse.json({ error: 'この店舗を表示する権限がありません' }, { status: 403 });
    }
    if (scope.storeIds && scope.storeIds.length === 0) {
      return NextResponse.json([]);
    }

    // 1 回の取得は 1000 件までなので、1000 件ずつ全件を取る（集計ダウンロードの件数が欠けないように）
    let reservations: unknown[];
    try {
      reservations = await fetchAllRows<unknown>((from, to) => {
        let query = (adminClient as any).from('reservations').select('*');
        if (scope.storeIds) query = query.in('store_id', scope.storeIds);
        if (status) query = query.eq('status', status);
        if (dateFrom) query = query.gte('reservation_date', dateFrom);
        if (dateTo) query = query.lte('reservation_date', dateTo);
        return query
          .order('reservation_date', { ascending: false })
          .order('reservation_time', { ascending: false })
          .order('id', { ascending: true })
          .range(from, to);
      });
    } catch (error) {
      console.error('[API] Reservations fetch error:', error);
      return NextResponse.json(
        { error: '予約データの取得に失敗しました' },
        { status: 500 }
      );
    }

    return NextResponse.json(reservations);
  } catch (error) {
    console.error('Reservations fetch error:', error);
    return NextResponse.json(
      { error: 'Internal server error' },
      { status: 500 }
    );
  }
}

/**
 * POST /api/reservations
 * 新規予約作成（顧客向けフォームから）
 */
export async function POST(request: Request) {
  try {
    const body = await request.json();
    // 「予定を作ったカレンダー」はサーバーだけが記録する（フォームから届いた値は使わない）
    if (body && body.customer_info && typeof body.customer_info === 'object' && !Array.isArray(body.customer_info)) {
      body.customer_info = stripTicketUse(stripServerOnlyCustomerInfo(body.customer_info));
    }

    // バリデーション
    if (!body.form_id || !body.store_id) {
      return NextResponse.json(
        { error: 'form_idとstore_idは必須です' },
        { status: 400 }
      );
    }

    // フォーム設定を取得（同時予約数チェック + 名前/電話の表示設定 + 宿泊モードの判定で共用）
    let formCalendarSettings: any = null;
    try {
      formCalendarSettings = await getFormCalendarSettings(body.form_id);
    } catch (err) {
      console.error('[reservations] getFormCalendarSettings error:', err);
    }

    // === 宿泊モード（booking_mode = 'stay'）===
    // チェックイン日 〜 チェックアウト日・人数を検証し、料金はサーバーで再計算する（クライアント値は使わない）
    const isStay = isStayMode(formCalendarSettings);
    let stayPrepared: StayPrepared | null = null;
    if (isStay) {
      const prepared = prepareStayReservation(formCalendarSettings, body);
      if (!prepared.ok) {
        return NextResponse.json({ error: prepared.error, code: 'stay_invalid' }, { status: 400 });
      }
      stayPrepared = prepared.value;
      body.reservation_date = stayPrepared.reservation_date;
      body.reservation_time = stayPrepared.reservation_time;
      body.booking_mode = 'stay';
      body.customer_info = { ...(body.customer_info || {}), ...stayPrepared.customer_info };
      // 第二・第三希望は宿泊では使わない
      body.reservation_date2 = null; body.reservation_time2 = null;
      body.reservation_date3 = null; body.reservation_time3 = null;
    }

    if (!body.reservation_date || !body.reservation_time) {
      return NextResponse.json(
        { error: '予約日時は必須です' },
        { status: 400 }
      );
    }

    // 名前/電話の表示設定が false ならフォールバック値を埋め、必須バリデーションをスキップ
    const showName = formCalendarSettings?.show_customer_name !== false;
    const showPhone = formCalendarSettings?.show_customer_phone !== false;
    if (!showName && !body.customer_name) {
      body.customer_name = body.line_display_name || '未記入';
    }
    if (!showPhone && !body.customer_phone) {
      body.customer_phone = '未記入';
    }
    if (!body.customer_name || !body.customer_phone) {
      return NextResponse.json(
        { error: '顧客名と電話番号は必須です' },
        { status: 400 }
      );
    }

    // 店舗側手動予約フォーム（スタッフの代理登録）からの送信か
    const isManualEntry = body.manual_entry === true;
    if (isManualEntry) {
      // 後から手動登録と識別できるよう customer_info に印を付ける（サーバー側で強制）
      body.customer_info = { ...(body.customer_info || {}), entry_source: 'staff_manual' };
    }
    // 店舗側手動予約フォームの設定（src/lib/manual-form-settings.ts）。
    // manual_entry はフォームが送ってくる値なので、その店舗にログインしていると確認できた送信にだけ効かせる
    // （確認できないときは null = お客様のフォームと同じ規則で受け付ける）
    let manualSettings: ResolvedManualFormSettings | null = null;
    if (isManualEntry && await isVerifiedManualEntry(request, body.store_id)) {
      try {
        manualSettings = resolveManualFormSettings((await getFormConfig(body.form_id))?.manual_form_settings);
      } catch (err) {
        console.error('[reservations] manual form settings error:', err);
      }
    }
    const manualAllowFull = manualSettings?.allowFullSlots === true;
    // 「お名前を顧客情報の顧客名に反映する」（既定 OFF）: 入力されたお名前で、既存の顧客の顧客名を置き換える
    const syncedCustomerNamePatch = (existing: { name?: string | null }): { name?: string } => {
      const name = resolveSyncedCustomerName(formCalendarSettings, {
        name: body.customer_name,
        lineDisplayName: body.line_display_name,
        manualEntry: isManualEntry,
        currentName: existing.name,
      });
      return name ? { name } : {};
    };
    // CRM 顧客照合に使う電話番号。手動登録で LINE 識別 ID が指定されている場合は
    // 電話番号での照合を行わない（電話番号の共有・入力ミスで別の顧客に紐付く事故を防ぐ）
    const crmLookupPhone: string | null =
      (isManualEntry && body.line_user_id) ? null : (body.customer_phone || null);

    // スタッフへのお知らせ（「新しい予約が入ったとき」が ON の店舗だけ。レスポンスを返したあとに送る）。
    // 店舗が自分で入れた予約（手動予約・カレンダーからの登録）は知らせない。
    // Web 予約などで店舗通知メールを送る予約は、メールが二重にならないよう LINE だけにする
    const notifyStaffOfNewReservation = async (saved: any) => {
      if (isManualEntry || !saved) return;
      let skipEmail = false;
      try {
        skipEmail = shouldSendReservationEmails(await getFormConfig(body.form_id), { manualEntry: false });
      } catch {
        skipEmail = false;
      }
      scheduleReservationNotify({ storeId: body.store_id, kind: 'created', reservation: saved, origin: new URL(request.url).origin, skipEmail });
    };

    // カスタム項目の選択肢に付けたタグを予約に紐付いた顧客へ付与する（失敗しても予約は成功扱い）
    const applyCustomFieldTagsSafely = async (customerId: string | null) => {
      if (!customerId) return;
      const customFields = body.customer_info?.custom_fields;
      if (!customFields || typeof customFields !== 'object') return;
      try {
        const formConfig = await getFormConfig(body.form_id);
        const result = await applyReservationCustomFieldTags({
          storeId: body.store_id,
          lineUserId: body.line_user_id || null,
          phone: crmLookupPhone,
          formConfig,
          customFields,
        });
        if (result.applied.length > 0 && !result.customerId) {
          console.warn('[Reservation] タグ付与スキップ:', result.reason, { storeId: body.store_id, formId: body.form_id });
        }
      } catch (error) {
        console.error('[Reservation] タグ付与に失敗しました:', error);
      }
    };

    // 同一ユーザーの同時予約数制限チェック（form 設定で >0 の場合のみ）
    // 手動予約フォームからの登録は、予約フォームの上限ではなく手動予約用の上限（未設定 = 制限なし）で見る
    try {
      const v = manualSettings ? manualSettings.maxPerUser : formCalendarSettings?.max_concurrent_reservations_per_user;
      const limit = typeof v === 'number' && v > 0 ? Math.floor(v) : 0;
      if (limit > 0) {
        const activeCount = await countActiveReservationsForUser(
          body.store_id,
          body.line_user_id || null,
          // 「未記入」（電話番号なし）どうしを同じ人として数えない
          phoneForReservationLimit(crmLookupPhone)
        );
        if (activeCount >= limit) {
          return NextResponse.json(
            {
              error: '既に予約があります。予約が過ぎるまで新しい予約はできません。',
              code: 'concurrent_reservation_limit',
            },
            { status: 409 }
          );
        }
      }
    } catch (err) {
      // 上限チェック自体の失敗で予約を止めるのは過剰なのでログのみ
      console.error('[reservations] concurrent reservation check error:', err);
    }

    // 指名料: フォームから送られてきた金額をフォーム設定で確かめ直す（指名していない・設定が無いなら消す）
    if (body.customer_info && typeof body.customer_info === 'object' && body.customer_info.nomination_fee !== undefined) {
      let staffSelectionForFee: any = null;
      try {
        staffSelectionForFee = body.staff_id ? (await getFormConfig(body.form_id))?.staff_selection : null;
      } catch {
        staffSelectionForFee = null;
      }
      applyNominationFeeToCustomerInfo(body.customer_info, staffSelectionForFee, body.staff_id);
    }

    // 回数券を使う予約（予約フォームで「回数券を使う」を選んだとき。src/lib/ticket-booking.ts）:
    // 保存の前に、その券をこの予約に使えるかを確かめる。使えなければ予約を作らない（お客様が選び直せるように）。
    // 回数を減らすのは、予約を保存したあと
    if (!isManualEntry && body.use_ticket_id) {
      let ticketFormConfig: any = null;
      try {
        ticketFormConfig = await getFormConfig(body.form_id);
      } catch {
        ticketFormConfig = null;
      }
      const prepared = await prepareTicketForBooking({
        storeId: body.store_id,
        formConfig: ticketFormConfig,
        ticketId: body.use_ticket_id,
        lineUserId: body.line_user_id || null,
        reservationDate: body.reservation_date,
        selectedMenus: body.selected_menus,
      });
      if (!prepared.ok) {
        return NextResponse.json({ error: prepared.error, code: 'ticket_unavailable' }, { status: 409 });
      }
      body.customer_info = { ...(body.customer_info || {}), ticket_use: prepared.use };
    }

    const env = getAppEnvironment();

    // ローカル環境: JSON に保存
    if (env === 'local') {
      // === CRM顧客自動統合ロジック ===
      // 統計値（total_visits / total_spent / first_visit_date / last_visit_date）は
      // customer_visits を真実の源として、後段で recalculateCustomerStats() により導出する。
      // ここでは「LINE 情報や名前など顧客プロフィール側のデータ」だけを更新する。
      let customerId: string | null = null;
      try {
        const existingCustomer = await findCustomerByLineOrPhone(
          body.store_id,
          body.line_user_id,
          crmLookupPhone
        );

        if (existingCustomer) {
          await updateCustomer(existingCustomer.id, {
            // LINE情報があれば更新（既存値を保持）
            line_display_name: body.line_display_name || existingCustomer.line_display_name,
            line_picture_url: body.line_picture_url || existingCustomer.line_picture_url,
            line_status_message: body.line_status_message || existingCustomer.line_status_message,
            line_os: body.line_os || existingCustomer.line_os,
            // null/undefined = LIFF で取得失敗 = 不明、既存値を保持。boolean なら上書き。
            line_friend_flag:
              typeof body.line_friend_flag === 'boolean'
                ? body.line_friend_flag
                : existingCustomer.line_friend_flag,
            // 友だち登録だけで自動登録されていた顧客なら、印を外して予約時の名前・電話番号を入れる
            ...promoteFriendOnlyPatch(existingCustomer, { name: body.customer_name, phone: body.customer_phone, email: body.customer_email }),
            // 「お名前を顧客情報の顧客名に反映する」が ON のフォーム: 入力されたお名前で顧客名を置き換える
            ...syncedCustomerNamePatch(existingCustomer),
          });
          customerId = existingCustomer.id;
        } else {
          const newCustomer = await createCustomer({
            store_id: body.store_id,
            line_user_id: body.line_user_id,
            name: body.customer_name,
            phone: body.customer_phone,
            email: body.customer_email,
            gender: body.customer_info?.gender,
            line_display_name: body.line_display_name,
            line_picture_url: body.line_picture_url,
            line_status_message: body.line_status_message,
            line_email: body.line_email,
            line_language: body.line_language,
            line_os: body.line_os,
            // 不明（null/undefined）時は false 初期値。webhook の follow で後から true に更新される想定。
            line_friend_flag: body.line_friend_flag === true,
            customer_type: 'new',
            // 統計値は customer_visit 作成後に recalc するので、ここでは初期値のみ
            first_visit_date: null,
            last_visit_date: null,
            total_visits: 0,
            total_spent: 0,
          });
          customerId = newCustomer.id;
        }
      } catch (error) {
        console.error('[CRM] Customer integration error:', error);
        // エラーが発生しても予約作成は継続
      }

      // 予約ID生成
      const reservationId = `rsv_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`;

      const newReservation: Reservation = {
        id: reservationId,
        form_id: body.form_id,
        store_id: body.store_id,
        customer_name: body.customer_name,
        customer_phone: body.customer_phone,
        customer_email: body.customer_email,
        selected_menus: body.selected_menus || [],
        selected_options: body.selected_options,
        reservation_date: body.reservation_date,
        reservation_time: body.reservation_time,
        customer_info: body.customer_info,
        line_user_id: body.line_user_id || null, // LINEユーザーID
        source_medium: (!isManualEntry && VALID_SOURCE_MEDIUMS.includes(body.source_medium)) ? body.source_medium : null,
        status: 'pending',
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      };

      // スタッフ選択（local はカレンダー連携なし: 名前の記録のみ）
      if (body.staff_id || body.staff_no_preference === true) {
        try {
          const formConfigForStaff = await getFormConfig(body.form_id);
          const localStaff = (formConfigForStaff?.staff_selection?.staff || []).find((m: any) => m && m.id === body.staff_id);
          (newReservation as any).staff_id = localStaff?.id || null;
          (newReservation as any).staff_name = localStaff?.name || null;
          (newReservation as any).staff_no_preference = body.staff_no_preference === true;
        } catch {
          // localのスタッフ解決失敗は無視
        }
      }

      const reservations = readReservations();

      // 宿泊予約: 同じ夜の空きを確認してから保存（local はカレンダー予定なし）
      if (stayPrepared) {
        const settings = sanitizeStaySettings(formCalendarSettings?.stay_settings);
        const occupied = occupiedCountByNight(
          { from: stayPrepared.nights[0], to: stayPrepared.nights[stayPrepared.nights.length - 1] },
          reservations.filter((r: any) => r.store_id === body.store_id),
          [],
          settings
        );
        const roomCount = Math.max(1, settings.room_count || 1);
        const full = stayPrepared.nights.find((n) => (occupied.get(n) || 0) >= roomCount);
        if (full) {
          return NextResponse.json(
            { error: '申し訳ありません。選択された日程はただいま埋まってしまいました。別の日程をお選びください。', code: 'slot_taken' },
            { status: 409 }
          );
        }
        Object.assign(newReservation as any, {
          checkout_date: stayPrepared.checkout_date,
          stay_nights: stayPrepared.stay_nights,
          guest_counts: stayPrepared.guest_counts,
          guest_count: stayPrepared.guest_count,
          stay_price_total: stayPrepared.stay_price_total,
        });
      }

      // 流入経路: フォームが送ってきた合言葉が、この店舗の有効な経路のものなら記録する（手動予約では記録しない）
      const localSourceCode = isManualEntry ? null : await resolveActiveSourceCode(body.store_id, (body as { source_code?: unknown }).source_code);
      if (localSourceCode) (newReservation as any).source_code = localSourceCode;

      reservations.push(newReservation);
      writeReservations(reservations);
      // 回数券を使う予約: ここで 1 回減らす（減らせなくても予約は成功のまま。予約詳細に出す）
      if ((await consumeTicketForReservation(body.store_id, newReservation)) === 'failed' && body.customer_info?.ticket_use) {
        // このあとの来店履歴の金額に、売上から引く額を使わない
        Object.assign(body.customer_info.ticket_use, { status: 'failed', sales_exclude: 0 });
      }

      // 3. 来店履歴を作成 → 統計を再計算
      if (customerId) {
        try {
          await createCustomerVisit({
            customer_id: customerId,
            store_id: body.store_id,
            reservation_id: reservationId,
            visit_date: body.reservation_date,
            visit_time: body.reservation_time,
            visit_type: 'reservation',
            treatment_menus: body.selected_menus,
            amount: calculateTotalAmount(body.selected_menus, body.selected_options, body.customer_info) + (stayPrepared?.stay_price_total || 0),
          });
          await recalculateCustomerStats(customerId);
        } catch (error) {
          console.error('[CRM] Customer visit creation error:', error);
        }
      }
      await applyCustomFieldTagsSafely(customerId);

      // 3-2. フォローメッセージの配信予定（店舗のフォロー設定が ON かつ LINE ユーザーの予約のみ。失敗しても予約は成功扱い）
      await scheduleFollowMessageForReservation({
        id: newReservation.id,
        store_id: newReservation.store_id,
        line_user_id: newReservation.line_user_id,
        customer_id: customerId,
        reservation_date: newReservation.reservation_date,
        created_at: newReservation.created_at,
        status: newReservation.status,
      });

      // 4. Web 予約フォーム（+「LINE予約フォームでも店舗通知メールを送る」が ON の LINE 予約フォーム。手動予約は除く）
      //    の場合、お客様 / 店舗にメール送信
      //    Vercel サーバーレスでは return 後に fire-and-forget 処理が打ち切られるため、
      //    after() でレスポンス送信後の実行を保証する
      try {
        const formConfig = await getFormConfig(body.form_id);
        if (shouldSendReservationEmails(formConfig, { manualEntry: isManualEntry })) {
          const storeInfo = await getStoreForEmail(body.store_id);
          if (storeInfo) {
            after(async () => {
              try {
                await sendReservationEmails({
                  reservation: {
                    id: newReservation.id,
                    customer_name: newReservation.customer_name,
                    customer_phone: newReservation.customer_phone,
                    customer_email: newReservation.customer_email,
                    reservation_date: newReservation.reservation_date,
                    reservation_time: newReservation.reservation_time,
                    selected_menus: newReservation.selected_menus,
                    selected_options: newReservation.selected_options || null,
                    customer_info: newReservation.customer_info || null,
                    message: body.message || null,
                    staff_name: (newReservation as any).staff_name || null,
                    staff_no_preference: body.staff_no_preference === true,
                    booking_mode: body.booking_mode || null,
                  },
                  store: storeInfo as any,
                  form: { config: formConfig },
                });
              } catch (e) {
                console.error('[API] reservation email error (local):', e);
              }
            });
          }
        }
      } catch (emailError) {
        console.error('[API] reservation email orchestration error:', emailError);
      }

      // 空き待ち: この人の同じ日時の空き待ちを「予約済み」にする（失敗しても予約は成功扱い）
      await onReservationCreatedForWaitlist({ storeId: body.store_id, lineUserId: body.line_user_id, date: body.reservation_date, time: body.reservation_time });
      // リッチメニューのお客様ごとの切り替え: 予約で条件（来店回数・予約したメニューなど）が変わるので見直す（出していない店舗では何もしない）
      scheduleRichMenuSync(body.store_id);
      await notifyStaffOfNewReservation(newReservation);

      return NextResponse.json(newReservation, { status: 201 });
    }

    // staging/production: Supabase に保存
    const adminClient = createAdminClient();
    if (!adminClient) {
      return NextResponse.json(
        { error: 'Supabase 接続エラー' },
        { status: 500 }
      );
    }

    // === CRM顧客自動統合ロジック ===
    // 統計値は customer_visits を真実の源として後段で recalc する。
    // ここでは顧客プロフィール（名前・LINE 情報）だけ整備する。
    let customerId: string | null = null;
    try {
      const existingCustomer = await findCustomerByLineOrPhone(
        body.store_id,
        body.line_user_id,
        crmLookupPhone
      );

      if (existingCustomer) {
        await updateCustomer(existingCustomer.id, {
          line_display_name: body.line_display_name || existingCustomer.line_display_name,
          line_picture_url: body.line_picture_url || existingCustomer.line_picture_url,
          line_status_message: body.line_status_message || existingCustomer.line_status_message,
          line_os: body.line_os || existingCustomer.line_os,
          line_friend_flag: body.line_friend_flag || existingCustomer.line_friend_flag,
          // 友だち登録だけで自動登録されていた顧客なら、印を外して予約時の名前・電話番号を入れる
          ...promoteFriendOnlyPatch(existingCustomer, { name: body.customer_name, phone: body.customer_phone, email: body.customer_email }),
            // 「お名前を顧客情報の顧客名に反映する」が ON のフォーム: 入力されたお名前で顧客名を置き換える
            ...syncedCustomerNamePatch(existingCustomer),
        });
        customerId = existingCustomer.id;
      } else {
        // 新規顧客を作成。同一 LINE ID で同時に検索→作成が走った場合の競合は
        // unique_customers_store_line_user 違反として createCustomer 内で例外になる。
        // フォールバックとしてもう一度 findCustomerByLineOrPhone を試して救済する。
        try {
          const newCustomer = await createCustomer({
            store_id: body.store_id,
            line_user_id: body.line_user_id,
            name: body.customer_name,
            phone: body.customer_phone,
            email: body.customer_email,
            gender: body.customer_info?.gender,
            line_display_name: body.line_display_name,
            line_picture_url: body.line_picture_url,
            line_status_message: body.line_status_message,
            line_email: body.line_email,
            line_language: body.line_language,
            line_os: body.line_os,
            // 不明（null/undefined）時は false 初期値。webhook の follow で後から true に更新される想定。
            line_friend_flag: body.line_friend_flag === true,
            customer_type: 'new',
            first_visit_date: null,
            last_visit_date: null,
            total_visits: 0,
            total_spent: 0,
          });
          customerId = newCustomer.id;
        } catch (createError) {
          console.warn('[CRM] createCustomer failed (likely race), retry lookup:', createError);
          const retryCustomer = await findCustomerByLineOrPhone(
            body.store_id,
            body.line_user_id,
            crmLookupPhone
          );
          if (retryCustomer) {
            customerId = retryCustomer.id;
          } else {
            throw createError;
          }
        }
      }
    } catch (error) {
      console.error('[CRM] Customer integration error:', error);
      // エラーが発生しても予約作成は継続
    }

    // 既存カラム用のデータを抽出（後方互換性のため）
    const selectedMenus = body.selected_menus || [];
    const customerInfo = body.customer_info || {};

    // === スタッフ選択 ===
    // フォーム設定からスタッフを解決。カレンダーモードでは送信直前の空き再チェック（ダブルブッキング対策）と
    // 指名なしの自動割当（空いているスタッフからランダム）を行う。
    let staffFields: {
      staff_id: string | null;
      staff_name: string | null;
      staff_calendar_id: string | null;
      staff_no_preference: boolean;
    } = { staff_id: null, staff_name: null, staff_calendar_id: null, staff_no_preference: body.staff_no_preference === true };
    let staffCalendarIdForEvent: string | null = null;
    let staffNameForEvent: string | null = null;
    let staffEventColorId: string | null = null;

    if (body.staff_id || body.staff_no_preference === true) {
      try {
        const rawFormConfigForStaff = await getFormConfig(body.form_id);
        // 手動予約フォームの「受付期間の制限を外す」「営業時間外・定休日も選べる」は、指名なしの自動割当の規則にも同じように効かせる
        const formConfigForStaff = (manualSettings && rawFormConfigForStaff)
          ? applyManualFormOverrides(structuredClone(rawFormConfigForStaff))
          : rawFormConfigForStaff;
        const ss = formConfigForStaff?.staff_selection;
        const bookingModeForStaff = body.booking_mode || customerInfo.booking_mode
          || formConfigForStaff?.calendar_settings?.booking_mode || 'calendar';
        // 宿泊モードはスタッフカレンダーの空きを見ない（担当名の記録のみ）
        const isCalendarMode = bookingModeForStaff !== 'multiple_dates' && bookingModeForStaff !== 'stay';

        if (ss?.enabled === true) {
          const allStaff = Array.isArray(ss.staff) ? ss.staff : [];
          const staffWithCalendar = allStaff.filter((m: any) => m && m.id && m.name && m.calendar_id);

          // 予約枠の時間帯（空き再チェック用）。所要時間不明時は30分枠で判定
          const durationMin = Number(customerInfo.total_duration) > 0 ? Number(customerInfo.total_duration) : 30;
          const slotStart = new Date(`${body.reservation_date}T${body.reservation_time}:00+09:00`);
          const slotEnd = new Date(slotStart.getTime() + durationMin * 60 * 1000);

          if (body.staff_id) {
            // スタッフ指名あり
            const member = allStaff.find((m: any) => m && m.id === body.staff_id);
            if (!member) {
              return NextResponse.json(
                { error: '選択されたスタッフが見つかりません。フォームを開き直してもう一度お試しください。' },
                { status: 400 }
              );
            }
            staffFields = {
              staff_id: member.id,
              staff_name: member.name,
              staff_calendar_id: isCalendarMode && member.calendar_id ? member.calendar_id : null,
              staff_no_preference: false,
            };
            staffNameForEvent = member.name;
            if (isCalendarMode && member.calendar_id) {
              staffCalendarIdForEvent = member.calendar_id;
              staffEventColorId = typeof member.event_color_id === 'string' && /^([1-9]|1[01])$/.test(member.event_color_id)
                ? member.event_color_id : null;
              // 直前の空き再チェック（失敗時は従来どおり続行）。手動予約フォームの「満席の時間にも登録できる」のときは見ない
              if (!manualAllowFull) try {
                const busy = await getBusyCalendarsByEvents([member.calendar_id], slotStart, slotEnd, body.store_id);
                if (busy.has(member.calendar_id)) {
                  return NextResponse.json(
                    { error: '申し訳ありません。選択された日時はただいま埋まってしまいました。別の日時をお選びください。', code: 'slot_taken' },
                    { status: 409 }
                  );
                }
              } catch (fbError) {
                console.error('[API] staff availability check error (named):', fbError);
              }
            }
          } else if (isCalendarMode && staffWithCalendar.length > 0) {
            // 指名なし: 選択されたメニュー/オプションに対応でき、かつ空いているスタッフからランダムに割当
            // （メニューオプション設定で非表示にしたメニュー/オプションを含む予約は、そのスタッフへ割り当てない）
            const selectedMenuIds = (body.selected_menus || [])
              .map((m: any) => m && m.menu_id)
              .filter((id: unknown): id is string => typeof id === 'string' && !!id);
            const selectedOptionIds = (body.selected_options || [])
              .map((op: any) => op && op.option_id)
              .filter((id: unknown): id is string => typeof id === 'string' && !!id);
            const canHandleSelection = (m: any) => {
              const hiddenMenus = Array.isArray(m.hidden_menu_ids) ? m.hidden_menu_ids : [];
              const hiddenOptions = Array.isArray(m.hidden_option_ids) ? m.hidden_option_ids : [];
              return !selectedMenuIds.some((id: string) => hiddenMenus.includes(id))
                && !selectedOptionIds.some((id: string) => hiddenOptions.includes(id));
            };
            const menuCapableStaff = staffWithCalendar.filter(canHandleSelection);
            if (menuCapableStaff.length === 0) {
              return NextResponse.json(
                { error: '申し訳ありません。選択されたメニューに対応できるスタッフがいません。メニューをご確認ください。', code: 'slot_taken' },
                { status: 409 }
              );
            }
            // 「指名なしの自動割当の対象にする」が OFF のスタッフと、スタッフごとの希望日時設定
            // （営業時間・事前予約可能日数・予約受付開始・✕にする時間帯・祝日）でその日時を受けられないスタッフは候補から外す。
            // 画面の〇✕と同じ規則（src/lib/staff-slot-rules.ts）。以前はカレンダーの予定だけを見ていたため、
            // 受付期間外・営業時間外のスタッフにも割り当てられていた
            const capableStaff = filterNoPreferenceStaffByRules(
              menuCapableStaff,
              formConfigForStaff?.calendar_settings,
              {
                date: body.reservation_date,
                time: String(body.reservation_time || '').slice(0, 5),
                durationMinutes: Number(customerInfo.total_duration) > 0 ? Number(customerInfo.total_duration) : 0,
                now: new Date(),
              }
            );
            if (capableStaff.length === 0) {
              console.warn('[API] no-preference: no staff can take this slot by rules:', { storeId: body.store_id, date: body.reservation_date, time: body.reservation_time });
              return NextResponse.json(
                { error: '申し訳ありません。選択された日時は「指名なし」ではご予約いただけません。別の日時をお選びください。', code: 'slot_taken' },
                { status: 409 }
              );
            }
            // 空きは「予定一覧」で確認する（freeBusy は終日予定を返さないため、終日の「予約不可」を
            // 入れたスタッフが空き扱いになり、画面では✕のスタッフに割り当てられる事象があった）。
            // 取得に失敗したカレンダーは埋まり扱い。全員の確認ができないときは割り当てずに 409 で止める
            // （予定のあるスタッフにランダムで入れてしまうより、お客様に選び直してもらう方が安全）
            let candidates: any[];
            try {
              const busy = await getBusyCalendarsByEvents(
                capableStaff.map((m: any) => m.calendar_id),
                slotStart,
                slotEnd,
                body.store_id
              );
              candidates = capableStaff.filter((m: any) => !busy.has(m.calendar_id));
            } catch (fbError) {
              console.error('[API] staff availability check error (no preference):', fbError);
              candidates = [];
            }
            // 手動予約フォームの「満席の時間にも登録できる」: 空いているスタッフがいなければ、対応できるスタッフの誰かに入れる
            if (candidates.length === 0 && manualAllowFull) candidates = capableStaff;
            if (candidates.length === 0) {
              return NextResponse.json(
                { error: '申し訳ありません。選択された日時はただいま埋まってしまいました。別の日時をお選びください。', code: 'slot_taken' },
                { status: 409 }
              );
            }
            const member = candidates[Math.floor(Math.random() * candidates.length)];
            staffFields = {
              staff_id: member.id,
              staff_name: member.name,
              staff_calendar_id: member.calendar_id,
              staff_no_preference: true,
            };
            staffNameForEvent = member.name;
            staffCalendarIdForEvent = member.calendar_id;
            staffEventColorId = typeof member.event_color_id === 'string' && /^([1-9]|1[01])$/.test(member.event_color_id)
              ? member.event_color_id : null;
          }
        }
      } catch (staffError) {
        console.error('[API] staff resolution error:', staffError);
        // スタッフ解決に失敗しても予約は継続（従来どおり店舗カレンダーへ）
      }
    }

    // 店舗カレンダーの「同時刻に埋まるイベント数」をサーバー側でも再確認する（ダブルブッキング防止）。
    // 画面の〇✕はフォームを開いたときの予定で描かれるため、開いてから送信するまでに他の予約が入ると
    // 古い〇のまま送信される。ここで送信時点の予定を数え、上限に達していれば 409 で選び直してもらう。
    // 対象: カレンダー表示モードで店舗カレンダーへ予定を作る予約（スタッフカレンダーへ作るときは上で確認済み）。
    // 店舗側の手動予約フォームも対象。予定を確認できないときは安全側で止める。
    {
      const bookingModeForCheck = body.booking_mode || customerInfo.booking_mode
        || formCalendarSettings?.booking_mode || 'calendar';

      // メニュー / オプションごとの枠数（src/lib/menu-capacity.ts）。同じフォームの予約のうち、同じ項目を選んだものが
      // その時間に枠数ぶん入っていれば 409。「このメニューの枠数だけで決める」のメニューだけを選んだ予約は、
      // 下の全体の枠数（同時刻に埋まるイベント数）の確認を飛ばす
      let ignoreTotalByMenuCapacity = false;
      if (!stayPrepared && bookingModeForCheck === 'calendar' && !manualAllowFull) {
        const capacityKeys = reservationCapacityKeys(body);
        const capacityMap = capacityKeys.length > 0 ? collectMenuCapacities(await getFormConfig(body.form_id)) : {};
        const capacityWindow = resolveReservationSlotWindow(
          body.reservation_date,
          String(body.reservation_time || '').slice(0, 5),
          customerInfo.total_duration,
          formCalendarSettings
        );
        if (capacityWindow && capacityKeys.some((k) => !!capacityMap[k])) {
          let capacityBookings;
          try {
            capacityBookings = await listMenuCapacityBookings({
              storeId: body.store_id,
              formId: body.form_id,
              map: capacityMap,
              calendarSettings: formCalendarSettings,
              fromDate: new Date(capacityWindow.slotStart.getTime() + 8 * 60 * 60 * 1000 - 24 * 60 * 60 * 1000).toISOString().slice(0, 10),
              toDate: new Date(capacityWindow.slotEnd.getTime() + 9 * 60 * 60 * 1000).toISOString().slice(0, 10),
            });
          } catch (capacityError) {
            console.error('[API] menu capacity check error:', capacityError);
            return NextResponse.json(
              { error: '空き状況を確認できませんでした。しばらく時間をおいてからもう一度お試しください。', code: 'slot_taken' },
              { status: 409 }
            );
          }
          const capacityResult = checkMenuCapacity(
            capacityMap, capacityKeys, capacityBookings,
            capacityWindow.slotStart.getTime(), capacityWindow.slotEnd.getTime()
          );
          if (capacityResult.full) {
            console.warn('[API] slot taken (menu capacity):', { storeId: body.store_id, date: body.reservation_date, time: body.reservation_time, key: capacityResult.fullKey });
            return NextResponse.json(
              { error: '申し訳ありません。選択されたメニューは、この日時の予約枠が埋まってしまいました。別の日時をお選びください。', code: 'slot_taken' },
              { status: 409 }
            );
          }
          ignoreTotalByMenuCapacity = capacityResult.ignoreTotal;
        }
      }

      if (!stayPrepared && bookingModeForCheck === 'calendar' && !staffCalendarIdForEvent && !ignoreTotalByMenuCapacity && !manualAllowFull) {
        const { data: storeForCheck } = await (adminClient as any)
          .from('stores')
          .select('google_calendar_id, google_calendar_source')
          .eq('id', body.store_id)
          .single();
        // 空きを見るカレンダー: 店舗のカレンダー。フォームごとのマイカレンダーを使うフォームは、そのカレンダー
        // （+ 設定によって店舗のカレンダー）。src/lib/form-calendar.ts
        const checkCalendarIds = formAvailabilityCalendarIds(await getFormConfig(body.form_id), storeForCheck);
        const window = resolveReservationSlotWindow(
          body.reservation_date,
          body.reservation_time,
          customerInfo.total_duration,
          formCalendarSettings
        );
        if (checkCalendarIds.length > 0 && window) {
          const maxConcurrent = resolveMaxConcurrentEvents(formCalendarSettings);
          let count: number;
          try {
            const lists = await Promise.all(
              checkCalendarIds.map((calendarId) => listStoreCalendarEventsInSlot(calendarId, window.slotStart, window.slotEnd, body.store_id))
            );
            // 同時に重なる予定の数の最大値（時間がずれている予定は別々に数えない）。複数のカレンダーの予定はまとめてから数える
            count = peakEventsInSlot(lists.flat(), window.slotStart, window.slotEnd);
          } catch (checkError) {
            console.error('[API] store calendar availability check error:', checkError);
            return NextResponse.json(
              { error: '空き状況を確認できませんでした。しばらく時間をおいてからもう一度お試しください。', code: 'slot_taken' },
              { status: 409 }
            );
          }
          if (count >= maxConcurrent) {
            console.warn('[API] slot taken (store calendar):', { storeId: body.store_id, date: body.reservation_date, time: body.reservation_time, count, maxConcurrent });
            return NextResponse.json(
              { error: '申し訳ありません。選択された日時はただいま埋まってしまいました。別の日時をお選びください。', code: 'slot_taken' },
              { status: 409 }
            );
          }
        }
      }
    }

    // menu_nameとsubmenu_nameを抽出（最初のメニューから）
    let menuName = '';
    let submenuName: string | null = null;
    if (selectedMenus.length > 0) {
      const firstMenu = selectedMenus[0];
      menuName = firstMenu.menu_name || '';
      submenuName = firstMenu.submenu_name || null;
    }

    // customer_infoから既存カラム用の値を抽出
    const gender = customerInfo.gender || null;
    const visitCount = customerInfo.visit_count || null;
    const coupon = customerInfo.coupon || null;

    const newReservation = {
      form_id: body.form_id,
      store_id: body.store_id,
      customer_name: body.customer_name,
      customer_phone: body.customer_phone,
      customer_email: body.customer_email || null,
      // 既存カラム（後方互換性のため）
      menu_name: menuName || '未選択',
      submenu_name: submenuName,
      gender: gender,
      visit_count: visitCount,
      coupon: coupon,
      message: body.message || null,
      // 新しいJSONBカラム（分析用）
      selected_menus: selectedMenus,
      selected_options: body.selected_options || [],
      reservation_date: body.reservation_date,
      reservation_time: body.reservation_time,
      customer_info: customerInfo,
      line_user_id: body.line_user_id || null, // LINEユーザーID
      customer_id: customerId, // 顧客ID (CRM連携)
      source_medium: (!isManualEntry && VALID_SOURCE_MEDIUMS.includes(body.source_medium)) ? body.source_medium : null,
      // スタッフ選択（担当スタッフ・イベント作成先カレンダー）
      staff_id: staffFields.staff_id,
      staff_name: staffFields.staff_name,
      staff_calendar_id: staffFields.staff_calendar_id,
      staff_no_preference: staffFields.staff_no_preference,
      status: 'pending'
    };

    let reservation: any = null;
    if (stayPrepared) {
      // 宿泊予約: カレンダー予定との重なりを直前に確認 → DB 関数で同じ夜の予約数を確認しながら INSERT
      const settings = sanitizeStaySettings(formCalendarSettings?.stay_settings);
      try {
        const free = await checkStayNightsFree({ storeId: body.store_id, settings, nights: stayPrepared.nights });
        if (!free.ok) {
          return NextResponse.json(
            { error: '申し訳ありません。選択された日程はただいま埋まってしまいました。別の日程をお選びください。', code: 'slot_taken' },
            { status: 409 }
          );
        }
      } catch (freeError) {
        console.error('[API] stay nights check error:', freeError);
      }
      const nowIso = new Date().toISOString();
      const inserted = await insertStayReservationChecked(
        {
          ...newReservation,
          id: newStayReservationId(),
          checkout_date: stayPrepared.checkout_date,
          stay_nights: stayPrepared.stay_nights,
          guest_counts: stayPrepared.guest_counts,
          guest_count: stayPrepared.guest_count,
          stay_price_total: stayPrepared.stay_price_total,
          created_at: nowIso,
          updated_at: nowIso,
        },
        settings.room_count
      );
      if (!inserted.ok) {
        if (inserted.reason === 'stay_full') {
          return NextResponse.json(
            { error: '申し訳ありません。選択された日程はただいま埋まってしまいました。別の日程をお選びください。', code: 'slot_taken' },
            { status: 409 }
          );
        }
        console.error('[API] stay reservation insert error:', inserted.reason);
        return NextResponse.json({ error: '予約の作成に失敗しました' }, { status: 500 });
      }
      reservation = inserted.row;
    } else {
      const { data, error } = await (adminClient as any)
        .from('reservations')
        .insert([newReservation])
        .select()
        .single();
      if (error || !data) {
        console.error('[API] Reservation creation error:', error);
        return NextResponse.json(
          { error: '予約の作成に失敗しました' },
          { status: 500 }
        );
      }
      reservation = data;
    }

    // 回数券を使う予約: ここで 1 回減らす（減らせなくても予約は成功のまま。予約詳細に出す）
    if ((await consumeTicketForReservation(body.store_id, reservation)) === 'failed' && body.customer_info?.ticket_use) {
      // このあとの来店履歴の金額に、売上から引く額を使わない
      Object.assign(body.customer_info.ticket_use, { status: 'failed', sales_exclude: 0 });
    }

    // 3. 来店履歴を作成 → 統計を再計算
    if (customerId) {
      try {
        await createCustomerVisit({
          customer_id: customerId,
          store_id: body.store_id,
          reservation_id: reservation.id,
          visit_date: body.reservation_date,
          visit_time: body.reservation_time,
          visit_type: 'reservation',
          treatment_menus: body.selected_menus,
          amount: calculateTotalAmount(body.selected_menus, body.selected_options, body.customer_info) + (stayPrepared?.stay_price_total || 0),
        });
        await recalculateCustomerStats(customerId);
      } catch (error) {
        console.error('[CRM] Customer visit creation error:', error);
        // エラーが発生しても予約のレスポンスは返す
      }
    }
    await applyCustomFieldTagsSafely(customerId);

    // 3-2. フォローメッセージの配信予定（店舗のフォロー設定が ON かつ LINE ユーザーの予約のみ。失敗しても予約は成功扱い）
    await scheduleFollowMessageForReservation({
      id: reservation.id,
      store_id: reservation.store_id,
      line_user_id: reservation.line_user_id,
      customer_id: reservation.customer_id ?? customerId,
      reservation_date: reservation.reservation_date,
      created_at: reservation.created_at,
      status: reservation.status,
    });

    // 4. Googleカレンダーに予約イベントを作成（希望日時式はスキップ — LINEチャットへの送信のみ）
    const bookingMode = body.booking_mode || customerInfo.booking_mode || 'calendar';
    if (bookingMode === 'multiple_dates') {
      console.log('[API] 希望日時式のためカレンダーイベント作成をスキップ');
    } else try {
      const { data: storeData, error: storeError } = await (adminClient as any)
        .from('stores')
        .select('google_calendar_id, google_calendar_source')
        .eq('id', body.store_id)
        .single();

      // スタッフ選択時はスタッフのカレンダーへ、それ以外は店舗カレンダーへ
      // （フォームごとのマイカレンダーを使うフォームは、そのカレンダーへ。src/lib/form-calendar.ts）
      const formCalendarIdForEvent = staffCalendarIdForEvent ? null : formEventCalendarId(await getFormConfig(body.form_id), storeData);
      const targetCalendarId = staffCalendarIdForEvent || formCalendarIdForEvent || null;
      if (storeError) {
        console.error('[API] Store calendar lookup error:', storeError);
      } else if (targetCalendarId) {
        // フォーム設定の予約イベント色（'1'〜'11' 以外は既定色扱い）と
        // ご来店回数の追加所要時間（全メニュー共通 + カテゴリーごと。イベントの長さに加算）
        let eventColorId: string | null = null;
        let visitExtraMinutes = 0;
        try {
          const formConfigForColor = await getFormConfig(body.form_id);
          const v = formConfigForColor?.calendar_settings?.event_color_id;
          if (typeof v === 'string' && /^([1-9]|1[01])$/.test(v)) eventColorId = v;
          visitExtraMinutes = resolveVisitDuration(
            formConfigForColor?.visit_count_selection,
            customerInfo.visit_count,
            categoryIdsOfSelection(formConfigForColor, selectedMenus, body.selected_options)
          );
        } catch {
          // 設定の取得失敗は既定色・加算なしで続行
        }
        const eventId = await createReservationEvent(
          {
            calendarId: targetCalendarId,
            reservationDate: body.reservation_date,
            reservationTime: body.reservation_time,
            customerName: body.customer_name,
            customerPhone: body.customer_phone,
            lineUserId: body.line_user_id || null,
            lineDisplayName: body.line_display_name || null,
            message: body.message || null,
            visitCount: customerInfo.visit_count_label || customerInfo.visit_count || null,
            preferredDate2: body.reservation_date2 || customerInfo.preferred_date2 || null,
            preferredTime2: body.reservation_time2 || customerInfo.preferred_time2 || null,
            preferredDate3: body.reservation_date3 || customerInfo.preferred_date3 || null,
            preferredTime3: body.reservation_time3 || customerInfo.preferred_time3 || null,
            selectedMenus,
            selectedOptions: body.selected_options || [],
            gender: customerInfo.gender_label || customerInfo.gender || null,
            coupon: customerInfo.coupon_label || customerInfo.coupon || null,
            customFields: customerInfo.custom_fields_labeled || null,
            // スタッフのカレンダーに作成する場合はスタッフごとの色設定を使用（フォームの色設定は不使用）
            eventColorId: staffCalendarIdForEvent ? staffEventColorId : eventColorId,
            staffName: staffNameForEvent,
            extraDurationMinutes: visitExtraMinutes,
            // 宿泊予約: 終了はチェックアウト日のチェックアウト時刻、説明文に泊数・人数・料金
            stay: stayPrepared ? {
              checkoutDate: stayPrepared.checkout_date,
              checkOutTime: stayPrepared.customer_info.check_out_time,
              nights: stayPrepared.stay_nights,
              guestText: stayPrepared.customer_info.guest_text || null,
              priceText: `¥${stayPrepared.stay_price_total.toLocaleString()}`,
            } : null
          },
          body.store_id
        );
        if (eventId) {
          // 店舗のカレンダー以外（フォームごとのマイカレンダー）に作ったときは、そのカレンダーを予約に記録する。
          // フォームの設定をあとで変えても、この予約の変更・キャンセルは予定を作ったカレンダーに対して行う
          const recordCalendar = !staffCalendarIdForEvent && targetCalendarId !== (storeData?.google_calendar_id || null);
          await (adminClient as any)
            .from('reservations')
            .update({
              google_calendar_event_id: eventId,
              ...(recordCalendar ? { customer_info: { ...((reservation.customer_info && typeof reservation.customer_info === 'object') ? reservation.customer_info : customerInfo), event_calendar_id: targetCalendarId } } : {}),
            })
            .eq('id', reservation.id);
        }
      }
    } catch (calendarError) {
      console.error('[API] Calendar event creation error:', calendarError);
      // 予約自体は成功しているため、ここではエラーにしない
    }

    // 5. Web 予約フォーム（+「LINE予約フォームでも店舗通知メールを送る」が ON の LINE 予約フォーム。手動予約は除く）
    //    の場合、お客様 / 店舗にメール送信
    //    Vercel サーバーレスでは return 後に fire-and-forget 処理が打ち切られるため、
    //    after() でレスポンス送信後の実行を保証する
    try {
      const formConfig = await getFormConfig(body.form_id);
      if (shouldSendReservationEmails(formConfig, { manualEntry: isManualEntry })) {
        const storeInfo = await getStoreForEmail(body.store_id);
        if (storeInfo) {
          after(async () => {
            try {
              await sendReservationEmails({
                reservation: {
                  id: reservation.id,
                  customer_name: reservation.customer_name,
                  customer_phone: reservation.customer_phone,
                  customer_email: reservation.customer_email,
                  reservation_date: reservation.reservation_date,
                  reservation_time: reservation.reservation_time,
                  selected_menus: reservation.selected_menus,
                  selected_options: reservation.selected_options,
                  customer_info: reservation.customer_info || customerInfo || null,
                  message: body.message || null,
                  staff_name: reservation.staff_name || staffFields.staff_name || null,
                  staff_no_preference: staffFields.staff_no_preference === true,
                  booking_mode: body.booking_mode || null,
                },
                store: storeInfo as any,
                form: { config: formConfig },
              });
            } catch (e) {
              console.error('[API] reservation email error:', e);
            }
          });
        }
      }
    } catch (emailError) {
      console.error('[API] reservation email orchestration error:', emailError);
    }

    // 空き待ち: この人の同じ日時の空き待ちを「予約済み」にし、同じ枠を待っていたほかの人へのおわびを見回る
    // （有効な空き待ちが無い店舗では何もしない。失敗しても予約は成功扱い）
    await onReservationCreatedForWaitlist({ storeId: body.store_id, lineUserId: body.line_user_id, date: body.reservation_date, time: body.reservation_time });
      // リッチメニューのお客様ごとの切り替え: 予約で条件（来店回数・予約したメニューなど）が変わるので見直す（出していない店舗では何もしない）
      scheduleRichMenuSync(body.store_id);

    // 流入経路: 予約を保存した「あと」に別の更新として記録する（列が未適用の環境でも予約の保存を止めないため）。
    // 合言葉がこの店舗の有効な経路のものでなければ何もしない。失敗しても予約は成功扱い。手動予約では記録しない
    if (!isManualEntry && (body as { source_code?: unknown }).source_code) {
      const sourceCode = await resolveActiveSourceCode(body.store_id, (body as { source_code?: unknown }).source_code);
      await attachReservationSource(body.store_id, reservation.id, sourceCode);
    }

    await notifyStaffOfNewReservation(reservation);

    return NextResponse.json(reservation, { status: 201 });
  } catch (error) {
    console.error('Reservation creation error:', error);
    return NextResponse.json(
      { error: 'Internal server error' },
      { status: 500 }
    );
  }
}
