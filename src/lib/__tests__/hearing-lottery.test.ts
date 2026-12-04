/** ヒアリングシート（抽選）: 正規化・足りない所・抽選の設定への変換・進み具合 */
import { describe, expect, it } from 'vitest';
import {
  buildLotteryConfigFromHearing,
  defaultLotteryHearing,
  LOTTERY_PENDING_ITEMS,
  LOTTERY_SECTION_GUIDES,
  lotteryImportTodos,
  lotteryOdds,
  lotterySectionStatuses,
  normalizeLotteryHearing,
  splitLotteryOptions,
  summarizeLotteryHearing,
  validateLotteryHearing,
} from '@/lib/hearing-lottery';
import { HEARING_KINDS, hearingPendingLabel, normalizeHearingInput, validateHearingInput } from '@/lib/hearing-sheet';
import { createDefaultLotteryConfig } from '@/lib/lottery-normalizer';
import { validateLotteryConfigForSave } from '@/lib/lottery-validation';
import type { LotteryHearingData } from '@/types/hearing';

let n = 0;
const idFor = (p: string) => `${p}_${++n}`;
const base = (type: 'instant' | 'deferred' = 'instant') => {
  const c = createDefaultLotteryConfig({ title: '仮', liff_id: '1234-abcd', lottery_type: type, generateId: () => idFor('d') });
  return c;
};

function instant(): LotteryHearingData {
  return normalizeLotteryHearing({
    form_name: '3 周年抽選会', lottery_type: 'instant',
    prizes: [{ name: 'A賞', description: '10% OFF', probability: 5, stock: 10, expires_in_days: 30 }, { name: 'B賞', probability: 20.5, stock: '', expires_in_days: '' }, { name: '', probability: 50 }],
    consolation_enabled: true, consolation_name: '参加賞', consolation_description: '100 円引き',
    limit: 'period_n', period_max: 5, period_start: '2026-12-10', period_end: '2026-12-31', require_friend: true,
    pre_questions: [{ title: 'きっかけ', type: 'radio', options_text: 'Instagram、紹介\n紹介' }, { title: '', type: 'text' }],
    animation: 'gacha', show_probability: true, auto_send: true, redeem_method: 'qr', allow_self_redeem: false, notice: '1 人 5 回まで', memo: '画像あり',
  });
}
function deferred(): LotteryHearingData {
  return normalizeLotteryHearing({ form_name: '旅行券プレゼント', lottery_type: 'deferred', prizes: [{ name: '旅行券', stock: 3 }], limit: 'daily', period_end: '2026-12-31', draw_date: '2027-01-05' });
}

describe('normalizeLotteryHearing', () => {
  it('おかしな値を既定に直す。後日抽選は 1 人 1 回だけ', () => {
    const d = normalizeLotteryHearing({ lottery_type: 'x', animation: 'y', prizes: [{ name: ' A ', probability: 'abc', stock: -1, expires_in_days: 1.5 }], period_start: '12/10', period_max: 0 });
    expect(d).toMatchObject({ lottery_type: 'instant', animation: 'scratch', period_start: '', period_max: 3, redeem_method: 'code', allow_self_redeem: true });
    expect(d.prizes[0]).toEqual({ name: 'A', description: '', probability: 0, stock: null, expires_in_days: null });
    expect(deferred().limit).toBe('once');
    expect(normalizeLotteryHearing(null).prizes).toHaveLength(1);
  });

  it('確率は小数第 2 位まで・100 まで。選択肢は「、」と改行で分け、同じものは 1 つ', () => {
    expect(normalizeLotteryHearing({ prizes: [{ name: 'a', probability: 0.555 }, { name: 'b', probability: 500 }] }).prizes.map((p) => p.probability)).toEqual([0.56, 100]);
    expect(splitLotteryOptions('Instagram、紹介\n紹介, 通りがかり')).toEqual(['Instagram', '紹介', '通りがかり']);
  });
});

describe('当たる確率', () => {
  it('合計とはずれ。名前の無い賞品は数えない', () => {
    expect(lotteryOdds(instant())).toEqual({ total: 25.5, lose: 74.5, over: false });
    const d = instant();
    d.prizes[1].probability = 96;
    expect(lotteryOdds(d)).toMatchObject({ total: 101, lose: 0, over: true });
  });
});

describe('validateLotteryHearing', () => {
  it('名前・賞品・確率が要る', () => {
    expect(validateLotteryHearing(defaultLotteryHearing())).toEqual(['抽選の名前を入れてください', '賞品を 1 つ以上入れてください']);
    expect(validateLotteryHearing(instant())).toEqual([]);
    const zero = normalizeLotteryHearing({ form_name: 'x', prizes: [{ name: 'A' }] });
    expect(validateLotteryHearing(zero)[0]).toContain('当たる確率を入れてください');
    expect(validateLotteryHearing({ ...zero, no_lose: true })).toEqual([]);
    expect(validateLotteryHearing({ ...instant(), consolation_name: '' })).toContain('残念賞の名前を入れてください');
  });

  it('後日抽選は、当選する人数と締切が要る', () => {
    expect(validateLotteryHearing(deferred())).toEqual([]);
    const d = { ...deferred(), period_end: '' };
    d.prizes[0].stock = null;
    const errors = validateLotteryHearing(d);
    expect(errors.join('\n')).toContain('当選する人数');
    expect(errors.join('\n')).toContain('締切の日');
  });

  it('「あとで確認」でも、100% を超える確率・逆になった期間は通さない', () => {
    const all = Object.keys(LOTTERY_PENDING_ITEMS);
    expect(validateLotteryHearing(defaultLotteryHearing(), all)).toEqual([]);
    const d = instant();
    d.prizes[1].probability = 96;
    d.period_start = '2027-01-01';
    const errors = validateLotteryHearing(d, all);
    expect(errors).toHaveLength(2);
    expect(errors[0]).toContain('100% を超えています');
    expect(errors[1]).toContain('始まりの日より前');
  });

  it('選んでもらう質問は、選択肢が要る', () => {
    const d = instant();
    d.pre_questions[0].options_text = '';
    expect(validateLotteryHearing(d)[0]).toContain('選択肢を入れてください');
  });
});

describe('buildLotteryConfigFromHearing', () => {
  it('その場で結果: 賞品・残念賞・回数・期間・質問・見せ方を入れる。LIFF ID と文面は元のまま。保存できる設定になる', () => {
    const b = base();
    const c = buildLotteryConfigFromHearing(instant(), b, idFor);
    expect(c.basic_info).toMatchObject({ title: '3 周年抽選会', liff_id: '1234-abcd', notice: '1 人 5 回まで', period: { start_at: '2026-12-10T00:00:00+09:00', end_at: '2026-12-31T23:59:59+09:00' } });
    expect(c.prizes.map((p) => [p.name, p.probability, p.stock, p.expires_in_days])).toEqual([['A賞', 5, 10, 30], ['B賞', 20.5, null, undefined]]);
    expect(new Set(c.prizes.map((p) => p.id)).size).toBe(2);
    expect(c.consolation_prize).toMatchObject({ name: '参加賞', description: '100 円引き', stock: null });
    expect(c.entry_rules).toMatchObject({ limit: 'period_n', period_max: 5, require_friend: true });
    expect(c.entry_rules.pre_questions).toHaveLength(1);
    expect(c.entry_rules.pre_questions[0].options?.map((o) => o.label)).toEqual(['Instagram', '紹介']);
    expect(c.presentation).toMatchObject({ animation: 'gacha', show_probability: true, allow_self_redeem: false, win_title: b.presentation.win_title });
    expect(c.messages).toMatchObject({ auto_send: true, win_text: b.messages.win_text });
    expect(c.redeem_method).toBe('qr');
    expect(validateLotteryConfigForSave(c)).toEqual([]);
    expect(b.prizes).toHaveLength(3);
  });

  it('残念賞を使わないときは、元の残念賞も外す', () => {
    const b = { ...base(), consolation_prize: { id: 'old', name: '前の残念賞', probability: 0, stock: null } };
    expect(buildLotteryConfigFromHearing({ ...instant(), consolation_enabled: false }, b, idFor).consolation_prize).toBeUndefined();
  });

  it('後日抽選: 確率は 0・当選する人数・締切・抽選の予定日。回数は 1 回だけ', () => {
    const c = buildLotteryConfigFromHearing(deferred(), base('deferred'), idFor);
    expect(c.prizes).toHaveLength(1);
    expect(c.prizes[0]).toMatchObject({ name: '旅行券', probability: 0, stock: 3 });
    expect(c.entry_rules.limit).toBe('once');
    expect(c.basic_info.period?.end_at).toBe('2026-12-31T23:59:59+09:00');
    expect(c.deferred?.draw_scheduled_at).toBe('2027-01-05T12:00:00+09:00');
    expect(c.advanced?.no_lose).toBe(false);
    expect(validateLotteryConfigForSave(c)).toEqual([]);
  });

  it('「あとで確認」で賞品が空のときは、元の賞品を残す（保存できる設定のまま）', () => {
    const c = buildLotteryConfigFromHearing({ ...defaultLotteryHearing(), form_name: 'x' }, base(), idFor);
    expect(c.prizes).toHaveLength(3);
    expect(validateLotteryConfigForSave(c)).toEqual([]);
  });
});

describe('確認の内容・やること・進み具合', () => {
  it('確認の内容', () => {
    const text = summarizeLotteryHearing(instant()).map((s) => `${s.label}\n${s.lines.join('\n')}`).join('\n');
    expect(text).toContain('A賞（10% OFF）: 5% / 10 個 / 当選から 30 日');
    expect(text).toContain('B賞: 20.5% / 数は決めない / 期限なし');
    expect(text).toContain('当たる確率の合計 25.5% / はずれ 74.5%');
    expect(text).toContain('期間中に 5 回まで');
    expect(text).toContain('QR コード');
    expect(summarizeLotteryHearing(deferred()).map((s) => s.lines.join('\n')).join('\n')).toContain('旅行券: 当選 3 人');
  });

  it('やること', () => {
    const todos = lotteryImportTodos({ lottery: deferred(), pending: ['lottery_look'] }).join('\n');
    expect(todos).toContain('LIFF ID');
    expect(todos).toContain('チャネルアクセストークン');
    expect(todos).toContain(`あとで確認: ${LOTTERY_PENDING_ITEMS.lottery_look}`);
  });

  it('進み具合', () => {
    const st = lotterySectionStatuses({ store_name: '店', meeting_date: null, lottery: defaultLotteryHearing(), pending: ['lottery_look'] });
    expect(st).toEqual({ meeting: 'todo', form: 'todo', prizes: 'todo', rules: 'done', look: 'later', memo: 'optional' });
    expect(lotterySectionStatuses({ store_name: '店', meeting_date: '2026-12-04', lottery: { ...deferred(), period_end: '' }, pending: [] }).rules).toBe('todo');
    expect(Object.values(lotterySectionStatuses({ store_name: '店', meeting_date: '2026-12-04', lottery: instant(), pending: [] })).every((s) => s === 'done')).toBe(true);
  });

  it('すべての欄に「聞くこと」「注意点」がある', () => {
    for (const g of LOTTERY_SECTION_GUIDES) {
      expect(g.ask.length, g.id).toBeGreaterThan(0);
      expect(g.notes.length, g.id).toBeGreaterThan(0);
    }
  });
});

describe('シート全体（kind = lottery）', () => {
  it('抽選の内容を持ち、題名は抽選の名前。ほかの種類の「あとで確認」のキーは受けない', () => {
    const input = normalizeHearingInput({ kind: 'lottery', status: 'ready', store_name: '店', meeting_date: '2026-12-04', lottery: instant(), pending: ['lottery_look', 'survey_form', 'form_name'] });
    expect(input).toMatchObject({ kind: 'lottery', title: '3 周年抽選会', survey: null, change: null, pending: ['lottery_look'] });
    expect(input.lottery?.prizes).toHaveLength(3);
    expect(validateHearingInput(input)).toEqual([]);
    expect(HEARING_KINDS.map((k) => k.id)).toContain('lottery');
    expect(hearingPendingLabel('lottery_prizes')).toBe('賞品');
  });
});
