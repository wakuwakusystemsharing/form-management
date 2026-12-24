import { describe, expect, it } from 'vitest';
import { DEFAULT_SAME_DAY_MESSAGE, resolveCancelRules, sanitizeChangeOptions } from '@/lib/cancel-rules';
import { isChangeActionEnabled, resolveChangeButtons, resolveSameDayBlock } from '@/lib/reservation-change';
import { buildChangeMenuMessage } from '@/lib/reservation-change-flex';

const TODAY = '2026-12-24';
const OTHER = '2026-12-28';
const ID = '11111111-1111-4111-8111-111111111111';
const opts = (o: Record<string, unknown> = {}) => sanitizeChangeOptions(o);
const reservation = { id: ID, reservation_date: OTHER, reservation_time: '14:00', menu_name: 'カット' };
const labels = (msg: unknown): string[] => {
  const out: string[] = [];
  const walk = (n: unknown) => {
    if (Array.isArray(n)) return n.forEach(walk);
    if (!n || typeof n !== 'object') return;
    const o = n as Record<string, unknown>;
    if (o.type === 'button') out.push(String((o.action as { label?: string })?.label));
    Object.values(o).forEach(walk);
  };
  walk(msg);
  return out;
};

describe('予約変更設定（カードに出すボタン・当日の扱い）', () => {
  it('未設定は今までどおり（すべて表示・当日も変更できる）', () => {
    expect(opts()).toEqual({ show_date: true, show_time: true, show_menu: true, same_day: 'allow', same_day_message: '' });
    expect(resolveCancelRules({ cancel_rules: {} }).change_options).toEqual(opts());
    expect(opts({ show_date: 'no', same_day: 'x', same_day_message: 5 })).toEqual(opts());
    expect(opts({ same_day_message: 'あ'.repeat(400) }).same_day_message).toHaveLength(300);
  });

  it('ボタン: OFF にしたものは出さない。当日「変更できない」は日時・時間を出さず、メニューは出す', () => {
    expect(resolveChangeButtons(opts({ show_time: false }), { reservationDate: OTHER, today: TODAY })).toEqual({ date: true, time: false, menu: true, sameDayDenied: false });
    expect(resolveChangeButtons(opts({ same_day: 'deny' }), { reservationDate: TODAY, today: TODAY })).toEqual({ date: false, time: false, menu: true, sameDayDenied: true });
    expect(resolveChangeButtons(opts({ same_day: 'deny' }), { reservationDate: OTHER, today: TODAY }).date).toBe(true);
    // 「押したら文章を返す」はボタンを出したまま
    expect(resolveChangeButtons(opts({ same_day: 'message' }), { reservationDate: TODAY, today: TODAY })).toMatchObject({ date: true, time: true, sameDayDenied: false });
  });

  it('古いボタンを押されても、非表示にした操作には進ませない', () => {
    const dates = { kind: 'dates' as const, reservationId: ID, page: 0 };
    const sameDayTimes = { kind: 'times' as const, reservationId: ID, date: OTHER };
    const otherDay = { kind: 'apply' as const, reservationId: ID, date: '2026-12-30', time: '10:00' };
    expect(isChangeActionEnabled(opts(), dates, OTHER)).toBe(true);
    // 日時を変更 OFF: 日付の一覧・別の日への変更は不可。同じ日の時間は「時間を変更」が ON なら可
    const noDate = opts({ show_date: false });
    expect(isChangeActionEnabled(noDate, dates, OTHER)).toBe(false);
    expect(isChangeActionEnabled(noDate, otherDay, OTHER)).toBe(false);
    expect(isChangeActionEnabled(noDate, sameDayTimes, OTHER)).toBe(true);
    // 時間を変更 OFF: 「日時を変更」からは同じ日の別の時間も選べる
    expect(isChangeActionEnabled(opts({ show_time: false }), sameDayTimes, OTHER)).toBe(true);
    // 両方 OFF: 日時は変えられない
    expect(isChangeActionEnabled(opts({ show_date: false, show_time: false }), sameDayTimes, OTHER)).toBe(false);
  });

  it('当日の扱い: 予約日が今日・変更先が今日 のどちらも対象', () => {
    expect(resolveSameDayBlock(opts(), { reservationDate: TODAY, today: TODAY })).toBeNull();
    expect(resolveSameDayBlock(opts({ same_day: 'deny' }), { reservationDate: OTHER, targetDate: OTHER, today: TODAY })).toBeNull();
    const deny = resolveSameDayBlock(opts({ same_day: 'deny' }), { reservationDate: TODAY, today: TODAY, storePhone: '03-1111-2222' });
    expect(deny?.kind).toBe('deny');
    expect(deny?.text).toContain('03-1111-2222');
    // 別の日の予約を今日に移す
    expect(resolveSameDayBlock(opts({ same_day: 'deny' }), { reservationDate: OTHER, targetDate: TODAY, today: TODAY })?.kind).toBe('deny');
    // 決めた文章を返す（空なら既定の文）
    expect(resolveSameDayBlock(opts({ same_day: 'message', same_day_message: ' 当日の時間変更はチャットでご連絡ください ' }), { reservationDate: TODAY, targetDate: TODAY, today: TODAY }))
      .toEqual({ kind: 'message', text: '当日の時間変更はチャットでご連絡ください' });
    expect(resolveSameDayBlock(opts({ same_day: 'message' }), { reservationDate: TODAY, today: TODAY })?.text).toBe(DEFAULT_SAME_DAY_MESSAGE);
  });

  it('カード: 指定が無ければ 3 つとも出す。OFF のボタンは出さず、案内を添える', () => {
    const formUrl = 'https://liff.line.me/1234567890-abcdefgh?change=1';
    expect(labels(buildChangeMenuMessage('A店', [{ reservation, allowed: true, mode: 'calendar', formUrl }]))).toEqual(['日時を変更', '時間を変更（同じ日）', 'メニューを変更']);
    expect(labels(buildChangeMenuMessage('A店', [{ reservation, allowed: true, mode: 'calendar', formUrl, buttons: { date: false, time: true } }]))).toEqual(['時間を変更（同じ日）', 'メニューを変更']);
    // 当日「変更できない」: メニューだけ + 案内
    const denied = buildChangeMenuMessage('A店', [{ reservation, allowed: true, mode: 'calendar', formUrl, buttons: { date: false, time: false }, note: '当日のご予約の日時・時間は LINE から変更できません。' }]);
    expect(labels(denied)).toEqual(['メニューを変更']);
    expect(JSON.stringify(denied)).toContain('当日のご予約の日時・時間は LINE から変更できません。');
    // すべて出さない: ボタンなしで「変更できません」
    const none = buildChangeMenuMessage('A店', [{ reservation, allowed: true, mode: 'calendar', formUrl: null, buttons: { date: false, time: false } }]);
    expect(labels(none)).toEqual([]);
    expect(JSON.stringify(none)).toContain('LINE から変更できません');
  });
});
