import { NextResponse } from 'next/server';
import { authorizeStoreAccess } from '@/lib/store-access';
import { editVisitQr } from '@/lib/visit-qr-service';

export const dynamic = 'force-dynamic';

// PUT /api/stores/{storeId}/visit-qr/{id} - 名前 / ショップカードの URL / 有効・停止（削除は無い）
export async function PUT(request: Request, { params }: { params: Promise<{ storeId: string; id: string }> }) {
  try {
    const { storeId, id } = await params;
    const auth = await authorizeStoreAccess(request, storeId);
    if (auth.response) return auth.response;
    const body = (await request.json().catch(() => null)) as { name?: unknown; point_url?: unknown; active?: unknown } | null;
    const result = await editVisitQr(storeId, id, body || {});
    if (!result.ok) return NextResponse.json({ error: result.error }, { status: result.status });
    return NextResponse.json(result.data, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    console.error('[API] visit-qr update error:', error);
    return NextResponse.json({ error: '来店 QR の更新に失敗しました' }, { status: 500 });
  }
}
