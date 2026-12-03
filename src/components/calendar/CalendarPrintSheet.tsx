'use client';

/**
 * カレンダーの印刷。印刷用の内容を body の直下に描き、ブラウザの印刷を開く（終わったら onDone）。
 * - 日表示 = その日の予定表（時刻順の一覧。A4 縦）
 * - 週・月表示 = カレンダーの形（日ごとのマス。A4 横）
 * 画面では隠し、印刷のときはこれ以外を隠す（globals.css の html.calendar-print）
 */
import { useEffect } from 'react';
import { createPortal } from 'react-dom';
import type { CalendarPrintDay, CalendarPrintItem } from '@/lib/calendar-print';
import { countPrintReservations } from '@/lib/calendar-print';
import { WEEKDAY_LABELS, parseYmd, weekdayOf, type CalendarView } from '@/lib/reservation-calendar';

interface Props {
  view: CalendarView;
  /** 見出し（「2026年12月10日(木)」など） */
  title: string;
  storeName?: string;
  /** 日 = 1 日 / 週 = 7 日 / 月 = 週ごとに 7 日ずつ（前後の月の日を含む） */
  days: CalendarPrintDay[];
  /** 月表示のとき、その月の「YYYY-MM」（ほかの月の日を薄くする） */
  month?: string;
  /** キャンセルした予約も出しているか */
  includesCancelled: boolean;
  onDone: () => void;
}

function dayHead(date: string): string {
  const p = parseYmd(date);
  return `${p.month}/${p.day}(${WEEKDAY_LABELS[weekdayOf(date)]})`;
}

function CellItem({ item }: { item: CalendarPrintItem }) {
  return (
    <li className={item.note === 'キャンセル' ? 'calendar-print-cancelled' : undefined}>
      <span className="calendar-print-time">{item.time.split('〜')[0]}</span> {item.title}
      {item.staff ? `（${item.staff}）` : ''}
      {item.note && item.note !== 'キャンセル' ? ` [${item.note}]` : ''}
    </li>
  );
}

export default function CalendarPrintSheet({ view, title, storeName, days, month, includesCancelled, onDone }: Props) {
  useEffect(() => {
    const root = document.documentElement;
    root.classList.add('calendar-print');
    // 週・月は横向き、日は縦向き
    const page = document.createElement('style');
    page.textContent = `@page { size: A4 ${view === 'day' ? 'portrait' : 'landscape'}; margin: 10mm; }`;
    document.head.appendChild(page);
    window.addEventListener('afterprint', onDone);
    const timer = window.setTimeout(() => {
      try {
        window.print();
      } catch {
        onDone();
      }
    }, 80);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener('afterprint', onDone);
      root.classList.remove('calendar-print');
      page.remove();
    };
  }, [view, onDone]);

  if (typeof document === 'undefined') return null;
  const count = countPrintReservations(days);
  const weeks: CalendarPrintDay[][] = [];
  for (let i = 0; i < days.length; i += 7) weeks.push(days.slice(i, i + 7));

  return createPortal(
    <div className="calendar-print-root" data-slot="calendar-print" data-view={view}>
      <h1>
        {storeName ? `${storeName}　` : ''}
        {title}
      </h1>
      <p className="calendar-print-meta">
        予約 {count} 件{includesCancelled ? '（キャンセルを除く）' : ''}
      </p>

      {view === 'day' ? (
        days[0] && days[0].items.length > 0 ? (
          <table className="calendar-print-list">
            <thead>
              <tr>
                <th style={{ width: '18%' }}>時刻</th>
                <th style={{ width: '30%' }}>お名前 / 予定</th>
                <th>メニュー</th>
                <th style={{ width: '14%' }}>担当</th>
                <th style={{ width: '10%' }}>メモ</th>
              </tr>
            </thead>
            <tbody>
              {days[0].items.map((item, i) => (
                <tr key={i} className={item.note === 'キャンセル' ? 'calendar-print-cancelled' : undefined}>
                  <td className="calendar-print-time">{item.time}</td>
                  <td>
                    {item.title}
                    {item.kind === 'event' ? <span className="calendar-print-tag">予定</span> : null}
                  </td>
                  <td>{item.sub}</td>
                  <td>{item.staff}</td>
                  <td>{item.note}</td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          <p>この日の予約・予定はありません。</p>
        )
      ) : (
        <table className="calendar-print-grid">
          {view === 'month' && (
            <thead>
              <tr>
                {WEEKDAY_LABELS.map((w) => (
                  <th key={w}>{w}</th>
                ))}
              </tr>
            </thead>
          )}
          <tbody>
            {weeks.map((week, wi) => (
              <tr key={wi}>
                {week.map((d) => (
                  <td key={d.date} className={month && d.date.slice(0, 7) !== month ? 'calendar-print-outside' : undefined}>
                    <div className="calendar-print-day">{view === 'month' ? parseYmd(d.date).day : dayHead(d.date)}</div>
                    <ul>
                      {d.items.map((item, i) => (
                        <CellItem key={i} item={item} />
                      ))}
                    </ul>
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>,
    document.body
  );
}
