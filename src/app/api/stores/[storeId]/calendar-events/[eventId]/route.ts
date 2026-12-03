import { NextResponse } from 'next/server';
import { authorizeStoreAccess } from '@/lib/store-access';
import { removeCalendarEvent, updateCalendarEvent } from '@/lib/calendar-events-service';

export const dynamic = 'force-dynamic';

type Params = { params: Promise<{ storeId: string; eventId: string }> };

/**
 * PUT /api/stores/{storeId}/calendar-events/{eventId}
 * 予定（予約以外の予定）を変更する。body は POST と同じ（title / memo は、届いたときだけ変える）。
 * scope: 'all' = くり返しのすべて（タイトル・メモ・時刻。日付は変えない）。無ければ、この日だけ。
 * 予約・外部予約の予定は変更できない（409）
 */
export async function PUT(request: Request, { params }: Params) {
  try {
    const { storeId, eventId } = await params;
    const auth = await authorizeStoreAccess(request, storeId);
    if (auth.response) return auth.response;
    const body = await request.json().catch(() => null);
    const result = await updateCalendarEvent(request, storeId, eventId, body);
    return NextResponse.json(result.body, { status: result.status });
  } catch (error) {
    console.error('[API] calendar-events PUT error:', error);
    return NextResponse.json({ error: '予定を保存できませんでした' }, { status: 500 });
  }
}

/** DELETE /api/stores/{storeId}/calendar-events/{eventId}?ref=&scope= … 予定を消す（scope=all = くり返しのすべて） */
export async function DELETE(request: Request, { params }: Params) {
  try {
    const { storeId, eventId } = await params;
    const auth = await authorizeStoreAccess(request, storeId);
    if (auth.response) return auth.response;
    const ref = new URL(request.url).searchParams.get('ref');
    const result = await removeCalendarEvent(request, storeId, eventId, ref, new URL(request.url).searchParams.get('scope'));
    return NextResponse.json(result.body, { status: result.status });
  } catch (error) {
    console.error('[API] calendar-events DELETE error:', error);
    return NextResponse.json({ error: '予定を削除できませんでした' }, { status: 500 });
  }
}
