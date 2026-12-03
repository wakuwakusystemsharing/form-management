'use client';

/**
 * 設定タブの「ホーム画面に追加」: この管理画面を、スマホのホーム画面からアプリのように開けるようにする手順の案内
 * （設定そのものは src/app/[storeId]/admin/layout.tsx と /api/stores/{storeId}/app-manifest）
 */
import { useSyncExternalStore } from 'react';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';

const noop = () => () => {};
/** すでにホーム画面から開いているか */
function isStandalone(): boolean {
  return window.matchMedia('(display-mode: standalone)').matches || (window.navigator as Navigator & { standalone?: boolean }).standalone === true;
}

export default function HomeScreenGuide() {
  const standalone = useSyncExternalStore(noop, isStandalone, () => false);
  return (
    <Card className="shadow-sm" data-slot="home-screen-guide">
      <CardHeader>
        <CardTitle className="text-base">ホーム画面に追加</CardTitle>
        <CardDescription>この管理画面を、スマホのホーム画面からアプリのように開けます。開くたびに URL を探す必要がなくなります。</CardDescription>
      </CardHeader>
      <CardContent className="space-y-3 text-sm">
        {standalone ? (
          <p className="rounded bg-muted/60 px-3 py-2 text-muted-foreground">いま、ホーム画面から開いています。</p>
        ) : (
          <>
            <div>
              <p className="font-medium">iPhone / iPad（Safari）</p>
              <p className="text-muted-foreground">画面の下（または上）の共有ボタン → 「ホーム画面に追加」 → 「追加」</p>
            </div>
            <div>
              <p className="font-medium">Android（Chrome）</p>
              <p className="text-muted-foreground">右上の「⋮」 → 「ホーム画面に追加」または「アプリをインストール」</p>
            </div>
          </>
        )}
        <p className="text-[11px] text-muted-foreground">新しい予約のお知らせは、上の「予約のお知らせ」で LINE かメールに届きます（ホーム画面に追加しても、端末への通知は増えません）。ログインは、今までどおり一定の時間で切れます。</p>
      </CardContent>
    </Card>
  );
}
