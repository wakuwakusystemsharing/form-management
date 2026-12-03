import { NextResponse } from 'next/server';
import { getAppEnvironment } from '@/lib/env';
import { createAdminClient } from '@/lib/supabase';
import { getCurrentUser } from '@/lib/auth-helper';
import fs from 'fs';
import path from 'path';
import { authorizeStoreAccess } from '@/lib/store-access';
import { attachSurveyRespondents, matchesSurveyResponseSearch } from '@/lib/survey-response-list';

const DATA_DIR = path.join(process.cwd(), 'data');
const SURVEY_RESPONSES_FILE = path.join(DATA_DIR, 'survey_responses.json');
const CUSTOMERS_FILE = path.join(DATA_DIR, 'customers.json');

type RespondentCustomer = { id: string; name?: string | null; line_user_id?: string | null; line_friend_only?: boolean | null };

/**
 * 回答した人（LINE のユーザー ID）に当たる、その店舗の顧客を読む。
 * 読めなかったときは空（回答の一覧は返す。顧客の名前と「顧客を開く」が出ないだけ）
 */
async function loadRespondentCustomers(adminClient: any, storeId: string, lineUserIds: string[]): Promise<RespondentCustomer[]> {
  const ids = [...new Set(lineUserIds.filter((v) => typeof v === 'string' && v))];
  const found: RespondentCustomer[] = [];
  try {
    // ID が多いと 1 回の問い合わせに入りきらないので、200 件ずつ
    for (let i = 0; i < ids.length; i += 200) {
      const chunk = ids.slice(i, i + 200);
      let res = await adminClient.from('customers').select('id, name, line_user_id, line_friend_only').eq('store_id', storeId).in('line_user_id', chunk);
      if (res.error) {
        // line_friend_only の列がまだ無い環境では、列なしで取り直す
        res = await adminClient.from('customers').select('id, name, line_user_id').eq('store_id', storeId).in('line_user_id', chunk);
      }
      if (res.error) throw res.error;
      found.push(...((res.data ?? []) as RespondentCustomer[]));
    }
  } catch (error) {
    console.error('[API] Survey respondents fetch error:', error);
    return [];
  }
  return found;
}

// GET /api/stores/[storeId]/surveys/responses - 店舗のアンケート回答一覧取得
//   ?survey_form_id=... でフォーム別に絞り込み
//   ?search=... で 回答の内容・回答した人の名前（顧客の名前 / LINE の表示名）の部分一致
//   各行に customer_id / customer_name（LINE のユーザー ID が同じ顧客。友だちだけの顧客は除く）を付ける
//   ?line_user_id=... で回答者（LINE ユーザー ID）を絞り込み（顧客詳細のアンケートタブ）
export async function GET(
  request: Request,
  { params }: { params: Promise<{ storeId: string }> }
) {
  try {
    const { storeId } = await params;
    // アンケートの回答（お客様の回答内容を含む）は、その店舗にアクセスできる人だけ（local は認証スキップ）
    const auth = await authorizeStoreAccess(request, storeId);
    if (auth.response) return auth.response;
    const env = getAppEnvironment();
    const url = new URL(request.url);
    const surveyFormId = url.searchParams.get('survey_form_id');
    const search = url.searchParams.get('search')?.trim() || null;
    const lineUserId = url.searchParams.get('line_user_id')?.trim() || null;

    // ローカル環境: JSON ファイルから取得
    if (env === 'local') {
      if (!fs.existsSync(SURVEY_RESPONSES_FILE)) {
        return NextResponse.json([]);
      }
      const data = JSON.parse(fs.readFileSync(SURVEY_RESPONSES_FILE, 'utf-8'));
      let responses = data.filter((r: any) => r.store_id === storeId);
      if (surveyFormId) {
        responses = responses.filter((r: any) => r.survey_form_id === surveyFormId);
      }
      if (lineUserId) {
        responses = responses.filter((r: any) => r.line_user_id === lineUserId);
      }
      // フォーム名を付ける（Supabase の survey_forms 結合と同じ形）
      const formsFile = path.join(DATA_DIR, `surveys_${storeId}.json`);
      const formNames = new Map<string, { id: string; name: string; config: unknown }>();
      if (fs.existsSync(formsFile)) {
        try {
          for (const f of JSON.parse(fs.readFileSync(formsFile, 'utf-8')) as any[]) {
            formNames.set(f.id, { id: f.id, name: f.config?.basic_info?.title || f.name || '', config: { basic_info: { title: f.config?.basic_info?.title || '' } } });
          }
        } catch { /* 読めなければ名前なし */ }
      }
      responses = responses.map((r: any) => ({ ...r, survey_forms: formNames.get(r.survey_form_id) ?? null }));
      // 回答した人の顧客（同じ店舗で、LINE のユーザー ID が同じ）
      let localCustomers: RespondentCustomer[] = [];
      if (fs.existsSync(CUSTOMERS_FILE)) {
        try {
          localCustomers = (JSON.parse(fs.readFileSync(CUSTOMERS_FILE, 'utf-8')) as any[]).filter((c) => c.store_id === storeId);
        } catch { /* 読めなければ顧客なし */ }
      }
      responses = attachSurveyRespondents(responses, localCustomers);
      if (search) {
        responses = responses.filter((r: any) => matchesSurveyResponseSearch(r, search));
      }
      responses.sort((a: any, b: any) =>
        new Date(b.submitted_at).getTime() - new Date(a.submitted_at).getTime()
      );
      return NextResponse.json(responses);
    }

    // staging/production: 認証チェック
    const user = await getCurrentUser(request);
    if (!user) {
      return NextResponse.json(
        { error: '認証が必要です' },
        { status: 401 }
      );
    }

    // Admin Client でクエリ（RLSバイパス）
    const adminClient = createAdminClient();
    if (!adminClient) {
      return NextResponse.json(
        { error: 'Supabase 接続エラー' },
        { status: 500 }
      );
    }

    // アンケート回答を取得
    let query = (adminClient as any)
      .from('surveys')
      .select(`
        *,
        survey_forms:survey_form_id (
          id,
          name,
          config
        )
      `)
      .eq('store_id', storeId)
      .order('submitted_at', { ascending: false });

    // survey_form_idが指定されている場合はフィルタ
    if (surveyFormId) {
      query = query.eq('survey_form_id', surveyFormId);
    }
    if (lineUserId) {
      query = query.eq('line_user_id', lineUserId);
    }

    const { data: surveys, error } = await query;

    if (error) {
      console.error('[API] Surveys fetch error:', error);
      return NextResponse.json(
        { error: 'アンケート回答の取得に失敗しました' },
        { status: 500 }
      );
    }

    // 検索: PostgREST で JSONB の text キャスト ILIKE を素直に扱えないため、
    // store_id / survey_form_id で絞り込んだ後に JS で部分一致フィルタを行う。
    // 回答 1 件あたりのサイズは小さく件数も店舗単位で限定的なので許容範囲。
    const rows: any[] = surveys || [];
    const customers = await loadRespondentCustomers(adminClient, storeId, rows.map((r) => r.line_user_id));
    let filtered: any[] = attachSurveyRespondents(rows, customers);
    if (search) {
      filtered = filtered.filter((r: any) => matchesSurveyResponseSearch(r, search));
    }

    return NextResponse.json(filtered);
  } catch (error) {
    console.error('Surveys fetch error:', error);
    return NextResponse.json(
      { error: 'Internal server error' },
      { status: 500 }
    );
  }
}
