import { NextRequest, NextResponse } from 'next/server';
import { getCurrentUser } from '@/lib/auth-helper';
import { getAppEnvironment } from '@/lib/env';
import { isMasterAdmin } from '@/lib/supabase';
import { getProductHealthReport } from '@/lib/product-health-service';
import { healthFeaturesCsv, healthStoresCsv, isTestStoreName } from '@/lib/product-health';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * GET /api/master-admin/product-health?format=csv&type=stores|features&exclude_test=1
 * プロダクトヘルススコア（全店舗の点数と、機能ごとの利用状況の材料）。**マスター管理者だけ**
 * - format=csv で CSV（UTF-8 BOM つき）。type=stores（既定）= 店舗ごと / features = 機能ごと
 * - exclude_test=1 で、名前がテスト用らしい店舗を CSV から外す（画面は自分で絞り込む）
 * 件数と日付だけを返し、お客様の情報・LINE のトークンは返さない
 */
export async function GET(request: NextRequest) {
  try {
    if (getAppEnvironment() !== 'local') {
      const user = await getCurrentUser(request);
      if (!user) return NextResponse.json({ error: '認証されていません' }, { status: 401 });
      if (!(await isMasterAdmin(user.id))) return NextResponse.json({ error: 'マスター管理者権限が必要です' }, { status: 403 });
    }
    const url = new URL(request.url);
    const report = await getProductHealthReport();
    if (url.searchParams.get('format') === 'csv') {
      const rows = url.searchParams.get('exclude_test') === '1' ? report.rows.filter((r) => !isTestStoreName(r.store_name)) : report.rows;
      const features = url.searchParams.get('type') === 'features';
      const date = new Date(new Date(report.generated_at).getTime() + 9 * 60 * 60 * 1000).toISOString().slice(0, 10);
      return new NextResponse(features ? healthFeaturesCsv(rows) : healthStoresCsv(rows), {
        headers: {
          'Content-Type': 'text/csv; charset=utf-8',
          'Content-Disposition': `attachment; filename="product-health-${features ? 'features' : 'stores'}-${date}.csv"`,
          'Cache-Control': 'no-store',
        },
      });
    }
    return NextResponse.json(report, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    console.error('[API] product health error:', error);
    return NextResponse.json({ error: 'ヘルススコアの集計に失敗しました' }, { status: 500 });
  }
}
