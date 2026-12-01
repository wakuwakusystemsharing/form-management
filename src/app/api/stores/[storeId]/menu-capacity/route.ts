import { NextRequest, NextResponse } from 'next/server';
import { collectMenuCapacities, hasMenuCapacities } from '@/lib/menu-capacity';
import { listMenuCapacityBookings, loadFormConfigForCapacity } from '@/lib/menu-capacity-service';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const MAX_RANGE_DAYS = 62;

/** Date → 日本時間の日付（YYYY-MM-DD） */
function jstDate(d: Date): string {
  return new Date(d.getTime() + 9 * 60 * 60 * 1000).toISOString().slice(0, 10);
}

/**
 * メニュー / オプションごとの枠数の判定に使う、そのフォームの予約の「時間 + 項目のキー」。
 * 公開（予約フォームが使う）。お客様の情報・予約 ID は返さない。
 * GET /api/stores/{storeId}/menu-capacity?form_id&start&end[&exclude_reservation]
 */
export async function GET(req: NextRequest, { params }: { params: Promise<{ storeId: string }> }) {
  const { storeId } = await params;
  const url = new URL(req.url);
  const formId = url.searchParams.get('form_id') || '';
  const start = new Date(url.searchParams.get('start') || '');
  const end = new Date(url.searchParams.get('end') || '');
  if (!formId || Number.isNaN(start.getTime()) || Number.isNaN(end.getTime()) || end < start) {
    return NextResponse.json({ error: 'form_id と start と end は必須です' }, { status: 400 });
  }
  if (end.getTime() - start.getTime() > MAX_RANGE_DAYS * 24 * 60 * 60 * 1000) {
    return NextResponse.json({ error: `期間は ${MAX_RANGE_DAYS} 日以内で指定してください` }, { status: 400 });
  }

  try {
    const config = await loadFormConfigForCapacity(storeId, formId);
    if (!config) return NextResponse.json({ error: 'フォームが見つかりません' }, { status: 404 });
    const map = collectMenuCapacities(config);
    if (!hasMenuCapacities(map)) return NextResponse.json({ bookings: [] });
    // 日をまたぐ予約も拾えるよう、開始日の 1 日前から読む
    const fromDate = jstDate(new Date(start.getTime() - 24 * 60 * 60 * 1000));
    const bookings = await listMenuCapacityBookings({
      storeId,
      formId,
      map,
      calendarSettings: config.calendar_settings,
      fromDate,
      toDate: jstDate(end),
      excludeReservationId: url.searchParams.get('exclude_reservation'),
    });
    return NextResponse.json({ bookings });
  } catch (error) {
    console.error('[API] menu-capacity error:', error);
    return NextResponse.json({ error: '予約状況を取得できませんでした' }, { status: 500 });
  }
}
