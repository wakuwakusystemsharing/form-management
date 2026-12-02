/**
 * 店舗側手動予約フォームからの登録と「同一ユーザーの同時予約数の上限」（ローカル JSON モード）
 * 一時ディレクトリを cwd にして data/ を隔離する（プロジェクトの data/ には触れない）
 *
 * - お客様のフォーム: 予約フォームの上限で止まる（今までどおり）
 * - 手動予約フォーム: 予約フォームの上限は使わず、手動予約用の上限（未設定 = 制限なし）で見る
 * - ログインを確認できない manual_entry は、手動予約の設定を使えない
 */
import fs from 'fs';
import os from 'os';
import path from 'path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

let tmpDir = '';
let originalCwd = '';
let reservationRoute: typeof import('@/app/api/reservations/route');
let auth: typeof import('@/lib/manual-form-auth');

const ORIGIN = 'http://localhost';
const STORE = 'st0001';
const dataFile = (name: string) => path.join(tmpDir, 'data', name);

// 上限は「これからの予約」を数えるので、テストの日付は実行日より先にする
const futureDate = (days: number) => {
  const d = new Date(Date.now() + days * 24 * 60 * 60 * 1000);
  return d.toISOString().slice(0, 10);
};

function formRow(id: string, manual?: Record<string, unknown>) {
  return {
    id,
    store_id: STORE,
    status: 'published',
    config: {
      form_type: 'line',
      basic_info: { form_name: `フォーム ${id}`, store_name: 'テスト店', liff_id: '' },
      calendar_settings: { booking_mode: 'multiple_dates', show_customer_name: true, show_customer_phone: true, max_concurrent_reservations_per_user: 1 },
      ...(manual ? { manual_form_settings: manual } : {}),
    },
  };
}

function reserve(body: Record<string, unknown>) {
  return reservationRoute.POST(
    new Request(`${ORIGIN}/api/reservations`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        store_id: STORE,
        customer_name: '佐藤 泰吾',
        selected_menus: [],
        selected_options: [],
        reservation_time: '10:00',
        customer_info: {},
        ...body,
      }),
    })
  );
}

beforeAll(async () => {
  originalCwd = process.cwd();
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'manual-form-settings-'));
  process.chdir(tmpDir);
  process.env.NEXT_PUBLIC_APP_ENV = 'local';
  fs.mkdirSync(path.join(tmpDir, 'data'), { recursive: true });
  fs.writeFileSync(dataFile('stores.json'), JSON.stringify([{ id: STORE, name: 'A店', owner_email: '', phone: '000' }]));
  fs.writeFileSync(dataFile(`forms_${STORE}.json`), JSON.stringify([
    formRow('formdefault1'),
    formRow('formlimit002', { max_concurrent_reservations_per_user: 2 }),
  ]));
  reservationRoute = await import('@/app/api/reservations/route');
  auth = await import('@/lib/manual-form-auth');
}, 120000);

afterAll(() => {
  process.env.NEXT_PUBLIC_APP_ENV = 'local';
  process.chdir(originalCwd);
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

describe('同一ユーザーの同時予約数の上限', () => {
  it('お客様のフォームは、予約フォームの上限（1 件）で止まる', async () => {
    const first = await reserve({ form_id: 'formdefault1', customer_phone: '090-1111-0001', reservation_date: futureDate(10) });
    expect(first.status).toBeLessThan(300);
    const second = await reserve({ form_id: 'formdefault1', customer_phone: '090-1111-0001', reservation_date: futureDate(11) });
    expect(second.status).toBe(409);
    expect((await second.json()).code).toBe('concurrent_reservation_limit');
  });

  it('手動予約フォームは、未設定なら制限なし（同じお客様を 5 件まとめて登録できる）', async () => {
    for (let i = 0; i < 5; i++) {
      const res = await reserve({ form_id: 'formdefault1', manual_entry: true, customer_phone: '090-1111-0002', reservation_date: futureDate(20 + i) });
      expect(res.status).toBeLessThan(300);
    }
  });

  it('手動予約用の上限を入れたフォームは、その件数で止まる', async () => {
    for (let i = 0; i < 2; i++) {
      const res = await reserve({ form_id: 'formlimit002', manual_entry: true, customer_phone: '090-1111-0003', reservation_date: futureDate(30 + i) });
      expect(res.status).toBeLessThan(300);
    }
    const third = await reserve({ form_id: 'formlimit002', manual_entry: true, customer_phone: '090-1111-0003', reservation_date: futureDate(32) });
    expect(third.status).toBe(409);
    expect((await third.json()).code).toBe('concurrent_reservation_limit');
  });
});

describe('isVerifiedManualEntry', () => {
  it('local は認証スキップ', async () => {
    expect(await auth.isVerifiedManualEntry(new Request(`${ORIGIN}/api/reservations`), STORE)).toBe(true);
  });

  it('local 以外では、ログインの Cookie が無い送信は確認できない（手動予約の設定を使えない）', async () => {
    process.env.NEXT_PUBLIC_APP_ENV = 'staging';
    try {
      expect(await auth.isVerifiedManualEntry(new Request(`${ORIGIN}/api/reservations`), STORE)).toBe(false);
      expect(await auth.isVerifiedManualEntry(new Request(`${ORIGIN}/api/reservations`, { headers: { cookie: 'other=1' } }), STORE)).toBe(false);
    } finally {
      process.env.NEXT_PUBLIC_APP_ENV = 'local';
    }
  });
});
