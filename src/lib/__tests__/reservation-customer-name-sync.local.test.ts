/**
 * 予約フォームの「お名前を顧客情報の顧客名に反映する」（ローカル JSON モード）
 * 一時ディレクトリを cwd にして data/ を隔離する
 */
import fs from 'fs';
import os from 'os';
import path from 'path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

let tmpDir = '';
let originalCwd = '';
let reservationRoute: typeof import('@/app/api/reservations/route');

const STORE = 'st0001';
const dataFile = (name: string) => path.join(tmpDir, 'data', name);
const futureDate = (days: number) => new Date(Date.now() + days * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);

function formRow(id: string, sync: boolean) {
  return {
    id,
    store_id: STORE,
    status: 'published',
    config: {
      form_type: 'line',
      basic_info: { form_name: id, store_name: 'テスト店', liff_id: '' },
      calendar_settings: { booking_mode: 'multiple_dates', show_customer_name: true, show_customer_phone: true, ...(sync ? { sync_customer_name: true } : {}) },
    },
  };
}

let day = 10;
function reserve(body: Record<string, unknown>) {
  return reservationRoute.POST(
    new Request('http://localhost/api/reservations', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ store_id: STORE, selected_menus: [], selected_options: [], reservation_time: '10:00', reservation_date: futureDate(day++), customer_info: {}, ...body }),
    })
  );
}
const customerName = (lineUserId: string) => {
  const list = JSON.parse(fs.readFileSync(dataFile('customers.json'), 'utf-8')) as Array<{ line_user_id?: string; name: string }>;
  return list.find((c) => c.line_user_id === lineUserId)?.name;
};

beforeAll(async () => {
  originalCwd = process.cwd();
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'customer-name-sync-'));
  process.chdir(tmpDir);
  process.env.NEXT_PUBLIC_APP_ENV = 'local';
  fs.mkdirSync(path.join(tmpDir, 'data'), { recursive: true });
  fs.writeFileSync(dataFile('stores.json'), JSON.stringify([{ id: STORE, name: 'A店', owner_email: '', phone: '000' }]));
  fs.writeFileSync(dataFile(`forms_${STORE}.json`), JSON.stringify([formRow('formsyncoff1', false), formRow('formsyncon01', true)]));
  reservationRoute = await import('@/app/api/reservations/route');
}, 120000);

afterAll(() => {
  process.chdir(originalCwd);
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

describe('お名前を顧客情報の顧客名に反映する', () => {
  it('OFF のフォーム: 2 回目の予約で別の名前を入れても、顧客名は最初のまま（今までどおり）', async () => {
    expect((await reserve({ form_id: 'formsyncoff1', line_user_id: 'U1', customer_name: 'はなこ', customer_phone: '090-1111-0001' })).status).toBeLessThan(300);
    expect((await reserve({ form_id: 'formsyncoff1', line_user_id: 'U1', customer_name: '山田 花子', customer_phone: '090-1111-0001' })).status).toBeLessThan(300);
    expect(customerName('U1')).toBe('はなこ');
  });

  it('ON のフォーム: 入力されたお名前で顧客名が置き換わる', async () => {
    expect((await reserve({ form_id: 'formsyncon01', line_user_id: 'U1', customer_name: '山田 花子', customer_phone: '090-1111-0001' })).status).toBeLessThan(300);
    expect(customerName('U1')).toBe('山田 花子');
  });

  it('ON のフォームでも、手動予約では置き換えない', async () => {
    expect((await reserve({ form_id: 'formsyncon01', manual_entry: true, line_user_id: 'U1', customer_name: '店舗が入れた名前', customer_phone: '090-1111-0001' })).status).toBeLessThan(300);
    expect(customerName('U1')).toBe('山田 花子');
  });
});
