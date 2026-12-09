import { NextResponse } from 'next/server';
import { getCheckinInfo, recordCheckin } from '@/lib/visit-qr-service';

export const dynamic = 'force-dynamic';

const NO_STORE = { headers: { 'Cache-Control': 'no-store' } };

// GET /api/checkin/{storeId} - 来店 QR の読み取りの画面が最初に読む内容（公開。店舗名と LIFF ID だけ）
export async function GET(_request: Request, { params }: { params: Promise<{ storeId: string }> }) {
  try {
    const { storeId } = await params;
    const result = await getCheckinInfo(storeId);
    if (!result.ok) return NextResponse.json({ error: result.error }, { status: result.status, ...NO_STORE });
    return NextResponse.json(result.data, NO_STORE);
  } catch (error) {
    console.error('[API] checkin info error:', error);
    return NextResponse.json({ error: '読み込みに失敗しました' }, { status: 500 });
  }
}

// POST /api/checkin/{storeId} - 来店 QR の読み取りを記録する（公開。本人確認 = LIFF の ID トークン。{ code, id_token }）
export async function POST(request: Request, { params }: { params: Promise<{ storeId: string }> }) {
  try {
    const { storeId } = await params;
    const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
    const result = await recordCheckin(storeId, body || {});
    if (!result.ok) return NextResponse.json({ error: result.error, detail: result.detail }, { status: result.status, ...NO_STORE });
    return NextResponse.json(result.data, NO_STORE);
  } catch (error) {
    console.error('[API] checkin error:', error);
    return NextResponse.json({ error: '記録に失敗しました。もう一度お試しください' }, { status: 500 });
  }
}
