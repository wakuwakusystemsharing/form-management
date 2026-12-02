'use client';

/**
 * 機能ガイドの表示（渡された内容を描くだけの部品）
 *
 * - 内容そのもの（src/lib/feature-guide の cards / details / lookup）は読み込まない。
 *   渡された GuideViewData（その読み手に見せる内容だけ）を描くので、見せない欄がブラウザに届かない
 * - 並びは 3 つ: 左 = 分類の目次 / 真ん中 = 機能の一覧（ひとことで）/ 右 = 選んだ機能の内容（できること → くわしく）。
 *   一覧を見たまま、右で次々に読める。幅が狭いときは、目次は上のチップに、内容は下からせり上がるシートになる
 *   （幅は画面ではなく、この部品の横幅で決める。店舗管理者ページはサイドバーのぶん狭いため）
 * - 探し方は 3 つ: 機能の一覧 / やりたいことから探す（逆引き）/ 対応できるかの早見表（渡されたときだけ）
 * - 「印刷・PDF にする」: 印刷用の一覧（すべて開いた状態）を body の直下に描いてから、ブラウザの印刷を開く
 * - 動きは「押した結果が分かるもの」だけ（切り替えの背景・目次の現在地・内容の入れ替わり・シート）。
 *   検索で打つたびの並び替えには付けない。見た目は globals.css の「機能ガイド」のブロック
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ChevronDown, Monitor, Printer, Search, Smartphone, X } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { filterViewCards, filterViewRequests, groupViewCards, type GuideViewCard, type GuideViewData, type GuideViewRequest } from '@/lib/feature-guide/view';
import type { GuideCardDetail, GuideCategory, GuideCategoryId, GuideImage, GuideVerdict } from '@/lib/feature-guide/types';
import GuidePillTabs from './GuidePillTabs';

interface FeatureGuideContentProps {
  data: GuideViewData;
  /** 印刷したときの見出し（例: 「機能ガイド（店舗名）」） */
  printTitle?: string;
}

type GuideViewMode = 'list' | 'goals' | 'requests';

/** この幅（px）より狭いと、右の欄を出さず、内容を下からのシートで見せる（下の @[46rem] と同じ幅） */
const SHEET_BELOW_PX = 736;
const SHEET_CLOSE_MS = 240;

const VERDICT_CLASS: Record<GuideVerdict, string> = {
  can: 'bg-emerald-100 text-emerald-900 dark:bg-emerald-950/50 dark:text-emerald-100',
  partial: 'bg-amber-100 text-amber-900 dark:bg-amber-950/50 dark:text-amber-100',
  cannot: 'bg-rose-100 text-rose-900 dark:bg-rose-950/50 dark:text-rose-100',
};

const STICKY_TOP = 'top-[var(--guide-top,1rem)]';
const SECTION_SCROLL_MARGIN = 'scroll-mt-[calc(var(--guide-top,1rem)+3.5rem)] @[64rem]:scroll-mt-[calc(var(--guide-top,1rem)+0.5rem)]';

function toggled(prev: Set<string>, id: string): Set<string> {
  const next = new Set(prev);
  if (next.has(id)) next.delete(id);
  else next.add(id);
  return next;
}

function prefersReducedMotion(): boolean {
  return typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

export default function FeatureGuideContent({ data, printTitle = '機能ガイド' }: FeatureGuideContentProps) {
  const [mode, setMode] = useState<GuideViewMode>('list');
  const [query, setQuery] = useState('');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  // 「くわしく」を最初から開いて見せるかは data が決める。ここには「最初の状態から切り替えたカード」を入れる
  const [detailFlipped, setDetailFlipped] = useState<Set<string>>(new Set());
  // 印刷中か。category があるときは、その分類だけを印刷する
  const [printing, setPrinting] = useState<{ category: GuideCategoryId | null } | null>(null);
  const [sheet, setSheet] = useState<'closed' | 'open' | 'closing'>('closed');
  const [activeCategory, setActiveCategory] = useState<GuideCategoryId | null>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const lastTriggerRef = useRef<HTMLElement | null>(null);

  const { categories, detailOpenByDefault } = data;
  // 早見表が無い内容に変わったときは一覧に戻す
  const activeMode: GuideViewMode = mode === 'requests' && !data.requests ? 'list' : mode;

  const cards = useMemo(() => filterViewCards(data.cards, { query }), [data.cards, query]);
  const groups = useMemo(() => groupViewCards(categories, cards), [categories, cards]);
  const total = data.cards.length;
  const cardById = useMemo(() => new Map(data.cards.map((c) => [c.id, c])), [data.cards]);
  const goals = useMemo(
    () => data.goals.map((goal) => ({ goal, cards: goal.cardIds.map((id) => cardById.get(id)).filter((c): c is GuideViewCard => !!c) })).filter((g) => g.cards.length > 0),
    [data.goals, cardById]
  );
  const requests = useMemo(() => filterViewRequests(data.requests ?? [], query), [data.requests, query]);

  // 右に出す機能。選んだものが（内容の切り替え・検索で）見えなくなったときは、一覧の先頭にする
  const picked = selectedId ? cardById.get(selectedId) : undefined;
  const selected: GuideViewCard | null =
    activeMode === 'list' ? (picked && cards.some((c) => c.id === picked.id) ? picked : (cards[0] ?? null)) : (picked ?? data.cards[0] ?? null);
  const categoryLabel = (id: GuideCategoryId) => categories.find((c) => c.id === id)?.label ?? '';

  // 印刷: 印刷用の一覧を描いたあとで、ブラウザの印刷を開く。終わったら元に戻す
  useEffect(() => {
    if (!printing) return;
    const root = document.documentElement;
    root.classList.add('guide-print');
    const done = () => setPrinting(null);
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

  const closeSheet = useCallback(() => {
    setSheet((prev) => (prev === 'open' ? 'closing' : prev));
  }, []);

  // シート: 閉じる動きが終わってから片付け、押したボタンにフォーカスを戻す
  useEffect(() => {
    if (sheet !== 'closing') return;
    const timer = window.setTimeout(
      () => {
        setSheet('closed');
        lastTriggerRef.current?.focus?.();
      },
      prefersReducedMotion() ? 0 : SHEET_CLOSE_MS
    );
    return () => window.clearTimeout(timer);
  }, [sheet]);

  // シート: Esc で閉じる。幅が広がって右の欄が出たら片付ける
  useEffect(() => {
    if (sheet === 'closed') return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') closeSheet();
    };
    const onResize = () => {
      const width = rootRef.current?.clientWidth ?? 0;
      if (width >= SHEET_BELOW_PX) setSheet('closed');
    };
    window.addEventListener('keydown', onKey);
    window.addEventListener('resize', onResize);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('resize', onResize);
    };
  }, [sheet, closeSheet]);

  // 目次の現在地: いま画面の上のほうにある分類を追いかける
  const groupKey = groups.map((g) => g.category.id).join('|');
  useEffect(() => {
    if (activeMode !== 'list' || typeof IntersectionObserver === 'undefined') return;
    const root = rootRef.current;
    if (!root) return;
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) setActiveCategory((entry.target as HTMLElement).dataset.category as GuideCategoryId);
        }
      },
      { rootMargin: '-15% 0px -70% 0px' }
    );
    root.querySelectorAll('[data-slot="feature-guide-section"]').forEach((el) => observer.observe(el));
    return () => observer.disconnect();
  }, [activeMode, groupKey]);
  const currentCategory = activeCategory && groups.some((g) => g.category.id === activeCategory) ? activeCategory : (groups[0]?.category.id ?? null);

  /** 機能を選ぶ: 右の欄に出す。幅が狭くて右の欄が無いときは、下からのシートで見せる */
  const select = (cardId: string, trigger?: HTMLElement | null) => {
    setSelectedId(cardId);
    const width = rootRef.current?.clientWidth ?? 0;
    if (width > 0 && width < SHEET_BELOW_PX) {
      lastTriggerRef.current = trigger ?? null;
      setSheet('open');
    }
  };

  const jumpToCategory = (id: GuideCategoryId) => {
    setActiveCategory(id);
    rootRef.current?.querySelector(`[data-category="${id}"]`)?.scrollIntoView({ behavior: prefersReducedMotion() ? 'auto' : 'smooth', block: 'start' });
  };

  const renderItem = (card: GuideViewCard, keyPrefix = '') => (
    <GuideCardItem key={keyPrefix + card.id} card={card} current={selected?.id === card.id} onSelect={(el) => select(card.id, el)} />
  );

  const modes: { id: GuideViewMode; label: string }[] = [
    { id: 'list', label: '機能の一覧' },
    { id: 'goals', label: 'やりたいことから探す' },
    ...(data.requests ? [{ id: 'requests' as const, label: '対応できるかの早見表' }] : []),
  ];

  // 印刷するのは、分類を指定したときはその分類、一覧を言葉で絞り込んでいるときはそのカード、それ以外はすべて。
  // 早見表は、絞り込んでいないときだけ付ける
  const printCategory = printing?.category ?? null;
  const printFiltered = printCategory !== null || (activeMode === 'list' && query.trim() !== '');
  const printCards = printCategory ? data.cards.filter((c) => c.category === printCategory) : activeMode === 'list' ? cards : data.cards;
  const printRequests = !printFiltered && data.requests ? data.requests : [];

  const detailOpenFor = (card: GuideViewCard) => (detailFlipped.has(card.id) ? !detailOpenByDefault : detailOpenByDefault);
  const paneBody = selected && (
    <GuideCardBody
      card={selected}
      categoryLabel={categoryLabel(selected.category)}
      detailOpen={detailOpenFor(selected)}
      onToggleDetail={() => setDetailFlipped((prev) => toggled(prev, selected.id))}
    />
  );

  const showNav = activeMode === 'list' && groups.length > 0;
  const gridClass = showNav
    ? 'grid-cols-1 @[46rem]:grid-cols-[minmax(0,1fr)_minmax(20rem,min(38%,40rem))] @[64rem]:grid-cols-[12.5rem_minmax(0,1fr)_minmax(21rem,min(36%,40rem))]'
    : 'grid-cols-1 @[46rem]:grid-cols-[minmax(0,1fr)_minmax(20rem,min(38%,40rem))]';

  return (
    <div ref={rootRef} className="@container" data-slot="feature-guide-content">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-3">
        <GuidePillTabs items={modes} value={activeMode} onChange={setMode} label="探し方" />
        {activeMode !== 'goals' && (
          <div className="relative min-w-[16rem] flex-1 @[64rem]:max-w-3xl">
            <Search className="pointer-events-none absolute left-4 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
            <Input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={activeMode === 'requests' ? '要望の言葉で探す（例: 決済、スタッフ）' : '機能の名前や、やりたいことで探す（例: キャンセル、誕生月）'}
              className="h-12 rounded-xl bg-card pl-11 pr-10 text-base"
              aria-label={activeMode === 'requests' ? '要望を探す' : '機能を探す'}
            />
            {query && (
              <button type="button" onClick={() => setQuery('')} className="absolute right-2 top-1/2 -translate-y-1/2 rounded p-2 text-muted-foreground hover:text-foreground" aria-label="検索の言葉を消す">
                <X className="h-4 w-4" />
              </button>
            )}
          </div>
        )}
        <Button type="button" variant="outline" size="sm" className="ml-auto" onClick={() => setPrinting({ category: null })} disabled={!!printing || printCards.length === 0}>
          <Printer className="mr-1 h-4 w-4" aria-hidden="true" />
          印刷・PDF にする
        </Button>
      </div>

      {/* 幅が狭いときの目次（押すと、その分類へ移る） */}
      {showNav && (
        <div className={`guide-no-scrollbar sticky ${STICKY_TOP} z-10 -mx-1 mt-4 flex gap-2 overflow-x-auto bg-background/95 px-1 py-2 backdrop-blur @[64rem]:hidden`} data-slot="feature-guide-chips">
          {groups.map(({ category: cat }) => (
            <button
              key={cat.id}
              type="button"
              onClick={() => jumpToCategory(cat.id)}
              aria-current={currentCategory === cat.id ? 'true' : undefined}
              className={`whitespace-nowrap rounded-full border px-3 py-1.5 text-xs transition-colors duration-150 ${
                currentCategory === cat.id ? 'border-foreground bg-foreground text-background' : 'bg-card text-foreground hover:bg-muted'
              }`}
            >
              {cat.label}
            </button>
          ))}
        </div>
      )}

      <div className={`mt-4 grid items-start gap-x-6 gap-y-4 @[64rem]:mt-6 @[64rem]:gap-x-8 ${gridClass}`}>
        {showNav && <GuideCategoryNav groups={groups} current={currentCategory} onJump={jumpToCategory} />}

        <div className="min-w-0">
          {activeMode === 'list' && (
            <>
              <p className="mb-3 text-sm text-muted-foreground">{cards.length === total ? `${total} 件の機能` : `${total} 件中 ${cards.length} 件`}</p>
              {groups.length === 0 && <EmptyNote text="当てはまる機能が見つかりませんでした。言葉を短くしてみてください。" />}
              <div className="space-y-8">
                {groups.map(({ category: cat, cards: list }) => (
                  <section key={cat.id} data-slot="feature-guide-section" data-category={cat.id} className={SECTION_SCROLL_MARGIN}>
                    <div className="flex items-start gap-3">
                      <div className="min-w-0 flex-1">
                        <h2 className="text-lg font-bold tracking-wide">
                          {cat.label}
                          <span className="ml-2 text-xs font-normal text-muted-foreground">{list.length} 件</span>
                        </h2>
                        <p className="text-xs text-muted-foreground">{cat.description}</p>
                      </div>
                      <button
                        type="button"
                        onClick={() => setPrinting({ category: cat.id })}
                        disabled={!!printing}
                        className="shrink-0 rounded-md p-2 text-muted-foreground transition-colors duration-150 hover:bg-muted hover:text-foreground"
                        aria-label={`「${cat.label}」だけを印刷・PDF にする`}
                        title="この分類だけを印刷・PDF にする"
                      >
                        <Printer className="h-4 w-4" aria-hidden="true" />
                      </button>
                    </div>
                    <div className="mt-2 grid grid-cols-[repeat(auto-fill,minmax(min(100%,19rem),1fr))] gap-2">{list.map((card) => renderItem(card))}</div>
                  </section>
                ))}
              </div>
            </>
          )}

          {activeMode === 'goals' && (
            <div className="space-y-7">
              <p className="text-sm text-muted-foreground">お店の悩みや、やりたいことから、効く機能を探せます。上にある機能から見てください。</p>
              {goals.map(({ goal, cards: list }) => (
                <section key={goal.id} data-slot="feature-guide-goal">
                  <h2 className="text-base font-bold">{goal.label}</h2>
                  <div className="mt-2 grid grid-cols-[repeat(auto-fill,minmax(min(100%,19rem),1fr))] gap-2">{list.map((card) => renderItem(card, `${goal.id}:`))}</div>
                </section>
              ))}
            </div>
          )}

          {activeMode === 'requests' && (
            <div>
              <p className="mb-3 text-sm text-muted-foreground">店舗からよく出る要望に、その場で答えるための一覧です。「いまはできない」は、対応するには開発が必要なものです。</p>
              {requests.length === 0 && <EmptyNote text="当てはまる要望が見つかりませんでした。言葉を短くしてみてください。" />}
              <div className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,24rem),1fr))] items-start gap-2">
                {requests.map((req) => (
                  <div key={req.id} className="rounded-xl bg-card p-4" data-slot="feature-guide-request">
                    <div className="flex flex-wrap items-start gap-2">
                      <span className={`shrink-0 rounded-full px-2 py-0.5 text-xs font-semibold ${VERDICT_CLASS[req.verdict]}`}>{req.verdictLabel}</span>
                      <h3 className="min-w-0 flex-1 text-sm font-semibold">{req.request}</h3>
                    </div>
                    <p className="mt-2 text-sm">{req.answer}</p>
                    <div className="mt-3 flex flex-wrap items-center gap-2">
                      <span className="text-xs text-muted-foreground">関係する機能:</span>
                      {req.cardIds.map((id) => {
                        const card = cardById.get(id);
                        if (!card) return null;
                        return (
                          <button
                            key={id}
                            type="button"
                            onClick={(e) => select(id, e.currentTarget)}
                            aria-current={selected?.id === id ? 'true' : undefined}
                            className="rounded-md border px-2 py-0.5 text-xs text-primary underline-offset-2 hover:underline aria-[current=true]:border-primary aria-[current=true]:bg-primary/10"
                          >
                            {card.title}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>

        {/* 右の欄: 選んだ機能の内容（幅が狭いときは出さず、下のシートで見せる） */}
        <aside
          className={`sticky ${STICKY_TOP} hidden max-h-[calc(100dvh-var(--guide-top,1rem)-var(--guide-bottom,1rem))] overflow-y-auto overscroll-contain rounded-2xl bg-card p-5 @[46rem]:block @[64rem]:p-6`}
          data-slot="feature-guide-pane"
          aria-label="選んだ機能の内容"
        >
          {selected ? (
            <div key={selected.id} className="guide-pane-in">
              {paneBody}
            </div>
          ) : (
            <p className="py-10 text-center text-sm text-muted-foreground">機能を選ぶと、ここに内容が出ます。</p>
          )}
        </aside>
      </div>

      {sheet !== 'closed' &&
        selected &&
        typeof document !== 'undefined' &&
        createPortal(
          <div className="store-admin-bg fixed inset-0 z-[70]" data-slot="feature-guide-sheet" data-state={sheet}>
            <div className="guide-sheet-backdrop absolute inset-0 bg-black/40" onClick={closeSheet} aria-hidden="true" />
            <div role="dialog" aria-modal="true" aria-label={selected.title} className="guide-sheet-panel absolute inset-x-0 bottom-0 flex max-h-[88dvh] flex-col rounded-t-3xl bg-card shadow-2xl">
              <div className="flex shrink-0 items-center justify-between px-5 pt-3">
                <span className="mx-auto h-1 w-10 rounded-full bg-muted-foreground/30" aria-hidden="true" />
                <button type="button" onClick={closeSheet} autoFocus className="-mr-2 rounded-full p-2 text-muted-foreground hover:bg-muted hover:text-foreground" aria-label="閉じる">
                  <X className="h-5 w-5" />
                </button>
              </div>
              <div className="overflow-y-auto overscroll-contain px-5 pb-[calc(1.5rem+env(safe-area-inset-bottom))]">{paneBody}</div>
            </div>
          </div>,
          document.body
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
  return <div className="rounded-xl border border-dashed p-8 text-center text-sm text-muted-foreground">{text}</div>;
}

/** 左の目次（幅が広いときだけ）。現在地の線が、いま見ている分類へすべって移る */
function GuideCategoryNav({
  groups,
  current,
  onJump,
}: {
  groups: { category: GuideCategory; cards: GuideViewCard[] }[];
  current: GuideCategoryId | null;
  onJump: (id: GuideCategoryId) => void;
}) {
  const navRef = useRef<HTMLElement>(null);
  const [mark, setMark] = useState<{ y: number; h: number } | null>(null);
  const key = groups.map((g) => g.category.id).join('|');

  useEffect(() => {
    const active = navRef.current?.querySelector<HTMLElement>('[aria-current="true"]');
    if (!active || active.offsetHeight === 0) return;
    setMark({ y: active.offsetTop, h: active.offsetHeight });
  }, [current, key]);

  return (
    <nav ref={navRef} aria-label="分類" className={`sticky ${STICKY_TOP} hidden border-l-2 border-border @[64rem]:block`} data-slot="feature-guide-nav">
      {mark && <span aria-hidden="true" className="guide-mark-move absolute -left-0.5 top-0 w-0.5 bg-primary" style={{ height: mark.h, transform: `translateY(${mark.y}px)` }} />}
      {groups.map(({ category: cat, cards }) => (
        <a
          key={cat.id}
          href={`#guide-${cat.id}`}
          onClick={(e) => {
            e.preventDefault();
            onJump(cat.id);
          }}
          aria-current={current === cat.id ? 'true' : undefined}
          className="flex items-baseline justify-between gap-2 py-1.5 pl-3 pr-1 text-sm text-muted-foreground transition-colors duration-150 hover:text-foreground aria-[current=true]:font-semibold aria-[current=true]:text-foreground"
        >
          <span>{cat.label}</span>
          <span className="text-xs font-normal tabular-nums text-muted-foreground">{cards.length}</span>
        </a>
      ))}
    </nav>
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
 * 画面では、押すと別のタブで大きく開く。その機能を選んだときに初めて読み込む。
 * framed = スマホの画面を、スマホの形の枠に入れて見せる（画面だけ。印刷では付けない）
 */
function GuideImages({ images, linked = true, framed = false }: { images: GuideImage[]; linked?: boolean; framed?: boolean }) {
  return (
    <div className="guide-images flex flex-wrap items-start gap-3" data-slot="feature-guide-images">
      {images.map((image) => {
        const phone = image.frame === 'phone';
        const img = (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={image.src}
            alt={image.alt}
            loading="lazy"
            decoding="async"
            className={framed && phone ? 'block h-auto w-full rounded-[1.25rem] border-[5px] border-foreground bg-white' : 'block h-auto w-full rounded-md border bg-white'}
          />
        );
        return (
          <figure key={image.src} className={phone ? 'guide-image-phone w-full max-w-[220px]' : 'guide-image-screen w-full max-w-2xl'}>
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

/** 一覧の 1 件（ひとことで）。押すと、その機能の内容を右の欄（狭いときはシート）に出す */
function GuideCardItem({ card, current, onSelect }: { card: GuideViewCard; current: boolean; onSelect: (el: HTMLElement) => void }) {
  const image = card.images?.[0];
  const ImageIcon = image?.frame === 'phone' ? Smartphone : Monitor;
  return (
    <div data-slot="feature-guide-card">
      <button
        type="button"
        onClick={(e) => onSelect(e.currentTarget)}
        aria-current={current ? 'true' : undefined}
        className="guide-item flex h-full w-full items-start gap-3 rounded-xl bg-card p-3.5 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="text-sm font-semibold">{card.title}</h3>
            {card.operatorNote && (
              <Badge variant="secondary" className="text-[10px]">
                {card.operatorNote}
              </Badge>
            )}
          </div>
          <p className="mt-1 line-clamp-2 text-[13px] leading-relaxed text-muted-foreground">{card.summary}</p>
        </div>
        {image && <ImageIcon className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" aria-label="画面の画像あり" />}
      </button>
    </div>
  );
}

interface GuideCardBodyProps {
  card: GuideViewCard;
  categoryLabel: string;
  detailOpen: boolean;
  onToggleDetail: () => void;
}

/** 選んだ機能の内容（右の欄と、下からのシートで共通）: できること → 注意 → 画像 → くわしく */
function GuideCardBody({ card, categoryLabel, detailOpen, onToggleDetail }: GuideCardBodyProps) {
  const detail = card.detail;
  return (
    <div className="space-y-4 text-sm">
      <div>
        <p className="text-xs text-muted-foreground">{categoryLabel}</p>
        <div className="mt-0.5 flex flex-wrap items-center gap-2">
          <h2 className="text-xl font-bold leading-snug tracking-wide">{card.title}</h2>
          {card.operatorNote && (
            <Badge variant="secondary" className="text-[10px]">
              {card.operatorNote}
            </Badge>
          )}
        </div>
        <p className="mt-1.5 text-muted-foreground">{card.summary}</p>
      </div>
      <BulletList title="できること" lines={card.can} />
      {card.notes && card.notes.length > 0 && (
        <div className="rounded-lg bg-amber-50 p-3 text-amber-900 dark:bg-amber-950/40 dark:text-amber-100">
          <BulletList title="できないこと・注意" lines={card.notes} />
        </div>
      )}
      {card.images && card.images.length > 0 && <GuideImages images={card.images} framed />}
      {card.fitFor && (
        <p>
          <span className="text-xs font-semibold">こんな店舗に: </span>
          {card.fitFor}
        </p>
      )}
      {detail?.pitch && (
        <div className="rounded-lg bg-sky-50 p-3 text-sky-950 dark:bg-sky-950/40 dark:text-sky-100">
          <p className="mb-1 text-xs font-semibold">商談での伝え方（下書き）</p>
          <p>{detail.pitch}</p>
        </div>
      )}
      {detail?.trigger && (
        <div className="rounded-lg bg-violet-50 p-3 text-violet-950 dark:bg-violet-950/40 dark:text-violet-100">
          <p className="mb-1 text-xs font-semibold">提案のきっかけ（下書き）</p>
          <p>{detail.trigger}</p>
        </div>
      )}
      {detail && (
        <div className="border-t pt-1">
          <button type="button" onClick={onToggleDetail} aria-expanded={detailOpen} className="flex w-full items-center justify-between gap-2 py-2 text-left text-xs font-semibold">
            くわしく（設定の場所・細かい決まり）
            <ChevronDown className={`h-4 w-4 shrink-0 text-muted-foreground transition-transform duration-200 ${detailOpen ? 'rotate-180' : ''}`} />
          </button>
          {detailOpen && (
            <div className="guide-fold-in">
              <div className="space-y-3 overflow-hidden pb-1">
                <DetailBody detail={detail} />
              </div>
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
