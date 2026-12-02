/**
 * 機能ガイド（クローザー向け。合言葉つきのリンク）
 *
 * - `/guide/{合言葉}` を知っている人だけが、ログインなしで読める。合言葉はマスター管理者のページで発行・出し直し・停止する
 * - 見せるのは「クローザー向け」の内容だけ。内容はサーバーで作って渡すので、
 *   運営だけの分類・社内向けの注意・早見表は、このページを開いた人のブラウザに届かない
 * - 検索に載らないようにし（noindex）、外のサイトへ移るときにこの URL を渡さない（no-referrer）
 */
import type { Metadata } from 'next';
import { BookOpen } from 'lucide-react';
import FeatureGuideContent from '@/components/feature-guide/FeatureGuideContent';
import { buildGuideViewData } from '@/lib/feature-guide';
import { verifyGuideLinkToken } from '@/lib/feature-guide-link';

export const dynamic = 'force-dynamic';

export const metadata: Metadata = {
  title: '機能ガイド',
  robots: { index: false, follow: false, nocache: true },
  referrer: 'no-referrer',
};

export default async function CloserGuidePage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const ok = await verifyGuideLinkToken(token);

  if (!ok) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-background px-4">
        <div className="max-w-md rounded-lg border bg-card p-6 text-center">
          <h1 className="text-base font-semibold">このリンクは使えません</h1>
          <p className="mt-2 text-sm text-muted-foreground">リンクが新しくなったか、止められています。新しいリンクを、社内の担当者に確認してください。</p>
        </div>
      </div>
    );
  }

  const data = buildGuideViewData('closer');
  return (
    <div className="store-admin-bg min-h-screen bg-background">
      <header className="sticky top-0 z-10 border-b bg-background/95 backdrop-blur">
        <div className="flex h-14 w-full px-4 sm:px-6 lg:px-8 2xl:px-12 items-center gap-2">
          <BookOpen className="h-4 w-4 text-muted-foreground" />
          <h1 className="text-sm font-semibold">機能ガイド</h1>
          <span className="ml-auto text-xs text-muted-foreground">社内用（転送しないでください）</span>
        </div>
      </header>
      <main className="w-full px-4 sm:px-6 lg:px-8 2xl:px-12 py-6 [--guide-top:4.5rem]">
        <p className="mb-5 max-w-3xl text-sm text-muted-foreground">
          このシステムでいま何ができるかをまとめた一覧です。一覧で 1 行の説明を読み、気になる機能を押すと、「できること」「できないこと・注意」と「商談での伝え方」が出ます。料金・プランは載せていません。
        </p>
        <FeatureGuideContent data={data} printTitle="機能ガイド（クローザー向け）" />
      </main>
    </div>
  );
}
