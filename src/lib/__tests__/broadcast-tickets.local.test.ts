/**
 * 配信の条件・自動配信のきっかけ「回数券」（local = JSON。読み込みから対象者まで）
 */
import fs from 'fs';
import os from 'os';
import path from 'path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

let tmpDir = '';
let originalCwd = '';
let auto: typeof import('@/lib/broadcast-automation-service');
let svc: typeof import('@/lib/broadcast-service');
let repo: typeof import('@/lib/broadcast-repository');

const origin = 'https://app.example.com';
const dataFile = (name: string) => path.join(tmpDir, 'data', name);
const lineId = (n: number) => `U${String(n).padStart(32, '0')}`;
// 日本時間 2026-12-10 12:00
const NOON = new Date('2026-12-10T03:00:00Z');
const FAR = Date.now() + 10 * 60 * 1000;

const ticket = (p: Record<string, unknown>) => ({
  store_id: 'st0001',
  plan_id: 'p-cut',
  name: 'カット 5 回券',
  kind: 'count',
  total_count: 5,
  used_count: 0,
  price: 20000,
  purchased_on: '2026-10-01',
  expires_on: null,
  note: '',
  status: 'active',
  closed_reason: '',
  closed_at: null,
  created_at: '2026-10-01T00:00:00Z',
  updated_at: '2026-12-01T00:00:00Z',
  ...p,
});

beforeAll(async () => {
  originalCwd = process.cwd();
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'broadcast-tickets-'));
  process.chdir(tmpDir);
  process.env.NEXT_PUBLIC_APP_ENV = 'local';
  fs.mkdirSync(path.join(tmpDir, 'data'), { recursive: true });
  fs.writeFileSync(dataFile('stores.json'), JSON.stringify([{ id: 'st0001', name: 'A店', line_channel_access_token: 'token-a' }, { id: 'st0002', name: 'B店', line_channel_access_token: 'token-b' }]));
  fs.writeFileSync(dataFile('customers.json'), JSON.stringify([
    { id: 'full', store_id: 'st0001', name: '残り 5', line_user_id: lineId(1), line_friend_flag: true },
    { id: 'low', store_id: 'st0001', name: '残り 1', line_user_id: lineId(2), line_friend_flag: true },
    { id: 'used', store_id: 'st0001', name: '使い切り', line_user_id: lineId(3), line_friend_flag: true },
    { id: 'none', store_id: 'st0001', name: '券なし', line_user_id: lineId(4), line_friend_flag: true },
    { id: 'low-stop', store_id: 'st0001', name: '残り 1 配信停止', line_user_id: lineId(5), line_friend_flag: true, line_opt_out_at: '2026-11-01T00:00:00Z' },
    { id: 'other', store_id: 'st0002', name: '他店', line_user_id: lineId(6), line_friend_flag: true },
  ]));
  fs.writeFileSync(dataFile('customer_tickets.json'), JSON.stringify({
    plans: [{ id: 'p-cut', store_id: 'st0001', name: 'カット 5 回券', kind: 'count', count: 5, active: true }],
    tickets: [
      ticket({ id: 't1', customer_id: 'full' }),
      ticket({ id: 't2', customer_id: 'low', used_count: 4 }),
      ticket({ id: 't3', customer_id: 'used', used_count: 5, updated_at: '2026-12-09T03:00:00Z' }),
      ticket({ id: 't4', customer_id: 'low-stop', used_count: 4 }),
      ticket({ id: 't5', store_id: 'st0002', customer_id: 'other', used_count: 4 }),
    ],
    logs: [],
  }));
  auto = await import('@/lib/broadcast-automation-service');
  svc = await import('@/lib/broadcast-service');
  repo = await import('@/lib/broadcast-repository');
}, 120000);

afterAll(() => {
  process.chdir(originalCwd);
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

describe('配信先の見積り', () => {
  it('回数券の条件で絞り込める（配信停止の人は除外に数える）', async () => {
    expect(await svc.estimateAudience('st0001', { tickets: { state: 'have' } }, NOON)).toMatchObject({ count: 2, excluded_opt_out: 1 });
    expect(await svc.estimateAudience('st0001', { tickets: { state: 'low', remaining_max: 1 } }, NOON)).toMatchObject({ count: 1, excluded_opt_out: 1 });
    expect(await svc.estimateAudience('st0001', { tickets: { state: 'ended' } }, NOON)).toMatchObject({ count: 1 });
    expect(await svc.estimateAudience('st0001', { tickets: { state: 'none' } }, NOON)).toMatchObject({ count: 2 });
    // ほかの店舗の券は見ない
    expect(await svc.estimateAudience('st0002', { tickets: { state: 'low' } }, NOON)).toMatchObject({ count: 1 });
  });

  it('回数券の条件が無いときは、券を読まない', async () => {
    const src = await repo.loadAudienceSource('st0001', { reservations: false });
    expect(src.tickets).toEqual([]);
    expect((await repo.loadAudienceSource('st0001')).tickets.map((t) => t.id).sort()).toEqual(['t1', 't2', 't3', 't4']);
  });
});

describe('自動配信', () => {
  const text = [{ key: 'a', type: 'text' as const, text: 'そろそろ次の回数券はいかがですか' }];

  it('残りが少なくなったとき: 見積り → 実行 → 同じ券には 2 回送らない', async () => {
    const trigger = { type: 'ticket', event: 'low', remaining_max: 1 } as never;
    expect(await auto.previewAutomation('st0001', null, { trigger }, NOON)).toMatchObject({ ok: true, value: { count: 1, sample: ['残り 1'], trigger: '回数券の残りが 1 回以下になったとき' } });
    const saved = await auto.saveAutomation('st0001', null, { name: '買い足しの案内', enabled: true, trigger, items: text }, origin);
    expect(saved).toMatchObject({ ok: true, value: { trigger: { type: 'ticket', event: 'low', remaining_max: 1, within_days: 14, plan_ids: [] } } });
    if (!saved.ok) return;

    expect(await auto.runDueAutomations(NOON, origin, FAR, { storeId: 'st0001' })).toMatchObject({ created: 1, recipients: 1 });
    expect((await repo.listAutomationSends(saved.value.id)).map((s) => [s.customer_id, s.marker])).toEqual([['low', 'ticket:low:t2']]);
    // 翌日: 同じ券には送らない
    expect(await auto.runDueAutomations(new Date('2026-12-11T03:00:00Z'), origin, FAR, { storeId: 'st0001' })).toMatchObject({ created: 0 });
    await auto.removeAutomation('st0001', saved.value.id);
  });

  it('使い切ったとき: 直近に使い切って、使える券を持っていない人だけ', async () => {
    const trigger = { type: 'ticket', event: 'used_up' } as never;
    expect(await auto.previewAutomation('st0001', null, { trigger }, NOON)).toMatchObject({ ok: true, value: { count: 1, sample: ['使い切り'] } });
    // 15 日後には対象外
    expect(await auto.previewAutomation('st0001', null, { trigger }, new Date('2026-12-25T03:00:00Z'))).toMatchObject({ ok: true, value: { count: 0 } });
  });

  it('ほかのきっかけの絞り込みにも、回数券の条件を使える', async () => {
    const p = await auto.previewAutomation('st0001', null, { trigger: { type: 'tag_added', tags: ['x'] }, audience: { tickets: { state: 'have' } } }, NOON);
    expect(p).toMatchObject({ ok: true, value: { count: 0 } });
  });
});
