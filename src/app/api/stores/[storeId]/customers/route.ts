import { NextResponse } from 'next/server';
import { customerSortOrders, resolveCustomerSort, sortCustomers } from '@/lib/customer-sort';
import fs from 'fs';
import path from 'path';
import { getAppEnvironment } from '@/lib/env';
import { isContactMethod, normalizeTags } from '@/lib/customer-chart';
import { createAdminClient, createAuthenticatedClient, checkStoreAccess } from '@/lib/supabase';
import { getCurrentUser } from '@/lib/auth-helper';
import { Customer, CustomerInsert } from '@/types/form';
import { createCustomer, determineCustomerSegment } from '@/lib/customer-utils';

// ローカル環境用のデータファイル
const DATA_DIR = path.join(process.cwd(), 'data');
const CUSTOMERS_FILE = path.join(DATA_DIR, 'customers.json');

/**
 * 顧客 API 共通の認可チェック。
 * - local 環境: 認証スキップ
 * - それ以外: getCurrentUser → checkStoreAccess
 *
 * 失敗時はそのまま返せる NextResponse を返し、成功時は null。
 */
async function authorizeStoreAccess(
  request: Request,
  storeId: string
): Promise<NextResponse | null> {
  const env = getAppEnvironment();
  if (env === 'local') return null;

  const user = await getCurrentUser(request);
  if (!user) {
    return NextResponse.json({ error: '認証が必要です' }, { status: 401 });
  }

  const token =
    request.headers.get('cookie')
      ?.split(';')
      .find((c) => c.trim().startsWith('sb-access-token='))
      ?.trim()
      .substring('sb-access-token='.length) ||
    request.headers.get('authorization')?.replace('Bearer ', '');
  if (!token) {
    return NextResponse.json({ error: '認証が必要です' }, { status: 401 });
  }

  const authClient = createAuthenticatedClient(token);
  if (!authClient) {
    return NextResponse.json({ error: '認証に失敗しました' }, { status: 401 });
  }

  const hasAccess = await checkStoreAccess(user.id, storeId, user.email, authClient);
  if (!hasAccess) {
    return NextResponse.json({ error: 'この店舗へのアクセス権限がありません' }, { status: 403 });
  }

  return null;
}

// PostgREST の or() フィルタ構文で意味を持つ文字をエスケープ。
// 検索クエリにユーザーが「,」「(」「)」「.」を含む場合、フィルタ文字列が壊れて 500 になるため。
function escapeForOrFilter(value: string): string {
  return value.replace(/[(),\\]/g, ' ').trim();
}

/** 列が無い（マイグレーション未適用）ことによるエラーか */
function isMissingColumnError(error: { code?: string; message?: string } | null): boolean {
  if (!error) return false;
  return error.code === '42703' || error.code === 'PGRST204' || /line_friend_only/.test(error.message || '');
}

/**
 * GET /api/stores/[storeId]/customers
 * 自店舗の顧客一覧を取得
 *
 * クエリパラメータ:
 * - search: 検索クエリ（名前、電話番号、メール、タグ完全一致）
 * - tag: タグで絞り込み（完全一致）
 * - customer_type: 顧客タイプでフィルタ (new, regular, vip, inactive)
 * - segment: セグメントでフィルタ (new, repeat, vip, dormant)
 * - sort: 並び替え（last_visit_desc = 既定 / last_visit_asc / created_desc / created_asc / visits_desc / spent_desc / name_asc）
 * - limit: 取得件数（デフォルト: 50）
 * - offset: オフセット（デフォルト: 0）
 */
export async function GET(
  request: Request,
  { params }: { params: Promise<{ storeId: string }> }
) {
  try {
    const { storeId } = await params;

    const authError = await authorizeStoreAccess(request, storeId);
    if (authError) return authError;

    const { searchParams } = new URL(request.url);
    const search = searchParams.get('search');
    const tag = searchParams.get('tag')?.trim() || null;
    const customerType = searchParams.get('customer_type');
    const segment = searchParams.get('segment');
    const sort = resolveCustomerSort(searchParams.get('sort'));
    const limit = parseInt(searchParams.get('limit') || '50');
    const offset = parseInt(searchParams.get('offset') || '0');
    // 予約なしの LINE 友だち（自動登録）は既定で一覧に出さない。include_friends=1 で含める
    const includeFriends = searchParams.get('include_friends') === '1';

    const env = getAppEnvironment();

    // ローカル環境: JSON から読み込み
    if (env === 'local') {
      if (!fs.existsSync(CUSTOMERS_FILE)) {
        return NextResponse.json({ customers: [], total: 0 });
      }

      const data = fs.readFileSync(CUSTOMERS_FILE, 'utf-8');
      let customers: Customer[] = JSON.parse(data);

      // 店舗IDでフィルタ
      customers = customers.filter((c) => c.store_id === storeId);
      const friendOnlyCount = customers.filter((c) => c.line_friend_only === true).length;
      if (!includeFriends) customers = customers.filter((c) => c.line_friend_only !== true);

      // 検索クエリでフィルタ
      if (search) {
        const query = search.toLowerCase();
        customers = customers.filter(
          (c) =>
            c.name.toLowerCase().includes(query) ||
            c.phone?.toLowerCase().includes(query) ||
            c.email?.toLowerCase().includes(query) ||
            (Array.isArray(c.tags) && c.tags.some((t) => t.toLowerCase() === query))
        );
      }

      // タグで絞り込み（完全一致）
      if (tag) {
        customers = customers.filter((c) => Array.isArray(c.tags) && c.tags.includes(tag));
      }

      // 顧客タイプでフィルタ
      if (customerType) {
        customers = customers.filter((c) => c.customer_type === customerType);
      }

      // セグメントでフィルタ
      if (segment) {
        customers = customers.filter((c) => determineCustomerSegment(c) === segment);
      }

      // 並び替え（既定は最終来店が新しい順）
      customers = sortCustomers(customers, sort);

      const total = customers.length;
      const paginatedCustomers = customers.slice(offset, offset + limit);

      return NextResponse.json({
        customers: paginatedCustomers,
        total,
        friend_only_count: friendOnlyCount,
      });
    }

    // Staging/Production: Supabase から取得
    const adminClient = createAdminClient();
    if (!adminClient) {
      return NextResponse.json(
        { error: 'Supabase 接続エラー' },
        { status: 500 }
      );
    }

    // クエリビルド（excludeFriends = 予約なしの LINE 友だちを除く）
    const buildQuery = (excludeFriends: boolean) => {
    let query = (adminClient as any)
      .from('customers')
      .select('*', { count: 'exact' })
      .eq('store_id', storeId);
    if (excludeFriends) query = query.eq('line_friend_only', false);

    // 検索クエリ（フィルタ構文文字を除去してから埋め込む）
    if (search) {
      const safe = escapeForOrFilter(search);
      if (safe) {
        // タグは配列のため部分一致できない。完全一致（cs = contains）だけ検索対象にする
        const tagSafe = safe.replace(/["{}]/g, '').trim();
        const tagClause = tagSafe ? `,tags.cs.{"${tagSafe}"}` : '';
        query = query.or(
          `name.ilike.%${safe}%,phone.ilike.%${safe}%,email.ilike.%${safe}%${tagClause}`
        );
      }
    }

    // タグで絞り込み（完全一致）
    if (tag) {
      query = query.contains('tags', [tag]);
    }

    // 顧客タイプフィルタ
    if (customerType) {
      query = query.eq('customer_type', customerType);
    }

    // 並び替え（値の無い人は後ろ）+ ページネーション
    for (const o of customerSortOrders(sort)) {
      query = query.order(o.column, { ascending: o.ascending, nullsFirst: false });
    }
    return query.range(offset, offset + limit - 1);
    };

    let { data: customers, error, count } = await buildQuery(!includeFriends);
    // line_friend_only 列が未適用の環境（マイグレーション前）では、絞り込みなしで取り直す
    if (error && !includeFriends && isMissingColumnError(error)) {
      ({ data: customers, error, count } = await buildQuery(false));
    }

    if (error) {
      console.error('[API] Customers fetch error:', error);
      return NextResponse.json(
        { error: '顧客データの取得に失敗しました' },
        { status: 500 }
      );
    }

    // セグメントフィルタ（Supabaseでは計算が必要なのでフロントエンド側で実施）
    let filteredCustomers = customers || [];
    if (segment) {
      filteredCustomers = filteredCustomers.filter(
        (c: Customer) => determineCustomerSegment(c) === segment
      );
    }

    // 予約なしの LINE 友だちの人数（一覧の「LINE 友だちのみも表示」の件数表示用。取得できなければ 0）
    let friendOnlyCount = 0;
    try {
      const fr = await (adminClient as any).from('customers').select('id', { count: 'exact', head: true }).eq('store_id', storeId).eq('line_friend_only', true);
      if (!fr.error) friendOnlyCount = fr.count ?? 0;
    } catch {
      /* 件数は補助 */
    }

    return NextResponse.json({
      customers: filteredCustomers,
      total: count || 0,
      friend_only_count: friendOnlyCount,
    });
  } catch (error) {
    console.error('Customers fetch error:', error);
    return NextResponse.json(
      { error: 'Internal server error' },
      { status: 500 }
    );
  }
}

// 電話番号の正規化（重複検出用）。ハイフン・スペースを除去。
function normalizePhone(phone: string | null | undefined): string | null {
  if (!phone) return null;
  const stripped = phone.replace(/[\s\-－ー]/g, '');
  return stripped || null;
}

/**
 * POST /api/stores/[storeId]/customers
 * 新規顧客を手動作成
 */
export async function POST(
  request: Request,
  { params }: { params: Promise<{ storeId: string }> }
) {
  try {
    const { storeId } = await params;

    const authError = await authorizeStoreAccess(request, storeId);
    if (authError) return authError;

    const body = await request.json();

    // バリデーション
    if (!body.name) {
      return NextResponse.json(
        { error: '顧客名は必須です' },
        { status: 400 }
      );
    }

    // 電話番号の重複チェック（ハイフン無視で正規化）
    const normalizedPhone = normalizePhone(body.phone);
    if (normalizedPhone) {
      const env = getAppEnvironment();
      if (env === 'local') {
        if (fs.existsSync(CUSTOMERS_FILE)) {
          const data = fs.readFileSync(CUSTOMERS_FILE, 'utf-8');
          const all: Customer[] = JSON.parse(data);
          const dup = all.find(
            (c) =>
              c.store_id === storeId &&
              normalizePhone(c.phone) === normalizedPhone
          );
          if (dup) {
            return NextResponse.json(
              { error: 'この電話番号の顧客は既に登録されています', existing_customer_id: dup.id },
              { status: 409 }
            );
          }
        }
      } else {
        const adminClient = createAdminClient();
        if (adminClient) {
          // ハイフン入りでも一致するよう、両方の表記を OR で問い合わせる
          const { data } = await (adminClient as any)
            .from('customers')
            .select('id, phone')
            .eq('store_id', storeId);
          const dup = (data || []).find(
            (c: any) => normalizePhone(c.phone) === normalizedPhone
          );
          if (dup) {
            return NextResponse.json(
              { error: 'この電話番号の顧客は既に登録されています', existing_customer_id: dup.id },
              { status: 409 }
            );
          }
        }
      }
    }

    const customerData: CustomerInsert = {
      store_id: storeId,
      name: body.name,
      name_kana: body.name_kana || null,
      phone: body.phone || null,
      email: body.email || null,
      birthday: body.birthday || null,
      gender: body.gender || null,
      line_user_id: body.line_user_id || null,
      line_display_name: body.line_display_name || null,
      line_picture_url: body.line_picture_url || null,
      line_status_message: body.line_status_message || null,
      line_email: body.line_email || null,
      customer_type: body.customer_type || 'regular',
      preferred_contact_method: isContactMethod(body.preferred_contact_method) ? body.preferred_contact_method : null,
      allergies: body.allergies || null,
      medical_history: body.medical_history || null,
      ...(typeof body.address === 'string' && body.address.trim() ? { address: body.address.trim().slice(0, 300) } : {}),
      notes: body.notes || null,
      tags: normalizeTags(body.tags),
    };

    const newCustomer = await createCustomer(customerData);

    return NextResponse.json(newCustomer, { status: 201 });
  } catch (error) {
    console.error('Customer creation error:', error);
    const message = error instanceof Error ? error.message : '顧客の作成に失敗しました';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
