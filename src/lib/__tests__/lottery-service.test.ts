import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { LotteryEntry, LotteryForm } from '@/types/lottery';

// ---- 依存モジュールをモック（DB / LINE / 顧客連携に触れない） ----
const repo = vi.hoisted(() => ({
  countPrizeEntries: vi.fn(),
  findLatestUserEntry: vi.fn(),
  insertLotteryEntryChecked: vi.fn(),
  redeemCodeExists: vi.fn(),
  updateLotteryEntry: vi.fn(),
  updateLotteryForm: vi.fn(),
  listUserEntries: vi.fn(),
}));
const customers = vi.hoisted(() => ({
  findCustomerByLineOrPhone: vi.fn(),
  createCustomer: vi.fn(),
  updateCustomer: vi.fn(),
}));
const push = vi.hoisted(() => ({ pushLineMessages: vi.fn() }));

vi.mock('@/lib/lottery-repository', () => repo);
vi.mock('@/lib/customer-utils', () => customers);
vi.mock('@/lib/line-push', () => push);

import { normalizeLotteryConfig, normalizeLotteryForm } from '@/lib/lottery-normalizer';
import {
  executeLotteryDraw,
  findMissingRequiredAnswers,
  getLotteryLiveStatus,
  getPrizeStockStatus,
  getUserWinResults,
  selfRedeemEntry,
  validateLotteryConfigForSave,
  type LotteryStoreInfo,
} from '@/lib/lottery-service';

const store: LotteryStoreInfo = { id: 'st1', name: 'テスト店', line_channel_id: null, line_channel_access_token: null };
const user = { userId: 'U123', displayName: '太郎' };
const now = new Date('2026-09-10T03:00:00Z'); // 12:00 JST

function makeForm(overrides: Record<string, unknown> = {}, configOverrides: Record<string, unknown> = {}): LotteryForm {
  return normalizeLotteryForm({
    id: 'form1',
    store_id: 'st1',
    status: 'active',
    config: {
      basic_info: { title: 'くじ', liff_id: 'liff', theme_color: '#123456' },
      prizes: [
        { id: 'a', name: 'A賞', description: '30% OFF', probability: 10, stock: 1, expires_in_days: 30 },
        { id: 'b', name: 'B賞', probability: 20, stock: null },
      ],
      entry_rules: { limit: 'once', require_friend: false, when_sold_out: 'lose', pre_questions: [] },
      ...configOverrides,
    },
    ...overrides,
  });
}

/** insertLotteryEntryChecked のデフォルト: 渡された entry をそのまま保存成功として返す */
function acceptInsert() {
  repo.insertLotteryEntryChecked.mockImplementation(async (params: { entry: Record<string, unknown> }) => ({
    ok: true,
    entry: { ...params.entry, id: 'e1', message_sent: false, push_sent: false, created_at: 'x', updated_at: 'x' } as LotteryEntry,
  }));
}

beforeEach(() => {
  vi.clearAllMocks();
  repo.countPrizeEntries.mockResolvedValue({});
  repo.findLatestUserEntry.mockResolvedValue(null);
  repo.listUserEntries.mockResolvedValue([]);
  repo.redeemCodeExists.mockResolvedValue(false);
  repo.updateLotteryEntry.mockImplementation(async (_id: string, patch: Record<string, unknown>) => ({ id: 'e1', ...patch }));
  customers.findCustomerByLineOrPhone.mockResolvedValue({ id: 'cust1' });
  customers.updateCustomer.mockResolvedValue(null);
  push.pushLineMessages.mockResolvedValue({ ok: true, status: 200, body: '' });
  acceptInsert();
});

describe('validateLotteryConfigForSave', () => {
  it('正常な設定はエラーなし', () => {
    expect(validateLotteryConfigForSave(makeForm().config)).toEqual([]);
  });
  it('タイトル必須・後日抽選は締切必須・期間の前後関係', () => {
    const c = normalizeLotteryConfig({
      lottery_type: 'deferred',
      basic_info: { title: '', period: { start_at: '2026-09-30T00:00:00+09:00', end_at: '2026-09-01T00:00:00+09:00' } },
      prizes: [{ id: 'a', name: 'A', probability: 0, stock: 1 }],
    });
    const errors = validateLotteryConfigForSave(c);
    expect(errors).toContain('タイトルを入力してください');
    expect(errors).toContain('受付期間の開始日時が終了日時より後になっています');
    expect(errors.some((e) => e.includes('応募締切'))).toBe(false); // end_at はある
    const noEnd = validateLotteryConfigForSave(normalizeLotteryConfig({ lottery_type: 'deferred', basic_info: { title: 'T' }, prizes: [{ id: 'a', name: 'A', stock: 1 }] }));
    expect(noEnd).toContain('後日抽選では応募締切（受付期間の終了日時）が必須です');
  });
  it('事前質問の ID 重複・タイトル未入力', () => {
    const c = normalizeLotteryConfig({
      basic_info: { title: 'T' },
      prizes: [{ id: 'a', name: 'A', probability: 1, stock: null }],
      entry_rules: { pre_questions: [{ id: 'q1', type: 'text', title: '', required: true }, { id: 'q1', type: 'text', title: 'x', required: false }] },
    });
    const errors = validateLotteryConfigForSave(c);
    expect(errors).toContain('事前質問のタイトルを入力してください');
    expect(errors).toContain('事前質問の ID が重複しています（q1）');
  });
});

describe('findMissingRequiredAnswers', () => {
  const questions = [
    { id: 'q1', type: 'text' as const, title: 'お名前', required: true },
    { id: 'q2', type: 'checkbox' as const, title: '希望', required: true },
    { id: 'q3', type: 'text' as const, title: '任意', required: false },
  ];
  it('ID でもタイトルでも回答を認識する', () => {
    expect(findMissingRequiredAnswers(questions, { q1: '太郎', 希望: ['a'] })).toEqual([]);
    expect(findMissingRequiredAnswers(questions, { お名前: '太郎', q2: ['a'] })).toEqual([]);
  });
  it('空文字・空配列・未回答は不足扱い', () => {
    expect(findMissingRequiredAnswers(questions, { q1: '  ', q2: [] })).toEqual(['お名前', '希望']);
    expect(findMissingRequiredAnswers(questions, null)).toEqual(['お名前', '希望']);
  });
});

describe('executeLotteryDraw（即時抽選）', () => {
  it('当選: 引換コード・有効期限・顧客紐付けが行われ、結果テキストが返る', async () => {
    const form = makeForm();
    const outcome = await executeLotteryDraw({ form, store, user, lineFriendFlag: true, answers: null, userAgent: 'ua', now, rng: () => 0.05 });
    expect(outcome.ok).toBe(true);
    if (!outcome.ok) return;
    expect(outcome.status).toBe(201);
    expect(outcome.response.entry.prize_id).toBe('a');
    expect(outcome.response.entry.is_win).toBe(true);
    expect(outcome.response.entry.redeem_code).toMatch(/^[A-HJ-NP-Z2-9]{6}$/);
    expect(outcome.response.entry.qr_token).toBeNull();
    expect(outcome.response.entry.expires_at).toBe('2026-10-10T14:59:59.999Z');
    expect(outcome.response.message_text).toContain('結果：A賞「30% OFF」');
    expect(outcome.response.is_existing).toBe(false);
    // 在庫 1 の賞品なので insert に stock=1 が渡る
    expect(repo.insertLotteryEntryChecked).toHaveBeenCalledWith(expect.objectContaining({ prize_id: 'a', prize_stock: 1, max_entries: 1, window_start: null }));
    expect(repo.updateLotteryEntry).toHaveBeenCalledWith('e1', { customer_id: 'cust1' });
    expect(push.pushLineMessages).not.toHaveBeenCalled(); // push 無効
  });

  it('はずれ: 賞品なし・status=lost・lose_text', async () => {
    const outcome = await executeLotteryDraw({ form: makeForm(), store, user, lineFriendFlag: null, answers: null, userAgent: null, now, rng: () => 0.95 });
    expect(outcome.ok).toBe(true);
    if (!outcome.ok) return;
    expect(outcome.response.entry.status).toBe('lost');
    expect(outcome.response.entry.prize_id).toBeNull();
    expect(outcome.response.message_text).toContain('結果：はずれ');
  });

  it('はずれ + 残念賞: 残念賞として引換コードを発行', async () => {
    const form = makeForm({}, { consolation_prize: { id: 'zan', name: '残念賞', probability: 0, stock: null } });
    const outcome = await executeLotteryDraw({ form, store, user, lineFriendFlag: null, answers: null, userAgent: null, now, rng: () => 0.95 });
    expect(outcome.ok).toBe(true);
    if (!outcome.ok) return;
    expect(outcome.response.entry.status).toBe('drawn');
    expect(outcome.response.entry.is_win).toBe(false);
    expect(outcome.response.entry.is_consolation).toBe(true);
    expect(outcome.response.entry.prize_id).toBe('zan');
    expect(outcome.response.entry.redeem_code).toHaveLength(6);
  });

  it('QR 方式なら qr_token を発行し、push 有効 + トークンありなら Flex を送って push_sent を立てる', async () => {
    const form = makeForm({}, { redeem_method: 'qr', messages: { push_flex_enabled: true } });
    const outcome = await executeLotteryDraw({
      form,
      store: { ...store, line_channel_access_token: 'tok' },
      user, lineFriendFlag: null, answers: null, userAgent: null, now, rng: () => 0.05,
      qrImageUrlBuilder: (t) => `https://x/qr/${t}.png`,
    });
    expect(outcome.ok).toBe(true);
    if (!outcome.ok) return;
    expect(outcome.response.entry.qr_token).toMatch(/^[a-z0-9]{32}$/);
    expect(push.pushLineMessages).toHaveBeenCalledTimes(1);
    const [token, to, messages] = push.pushLineMessages.mock.calls[0];
    expect(token).toBe('tok');
    expect(to).toBe('U123');
    expect(messages[0].type).toBe('flex');
    expect(JSON.stringify(messages[0])).toContain('https://x/qr/');
    expect(repo.updateLotteryEntry).toHaveBeenCalledWith('e1', { push_sent: true });
  });

  it('はずれには push しない', async () => {
    const form = makeForm({}, { messages: { push_flex_enabled: true } });
    await executeLotteryDraw({ form, store: { ...store, line_channel_access_token: 'tok' }, user, lineFriendFlag: null, answers: null, userAgent: null, now, rng: () => 0.95 });
    expect(push.pushLineMessages).not.toHaveBeenCalled();
  });

  it('参加済み（once）は 409 と前回結果を返し、insert を呼ばない', async () => {
    const previous = { id: 'prev', lottery_form_id: 'form1', store_id: 'st1', line_user_id: 'U123', status: 'lost', is_win: false, is_consolation: false, prize_id: null, prize_name: null, redeem_code: null, qr_token: null, expires_at: null, entered_at: '2026-09-01T00:00:00Z', line_display_name: '太郎' } as unknown as LotteryEntry;
    repo.findLatestUserEntry.mockResolvedValue(previous);
    const outcome = await executeLotteryDraw({ form: makeForm(), store, user, lineFriendFlag: null, answers: null, userAgent: null, now });
    expect(outcome.ok).toBe(false);
    if (outcome.ok) return;
    expect(outcome.status).toBe(409);
    expect(outcome.error).toBe('この抽選にはすでに参加済みです');
    expect(outcome.existing?.entry.id).toBe('prev');
    expect(outcome.existing?.is_existing).toBe(true);
    expect(repo.insertLotteryEntryChecked).not.toHaveBeenCalled();
  });

  it('daily: 前日の参加は今日の参加を妨げない', async () => {
    const previous = { id: 'prev', status: 'lost', entered_at: '2026-09-09T05:00:00Z', line_display_name: null } as unknown as LotteryEntry;
    repo.findLatestUserEntry.mockResolvedValue(previous);
    const form = makeForm({}, { entry_rules: { limit: 'daily' } });
    const outcome = await executeLotteryDraw({ form, store, user, lineFriendFlag: null, answers: null, userAgent: null, now, rng: () => 0.95 });
    expect(outcome.ok).toBe(true);
    expect(repo.insertLotteryEntryChecked).toHaveBeenCalledWith(expect.objectContaining({ window_start: new Date('2026-09-09T15:00:00.000Z'), max_entries: 1 }));
  });

  it('DB 側で回数上限に達していたら 409', async () => {
    repo.insertLotteryEntryChecked.mockResolvedValue({ ok: false, reason: 'limit' });
    const form = makeForm({}, { entry_rules: { limit: 'period_n', period_max: 3 } });
    const outcome = await executeLotteryDraw({ form, store, user, lineFriendFlag: null, answers: null, userAgent: null, now, rng: () => 0.95 });
    expect(outcome.ok).toBe(false);
    if (outcome.ok) return;
    expect(outcome.status).toBe(409);
    expect(outcome.error).toBe('参加回数の上限に達しました');
  });

  it('同時アクセスで在庫切れになったら「はずれ」として記録し直す', async () => {
    repo.insertLotteryEntryChecked
      .mockResolvedValueOnce({ ok: false, reason: 'sold_out' })
      .mockImplementationOnce(async (params: { entry: Record<string, unknown> }) => ({ ok: true, entry: { ...params.entry, id: 'e2' } }));
    const outcome = await executeLotteryDraw({ form: makeForm(), store, user, lineFriendFlag: null, answers: null, userAgent: null, now, rng: () => 0.05 });
    expect(outcome.ok).toBe(true);
    if (!outcome.ok) return;
    expect(outcome.response.entry.status).toBe('lost');
    expect(repo.insertLotteryEntryChecked).toHaveBeenCalledTimes(2);
    expect(repo.insertLotteryEntryChecked.mock.calls[1][0].prize_id).toBeNull();
  });

  it('在庫切れの賞品に当たったら（事前カウント）はずれ扱い', async () => {
    repo.countPrizeEntries.mockResolvedValue({ a: 1 });
    const outcome = await executeLotteryDraw({ form: makeForm(), store, user, lineFriendFlag: null, answers: null, userAgent: null, now, rng: () => 0.05 });
    expect(outcome.ok).toBe(true);
    if (!outcome.ok) return;
    expect(outcome.response.entry.status).toBe('lost');
  });

  it('when_sold_out=close で全賞品在庫切れなら 410', async () => {
    const form = makeForm({}, {
      prizes: [{ id: 'a', name: 'A', probability: 10, stock: 1 }],
      entry_rules: { when_sold_out: 'close' },
    });
    repo.countPrizeEntries.mockResolvedValue({ a: 1 });
    const outcome = await executeLotteryDraw({ form, store, user, lineFriendFlag: null, answers: null, userAgent: null, now });
    expect(outcome.ok).toBe(false);
    if (outcome.ok) return;
    expect(outcome.status).toBe(410);
  });

  it('非公開・期間外・友だち必須・必須質問未回答は拒否', async () => {
    const base = { store, user, lineFriendFlag: null as boolean | null, answers: null, userAgent: null, now };
    const inactive = await executeLotteryDraw({ ...base, form: makeForm({ status: 'inactive' }) });
    expect(inactive).toMatchObject({ ok: false, status: 403, error: 'この抽選は現在受け付けていません' });

    const before = await executeLotteryDraw({ ...base, form: makeForm({}, { basic_info: { title: 'T', period: { start_at: '2026-10-01T00:00:00+09:00' } } }) });
    expect(before).toMatchObject({ ok: false, status: 403, error: '受付開始前です' });

    const after = await executeLotteryDraw({ ...base, form: makeForm({}, { basic_info: { title: 'T', period: { end_at: '2026-09-01T00:00:00+09:00' } } }) });
    expect(after).toMatchObject({ ok: false, status: 403, error: '受付期間外です' });

    const friend = await executeLotteryDraw({ ...base, lineFriendFlag: false, form: makeForm({}, { entry_rules: { require_friend: true } }) });
    expect(friend).toMatchObject({ ok: false, status: 403 });
    // 友だち状態が不明（null）なら通す
    const unknownFriend = await executeLotteryDraw({ ...base, lineFriendFlag: null, form: makeForm({}, { entry_rules: { require_friend: true } }), rng: () => 0.95 });
    expect(unknownFriend.ok).toBe(true);

    const missing = await executeLotteryDraw({
      ...base,
      form: makeForm({}, { entry_rules: { pre_questions: [{ id: 'q1', type: 'text', title: 'お名前', required: true }] } }),
    });
    expect(missing).toMatchObject({ ok: false, status: 400, error: '必須項目が未入力です: お名前' });
    // 拒否されたケースでは insert が呼ばれない（通ったのは unknownFriend の 1 回だけ）
    expect(repo.insertLotteryEntryChecked).toHaveBeenCalledTimes(1);
  });

  it('顧客連携に失敗しても抽選結果は返る', async () => {
    customers.findCustomerByLineOrPhone.mockRejectedValue(new Error('db down'));
    const outcome = await executeLotteryDraw({ form: makeForm(), store, user, lineFriendFlag: null, answers: null, userAgent: null, now, rng: () => 0.95 });
    expect(outcome.ok).toBe(true);
    expect(repo.updateLotteryEntry).not.toHaveBeenCalled();
  });

  it('顧客が存在しなければ作成して紐付ける', async () => {
    customers.findCustomerByLineOrPhone.mockResolvedValue(null);
    customers.createCustomer.mockResolvedValue({ id: 'newcust' });
    await executeLotteryDraw({ form: makeForm(), store, user, lineFriendFlag: true, answers: null, userAgent: null, now, rng: () => 0.95 });
    expect(customers.createCustomer).toHaveBeenCalledWith(expect.objectContaining({ store_id: 'st1', line_user_id: 'U123', name: '太郎', line_friend_flag: true }));
    expect(repo.updateLotteryEntry).toHaveBeenCalledWith('e1', { customer_id: 'newcust' });
  });
});

describe('executeLotteryDraw（後日抽選）', () => {
  const deferredForm = () => makeForm({}, {
    lottery_type: 'deferred',
    basic_info: { title: 'キャンペーン', period: { end_at: '2026-09-30T23:59:59+09:00' } },
    deferred: { draw_scheduled_at: '2026-10-01T00:00:00+09:00' },
    prizes: [{ id: 'a', name: 'A賞', probability: 0, stock: 3 }],
  });

  it('応募として記録し、entry_text を返す（抽選はしない）', async () => {
    const outcome = await executeLotteryDraw({ form: deferredForm(), store, user, lineFriendFlag: null, answers: { q1: 'x' }, userAgent: null, now });
    expect(outcome.ok).toBe(true);
    if (!outcome.ok) return;
    expect(outcome.response.entry.status).toBe('entered');
    expect(outcome.response.entry.prize_id).toBeNull();
    expect(outcome.response.message_text).toBe('🎯 キャンペーン に応募しました\n抽選日：2026/10/01\n\n結果は LINE でお知らせします');
    expect(repo.insertLotteryEntryChecked).toHaveBeenCalledWith(expect.objectContaining({ prize_id: null, prize_stock: null, max_entries: 1 }));
    expect(repo.countPrizeEntries).not.toHaveBeenCalled();
  });

  it('締切後（deferred_draw_status が accepting 以外）は 403', async () => {
    const outcome = await executeLotteryDraw({ form: deferredForm(), store, user, lineFriendFlag: null, answers: null, userAgent: null, now });
    expect(outcome.ok).toBe(true);
    const closed = await executeLotteryDraw({ form: { ...deferredForm(), deferred_draw_status: 'closed' }, store, user, lineFriendFlag: null, answers: null, userAgent: null, now });
    expect(closed).toMatchObject({ ok: false, status: 403, error: 'この抽選の応募は締め切りました' });
  });

  it('二重応募は 409（応募済み）', async () => {
    repo.findLatestUserEntry.mockResolvedValue({ id: 'prev', status: 'entered', entered_at: '2026-09-05T00:00:00Z', line_display_name: null } as unknown as LotteryEntry);
    const outcome = await executeLotteryDraw({ form: deferredForm(), store, user, lineFriendFlag: null, answers: null, userAgent: null, now });
    expect(outcome).toMatchObject({ ok: false, status: 409, error: 'この抽選にはすでに応募済みです' });
  });
});

describe('selfRedeemEntry（お客様自身の使用済み操作）', () => {
  const win = (over: Partial<LotteryEntry> = {}): LotteryEntry => ({
    id: 'e1', lottery_form_id: 'form1', store_id: 'st1', line_user_id: 'U123', line_display_name: '太郎', line_friend_flag: null, customer_id: null,
    prize_id: 'a', prize_name: 'A賞', is_win: true, is_consolation: false, redeem_code: 'ABC234', qr_token: null,
    expires_at: '2026-12-31T14:59:59.999Z', status: 'drawn', redeemed_at: null, redeemed_by: null, redeemed_note: null, answers: null,
    message_sent: false, push_sent: false, user_agent: null, entered_at: '2026-09-01T00:00:00Z', created_at: 'x', updated_at: 'x', ...over,
  });

  it('本人の未引換・期限内の当選なら redeemed にして結果を返す', async () => {
    repo.listUserEntries.mockResolvedValue([win()]);
    repo.updateLotteryEntry.mockImplementation(async (_id: string, patch: Record<string, unknown>) => ({ ...win(), ...patch }));
    const { selfRedeemEntry } = await import('@/lib/lottery-service');
    const r = await selfRedeemEntry(makeForm(), store, user, 'e1', now);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.response.entry.status).toBe('redeemed');
    expect(r.response.entry.redeemed_at).toBe(now.toISOString());
    expect(r.response.is_expired).toBe(false);
    expect(repo.updateLotteryEntry).toHaveBeenCalledWith('e1', expect.objectContaining({ status: 'redeemed', redeemed_by: null, redeemed_note: expect.stringContaining('本人操作') }));
  });

  it('他人の当選・存在しない ID は 404', async () => {
    repo.listUserEntries.mockResolvedValue([win({ id: 'other' })]);
    const { selfRedeemEntry } = await import('@/lib/lottery-service');
    expect(await selfRedeemEntry(makeForm(), store, user, 'e1', now)).toMatchObject({ ok: false, status: 404 });
  });

  it('すでに使用済みなら更新せず現状を返す（冪等）', async () => {
    repo.listUserEntries.mockResolvedValue([win({ status: 'redeemed', redeemed_at: '2026-09-05T00:00:00Z' })]);
    const { selfRedeemEntry } = await import('@/lib/lottery-service');
    const r = await selfRedeemEntry(makeForm(), store, user, 'e1', now);
    expect(r.ok).toBe(true);
    expect(repo.updateLotteryEntry).not.toHaveBeenCalled();
  });

  it('はずれ・応募中・期限切れは 400', async () => {
    const { selfRedeemEntry } = await import('@/lib/lottery-service');
    repo.listUserEntries.mockResolvedValue([win({ status: 'lost', prize_id: null, is_win: false })]);
    expect(await selfRedeemEntry(makeForm(), store, user, 'e1', now)).toMatchObject({ ok: false, status: 400 });
    repo.listUserEntries.mockResolvedValue([win({ status: 'entered', prize_id: null })]);
    expect(await selfRedeemEntry(makeForm(), store, user, 'e1', now)).toMatchObject({ ok: false, status: 400 });
    repo.listUserEntries.mockResolvedValue([win({ expires_at: '2026-01-01T00:00:00Z' })]);
    const r = await selfRedeemEntry(makeForm(), store, user, 'e1', now);
    expect(r).toMatchObject({ ok: false, status: 400 });
    expect(r.ok ? '' : r.error).toContain('有効期限');
    expect(repo.updateLotteryEntry).not.toHaveBeenCalled();
  });

  it('店舗が自己引換を OFF にしていれば 403', async () => {
    repo.listUserEntries.mockResolvedValue([win()]);
    const { selfRedeemEntry } = await import('@/lib/lottery-service');
    const form = makeForm({}, { presentation: { allow_self_redeem: false } });
    expect(await selfRedeemEntry(form, store, user, 'e1', now)).toMatchObject({ ok: false, status: 403 });
  });
});

describe('残り参加回数・当選一覧・在庫状況', () => {
  const periodN = () => makeForm({}, { entry_rules: { limit: 'period_n', period_max: 3, require_friend: false, when_sold_out: 'lose', pre_questions: [] } });
  const pastWin = (id: string, enteredAt: string, extra: Partial<LotteryEntry> = {}): LotteryEntry => ({
    id, lottery_form_id: 'form1', store_id: 'st1', line_user_id: 'U123', line_display_name: '太郎', line_friend_flag: true, customer_id: null,
    prize_id: 'a', prize_name: 'A賞', is_win: true, is_consolation: false, redeem_code: 'ABC234', qr_token: null, expires_at: null,
    status: 'drawn', redeemed_at: null, redeemed_by: null, redeemed_note: null, answers: null, message_sent: false, push_sent: false,
    user_agent: null, entered_at: enteredAt, created_at: enteredAt, updated_at: enteredAt, ...extra,
  });

  it('抽選結果に残り回数（上限 3 で 2 回目なら残り 1）が付く', async () => {
    // 挿入後の履歴 = 過去 1 件 + 今回 1 件
    repo.listUserEntries.mockResolvedValue([pastWin('e0', '2026-09-01T00:00:00Z'), pastWin('e1', now.toISOString())]);
    const outcome = await executeLotteryDraw({ form: periodN(), store, user, lineFriendFlag: true, answers: null, userAgent: null, now, rng: () => 0.99 });
    expect(outcome.ok).toBe(true);
    if (outcome.ok) expect(outcome.response.remaining_entries).toBe(1);
  });

  it('1 回のみの設定では残り 0', async () => {
    repo.listUserEntries.mockResolvedValue([pastWin('e1', now.toISOString())]);
    const outcome = await executeLotteryDraw({ form: makeForm(), store, user, lineFriendFlag: true, answers: null, userAgent: null, now, rng: () => 0.99 });
    expect(outcome.ok).toBe(true);
    if (outcome.ok) expect(outcome.response.remaining_entries).toBe(0);
  });

  it('getUserWinResults: 当選（drawn / redeemed）だけを新しい順に返し、はずれ・応募中は含めない', async () => {
    repo.listUserEntries.mockResolvedValue([
      pastWin('old', '2026-09-01T00:00:00Z'),
      pastWin('lost', '2026-09-02T00:00:00Z', { status: 'lost', prize_id: null, prize_name: null, is_win: false, redeem_code: null }),
      pastWin('used', '2026-09-03T00:00:00Z', { status: 'redeemed', redeemed_at: '2026-09-04T00:00:00Z' }),
      pastWin('new', '2026-09-05T00:00:00Z'),
    ]);
    const r = await getUserWinResults(periodN(), store, 'U123', now);
    expect(r.wins.map((w) => w.entry.id)).toEqual(['new', 'used', 'old']);
    expect(r.wins[1].entry.status).toBe('redeemed');
    expect(r.wins[0].prize?.name).toBe('A賞');
    expect(r.remaining_entries).toBe(0); // 4 件（cancelled 無し）≥ 上限 3
  });

  it('getPrizeStockStatus: 残念賞も含めて在庫 − 発行済みを返す', async () => {
    repo.countPrizeEntries.mockResolvedValue({ a: 1, c: 4 });
    const form = makeForm({}, { consolation_prize: { id: 'c', name: '残念賞', probability: 0, stock: 10 } });
    expect(await getPrizeStockStatus(form)).toEqual([
      { id: 'a', stock: 1, issued: 1, remaining: 0 },
      { id: 'b', stock: null, issued: 0, remaining: null },
      { id: 'c', stock: 10, issued: 4, remaining: 6 },
    ]);
  });
});

describe('詳細設定（はずれ 0% / 確率変動）の抽選', () => {
  const advForm = (advanced: { no_lose: boolean; redistribute_on_sold_out: boolean }) => makeForm({}, {
    prizes: [
      { id: 'a', name: 'A賞', probability: 10, stock: 1 },
      { id: 'b', name: 'B賞', probability: 20, stock: 2 },
    ],
    advanced,
  });

  it('はずれ 0%: 在庫が尽きていれば 410 + 終了メッセージ（抽選を記録しない）', async () => {
    repo.countPrizeEntries.mockResolvedValue({ a: 1, b: 2 });
    const outcome = await executeLotteryDraw({ form: advForm({ no_lose: true, redistribute_on_sold_out: false }), store, user, lineFriendFlag: true, answers: null, userAgent: null, now, rng: () => 0.5 });
    expect(outcome).toEqual({ ok: false, status: 410, error: '賞品がなくなったので抽選は終了いたしました。' });
    expect(repo.insertLotteryEntryChecked).not.toHaveBeenCalled();
  });

  it('はずれ 0%: 設定上は「はずれ」の乱数でも残っている賞品が当たる', async () => {
    repo.countPrizeEntries.mockResolvedValue({ a: 1 });
    const outcome = await executeLotteryDraw({ form: advForm({ no_lose: true, redistribute_on_sold_out: false }), store, user, lineFriendFlag: true, answers: null, userAgent: null, now, rng: () => 0.95 });
    expect(outcome.ok).toBe(true);
    if (outcome.ok) {
      expect(outcome.response.entry.prize_id).toBe('b');
      expect(outcome.response.entry.is_win).toBe(true);
    }
  });

  it('設定 OFF のときは従来どおり「はずれ」になる', async () => {
    repo.countPrizeEntries.mockResolvedValue({ a: 1 });
    const outcome = await executeLotteryDraw({ form: advForm({ no_lose: false, redistribute_on_sold_out: false }), store, user, lineFriendFlag: true, answers: null, userAgent: null, now, rng: () => 0.95 });
    expect(outcome.ok).toBe(true);
    if (outcome.ok) expect(outcome.response.entry.status).toBe('lost');
  });
});

describe('当たり方の追加ルール（1 日の上限 / 1 人 1 回まで / 必ず当たる回）', () => {
  /** countPrizeEntries(formId) = 当選数の合計 / countPrizeEntries(formId, since) = 今日の当選数 */
  function mockCounts(total: Record<string, number>, today: Record<string, number>) {
    repo.countPrizeEntries.mockImplementation(async (_formId: string, since?: Date) => (since ? today : total));
  }
  const draw = (form: LotteryForm, rng: () => number) =>
    executeLotteryDraw({ form, store, user, lineFriendFlag: true, answers: null, userAgent: null, now, rng });
  const lostEntry = (n: number) => ({ id: `l${n}`, is_win: false, is_consolation: false, prize_id: null, status: 'lost', entered_at: `2026-09-0${n}T03:00:00Z` }) as unknown as LotteryEntry;

  const dailyForm = () => makeForm({}, {
    prizes: [
      { id: 'a', name: 'A賞', probability: 10, stock: 10, daily_max: 1 },
      { id: 'b', name: 'B賞', probability: 20, stock: null },
    ],
  });

  it('1 日の上限: 今日の当選が上限に達した賞品は出ない（当たった分ははずれ）', async () => {
    mockCounts({ a: 5 }, { a: 1 });
    const outcome = await draw(dailyForm(), () => 0.05);
    expect(outcome.ok).toBe(true);
    if (outcome.ok) expect(outcome.response.entry.status).toBe('lost');
    // 今日の当選数は、日本時間の今日の 0 時から数える
    const since = repo.countPrizeEntries.mock.calls.map((c) => c[1]).find(Boolean) as Date;
    expect(since.toISOString()).toBe('2026-09-09T15:00:00.000Z');
  });

  it('1 日の上限: 上限に達していなければ当たる。DB には「合計 + 今日の残り」を上限として渡す', async () => {
    mockCounts({ a: 5 }, {});
    const outcome = await draw(dailyForm(), () => 0.05);
    expect(outcome.ok).toBe(true);
    if (outcome.ok) expect(outcome.response.entry.prize_id).toBe('a');
    // 在庫 10 と「合計 5 + 今日の残り 1 = 6」の小さいほう
    expect(repo.insertLotteryEntryChecked.mock.calls[0][0]).toMatchObject({ prize_id: 'a', prize_stock: 6 });
  });

  it('1 日の上限を使っていないフォームでは、今日の当選数を読まない', async () => {
    await draw(makeForm(), () => 0.5);
    expect(repo.countPrizeEntries.mock.calls.every((c) => c[1] === undefined)).toBe(true);
  });

  it('はずれ 0%: 残っている賞品がすべて 1 日の上限に達していたら、今日の終了を案内する', async () => {
    mockCounts({ a: 3 }, { a: 1 });
    const form = makeForm({}, {
      prizes: [{ id: 'a', name: 'A賞', probability: 10, stock: 10, daily_max: 1 }],
      advanced: { no_lose: true, redistribute_on_sold_out: false },
    });
    const outcome = await draw(form, () => 0.5);
    expect(outcome).toEqual({ ok: false, status: 410, error: '本日ぶんの賞品はなくなりました。また明日ご参加ください。' });
    expect(repo.insertLotteryEntryChecked).not.toHaveBeenCalled();
  });

  it('1 人 1 回まで: もう当たった人には、その賞品が出ない', async () => {
    const form = makeForm({}, {
      prizes: [
        { id: 'a', name: 'A賞', probability: 10, stock: null, once_per_user: true },
        { id: 'b', name: 'B賞', probability: 20, stock: null },
      ],
      entry_rules: { limit: 'period_n', period_max: 10, require_friend: false, when_sold_out: 'lose', pre_questions: [] },
    });
    repo.listUserEntries.mockResolvedValue([{ id: 'w1', is_win: true, prize_id: 'a', status: 'drawn', entered_at: '2026-09-09T03:00:00Z' } as unknown as LotteryEntry]);
    const blocked = await draw(form, () => 0.05);
    expect(blocked.ok && blocked.response.entry.status).toBe('lost');
    // ほかの賞品は今までどおり当たる
    const other = await draw(form, () => 0.15);
    expect(other.ok && other.response.entry.prize_id).toBe('b');
    // まだ当たっていない人には出る
    repo.listUserEntries.mockResolvedValue([]);
    const fresh = await draw(form, () => 0.05);
    expect(fresh.ok && fresh.response.entry.prize_id).toBe('a');
  });

  it('必ず当たる回: はずれが決めた回数だけ続いたら、はずれの乱数でも当選する', async () => {
    const form = makeForm({}, {
      prizes: [
        { id: 'a', name: 'A賞', probability: 10, stock: null },
        { id: 'b', name: 'B賞', probability: 30, stock: null },
      ],
      entry_rules: { limit: 'period_n', period_max: 10, require_friend: false, when_sold_out: 'lose', pre_questions: [] },
      advanced: { guaranteed_win: { enabled: true, after_losses: 2 } },
    });
    repo.listUserEntries.mockResolvedValue([lostEntry(2)]);
    const notYet = await draw(form, () => 0.99);
    expect(notYet.ok && notYet.response.entry.status).toBe('lost');

    repo.listUserEntries.mockResolvedValue([lostEntry(2), lostEntry(1)]);
    const guaranteed = await draw(form, () => 0.99);
    expect(guaranteed.ok).toBe(true);
    if (guaranteed.ok) {
      expect(guaranteed.response.entry.is_win).toBe(true);
      expect(guaranteed.response.entry.prize_id).toBe('b');
    }
  });

  it('必ず当たる回でも、残っている賞品が無ければふつうの抽選になる', async () => {
    const form = makeForm({}, {
      prizes: [{ id: 'a', name: 'A賞', probability: 10, stock: 1 }],
      entry_rules: { limit: 'period_n', period_max: 10, require_friend: false, when_sold_out: 'lose', pre_questions: [] },
      advanced: { guaranteed_win: { enabled: true, after_losses: 1 } },
    });
    repo.countPrizeEntries.mockResolvedValue({ a: 1 });
    repo.listUserEntries.mockResolvedValue([lostEntry(1)]);
    const outcome = await draw(form, () => 0.99);
    expect(outcome.ok && outcome.response.entry.status).toBe('lost');
  });

  it('在庫状況: 1 日の上限のあるフォームは今日の当選数を付け、上限に達した賞品の確率を 0 にする', async () => {
    mockCounts({ a: 5, b: 2 }, { a: 1 });
    const live = await getLotteryLiveStatus(dailyForm(), now);
    expect(live.prizes).toEqual([
      { id: 'a', stock: 10, issued: 5, remaining: 5, issued_today: 1 },
      { id: 'b', stock: null, issued: 2, remaining: null, issued_today: 0 },
    ]);
    expect(live.odds.prizes).toEqual({ a: 0, b: 20 });
    expect(live.all_sold_out).toBe(false);
  });
});

describe('当選した人へのタグ・使える日の開始', () => {
  const draw = (form: LotteryForm, rng: () => number) =>
    executeLotteryDraw({ form, store, user, lineFriendFlag: true, answers: null, userAgent: null, now, rng });
  const tagForm = () => makeForm({}, {
    prizes: [
      { id: 'a', name: 'A賞', probability: 10, stock: null, tags: ['A賞当選'], valid_from_days: 1 },
      { id: 'b', name: 'B賞', probability: 20, stock: null },
    ],
    entry_rules: { limit: 'once', require_friend: false, when_sold_out: 'lose', pre_questions: [], entry_tags: ['抽選参加'] },
  });

  it('当選すると、参加した人のタグと賞品のタグを顧客に足す（前からあるタグは残す）', async () => {
    customers.findCustomerByLineOrPhone.mockResolvedValue({ id: 'cust1', tags: ['常連'] });
    const outcome = await draw(tagForm(), () => 0.05);
    expect(outcome.ok && outcome.response.entry.prize_id).toBe('a');
    expect(customers.updateCustomer).toHaveBeenCalledWith('cust1', { tags: ['常連', '抽選参加', 'A賞当選'] });
    // お客様に返す結果には、タグを入れない
    expect(JSON.stringify(outcome)).not.toContain('A賞当選');
  });

  it('はずれでも、参加した人のタグは付ける', async () => {
    customers.findCustomerByLineOrPhone.mockResolvedValue({ id: 'cust1', tags: [] });
    const outcome = await draw(tagForm(), () => 0.99);
    expect(outcome.ok && outcome.response.entry.status).toBe('lost');
    expect(customers.updateCustomer).toHaveBeenCalledWith('cust1', { tags: ['抽選参加'] });
  });

  it('もう付いているタグだけなら、顧客を書き換えない。タグの設定が無いフォームでも書き換えない', async () => {
    customers.findCustomerByLineOrPhone.mockResolvedValue({ id: 'cust1', tags: ['抽選参加', 'A賞当選'] });
    await draw(tagForm(), () => 0.05);
    expect(customers.updateCustomer).not.toHaveBeenCalled();
    customers.findCustomerByLineOrPhone.mockResolvedValue({ id: 'cust1', tags: [] });
    await draw(makeForm(), () => 0.05);
    expect(customers.updateCustomer).not.toHaveBeenCalled();
  });

  it('タグを付けられなくても、抽選の結果は返す', async () => {
    customers.findCustomerByLineOrPhone.mockResolvedValue({ id: 'cust1', tags: [] });
    customers.updateCustomer.mockRejectedValue(new Error('boom'));
    const outcome = await draw(tagForm(), () => 0.05);
    expect(outcome.ok && outcome.response.entry.prize_id).toBe('a');
  });

  it('使える日の開始: 結果に「いつから使えるか」と「まだ使えない」を付ける', async () => {
    const outcome = await draw(tagForm(), () => 0.05);
    expect(outcome.ok).toBe(true);
    if (outcome.ok) {
      // now = 2026-09-10 12:00 JST → 翌日 9/11 0:00 JST
      expect(outcome.response.valid_from).toBe('2026-09-10T15:00:00.000Z');
      expect(outcome.response.is_before_valid_from).toBe(true);
    }
    const plain = await draw(tagForm(), () => 0.15);
    if (plain.ok) {
      expect(plain.response.valid_from).toBeNull();
      expect(plain.response.is_before_valid_from).toBe(false);
    }
  });

  it('使える日の開始より前は、お客様が使用済みにできない。その日になればできる', async () => {
    const form = tagForm();
    const entry = { id: 'e1', lottery_form_id: 'form1', store_id: 'st1', line_user_id: 'U123', status: 'drawn', prize_id: 'a', prize_name: 'A賞', is_win: true, is_consolation: false, redeem_code: 'ABC234', expires_at: null, entered_at: now.toISOString() } as unknown as LotteryEntry;
    repo.listUserEntries.mockResolvedValue([entry]);
    const early = await selfRedeemEntry(form, store, user, 'e1', now);
    expect(early).toEqual({ ok: false, status: 400, error: 'この賞品は 2026/09/11 から使えます' });
    expect(repo.updateLotteryEntry).not.toHaveBeenCalled();
    const later = await selfRedeemEntry(form, store, user, 'e1', new Date('2026-09-10T15:00:00Z'));
    expect(later.ok).toBe(true);
  });
});
