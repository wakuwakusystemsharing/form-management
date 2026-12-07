import { NextResponse } from 'next/server';
import { authorizeStoreAccess } from '@/lib/store-access';
import { createTicketPlan } from '@/lib/customer-ticket-service';

export const dynamic = 'force-dynamic';

// POST /api/stores/{storeId}/ticket-plans - 回数券の種類を作る（{ name, kind, count?, price?, valid_months?, usable_menus? }）
// 一覧は GET /api/stores/{storeId}/tickets が返す
export async function POST(request: Request, { params }: { params: Promise<{ storeId: string }> }) {
  try {
    const { storeId } = await params;
    const auth = await authorizeStoreAccess(request, storeId);
    if (auth.response) return auth.response;
    const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
    const result = await createTicketPlan(storeId, body);
    if (!result.ok) return NextResponse.json({ error: result.error }, { status: result.status });
    return NextResponse.json({ plan: result.data }, { status: 201, headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    console.error('[API] ticket-plans create error:', error);
    return NextResponse.json({ error: '回数券の種類の作成に失敗しました' }, { status: 500 });
  }
}
