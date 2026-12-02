import { describe, it, expect } from 'vitest';
import { axisTicks, labelStep, niceAxisMax, peakRow, shareRows, topRows } from '../analytics-chart';

describe('niceAxisMax / axisTicks', () => {
  it('小さい数は 4 を上限にする（0 でも目盛りが出る）', () => {
    expect(niceAxisMax(0)).toBe(4);
    expect(niceAxisMax(3)).toBe(4);
    expect(niceAxisMax(4)).toBe(4);
  });
  it('1 けたは偶数の上限（半分も整数になる）', () => {
    expect(niceAxisMax(5)).toBe(6);
    expect(niceAxisMax(7)).toBe(8);
    expect(niceAxisMax(9)).toBe(10);
  });
  it('2 けた以上は 1 / 2 / 4 / 5 / 6 / 8 / 10 × 10 の何乗', () => {
    expect(niceAxisMax(11)).toBe(20);
    expect(niceAxisMax(47)).toBe(50);
    expect(niceAxisMax(62)).toBe(80);
    expect(niceAxisMax(100)).toBe(100);
    expect(niceAxisMax(101)).toBe(200);
    expect(niceAxisMax(412300)).toBe(500000);
  });
  it('負の数・数でない値は 4', () => {
    expect(niceAxisMax(-3)).toBe(4);
    expect(niceAxisMax(Number.NaN)).toBe(4);
  });
  it('目盛りは 0・半分・上限の 3 つ', () => {
    expect(axisTicks(50)).toEqual([0, 25, 50]);
    expect(axisTicks(6)).toEqual([0, 3, 6]);
  });
});

describe('labelStep', () => {
  it('幅に入るだけ出す（入りきるなら毎回）', () => {
    expect(labelStep(12, 600, 36)).toBe(1);
    expect(labelStep(31, 600, 36)).toBe(2);
    expect(labelStep(31, 300, 36)).toBe(4);
  });
  it('幅が分からない・0 件のときは 1', () => {
    expect(labelStep(0, 600, 36)).toBe(1);
    expect(labelStep(12, 0, 36)).toBe(1);
  });
});

describe('shareRows', () => {
  it('多い順に並べ、割合を付ける', () => {
    expect(shareRows({ 男性: 1, 女性: 3 })).toEqual([
      { label: '女性', count: 3, percent: 75 },
      { label: '男性', count: 1, percent: 25 },
    ]);
  });
  it('順番を指定したら、その順（無い項目は後ろに多い順）', () => {
    expect(shareRows({ cancelled: 1, pending: 2, confirmed: 5, other: 2 }, ['confirmed', 'completed', 'pending', 'cancelled']).map((r) => r.label)).toEqual([
      'confirmed',
      'pending',
      'cancelled',
      'other',
    ]);
  });
  it('空・合計 0 のとき', () => {
    expect(shareRows({})).toEqual([]);
    expect(shareRows({ a: 0 })).toEqual([{ label: 'a', count: 0, percent: 0 }]);
  });
});

describe('peakRow', () => {
  it('いちばん多い行と、全体に対する割合を返す（同じ数なら先の行）', () => {
    expect(peakRow([{ time: '10:00', count: 2 }, { time: '14:00', count: 5 }, { time: '15:00', count: 5 }, { time: '16:00', count: 8 - 0 }].slice(0, 3))).toEqual({
      row: { time: '14:00', count: 5 },
      percent: 42,
    });
  });
  it('予約が無ければ null', () => {
    expect(peakRow([])).toBeNull();
    expect(peakRow([{ time: '10:00', count: 0 }])).toBeNull();
  });
});

describe('topRows', () => {
  const rows = [
    { name: 'a', count: 5, revenue: 100 },
    { name: 'b', count: 9, revenue: 50 },
    { name: 'c', count: 0, revenue: 0 },
    { name: 'd', count: 1, revenue: 900 },
  ];
  it('指定した数字の多い順に上位を返し、割合は全体に対して出す。0 の行は出さない', () => {
    expect(topRows(rows, (r) => r.count, 2).map((r) => [r.row.name, r.value, r.percent])).toEqual([
      ['b', 9, 60],
      ['a', 5, 33],
    ]);
    expect(topRows(rows, (r) => r.revenue, 10).map((r) => r.row.name)).toEqual(['d', 'a', 'b']);
  });
  it('元の配列を並べ替えない', () => {
    topRows(rows, (r) => r.revenue, 10);
    expect(rows.map((r) => r.name)).toEqual(['a', 'b', 'c', 'd']);
  });
});

describe('時間の並び（抜けを 0 で埋める）', () => {
  it('月: 最初 〜 最後の月を抜けなく並べる（年をまたぐ）', async () => {
    const { fillMonthSeries } = await import('../analytics-chart');
    expect(fillMonthSeries([{ month: '2026-02', value: 3 }, { month: '2025-11', value: 1 }])).toEqual([
      { month: '2025-11', value: 1 },
      { month: '2025-12', value: 0 },
      { month: '2026-01', value: 0 },
      { month: '2026-02', value: 3 },
    ]);
    expect(fillMonthSeries([])).toEqual([]);
    expect(fillMonthSeries([{ month: 'x', value: 1 }])).toEqual([]);
  });
  it('月: 多すぎるときは最後の maxMonths か月', async () => {
    const { fillMonthSeries } = await import('../analytics-chart');
    const out = fillMonthSeries([{ month: '2020-01', value: 1 }, { month: '2026-12', value: 2 }], 12);
    expect(out).toHaveLength(12);
    expect(out[0].month).toBe('2026-01');
    expect(out[11]).toEqual({ month: '2026-12', value: 2 });
  });
  it('日: 予約のある最後の日までの 31 日間（最初の日より前は出さない。月をまたぐ）', async () => {
    const { fillDaySeries } = await import('../analytics-chart');
    expect(fillDaySeries([{ date: '2026-12-02', value: 2 }, { date: '2026-11-29', value: 1 }])).toEqual([
      { date: '2026-11-29', value: 1 },
      { date: '2026-11-30', value: 0 },
      { date: '2026-12-01', value: 0 },
      { date: '2026-12-02', value: 2 },
    ]);
    const long = fillDaySeries([{ date: '2026-01-01', value: 1 }, { date: '2026-12-31', value: 4 }]);
    expect(long).toHaveLength(31);
    expect(long[0].date).toBe('2026-12-01');
    expect(long[30]).toEqual({ date: '2026-12-31', value: 4 });
  });
  it('時刻: 早い時刻 〜 遅い時刻を 1 時間ごとに並べる。形のおかしい時刻は捨てる', async () => {
    const { fillHourSeries } = await import('../analytics-chart');
    expect(fillHourSeries([{ time: '13:00', count: 2 }, { time: '10:00', count: 1 }, { time: 'ab', count: 9 }])).toEqual([
      { hour: 10, count: 1 },
      { hour: 11, count: 0 },
      { hour: 12, count: 0 },
      { hour: 13, count: 2 },
    ]);
    expect(fillHourSeries([])).toEqual([]);
  });
});
