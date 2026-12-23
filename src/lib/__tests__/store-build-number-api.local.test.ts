/**
 * PUT /api/stores/{storeId} の構築ナンバー（local）
 */
import fs from 'fs';
import os from 'os';
import path from 'path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

let tmpDir = '';
let originalCwd = '';
let route: typeof import('@/app/api/stores/[storeId]/route');

beforeAll(async () => {
  originalCwd = process.cwd();
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'store-build-number-'));
  process.chdir(tmpDir);
  process.env.NEXT_PUBLIC_APP_ENV = 'local';
  fs.mkdirSync(path.join(tmpDir, 'data'), { recursive: true });
  fs.writeFileSync(path.join(tmpDir, 'data', 'stores.json'), JSON.stringify([{ id: 'st0001', name: 'A店', owner_name: 'a', owner_email: 'a@example.com' }]));
  route = await import('@/app/api/stores/[storeId]/route');
}, 120000);

afterAll(() => {
  process.chdir(originalCwd);
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

const put = (body: unknown) =>
  route.PUT(
    new Request('http://localhost/api/stores/st0001', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }),
    { params: Promise.resolve({ storeId: 'st0001' }) },
  );

describe('PUT /api/stores/{storeId}: 構築ナンバー', () => {
  it('1〜100 を保存できる（文字で届いても数字にする）', async () => {
    const res = await put({ build_number: '12' });
    expect(res.status).toBe(200);
    expect((await res.json()).build_number).toBe(12);
  });

  it('空は未設定（null）にする', async () => {
    const res = await put({ build_number: '' });
    expect(res.status).toBe(200);
    expect((await res.json()).build_number).toBeNull();
  });

  it('範囲の外は 400 で、保存しない', async () => {
    await put({ build_number: 7 });
    const res = await put({ build_number: 101 });
    expect(res.status).toBe(400);
    const again = await put({ name: 'A店' });
    expect((await again.json()).build_number).toBe(7);
  });
});
