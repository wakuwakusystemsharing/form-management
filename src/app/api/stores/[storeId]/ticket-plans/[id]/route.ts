import { NextResponse } from 'next/server';
import { authorizeStoreAccess } from '@/lib/store-access';
import { editTicketPlan } from '@/lib/customer-ticket-service';

export const dynamic = 'force-dynamic';

// PUT /api/stores/{storeId}/ticket-plans/{id} - 回数券の種類を変える
// { active } だけ = 停止 / 再開。それ以外は内容の変更（形は変えられない）。渡し済みの券は変わらない。削除は無い
export async function PUT(request: Request, { params }: { params: Promise<{ storeId: string; id: string }> }) {
  try {
    const { storeId, id } = await params;
    const auth = await authorizeStoreAccess(request, storeId);
    if (auth.response) return auth.response;
    const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
    const result = await editTicketPlan(storeId, id, body);
    if (!result.ok) return NextResponse.json({ error: result.error }, { status: result.status });
    return NextResponse.json({ plan: result.data }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    console.error('[API] ticket-plans update error:', error);
    return NextResponse.json({ error: '回数券の種類の更新に失敗しました' }, { status: 500 });
  }
}
