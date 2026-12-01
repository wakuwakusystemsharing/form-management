/**
 * メニュー変更フォーム（POST /api/reservations/change-menu の中身）と、メニュー / オプションごとの枠数。
 * 一時ディレクトリを cwd にして data/ を隔離する（プロジェクトの data/ には触れない）
 */
import fs from 'fs';
import os from 'os';
import path from 'path';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

let tmpDir = '';
let originalCwd = '';
let service: typeof import('@/lib/reservation-change-service');

const NOW = new Date('2026-11-20T10:00:00+09:00');
const file = () => path.join(tmpDir, 'data', 'reservations.json');
const read = () => JSON.parse(fs.readFileSync(file(), 'utf-8')) as Array<Record<string, any>>;

const menu = (id: string, name: string) => ({ menu_id: id, menu_name: name, price: 5000, duration: 60 });
const option = (id: string, name: string) => ({ option_id: id, option_name: name, price: 500, duration: 0 });
const row = (id: string, user: string, date: string, time: string, menus: unknown[], options: unknown[] = [], status = 'confirmed') => ({
  id,
  store_id: 'st0001',
  form_id: 'form1',
  line_user_id: user,
  customer_name: 'テスト',
  selected_menus: menus,
  selected_options: options,
  menu_name: (menus[0] as { menu_name: string }).menu_name,
  reservation_date: date,
  reservation_time: time,
  status,
  customer_info: { total_duration: 60, total_price: 5000 },
  created_at: '2026-11-19T03:00:00.000Z',
  updated_at: '2026-11-19T03:00:00.000Z',
});

const seed = () =>
  fs.writeFileSync(
    file(),
    JSON.stringify([
      // 11/25 14:00: ほかのお客様が「個室」を予約済み（枠数 1）
      row('other_room', 'U_other', '2026-11-25', '14:00', [menu('room', '個室コース')]),
      // 自分の予約（カット。枠数なし）
      row('mine_cut', 'U_me', '2026-11-25', '14:00', [menu('cut', 'カット')]),
      // 11/26 14:00: 「個室」が 2 件（店舗が管理画面から重ねて入れた）。うち 1 件が自分
      row('other_room2', 'U_other', '2026-11-26', '14:00', [menu('room', '個室コース')]),
      row('mine_room', 'U_me', '2026-11-26', '14:00', [menu('room', '個室コース')]),
      // 11/27 14:00: 「個室」はキャンセル済みだけ / パッチテスト（オプション。枠数 1）は予約済み
      row('cancelled_room', 'U_other', '2026-11-27', '14:00', [menu('room', '個室コース')], [], 'cancelled'),
      row('other_patch', 'U_other', '2026-11-27', '14:00', [menu('cut', 'カット')], [option('patch', 'パッチテスト')]),
      row('mine_cut2', 'U_me', '2026-11-27', '14:00', [menu('cut', 'カット')]),
    ])
  );

const change = (reservationId: string, menus: unknown[], options: unknown[] = [], extra: Record<string, unknown> = {}) =>
  service.changeReservationMenu({
    reservationId,
    storeId: 'st0001',
    lineUserId: 'U_me',
    selectedMenus: menus,
    selectedOptions: options,
    totalDuration: 60,
    totalPrice: 5000,
    now: NOW,
    ...extra,
  });

beforeAll(async () => {
  originalCwd = process.cwd();
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'change-menu-capacity-'));
  process.chdir(tmpDir);
  process.env.NEXT_PUBLIC_APP_ENV = 'local';
  fs.mkdirSync(path.join(tmpDir, 'data'), { recursive: true });
  fs.writeFileSync(
    path.join(tmpDir, 'data', 'forms_st0001.json'),
    JSON.stringify([
      {
        id: 'form1',
        store_id: 'st0001',
        config: {
          form_type: 'line',
          basic_info: { form_name: 'テスト', store_name: 'テスト店', liff_id: '' },
          calendar_settings: { booking_mode: 'calendar', time_interval: 60 },
          menu_structure: {
            categories: [
              {
                id: 'cat1',
                name: 'メニュー',
                menus: [
                  { id: 'room', name: '個室コース', price: 5000, duration: 60, capacity_enabled: true, capacity_count: 1 },
                  {
                    id: 'cut',
                    name: 'カット',
                    price: 5000,
                    duration: 60,
                    options: [{ id: 'patch', name: 'パッチテスト', price: 500, duration: 0, capacity_enabled: true, capacity_count: 1 }],
                  },
                ],
                options: [],
              },
            ],
          },
        },
      },
    ])
  );
  service = await import('@/lib/reservation-change-service');
}, 120000);

beforeEach(seed);

afterAll(() => {
  process.chdir(originalCwd);
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

describe('メニュー変更フォームとメニューごとの枠数', () => {
  it('枠数に達しているメニューには、いまの時間のままでは変えられない（予約は書き換えない）', async () => {
    const result = await change('mine_cut', [menu('room', '個室コース')]);
    expect(result).toMatchObject({ ok: false, status: 409, code: 'slot_taken' });
    expect(read().find((r) => r.id === 'mine_cut')?.selected_menus[0].menu_id).toBe('cut');
  });

  it('日時を選び直して、空いている時間なら変えられる。埋まっている時間は選び直しても不可', async () => {
    const taken = await change('mine_cut2', [menu('room', '個室コース')], [], { date: '2026-11-25', time: '14:00' });
    expect(taken).toMatchObject({ ok: false, status: 409, code: 'slot_taken' });
    const free = await change('mine_cut', [menu('room', '個室コース')], [], { date: '2026-11-25', time: '16:00' });
    expect(free.ok).toBe(true);
    const saved = read().find((r) => r.id === 'mine_cut');
    expect(saved?.selected_menus[0].menu_id).toBe('room');
    expect(saved?.reservation_time).toBe('16:00');
  });

  it('キャンセル済みの予約は数えない', async () => {
    const result = await change('mine_cut2', [menu('room', '個室コース')]);
    expect(result.ok).toBe(true);
  });

  it('オプションの枠数も見る', async () => {
    const result = await change('mine_cut2', [menu('cut', 'カット')], [option('patch', 'パッチテスト')]);
    expect(result).toMatchObject({ ok: false, status: 409, code: 'slot_taken' });
  });

  it('いまの予約がもう持っているメニューは、日時がそのままなら数え直さない', async () => {
    // 個室が 2 件重なっている（枠数 1 を超えている）が、自分の予約のメニューはそのまま → 通す
    const result = await change('mine_room', [menu('room', '個室コース')], [], { message: 'よろしくお願いします' });
    expect(result.ok).toBe(true);
  });

  it('枠数を設定していないメニューへの変更は今までどおり', async () => {
    const result = await change('mine_room', [menu('cut', 'カット')]);
    expect(result.ok).toBe(true);
    expect(read().find((r) => r.id === 'mine_room')?.selected_menus[0].menu_id).toBe('cut');
  });
});
