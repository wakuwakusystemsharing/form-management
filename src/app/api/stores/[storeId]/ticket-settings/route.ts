import { NextResponse } from 'next/server';
import { authorizeStoreAccess } from '@/lib/store-access';
import { loadTicketNotifySettings, updateTicketNotifySettings } from '@/lib/customer-ticket-line-service';

export const dynamic = 'force-dynamic';

const NO_STORE = { headers: { 'Cache-Control': 'no-store' } };

// GET /api/stores/{storeId}/ticket-settings - 回数券の、お客様へのお知らせ（LINE）の設定
export async function GET(request: Request, { params }: { params: Promise<{ storeId: string }> }) {
  try {
    const { storeId } = await params;
    const auth = await authorizeStoreAccess(request, storeId);
    if (auth.response) return auth.response;
    return NextResponse.json({ settings: await loadTicketNotifySettings(storeId) }, NO_STORE);
  } catch (error) {
    console.error('[API] ticket-settings get error:', error);
    return NextResponse.json({ error: 'お知らせの設定の取得に失敗しました' }, { status: 500 });
  }
}

// PUT /api/stores/{storeId}/ticket-settings - 設定を保存（{ notify_use, notify_expiry, expiry_days }）
export async function PUT(request: Request, { params }: { params: Promise<{ storeId: string }> }) {
  try {
    const { storeId } = await params;
    const auth = await authorizeStoreAccess(request, storeId);
    if (auth.response) return auth.response;
    const body = await request.json().catch(() => null);
    const result = await updateTicketNotifySettings(storeId, body);
    if (!result.ok) return NextResponse.json({ error: result.error }, { status: result.status });
    return NextResponse.json({ settings: result.data }, NO_STORE);
  } catch (error) {
    console.error('[API] ticket-settings put error:', error);
    return NextResponse.json({ error: 'お知らせの設定の保存に失敗しました' }, { status: 500 });
  }
}
