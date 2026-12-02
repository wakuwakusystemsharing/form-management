'use client';

/**
 * 機能ガイドの表示（運営向け。読み手を切り替えながら確かめる）
 *
 * - 内容（src/lib/feature-guide）をすべて読み込み、選んだ読み手向けの内容を作って FeatureGuideContent に渡す
 * - すべての読み手ぶんの内容がブラウザに届くので、**運営だけが開くページでだけ使う**。
 *   クローザー用のページ・店舗管理者のタブは、サーバーで作った内容を FeatureGuideContent に直接渡す
 */
import { useMemo, useState } from 'react';
import { Button } from '@/components/ui/button';
import { GUIDE_AUDIENCES, buildGuideViewData, type GuideAudience } from '@/lib/feature-guide';
import FeatureGuideContent from './FeatureGuideContent';

interface FeatureGuideViewProps {
  /** 最初に選んでおく読み手 */
  initialAudience: GuideAudience;
  /** true = 読み手を切り替えられる（社内の人が開いたとき） */
  allowAudienceSwitch?: boolean;
}

export default function FeatureGuideView({ initialAudience, allowAudienceSwitch = false }: FeatureGuideViewProps) {
  const [audience, setAudience] = useState<GuideAudience>(initialAudience);
  const data = useMemo(() => buildGuideViewData(audience), [audience]);
  const audienceInfo = GUIDE_AUDIENCES.find((a) => a.id === audience);

  return (
    <div className="space-y-5" data-slot="feature-guide">
      {allowAudienceSwitch && (
        <div className="rounded-lg border bg-card p-3 sm:p-4">
          <p className="text-xs font-medium text-muted-foreground mb-2">だれ向けの表示にしますか</p>
          <div className="flex flex-wrap gap-2">
            {GUIDE_AUDIENCES.map((a) => (
              <Button key={a.id} type="button" size="sm" variant={a.id === audience ? 'default' : 'outline'} onClick={() => setAudience(a.id)} aria-pressed={a.id === audience}>
                {a.label}
              </Button>
            ))}
          </div>
          {audienceInfo && <p className="mt-2 text-xs text-muted-foreground">{audienceInfo.description}</p>}
        </div>
      )}
      <FeatureGuideContent data={data} printTitle={audienceInfo ? `機能ガイド（${audienceInfo.label}向け）` : '機能ガイド'} />
    </div>
  );
}
