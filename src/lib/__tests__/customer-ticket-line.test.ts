import { describe, expect, it } from 'vitest';
import {
  TICKET_KEYWORD,
  TICKET_LIST_MAX,
  buildTicketExpiryMessage,
  buildTicketListMessage,
  buildTicketUsedMessage,
  isTicketExpiryNoticeDue,
  normalizeTicketNotifySettings,
  ticketExpiryText,
  ticketRemainText,
  validateTicketNotifySettings,
} from '../customer-ticket-line';
import type { CustomerTicket } from '../customer-tickets';
import { CHAT_SYSTEM_COMMANDS } from '../chat';
import { RICH_MENU_KEYWORDS } from '../line-rich-menu';

const TODAY = '2026-12-07';
const ticket = (over: Partial<CustomerTicket> = {}): CustomerTicket => ({
  id: 't1', store_id: 's1', customer_id: 'c1', plan_id: 'p1', name: 'カット 5 回券', kind: 'count', total_count: 5, used_count: 3, price: 20000,
  purchased_on: '2026-10-01', expires_on: '2026-12-20', note: '店頭で現金', status: 'active', closed_reason: '', closed_at: null, created_at: '2026-10-01T00:00:00Z', updated_at: '2026-10-01T00:00:00Z',
  ...over,
});
const ON = { notify_use: true, notify_expiry: true, expiry_days: 14 };
const text = (m: unknown) => JSON.stringify(m);

describe('設定', () => {
  it('既定はすべて OFF。知らない日数は 14 日に戻す', () => {
    expect(normalizeTicketNotifySettings(null)).toEqual({ notify_use: false, notify_expiry: false, expiry_days: 14 });
    expect(normalizeTicketNotifySettings({ notify_use: 'yes', notify_expiry: true, expiry_days: 9 })).toEqual({ notify_use: false, notify_expiry: true, expiry_days: 14 });
  });

  it('保存できるのは、ON / OFF が boolean で、日数が 7 / 14 / 30 のときだけ', () => {
    expect(validateTicketNotifySettings({ notify_use: true, notify_expiry: false, expiry_days: 30 })).toEqual({ ok: true, value: { notify_use: true, notify_expiry: false, expiry_days: 30 } });
    expect(validateTicketNotifySettings({ notify_use: true, notify_expiry: false, expiry_days: 10 }).ok).toBe(false);
    expect(validateTicketNotifySettings({ notify_use: 1, notify_expiry: false, expiry_days: 7 }).ok).toBe(false);
    expect(validateTicketNotifySettings(null).ok).toBe(false);
  });
});

describe('期限前のお知らせを送る券か', () => {
  it('使える券で、期限まで N 日以内、まだ知らせていないもの', () => {
    expect(isTicketExpiryNoticeDue(ticket(), ON, TODAY)).toBe(true);
    expect(isTicketExpiryNoticeDue(ticket({ expires_on: '2026-12-21' }), ON, TODAY)).toBe(true);
    expect(isTicketExpiryNoticeDue(ticket({ expires_on: '2026-12-22' }), ON, TODAY)).toBe(false);
    expect(isTicketExpiryNoticeDue(ticket({ expires_on: TODAY }), ON, TODAY)).toBe(true);
  });

  it('OFF・期限なし・使い切り・期限切れ・終了・知らせ済みは送らない', () => {
    expect(isTicketExpiryNoticeDue(ticket(), { ...ON, notify_expiry: false }, TODAY)).toBe(false);
    expect(isTicketExpiryNoticeDue(ticket({ expires_on: null }), ON, TODAY)).toBe(false);
    expect(isTicketExpiryNoticeDue(ticket({ used_count: 5 }), ON, TODAY)).toBe(false);
    expect(isTicketExpiryNoticeDue(ticket({ expires_on: '2026-12-06' }), ON, TODAY)).toBe(false);
    expect(isTicketExpiryNoticeDue(ticket({ status: 'closed' }), ON, TODAY)).toBe(false);
    expect(isTicketExpiryNoticeDue(ticket({ expiry_notified_for: '2026-12-20' }), ON, TODAY)).toBe(false);
  });

  it('期限を延ばしたあとは、新しい期限でもう一度知らせる', () => {
    expect(isTicketExpiryNoticeDue(ticket({ expires_on: '2026-12-21', expiry_notified_for: '2026-12-20' }), ON, TODAY)).toBe(true);
  });
});

describe('カード', () => {
  it('残りと期限の文', () => {
    expect(ticketRemainText(ticket())).toBe('残り 2 回');
    expect(ticketRemainText(ticket({ used_count: 5 }))).toBe('使い切りました');
    expect(ticketRemainText(ticket({ kind: 'period', total_count: null }))).toBe('通い放題');
    expect(ticketExpiryText(ticket())).toBe('2026年12月20日まで');
    expect(ticketExpiryText(ticket({ expires_on: null }))).toBe('期限なし');
  });

  it('一覧: 使える券だけを、期限の近い順に並べる', () => {
    const m = buildTicketListMessage('テスト店', [ticket({ id: 'a', name: '遠い券', expires_on: '2027-03-31' }), ticket({ id: 'b', name: '近い券' }), ticket({ id: 'c', name: '切れた券', expires_on: '2026-11-30' }), ticket({ id: 'd', name: '終了した券', status: 'closed' })], TODAY);
    const s = text(m);
    expect(m.type).toBe('flex');
    expect(s).toContain('テスト店');
    expect(s.indexOf('近い券')).toBeGreaterThan(-1);
    expect(s.indexOf('近い券')).toBeLessThan(s.indexOf('遠い券'));
    expect(s).not.toContain('切れた券');
    expect(s).not.toContain('終了した券');
    expect(String(m.altText)).toBe('回数券: 近い券 残り 2 回');
  });

  it('一覧: 使える券が無いときは、その旨を返す。多いときは 10 枚まで', () => {
    expect(text(buildTicketListMessage('テスト店', [ticket({ used_count: 5 })], TODAY))).toContain('お使いいただける回数券はありません');
    const many = Array.from({ length: 12 }, (_, i) => ticket({ id: `t${i}`, name: `券${i}番` }));
    const s = text(buildTicketListMessage(null, many, TODAY));
    expect(s.match(/券\d+番/g)?.length).toBe(TICKET_LIST_MAX + 1); // 10 枚 + 代わりの文（altText）の 1 回
    expect(s).toContain('ほか 2 枚');
  });

  it('使ったあと・期限の前のカード', () => {
    const used = text(buildTicketUsedMessage('テスト店', ticket({ used_count: 4 })));
    expect(used).toContain('1 回分ご利用');
    expect(used).toContain('残り 1 回');
    expect(used).toContain(TICKET_KEYWORD);
    expect(text(buildTicketUsedMessage(null, ticket({ used_count: 5 })))).toContain('使い切りました');
    const expiry = text(buildTicketExpiryMessage('テスト店', ticket(), TODAY));
    expect(expiry).toContain('あと 13 日');
    expect(expiry).toContain('2026年12月20日まで');
    expect(text(buildTicketExpiryMessage(null, ticket({ expires_on: TODAY }), TODAY))).toContain('本日まで');
  });

  it('お客様に送るカードに、金額・店舗のメモ・ID を載せない', () => {
    const t = ticket();
    for (const m of [buildTicketListMessage('テスト店', [t], TODAY), buildTicketUsedMessage('テスト店', t), buildTicketExpiryMessage('テスト店', t, TODAY)]) {
      const s = text(m);
      expect(s).not.toContain('20000');
      expect(s).not.toContain('20,000');
      expect(s).not.toContain('店頭で現金');
      expect(s).not.toContain('"c1"');
      expect(s).not.toContain('t1');
    }
  });
});

describe('ほかの機能との決まり', () => {
  it('「回数券確認」は、トークで「自動」の印が付く言葉・リッチメニューで選べる言葉に入っている', () => {
    expect(TICKET_KEYWORD).toBe('回数券確認');
    expect(CHAT_SYSTEM_COMMANDS).toContain(TICKET_KEYWORD);
    expect(RICH_MENU_KEYWORDS.map((k) => k.text)).toContain(TICKET_KEYWORD);
  });
});
