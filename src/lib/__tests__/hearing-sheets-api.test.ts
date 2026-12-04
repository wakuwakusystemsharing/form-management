/**
 * ヒアリングシートの API: 運営だけが使える・ほかのテナントのシートは見えない・構築する人のメモは internal=1 のときだけ
 */
import fs from 'fs';
import os from 'os';
import path from 'path';
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({ env: 'local' as 'local' | 'staging', who: 'none' as 'none' | 'store' | 'system_a' | 'system_b' | 'master' }));

vi.mock('@/lib/env', async (orig) => ({ ...(await orig<typeof import('@/lib/env')>()), getAppEnvironment: () => state.env }));
vi.mock('@/lib/auth-helper', async (orig) => ({
  ...(await orig<typeof import('@/lib/auth-helper')>()),
  getCurrentUserRole: vi.fn(async () => {
    if (state.who === 'none') return null;
    if (state.who === 'master') return { role: 'master', userId: 'u-m', email: 'm@example.com' };
    if (state.who === 'store') return { role: 'store', userId: 'u-s', email: 's@example.com' };
    return { role: 'system', userId: `u-${state.who}`, email: `${state.who}@example.com`, orgSlug: state.who === 'system_a' ? 'orga' : 'orgb' };
  }),
}));
// 保存先は local の JSON をそのまま使う（認可だけ staging の動きにする）
vi.mock('@/lib/hearing-repository', async (orig) => {
  const mod = await orig<typeof import('@/lib/hearing-repository')>();
  return mod;
});

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'hearing-'));
const cwd = vi.spyOn(process, 'cwd').mockReturnValue(tmp);
afterAll(() => {
  cwd.mockRestore();
  fs.rmSync(tmp, { recursive: true, force: true });
});

import { GET as LIST, POST as CREATE } from '@/app/api/hearing-sheets/route';
import { DELETE, GET as ONE, PUT } from '@/app/api/hearing-sheets/[id]/route';
import { POST as IMPORT } from '@/app/api/hearing-sheets/[id]/import/route';
import { authorizeHearing } from '@/lib/hearing-access';
import { defaultReservationHearing } from '@/lib/hearing-sheet';

const req = (url: string, method = 'GET', body?: unknown) =>
  new Request(`http://localhost${url}`, { method, ...(body ? { body: JSON.stringify(body), headers: { 'Content-Type': 'application/json' } } : {}) });
const p = (id: string) => ({ params: Promise.resolve({ id }) });

function sheetBody(extra: Record<string, unknown> = {}) {
  const data = defaultReservationHearing();
  data.form_name = 'カット予約';
  data.categories[0].menus[0].name = 'カット';
  return { tenant: 'orga', status: 'ready', store_name: 'サンプル店', meeting_date: '2026-12-04', staff_name: '山田', data, pending: [], ...extra };
}

beforeEach(() => {
  state.env = 'local';
  state.who = 'none';
  fs.rmSync(path.join(tmp, 'data'), { recursive: true, force: true });
});

describe('認可（staging / production）', () => {
  it('未ログイン = 401 / 店舗管理者 = 403 / 運営 = 通る', async () => {
    state.env = 'staging';
    const status = async () => {
      const a = await authorizeHearing(req('/api/hearing-sheets'));
      return a.ok ? 200 : a.response.status;
    };
    expect(await status()).toBe(401);
    state.who = 'store';
    expect(await status()).toBe(403);
    state.who = 'system_a';
    expect(await authorizeHearing(req('/x'))).toMatchObject({ ok: true, orgSlug: 'orga' });
    state.who = 'master';
    expect(await authorizeHearing(req('/x'))).toMatchObject({ ok: true, orgSlug: null });
  });
});

describe('作成・一覧・更新・取り込み（local）', () => {
  it('保存すると未反映の一覧に入る。内容が足りないと保存できない', async () => {
    const bad = await CREATE(req('/api/hearing-sheets', 'POST', sheetBody({ store_name: '' })));
    expect(bad.status).toBe(400);
    expect((await bad.json()).error).toBe('店舗名を入れてください');

    const res = await CREATE(req('/api/hearing-sheets', 'POST', sheetBody()));
    expect(res.status).toBe(201);
    const { sheet } = await res.json();
    expect(sheet.title).toBe('カット予約');
    expect(sheet).not.toHaveProperty('internal_note');

    const list = await (await LIST(req('/api/hearing-sheets?status=ready'))).json();
    expect(list.sheets).toHaveLength(1);
    expect(list.sheets[0]).not.toHaveProperty('data');
    expect(list.sheets[0]).not.toHaveProperty('internal_note');
  });

  it('構築する人のメモは internal=1 のときだけ返す', async () => {
    const { sheet } = await (await CREATE(req('/api/hearing-sheets', 'POST', sheetBody()))).json();
    await PUT(req(`/api/hearing-sheets/${sheet.id}`, 'PUT', { internal_note: '先方は急ぎ' }), p(sheet.id));
    const plain = await (await ONE(req(`/api/hearing-sheets/${sheet.id}`), p(sheet.id))).json();
    expect(JSON.stringify(plain)).not.toContain('先方は急ぎ');
    const internal = await (await ONE(req(`/api/hearing-sheets/${sheet.id}?internal=1`), p(sheet.id))).json();
    expect(internal.sheet.internal_note).toBe('先方は急ぎ');
  });

  it('取り込むと反映済みになり、そのあとは変更できない。「未反映に戻す」で戻る', async () => {
    const { sheet } = await (await CREATE(req('/api/hearing-sheets', 'POST', sheetBody()))).json();
    expect((await IMPORT(req('/x', 'POST', {}), p(sheet.id))).status).toBe(400);
    const done = await (await IMPORT(req('/x', 'POST', { store_id: 'storea', form_id: 'form1' }), p(sheet.id))).json();
    expect(done.sheet).toMatchObject({ status: 'imported', imported_store_id: 'storea', imported_form_id: 'form1' });
    expect((await IMPORT(req('/x', 'POST', { store_id: 'storea', form_id: 'form2' }), p(sheet.id))).status).toBe(409);
    expect((await PUT(req('/x', 'PUT', sheetBody()), p(sheet.id))).status).toBe(409);
    const undone = await (await IMPORT(req('/x', 'POST', { undo: true }), p(sheet.id))).json();
    expect(undone.sheet).toMatchObject({ status: 'ready', imported_form_id: null });
    expect((await DELETE(req('/x', 'DELETE'), p(sheet.id))).status).toBe(200);
    expect((await ONE(req('/x'), p(sheet.id))).status).toBe(404);
  });
});

describe('変更の依頼', () => {
  const change = { target_kind: 'reservation', target_name: 'ご予約', items: [{ area: 'オプション', action: 'add', detail: 'ヘッドスパ 3,300 円を足す' }] };

  it('保存 → 対応済みにする。フォームとしては取り込めない。種類はあとから変えられない', async () => {
    const res = await CREATE(req('/api/hearing-sheets', 'POST', { tenant: 'orga', kind: 'change', status: 'ready', store_name: 'サンプル店', meeting_date: '2026-12-04', change }));
    expect(res.status).toBe(201);
    const { sheet } = await res.json();
    expect(sheet).toMatchObject({ kind: 'change', title: '予約フォームの変更: ご予約' });
    expect(sheet.change.items[0].detail).toBe('ヘッドスパ 3,300 円を足す');

    // 読み直しても内容が残る
    const again = await (await ONE(req('/x'), p(sheet.id))).json();
    expect(again.sheet.change.items[0].area).toBe('オプション');

    // 内容を保存し直すと、新しい内容になる（kind を変えようとしても変わらない）
    const put = await (await PUT(req('/x', 'PUT', { kind: 'reservation', status: 'ready', store_name: 'サンプル店', meeting_date: '2026-12-04', change: { ...change, target_name: 'カウンセリング' } }), p(sheet.id))).json();
    expect(put.sheet).toMatchObject({ kind: 'change', title: '予約フォームの変更: カウンセリング' });

    expect((await IMPORT(req('/x', 'POST', { store_id: 'storea', form_id: 'form1' }), p(sheet.id))).status).toBe(400);
    const done = await (await IMPORT(req('/x', 'POST', { done: true, store_id: 'storea' }), p(sheet.id))).json();
    expect(done.sheet).toMatchObject({ status: 'imported', imported_store_id: 'storea', imported_form_id: null });
    expect((await IMPORT(req('/x', 'POST', { done: true }), p(sheet.id))).status).toBe(409);
    // 未対応に戻すと、もう一度「対応済み」にできる
    const undone = await (await IMPORT(req('/x', 'POST', { undo: true }), p(sheet.id))).json();
    expect(undone.sheet).toMatchObject({ status: 'ready', imported_store_id: null, imported_at: null });
    expect((await IMPORT(req('/x', 'POST', { done: true }), p(sheet.id))).status).toBe(200);
  });

  it('入力中のシートは、取り込めない・対応済みにできない', async () => {
    const a = await (await CREATE(req('/api/hearing-sheets', 'POST', { tenant: 'orga', kind: 'change', status: 'draft', store_name: 'サンプル店', change: {} }))).json();
    expect((await IMPORT(req('/x', 'POST', { done: true }), p(a.sheet.id))).status).toBe(409);
    const b = await (await CREATE(req('/api/hearing-sheets', 'POST', sheetBody({ status: 'draft' })))).json();
    expect((await IMPORT(req('/x', 'POST', { store_id: 'storea', form_id: 'f' }), p(b.sheet.id))).status).toBe(409);
  });
});

describe('アンケートのシート', () => {
  it('保存 → 一覧（内容は返さない）→ 読む → 取り込みで反映済み。種類はあとから変えられない', async () => {
    state.env = 'local';
    const survey = { form_name: 'カウンセリングシート', questions: [{ title: 'お名前', type: 'text', required: true }, { title: 'きっかけ', type: 'radio', options: [{ label: 'Instagram', tag: 'インスタ' }] }] };
    const bad = await CREATE(req('/api/hearing-sheets', 'POST', { kind: 'survey', status: 'ready', tenant: 'demo', store_name: 'アンケート店', meeting_date: '2026-12-04', survey: { form_name: '', questions: [] } }) as never);
    expect(bad.status).toBe(400);
    const created = await CREATE(req('/api/hearing-sheets', 'POST', { kind: 'survey', status: 'ready', tenant: 'demo', store_name: 'アンケート店', meeting_date: '2026-12-04', survey }) as never);
    expect(created.status).toBe(201);
    const { sheet } = await created.json();
    expect(sheet.kind).toBe('survey');
    expect(sheet.title).toBe('カウンセリングシート');

    const list = await (await LIST(req('/api/hearing-sheets?tenant=demo') as never)).json();
    const row = list.sheets.find((s: { id: string }) => s.id === sheet.id);
    expect(row.kind).toBe('survey');
    expect('survey' in row).toBe(false);

    const one = await (await ONE(req(`/api/hearing-sheets/${sheet.id}`) as never, p(sheet.id))).json();
    expect(one.sheet.survey.questions[1].options[0]).toMatchObject({ label: 'Instagram', tag: 'インスタ' });
    expect(one.sheet.change).toBeNull();

    // 種類を変えて保存しても、アンケートのまま
    const put = await PUT(req(`/api/hearing-sheets/${sheet.id}`, 'PUT', { kind: 'reservation', status: 'ready', store_name: 'アンケート店', meeting_date: '2026-12-04', survey: { ...survey, form_name: 'ご来店後アンケート' } }) as never, p(sheet.id));
    expect(put.status).toBe(200);
    expect((await put.json()).sheet).toMatchObject({ kind: 'survey', title: 'ご来店後アンケート' });

    expect((await IMPORT(req(`/api/hearing-sheets/${sheet.id}/import`, 'POST', { done: true }) as never, p(sheet.id))).status).toBe(400);
    const imported = await IMPORT(req(`/api/hearing-sheets/${sheet.id}/import`, 'POST', { store_id: 'st0001', form_id: 'sv1' }) as never, p(sheet.id));
    expect(imported.status).toBe(200);
    expect((await imported.json()).sheet).toMatchObject({ status: 'imported', imported_form_id: 'sv1' });
  });
});

describe('アンケートのシート → アンケートフォーム（取り込みと同じ手順で、既存の API が受け付けるか）', () => {
  it('作る → 読み直す → 内容を入れて保存。質問・タグ・追加で聞く質問・注意書きが入る', async () => {
    state.env = 'local';
    fs.mkdirSync(path.join(tmp, 'data'), { recursive: true });
    // 保存先のパスを読み込みのときに決めるので、作業フォルダを差し替えたあとで読み込む
    const surveys = await import('@/app/api/stores/[storeId]/surveys/route');
    const survey = await import('@/app/api/surveys/[id]/route');
    const { buildSurveyConfigFromHearing, normalizeSurveyHearing } = await import('@/lib/hearing-survey');
    let n = 0;
    const idFor = (prefix: string) => `${prefix}_${++n}`;
    const d = normalizeSurveyHearing({
      form_name: 'カウンセリングシート', notice: 'ご来店の前に', second_message: '回答完了',
      questions: [{ title: 'お名前', type: 'text', customer_field: 'name' }, { title: 'きっかけ', type: 'radio', allow_other: true, options: [{ label: 'Instagram', tag: 'インスタ' }, { label: '紹介', follow_up: 'ご紹介者' }] }],
    });
    const first = buildSurveyConfigFromHearing(d, { basic_info: { title: '', liff_id: '', theme_color: '' }, questions: [], ui_settings: { submit_button_text: '', theme_color: '' } }, idFor);
    const sp = { params: Promise.resolve({ storeId: 'st_hs' }) };
    const created = await surveys.POST(req('/api/stores/st_hs/surveys', 'POST', { form_name: d.form_name, liff_id: '', template_config: { questions: first.questions } }) as never, sp);
    expect(created.status).toBeLessThan(300);
    const { id } = await created.json();
    const form = await (await survey.GET(req(`/api/surveys/${id}`) as never, p(id))).json();
    // 既定の質問（12 問）ではなく、シートの質問になっている
    expect(form.config.questions.map((x: { title: string }) => x.title)).toEqual(['お名前', 'きっかけ']);
    const config = { ...buildSurveyConfigFromHearing(d, form.config, idFor), questions: form.config.questions };
    const saved = await survey.PUT(req(`/api/surveys/${id}`, 'PUT', { ...form, config }) as never, p(id));
    expect(saved.status).toBe(200);
    const after = await (await survey.GET(req(`/api/surveys/${id}`) as never, p(id))).json();
    expect(after.config.basic_info).toMatchObject({ title: 'カウンセリングシート', notice: 'ご来店の前に', second_message: { enabled: true, text: '回答完了' }, liff_id: '' });
    expect(after.config.questions[0].customer_field).toEqual({ target: 'name' });
    expect(after.config.questions[1].options[0].tags).toEqual(['インスタ']);
    expect(after.config.questions[1].options[1].follow_ups[0].title).toBe('ご紹介者');
    expect(after.config.questions[1].allow_other).toBe(true);
  });
});

describe('抽選のシート', () => {
  it('保存 → 一覧（内容は返さない）→ 読む。確率の合計が 100% を超えると渡せない', async () => {
    state.env = 'local';
    const lottery = { form_name: '周年抽選', lottery_type: 'instant', prizes: [{ name: 'A賞', probability: 10, stock: 5 }] };
    const common = { kind: 'lottery', status: 'ready', tenant: 'demo', store_name: '抽選店', meeting_date: '2026-12-04' };
    const over = await CREATE(req('/api/hearing-sheets', 'POST', { ...common, lottery: { ...lottery, prizes: [{ name: 'A', probability: 60 }, { name: 'B', probability: 50 }] } }) as never);
    expect(over.status).toBe(400);
    const created = await CREATE(req('/api/hearing-sheets', 'POST', { ...common, lottery }) as never);
    expect(created.status).toBe(201);
    const { sheet } = await created.json();
    expect(sheet).toMatchObject({ kind: 'lottery', title: '周年抽選' });
    const list = await (await LIST(req('/api/hearing-sheets?tenant=demo') as never)).json();
    const row = list.sheets.find((s: { id: string }) => s.id === sheet.id);
    expect(row.kind).toBe('lottery');
    expect('lottery' in row).toBe(false);
    const one = await (await ONE(req(`/api/hearing-sheets/${sheet.id}`) as never, p(sheet.id))).json();
    expect(one.sheet.lottery.prizes[0]).toMatchObject({ name: 'A賞', probability: 10, stock: 5 });
    expect(one.sheet.survey).toBeNull();
  });

  it('取り込みと同じ手順（作る → 読み直す → 内容を入れて保存）を、既存の API が受け付ける', async () => {
    state.env = 'local';
    fs.mkdirSync(path.join(tmp, 'data'), { recursive: true });
    fs.writeFileSync(path.join(tmp, 'data', 'stores.json'), JSON.stringify([{ id: 'st_lt', name: '抽選店' }]));
    const lotteries = await import('@/app/api/stores/[storeId]/lotteries/route');
    const lotteryRoute = await import('@/app/api/lotteries/[id]/route');
    const { buildLotteryConfigFromHearing, normalizeLotteryHearing } = await import('@/lib/hearing-lottery');
    let n = 0;
    const idFor = (prefix: string) => `${prefix}_${++n}`;
    const d = normalizeLotteryHearing({
      form_name: '周年抽選', lottery_type: 'instant', limit: 'daily', animation: 'omikuji', period_end: '2026-12-31',
      prizes: [{ name: 'A賞', description: '10% OFF', probability: 10, stock: 5, expires_in_days: 14 }, { name: 'B賞', probability: 30 }],
      consolation_enabled: true, consolation_name: '参加賞',
      pre_questions: [{ title: 'きっかけ', type: 'select', options_text: 'Instagram、紹介' }],
    });
    const created = await lotteries.POST(req('/api/stores/st_lt/lotteries', 'POST', { form_name: d.form_name, liff_id: '', lottery_type: d.lottery_type }), { params: Promise.resolve({ storeId: 'st_lt' }) });
    expect(created.status).toBeLessThan(300);
    const { id } = await created.json();
    const form = await (await lotteryRoute.GET(req(`/api/lotteries/${id}`), p(id))).json();
    const saved = await lotteryRoute.PUT(req(`/api/lotteries/${id}`, 'PUT', { ...form, config: buildLotteryConfigFromHearing(d, form.config, idFor) }), p(id));
    expect(saved.status).toBe(200);
    const after = (await saved.json()).config;
    expect(after.basic_info.title).toBe('周年抽選');
    expect(after.prizes.map((x: { name: string; probability: number; stock: number | null }) => [x.name, x.probability, x.stock])).toEqual([['A賞', 10, 5], ['B賞', 30, null]]);
    expect(after.prizes[0].expires_in_days).toBe(14);
    expect(after.consolation_prize.name).toBe('参加賞');
    expect(after.entry_rules).toMatchObject({ limit: 'daily' });
    expect(after.entry_rules.pre_questions[0].options).toHaveLength(2);
    expect(after.presentation.animation).toBe('omikuji');
    expect(after.basic_info.period.end_at).toBe('2026-12-31T23:59:59+09:00');
  });
});

describe('寄せ書きのシート', () => {
  it('どの欄も空で渡せる（題名は「寄せ書き」）。お題は、題を入れたら期間が要る', async () => {
    state.env = 'local';
    const common = { kind: 'wall', status: 'ready', tenant: 'demo', store_name: '寄せ書き店', meeting_date: '2026-12-04' };
    const bad = await CREATE(req('/api/hearing-sheets', 'POST', { ...common, wall: { topic_title: '今年のひとこと' } }) as never);
    expect(bad.status).toBe(400);
    const created = await CREATE(req('/api/hearing-sheets', 'POST', { ...common, wall: { moderation: 'approval', daily_max: 3 } }) as never);
    expect(created.status).toBe(201);
    const { sheet } = await created.json();
    expect(sheet).toMatchObject({ kind: 'wall', title: '寄せ書き' });
    const list = await (await LIST(req('/api/hearing-sheets?tenant=demo') as never)).json();
    expect('wall' in list.sheets.find((s: { id: string }) => s.id === sheet.id)).toBe(false);
    const one = await (await ONE(req(`/api/hearing-sheets/${sheet.id}`) as never, p(sheet.id))).json();
    expect(one.sheet.wall).toMatchObject({ moderation: 'approval', daily_max: 3 });
    expect(one.sheet.lottery).toBeNull();
    const imported = await IMPORT(req(`/api/hearing-sheets/${sheet.id}/import`, 'POST', { store_id: 'st0001', form_id: 'wall' }) as never, p(sheet.id));
    expect((await imported.json()).sheet).toMatchObject({ status: 'imported', imported_store_id: 'st0001' });
  });

  it('反映と同じ手順（いまの設定を読む → 重ねて保存 → お題を作る）を、既存の寄せ書きの処理が受け付ける', async () => {
    state.env = 'local';
    fs.mkdirSync(path.join(tmp, 'data'), { recursive: true });
    fs.writeFileSync(path.join(tmp, 'data', 'stores.json'), JSON.stringify([{ id: 'st_wl', name: '寄せ書き店' }]));
    const wall = await import('@/lib/wall-service');
    const { buildWallSettingsFromHearing, normalizeWallHearing, wallTopicFromHearing } = await import('@/lib/hearing-wall');
    // 先に、店舗が公開と LIFF ID と色を設定している
    const first = await wall.getWallSettings('st_wl');
    if (!first.ok) throw new Error('設定を読めません');
    const before = await wall.saveWallSettings('st_wl', { ...first.settings, enabled: true, liff_id: '1234567890-AbCdEfGh', ng_words: ['前の言葉'], theme: { ...first.settings.theme, note_colors: ['#111111', '#222222', '#333333'], title: '前の見出し' } });
    if (!before.ok) throw new Error('設定を保存できません');
    const d = normalizeWallHearing({ subtitle: 'ひとことお願いします', preset: 'chalkboard', moderation: 'approval', daily_max: 3, access_mode: 'friend_to_post', ng_words_text: '他店、前の言葉', empathy_enabled: true, topic_title: '今年のひとこと', topic_starts_on: '2026-12-10', topic_ends_on: '2026-12-31' });
    const saved = await wall.saveWallSettings('st_wl', buildWallSettingsFromHearing(d, before.settings));
    if (!saved.ok) throw new Error(`保存できません: ${saved.error}`);
    expect(saved.settings).toMatchObject({ enabled: true, liff_id: '1234567890-AbCdEfGh', moderation: 'approval', daily_max: 3, access_mode: 'friend_to_post', empathy_enabled: true, ng_words: ['前の言葉', '他店'] });
    expect(saved.settings.theme).toMatchObject({ title: '前の見出し', subtitle: 'ひとことお願いします', preset: 'chalkboard', note_colors: ['#111111', '#222222', '#333333'] });
    const topic = await wall.saveWallTopicAdmin('st_wl', null, wallTopicFromHearing(d));
    expect(topic.ok).toBe(true);
    const topics = await wall.listWallTopicsAdmin('st_wl');
    expect(topics.ok && topics.topics.map((t) => t.title)).toEqual(['今年のひとこと']);
  });
});

describe('リッチメニューのシート', () => {
  it('保存 → 一覧（内容は返さない）→ 読む。形のおかしい URL は渡せない', async () => {
    state.env = 'local';
    const common = { kind: 'richmenu', status: 'ready', tenant: 'demo', store_name: 'メニュー店', meeting_date: '2026-12-04' };
    const bad = await CREATE(req('/api/hearing-sheets', 'POST', { ...common, richmenu: { name: '通常', layout_id: 'c1', buttons: [{ action: 'uri', value: 'example.com' }] } }) as never);
    expect(bad.status).toBe(400);
    const created = await CREATE(req('/api/hearing-sheets', 'POST', { ...common, richmenu: { name: '通常', size: 'small', layout_id: 'c3', buttons: [{ label: '予約', action: 'form', value: 'カット' }] } }) as never);
    expect(created.status).toBe(201);
    const { sheet } = await created.json();
    expect(sheet).toMatchObject({ kind: 'richmenu', title: '通常' });
    const list = await (await LIST(req('/api/hearing-sheets?tenant=demo') as never)).json();
    expect('richmenu' in list.sheets.find((s: { id: string }) => s.id === sheet.id)).toBe(false);
    const one = await (await ONE(req(`/api/hearing-sheets/${sheet.id}`) as never, p(sheet.id))).json();
    expect(one.sheet.richmenu.buttons).toHaveLength(3);
    expect(one.sheet.wall).toBeNull();
  });

  it('取り込みと同じ手順（下書きを作る）を、既存のリッチメニューの API が受け付ける。公式 LINE には出ない', async () => {
    state.env = 'local';
    fs.mkdirSync(path.join(tmp, 'data'), { recursive: true });
    const menus = await import('@/app/api/stores/[storeId]/rich-menus/route');
    const { buildRichMenuInputFromHearing, normalizeRichMenuHearing } = await import('@/lib/hearing-richmenu');
    const d = normalizeRichMenuHearing({
      name: '通常メニュー', size: 'large', layout_id: 'l1-2', chat_bar_text: 'ご予約はこちら',
      buttons: [{ label: '予約する', action: 'form', value: 'カット' }, { label: '電話', action: 'tel', value: '03-1234-5678' }, { label: '予約の確認', action: 'keyword', value: '予約確認' }],
    });
    const created = await menus.POST(req('/api/stores/st_rm/rich-menus', 'POST', buildRichMenuInputFromHearing(d, { 0: 'form_x' })), { params: Promise.resolve({ storeId: 'st_rm' }) });
    expect(created.status).toBe(201);
    const menu = await created.json();
    expect(menu).toMatchObject({ name: '通常メニュー', size: 'large', status: 'draft', is_default: false, image_url: '', chat_bar_text: 'ご予約はこちら' });
    expect(menu.areas.map((a: { action: unknown }) => a.action)).toEqual([{ type: 'form', form_id: 'form_x' }, { type: 'uri', uri: 'tel:03-1234-5678' }, { type: 'message', text: '予約確認' }]);
    expect(menu.areas[0]).toMatchObject({ x: 0, y: 0, w: 1, h: 0.5 });
  });
});

describe('テナントの分離', () => {
  it('システム管理者は、ほかのテナントのシートを見られない・変えられない', async () => {
    const { sheet } = await (await CREATE(req('/api/hearing-sheets', 'POST', sheetBody()))).json(); // orga のシート
    // 認可だけ staging の動きにし、保存先は同じ JSON を読む
    const repo = await import('@/lib/hearing-repository');
    const all = await repo.listHearingSheets({ orgSlug: null });
    expect(all).toHaveLength(1);
    expect(await repo.listHearingSheets({ orgSlug: 'orgb' })).toHaveLength(0);
    const { canAccessHearingSheet, resolveHearingOrgSlug } = await import('@/lib/hearing-access');
    expect(canAccessHearingSheet({ orgSlug: 'orgb' }, all[0])).toBe(false);
    expect(canAccessHearingSheet({ orgSlug: 'orga' }, all[0])).toBe(true);
    expect(canAccessHearingSheet({ orgSlug: null }, all[0])).toBe(true);
    // システム管理者は、tenant を指定しても自分のテナントになる
    expect(resolveHearingOrgSlug({ orgSlug: 'orgb' }, 'orga')).toBe('orgb');
    expect(resolveHearingOrgSlug({ orgSlug: null }, 'orga')).toBe('orga');
    expect(resolveHearingOrgSlug({ orgSlug: null }, '../x')).toBeNull();
    expect(sheet.org_slug).toBe('orga');
  });
});
