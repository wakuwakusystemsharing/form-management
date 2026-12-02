import { NextResponse } from 'next/server';
import { authorizeStoreAccess } from '@/lib/store-access';
import { buildGuideViewData } from '@/lib/feature-guide';

export const dynamic = 'force-dynamic';

// GET /api/stores/{storeId}/feature-guide - 店舗管理者向けの機能ガイドの内容
// 店舗管理者に見せる欄だけを返す（運営だけの分類・社内向けの注意・商談での伝え方・早見表は含めない）。
// その店舗で表示している機能だけに絞り込むのは、画面側（scopeGuideViewData）で行う
export async function GET(request: Request, { params }: { params: Promise<{ storeId: string }> }) {
  try {
    const { storeId } = await params;
    const auth = await authorizeStoreAccess(request, storeId);
    if (auth.response) return auth.response;
    return NextResponse.json({ data: buildGuideViewData('store') }, { headers: { 'Cache-Control': 'private, no-store' } });
  } catch (error) {
    console.error('[API] feature guide error:', error);
    return NextResponse.json({ error: '機能ガイドの取得に失敗しました' }, { status: 500 });
  }
}
