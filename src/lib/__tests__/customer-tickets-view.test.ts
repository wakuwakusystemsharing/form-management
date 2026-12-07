// @vitest-environment jsdom
/**
 * 回数券の欄（CustomerTicketsSection）を実際に描いて、顧客詳細用と予約詳細用の出し分け・「使う」「取り消す」の送信を確かめる
 */
import { createElement } from 'react';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const fetchWithAuth = vi.fn();
vi.mock('@/lib/client-auth', () => ({ fetchWithAuth: (...args: unknown[]) => fetchWithAuth(...args) }));

import CustomerTicketsSection, { type CustomerTicketsSectionProps } from '@/components/tickets/CustomerTicketsSection';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: Root;

const TODAY = '2026-12-07';
const ticket = (over: Record<string, unknown>) => ({
  id: 't1', store_id: 's1', customer_id: 'c1', plan_id: 'p1', name: 'カット 5 回券', kind: 'count', total_count: 5, used_count: 3, price: 20000,
  purchased_on: '2026-10-01', expires_on: '2026-12-31', note: '', status: 'active', closed_reason: '', closed_at: null, created_at: '2026-10-01T00:00:00Z', updated_at: '2026-10-01T00:00:00Z',
  ...over,
});
const log = (over: Record<string, unknown>) => ({ id: 'l1', store_id: 's1', ticket_id: 't1', customer_id: 'c1', action: 'use', reservation_id: null, used_on: TODAY, note: '', by_name: 'staff@example.com', undone_at: null, created_at: '2026-12-01T01:00:00Z', ...over });
const PLAN = { id: 'p1', store_id: 's1', name: 'カット 5 回券', kind: 'count', count: 5, price: 20000, valid_months: 6, usable_menus: 'カット', active: true, created_at: '', updated_at: '' };

let view: { tickets: unknown[]; logs: unknown[]; plans: unknown[]; today: string };
const ok = (body: unknown) => ({ ok: true, status: 200, json: async () => body });

async function flush() {
  await act(async () => {
    for (let i = 0; i < 6; i++) await Promise.resolve();
  });
}

async function render(props: Partial<CustomerTicketsSectionProps> = {}) {
  await act(async () => {
    root.render(createElement(CustomerTicketsSection, { storeId: 's1', customerId: 'c1', ...props }));
  });
  await flush();
}

const q = (slot: string) => container.querySelector(`[data-slot="${slot}"]`) as HTMLElement | null;
const qa = (slot: string) => Array.from(container.querySelectorAll(`[data-slot="${slot}"]`)) as HTMLElement[];
async function click(el: HTMLElement | null) {
  expect(el).not.toBeNull();
  await act(async () => {
    el!.click();
  });
  await flush();
}
const sent = () => fetchWithAuth.mock.calls.filter((c) => c[1]?.method && c[1].method !== 'GET').map((c) => ({ url: String(c[0]), method: c[1].method as string, body: JSON.parse(c[1].body as string) }));

beforeEach(() => {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  view = { tickets: [ticket({}), ticket({ id: 't2', name: '古い券', expires_on: '2026-11-30' })], logs: [log({})], plans: [PLAN], today: TODAY };
  fetchWithAuth.mockReset();
  fetchWithAuth.mockImplementation(async () => ok(view));
  vi.spyOn(window, 'confirm').mockReturnValue(true);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.restoreAllMocks();
});

describe('顧客詳細の回数券の欄', () => {
  it('使える券だけを出し、残りと期限が見える。期限切れの券はボタンで出す', async () => {
    await render();
    expect(qa('ticket-item')).toHaveLength(1);
    expect(q('ticket-status')?.textContent).toBe('残り 2 回 / 期限 12/31');
    expect(container.textContent).toContain('期限が近い');
    await click(q('ticket-ended-toggle'));
    expect(qa('ticket-item')).toHaveLength(2);
    const expired = qa('ticket-item')[1];
    expect(expired.getAttribute('data-state')).toBe('expired');
    expect(expired.querySelector('[data-slot="ticket-use"]')).toBeNull();
  });

  it('「回数券を使う」は確認してから送る。やめたら送らない', async () => {
    await render();
    (window.confirm as unknown as ReturnType<typeof vi.fn>).mockReturnValueOnce(false);
    await click(q('ticket-use'));
    expect(sent()).toHaveLength(0);
    await click(q('ticket-use'));
    expect(sent()).toEqual([{ url: '/api/stores/s1/tickets/t1', method: 'PATCH', body: { action: 'use' } }]);
  });

  it('履歴から取り消す', async () => {
    await render();
    await click(q('ticket-history-toggle'));
    expect(q('ticket-history')?.textContent).toContain('使った');
    await click(q('ticket-undo'));
    expect(sent()).toEqual([{ url: '/api/stores/s1/tickets/t1', method: 'PATCH', body: { action: 'undo', log_id: 'l1' } }]);
  });

  it('「回数券を渡す」: 種類を選ぶと期限が入り、その内容で送る', async () => {
    await render();
    await click(q('ticket-issue-open'));
    const dates = Array.from(q('ticket-issue-form')!.querySelectorAll('input[type="date"]')) as HTMLInputElement[];
    expect(dates.map((d) => d.value)).toEqual([TODAY, '2027-06-06']);
    await click(q('ticket-issue-submit'));
    expect(sent()).toEqual([{ url: '/api/stores/s1/tickets', method: 'POST', body: { customer_id: 'c1', plan_id: 'p1', purchased_on: TODAY, expires_on: '2027-06-06', note: '' } }]);
  });

  it('失敗したら理由を出す', async () => {
    await render();
    fetchWithAuth.mockImplementationOnce(async () => ({ ok: false, status: 409, json: async () => ({ error: 'この回数券は使い切っています' }) }));
    await click(q('ticket-use'));
    expect(q('ticket-error')?.textContent).toBe('この回数券は使い切っています');
  });
});

describe('予約詳細の回数券の欄（compact）', () => {
  it('券を持っていないお客様では何も出さない', async () => {
    view = { ...view, tickets: [], logs: [] };
    await render({ compact: true, reservationId: 'r1' });
    expect(q('customer-tickets')).toBeNull();
  });

  it('使うと、その予約を記録する。渡す・手直し・履歴は出さない', async () => {
    await render({ compact: true, reservationId: 'r1' });
    expect(qa('ticket-item')).toHaveLength(1);
    expect(q('ticket-issue-open')).toBeNull();
    expect(q('ticket-adjust-toggle')).toBeNull();
    expect(q('ticket-history-toggle')).toBeNull();
    await click(q('ticket-use'));
    expect(sent()[0].body).toEqual({ action: 'use', reservation_id: 'r1' });
  });

  it('その予約で使った券は「取り消す」を出す（使い切ったあとでも出す）', async () => {
    view = { ...view, tickets: [ticket({ used_count: 5 })], logs: [log({ id: 'l9', reservation_id: 'r1' })] };
    await render({ compact: true, reservationId: 'r1' });
    expect(q('ticket-used-here')).not.toBeNull();
    expect(q('ticket-use')).toBeNull();
    await click(q('ticket-undo-here'));
    expect(sent()[0].body).toEqual({ action: 'undo', log_id: 'l9' });
  });
});
