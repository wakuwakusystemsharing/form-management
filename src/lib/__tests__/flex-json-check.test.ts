import { describe, expect, it } from 'vitest';
import { checkFlexJsonText, checkFlexSpec, findJsonSyntaxError, flexJsonCheckMessage } from '@/lib/flex-json-check';
import { buildTemplateFlex, defaultTemplateData, LINE_FLEX_TEMPLATES } from '@/lib/line-flex-templates';
import type { BookingCardData } from '@/types/line-flex';

const bubble = (body: unknown[]) => ({ type: 'bubble', body: { type: 'box', layout: 'vertical', contents: body } });
const text = (obj: unknown) => JSON.stringify(obj, null, 2);

describe('JSON の書き間違いの場所', () => {
  it('正しい JSON は null', () => {
    expect(findJsonSyntaxError('{"a": [1, 2.5, -3e2, true, false, null, "x\\n\\t\\"y\\""], "b": {}}')).toBeNull();
    expect(findJsonSyntaxError(JSON.stringify({ a: 'あ\n"い"', b: [{}, []] }))).toBeNull();
  });

  it('カンマの抜け: 抜けている行を指す', () => {
    const src = '{\n  "type": "bubble"\n  "size": "mega"\n}';
    const e = findJsonSyntaxError(src)!;
    expect(e.message).toContain('カンマ「,」が抜けています');
    expect(e.line).toBe(2);
    expect(e.excerpt.find((l) => l.current)?.text).toBe('  "type": "bubble"');
  });

  it('最後の余分なカンマ', () => {
    const e = findJsonSyntaxError('{\n  "a": 1,\n  "b": [1, 2,],\n}')!;
    expect(e.message).toContain('余分なカンマ');
    expect(e.line).toBe(3);
    const e2 = findJsonSyntaxError('{\n  "a": 1,\n}')!;
    expect(e2.message).toContain('余分なカンマ');
    expect(e2.line).toBe(2);
  });

  it('括弧が閉じられていない: 開いた行を知らせる', () => {
    const e = findJsonSyntaxError('{\n  "body": {\n    "type": "box"\n')!;
    expect(e.message).toContain('閉じられていません');
    expect(e.message).toContain('2 行目');
  });

  it('括弧が 1 つ多い・種類が合っていない', () => {
    expect(findJsonSyntaxError('{"a": 1}}')!.message).toContain('1 つ多い');
    expect(findJsonSyntaxError('{"a": [1, 2}')!.message).toContain('括弧の種類が合っていません');
  });

  it('" で囲んでいない名前・値、\' で囲んだ文字', () => {
    expect(findJsonSyntaxError('{type: "bubble"}')!.message).toContain('項目の名前「type」が " で囲まれていません');
    expect(findJsonSyntaxError('{"type": bubble}')!.message).toContain('「bubble」が " で囲まれていません');
    expect(findJsonSyntaxError("{'type': 'bubble'}")!.message).toContain("'");
    expect(findJsonSyntaxError('{"wrap": True}')!.message).toContain('小文字');
  });

  it('全角の記号・引用符・スペース、コメント', () => {
    expect(findJsonSyntaxError('{"a": 1，"b": 2}')!.message).toContain('全角の記号');
    expect(findJsonSyntaxError('{“a”: 1}')!.message).toContain('引用符');
    expect(findJsonSyntaxError('{\n　"a": 1}')!.message).toContain('全角スペース');
    expect(findJsonSyntaxError('{\n  // メモ\n  "a": 1}')!.message).toContain('コメント');
  });

  it('文字の途中の改行・コロンの抜け・2 つ続けた JSON', () => {
    expect(findJsonSyntaxError('{"a": "こんにちは\nです"}')!.message).toContain('改行');
    expect(findJsonSyntaxError('{"a" 1}')!.message).toContain('コロン');
    expect(findJsonSyntaxError('{"a": 1}\n{"b": 2}')!.message).toContain('2 つ続けて');
  });

  it('行と位置は 1 始まり', () => {
    const e = findJsonSyntaxError('{\n  "a": 1,\n  "b": ?\n}')!;
    expect(e.line).toBe(3);
    expect(e.column).toBe(8);
  });
});

describe('LINE の決まり', () => {
  it('テンプレートが作る Flex は、どれも問題なし', () => {
    for (const t of LINE_FLEX_TEMPLATES) {
      if (t.id === 'custom') continue;
      const flex = buildTemplateFlex(t.id, defaultTemplateData(t.id));
      if (!flex) continue;
      expect(checkFlexSpec(flex).filter((x) => x.level === 'error'), t.id).toEqual([]);
    }
    const data = { ...(defaultTemplateData('booking_card') as BookingCardData), image_url: 'https://example.com/a.jpg', buttons: [{ key: 'b1', label: '予約する', url: 'https://liff.line.me/1-a' }, { key: 'b2', label: '次へ', url: 'next:abcdefghij12?tags=a' }, { key: 'b3', label: '電話', url: 'tel:0312345678' }] };
    expect(checkFlexSpec(buildTemplateFlex('booking_card', data))).toEqual([]);
  });

  it('使えない type・layout の抜け', () => {
    const issues = checkFlexSpec(bubble([{ type: 'label', text: 'a' }, { type: 'box', contents: [] }]));
    expect(issues[0].where).toBe('body（本文） › 上から 1 番目（label）');
    expect(issues[0].message).toContain('type「label」は使えません');
    expect(issues[1].message).toContain('layout');
  });

  it('空の文字・数字のままの文字', () => {
    const issues = checkFlexSpec(bubble([{ type: 'text', text: '' }, { type: 'text', text: 1200 }, { type: 'text', text: 'ok' }]));
    expect(issues.map((x) => x.message)).toEqual([expect.stringContaining('空です'), expect.stringContaining('数字のまま')]);
  });

  it('ボタン: action・label・リンク先', () => {
    const issues = checkFlexSpec(
      bubble([
        { type: 'button' },
        { type: 'button', action: { type: 'uri', uri: 'https://example.com' } },
        { type: 'button', action: { type: 'uri', label: '開く', uri: 'example.com' } },
        { type: 'button', action: { type: 'link', label: '開く' } },
        { type: 'button', action: { type: 'message', label: '送る', text: '予約確認' } },
      ])
    );
    expect(issues.map((x) => x.message)).toEqual([
      expect.stringContaining('action（押したときの動き）がありません'),
      expect.stringContaining('label'),
      expect.stringContaining('https:// か tel:'),
      expect.stringContaining('action の type'),
    ]);
    expect(issues[2].where).toContain('button「開く」');
  });

  it('画像の URL・色・カードの大きさ・ブロックの形', () => {
    const issues = checkFlexSpec({
      type: 'bubble',
      size: 'large',
      hero: { type: 'image', url: 'http://example.com/a.jpg' },
      body: { type: 'text', text: 'a' },
      footer: { type: 'box', layout: 'vertical', backgroundColor: 'red', contents: [] },
    });
    const msgs = issues.map((x) => x.message).join('\n');
    expect(msgs).toContain('size は');
    expect(msgs).toContain('https:// で始まる URL');
    expect(msgs).toContain('body の type は box');
    expect(msgs).toContain('#RRGGBB');
  });

  it('icon は baseline の中だけ・カルーセルは何枚目かを出す', () => {
    const issues = checkFlexSpec({ type: 'carousel', contents: [bubble([{ type: 'text', text: 'a' }]), bubble([{ type: 'icon', url: 'https://example.com/i.png' }])] });
    expect(issues).toHaveLength(1);
    expect(issues[0].where).toContain('2 枚目のカード');
    expect(issues[0].message).toContain('baseline');
    expect(checkFlexSpec(bubble([{ type: 'box', layout: 'baseline', contents: [{ type: 'icon', url: 'https://example.com/i.png' }, { type: 'text', text: 'a' }] }]))).toEqual([]);
  });

  it('色分けした文字（span）は通る', () => {
    expect(checkFlexSpec(bubble([{ type: 'text', contents: [{ type: 'span', text: 'a', color: '#ff0000' }] }]))).toEqual([]);
  });
});

describe('JSON の欄の確認', () => {
  it('空・正しい JSON', () => {
    expect(checkFlexJsonText('  ').status).toBe('empty');
    const ok = checkFlexJsonText(text(bubble([{ type: 'text', text: 'こんにちは' }])));
    expect(ok.status).toBe('ok');
    if (ok.status === 'ok') expect(ok.summary.bubbles).toBe(1);
  });

  it('type: flex ごと貼り付けたら、中身を使う', () => {
    const r = checkFlexJsonText(text({ type: 'flex', altText: 'a', contents: bubble([{ type: 'text', text: 'a' }]) }));
    expect(r.status).toBe('ok');
    if (r.status === 'ok') expect(r.contents.type).toBe('bubble');
  });

  it('書き間違いは行つきの 1 行になる', () => {
    const r = checkFlexJsonText('{\n  "type": "bubble",\n}');
    expect(r.status).toBe('syntax');
    expect(flexJsonCheckMessage(r)).toMatch(/^JSON として読み取れません（2 行目: /);
  });

  it('いちばん外側の形の間違いを、貼り付けたものに合わせて知らせる', () => {
    const msg = (v: unknown) => flexJsonCheckMessage(checkFlexJsonText(text(v)));
    expect(msg([bubble([])])).toContain('carousel');
    expect(msg({ type: 'text', text: 'こんにちは' })).toContain('ふつうの「text」メッセージ');
    expect(msg({ type: 'box', layout: 'vertical', contents: [] })).toContain('bubble の中');
    expect(msg({ body: {} })).toContain('"type" がありません');
    expect(msg({ messages: [] })).toContain('messages から始まる');
    expect(msg({ type: 'carousel', contents: [] })).toContain('カードが 1 枚もありません');
  });

  it('LINE の決まりに合わないときは invalid で、件数も出す', () => {
    const r = checkFlexJsonText(text(bubble([{ type: 'text', text: '' }, { type: 'button' }])));
    expect(r.status).toBe('invalid');
    expect(flexJsonCheckMessage(r)).toContain('ほか 1 件');
  });
});
