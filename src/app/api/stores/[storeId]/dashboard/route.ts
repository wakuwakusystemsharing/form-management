import { NextResponse } from 'next/server';
import { authorizeStoreAccess } from '@/lib/store-access';
import { getStoreDashboard } from '@/lib/store-dashboard-service';

// GET /api/stores/{storeId}/dashboard?notes=0 - ダッシュボードの内容（今日の予約・明日からの 1 週間・今月の数字・保留中の件数）
// notes=0 = 申し送りを載せない（顧客詳細の予約履歴を出していない店舗）
export async function GET(request: Request, { params }: { params: Promise<{ storeId: string }> }) {
  try {
    const { storeId } = await params;
    const auth = await authorizeStoreAccess(request, storeId);
    if (auth.response) return auth.response;
    const includeNotes = new URL(request.url).searchParams.get('notes') !== '0';
    const dashboard = await getStoreDashboard(storeId, { includeNotes });
    if (!dashboard) return NextResponse.json({ error: '店舗が見つかりません' }, { status: 404 });
    return NextResponse.json(dashboard, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    console.error('[API] dashboard error:', error);
    return NextResponse.json({ error: 'ダッシュボードの取得に失敗しました' }, { status: 500 });
  }
}
