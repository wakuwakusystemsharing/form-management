/**
 * 来店 QR の業務ロジック — サーバー専用（保存先に依存。クライアントから import しない）
 */
import { getAppEnvironment } from '@/lib/env';
import { createAdminClient } from '@/lib/supabase';
import { resolveLineChannelId, verifyLineIdToken } from '@/lib/line-verify';
import { buildFriendCustomerRow, ensureFriendCustomer } from '@/lib/line-friend-customers';
import { createCustomer, createCustomerVisit, findCustomerByLineOrPhone, recalculateCustomerStats, updateCustomer } from '@/lib/customer-utils';
import {
  VISIT_QR_MAX_PER_STORE,
  VISIT_QR_NOTE_PREFIX,
  buildVisitQrUrl,
  normalizeVisitLiffId,
  validateVisitQrInput,
  visitQrStatus,
  visitTimeOf,
  type VisitQrCode,
  type VisitQrStatus,
} from '@/lib/visit-qr';
import {
  getVisitQrByCode,
  getVisitQrCustomerNames,
  getVisitQrById,
  getVisitQrLiffId,
  getVisitQrStore,
  hasCustomerVisitOn,
  insertVisitQr,
  insertVisitQrScan,
  listVisitQrCodes,
  listVisitQrScans,
  saveVisitQrLiffId,
  updateVisitQr,
} from '@/lib/visit-qr-repository';

export type VisitQrResult<T> = { ok: true; data: T } | { ok: false; status: number; error: string; detail?: string };

/** 画面に返す QR（QR の中身と状態を添える） */
export interface VisitQrView extends VisitQrCode {
  qr_url: string | null;
  status: VisitQrStatus;
}

export interface VisitQrOverview {
  liff_id: string | null;
  /** LIFF アプリの「エンドポイント URL」に入れる URL */
  endpoint_url: string;
  codes: VisitQrView[];
  max: number;
  /** 最近の読み取り（新しい順に 20 件。お客様の名前つき。LINE ユーザー ID は返さない） */
  recent: Array<{ id: string; qr_name: string; customer_id: string | null; customer_name: string | null; scanned_at: string }>;
}

function toView(qr: VisitQrCode, liffId: string | null): VisitQrView {
  return { ...qr, qr_url: buildVisitQrUrl(liffId, qr.code), status: visitQrStatus(qr, liffId) };
}

export function visitQrEndpointUrl(origin: string, storeId: string): string {
  return `${origin.replace(/\/+$/, '')}/checkin/${storeId}`;
}

export async function getVisitQrOverview(storeId: string, origin: string): Promise<VisitQrOverview> {
  const [liffId, codes, scans] = await Promise.all([getVisitQrLiffId(storeId), listVisitQrCodes(storeId), listVisitQrScans(storeId, { limit: 20 })]);
  const nameOf = new Map(codes.map((c) => [c.id, c.name]));
  const customerNames = await getVisitQrCustomerNames(storeId, scans.map((s) => s.customer_id ?? ''));
  return {
    liff_id: liffId,
    endpoint_url: visitQrEndpointUrl(origin, storeId),
    codes: codes.map((c) => toView(c, liffId)),
    max: VISIT_QR_MAX_PER_STORE,
    recent: scans.map((s) => ({ id: s.id, qr_name: nameOf.get(s.qr_id) ?? '削除された QR', customer_id: s.customer_id, customer_name: (s.customer_id && customerNames.get(s.customer_id)) || null, scanned_at: s.scanned_at })),
  };
}

/** 顧客詳細に出す、そのお客様の読み取りの履歴（新しい順に 50 件まで。LINE ユーザー ID は返さない） */
export const CUSTOMER_CHECKIN_LIMIT = 50;
export async function getCustomerCheckins(storeId: string, customerId: string): Promise<{ scans: Array<{ id: string; qr_name: string; scanned_at: string }>; has_more: boolean }> {
  const [codes, scans] = await Promise.all([listVisitQrCodes(storeId), listVisitQrScans(storeId, { customerId, limit: CUSTOMER_CHECKIN_LIMIT + 1 })]);
  const nameOf = new Map(codes.map((c) => [c.id, c.name]));
  return {
    scans: scans.slice(0, CUSTOMER_CHECKIN_LIMIT).map((s) => ({ id: s.id, qr_name: nameOf.get(s.qr_id) ?? '削除された QR', scanned_at: s.scanned_at })),
    has_more: scans.length > CUSTOMER_CHECKIN_LIMIT,
  };
}

export async function saveVisitQrSettings(storeId: string, input: { liff_id?: unknown }): Promise<VisitQrResult<{ liff_id: string | null }>> {
  const raw = typeof input.liff_id === 'string' ? input.liff_id.trim() : '';
  const liffId = raw ? normalizeVisitLiffId(raw) : null;
  if (raw && !liffId) return { ok: false, status: 400, error: 'LIFF ID の形が正しくありません（例: 1234567890-AbCdEfGh）' };
  const saved = await saveVisitQrLiffId(storeId, liffId);
  if ('error' in saved) return { ok: false, status: 500, error: saved.error };
  return { ok: true, data: { liff_id: liffId } };
}

export async function createVisitQr(storeId: string, input: { name?: unknown; point_url?: unknown }): Promise<VisitQrResult<VisitQrView>> {
  const v = validateVisitQrInput(input, { requireAll: true });
  if (!v.ok) return { ok: false, status: 400, error: v.error };
  const [existing, liffId] = await Promise.all([listVisitQrCodes(storeId), getVisitQrLiffId(storeId)]);
  if (existing.length >= VISIT_QR_MAX_PER_STORE) return { ok: false, status: 400, error: `来店 QR は ${VISIT_QR_MAX_PER_STORE} 件まで作成できます` };
  const created = await insertVisitQr({ store_id: storeId, name: v.name as string, point_url: v.point_url ?? null });
  if ('error' in created) return { ok: false, status: 500, error: created.error };
  return { ok: true, data: toView(created.qr, liffId) };
}

export async function editVisitQr(storeId: string, id: string, input: { name?: unknown; point_url?: unknown; active?: unknown }): Promise<VisitQrResult<VisitQrView>> {
  const current = await getVisitQrById(storeId, id);
  if (!current) return { ok: false, status: 404, error: '来店 QR が見つかりません' };
  const v = validateVisitQrInput(input, { requireAll: false });
  if (!v.ok) return { ok: false, status: 400, error: v.error };
  if (input.active !== undefined && typeof input.active !== 'boolean') return { ok: false, status: 400, error: '有効 / 停止の値が正しくありません' };
  const updated = await updateVisitQr(storeId, id, { name: v.name, point_url: v.point_url, active: input.active as boolean | undefined });
  if (!updated) return { ok: false, status: 404, error: '来店 QR が見つかりません' };
  return { ok: true, data: toView(updated, await getVisitQrLiffId(storeId)) };
}

// ---------------------------------------------------------------------------
// お客様の画面（公開）
// ---------------------------------------------------------------------------

/** 読み取りの画面が最初に読む内容（店舗名と LIFF ID だけ。QR の中身・URL は返さない） */
export async function getCheckinInfo(storeId: string): Promise<VisitQrResult<{ store_name: string; liff_id: string | null }>> {
  const store = await getVisitQrStore(storeId);
  if (!store) return { ok: false, status: 404, error: 'お店が見つかりません' };
  return { ok: true, data: { store_name: store.name, liff_id: await getVisitQrLiffId(storeId) } };
}

export interface CheckinInput {
  code?: unknown;
  id_token?: unknown;
  /** local 環境だけ（LINE と通信しないため、申告を信じる） */
  line_user_id?: unknown;
}

export interface CheckinOutcome {
  /** 今日すでに読んでいた（記録は増やさない） */
  already: boolean;
  /** 公式のショップカードのポイント付与の URL（登録が無ければ null） */
  point_url: string | null;
  store_name: string;
}

async function resolveUser(input: CheckinInput, channelId: string | null): Promise<VisitQrResult<string>> {
  const noAuth = 'LINE の認証情報がありません。LINE アプリから開き直してください';
  if (getAppEnvironment() === 'local') {
    const id = typeof input.line_user_id === 'string' ? input.line_user_id.trim() : '';
    return id ? { ok: true, data: id } : { ok: false, status: 401, error: noAuth };
  }
  const token = typeof input.id_token === 'string' ? input.id_token : '';
  if (!token) return { ok: false, status: 401, error: noAuth };
  const resolved = resolveLineChannelId(channelId);
  if (!resolved) return { ok: false, status: 500, error: 'LINE チャネル ID が設定されていません。お店にお問い合わせください' };
  const verified = await verifyLineIdToken(token, resolved);
  if (!verified.ok) return { ok: false, status: verified.status, error: verified.error, detail: verified.detail };
  return { ok: true, data: verified.payload.userId };
}

/** その LINE ユーザーの顧客を探す。居なければ「友だちだけの顧客」を作る。作れなければ null（記録は続ける） */
async function findOrCreateCustomer(storeId: string, lineUserId: string, token: string | null): Promise<{ id: string; line_friend_only?: boolean | null } | null> {
  try {
    const found = await findCustomerByLineOrPhone(storeId, lineUserId, null);
    if (found) return found as any;
    if (getAppEnvironment() === 'local') {
      return (await createCustomer(buildFriendCustomerRow(storeId, lineUserId, null) as any)) as any;
    }
    const admin = createAdminClient();
    if (!admin) return null;
    await ensureFriendCustomer(admin, storeId, lineUserId, token || '');
    return ((await findCustomerByLineOrPhone(storeId, lineUserId, null)) as any) ?? null;
  } catch (e) {
    console.warn('[visit-qr] 顧客の特定エラー:', e);
    return null;
  }
}

/**
 * 来店として数える: その日の来店履歴がまだ無ければ 1 件足して、来店回数などを計算し直す。
 * 予約して来た人（予約のときに、その日の来店履歴ができている）は足さない。失敗しても読み取りの記録は成功のまま
 */
async function countAsVisit(storeId: string, customer: { id: string; line_friend_only?: boolean | null }, qr: VisitQrCode, now: Date): Promise<void> {
  try {
    const { date, time } = visitTimeOf(now);
    if (!(await hasCustomerVisitOn(storeId, customer.id, date))) {
      await createCustomerVisit({ customer_id: customer.id, store_id: storeId, visit_date: date, visit_time: time, visit_type: 'walk_in', treatment_notes: `${VISIT_QR_NOTE_PREFIX}（${qr.name}）` } as any);
      await recalculateCustomerStats(customer.id);
    }
    // 来店したお客様なので、顧客一覧に出す（友だち追加だけの人の印を外す）
    if (customer.line_friend_only === true) await updateCustomer(customer.id, { line_friend_only: false } as any);
  } catch (e) {
    console.warn('[visit-qr] 来店の記録エラー:', e);
  }
}

/**
 * QR の読み取りを記録する（POST /api/checkin/{storeId}）。
 * 本人確認（LIFF の ID トークン）→ その店舗の有効な QR か → 1 人 1 日 1 回だけ記録 → 来店として数える。
 * 今日すでに読んでいた人にも、ショップカードの URL は返す（カードを開けるように。ポイントの制限は LINE 側が見る）
 */
export async function recordCheckin(storeId: string, input: CheckinInput, now: Date = new Date()): Promise<VisitQrResult<CheckinOutcome>> {
  const store = await getVisitQrStore(storeId);
  if (!store) return { ok: false, status: 404, error: 'お店が見つかりません' };
  const code = typeof input.code === 'string' ? input.code : '';
  const qr = code ? await getVisitQrByCode(storeId, code) : null;
  if (!qr) return { ok: false, status: 404, error: 'この QR コードは使えません。お店にお問い合わせください' };
  if (!qr.active) return { ok: false, status: 410, error: 'この QR コードは現在使われていません。お店にお問い合わせください' };
  const user = await resolveUser(input, store.line_channel_id);
  if (!user.ok) return user;

  const customer = await findOrCreateCustomer(storeId, user.data, store.line_channel_access_token);
  const { date } = visitTimeOf(now);
  const saved = await insertVisitQrScan({ store_id: storeId, qr_id: qr.id, customer_id: customer?.id ?? null, line_user_id: user.data, scanned_on: date }, now);
  if (saved.status === 'error') return { ok: false, status: 500, error: saved.error };
  if (saved.status === 'created' && customer) await countAsVisit(storeId, customer, qr, now);
  return { ok: true, data: { already: saved.status === 'duplicate', point_url: qr.point_url, store_name: store.name } };
}
