'use client';

/**
 * 顧客管理 →「回数券」→ 回数券の分析
 * 渡した枚数・金額、使われた回数、種類ごとの使われた割合、状態の内訳、買い足しを出す（件数と金額だけ）。
 * 期間 = 渡した日・使った日。「いま使える回数券」と「買い足し」は期間に関係なく出す
 */
import { useEffect, useMemo, useState } from 'react';
import ColumnChart from '@/components/analytics/ColumnChart';
import { AnalyticsStat, SegToggle, ShareList } from '@/components/analytics/AnalyticsParts';
import { ChipFilter } from '@/components/customers/ChipTabs';
import { fillMonthSeries, shareRows } from '@/lib/analytics-chart';
import { fetchWithAuth } from '@/lib/client-auth';
import { TICKET_STATE_LABELS, type TicketState } from '@/lib/customer-tickets';
import { ANALYTICS_PERIOD_OPTIONS, resolveAnalyticsPeriod, type AnalyticsPeriodPreset } from '@/lib/reservation-analytics';
import type { TicketAnalytics } from '@/lib/ticket-analytics';

const PERIODS = ANALYTICS_PERIOD_OPTIONS.filter((o) => o.value !== 'custom');
const yen = (n: number) => `¥${n.toLocaleString('ja-JP')}`;
const monthLabel = (month: string) => `${Number(month.slice(5, 7))}月`;
const monthTitle = (month: string) => `${month.slice(0, 4)}年${Number(month.slice(5, 7))}月`;
const STATE_ORDER: TicketState[] = ['active', 'used_up', 'expired', 'closed'];

type Series = 'issued' | 'uses';

export default function TicketAnalyticsCard({ storeId, reloadSignal = 0 }: { storeId: string; reloadSignal?: number }) {
  const [period, setPeriod] = useState<AnalyticsPeriodPreset>('last_12_months');
  const [series, setSeries] = useState<Series>('issued');
  const [state, setState] = useState<{ key: string; data: TicketAnalytics | null; failed: boolean } | null>(null);
  const key = `${storeId}:${period}:${reloadSignal}`;

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const range = resolveAnalyticsPeriod(period);
      const query = range ? `?date_from=${range.date_from}&date_to=${range.date_to}` : '';
      try {
        const res = await fetchWithAuth(`/api/stores/${storeId}/tickets/analytics${query}`, { credentials: 'include', cache: 'no-store' });
        const json = await res.json().catch(() => null);
        if (!cancelled) setState({ key, data: res.ok && json?.summary ? (json as TicketAnalytics) : null, failed: !(res.ok && json?.summary) });
      } catch {
        if (!cancelled) setState({ key, data: null, failed: true });
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [storeId, period, key]);

  const data = state?.data ?? null;
  const loading = !state || state.key !== key;

  const chartItems = useMemo(() => {
    if (!data) return [];
    return fillMonthSeries(data.monthly.map((m) => ({ month: m.month, value: series === 'issued' ? m.issued : m.uses }))).map((m) => ({ label: monthLabel(m.month), title: monthTitle(m.month), value: m.value }));
  }, [data, series]);

  const stateRows = useMemo(() => (data ? shareRows(Object.fromEntries(STATE_ORDER.filter((s) => data.states[s] > 0).map((s) => [s, data.states[s]])), STATE_ORDER) : []), [data]);

  return (
    <section className="rounded-2xl bg-card p-4 ring-1 ring-black/[0.06] lg:col-span-2" aria-label="回数券の分析" data-slot="ticket-analytics">
      <div className="mb-3 flex flex-wrap items-start justify-between gap-x-3 gap-y-2">
        <div>
          <h3 className="text-[15px] font-bold">回数券の分析</h3>
          <p className="text-xs text-muted-foreground">期間は、回数券を渡した日・使った日で見ます。金額は、渡したときに記録した金額の合計です。</p>
        </div>
        <ChipFilter ariaLabel="集計期間" items={PERIODS.map((o) => ({ value: o.value, label: o.label }))} value={period} onChange={setPeriod} className="min-w-0" />
      </div>

      {!data ? (
        <p className="py-6 text-center text-sm text-muted-foreground" data-slot="ticket-analytics-empty">{state?.failed && !loading ? '回数券の分析を読み込めませんでした。' : '読み込み中…'}</p>
      ) : (
        <div className={`space-y-4 ${loading ? 'opacity-60' : ''}`}>
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <AnalyticsStat label="渡した枚数" value={String(data.summary.issued)} unit="枚" note={`金額の合計 ${yen(data.summary.issued_amount)}`} />
            <AnalyticsStat label="使われた回数" value={String(data.summary.uses)} unit="回" note="取り消したものは数えません" />
            <AnalyticsStat label="いま使える回数券" value={String(data.summary.active_tickets)} unit="枚" note={`${data.summary.active_customers} 人 / 残り 合計 ${data.summary.remaining_total} 回`} />
            <AnalyticsStat
              label="買い足した人の割合"
              value={data.renewal.rate === null ? '—' : String(data.renewal.rate)}
              unit={data.renewal.rate === null ? undefined : '%'}
              note={data.renewal.ended_customers > 0 ? `使い終えた ${data.renewal.ended_customers} 人のうち ${data.renewal.renewed_customers} 人` : '使い終えたお客様がまだいません'}
            />
          </div>

          {data.summary.issued === 0 && data.summary.uses === 0 ? (
            <p className="py-4 text-center text-sm text-muted-foreground" data-slot="ticket-analytics-none">この期間に、渡した・使われた回数券はありません。</p>
          ) : (
            <div className="grid gap-4 lg:grid-cols-2">
              <div className="min-w-0 rounded-xl border p-3 lg:col-span-2" data-slot="ticket-analytics-monthly">
                <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                  <h4 className="text-[13px] font-semibold">月ごとの移り変わり</h4>
                  <SegToggle label="グラフの内容" items={[{ id: 'issued', label: '渡した枚数' }, { id: 'uses', label: '使われた回数' }]} value={series} onChange={setSeries} />
                </div>
                <ColumnChart items={chartItems} ariaLabel={series === 'issued' ? '月ごとの渡した枚数' : '月ごとの使われた回数'} formatValue={(v) => (series === 'issued' ? `${v} 枚` : `${v} 回`)} height={180} />
              </div>

              <div className="min-w-0 rounded-xl border p-3" data-slot="ticket-analytics-plans">
                <h4 className="mb-2 text-[13px] font-semibold">種類ごと（この期間に渡した回数券）</h4>
                {data.by_plan.length === 0 ? (
                  <p className="py-4 text-center text-sm text-muted-foreground">この期間に渡した回数券はありません</p>
                ) : (
                  <ul className="divide-y text-[13px]">
                    {data.by_plan.map((p) => (
                      <li key={p.key} className="grid grid-cols-[minmax(0,1fr)_auto] gap-x-3 py-2" data-slot="ticket-analytics-plan-row">
                        <span className="truncate font-medium">{p.name}</span>
                        <span className="whitespace-nowrap text-right font-semibold tabular-nums">{p.issued} 枚</span>
                        <span className="text-xs text-muted-foreground">{p.use_rate === null ? '通い放題' : `使われた割合 ${p.use_rate}%（${p.used_count} / ${p.total_count} 回）`}</span>
                        <span className="whitespace-nowrap text-right text-xs text-muted-foreground tabular-nums">{yen(p.amount)}</span>
                      </li>
                    ))}
                  </ul>
                )}
              </div>

              <div className="min-w-0 rounded-xl border p-3" data-slot="ticket-analytics-states">
                <h4 className="mb-2 text-[13px] font-semibold">いまの状態（この期間に渡した回数券）</h4>
                <ShareList rows={stateRows} unit=" 枚" getLabel={(s) => TICKET_STATE_LABELS[s as TicketState] ?? s} />
                {data.lapsed.tickets > 0 && (
                  <p className="mt-3 rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-800" data-slot="ticket-analytics-lapsed">
                    回数を残したまま期限が切れた回数券が {data.lapsed.tickets} 枚（残った回数の合計 {data.lapsed.count} 回）あります。
                  </p>
                )}
              </div>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
