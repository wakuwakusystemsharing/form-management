/**
 * 抽選の引換（PATCH /api/stores/{storeId}/lotteries/entries/{entryId}）: 使える日の開始より前は引換できない（local）
 */
import fs from 'fs';
import os from 'os';
import path from 'path';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

let tmpDir = '';
let originalCwd = '';
let route: typeof import('@/app/api/stores/[storeId]/lotteries/entries/[entryId]/route');

const entry = (id: string, prizeId: string, enteredAt: string) => ({
  id, lottery_form_id: 'f1', store_id: 'st0001', line_user_id: `U${id}`, line_display_name: id, line_friend_flag: null, customer_id: null,
  prize_id: prizeId, prize_name: '賞', is_win: true, is_consolation: false, redeem_code: `CODE${id}`.slice(0, 6).toUpperCase(), qr_token: null, expires_at: null,
  status: 'drawn', redeemed_at: null, redeemed_by: null, redeemed_note: null, answers: null, message_sent: false, push_sent: false,
  user_agent: null, entered_at: enteredAt, created_at: enteredAt, updated_at: enteredAt,
});

beforeAll(async () => {
  originalCwd = process.cwd();
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lottery-valid-from-'));
  process.chdir(tmpDir);
  process.env.NEXT_PUBLIC_APP_ENV = 'local';
  fs.mkdirSync(path.join(tmpDir, 'data'), { recursive: true });
  fs.writeFileSync(path.join(tmpDir, 'data', 'lottery_forms.json'), JSON.stringify([{
    id: 'f1', store_id: 'st0001', status: 'active',
    config: {
      basic_info: { title: 'くじ', liff_id: 'liff' },
      prizes: [
        { id: 'a', name: 'A賞', probability: 10, stock: null, valid_from_days: 1 },
        { id: 'b', name: 'B賞', probability: 10, stock: null },
      ],
    },
  }]));
  const now = new Date().toISOString();
  const threeDaysAgo = new Date(Date.now() - 3 * 24 * 60 * 60 * 1000).toISOString();
  fs.writeFileSync(path.join(tmpDir, 'data', 'lottery_entries.json'), JSON.stringify([
    entry('1', 'a', now),          // 今日当選・翌日から使える → まだ引換できない
    entry('2', 'a', threeDaysAgo), // 3 日前に当選 → 引換できる
    entry('3', 'b', now),          // 設定の無い賞品 → 当選した日から引換できる
  ]));
  route = await import('@/app/api/stores/[storeId]/lotteries/entries/[entryId]/route');
}, 120000);

afterAll(() => {
  process.chdir(originalCwd);
  fs.rmSync(tmpDir, { recursive: true, force: true });
  vi.restoreAllMocks();
});

const redeem = (entryId: string) =>
  route.PATCH(
    new Request(`http://localhost/api/stores/st0001/lotteries/entries/${entryId}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'redeem' }) }),
    { params: Promise.resolve({ storeId: 'st0001', entryId }) }
  );

describe('引換: 使える日の開始', () => {
  it('使える日の開始より前の当選は、引換できない（理由にいつから使えるかを出す）', async () => {
    const res = await redeem('1');
    expect(res.status).toBe(400);
    expect((await res.json()).error).toMatch(/^この賞品は \d{4}\/\d{2}\/\d{2} から使えます/);
  });

  it('使える日になった当選・設定の無い賞品は、今までどおり引換できる', async () => {
    const late = await redeem('2');
    expect(late.status).toBe(200);
    expect((await late.json()).status).toBe('redeemed');
    const plain = await redeem('3');
    expect(plain.status).toBe(200);
  });
});
