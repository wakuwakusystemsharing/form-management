import type { Metadata } from 'next';
import { storeAppManifestUrl } from '@/lib/store-app-manifest';

/**
 * 店舗管理者ページをスマホのホーム画面に追加できるようにする（その店舗の管理画面が、アプリのように開く）。
 * ページ本体はクライアントの部品なので、設定はこのレイアウトで付ける
 */
export async function generateMetadata({ params }: { params: Promise<{ storeId: string }> }): Promise<Metadata> {
  const { storeId } = await params;
  return {
    manifest: storeAppManifestUrl(storeId),
    appleWebApp: { capable: true, title: '予約管理', statusBarStyle: 'default' },
    icons: { icon: '/icon.png', apple: '/app-icons/icon-192.png' },
  };
}

export default function StoreAdminRouteLayout({ children }: { children: React.ReactNode }) {
  return children;
}
