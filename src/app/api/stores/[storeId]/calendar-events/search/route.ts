import { NextResponse } from 'next/server';
import { authorizeStoreAccess } from '@/lib/store-access';
import { searchCalendarEvents } from '@/lib/calendar-events-service';

export const dynamic = 'force-dynamic';

/**
 * GET /api/stores/{storeId}/calendar-events/search?q=
 * 予約以外の予定を、タイトル・メモで探す（1 か月前 〜 1 年先）。
 * 返すのは、中身を見られる予定だけ（中身を表示しない設定の店舗では、このシステムから入れた予定だけ）
 */
export async function GET(request: Request, { params }: { params: Promise<{ storeId: string }> }) {
  try {
    const { storeId } = await params;
    const auth = await authorizeStoreAccess(request, storeId);
    if (auth.response) return auth.response;
    const result = await searchCalendarEvents(request, storeId, new URL(request.url).searchParams.get('q'));
    return NextResponse.json(result.body, { status: result.status, headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    console.error('[API] calendar-events search error:', error);
    return NextResponse.json({ error: '予定を検索できませんでした' }, { status: 500 });
  }
}
