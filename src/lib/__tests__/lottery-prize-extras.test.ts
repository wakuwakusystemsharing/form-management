import { describe, expect, it } from 'vitest';
import type { LotteryConfig, LotteryPrize } from '@/types/lottery';
import { normalizeLotteryConfig } from '@/lib/lottery-normalizer';
import { validateLotteryConfigForSave } from '@/lib/lottery-validation';
import { buildLotteryResultText, buildLotteryWinFlex } from '@/lib/lottery-line-message';
import {
  VALID_FROM_DAYS_MAX,
  collectLotteryTags,
  computeValidFrom,
  isBeforeValidFrom,
  prizeValidFromDays,
} from '@/lib/lottery-prize-extras';

function makeConfig(prizes: Array<Partial<LotteryPrize> & { id: string }>, extra: Record<string, unknown> = {}): LotteryConfig {
  return normalizeLotteryConfig({
    basic_info: { title: 'くじ', liff_id: 'liff' },
    prizes: prizes.map((p) => ({ name: `${p.id.toUpperCase()}賞`, probability: 10, stock: null, ...p })),
    ...extra,
  });
}

describe('当選した人に付けるタグ', () => {
  it('賞品のタグ・参加した人のタグは、設定があるときだけ持つ（空白を整え、同じものは 1 つ）', () => {
    const c = makeConfig(
      [{ id: 'a', tags: ['当選者', ' 当選者 ', '', 'A賞'] }, { id: 'b', tags: [] }, { id: 'c' }],
      { entry_rules: { entry_tags: ['抽選参加', '抽選参加'] } }
    );
    expect(c.prizes[0].tags).toEqual(['当選者', 'A賞']);
    expect('tags' in c.prizes[1]).toBe(false);
    expect('tags' in c.prizes[2]).toBe(false);
    expect(c.entry_rules.entry_tags).toEqual(['抽選参加']);
    expect('entry_tags' in makeConfig([{ id: 'a' }]).entry_rules).toBe(false);
  });

  it('参加した人のタグ + 当たった賞品のタグを集める（残念賞も）', () => {
    const c = makeConfig([{ id: 'a', tags: ['A賞'] }, { id: 'b' }], {
      entry_rules: { entry_tags: ['抽選参加'] },
      consolation_prize: { id: 'z', name: '残念賞', tags: ['残念賞', '抽選参加'] },
    });
    expect(collectLotteryTags(c, 'a')).toEqual(['抽選参加', 'A賞']);
    expect(collectLotteryTags(c, 'b')).toEqual(['抽選参加']);
    expect(collectLotteryTags(c, null)).toEqual(['抽選参加']);
    expect(collectLotteryTags(c, 'z')).toEqual(['抽選参加', '残念賞']);
    expect(collectLotteryTags(c, 'nope')).toEqual(['抽選参加']);
    // 片方だけ（後日抽選: 応募のとき = 参加のタグ / 確定のとき = 賞品のタグ）
    expect(collectLotteryTags(c, 'a', { entry: false })).toEqual(['A賞']);
    expect(collectLotteryTags(c, 'a', { prize: false })).toEqual(['抽選参加']);
  });
});

describe('使える日の開始', () => {
  it('1 以上の整数のときだけ持つ', () => {
    const c = makeConfig([{ id: 'a', valid_from_days: 1 }, { id: 'b', valid_from_days: 0 }, { id: 'c', valid_from_days: 1.5 }, { id: 'd', valid_from_days: 999 }]);
    expect(c.prizes[0].valid_from_days).toBe(1);
    expect('valid_from_days' in c.prizes[1]).toBe(false);
    expect('valid_from_days' in c.prizes[2]).toBe(false);
    expect(c.prizes[3].valid_from_days).toBe(VALID_FROM_DAYS_MAX);
    expect(prizeValidFromDays(c.prizes[0])).toBe(1);
    expect(prizeValidFromDays(c.prizes[1])).toBeNull();
  });

  it('当選した日（日本時間）の N 日後の 0 時から使える', () => {
    // 2026-09-10 23:30 JST に当選 → 翌日 = 9/11 0:00 JST = 9/10 15:00 UTC
    expect(computeValidFrom({ valid_from_days: 1 }, '2026-09-10T14:30:00Z')).toBe('2026-09-10T15:00:00.000Z');
    // 2026-09-11 0:10 JST に当選 → 3 日後 = 9/14 0:00 JST
    expect(computeValidFrom({ valid_from_days: 3 }, new Date('2026-09-10T15:10:00Z'))).toBe('2026-09-13T15:00:00.000Z');
    expect(computeValidFrom({}, '2026-09-10T14:30:00Z')).toBeNull();
    expect(computeValidFrom({ valid_from_days: 1 }, 'x')).toBeNull();
  });

  it('その時刻より前は「まだ使えない」', () => {
    const from = '2026-09-10T15:00:00.000Z';
    expect(isBeforeValidFrom(from, new Date('2026-09-10T14:59:59Z'))).toBe(true);
    expect(isBeforeValidFrom(from, new Date('2026-09-10T15:00:00Z'))).toBe(false);
    expect(isBeforeValidFrom(null, new Date())).toBe(false);
  });

  it('保存の検証: 使える日の開始が、有効期限（日数）より後になる設定は通さない', () => {
    expect(validateLotteryConfigForSave(makeConfig([{ id: 'a', valid_from_days: 3, expires_in_days: 30 }]))).toEqual([]);
    expect(validateLotteryConfigForSave(makeConfig([{ id: 'a', valid_from_days: 3, expires_in_days: 3 }]))).toEqual([]);
    const errors = validateLotteryConfigForSave(makeConfig([{ id: 'a', valid_from_days: 5, expires_in_days: 3 }]));
    expect(errors.some((e) => e.includes('使える日'))).toBe(true);
    // 有効期限が固定の日付のときは、当選した日で変わるので見ない
    expect(validateLotteryConfigForSave(makeConfig([{ id: 'a', valid_from_days: 5, expires_in_days: 3, expires_at: '2027-01-31' }]))).toEqual([]);
  });
});

describe('LINE のメッセージ', () => {
  const config = makeConfig([{ id: 'a', valid_from_days: 1 }, { id: 'b' }], {
    messages: { win_text: '当選：{賞品名}\nご利用開始：{利用開始日}\nコード：{引換コード}' },
  });
  const entry = { status: 'drawn' as const, is_win: true, is_consolation: false, redeem_code: 'ABC234', expires_at: null, qr_token: null, entered_at: '2026-09-10T03:00:00Z' };

  it('{利用開始日} を差し込む。使える日の開始が無い賞品では行ごと省く', () => {
    const withDate = buildLotteryResultText(config, entry, config.prizes[0], { storeName: '店', lineDisplayName: '太郎' });
    expect(withDate).toContain('ご利用開始：2026/09/11');
    const without = buildLotteryResultText(config, entry, config.prizes[1], { storeName: '店', lineDisplayName: '太郎' });
    expect(without).not.toContain('ご利用開始');
    expect(without).toContain('コード：ABC234');
  });

  it('当選カードに「ご利用開始」の行を出す（設定のある賞品だけ）', () => {
    const flex = JSON.stringify(buildLotteryWinFlex({ config, prize: config.prizes[0], entry, storeName: '店', qrImageUrl: null }));
    expect(flex).toContain('ご利用開始');
    expect(flex).toContain('2026/09/11');
    const plain = JSON.stringify(buildLotteryWinFlex({ config, prize: config.prizes[1], entry, storeName: '店', qrImageUrl: null }));
    expect(plain).not.toContain('ご利用開始');
  });
});
