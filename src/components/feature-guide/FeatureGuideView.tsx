'use client';

/**
 * 機能ガイドの表示（このシステムで何ができるかの一覧）
 *
 * - 内容は src/lib/feature-guide にだけ書いてあり、ここは読み手・分類・検索で出し分けて描くだけ
 * - 最初は「ひとことで」だけを並べ、押すと「できること」「できないこと・注意」が開く
 */
import { useMemo, useState } from 'react';
import { ChevronDown, Search, X } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import {
  GUIDE_AUDIENCES,
  GUIDE_CARDS,
  filterGuideCards,
  groupGuideCards,
  guideCategoriesFor,
  showsFitFor,
  type GuideAudience,
  type GuideCard,
  type GuideCategoryId,
} from '@/lib/feature-guide';

interface FeatureGuideViewProps {
  /** 最初に選んでおく読み手 */
  initialAudience: GuideAudience;
  /** true = 読み手を切り替えられる（社内の人が開いたとき） */
  allowAudienceSwitch?: boolean;
}

export default function FeatureGuideView({ initialAudience, allowAudienceSwitch = false }: FeatureGuideViewProps) {
  const [audience, setAudience] = useState<GuideAudience>(initialAudience);
  const [category, setCategory] = useState<GuideCategoryId | null>(null);
  const [query, setQuery] = useState('');
  const [openIds, setOpenIds] = useState<Set<string>>(new Set());

  const categories = useMemo(() => guideCategoriesFor(audience), [audience]);
  // 読み手を切り替えて、選んでいた分類が見えなくなったときは「すべて」として扱う
  const activeCategory = category && categories.some((c) => c.id === category) ? category : null;
  const cards = useMemo(() => filterGuideCards(GUIDE_CARDS, { audience, category: activeCategory, query }), [audience, activeCategory, query]);
  const groups = useMemo(() => groupGuideCards(cards), [cards]);
  const total = useMemo(() => filterGuideCards(GUIDE_CARDS, { audience }).length, [audience]);
  const audienceInfo = GUIDE_AUDIENCES.find((a) => a.id === audience);
  const allOpen = cards.length > 0 && cards.every((c) => openIds.has(c.id));

  const toggle = (id: string) => {
    setOpenIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const toggleAll = () => {
    setOpenIds((prev) => {
      const next = new Set(prev);
      for (const card of cards) {
        if (allOpen) next.delete(card.id);
        else next.add(card.id);
      }
      return next;
    });
  };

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

      <div className="relative">
        <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
        <Input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="機能の名前や、やりたいことで探す（例: キャンセル、誕生月）"
          className="pl-9 pr-9"
          aria-label="機能を探す"
        />
        {query && (
          <button type="button" onClick={() => setQuery('')} className="absolute right-2 top-1/2 -translate-y-1/2 rounded p-1 text-muted-foreground hover:text-foreground" aria-label="検索の言葉を消す">
            <X className="h-4 w-4" />
          </button>
        )}
      </div>

      <div className="flex flex-wrap gap-2">
        <CategoryChip label="すべて" active={activeCategory === null} onClick={() => setCategory(null)} />
        {categories.map((c) => (
          <CategoryChip key={c.id} label={c.label} active={activeCategory === c.id} onClick={() => setCategory(c.id)} />
        ))}
      </div>

      <div className="flex items-center justify-between gap-3">
        <p className="text-sm text-muted-foreground">
          {cards.length === total ? `${total} 件の機能` : `${total} 件中 ${cards.length} 件`}
        </p>
        {cards.length > 0 && (
          <Button type="button" variant="ghost" size="sm" onClick={toggleAll}>
            {allOpen ? 'すべて閉じる' : 'すべて開く'}
          </Button>
        )}
      </div>

      {groups.length === 0 && (
        <div className="rounded-lg border border-dashed p-8 text-center text-sm text-muted-foreground">
          当てはまる機能が見つかりませんでした。言葉を短くするか、分類を「すべて」にしてみてください。
        </div>
      )}

      {groups.map(({ category: cat, cards: list }) => (
        <section key={cat.id} className="space-y-2">
          <div>
            <h2 className="text-base font-semibold">
              {cat.label}
              <span className="ml-2 text-xs font-normal text-muted-foreground">{list.length} 件</span>
            </h2>
            <p className="text-xs text-muted-foreground">{cat.description}</p>
          </div>
          <div className="space-y-2">
            {list.map((card) => (
              <GuideCardItem key={card.id} card={card} audience={audience} open={openIds.has(card.id)} onToggle={() => toggle(card.id)} />
            ))}
          </div>
        </section>
      ))}
    </div>
  );
}

function CategoryChip({ label, active, onClick }: { label: string; active: boolean; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      className={`rounded-full border px-3 py-1.5 text-xs transition-colors ${active ? 'border-primary bg-primary text-primary-foreground' : 'bg-background text-foreground hover:bg-muted'}`}
    >
      {label}
    </button>
  );
}

function GuideCardItem({ card, audience, open, onToggle }: { card: GuideCard; audience: GuideAudience; open: boolean; onToggle: () => void }) {
  const panelId = `guide-card-${card.id}`;
  return (
    <div className="rounded-lg border bg-card" data-slot="feature-guide-card">
      <button type="button" onClick={onToggle} aria-expanded={open} aria-controls={panelId} className="flex w-full items-start gap-3 p-3 text-left sm:p-4">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="text-sm font-semibold">{card.title}</h3>
            {card.setBy === 'operator' && (
              <Badge variant="secondary" className="text-[10px]">
                {audience === 'store' ? '設定は運営が行います' : '運営が設定'}
              </Badge>
            )}
          </div>
          <p className="mt-1 text-sm text-muted-foreground">{card.summary}</p>
        </div>
        <ChevronDown className={`mt-0.5 h-4 w-4 shrink-0 text-muted-foreground transition-transform ${open ? 'rotate-180' : ''}`} />
      </button>
      {open && (
        <div id={panelId} className="space-y-3 border-t px-3 py-3 text-sm sm:px-4">
          <div>
            <p className="mb-1 text-xs font-semibold text-foreground">できること</p>
            <ul className="list-disc space-y-1 pl-5">
              {card.can.map((line) => (
                <li key={line}>{line}</li>
              ))}
            </ul>
          </div>
          {card.notes && card.notes.length > 0 && (
            <div className="rounded-md bg-amber-50 p-3 text-amber-900 dark:bg-amber-950/40 dark:text-amber-100">
              <p className="mb-1 text-xs font-semibold">できないこと・注意</p>
              <ul className="list-disc space-y-1 pl-5">
                {card.notes.map((line) => (
                  <li key={line}>{line}</li>
                ))}
              </ul>
            </div>
          )}
          {card.fitFor && showsFitFor(audience) && (
            <p className="text-sm">
              <span className="text-xs font-semibold">こんな店舗に: </span>
              {card.fitFor}
            </p>
          )}
        </div>
      )}
    </div>
  );
}
