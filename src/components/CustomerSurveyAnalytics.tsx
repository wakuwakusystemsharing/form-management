'use client';

import { useCallback, useEffect, useState } from 'react';
import { fetchWithAuth } from '@/lib/client-auth';
import { AnalyticsCard, AnalyticsStat } from '@/components/analytics/AnalyticsParts';
import { CHART_COLOR } from '@/components/analytics/ColumnChart';
import type { CustomerSurveyStats } from '@/lib/survey-analytics';

type Data = CustomerSurveyStats & { total_responses: number; form_count: number };

const yen = new Intl.NumberFormat('ja-JP', { style: 'currency', currency: 'JPY', maximumFractionDigits: 0 });

/** 割合の行（名前・人数・割合と、割合の長さの棒） */
function RateBar({ label, value, total, rate }: { label: string; value: number; total?: number; rate: number }) {
  return (
    <li className="grid grid-cols-[minmax(0,1fr)_auto] gap-x-3 gap-y-1 text-[13px]">
      <span className="truncate" title={label}>{label}</span>
      <span className="whitespace-nowrap tabular-nums">
        <span className="font-semibold">{value}人</span>
        {total !== undefined && <span className="text-xs text-muted-foreground"> / {total}人</span>}
        <span className="ml-2 inline-block w-9 text-right text-xs text-muted-foreground">{rate}%</span>
      </span>
      <span className="col-span-2 block h-2 overflow-hidden rounded-full bg-muted/70">
        <span className="block h-full rounded-full" style={{ width: `${Math.max(0, Math.min(100, rate))}%`, background: CHART_COLOR }} />
      </span>
    </li>
  );
}

/**
 * 顧客分析の「アンケート」タブ。
 * 顧客のうちアンケートに答えた人の数、セグメントごとの回答率、答えた人 / 答えていない人の来店の違い
 */
export default function CustomerSurveyAnalytics({ storeId }: { storeId: string }) {
  const [data, setData] = useState<Data | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetchWithAuth(`/api/stores/${storeId}/customers/survey-analytics`);
      if (res.ok) setData(await res.json());
      else setError((await res.json().catch(() => ({})))?.error || 'アンケートの分析データの取得に失敗しました');
    } catch (e) {
      console.error('Failed to fetch customer survey analytics:', e);
      setError('アンケートの分析データの取得に失敗しました');
    } finally {
      setLoading(false);
    }
  }, [storeId]);

  useEffect(() => {
    load();
  }, [load]);

  if (loading) {
    return (
      <div className="space-y-3" aria-busy="true">
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          {Array.from({ length: 4 }).map((_, i) => <div key={i} className="h-[5.5rem] animate-pulse rounded-2xl bg-muted" />)}
        </div>
        <div className="h-40 animate-pulse rounded-2xl bg-muted" />
      </div>
    );
  }
  if (!data) return <p className="py-8 text-center text-sm text-muted-foreground">{error || 'データが見つかりませんでした'}</p>;

  if (data.total_responses === 0) {
    return (
      <div className="rounded-2xl bg-card py-10 text-center text-sm text-muted-foreground ring-1 ring-black/[0.06]" data-slot-name="customer-survey-empty">
        {data.form_count === 0 ? 'アンケートがまだありません。' : 'アンケートの回答がまだありません。'}
      </div>
    );
  }

  const { compare } = data;
  return (
    <div className="space-y-4" data-slot-name="customer-survey-analytics">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <AnalyticsStat label="回答した顧客" value={String(data.responded)} unit="人" />
        <AnalyticsStat label="回答率" value={data.response_rate === null ? '—' : String(data.response_rate)} unit={data.response_rate === null ? undefined : '%'} />
        <AnalyticsStat label="LINE 連携の顧客" value={String(data.line_linked)} unit="人" />
        <AnalyticsStat label="未登録の回答者" value={String(data.unregistered_respondents)} unit="人" />
      </div>
      <p className="px-1 text-xs text-muted-foreground">
        回答と顧客は LINE で結び付けるので、回答率は「LINE と連携している顧客のうち、アンケートに 1 回でも答えた人」の割合です。
        未登録の回答者は、アンケートには答えたものの、顧客として登録されていない人です。
      </p>

      <div className="grid grid-cols-[minmax(0,1fr)] gap-4 lg:grid-cols-2">
        <AnalyticsCard title="アンケートごとの回答した顧客" hint="そのアンケートに答えた顧客の人数（LINE 連携の顧客に対する割合）">
          {data.by_form.length === 0 ? (
            <p className="py-4 text-center text-sm text-muted-foreground">顧客として登録されている回答者がまだ居ません</p>
          ) : (
            <ul className="space-y-3">
              {data.by_form.map((f) => <RateBar key={f.form_id} label={f.name} value={f.customers} rate={f.rate} />)}
            </ul>
          )}
        </AnalyticsCard>
        <AnalyticsCard title="セグメントごとの回答率" hint="どの層のお客様がアンケートに答えているか">
          <ul className="space-y-3">
            {data.by_segment.map((s) => <RateBar key={s.segment} label={s.label} value={s.responded} total={s.customers} rate={s.rate} />)}
          </ul>
        </AnalyticsCard>
      </div>

      <AnalyticsCard title="回答した人と、していない人の違い" hint="LINE と連携している顧客を、アンケートに答えたかどうかで分けた平均です">
        <div className="overflow-x-auto">
          <table className="w-full text-sm" data-slot-name="customer-survey-compare">
            <thead>
              <tr className="border-b text-xs text-muted-foreground">
                <th className="py-2 text-left font-medium" />
                <th className="py-2 text-right font-medium">人数</th>
                <th className="py-2 text-right font-medium">平均の来店回数</th>
                <th className="py-2 text-right font-medium">平均の利用額</th>
              </tr>
            </thead>
            <tbody>
              {[
                { label: '回答した人', row: compare.responded },
                { label: '回答していない人', row: compare.not_responded },
              ].map(({ label, row }) => (
                <tr key={label} className="border-b last:border-0">
                  <td className="py-2.5">{label}</td>
                  <td className="py-2 text-right tabular-nums">{row.customers}人</td>
                  <td className="py-2 text-right tabular-nums">{row.customers > 0 ? `${row.avg_visits}回` : '—'}</td>
                  <td className="py-2 text-right tabular-nums">{row.customers > 0 ? yen.format(row.avg_spent) : '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="mt-2 text-xs text-muted-foreground">アンケートに答えたから来店が増えた、という意味ではありません（よく来店する人ほど答えやすい、ということもあります）。目安として見てください。</p>
      </AnalyticsCard>
    </div>
  );
}
