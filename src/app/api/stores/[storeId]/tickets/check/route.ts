import { NextResponse } from 'next/server';
import { authorizeStoreAccess } from '@/lib/store-access';
import { findTicketMismatches } from '@/lib/ticket-booking-service';

export const dynamic = 'force-dynamic';

// GET /api/stores/{storeId}/tickets/check - 食い違いの確認（回数券の記録と予約が合っていないものの一覧）
export async function GET(request: Request, { params }: { params: Promise<{ storeId: string }> }) {
  try {
    const { storeId } = await params;
    const auth = await authorizeStoreAccess(request, storeId);
    if (auth.response) return auth.response;
    return NextResponse.json({ mismatches: await findTicketMismatches(storeId) }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    console.error('[API] tickets check error:', error);
    return NextResponse.json({ error: '食い違いの確認に失敗しました' }, { status: 500 });
  }
}
