/**
 * Google が自動で入れる「誕生日」の予定（eventType = birthday）を、空きの判定・カレンダーの表示に使わないことを確かめる
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const list = vi.fn();
vi.mock('googleapis', () => ({
  google: {
    auth: { JWT: class {}, OAuth2: class {} },
    calendar: () => ({ events: { list: (...args: unknown[]) => list(...args) } }),
  },
}));
vi.mock('@/lib/google-service-account', () => ({ getServiceAccountCredentials: async () => ({ client_email: 'sa@example.com', private_key: 'key' }) }));
vi.mock('@/lib/supabase', () => ({ createAdminClient: () => null }));

import { getBusyCalendarsByEvents, listCalendarEvents, listCalendarEventsAll, listStoreCalendarEventsInSlot } from '@/lib/google-calendar';
import { isBirthdayEvent, isSlotFull, peakEventsInSlot, withoutBirthdayEvents } from '@/lib/staff-availability';

const birthday = { id: 'b1', summary: '誕生日おめでとう！', eventType: 'birthday', start: { date: '2026-12-24' }, end: { date: '2026-12-25' } };
const allDay = { id: 'a1', summary: '誕生日会（貸切）', eventType: 'default', start: { date: '2026-12-24' }, end: { date: '2026-12-25' } };
const timed = { id: 't1', summary: '予約', eventType: 'default', start: { dateTime: '2026-12-24T10:00:00+09:00' }, end: { dateTime: '2026-12-24T11:00:00+09:00' } };
const slotStart = new Date('2026-12-24T14:00:00+09:00');
const slotEnd = new Date('2026-12-24T15:00:00+09:00');

beforeEach(() => {
  list.mockReset();
});

describe('誕生日の予定の見分け方', () => {
  it('Google の印（eventType）だけを見る。タイトルに「誕生日」とあるふつうの予定は残す', () => {
    expect(isBirthdayEvent(birthday)).toBe(true);
    expect(isBirthdayEvent(allDay)).toBe(false);
    expect(isBirthdayEvent(timed)).toBe(false);
    expect(isBirthdayEvent(null)).toBe(false);
    expect(withoutBirthdayEvents([birthday, allDay, timed]).map((e) => e.id)).toEqual(['a1', 't1']);
    expect(withoutBirthdayEvents(null)).toEqual([]);
  });

  it('誕生日の予定だけの日は埋まりにならず、ふつうの終日の予定は今までどおり埋まり', () => {
    expect(peakEventsInSlot(withoutBirthdayEvents([birthday]), slotStart, slotEnd)).toBe(0);
    expect(isSlotFull(withoutBirthdayEvents([birthday]), slotStart, slotEnd, 1)).toBe(false);
    expect(isSlotFull(withoutBirthdayEvents([birthday, allDay]), slotStart, slotEnd, 1)).toBe(true);
  });
});

describe('Google カレンダーから読むときに除く', () => {
  it('フォームの空き状況・管理画面のカレンダー（listCalendarEvents）', async () => {
    list.mockResolvedValue({ data: { items: [birthday, allDay, timed] } });
    const events = await listCalendarEvents('cal@example.com', '2026-12-24T00:00:00+09:00', '2026-12-25T00:00:00+09:00');
    expect(events.map((e) => e.id)).toEqual(['a1', 't1']);
  });

  it('LINE の「予約を変更」など（listCalendarEventsAll。ページをまたいでも除く）', async () => {
    list.mockResolvedValueOnce({ data: { items: [birthday, timed], nextPageToken: 'p2' } }).mockResolvedValueOnce({ data: { items: [birthday, allDay] } });
    const events = await listCalendarEventsAll('cal@example.com', '2026-12-01T00:00:00+09:00', '2026-12-31T00:00:00+09:00');
    expect(events.map((e) => e.id)).toEqual(['t1', 'a1']);
  });

  it('送信時の再確認（店舗のカレンダー）', async () => {
    list.mockResolvedValue({ data: { items: [birthday] } });
    expect(await listStoreCalendarEventsInSlot('cal@example.com', slotStart, slotEnd)).toEqual([]);
  });

  it('送信時の再確認（スタッフのカレンダー）: 誕生日だけのスタッフは空き、ふつうの終日の予定のスタッフは埋まり', async () => {
    list.mockImplementation(async (arg: { calendarId: string }) => ({ data: { items: arg.calendarId === 'staff-a' ? [birthday] : [allDay] } }));
    const busy = await getBusyCalendarsByEvents(['staff-a', 'staff-b'], slotStart, slotEnd);
    expect([...busy]).toEqual(['staff-b']);
  });
});
