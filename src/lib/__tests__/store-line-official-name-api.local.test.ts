/**
 * PUT /api/stores/{storeId} の公式LINE名（local）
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
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'store-line-name-'));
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

describe('PUT /api/stores/{storeId}: 公式LINE名', () => {
  it('前後の空白を取って保存する', async () => {
    const res = await put({ line_official_name: '  サロン公式  ' });
    expect(res.status).toBe(200);
    expect((await res.json()).line_official_name).toBe('サロン公式');
  });

  it('空は未設定（null）にする', async () => {
    const res = await put({ line_official_name: '' });
    expect(res.status).toBe(200);
    expect((await res.json()).line_official_name).toBeNull();
  });

  it('長すぎる名前は 400 で、保存しない', async () => {
    await put({ line_official_name: 'サロン公式' });
    const res = await put({ line_official_name: 'あ'.repeat(51) });
    expect(res.status).toBe(400);
    const again = await put({ name: 'A店' });
    expect((await again.json()).line_official_name).toBe('サロン公式');
  });
});
