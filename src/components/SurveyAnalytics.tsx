'use client';

/**
 * アンケートの分析（店舗管理者ページ / テナント側 店舗ページ共通）
 *
 * - 上に期間（回答した日）とアンケートの絞り込み、数字のタイル（回答数 / 回答した人数 / 2 回以上答えた人 / 最後の回答）
 * - その下のチップで 概要 / 質問ごとの回答 / 回答のタイミング を切り替える（画面の中の状態だけ。最初は「質問ごとの回答」）
 * - 質問ごとの集計は、アンケートを 1 つ選んだときだけ出る（アンケートによって質問が違うため）。
 *   アンケートが 1 つだけの店舗では、最初からそのアンケートを選んだ状態にする
 */
import { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { fetchWithAuth } from '@/lib/client-auth';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { ChipFilter } from '@/components/customers/ChipTabs';
import ColumnChart from '@/components/analytics/ColumnChart';
import { AnalyticsCard, AnalyticsStat, SegToggle, ShareList } from '@/components/analytics/AnalyticsParts';
import { fillDaySeries, fillMonthSeries, peakRow } from '@/lib/analytics-chart';
import { ANALYTICS_PERIOD_OPTIONS, resolveAnalyticsPeriod, type AnalyticsPeriodPreset } from '@/lib/reservation-analytics';
import type { SurveyAnalyticsResult, SurveyQuestionStat } from '@/lib/survey-analytics';

type AnalyticsData = SurveyAnalyticsResult & {
  forms: Array<{ id: string; name: string }>;
  period: { date_from: string | null; date_to: string | null };
  form_id: string | null;
};

interface SurveyAnalyticsProps {
  storeId: string;
  /** 初期の期間（省略時は「過去12か月」） */
  defaultPeriod?: AnalyticsPeriodPreset;
}

type AnalyticsTab = 'overview' | 'questions' | 'timing';

const ALL_FORMS = '__all__';

const ANALYTICS_TABS: Array<{ value: AnalyticsTab; label: string }> = [
  { value: 'overview', label: '概要' },
  { value: 'questions', label: '質問ごとの回答' },
  { value: 'timing', label: '回答のタイミング' },
];

const TYPE_LABELS: Record<string, string> = {
  text: '1 行の入力',
  textarea: '複数行の入力',
  radio: '単一選択',
  checkbox: '複数選択',
  select: 'ドロップダウン',
  date: '日付',
  datetime: '日時',
  birthday: '誕生日',
  address: '住所',
  multiple_dates: '第三希望日時',
  extra: '追加質問など',
};

/** ISO 日時 → 日本時間の "YYYY/M/D" */
function formatJstDay(iso: string | null) {
  if (!iso) return '—';
  const t = Date.parse(iso);
  if (Number.isNaN(t)) return '—';
  const d = new Date(t + 9 * 60 * 60 * 1000);
  return `${d.getUTCFullYear()}/${d.getUTCMonth() + 1}/${d.getUTCDate()}`;
}

function formatPeriodLabel(period: { date_from: string | null; date_to: string | null }) {
  const f = (s: string) => {
    const [y, m, d] = s.split('-');
    return `${y}/${parseInt(m, 10)}/${parseInt(d, 10)}`;
  };
  if (!period.date_from && !period.date_to) return '全期間';
  return `${period.date_from ? f(period.date_from) : ''} 〜 ${period.date_to ? f(period.date_to) : ''}`;
}

const Empty = ({ text = 'データがありません' }: { text?: string }) => <p className="py-6 text-center text-sm text-muted-foreground">{text}</p>;

/** 質問 1 つぶんの集計 */
function QuestionCard({ stat, index }: { stat: SurveyQuestionStat; index: number | null }) {
  return (
    <AnalyticsCard
      slot="survey-question-stat"
      title={`${index !== null ? `Q${index + 1}. ` : ''}${stat.title}`}
      hint={`回答 ${stat.answered} 件（回答率 ${stat.answer_rate}%）`}
      aside={<span className="shrink-0 whitespace-nowrap rounded-full bg-muted px-2.5 py-0.5 text-[11px] font-medium text-muted-foreground">{TYPE_LABELS[stat.type] ?? stat.type}</span>}
    >
      {stat.answered === 0 ? (
        <Empty text="この期間の回答はありません" />
      ) : stat.kind === 'choice' || stat.kind === 'prefecture' ? (
        <ShareList rows={stat.rows ?? []} unit=" 件" />
      ) : stat.kind === 'age' ? (
        <div className="space-y-3">
          {stat.average_age !== null && stat.average_age !== undefined && (
            <p className="text-sm">
              平均 <span className="font-semibold tabular-nums">{stat.average_age}</span> 歳
            </p>
          )}
          <ShareList rows={stat.rows ?? []} unit=" 件" />
        </div>
      ) : stat.kind === 'text' ? (
        <div className="space-y-2">
          <p className="text-xs text-muted-foreground">最近の回答（新しい順に {stat.samples?.length ?? 0} 件）</p>
          <ul className="space-y-1.5">
            {(stat.samples ?? []).map((s, i) => (
              <li key={i} className="whitespace-pre-wrap break-words rounded-xl bg-muted/60 px-3 py-2 text-sm">
                {s.text}
                <span className="ml-2 text-[11px] tabular-nums text-muted-foreground">{formatJstDay(s.submitted_at)}</span>
              </li>
            ))}
          </ul>
          <p className="text-xs text-muted-foreground">すべての回答は「回答一覧」で確認できます。</p>
        </div>
      ) : (
        <p className="text-sm text-muted-foreground">この回答タイプは、回答数だけを集計しています。内容は「回答一覧」で確認できます。</p>
      )}
    </AnalyticsCard>
  );
}

export default function SurveyAnalytics({ storeId, defaultPeriod = 'last_12_months' }: SurveyAnalyticsProps) {
  const [data, setData] = useState<AnalyticsData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<AnalyticsTab>('questions');
  const [trendUnit, setTrendUnit] = useState<'month' | 'day'>('month');
  const [period, setPeriod] = useState<AnalyticsPeriodPreset>(defaultPeriod);
  const [customFrom, setCustomFrom] = useState('');
  const [customTo, setCustomTo] = useState('');
  const [formId, setFormId] = useState<string>(ALL_FORMS);
  /** アンケートが 1 つだけの店舗で、最初に選ぶのを済ませたか（1 回だけ行う） */
  const autoPicked = useRef(false);

  const range = useMemo(() => {
    if (period === 'custom') return { date_from: customFrom || null, date_to: customTo || null };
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
      const response = await fetchWithAuth(`/api/stores/${storeId}/surveys/analytics${qs ? `?${qs}` : ''}`);
      if (response.ok) {
        const json = (await response.json()) as AnalyticsData;
        setData(json);
        // アンケートが 1 つだけなら、最初からそのアンケートを選ぶ（質問ごとの回答がすぐ見られる）
        if (!autoPicked.current) {
          autoPicked.current = true;
          if (formId === ALL_FORMS && Array.isArray(json.forms) && json.forms.length === 1) setFormId(json.forms[0].id);
        }
      } else {
        const body = await response.json().catch(() => ({}));
        setError(body?.error || '分析データの取得に失敗しました');
      }
    } catch (err) {
      console.error('Failed to fetch survey analytics:', err);
      setError('分析データの取得に失敗しました');
    } finally {
      setLoading(false);
    }
  }, [storeId, range.date_from, range.date_to, formId]);

  useEffect(() => {
    fetchAnalytics();
  }, [fetchAnalytics]);

  // 集計は回答のあった月・日だけを返すので、間の空いた所を 0 で埋めて並べる
  const series = useMemo(() => {
    if (!data) return null;
    const used = data.hourly.filter((h) => h.count > 0).map((h) => h.hour);
    return {
      months: fillMonthSeries(data.monthly.map((r) => ({ month: r.month, value: r.count }))),
      // 日ごとは期間が長いと読めないので、回答のある最後の日までの 31 日間だけ出す
      days: fillDaySeries(data.daily.map((r) => ({ date: r.date, value: r.count }))),
      // 時間帯は、回答のあった時間のあいだだけ出す
      hours: used.length === 0 ? [] : data.hourly.filter((h) => h.hour >= Math.min(...used) && h.hour <= Math.max(...used)),
    };
  }, [data]);

  const controls = (
    <div className="flex flex-col gap-2 lg:flex-row lg:flex-wrap lg:items-end lg:justify-between lg:gap-x-4">
      <ChipFilter ariaLabel="集計期間" items={ANALYTICS_PERIOD_OPTIONS.map((o) => ({ value: o.value, label: o.label }))} value={period} onChange={setPeriod} className="min-w-0" />
      <div className="flex min-w-0 flex-col gap-2 md:flex-row md:items-end md:gap-3">
        {period === 'custom' && (
          <div className="grid grid-cols-2 gap-2 md:flex md:items-end">
            <div className="space-y-1">
              <Label htmlFor="survey-analytics-date-from" className="text-xs text-muted-foreground">開始日</Label>
              <Input id="survey-analytics-date-from" type="date" value={customFrom} max={customTo || undefined} onChange={(e) => setCustomFrom(e.target.value)} className="h-9" />
            </div>
            <div className="space-y-1">
              <Label htmlFor="survey-analytics-date-to" className="text-xs text-muted-foreground">終了日</Label>
              <Input id="survey-analytics-date-to" type="date" value={customTo} min={customFrom || undefined} onChange={(e) => setCustomTo(e.target.value)} className="h-9" />
            </div>
          </div>
        )}
        <div className="md:ml-auto md:w-64">
          <Label htmlFor="survey-analytics-form" className="sr-only">アンケート</Label>
          <Select value={formId} onValueChange={setFormId}>
            <SelectTrigger id="survey-analytics-form" className="h-9 rounded-full bg-card">
              <SelectValue placeholder="すべてのアンケート" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={ALL_FORMS}>すべてのアンケート</SelectItem>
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
      <div className="space-y-3" aria-busy="true" data-slot="survey-analytics">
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
      <div className="space-y-3" data-slot="survey-analytics">
        {controls}
        <div className="rounded-2xl bg-card py-12 text-center text-sm text-muted-foreground ring-1 ring-black/[0.06]">{error || '分析データの取得に失敗しました'}</div>
      </div>
    );
  }

  const { summary } = data;
  const selectedForm = data.forms.find((f) => f.id === formId) ?? null;
  const mainQuestions = (data.questions ?? []).filter((s) => !s.extra);
  const extraQuestions = (data.questions ?? []).filter((s) => s.extra);
  const peakWeekday = peakRow(data.weekday);
  const peakHour = peakRow(series.hours);

  return (
    <div className={`min-w-0 space-y-3 md:space-y-4 ${loading ? 'opacity-60 transition-opacity' : ''}`} aria-busy={loading || undefined} data-slot="survey-analytics">
      {controls}
      {error && <p className="text-sm text-destructive">{error}</p>}

      <div className="grid grid-cols-[repeat(2,minmax(0,1fr))] gap-3 lg:grid-cols-[repeat(4,minmax(0,1fr))]">
        <AnalyticsStat label="回答数" value={String(summary.total)} unit="件" />
        <AnalyticsStat label="回答した人数" value={String(summary.respondents)} unit="人" note={summary.linked_customers !== null ? `うち顧客 ${summary.linked_customers} 人` : undefined} />
        <AnalyticsStat label="2 回以上答えた人" value={String(summary.repeat_respondents)} unit="人" />
        <AnalyticsStat label="最後の回答" value={formatJstDay(summary.last_submitted_at)} />
      </div>
      <p className="px-1 text-xs text-muted-foreground">
        集計対象: {formatPeriodLabel(data.period)}（回答した日）/ {selectedForm ? selectedForm.name : 'すべてのアンケート'}。
        {summary.anonymous > 0 && <> LINE の外から答えた回答が {summary.anonymous} 件あります（だれの回答か分からないので、1 件を 1 人として数えています）。</>}
      </p>

      <ChipFilter ariaLabel="分析の内容" items={ANALYTICS_TABS} value={activeTab} onChange={setActiveTab} />

      {/* 概要 */}
      {activeTab === 'overview' && (
        <div className="grid grid-cols-[minmax(0,1fr)] gap-3 md:gap-4 lg:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)]" data-slot="survey-overview">
          <AnalyticsCard
            slot="survey-trend"
            title="回答数の移り変わり"
            hint={trendUnit === 'month' ? '回答した月ごとの件数' : '回答のある最後の日までの 31 日間'}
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
              series.months.length === 0 ? (
                <Empty />
              ) : (
                <ColumnChart
                  items={series.months.map((m) => ({ label: `${Number(m.month.slice(5, 7))}月`, title: `${m.month.slice(0, 4)}年${Number(m.month.slice(5, 7))}月`, value: m.value }))}
                  ariaLabel="月ごとの回答数"
                />
              )
            ) : series.days.length === 0 ? (
              <Empty />
            ) : (
              <ColumnChart items={series.days.map((d) => ({ label: `${Number(d.date.slice(5, 7))}/${Number(d.date.slice(8, 10))}`, value: d.value }))} ariaLabel="日ごとの回答数" />
            )}
          </AnalyticsCard>

          <AnalyticsCard slot="survey-by-form" title="アンケートごとの回答数" hint="名前を押すと、そのアンケートだけで集計します（絞り込み中でもすべて表示）">
            {data.by_form.length === 0 ? (
              <Empty />
            ) : (
              <ul className="divide-y">
                {data.by_form.map((row) => {
                  const exists = data.forms.some((f) => f.id === row.form_id);
                  const active = formId === row.form_id;
                  return (
                    <li key={row.form_id} className={`grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 px-1 py-2.5 ${active ? 'rounded-lg bg-primary/5' : ''}`}>
                      <span className="min-w-0">
                        {exists ? (
                          <button
                            type="button"
                            aria-pressed={active}
                            title={active ? '絞り込みを解除' : 'このアンケートだけで集計'}
                            onClick={() => setFormId(active ? ALL_FORMS : row.form_id)}
                            className="max-w-full break-words rounded text-left text-sm font-medium hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                          >
                            {row.name}
                          </button>
                        ) : (
                          <span className="break-words text-sm text-muted-foreground">{row.name}</span>
                        )}
                        <span className="block text-xs tabular-nums text-muted-foreground">
                          {row.respondents} 人・最後の回答 {formatJstDay(row.last_submitted_at)}
                        </span>
                      </span>
                      <span className="whitespace-nowrap text-sm font-semibold tabular-nums">{row.count} 件</span>
                    </li>
                  );
                })}
              </ul>
            )}
          </AnalyticsCard>
        </div>
      )}

      {/* 質問ごとの回答 */}
      {activeTab === 'questions' && (
        <div className="space-y-3 md:space-y-4" data-slot="survey-questions">
          {!selectedForm ? (
            <div className="space-y-3 rounded-2xl bg-card p-4 ring-1 ring-black/[0.06] sm:p-5" data-slot="survey-pick-form">
              <p className="text-sm">質問ごとの集計は、アンケートを 1 つ選ぶと見られます（アンケートによって質問が違うため）。</p>
              {data.forms.length === 0 ? (
                <p className="text-sm text-muted-foreground">アンケートがまだありません。</p>
              ) : (
                <div className="flex flex-wrap gap-2">
                  {data.forms.map((f) => (
                    <button
                      key={f.id}
                      type="button"
                      onClick={() => setFormId(f.id)}
                      className="dash-press rounded-full bg-muted px-4 py-2 text-sm font-medium hover:bg-primary/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    >
                      {f.name}（{data.by_form.find((r) => r.form_id === f.id)?.count ?? 0}件）
                    </button>
                  ))}
                </div>
              )}
            </div>
          ) : summary.total === 0 ? (
            <div className="rounded-2xl bg-card py-10 text-center text-sm text-muted-foreground ring-1 ring-black/[0.06]">この期間の回答はありません。期間を広げてみてください。</div>
          ) : (
            <>
              <p className="px-1 text-xs text-muted-foreground">割合は、その質問に答えた回答を 100% としています。複数選択の質問は、合計が 100% を超えます。</p>
              <div className="grid grid-cols-[minmax(0,1fr)] gap-3 md:gap-4 lg:grid-cols-[repeat(2,minmax(0,1fr))]">
                {mainQuestions.map((stat, i) => <QuestionCard key={`${i}-${stat.title}`} stat={stat} index={i} />)}
              </div>
              {extraQuestions.length > 0 && (
                <>
                  <h4 className="px-1 pt-2 text-sm font-semibold text-muted-foreground">そのほかの回答項目（選択肢の追加質問・前に使っていた質問など）</h4>
                  <div className="grid grid-cols-[minmax(0,1fr)] gap-3 md:gap-4 lg:grid-cols-[repeat(2,minmax(0,1fr))]">
                    {extraQuestions.map((stat, i) => <QuestionCard key={`x-${i}-${stat.title}`} stat={stat} index={null} />)}
                  </div>
                </>
              )}
            </>
          )}
        </div>
      )}

      {/* 回答のタイミング */}
      {activeTab === 'timing' && (
        <div className="grid grid-cols-[minmax(0,1fr)] gap-3 md:gap-4 lg:grid-cols-[repeat(2,minmax(0,1fr))]" data-slot="survey-timing">
          <AnalyticsCard slot="survey-weekday" title="曜日ごとの回答数" hint={peakWeekday ? `いちばん多いのは ${peakWeekday.row.label}曜日（${peakWeekday.percent}%）。アンケートを案内する曜日の参考に` : 'アンケートを案内する曜日の参考に'}>
            {summary.total === 0 ? <Empty /> : <ColumnChart items={data.weekday.map((w) => ({ label: w.label, title: `${w.label}曜日`, value: w.count }))} ariaLabel="曜日ごとの回答数" />}
          </AnalyticsCard>
          <AnalyticsCard slot="survey-hourly" title="時間帯ごとの回答数" hint={peakHour ? `いちばん多いのは ${peakHour.row.hour}時台（${peakHour.percent}%）。回答した時刻（日本時間）` : '回答した時刻（日本時間）'}>
            {series.hours.length === 0 ? <Empty /> : <ColumnChart items={series.hours.map((h) => ({ label: `${h.hour}時`, title: `${h.hour}時台`, value: h.count }))} ariaLabel="時間帯ごとの回答数" />}
          </AnalyticsCard>
        </div>
      )}
    </div>
  );
}
