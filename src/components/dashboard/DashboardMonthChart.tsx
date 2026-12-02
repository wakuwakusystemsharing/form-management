'use client';

/**
 * ダッシュボードの「日ごとの予約数」（その月の 1 日 〜 月末の棒グラフ）
 *
 * - 系列は 1 つ。今日までは濃い色、これからの予約は薄い色（凡例で説明する）
 * - 欄の幅を測って、その幅で描く（拡大・縮小しないので、文字と棒の太さが変わらない）
 * - 棒に重ねると「12/5 3 件」を出す。画面を読み上げる人には、下の表で同じ内容を伝える
 */
import { useEffect, useRef, useState } from 'react';

/** 白い面に対して 3:1 以上ある濃いオレンジ（今日まで）と、その薄い色（これから） */
const COLOR_PAST = '#d96c0b';
const COLOR_FUTURE = '#f3c79a';
const HEIGHT = 120;
const PAD_LEFT = 22;
const PAD_BOTTOM = 18;
const PAD_TOP = 8;

function niceMax(v: number): number {
  if (v <= 4) return 4;
  if (v <= 10) return 10;
  return Math.ceil(v / 10) * 10;
}

export default function DashboardMonthChart({ month, daily, today }: { month: string; daily: number[]; today: number }) {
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

  const mon = Number(month.slice(5, 7));
  const w = Math.max(240, width || 480);
  const max = niceMax(Math.max(0, ...daily));
  const band = (w - PAD_LEFT) / Math.max(1, daily.length);
  const bar = Math.max(3, Math.min(20, band - 2));
  const radius = Math.min(4, bar / 2);
  const y = (v: number) => PAD_TOP + (HEIGHT - PAD_TOP - PAD_BOTTOM) * (1 - v / max);
  const base = y(0);

  return (
    <div data-slot="dashboard-chart">
      <div ref={boxRef} className="relative" onPointerLeave={() => setHover(null)}>
        <svg width={w} height={HEIGHT} viewBox={`0 0 ${w} ${HEIGHT}`} role="img" aria-label={`${mon} 月の日ごとの予約数`} className="block overflow-visible">
          {[0, max / 2, max].map((v) => (
            <g key={v}>
              <line x1={PAD_LEFT} x2={w} y1={y(v)} y2={y(v)} stroke="hsl(var(--border))" />
              <text x={PAD_LEFT - 6} y={y(v) + 4} textAnchor="end" fontSize="11" fill="hsl(var(--muted-foreground))">
                {v}
              </text>
            </g>
          ))}
          {daily.map((v, i) => {
            const d = i + 1;
            const x = PAD_LEFT + band * i + (band - bar) / 2;
            const top = y(v);
            return (
              <g key={d}>
                {v > 0 && (
                  <path
                    d={`M${x} ${base}V${top + radius}a${radius} ${radius} 0 0 1 ${radius}-${radius}h${bar - 2 * radius}a${radius} ${radius} 0 0 1 ${radius} ${radius}V${base}z`}
                    fill={d <= today ? COLOR_PAST : COLOR_FUTURE}
                    opacity={hover === null || hover === d ? 1 : 0.55}
                  />
                )}
                {(d === 1 || d % 5 === 0) && (
                  <text x={x + bar / 2} y={HEIGHT - 4} textAnchor="middle" fontSize="11" fill="hsl(var(--muted-foreground))">
                    {d}
                  </text>
                )}
                {d === today && <circle cx={x + bar / 2} cy={base + 4} r={2} fill="hsl(var(--foreground))" />}
                <rect x={PAD_LEFT + band * i} y={0} width={band} height={HEIGHT} fill="transparent" onPointerEnter={() => setHover(d)} onPointerDown={() => setHover(d)} />
              </g>
            );
          })}
        </svg>
        {hover !== null && (
          <div
            className="pointer-events-none absolute top-0 -translate-x-1/2 -translate-y-full whitespace-nowrap rounded-lg bg-foreground px-2.5 py-1 text-xs text-background"
            style={{ left: Math.min(w - 40, Math.max(40, PAD_LEFT + band * (hover - 1) + band / 2)) }}
          >
            {mon}/{hover}
            {hover === today ? '（今日）' : ''}　{daily[hover - 1]} 件
          </div>
        )}
      </div>
      <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
        <span>
          <i className="mr-1.5 inline-block h-2.5 w-2.5 rounded-[3px] align-[-1px]" style={{ background: COLOR_PAST }} />
          今日まで
        </span>
        <span>
          <i className="mr-1.5 inline-block h-2.5 w-2.5 rounded-[3px] align-[-1px]" style={{ background: COLOR_FUTURE }} />
          これからの予約
        </span>
      </div>
      <table className="sr-only">
        <caption>{mon} 月の日ごとの予約数</caption>
        <tbody>
          {daily.map((v, i) => (
            <tr key={i}>
              <th scope="row">
                {mon}/{i + 1}
              </th>
              <td>{v} 件</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
