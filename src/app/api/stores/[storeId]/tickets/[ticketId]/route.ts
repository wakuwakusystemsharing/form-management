import { NextResponse } from 'next/server';
import { authorizeStoreAccess } from '@/lib/store-access';
import { applyTicketAction } from '@/lib/customer-ticket-service';
import { scheduleTicketUsedNotice } from '@/lib/customer-ticket-line-service';
import { scheduleRichMenuSync } from '@/lib/line-rich-menu-service';

export const dynamic = 'force-dynamic';

// PATCH /api/stores/{storeId}/tickets/{ticketId} - 回数券の操作
// { action: 'use', reservation_id?, used_on?, note? } … 1 回使う
// { action: 'undo', log_id } … 「使う」を取り消す
// { action: 'adjust', remaining?, expires_on?, note? } … 手直し
// { action: 'close', reason } / { action: 'reopen' } … 終了にする / 終了を取り消す
export async function PATCH(request: Request, { params }: { params: Promise<{ storeId: string; ticketId: string }> }) {
  try {
    const { storeId, ticketId } = await params;
    const auth = await authorizeStoreAccess(request, storeId);
    if (auth.response) return auth.response;
    const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
    const result = await applyTicketAction(storeId, ticketId, body, auth.user?.email || '');
    if (!result.ok) return NextResponse.json({ error: result.error }, { status: result.status });
    // 使ったあとのお知らせ（設定が ON の店舗だけ。レスポンスを返したあとに送る。失敗しても結果は変えない）
    if (body?.action === 'use') scheduleTicketUsedNotice(storeId, result.data);
    // 回数券の条件でお客様ごとのリッチメニューを出している店舗: 設定を見直す（出していない店舗では何もしない）
    scheduleRichMenuSync(storeId);
    return NextResponse.json({ ticket: result.data }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    console.error('[API] tickets action error:', error);
    return NextResponse.json({ error: '回数券の更新に失敗しました' }, { status: 500 });
  }
}
