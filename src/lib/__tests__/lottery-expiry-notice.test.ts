import { describe, expect, it } from 'vitest';
import { normalizeLotteryConfig } from '@/lib/lottery-normalizer';
import {
  LOTTERY_EXPIRY_DAYS_DEFAULT,
  buildLotteryExpiryNoticeMessage,
  isLotteryExpiryNoticeDue,
  lotteryExpiryNoticeUntil,
  resolveLotteryExpiryNotice,
} from '@/lib/lottery-expiry-notice';

const base = { basic_info: { title: 'くじ', liff_id: 'liff' }, prizes: [{ id: 'a', name: 'A賞', probability: 10, stock: null }] };
// 2026-09-10 12:00 JST
const now = new Date('2026-09-10T03:00:00Z');
const entry = (over: Record<string, unknown> = {}) => ({
  status: 'drawn' as const,
  expires_at: '2026-09-13T14:59:59.999Z', // 9/13 の終わり（JST）
  entered_at: '2026-09-01T03:00:00Z',
  expiry_notified_at: null,
  ...over,
});

describe('期限前のお知らせの設定', () => {
  it('未設定は OFF（キーを持たない）。日数は 1 / 3 / 7 だけ', () => {
    const plain = normalizeLotteryConfig(base);
    expect('expiry_notice' in plain.messages).toBe(false);
    expect(resolveLotteryExpiryNotice(plain.messages)).toEqual({ enabled: false, days_before: LOTTERY_EXPIRY_DAYS_DEFAULT });
    const on = normalizeLotteryConfig({ ...base, messages: { expiry_notice: { enabled: true, days_before: 7 } } });
    expect(on.messages.expiry_notice).toEqual({ enabled: true, days_before: 7 });
    const bad = normalizeLotteryConfig({ ...base, messages: { expiry_notice: { enabled: true, days_before: 5 } } });
    expect(bad.messages.expiry_notice).toEqual({ enabled: true, days_before: LOTTERY_EXPIRY_DAYS_DEFAULT });
  });
});

describe('isLotteryExpiryNoticeDue', () => {
  const s = { enabled: true, days_before: 3 };
  it('引換前の当選で、期限まで N 日以内（期限の日を含む）なら知らせる', () => {
    expect(isLotteryExpiryNoticeDue(entry(), s, now)).toBe(true);
    expect(isLotteryExpiryNoticeDue(entry({ expires_at: '2026-09-14T14:59:59.999Z' }), s, now)).toBe(false);
    expect(isLotteryExpiryNoticeDue(entry({ expires_at: '2026-09-10T14:59:59.999Z' }), s, now)).toBe(true);
  });
  it('OFF・使用済み・取り消し・期限なし・期限切れ・知らせ済みは知らせない', () => {
    expect(isLotteryExpiryNoticeDue(entry(), { enabled: false, days_before: 3 }, now)).toBe(false);
    expect(isLotteryExpiryNoticeDue(entry({ status: 'redeemed' }), s, now)).toBe(false);
    expect(isLotteryExpiryNoticeDue(entry({ status: 'cancelled' }), s, now)).toBe(false);
    expect(isLotteryExpiryNoticeDue(entry({ expires_at: null }), s, now)).toBe(false);
    expect(isLotteryExpiryNoticeDue(entry({ expires_at: '2026-09-09T14:59:59.999Z' }), s, now)).toBe(false);
    expect(isLotteryExpiryNoticeDue(entry({ expiry_notified_at: '2026-09-09T03:00:00Z' }), s, now)).toBe(false);
  });
  it('当選したその日には知らせない（期限の短い賞品で、当選の直後に届かないように）', () => {
    expect(isLotteryExpiryNoticeDue(entry({ entered_at: '2026-09-10T01:00:00Z' }), s, now)).toBe(false);
    expect(isLotteryExpiryNoticeDue(entry({ entered_at: '2026-09-09T14:00:00Z' }), s, now)).toBe(true); // 9/9 23:00 JST
  });
  it('読み込む範囲の終わり = N 日後の日の終わり（日本時間）', () => {
    expect(lotteryExpiryNoticeUntil(3, now).toISOString()).toBe('2026-09-13T14:59:59.999Z');
  });
});

describe('お知らせのカード', () => {
  it('賞品の名前・期限・引換コードを載せる', () => {
    const msg = buildLotteryExpiryNoticeMessage({ storeName: 'サンプル店', title: '夏のくじ', prizeName: 'A賞', entry: { expires_at: '2026-09-13T14:59:59.999Z', redeem_code: 'ABC234' } });
    const text = JSON.stringify(msg);
    expect(msg.type).toBe('flex');
    expect(text).toContain('A賞');
    expect(text).toContain('2026/09/13');
    expect(text).toContain('ABC234');
    expect(String(msg.altText)).toContain('有効期限');
  });
});
