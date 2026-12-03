/**
 * 予約のお知らせ（local = JSON）: 設定に従って、スタッフの LINE・メールへ送る
 */
import fs from 'fs';
import os from 'os';
import path from 'path';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

let tmpDir = '';
let originalCwd = '';
let svc: typeof import('@/lib/reservation-notify-service');
let digest: typeof import('@/lib/store-digest-service');
let repo: typeof import('@/lib/store-digest-repository');

const emails: Array<{ to: string; subject: string; body: string }> = [];
const pushes: Array<{ to: string; messages: Array<Record<string, unknown>> }> = [];
const senders = {
  sendEmail: async (p: { to: string; subject: string; body: string }) => {
    emails.push(p);
    return { ok: true };
  },
  pushLine: async (_token: string, to: string, messages: Array<Record<string, unknown>>) => {
    pushes.push({ to, messages });
    return { ok: to !== 'Ubroken', status: 200, body: '' };
  },
};
const reservation = { customer_name: '山田 花子', reservation_date: '2026-12-10', reservation_time: '14:00', menu_name: 'カット', line_user_id: 'Ucustomer' };
const origin = 'https://app.example.com';
const on = { channels: { email: true, line: true }, emails: ['owner@example.com'], reservation: { enabled: true } };

beforeAll(async () => {
  originalCwd = process.cwd();
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'reservation-notify-'));
  process.chdir(tmpDir);
  process.env.NEXT_PUBLIC_APP_ENV = 'local';
  fs.mkdirSync(path.join(tmpDir, 'data'), { recursive: true });
  fs.writeFileSync(path.join(tmpDir, 'data', 'stores.json'), JSON.stringify([
    { id: 'st0001', name: 'A店', line_channel_access_token: 'token-a' },
    { id: 'st0002', name: 'B店', line_channel_access_token: 'token-b' },
  ]));
  svc = await import('@/lib/reservation-notify-service');
  digest = await import('@/lib/store-digest-service');
  repo = await import('@/lib/store-digest-repository');
  await repo.upsertDigestStaff('st0001', 'Ustaff1', '佐藤');
  await repo.upsertDigestStaff('st0001', 'Ustaff2', '鈴木');
}, 120000);

afterAll(() => {
  process.chdir(originalCwd);
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

beforeEach(() => {
  emails.length = 0;
  pushes.length = 0;
});

describe('予約のお知らせ（local）', () => {
  it('設定の無い店舗・OFF の店舗には送らない', async () => {
    const r = await svc.notifyReservationEvent({ storeId: 'st0002', kind: 'created', reservation, origin }, senders);
    expect(r.skipped).toBe('off');
    expect((await digest.saveDigestSettings('st0001', { ...on, reservation: { enabled: false } })).ok).toBe(true);
    await svc.notifyReservationEvent({ storeId: 'st0001', kind: 'created', reservation, origin }, senders);
    expect(emails).toHaveLength(0);
    expect(pushes).toHaveLength(0);
  });

  it('ON の店舗: メールと、登録済みのスタッフ全員の LINE に送る', async () => {
    await digest.saveDigestSettings('st0001', on);
    const r = await svc.notifyReservationEvent({ storeId: 'st0001', kind: 'created', reservation, origin }, senders);
    expect(r).toMatchObject({ email_sent: 1, line_sent: 2, failed_count: 0 });
    expect(emails[0].to).toBe('owner@example.com');
    expect(pushes.map((p) => p.to)).toEqual(['Ustaff1', 'Ustaff2']);
    const text = String(pushes[0].messages[0].text);
    expect(text).toContain('山田 花子 様');
    expect(text).toContain(`${origin}/st0001/admin?tab=calendar`);
  });

  it('項目ごとに止められる', async () => {
    await digest.saveDigestSettings('st0001', { ...on, reservation: { enabled: true, cancelled: false } });
    expect((await svc.notifyReservationEvent({ storeId: 'st0001', kind: 'cancelled', reservation, origin }, senders)).skipped).toBe('off');
    expect((await svc.notifyReservationEvent({ storeId: 'st0001', kind: 'changed', reservation, before: reservation, origin }, senders)).line_sent).toBe(2);
  });

  it('ほかの仕組みがメールを送っているときは、LINE だけ', async () => {
    await digest.saveDigestSettings('st0001', on);
    const r = await svc.notifyReservationEvent({ storeId: 'st0001', kind: 'created', reservation, origin, skipEmail: true }, senders);
    expect(r).toMatchObject({ email_sent: 0, line_sent: 2 });
    expect(emails).toHaveLength(0);
  });

  it('夜間は LINE で知らせない: LINE は送らず、メールは送る。昼は LINE も送る。テスト送信は時間帯を見ない', async () => {
    await digest.saveDigestSettings('st0001', { ...on, reservation: { enabled: true, quiet: { enabled: true, start: 22, end: 8 } } });
    // JST 2026-12-10 23:30
    const night = await svc.notifyReservationEvent({ storeId: 'st0001', kind: 'created', reservation, origin, now: new Date('2026-12-10T14:30:00Z') }, senders);
    expect(night).toMatchObject({ email_sent: 1, line_sent: 0, quiet: true });
    expect(pushes).toHaveLength(0);
    // JST 2026-12-10 12:00
    const noon = await svc.notifyReservationEvent({ storeId: 'st0001', kind: 'created', reservation, origin, now: new Date('2026-12-10T03:00:00Z') }, senders);
    expect(noon.line_sent).toBe(2);
    const test = await svc.sendReservationNotifyTest('st0001', origin, new Date('2026-12-10T14:30:00Z'), senders);
    expect(test.ok && test.value.line_sent).toBe(2);
    await digest.saveDigestSettings('st0001', on);
  });

  it('予約した本人がスタッフのときは、その人には送らない', async () => {
    await svc.notifyReservationEvent({ storeId: 'st0001', kind: 'created', reservation: { ...reservation, line_user_id: 'Ustaff1' }, origin }, senders);
    expect(pushes.map((p) => p.to)).toEqual(['Ustaff2']);
  });

  it('送信に失敗しても例外を投げない', async () => {
    const broken = { sendEmail: async () => { throw new Error('boom'); }, pushLine: async () => { throw new Error('boom'); } };
    const r = await svc.notifyReservationEvent({ storeId: 'st0001', kind: 'created', reservation, origin }, broken);
    expect(r).toMatchObject({ email_sent: 0, line_sent: 0, failed_count: 3 });
  });

  it('テスト送信: お知らせが OFF でも、保存済みの送り先へ送る。送り先が無ければ 400', async () => {
    await digest.saveDigestSettings('st0001', { ...on, reservation: { enabled: false } });
    const r = await svc.sendReservationNotifyTest('st0001', origin, new Date('2026-12-03T03:00:00Z'), senders);
    expect(r.ok && r.value.line_sent).toBe(2);
    expect(emails[0].subject).toContain('テスト');
    const none = await svc.sendReservationNotifyTest('st0002', origin, new Date(), senders);
    expect(none.ok).toBe(false);
  });
});

describe('ホーム画面に追加する設定の API（local）', () => {
  it('店舗名の入った設定を返す。形のおかしい店舗 ID は 404', async () => {
    const { GET } = await import('@/app/api/stores/[storeId]/app-manifest/route');
    const res = await GET(new Request('http://localhost/api/stores/st0001/app-manifest'), { params: Promise.resolve({ storeId: 'st0001' }) });
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.name).toBe('A店 予約管理');
    expect(json.start_url).toBe('/st0001/admin');
    // 店舗名のほかは返さない（LINE のトークンなど）
    expect(JSON.stringify(json)).not.toContain('token-a');
    const bad = await GET(new Request('http://localhost/api/stores/BAD/app-manifest'), { params: Promise.resolve({ storeId: '../x' }) });
    expect(bad.status).toBe(404);
  });
});
