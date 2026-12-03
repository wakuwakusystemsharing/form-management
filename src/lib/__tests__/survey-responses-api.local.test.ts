/**
 * アンケートの回答一覧の API（local = JSON）: 回答した人の顧客を付ける・名前でも探せる
 */
import fs from 'fs';
import os from 'os';
import path from 'path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

let tmpDir = '';
let originalCwd = '';
let route: typeof import('@/app/api/stores/[storeId]/surveys/responses/route');

const STORE = 'st0001';
const dataFile = (name: string) => path.join(tmpDir, 'data', name);
const get = async (qs = '') => {
  const res = await route.GET(new Request(`http://localhost/api/stores/${STORE}/surveys/responses${qs}`), { params: Promise.resolve({ storeId: STORE }) });
  return { status: res.status, body: (await res.json()) as Array<Record<string, unknown>> };
};

beforeAll(async () => {
  originalCwd = process.cwd();
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'survey-responses-'));
  process.chdir(tmpDir);
  process.env.NEXT_PUBLIC_APP_ENV = 'local';
  fs.mkdirSync(path.join(tmpDir, 'data'), { recursive: true });
  fs.writeFileSync(dataFile(`surveys_${STORE}.json`), JSON.stringify([{ id: 'A', store_id: STORE, config: { basic_info: { title: '来店後アンケート' }, questions: [] } }]));
  fs.writeFileSync(
    dataFile('survey_responses.json'),
    JSON.stringify([
      { id: 'r1', store_id: STORE, survey_form_id: 'A', line_user_id: 'U1', line_display_name: 'はな', submitted_at: '2026-12-01T01:00:00Z', responses: { ご意見: 'カラーがよかった' } },
      { id: 'r2', store_id: STORE, survey_form_id: 'A', line_user_id: 'U2', submitted_at: '2026-12-02T01:00:00Z', responses: { ご意見: 'また来ます' } },
      { id: 'r3', store_id: STORE, survey_form_id: 'A', line_user_id: null, submitted_at: '2026-12-03T01:00:00Z', responses: { ご意見: '特になし' } },
      { id: 'r4', store_id: 'st0002', survey_form_id: 'Z', line_user_id: 'U1', submitted_at: '2026-12-03T01:00:00Z', responses: { ご意見: '別の店' } },
    ])
  );
  fs.writeFileSync(
    dataFile('customers.json'),
    JSON.stringify([
      { id: 'c1', store_id: STORE, line_user_id: 'U1', name: '山田 花子' },
      { id: 'c2', store_id: STORE, line_user_id: 'U2', name: '友だち', line_friend_only: true },
      { id: 'c9', store_id: 'st0002', line_user_id: 'U1', name: '別の店の人' },
    ])
  );
  route = await import('@/app/api/stores/[storeId]/surveys/responses/route');
}, 120000);

afterAll(() => {
  process.chdir(originalCwd);
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

describe('GET /api/stores/{storeId}/surveys/responses', () => {
  it('その店舗の回答を新しい順に返し、回答した人の顧客（同じ店舗）を付ける', async () => {
    const { status, body } = await get();
    expect(status).toBe(200);
    expect(body.map((r) => r.id)).toEqual(['r3', 'r2', 'r1']);
    const r1 = body.find((r) => r.id === 'r1');
    expect(r1).toMatchObject({ customer_id: 'c1', customer_name: '山田 花子' });
  });

  it('友だちだけの顧客・LINE の外からの回答には、顧客を付けない', async () => {
    const { body } = await get();
    expect(body.find((r) => r.id === 'r2')).toMatchObject({ customer_id: null, customer_name: null });
    expect(body.find((r) => r.id === 'r3')).toMatchObject({ customer_id: null, customer_name: null });
  });

  it('検索: 回答の内容・顧客の名前・LINE の表示名で探せる', async () => {
    expect((await get('?search=' + encodeURIComponent('カラー'))).body.map((r) => r.id)).toEqual(['r1']);
    expect((await get('?search=' + encodeURIComponent('山田'))).body.map((r) => r.id)).toEqual(['r1']);
    expect((await get('?search=' + encodeURIComponent('はな'))).body.map((r) => r.id)).toEqual(['r1']);
    expect((await get('?search=' + encodeURIComponent('別の店'))).body).toEqual([]);
  });

  it('line_user_id で絞り込める（顧客詳細のアンケートのタブ）', async () => {
    expect((await get('?line_user_id=U2')).body.map((r) => r.id)).toEqual(['r2']);
  });
});
