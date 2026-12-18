/**
 * プロダクトヘルススコア: 点数の計算・機能ごとのまとめ・CSV・API の認可
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { NextRequest } from 'next/server';
import {
  HEALTH_FEATURES,
  HEALTH_SCORE_MAX,
  adminRecencyPoints,
  bookingTrendPoints,
  bookingVolumePoints,
  computeProductHealth,
  featureBreadthPoints,
  healthFeaturesCsv,
  healthLevelOf,
  healthStoresCsv,
  isTestStoreName,
  summarizeHealth,
  summarizeHealthFeatures,
  type HealthRaw,
} from '@/lib/product-health';

const NOW = new Date('2026-12-18T03:00:00.000Z');
const daysAgo = (n: number) => new Date(NOW.getTime() - n * 24 * 60 * 60 * 1000).toISOString();
const times = <T,>(n: number, make: (i: number) => T): T[] => Array.from({ length: n }, (_, i) => make(i));

const emptyRaw = (): HealthRaw => ({ stores: [], reservations: [], events: [], settings: [], logins: [], published_form_store_ids: [] });

describe('点数の部品', () => {
  it('予約の数・前の 30 日との比べ・管理画面を使った日・機能の数', () => {
    expect([0, 1, 4, 5, 14, 15, 29, 30, 500].map(bookingVolumePoints)).toEqual([0, 10, 10, 18, 18, 24, 24, 30, 30]);
    expect(bookingTrendPoints(0, 10)).toBe(0);
    expect(bookingTrendPoints(3, 0)).toBe(10);
    expect(bookingTrendPoints(9, 10)).toBe(10);
    expect(bookingTrendPoints(6, 10)).toBe(5);
    expect(bookingTrendPoints(5, 10)).toBe(0);
    expect([null, 0, 7, 8, 30, 31, 90, 91].map(adminRecencyPoints)).toEqual([0, 20, 20, 12, 12, 5, 5, 0]);
    expect([0, 1, 5, 9].map(featureBreadthPoints)).toEqual([0, 5, 25, 25]);
    expect([100, 75, 74, 50, 49, 25, 24, 0].map(healthLevelOf)).toEqual(['good', 'good', 'ok', 'ok', 'watch', 'watch', 'dormant', 'dormant']);
  });

  it('満点は 100 点', () => {
    expect(HEALTH_SCORE_MAX.booking + HEALTH_SCORE_MAX.admin + HEALTH_SCORE_MAX.features + HEALTH_SCORE_MAX.setup).toBe(100);
    expect(bookingVolumePoints(999) + bookingTrendPoints(999, 1)).toBe(HEALTH_SCORE_MAX.booking);
    expect(adminRecencyPoints(0)).toBe(HEALTH_SCORE_MAX.admin);
    expect(featureBreadthPoints(99)).toBe(HEALTH_SCORE_MAX.features);
  });
});

describe('computeProductHealth', () => {
  const raw: HealthRaw = {
    stores: [
      { id: 'good01', name: 'よく使う店', org_name: 'A社', created_at: daysAgo(400), calendar: true, line: true },
      { id: 'drop01', name: '減ってきた店', created_at: daysAgo(400), calendar: true, line: true },
      { id: 'dead01', name: '動きのない店', created_at: daysAgo(400), calendar: false, line: false },
      { id: 'new001', name: '新しい店', created_at: daysAgo(3), calendar: true, line: false },
    ],
    reservations: [
      ...times(30, (i) => ({ store_id: 'good01', status: 'confirmed', created_at: daysAgo(1 + (i % 25)) })),
      ...times(28, (i) => ({ store_id: 'good01', status: 'confirmed', created_at: daysAgo(31 + (i % 25)) })),
      { store_id: 'good01', status: 'cancelled', created_at: daysAgo(2) },
      { store_id: 'good01', status: 'confirmed', created_at: daysAgo(2), manual: true },
      ...times(2, () => ({ store_id: 'drop01', status: 'confirmed', created_at: daysAgo(5) })),
      ...times(10, () => ({ store_id: 'drop01', status: 'confirmed', created_at: daysAgo(40) })),
      // 60 日より前・未来・知らない店舗は数えない
      { store_id: 'dead01', status: 'confirmed', created_at: daysAgo(70) },
      { store_id: 'dead01', status: 'confirmed', created_at: daysAgo(-2) },
      { store_id: 'zzzzzz', status: 'confirmed', created_at: daysAgo(1) },
    ],
    events: [
      { feature: 'survey', store_id: 'good01', at: daysAgo(3) },
      { feature: 'survey', store_id: 'good01', at: daysAgo(4) },
      { feature: 'broadcast', store_id: 'good01', at: daysAgo(10), admin: true },
      { feature: 'chat', store_id: 'good01', at: daysAgo(1), admin: true },
      { feature: 'survey', store_id: 'drop01', at: daysAgo(45) }, // 30 日より前
    ],
    settings: [
      { feature: 'reminder', store_id: 'good01', count: 2 },
      { feature: 'rich_menu', store_id: 'good01', count: 1 },
      { feature: 'follow', store_id: 'drop01', count: 0 },
    ],
    logins: [
      { store_id: 'good01', at: daysAgo(20) },
      { store_id: 'drop01', at: daysAgo(50) },
    ],
    published_form_store_ids: ['good01', 'drop01'],
  };
  const rows = computeProductHealth(raw, NOW);
  const of = (id: string) => rows.find((r) => r.store_id === id)!;

  it('よく使う店: 予約・管理画面・機能・設定がそろうと満点', () => {
    const r = of('good01');
    expect(r.bookings_30).toBe(31); // キャンセルは除く・手動は含む
    expect(r.bookings_prev_30).toBe(28);
    expect(r.features.booking).toBe(30);
    expect(r.features.manual_booking).toBe(1);
    expect(r.features.survey).toBe(2);
    expect(r.features.reminder).toBe(2);
    expect(r.feature_count).toBe(6); // 手動予約・リマインダー・アンケート・配信・リッチメニュー・トーク
    expect(r.days_since_admin).toBe(1); // ログインは 20 日前でも、トークの返信が 1 日前
    expect(r.parts).toEqual({ booking: 40, admin: 20, features: 25, setup: 15 });
    expect(r.score).toBe(100);
    expect(r.level).toBe('good');
    expect(r.alerts).toEqual([]);
    expect(r.org_name).toBe('A社');
  });

  it('減ってきた店: 予約が大きく減ると気になる点に出る', () => {
    const r = of('drop01');
    expect(r.bookings_30).toBe(2);
    expect(r.bookings_prev_30).toBe(10);
    expect(r.trend).toBe('down');
    expect(r.parts).toEqual({ booking: 10, admin: 5, features: 0, setup: 15 });
    expect(r.level).toBe('watch');
    expect(r.alerts).toContain('予約が前の 30 日より大きく減っています');
    expect(r.alerts).toContain('予約フォーム以外の機能が使われていません');
  });

  it('動きのない店は 0 点。新しい店は「管理画面が使われていない」とは言わない', () => {
    const dead = of('dead01');
    expect(dead.score).toBe(0);
    expect(dead.level).toBe('dormant');
    expect(dead.trend).toBe('none');
    expect(dead.alerts).toEqual(['60 日以上、予約が入っていません', '管理画面が 90 日以上使われていません', '公開中の予約フォームがありません']);
    const fresh = of('new001');
    expect(fresh.is_new).toBe(true);
    expect(fresh.score).toBe(5);
    expect(fresh.alerts).toEqual(['公開中の予約フォームがありません']);
  });

  it('点数の高い順に並ぶ。知らない店舗の行は作らない', () => {
    expect(rows.map((r) => r.store_id)).toEqual(['good01', 'drop01', 'new001', 'dead01']);
  });

  it('まとめ・機能ごとの利用状況', () => {
    expect(summarizeHealth(rows)).toEqual({ stores: 4, average: 34, levels: { good: 1, ok: 0, watch: 1, dormant: 2 } });
    expect(summarizeHealth([])).toMatchObject({ stores: 0, average: null });
    const features = summarizeHealthFeatures(rows);
    expect(features).toHaveLength(HEALTH_FEATURES.length);
    expect(features[0]).toMatchObject({ key: 'booking', stores_using: 2, rate: 50, total: 32 });
    expect(features.find((f) => f.key === 'survey')).toMatchObject({ stores_using: 1, rate: 25, total: 2 });
    expect(features.find((f) => f.key === 'ticket')).toMatchObject({ stores_using: 0, rate: 0, total: 0 });
    expect(summarizeHealthFeatures([])[0].rate).toBeNull();
  });

  it('CSV: BOM つき。店舗ごと・機能ごと。式になる名前は無害にする', () => {
    const csv = healthStoresCsv(rows);
    expect(csv.startsWith('﻿店舗ID,店舗名,テナント,作成日,点数,状態')).toBe(true);
    expect(csv).toContain('good01,よく使う店,A社,');
    expect(csv).toContain(',100,好調,40,20,25,15,31,28,');
    expect(csv.trim().split('\r\n')).toHaveLength(5);
    const f = healthFeaturesCsv(rows);
    expect(f).toContain('予約フォームからの予約,直近30日の動き,2,4,50,32,');
    const evil = healthStoresCsv(computeProductHealth({ ...emptyRaw(), stores: [{ id: 'x', name: '=HYPERLINK("a")', calendar: false, line: false }] }, NOW));
    expect(evil).toContain(`"'=HYPERLINK(""a"")"`);
  });

  it('テスト用らしい店舗名', () => {
    expect(['【中江】テスト用', 'demo salon', 'サンプル店', 'Test'].every(isTestStoreName)).toBe(true);
    expect(isTestStoreName('ヘアサロン 花')).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// API（マスター管理者だけ）
// ---------------------------------------------------------------------------
const state = vi.hoisted(() => ({ who: 'none' as 'none' | 'store' | 'system' | 'master', called: 0 }));

vi.mock('@/lib/auth-helper', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/auth-helper')>()),
  getCurrentUser: vi.fn(async () => (state.who === 'none' ? null : { id: `u-${state.who}`, email: `${state.who}@example.com` })),
}));
vi.mock('@/lib/supabase', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/supabase')>()),
  isMasterAdmin: vi.fn(async (userId: string) => userId === 'u-master'),
}));
vi.mock('@/lib/product-health-service', () => ({
  getProductHealthReport: vi.fn(async () => {
    state.called += 1;
    const { computeProductHealth: compute } = await import('@/lib/product-health');
    return {
      generated_at: '2026-12-18T03:00:00.000Z',
      window_days: 30,
      unavailable: [],
      rows: compute(
        {
          stores: [
            { id: 'abc123', name: '花サロン', calendar: true, line: true },
            { id: 'tst001', name: 'テスト店', calendar: false, line: false },
          ],
          reservations: [],
          events: [],
          settings: [],
          logins: [],
          published_form_store_ids: [],
        },
        new Date('2026-12-18T03:00:00.000Z')
      ),
    };
  }),
}));

async function get(query = ''): Promise<Response> {
  const { GET } = await import('@/app/api/master-admin/product-health/route');
  return GET(new Request(`https://app.example/api/master-admin/product-health${query}`) as unknown as NextRequest);
}

describe('ヘルススコアの API', () => {
  beforeEach(() => {
    process.env.NEXT_PUBLIC_APP_ENV = 'staging';
    state.who = 'none';
    state.called = 0;
  });

  it('未ログインは 401、システム管理者・店舗管理者は 403（集計も動かさない）', async () => {
    expect((await get()).status).toBe(401);
    state.who = 'store';
    expect((await get()).status).toBe(403);
    state.who = 'system';
    expect((await get()).status).toBe(403);
    expect(state.called).toBe(0);
  }, 120000);

  it('マスター管理者は見られる。CSV は 店舗ごと / 機能ごと、テスト店舗を外せる', async () => {
    state.who = 'master';
    const res = await get();
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.rows).toHaveLength(2);
    expect(JSON.stringify(json)).not.toContain('token');
    const csv = await get('?format=csv');
    expect(csv.headers.get('content-type')).toContain('text/csv');
    expect(csv.headers.get('content-disposition')).toContain('product-health-stores-2026-12-18.csv');
    const text = await csv.text();
    expect(text).toContain('abc123,花サロン');
    expect(text).toContain('tst001,テスト店');
    expect(await (await get('?format=csv&exclude_test=1')).text()).not.toContain('tst001');
    const features = await get('?format=csv&type=features&exclude_test=1');
    expect(features.headers.get('content-disposition')).toContain('product-health-features-');
    expect(await features.text()).toContain('機能,数え方,使っている店舗,全店舗');
  });
});
