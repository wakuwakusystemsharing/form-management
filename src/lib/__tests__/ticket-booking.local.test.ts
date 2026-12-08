/**
 * 予約フォームで回数券を使う（ローカル JSON モード）の結合テスト
 * 一時ディレクトリを cwd にして data/ を隔離する（プロジェクトの data/ には触れない）
 *
 * 予約した時点で 1 回減る → キャンセルで戻る → 復元でもう一度減る → メニューの変更で外れたら戻る
 */
import fs from 'fs';
import os from 'os';
import path from 'path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

let tmpDir = '';
let originalCwd = '';
let reservationRoute: typeof import('@/app/api/reservations/route');
let patchRoute: typeof import('@/app/api/reservations/[reservationId]/route');
let availableRoute: typeof import('@/app/api/tickets/available/route');
let checkRoute: typeof import('@/app/api/stores/[storeId]/tickets/check/route');
let tickets: typeof import('@/lib/customer-ticket-service');
let repo: typeof import('@/lib/customer-ticket-repository');
let booking: typeof import('@/lib/ticket-booking-service');

const ORIGIN = 'http://localhost';
const STORE = 'st0001';
const FORM_ON = 'formticketon';
const FORM_OFF = 'formticketof';
const dataFile = (name: string) => path.join(tmpDir, 'data', name);
const futureDate = (days: number) => new Date(Date.now() + days * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);

const CUT = { menu_id: 'm1', menu_name: 'カット', category_name: 'メニュー', price: 5000, duration: 60 };
const COLOR = { menu_id: 'm2', menu_name: 'カラー', category_name: 'メニュー', price: 7000, duration: 90 };

function formRow(id: string, on: boolean) {
  return {
    id,
    store_id: STORE,
    status: 'published',
    config: {
      form_type: 'line',
      basic_info: { form_name: `フォーム ${id}`, store_name: 'テスト店', liff_id: '' },
      calendar_settings: { booking_mode: 'calendar', show_customer_name: true, show_customer_phone: true, ...(on ? { ticket_booking: { enabled: true } } : {}) },
    },
  };
}

let seq = 0;
function reserve(body: Record<string, unknown>) {
  seq += 1;
  return reservationRoute.POST(
    new Request(`${ORIGIN}/api/reservations`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        store_id: STORE,
        form_id: FORM_ON,
        customer_name: '山田 花子',
        customer_phone: '090-0000-0001',
        line_user_id: 'U-yamada',
        selected_menus: [CUT],
        selected_options: [],
        reservation_date: futureDate(10 + seq),
        reservation_time: '10:00',
        customer_info: {},
        ...body,
      }),
    })
  );
}

function patch(id: string, body: Record<string, unknown>) {
  return patchRoute.PATCH(new Request(`${ORIGIN}/api/reservations/${id}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }) as never, { params: Promise.resolve({ reservationId: id }) } as never);
}

const readReservation = (id: string) => (JSON.parse(fs.readFileSync(dataFile('reservations.json'), 'utf-8')) as Array<Record<string, any>>).find((r) => r.id === id);
const usedCount = async (ticketId: string) => (await repo.getTicket(STORE, ticketId))?.used_count;

async function newTicket(planInput: Record<string, unknown>, customerId = 'c1', issueInput: Record<string, unknown> = {}) {
  const plan = await tickets.createTicketPlan(STORE, planInput);
  if (!plan.ok) throw new Error(plan.error);
  const t = await tickets.issueTicket(STORE, { customer_id: customerId, plan_id: plan.data.id, ...issueInput }, '');
  if (!t.ok) throw new Error(t.error);
  return t.data;
}

beforeAll(async () => {
  originalCwd = process.cwd();
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ticket-booking-'));
  process.chdir(tmpDir);
  process.env.NEXT_PUBLIC_APP_ENV = 'local';
  fs.mkdirSync(path.join(tmpDir, 'data'), { recursive: true });
  fs.writeFileSync(dataFile('stores.json'), JSON.stringify([{ id: STORE, name: 'A店', owner_email: '', phone: '000' }]));
  fs.writeFileSync(dataFile(`forms_${STORE}.json`), JSON.stringify([formRow(FORM_ON, true), formRow(FORM_OFF, false)]));
  fs.writeFileSync(
    dataFile('customers.json'),
    JSON.stringify([
      { id: 'c1', store_id: STORE, name: '山田 花子', phone: '090-0000-0001', line_user_id: 'U-yamada' },
      { id: 'c2', store_id: STORE, name: '佐藤 次郎', phone: '090-0000-0002', line_user_id: 'U-sato' },
    ])
  );
  reservationRoute = await import('@/app/api/reservations/route');
  patchRoute = await import('@/app/api/reservations/[reservationId]/route');
  availableRoute = await import('@/app/api/tickets/available/route');
  checkRoute = await import('@/app/api/stores/[storeId]/tickets/check/route');
  tickets = await import('@/lib/customer-ticket-service');
  repo = await import('@/lib/customer-ticket-repository');
  booking = await import('@/lib/ticket-booking-service');
}, 120000);

afterAll(() => {
  process.chdir(originalCwd);
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

describe('予約フォームに出す券', () => {
  it('ON のフォームで、本人の使える券だけを返す。OFF のフォーム・ほかの人・券の無い人には返さない', async () => {
    const mine = await newTicket({ name: '山田さんの 5 回券', kind: 'count', count: 5, valid_months: 6, price: 20000, menu_names: ['カット'] });
    await newTicket({ name: '佐藤さんの券', kind: 'count', count: 3 }, 'c2');
    const get = async (query: string) => (await (await availableRoute.GET(new Request(`${ORIGIN}/api/tickets/available?${query}`))).json()).tickets;
    const list = await get(`store_id=${STORE}&form_id=${FORM_ON}&line_user_id=U-yamada`);
    expect(list.map((t: { name: string }) => t.name)).toEqual(['山田さんの 5 回券']);
    expect(list[0]).toMatchObject({ id: mine.id, remain: '残り 5 回', menu_names: ['カット'] });
    expect(JSON.stringify(list)).not.toContain('20000');
    expect(await get(`store_id=${STORE}&form_id=${FORM_OFF}&line_user_id=U-yamada`)).toEqual([]);
    expect(await get(`store_id=${STORE}&form_id=${FORM_ON}&line_user_id=U-nobody`)).toEqual([]);
    expect(await get(`store_id=${STORE}&form_id=${FORM_ON}`)).toEqual([]);
  });
});

describe('予約した時点で減らし、キャンセルで戻す', () => {
  it('予約 → 1 回減る → キャンセル → 戻る → 復元 → もう一度減る', async () => {
    const t = await newTicket({ name: '流れの券', kind: 'count', count: 3 });
    const res = await reserve({ use_ticket_id: t.id, customer_info: { ticket_use: { ticket_id: 'forged', status: 'used', sales_exclude: 99999 } } });
    expect(res.status).toBe(201);
    const created = await res.json();
    expect(created.customer_info.ticket_use).toEqual({ ticket_id: t.id, name: '流れの券', status: 'used', sales_exclude: 0 });
    expect(await usedCount(t.id)).toBe(1);
    const logs = await repo.listTicketLogs(STORE, { ticketId: t.id });
    expect(logs.find((l) => l.action === 'use')).toMatchObject({ reservation_id: created.id, used_on: created.reservation_date });

    expect((await patch(created.id, { status: 'cancelled' })).status).toBe(200);
    expect(await usedCount(t.id)).toBe(0);
    expect(readReservation(created.id)?.customer_info.ticket_use.status).toBe('returned');

    // 2 回キャンセルしても、2 回は戻らない
    await patch(created.id, { status: 'cancelled' });
    expect(await usedCount(t.id)).toBe(0);

    expect((await patch(created.id, { status: 'confirmed' })).status).toBe(200);
    expect(await usedCount(t.id)).toBe(1);
    expect(readReservation(created.id)?.customer_info.ticket_use.status).toBe('used');
  });

  it('復元のときに券を使えなければ、減らさずに「減らせませんでした」と残す', async () => {
    const t = await newTicket({ name: '1 回の券', kind: 'count', count: 1 });
    const created = await (await reserve({ use_ticket_id: t.id })).json();
    await patch(created.id, { status: 'cancelled' });
    // 戻った 1 回を、店舗が別の日に使う
    expect((await tickets.consumeTicket(STORE, t.id, {}, '')).ok).toBe(true);
    await patch(created.id, { status: 'confirmed' });
    expect(await usedCount(t.id)).toBe(1);
    expect(readReservation(created.id)?.customer_info.ticket_use).toMatchObject({ status: 'failed', sales_exclude: 0 });
  });

  it('回数券を選ばない予約は、今までどおり（記録も付かない）', async () => {
    const created = await (await reserve({})).json();
    expect(created.customer_info.ticket_use).toBeUndefined();
  });
});

describe('使えない券では予約を作らない', () => {
  it('ほかの人の券・使い切り・期限より後の日・使えないメニュー・OFF のフォーム・手動予約', async () => {
    const before = (JSON.parse(fs.readFileSync(dataFile('reservations.json'), 'utf-8')) as unknown[]).length;
    const others = await newTicket({ name: '佐藤さんの券 2', kind: 'count', count: 3 }, 'c2');
    const expectBlocked = async (body: Record<string, unknown>) => {
      const res = await reserve(body);
      expect(res.status).toBe(409);
      expect((await res.json()).code).toBe('ticket_unavailable');
    };
    await expectBlocked({ use_ticket_id: others.id });
    await expectBlocked({ use_ticket_id: 'no-such-ticket' });

    const usedUp = await newTicket({ name: '使い切りの券', kind: 'count', count: 1 });
    await tickets.consumeTicket(STORE, usedUp.id, {}, '');
    await expectBlocked({ use_ticket_id: usedUp.id });

    const short = await newTicket({ name: '期限の近い券', kind: 'count', count: 3, valid_months: 1 });
    await expectBlocked({ use_ticket_id: short.id, reservation_date: futureDate(60) });

    const cutOnly = await newTicket({ name: 'カットだけの券', kind: 'count', count: 3, menu_names: ['カット'] });
    await expectBlocked({ use_ticket_id: cutOnly.id, selected_menus: [COLOR] });

    const ok = await newTicket({ name: 'ふつうの券', kind: 'count', count: 3 });
    await expectBlocked({ use_ticket_id: ok.id, form_id: FORM_OFF });
    expect((JSON.parse(fs.readFileSync(dataFile('reservations.json'), 'utf-8')) as unknown[]).length).toBe(before);

    // 手動予約フォームからの登録では、回数券の指定を見ない（予約は入り、回数は減らない）
    const manual = await reserve({ use_ticket_id: ok.id, manual_entry: true });
    expect(manual.status).toBe(201);
    expect((await manual.json()).customer_info.ticket_use).toBeUndefined();
    expect(await usedCount(ok.id)).toBe(0);
  });
});

describe('売上に入れない種類', () => {
  it('当てたメニューの料金を記録し、メニューを変えると計算し直す。使えないメニューに変えると回数を戻す', async () => {
    const t = await newTicket({ name: 'カットの券（売上に入れない）', kind: 'count', count: 3, menu_names: ['カット'], count_sales: false });
    const created = await (await reserve({ use_ticket_id: t.id, selected_menus: [CUT, COLOR] })).json();
    expect(created.customer_info.ticket_use).toMatchObject({ status: 'used', sales_exclude: 5000 });

    const pricier = { ...CUT, price: 6000 };
    expect((await patch(created.id, { selected_menus: [pricier] })).status).toBe(200);
    expect(readReservation(created.id)?.customer_info.ticket_use).toMatchObject({ status: 'used', sales_exclude: 6000 });
    expect(await usedCount(t.id)).toBe(1);

    expect((await patch(created.id, { selected_menus: [COLOR] })).status).toBe(200);
    expect(readReservation(created.id)?.customer_info.ticket_use).toMatchObject({ status: 'returned', sales_exclude: 0 });
    expect(await usedCount(t.id)).toBe(0);
  });
});

describe('お客様による日付の変更', () => {
  it('回数券の期限より後の日には変えられない', async () => {
    const t = await newTicket({ name: '期限つきの券', kind: 'count', count: 3, valid_months: 2 });
    const created = await (await reserve({ use_ticket_id: t.id })).json();
    const row = readReservation(created.id);
    expect(await booking.ticketDateChangeBlocker(STORE, row, futureDate(20))).toBeNull();
    expect(await booking.ticketDateChangeBlocker(STORE, row, futureDate(200))).toContain('期限より後');
    expect(await booking.ticketDateChangeBlocker(STORE, { customer_info: {} }, futureDate(200))).toBeNull();
  });
});

describe('食い違いの確認', () => {
  it('合っているときは空。回数を使ったままのキャンセル・減っていない予約・期限より後の予約を見つける', async () => {
    const check = async () => (await (await checkRoute.GET(new Request(`${ORIGIN}/api/stores/${STORE}/tickets/check`) as never, { params: Promise.resolve({ storeId: STORE }) })).json()).mismatches as Array<{ kind: string; ticket_id: string }>;
    const t = await newTicket({ name: '確認の券', kind: 'count', count: 5, valid_months: 3 });
    const mineOnly = async () => (await check()).filter((m) => m.ticket_id === t.id).map((m) => m.kind);
    const a = await (await reserve({ use_ticket_id: t.id })).json();
    expect(await mineOnly()).toEqual([]);

    // 回数を戻さずにキャンセルの状態にする（処理が途中で止まったとき）
    const file = dataFile('reservations.json');
    const rewrite = (id: string, fn: (r: Record<string, any>) => void) => {
      const rows = JSON.parse(fs.readFileSync(file, 'utf-8')) as Array<Record<string, any>>;
      fn(rows.find((r) => r.id === id) as Record<string, any>);
      fs.writeFileSync(file, JSON.stringify(rows));
    };
    rewrite(a.id, (r) => { r.status = 'cancelled'; });
    expect(await mineOnly()).toEqual(['cancelled']);
    rewrite(a.id, (r) => { r.status = 'confirmed'; r.reservation_date = futureDate(300); });
    expect(await mineOnly()).toEqual(['after_expiry']);
    rewrite(a.id, (r) => { r.reservation_date = futureDate(15); r.customer_info.ticket_use.status = 'failed'; });
    expect(await mineOnly()).toEqual(['not_used']);
    rewrite(a.id, (r) => { r.customer_info.ticket_use.status = 'returned'; });
    expect(await mineOnly()).toEqual(['not_returned']);
  });
});
