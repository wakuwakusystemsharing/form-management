/**
 * 配信機能の業務ロジック（サーバー専用）
 * 仕様: docs/LINE配信機能_仕様書.md
 *
 * - 保存: 入力の検証 → 送信用メッセージ（payloads）の組み立て（下書き）
 * - 見積り: 条件に合う人数・除外した人数・今月の通数
 * - 予約 / 今すぐ送る: 対象者を確定（broadcast_recipients）→ 上限ガード → status = scheduled
 *   実際の送信は Edge Function `send-broadcasts`（pg_cron 5 分おき。今すぐ送るときは API からも起こす）
 * - 取り消し（下書きに戻す）/ 複製 / テスト送信
 */
import type { AudienceCustomer, Broadcast, BroadcastAudience, BroadcastInput, BroadcastSettings, BroadcastSticker } from '@/types/broadcast';
import type { LineFlexMessage } from '@/types/line-flex';
import { buildCustomerFacts, isAllFriendsAudience, isAudienceUnfiltered, jstDateOf, normalizeAudience, selectAudience, type AudienceSelection } from '@/lib/broadcast-audience';
import { BROADCAST_NAME_MAX, buildBroadcastPayloads, fillRecipientLinks, normalizeBroadcastItems, personalizePayloads, resolveRecipientName, validateBroadcastItems } from '@/lib/broadcast-items';
import { canSendBroadcast, evaluateQuota, type QuotaEvaluation } from '@/lib/broadcast-quota';
import {
  clearBroadcastRecipients,
  countMonthlySent,
  countOptedOutCustomers,
  deleteBroadcast,
  getBroadcast,
  getBroadcastSettings,
  getStoreLineToken,
  insertBroadcast,
  listBroadcastStickers,
  loadAudienceSource,
  newBroadcastId,
  replaceBroadcastRecipients,
  updateBroadcast,
  updateLineFriendStatus,
} from '@/lib/broadcast-repository';
import { fetchLineFriendCount, importLineFriends, verifyLineFriends } from '@/lib/line-friend-customers';
import { createAdminClient } from '@/lib/supabase';
import { lineFlexSendMessages, listLineFlexMessages } from '@/lib/line-flex-repository';
import { pushLineMessages } from '@/lib/line-push';
import { getAppEnvironment } from '@/lib/env';

export type ServiceResult<T> = { ok: true; value: T } | { ok: false; status: number; error: string; code?: string };

/** 送信前の友だち確認に使える時間（これを過ぎたら残りは未確認のまま送る） */
const FRIEND_VERIFY_BUDGET_MS = 10 * 1000;

/** 見積りのときの、友だちの自動の取り込みに使える時間（過ぎたら続きは次の見積りで） */
const FRIEND_IMPORT_BUDGET_MS = 4 * 1000;
/** 取り込みが終わった店舗は、しばらく取り込み直さない（条件を変えるたびに LINE へ問い合わせないように） */
const FRIEND_IMPORT_INTERVAL_MS = 5 * 60 * 1000;
const lastFriendImport = new Map<string, number>();

export interface FriendAutoImport {
  /** この見積りで新しく取り込んだ人数 */
  imported: number;
  /** 時間切れで残りがある（次の見積りで続きを取り込む） */
  remaining: boolean;
}

/**
 * 公式 LINE の友だちのうち、顧客の台帳に載っていない人を取り込む（配信先の見積りの前に自動で行う）。
 * - 認証済みアカウントだけ（未認証は LINE が一覧を返さないので、何もしないのと同じ）
 * - 例外を投げない（取り込めなくても、見積りは今の台帳で出す）。local では何もしない
 */
export async function autoImportLineFriends(storeId: string, now: number = Date.now()): Promise<FriendAutoImport | null> {
  if (getAppEnvironment() === 'local') return null;
  const last = lastFriendImport.get(storeId);
  if (last !== undefined && now - last < FRIEND_IMPORT_INTERVAL_MS) return null;
  try {
    const token = await getStoreLineToken(storeId);
    const adminClient = createAdminClient();
    if (!token || !adminClient) return null;
    const r = await importLineFriends(adminClient, storeId, token, Date.now() + FRIEND_IMPORT_BUDGET_MS);
    // 途中で終わったときは、次の見積りですぐ続きを取り込む。終わった・使えない（未認証など）ときは、しばらく問い合わせない
    if (!r.remaining) lastFriendImport.set(storeId, now);
    if (r.error) return null;
    return { imported: r.imported, remaining: r.remaining };
  } catch (e) {
    console.warn('[broadcast] 友だちの自動の取り込みに失敗しました:', e);
    return null;
  }
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const isBroadcastId = (v: unknown): v is string => typeof v === 'string' && UUID_RE.test(v);

interface BuildContext {
  messages: LineFlexMessage[];
  stickers: BroadcastSticker[];
}

async function loadBuildContext(storeId: string): Promise<BuildContext> {
  const [messages, stickers] = await Promise.all([listLineFlexMessages(storeId), listBroadcastStickers(storeId)]);
  return { messages, stickers };
}

/** 並びから送信用メッセージを作る（保存時・予約時の両方で使う） */
function buildPayloads(items: Broadcast['items'], ctx: BuildContext, origin: string, broadcastId: string, trackTaps: boolean, requireContent: boolean) {
  const err = validateBroadcastItems(items, {
    messageIds: new Set(ctx.messages.map((m) => m.id)),
    stickerIds: new Set(ctx.stickers.map((s) => s.id)),
    requireContent,
  });
  if (err) return { payloads: [], links: {}, has_personalization: false, error: err };
  const refMessages: Record<string, Record<string, unknown>[]> = {};
  for (const m of ctx.messages) refMessages[m.id] = lineFlexSendMessages(m);
  const stickers: Record<string, { url: string; preview_url: string }> = {};
  for (const s of ctx.stickers) stickers[s.id] = { url: s.url, preview_url: s.preview_url };
  return buildBroadcastPayloads({ items, refMessages, stickers, origin, broadcastId, trackTaps });
}

/** 入力を検証して保存用の行（下書き）を組み立てる */
export function prepareBroadcast(storeId: string, input: BroadcastInput, origin: string, existing: Broadcast | null, ctx: BuildContext, createdBy: string | null = null): ServiceResult<Broadcast> {
  const name = (input.name ?? '').trim().slice(0, BROADCAST_NAME_MAX);
  if (!name) return { ok: false, status: 400, error: '配信の名前を入力してください' };
  const id = existing?.id ?? newBroadcastId();
  const audience = normalizeAudience(input.audience ?? existing?.audience ?? {});
  const items = normalizeBroadcastItems(input.items ?? existing?.items ?? []);
  const trackTaps = input.track_taps ?? existing?.track_taps ?? true;
  const built = buildPayloads(items, ctx, origin, id, trackTaps, false);
  if (built.error) return { ok: false, status: 400, error: built.error };
  const now = new Date().toISOString();
  return {
    ok: true,
    value: {
      id,
      store_id: storeId,
      name,
      status: 'draft',
      audience,
      items,
      payloads: built.payloads,
      has_personalization: built.has_personalization,
      track_taps: trackTaps,
      links: built.links,
      tap_counts: existing?.tap_counts ?? {},
      scheduled_at: null,
      claimed_at: null,
      started_at: null,
      finished_at: null,
      recipient_count: 0,
      sent_count: 0,
      failed_count: 0,
      error: null,
      automation_id: null,
      created_by: existing?.created_by ?? createdBy,
      created_at: existing?.created_at ?? now,
      updated_at: now,
    },
  };
}

export async function createBroadcast(storeId: string, input: BroadcastInput, origin: string, createdBy: string | null): Promise<ServiceResult<Broadcast>> {
  const prepared = prepareBroadcast(storeId, input, origin, null, await loadBuildContext(storeId), createdBy);
  if (!prepared.ok) return prepared;
  return { ok: true, value: await insertBroadcast(prepared.value) };
}

/** 下書きだけ編集できる（予約済みは取り消して下書きに戻してから） */
export async function saveBroadcast(storeId: string, id: string, input: BroadcastInput, origin: string): Promise<ServiceResult<Broadcast>> {
  const existing = await getBroadcast(storeId, id);
  if (!existing) return { ok: false, status: 404, error: '配信が見つかりません' };
  if (existing.status !== 'draft') return { ok: false, status: 409, error: '下書きの配信だけ編集できます（予約済みの配信は取り消してから編集してください）' };
  const prepared = prepareBroadcast(storeId, input, origin, existing, await loadBuildContext(storeId));
  if (!prepared.ok) return prepared;
  const { id: _id, store_id: _s, created_at: _c, ...patch } = prepared.value;
  void _id; void _s; void _c;
  const saved = await updateBroadcast(storeId, id, patch);
  return saved ? { ok: true, value: saved } : { ok: false, status: 404, error: '配信が見つかりません' };
}

export async function removeBroadcast(storeId: string, id: string): Promise<ServiceResult<true>> {
  const existing = await getBroadcast(storeId, id);
  if (!existing) return { ok: false, status: 404, error: '配信が見つかりません' };
  if (existing.status === 'scheduled' || existing.status === 'sending') return { ok: false, status: 409, error: '予約済み・送信中の配信は削除できません（先に予約を取り消してください）' };
  await deleteBroadcast(storeId, id);
  return { ok: true, value: true };
}

export async function duplicateBroadcast(storeId: string, id: string, origin: string, createdBy: string | null): Promise<ServiceResult<Broadcast>> {
  const src = await getBroadcast(storeId, id);
  if (!src) return { ok: false, status: 404, error: '配信が見つかりません' };
  const name = `${src.name}（コピー）`.slice(0, BROADCAST_NAME_MAX);
  return createBroadcast(storeId, { name, audience: src.audience, items: src.items, track_taps: src.track_taps }, origin, createdBy);
}

// ---------------------------------------------------------------------------
// 配信先の見積り
// ---------------------------------------------------------------------------

async function selectRecipients(storeId: string, audience: BroadcastAudience, now: Date): Promise<AudienceSelection> {
  const src = await loadAudienceSource(storeId, {
    reservations: !!audience.menus || !!audience.forms || audience.upcoming_reservation !== undefined,
    visits: !!audience.menus,
    surveys: !!audience.survey,
    tickets: !!audience.tickets,
  });
  const facts = buildCustomerFacts({ ...src, today: jstDateOf(now) });
  return selectAudience(src.customers, facts, audience, now);
}

export interface AudienceEstimate {
  count: number;
  excluded_opt_out: number;
  excluded_blocked: number;
  excluded_no_line: number;
  /** count のうち、友だちかどうか未確認の人数（送信時に LINE へ確認し、友だちでない人は外す） */
  unverified: number;
  /** 先頭 20 人（確認用） */
  sample: Array<{ id: string; name: string }>;
  quota: QuotaEvaluation;
  unfiltered: boolean;
  /** 「友だち追加している全員に送る」の見積り（count = 友だちの数の目安。分からなければ 0） */
  all_friends?: boolean;
  /** 公式 LINE の友だちの数の目安（分からなければ null） */
  friend_count?: number | null;
  /** 配信停止中の人数（全員に送るときは、この人たちにも届く） */
  opt_out_count?: number;
  /** この見積りの前に、友だちを自動で取り込んだ結果（取り込んでいなければ無い） */
  friend_import?: FriendAutoImport;
}

/** 公式 LINE の友だちの数の目安（local・トークン無し・取得できないときは null） */
async function loadFriendCount(storeId: string, now: Date): Promise<number | null> {
  if (getAppEnvironment() === 'local') return null;
  try {
    const token = await getStoreLineToken(storeId);
    return token ? await fetchLineFriendCount(token, now) : null;
  } catch {
    return null;
  }
}

function displayName(c: AudienceCustomer): string {
  return resolveRecipientName(c);
}

export async function estimateAudience(storeId: string, rawAudience: unknown, now: Date = new Date()): Promise<AudienceEstimate> {
  const audience = normalizeAudience(rawAudience);
  if (isAllFriendsAudience(audience)) {
    const [friendCount, settings, used, optOut] = await Promise.all([loadFriendCount(storeId, now), getBroadcastSettings(storeId), countMonthlySent(storeId, now), countOptedOutCustomers(storeId)]);
    return {
      count: friendCount ?? 0,
      excluded_opt_out: 0,
      excluded_blocked: 0,
      excluded_no_line: 0,
      unverified: 0,
      sample: [],
      quota: evaluateQuota({ limit: settings.monthly_limit, used, recipients: friendCount ?? 0, over_limit: settings.over_limit }),
      unfiltered: true,
      all_friends: true,
      friend_count: friendCount,
      opt_out_count: optOut,
    };
  }
  // 認証済みアカウントでは、台帳に載っていない友だちを先に取り込む（友だち追加しただけの人にも届くように）
  const friendImport = await autoImportLineFriends(storeId);
  const [sel, settings, used] = await Promise.all([selectRecipients(storeId, audience, now), getBroadcastSettings(storeId), countMonthlySent(storeId, now)]);
  return {
    ...(friendImport && (friendImport.imported > 0 || friendImport.remaining) ? { friend_import: friendImport } : {}),
    count: sel.recipients.length,
    excluded_opt_out: sel.excluded_opt_out,
    excluded_blocked: sel.excluded_blocked,
    excluded_no_line: sel.excluded_no_line,
    unverified: sel.unverified,
    sample: sel.recipients.slice(0, 20).map((c) => ({ id: c.id, name: displayName(c) })),
    quota: evaluateQuota({ limit: settings.monthly_limit, used, recipients: sel.recipients.length, over_limit: settings.over_limit }),
    unfiltered: isAudienceUnfiltered(audience) && !audience.customer_ids,
  };
}

/** 条件に合う人の一覧（ページング。「対象者を見る」用） */
export async function listAudience(storeId: string, rawAudience: unknown, offset = 0, limit = 50, now: Date = new Date()): Promise<{ total: number; customers: Array<{ id: string; name: string }> }> {
  const audience = normalizeAudience(rawAudience);
  // 全員に送るときは、だれに届くかをこのシステムは持っていない
  if (isAllFriendsAudience(audience)) return { total: 0, customers: [] };
  const sel = await selectRecipients(storeId, audience, now);
  const start = Math.max(0, offset);
  return { total: sel.recipients.length, customers: sel.recipients.slice(start, start + Math.min(Math.max(limit, 1), 200)).map((c) => ({ id: c.id, name: displayName(c) })) };
}

// ---------------------------------------------------------------------------
// 予約 / 今すぐ送る / 取り消し
// ---------------------------------------------------------------------------

export interface ScheduleOptions {
  /** 送信日時（ISO）。null / 未指定 = 今すぐ */
  scheduled_at?: string | null;
  /** 月間上限を超えることを確認済み */
  confirmed?: boolean;
  /** 100 人超の 2 段階確認済み */
  double_confirmed?: boolean;
}

export async function scheduleBroadcast(storeId: string, id: string, opts: ScheduleOptions, origin: string, now: Date = new Date()): Promise<ServiceResult<{ broadcast: Broadcast; immediate: boolean }>> {
  const existing = await getBroadcast(storeId, id);
  if (!existing) return { ok: false, status: 404, error: '配信が見つかりません' };
  if (existing.status !== 'draft') return { ok: false, status: 409, error: 'この配信はすでに予約済みか送信済みです' };

  let scheduledAt = now;
  let immediate = true;
  if (opts.scheduled_at) {
    const t = Date.parse(opts.scheduled_at);
    if (Number.isNaN(t)) return { ok: false, status: 400, error: '送信日時が正しくありません' };
    if (t < now.getTime() - 60 * 1000) return { ok: false, status: 400, error: '送信日時は現在より後にしてください' };
    if (t > now.getTime() + 90 * 24 * 60 * 60 * 1000) return { ok: false, status: 400, error: '送信日時は 90 日以内にしてください' };
    scheduledAt = new Date(Math.max(t, now.getTime()));
    immediate = t <= now.getTime() + 60 * 1000;
  }

  const token = await getStoreLineToken(storeId);
  if (!token) return { ok: false, status: 400, error: 'この店舗の LINE チャネルアクセストークンが未設定です（店舗編集で登録してください）' };

  // 送信用メッセージを作り直す（保存済み LINE メッセージ・スタンプが保存後に変わっていても最新で送る）
  const built = buildPayloads(existing.items, await loadBuildContext(storeId), origin, id, existing.track_taps, true);
  if (built.error) return { ok: false, status: 400, error: built.error };

  // 友だち追加している全員に送る: 宛先を作らず、LINE の一斉送信に任せる（送るのは Edge Function）
  if (isAllFriendsAudience(existing.audience)) {
    if (built.has_personalization) return { ok: false, status: 400, error: '「友だち追加している全員に送る」配信では、お名前の差し込み（{name}）は使えません。メッセージから {name} を外してください' };
    const [friendCount, settings, used] = await Promise.all([loadFriendCount(storeId, now), getBroadcastSettings(storeId), countMonthlySent(storeId, now)]);
    const quota = evaluateQuota({ limit: settings.monthly_limit, used, recipients: friendCount ?? 0, over_limit: settings.over_limit });
    if (quota.blocked) return { ok: false, status: 409, error: `今月の配信上限（${quota.limit} 通）を超えるため送れません`, code: 'over_limit' };
    if (quota.needs_confirm && !opts.confirmed) return { ok: false, status: 409, error: `今月の配信上限（${quota.limit} 通）を超えます。確認のうえ送信してください`, code: 'needs_confirm' };
    // 全員に送るので、人数に関係なく必ず確認してもらう
    if (!opts.double_confirmed) return { ok: false, status: 409, error: '友だち追加している全員に送る配信です。もう一度確認してください', code: 'needs_double_confirm' };
    await clearBroadcastRecipients(id);
    const saved = await updateBroadcast(storeId, id, {
      status: 'scheduled',
      scheduled_at: scheduledAt.toISOString(),
      // だれがタップしたかは記録できないので、計測リンクの「宛先の印」は外す（タップ数の合計は数える）
      payloads: fillRecipientLinks(built.payloads, null),
      links: built.links,
      has_personalization: false,
      // 友だちの数の目安（分からなければ 0）。送れたら、この数を送信した人数として記録する
      recipient_count: friendCount ?? 0,
      sent_count: 0,
      failed_count: 0,
      error: null,
      claimed_at: null,
      started_at: null,
      finished_at: null,
    });
    if (!saved) return { ok: false, status: 404, error: '配信が見つかりません' };
    if (immediate) await triggerBroadcastSender();
    return { ok: true, value: { broadcast: saved, immediate } };
  }

  const [sel, settings, used] = await Promise.all([selectRecipients(storeId, existing.audience, now), getBroadcastSettings(storeId), countMonthlySent(storeId, now)]);
  if (sel.recipients.length === 0) return { ok: false, status: 400, error: '配信先が 0 人です。条件を見直してください' };

  // 友だちかどうか未確認の人を LINE に確認する（友だち → 記録を直す / 友だちでない → 記録して配信先から外す）。
  // 時間内に確認できなかった人はそのまま送る（友だちでなければ LINE 側で届かず、通数も消費しない）
  const unverified = sel.recipients.filter((c) => c.line_friend_flag !== true).map((c) => ({ id: c.id, line_user_id: c.line_user_id as string }));
  if (unverified.length > 0 && getAppEnvironment() !== 'local') {
    const verified = await verifyLineFriends(token, unverified, Date.now() + FRIEND_VERIFY_BUDGET_MS);
    await Promise.all([updateLineFriendStatus(storeId, verified.friends, true, now), updateLineFriendStatus(storeId, verified.notFriends, false, now)]);
    if (verified.notFriends.length > 0) {
      const drop = new Set(verified.notFriends);
      sel.recipients = sel.recipients.filter((c) => !drop.has(c.id));
      if (sel.recipients.length === 0) return { ok: false, status: 400, error: '配信先のお客様は、公式 LINE の友だちではありませんでした（友だち追加していないか、ブロックされています）' };
    }
  }

  const quota = evaluateQuota({ limit: settings.monthly_limit, used, recipients: sel.recipients.length, over_limit: settings.over_limit });
  const allowed = canSendBroadcast(quota, { confirmed: opts.confirmed, double_confirmed: opts.double_confirmed });
  if (!allowed.ok) return { ok: false, status: 409, error: allowed.error, code: allowed.code };

  await replaceBroadcastRecipients(storeId, id, sel.recipients.map((c) => ({ customer_id: c.id, line_user_id: c.line_user_id as string, display_name: displayName(c) })));
  const saved = await updateBroadcast(storeId, id, {
    status: 'scheduled',
    scheduled_at: scheduledAt.toISOString(),
    payloads: built.payloads,
    links: built.links,
    has_personalization: built.has_personalization,
    recipient_count: sel.recipients.length,
    sent_count: 0,
    failed_count: 0,
    error: null,
    claimed_at: null,
    started_at: null,
    finished_at: null,
  });
  if (!saved) return { ok: false, status: 404, error: '配信が見つかりません' };
  if (immediate) await triggerBroadcastSender();
  return { ok: true, value: { broadcast: saved, immediate } };
}

/** 予約を取り消して下書きに戻す（送信が始まる前だけ） */
export async function cancelBroadcast(storeId: string, id: string): Promise<ServiceResult<Broadcast>> {
  const existing = await getBroadcast(storeId, id);
  if (!existing) return { ok: false, status: 404, error: '配信が見つかりません' };
  if (existing.status !== 'scheduled') return { ok: false, status: 409, error: existing.status === 'sending' ? '送信が始まっているため取り消せません' : '予約済みの配信だけ取り消せます' };
  const saved = await updateBroadcast(storeId, id, { status: 'draft', scheduled_at: null, recipient_count: 0, claimed_at: null });
  await clearBroadcastRecipients(id);
  return saved ? { ok: true, value: saved } : { ok: false, status: 404, error: '配信が見つかりません' };
}

/**
 * 送信用 Edge Function を起こす（今すぐ送るとき。5 分おきの cron を待たずに始める）。
 * 失敗しても cron が拾うので、結果は見ない。local では何もしない
 */
export async function triggerBroadcastSender(): Promise<void> {
  if (getAppEnvironment() === 'local') return;
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) return;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 2500);
  try {
    await fetch(`${url.replace(/\/$/, '')}/functions/v1/send-broadcasts`, { method: 'POST', headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' }, body: '{}', signal: controller.signal });
  } catch {
    /* 起動だけできればよい（タイムアウトしても Edge Function 側は動き続ける） */
  } finally {
    clearTimeout(timer);
  }
}

// ---------------------------------------------------------------------------
// テスト送信・概要
// ---------------------------------------------------------------------------

/** 指定した LINE ユーザー 1 人へ、いまの内容を送る（push。無料通数を 1 通使う。配信の通数には数えない） */
export async function testSendBroadcast(storeId: string, id: string, lineUserId: string, name: string | null, origin: string): Promise<ServiceResult<true>> {
  if (!/^U[0-9a-f]{32}$/i.test(lineUserId)) return { ok: false, status: 400, error: '送信先の LINE ユーザー ID が正しくありません（LINE 連携済みの顧客を選んでください）' };
  const b = await getBroadcast(storeId, id);
  if (!b) return { ok: false, status: 404, error: '配信が見つかりません' };
  const built = buildPayloads(b.items, await loadBuildContext(storeId), origin, id, b.track_taps, true);
  if (built.error) return { ok: false, status: 400, error: built.error };
  const token = await getStoreLineToken(storeId);
  if (!token) return { ok: false, status: 400, error: 'この店舗の LINE チャネルアクセストークンが未設定です（店舗編集で登録してください）' };
  // テスト送信は宛先の行が無いので、計測リンクの「宛先の印」は外す（タップ数だけ数える）
  const messages = personalizePayloads(fillRecipientLinks(built.payloads, null), { name: resolveRecipientName({ name }) });
  const result = await pushLineMessages(token, lineUserId, messages);
  if (!result.ok) return { ok: false, status: 502, error: `LINE への送信に失敗しました（${result.status}）: ${result.body.slice(0, 200)}` };
  return { ok: true, value: true };
}

export interface BroadcastOverview {
  settings: BroadcastSettings;
  /** 今月（JST）配信機能で送った通数 */
  used: number;
  opt_out_count: number;
  token_set: boolean;
}

export async function getBroadcastOverview(storeId: string, now: Date = new Date()): Promise<BroadcastOverview> {
  const [settings, used, optOut, token] = await Promise.all([getBroadcastSettings(storeId), countMonthlySent(storeId, now), countOptedOutCustomers(storeId), getStoreLineToken(storeId)]);
  return { settings, used, opt_out_count: optOut, token_set: !!token };
}
