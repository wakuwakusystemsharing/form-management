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
