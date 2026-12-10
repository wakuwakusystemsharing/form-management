import { beforeEach, describe, expect, it, vi } from 'vitest';

const sendEmail = vi.fn();
vi.mock('@/lib/email-sender', () => ({ sendEmail: (...args: unknown[]) => sendEmail(...args) }));

import { sendReservationEmails } from '@/lib/reservation-email';

const store = { name: 'テスト店', address: '', phone: '', postal_code: '', owner_email: 'owner@example.com' };
const reservation = { id: 'r1', customer_name: '山田', customer_phone: '', customer_email: '', reservation_date: '2026-12-20', reservation_time: '10:00', menu_name: 'カット' } as never;
const formWith = (calendar: Record<string, unknown>) => ({ config: { calendar_settings: calendar } as never });
const recipients = () => sendEmail.mock.calls.map((c) => (c[0] as { to: string }).to);

describe('予約の店舗通知メールの送り先', () => {
  beforeEach(() => {
    sendEmail.mockReset();
    sendEmail.mockResolvedValue({ ok: true, id: 'x' });
  });

  it('1 つ目と追加のアドレスのそれぞれに 1 通ずつ送る', async () => {
    await sendReservationEmails({ reservation, store, form: formWith({ notification_email: 'a@example.com', notification_emails: ['b@example.com', '', 'c@example.com'] }) });
    expect(recipients()).toEqual(['a@example.com', 'b@example.com', 'c@example.com']);
    const subjects = new Set(sendEmail.mock.calls.map((c) => (c[0] as { subject: string }).subject));
    expect(subjects.size).toBe(1);
  });

  it('設定が無ければ店舗オーナーのメールアドレスに 1 通（今までどおり）', async () => {
    await sendReservationEmails({ reservation, store, form: formWith({ notification_email: '' }) });
    expect(recipients()).toEqual(['owner@example.com']);
  });

  it('1 件の送信が失敗しても、ほかの送り先には送る', async () => {
    sendEmail.mockRejectedValueOnce(new Error('boom'));
    await sendReservationEmails({ reservation, store, form: formWith({ notification_email: 'a@example.com', notification_emails: ['b@example.com'] }) });
    expect(recipients()).toEqual(['a@example.com', 'b@example.com']);
  });
});
