import { describe, expect, it } from 'vitest';
import { buildLineFlexChecklist, findHiddenTemplateButtons, splitChecklist, type ChecklistInput } from '@/lib/line-flex-checklist';
import { buildTemplateFlex, defaultTemplateData } from '@/lib/line-flex-templates';
import type { BookingCardData, LineFlexItem } from '@/types/line-flex';

const data = { ...(defaultTemplateData('booking_card') as BookingCardData), buttons: [{ key: 'b1', label: '予約する', url: 'https://liff.line.me/1-a' }] };
const base: ChecklistInput = {
  design: false,
  selfId: 'self00000001',
  name: 'メニュー案内',
  noFlex: false,
  template: 'booking_card',
  data,
  hasOverride: false,
  contents: buildTemplateFlex('booking_card', data),
  contentsError: null,
  jsonError: null,
  altText: 'メニューのご案内',
  items: [{ key: 'main', type: 'main' }],
  itemsError: null,
  itemJsonError: null,
  quickRepliesError: null,
  keywordsText: 'メニュー',
  keywords: ['メニュー'],
  attachConfirm: false,
  attachReminder: false,
  attachFollow: false,
  sendOnFollow: false,
  enabled: true,
  others: [],
};
const keys = (input: Partial<ChecklistInput>) => buildLineFlexChecklist({ ...base, ...input }).map((x) => x.level + ':' + x.key);

describe('LINE メッセージの設定漏れの一覧', () => {
  it('そろっていれば何も出ない', () => {
    expect(buildLineFlexChecklist(base)).toEqual([]);
  });

  it('名前・通知の文が空なら保存できない', () => {
    const list = buildLineFlexChecklist({ ...base, name: ' ', altText: '' });
    expect(list.map((x) => x.key)).toEqual(['name', 'alt']);
    expect(list.every((x) => x.level === 'error')).toBe(true);
    expect(list[0].target).toBe('name');
    expect(list[1].target).toBe('alt');
  });

  it('JSON の間違いは JSON の欄へ。JSON がまだ無いときも同じ', () => {
    expect(buildLineFlexChecklist({ ...base, jsonError: 'カンマが抜けています' })[0]).toMatchObject({ level: 'error', target: 'json', message: expect.stringContaining('カンマが抜けています') });
    expect(keys({ template: 'custom', contents: null, contentsError: 'Flex の内容が空です' })).toEqual(['error:json-empty']);
  });

  it('送る内容の並び・クイックリプライのエラー', () => {
    expect(keys({ itemsError: '2 通目（テキスト）の文章を入力してください', quickRepliesError: 'クイックリプライ 1 つ目: ボタンの文字を入力してください' })).toEqual(['error:items', 'error:quick']);
    expect(keys({ itemJsonError: 'JSON として読み取れません', itemsError: '2 通目（Flex）: 空です' })).toEqual(['error:item-json']);
  });

  it('システムが使う言葉・ほかのメッセージと同じキーワードは保存できない', () => {
    expect(keys({ keywords: ['予約確認'], keywordsText: '予約確認' })).toEqual(['error:keyword-reserved']);
    const list = buildLineFlexChecklist({ ...base, others: [{ id: 'other0000001', name: '料金表', keywords: ['メニュー'] }, { id: base.selfId, name: '自分', keywords: ['メニュー'] }] });
    expect(list).toHaveLength(1);
    expect(list[0].message).toBe('キーワード「メニュー」は、「料金表」で使われています');
  });

  it('送り方が 1 つも無いと注意。ほかのメッセージから使われていれば出さない', () => {
    expect(keys({ keywords: [], keywordsText: '' })).toEqual(['warning:no-trigger']);
    expect(keys({ keywords: [], keywordsText: '', attachReminder: true })).toEqual([]);
    expect(keys({ keywords: [], keywordsText: '', sendOnFollow: true })).toEqual([]);
    const ref: LineFlexItem = { key: 'r1', type: 'ref', message_id: base.selfId };
    expect(keys({ keywords: [], keywordsText: '', others: [{ id: 'other0000001', name: '入口', items: [{ key: 'main', type: 'main' }, ref] }] })).toEqual([]);
    expect(keys({ keywords: [], keywordsText: '', others: [{ id: 'other0000001', name: '入口', quick_replies: [{ action: 'next', message_id: base.selfId }] }] })).toEqual([]);
  });

  it('出なくなるボタン・登録されないキーワード・有効 OFF・添えるときの通数', () => {
    const d = { ...data, buttons: [{ key: 'b1', label: '予約する', url: '' }] };
    const list = buildLineFlexChecklist({ ...base, data: d, contents: buildTemplateFlex('booking_card', d) });
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ level: 'warning', target: 'content' });
    expect(list[0].message).toContain('ボタン「予約する」のリンク先が入っていません');

    expect(keys({ keywordsText: 'メニュー, ' + 'あ'.repeat(60) })).toEqual(['warning:keyword-dropped']);
    expect(keys({ enabled: false })).toEqual(['warning:disabled']);
    const five: LineFlexItem[] = [{ key: 'main', type: 'main' }, ...[1, 2, 3, 4].map((n) => ({ key: 't' + n, type: 'text' as const, text: 'a' }))];
    expect(keys({ items: five, attachConfirm: true })).toEqual(['warning:attach-over']);
    expect(keys({ items: five })).toEqual([]);
  });

  it('自由編集の内容が LINE の決まりに合わないときは、注意として出す（保存は止めない）', () => {
    const contents = { type: 'bubble', body: { type: 'box', layout: 'vertical', contents: [{ type: 'text', text: '' }, { type: 'button' }, { type: 'image', url: '' }] } };
    const list = buildLineFlexChecklist({ ...base, hasOverride: true, contents });
    expect(list.map((x) => x.key)).toEqual(['spec-0', 'spec-1', 'spec-more']);
    expect(list.every((x) => x.level === 'warning' && x.target === 'json')).toBe(true);
    expect(list[0].message).toContain('LINE で送れないおそれがあります');
  });

  it('Flex Message なしのときは、Flex の項目を見ない', () => {
    expect(keys({ noFlex: true, altText: '', contentsError: 'Flex の内容が空です', jsonError: 'x', items: [{ key: 't1', type: 'text', text: 'こんにちは' }] })).toEqual([]);
  });

  it('デザインを作る画面では、名前・通知の文・送り方を見ない', () => {
    expect(keys({ design: true, name: '', altText: '', keywords: [], keywordsText: '', enabled: false })).toEqual([]);
    expect(keys({ design: true, designError: '「押したら次のメッセージを送る」ボタンは使えません' })).toEqual(['error:design']);
  });

  it('保存できない理由と注意に分ける', () => {
    const { errors, warnings } = splitChecklist(buildLineFlexChecklist({ ...base, name: '', enabled: false }));
    expect(errors.map((x) => x.key)).toEqual(['name']);
    expect(warnings.map((x) => x.key)).toEqual(['disabled']);
  });
});

describe('出なくなるボタン', () => {
  it('文字だけ・リンク先だけ・形のおかしいリンク先', () => {
    expect(findHiddenTemplateButtons({ buttons: [{ key: 'a', label: '予約', url: '' }, { key: 'b', label: '', url: 'https://example.com' }, { key: 'c', label: '地図', url: 'example.com' }, { key: 'd', label: 'OK', url: 'tel:0312345678' }, { key: 'e', label: '', url: '' }] })).toHaveLength(3);
  });
  it('共通ボタンは、リンク先を入れたのに文字が無いときだけ', () => {
    expect(findHiddenTemplateButtons({ items: [], button_label: '予約する', button_url: '' })).toEqual([]);
    expect(findHiddenTemplateButtons({ items: [], button_label: '', button_url: 'https://example.com' })).toHaveLength(1);
  });
});
