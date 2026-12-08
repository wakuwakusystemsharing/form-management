import { NextResponse } from 'next/server';
import { listBookingTickets } from '@/lib/ticket-booking-service';

export const dynamic = 'force-dynamic';

// GET /api/tickets/available?store_id&form_id&line_user_id
// 予約フォームの「回数券を使う」欄に出す、お客様の使える回数券（公開。本人確認 = LINE ユーザー ID）。
// そのフォームが「予約フォームで回数券を使う」を ON にしているときだけ返す。返すのは 名前・残り・期限・使えるメニュー だけ
export async function GET(request: Request) {
  try {
    const { searchParams } = new URL(request.url);
    const storeId = (searchParams.get('store_id') || '').slice(0, 64);
    const formId = (searchParams.get('form_id') || '').slice(0, 64);
    const lineUserId = (searchParams.get('line_user_id') || '').slice(0, 64);
    if (!storeId || !formId || !lineUserId) return NextResponse.json({ tickets: [] }, { headers: { 'Cache-Control': 'no-store' } });
    const tickets = await listBookingTickets(storeId, formId, lineUserId);
    return NextResponse.json({ tickets }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    console.error('[API] tickets available error:', error);
    // 取れなかったときは、欄を出さないだけ（予約は今までどおりできる）
    return NextResponse.json({ tickets: [] }, { headers: { 'Cache-Control': 'no-store' } });
  }
}
