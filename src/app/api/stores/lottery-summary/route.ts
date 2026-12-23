// GET /api/stores/lottery-summary
// 店舗一覧（テナント側のトップ）の「抽選フォームがあるか」の印に使う、店舗ごとの抽選フォームの数。
// マスター管理者は全店舗、システム管理者は同じテナントの店舗だけ。店舗管理者は 403。
// 返すのは数だけ（フォームの名前・設定は返さない）。
import { NextRequest, NextResponse } from 'next/server';
import fs from 'fs';
import path from 'path';
import { getAppEnvironment } from '@/lib/env';
import { createAdminClient } from '@/lib/supabase';
import { getCurrentUserRole } from '@/lib/auth-helper';
import { fetchAllRows } from '@/lib/supabase-fetch-all';
import { summarizeLotteryForms } from '@/lib/store-lottery-summary';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type FormRow = { store_id: string; status: string };

function readLocalForms(): FormRow[] {
  const p = path.join(process.cwd(), 'data', 'lottery_forms.json');
  if (!fs.existsSync(p)) return [];
  try {
    const arr = JSON.parse(fs.readFileSync(p, 'utf-8'));
    return Array.isArray(arr) ? (arr as FormRow[]) : [];
  } catch {
    return [];
  }
}

export async function GET(request: NextRequest) {
  try {
    if (getAppEnvironment() === 'local') {
      return NextResponse.json({ summary: summarizeLotteryForms(readLocalForms()) });
    }

    const roleInfo = await getCurrentUserRole(request);
    if (!roleInfo) {
      return NextResponse.json({ error: '認証が必要です' }, { status: 401 });
    }
    if (roleInfo.role !== 'master' && roleInfo.role !== 'system') {
      return NextResponse.json({ error: 'この操作を行う権限がありません' }, { status: 403 });
    }
    if (roleInfo.role === 'system' && !roleInfo.orgId) {
      return NextResponse.json({ error: '所属テナントが見つかりません' }, { status: 403 });
    }

    const adminClient = createAdminClient();
    if (!adminClient) {
      return NextResponse.json({ error: 'Supabase 接続エラー' }, { status: 500 });
    }
    const db = adminClient as any;

    // システム管理者は、同じテナントの店舗のぶんだけ
    let storeIds: string[] | undefined;
    if (roleInfo.role === 'system') {
      const { data, error } = await db.from('stores').select('id').eq('org_id', roleInfo.orgId);
      if (error) {
        console.error('[stores/lottery-summary] stores fetch error:', error);
        return NextResponse.json({ error: '店舗の取得に失敗しました' }, { status: 500 });
      }
      storeIds = ((data || []) as Array<{ id: string }>).map((s) => s.id);
      if (storeIds.length === 0) return NextResponse.json({ summary: {} });
    }

    const rows = await fetchAllRows<FormRow>((from, to) =>
      db.from('lottery_forms').select('store_id, status').order('id', { ascending: true }).range(from, to)
    );
    return NextResponse.json(
      { summary: summarizeLotteryForms(rows, storeIds) },
      { headers: { 'Cache-Control': 'private, no-store' } }
    );
  } catch (error) {
    console.error('[stores/lottery-summary] error:', error);
    return NextResponse.json({ error: '抽選フォームの数の取得に失敗しました' }, { status: 500 });
  }
}
