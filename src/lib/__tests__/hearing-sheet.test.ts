/** ヒアリングシート（純粋ロジック）: 入力の正規化・足りない所・予約フォームの設定への変換 */
import { describe, expect, it } from 'vitest';
import {
  buildReservationConfigFromHearing,
  countPendingSheetsForStore,
  pickStoreSheetRows,
  defaultReservationHearing,
  hearingHiddenSections,
  hearingImportTodos,
  hearingStatusLabel,
  summarizeChangeRequest,
  visibleHearingSections,
  normalizeHearingInput,
  normalizeReservationHearing,
  summarizeReservationHearing,
  validateHearingInput,
  validateReservationHearing,
} from '@/lib/hearing-sheet';
import { normalizeForm } from '@/lib/form-normalizer';
import type { FormConfig } from '@/types/form';

function filled() {
  const d = defaultReservationHearing();
  d.form_name = 'カット予約';
  d.categories = [{ name: '', menus: [{ name: 'カット', price: 4400, duration: 60, description: '', options: [{ name: 'トリートメント', price: 1100, duration: 10 }, { name: '', price: 0, duration: 0 }] }, { name: '', price: 0, duration: 60, description: '', options: [] }] }];
  d.business_hours.sunday.closed = true;
  return d;
}

function baseConfig(): FormConfig {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return (normalizeForm({ id: 'f1', store_id: 's1', config: { basic_info: { form_name: '仮', liff_id: 'liff-keep' } } } as any) as any).config as FormConfig;
}

describe('normalizeReservationHearing', () => {
  it('空の入力は既定値になる', () => {
    const d = normalizeReservationHearing(null);
    expect(d.form_type).toBe('line');
    expect(d.time_interval).toBe(30);
    expect(d.business_hours.monday).toEqual({ open: '09:00', close: '18:00', closed: false });
    expect(d.categories).toHaveLength(1);
  });

  it('おかしな値は直す', () => {
    const d = normalizeReservationHearing({ time_interval: 7, theme_color: 'red;}', advance_booking_days: 9999, business_hours: { monday: { open: '25:00', close: '20:00' } }, categories: [{ name: 'A', menus: [{ name: ' x ', price: '3000', duration: -5 }] }] });
    expect(d.time_interval).toBe(30);
    expect(d.theme_color).toBe('#13ca5e');
    expect(d.advance_booking_days).toBe(365);
    expect(d.business_hours.monday).toEqual({ open: '09:00', close: '20:00', closed: false });
    expect(d.categories[0].menus[0]).toMatchObject({ name: 'x', price: 3000, duration: 0 });
  });
});

describe('validateReservationHearing', () => {
  it('最低限の内容がそろっていれば通る', () => {
    expect(validateReservationHearing(filled())).toEqual([]);
  });

  it('フォーム名・メニューが無いと止める。「あとで確認」を付けた項目は通す', () => {
    const d = defaultReservationHearing();
    expect(validateReservationHearing(d)).toEqual(['フォーム名を入れてください', 'メニューを 1 つ以上入れてください（名前・料金・所要時間）']);
    expect(validateReservationHearing(d, ['form_name', 'menus'])).toEqual([]);
  });

  it('営業時間の終了が開始より前・全部定休日は止める', () => {
    const d = filled();
    d.business_hours.monday = { open: '18:00', close: '09:00', closed: false };
    expect(validateReservationHearing(d)[0]).toContain('月曜日');
    for (const k of Object.keys(d.business_hours) as Array<keyof typeof d.business_hours>) d.business_hours[k].closed = true;
    expect(validateReservationHearing(d)).toContain('営業している曜日を 1 つ以上選んでください');
  });

  it('スタッフの指名を ON にしたら名前が要る。選んでもらう質問には選択肢が要る', () => {
    const d = filled();
    d.staff_enabled = true;
    d.custom_fields = [{ label: 'きっかけ', type: 'radio', required: false, options: [''] }, { label: '', type: 'radio', required: false, options: [] }];
    expect(validateReservationHearing(d)).toEqual(['指名できるスタッフの名前を 1 人以上入れてください', '追加の質問「きっかけ」の選択肢を 1 つ以上入れてください']);
    // 第一〜第三希望のフォームでは、スタッフの指名の欄を出さないので確かめない
    d.booking_mode = 'multiple_dates';
    expect(validateReservationHearing(d)).toEqual(['追加の質問「きっかけ」の選択肢を 1 つ以上入れてください']);
  });
});

describe('normalizeHearingInput / validateHearingInput', () => {
  it('入力中は店舗名だけ、未反映にするときは内容も確かめる', () => {
    const draft = normalizeHearingInput({ status: 'draft', store_name: 'サンプル店', data: {} });
    expect(validateHearingInput(draft)).toEqual([]);
    expect(validateHearingInput(normalizeHearingInput({ status: 'draft', data: {} }))).toEqual(['店舗名を入れてください']);
    const ready = normalizeHearingInput({ status: 'ready', store_name: 'サンプル店', data: filled() });
    expect(validateHearingInput(ready)).toEqual(['ミーティングの日を入れてください']);
    expect(validateHearingInput({ ...ready, meeting_date: '2026-12-04' })).toEqual([]);
  });

  it('「反映済み」は画面から付けられない。知らない「あとで確認」は捨てる', () => {
    const input = normalizeHearingInput({ status: 'imported', store_name: 'A', pending: ['menus', 'menus', 'zzz'], data: filled(), store_id: '../x' });
    expect(input.status).toBe('draft');
    expect(input.pending).toEqual(['menus']);
    expect(input.store_id).toBeNull();
    expect(input.title).toBe('カット予約');
  });
});

describe('buildReservationConfigFromHearing', () => {
  let n = 0;
  const idFor = (p: string) => `${p}_${++n}`;

  it('メニュー・営業時間・受付のルールを設定に入れ、LIFF ID は元のまま', () => {
    const d = filled();
    d.max_concurrent = 2;
    d.cancel_deadline_hours = 24;
    d.cancel_policy_text = '前日までにご連絡ください';
    d.ask_gender = true;
    const base = baseConfig();
    const config = buildReservationConfigFromHearing(d, base, idFor);
    expect(config.basic_info.form_name).toBe('カット予約');
    expect(config.basic_info.liff_id).toBe('liff-keep');
    const cats = config.menu_structure.categories;
    expect(cats).toHaveLength(1);
    expect(cats[0].name).toBe('メニュー');
    // 名前の無い行は入れない
    expect(cats[0].menus.map((m) => m.name)).toEqual(['カット']);
    expect(cats[0].menus[0].options?.map((o) => o.name)).toEqual(['トリートメント']);
    expect(cats[0].menus[0].id).not.toBe(cats[0].menus[0].options?.[0].id);
    expect(config.calendar_settings.business_hours.sunday.closed).toBe(true);
    expect(config.calendar_settings.max_concurrent_events).toBe(2);
    expect(config.cancel_rules).toMatchObject({ deadline_hours: 24, policy_text: '前日までにご連絡ください', show_policy_on_form: true });
    expect(config.gender_selection.enabled).toBe(true);
    // 元の設定は変えない
    expect(base.basic_info.form_name).toBe('仮');
  });

  it('スタッフの指名は名前だけ入れて OFF のまま（カレンダーを設定してから ON にする）', () => {
    const d = filled();
    d.staff_enabled = true;
    d.staff_names = ['田中', '', '佐藤'];
    const config = buildReservationConfigFromHearing(d, baseConfig(), idFor);
    expect(config.staff_selection?.enabled).toBe(false);
    expect(config.staff_selection?.staff.map((s) => s.name)).toEqual(['田中', '佐藤']);
    expect(hearingImportTodos({ data: d, pending: ['cancel'] })).toEqual([
      'LIFF ID を入れてから「更新」する',
      'スタッフごとの Google カレンダーを設定してから、スタッフ選択を ON にする（取り込みでは OFF のまま名前だけ入ります）',
      'あとで確認: キャンセルの決まり',
    ]);
  });

  it('第三希望日時のときは、曜日別の受付時間にも入れる', () => {
    const d = filled();
    d.booking_mode = 'multiple_dates';
    const config = buildReservationConfigFromHearing(d, baseConfig(), idFor);
    expect(config.calendar_settings.booking_mode).toBe('multiple_dates');
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    expect((config.calendar_settings.multiple_dates_settings as any).weekday_hours['0'].closed).toBe(true);
  });

  it('作った設定は normalizeForm を通しても、メニューが残る', () => {
    const config = buildReservationConfigFromHearing(filled(), baseConfig(), idFor);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const again = (normalizeForm({ id: 'f1', store_id: 's1', config } as any) as any).config as FormConfig;
    expect(again.menu_structure.categories[0].menus[0]).toMatchObject({ name: 'カット', price: 4400, duration: 60 });
  });
});

describe('第一〜第三希望を出すフォーム', () => {
  it('受付のルール・スタッフの指名・キャンセルの決まりは出さず、取り込みでも入れない（番号は詰める）', () => {
    const d = filled();
    d.booking_mode = 'multiple_dates';
    d.max_concurrent = 5;
    d.cancel_deadline_hours = 48;
    d.staff_enabled = true;
    d.staff_names = ['田中'];
    expect(hearingHiddenSections(d)).toEqual(['rules', 'staff', 'cancel']);
    expect(visibleHearingSections(d).map((g) => g.heading)).toEqual(['ミーティング', '① フォーム', '② メニュー', '③ 日時の選び方', '④ 営業時間', '⑤ お客様に聞く項目', '⑥ 見た目・注意書き', 'そのほかの要望']);
    const base = baseConfig();
    const config = buildReservationConfigFromHearing(d, base, (p) => `${p}_x`);
    expect(config.calendar_settings.max_concurrent_events).toBe(base.calendar_settings.max_concurrent_events);
    expect(config.cancel_rules).toEqual(base.cancel_rules);
    expect(config.staff_selection).toEqual(base.staff_selection);
    expect(summarizeReservationHearing(d).map((s) => s.label)).not.toContain('キャンセル');
    expect(hearingImportTodos({ data: d, pending: [] })).toEqual(['LIFF ID を入れてから「更新」する']);
    // カレンダーで選ぶフォームでは、9 つとも出る
    expect(visibleHearingSections(filled()).map((g) => g.heading)[5]).toBe('⑤ 受付のルール');
  });
});

describe('追加の質問（自由に作る項目）', () => {
  it('名前のある質問だけを、予約フォームのカスタム項目にする', () => {
    const d = filled();
    d.custom_fields = normalizeReservationHearing({ custom_fields: [
      { label: 'ご来店のきっかけ', type: 'radio', required: true, options: ['Instagram', '', '紹介'] },
      { label: 'ご要望', type: 'textarea' },
      { label: '', type: 'text' },
      { label: 'x', type: 'zzz', options: ['a'] },
    ] }).custom_fields;
    expect(d.custom_fields[3]).toEqual({ label: 'x', type: 'text', required: false, options: [] });
    let n = 0;
    const config = buildReservationConfigFromHearing(d, baseConfig(), (p) => `${p}_${++n}`);
    const fields = config.custom_fields || [];
    expect(fields.map((f) => [f.title, f.type, f.required])).toEqual([['ご来店のきっかけ', 'radio', true], ['ご要望', 'textarea', false], ['x', 'text', false]]);
    expect(fields[0].options).toEqual([{ label: 'Instagram', value: 'Instagram' }, { label: '紹介', value: '紹介' }]);
    expect(new Set(fields.map((f) => f.id)).size).toBe(3);
    expect(summarizeReservationHearing(d).find((s) => s.label === 'お客様に聞く項目')?.lines[1]).toBe('追加の質問: ご来店のきっかけ（1 つ選ぶ・必須） Instagram / 紹介');
    // クーポンの項目は無くした
    expect(JSON.stringify(d)).not.toContain('coupon');
  });
});

describe('変更の依頼', () => {
  it('内容が足りないと渡せない。見出しは「◯◯の変更: 名前」', () => {
    const empty = normalizeHearingInput({ kind: 'change', status: 'ready', store_name: 'A店', meeting_date: '2026-12-04', change: {} });
    expect(empty.kind).toBe('change');
    expect(validateHearingInput(empty)).toEqual(['変更するフォームなどの名前を入れてください', '変えたい内容を 1 つ以上入れてください']);
    const ok = normalizeHearingInput({ kind: 'change', status: 'ready', store_name: 'A店', meeting_date: '2026-12-04', pending: ['menus'], change: { target_kind: 'reservation', target_name: 'ご予約', items: [{ area: 'メニュー・料金・所要時間', action: 'change', detail: 'カット 4,400 円 → 4,950 円' }, { area: '', action: 'zzz', detail: ' ' }] } });
    expect(validateHearingInput(ok)).toEqual([]);
    expect(ok.title).toBe('予約フォームの変更: ご予約');
    expect(ok.pending).toEqual([]);
    expect(summarizeChangeRequest(ok.change!)).toEqual([
      { label: '変更するもの', lines: ['予約フォーム「ご予約」'] },
      { label: '依頼 1: メニュー・料金・所要時間（変える）', lines: ['カット 4,400 円 → 4,950 円'] },
    ]);
    expect(hearingStatusLabel('change', 'ready')).toBe('未対応');
    expect(hearingStatusLabel('reservation', 'ready')).toBe('未反映');
  });
});

describe('店舗ページの件数と一覧', () => {
  const rows = [
    { id: 'a', kind: 'reservation' as const, status: 'ready' as const, store_name: 'ヘアサロン サンプル', imported_store_id: null },
    { id: 'b', kind: 'change' as const, status: 'ready' as const, store_name: 'ヘアサロンサンプル', imported_store_id: null },
    { id: 'c', kind: 'change' as const, status: 'ready' as const, store_name: '別の店', imported_store_id: null },
    { id: 'd', kind: 'change' as const, status: 'draft' as const, store_name: 'ヘアサロン サンプル', imported_store_id: null },
    { id: 'e', kind: 'reservation' as const, status: 'imported' as const, store_name: 'まちがえた名前', imported_store_id: 's1' },
    { id: 'f', kind: 'reservation' as const, status: 'imported' as const, store_name: 'ヘアサロン サンプル', imported_store_id: 's2' },
    { id: 'g', kind: 'change' as const, status: 'imported' as const, store_name: 'ヘアサロン サンプル', imported_store_id: null },
  ];
  const store = { id: 's1', name: 'ヘアサロン サンプル' };

  it('件数は、その店舗の名前の、未反映・未対応のシートだけ（入力中・済んだもの・ほかの店舗は数えない）', () => {
    expect(countPendingSheetsForStore(rows, store.name)).toEqual({ reservation: 1, survey: 0, lottery: 0, wall: 0, richmenu: 0, change: 1 });
    expect(countPendingSheetsForStore(rows, '')).toEqual({ reservation: 0, survey: 0, lottery: 0, wall: 0, richmenu: 0, change: 0 });
  });

  it('一覧は未反映・未対応のすべて（この店舗を先に）。「済んだものも表示」では、この店舗で済ませたシートも出す', () => {
    expect(pickStoreSheetRows(rows, store, false).map((r) => r.id)).toEqual(['a', 'b', 'c']);
    // e = この店舗に取り込んだ（名前が違っても出す = まちがえて取り込んだときに戻せる）/ f = ほかの店舗に取り込んだ（出さない）/ g = 店舗の記録が無い対応済み（名前で合わせる）
    expect(pickStoreSheetRows(rows, store, true).map((r) => r.id)).toEqual(['a', 'b', 'c', 'e', 'g']);
  });
});

describe('summarizeReservationHearing', () => {
  it('確認の画面に出す内容', () => {
    const s = summarizeReservationHearing(filled());
    expect(s.find((x) => x.label === 'メニュー')?.lines).toEqual(['カット 4,400円 / 60分', '　＋ トリートメント 1,100円 / 10分']);
    expect(s.find((x) => x.label === '日時')?.lines).toContain('日: 定休日');
  });
});
