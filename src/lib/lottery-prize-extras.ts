/**
 * 抽選フォームの賞品まわりの追加設定（純粋ロジック。クライアント / サーバー共用。Vitest 対象）
 *
 * - 当選した人に付けるタグ（LotteryPrize.tags）と、参加した人に付けるタグ（entry_rules.entry_tags）
 * - 使える日の開始（LotteryPrize.valid_from_days）: 当選した日（日本時間）の N 日後の 0 時から使える
 */
import type { LotteryConfig, LotteryPrize } from '@/types/lottery';
import { normalizeTags } from '@/lib/customer-chart';
import { startOfDayJst } from '@/lib/lottery-engine';

/** タグの形を整える（顧客のタグと同じ決まり: 1 タグ 30 文字・20 個まで・同じものは 1 つ） */
export function normalizeLotteryTags(input: unknown): string[] {
  return normalizeTags(input);
}

/**
 * その抽選の結果で顧客に付けるタグ（参加した人のタグ → 当たった賞品のタグ の順。同じものは 1 つ）。
 * parts で片方だけにできる（後日抽選: 応募のとき = 参加のタグ / 当選の確定のとき = 賞品のタグ）
 */
export function collectLotteryTags(
  config: Pick<LotteryConfig, 'prizes' | 'consolation_prize' | 'entry_rules'>,
  prizeId: string | null | undefined,
  parts: { entry?: boolean; prize?: boolean } = {}
): string[] {
  const tags: string[] = [];
  if (parts.entry !== false) tags.push(...(config.entry_rules?.entry_tags || []));
  if (parts.prize !== false && prizeId) {
    const prize = config.prizes.find((p) => p.id === prizeId)
      || (config.consolation_prize && config.consolation_prize.id === prizeId ? config.consolation_prize : null);
    if (prize) tags.push(...(prize.tags || []));
  }
  return normalizeTags(tags);
}

/** お客様に見せる賞品（店舗の中だけで使う設定 = 顧客に付けるタグ を外す）。フォームの HTML・抽選の結果に入れるのはこちら */
export function toPublicPrize<T extends LotteryPrize | null | undefined>(prize: T): T {
  if (!prize || !('tags' in prize)) return prize;
  const { tags: _tags, ...rest } = prize;
  void _tags;
  return rest as T;
}

export const VALID_FROM_DAYS_MAX = 60;

/** 使える日の開始（当選の何日後か）。未設定・おかしい値は null = 当選した日から使える */
export function prizeValidFromDays(prize: Pick<LotteryPrize, 'valid_from_days'> | null | undefined): number | null {
  const n = prize ? prize.valid_from_days : undefined;
  return typeof n === 'number' && Number.isInteger(n) && n >= 1 ? Math.min(n, VALID_FROM_DAYS_MAX) : null;
}

/** その当選が使えるようになる時刻（ISO）。当選した日（日本時間）の N 日後の 0 時。設定が無ければ null */
export function computeValidFrom(prize: Pick<LotteryPrize, 'valid_from_days'> | null | undefined, wonAt: string | Date | null | undefined): string | null {
  const days = prizeValidFromDays(prize);
  if (days === null || !wonAt) return null;
  const t = wonAt instanceof Date ? wonAt : new Date(wonAt);
  if (Number.isNaN(t.getTime())) return null;
  return new Date(startOfDayJst(t).getTime() + days * 24 * 60 * 60 * 1000).toISOString();
}

/** まだ使えない（使える日の開始より前） */
export function isBeforeValidFrom(validFrom: string | null | undefined, now: Date): boolean {
  if (!validFrom) return false;
  const t = new Date(validFrom).getTime();
  return !Number.isNaN(t) && now.getTime() < t;
}
