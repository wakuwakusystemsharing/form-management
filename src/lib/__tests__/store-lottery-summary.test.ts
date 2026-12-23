import { describe, expect, it } from 'vitest';
import {
  countStoresByLotteryFilter,
  lotteryIconTitle,
  matchesLotteryFilter,
  summarizeLotteryForms,
} from '../store-lottery-summary';

const rows = [
  { store_id: 'a', status: 'active' },
  { store_id: 'a', status: 'inactive' },
  { store_id: 'b', status: 'paused' },
  { store_id: '', status: 'active' },
];

describe('summarizeLotteryForms', () => {
  it('店舗ごとに 全部の数 と 公開中の数 を数える', () => {
    expect(summarizeLotteryForms(rows)).toEqual({ a: { total: 2, active: 1 }, b: { total: 1, active: 0 } });
  });
  it('対象の店舗を渡すと、その店舗のぶんだけ', () => {
    expect(summarizeLotteryForms(rows, ['b', 'c'])).toEqual({ b: { total: 1, active: 0 } });
  });
});

describe('matchesLotteryFilter / countStoresByLotteryFilter', () => {
  const summary = summarizeLotteryForms(rows);
  it('すべて / 抽選あり / 抽選なし', () => {
    expect(matchesLotteryFilter(summary, 'a', 'all')).toBe(true);
    expect(matchesLotteryFilter(summary, 'a', 'with')).toBe(true);
    expect(matchesLotteryFilter(summary, 'a', 'without')).toBe(false);
    // 公開していなくても、作ってあれば「抽選あり」
    expect(matchesLotteryFilter(summary, 'b', 'with')).toBe(true);
    expect(matchesLotteryFilter(summary, 'c', 'with')).toBe(false);
    expect(matchesLotteryFilter(summary, 'c', 'without')).toBe(true);
  });
  it('件数を数える', () => {
    expect(countStoresByLotteryFilter(summary, ['a', 'b', 'c', 'd'])).toEqual({ all: 4, with: 2, without: 2 });
  });
});

describe('lotteryIconTitle', () => {
  it('件数と公開中の数を出す', () => {
    expect(lotteryIconTitle({ total: 2, active: 1 })).toBe('抽選フォーム 2 件（公開中 1 件）');
    expect(lotteryIconTitle({ total: 1, active: 0 })).toBe('抽選フォーム 1 件（公開中なし）');
  });
});
