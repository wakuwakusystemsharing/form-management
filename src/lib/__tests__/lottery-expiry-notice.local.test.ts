/**
 * 抽選の当選の「期限前のお知らせ」の見回り（local。push は差し替える）
 */
import fs from 'fs';
import os from 'os';
import path from 'path';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

let tmpDir = '';
let originalCwd = '';
let service: typeof import('@/lib/lottery-expiry-notice-service');

const now = new Date('2026-09-10T03:00:00Z');
const push = vi.fn();

const entry = (id: string, over: Record<string, unknown> = {}) => ({
  id, lottery_form_id: 'f1', store_id: 'st0001', line_user_id: `U${id}`, line_display_name: id, line_friend_flag: null, customer_id: null,
  prize_id: 'a', prize_name: 'A賞', is_win: true, is_consolation: false, redeem_code: 'ABC234', qr_token: null, expires_at: '2026-09-12T14:59:59.999Z',
  status: 'drawn', redeemed_at: null, redeemed_by: null, redeemed_note: null, answers: null, message_sent: false, push_sent: false,
  user_agent: null, entered_at: '2026-09-01T03:00:00Z', created_at: '2026-09-01T03:00:00Z', updated_at: '2026-09-01T03:00:00Z',
  ...over,
});
const form = (id: string, notice: unknown) => ({
  id, store_id: 'st0001', status: 'active',
  config: { basic_info: { title: `くじ${id}`, liff_id: 'liff' }, prizes: [{ id: 'a', name: 'A賞', probability: 10, stock: null }], messages: notice ? { expiry_notice: notice } : {} },
});

function seed(entries: unknown[]) {
  fs.writeFileSync(path.join(tmpDir, 'data', 'lottery_entries.json'), JSON.stringify(entries));
}
const readEntries = () => JSON.parse(fs.readFileSync(path.join(tmpDir, 'data', 'lottery_entries.json'), 'utf-8')) as Array<Record<string, unknown>>;

beforeAll(async () => {
  originalCwd = process.cwd();
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lottery-expiry-'));
  process.chdir(tmpDir);
  process.env.NEXT_PUBLIC_APP_ENV = 'local';
  fs.mkdirSync(path.join(tmpDir, 'data'), { recursive: true });
  fs.writeFileSync(path.join(tmpDir, 'data', 'stores.json'), JSON.stringify([{ id: 'st0001', name: 'サンプル店', line_channel_access_token: 'tok' }]));
  fs.writeFileSync(path.join(tmpDir, 'data', 'lottery_forms.json'), JSON.stringify([
    form('f1', { enabled: true, days_before: 3 }),
    form('f2', null),
  ]));
  service = await import('@/lib/lottery-expiry-notice-service');
}, 120000);

afterAll(() => {
  process.chdir(originalCwd);
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

beforeEach(() => {
  push.mockReset();
  push.mockResolvedValue({ ok: true, status: 200, body: '' });
});

describe('runLotteryExpiryNotices', () => {
  it('ON のフォームの、期限が近い引換前の当選にだけ送る。2 回目は送らない', async () => {
    seed([
      entry('1'),
      entry('2', { status: 'redeemed' }),
      entry('3', { expires_at: '2026-09-30T14:59:59.999Z' }),
      entry('4', { lottery_form_id: 'f2' }), // OFF のフォーム
      entry('5', { expires_at: null }),
    ]);
    const first = await service.runLotteryExpiryNotices({ now, push });
    expect(first).toMatchObject({ checked: 1, sent: 1, failed: 0 });
    expect(push).toHaveBeenCalledTimes(1);
    expect(push.mock.calls[0][0]).toBe('tok');
    expect(push.mock.calls[0][1]).toBe('U1');
    expect(JSON.stringify(push.mock.calls[0][2])).toContain('2026/09/12');
    expect(readEntries().find((e) => e.id === '1')!.expiry_notified_at).toBe(now.toISOString());
    const second = await service.runLotteryExpiryNotices({ now, push });
    expect(second).toMatchObject({ checked: 0, sent: 0 });
    expect(push).toHaveBeenCalledTimes(1);
  });

  it('送れなかった当選にも、送り直さない（先に確保してから送る）', async () => {
    seed([entry('1')]);
    push.mockResolvedValue({ ok: false, status: 500, body: 'x' });
    expect(await service.runLotteryExpiryNotices({ now, push })).toMatchObject({ checked: 1, sent: 0, failed: 1 });
    await service.runLotteryExpiryNotices({ now, push });
    expect(push).toHaveBeenCalledTimes(1);
  });

  it('フォームを指定すると、そのフォームだけを見る。local は push を渡さなければ送らない', async () => {
    seed([entry('1'), entry('9', { lottery_form_id: 'f2' })]);
    expect(await service.runLotteryExpiryNotices({ now, push, formId: 'f2' })).toMatchObject({ checked: 0, sent: 0 });
    expect(await service.runLotteryExpiryNotices({ now })).toMatchObject({ checked: 0, sent: 0 });
    expect(await service.runLotteryExpiryNotices({ now, push, formId: 'f1' })).toMatchObject({ sent: 1 });
  });
});
