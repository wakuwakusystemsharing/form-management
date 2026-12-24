/**
 * 顧客一覧 API（local）の並び替え（sort）
 */
import fs from 'fs';
import os from 'os';
import path from 'path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

let tmpDir = '';
let originalCwd = '';
let route: typeof import('@/app/api/stores/[storeId]/customers/route');

beforeAll(async () => {
  originalCwd = process.cwd();
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'customers-sort-'));
  process.chdir(tmpDir);
  process.env.NEXT_PUBLIC_APP_ENV = 'local';
  fs.mkdirSync(path.join(tmpDir, 'data'), { recursive: true });
  const c = (id: string, o: Record<string, unknown>) => ({ id, store_id: 'st0001', name: id, phone: '090', tags: [], total_visits: 0, total_spent: 0, ...o });
  fs.writeFileSync(path.join(tmpDir, 'data', 'customers.json'), JSON.stringify([
    c('a', { last_visit_date: '2026-11-01', total_visits: 3, total_spent: 9000, created_at: '2026-02-01T00:00:00Z' }),
    c('b', { last_visit_date: '2026-12-01', total_visits: 1, total_spent: 30000, created_at: '2026-03-01T00:00:00Z' }),
    c('c', { created_at: '2026-04-01T00:00:00Z' }),
    c('d', { last_visit_date: '2026-06-01', total_visits: 8, total_spent: 12000, created_at: '2026-01-15T00:00:00Z' }),
  ]));
  route = await import('@/app/api/stores/[storeId]/customers/route');
}, 120000);

afterAll(() => {
  process.chdir(originalCwd);
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

const ids = async (query = '') => {
  const res = await route.GET(new Request(`http://localhost/api/stores/st0001/customers${query}`), { params: Promise.resolve({ storeId: 'st0001' }) });
  const json = (await res.json()) as { customers: Array<{ id: string }> };
  return json.customers.map((c) => c.id).join(',');
};

describe('GET /api/stores/{storeId}/customers の並び替え', () => {
  it('指定なし・知らない値は、今までどおり最終来店が新しい順', async () => {
    expect(await ids()).toBe('b,a,d,c');
    expect(await ids('?sort=unknown')).toBe('b,a,d,c');
  });
  it('追加された順・来店回数・利用金額・ご無沙汰の順', async () => {
    expect(await ids('?sort=created_desc')).toBe('c,b,a,d');
    expect(await ids('?sort=created_asc')).toBe('d,a,b,c');
    expect(await ids('?sort=visits_desc')).toBe('d,a,b,c');
    expect(await ids('?sort=spent_desc')).toBe('b,d,a,c');
    expect(await ids('?sort=last_visit_asc')).toBe('d,a,b,c');
  });
  it('並び替えてからページを切る', async () => {
    expect(await ids('?sort=created_desc&limit=2')).toBe('c,b');
    expect(await ids('?sort=created_desc&limit=2&offset=2')).toBe('a,d');
  });
});
