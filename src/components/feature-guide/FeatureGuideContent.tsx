'use client';

/**
 * 機能ガイドの表示（渡された内容を描くだけの部品）
 *
 * - 内容そのもの（src/lib/feature-guide の cards / details / lookup）は読み込まない。
 *   渡された GuideViewData（その読み手に見せる内容だけ）を描くので、見せない欄がブラウザに届かない
 * - 深さは 3 段: ① ひとことで（閉じた状態）→ ② できること（カードを開く）→ ③ くわしく（さらに開く）
 * - 探し方は 3 つ: 機能の一覧 / やりたいことから探す（逆引き）/ 対応できるかの早見表（渡されたときだけ）
 * - 「印刷・PDF にする」: 印刷用の一覧（すべて開いた状態）を body の直下に描いてから、ブラウザの印刷を開く
 */
import { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { ChevronDown, Printer, Search, X } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { filterViewCards, filterViewRequests, groupViewCards, type GuideViewCard, type GuideViewData, type GuideViewRequest } from '@/lib/feature-guide/view';
import type { GuideCardDetail, GuideCategory, GuideCategoryId, GuideImage, GuideVerdict } from '@/lib/feature-guide/types';

interface FeatureGuideContentProps {
  data: GuideViewData;
  /** 印刷したときの見出し（例: 「機能ガイド（店舗名）」） */
  printTitle?: string;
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

export default function FeatureGuideContent({ data, printTitle = '機能ガイド' }: FeatureGuideContentProps) {
  const [mode, setMode] = useState<GuideViewMode>('list');
  const [category, setCategory] = useState<GuideCategoryId | null>(null);
  const [query, setQuery] = useState('');
  const [openIds, setOpenIds] = useState<Set<string>>(new Set());
  // 「くわしく」を最初から開いて見せるかは data が決める。ここには「最初の状態から切り替えたカード」を入れる
  const [detailFlipped, setDetailFlipped] = useState<Set<string>>(new Set());
  const [printing, setPrinting] = useState(false);

  const { categories, detailOpenByDefault } = data;
  // 内容が変わって、選んでいた分類が見えなくなったときは「すべて」として扱う
  const activeCategory = category && categories.some((c) => c.id === category) ? category : null;
  // 早見表が無い内容に変わったときは一覧に戻す
  const activeMode: GuideViewMode = mode === 'requests' && !data.requests ? 'list' : mode;

  const cards = useMemo(() => filterViewCards(data.cards, { category: activeCategory, query }), [data.cards, activeCategory, query]);
  const groups = useMemo(() => groupViewCards(categories, cards), [categories, cards]);
  const total = data.cards.length;
  const cardById = useMemo(() => new Map(data.cards.map((c) => [c.id, c])), [data.cards]);
  const goals = useMemo(
    () => data.goals.map((goal) => ({ goal, cards: goal.cardIds.map((id) => cardById.get(id)).filter((c): c is GuideViewCard => !!c) })).filter((g) => g.cards.length > 0),
    [data.goals, cardById]
  );
  const requests = useMemo(() => filterViewRequests(data.requests ?? [], query), [data.requests, query]);
  const allOpen = cards.length > 0 && cards.every((c) => openIds.has(c.id));

  // 印刷: 印刷用の一覧を描いたあとで、ブラウザの印刷を開く。終わったら元に戻す
  useEffect(() => {
    if (!printing) return;
    const root = document.documentElement;
    root.classList.add('guide-print');
    const done = () => setPrinting(false);
    window.addEventListener('afterprint', done);
    const timer = window.setTimeout(() => {
      try {
        window.print();
      } catch {
        done();
      }
    }, 80);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener('afterprint', done);
      root.classList.remove('guide-print');
    };
  }, [printing]);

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

  const renderCard = (card: GuideViewCard, keyPrefix = '') => (
    <GuideCardItem
      key={keyPrefix + card.id}
      card={card}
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
    ...(data.requests ? [{ id: 'requests' as const, label: '対応できるかの早見表' }] : []),
  ];

  // 印刷するのは、一覧で絞り込んでいるカード（一覧以外を見ているときは、すべてのカード）。早見表は、絞り込んでいないときだけ付ける
  const printFiltered = activeMode === 'list' && (activeCategory !== null || query.trim() !== '');
  const printCards = activeMode === 'list' ? cards : data.cards;
  const printRequests = !printFiltered && data.requests ? data.requests : [];

  return (
    <div className="space-y-5" data-slot="feature-guide-content">
      <div className="flex flex-wrap items-end justify-between gap-x-3 border-b">
        <div className="flex flex-wrap gap-1" role="tablist" aria-label="探し方">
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
        <Button type="button" variant="ghost" size="sm" className="mb-1" onClick={() => setPrinting(true)} disabled={printing || printCards.length === 0}>
          <Printer className="mr-1 h-4 w-4" aria-hidden="true" />
          印刷・PDF にする
        </Button>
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
                <span className={`shrink-0 rounded-full px-2 py-0.5 text-xs font-semibold ${VERDICT_CLASS[req.verdict]}`}>{req.verdictLabel}</span>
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

      {printing &&
        typeof document !== 'undefined' &&
        createPortal(
          <GuidePrintSheet title={printTitle} filtered={printFiltered} groups={groupViewCards(categories, printCards)} requests={printRequests} cardById={cardById} />,
          document.body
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

/**
 * 画面の画像（画面と印刷で共通）。スマホの画面は細く、管理画面は幅いっぱいに出す。
 * 画面では、押すと別のタブで大きく開く。カードを開いたときに初めて読み込む
 */
function GuideImages({ images, linked = true }: { images: GuideImage[]; linked?: boolean }) {
  return (
    <div className="guide-images flex flex-wrap items-start gap-3" data-slot="feature-guide-images">
      {images.map((image) => {
        const img = (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={image.src} alt={image.alt} loading="lazy" decoding="async" className="block h-auto w-full rounded-md border bg-white" />
        );
        return (
          <figure key={image.src} className={image.frame === 'phone' ? 'guide-image-phone w-full max-w-[220px]' : 'guide-image-screen w-full max-w-2xl'}>
            {linked ? (
              <a href={image.src} target="_blank" rel="noreferrer" aria-label={`${image.alt}（大きく開く）`}>
                {img}
              </a>
            ) : (
              img
            )}
            {image.caption && <figcaption className="mt-1 text-xs text-muted-foreground">{image.caption}</figcaption>}
          </figure>
        );
      })}
    </div>
  );
}

/** 「くわしく」の中身（画面と印刷で共通） */
function DetailBody({ detail }: { detail: GuideCardDetail }) {
  return (
    <>
      {detail.where && (
        <p>
          <span className="text-xs font-semibold">設定の場所: </span>
          {detail.where}
        </p>
      )}
      <BulletList title="細かい決まり" lines={detail.detail} />
      {detail.prerequisites && detail.prerequisites.length > 0 && <BulletList title="始める前に必要なもの" lines={detail.prerequisites} />}
      {detail.pitfalls && detail.pitfalls.length > 0 && <BulletList title="つまずきやすい所" lines={detail.pitfalls} />}
    </>
  );
}

interface GuideCardItemProps {
  card: GuideViewCard;
  domId?: string;
  open: boolean;
  onToggle: () => void;
  detailOpen: boolean;
  onToggleDetail: () => void;
}

function GuideCardItem({ card, domId, open, onToggle, detailOpen, onToggleDetail }: GuideCardItemProps) {
  const detail = card.detail;
  return (
    <div id={domId} className="scroll-mt-20 rounded-lg border bg-card" data-slot="feature-guide-card">
      <button type="button" onClick={onToggle} aria-expanded={open} className="flex w-full items-start gap-3 p-3 text-left sm:p-4">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="text-sm font-semibold">{card.title}</h3>
            {card.operatorNote && (
              <Badge variant="secondary" className="text-[10px]">
                {card.operatorNote}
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
          {card.images && card.images.length > 0 && <GuideImages images={card.images} />}
          {card.fitFor && (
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
                  <DetailBody detail={detail} />
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

interface GuidePrintSheetProps {
  title: string;
  /** 絞り込んだ一部だけを印刷しているか */
  filtered: boolean;
  groups: { category: GuideCategory; cards: GuideViewCard[] }[];
  requests: GuideViewRequest[];
  cardById: Map<string, GuideViewCard>;
}

/**
 * 印刷用の一覧（すべてのカードを開いた状態。ボタンは無い）。
 * body の直下に描き、画面では隠す。印刷のときは、これ以外を隠す（globals.css の html.guide-print）
 */
function GuidePrintSheet({ title, filtered, groups, requests, cardById }: GuidePrintSheetProps) {
  const count = groups.reduce((sum, g) => sum + g.cards.length, 0);
  const today = new Date().toLocaleDateString('ja-JP', { year: 'numeric', month: 'long', day: 'numeric' });
  return (
    <div className="guide-print-root" data-slot="feature-guide-print">
      <h1>{title}</h1>
      <p className="guide-print-meta">
        {today} 時点 ／ {count} 件の機能{filtered ? '（絞り込んだ一部）' : ''}
      </p>
      {groups.map(({ category, cards }) => (
        <section key={category.id}>
          <h2>{category.label}</h2>
          <p className="guide-print-meta">{category.description}</p>
          {cards.map((card) => (
            <article key={card.id} className="guide-print-card">
              <h3>
                {card.title}
                {card.operatorNote ? <span className="guide-print-tag">{card.operatorNote}</span> : null}
              </h3>
              <p>{card.summary}</p>
              <BulletList title="できること" lines={card.can} />
              {card.notes && card.notes.length > 0 && <BulletList title="できないこと・注意" lines={card.notes} />}
              {card.images && card.images.length > 0 && <GuideImages images={card.images} linked={false} />}
              {card.fitFor && (
                <p>
                  <strong>こんな店舗に: </strong>
                  {card.fitFor}
                </p>
              )}
              {card.detail?.pitch && (
                <p>
                  <strong>商談での伝え方（下書き）: </strong>
                  {card.detail.pitch}
                </p>
              )}
              {card.detail?.trigger && (
                <p>
                  <strong>提案のきっかけ（下書き）: </strong>
                  {card.detail.trigger}
                </p>
              )}
              {card.detail && <DetailBody detail={card.detail} />}
            </article>
          ))}
        </section>
      ))}
      {requests.length > 0 && (
        <section>
          <h2>対応できるかの早見表</h2>
          {requests.map((req) => (
            <article key={req.id} className="guide-print-card">
              <h3>
                {req.request}
                <span className="guide-print-tag">{req.verdictLabel}</span>
              </h3>
              <p>{req.answer}</p>
              <p className="guide-print-meta">
                関係する機能:{' '}
                {req.cardIds
                  .map((id) => cardById.get(id)?.title)
                  .filter(Boolean)
                  .join(' ／ ')}
              </p>
            </article>
          ))}
        </section>
      )}
    </div>
  );
}
