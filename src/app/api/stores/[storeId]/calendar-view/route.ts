import { NextResponse } from 'next/server';
import { authorizeStoreAccess } from '@/lib/store-access';
import { getCalendarChoices, saveCalendarChoices } from '@/lib/calendar-view-service';

export const dynamic = 'force-dynamic';

type Params = { params: Promise<{ storeId: string }> };

/**
 * GET /api/stores/{storeId}/calendar-view
 * 連携中の Google アカウントのマイカレンダーの一覧（カレンダーのタブに出しているか・どの予約フォームと連携しているか）。
 * カレンダーの ID は返さない（名札 key でやりとりする）
 */
export async function GET(request: Request, { params }: Params) {
  try {
    const { storeId } = await params;
    const auth = await authorizeStoreAccess(request, storeId);
    if (auth.response) return auth.response;
    const result = await getCalendarChoices(request, storeId);
    return NextResponse.json(result.body, { status: result.status, headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    console.error('[API] calendar-view GET error:', error);
    return NextResponse.json({ error: 'カレンダーの一覧を取得できませんでした' }, { status: 500 });
  }
}

/** PUT /api/stores/{storeId}/calendar-view … body: { keys: string[] } = カレンダーのタブに出すマイカレンダー */
export async function PUT(request: Request, { params }: Params) {
  try {
    const { storeId } = await params;
    const auth = await authorizeStoreAccess(request, storeId);
    if (auth.response) return auth.response;
    const body = await request.json().catch(() => null);
    const result = await saveCalendarChoices(request, storeId, body?.keys);
    return NextResponse.json(result.body, { status: result.status });
  } catch (error) {
    console.error('[API] calendar-view PUT error:', error);
    return NextResponse.json({ error: '表示するカレンダーを保存できませんでした' }, { status: 500 });
  }
}
