import { NextResponse } from 'next/server';
import { authorizeStoreAccess } from '@/lib/store-access';
import { getCustomerCheckins } from '@/lib/visit-qr-service';

export const dynamic = 'force-dynamic';

// GET /api/stores/{storeId}/visit-qr/scans?customer_id= - そのお客様の、来店 QR の読み取りの履歴（新しい順）
export async function GET(request: Request, { params }: { params: Promise<{ storeId: string }> }) {
  try {
    const { storeId } = await params;
    const auth = await authorizeStoreAccess(request, storeId);
    if (auth.response) return auth.response;
    const customerId = new URL(request.url).searchParams.get('customer_id') || '';
    if (!customerId) return NextResponse.json({ error: 'お客様を指定してください' }, { status: 400 });
    return NextResponse.json(await getCustomerCheckins(storeId, customerId), { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    console.error('[API] visit-qr scans error:', error);
    return NextResponse.json({ error: '読み取りの履歴の取得に失敗しました' }, { status: 500 });
  }
}
