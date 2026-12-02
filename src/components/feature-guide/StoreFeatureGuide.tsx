'use client';

/**
 * 店舗管理者ページの「機能ガイド」タブ
 *
 * - 内容はサーバー（GET /api/stores/{storeId}/feature-guide）から、店舗管理者に見せる欄だけを受け取る
 * - そのうえで、その店舗の店舗管理者ページに表示している機能だけに絞り込む（scopeGuideViewData）
 */
import { useEffect, useMemo, useState } from 'react';
import { Button } from '@/components/ui/button';
import { fetchWithAuth } from '@/lib/client-auth';
import { scopeGuideViewData, type GuideStoreScope, type GuideViewData } from '@/lib/feature-guide/view';
import FeatureGuideContent from './FeatureGuideContent';

interface StoreFeatureGuideProps {
  storeId: string;
  storeName?: string;
  /** その店舗の店舗管理者に見えているタブと項目 */
  scope: GuideStoreScope;
}

export default function StoreFeatureGuide({ storeId, storeName, scope }: StoreFeatureGuideProps) {
  const [data, setData] = useState<GuideViewData | null>(null);
  const [error, setError] = useState('');
  const [reloadKey, setReloadKey] = useState(0);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await fetchWithAuth(`/api/stores/${storeId}/feature-guide`, { credentials: 'include', cache: 'no-store' });
        const json = await res.json().catch(() => null);
        if (cancelled) return;
        if (!res.ok || !json?.data) {
          setError(json?.error || '機能ガイドを読み込めませんでした');
          return;
        }
        setError('');
        setData(json.data as GuideViewData);
      } catch {
        if (!cancelled) setError('機能ガイドを読み込めませんでした');
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [storeId, reloadKey]);

  // scope は親が描くたびに新しいオブジェクトになるので、中身（文字列）が変わったときだけ絞り込み直す
  const scopeKey = JSON.stringify([scope.tabs, scope.options]);
  const scoped = useMemo(() => {
    if (!data) return null;
    const [tabs, options] = JSON.parse(scopeKey) as [GuideStoreScope['tabs'], GuideStoreScope['options']];
    return scopeGuideViewData(data, { tabs, options });
  }, [data, scopeKey]);

  if (error) {
    return (
      <div className="rounded-lg border border-dashed p-8 text-center text-sm">
        <p className="text-muted-foreground">{error}</p>
        <Button type="button" variant="outline" size="sm" className="mt-3" onClick={() => setReloadKey((k) => k + 1)}>
          もう一度読み込む
        </Button>
      </div>
    );
  }
  if (!scoped) {
    return (
      <div className="flex justify-center p-10">
        <div data-slot="loading" className="h-8 w-8 animate-spin rounded-full border-2 border-primary border-t-transparent" />
      </div>
    );
  }
  return <FeatureGuideContent data={scoped} printTitle={storeName ? `機能ガイド（${storeName}）` : '機能ガイド'} />;
}
