/**
 * Edge Function（send-reminders / send-follow-messages）が持っている
 * 「文面の決め方」と「差し込み」が、src/lib/message-designs.ts と同じ結果になること
 */
import fs from 'fs';
import path from 'path';
import { describe, expect, it } from 'vitest';
import { buildStarterDesign, fillDesignPayload, prepareMessageDesigns, resolveMessageDesign } from '@/lib/message-designs';
import { sampleReminderContext } from '@/lib/reminder-template';
import type { MessageDesignKind } from '@/types/store';

const read = (name: string) => fs.readFileSync(path.join(__dirname, '..', '..', '..', 'supabase', 'functions', name, 'index.ts'), 'utf-8').replace(/\r\n/g, '\n');
const blockOf = (src: string) => {
  const m = src.match(/\/\/ ===== message-designs:start =====\n([\s\S]*?)\/\/ ===== message-designs:end =====/);
  if (!m) throw new Error('message-designs の印が見つかりません');
  return m[1];
};
const reminders = read('send-reminders');
const follows = read('send-follow-messages');
const block = blockOf(reminders);
const deno = new Function(`${block}\nreturn { resolveMessageDesign, fillDesignPayload };`)() as {
  resolveMessageDesign: (store: unknown, kind: string) => unknown;
  fillDesignPayload: (payload: unknown, ctx: unknown) => unknown;
};

const KINDS: MessageDesignKind[] = ['reminder', 'same_day', 'before_time', 'follow'];
const ctx = sampleReminderContext('サンプル店', 1);
const payloadOf = (kind: MessageDesignKind) => prepareMessageDesigns({ [kind]: { mode: 'flex', flex: buildStarterDesign(kind, null, { daysBefore: 1, beforeMinutes: 60 }) } }).designs[kind]?.payload as Record<string, unknown>;

describe('Edge Function の message-designs', () => {
  it('2 つの Edge Function が同じ内容を持っている', () => {
    expect(blockOf(follows)).toBe(block);
  });

  it('文面の決め方が TS 版と同じ', () => {
    const payload = payloadOf('reminder');
    const stores = [
      {},
      { reminder_template: { body_text: 'a' }, follow_template: { body_text: 'b' } },
      { reminder_template: { body_text: 'a' }, message_designs: null },
      { reminder_template: { body_text: 'a' }, message_designs: { same_day: { mode: 'simple', simple: { body_text: 'c' } } } },
      { reminder_template: { body_text: 'a' }, message_designs: { same_day: { mode: 'simple' }, before_time: { mode: 'inherit' } } },
      { message_designs: { reminder: { mode: 'flex', payload }, follow: { mode: 'flex', payload } } },
      { message_designs: { reminder: { mode: 'flex' }, before_time: { mode: 'flex', payload }, follow: { mode: 'inherit' } } },
      { message_designs: 'x' },
    ];
    for (const store of stores) {
      for (const kind of KINDS) {
        expect(deno.resolveMessageDesign(store, kind), `${JSON.stringify(store).slice(0, 80)} / ${kind}`).toEqual(resolveMessageDesign(store as never, kind));
      }
    }
  });

  it('差し込みが TS 版と同じ（担当あり / なし・カルーセル・色分けした文字・ボタン）', () => {
    const bubble = (contents: unknown[]) => ({ type: 'bubble', body: { type: 'box', layout: 'vertical', contents } });
    const payloads: Array<Record<string, unknown>> = [
      ...KINDS.map(payloadOf),
      { type: 'flex', altText: '{担当スタッフ}', contents: bubble([{ type: 'text', text: 'x', contents: [{ type: 'span', text: '{お名前}' }, { type: 'span', text: '{担当スタッフ}' }] }]) },
      {
        type: 'flex',
        altText: '{お名前}様',
        contents: {
          type: 'carousel',
          contents: [
            bubble([{ type: 'box', layout: 'vertical', contents: [{ type: 'text', text: '担当' }, { type: 'separator' }, { type: 'text', text: '{担当スタッフ}' }] }]),
            { ...bubble([{ type: 'button', action: { type: 'uri', label: '{店舗名}', uri: 'https://example.com/{お名前}' } }]), footer: { type: 'box', layout: 'vertical', contents: [{ type: 'text', text: '{予約日} {予約時間}' }] } },
          ],
        },
      },
    ];
    for (const payload of payloads) {
      for (const c of [ctx, { ...ctx, staffName: '' }, { ...ctx, lineDisplayName: '' }]) {
        expect(deno.fillDesignPayload(payload, c)).toEqual(fillDesignPayload(payload, c));
      }
    }
  });

  it('どちらの Edge Function も、デザインがあればそれを送り、無ければ今までの組み立てを使う', () => {
    for (const src of [reminders, follows]) {
      expect(src).toContain('design.type === "flex" ? fillDesignPayload(design.payload, messageCtx) : buildFlexMessage(design.template, messageCtx)');
      // 列がまだ無い環境でも止まらない（列なしで読み直す）
      expect(src).toContain('message_designs を読めないため');
    }
    expect(reminders).toContain('resolveMessageDesign(storeInfo.store, job.kind === "before" ? "reminder" : job.kind)');
    expect(follows).toContain('resolveMessageDesign(store, "follow")');
  });
});
