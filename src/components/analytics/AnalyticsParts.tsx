'use client';

/**
 * 分析の画面で共通に使う部品（欄・切り替え・順位の横棒・割合の一覧・数字のタイル）
 */
import type { ReactNode } from 'react';
import { CHART_COLOR } from '@/components/analytics/ColumnChart';
import type { ShareRow, TopRow } from '@/lib/analytics-chart';

const EMPTY = <p className="py-6 text-center text-sm text-muted-foreground">データがありません</p>;

/** 欄（白い面）。灰色の背景のページでも、白い背景のページでも境目が分かるように細い線を付ける */
export function AnalyticsCard({ title, hint, aside, children, slot }: { title: string; hint?: string; aside?: ReactNode; children: ReactNode; slot?: string }) {
  return (
    <section data-slot={slot ?? 'analytics-card'} className="min-w-0 rounded-2xl bg-card p-4 ring-1 ring-black/[0.06] sm:p-5">
      <div className="mb-3 flex flex-wrap items-start justify-between gap-x-3 gap-y-2">
        <div className="min-w-0">
          <h3 className="text-[15px] font-semibold">{title}</h3>
          {hint && <p className="text-xs text-muted-foreground">{hint}</p>}
        </div>
        {aside}
      </div>
      {children}
    </section>
  );
}

/** 欄の中の小さな切り替え（例: 予約数 / 売上） */
export function SegToggle<T extends string>({ items, value, onChange, label }: { items: Array<{ id: T; label: string }>; value: T; onChange: (id: T) => void; label: string }) {
  return (
    <div role="group" aria-label={label} className="inline-flex shrink-0 rounded-full bg-muted p-[3px]">
      {items.map((item) => {
        const active = item.id === value;
        return (
          <button
            key={item.id}
            type="button"
            aria-pressed={active}
            onClick={() => onChange(item.id)}
            className={`whitespace-nowrap rounded-full px-3 py-1 text-xs transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
              active ? 'bg-card font-semibold text-foreground shadow-sm' : 'text-muted-foreground hover:text-foreground'
            }`}
          >
            {item.label}
          </button>
        );
      })}
    </div>
  );
}

/** 順位の横棒（多い順の一覧。名前・棒・数字・割合） */
export function RankBars<T>({ rows, getLabel, formatValue }: { rows: TopRow<T>[]; getLabel: (row: T) => string; formatValue: (value: number) => string }) {
  if (rows.length === 0) return EMPTY;
  const max = Math.max(...rows.map((r) => r.value), 1);
  return (
    <ul className="space-y-2.5" data-slot="analytics-rank-bars">
      {rows.map((r, i) => {
        const label = getLabel(r.row);
        return (
          <li key={i} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1 text-[13px]">
            <span className="truncate" title={label}>
              {label}
            </span>
            <span className="whitespace-nowrap tabular-nums">
              <span className="font-semibold">{formatValue(r.value)}</span>
              <span className="ml-2 inline-block w-9 text-right text-xs text-muted-foreground">{r.percent}%</span>
            </span>
            <span className="col-span-2 block h-2.5 overflow-hidden rounded-r bg-muted/70">
              <span className="block h-full rounded-r" style={{ width: `${Math.max(1, (r.value / max) * 100)}%`, background: CHART_COLOR }} />
            </span>
          </li>
        );
      })}
    </ul>
  );
}

/** 割合の一覧（名前・件数・割合と、全体に対する長さの棒） */
export function ShareList({ rows, unit, getLabel = (label) => label }: { rows: ShareRow[]; unit: string; getLabel?: (label: string) => string }) {
  if (rows.length === 0) return EMPTY;
  return (
    <ul className="space-y-3" data-slot="analytics-share-list">
      {rows.map((r) => (
        <li key={r.label} className="grid grid-cols-[minmax(0,1fr)_auto] gap-x-3 gap-y-1 text-[13px]">
          <span className="truncate">{getLabel(r.label)}</span>
          <span className="whitespace-nowrap tabular-nums">
            <span className="font-semibold">
              {r.count}
              {unit}
            </span>
            <span className="ml-2 inline-block w-9 text-right text-xs text-muted-foreground">{r.percent}%</span>
          </span>
          <span className="col-span-2 block h-2 overflow-hidden rounded-full bg-muted/70">
            <span className="block h-full rounded-full" style={{ width: `${r.percent}%`, background: CHART_COLOR }} />
          </span>
        </li>
      ))}
    </ul>
  );
}

/** 上の数字のタイル */
export function AnalyticsStat({ label, value, unit, note }: { label: string; value: string; unit?: string; note?: string }) {
  return (
    <div className="min-w-0 rounded-2xl bg-card px-4 py-3 ring-1 ring-black/[0.06]" data-slot="analytics-stat">
      <p className="truncate text-xs text-muted-foreground">{label}</p>
      <p className="truncate text-[22px] font-bold leading-snug tabular-nums sm:text-[26px]">
        {value}
        {unit && <span className="ml-0.5 text-[13px] font-semibold">{unit}</span>}
      </p>
      <p className="min-h-4 truncate text-xs text-muted-foreground">{note ?? ''}</p>
    </div>
  );
}
