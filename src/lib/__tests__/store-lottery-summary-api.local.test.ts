/**
 * GET /api/stores/lottery-summary（店舗一覧の「抽選フォームがあるか」の印）
 * - local: data/lottery_forms.json を読んで店舗ごとの数を返す
 * - staging / production: 運営だけ（未ログイン 401 / 店舗管理者 403）
 */
import fs from 'fs';
import os from 'os';
import path from 'path';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({ role: null as null | 'store' | 'system' | 'master' }));
vi.mock('@/lib/auth-helper', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/auth-helper')>()),
  getCurrentUserRole: vi.fn(async () => (state.role ? { role: state.role, userId: 'u1', email: 'u@example.com' } : null)),
}));

let tmpDir = '';
let originalCwd = '';
let route: typeof import('@/app/api/stores/lottery-summary/route');

beforeAll(async () => {
  originalCwd = process.cwd();
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lottery-summary-api-'));
  process.chdir(tmpDir);
  process.env.NEXT_PUBLIC_APP_ENV = 'local';
  fs.mkdirSync(path.join(tmpDir, 'data'), { recursive: true });
  fs.writeFileSync(path.join(tmpDir, 'data', 'lottery_forms.json'), JSON.stringify([
    { id: 'l1', store_id: 'st0001', status: 'active', config: { basic_info: { form_name: '秘密の名前', liff_id: 'liff-secret' } } },
    { id: 'l2', store_id: 'st0001', status: 'inactive' },
    { id: 'l3', store_id: 'st0002', status: 'inactive' },
  ]));
  route = await import('@/app/api/stores/lottery-summary/route');
}, 120000);

afterAll(() => {
  process.chdir(originalCwd);
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

const get = () => route.GET(new Request('http://localhost/api/stores/lottery-summary') as never);

describe('GET /api/stores/lottery-summary', () => {
  it('local: 店舗ごとの数だけを返す', async () => {
    process.env.NEXT_PUBLIC_APP_ENV = 'local';
    const res = await get();
    expect(res.status).toBe(200);
    const text = await res.text();
    expect(JSON.parse(text)).toEqual({ summary: { st0001: { total: 2, active: 1 }, st0002: { total: 1, active: 0 } } });
    expect(text).not.toContain('秘密の名前');
    expect(text).not.toContain('liff-secret');
  });

  it('staging: 未ログインは 401、店舗管理者は 403', async () => {
    process.env.NEXT_PUBLIC_APP_ENV = 'staging';
    try {
      state.role = null;
      expect((await get()).status).toBe(401);
      state.role = 'store';
      expect((await get()).status).toBe(403);
    } finally {
      process.env.NEXT_PUBLIC_APP_ENV = 'local';
      state.role = null;
    }
  });
});
