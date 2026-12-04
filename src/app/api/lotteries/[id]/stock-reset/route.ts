import { NextResponse } from 'next/server';
import { getLotteryForm } from '@/lib/lottery-repository';
import { resetLotteryPrizeStock } from '@/lib/lottery-service';
import { authorizeStoreAccess } from '@/lib/store-access';
import { getCurrentUserId } from '@/lib/auth-helper';

/**
 * POST /api/lotteries/[id]/stock-reset - 在庫リセット（その賞品の残りを、設定した在庫の数に戻す）
 * body: { prize_id }
 * 抽選の履歴は消さない（リセットのあとの当選だけを在庫から引く）。即時抽選だけ。
 * 保存済みの設定の賞品に stock_reset_base を入れるだけで、ほかの設定・公開状態は変えない（保存＆デプロイは不要）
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

    const body = await request.json().catch(() => null);
    const prizeId = body && typeof body.prize_id === 'string' ? body.prize_id : '';
    if (!prizeId) {
      return NextResponse.json({ error: '賞品を指定してください' }, { status: 400 });
    }
    const result = await resetLotteryPrizeStock(form, prizeId, await getCurrentUserId(request));
    if (!result.ok) {
      return NextResponse.json({ error: result.error }, { status: result.status });
    }
    return NextResponse.json({ stock_reset_base: result.stock_reset_base, prizes: result.prizes });
  } catch (error) {
    console.error('[API] Lottery stock reset error:', error);
    return NextResponse.json({ error: '在庫リセットに失敗しました' }, { status: 500 });
  }
}
