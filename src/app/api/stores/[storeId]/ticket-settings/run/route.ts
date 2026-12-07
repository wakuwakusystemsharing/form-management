import { NextResponse } from 'next/server';
import { authorizeStoreAccess } from '@/lib/store-access';
import { runTicketExpiryNotices } from '@/lib/customer-ticket-line-service';

export const dynamic = 'force-dynamic';

// POST /api/stores/{storeId}/ticket-settings/run - この店舗の「期限前のお知らせ」を、いま見回る
// （1 日 1 回の自動の見回りと同じ処理。cron から呼べない staging の確認用。すでに知らせた券には送らない）
export async function POST(request: Request, { params }: { params: Promise<{ storeId: string }> }) {
  try {
    const { storeId } = await params;
    const auth = await authorizeStoreAccess(request, storeId);
    if (auth.response) return auth.response;
    const summary = await runTicketExpiryNotices({ storeId, deadlineMs: Date.now() + 22 * 1000 });
    return NextResponse.json(summary, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    console.error('[API] ticket-settings run error:', error);
    return NextResponse.json({ error: '期限のお知らせの確認に失敗しました' }, { status: 500 });
  }
}
