import { NextResponse } from 'next/server';
import { authorizeStoreAccess } from '@/lib/store-access';
import { saveVisitQrSettings } from '@/lib/visit-qr-service';

export const dynamic = 'force-dynamic';

// PUT /api/stores/{storeId}/visit-qr/settings - 来店 QR 用の LIFF ID（{ liff_id }。空で消す）
export async function PUT(request: Request, { params }: { params: Promise<{ storeId: string }> }) {
  try {
    const { storeId } = await params;
    const auth = await authorizeStoreAccess(request, storeId);
    if (auth.response) return auth.response;
    const body = (await request.json().catch(() => null)) as { liff_id?: unknown } | null;
    const result = await saveVisitQrSettings(storeId, body || {});
    if (!result.ok) return NextResponse.json({ error: result.error }, { status: result.status });
    return NextResponse.json(result.data, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    console.error('[API] visit-qr settings error:', error);
    return NextResponse.json({ error: '設定の保存に失敗しました' }, { status: 500 });
  }
}
