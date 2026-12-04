/**
 * 抽選フォームの「在庫リセット」
 * - 賞品の残りを、設定した在庫の数に戻す（抽選の履歴は消さない）
 * - リセットした時点までの当選数（stock_reset_base）を賞品に持たせ、その後の当選だけを在庫から引く
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { LotteryForm } from '@/types/lottery';

const repo = vi.hoisted(() => ({
  countPrizeEntries: vi.fn(),
  findLatestUserEntry: vi.fn(),
  insertLotteryEntryChecked: vi.fn(),
  redeemCodeExists: vi.fn(),
  updateLotteryEntry: vi.fn(),
  updateLotteryForm: vi.fn(),
  listUserEntries: vi.fn(),
  getLotteryForm: vi.fn(),
}));
const access = vi.hoisted(() => ({ authorizeStoreAccess: vi.fn() }));
vi.mock('@/lib/lottery-repository', () => repo);
vi.mock('@/lib/customer-utils', () => ({ findCustomerByLineOrPhone: vi.fn(async () => null), createCustomer: vi.fn(async () => null) }));
vi.mock('@/lib/line-push', () => ({ pushLineMessages: vi.fn() }));
vi.mock('@/lib/store-access', () => access);
vi.mock('@/lib/auth-helper', () => ({ getCurrentUserId: vi.fn(async () => 'u1') }));

import { applyStockResetBases, computePrizeStockStatus, prizeResetBase, prizeStockCap, resetPrizeStockInConfig } from '@/lib/lottery-engine';
import { normalizeLotteryForm, normalizeLotteryPrize } from '@/lib/lottery-normalizer';
import { executeLotteryDraw, getPrizeStockStatus, resetLotteryPrizeStock, type LotteryStoreInfo } from '@/lib/lottery-service';
import { POST } from '@/app/api/lotteries/[id]/stock-reset/route';

function makeForm(config: Record<string, unknown> = {}): LotteryForm {
  return normalizeLotteryForm({
    id: 'form1',
    store_id: 'st1',
    status: 'active',
    config: {
      basic_info: { title: 'くじ', liff_id: 'liff', theme_color: '#123456' },
      prizes: [
        { id: 'a', name: 'A賞', probability: 100, stock: 3 },
        { id: 'b', name: 'B賞', probability: 0, stock: null },
      ],
      consolation_prize: { id: 'c', name: '残念賞', probability: 0, stock: 5 },
      entry_rules: { limit: 'daily', require_friend: false, when_sold_out: 'lose', pre_questions: [] },
      ...config,
    },
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  repo.updateLotteryForm.mockImplementation(async (_id: string, patch: { config: LotteryForm['config'] }) => ({ ...makeForm(), config: patch.config }));
  access.authorizeStoreAccess.mockResolvedValue({ response: null });
});

describe('純粋ロジック', () => {
  it('リセットの基準: 1 以上の整数のときだけ使う', () => {
    expect(prizeResetBase({ stock_reset_base: 4 })).toBe(4);
    expect(prizeResetBase({ stock_reset_base: 0 })).toBe(0);
    expect(prizeResetBase({ stock_reset_base: -2 })).toBe(0);
    expect(prizeResetBase({ stock_reset_base: 1.5 })).toBe(0);
    expect(prizeResetBase({})).toBe(0);
    expect(prizeResetBase(null)).toBe(0);
  });

  it('リセットのあとの当選だけを在庫から引く', () => {
    const prizes = [{ id: 'a', stock_reset_base: 3 }, { id: 'b' }, undefined];
    expect(applyStockResetBases({ a: 5, b: 2 }, prizes)).toEqual({ a: 2, b: 2 });
    // リセット前の当選が取り消されて合計が基準を下回っても、マイナスにはしない
    expect(applyStockResetBases({ a: 2 }, prizes)).toEqual({ a: 0 });
    expect(applyStockResetBases({}, prizes)).toEqual({ a: 0 });
  });

  it('DB の在庫チェックに渡す上限 = 在庫 + リセットの基準（無制限は null）', () => {
    expect(prizeStockCap({ stock: 3, stock_reset_base: 3 })).toBe(6);
    expect(prizeStockCap({ stock: 3 })).toBe(3);
    expect(prizeStockCap({ stock: null, stock_reset_base: 3 })).toBeNull();
    expect(prizeStockCap(null)).toBeNull();
  });

  it('設定に基準を入れる（賞品・残念賞）。元の設定は変えない。無い賞品は null', () => {
    const config = makeForm().config;
    const next = resetPrizeStockInConfig(config, 'a', 3);
    expect(next?.prizes[0].stock_reset_base).toBe(3);
    expect(next?.prizes[1].stock_reset_base).toBeUndefined();
    expect(config.prizes[0].stock_reset_base).toBeUndefined();
    expect(resetPrizeStockInConfig(config, 'c', 2)?.consolation_prize?.stock_reset_base).toBe(2);
    // 当選 0 件でリセット = 基準を持たない（前の基準があれば消す）
    const again = resetPrizeStockInConfig(next!, 'a', 0);
    expect(again && 'stock_reset_base' in again.prizes[0]).toBe(false);
    expect(resetPrizeStockInConfig(config, 'zzz', 1)).toBeNull();
  });

  it('リセットすると残りが在庫の数に戻る', () => {
    const prizes = [{ id: 'a', stock: 3, stock_reset_base: 3 }];
    expect(computePrizeStockStatus(prizes, applyStockResetBases({ a: 3 }, prizes))).toEqual([{ id: 'a', stock: 3, issued: 0, remaining: 3 }]);
    expect(computePrizeStockStatus(prizes, applyStockResetBases({ a: 4 }, prizes))).toEqual([{ id: 'a', stock: 3, issued: 1, remaining: 2 }]);
  });

  it('正規化: 基準を保つ。おかしい値は捨てる', () => {
    expect(normalizeLotteryPrize({ id: 'a', name: 'A', probability: 1, stock: 3, stock_reset_base: 4 }, 0).stock_reset_base).toBe(4);
    expect('stock_reset_base' in normalizeLotteryPrize({ id: 'a', name: 'A', probability: 1, stock: 3, stock_reset_base: -1 }, 0)).toBe(false);
    expect('stock_reset_base' in normalizeLotteryPrize({ id: 'a', name: 'A', probability: 1, stock: 3 }, 0)).toBe(false);
  });
});

describe('resetLotteryPrizeStock', () => {
  it('いまの当選数を基準として保存し、新しい在庫状況を返す（ほかの設定は変えない）', async () => {
    repo.countPrizeEntries.mockResolvedValue({ a: 3, c: 1 });
    const form = makeForm();
    const result = await resetLotteryPrizeStock(form, 'a', 'u1');
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.stock_reset_base).toBe(3);
    const [id, patch] = repo.updateLotteryForm.mock.calls[0];
    expect(id).toBe('form1');
    expect(Object.keys(patch).sort()).toEqual(['config', 'updated_by']);
    expect(patch.config.prizes[0]).toMatchObject({ id: 'a', stock: 3, stock_reset_base: 3 });
    expect(patch.config.basic_info).toEqual(form.config.basic_info);
    expect(result.prizes).toEqual([
      { id: 'a', stock: 3, issued: 0, remaining: 3 },
      { id: 'b', stock: null, issued: 0, remaining: null },
      { id: 'c', stock: 5, issued: 1, remaining: 4 },
    ]);
  });

  it('無い賞品は 404、後日抽選は 400（保存しない）', async () => {
    repo.countPrizeEntries.mockResolvedValue({});
    expect(await resetLotteryPrizeStock(makeForm(), 'zzz')).toMatchObject({ ok: false, status: 404 });
    const deferred = makeForm({ lottery_type: 'deferred', basic_info: { title: 'くじ', liff_id: 'liff', theme_color: '#123456', period: { end_at: '2099-01-01T00:00:00Z' } } });
    expect(await resetLotteryPrizeStock(deferred, 'a')).toMatchObject({ ok: false, status: 400 });
    expect(repo.updateLotteryForm).not.toHaveBeenCalled();
  });
});

describe('リセットのあとの抽選', () => {
  const store: LotteryStoreInfo = { id: 'st1', name: 'テスト店', line_channel_id: null, line_channel_access_token: null };
  const draw = (form: LotteryForm) =>
    executeLotteryDraw({ form, store, user: { userId: 'U1', displayName: '太郎' }, answers: {}, lineFriendFlag: null, rng: () => 0.01, now: new Date('2026-12-04T03:00:00Z') } as never);

  beforeEach(() => {
    repo.findLatestUserEntry.mockResolvedValue(null);
    repo.listUserEntries.mockResolvedValue([]);
    repo.redeemCodeExists.mockResolvedValue(false);
    repo.insertLotteryEntryChecked.mockImplementation(async (params: { entry: Record<string, unknown> }) => ({ ok: true, entry: { ...params.entry, id: 'e1' } }));
  });

  it('リセット前: 在庫 3 で 3 件当選済みなら、もう当たらない', async () => {
    repo.countPrizeEntries.mockResolvedValue({ a: 3 });
    await draw(makeForm());
    const params = repo.insertLotteryEntryChecked.mock.calls[0][0];
    expect(params.prize_id).toBe('c'); // 残念賞
  });

  it('リセット後: また当たる。DB に渡す上限は 在庫 + 基準（当選数の合計と比べるため）', async () => {
    repo.countPrizeEntries.mockResolvedValue({ a: 3 });
    const base = makeForm();
    const form = { ...base, config: resetPrizeStockInConfig(base.config, 'a', 3)! };
    await draw(form);
    const params = repo.insertLotteryEntryChecked.mock.calls[0][0];
    expect(params.prize_id).toBe('a');
    expect(params.prize_stock).toBe(6);
    // リセット後に 3 件当たったら、また在庫切れ
    repo.countPrizeEntries.mockResolvedValue({ a: 6 });
    expect(await getPrizeStockStatus(form)).toContainEqual({ id: 'a', stock: 3, issued: 3, remaining: 0 });
  });
});

describe('POST /api/lotteries/{id}/stock-reset', () => {
  const call = (body: unknown) =>
    POST(new Request('https://app.example/api/lotteries/form1/stock-reset', { method: 'POST', body: JSON.stringify(body) }), { params: Promise.resolve({ id: 'form1' }) });

  it('店舗へのアクセスを確かめてからリセットする', async () => {
    repo.getLotteryForm.mockResolvedValue(makeForm());
    repo.countPrizeEntries.mockResolvedValue({ a: 2 });
    const res = await call({ prize_id: 'a' });
    expect(res.status).toBe(200);
    expect(access.authorizeStoreAccess).toHaveBeenCalledWith(expect.anything(), 'st1');
    expect(await res.json()).toMatchObject({ stock_reset_base: 2 });
  });

  it('アクセスできない人は、その応答（401 / 403）で止まり、保存しない', async () => {
    repo.getLotteryForm.mockResolvedValue(makeForm());
    access.authorizeStoreAccess.mockResolvedValue({ response: new Response('{}', { status: 403 }) });
    expect((await call({ prize_id: 'a' })).status).toBe(403);
    expect(repo.updateLotteryForm).not.toHaveBeenCalled();
  });

  it('フォームが無ければ 404、賞品の指定が無ければ 400', async () => {
    repo.getLotteryForm.mockResolvedValue(null);
    expect((await call({ prize_id: 'a' })).status).toBe(404);
    repo.getLotteryForm.mockResolvedValue(makeForm());
    expect((await call({})).status).toBe(400);
  });
});
