import { NextResponse } from 'next/server';
import { getDigestStore } from '@/lib/store-digest-repository';
import { buildStoreAppManifest } from '@/lib/store-app-manifest';

/**
 * GET /api/stores/{storeId}/app-manifest
 * 店舗管理者ページをスマホのホーム画面に追加するための設定（Web アプリ マニフェスト）。
 * ブラウザがログインなしで読みに来るので公開。返すのは店舗名だけ（店舗名は、ログイン画面にも出している）
 */
export async function GET(_request: Request, { params }: { params: Promise<{ storeId: string }> }) {
  const { storeId } = await params;
  if (!/^([a-z0-9]{6}|st\d{4})$/.test(storeId)) return NextResponse.json({ error: '店舗が見つかりません' }, { status: 404 });
  let name: string | null = null;
  try {
    name = (await getDigestStore(storeId))?.name ?? null;
  } catch {
    // 店舗名を読めなくても、ホーム画面への追加はできるようにする
    name = null;
  }
  return NextResponse.json(buildStoreAppManifest(storeId, name), { headers: { 'Content-Type': 'application/manifest+json; charset=utf-8', 'Cache-Control': 'public, max-age=3600' } });
}
