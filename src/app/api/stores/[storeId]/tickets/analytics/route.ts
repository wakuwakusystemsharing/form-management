import { NextResponse } from 'next/server';
import { authorizeStoreAccess } from '@/lib/store-access';
import { getTicketAnalytics } from '@/lib/customer-ticket-service';

export const dynamic = 'force-dynamic';

// GET /api/stores/{storeId}/tickets/analytics?date_from&date_to - 回数券の分析（件数と金額だけ。お客様の情報は返さない）
// 期間 = 渡した日・使った日（YYYY-MM-DD。指定なし = 全期間）
export async function GET(request: Request, { params }: { params: Promise<{ storeId: string }> }) {
  try {
    const { storeId } = await params;
    const auth = await authorizeStoreAccess(request, storeId);
    if (auth.response) return auth.response;
    const url = new URL(request.url);
    const analytics = await getTicketAnalytics(storeId, { dateFrom: url.searchParams.get('date_from'), dateTo: url.searchParams.get('date_to') });
    return NextResponse.json(analytics, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    console.error('[API] tickets analytics error:', error);
    return NextResponse.json({ error: '回数券の分析の取得に失敗しました' }, { status: 500 });
  }
}
