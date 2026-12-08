/**
 * 抽選フォームのアプリケーションサービス
 *
 * API ルートから呼ばれる「抽選の実行」「結果の整形」「保存前の検証」をまとめる。
 * DB アクセスは lottery-repository.ts、純粋ロジックは lottery-engine.ts に委ねる。
 */
import fs from 'fs';
import path from 'path';
import { getAppEnvironment } from '@/lib/env';
import { createAdminClient } from '@/lib/supabase';
import { createCustomer, findCustomerByLineOrPhone } from '@/lib/customer-utils';
import { applyLotteryTags } from '@/lib/lottery-tags-apply';
import { collectLotteryTags, computeValidFrom, isBeforeValidFrom, toPublicPrize } from '@/lib/lottery-prize-extras';
import {
  computeExpiresAt,
  generateQrToken,
  generateRedeemCode,
  getEntryLimitMessage,
  getEntryLimitWindow,
  getPeriodState,
  isAllSoldOut,
  computeEffectiveOdds,
  computePrizeStockStatus,
  applyStockResetBases,
  prizeStockCap,
  resetPrizeStockInConfig,
  computeRemainingEntries,
  LOTTERY_CLOSED_MESSAGE,
  selectPrizeEffective,
  isEntryExpired,
  secureRandomUnit,
  selectPrize,
  startOfDayJst,
} from '@/lib/lottery-engine';
import {
  applyDrawRuleBlocks,
  blockedPrizeIds,
  dailyStockCap,
  hasDailyMax,
  isGuaranteedDraw,
  needsUserHistory,
  selectGuaranteedPrize,
  LOTTERY_DAILY_CLOSED_MESSAGE,
  LOTTERY_USER_CLOSED_MESSAGE,
  type BlockedPrizes,
} from '@/lib/lottery-draw-rules';
import { findMissingRequiredAnswers } from '@/lib/lottery-validation';
import { buildLotteryResultText, buildLotteryWinFlex } from '@/lib/lottery-line-message';
import { formatDateJst } from '@/lib/lottery-engine';
import { pushLineMessages } from '@/lib/line-push';
import { resolveLineChannelId, verifyLineIdToken } from '@/lib/line-verify';
import {
  countPrizeEntries,
  findLatestUserEntry,
  insertLotteryEntryChecked,
  listUserEntries,
  redeemCodeExists,
  updateLotteryEntry,
  updateLotteryForm,
  type LotteryEntryPatch,
  type NewLotteryEntry,
} from '@/lib/lottery-repository';
import type { LotteryConfig, LotteryDrawResponse, LotteryEntry, LotteryForm, LotteryPrize, LotteryPrizeStockStatus } from '@/types/lottery';

// ---------------------------------------------------------------------------
// 店舗情報（抽選で必要な列だけ）
// ---------------------------------------------------------------------------

export interface LotteryStoreInfo {
  id: string;
  name: string;
  line_channel_id: string | null;
  line_channel_access_token: string | null;
}

export async function getStoreForLottery(storeId: string): Promise<LotteryStoreInfo | null> {
  if (getAppEnvironment() === 'local') {
    const file = path.join(process.cwd(), 'data', 'stores.json');
    if (!fs.existsSync(file)) return null;
    try {
      const stores = JSON.parse(fs.readFileSync(file, 'utf-8')) as Record<string, unknown>[];
      const store = stores.find((s) => s.id === storeId);
      if (!store) return null;
      return {
        id: storeId,
        name: typeof store.name === 'string' ? store.name : '',
        line_channel_id: typeof store.line_channel_id === 'string' ? store.line_channel_id : null,
        line_channel_access_token: typeof store.line_channel_access_token === 'string' ? store.line_channel_access_token : null,
      };
    } catch {
      return null;
    }
  }
  const client = createAdminClient();
  if (!client) throw new Error('Supabase 接続エラー');
  const { data, error } = await (client as any)
    .from('stores')
    .select('id, name, line_channel_id, line_channel_access_token')
    .eq('id', storeId)
    .maybeSingle();
  if (error) throw new Error(`店舗の取得に失敗しました: ${error.message}`);
  if (!data) return null;
  return {
    id: data.id,
    name: data.name || '',
    line_channel_id: data.line_channel_id || null,
    line_channel_access_token: data.line_channel_access_token || null,
  };
}

// 保存前の検証はクライアントでも使うため lottery-validation.ts に置き、ここから再 export する
export { validateLotteryConfigForSave, findMissingRequiredAnswers } from '@/lib/lottery-validation';

// ---------------------------------------------------------------------------
// LINE ユーザーの確定
// ---------------------------------------------------------------------------

export interface ResolvedLineUser {
  userId: string;
  displayName: string | null;
}

export type ResolveLineUserResult =
  | { ok: true; user: ResolvedLineUser }
  | { ok: false; status: number; error: string; detail?: string };

/**
 * local: body の line_user_id を信用（開発用）
 * それ以外: id_token を LINE で検証して sub を使う
 */
export async function resolveLineUser(
  body: { id_token?: unknown; line_user_id?: unknown; line_display_name?: unknown },
  store: LotteryStoreInfo
): Promise<ResolveLineUserResult> {
  const displayName = typeof body.line_display_name === 'string' && body.line_display_name.trim() ? body.line_display_name.trim() : null;
  if (getAppEnvironment() === 'local') {
    const userId = typeof body.line_user_id === 'string' ? body.line_user_id.trim() : '';
    if (!userId) return { ok: false, status: 400, error: 'line_user_id は必須です（local 環境）' };
    return { ok: true, user: { userId, displayName } };
  }
  const idToken = typeof body.id_token === 'string' ? body.id_token : '';
  if (!idToken) return { ok: false, status: 401, error: 'LINE の認証情報がありません。LINE アプリから開き直してください' };
  const channelId = resolveLineChannelId(store.line_channel_id);
  if (!channelId) {
    console.error('[lottery] LINE channel id is not configured for store', store.id);
    return { ok: false, status: 500, error: 'LINE チャネル ID が設定されていません。店舗管理者にお問い合わせください' };
  }
  const verified = await verifyLineIdToken(idToken, channelId);
  if (!verified.ok) return verified;
  return { ok: true, user: { userId: verified.payload.userId, displayName: verified.payload.displayName || displayName } };
}

// ---------------------------------------------------------------------------
// 結果の整形
// ---------------------------------------------------------------------------

export function findPrizeById(config: LotteryConfig, prizeId: string | null): LotteryPrize | null {
  if (!prizeId) return null;
  const prize = config.prizes.find((p) => p.id === prizeId);
  if (prize) return prize;
  if (config.consolation_prize && config.consolation_prize.id === prizeId) return config.consolation_prize;
  return null;
}

/** その当選が使えるようになる時刻（ISO）。即時抽選で、使える日の開始を決めた賞品に当たったときだけ */
export function entryValidFrom(config: LotteryConfig, entry: Pick<LotteryEntry, 'prize_id' | 'entered_at'>): string | null {
  if (config.lottery_type !== 'instant' || !entry.prize_id) return null;
  return computeValidFrom(findPrizeById(config, entry.prize_id), entry.entered_at);
}

export function toDrawResponse(
  form: LotteryForm,
  entry: LotteryEntry,
  storeName: string,
  isExisting: boolean,
  remainingEntries: number | null = null,
  now: Date = new Date()
): LotteryDrawResponse {
  // 仮当選（provisional）は確定までお客様に賞品を見せない（応募済みとして返す）
  const isProvisional = entry.status === 'provisional';
  const prize = isProvisional ? null : findPrizeById(form.config, entry.prize_id);
  if (isProvisional) entry = { ...entry, prize_id: null, prize_name: null, is_win: false, is_consolation: false };
  const messageText = buildLotteryResultText(form.config, entry, prize, {
    storeName,
    lineDisplayName: entry.line_display_name || '',
  });
  const second = form.config.basic_info.second_message;
  const validFrom = entryValidFrom(form.config, entry);
  return {
    entry: {
      id: entry.id,
      status: entry.status,
      is_win: entry.is_win,
      is_consolation: entry.is_consolation,
      prize_id: entry.prize_id,
      prize_name: entry.prize_name,
      redeem_code: entry.redeem_code,
      qr_token: entry.qr_token,
      expires_at: entry.expires_at,
      entered_at: entry.entered_at,
      redeemed_at: entry.redeemed_at,
    },
    is_expired: isEntryExpired(entry, now),
    valid_from: validFrom,
    is_before_valid_from: entry.status === 'drawn' && isBeforeValidFrom(validFrom, now),
    prize: toPublicPrize(prize),
    message_text: messageText,
    second_message: second && second.enabled && second.text ? { enabled: true, text: second.text } : null,
    is_existing: isExisting,
    remaining_entries: remainingEntries,
  };
}

/** ユーザーの履歴から残り参加回数を求めて結果に添える */
async function toDrawResponseWithRemaining(
  form: LotteryForm,
  entry: LotteryEntry,
  storeName: string,
  isExisting: boolean,
  lineUserId: string,
  now: Date
): Promise<LotteryDrawResponse> {
  const entries = (await listUserEntries(form.id, lineUserId)) || [];
  return toDrawResponse(form, entry, storeName, isExisting, computeRemainingEntries(form.config, entries, now), now);
}

/** 直近の結果（再訪時の再表示用）。残り参加回数付き */
export async function getLatestUserResult(
  form: LotteryForm,
  store: LotteryStoreInfo,
  lineUserId: string,
  now: Date = new Date()
): Promise<LotteryDrawResponse | null> {
  const entries = (await listUserEntries(form.id, lineUserId)) || [];
  const latest = entries[0];
  if (!latest) return null;
  return toDrawResponse(form, latest, store.name, true, computeRemainingEntries(form.config, entries, now), now);
}

/**
 * このユーザーが当選した一覧（新しい順。残念賞を含む当選 = 賞品が付いた drawn / redeemed）。
 * 複数回抽選できる設定で 2 回目以降に当選したとき、1 回目の当選内容を確認できるようにする
 */
export async function getUserWinResults(
  form: LotteryForm,
  store: LotteryStoreInfo,
  lineUserId: string,
  now: Date = new Date()
): Promise<{ wins: LotteryDrawResponse[]; remaining_entries: number | null }> {
  const entries = (await listUserEntries(form.id, lineUserId)) || [];
  const remaining = computeRemainingEntries(form.config, entries, now);
  const wins = entries
    .filter((e) => !!e.prize_id && (e.status === 'drawn' || e.status === 'redeemed'))
    .sort((a, b) => (a.entered_at < b.entered_at ? 1 : a.entered_at > b.entered_at ? -1 : 0))
    .map((e) => toDrawResponse(form, e, store.name, true, remaining, now));
  return { wins, remaining_entries: remaining };
}

/** 賞品ごとの「在庫から引く当選数」（取り消しを除く。在庫リセットをした賞品は、リセットのあとの当選だけ） */
async function countIssuedPrizes(form: LotteryForm): Promise<Record<string, number>> {
  const raw = await countPrizeEntries(form.id);
  return applyStockResetBases(raw, [...form.config.prizes, form.config.consolation_prize]);
}

/**
 * 在庫リセット: その賞品の残りを、設定した在庫の数に戻す（抽選の履歴は消さない。即時抽選だけ）。
 * 保存済みの設定の stock_reset_base だけを書き換える（ほかの設定・公開状態は変えない）
 */
export async function resetLotteryPrizeStock(
  form: LotteryForm,
  prizeId: string,
  updatedBy?: string | null
): Promise<{ ok: true; stock_reset_base: number; prizes: LotteryPrizeStockStatus[] } | { ok: false; status: number; error: string }> {
  if (form.config.lottery_type !== 'instant') return { ok: false, status: 400, error: '在庫リセットは、即時抽選のフォームで使えます' };
  const raw = await countPrizeEntries(form.id);
  const base = raw[prizeId] ?? 0;
  const config = resetPrizeStockInConfig(form.config, prizeId, base);
  if (!config) return { ok: false, status: 404, error: '賞品が見つかりません（先に「更新」で保存してください）' };
  const updated = await updateLotteryForm(form.id, { config, ...(updatedBy ? { updated_by: updatedBy } : {}) });
  if (!updated) return { ok: false, status: 404, error: '抽選フォームが見つかりません' };
  return { ok: true, stock_reset_base: base, prizes: await getPrizeStockStatus(updated) };
}

/** 賞品ごとの現在の在庫状況（残念賞も含む）。フォームの「残り N」と編集画面の表示に使う */
export async function getPrizeStockStatus(form: LotteryForm): Promise<LotteryPrizeStockStatus[]> {
  const counts = await countIssuedPrizes(form);
  const prizes = [...form.config.prizes, ...(form.config.consolation_prize ? [form.config.consolation_prize] : [])];
  return computePrizeStockStatus(prizes, counts);
}

/** 在庫状況 + 現在の当選確率（詳細設定の再配分 / はずれ 0% を反映）+ 抽選終了かどうか */
export async function getLotteryLiveStatus(form: LotteryForm, now: Date = new Date()): Promise<{
  prizes: LotteryPrizeStockStatus[];
  odds: ReturnType<typeof computeEffectiveOdds>;
  all_sold_out: boolean;
  closed_message: string | null;
}> {
  const prizes = await getPrizeStockStatus(form);
  const counts: Record<string, number> = {};
  prizes.forEach((p) => { counts[p.id] = p.issued; });
  const baseOdds = computeEffectiveOdds(form.config, counts);
  let odds = baseOdds;
  // 賞品ごとの 1 日の上限: 今日の当選数を付け、上限に達した賞品は「いまは出ない」として確率を出す
  if (hasDailyMax(form.config)) {
    const today = await countPrizeEntries(form.id, startOfDayJst(now));
    prizes.forEach((p) => { p.issued_today = today[p.id] ?? 0; });
    const blocked = blockedPrizeIds(form.config, { todayCounts: today, userPrizeIds: [] });
    if (blocked.all.size > 0) {
      // 抽選できる合計回数（在庫の合計）は、1 日の上限では変わらない
      odds = { ...computeEffectiveOdds(applyDrawRuleBlocks(form.config, blocked.all), counts), total_draws: baseOdds.total_draws };
    }
  }
  const closed = form.config.lottery_type === 'instant' && form.config.advanced?.no_lose === true && odds.all_sold_out;
  const message = baseOdds.all_sold_out ? LOTTERY_CLOSED_MESSAGE : LOTTERY_DAILY_CLOSED_MESSAGE;
  return { prizes, odds, all_sold_out: closed, closed_message: closed ? message : null };
}

// ---------------------------------------------------------------------------
// 抽選の実行
// ---------------------------------------------------------------------------

export interface DrawParams {
  form: LotteryForm;
  store: LotteryStoreInfo;
  user: ResolvedLineUser;
  lineFriendFlag: boolean | null;
  answers: Record<string, unknown> | null;
  userAgent: string | null;
  now?: Date;
  /** テスト用: 乱数を差し替える */
  rng?: () => number;
  /** テスト用: QR 画像 URL の生成を差し替える */
  qrImageUrlBuilder?: (qrToken: string) => string | null;
}

export type DrawOutcome =
  | { ok: true; status: number; response: LotteryDrawResponse }
  | { ok: false; status: number; error: string; existing?: LotteryDrawResponse };

async function generateUniqueRedeemCode(storeId: string, rng: () => number): Promise<string> {
  for (let attempt = 0; attempt < 10; attempt++) {
    const code = generateRedeemCode(rng);
    if (!(await redeemCodeExists(storeId, code))) return code;
  }
  throw new Error('引換コードの生成に失敗しました');
}

/** 履歴を更新し、戻り値が欠けても手元の entry にパッチを重ねて返す（結果の返却を止めない） */
async function applyEntryPatch(entry: LotteryEntry, patch: LotteryEntryPatch): Promise<LotteryEntry> {
  try {
    const updated = await updateLotteryEntry(entry.id, patch);
    return { ...entry, ...patch, ...(updated ?? {}) };
  } catch (error) {
    console.warn('[lottery] entry update failed (ignored):', error);
    return { ...entry, ...patch };
  }
}

async function linkCustomer(entry: LotteryEntry, user: ResolvedLineUser, lineFriendFlag: boolean | null): Promise<string | null> {
  try {
    const existing = await findCustomerByLineOrPhone(entry.store_id, user.userId, null);
    if (existing) return existing.id;
    const created = await createCustomer({
      store_id: entry.store_id,
      line_user_id: user.userId,
      name: user.displayName || 'LINEユーザー',
      line_display_name: user.displayName,
      line_friend_flag: lineFriendFlag === true,
    });
    return created.id;
  } catch (error) {
    console.warn('[lottery] customer link failed (ignored):', error);
    return null;
  }
}

/** 即時抽選 1 回ぶんの材料（在庫・この抽選では出せない賞品・DB に渡す上限） */
interface DrawState {
  /** 賞品 ID → 在庫から引く当選数（在庫リセットのあとの数） */
  counts: Record<string, number>;
  /** 出せない賞品（1 日の上限に達した / その人がもう当たった）を在庫 0 にした設定 */
  drawConfig: LotteryConfig;
  blocked: BlockedPrizes;
  /** DB の在庫チェックに渡す上限（在庫と、1 日の上限から出した上限の小さいほう）。無制限は null */
  capFor: (prize: LotteryPrize | null) => number | null;
}

async function loadDrawState(form: LotteryForm, userEntries: LotteryEntry[], now: Date): Promise<DrawState> {
  const config = form.config;
  const raw = await countPrizeEntries(form.id);
  const counts = applyStockResetBases(raw, [...config.prizes, config.consolation_prize]);
  const today = hasDailyMax(config) ? await countPrizeEntries(form.id, startOfDayJst(now)) : {};
  const userPrizeIds = userEntries.map((e) => e.prize_id).filter((id): id is string => !!id);
  const blocked = blockedPrizeIds(config, { todayCounts: today, userPrizeIds });
  const capFor = (prize: LotteryPrize | null): number | null => {
    const stock = prizeStockCap(prize);
    const daily = prize ? dailyStockCap(prize, raw[prize.id] ?? 0, today[prize.id] ?? 0) : null;
    if (daily === null) return stock;
    return stock === null ? daily : Math.min(stock, daily);
  };
  return { counts, drawConfig: applyDrawRuleBlocks(config, blocked.all), blocked, capFor };
}

/** はずれ 0% で、この抽選で出せる賞品が無いときの案内（在庫が尽きた / 今日ぶんが終わった / その人はすべて当選済み） */
function noPrizeLeftMessage(config: LotteryConfig, state: DrawState): string {
  if (computeEffectiveOdds(config, state.counts).all_sold_out) return LOTTERY_CLOSED_MESSAGE;
  return state.blocked.daily.size > 0 ? LOTTERY_DAILY_CLOSED_MESSAGE : LOTTERY_USER_CLOSED_MESSAGE;
}

/**
 * 即時抽選 / 後日抽選の応募を 1 回実行する。
 * 期間外・回数上限・在庫切れなどは ok:false で理由（日本語）を返す。
 */
export async function executeLotteryDraw(params: DrawParams): Promise<DrawOutcome> {
  const { form, store, user } = params;
  const config = form.config;
  const now = params.now ?? new Date();
  const rng = params.rng ?? secureRandomUnit;

  if (form.status !== 'active') {
    return { ok: false, status: 403, error: 'この抽選は現在受け付けていません' };
  }
  const periodState = getPeriodState(config, now);
  if (periodState === 'before') return { ok: false, status: 403, error: '受付開始前です' };
  if (periodState === 'after') return { ok: false, status: 403, error: '受付期間外です' };
  if (config.lottery_type === 'deferred' && form.deferred_draw_status !== 'accepting') {
    return { ok: false, status: 403, error: 'この抽選の応募は締め切りました' };
  }
  if (config.entry_rules.require_friend && params.lineFriendFlag === false) {
    return { ok: false, status: 403, error: '友だち追加をしてから抽選にご参加ください' };
  }
  const missing = findMissingRequiredAnswers(config.entry_rules.pre_questions, params.answers);
  if (missing.length > 0) {
    return { ok: false, status: 400, error: `必須項目が未入力です: ${missing.join('、')}` };
  }

  // 回数制限（事前チェック。最終判定は insertLotteryEntryChecked が行う）
  const limit = getEntryLimitWindow(config, now);
  const latest = await findLatestUserEntry(form.id, user.userId);
  const limitError = (): DrawOutcome => ({
    ok: false,
    status: 409,
    error: getEntryLimitMessage(config.entry_rules.limit, config.lottery_type),
    existing: latest ? toDrawResponse(form, latest, store.name, true, 0) : undefined,
  });
  if (latest && limit.max_entries !== null) {
    const windowStart = limit.window_start;
    const inWindow = !windowStart || new Date(latest.entered_at) >= windowStart;
    if (inWindow && limit.max_entries === 1) return limitError();
  }

  const baseEntry: NewLotteryEntry = {
    lottery_form_id: form.id,
    store_id: form.store_id,
    line_user_id: user.userId,
    line_display_name: user.displayName,
    line_friend_flag: params.lineFriendFlag,
    customer_id: null,
    prize_id: null,
    prize_name: null,
    is_win: false,
    is_consolation: false,
    redeem_code: null,
    qr_token: null,
    expires_at: null,
    status: 'lost',
    redeemed_at: null,
    redeemed_by: null,
    redeemed_note: null,
    answers: params.answers,
    user_agent: params.userAgent,
    entered_at: now.toISOString(),
  };

  // ---- 後日抽選: 応募として記録するだけ ----
  if (config.lottery_type === 'deferred') {
    const inserted = await insertLotteryEntryChecked({
      form_id: form.id,
      line_user_id: user.userId,
      prize_id: null,
      prize_stock: null,
      window_start: limit.window_start,
      max_entries: limit.max_entries,
      entry: { ...baseEntry, status: 'entered' },
    });
    if (!inserted.ok) {
      if (inserted.reason === 'limit') return limitError();
      return { ok: false, status: 404, error: '抽選フォームが見つかりません' };
    }
    const customerId = await linkCustomer(inserted.entry, user, params.lineFriendFlag);
    const entry = customerId ? await applyEntryPatch(inserted.entry, { customer_id: customerId }) : inserted.entry;
    // 参加した人のタグ（賞品のタグは、当選の確定のときに付ける）
    await applyLotteryTags(form.store_id, user.userId, collectLotteryTags(config, null, { prize: false }));
    return { ok: true, status: 201, response: await toDrawResponseWithRemaining(form, entry, store.name, false, user.userId, now) };
  }

  // ---- 即時抽選 ----
  // 当たり方の追加ルール（1 人 1 回まで / 必ず当たる回）を使うフォームだけ、その人のこれまでの抽選を読む
  const userEntries = needsUserHistory(config) ? ((await listUserEntries(form.id, user.userId)) || []) : [];
  let state = await loadDrawState(form, userEntries, now);
  const counts = state.counts;
  // 詳細設定: はずれ 0% / 在庫切れ時の確率変動が ON なら、現在の在庫を踏まえた確率で選ぶ
  const noLose = config.advanced?.no_lose === true;
  const useEffective = noLose || config.advanced?.redistribute_on_sold_out === true;
  if (noLose && computeEffectiveOdds(state.drawConfig, counts).all_sold_out) {
    return { ok: false, status: 410, error: noPrizeLeftMessage(config, state) };
  }
  if (config.entry_rules.when_sold_out === 'close' && isAllSoldOut(config.prizes, counts)) {
    return { ok: false, status: 410, error: 'この抽選は終了しました（賞品がなくなりました）' };
  }

  /** 残念賞（この抽選で出せるときだけ） */
  const consolationFor = (s: DrawState): LotteryPrize | null =>
    config.consolation_prize && !s.blocked.all.has(config.consolation_prize.id) ? config.consolation_prize : null;

  let prize: LotteryPrize | null = null;
  let isConsolation = false;
  // 必ず当たる回: はずれが決めた回数だけ続いていたら、残っている賞品から確率の比で選ぶ（残っていなければ、ふつうの抽選）
  const guaranteed = isGuaranteedDraw(config, userEntries) ? selectGuaranteedPrize(state.drawConfig, rng(), counts) : null;
  if (guaranteed) {
    prize = guaranteed;
  } else if (useEffective) {
    const sel = selectPrizeEffective(state.drawConfig, rng(), counts);
    prize = sel.prize;
    isConsolation = sel.is_consolation;
  } else {
    const selection = selectPrize(state.drawConfig.prizes, rng(), counts);
    prize = selection.prize;
    if (!prize) {
      prize = consolationFor(state);
      isConsolation = !!prize;
    }
  }

  const buildEntry = async (p: LotteryPrize | null, consolation: boolean): Promise<NewLotteryEntry> => {
    if (!p) return { ...baseEntry, status: 'lost' };
    const redeemCode = await generateUniqueRedeemCode(form.store_id, rng);
    return {
      ...baseEntry,
      prize_id: p.id,
      prize_name: p.name,
      is_win: !consolation,
      is_consolation: consolation,
      redeem_code: redeemCode,
      qr_token: config.redeem_method === 'qr' ? generateQrToken(rng) : null,
      expires_at: computeExpiresAt(p, now),
      status: 'drawn',
    };
  };

  let entryToInsert = await buildEntry(prize, isConsolation);
  let inserted = await insertLotteryEntryChecked({
    form_id: form.id,
    line_user_id: user.userId,
    prize_id: entryToInsert.prize_id,
    prize_stock: state.capFor(prize),
    window_start: limit.window_start,
    max_entries: limit.max_entries,
    entry: entryToInsert,
  });

  // はずれ 0%: 同時アクセスで在庫が尽きた場合は在庫を取り直して選び直す（最大 3 回）。全部なくなったら終了
  if (!inserted.ok && inserted.reason === 'sold_out' && noLose) {
    for (let attempt = 0; attempt < 3 && !inserted.ok && inserted.reason === 'sold_out'; attempt++) {
      state = await loadDrawState(form, userEntries, now);
      const sel = selectPrizeEffective(state.drawConfig, rng(), state.counts);
      if (sel.all_sold_out) return { ok: false, status: 410, error: noPrizeLeftMessage(config, state) };
      prize = sel.prize;
      isConsolation = sel.is_consolation;
      entryToInsert = await buildEntry(prize, isConsolation);
      inserted = await insertLotteryEntryChecked({
        form_id: form.id,
        line_user_id: user.userId,
        prize_id: entryToInsert.prize_id,
        prize_stock: state.capFor(prize),
        window_start: limit.window_start,
        max_entries: limit.max_entries,
        entry: entryToInsert,
      });
    }
    if (!inserted.ok && inserted.reason === 'sold_out') return { ok: false, status: 410, error: noPrizeLeftMessage(config, state) };
  }

  // 同時アクセスで在庫が尽きた場合は「はずれ」（残念賞があれば残念賞）として記録し直す
  if (!inserted.ok && inserted.reason === 'sold_out' && !isConsolation) {
    prize = consolationFor(state);
    isConsolation = !!prize;
    entryToInsert = await buildEntry(prize, isConsolation);
    inserted = await insertLotteryEntryChecked({
      form_id: form.id,
      line_user_id: user.userId,
      prize_id: entryToInsert.prize_id,
      prize_stock: state.capFor(prize),
      window_start: limit.window_start,
      max_entries: limit.max_entries,
      entry: entryToInsert,
    });
  }
  // 残念賞まで在庫切れなら純粋なはずれ
  if (!inserted.ok && inserted.reason === 'sold_out') {
    entryToInsert = { ...baseEntry, status: 'lost' };
    inserted = await insertLotteryEntryChecked({
      form_id: form.id,
      line_user_id: user.userId,
      prize_id: null,
      prize_stock: null,
      window_start: limit.window_start,
      max_entries: limit.max_entries,
      entry: entryToInsert,
    });
  }
  if (!inserted.ok) {
    if (inserted.reason === 'limit') return limitError();
    return { ok: false, status: 404, error: '抽選フォームが見つかりません' };
  }

  let entry = inserted.entry;

  // 顧客に紐付け（失敗しても抽選結果は返す）
  const customerId = await linkCustomer(entry, user, params.lineFriendFlag);
  if (customerId) entry = await applyEntryPatch(entry, { customer_id: customerId });

  // 参加した人のタグ + 当たった賞品のタグを顧客に足す（失敗しても抽選結果は返す）
  await applyLotteryTags(form.store_id, user.userId, collectLotteryTags(config, entry.prize_id));

  // Bot からの当選カード push（当選 / 残念賞のみ。はずれには送らない）
  const finalPrize = findPrizeById(config, entry.prize_id);
  if (finalPrize && config.messages.push_flex_enabled && store.line_channel_access_token) {
    const qrImageUrl = entry.qr_token && params.qrImageUrlBuilder ? params.qrImageUrlBuilder(entry.qr_token) : null;
    const flex = buildLotteryWinFlex({ config, prize: finalPrize, entry, storeName: store.name, qrImageUrl });
    const result = await pushLineMessages(store.line_channel_access_token, user.userId, [flex]);
    if (result.ok) entry = await applyEntryPatch(entry, { push_sent: true });
  }

  return { ok: true, status: 201, response: await toDrawResponseWithRemaining(form, entry, store.name, false, user.userId, now) };
}

// ---------------------------------------------------------------------------
// お客様自身による「使用済みにする」
// ---------------------------------------------------------------------------

export type SelfRedeemOutcome =
  | { ok: true; response: LotteryDrawResponse }
  | { ok: false; status: number; error: string };

/**
 * 当選画面の「この賞品を使用済みにする」。
 * 本人（ID トークン検証済みの LINE ユーザー）の当選で、未引換かつ期限内のときだけ redeemed にする。
 * 店舗管理者の抽選履歴には「本人操作」の備考付きで引換済みとして表示される。
 */
export async function selfRedeemEntry(
  form: LotteryForm,
  store: LotteryStoreInfo,
  user: ResolvedLineUser,
  entryId: string,
  now: Date = new Date()
): Promise<SelfRedeemOutcome> {
  if (!form.config.presentation.allow_self_redeem) {
    return { ok: false, status: 403, error: 'この抽選では店頭スタッフが引換を行います。画面をスタッフにご提示ください' };
  }
  const entries = await listUserEntries(form.id, user.userId);
  const remaining = computeRemainingEntries(form.config, entries, now);
  const entry = entries.find((e) => e.id === entryId);
  if (!entry) {
    return { ok: false, status: 404, error: '当選情報が見つかりません' };
  }
  if (entry.status === 'redeemed') {
    return { ok: true, response: toDrawResponse(form, entry, store.name, true, remaining, now) };
  }
  if (entry.status !== 'drawn' || !entry.prize_id) {
    return { ok: false, status: 400, error: 'この結果は使用済みにできません' };
  }
  if (isEntryExpired(entry, now)) {
    return { ok: false, status: 400, error: '有効期限が切れているため使用できません' };
  }
  const validFrom = entryValidFrom(form.config, entry);
  if (isBeforeValidFrom(validFrom, now)) {
    return { ok: false, status: 400, error: `この賞品は ${formatDateJst(validFrom)} から使えます` };
  }
  const updated = await updateLotteryEntry(entry.id, {
    status: 'redeemed',
    redeemed_at: now.toISOString(),
    redeemed_by: null,
    redeemed_note: '本人操作（お客様がフォームで使用済みにしました）',
  });
  return { ok: true, response: toDrawResponse(form, updated ?? { ...entry, status: 'redeemed', redeemed_at: now.toISOString() }, store.name, true, remaining, now) };
}
