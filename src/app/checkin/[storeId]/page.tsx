import type { Metadata, Viewport } from 'next';
import CheckinApp from '@/components/visit-qr/CheckinApp';

/**
 * 来店 QR の読み取りの画面（お客様向け）: /checkin/{storeId}?c={合言葉}
 * 店頭の QR → LIFF（Endpoint URL にこのページ）から開く。
 * ミドルウェアの保護対象外（公開ページ）。本人確認は LIFF の ID トークンを API 側で検証する
 */
export const metadata: Metadata = {
  title: 'ご来店ありがとうございます',
  robots: { index: false, follow: false },
};

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  viewportFit: 'cover',
};

export default async function CheckinPage({ params }: { params: Promise<{ storeId: string }> }) {
  const { storeId } = await params;
  return <CheckinApp storeId={storeId} />;
}
