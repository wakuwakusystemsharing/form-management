import { describe, expect, it } from 'vitest';
import type { LotteryConfig, LotteryPrize } from '@/types/lottery';
import { normalizeLotteryConfig } from '@/lib/lottery-normalizer';
import { validateLotteryConfigForSave } from '@/lib/lottery-validation';
import { computeEffectiveOdds, selectPrize } from '@/lib/lottery-engine';
import {
  GUARANTEE_AFTER_LOSSES_MAX,
  applyDrawRuleBlocks,
  blockedPrizeIds,
  countLosingStreak,
  dailyStockCap,
  hasDailyMax,
  isGuaranteedDraw,
  needsUserHistory,
  prizeDailyMax,
  resolveGuaranteedWin,
  selectGuaranteedPrize,
  simulateLotteryPlan,
} from '@/lib/lottery-draw-rules';

function makeConfig(prizes: Array<Partial<LotteryPrize> & { id: string }>, extra: Record<string, unknown> = {}): LotteryConfig {
  return normalizeLotteryConfig({
    basic_info: { title: 'くじ', liff_id: 'liff' },
    prizes: prizes.map((p) => ({ name: p.id.toUpperCase(), probability: 10, stock: null, ...p })),
    ...extra,
  });
}

describe('設定の正規化', () => {
  it('1 日の上限は 1 以上の整数だけ、1 人 1 回までは true のときだけ持つ', () => {
    const c = makeConfig([
      { id: 'a', daily_max: 2, once_per_user: true },
      { id: 'b', daily_max: 0, once_per_user: false },
      { id: 'c', daily_max: 1.5 },
      { id: 'd' },
    ]);
    expect(c.prizes[0]).toMatchObject({ daily_max: 2, once_per_user: true });
    expect('daily_max' in c.prizes[1]).toBe(false);
    expect('once_per_user' in c.prizes[1]).toBe(false);
    expect('daily_max' in c.prizes[2]).toBe(false);
    expect('daily_max' in c.prizes[3]).toBe(false);
    expect(prizeDailyMax(c.prizes[0])).toBe(2);
    expect(prizeDailyMax(c.prizes[3])).toBeNull();
  });

  it('必ず当たる回は、設定があるときだけ持つ。回数は 1〜上限に収める', () => {
    expect('guaranteed_win' in (makeConfig([{ id: 'a' }]).advanced || {})).toBe(false);
    const on = makeConfig([{ id: 'a' }], { advanced: { guaranteed_win: { enabled: true, after_losses: 4 } } });
    expect(on.advanced?.guaranteed_win).toEqual({ enabled: true, after_losses: 4 });
    expect(on.advanced?.no_lose).toBe(false);
    const big = makeConfig([{ id: 'a' }], { advanced: { guaranteed_win: { enabled: true, after_losses: 999 } } });
    expect(big.advanced?.guaranteed_win?.after_losses).toBe(GUARANTEE_AFTER_LOSSES_MAX);
    const bad = makeConfig([{ id: 'a' }], { advanced: { guaranteed_win: { enabled: true, after_losses: 'x' } } });
    expect(resolveGuaranteedWin(bad.advanced).after_losses).toBeGreaterThanOrEqual(1);
  });

  it('後日抽選では当たり方の設定を使わない', () => {
    const c = makeConfig([{ id: 'a', daily_max: 2, once_per_user: true, stock: 1 }], {
      lottery_type: 'deferred',
      advanced: { guaranteed_win: { enabled: true, after_losses: 3 } },
    });
    expect(hasDailyMax(c)).toBe(false);
    expect(needsUserHistory(c)).toBe(false);
    expect(blockedPrizeIds(c, { todayCounts: { a: 9 }, userPrizeIds: ['a'] }).all.size).toBe(0);
  });

  it('保存の検証: 1 日の上限が在庫より多くても通す（在庫が先に尽きるだけ）', () => {
    const c = makeConfig([{ id: 'a', stock: 3, daily_max: 10 }]);
    expect(validateLotteryConfigForSave(c)).toEqual([]);
  });
});

describe('blockedPrizeIds / applyDrawRuleBlocks', () => {
  const config = makeConfig([
    { id: 'a', probability: 10, daily_max: 2, stock: 10 },
    { id: 'b', probability: 20, once_per_user: true },
    { id: 'c', probability: 30 },
  ]);

  it('今日の当選が上限に達した賞品と、その人がもう当たった「1 人 1 回まで」の賞品を外す', () => {
    const none = blockedPrizeIds(config, { todayCounts: { a: 1 }, userPrizeIds: ['c'] });
    expect([...none.all]).toEqual([]);
    const blocked = blockedPrizeIds(config, { todayCounts: { a: 2, c: 99 }, userPrizeIds: ['b', 'c'] });
    expect([...blocked.daily]).toEqual(['a']);
    expect([...blocked.user]).toEqual(['b']);
    expect([...blocked.all].sort()).toEqual(['a', 'b']);
  });

  it('外した賞品は在庫切れと同じ扱いになる（当たった分ははずれ）。元の設定は変えない', () => {
    const blocked = blockedPrizeIds(config, { todayCounts: { a: 2 }, userPrizeIds: [] });
    const draw = applyDrawRuleBlocks(config, blocked.all);
    expect(config.prizes[0].stock).toBe(10);
    expect(draw.prizes[1]).toBe(config.prizes[1]); // 外していない賞品はそのまま
    // 乱数 0.05 = A 賞の範囲（0〜10%）
    expect(selectPrize(draw.prizes, 0.05, {})).toEqual({ prize: null, sold_out: true });
    expect(selectPrize(draw.prizes, 0.15, {}).prize?.id).toBe('b');
    // 外すものが無ければ同じ設定を返す
    expect(applyDrawRuleBlocks(config, new Set())).toBe(config);
  });

  it('在庫切れ時の確率変動が ON なら、外した賞品の確率はほかの賞品に上乗せされる', () => {
    const c = makeConfig(
      [{ id: 'a', probability: 10, daily_max: 1 }, { id: 'b', probability: 20 }, { id: 'c', probability: 10 }],
      { advanced: { redistribute_on_sold_out: true } }
    );
    const draw = applyDrawRuleBlocks(c, blockedPrizeIds(c, { todayCounts: { a: 1 }, userPrizeIds: [] }).all);
    const odds = computeEffectiveOdds(draw, {});
    expect(odds.prizes).toEqual({ a: 0, b: 26.67, c: 13.33 });
  });
});

describe('dailyStockCap（同時に引かれても 1 日の上限を超えないための、DB に渡す上限）', () => {
  it('当選数の合計 + 今日の残り。上限が無ければ null', () => {
    expect(dailyStockCap({ daily_max: 3 }, 20, 1)).toBe(22);
    expect(dailyStockCap({ daily_max: 3 }, 20, 3)).toBe(20);
    expect(dailyStockCap({ daily_max: 3 }, 20, 5)).toBe(20);
    expect(dailyStockCap({}, 20, 1)).toBeNull();
  });
});

describe('必ず当たる回', () => {
  const lost = { is_win: false };
  const won = { is_win: true };

  it('はずれ（残念賞を含む）が続いた回数を、新しいほうから数える', () => {
    expect(countLosingStreak([])).toBe(0);
    expect(countLosingStreak([lost, lost, won, lost])).toBe(2);
    expect(countLosingStreak([won, lost, lost])).toBe(0);
  });

  it('決めた回数だけはずれが続いたら、次は必ず当たる', () => {
    const c = makeConfig([{ id: 'a' }], { advanced: { guaranteed_win: { enabled: true, after_losses: 3 } } });
    expect(isGuaranteedDraw(c, [lost, lost])).toBe(false);
    expect(isGuaranteedDraw(c, [lost, lost, lost])).toBe(true);
    expect(isGuaranteedDraw(c, [lost, lost, lost, lost])).toBe(true);
    expect(isGuaranteedDraw(c, [won, lost, lost, lost])).toBe(false);
    const off = makeConfig([{ id: 'a' }], { advanced: { guaranteed_win: { enabled: false, after_losses: 3 } } });
    expect(isGuaranteedDraw(off, [lost, lost, lost])).toBe(false);
  });

  it('当たる賞品は、残っている賞品から設定した確率の比で選ぶ', () => {
    const c = makeConfig([
      { id: 'a', probability: 10, stock: 1 },
      { id: 'b', probability: 30 },
      { id: 'z', probability: 0 },
    ]);
    // A : B = 10 : 30 → 0〜0.25 が A
    expect(selectGuaranteedPrize(c, 0.1, {})?.id).toBe('a');
    expect(selectGuaranteedPrize(c, 0.3, {})?.id).toBe('b');
    expect(selectGuaranteedPrize(c, 0.999999, {})?.id).toBe('b');
    // A が在庫切れなら B だけ
    expect(selectGuaranteedPrize(c, 0.1, { a: 1 })?.id).toBe('b');
  });

  it('残っている賞品が無ければ null（ふつうの抽選に任せる）', () => {
    const c = makeConfig([{ id: 'a', probability: 10, stock: 1 }]);
    expect(selectGuaranteedPrize(c, 0.1, { a: 1 })).toBeNull();
  });
});

describe('simulateLotteryPlan（お試し計算）', () => {
  const config = makeConfig([
    { id: 'a', name: 'A賞', probability: 5, stock: 10 },
    { id: 'b', name: 'B賞', probability: 20, stock: 50, daily_max: 3 },
    { id: 'c', name: 'C賞', probability: 30, stock: null },
    { id: 'd', name: 'D賞', probability: 0, stock: 5 },
  ]);

  it('1 日に出る数の目安と、なくなるまでの日数を出す', () => {
    const plan = simulateLotteryPlan(config, 40);
    const rows = Object.fromEntries(plan.rows.map((r) => [r.id, r]));
    // A: 40 人 × 5% = 2 個 / 日 → 10 個は 5 日
    expect(rows.a).toMatchObject({ per_day: 2, days_to_sell_out: 5, capped: false });
    // B: 40 人 × 20% = 8 個だが 1 日 3 個まで → 50 個は 17 日
    expect(rows.b).toMatchObject({ per_day: 3, days_to_sell_out: 17, capped: true });
    // 在庫が無制限 / 確率 0 はなくならない
    expect(rows.c).toMatchObject({ per_day: 12, days_to_sell_out: null });
    expect(rows.d).toMatchObject({ per_day: 0, days_to_sell_out: null });
    expect(plan.wins_per_day).toBe(17);
    expect(plan.lose_per_day).toBe(23);
  });

  it('人数が 0・おかしい値のときは 0 として扱う', () => {
    expect(simulateLotteryPlan(config, 0).wins_per_day).toBe(0);
    expect(simulateLotteryPlan(config, Number.NaN).rows.every((r) => r.per_day === 0 && r.days_to_sell_out === null)).toBe(true);
  });

  it('小数は 1 桁に丸め、日数は切り上げる', () => {
    const plan = simulateLotteryPlan(makeConfig([{ id: 'a', probability: 3, stock: 10 }]), 25);
    expect(plan.rows[0]).toMatchObject({ per_day: 0.8, days_to_sell_out: 14 }); // 0.75 個 / 日 → 13.3 日
  });
});
