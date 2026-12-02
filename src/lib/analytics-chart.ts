/**
 * 分析のグラフと一覧で使う計算（純粋ロジック）
 */

/** 縦軸の上限。半分も切りのよい数になる値にする（0・小さい数は 4） */
export function niceAxisMax(value: number): number {
  if (!Number.isFinite(value) || value <= 4) return 4;
  if (value <= 10) return value <= 6 ? 6 : value <= 8 ? 8 : 10;
  const pow = Math.pow(10, Math.floor(Math.log10(value)));
  for (const m of [1, 2, 4, 5, 6, 8, 10]) {
    if (m * pow >= value) return m * pow;
  }
  return 10 * pow;
}

/** 縦軸の目盛り（0・半分・上限） */
export function axisTicks(max: number): number[] {
  return [0, max / 2, max];
}

/** 横軸のラベルを何個おきに出すか（幅に入るだけ） */
export function labelStep(count: number, width: number, labelWidth: number): number {
  if (count <= 0 || width <= 0 || labelWidth <= 0) return 1;
  const fit = Math.max(1, Math.floor(width / labelWidth));
  return Math.max(1, Math.ceil(count / fit));
}

export interface ShareRow {
  label: string;
  count: number;
  /** 全体に対する割合（%。四捨五入） */
  percent: number;
}

/**
 * 「名前 → 件数」を、割合つきの行にする。
 * order を渡したらその順（order に無い項目は、後ろに多い順）。渡さなければ多い順
 */
export function shareRows(counts: Record<string, number>, order?: string[]): ShareRow[] {
  const entries = Object.entries(counts).filter(([, n]) => Number.isFinite(n));
  const total = entries.reduce((sum, [, n]) => sum + n, 0);
  const byCount = (a: [string, number], b: [string, number]) => b[1] - a[1];
  let sorted: Array<[string, number]>;
  if (order) {
    const known = order.flatMap((key) => entries.filter(([k]) => k === key));
    const rest = entries.filter(([k]) => !order.includes(k)).sort(byCount);
    sorted = [...known, ...rest];
  } else {
    sorted = [...entries].sort(byCount);
  }
  return sorted.map(([label, count]) => ({ label, count, percent: total > 0 ? Math.round((count / total) * 100) : 0 }));
}

/** いちばん件数の多い行（同じ数なら先の行）。1 件も無ければ null */
export function peakRow<T extends { count: number }>(rows: T[]): { row: T; percent: number } | null {
  let best: T | null = null;
  let total = 0;
  for (const row of rows) {
    total += row.count;
    if (row.count > 0 && (best === null || row.count > best.count)) best = row;
  }
  return best ? { row: best, percent: Math.round((best.count / total) * 100) } : null;
}

export interface TopRow<T> {
  row: T;
  value: number;
  /** 全体（上位に入らない行も含む）に対する割合（%） */
  percent: number;
}

/** 指定した数字の多い順に、上位 limit 件（0 以下の行は出さない） */
export function topRows<T>(rows: T[], getValue: (row: T) => number, limit: number): TopRow<T>[] {
  const total = rows.reduce((sum, r) => sum + Math.max(0, getValue(r)), 0);
  return rows
    .map((row) => ({ row, value: getValue(row) }))
    .filter((r) => r.value > 0)
    .sort((a, b) => b.value - a.value)
    .slice(0, limit)
    .map((r) => ({ ...r, percent: total > 0 ? Math.round((r.value / total) * 100) : 0 }));
}

// ---------------------------------------------------------------- 時間の並び（抜けている所を 0 で埋める）
// 集計は「予約のあった月・日・時刻」だけを返す。そのまま並べると、間の空いた所が詰まって見えるので、0 で埋める。

const MONTH_RE = /^(\d{4})-(\d{2})$/;
const DAY_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

/** 最初の月 〜 最後の月を、抜けなく並べる（多すぎるときは最後の maxMonths か月） */
export function fillMonthSeries(rows: Array<{ month: string; value: number }>, maxMonths = 36): Array<{ month: string; value: number }> {
  const valid = rows.filter((r) => MONTH_RE.test(r.month)).sort((a, b) => (a.month < b.month ? -1 : a.month > b.month ? 1 : 0));
  if (valid.length === 0) return [];
  const map = new Map(valid.map((r) => [r.month, r.value]));
  const index = (m: string) => Number(m.slice(0, 4)) * 12 + Number(m.slice(5, 7)) - 1;
  const last = index(valid[valid.length - 1].month);
  const first = Math.max(index(valid[0].month), last - maxMonths + 1);
  const out: Array<{ month: string; value: number }> = [];
  for (let i = first; i <= last; i++) {
    const month = `${Math.floor(i / 12)}-${String((i % 12) + 1).padStart(2, '0')}`;
    out.push({ month, value: map.get(month) ?? 0 });
  }
  return out;
}

/** 予約のある最後の日までの days 日間を、抜けなく並べる（最初の日より前は出さない） */
export function fillDaySeries(rows: Array<{ date: string; value: number }>, days = 31): Array<{ date: string; value: number }> {
  const valid = rows.filter((r) => DAY_RE.test(r.date)).sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  if (valid.length === 0) return [];
  const map = new Map(valid.map((r) => [r.date, r.value]));
  const toUtc = (d: string) => Date.UTC(Number(d.slice(0, 4)), Number(d.slice(5, 7)) - 1, Number(d.slice(8, 10)));
  const fromUtc = (t: number) => new Date(t).toISOString().slice(0, 10);
  const DAY = 86400000;
  const last = toUtc(valid[valid.length - 1].date);
  const first = Math.max(toUtc(valid[0].date), last - (days - 1) * DAY);
  const out: Array<{ date: string; value: number }> = [];
  for (let t = first; t <= last; t += DAY) {
    const date = fromUtc(t);
    out.push({ date, value: map.get(date) ?? 0 });
  }
  return out;
}

/** いちばん早い時刻 〜 いちばん遅い時刻を、1 時間ごとに抜けなく並べる（time は "14:00" の形） */
export function fillHourSeries(rows: Array<{ time: string; count: number }>): Array<{ hour: number; count: number }> {
  const map = new Map<number, number>();
  for (const r of rows) {
    const hour = Number(String(r.time).slice(0, 2));
    if (!Number.isInteger(hour) || hour < 0 || hour > 23) continue;
    map.set(hour, (map.get(hour) ?? 0) + r.count);
  }
  if (map.size === 0) return [];
  const hours = [...map.keys()];
  const out: Array<{ hour: number; count: number }> = [];
  for (let h = Math.min(...hours); h <= Math.max(...hours); h++) out.push({ hour: h, count: map.get(h) ?? 0 });
  return out;
}
