import { NextResponse } from 'next/server';
import { scheduleRichMenuSync } from '@/lib/line-rich-menu-service';
import { authorizeStoreAccess } from '@/lib/store-access';
import { getCustomerTickets, getStoreTicketOverview, issueTicket } from '@/lib/customer-ticket-service';

export const dynamic = 'force-dynamic';

const NO_STORE = { headers: { 'Cache-Control': 'no-store' } };

// GET /api/stores/{storeId}/tickets - 回数券
// - ?customer_id= … そのお客様の券・履歴・渡せる種類
// - 指定なし … 店舗の種類と、終了していない券（お客様の名前つき）
export async function GET(request: Request, { params }: { params: Promise<{ storeId: string }> }) {
  try {
    const { storeId } = await params;
    const auth = await authorizeStoreAccess(request, storeId);
    if (auth.response) return auth.response;
    const customerId = new URL(request.url).searchParams.get('customer_id');
    if (customerId) {
      const result = await getCustomerTickets(storeId, customerId);
      if (!result.ok) return NextResponse.json({ error: result.error }, { status: result.status });
      return NextResponse.json(result.data, NO_STORE);
    }
    return NextResponse.json(await getStoreTicketOverview(storeId), NO_STORE);
  } catch (error) {
    console.error('[API] tickets list error:', error);
    return NextResponse.json({ error: '回数券の取得に失敗しました' }, { status: 500 });
  }
}

// POST /api/stores/{storeId}/tickets - お客様に回数券を渡す（{ customer_id, plan_id, purchased_on?, expires_on?, price?, note? }）
export async function POST(request: Request, { params }: { params: Promise<{ storeId: string }> }) {
  try {
    const { storeId } = await params;
    const auth = await authorizeStoreAccess(request, storeId);
    if (auth.response) return auth.response;
    const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
    const result = await issueTicket(storeId, body, auth.user?.email || '');
    if (!result.ok) return NextResponse.json({ error: result.error }, { status: result.status });
    // 回数券の条件でお客様ごとのリッチメニューを出している店舗: 設定を見直す（出していない店舗では何もしない）
    scheduleRichMenuSync(storeId);
    return NextResponse.json({ ticket: result.data }, { status: 201, ...NO_STORE });
  } catch (error) {
    console.error('[API] tickets issue error:', error);
    return NextResponse.json({ error: '回数券の登録に失敗しました' }, { status: 500 });
  }
}
