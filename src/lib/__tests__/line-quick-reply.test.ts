/**
 * クイックリプライ（メッセージの下に出る、押すと消えるボタン）
 * - 入力の正規化・検証
 * - LINE に送る形（quickReply）と、押されたときの対応表（branches）
 * - 最後の 1 通にだけ付ける
 * - LINE メッセージの保存（prepareLineFlexMessage）への組み込み
 */
import { describe, expect, it } from 'vitest';
import {
  QUICK_REPLY_LABEL_MAX,
  QUICK_REPLY_MAX,
  QUICK_REPLY_QUESTION,
  attachQuickReply,
  buildQuickReply,
  keepLastQuickReply,
  normalizeQuickReplies,
  validateQuickReplies,
  type LineQuickReply,
  type QuickReplyButton,
} from '@/lib/line-quick-reply';
import { prepareLineFlexMessage } from '@/lib/line-flex-service';
import type { LineFlexMessage, LineFlexMessageInput } from '@/types/line-flex';

const btn = (o: Partial<QuickReplyButton> & { id: string }): QuickReplyButton => ({ label: 'ボタン', action: 'message', ...o });

describe('normalizeQuickReplies', () => {
  it('形を整える（前後の空白・タグ・動きに関係ない項目を落とす）', () => {
    const out = normalizeQuickReplies([
      { id: 'qra', label: ' 予約する ', action: 'message', text: ' 予約確認 ', url: 'https://x', tags: ['a'] },
      { id: 'qrb', label: '見る', action: 'url', url: ' https://example.com ', text: 'x' },
      { id: 'qrc', label: '興味あり', action: 'next', message_id: 'abcdefghij12', tags: ['興味あり', ' 興味あり ', ''] },
    ]);
    expect(out).toEqual([
      { id: 'qra', label: '予約する', action: 'message', text: '予約確認' },
      { id: 'qrb', label: '見る', action: 'url', url: 'https://example.com' },
      { id: 'qrc', label: '興味あり', action: 'next', message_id: 'abcdefghij12', tags: ['興味あり'] },
    ]);
  });

  it('配列でない・中身がおかしいものは空。ID が無い・重なるものは振り直す。13 個まで', () => {
    expect(normalizeQuickReplies(null)).toEqual([]);
    expect(normalizeQuickReplies('x')).toEqual([]);
    const out = normalizeQuickReplies([{ label: 'a' }, { id: 'same', label: 'b' }, { id: 'same', label: 'c' }, 'x', { id: 'bad id!', label: 'd' }]);
    expect(out).toHaveLength(4);
    expect(new Set(out.map((b) => b.id)).size).toBe(4);
    for (const b of out) expect(b.id).toMatch(/^[A-Za-z0-9_-]{1,40}$/);
    expect(out[0].action).toBe('message');
    expect(normalizeQuickReplies(Array.from({ length: 20 }, (_, i) => ({ id: `q${i}`, label: `b${i}` })))).toHaveLength(QUICK_REPLY_MAX);
  });

  it('「次のメッセージを返す」を使えない場所では、文字を送るボタンにする', () => {
    const out = normalizeQuickReplies([{ id: 'qra', label: '興味あり', action: 'next', message_id: 'abcdefghij12', tags: ['t'] }], { allowNext: false });
    expect(out).toEqual([{ id: 'qra', label: '興味あり', action: 'message' }]);
  });
});

describe('validateQuickReplies', () => {
  it('問題が無ければ null', () => {
    expect(validateQuickReplies([])).toBeNull();
    expect(
      validateQuickReplies(
        [btn({ id: 'a', label: '予約確認' }), btn({ id: 'b', action: 'url', url: 'https://example.com' }), btn({ id: 'c', action: 'url', url: 'tel:0312345678' }), btn({ id: 'd', action: 'next', message_id: 'abcdefghij12' }), btn({ id: 'e', action: 'next', tags: ['興味あり'] })],
        { existingIds: new Set(['abcdefghij12']) }
      )
    ).toBeNull();
  });

  it('ボタンの文字が空・長すぎる', () => {
    expect(validateQuickReplies([btn({ id: 'a', label: '' })])).toContain('1 つ目');
    expect(validateQuickReplies([btn({ id: 'a' }), btn({ id: 'b', label: 'あ'.repeat(QUICK_REPLY_LABEL_MAX + 1) })])).toContain('2 つ目');
    expect(validateQuickReplies([btn({ id: 'b', label: 'あ'.repeat(QUICK_REPLY_LABEL_MAX) })])).toBeNull();
  });

  it('動きごとの入力', () => {
    expect(validateQuickReplies([btn({ id: 'a', text: 'あ'.repeat(301) })])).toContain('送る文字');
    expect(validateQuickReplies([btn({ id: 'a', action: 'url' })])).toContain('URL');
    expect(validateQuickReplies([btn({ id: 'a', action: 'url', url: 'javascript:alert(1)' })])).toContain('URL');
    expect(validateQuickReplies([btn({ id: 'a', action: 'next' })])).toContain('次に返す');
    expect(validateQuickReplies([btn({ id: 'a', action: 'next', message_id: 'zzzzzzzzzzzz' })], { existingIds: new Set(['abcdefghij12']) })).toContain('見つかりません');
  });

  it('13 個を超えると保存できない', () => {
    expect(validateQuickReplies(Array.from({ length: QUICK_REPLY_MAX + 1 }, (_, i) => btn({ id: `q${i}` })))).toContain(`${QUICK_REPLY_MAX} 個まで`);
  });
});

describe('buildQuickReply（LINE に送る形）', () => {
  const buttons = [
    btn({ id: 'qra', label: '予約する', text: '予約確認' }),
    btn({ id: 'qrb', label: 'そのまま送る' }),
    btn({ id: 'qrc', label: 'サイト', action: 'url', url: 'https://example.com' }),
    btn({ id: 'qrd', label: '興味あり', action: 'next', message_id: 'abcdefghij12', tags: ['興味あり'] }),
    btn({ id: 'qre', label: '今回はいい', action: 'next', tags: ['見送り'] }),
  ];

  it('文字を送る / URL を開く / 次のメッセージ（postback）を作り、対応表を返す', () => {
    const r = buildQuickReply(buttons, { messageId: 'msgmsgmsgmsg', showText: true });
    expect(r.quickReply).toEqual({
      items: [
        { type: 'action', action: { type: 'message', label: '予約する', text: '予約確認' } },
        { type: 'action', action: { type: 'message', label: 'そのまま送る', text: 'そのまま送る' } },
        { type: 'action', action: { type: 'uri', label: 'サイト', uri: 'https://example.com' } },
        { type: 'action', action: { type: 'postback', label: '興味あり', data: 'lf:msgmsgmsgmsg:qrd', displayText: '興味あり' } },
        { type: 'action', action: { type: 'postback', label: '今回はいい', data: 'lf:msgmsgmsgmsg:qre', displayText: '今回はいい' } },
      ],
    });
    expect(r.branches).toEqual({
      qrd: { label: '興味あり', question: QUICK_REPLY_QUESTION, tags: ['興味あり'], next: { type: 'message', id: 'abcdefghij12' } },
      qre: { label: '今回はいい', question: QUICK_REPLY_QUESTION, tags: ['見送り'], next: { type: 'none' } },
    });
  });

  it('トークに選んだ文字を出さない設定なら displayText を付けない', () => {
    const r = buildQuickReply(buttons, { messageId: 'msgmsgmsgmsg', showText: false });
    const items = (r.quickReply as { items: Array<{ action: Record<string, unknown> }> }).items;
    expect('displayText' in items[3].action).toBe(false);
  });

  it('ボタンが無ければ null。メッセージ ID の無い場所（リッチメニュー）では postback を作らない', () => {
    expect(buildQuickReply([], { showText: true })).toEqual({ quickReply: null, branches: {} });
    const r = buildQuickReply(buttons, { showText: true });
    expect((r.quickReply as { items: unknown[] }).items).toHaveLength(3);
    expect(r.branches).toEqual({});
  });
});

describe('attachQuickReply / keepLastQuickReply（最後の 1 通にだけ付ける）', () => {
  const qr: LineQuickReply = { items: [{ type: 'action', action: { type: 'message', label: 'a', text: 'a' } }] };

  it('最後のメッセージに付ける。元の配列・メッセージは書き換えない', () => {
    const first = { type: 'flex', altText: 'x', contents: {} };
    const last = { type: 'text', text: 'y' };
    const messages = [first, last];
    const out = attachQuickReply(messages, qr);
    expect(out[0]).toEqual(first);
    expect(out[1]).toEqual({ ...last, quickReply: qr });
    expect('quickReply' in last).toBe(false);
    expect(attachQuickReply([], qr)).toEqual([]);
    expect(attachQuickReply(messages, null)).toEqual(messages);
  });

  it('途中のメッセージに付いているものは外し、最後のものだけ残す', () => {
    const a = { type: 'text', text: 'a', quickReply: qr };
    const b = { type: 'text', text: 'b' };
    const c = { type: 'text', text: 'c', quickReply: qr };
    expect(keepLastQuickReply([a, b])).toEqual([{ type: 'text', text: 'a' }, b]);
    expect(keepLastQuickReply([a, c])).toEqual([{ type: 'text', text: 'a' }, c]);
    expect('quickReply' in a).toBe(true);
    const same = [b, c];
    expect(keepLastQuickReply(same)).toBe(same);
  });
});

describe('LINE メッセージの保存への組み込み（prepareLineFlexMessage）', () => {
  const origin = 'https://app.example.com';
  const base: LineFlexMessageInput = {
    id: 'abcdefghij12',
    name: 'お知らせ',
    template: 'booking_card',
    alt_text: 'お知らせ',
    data: { title: 'タイトル', text: '本文', buttons: [{ key: '1', label: '予約', url: 'https://example.com/a' }] } as LineFlexMessageInput['data'],
    items: [{ key: 'main', type: 'main' }, { key: 't1', type: 'text', text: 'どちらにしますか？' }],
  };
  const other = { id: 'couponcoupon', store_id: 'st0001', payload: { type: 'flex', altText: 'c', contents: {} } } as unknown as LineFlexMessage;

  it('最後の 1 通にだけ quickReply を付け、Flex 本体（payload）には付けない。postback のボタンは対応表に入る', () => {
    const r = prepareLineFlexMessage(
      'st0001',
      { ...base, quick_replies: [{ id: 'qra', label: '予約確認', action: 'message' }, { id: 'qrb', label: '興味あり', action: 'next', message_id: 'couponcoupon', tags: ['興味あり'] }] },
      origin,
      null,
      [other]
    );
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.value.quick_replies).toHaveLength(2);
    const payloads = r.value.payloads as Array<Record<string, unknown>>;
    expect(payloads).toHaveLength(2);
    expect('quickReply' in payloads[0]).toBe(false);
    expect((payloads[1].quickReply as { items: unknown[] }).items).toHaveLength(2);
    expect('quickReply' in (r.value.payload as Record<string, unknown>)).toBe(false);
    expect(r.value.branches.qrb).toEqual({ label: '興味あり', question: QUICK_REPLY_QUESTION, tags: ['興味あり'], next: { type: 'message', id: 'couponcoupon' } });
  });

  it('入力に無いときは、保存済みのクイックリプライを引き継ぐ（一覧の「プレビュー編集」など）。空の配列を渡すと消える', () => {
    const first = prepareLineFlexMessage('st0001', { ...base, quick_replies: [{ id: 'qra', label: '予約確認', action: 'message' }] }, origin, null, [other]);
    if (!first.ok) throw new Error(first.error);
    const kept = prepareLineFlexMessage('st0001', { ...base }, origin, first.value, [other]);
    expect(kept.ok && kept.value.quick_replies).toHaveLength(1);
    const cleared = prepareLineFlexMessage('st0001', { ...base, quick_replies: [] }, origin, first.value, [other]);
    expect(cleared.ok && cleared.value.quick_replies).toEqual([]);
    if (cleared.ok) expect((cleared.value.payloads as Array<Record<string, unknown>>).some((p) => 'quickReply' in p)).toBe(false);
  });

  it('検証に通らない内容・消えた LINE メッセージを指すボタンは 400', () => {
    const bad = prepareLineFlexMessage('st0001', { ...base, quick_replies: [{ id: 'qra', label: '', action: 'message' }] }, origin, null, [other]);
    expect(bad.ok).toBe(false);
    if (!bad.ok) expect(bad.status).toBe(400);
    const missing = prepareLineFlexMessage('st0001', { ...base, quick_replies: [{ id: 'qra', label: '次へ', action: 'next', message_id: 'zzzzzzzzzzzz' }] }, origin, null, [other]);
    expect(missing.ok).toBe(false);
  });
});
