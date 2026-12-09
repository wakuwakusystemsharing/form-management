import { describe, expect, it } from 'vitest';
import {
  MESSAGE_DESIGN_KINDS,
  buildStarterDesign,
  defaultDesignMode,
  designModeOf,
  fillDesignPayload,
  normalizeMessageDesigns,
  prepareMessageDesigns,
  resolveMessageDesign,
} from '@/lib/message-designs';
import { sampleReminderContext, type ReminderContext } from '@/lib/reminder-template';
import type { StoreMessageDesigns } from '@/types/store';

const ctx: ReminderContext = { ...sampleReminderContext('サンプル店', 1) };
const bubble = (texts: unknown[]) => ({ type: 'bubble', body: { type: 'box', layout: 'vertical', contents: texts } });
const flexOf = (contents: unknown) => ({ template: 'custom' as const, data: {} as never, flex_override: contents as never, alt_text: '{お名前}様へのお知らせ' });

describe('メッセージのデザイン: 種類と既定', () => {
  it('4 種類あり、当日・直前は「予約リマインダーと同じ」、ほかは「かんたん」が既定', () => {
    expect(MESSAGE_DESIGN_KINDS.map((k) => k.id)).toEqual(['reminder', 'same_day', 'before_time', 'follow']);
    expect(defaultDesignMode('reminder')).toBe('simple');
    expect(defaultDesignMode('follow')).toBe('simple');
    expect(defaultDesignMode('same_day')).toBe('inherit');
    expect(defaultDesignMode('before_time')).toBe('inherit');
    expect(designModeOf(null, 'same_day')).toBe('inherit');
    expect(designModeOf({ same_day: { mode: 'flex' } }, 'same_day')).toBe('flex');
  });
});

describe('normalizeMessageDesigns', () => {
  it('知らない種類・形のおかしい値を捨てる', () => {
    expect(normalizeMessageDesigns(null)).toEqual({});
    expect(normalizeMessageDesigns('x')).toEqual({});
    expect(normalizeMessageDesigns({ other: { mode: 'flex' }, reminder: 'x' })).toEqual({});
  });
  it('予約リマインダー・フォローでは「同じ」を選べない（かんたんに直す）', () => {
    const out = normalizeMessageDesigns({ reminder: { mode: 'inherit' }, follow: { mode: 'inherit' }, same_day: { mode: 'inherit' } });
    expect(out.reminder?.mode).toBe('simple');
    expect(out.follow?.mode).toBe('simple');
    expect(out.same_day?.mode).toBe('inherit');
  });
  it('届いた payload は捨てる（サーバーが作り直す）', () => {
    const out = normalizeMessageDesigns({ reminder: { mode: 'flex', flex: flexOf(bubble([])), payload: { type: 'text', text: 'x' } } });
    expect(out.reminder?.payload).toBeUndefined();
  });
});

describe('prepareMessageDesigns', () => {
  it('自由に作る: 送信用のメッセージを組み立てる', () => {
    const r = prepareMessageDesigns({ same_day: { mode: 'flex', flex: flexOf(bubble([{ type: 'text', text: '{お名前}様' }])) } });
    expect(r.error).toBeNull();
    const p = r.designs.same_day?.payload as Record<string, unknown>;
    expect(p.type).toBe('flex');
    expect(p.altText).toBe('{お名前}様へのお知らせ');
    expect((p.contents as { type: string }).type).toBe('bubble');
  });
  it('通知の文が空なら、種類ごとの既定の文を入れる', () => {
    const r = prepareMessageDesigns({ follow: { mode: 'flex', flex: { ...flexOf(bubble([{ type: 'text', text: 'a' }])), alt_text: '' } } });
    expect((r.designs.follow?.payload as { altText: string }).altText).toBe('ご来店ありがとうございました');
  });
  it('自由に作る なのに内容が無い・形がおかしいと保存できない（種類の名前つき）', () => {
    expect(prepareMessageDesigns({ before_time: { mode: 'flex' } }).error).toContain('直前リマインダー');
    expect(prepareMessageDesigns({ reminder: { mode: 'flex', flex: flexOf({ type: 'box' }) } }).error).toContain('予約リマインダー');
  });
  it('「次のメッセージを送る」ボタン・分岐アンケートは使えない', () => {
    const withNext = bubble([{ type: 'button', action: { type: 'uri', label: '次へ', uri: 'next:abcdefghijkl' } }]);
    expect(prepareMessageDesigns({ reminder: { mode: 'flex', flex: flexOf(withNext) } }).error).toContain('次のメッセージ');
    expect(prepareMessageDesigns({ reminder: { mode: 'flex', flex: { template: 'scenario', data: {} as never } } }).error).toBeTruthy();
  });
  it('かんたん のときは、作りかけのデザインを残すが payload は持たない', () => {
    const r = prepareMessageDesigns({ same_day: { mode: 'simple', simple: { body_text: 'こんにちは' }, flex: flexOf(bubble([{ type: 'text', text: 'a' }])) } });
    expect(r.error).toBeNull();
    expect(r.designs.same_day?.payload).toBeUndefined();
    expect(r.designs.same_day?.flex).toBeTruthy();
    expect(r.designs.same_day?.simple).toEqual({ body_text: 'こんにちは' });
  });
  it('かんたん の文面の形がおかしいと保存できない', () => {
    expect(prepareMessageDesigns({ same_day: { mode: 'simple', simple: { body_text: 1 } } }).error).toContain('当日リマインダー');
    expect(prepareMessageDesigns({ same_day: { mode: 'simple', simple: { body_text: 'あ'.repeat(2001) } } }).error).toContain('2000');
  });
});

describe('resolveMessageDesign（送るときにどの文面を使うか）', () => {
  const payload = { type: 'flex', altText: 'a', contents: bubble([]) };
  const base = { reminder_template: { body_text: '前日の文' }, follow_template: { body_text: 'お礼の文' } };
  it('設定が無い店舗: 予約リマインダー・当日・直前は reminder_template、フォローは follow_template（今までどおり）', () => {
    expect(resolveMessageDesign(base, 'reminder')).toEqual({ type: 'simple', template: base.reminder_template });
    expect(resolveMessageDesign(base, 'same_day')).toEqual({ type: 'simple', template: base.reminder_template });
    expect(resolveMessageDesign(base, 'before_time')).toEqual({ type: 'simple', template: base.reminder_template });
    expect(resolveMessageDesign(base, 'follow')).toEqual({ type: 'simple', template: base.follow_template });
  });
  it('当日だけ かんたん で個別に設定', () => {
    const d: StoreMessageDesigns = { same_day: { mode: 'simple', simple: { body_text: '当日の文' } } };
    expect(resolveMessageDesign({ ...base, message_designs: d }, 'same_day')).toEqual({ type: 'simple', template: { body_text: '当日の文' } });
    expect(resolveMessageDesign({ ...base, message_designs: d }, 'before_time')).toEqual({ type: 'simple', template: base.reminder_template });
  });
  it('予約リマインダーを自由に作ると、「同じ」の当日・直前もそのデザインになる', () => {
    const d: StoreMessageDesigns = { reminder: { mode: 'flex', payload } };
    expect(resolveMessageDesign({ ...base, message_designs: d }, 'reminder')).toEqual({ type: 'flex', payload });
    expect(resolveMessageDesign({ ...base, message_designs: d }, 'same_day')).toEqual({ type: 'flex', payload });
    expect(resolveMessageDesign({ ...base, message_designs: d }, 'follow')).toEqual({ type: 'simple', template: base.follow_template });
  });
  it('自由に作る でも送信用のメッセージが無ければ、かんたん の文面で送る', () => {
    const d: StoreMessageDesigns = { follow: { mode: 'flex' } };
    expect(resolveMessageDesign({ ...base, message_designs: d }, 'follow')).toEqual({ type: 'simple', template: base.follow_template });
  });
});

describe('fillDesignPayload（差し込み）', () => {
  it('文字・通知の文・ボタンの文字に差し込む。URL は変えない', () => {
    const payload = {
      type: 'flex',
      altText: '{お名前}様 {予約日時}',
      contents: bubble([
        { type: 'text', text: '{LINE名}様 / {店舗名} / {メニュー名} / {予約日} {予約時間} / {担当スタッフ}' },
        { type: 'button', action: { type: 'uri', label: '{店舗名}を開く', uri: 'https://example.com/{お名前}' } },
      ]),
    };
    const out = fillDesignPayload(payload, ctx) as { altText: string; contents: { body: { contents: Array<Record<string, unknown>> } } };
    expect(out.altText).toBe('山田 花子様 2026年04月03日（木） 10:00');
    expect(out.contents.body.contents[0].text).toBe('はなこ様 / サンプル店 / カット > ロング / 2026年04月03日（木） 10:00 / 佐藤');
    const action = out.contents.body.contents[1].action as Record<string, string>;
    expect(action.label).toBe('サンプル店を開く');
    expect(action.uri).toBe('https://example.com/{お名前}');
    // 元の payload は書き換えない
    expect(payload.altText).toBe('{お名前}様 {予約日時}');
  });
  it('差し込んだ結果が空の文字は出さない。見出しだけが残る箱は、箱ごと出さない', () => {
    const payload = {
      type: 'flex',
      altText: 'a',
      contents: bubble([
        { type: 'text', text: '本文' },
        { type: 'box', layout: 'vertical', contents: [{ type: 'text', text: '👤 担当' }, { type: 'text', text: '{担当スタッフ}' }] },
        { type: 'box', layout: 'vertical', contents: [{ type: 'text', text: '👤 お名前' }, { type: 'text', text: '{お名前}様' }] },
      ]),
    };
    const out = fillDesignPayload(payload, { ...ctx, staffName: '' }) as { contents: { body: { contents: Array<Record<string, unknown>> } } };
    expect(out.contents.body.contents).toHaveLength(2);
    expect(JSON.stringify(out)).not.toContain('担当');
    expect(JSON.stringify(out)).toContain('山田 花子様');
  });
  it('カード本体の箱（body）は、中身が空になっても消さない。カルーセルにも差し込む', () => {
    const one = bubble([{ type: 'text', text: '{担当スタッフ}' }]);
    const out = fillDesignPayload({ type: 'flex', altText: 'a', contents: { type: 'carousel', contents: [one, bubble([{ type: 'text', text: '{お名前}' }])] } }, { ...ctx, staffName: '' }) as {
      contents: { contents: Array<{ body: { contents: unknown[] } }> };
    };
    expect(out.contents.contents[0].body.contents).toEqual([]);
    expect(out.contents.contents[1].body.contents).toEqual([{ type: 'text', text: '山田 花子' }]);
  });
  it('色分けした文字（span）にも差し込む', () => {
    const out = fillDesignPayload({ type: 'flex', altText: 'a', contents: bubble([{ type: 'text', text: 'x', contents: [{ type: 'span', text: '{お名前}' }, { type: 'span', text: '様' }] }]) }, ctx);
    expect(JSON.stringify(out)).toContain('"text":"山田 花子"');
  });
  it('通知の文が空になったら、空白 1 つにしない（既定の文）', () => {
    const out = fillDesignPayload({ type: 'flex', altText: '{担当スタッフ}', contents: bubble([]) }, { ...ctx, staffName: '' }) as { altText: string };
    expect(out.altText.trim()).not.toBe('');
  });
});

describe('buildStarterDesign（いまの かんたん の文面から作る）', () => {
  it('予約リマインダー: 差し込みの言葉が入ったカードになり、差し込むと今の文面と同じ内容になる', () => {
    const d = buildStarterDesign('reminder', null, { daysBefore: 1 });
    expect(d.template).toBe('custom');
    const r = prepareMessageDesigns({ reminder: { mode: 'flex', flex: d } });
    expect(r.error).toBeNull();
    const raw = JSON.stringify(r.designs.reminder?.payload);
    for (const key of ['{店舗名}', '{予約日時}', '{メニュー名}', '{担当スタッフ}', '{お名前}']) expect(raw).toContain(key);
    const filled = JSON.stringify(fillDesignPayload(r.designs.reminder?.payload as Record<string, unknown>, ctx));
    for (const s of ['サンプル店', '【予約前日メッセージ】', '明日の予約をお知らせします', '2026年04月03日（木） 10:00', 'カット > ロング', '佐藤', '山田 花子様', '心よりお待ちしております']) expect(filled).toContain(s);
  });
  it('当日・直前・フォローは、それぞれの最初の文面になる', () => {
    expect(JSON.stringify(buildStarterDesign('same_day', null, {}))).toContain('【予約当日メッセージ】');
    expect(JSON.stringify(buildStarterDesign('before_time', null, { beforeMinutes: 60 }))).toContain('【ご予約1時間前のお知らせ】');
    const f = JSON.stringify(buildStarterDesign('follow', null, {}));
    expect(f).toContain('【ご来店ありがとうございました】');
    expect(f).toContain('前回のご予約');
  });
  it('かんたん で変えた見出し・色・本文・表示の ON / OFF を引き継ぐ', () => {
    const d = JSON.stringify(buildStarterDesign('reminder', { header_title: '{LINE名}様へ', header_color: '#112233', body_text: 'お待ちしています', show_details: false, show_footer: false }, { daysBefore: 1 }));
    expect(d).toContain('{LINE名}様へ');
    expect(d).toContain('#112233');
    expect(d).toContain('お待ちしています');
    expect(d).not.toContain('{メニュー名}');
    expect(d).not.toContain('心よりお待ちしております');
  });
  it('担当のいない予約では、担当の行ごと出ない', () => {
    const r = prepareMessageDesigns({ reminder: { mode: 'flex', flex: buildStarterDesign('reminder', null, { daysBefore: 1 }) } });
    const filled = JSON.stringify(fillDesignPayload(r.designs.reminder?.payload as Record<string, unknown>, { ...ctx, staffName: '' }));
    expect(filled).not.toContain('担当');
    expect(filled).toContain('お名前');
  });
});
