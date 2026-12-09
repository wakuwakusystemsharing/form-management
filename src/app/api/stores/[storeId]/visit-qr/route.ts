import { NextResponse } from 'next/server';
import { authorizeStoreAccess } from '@/lib/store-access';
import { createVisitQr, getVisitQrOverview } from '@/lib/visit-qr-service';

export const dynamic = 'force-dynamic';

const NO_STORE = { headers: { 'Cache-Control': 'no-store' } };

// GET /api/stores/{storeId}/visit-qr - 来店 QR の一覧（+ LIFF ID・最近の読み取り）
export async function GET(request: Request, { params }: { params: Promise<{ storeId: string }> }) {
  try {
    const { storeId } = await params;
    const auth = await authorizeStoreAccess(request, storeId);
    if (auth.response) return auth.response;
    return NextResponse.json(await getVisitQrOverview(storeId, new URL(request.url).origin), NO_STORE);
  } catch (error) {
    console.error('[API] visit-qr list error:', error);
    return NextResponse.json({ error: '来店 QR の取得に失敗しました' }, { status: 500 });
  }
}

// POST /api/stores/{storeId}/visit-qr - 来店 QR を作る（{ name, point_url? }）
export async function POST(request: Request, { params }: { params: Promise<{ storeId: string }> }) {
  try {
    const { storeId } = await params;
    const auth = await authorizeStoreAccess(request, storeId);
    if (auth.response) return auth.response;
    const body = (await request.json().catch(() => null)) as { name?: unknown; point_url?: unknown } | null;
    const result = await createVisitQr(storeId, body || {});
    if (!result.ok) return NextResponse.json({ error: result.error }, { status: result.status });
    return NextResponse.json(result.data, { status: 201, ...NO_STORE });
  } catch (error) {
    console.error('[API] visit-qr create error:', error);
    return NextResponse.json({ error: '来店 QR の作成に失敗しました' }, { status: 500 });
  }
}
