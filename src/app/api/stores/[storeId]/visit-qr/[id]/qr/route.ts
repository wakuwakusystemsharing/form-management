import { NextResponse } from 'next/server';
import QRCode from 'qrcode';
import { authorizeStoreAccess } from '@/lib/store-access';
import { buildVisitQrUrl } from '@/lib/visit-qr';
import { getVisitQrById, getVisitQrLiffId } from '@/lib/visit-qr-repository';

export const dynamic = 'force-dynamic';

// GET /api/stores/{storeId}/visit-qr/{id}/qr - 来店 QR の画像（PNG）。?download=1 で保存用
export async function GET(request: Request, { params }: { params: Promise<{ storeId: string; id: string }> }) {
  try {
    const { storeId, id } = await params;
    const auth = await authorizeStoreAccess(request, storeId);
    if (auth.response) return auth.response;
    const qr = await getVisitQrById(storeId, id);
    if (!qr) return NextResponse.json({ error: '来店 QR が見つかりません' }, { status: 404 });
    const target = buildVisitQrUrl(await getVisitQrLiffId(storeId), qr.code);
    if (!target) return NextResponse.json({ error: '来店 QR 用の LIFF ID が未設定です' }, { status: 400 });
    const png = await QRCode.toBuffer(target, { type: 'png', width: 720, margin: 2, errorCorrectionLevel: 'M' });
    const headers: Record<string, string> = { 'Content-Type': 'image/png', 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' };
    if (new URL(request.url).searchParams.get('download') === '1') headers['Content-Disposition'] = `attachment; filename="visit-qr-${qr.code}.png"`;
    return new NextResponse(new Uint8Array(png), { status: 200, headers });
  } catch (error) {
    console.error('[API] visit-qr image error:', error);
    return NextResponse.json({ error: 'QR コードの生成に失敗しました' }, { status: 500 });
  }
}
