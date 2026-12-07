import { NextResponse } from 'next/server';
import { timingSafeEqual } from 'crypto';
import { getAppEnvironment } from '@/lib/env';
import { runTicketExpiryNotices } from '@/lib/customer-ticket-line-service';

// Vercel の関数の上限（vercel.json = 30 秒）より手前で切り上げる。残りは次の回に送る（知らせた券は記録済みなので、二重には送らない）
const TIME_BUDGET_MS = 22 * 1000;

function authorized(request: Request): boolean {
  if (getAppEnvironment() === 'local') return true;
  const expected = process.env.SUPABASE_SERVICE_ROLE_KEY || '';
  const given = (request.headers.get('authorization') || '').replace(/^Bearer\s+/i, '');
  if (!expected || !given) return false;
  const a = Buffer.from(given);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

/**
 * POST /api/cron/ticket-notices - 回数券の期限前のお知らせの見回り
 * pg_cron（1 日 1 回。日本時間の昼）から呼ぶ。Authorization: Bearer <そのプロジェクトの Service Role Key>
 */
export async function POST(request: Request) {
  if (!authorized(request)) return NextResponse.json({ error: '認証が必要です' }, { status: 401 });
  try {
    const startedAt = Date.now();
    const summary = await runTicketExpiryNotices({ deadlineMs: startedAt + TIME_BUDGET_MS });
    if (summary.checked > 0) console.log(`[ticket-notices] 確認=${summary.checked} 送信=${summary.sent} 失敗=${summary.failed} 対象外=${summary.skipped} (${Date.now() - startedAt}ms)`);
    return NextResponse.json(summary, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    console.error('[API] ticket-notices cron error:', error);
    return NextResponse.json({ error: '回数券のお知らせの見回りに失敗しました' }, { status: 500 });
  }
}
