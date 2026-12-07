/**
 * 回数券の LINE 連携（ローカル JSON モード）の結合テスト
 * 一時ディレクトリを cwd にして data/ を隔離する。LINE への送信は差し替える（実際には通信しない）
 */
import fs from 'fs';
import os from 'os';
import path from 'path';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

let tmpDir = '';
let originalCwd = '';
let tickets: typeof import('@/lib/customer-ticket-service');
let line: typeof import('@/lib/customer-ticket-line-service');
let settingsRoute: typeof import('@/app/api/stores/[storeId]/ticket-settings/route');

const STORE = 'st0001';
const EMPTY = 'st0002'; // 回数券を使っていない店舗
const NOW = new Date('2026-12-07T03:00:00Z'); // 日本時間 12/7 12:00

const push = vi.fn(async () => ({ ok: true, status: 200, body: '' }));
const sentTo = () => push.mock.calls.map((c) => (c as unknown as [string, string, unknown[]])[1]);
const sentText = () => JSON.stringify(push.mock.calls.map((c) => (c as unknown as [string, string, unknown[]])[2]));

async function issue(customerId: string, planInput: Record<string, unknown>, issueInput: Record<string, unknown> = {}) {
  const plan = await tickets.createTicketPlan(STORE, planInput);
  if (!plan.ok) throw new Error(plan.error);
  const t = await tickets.issueTicket(STORE, { customer_id: customerId, plan_id: plan.data.id, ...issueInput }, '', NOW);
  if (!t.ok) throw new Error(t.error);
  return t.data;
}

beforeAll(async () => {
  originalCwd = process.cwd();
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tickets-line-'));
  fs.mkdirSync(path.join(tmpDir, 'data'), { recursive: true });
  fs.writeFileSync(path.join(tmpDir, 'data', 'stores.json'), JSON.stringify([{ id: STORE, name: 'テスト店', line_channel_access_token: 'token-1' }, { id: EMPTY, name: '別の店', line_channel_access_token: 'token-2' }]));
  fs.writeFileSync(
    path.join(tmpDir, 'data', 'customers.json'),
    JSON.stringify([
      { id: 'c1', store_id: STORE, name: '山田 花子', line_user_id: 'U-yamada' },
      { id: 'c2', store_id: STORE, name: '電話だけの人', line_user_id: null },
      { id: 'c3', store_id: STORE, name: 'ブロックした人', line_user_id: 'U-blocked', line_friend_flag: false, line_blocked_at: '2026-11-01T00:00:00Z' },
      { id: 'c4', store_id: STORE, name: '佐藤 次郎', line_user_id: 'U-sato' },
    ])
  );
  process.chdir(tmpDir);
  process.env.NEXT_PUBLIC_APP_ENV = 'local';
  tickets = await import('@/lib/customer-ticket-service');
  line = await import('@/lib/customer-ticket-line-service');
  settingsRoute = await import('@/app/api/stores/[storeId]/ticket-settings/route');
}, 120000);

afterAll(() => {
  process.chdir(originalCwd);
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

beforeEach(() => {
  push.mockClear();
});

describe('「回数券確認」の返信', () => {
  it('回数券を使っていない店舗では null（ほかの応答に任せる）', async () => {
    expect(await line.buildTicketListReply(EMPTY, '別の店', 'U-yamada', NOW)).toBeNull();
  });

  it('本人の使える券だけを返す。券の無い人・顧客でない人には「ありません」', async () => {
    await issue('c1', { name: '山田さんの 5 回券', kind: 'count', count: 5, valid_months: 6 });
    await issue('c4', { name: '佐藤さんの通い放題', kind: 'period', valid_months: 1 });
    const mine = JSON.stringify(await line.buildTicketListReply(STORE, 'テスト店', 'U-yamada', NOW));
    expect(mine).toContain('山田さんの 5 回券');
    expect(mine).toContain('残り 5 回');
    expect(mine).not.toContain('佐藤さんの通い放題');
    expect(JSON.stringify(await line.buildTicketListReply(STORE, 'テスト店', 'U-blocked', NOW))).toContain('お使いいただける回数券はありません');
    expect(JSON.stringify(await line.buildTicketListReply(STORE, 'テスト店', 'U-unknown', NOW))).toContain('お使いいただける回数券はありません');
  });
});

describe('使ったあとのお知らせ', () => {
  it('既定は OFF = 送らない。ON にすると、LINE と連携しているお客様にだけ送る', async () => {
    const t = await issue('c1', { name: 'お知らせの券', kind: 'count', count: 3 });
    const used = await tickets.consumeTicket(STORE, t.id, {}, '', NOW);
    if (!used.ok) throw new Error(used.error);
    expect(await line.sendTicketUsedNotice(STORE, used.data, { push, now: NOW })).toBe('off');
    expect(push).not.toHaveBeenCalled();

    expect((await line.updateTicketNotifySettings(STORE, { notify_use: true, notify_expiry: false, expiry_days: 14 })).ok).toBe(true);
    expect(await line.sendTicketUsedNotice(STORE, used.data, { push, now: NOW })).toBe('sent');
    expect(push.mock.calls[0].slice(0, 2)).toEqual(['token-1', 'U-yamada']);
    expect(sentText()).toContain('残り 2 回');

    // local では、差し替えた送信が無ければ通信しない
    expect(await line.sendTicketUsedNotice(STORE, used.data, { now: NOW })).toBe('local');

    const phoneOnly = await issue('c2', { name: '電話の人の券', kind: 'count', count: 3 });
    expect(await line.sendTicketUsedNotice(STORE, phoneOnly, { push, now: NOW })).toBe('no_line');
    const blocked = await issue('c3', { name: 'ブロックの人の券', kind: 'count', count: 3 });
    expect(await line.sendTicketUsedNotice(STORE, blocked, { push, now: NOW })).toBe('no_line');
    expect(push).toHaveBeenCalledTimes(1);
  });

  it('送信に失敗しても、例外を投げない', async () => {
    const t = await issue('c1', { name: '失敗の券', kind: 'count', count: 3 });
    const failing = vi.fn(async () => ({ ok: false, status: 400, body: 'x' }));
    expect(await line.sendTicketUsedNotice(STORE, t, { push: failing, now: NOW })).toBe('failed');
    const throwing = vi.fn(async () => {
      throw new Error('network');
    });
    expect(await line.sendTicketUsedNotice(STORE, t, { push: throwing, now: NOW })).toBe('failed');
  });
});

describe('期限前のお知らせの見回り', () => {
  it('OFF の店舗には送らない。ON にすると、期限の近い券に 1 回だけ送る。期限を延ばすと、近づいたときにまた送る', async () => {
    // 期限 12/15（あと 8 日）
    const near = await issue('c4', { name: 'もうすぐ切れる券', kind: 'count', count: 5, valid_months: 1 }, { purchased_on: '2026-11-16' });
    expect(near.expires_on).toBe('2026-12-15');
    // 電話だけの人の、期限の近い券
    await issue('c2', { name: '電話の人の近い券', kind: 'count', count: 5, valid_months: 1 }, { purchased_on: '2026-11-16' });

    expect(await line.runTicketExpiryNotices({ now: NOW, push })).toMatchObject({ checked: 0, sent: 0 });

    await line.updateTicketNotifySettings(STORE, { notify_use: false, notify_expiry: true, expiry_days: 14 });
    const first = await line.runTicketExpiryNotices({ now: NOW, push });
    expect(first).toMatchObject({ sent: 1, skipped: 1, failed: 0 });
    expect(sentTo()).toEqual(['U-sato']);
    expect(sentText()).toContain('もうすぐ切れる券');
    expect(sentText()).toContain('あと 8 日');

    // 2 回目は送らない
    push.mockClear();
    expect(await line.runTicketExpiryNotices({ now: NOW, push })).toMatchObject({ sent: 0 });
    expect(push).not.toHaveBeenCalled();

    // 期限を延ばす → まだ遠いので送らない → 近づいたら、また送る
    const adjusted = await tickets.adjustTicket(STORE, near.id, { expires_on: '2027-01-31' }, '', NOW);
    expect(adjusted.ok).toBe(true);
    expect(await line.runTicketExpiryNotices({ now: NOW, push })).toMatchObject({ sent: 0 });
    const later = new Date('2027-01-20T03:00:00Z');
    expect(await line.runTicketExpiryNotices({ now: later, push, storeId: STORE })).toMatchObject({ sent: 1 });
    expect(sentTo()).toEqual(['U-sato']);
  });

  it('7 日前の設定では、8 日前の券には送らない', async () => {
    await line.updateTicketNotifySettings(STORE, { notify_use: false, notify_expiry: true, expiry_days: 7 });
    await issue('c1', { name: '8 日前の券', kind: 'count', count: 5, valid_months: 1 }, { purchased_on: '2026-11-16' });
    expect(await line.runTicketExpiryNotices({ now: NOW, push })).toMatchObject({ sent: 0 });
    expect(await line.runTicketExpiryNotices({ now: new Date('2026-12-08T03:00:00Z'), push })).toMatchObject({ sent: 1 });
  });
});

describe('設定の API', () => {
  const req = (method: string, body?: unknown) => new Request(`http://localhost/api/stores/${EMPTY}/ticket-settings`, { method, headers: { 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
  const ctx = { params: Promise.resolve({ storeId: EMPTY }) };

  it('既定は OFF。保存すると読める。おかしい値は 400', async () => {
    expect((await (await settingsRoute.GET(req('GET') as never, ctx)).json()).settings).toEqual({ notify_use: false, notify_expiry: false, expiry_days: 14 });
    const saved = await settingsRoute.PUT(req('PUT', { notify_use: true, notify_expiry: true, expiry_days: 30 }) as never, ctx);
    expect(saved.status).toBe(200);
    expect((await (await settingsRoute.GET(req('GET') as never, ctx)).json()).settings).toEqual({ notify_use: true, notify_expiry: true, expiry_days: 30 });
    expect((await settingsRoute.PUT(req('PUT', { notify_use: true, notify_expiry: true, expiry_days: 5 }) as never, ctx)).status).toBe(400);
  });
});
