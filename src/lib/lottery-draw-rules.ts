/**
 * 抽選の「当たり方」の追加ルール（純粋ロジック。即時抽選だけ。Vitest 対象）
 *
 * - 賞品ごとの 1 日の上限（LotteryPrize.daily_max）: その日（日本時間）に出る数を決める
 * - 同じ賞品は 1 人 1 回まで（LotteryPrize.once_per_user）: もう当たった人には、その賞品を出さない
 * - 必ず当たる回（advanced.guaranteed_win）: はずれが N 回続いたら、次は必ず当選にする
 * - お試し計算（simulateLotteryPlan）: 1 日の参加人数から、賞品が何日でなくなるかの目安を出す
 *
 * 上の 2 つは「その抽選では出せない賞品」を決めて、**在庫切れと同じ扱い**にする（applyDrawRuleBlocks）。
 * そのあとは今までの抽選（selectPrize / selectPrizeEffective）がそのまま動く =
 * 当たった分は「はずれ」（残念賞があれば残念賞）、在庫切れ時の確率変動が ON ならほかの賞品に上乗せ。
 */
import type { LotteryConfig, LotteryEntry, LotteryPrize } from '@/types/lottery';
import { isPrizeSoldOut } from '@/lib/lottery-engine';

/** 1 日の上限に達したとき、はずれ 0% の抽選でお客様に出す文言 */
export const LOTTERY_DAILY_CLOSED_MESSAGE = '本日ぶんの賞品はなくなりました。また明日ご参加ください。';
/** 1 人 1 回までの賞品にすべて当選済みのとき、はずれ 0% の抽選でお客様に出す文言 */
export const LOTTERY_USER_CLOSED_MESSAGE = 'すべての賞品に当選済みのため、これ以上は抽選できません。';

export const GUARANTEE_AFTER_LOSSES_MIN = 1;
export const GUARANTEE_AFTER_LOSSES_MAX = 50;
export const GUARANTEE_AFTER_LOSSES_DEFAULT = 4;

type RuleConfig = Pick<LotteryConfig, 'lottery_type' | 'prizes' | 'consolation_prize' | 'advanced'>;

function isInstant(config: Pick<LotteryConfig, 'lottery_type'>): boolean {
  return config.lottery_type !== 'deferred';
}

/** 賞品の 1 日の上限（未設定・おかしい値は null = 上限なし） */
export function prizeDailyMax(prize: Pick<LotteryPrize, 'daily_max'> | null | undefined): number | null {
  const n = prize ? prize.daily_max : undefined;
  return typeof n === 'number' && Number.isInteger(n) && n >= 1 ? n : null;
}

export function isPrizeOncePerUser(prize: Pick<LotteryPrize, 'once_per_user'> | null | undefined): boolean {
  return !!prize && prize.once_per_user === true;
}

function allPrizes(config: RuleConfig): LotteryPrize[] {
  return [...config.prizes, ...(config.consolation_prize ? [config.consolation_prize] : [])];
}

/** 1 日の上限を持つ賞品があるか（あるときだけ、今日の当選数を読む） */
export function hasDailyMax(config: RuleConfig): boolean {
  return isInstant(config) && allPrizes(config).some((p) => prizeDailyMax(p) !== null);
}

export interface GuaranteedWinSettings {
  enabled: boolean;
  after_losses: number;
}

/** 必ず当たる回の設定（未設定は OFF） */
export function resolveGuaranteedWin(advanced: LotteryConfig['advanced'] | null | undefined): GuaranteedWinSettings {
  const g = advanced && advanced.guaranteed_win ? advanced.guaranteed_win : null;
  const n = g ? Number(g.after_losses) : NaN;
  const after = Number.isFinite(n)
    ? Math.min(GUARANTEE_AFTER_LOSSES_MAX, Math.max(GUARANTEE_AFTER_LOSSES_MIN, Math.round(n)))
    : GUARANTEE_AFTER_LOSSES_DEFAULT;
  return { enabled: !!g && g.enabled === true, after_losses: after };
}

/** その人のこれまでの抽選を読む必要があるか（1 人 1 回まで / 必ず当たる回） */
export function needsUserHistory(config: RuleConfig): boolean {
  if (!isInstant(config)) return false;
  return allPrizes(config).some(isPrizeOncePerUser) || resolveGuaranteedWin(config.advanced).enabled;
}

export interface DrawRuleFacts {
  /** 賞品 ID → 今日（日本時間）の当選数（取り消しを除く） */
  todayCounts: Record<string, number>;
  /** その人がこれまでに当たった賞品の ID（取り消しを除く） */
  userPrizeIds: string[];
}

export interface BlockedPrizes {
  /** 今日の上限に達した賞品 */
  daily: Set<string>;
  /** その人がもう当たった「1 人 1 回まで」の賞品 */
  user: Set<string>;
  all: Set<string>;
}

/** この抽選では出せない賞品 */
export function blockedPrizeIds(config: RuleConfig, facts: DrawRuleFacts): BlockedPrizes {
  const daily = new Set<string>();
  const user = new Set<string>();
  if (isInstant(config)) {
    const won = new Set(facts.userPrizeIds);
    for (const p of allPrizes(config)) {
      const max = prizeDailyMax(p);
      if (max !== null && (facts.todayCounts[p.id] ?? 0) >= max) daily.add(p.id);
      if (isPrizeOncePerUser(p) && won.has(p.id)) user.add(p.id);
    }
  }
  return { daily, user, all: new Set([...daily, ...user]) };
}

/**
 * 出せない賞品を「在庫 0」にした設定を返す（元の設定は変えない。出せる賞品は同じオブジェクトのまま）。
 * 出せない賞品が無ければ、渡した設定をそのまま返す
 */
export function applyDrawRuleBlocks<T extends Pick<LotteryConfig, 'prizes' | 'consolation_prize'>>(config: T, blocked: Set<string>): T {
  if (blocked.size === 0) return config;
  const block = (p: LotteryPrize): LotteryPrize => (blocked.has(p.id) ? { ...p, stock: 0 } : p);
  const next: T = { ...config, prizes: config.prizes.map(block) };
  if (config.consolation_prize) next.consolation_prize = block(config.consolation_prize);
  return next;
}

/**
 * 1 日の上限を、DB の在庫チェックに渡す上限（当選数の合計と比べる）に直す。
 * DB は「当選数の合計 < 渡した上限」を、フォームの行をロックして確かめるので、
 * 「いまの合計 + 今日の残り」を渡せば、同時に引かれても 1 日の上限を超えない。上限なしは null
 */
export function dailyStockCap(prize: Pick<LotteryPrize, 'daily_max'> | null | undefined, rawTotal: number, todayCount: number): number | null {
  const max = prizeDailyMax(prize);
  if (max === null) return null;
  return Math.max(0, rawTotal) + Math.max(0, max - Math.max(0, todayCount));
}

/** はずれ（残念賞を含む）が続いている回数。entries は新しい順・取り消しを除いたもの */
export function countLosingStreak(entries: Array<Pick<LotteryEntry, 'is_win'>>): number {
  let n = 0;
  for (const e of entries) {
    if (e.is_win) break;
    n++;
  }
  return n;
}

/** 今回が「必ず当たる回」か */
export function isGuaranteedDraw(config: RuleConfig, entries: Array<Pick<LotteryEntry, 'is_win'>>): boolean {
  if (!isInstant(config)) return false;
  const g = resolveGuaranteedWin(config.advanced);
  return g.enabled && countLosingStreak(entries) >= g.after_losses;
}

/**
 * 必ず当たる回の賞品。残っている賞品（確率が 0 より大きいもの）から、設定した確率の比で 1 つ選ぶ。
 * 残っている賞品が無ければ null（ふつうの抽選に任せる）
 */
export function selectGuaranteedPrize(
  config: Pick<LotteryConfig, 'prizes'>,
  random: number,
  issuedCounts: Record<string, number>
): LotteryPrize | null {
  const candidates = config.prizes.filter(
    (p) => typeof p.probability === 'number' && p.probability > 0 && !isPrizeSoldOut(p, issuedCounts[p.id] ?? 0)
  );
  const total = candidates.reduce((s, p) => s + p.probability, 0);
  if (candidates.length === 0 || total <= 0) return null;
  const r = Math.min(Math.max(random, 0), 0.999999999) * total;
  let cumulative = 0;
  for (const p of candidates) {
    cumulative += p.probability;
    if (r < cumulative) return p;
  }
  return candidates[candidates.length - 1];
}

// ---------------------------------------------------------------------------
// お試し計算
// ---------------------------------------------------------------------------

export interface LotteryPlanRow {
  id: string;
  name: string;
  stock: number | null;
  /** 1 日に出る数の目安（小数 1 桁） */
  per_day: number;
  /** 在庫がなくなるまでの日数の目安（切り上げ）。在庫が無制限・出ない賞品は null */
  days_to_sell_out: number | null;
  /** 1 日の上限で抑えられている */
  capped: boolean;
}

export interface LotteryPlan {
  rows: LotteryPlanRow[];
  /** 1 日の当選の数の目安（残念賞は含めない） */
  wins_per_day: number;
  /** 1 日のはずれの数の目安 */
  lose_per_day: number;
}

function round1(n: number): number {
  return Math.round(n * 10) / 10;
}

/**
 * 1 日に drawsPerDay 回引かれるとして、賞品ごとの「1 日に出る数」と「なくなるまでの日数」の目安を出す。
 * 設定した確率と 1 日の上限だけで計算する（在庫切れ後の確率変動・1 人 1 回まで・必ず当たる回は入れない）
 */
export function simulateLotteryPlan(config: Pick<LotteryConfig, 'prizes'>, drawsPerDay: number): LotteryPlan {
  const draws = Number.isFinite(drawsPerDay) && drawsPerDay > 0 ? drawsPerDay : 0;
  let wins = 0;
  const rows = config.prizes.map((p): LotteryPlanRow => {
    const prob = typeof p.probability === 'number' && p.probability > 0 ? p.probability : 0;
    const raw = (draws * prob) / 100;
    const max = prizeDailyMax(p);
    const capped = max !== null && raw > max;
    const rate = capped && max !== null ? max : raw;
    wins += rate;
    const stock = typeof p.stock === 'number' && Number.isFinite(p.stock) ? p.stock : null;
    return {
      id: p.id,
      name: p.name,
      stock,
      per_day: round1(rate),
      days_to_sell_out: stock !== null && rate > 0 ? Math.ceil(stock / rate) : null,
      capped,
    };
  });
  return { rows, wins_per_day: round1(wins), lose_per_day: round1(Math.max(0, draws - wins)) };
}
