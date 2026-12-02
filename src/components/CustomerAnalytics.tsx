'use client';

/**
 * 顧客管理の「分析」
 *
 * - 上に数字のタイル（顧客の数 / リピート率 / 平均来店間隔 / LINE 友だち追加率）
 * - その下のチップで 概要 / 顧客属性 / 売上 / アンケート を切り替える（画面の中の状態だけ）
 * - いま登録されている顧客の集計で、期間の絞り込みは無い
 */
import { fetchWithAuth } from '@/lib/client-auth';

import { useState, useEffect, useCallback } from 'react';
import { ChevronRight } from 'lucide-react';
import { ChipFilter } from '@/components/customers/ChipTabs';
import ColumnChart from '@/components/analytics/ColumnChart';
import { AnalyticsCard, AnalyticsStat, RankBars, ShareList } from '@/components/analytics/AnalyticsParts';
import CustomerSurveyAnalytics from '@/components/CustomerSurveyAnalytics';
import { fillMonthSeries, shareRows, topRows } from '@/lib/analytics-chart';

interface CustomerAnalyticsProps {
  storeId: string;
  /** 売上ランキングの行をタップしたときに顧客詳細を開く（未指定なら通常の行） */
  onCustomerClick?: (customerId: string) => void;
  /** 「アンケート」を出すか（未指定 = 出す。顧客詳細の「アンケートの回答」を隠している店舗では出さない） */
  showSurvey?: boolean;
}

interface AnalyticsData {
  total_customers: number;
  segment_distribution: { new: number; repeat: number; vip: number; dormant: number };
  type_distribution: { new: number; regular: number; vip: number; inactive: number };
  monthly_new_customers: Array<{ month: string; count: number }>;
  gender_distribution: { male: number; female: number; other: number; unknown: number };
  age_distribution: Array<{ age_group: string; count: number }>;
  line_friend_rate: number;
  line_friend_connected?: number;
  line_linked_customers?: number;
  avg_visit_interval_days: number;
  repeat_rate: number;
  top_customers_by_revenue: Array<{ customer_id: string; name: string; total_spent: number; total_visits: number }>;
  segment_avg_spending: Array<{ segment: string; avg_spending: number; customer_count: number }>;
}

type AnalyticsTab = 'overview' | 'attributes' | 'revenue' | 'survey';

const yen = new Intl.NumberFormat('ja-JP', { style: 'currency', currency: 'JPY', maximumFractionDigits: 0 });
const SEGMENT_LABELS: Record<string, string> = { new: '新規', repeat: 'リピーター', vip: 'VIP', dormant: '休眠' };
const SEGMENT_ORDER = ['新規', 'リピーター', 'VIP', '休眠'];
const GENDER_ORDER = ['女性', '男性', 'その他', '不明'];
/** 新しいお客様のグラフに出す月の数 */
const NEW_CUSTOMER_MONTHS = 12;

export default function CustomerAnalytics({ storeId, onCustomerClick, showSurvey = true }: CustomerAnalyticsProps) {
  const [analytics, setAnalytics] = useState<AnalyticsData | null>(null);
  const [loading, setLoading] = useState(true);
  const [tab, setTab] = useState<AnalyticsTab>('overview');

  const fetchAnalytics = useCallback(async () => {
    setLoading(true);
    try {
      const response = await fetchWithAuth(`/api/stores/${storeId}/customers/analytics`);
      if (response.ok) setAnalytics(await response.json());
    } catch (error) {
      console.error('Failed to fetch customer analytics:', error);
    } finally {
      setLoading(false);
    }
  }, [storeId]);

  useEffect(() => {
    fetchAnalytics();
  }, [fetchAnalytics]);

  if (loading) {
    return (
      <div className="space-y-3" aria-busy="true">
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          {Array.from({ length: 4 }).map((_, i) => (
            <div key={i} className="h-[5.5rem] animate-pulse rounded-2xl bg-muted" />
          ))}
        </div>
        <div className="h-10 w-64 animate-pulse rounded-full bg-muted" />
        <div className="h-64 animate-pulse rounded-2xl bg-muted" />
      </div>
    );
  }

  if (!analytics) {
    return (
      <div className="rounded-2xl bg-card py-10 text-center">
        <p className="text-sm text-muted-foreground">データが見つかりませんでした</p>
      </div>
    );
  }

  const seg = analytics.segment_distribution;
  const gender = analytics.gender_distribution;
  const hasLineCounts = typeof analytics.line_friend_connected === 'number' && typeof analytics.line_linked_customers === 'number';
  const months = fillMonthSeries(
    analytics.monthly_new_customers.map((m) => ({ month: m.month, value: m.count })),
    NEW_CUSTOMER_MONTHS
  );
  // 後ろの切り替えで「アンケート」を隠した店舗では、選んでいても概要を出す
  const current: AnalyticsTab = tab === 'survey' && !showSurvey ? 'overview' : tab;

  return (
    <div className="space-y-4" data-slot="customer-analytics">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <AnalyticsStat label="顧客の数" value={String(analytics.total_customers)} unit="人" />
        <AnalyticsStat label="リピート率" value={String(analytics.repeat_rate)} unit="%" note="2 回以上来店した顧客の割合" />
        <AnalyticsStat label="平均来店間隔" value={String(analytics.avg_visit_interval_days)} unit="日" note="来店が 2 回以上ある顧客の平均" />
        <AnalyticsStat
          label="LINE 友だち追加率"
          value={String(analytics.line_friend_rate)}
          unit="%"
          note={hasLineCounts ? `${analytics.line_friend_connected} / ${analytics.line_linked_customers} 人` : undefined}
        />
      </div>
      <p className="px-1 text-xs text-muted-foreground">
        いま登録されている顧客の集計です（期間の絞り込みはありません）。LINE 友だち追加率は、LINE と連携している顧客のうち友だち追加済みの割合で、電話番号だけで登録された顧客は含みません。
      </p>

      <ChipFilter<AnalyticsTab>
        items={[
          { value: 'overview', label: '概要' },
          { value: 'attributes', label: '顧客属性' },
          { value: 'revenue', label: '売上' },
          ...(showSurvey ? [{ value: 'survey' as const, label: 'アンケート' }] : []),
        ]}
        value={current}
        onChange={setTab}
        ariaLabel="分析の内容"
      />

      {current === 'overview' && (
        <div className="grid grid-cols-[minmax(0,1fr)] gap-4 lg:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)]">
          <AnalyticsCard title="新しいお客様の数" hint={`月ごと（直近 ${NEW_CUSTOMER_MONTHS} か月）。顧客として登録された月で数えます`} slot="customer-new-trend">
            <ColumnChart
              items={months.map((m) => ({
                label: `${Number(m.month.slice(5, 7))}月`,
                title: `${m.month.slice(0, 4)}年${Number(m.month.slice(5, 7))}月`,
                value: m.value,
              }))}
              ariaLabel="月ごとの新しいお客様の数"
              formatValue={(v) => `${v} 人`}
            />
          </AnalyticsCard>
          <AnalyticsCard title="セグメントの割合" hint="来店の記録から自動で分けています" slot="customer-segments">
            <ShareList rows={shareRows({ 新規: seg.new, リピーター: seg.repeat, VIP: seg.vip, 休眠: seg.dormant }, SEGMENT_ORDER)} unit=" 人" />
          </AnalyticsCard>
        </div>
      )}

      {current === 'attributes' && (
        <div className="grid grid-cols-[minmax(0,1fr)] gap-4 lg:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)]">
          <AnalyticsCard title="年代" hint="誕生日から計算します（登録が無い顧客は「不明」）" slot="customer-ages">
            {analytics.age_distribution.length === 0 ? (
              <p className="py-6 text-center text-sm text-muted-foreground">データがありません</p>
            ) : (
              <ColumnChart
                items={analytics.age_distribution.map((a) => ({ label: a.age_group, value: a.count }))}
                ariaLabel="年代ごとの顧客の数"
                formatValue={(v) => `${v} 人`}
              />
            )}
          </AnalyticsCard>
          <AnalyticsCard title="性別" slot="customer-gender">
            <ShareList rows={shareRows({ 女性: gender.female, 男性: gender.male, その他: gender.other, 不明: gender.unknown }, GENDER_ORDER)} unit=" 人" />
          </AnalyticsCard>
        </div>
      )}

      {current === 'revenue' && (
        <div className="grid grid-cols-[minmax(0,1fr)] gap-4 lg:grid-cols-2">
          <AnalyticsCard
            title="利用金額の多いお客様"
            hint={onCustomerClick ? '上位 10 名。行を押すと顧客詳細を開きます' : '上位 10 名'}
            slot="customer-ranking"
          >
            {analytics.top_customers_by_revenue.length === 0 ? (
              <p className="py-6 text-center text-sm text-muted-foreground">データがありません</p>
            ) : (
              <ol className="divide-y">
                {analytics.top_customers_by_revenue.map((customer, index) => {
                  const inner = (
                    <>
                      <span className="w-6 shrink-0 text-sm font-semibold tabular-nums text-muted-foreground">{index + 1}</span>
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-sm font-medium">{customer.name}</span>
                        <span className="block text-xs tabular-nums text-muted-foreground">{customer.total_visits}回来店</span>
                      </span>
                      <span className="shrink-0 text-sm font-bold tabular-nums">{yen.format(customer.total_spent)}</span>
                      {onCustomerClick && <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground/60" aria-hidden="true" />}
                    </>
                  );
                  return (
                    <li key={customer.customer_id}>
                      {onCustomerClick ? (
                        <button
                          type="button"
                          onClick={() => onCustomerClick(customer.customer_id)}
                          className="dash-row flex min-h-12 w-full items-center gap-3 rounded-lg px-1 py-2 text-left hover:bg-muted/50 active:bg-muted/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                        >
                          {inner}
                        </button>
                      ) : (
                        <div className="flex min-h-12 items-center gap-3 px-1 py-2">{inner}</div>
                      )}
                    </li>
                  );
                })}
              </ol>
            )}
          </AnalyticsCard>
          <AnalyticsCard title="セグメントごとの平均の利用金額" hint="1 人あたり" slot="customer-segment-spending">
            {/* 平均どうしは足して 100% にならないので、割合は出さない */}
            <ul className="space-y-2.5">
              {topRows(analytics.segment_avg_spending, (s) => s.avg_spending, 10).map(({ row, value }, _, all) => {
                const max = Math.max(...all.map((r) => r.value), 1);
                return (
                  <li key={row.segment} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1 text-[13px]">
                    <span className="truncate">
                      {SEGMENT_LABELS[row.segment] || row.segment}
                      <span className="ml-1 text-xs text-muted-foreground">（{row.customer_count}人）</span>
                    </span>
                    <span className="whitespace-nowrap font-semibold tabular-nums">{yen.format(value)}</span>
                    <span className="col-span-2 block h-2.5 overflow-hidden rounded-r bg-muted/70">
                      <span className="block h-full rounded-r bg-[#d96c0b]" style={{ width: `${Math.max(1, (value / max) * 100)}%` }} />
                    </span>
                  </li>
                );
              })}
              {analytics.segment_avg_spending.length === 0 && <li className="py-6 text-center text-sm text-muted-foreground">データがありません</li>}
            </ul>
          </AnalyticsCard>
        </div>
      )}

      {/* アンケート（開いたときに読み込む） */}
      {current === 'survey' && <CustomerSurveyAnalytics storeId={storeId} />}
    </div>
  );
}
