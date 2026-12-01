'use client';

/**
 * 機能ガイド（運営向け）
 * このシステムで何ができるかを、読み手を切り替えながら確かめるページ。
 * /tenant/{slug}/admin/* はミドルウェアがログインを確かめる（システム管理者以上）
 */
import { useParams, useRouter } from 'next/navigation';
import { ArrowLeft, BookOpen } from 'lucide-react';
import { Button } from '@/components/ui/button';
import FeatureGuideView from '@/components/feature-guide/FeatureGuideView';

export default function FeatureGuidePage() {
  const router = useRouter();
  const params = useParams();
  const tenantSlug = params.tenantSlug as string;

  return (
    <div className="min-h-screen bg-background">
      <header className="sticky top-0 z-10 border-b bg-background/95 backdrop-blur">
        <div className="mx-auto flex h-14 max-w-4xl items-center gap-2 px-4">
          <Button variant="ghost" size="sm" onClick={() => router.push(`/tenant/${tenantSlug}/admin`)} className="h-8 px-2">
            <ArrowLeft className="h-4 w-4" />
            <span className="ml-1 hidden sm:inline">戻る</span>
          </Button>
          <BookOpen className="h-4 w-4 text-muted-foreground" />
          <h1 className="text-sm font-semibold">機能ガイド</h1>
        </div>
      </header>
      <main className="mx-auto max-w-4xl px-4 py-6">
        <p className="mb-5 text-sm text-muted-foreground">
          このシステムでいま何ができるかをまとめた一覧です。まず 1 行の説明を読み、気になる機能を押すと「できること」「できないこと・注意」が、さらに「くわしく」を押すと設定の場所と細かい決まりが開きます。
        </p>
        <FeatureGuideView initialAudience="builder" allowAudienceSwitch />
      </main>
    </div>
  );
}
