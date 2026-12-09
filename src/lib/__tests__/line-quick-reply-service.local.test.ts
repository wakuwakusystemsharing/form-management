/**
 * クイックリプライ（local = JSON）の通し確認
 * 保存 → キーワード応答に付く → 押された（記録・タグ付け・次のメッセージ）→ いくつかのメッセージをつなげるときは最後の 1 通だけ
 */
import fs from 'fs';
import os from 'os';
import path from 'path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

let tmpDir = '';
let originalCwd = '';
let service: typeof import('@/lib/line-flex-service');
let answers: typeof import('@/lib/line-flex-answers');

const origin = 'https://app.example.com';
const dataFile = (name: string) => path.join(tmpDir, 'data', name);
const readJson = (name: string) => JSON.parse(fs.readFileSync(dataFile(name), 'utf-8'));
const notice = (title: string) => ({ title, text: '本文', button: null }) as never;
type Msg = Record<string, unknown> & { quickReply?: { items: Array<{ action: Record<string, unknown> }> } };

beforeAll(async () => {
  originalCwd = process.cwd();
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'line-quick-reply-'));
  process.chdir(tmpDir);
  process.env.NEXT_PUBLIC_APP_ENV = 'local';
  fs.mkdirSync(path.join(tmpDir, 'data'), { recursive: true });
  fs.writeFileSync(dataFile('stores.json'), JSON.stringify([{ id: 'st0001', name: 'A店' }]));
  fs.writeFileSync(dataFile('customers.json'), JSON.stringify([{ id: 'cu1', store_id: 'st0001', name: '山田', line_user_id: 'U1', tags: ['既存'] }]));
  service = await import('@/lib/line-flex-service');
  answers = await import('@/lib/line-flex-answers');
}, 120000);

afterAll(() => {
  process.chdir(originalCwd);
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

describe('クイックリプライ付きの LINE メッセージ', () => {
  it('保存すると、キーワード応答の最後の 1 通にボタンが付く', async () => {
    const coupon = await service.createLineFlexMessage('st0001', { id: 'couponcoupon', name: 'クーポン', template: 'notice_card', alt_text: 'クーポン', data: notice('クーポン') }, origin);
    expect(coupon.ok).toBe(true);
    const r = await service.createLineFlexMessage(
      'st0001',
      {
        id: 'campaign0001',
        name: 'キャンペーン',
        template: 'notice_card',
        alt_text: 'キャンペーン',
        keywords: ['キャンペーン'],
        data: notice('キャンペーン'),
        items: [{ key: 'main', type: 'main' }, { key: 't1', type: 'text', text: '気になりますか？' }],
        quick_replies: [
          { id: 'qryes', label: '興味あり', action: 'next', message_id: 'couponcoupon', tags: ['興味あり'] },
          { id: 'qrno', label: '今回はいい', action: 'next', tags: ['見送り'] },
          { id: 'qrcheck', label: '予約確認', action: 'message' },
        ],
      },
      origin
    );
    expect(r.ok).toBe(true);
    const reply = (await service.findLineFlexReplyForText('st0001', 'キャンペーン')) as Msg[];
    expect(reply).toHaveLength(2);
    expect(reply[0].quickReply).toBeUndefined();
    expect(reply[1].quickReply!.items.map((i) => i.action)).toEqual([
      { type: 'postback', label: '興味あり', data: 'lf:campaign0001:qryes', displayText: '興味あり' },
      { type: 'postback', label: '今回はいい', data: 'lf:campaign0001:qrno', displayText: '今回はいい' },
      { type: 'message', label: '予約確認', text: '予約確認' },
    ]);
    const saved = (readJson('line_flex_messages.json') as Array<{ id: string; quick_replies: unknown[] }>).find((x) => x.id === 'campaign0001')!;
    expect(saved.quick_replies).toHaveLength(3);
  });

  it('押されると、記録・タグ付けをして次のメッセージを返す。返すものが無いボタンは、記録とタグだけ', async () => {
    const next = (await service.handleLineFlexPostback('st0001', 'U1', 'lf:campaign0001:qryes')) as Msg[];
    expect((next[0] as { altText?: string }).altText).toBe('クーポン');
    expect(await service.handleLineFlexPostback('st0001', 'U1', 'lf:campaign0001:qrno')).toBeNull();
    const customers = readJson('customers.json') as Array<{ id: string; tags: string[] }>;
    expect(customers.find((c) => c.id === 'cu1')?.tags).toEqual(['既存', '興味あり', '見送り']);
    const rows = await answers.listLineFlexAnswers('st0001', 'campaign0001');
    expect(rows.map((x) => [x.button_key, x.question, x.label])).toEqual([
      ['qryes', 'クイックリプライ', '興味あり'],
      ['qrno', 'クイックリプライ', '今回はいい'],
    ]);
  });

  it('いくつかのメッセージをつなげて送るとき（あいさつメッセージ・差し込み）は、最後の 1 通のボタンだけを残す', async () => {
    const rows = readJson('line_flex_messages.json') as Array<Record<string, unknown>>;
    for (const row of rows) {
      row.send_on_follow = true;
      row.attach_confirm = true;
    }
    fs.writeFileSync(dataFile('line_flex_messages.json'), JSON.stringify(rows));
    for (const list of [(await service.listLineFlexGreetingMessages('st0001')) as Msg[], (await service.listLineFlexAttachments('st0001', 'confirm')) as Msg[]]) {
      expect(list.length).toBeGreaterThanOrEqual(2);
      expect(list.slice(0, -1).some((m) => 'quickReply' in m)).toBe(false);
    }
  });

  it('消えた LINE メッセージを指すボタンは保存できない', async () => {
    const r = await service.createLineFlexMessage(
      'st0001',
      { id: 'badbadbadbad', name: 'x', template: 'notice_card', alt_text: 'x', data: notice('x'), quick_replies: [{ id: 'q1', label: '次へ', action: 'next', message_id: 'zzzzzzzzzzzz' }] },
      origin
    );
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toContain('見つかりません');
  });
});
