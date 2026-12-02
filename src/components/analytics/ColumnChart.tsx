'use client';

/**
 * 分析の縦の棒グラフ（月ごと・日ごと・時間帯ごとなど、順番に意味のある並び）
 *
 * - 系列は 1 つ。欄の幅を測って、その幅で描く（拡大・縮小しないので、文字と棒の太さが変わらない）
 * - グラフは欄の上に浮かせて置く（absolute）。グラフの幅が欄を押し広げると、狭い画面で測った幅が元に戻らなくなるため
 * - 棒に重ねる（スマホは押す）と、その棒の名前と数字を出す
 * - 画面を読み上げる人には、下の表で同じ内容を伝える
 */
import { useEffect, useRef, useState } from 'react';
import { axisTicks, labelStep, niceAxisMax } from '@/lib/analytics-chart';

/** 白い面に対して 3:1 以上ある濃いオレンジ（ダッシュボードの棒グラフと同じ） */
export const CHART_COLOR = '#d96c0b';
const PAD_BOTTOM = 22;
const PAD_TOP = 10;

export interface ColumnChartItem {
  /** 横軸に出す短い名前（例: 1月 / 12/5 / 14時） */
  label: string;
  /** 重ねたときに出す名前（省略時は label） */
  title?: string;
  value: number;
}

interface ColumnChartProps {
  items: ColumnChartItem[];
  ariaLabel: string;
  /** 数字の書き方（重ねたとき・読み上げ用の表） */
  formatValue?: (value: number) => string;
  /** 縦軸の目盛りの書き方 */
  formatAxis?: (value: number) => string;
  height?: number;
  /** 縦軸の数字の幅（px）。金額など長い目盛りのときに広げる */
  axisWidth?: number;
}

export default function ColumnChart({ items, ariaLabel, formatValue = (v) => `${v} 件`, formatAxis = (v) => String(v), height = 220, axisWidth = 30 }: ColumnChartProps) {
  const boxRef = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  const [hover, setHover] = useState<number | null>(null);

  useEffect(() => {
    const box = boxRef.current;
    if (!box) return;
    const measure = () => setWidth(box.clientWidth);
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(measure);
    observer.observe(box);
    return () => observer.disconnect();
  }, []);

  if (items.length === 0) return <p className="py-6 text-center text-sm text-muted-foreground">データがありません</p>;

  const w = Math.max(240, width || 560);
  const max = niceAxisMax(Math.max(0, ...items.map((i) => i.value)));
  const band = (w - axisWidth) / items.length;
  const bar = Math.max(3, Math.min(24, band - 2));
  const radius = Math.min(4, bar / 2);
  const y = (v: number) => PAD_TOP + (height - PAD_TOP - PAD_BOTTOM) * (1 - v / max);
  const base = y(0);
  // 横軸のラベルの幅の目安（英数字は細い）。いちばん多い長さで決める（先頭だけ「26年1月」のように長くても、間引きすぎない）
  const widths = items.map((i) => Array.from(i.label).reduce((sum, ch) => sum + (ch.charCodeAt(0) < 128 ? 6.5 : 11), 0)).sort((p, q) => p - q);
  const step = labelStep(items.length, w - axisWidth, widths[Math.floor(widths.length / 2)] + 12);
  const active = hover !== null && hover < items.length ? hover : null;

  return (
    <div data-slot="analytics-column-chart">
      <div ref={boxRef} className="relative w-full" style={{ height }} onPointerLeave={() => setHover(null)}>
        {/* 幅を測り直すまでのあいだも、となりの欄にはみ出さないように切り取る */}
        <div className="absolute inset-0 overflow-hidden">
        <svg width={w} height={height} viewBox={`0 0 ${w} ${height}`} role="img" aria-label={ariaLabel} className="block">
          {axisTicks(max).map((v) => (
            <g key={v}>
              <line x1={axisWidth} x2={w} y1={y(v)} y2={y(v)} stroke="hsl(var(--border))" />
              <text x={axisWidth - 6} y={y(v) + 4} textAnchor="end" fontSize="11" fill="hsl(var(--muted-foreground))">
                {formatAxis(v)}
              </text>
            </g>
          ))}
          {items.map((item, i) => {
            const x = axisWidth + band * i + (band - bar) / 2;
            const top = Math.min(y(item.value), base - 2 * radius);
            return (
              <g key={i}>
                {item.value > 0 && (
                  <path
                    d={`M${x} ${base}V${top + radius}a${radius} ${radius} 0 0 1 ${radius}-${radius}h${bar - 2 * radius}a${radius} ${radius} 0 0 1 ${radius} ${radius}V${base}z`}
                    fill={CHART_COLOR}
                    opacity={active === null || active === i ? 1 : 0.55}
                  />
                )}
                {i % step === 0 && (
                  <text x={x + bar / 2} y={height - 5} textAnchor="middle" fontSize="11" fill="hsl(var(--muted-foreground))">
                    {item.label}
                  </text>
                )}
                <rect x={axisWidth + band * i} y={0} width={band} height={height} fill="transparent" onPointerEnter={() => setHover(i)} onPointerDown={() => setHover(i)} />
              </g>
            );
          })}
        </svg>
        </div>
        {active !== null && (
          <div
            className="pointer-events-none absolute top-0 -translate-x-1/2 -translate-y-full whitespace-nowrap rounded-lg bg-foreground px-2.5 py-1 text-xs text-background"
            style={{ left: Math.min(w - 50, Math.max(50, axisWidth + band * active + band / 2)) }}
            data-slot="analytics-chart-tip"
          >
            {items[active].title ?? items[active].label}　{formatValue(items[active].value)}
          </div>
        )}
      </div>
      <table className="sr-only">
        <caption>{ariaLabel}</caption>
        <tbody>
          {items.map((item, i) => (
            <tr key={i}>
              <th scope="row">{item.title ?? item.label}</th>
              <td>{formatValue(item.value)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
