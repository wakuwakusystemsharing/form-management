'use client';

/**
 * 機能ガイドの切り替え（選んだ所へ、白い背景がすべって移る）
 *
 * - 探し方（機能の一覧 / やりたいことから探す / 早見表）と、読み手の切り替えで使う
 * - 背景の位置は、選ばれているボタンの位置と幅を測って決める。最初の 1 回は動かさずに置く
 */
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';

const useIsoLayoutEffect = typeof window === 'undefined' ? useEffect : useLayoutEffect;

interface GuidePillTabsProps<T extends string> {
  items: { id: T; label: string }[];
  value: T;
  onChange: (id: T) => void;
  label: string;
  /** tab = 表示を切り替える / toggle = 設定を選ぶ（aria-pressed） */
  kind?: 'tab' | 'toggle';
  className?: string;
}

export default function GuidePillTabs<T extends string>({ items, value, onChange, label, kind = 'tab', className = '' }: GuidePillTabsProps<T>) {
  const boxRef = useRef<HTMLDivElement>(null);
  const [pill, setPill] = useState<{ x: number; w: number } | null>(null);
  const [ready, setReady] = useState(false);
  const itemsKey = items.map((i) => i.id).join('|');

  const measure = useCallback(() => {
    const active = boxRef.current?.querySelector<HTMLElement>('[data-active="true"]');
    if (!active || active.offsetWidth === 0) return;
    setPill((prev) => (prev && prev.x === active.offsetLeft && prev.w === active.offsetWidth ? prev : { x: active.offsetLeft, w: active.offsetWidth }));
  }, []);

  useIsoLayoutEffect(() => {
    measure();
  }, [measure, value, itemsKey]);

  useEffect(() => {
    // 置いたあとの 1 こま目から、動きを付ける
    const frame = window.requestAnimationFrame(() => setReady(true));
    const box = boxRef.current;
    let observer: ResizeObserver | null = null;
    if (box && typeof ResizeObserver !== 'undefined') {
      observer = new ResizeObserver(measure);
      observer.observe(box);
    }
    return () => {
      window.cancelAnimationFrame(frame);
      observer?.disconnect();
    };
  }, [measure]);

  return (
    <div
      ref={boxRef}
      role={kind === 'tab' ? 'tablist' : 'group'}
      aria-label={label}
      className={`guide-no-scrollbar relative inline-flex max-w-full overflow-x-auto rounded-full border bg-muted/60 p-1 ${className}`}
    >
      {pill && (
        <span
          aria-hidden="true"
          className={`pointer-events-none absolute bottom-1 left-0 top-1 rounded-full bg-card shadow-sm ${ready ? 'guide-pill-move' : ''}`}
          style={{ width: pill.w, transform: `translateX(${pill.x}px)` }}
        />
      )}
      {items.map((item) => {
        const active = item.id === value;
        return (
          <button
            key={item.id}
            type="button"
            {...(kind === 'tab' ? { role: 'tab', 'aria-selected': active } : { 'aria-pressed': active })}
            data-active={active}
            onClick={() => onChange(item.id)}
            className={`relative z-[1] whitespace-nowrap rounded-full px-4 py-1.5 text-sm transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
              active ? 'font-semibold text-foreground' : 'text-muted-foreground hover:text-foreground'
            } ${!pill && active ? 'bg-card shadow-sm' : ''}`}
          >
            {item.label}
          </button>
        );
      })}
    </div>
  );
}
