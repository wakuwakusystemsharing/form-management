/**
 * プロダクトヘルススコア（マスター管理 → 「ヘルススコア」）の純粋ロジック（クライアント / サーバー共用。Vitest 対象）
 *
 * 「店舗がこのシステムをどれくらい元気に使っているか」を、いまあるデータだけから 0〜100 点にする。
 * - 予約の動き 40 点（直近 30 日に受け付けた予約の数 30 点 + その前の 30 日との比べ 10 点）
 * - 管理画面の利用 20 点（店舗が最後に管理画面を使った日）
 * - 使っている機能の数 25 点（1 つ 5 点・5 つまで）
 * - 初期設定 15 点（Google カレンダー / 公式 LINE / 公開中の予約フォーム 各 5 点）
 * 配点は固定。集計は保存せず、開いたときに計算する。件数だけを扱い、お客様の情報は扱わない
 */

export const HEALTH_WINDOW_DAYS = 30;
const DAY_MS = 24 * 60 * 60 * 1000;

export type HealthFeatureKey =
  | 'booking'
  | 'manual_booking'
  | 'survey'
  | 'lottery'
  | 'wall'
  | 'broadcast'
  | 'automation'
  | 'line_message'
  | 'rich_menu'
  | 'chat'
  | 'ticket'
  | 'visit_qr'
  | 'waitlist'
  | 'source'
  | 'reminder'
  | 'follow'
  | 'digest'
  | 'external';

export interface HealthFeatureDef {
  key: HealthFeatureKey;
  label: string;
  /** activity = 直近 30 日の動きで数える / setting = いま設定しているかで数える */
  kind: 'activity' | 'setting';
  /** 数の意味（画面と CSV に出す） */
  unit: string;
  /** 予約フォームそのもの。「使っている機能の数」には数えない（予約の動きで点を付けるため） */
  core?: boolean;
}

export const HEALTH_FEATURES: ReadonlyArray<HealthFeatureDef> = [
  { key: 'booking', label: '予約フォームからの予約', kind: 'activity', unit: '30 日の予約数', core: true },
  { key: 'manual_booking', label: '手動予約・カレンダーからの登録', kind: 'activity', unit: '30 日の登録数' },
  { key: 'reminder', label: 'リマインダー', kind: 'setting', unit: 'ON の種類の数' },
  { key: 'follow', label: 'フォローメッセージ', kind: 'setting', unit: 'ON なら 1' },
  { key: 'survey', label: 'アンケート', kind: 'activity', unit: '30 日の回答数' },
  { key: 'broadcast', label: '配信', kind: 'activity', unit: '30 日に作った配信の数' },
  { key: 'automation', label: '自動配信', kind: 'setting', unit: 'ON のルールの数' },
  { key: 'line_message', label: 'LINE メッセージ', kind: 'setting', unit: '有効なメッセージの数' },
  { key: 'rich_menu', label: 'リッチメニュー', kind: 'setting', unit: '公式 LINE に出しているメニューの数' },
  { key: 'chat', label: '1 対 1 トーク', kind: 'activity', unit: '30 日の返信数' },
  { key: 'ticket', label: '回数券', kind: 'activity', unit: '30 日に渡した・使った回数' },
  { key: 'visit_qr', label: '来店 QR', kind: 'activity', unit: '30 日の読み取り数' },
  { key: 'lottery', label: '抽選', kind: 'activity', unit: '30 日の参加数' },
  { key: 'wall', label: '寄せ書き', kind: 'activity', unit: '30 日の付箋の数' },
  { key: 'waitlist', label: '空き待ち', kind: 'activity', unit: '30 日の登録数' },
  { key: 'source', label: '流入経路の計測', kind: 'setting', unit: '有効な経路の数' },
  { key: 'digest', label: '今日の予約まとめ・月次レポート・予約のお知らせ', kind: 'setting', unit: 'ON なら 1' },
  { key: 'external', label: '外部予約メール連携', kind: 'activity', unit: '30 日に取り込んだ予約の数' },
];

const FEATURE_KEYS = new Set<string>(HEALTH_FEATURES.map((f) => f.key));

/** 配点（画面の「点数の付け方」にも出す） */
export const HEALTH_SCORE_MAX = { booking: 40, admin: 20, features: 25, setup: 15 } as const;

export type HealthLevel = 'good' | 'ok' | 'watch' | 'dormant';
export const HEALTH_LEVELS: ReadonlyArray<{ key: HealthLevel; label: string; min: number; description: string }> = [
  { key: 'good', label: '好調', min: 75, description: '75 点以上。よく使われています' },
  { key: 'ok', label: 'ふつう', min: 50, description: '50〜74 点。使われていますが、伸ばせる所があります' },
  { key: 'watch', label: '要フォロー', min: 25, description: '25〜49 点。使い方が少なくなっています。声をかけたい店舗です' },
  { key: 'dormant', label: '動きなし', min: 0, description: '24 点以下。ほとんど使われていません' },
];

export function healthLevelOf(score: number): HealthLevel {
  return (HEALTH_LEVELS.find((l) => score >= l.min) || HEALTH_LEVELS[HEALTH_LEVELS.length - 1]).key;
}
export const healthLevelLabel = (level: HealthLevel) => HEALTH_LEVELS.find((l) => l.key === level)?.label || '';

// ---------------------------------------------------------------------------
// 集計前のデータ（サーバーが読んで渡す）
// ---------------------------------------------------------------------------

export interface HealthRawStore {
  id: string;
  name: string;
  org_name?: string | null;
  created_at?: string | null;
  /** Google カレンダーを設定している */
  calendar: boolean;
  /** 公式 LINE のチャネルアクセストークンを設定している */
  line: boolean;
}

export interface HealthRaw {
  stores: HealthRawStore[];
  /** 直近 60 日に受け付けた予約（created_at）。manual = 店舗側手動予約フォーム・カレンダーからの登録 */
  reservations: Array<{ store_id: string; status?: string | null; created_at?: string | null; manual?: boolean }>;
  /** 直近 30 日の動き（1 行 = 1 件）。admin = 店舗が管理画面で行った操作 */
  events: Array<{ feature: HealthFeatureKey; store_id: string; at?: string | null; admin?: boolean }>;
  /** いまの設定（店舗ごとの数） */
  settings: Array<{ feature: HealthFeatureKey; store_id: string; count: number }>;
  /** 店舗管理者の最後のログイン */
  logins: Array<{ store_id: string; at?: string | null }>;
  /** 公開中の予約フォームがある店舗 */
  published_form_store_ids: string[];
}

export interface HealthStoreRow {
  store_id: string;
  store_name: string;
  org_name: string;
  created_at: string | null;
  /** 作ってから 30 日以内（まだ点数が低くて当たり前の店舗） */
  is_new: boolean;
  score: number;
  level: HealthLevel;
  parts: { booking: number; admin: number; features: number; setup: number };
  bookings_30: number;
  bookings_prev_30: number;
  /** 前の 30 日との比べ: up = 増えた・同じくらい / down = 減った / none = どちらも 0 */
  trend: 'up' | 'down' | 'none';
  last_admin_at: string | null;
  days_since_admin: number | null;
  setup: { calendar: boolean; line: boolean; published_form: boolean };
  features: Record<HealthFeatureKey, number>;
  /** 使っている機能の数（予約フォームそのものは数えない） */
  feature_count: number;
  /** 気になる点（フォローのきっかけ） */
  alerts: string[];
}

const toMs = (iso?: string | null): number | null => {
  if (!iso) return null;
  const t = new Date(iso).getTime();
  return Number.isFinite(t) ? t : null;
};

export function bookingVolumePoints(count: number): number {
  if (count >= 30) return 30;
  if (count >= 15) return 24;
  if (count >= 5) return 18;
  if (count >= 1) return 10;
  return 0;
}

export function bookingTrendPoints(current: number, previous: number): number {
  if (current <= 0) return 0;
  if (previous <= 0) return 10;
  const ratio = current / previous;
  if (ratio >= 0.9) return 10;
  if (ratio >= 0.6) return 5;
  return 0;
}

export function adminRecencyPoints(days: number | null): number {
  if (days === null) return 0;
  if (days <= 7) return 20;
  if (days <= 30) return 12;
  if (days <= 90) return 5;
  return 0;
}

export const featureBreadthPoints = (count: number) => Math.min(Math.max(count, 0), 5) * 5;

const emptyFeatures = (): Record<HealthFeatureKey, number> =>
  Object.fromEntries(HEALTH_FEATURES.map((f) => [f.key, 0])) as Record<HealthFeatureKey, number>;

/** 集計前のデータ → 店舗ごとの点数（点数の高い順） */
export function computeProductHealth(raw: HealthRaw, now: Date = new Date()): HealthStoreRow[] {
  const nowMs = now.getTime();
  const since30 = nowMs - HEALTH_WINDOW_DAYS * DAY_MS;
  const since60 = nowMs - HEALTH_WINDOW_DAYS * 2 * DAY_MS;

  const byStore = new Map<string, { features: Record<HealthFeatureKey, number>; cur: number; prev: number; lastAdmin: number | null }>();
  for (const s of raw.stores) byStore.set(s.id, { features: emptyFeatures(), cur: 0, prev: 0, lastAdmin: null });
  const touchAdmin = (storeId: string, ms: number | null) => {
    const st = byStore.get(storeId);
    if (!st || ms === null || ms > nowMs) return;
    if (st.lastAdmin === null || ms > st.lastAdmin) st.lastAdmin = ms;
  };

  for (const r of raw.reservations) {
    const st = byStore.get(r.store_id);
    const ms = toMs(r.created_at);
    if (!st || ms === null || ms > nowMs || ms < since60) continue;
    if (r.manual) touchAdmin(r.store_id, ms);
    if (r.status === 'cancelled') continue;
    if (ms >= since30) {
      st.cur += 1;
      st.features[r.manual ? 'manual_booking' : 'booking'] += 1;
    } else {
      st.prev += 1;
    }
  }
  for (const e of raw.events) {
    const st = byStore.get(e.store_id);
    const ms = toMs(e.at);
    if (!st || !FEATURE_KEYS.has(e.feature) || ms === null || ms > nowMs || ms < since30) continue;
    st.features[e.feature] += 1;
    if (e.admin) touchAdmin(e.store_id, ms);
  }
  for (const s of raw.settings) {
    const st = byStore.get(s.store_id);
    if (!st || !FEATURE_KEYS.has(s.feature) || !(s.count > 0)) continue;
    st.features[s.feature] += s.count;
  }
  for (const l of raw.logins) touchAdmin(l.store_id, toMs(l.at));
  const published = new Set(raw.published_form_store_ids);

  const rows = raw.stores.map((s): HealthStoreRow => {
    const st = byStore.get(s.id)!;
    const createdMs = toMs(s.created_at);
    const isNew = createdMs !== null && nowMs - createdMs < HEALTH_WINDOW_DAYS * DAY_MS;
    const daysSinceAdmin = st.lastAdmin === null ? null : Math.floor((nowMs - st.lastAdmin) / DAY_MS);
    const featureCount = HEALTH_FEATURES.filter((f) => !f.core && st.features[f.key] > 0).length;
    const setup = { calendar: !!s.calendar, line: !!s.line, published_form: published.has(s.id) };
    const parts = {
      booking: bookingVolumePoints(st.cur) + bookingTrendPoints(st.cur, st.prev),
      admin: adminRecencyPoints(daysSinceAdmin),
      features: featureBreadthPoints(featureCount),
      setup: (setup.calendar ? 5 : 0) + (setup.line ? 5 : 0) + (setup.published_form ? 5 : 0),
    };
    const score = parts.booking + parts.admin + parts.features + parts.setup;
    const trend: HealthStoreRow['trend'] = st.cur === 0 && st.prev === 0 ? 'none' : st.cur >= st.prev * 0.9 ? 'up' : 'down';

    const alerts: string[] = [];
    if (st.cur === 0 && st.prev > 0) alerts.push('この 30 日、予約が入っていません（その前は入っていました）');
    else if (st.cur === 0 && !isNew) alerts.push('60 日以上、予約が入っていません');
    else if (st.prev > 0 && st.cur < st.prev * 0.6) alerts.push('予約が前の 30 日より大きく減っています');
    if (!isNew && (daysSinceAdmin === null || daysSinceAdmin > 90)) alerts.push('管理画面が 90 日以上使われていません');
    if (!setup.published_form) alerts.push('公開中の予約フォームがありません');
    if (st.cur > 0 && featureCount === 0) alerts.push('予約フォーム以外の機能が使われていません');

    return {
      store_id: s.id,
      store_name: s.name,
      org_name: s.org_name || '',
      created_at: s.created_at || null,
      is_new: isNew,
      score,
      level: healthLevelOf(score),
      parts,
      bookings_30: st.cur,
      bookings_prev_30: st.prev,
      trend,
      last_admin_at: st.lastAdmin === null ? null : new Date(st.lastAdmin).toISOString(),
      days_since_admin: daysSinceAdmin,
      setup,
      features: st.features,
      feature_count: featureCount,
      alerts,
    };
  });
  return rows.sort((a, b) => b.score - a.score || b.bookings_30 - a.bookings_30 || a.store_name.localeCompare(b.store_name, 'ja'));
}

// ---------------------------------------------------------------------------
// まとめ
// ---------------------------------------------------------------------------

/** 名前からテスト用の店舗らしいものを見分ける（集計から外すチェック用） */
export const isTestStoreName = (name: string) => /テスト|ﾃｽﾄ|test|デモ|demo|サンプル|sample/i.test(name || '');

export interface HealthSummary {
  stores: number;
  average: number | null;
  levels: Record<HealthLevel, number>;
}

export function summarizeHealth(rows: ReadonlyArray<HealthStoreRow>): HealthSummary {
  const levels: Record<HealthLevel, number> = { good: 0, ok: 0, watch: 0, dormant: 0 };
  for (const r of rows) levels[r.level] += 1;
  return {
    stores: rows.length,
    average: rows.length ? Math.round(rows.reduce((sum, r) => sum + r.score, 0) / rows.length) : null,
    levels,
  };
}

export interface HealthFeatureRow extends HealthFeatureDef {
  /** 使っている店舗の数 */
  stores_using: number;
  /** 使っている店舗の割合（%）。店舗が 0 なら null */
  rate: number | null;
  /** 数の合計 */
  total: number;
}

/** 機能ごとの利用状況（使っている店舗の多い順） */
export function summarizeHealthFeatures(rows: ReadonlyArray<HealthStoreRow>): HealthFeatureRow[] {
  return HEALTH_FEATURES.map((f) => {
    const using = rows.filter((r) => r.features[f.key] > 0);
    return {
      ...f,
      stores_using: using.length,
      rate: rows.length ? Math.round((using.length / rows.length) * 100) : null,
      total: using.reduce((sum, r) => sum + r.features[f.key], 0),
    };
  }).sort((a, b) => b.stores_using - a.stores_using || b.total - a.total);
}

// ---------------------------------------------------------------------------
// CSV（UTF-8 BOM つき）
// ---------------------------------------------------------------------------

function csvCell(value: string | number | null): string {
  let s = value === null ? '' : String(value);
  // 表計算ソフトで式として動かないようにする
  if (/^[=+\-@]/.test(s) && typeof value === 'string') s = `'${s}`;
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}
const toCsv = (lines: Array<Array<string | number | null>>) => `﻿${lines.map((l) => l.map(csvCell).join(',')).join('\r\n')}\r\n`;

const jstDate = (iso: string | null) =>
  iso ? new Date(new Date(iso).getTime() + 9 * 60 * 60 * 1000).toISOString().slice(0, 10) : '';

export function healthStoresCsv(rows: ReadonlyArray<HealthStoreRow>): string {
  const header = [
    '店舗ID', '店舗名', 'テナント', '作成日', '点数', '状態',
    '予約の動き(40)', '管理画面の利用(20)', '使っている機能の数(25)', '初期設定(15)',
    '直近30日の予約', 'その前の30日の予約', '管理画面を最後に使った日', '使っている機能の数',
    'Googleカレンダー', '公式LINE', '公開中の予約フォーム',
    ...HEALTH_FEATURES.map((f) => f.label),
    '気になる点',
  ];
  const mark = (v: boolean) => (v ? '○' : '');
  return toCsv([
    header,
    ...rows.map((r) => [
      r.store_id, r.store_name, r.org_name, jstDate(r.created_at), r.score, healthLevelLabel(r.level),
      r.parts.booking, r.parts.admin, r.parts.features, r.parts.setup,
      r.bookings_30, r.bookings_prev_30, jstDate(r.last_admin_at), r.feature_count,
      mark(r.setup.calendar), mark(r.setup.line), mark(r.setup.published_form),
      ...HEALTH_FEATURES.map((f) => r.features[f.key]),
      r.alerts.join(' / '),
    ]),
  ]);
}

export function healthFeaturesCsv(rows: ReadonlyArray<HealthStoreRow>): string {
  return toCsv([
    ['機能', '数え方', '使っている店舗', '全店舗', '使っている割合(%)', '数の合計', '数の意味'],
    ...summarizeHealthFeatures(rows).map((f) => [
      f.label, f.kind === 'activity' ? '直近30日の動き' : 'いまの設定', f.stores_using, rows.length, f.rate, f.total, f.unit,
    ]),
  ]);
}
