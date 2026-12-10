/**
 * 来店 QR（ローカル JSON モード）の結合テスト
 * 一時ディレクトリを cwd にして data/ を隔離する（プロジェクトの data/ には触れない）
 *
 * - QR の作成・変更・設定（LINE 以外の URL は登録できない / 他店舗の QR は触れない）
 * - 読み取り: 1 人 1 日 1 回だけ記録、来店として数える（その日の来店履歴があれば足さない）
 * - 自動配信「来店 QR を読んだ N 日後」の対象
 */
import fs from 'fs';
import os from 'os';
import path from 'path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

let tmpDir = '';
let originalCwd = '';
let service: typeof import('@/lib/visit-qr-service');
let repo: typeof import('@/lib/visit-qr-repository');
let publicRoute: typeof import('@/app/api/checkin/[storeId]/route');
let listRoute: typeof import('@/app/api/stores/[storeId]/visit-qr/route');
let automation: typeof import('@/lib/broadcast-automation-service');

const ORIGIN = 'http://localhost';
const STORE = 'st0001';
const OTHER = 'st0002';
const LIFF = '1234567890-AbCdEfGh';
const POINT = 'https://u.lin.ee/Abc123';

const dataFile = (name: string) => path.join(tmpDir, 'data', name);
const readJson = (name: string): any[] => (fs.existsSync(dataFile(name)) ? JSON.parse(fs.readFileSync(dataFile(name), 'utf-8')) : []);

beforeAll(async () => {
  originalCwd = process.cwd();
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'visit-qr-'));
  process.chdir(tmpDir);
  process.env.NEXT_PUBLIC_APP_ENV = 'local';
  fs.mkdirSync(path.join(tmpDir, 'data'), { recursive: true });
  fs.writeFileSync(dataFile('stores.json'), JSON.stringify([{ id: STORE, name: 'A店' }, { id: OTHER, name: 'B店' }]));
  service = await import('@/lib/visit-qr-service');
  repo = await import('@/lib/visit-qr-repository');
  publicRoute = await import('@/app/api/checkin/[storeId]/route');
  listRoute = await import('@/app/api/stores/[storeId]/visit-qr/route');
  automation = await import('@/lib/broadcast-automation-service');
}, 120000);

afterAll(() => {
  process.chdir(originalCwd);
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

describe('来店 QR の作成と設定', () => {
  it('LIFF ID を保存すると、QR の中身（LIFF の URL）ができる', async () => {
    const created = await service.createVisitQr(STORE, { name: 'レジ横', point_url: POINT });
    expect(created.ok).toBe(true);
    if (!created.ok) return;
    expect(created.data.status).toBe('no_liff');
    expect(created.data.qr_url).toBeNull();

    expect((await service.saveVisitQrSettings(STORE, { liff_id: 'おかしい' })).ok).toBe(false);
    expect((await service.saveVisitQrSettings(STORE, { liff_id: LIFF })).ok).toBe(true);
    const overview = await service.getVisitQrOverview(STORE, ORIGIN);
    expect(overview.liff_id).toBe(LIFF);
    expect(overview.endpoint_url).toBe(`${ORIGIN}/checkin/${STORE}`);
    expect(overview.codes[0].qr_url).toBe(`https://liff.line.me/${LIFF}?c=${created.data.code}`);
    expect(overview.codes[0].status).toBe('ok');
  });

  it('LINE 以外の URL は登録できない。名前は必須', async () => {
    expect(await service.createVisitQr(STORE, { name: '受付', point_url: 'https://example.com/x' })).toMatchObject({ ok: false, status: 400 });
    expect(await service.createVisitQr(STORE, { name: '' })).toMatchObject({ ok: false, status: 400 });
  });

  it('他店舗の QR は変えられない', async () => {
    const [qr] = await repo.listVisitQrCodes(STORE);
    expect(await service.editVisitQr(OTHER, qr.id, { name: 'x' })).toMatchObject({ ok: false, status: 404 });
    expect(await repo.listVisitQrCodes(OTHER)).toEqual([]);
  });

  it('一覧の API は、local では認証なしで返る（LINE ユーザー ID は返さない）', async () => {
    const res = await listRoute.GET(new Request(`${ORIGIN}/api/stores/${STORE}/visit-qr`), { params: Promise.resolve({ storeId: STORE }) });
    expect(res.status).toBe(200);
    expect(JSON.stringify(await res.json())).not.toContain('line_user_id');
  });
});

describe('来店 QR の読み取り', () => {
  const checkin = (storeId: string, body: Record<string, unknown>) =>
    publicRoute.POST(new Request(`${ORIGIN}/api/checkin/${storeId}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }), { params: Promise.resolve({ storeId }) });

  it('最初の画面には、店舗名と LIFF ID だけを返す', async () => {
    const res = await publicRoute.GET(new Request(`${ORIGIN}/api/checkin/${STORE}`), { params: Promise.resolve({ storeId: STORE }) });
    expect(await res.json()).toEqual({ store_name: 'A店', liff_id: LIFF });
  });

  it('読むと記録され、顧客ができ、来店 1 回として数える。ショップカードの URL を返す', async () => {
    const [qr] = await repo.listVisitQrCodes(STORE);
    const res = await checkin(STORE, { code: qr.code, line_user_id: 'U_a' });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ already: false, point_url: POINT, store_name: 'A店' });

    const customers = readJson('customers.json').filter((c) => c.line_user_id === 'U_a');
    expect(customers).toHaveLength(1);
    expect(customers[0].total_visits).toBe(1);
    expect(customers[0].line_friend_only).not.toBe(true);
    const visits = readJson('customer_visits.json').filter((v) => v.customer_id === customers[0].id);
    expect(visits).toHaveLength(1);
    expect(visits[0].visit_type).toBe('walk_in');
    expect(visits[0].treatment_notes).toBe('来店QR（レジ横）');
    expect((await repo.listVisitQrCodes(STORE))[0].scan_count).toBe(1);
  });

  it('同じ日の 2 回目は記録を増やさない（URL は返す）', async () => {
    const [qr] = await repo.listVisitQrCodes(STORE);
    const res = await checkin(STORE, { code: qr.code, line_user_id: 'U_a' });
    expect(await res.json()).toMatchObject({ already: true, point_url: POINT });
    expect((await repo.listVisitQrScans(STORE)).filter((s) => s.line_user_id === 'U_a')).toHaveLength(1);
    expect(readJson('customer_visits.json')).toHaveLength(1);
    expect((await repo.listVisitQrCodes(STORE))[0].scan_count).toBe(1);
  });

  it('その日の来店履歴がすでにある人（予約して来た人）は、来店を足さない', async () => {
    const today = new Date(Date.now() + 9 * 3600 * 1000).toISOString().slice(0, 10);
    const customers = readJson('customers.json');
    customers.push({ id: 'c_b', store_id: STORE, name: '予約 済', line_user_id: 'U_b', total_visits: 1, tags: [] });
    fs.writeFileSync(dataFile('customers.json'), JSON.stringify(customers));
    const visits = readJson('customer_visits.json');
    visits.push({ id: 'v_b', customer_id: 'c_b', store_id: STORE, reservation_id: 'r1', visit_date: today, visit_type: 'reservation', amount: 5000 });
    fs.writeFileSync(dataFile('customer_visits.json'), JSON.stringify(visits));

    const [qr] = await repo.listVisitQrCodes(STORE);
    expect((await checkin(STORE, { code: qr.code, line_user_id: 'U_b' })).status).toBe(200);
    expect(readJson('customer_visits.json').filter((v) => v.customer_id === 'c_b')).toHaveLength(1);
    expect((await repo.listVisitQrScans(STORE)).some((s) => s.customer_id === 'c_b')).toBe(true);
  });

  it('形のおかしい合言葉・他店舗の合言葉・本人確認なし・停止中は記録しない', async () => {
    const [qr] = await repo.listVisitQrCodes(STORE);
    expect((await checkin(STORE, { code: 'zzzzzzzz', line_user_id: 'U_c' })).status).toBe(404);
    expect((await checkin(OTHER, { code: qr.code, line_user_id: 'U_c' })).status).toBe(404);
    expect((await checkin(STORE, { code: qr.code })).status).toBe(401);
    await service.editVisitQr(STORE, qr.id, { active: false });
    expect((await checkin(STORE, { code: qr.code, line_user_id: 'U_c' })).status).toBe(410);
    await service.editVisitQr(STORE, qr.id, { active: true });
    expect((await repo.listVisitQrScans(STORE)).some((s) => s.line_user_id === 'U_c')).toBe(false);
  });

  it('最近の読み取りにはお客様の名前が付き、お客様ごとの履歴を読める（LINE ユーザー ID は返さない）', async () => {
    const overview = await service.getVisitQrOverview(STORE, ORIGIN);
    expect(overview.recent.find((r) => r.customer_id === 'c_b')?.customer_name).toBe('予約 済');
    const scansRoute = await import('@/app/api/stores/[storeId]/visit-qr/scans/route');
    const get = (storeId: string, q: string) => scansRoute.GET(new Request(`${ORIGIN}/api/stores/${storeId}/visit-qr/scans${q}`), { params: Promise.resolve({ storeId }) });
    const res = await get(STORE, '?customer_id=c_b');
    const json = await res.json();
    expect(json.scans).toHaveLength(1);
    expect(json.scans[0].qr_name).toBe('レジ横');
    expect(json.has_more).toBe(false);
    expect(JSON.stringify(json)).not.toContain('U_b');
    // 他店舗からは見えない・お客様の指定が無ければ 400
    expect((await (await get(OTHER, '?customer_id=c_b')).json()).scans).toEqual([]);
    expect((await get(STORE, '')).status).toBe(400);
  });

  it('ショップカードの URL が無い QR は、記録だけ（URL は null）', async () => {
    const created = await service.createVisitQr(STORE, { name: '受付' });
    if (!created.ok) throw new Error('作成に失敗');
    const res = await checkin(STORE, { code: created.data.code, line_user_id: 'U_d' });
    expect(await res.json()).toMatchObject({ already: false, point_url: null });
  });
});

describe('自動配信「来店 QR を読んだ N 日後」', () => {
  it('読んだ日から N 日たった人だけが対象になる', async () => {
    const now = new Date();
    const day = (n: number) => new Date(now.getTime() + 9 * 3600 * 1000 + n * 86400000).toISOString().slice(0, 10);
    // U_a・U_b・U_d は今日読んだ。3 日後の判定なら対象、今日の判定では対象外
    const trigger = { type: 'checkin', days_after: 3, qr_ids: [] };
    const today = await automation.previewAutomation(STORE, null, { trigger, audience: {}, resend_after_days: null } as any, now);
    expect(today.ok && today.value.count).toBe(0);
    const later = await automation.previewAutomation(STORE, null, { trigger, audience: {}, resend_after_days: null } as any, new Date(now.getTime() + 3 * 86400000));
    expect(later.ok && later.value.count).toBe(3);
    expect(later.ok && later.value.trigger).toBe('来店 QR を読んだ 3 日後');
    // 期間を過ぎた読み取りには送らない
    const tooLate = await automation.previewAutomation(STORE, null, { trigger, audience: {}, resend_after_days: null } as any, new Date(now.getTime() + 30 * 86400000));
    expect(tooLate.ok && tooLate.value.count).toBe(0);
    expect(day(0)).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });

  it('QR を選ぶと、その QR を読んだ人だけ', async () => {
    const codes = await repo.listVisitQrCodes(STORE);
    const uketsuke = codes.find((c) => c.name === '受付');
    const r = await automation.previewAutomation(STORE, null, { trigger: { type: 'checkin', days_after: 1, qr_ids: [uketsuke!.id] }, audience: {}, resend_after_days: null } as any, new Date(Date.now() + 86400000));
    expect(r.ok && r.value.count).toBe(1);
  });
});
