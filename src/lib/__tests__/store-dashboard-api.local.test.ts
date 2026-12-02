/**
 * ダッシュボードの API（ローカル JSON モード）
 * 一時ディレクトリを cwd にして data/ を隔離する（プロジェクトの data/ には触れない）
 */
import fs from 'fs';
import os from 'os';
import path from 'path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { addDays, jstToday } from '@/lib/reservation-calendar';

let tmpDir = '';
let originalCwd = '';
let route: typeof import('@/app/api/stores/[storeId]/dashboard/route');

const today = jstToday();

const row = (id: string, storeId: string, date: string, time: string, extra: Record<string, unknown> = {}) => ({
  id,
  store_id: storeId,
  form_id: 'form1',
  customer_name: `お客様 ${id}`,
  customer_phone: `090-${id}`,
  selected_menus: [{ menu_name: 'カット', price: 4000 }],
  reservation_date: date,
  reservation_time: time,
  status: 'confirmed',
  ...extra,
});

const get = async (storeId: string, query = '') => {
  const res = await route.GET(new Request(`http://localhost/api/stores/${storeId}/dashboard${query}`), { params: Promise.resolve({ storeId }) });
  return { status: res.status, body: await res.json() };
};

beforeAll(async () => {
  originalCwd = process.cwd();
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'store-dashboard-'));
  process.chdir(tmpDir);
  process.env.NEXT_PUBLIC_APP_ENV = 'local';
  const data = path.join(tmpDir, 'data');
  fs.mkdirSync(data, { recursive: true });
  fs.writeFileSync(path.join(data, 'stores.json'), JSON.stringify([{ id: 'st0001', name: 'テスト店', line_channel_access_token: 'secret-token' }, { id: 'st0002', name: '別の店' }]));
  fs.writeFileSync(
    path.join(data, 'reservations.json'),
    JSON.stringify([
      row('a', 'st0001', today, '10:00', { customer_id: 'c1' }),
      row('b', 'st0001', today, '09:00', { status: 'pending' }),
      row('c', 'st0001', today, '11:00', { status: 'cancelled' }),
      row('d', 'st0001', addDays(today, 1), '13:00'),
      row('e', 'st0001', addDays(today, 8), '13:00'),
      row('x', 'st0002', today, '10:00'),
    ])
  );
  fs.writeFileSync(
    path.join(data, 'customers.json'),
    JSON.stringify([{ id: 'c1', store_id: 'st0001', name: '常連', total_visits: 12, total_spent: 80000, allergies: 'ジアミン', line_user_id: 'U-secret' }])
  );
  fs.writeFileSync(path.join(data, 'customer_visits.json'), JSON.stringify([{ id: 'v1', customer_id: 'c1', store_id: 'st0001', visit_date: addDays(today, -30), next_visit_note: '襟足は短め', next_visit_note_acknowledged_at: null }]));
  route = await import('@/app/api/stores/[storeId]/dashboard/route');
}, 120000);

afterAll(() => {
  process.chdir(originalCwd);
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

describe('GET /api/stores/{storeId}/dashboard', () => {
  it('今日の予約（時刻順・キャンセルを除く）と、しるし・申し送りを返す', async () => {
    const { status, body } = await get('st0001');
    expect(status).toBe(200);
    expect(body.date).toBe(today);
    expect(body.today.rows.map((r: { reservation_id: string }) => r.reservation_id)).toEqual(['b', 'a']);
    const a = body.today.rows[1];
    expect(a.marks).toContain('vip');
    expect(a.caution).toBe(true);
    expect(a.note).toBe('襟足は短め');
    expect(body.today.rows[0].status).toBe('pending');
    expect(body.pending).toBe(1);
  });

  it('明日からの 1 週間と今月の数字を返す。他の店舗の予約は数えない', async () => {
    const { body } = await get('st0001');
    expect(body.week.length).toBe(7);
    expect(body.week[0].count).toBe(1);
    expect(body.week.reduce((n: number, w: { count: number }) => n + w.count, 0)).toBe(1);
    expect(body.month.reservations).toBe(2);
    expect(body.month.cancelled).toBe(1);
  });

  it('注意の中身・LINE のユーザー ID・店舗の鍵は返さない', async () => {
    const text = JSON.stringify((await get('st0001')).body);
    expect(text).not.toContain('ジアミン');
    expect(text).not.toContain('U-secret');
    expect(text).not.toContain('secret-token');
  });

  it('notes=0 のときは申し送りを載せない', async () => {
    const { body } = await get('st0001', '?notes=0');
    expect(body.today.rows[1].note).toBeNull();
  });

  it('無い店舗は 404', async () => {
    expect((await get('nostore')).status).toBe(404);
  });
});
