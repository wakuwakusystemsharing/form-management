/**
 * 回数券（ローカル JSON モード）の結合テスト
 * 一時ディレクトリを cwd にして data/ を隔離する（プロジェクトの data/ には触れない）
 */
import fs from 'fs';
import os from 'os';
import path from 'path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

let tmpDir = '';
let originalCwd = '';
let service: typeof import('@/lib/customer-ticket-service');
let listRoute: typeof import('@/app/api/stores/[storeId]/tickets/route');
let itemRoute: typeof import('@/app/api/stores/[storeId]/tickets/[ticketId]/route');
let planRoute: typeof import('@/app/api/stores/[storeId]/ticket-plans/route');
let planItemRoute: typeof import('@/app/api/stores/[storeId]/ticket-plans/[id]/route');

const STORE = 'st0001';
const OTHER = 'st0002';
const NOW = new Date('2026-12-07T03:00:00Z'); // 日本時間 12/7 12:00

const json = (url: string, method: string, body?: unknown) =>
  new Request(`http://localhost${url}`, { method, headers: { 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });

beforeAll(async () => {
  originalCwd = process.cwd();
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tickets-'));
  fs.mkdirSync(path.join(tmpDir, 'data'), { recursive: true });
  fs.writeFileSync(
    path.join(tmpDir, 'data', 'customers.json'),
    JSON.stringify([
      { id: 'c1', store_id: STORE, name: '山田 花子' },
      { id: 'c2', store_id: STORE, name: '佐藤 次郎' },
      { id: 'c9', store_id: OTHER, name: '別の店の人' },
    ])
  );
  process.chdir(tmpDir);
  process.env.NEXT_PUBLIC_APP_ENV = 'local';
  service = await import('@/lib/customer-ticket-service');
  listRoute = await import('@/app/api/stores/[storeId]/tickets/route');
  itemRoute = await import('@/app/api/stores/[storeId]/tickets/[ticketId]/route');
  planRoute = await import('@/app/api/stores/[storeId]/ticket-plans/route');
  planItemRoute = await import('@/app/api/stores/[storeId]/ticket-plans/[id]/route');
}, 120000);

afterAll(() => {
  process.chdir(originalCwd);
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

async function plan(storeId: string, input: Record<string, unknown>) {
  const r = await service.createTicketPlan(storeId, input);
  if (!r.ok) throw new Error(r.error);
  return r.data;
}

describe('種類', () => {
  it('作る・変える・停止する（形は変えられない。ほかの店舗の種類は触れない）', async () => {
    const p = await plan(STORE, { name: 'カット 5 回券', kind: 'count', count: 5, price: 20000, valid_months: 6 });
    expect(p).toMatchObject({ name: 'カット 5 回券', kind: 'count', count: 5, active: true });

    const edited = await service.editTicketPlan(STORE, p.id, { name: 'カット 6 回券', kind: 'period', count: 6, price: 24000, valid_months: '' });
    expect(edited.ok && edited.data).toMatchObject({ name: 'カット 6 回券', kind: 'count', count: 6, valid_months: null });

    const stopped = await service.editTicketPlan(STORE, p.id, { active: false });
    expect(stopped.ok && stopped.data).toMatchObject({ name: 'カット 6 回券', active: false });

    expect((await service.editTicketPlan(OTHER, p.id, { active: true })).ok).toBe(false);
    expect((await service.createTicketPlan(STORE, { name: '', kind: 'count', count: 5 })).ok).toBe(false);
  });
});

describe('渡す → 使う → 取り消す → 手直し → 終了', () => {
  it('回数型: 残りが減り、使い切ると使えない。取り消すと戻る', async () => {
    const p = await plan(STORE, { name: '整体 2 回券', kind: 'count', count: 2, price: 10000, valid_months: 3 });
    const issued = await service.issueTicket(STORE, { customer_id: 'c1', plan_id: p.id, note: '現金' }, 'staff@example.com', NOW);
    if (!issued.ok) throw new Error(issued.error);
    const t = issued.data;
    expect(t).toMatchObject({ name: '整体 2 回券', total_count: 2, used_count: 0, purchased_on: '2026-12-07', expires_on: '2027-03-06', price: 10000 });

    const use1 = await service.consumeTicket(STORE, t.id, { reservation_id: 'r1' }, 'staff@example.com', NOW);
    expect(use1.ok && use1.data.used_count).toBe(1);
    // 同じ予約で同じ券は 1 回だけ
    const dup = await service.consumeTicket(STORE, t.id, { reservation_id: 'r1' }, 'staff@example.com', NOW);
    expect(dup).toMatchObject({ ok: false, status: 409 });
    const use2 = await service.consumeTicket(STORE, t.id, {}, 'staff@example.com', NOW);
    expect(use2.ok && use2.data.used_count).toBe(2);
    // 使い切り
    expect(await service.consumeTicket(STORE, t.id, {}, '', NOW)).toMatchObject({ ok: false, status: 409 });

    const view = await service.getCustomerTickets(STORE, 'c1', NOW);
    if (!view.ok) throw new Error(view.error);
    const useLog = view.data.logs.find((l) => l.action === 'use' && l.reservation_id === 'r1');
    expect(useLog).toBeTruthy();
    expect(view.data.logs.map((l) => l.action).sort()).toEqual(['issue', 'use', 'use']);
    expect(view.data.logs.find((l) => l.action === 'issue')?.by_name).toBe('staff@example.com');

    const undo = await service.undoTicketUse(STORE, t.id, { log_id: useLog!.id }, '', NOW);
    expect(undo.ok && undo.data.used_count).toBe(1);
    // 同じ記録は 2 回取り消せない
    expect(await service.undoTicketUse(STORE, t.id, { log_id: useLog!.id }, '', NOW)).toMatchObject({ ok: false, status: 409 });
    // 取り消したあとは、同じ予約でもう一度使える
    const again = await service.consumeTicket(STORE, t.id, { reservation_id: 'r1' }, '', NOW);
    expect(again.ok && again.data.used_count).toBe(2);
  });

  it('期限切れの券は使えない。手直しで期限を延ばすと使える', async () => {
    const p = await plan(STORE, { name: '短い券', kind: 'count', count: 3, valid_months: 1 });
    const issued = await service.issueTicket(STORE, { customer_id: 'c2', plan_id: p.id, purchased_on: '2026-10-01' }, '', NOW);
    if (!issued.ok) throw new Error(issued.error);
    expect(issued.data.expires_on).toBe('2026-10-31');
    expect(await service.consumeTicket(STORE, issued.data.id, {}, '', NOW)).toMatchObject({ ok: false, status: 409 });

    const adjusted = await service.adjustTicket(STORE, issued.data.id, { expires_on: '2026-12-31', remaining: 5, note: 'おわび' }, '', NOW);
    expect(adjusted.ok && adjusted.data).toMatchObject({ expires_on: '2026-12-31', total_count: 5, used_count: 0 });
    expect((await service.consumeTicket(STORE, issued.data.id, {}, '', NOW)).ok).toBe(true);

    const view = await service.getCustomerTickets(STORE, 'c2', NOW);
    expect(view.ok && view.data.logs.find((l) => l.action === 'adjust')?.note).toBe('残り 3 回 → 5 回、期限 10/31 → 12/31（おわび）');
  });

  it('期間型: 何回でも使える。終了にすると使えず、取り消すとまた使える', async () => {
    const p = await plan(STORE, { name: '通い放題', kind: 'period', valid_months: 1 });
    const issued = await service.issueTicket(STORE, { customer_id: 'c1', plan_id: p.id }, '', NOW);
    if (!issued.ok) throw new Error(issued.error);
    expect(issued.data).toMatchObject({ kind: 'period', total_count: null, expires_on: '2027-01-06' });
    for (let i = 0; i < 3; i++) expect((await service.consumeTicket(STORE, issued.data.id, {}, '', NOW)).ok).toBe(true);

    expect(await service.closeTicket(STORE, issued.data.id, { reason: '' }, '', NOW)).toMatchObject({ ok: false, status: 400 });
    const closed = await service.closeTicket(STORE, issued.data.id, { reason: '途中解約' }, '', NOW);
    expect(closed.ok && closed.data).toMatchObject({ status: 'closed', closed_reason: '途中解約', used_count: 3 });
    expect(await service.consumeTicket(STORE, issued.data.id, {}, '', NOW)).toMatchObject({ ok: false, status: 409 });
    expect(await service.adjustTicket(STORE, issued.data.id, { expires_on: '2027-02-01' }, '', NOW)).toMatchObject({ ok: false, status: 409 });

    const reopened = await service.reopenTicket(STORE, issued.data.id, '', NOW);
    expect(reopened.ok && reopened.data.status).toBe('active');
    expect((await service.consumeTicket(STORE, issued.data.id, {}, '', NOW)).ok).toBe(true);
  });

  it('ほかの店舗の顧客・種類・券には触れない。停止中の種類は渡せない', async () => {
    const p = await plan(STORE, { name: '5 回券', kind: 'count', count: 5 });
    const otherPlan = await plan(OTHER, { name: '別の店の券', kind: 'count', count: 5 });
    expect(await service.issueTicket(STORE, { customer_id: 'c9', plan_id: p.id }, '', NOW)).toMatchObject({ ok: false, status: 404 });
    expect(await service.issueTicket(STORE, { customer_id: 'c1', plan_id: otherPlan.id }, '', NOW)).toMatchObject({ ok: false, status: 400 });

    const issued = await service.issueTicket(STORE, { customer_id: 'c1', plan_id: p.id }, '', NOW);
    if (!issued.ok) throw new Error(issued.error);
    expect(await service.consumeTicket(OTHER, issued.data.id, {}, '', NOW)).toMatchObject({ ok: false, status: 404 });
    expect(await service.getCustomerTickets(OTHER, 'c1', NOW)).toMatchObject({ ok: false, status: 404 });

    await service.editTicketPlan(STORE, p.id, { active: false });
    expect(await service.issueTicket(STORE, { customer_id: 'c2', plan_id: p.id }, '', NOW)).toMatchObject({ ok: false, status: 400 });
    // 渡し済みの券は、種類を停止しても使える
    expect((await service.consumeTicket(STORE, issued.data.id, {}, '', NOW)).ok).toBe(true);
  });
});

describe('API', () => {
  it('種類を作る → 渡す → 一覧 → 使う', async () => {
    const created = await planRoute.POST(json(`/api/stores/${STORE}/ticket-plans`, 'POST', { name: 'API 券', kind: 'count', count: 3 }) as never, { params: Promise.resolve({ storeId: STORE }) });
    expect(created.status).toBe(201);
    const planId = (await created.json()).plan.id as string;

    const renamed = await planItemRoute.PUT(json(`/api/stores/${STORE}/ticket-plans/${planId}`, 'PUT', { name: 'API 券（改）', count: 3 }) as never, { params: Promise.resolve({ storeId: STORE, id: planId }) });
    expect((await renamed.json()).plan.name).toBe('API 券（改）');

    const issued = await listRoute.POST(json(`/api/stores/${STORE}/tickets`, 'POST', { customer_id: 'c2', plan_id: planId }) as never, { params: Promise.resolve({ storeId: STORE }) });
    expect(issued.status).toBe(201);
    const ticketId = (await issued.json()).ticket.id as string;

    const used = await itemRoute.PATCH(json(`/api/stores/${STORE}/tickets/${ticketId}`, 'PATCH', { action: 'use', reservation_id: 'r9' }) as never, { params: Promise.resolve({ storeId: STORE, ticketId }) });
    expect(used.status).toBe(200);
    expect((await used.json()).ticket.used_count).toBe(1);

    const bad = await itemRoute.PATCH(json(`/api/stores/${STORE}/tickets/${ticketId}`, 'PATCH', { action: 'zzz' }) as never, { params: Promise.resolve({ storeId: STORE, ticketId }) });
    expect(bad.status).toBe(400);

    const mine = await listRoute.GET(json(`/api/stores/${STORE}/tickets?customer_id=c2`, 'GET') as never, { params: Promise.resolve({ storeId: STORE }) });
    const mineJson = await mine.json();
    expect(mineJson.tickets.some((t: { id: string }) => t.id === ticketId)).toBe(true);
    expect(mineJson.plans.every((p: { active: boolean }) => p.active)).toBe(true);

    const all = await listRoute.GET(json(`/api/stores/${STORE}/tickets`, 'GET') as never, { params: Promise.resolve({ storeId: STORE }) });
    const allJson = await all.json();
    expect(allJson.tickets.find((t: { id: string }) => t.id === ticketId)).toMatchObject({ customer_name: '佐藤 次郎', used_count: 1 });
    expect(allJson.tickets.every((t: { store_id: string }) => t.store_id === STORE)).toBe(true);

    const missing = await listRoute.GET(json(`/api/stores/${STORE}/tickets?customer_id=c9`, 'GET') as never, { params: Promise.resolve({ storeId: STORE }) });
    expect(missing.status).toBe(404);
  });
});
