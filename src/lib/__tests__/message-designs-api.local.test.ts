/**
 * PUT /api/stores/{storeId} の message_designs（リマインダー 3 種類・フォローの文面の設定）
 * 一時ディレクトリを cwd にして data/ を隔離する（プロジェクトの data/ には触れない）
 */
import fs from 'fs';
import os from 'os';
import path from 'path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildStarterDesign } from '@/lib/message-designs';

let tmpDir = '';
let originalCwd = '';
let route: typeof import('@/app/api/stores/[storeId]/route');

const read = () => (JSON.parse(fs.readFileSync(path.join(tmpDir, 'data', 'stores.json'), 'utf-8')) as Array<Record<string, unknown>>)[0];
const put = async (body: Record<string, unknown>) => {
  const res = await route.PUT(
    new Request('http://localhost/api/stores/st0001', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }),
    { params: Promise.resolve({ storeId: 'st0001' }) }
  );
  return { status: res.status, body: (await res.json()) as Record<string, unknown> };
};

beforeAll(async () => {
  originalCwd = process.cwd();
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'message-designs-'));
  process.chdir(tmpDir);
  process.env.NEXT_PUBLIC_APP_ENV = 'local';
  fs.mkdirSync(path.join(tmpDir, 'data'), { recursive: true });
  fs.writeFileSync(
    path.join(tmpDir, 'data', 'stores.json'),
    JSON.stringify([{ id: 'st0001', name: 'テスト店', owner_name: 'a', owner_email: 'a@example.com', reminder_template: { body_text: '前日の文' } }])
  );
  route = await import('@/app/api/stores/[storeId]/route');
});

afterAll(() => {
  process.chdir(originalCwd);
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

describe('PUT /api/stores/{storeId} の message_designs', () => {
  it('自由に作る: 送信用のメッセージを組み立てて保存する', async () => {
    const flex = buildStarterDesign('same_day', null, {});
    const res = await put({ message_designs: { same_day: { mode: 'flex', flex, payload: { type: 'text', text: '届いた payload は使わない' } } } });
    expect(res.status).toBe(200);
    const saved = read().message_designs as Record<string, { mode: string; payload: Record<string, unknown> }>;
    expect(saved.same_day.mode).toBe('flex');
    expect(saved.same_day.payload.type).toBe('flex');
    expect(JSON.stringify(saved.same_day.payload)).toContain('【予約当日メッセージ】');
    // ほかの項目は変えない
    expect(read().reminder_template).toEqual({ body_text: '前日の文' });
    expect(read().name).toBe('テスト店');
  });

  it('保存できない内容は 400（どの種類かが分かる日本語）', async () => {
    const res = await put({ message_designs: { follow: { mode: 'flex' } } });
    expect(res.status).toBe(400);
    expect(String(res.body.error)).toContain('フォローメッセージ');
    const res2 = await put({ message_designs: { before_time: { mode: 'simple', simple: { body_text: 5 } } } });
    expect(res2.status).toBe(400);
    expect(String(res2.body.error)).toContain('直前リマインダー');
  });

  it('当日だけ かんたん の文面を持てる。null で設定を消す', async () => {
    const res = await put({ message_designs: { same_day: { mode: 'simple', simple: { body_text: '当日の文' } } } });
    expect(res.status).toBe(200);
    expect(read().message_designs).toEqual({ same_day: { mode: 'simple', simple: { body_text: '当日の文' } } });
    const res2 = await put({ message_designs: null });
    expect(res2.status).toBe(200);
    expect(read().message_designs).toBeNull();
  });

  it('message_designs を送らない保存では、設定を変えない', async () => {
    await put({ message_designs: { same_day: { mode: 'simple', simple: { body_text: '当日の文' } } } });
    await put({ reminder_same_day_enabled: true });
    expect(read().message_designs).toEqual({ same_day: { mode: 'simple', simple: { body_text: '当日の文' } } });
  });
});
