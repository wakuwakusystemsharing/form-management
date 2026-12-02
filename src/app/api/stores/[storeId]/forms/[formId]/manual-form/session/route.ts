import { NextResponse } from 'next/server';
import { getAppEnvironment } from '@/lib/env';
import {
  ACCESS_COOKIE,
  applySessionCookies,
  readCookie,
  refreshManualSession,
  verifyStoreAdmin,
} from '@/lib/manual-form-auth';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// POST /api/stores/[storeId]/forms/[formId]/manual-form/session
// 手動予約フォームが送信の直前に呼ぶ。ログインが有効かを確かめ、切れていれば更新用の Cookie で取り直す。
// （アクセストークンは約 1 時間で切れる。フォームを開いたまま置いたあとの送信でも、
//   手動予約だけの設定 = 同時予約数の上限・満席でも登録 などがサーバーで効くようにするため）
export async function POST(
  request: Request,
  { params }: { params: Promise<{ storeId: string; formId: string }> }
) {
  const { storeId, formId } = await params;
  if (getAppEnvironment() === 'local') {
    return NextResponse.json({ ok: true });
  }

  const accessToken = readCookie(request, ACCESS_COOKIE);
  if (accessToken) {
    const verified = await verifyStoreAdmin(accessToken, storeId);
    if (verified.ok) return NextResponse.json({ ok: true });
  }

  const refreshed = await refreshManualSession(request, storeId);
  if (!refreshed) {
    return NextResponse.json({ ok: false, error: 'ログインの有効期限が切れました' }, { status: 401 });
  }
  const response = NextResponse.json({ ok: true, refreshed: true });
  applySessionCookies(response, {
    storeId,
    formId,
    accessToken: refreshed.accessToken,
    refreshToken: refreshed.refreshToken,
    remember: true,
  });
  return response;
}
