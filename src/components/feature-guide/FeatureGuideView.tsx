'use client';

/**
 * 機能ガイドの表示（このシステムで何ができるかの一覧）
 *
 * - 内容は src/lib/feature-guide にだけ書いてあり、ここは読み手・分類・検索で出し分けて描くだけ
 * - 深さは 3 段: ① ひとことで（閉じた状態）→ ② できること（カードを開く）→ ③ くわしく（さらに開く）
 * - 探し方は 3 つ: 機能の一覧 / やりたいことから探す（逆引き）/ 対応できるかの早見表（社内の人だけ）
 */
import { useMemo, useState } from 'react';
import { ChevronDown, Search, X } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import {
  GUIDE_AUDIENCES,
  GUIDE_CARDS,
  GUIDE_REQUESTS,
  GUIDE_VERDICT_LABELS,
  filterGuideCards,
  filterGuideRequests,
  groupGuideCards,
  guideCategoriesFor,
  guideDetailFor,
  guideGoalsFor,
  showsFitFor,
  showsRequestTable,
  type GuideAudience,
  type GuideCard,
  type GuideCategoryId,
  type GuideVerdict,
} from '@/lib/feature-guide';

interface FeatureGuideViewProps {
  /** 最初に選んでおく読み手 */
  initialAudience: GuideAudience;
  /** true = 読み手を切り替えられる（社内の人が開いたとき） */
  allowAudienceSwitch?: boolean;
}

type GuideViewMode = 'list' | 'goals' | 'requests';

const VERDICT_CLASS: Record<GuideVerdict, string> = {
  can: 'bg-emerald-100 text-emerald-900 dark:bg-emerald-950/50 dark:text-emerald-100',
  partial: 'bg-amber-100 text-amber-900 dark:bg-amber-950/50 dark:text-amber-100',
  cannot: 'bg-rose-100 text-rose-900 dark:bg-rose-950/50 dark:text-rose-100',
};

function toggled(prev: Set<string>, id: string): Set<string> {
  const next = new Set(prev);
  if (next.has(id)) next.delete(id);
  else next.add(id);
  return next;
}

export default function FeatureGuideView({ initialAudience, allowAudienceSwitch = false }: FeatureGuideViewProps) {
  const [audience, setAudience] = useState<GuideAudience>(initialAudience);
  const [mode, setMode] = useState<GuideViewMode>('list');
  const [category, setCategory] = useState<GuideCategoryId | null>(null);
  const [query, setQuery] = useState('');
  const [openIds, setOpenIds] = useState<Set<string>>(new Set());
  // 「くわしく」は、構築担当には最初から開いて見せる。ここには「最初の状態から切り替えたカード」を入れる
  const [detailFlipped, setDetailFlipped] = useState<Set<string>>(new Set());

  const categories = useMemo(() => guideCategoriesFor(audience), [audience]);
  // 読み手を切り替えて、選んでいた分類が見えなくなったときは「すべて」として扱う
  const activeCategory = category && categories.some((c) => c.id === category) ? category : null;
  // 早見表は社内の人だけ。見えない読み手に切り替えたときは一覧に戻す
  const activeMode: GuideViewMode = mode === 'requests' && !showsRequestTable(audience) ? 'list' : mode;

  const cards = useMemo(() => filterGuideCards(GUIDE_CARDS, { audience, category: activeCategory, query }), [audience, activeCategory, query]);
  const groups = useMemo(() => groupGuideCards(cards), [cards]);
  const total = useMemo(() => filterGuideCards(GUIDE_CARDS, { audience }).length, [audience]);
  const goals = useMemo(() => guideGoalsFor(audience), [audience]);
  const requests = useMemo(() => filterGuideRequests(GUIDE_REQUESTS, query), [query]);
  const cardById = useMemo(() => new Map(GUIDE_CARDS.map((c) => [c.id, c])), []);
  const audienceInfo = GUIDE_AUDIENCES.find((a) => a.id === audience);
  const allOpen = cards.length > 0 && cards.every((c) => openIds.has(c.id));
  const detailOpenByDefault = audience === 'builder';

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

  /** 逆引き・早見表から、機能の一覧のそのカードへ移る */
  const jumpTo = (cardId: string) => {
    setMode('list');
    setCategory(null);
    setQuery('');
    setOpenIds((prev) => new Set(prev).add(cardId));
    window.setTimeout(() => {
      document.getElementById(`guide-item-${cardId}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }, 80);
  };

  const renderCard = (card: GuideCard, keyPrefix = '') => (
    <GuideCardItem
      key={keyPrefix + card.id}
      card={card}
      audience={audience}
      domId={keyPrefix ? undefined : `guide-item-${card.id}`}
      open={openIds.has(card.id)}
      onToggle={() => setOpenIds((prev) => toggled(prev, card.id))}
      detailOpen={detailFlipped.has(card.id) ? !detailOpenByDefault : detailOpenByDefault}
      onToggleDetail={() => setDetailFlipped((prev) => toggled(prev, card.id))}
    />
  );

  const modes: { id: GuideViewMode; label: string }[] = [
    { id: 'list', label: '機能の一覧' },
    { id: 'goals', label: 'やりたいことから探す' },
    ...(showsRequestTable(audience) ? [{ id: 'requests' as const, label: '対応できるかの早見表' }] : []),
  ];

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

      <div className="flex flex-wrap gap-1 border-b" role="tablist" aria-label="探し方">
        {modes.map((m) => (
          <button
            key={m.id}
            type="button"
            role="tab"
            aria-selected={activeMode === m.id}
            onClick={() => setMode(m.id)}
            className={`-mb-px border-b-2 px-3 py-2 text-sm transition-colors ${activeMode === m.id ? 'border-primary font-semibold text-foreground' : 'border-transparent text-muted-foreground hover:text-foreground'}`}
          >
            {m.label}
          </button>
        ))}
      </div>

      {activeMode !== 'goals' && (
        <div className="relative">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={activeMode === 'requests' ? '要望の言葉で探す（例: 決済、スタッフ）' : '機能の名前や、やりたいことで探す（例: キャンセル、誕生月）'}
            className="pl-9 pr-9"
            aria-label={activeMode === 'requests' ? '要望を探す' : '機能を探す'}
          />
          {query && (
            <button type="button" onClick={() => setQuery('')} className="absolute right-2 top-1/2 -translate-y-1/2 rounded p-1 text-muted-foreground hover:text-foreground" aria-label="検索の言葉を消す">
              <X className="h-4 w-4" />
            </button>
          )}
        </div>
      )}

      {activeMode === 'list' && (
        <>
          <div className="flex flex-wrap gap-2">
            <CategoryChip label="すべて" active={activeCategory === null} onClick={() => setCategory(null)} />
            {categories.map((c) => (
              <CategoryChip key={c.id} label={c.label} active={activeCategory === c.id} onClick={() => setCategory(c.id)} />
            ))}
          </div>

          <div className="flex items-center justify-between gap-3">
            <p className="text-sm text-muted-foreground">{cards.length === total ? `${total} 件の機能` : `${total} 件中 ${cards.length} 件`}</p>
            {cards.length > 0 && (
              <Button type="button" variant="ghost" size="sm" onClick={toggleAll}>
                {allOpen ? 'すべて閉じる' : 'すべて開く'}
              </Button>
            )}
          </div>

          {groups.length === 0 && <EmptyNote text="当てはまる機能が見つかりませんでした。言葉を短くするか、分類を「すべて」にしてみてください。" />}

          {groups.map(({ category: cat, cards: list }) => (
            <section key={cat.id} className="space-y-2">
              <div>
                <h2 className="text-base font-semibold">
                  {cat.label}
                  <span className="ml-2 text-xs font-normal text-muted-foreground">{list.length} 件</span>
                </h2>
                <p className="text-xs text-muted-foreground">{cat.description}</p>
              </div>
              <div className="space-y-2">{list.map((card) => renderCard(card))}</div>
            </section>
          ))}
        </>
      )}

      {activeMode === 'goals' && (
        <div className="space-y-5">
          <p className="text-sm text-muted-foreground">お店の悩みや、やりたいことから、効く機能を探せます。上にある機能から見てください。</p>
          {goals.map(({ goal, cards: list }) => (
            <section key={goal.id} className="space-y-2" data-slot="feature-guide-goal">
              <h2 className="text-base font-semibold">{goal.label}</h2>
              <div className="space-y-2">{list.map((card) => renderCard(card, `${goal.id}:`))}</div>
            </section>
          ))}
        </div>
      )}

      {activeMode === 'requests' && (
        <div className="space-y-3">
          <p className="text-sm text-muted-foreground">店舗からよく出る要望に、その場で答えるための一覧です。「いまはできない」は、対応するには開発が必要なものです。</p>
          {requests.length === 0 && <EmptyNote text="当てはまる要望が見つかりませんでした。言葉を短くしてみてください。" />}
          {requests.map((req) => (
            <div key={req.id} className="rounded-lg border bg-card p-3 sm:p-4" data-slot="feature-guide-request">
              <div className="flex flex-wrap items-start gap-2">
                <span className={`shrink-0 rounded-full px-2 py-0.5 text-xs font-semibold ${VERDICT_CLASS[req.verdict]}`}>{GUIDE_VERDICT_LABELS[req.verdict]}</span>
                <h3 className="min-w-0 flex-1 text-sm font-semibold">{req.request}</h3>
              </div>
              <p className="mt-2 text-sm">{req.answer}</p>
              <div className="mt-2 flex flex-wrap items-center gap-2">
                <span className="text-xs text-muted-foreground">関係する機能:</span>
                {req.cardIds.map((id) => {
                  const card = cardById.get(id);
                  if (!card) return null;
                  return (
                    <button key={id} type="button" onClick={() => jumpTo(id)} className="rounded border px-2 py-0.5 text-xs text-primary underline-offset-2 hover:underline">
                      {card.title}
                    </button>
                  );
                })}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function EmptyNote({ text }: { text: string }) {
  return <div className="rounded-lg border border-dashed p-8 text-center text-sm text-muted-foreground">{text}</div>;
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

function BulletList({ title, lines }: { title: string; lines: string[] }) {
  return (
    <div>
      <p className="mb-1 text-xs font-semibold text-foreground">{title}</p>
      <ul className="list-disc space-y-1 pl-5">
        {lines.map((line) => (
          <li key={line}>{line}</li>
        ))}
      </ul>
    </div>
  );
}

interface GuideCardItemProps {
  card: GuideCard;
  audience: GuideAudience;
  domId?: string;
  open: boolean;
  onToggle: () => void;
  detailOpen: boolean;
  onToggleDetail: () => void;
}

function GuideCardItem({ card, audience, domId, open, onToggle, detailOpen, onToggleDetail }: GuideCardItemProps) {
  const detail = guideDetailFor(card, audience);
  return (
    <div id={domId} className="scroll-mt-20 rounded-lg border bg-card" data-slot="feature-guide-card">
      <button type="button" onClick={onToggle} aria-expanded={open} className="flex w-full items-start gap-3 p-3 text-left sm:p-4">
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
        <div className="space-y-3 border-t px-3 py-3 text-sm sm:px-4">
          <BulletList title="できること" lines={card.can} />
          {card.notes && card.notes.length > 0 && (
            <div className="rounded-md bg-amber-50 p-3 text-amber-900 dark:bg-amber-950/40 dark:text-amber-100">
              <BulletList title="できないこと・注意" lines={card.notes} />
            </div>
          )}
          {card.fitFor && showsFitFor(audience) && (
            <p>
              <span className="text-xs font-semibold">こんな店舗に: </span>
              {card.fitFor}
            </p>
          )}
          {detail?.pitch && (
            <div className="rounded-md bg-sky-50 p-3 text-sky-950 dark:bg-sky-950/40 dark:text-sky-100">
              <p className="mb-1 text-xs font-semibold">商談での伝え方（下書き）</p>
              <p>{detail.pitch}</p>
            </div>
          )}
          {detail?.trigger && (
            <div className="rounded-md bg-violet-50 p-3 text-violet-950 dark:bg-violet-950/40 dark:text-violet-100">
              <p className="mb-1 text-xs font-semibold">提案のきっかけ（下書き）</p>
              <p>{detail.trigger}</p>
            </div>
          )}
          {detail && (
            <div className="rounded-md border">
              <button type="button" onClick={onToggleDetail} aria-expanded={detailOpen} className="flex w-full items-center justify-between gap-2 px-3 py-2 text-left text-xs font-semibold">
                くわしく（設定の場所・細かい決まり）
                <ChevronDown className={`h-3.5 w-3.5 shrink-0 text-muted-foreground transition-transform ${detailOpen ? 'rotate-180' : ''}`} />
              </button>
              {detailOpen && (
                <div className="space-y-3 border-t px-3 py-3">
                  {detail.where && (
                    <p>
                      <span className="text-xs font-semibold">設定の場所: </span>
                      {detail.where}
                    </p>
                  )}
                  <BulletList title="細かい決まり" lines={detail.detail} />
                  {detail.prerequisites && detail.prerequisites.length > 0 && <BulletList title="始める前に必要なもの" lines={detail.prerequisites} />}
                  {detail.pitfalls && detail.pitfalls.length > 0 && <BulletList title="つまずきやすい所" lines={detail.pitfalls} />}
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
