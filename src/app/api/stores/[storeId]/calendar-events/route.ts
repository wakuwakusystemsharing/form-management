import { NextResponse } from 'next/server';
import { authorizeStoreAccess } from '@/lib/store-access';
import { createCalendarEvent } from '@/lib/calendar-events-service';

export const dynamic = 'force-dynamic';

/**
 * POST /api/stores/{storeId}/calendar-events
 * カレンダーのタブから予定（予約以外の予定）を入れる。Google カレンダーに保存され、その時間は予約フォームで ✕ になる。
 * body: { ref, title?, memo?, all_day, start_date, start_time?, end_date?, end_time? }
 */
export async function POST(request: Request, { params }: { params: Promise<{ storeId: string }> }) {
  try {
    const { storeId } = await params;
    const auth = await authorizeStoreAccess(request, storeId);
    if (auth.response) return auth.response;
    const body = await request.json().catch(() => null);
    const result = await createCalendarEvent(request, storeId, body);
    return NextResponse.json(result.body, { status: result.status });
  } catch (error) {
    console.error('[API] calendar-events POST error:', error);
    return NextResponse.json({ error: '予定を保存できませんでした' }, { status: 500 });
  }
}
