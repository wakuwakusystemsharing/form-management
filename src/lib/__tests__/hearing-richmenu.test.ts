/** ヒアリングシート（リッチメニュー）: 正規化・足りない所・下書きへの変換・フォームの候補・進み具合 */
import { describe, expect, it } from 'vitest';
import {
  buildRichMenuInputFromHearing,
  defaultRichMenuHearing,
  describeRichMenuButton,
  fitRichMenuButtons,
  guessRichMenuFormIds,
  normalizeRichMenuHearing,
  RICHMENU_PENDING_ITEMS,
  RICHMENU_SECTION_GUIDES,
  richMenuImportTodos,
  richMenuLayoutOf,
  richMenuSectionStatuses,
  richMenuTelUri,
  summarizeRichMenuHearing,
  validateRichMenuHearing,
} from '@/lib/hearing-richmenu';
import { HEARING_KINDS, hearingPendingLabel, normalizeHearingInput, validateHearingInput } from '@/lib/hearing-sheet';
import { areaToBounds, layoutsForSize, normalizeRichMenuInput, validateRichMenu } from '@/lib/line-rich-menu';
import type { RichMenuHearingData } from '@/types/hearing';

function sample(): RichMenuHearingData {
  return normalizeRichMenuHearing({
    name: '通常メニュー', size: 'large', layout_id: 'l6', chat_bar_text: 'ご予約はこちら', open_by_default: false, image_by: 'us', image_note: '白とベージュ', memo: 'タブにしたい',
    buttons: [
      { label: '予約する', action: 'form', value: 'カットの予約' },
      { label: 'ホームページ', action: 'uri', value: 'https://example.com/' },
      { label: '電話', action: 'tel', value: '０３ー１２３４ー５６７８' },
      { label: '予約の確認', action: 'keyword', value: '予約確認' },
      { label: 'クーポン', action: 'message', value: 'クーポン' },
      { label: '営業時間', action: 'reply', value: '10:00〜19:00 です' },
    ],
  });
}

describe('normalizeRichMenuHearing', () => {
  it('既定は 大・6 分割。ボタンの数は型に合わせる', () => {
    const d = defaultRichMenuHearing();
    expect(d).toMatchObject({ size: 'large', layout_id: 'l6', open_by_default: true, image_by: 'undecided' });
    expect(d.buttons).toHaveLength(6);
    expect(normalizeRichMenuHearing({ size: 'small', layout_id: 'l6' })).toMatchObject({ size: 'small', layout_id: 'c3' });
    expect(normalizeRichMenuHearing({ size: 'small', layout_id: 'l6' }).buttons).toHaveLength(3);
    expect(normalizeRichMenuHearing({ layout_id: 'c1', buttons: [{ label: 'a' }, { label: 'b' }] }).buttons).toEqual([{ label: 'a', action: 'none', value: '' }]);
    expect(fitRichMenuButtons([{ label: 'a', action: 'none', value: '' }], 2)).toHaveLength(2);
  });

  it('おかしな動きは「何もしない」。予約の確認などは、決まった言葉だけ。バーの文言は 14 文字まで', () => {
    const d = normalizeRichMenuHearing({ chat_bar_text: 'あ'.repeat(20), buttons: [{ action: 'xxx', value: 'v' }, { action: 'keyword', value: '自由な言葉' }, { action: 'none', value: '消える' }] });
    expect(d.buttons[0]).toEqual({ label: '', action: 'none', value: '' });
    expect(d.buttons[1].value).toBe('予約確認');
    expect(d.buttons[2].value).toBe('');
    expect([...d.chat_bar_text]).toHaveLength(14);
  });

  it('すべての型で、型の数どおりのボタンになる', () => {
    for (const size of ['large', 'small'] as const) {
      for (const l of layoutsForSize(size)) {
        expect(normalizeRichMenuHearing({ size, layout_id: l.id }).buttons, l.id).toHaveLength(l.rects.length);
        expect(richMenuLayoutOf(size, l.id).id).toBe(l.id);
      }
    }
  });
});

describe('電話番号', () => {
  it('全角・長音の記号も直す。短すぎるものは空', () => {
    expect(richMenuTelUri('０３ー１２３４ー５６７８')).toBe('tel:03-1234-5678');
    expect(richMenuTelUri('03 1234 5678')).toBe('tel:0312345678');
    expect(richMenuTelUri('電話')).toBe('');
  });
});

describe('validateRichMenuHearing', () => {
  it('名前と、動きの入ったボタンが 1 つ要る', () => {
    expect(validateRichMenuHearing(defaultRichMenuHearing())).toEqual(['メニューの名前を入れてください', '押したときの動きを、1 つ以上のボタンに入れてください']);
    expect(validateRichMenuHearing(sample())).toEqual([]);
    expect(validateRichMenuHearing(defaultRichMenuHearing(), ['richmenu_menu', 'richmenu_buttons'])).toEqual([]);
  });

  it('動きを選んだら内容が要る。URL と電話番号は形を確かめる', () => {
    const d = sample();
    d.buttons[0].value = '';
    d.buttons[1].value = 'example.com';
    d.buttons[2].value = '番号はあとで';
    const errors = validateRichMenuHearing(d);
    expect(errors[0]).toContain('ボタン 1: どのフォームか（名前）を入れてください');
    expect(errors[1]).toContain('ボタン 2: URL は https:// で始まるもの');
    expect(errors[2]).toContain('ボタン 3: 電話番号を数字で');
  });

  it('「あとで確認」では、空の内容は通すが、形のおかしい URL・電話番号は通さない', () => {
    const d = sample();
    d.buttons[0].value = '';
    d.buttons[1].value = 'example.com';
    const errors = validateRichMenuHearing(d, ['richmenu_buttons']);
    expect(errors).toHaveLength(1);
    expect(errors[0]).toContain('ボタン 2');
  });
});

describe('buildRichMenuInputFromHearing', () => {
  it('型どおりの範囲と、ボタンの動きを作る。画像は空。下書きとして保存できる', () => {
    const input = buildRichMenuInputFromHearing(sample(), { 0: 'form_abc' });
    expect(input).toMatchObject({ name: '通常メニュー', size: 'large', image_url: '', chat_bar_text: 'ご予約はこちら', open_by_default: false, rule: null });
    expect(input.areas.map((a) => a.action)).toEqual([
      { type: 'form', form_id: 'form_abc' },
      { type: 'uri', uri: 'https://example.com/' },
      { type: 'uri', uri: 'tel:03-1234-5678' },
      { type: 'message', text: '予約確認' },
      { type: 'message', text: 'クーポン' },
      { type: 'reply', mode: 'text', text: '10:00〜19:00 です', message_id: '' },
    ]);
    expect(validateRichMenu(input)).toEqual([]);
    // 正規化を通しても同じ（API が受け取る形）
    expect(normalizeRichMenuInput(input).areas).toEqual(input.areas);
    // 画像が入れば、反映の検証も通る（フォームがその店舗にあるとき）
    expect(validateRichMenu({ ...input, image_url: 'https://example.com/a.jpg' }, { forPublish: true, formIds: ['form_abc'] })).toEqual([]);
  });

  it('フォームを選ばなくても、下書きは保存できる（反映のときに選ぶよう求められる）', () => {
    const input = buildRichMenuInputFromHearing(sample());
    expect(input.areas[0].action).toEqual({ type: 'form', form_id: '' });
    expect(validateRichMenu(input)).toEqual([]);
    expect(validateRichMenu({ ...input, image_url: 'https://example.com/a.jpg' }, { forPublish: true, formIds: [] })[0]).toContain('開く予約フォームを選んでください');
  });

  it('すべての型で、範囲が重ならず、実寸でもすき間が無い下書きになる', () => {
    for (const size of ['large', 'small'] as const) {
      for (const l of layoutsForSize(size)) {
        const input = buildRichMenuInputFromHearing(normalizeRichMenuHearing({ name: 'x', size, layout_id: l.id }));
        expect(input.areas, l.id).toHaveLength(l.rects.length);
        expect(validateRichMenu(input), l.id).toEqual([]);
        const total = input.areas.reduce((sum, a) => { const b = areaToBounds(a, size); return sum + b.width * b.height; }, 0);
        expect(total, l.id).toBe(size === 'large' ? 2500 * 1686 : 2500 * 843);
      }
    }
  });

  it('名前・バーの文言が空なら、既定の言葉', () => {
    expect(buildRichMenuInputFromHearing(defaultRichMenuHearing())).toMatchObject({ name: 'リッチメニュー', chat_bar_text: 'メニュー', open_by_default: true });
  });
});

describe('guessRichMenuFormIds', () => {
  const forms = [{ id: 'f1', name: 'カットの予約フォーム' }, { id: 'f2', name: 'カラー' }];
  it('名前が合うフォームを選ぶ。合わなければ選ばない。フォームが 1 つだけなら、それ', () => {
    const d = sample();
    expect(guessRichMenuFormIds(d, forms)).toEqual({ 0: 'f1' });
    d.buttons[0].value = 'まつげ';
    expect(guessRichMenuFormIds(d, forms)).toEqual({});
    expect(guessRichMenuFormIds(d, [forms[1]])).toEqual({ 0: 'f2' });
    expect(guessRichMenuFormIds(d, [])).toEqual({});
  });
});

describe('確認の内容・やること・進み具合', () => {
  it('確認の内容', () => {
    const text = summarizeRichMenuHearing(sample()).map((s) => `${s.label}\n${s.lines.join('\n')}`).join('\n');
    expect(text).toContain('大きさ: 大 / 並び: 6 分割（3 × 2）');
    expect(text).toContain('ボタン 1「予約する」: 予約フォームを開く → カットの予約');
    expect(text).toContain('メニューバーの文言: ご予約はこちら / 最初は閉じておく');
    expect(text).toContain('こちらで作る');
    expect(describeRichMenuButton({ label: '', action: 'none', value: '' }, 3)).toBe('ボタン 3: 何もしない');
  });

  it('やること: 画像・フォームの確認・反映', () => {
    const todos = richMenuImportTodos({ richmenu: sample(), pending: ['richmenu_image'] }).join('\n');
    expect(todos).toContain('画像を入れる（こちらで作る）');
    expect(todos).toContain('開くフォームが合っているか');
    expect(todos).toContain('取り込んだだけでは出ません');
    expect(todos).toContain(`あとで確認: ${RICHMENU_PENDING_ITEMS.richmenu_image}`);
  });

  it('進み具合', () => {
    expect(richMenuSectionStatuses({ store_name: '店', meeting_date: null, richmenu: defaultRichMenuHearing(), pending: [] })).toEqual({ meeting: 'todo', menu: 'todo', buttons: 'todo', image: 'optional', memo: 'optional' });
    expect(Object.values(richMenuSectionStatuses({ store_name: '店', meeting_date: '2026-12-04', richmenu: sample(), pending: [] })).every((s) => s === 'done')).toBe(true);
  });

  it('すべての欄に「聞くこと」「注意点」がある', () => {
    for (const g of RICHMENU_SECTION_GUIDES) {
      expect(g.ask.length, g.id).toBeGreaterThan(0);
      expect(g.notes.length, g.id).toBeGreaterThan(0);
    }
  });
});

describe('シート全体（kind = richmenu）', () => {
  it('リッチメニューの内容を持ち、題名はメニューの名前。ほかの種類の「あとで確認」のキーは受けない', () => {
    const input = normalizeHearingInput({ kind: 'richmenu', status: 'ready', store_name: '店', meeting_date: '2026-12-04', richmenu: sample(), pending: ['richmenu_image', 'wall_board'] });
    expect(input).toMatchObject({ kind: 'richmenu', title: '通常メニュー', wall: null, lottery: null, pending: ['richmenu_image'] });
    expect(validateHearingInput(input)).toEqual([]);
    expect(HEARING_KINDS.map((k) => k.id)).toEqual(['reservation', 'survey', 'lottery', 'wall', 'richmenu', 'change']);
    expect(hearingPendingLabel('richmenu_buttons')).toBe('ボタン');
  });
});
