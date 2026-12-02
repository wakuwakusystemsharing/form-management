'use client';

import { useState, useEffect, useCallback, useMemo } from 'react';
import { fetchWithAuth } from '@/lib/client-auth';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { ChipFilter } from '@/components/customers/ChipTabs';
import ReservationSourcesPanel from '@/components/ReservationSourcesPanel';
import ColumnChart from '@/components/analytics/ColumnChart';
import { AnalyticsCard, AnalyticsStat, RankBars, SegToggle, ShareList } from '@/components/analytics/AnalyticsParts';
import { fillDaySeries, fillHourSeries, fillMonthSeries, peakRow, shareRows, topRows } from '@/lib/analytics-chart';
import {
  ANALYTICS_PERIOD_OPTIONS,
  resolveAnalyticsPeriod,
  type AnalyticsFormInfo,
  type AnalyticsPeriodPreset,
  type ReservationAnalyticsResult,
} from '@/lib/reservation-analytics';

type AnalyticsData = ReservationAnalyticsResult & {
  forms: AnalyticsFormInfo[];
  period: { date_from: string | null; date_to: string | null };
  form_id: string | null;
};

interface ReservationAnalyticsProps {
  storeId: string;
  /** 初期の期間（省略時は「過去12か月」） */
  defaultPeriod?: AnalyticsPeriodPreset;
}

const ALL_FORMS = '__all__';

const yen = new Intl.NumberFormat('ja-JP', { style: 'currency', currency: 'JPY', maximumFractionDigits: 0 });

const STATUS_LABELS: Record<string, string> = {
  pending: '保留中',
  confirmed: '確認済み',
  cancelled: 'キャンセル',
  completed: '完了',
};

const STATUS_ORDER = ['confirmed', 'completed', 'pending', 'cancelled'];
const TOP_LIMIT = 10;

type AnalyticsTab = 'overview' | 'menus' | 'time' | 'customers' | 'revenue' | 'sources';
const ANALYTICS_TABS: Array<{ value: AnalyticsTab; label: string }> = [
  { value: 'overview', label: '概要' },
  { value: 'menus', label: 'メニュー' },
  { value: 'time', label: '時間帯' },
  { value: 'customers', label: '顧客属性' },
  { value: 'revenue', label: '売上' },
  { value: 'sources', label: '流入経路' },
];

const countText = (v: number) => `${v} 件`;

/** "YYYY-MM-DD" → "M/D"（タイムゾーンに影響されないよう文字列で処理） */
function formatDate(dateStr: string) {
  const [, m, d] = dateStr.split('-');
  return `${parseInt(m, 10)}/${parseInt(d, 10)}`;
}

/** "YYYY-MM" → "YYYY年M月" */
function formatMonth(monthStr: string) {
  const [year, month] = monthStr.split('-');
  return `${year}年${parseInt(month, 10)}月`;
}

/** "YYYY-MM" → 横軸用の "M月"（1 月と先頭には年を付ける） */
function monthAxisLabel(monthStr: string, index: number) {
  const [year, month] = monthStr.split('-');
  const m = parseInt(month, 10);
  return m === 1 || index === 0 ? `${year.slice(2)}年${m}月` : `${m}月`;
}

/** 金額の目盛り（1 万円以上は「万」） */
function yenAxis(v: number) {
  if (v >= 10000) return `${Math.round(v / 1000) / 10}万`;
  return String(Math.round(v));
}

function formatPeriodLabel(period: { date_from: string | null; date_to: string | null }) {
  const f = (s: string) => {
    const [y, m, d] = s.split('-');
    return `${y}/${parseInt(m, 10)}/${parseInt(d, 10)}`;
  };
  if (!period.date_from && !period.date_to) return '全期間';
  return `${period.date_from ? f(period.date_from) : ''} 〜 ${period.date_to ? f(period.date_to) : ''}`;
}

/** フォーム別の予約数・売上の一覧（概要 / 売上分析で共用） */
function FormBreakdownTable({ rows, selectedFormId, onSelect }: { rows: AnalyticsData['by_form']; selectedFormId: string; onSelect: (formId: string) => void }) {
  if (rows.length === 0) return <p className="text-sm text-muted-foreground py-4 text-center">データがありません</p>;
  const total = rows.reduce((s, r) => s + r.count, 0);
  const totalCancelled = rows.reduce((s, r) => s + r.cancelled, 0);
  const totalRevenue = rows.reduce((s, r) => s + r.revenue, 0);
  return (
    <div className="overflow-x-auto -mx-1 px-1">
      <table className="w-full text-sm">
        <thead>
          <tr className="text-xs text-muted-foreground border-b">
            <th className="text-left font-medium py-2 pr-2">フォーム</th>
            <th className="text-right font-medium py-2 px-2 whitespace-nowrap">予約数</th>
            <th className="text-right font-medium py-2 px-2 whitespace-nowrap">割合</th>
            <th className="text-right font-medium py-2 px-2 whitespace-nowrap">キャンセル</th>
            <th className="text-right font-medium py-2 pl-2 whitespace-nowrap">売上</th>
          </tr>
        </thead>
        <tbody className="divide-y">
          {rows.map((r) => {
            const active = selectedFormId === r.form_id;
            const selectable = !!r.form_id;
            return (
              <tr key={r.form_id || '__none__'} className={active ? 'bg-primary/5' : ''}>
                <td className="py-2 pr-2 min-w-0">
                  {selectable ? (
                    <button
                      type="button"
                      onClick={() => onSelect(active ? ALL_FORMS : r.form_id)}
                      className="text-left font-medium hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring rounded"
                      aria-pressed={active}
                      title={active ? '絞り込みを解除' : 'このフォームだけで集計'}
                    >
                      {r.form_name}
                    </button>
                  ) : (
                    <span className="text-muted-foreground">{r.form_name}</span>
                  )}
                </td>
                <td className="text-right py-2 px-2 tabular-nums font-medium">{r.count}</td>
                <td className="text-right py-2 px-2 tabular-nums text-muted-foreground">{total > 0 ? Math.round((r.count / total) * 100) : 0}%</td>
                <td className="text-right py-2 px-2 tabular-nums text-muted-foreground">{r.cancelled}</td>
                <td className="text-right py-2 pl-2 tabular-nums font-medium whitespace-nowrap">{yen.format(r.revenue)}</td>
              </tr>
            );
          })}
        </tbody>
        <tfoot>
          <tr className="border-t text-xs text-muted-foreground">
            <td className="py-2 pr-2">合計</td>
            <td className="text-right py-2 px-2 tabular-nums">{total}</td>
            <td />
            <td className="text-right py-2 px-2 tabular-nums">{totalCancelled}</td>
            <td className="text-right py-2 pl-2 tabular-nums whitespace-nowrap">{yen.format(totalRevenue)}</td>
          </tr>
        </tfoot>
      </table>
    </div>
  );
}

export default function ReservationAnalytics({ storeId, defaultPeriod = 'last_12_months' }: ReservationAnalyticsProps) {
  const [data, setData] = useState<AnalyticsData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<AnalyticsTab>('overview');
  const [trendUnit, setTrendUnit] = useState<'month' | 'day'>('month');
  const [menuMetric, setMenuMetric] = useState<'count' | 'revenue'>('count');
  const [optionMetric, setOptionMetric] = useState<'count' | 'revenue'>('count');
  const [period, setPeriod] = useState<AnalyticsPeriodPreset>(defaultPeriod);
  const [customFrom, setCustomFrom] = useState('');
  const [customTo, setCustomTo] = useState('');
  const [formId, setFormId] = useState<string>(ALL_FORMS);

  // 期間指定は from / to が両方そろうか、片方だけでも日付として有効なら送る
  const range = useMemo(() => {
    if (period === 'custom') {
      return { date_from: customFrom || null, date_to: customTo || null };
    }
    const r = resolveAnalyticsPeriod(period);
    return r ? { date_from: r.date_from, date_to: r.date_to } : { date_from: null, date_to: null };
  }, [period, customFrom, customTo]);

  const fetchAnalytics = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const params = new URLSearchParams();
      if (range.date_from) params.set('date_from', range.date_from);
      if (range.date_to) params.set('date_to', range.date_to);
      if (formId !== ALL_FORMS) params.set('form_id', formId);
      const qs = params.toString();
      const response = await fetchWithAuth(`/api/stores/${storeId}/reservations/analytics${qs ? `?${qs}` : ''}`);
      if (response.ok) {
        setData(await response.json());
      } else {
        const body = await response.json().catch(() => ({}));
        setError(body?.error || '分析データの取得に失敗しました');
      }
    } catch (err) {
      console.error('Failed to fetch analytics:', err);
      setError('分析データの取得に失敗しました');
    } finally {
      setLoading(false);
    }
  }, [storeId, range.date_from, range.date_to, formId]);

  useEffect(() => {
    fetchAnalytics();
  }, [fetchAnalytics]);

  // 集計は予約のあった月・日・時刻だけを返すので、間の空いた所を 0 で埋めて並べる
  const series = useMemo(() => {
    if (!data) return null;
    return {
      months: fillMonthSeries(data.monthly_stats.map((r) => ({ month: r.month, value: r.count }))),
      // 日ごとは期間が長いと読めないので、予約のある最後の日までの 31 日間だけ出す
      days: fillDaySeries(data.daily_stats.map((r) => ({ date: r.date, value: r.count }))),
      hours: fillHourSeries(data.time_slot_distribution),
      revenueMonths: fillMonthSeries(data.revenue_analysis.by_month.map((r) => ({ month: r.month, value: r.revenue }))),
    };
  }, [data]);

  const controls = (
    <div className="flex flex-col gap-2 lg:flex-row lg:flex-wrap lg:items-end lg:justify-between lg:gap-x-4">
      <ChipFilter
        ariaLabel="集計期間"
        items={ANALYTICS_PERIOD_OPTIONS.map((o) => ({ value: o.value, label: o.label }))}
        value={period}
        onChange={setPeriod}
        className="min-w-0"
      />
      <div className="flex min-w-0 flex-col gap-2 md:flex-row md:items-end md:gap-3">
        {period === 'custom' && (
          <div className="grid grid-cols-2 gap-2 md:flex md:items-end">
            <div className="space-y-1">
              <Label htmlFor="analytics-date-from" className="text-xs text-muted-foreground">開始日</Label>
              <Input id="analytics-date-from" type="date" value={customFrom} max={customTo || undefined} onChange={(e) => setCustomFrom(e.target.value)} className="h-9" />
            </div>
            <div className="space-y-1">
              <Label htmlFor="analytics-date-to" className="text-xs text-muted-foreground">終了日</Label>
              <Input id="analytics-date-to" type="date" value={customTo} min={customFrom || undefined} onChange={(e) => setCustomTo(e.target.value)} className="h-9" />
            </div>
          </div>
        )}
        <div className="md:ml-auto md:w-64">
          <Label htmlFor="analytics-form" className="sr-only">フォーム</Label>
          <Select value={formId} onValueChange={setFormId}>
            <SelectTrigger id="analytics-form" className="h-9 rounded-full bg-card">
              <SelectValue placeholder="すべてのフォーム" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={ALL_FORMS}>すべてのフォーム</SelectItem>
              {(data?.forms || []).map((f) => (
                <SelectItem key={f.id} value={f.id}>{f.name}</SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      </div>
    </div>
  );

  if (loading && !data) {
    return (
      <div className="space-y-3" aria-busy="true" data-slot="reservation-analytics">
        {controls}
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          {Array.from({ length: 4 }).map((_, i) => <div key={i} className="h-[5.5rem] animate-pulse rounded-2xl bg-muted" />)}
        </div>
        <div className="h-56 animate-pulse rounded-2xl bg-muted" />
      </div>
    );
  }

  if (!data || !series) {
    return (
      <div className="space-y-3" data-slot="reservation-analytics">
        {controls}
        <div className="rounded-2xl bg-card py-12 text-center text-sm text-muted-foreground ring-1 ring-black/[0.06]">{error || '分析データの取得に失敗しました'}</div>
      </div>
    );
  }

  const selectedFormName = formId !== ALL_FORMS ? data.forms.find((f) => f.id === formId)?.name : null;
  const scopeLabel = `${formatPeriodLabel(data.period)}${selectedFormName ? ` / ${selectedFormName}` : ''}`;

  const attempts = data.summary.total + data.summary.cancelled;
  const cancelRate = attempts > 0 ? Math.round((data.summary.cancelled / attempts) * 100) : null;
  const peak = peakRow(series.hours);
  const menuValue = (r: AnalyticsData['menu_popularity'][number]) => (menuMetric === 'count' ? r.count : r.revenue);
  const optionValue = (r: AnalyticsData['option_popularity'][number]) => (optionMetric === 'count' ? r.count : r.revenue);
  const metricItems = (countLabel: string) => [
    { id: 'count' as const, label: countLabel },
    { id: 'revenue' as const, label: '売上' },
  ];
  const formHint = 'フォーム名を押すと、そのフォームだけで集計します（絞り込み中でも全フォームを表示）';

  return (
    <div className={`min-w-0 space-y-3 md:space-y-4 ${loading ? 'opacity-60 transition-opacity' : ''}`} aria-busy={loading || undefined} data-slot="reservation-analytics">
      {controls}
      {error && <p className="text-sm text-destructive">{error}</p>}

      <div className="grid grid-cols-[repeat(2,minmax(0,1fr))] gap-3 lg:grid-cols-[repeat(4,minmax(0,1fr))]">
        <AnalyticsStat label="予約数" value={String(data.summary.total)} unit="件" />
        <AnalyticsStat label="キャンセル" value={String(data.summary.cancelled)} unit="件" note={cancelRate === null ? undefined : `キャンセル率 ${cancelRate}%`} />
        <AnalyticsStat label="売上" value={yen.format(data.summary.total_revenue)} />
        <AnalyticsStat label="1件あたり" value={yen.format(data.summary.average_revenue)} />
      </div>
      <p className="px-1 text-xs text-muted-foreground">
        集計対象: {scopeLabel}。キャンセル済みの予約は予約数・メニュー・時間帯・売上に含めません（ステータス別集計のみ）。売上はメニュー料金とオプション料金の合計です
      </p>

      <ChipFilter ariaLabel="分析の内容" items={ANALYTICS_TABS} value={activeTab} onChange={setActiveTab} />

      {/* 流入経路（置き場所ごとの URL / QR コード） */}
      {activeTab === 'sources' && (
        <ReservationSourcesPanel storeId={storeId} dateFrom={range.date_from} dateTo={range.date_to} formId={formId !== ALL_FORMS ? formId : null} scopeLabel={scopeLabel} />
      )}

      {activeTab === 'overview' && (
        <div className="space-y-3 md:space-y-4" data-slot="analytics-overview">
          <div className="grid grid-cols-[minmax(0,1fr)] gap-3 md:gap-4 lg:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)]">
            <AnalyticsCard
              title="予約数の移り変わり"
              hint={trendUnit === 'month' ? 'キャンセルを除いた件数（予約日の月）' : '予約のある最後の日までの 31 日間'}
              aside={
                <SegToggle
                  label="まとめ方"
                  value={trendUnit}
                  onChange={setTrendUnit}
                  items={[
                    { id: 'month', label: '月ごと' },
                    { id: 'day', label: '日ごと' },
                  ]}
                />
              }
            >
              {trendUnit === 'month' ? (
                <ColumnChart
                  ariaLabel="月ごとの予約数"
                  formatValue={countText}
                  items={series.months.map((r, i) => ({ label: monthAxisLabel(r.month, i), title: formatMonth(r.month), value: r.value }))}
                />
              ) : (
                <ColumnChart ariaLabel="日ごとの予約数" formatValue={countText} items={series.days.map((r) => ({ label: formatDate(r.date), value: r.value }))} />
              )}
            </AnalyticsCard>
            <AnalyticsCard title="ステータス別集計" hint="キャンセルを含む件数">
              <ShareList rows={shareRows(data.status_distribution, STATUS_ORDER)} unit="件" getLabel={(s) => STATUS_LABELS[s] || s} />
            </AnalyticsCard>
          </div>
          <AnalyticsCard title="フォーム別の予約数" hint={formHint}>
            <FormBreakdownTable rows={data.by_form} selectedFormId={formId} onSelect={setFormId} />
          </AnalyticsCard>
        </div>
      )}

      {activeTab === 'menus' && (
        <div className="grid grid-cols-[minmax(0,1fr)] gap-3 md:gap-4 lg:grid-cols-[repeat(2,minmax(0,1fr))]" data-slot="analytics-menus">
          <AnalyticsCard
            title="メニュー"
            hint={`上位 ${TOP_LIMIT} 件。売上にオプション料金は含みません`}
            aside={<SegToggle label="メニューの並べ方" value={menuMetric} onChange={setMenuMetric} items={metricItems('予約数')} />}
          >
            <RankBars
              rows={topRows(data.menu_popularity, menuValue, TOP_LIMIT)}
              getLabel={(item) => `${item.category_name ? item.category_name + ' > ' : ''}${item.menu_name}`}
              formatValue={menuMetric === 'count' ? countText : (v) => yen.format(v)}
            />
          </AnalyticsCard>
          <AnalyticsCard
            title="オプション"
            hint={`上位 ${TOP_LIMIT} 件`}
            aside={<SegToggle label="オプションの並べ方" value={optionMetric} onChange={setOptionMetric} items={metricItems('選ばれた数')} />}
          >
            <RankBars rows={topRows(data.option_popularity, optionValue, TOP_LIMIT)} getLabel={(item) => item.option_name} formatValue={optionMetric === 'count' ? countText : (v) => yen.format(v)} />
          </AnalyticsCard>
        </div>
      )}

      {activeTab === 'time' && (
        <div data-slot="analytics-time">
          <AnalyticsCard title="時間帯別予約分布" hint="予約開始時刻を 1 時間ごとにまとめた件数">
            {peak && (
              <p className="mb-3 flex flex-wrap items-baseline gap-x-2.5 gap-y-1 rounded-xl bg-primary/10 px-3.5 py-2.5 text-[13px]" data-slot="analytics-peak">
                <span>いちばん多い時間帯</span>
                <span className="text-[15px] font-bold tabular-nums">{peak.row.hour} 時台</span>
                <span className="tabular-nums">
                  {peak.row.count} 件（{peak.percent}%）
                </span>
              </p>
            )}
            <ColumnChart ariaLabel="時間帯ごとの予約数" formatValue={countText} items={series.hours.map((r) => ({ label: `${r.hour}時`, title: `${r.hour} 時台`, value: r.count }))} />
          </AnalyticsCard>
        </div>
      )}

      {activeTab === 'customers' && (
        <div className="space-y-3 md:space-y-4" data-slot="analytics-customers">
          <p className="px-1 text-xs text-muted-foreground">予約フォームで選択された内容の集計です（フォームで項目を表示していない予約は数えません）</p>
          <div className="grid grid-cols-[minmax(0,1fr)] gap-3 md:grid-cols-[repeat(3,minmax(0,1fr))] md:gap-4">
            <AnalyticsCard title="性別">
              <ShareList rows={shareRows(data.customer_demographics.gender)} unit="件" />
            </AnalyticsCard>
            <AnalyticsCard title="ご来店回数">
              <ShareList rows={shareRows(data.customer_demographics.visit_count)} unit="件" />
            </AnalyticsCard>
            <AnalyticsCard title="クーポン利用">
              <ShareList rows={shareRows(data.customer_demographics.coupon_usage)} unit="件" />
            </AnalyticsCard>
          </div>
        </div>
      )}

      {activeTab === 'revenue' && (
        <div className="space-y-3 md:space-y-4" data-slot="analytics-revenue">
          <div className="grid grid-cols-[minmax(0,1fr)] gap-3 md:gap-4 lg:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)]">
            <AnalyticsCard title="月別売上" hint="メニュー料金とオプション料金の合計（予約日の月）">
              <ColumnChart
                ariaLabel="月ごとの売上"
                axisWidth={44}
                formatAxis={yenAxis}
                formatValue={(v) => yen.format(v)}
                items={series.revenueMonths.map((r, i) => ({ label: monthAxisLabel(r.month, i), title: formatMonth(r.month), value: r.value }))}
              />
            </AnalyticsCard>
            <AnalyticsCard title="メニュー別売上" hint={`上位 ${TOP_LIMIT} 件。メニュー（サブメニュー）料金の合計`}>
              <RankBars rows={topRows(data.revenue_analysis.by_menu, (r) => r.revenue, TOP_LIMIT)} getLabel={(item) => item.menu_name} formatValue={(v) => yen.format(v)} />
            </AnalyticsCard>
          </div>
          <AnalyticsCard title="フォーム別売上" hint={formHint}>
            <FormBreakdownTable rows={data.by_form} selectedFormId={formId} onSelect={setFormId} />
          </AnalyticsCard>
        </div>
      )}
    </div>
  );
}
