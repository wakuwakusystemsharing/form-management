/**
 * 機能ガイド（第 3 弾）:
 * - 画面に渡す形（その読み手に見せる内容だけ）に、見せない欄が入っていない
 * - 店舗ごとの絞り込み（店舗管理者ページの「機能ガイド」タブ）
 * - クローザー用のリンク（合言葉）と、その API の権限
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { NextRequest } from 'next/server';
import { GUIDE_CARDS, GUIDE_DETAILS, GUIDE_REQUESTS, buildGuideViewData, guideCardStoreState, scopeGuideViewData, type GuideStoreScope } from '@/lib/feature-guide';
import { filterViewCards, filterViewRequests, groupViewCards } from '@/lib/feature-guide/view';
import { STORE_ADMIN_TAB_IDS, resolveAdminVisibleOptions, resolveVisibleTabs } from '@/lib/store-admin-tabs';
import { GUIDE_LINK_TOKEN_LENGTH, buildGuideLinkPath, generateGuideLinkToken, isGuideLinkTokenShape, matchesGuideLinkToken } from '@/lib/feature-guide-link';

const state = vi.hoisted(() => ({ who: 'none' as 'none' | 'store' | 'system' | 'master', env: 'staging' as 'staging' | 'local', token: null as string | null, storeAccess: true }));

vi.mock('@/lib/env', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/env')>()),
  getAppEnvironment: vi.fn(() => state.env),
}));

vi.mock('@/lib/auth-helper', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/auth-helper')>()),
  getCurrentUser: vi.fn(async () => (state.who === 'none' ? null : { id: `u-${state.who}`, email: `${state.who}@example.com` })),
}));

/** admin_settings の 1 行だけを持つ、にせものの Supabase */
function fakeAdminClient() {
  return {
    from: () => ({
      select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: state.token === null ? null : { value: state.token, updated_at: '2026-12-02T00:00:00.000Z' }, error: null }) }) }),
      upsert: async (row: { value: string }) => {
        state.token = row.value;
        return { error: null };
      },
    }),
  };
}

vi.mock('@/lib/supabase', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/supabase')>()),
  isMasterAdmin: vi.fn(async (userId: string) => userId === 'u-master'),
  getSupabaseAdminClient: vi.fn(() => fakeAdminClient()),
  createAuthenticatedClient: vi.fn(() => ({})),
  checkStoreAccess: vi.fn(async () => state.storeAccess),
}));

function req(url: string, method = 'GET'): NextRequest {
  return new Request(`http://localhost${url}`, { method, headers: { cookie: 'sb-access-token=t' } }) as unknown as NextRequest;
}

beforeEach(() => {
  state.who = 'none';
  state.env = 'staging';
  state.token = null;
  state.storeAccess = true;
});

describe('画面に渡す形（その読み手に見せる内容だけ）', () => {
  it('クローザー向け: 運営だけの分類・社内向けの欄・早見表が入っていない', () => {
    const data = buildGuideViewData('closer');
    const json = JSON.stringify(data);
    expect(data.requests).toBeNull();
    expect(data.categories.some((c) => c.internal)).toBe(false);
    expect(data.cards.some((c) => c.category === 'operator')).toBe(false);
    expect(data.cards.every((c) => !c.detail?.prerequisites && !c.detail?.pitfalls && !c.detail?.trigger)).toBe(true);
    expect(data.cards.some((c) => !!c.detail?.pitch)).toBe(true);
    expect(data.detailOpenByDefault).toBe(false);
    // 中身の文字としても入っていない（社内向けの注意・提案のきっかけ・早見表の答え方・運営だけのカード）
    for (const d of Object.values(GUIDE_DETAILS)) {
      // 短い言葉（「Google カレンダーとの連携」など）は、ほかの欄にも出てくるので、長い文だけを確かめる
      for (const line of [...(d.pitfalls ?? []), ...(d.prerequisites ?? [])].filter((l) => l.length >= 30)) expect(json.includes(JSON.stringify(line).slice(1, -1)), line).toBe(false);
      if (d.trigger) expect(json.includes(JSON.stringify(d.trigger).slice(1, -1)), d.trigger).toBe(false);
    }
    for (const r of GUIDE_REQUESTS) expect(json.includes(JSON.stringify(r.answer).slice(1, -1)), r.id).toBe(false);
    for (const c of GUIDE_CARDS.filter((x) => x.category === 'operator')) expect(json.includes(`"${c.id}"`), c.id).toBe(false);
  });

  it('店舗管理者向け: 商談での伝え方・こんな店舗に・運営が設定する機能の設定の場所が入っていない', () => {
    const data = buildGuideViewData('store');
    expect(data.requests).toBeNull();
    expect(data.cards.every((c) => !c.fitFor && !c.detail?.pitch && !c.detail?.trigger && !c.detail?.pitfalls && !c.detail?.prerequisites)).toBe(true);
    const reminder = data.cards.find((c) => c.id === 'auto-reminder')!;
    expect(reminder.operatorNote).toBe('設定は運営が行います');
    expect(reminder.detail?.where).toBe('');
    const json = JSON.stringify(data);
    for (const d of Object.values(GUIDE_DETAILS)) if (d.pitch) expect(json.includes(JSON.stringify(d.pitch).slice(1, -1)), d.pitch).toBe(false);
  });

  it('構築担当向け: すべてのカードと早見表が入り、「くわしく」は最初から開く', () => {
    const data = buildGuideViewData('builder');
    expect(data.cards.length).toBe(GUIDE_CARDS.length);
    expect(data.requests?.length).toBe(GUIDE_REQUESTS.length);
    expect(data.requests?.find((r) => r.verdict === 'cannot')?.verdictLabel).toBe('いまはできない');
    expect(data.detailOpenByDefault).toBe(true);
    expect(data.cards.find((c) => c.id === 'auto-reminder')?.operatorNote).toBe('運営が設定');
  });

  it('渡された内容の上で、分類・言葉で絞り込める', () => {
    const data = buildGuideViewData('builder');
    expect(filterViewCards(data.cards, { category: 'chat' }).every((c) => c.category === 'chat')).toBe(true);
    expect(filterViewCards(data.cards, { query: '合言葉' }).map((c) => c.id)).toContain('ops-digest');
    expect(filterViewCards(data.cards, { query: 'この言葉はどこにも無いはず' })).toEqual([]);
    expect(groupViewCards(data.categories, []).length).toBe(0);
    expect(filterViewRequests(data.requests!, '決済').map((r) => r.id)).toEqual(['req-payment']);
  });
});

describe('店舗ごとの絞り込み', () => {
  const scopeOf = (tabs: unknown, options: unknown, extra: Partial<GuideStoreScope['options']> = {}): GuideStoreScope => ({
    tabs: resolveVisibleTabs(tabs),
    options: { ...resolveAdminVisibleOptions(tabs, options), ...extra },
  });
  const store = buildGuideViewData('store');

  it('何も設定していない店舗: リッチメニュー・トーク・機能ガイド以外が載る', () => {
    const data = scopeGuideViewData(store, scopeOf(null, null));
    const ids = data.cards.map((c) => c.id);
    expect(ids).toContain('form-basic');
    expect(ids).toContain('rsv-calendar');
    expect(ids).not.toContain('rm-create');
    expect(ids).not.toContain('chat-talk');
    expect(ids).not.toContain('ops-feature-guide');
    expect(data.categories.some((c) => c.id === 'rich_menu')).toBe(false);
    expect(data.categories.some((c) => c.id === 'chat')).toBe(false);
    // どのタブにもひも付かない機能（運営が設定するもの）は載る
    expect(ids).toContain('lm-keyword');
    expect(ids).toContain('ops-gcal');
    // LINE メッセージのタブを出していない店舗: 店舗の画面で作るカードは載せず、「設定は運営が行います」のまま
    expect(ids).not.toContain('lm-store-tab');
    expect(data.cards.find((c) => c.id === 'lm-keyword')?.operatorNote).toBe('設定は運営が行います');
  });

  it('チェックを入れた項目のカードが載る', () => {
    const data = scopeGuideViewData(store, scopeOf(null, { rich_menu: true, feature_guide: true, chat: true }));
    const ids = data.cards.map((c) => c.id);
    expect(ids).toEqual(expect.arrayContaining(['rm-create', 'chat-talk', 'ops-feature-guide']));
    // LINE メッセージのタブを出している店舗: 店舗の画面で作るカードが載り、「設定は運営が行います」を付けない
    const lm = scopeGuideViewData(store, scopeOf(null, { line_messages: true }));
    expect(lm.cards.find((c) => c.id === 'lm-store-tab')?.detail?.where).toContain('店舗管理者ページ');
    expect(lm.cards.filter((c) => c.category === 'line_messages').every((c) => !c.operatorNote)).toBe(true);
    expect(lm.cards.find((c) => c.id === 'ops-gcal')?.operatorNote).toBe('設定は運営が行います');
    // トークは、運営がトーク機能を OFF にしている店舗では載せない（呼び出し側が chat を false にして渡す）
    expect(scopeGuideViewData(store, scopeOf(null, { chat: true }, { chat: false })).cards.some((c) => c.id === 'chat-talk')).toBe(false);
  });

  it('隠したタブの機能は載らない。カードの無くなった分類・逆引きの項目も外れる', () => {
    const data = scopeGuideViewData(store, scopeOf(['dashboard', 'reservations', 'settings'], null));
    const ids = new Set(data.cards.map((c) => c.id));
    expect(ids.has('cus-list')).toBe(false);
    expect(ids.has('sv-form')).toBe(false);
    expect(ids.has('lot-instant')).toBe(false);
    expect(ids.has('wall-board')).toBe(false);
    expect(ids.has('bc-segment')).toBe(false);
    expect(ids.has('rsv-list')).toBe(true);
    expect(data.categories.map((c) => c.id)).not.toContain('customers');
    expect(data.categories.map((c) => c.id)).not.toContain('surveys');
    for (const goal of data.goals) {
      expect(goal.cardIds.length).toBeGreaterThan(0);
      for (const id of goal.cardIds) expect(ids.has(id), `${goal.id} → ${id}`).toBe(true);
    }
    expect(data.goals.length).toBeLessThan(store.goals.length);
  });

  it('「フォーム管理」を隠した店舗: フォームの機能は「設定は運営が行います」と付けて載せ、設定の場所は出さない', () => {
    const scope = scopeOf(null, { reservation_forms: false });
    const data = scopeGuideViewData(store, scope);
    const card = data.cards.find((c) => c.id === 'after-waitlist')!;
    expect(card.operatorNote).toBe('設定は運営が行います');
    expect(card.detail?.where).toBe('');
    expect(card.detail?.detail.length).toBeGreaterThan(0);
    // 元の内容は書き換えない
    expect(store.cards.find((c) => c.id === 'after-waitlist')!.detail?.where).not.toBe('');
    // 予約管理ごと隠していれば載せない
    expect(scopeGuideViewData(store, scopeOf(['dashboard'], null)).cards.some((c) => c.id === 'after-waitlist')).toBe(false);
    // 画面そのものを隠す項目（分析・顧客詳細の履歴など）は、隠すと載らない
    expect(scopeGuideViewData(store, scopeOf(null, { survey_analytics: false })).cards.some((c) => c.id === 'sv-analytics')).toBe(false);
    expect(scopeGuideViewData(store, scopeOf(null, { store_digest: false })).cards.some((c) => c.id === 'ops-digest')).toBe(false);
  });

  it('運営が開いたとき（すべて表示）は、店舗管理者向けのカードがすべて載る', () => {
    const scope: GuideStoreScope = { tabs: [...STORE_ADMIN_TAB_IDS], options: resolveAdminVisibleOptions(null, null, true) };
    expect(scopeGuideViewData(store, scope).cards.length).toBe(store.cards.length);
    expect(store.cards.every((c) => guideCardStoreState(c, scope) === 'own')).toBe(true);
  });
});

describe('クローザー用のリンク（合言葉）', () => {
  it('合言葉は 32 文字で、毎回ちがう', () => {
    const a = generateGuideLinkToken();
    const b = generateGuideLinkToken();
    expect(a).toHaveLength(GUIDE_LINK_TOKEN_LENGTH);
    expect(isGuideLinkTokenShape(a)).toBe(true);
    expect(a).not.toBe(b);
    expect(/[01lo]/.test(a + b)).toBe(false);
    expect(buildGuideLinkPath(a)).toBe(`/guide/${a}`);
  });

  it('同じ合言葉のときだけ通す（未発行・形のおかしい値は通さない）', () => {
    const token = generateGuideLinkToken();
    expect(matchesGuideLinkToken(token, token)).toBe(true);
    expect(matchesGuideLinkToken(generateGuideLinkToken(), token)).toBe(false);
    expect(matchesGuideLinkToken(token, null)).toBe(false);
    expect(matchesGuideLinkToken('', '')).toBe(false);
    expect(matchesGuideLinkToken(token.slice(0, 31), token)).toBe(false);
    expect(matchesGuideLinkToken(`${token}/..`, token)).toBe(false);
    expect(matchesGuideLinkToken(undefined, token)).toBe(false);
  });

  it('発行 → 出し直すと前の合言葉は使えない → 止めるとだれも開けない', async () => {
    const { reissueGuideLink, disableGuideLink, verifyGuideLinkToken, getGuideLinkState } = await import('@/lib/feature-guide-link');
    expect((await getGuideLinkState()).token).toBeNull();
    const first = (await reissueGuideLink()).token!;
    expect(await verifyGuideLinkToken(first)).toBe(true);
    const second = (await reissueGuideLink()).token!;
    expect(second).not.toBe(first);
    expect(await verifyGuideLinkToken(first)).toBe(false);
    expect(await verifyGuideLinkToken(second)).toBe(true);
    expect((await disableGuideLink()).token).toBeNull();
    expect(await verifyGuideLinkToken(second)).toBe(false);
    expect(await verifyGuideLinkToken('')).toBe(false);
    expect((await getGuideLinkState()).token).toBeNull();
  });

  it('リンクの API は、マスター管理者だけが呼べる', async () => {
    const route = await import('@/app/api/master-admin/feature-guide-link/route');
    for (const call of [() => route.GET(req('/api/master-admin/feature-guide-link')), () => route.POST(req('/api/master-admin/feature-guide-link', 'POST')), () => route.DELETE(req('/api/master-admin/feature-guide-link', 'DELETE'))]) {
      state.who = 'none';
      expect((await call()).status).toBe(401);
      state.who = 'store';
      expect((await call()).status).toBe(403);
      state.who = 'system';
      expect((await call()).status).toBe(403);
    }
    expect(state.token).toBeNull();

    state.who = 'master';
    expect(await (await route.GET(req('/api/master-admin/feature-guide-link'))).json()).toEqual({ issued: false, path: null, updated_at: null });
    const issued = await (await route.POST(req('/api/master-admin/feature-guide-link', 'POST'))).json();
    expect(issued.issued).toBe(true);
    expect(issued.path).toBe(`/guide/${state.token}`);
    const stopped = await (await route.DELETE(req('/api/master-admin/feature-guide-link', 'DELETE'))).json();
    expect(stopped).toEqual({ issued: false, path: null, updated_at: null });
  });
});

describe('店舗管理者向けの内容の API', () => {
  it('未ログインは 401、別の店舗は 403。返すのは店舗管理者に見せる内容だけ', async () => {
    const route = await import('@/app/api/stores/[storeId]/feature-guide/route');
    const call = () => route.GET(req('/api/stores/abc123/feature-guide'), { params: Promise.resolve({ storeId: 'abc123' }) });
    expect((await call()).status).toBe(401);
    state.who = 'store';
    state.storeAccess = false;
    expect((await call()).status).toBe(403);
    state.storeAccess = true;
    const res = await call();
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.data.audience).toBe('store');
    expect(json.data.requests).toBeNull();
    expect(JSON.stringify(json)).toBe(JSON.stringify({ data: buildGuideViewData('store') }));
  });
});
