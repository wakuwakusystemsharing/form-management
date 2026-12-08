import { NextResponse } from 'next/server';
import { getLotteryForm } from '@/lib/lottery-repository';
import { authorizeStoreAccess } from '@/lib/store-access';
import { runLotteryExpiryNotices } from '@/lib/lottery-expiry-notice-service';
import { resolveLotteryExpiryNotice } from '@/lib/lottery-expiry-notice';

const TIME_BUDGET_MS = 22 * 1000;

/**
 * POST /api/lotteries/[id]/expiry-notices/run - この抽選の「期限前のお知らせ」を、いま見回る（staging の確認用）
 * 保存済みの設定が ON のときだけ送る。送った当選には、もう送らない
 */
export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await params;
    const form = await getLotteryForm(id);
    if (!form) {
      return NextResponse.json({ error: '抽選フォームが見つかりません' }, { status: 404 });
    }
    const auth = await authorizeStoreAccess(request, form.store_id);
    if (auth.response) return auth.response;
    if (!resolveLotteryExpiryNotice(form.config.messages).enabled) {
      return NextResponse.json({ error: '期限前のお知らせが OFF です。チェックを入れて「更新」で保存してから、もう一度お試しください' }, { status: 400 });
    }
    const summary = await runLotteryExpiryNotices({ formId: form.id, storeId: form.store_id, deadlineMs: Date.now() + TIME_BUDGET_MS });
    return NextResponse.json(summary, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    console.error('[API] Lottery expiry notice run error:', error);
    return NextResponse.json({ error: '期限前のお知らせの確認に失敗しました' }, { status: 500 });
  }
}
