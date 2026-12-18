'use client';

/**
 * プロダクトヘルススコア（全店舗）— マスター管理者のページ専用
 * 店舗がこのシステムをどれくらい使っているかを 0〜100 点にしたものと、機能ごとの利用状況。
 * 件数だけを出し、お客様の情報は出さない。集計は保存せず、開いたときに計算する
 */
import React, { Fragment, useCallback, useEffect, useMemo, useState } from 'react';
import { Download, RefreshCw } from 'lucide-react';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import { useToast } from '@/components/ui/use-toast';
import { fetchWithAuth } from '@/lib/client-auth';
import {
  HEALTH_FEATURES,
  HEALTH_LEVELS,
  HEALTH_SCORE_MAX,
  healthLevelLabel,
  isTestStoreName,
  summarizeHealth,
  summarizeHealthFeatures,
  type HealthLevel,
  type HealthStoreRow,
} from '@/lib/product-health';

interface Report {
  generated_at: string;
  window_days: number;
  rows: HealthStoreRow[];
  unavailable: string[];
}

const LEVEL_CLASS: Record<HealthLevel, string> = {
  good: 'border-green-200 bg-green-50 text-green-800',
  ok: 'border-sky-200 bg-sky-50 text-sky-800',
  watch: 'border-amber-200 bg-amber-50 text-amber-800',
  dormant: 'border-gray-200 bg-gray-100 text-gray-600',
};
const LEVEL_BAR: Record<HealthLevel, string> = { good: 'bg-green-500', ok: 'bg-sky-500', watch: 'bg-amber-500', dormant: 'bg-gray-400' };

const fmtDate = (iso: string | null) => (iso ? new Date(iso).toLocaleDateString('ja-JP', { timeZone: 'Asia/Tokyo', year: 'numeric', month: 'numeric', day: 'numeric' }) : '—');
const fmtDateTime = (iso: string) => new Date(iso).toLocaleString('ja-JP', { timeZone: 'Asia/Tokyo', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' });

export default function ProductHealthPanel() {
  const { toast } = useToast();
  const [report, setReport] = useState<Report | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [downloading, setDownloading] = useState(false);
  const [view, setView] = useState<'stores' | 'features'>('stores');
  const [excludeTest, setExcludeTest] = useState(true);
  const [level, setLevel] = useState<HealthLevel | 'all'>('all');
  const [query, setQuery] = useState('');
  const [openStore, setOpenStore] = useState<string | null>(null);
  const [openFeature, setOpenFeature] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetchWithAuth('/api/master-admin/product-health', { credentials: 'include', cache: 'no-store' });
      const json = await res.json().catch(() => null);
      if (!res.ok) {
        setLoadError(json?.error || 'ヘルススコアの集計に失敗しました');
        return;
      }
      setReport(json);
      setLoadError(null);
    } catch {
      setLoadError('ヘルススコアの集計に失敗しました');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  // 集計の対象（テスト用らしい店舗を外すかどうか）
  const baseRows = useMemo(() => (report?.rows || []).filter((r) => !excludeTest || !isTestStoreName(r.store_name)), [report, excludeTest]);
  const summary = useMemo(() => summarizeHealth(baseRows), [baseRows]);
  const features = useMemo(() => summarizeHealthFeatures(baseRows), [baseRows]);
  const hiddenTestCount = (report?.rows.length || 0) - baseRows.length;
  const shownRows = useMemo(() => {
    const q = query.trim().toLowerCase();
    return baseRows.filter(
      (r) => (level === 'all' || r.level === level) && (!q || `${r.store_name} ${r.store_id} ${r.org_name}`.toLowerCase().includes(q))
    );
  }, [baseRows, level, query]);

  const download = async (type: 'stores' | 'features') => {
    if (downloading) return;
    setDownloading(true);
    try {
      const res = await fetchWithAuth(`/api/master-admin/product-health?format=csv&type=${type}${excludeTest ? '&exclude_test=1' : ''}`, { credentials: 'include', cache: 'no-store' });
      if (!res.ok) {
        toast({ title: 'ダウンロードできませんでした', description: 'もう一度お試しください', variant: 'destructive' });
        return;
      }
      const name = /filename="([^"]+)"/.exec(res.headers.get('content-disposition') || '')?.[1] || `product-health-${type}.csv`;
      const url = URL.createObjectURL(await res.blob());
      const a = document.createElement('a');
      a.href = url;
      a.download = name;
      a.click();
      URL.revokeObjectURL(url);
    } catch {
      toast({ title: 'ダウンロードできませんでした', description: 'もう一度お試しください', variant: 'destructive' });
    } finally {
      setDownloading(false);
    }
  };

  return (
    <Card data-slot="product-health">
      <CardHeader>
        <CardTitle className="text-base">プロダクトヘルススコア</CardTitle>
        <CardDescription>
          店舗がこのシステムをどれくらい使っているかを、0〜100 点で表したものです。点数の低い店舗は、使われなくなってきている（解約につながりやすい）店舗なので、声をかける目安にします。「機能ごと」では、どの機能がよく使われているかを見られます。直近 30 日の動きから、開いたときに計算します。
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4 text-sm">
        <details className="rounded-md border bg-muted/30 p-3 text-xs" data-slot="product-health-rule">
          <summary className="cursor-pointer font-medium">点数の付け方（合計 100 点）</summary>
          <ul className="mt-2 list-disc space-y-1 pl-5 text-muted-foreground">
            <li>
              <b className="text-foreground">予約の動き {HEALTH_SCORE_MAX.booking} 点</b>: 直近 30 日に受け付けた予約の数（1 件〜 10 点 / 5 件〜 18 点 / 15 件〜 24 点 / 30 件〜 30 点。キャンセルは除く・手動予約は含む）+ その前の 30 日と比べて 9 割以上なら 10 点・6 割以上なら 5 点
            </li>
            <li>
              <b className="text-foreground">管理画面の利用 {HEALTH_SCORE_MAX.admin} 点</b>: 店舗が管理画面を最後に使った日（7 日以内 20 点 / 30 日以内 12 点 / 90 日以内 5 点）。店舗管理者のログイン・手動予約・配信の作成・トークの返信・回数券を渡した日のうち、いちばん新しい日で見ます（ログインしたままの店舗は古く出ることがある、目安です）
            </li>
            <li>
              <b className="text-foreground">使っている機能の数 {HEALTH_SCORE_MAX.features} 点</b>: 予約フォームのほかに使っている機能 1 つにつき 5 点（5 つまで）
            </li>
            <li>
              <b className="text-foreground">初期設定 {HEALTH_SCORE_MAX.setup} 点</b>: Google カレンダー・公式 LINE・公開中の予約フォーム が各 5 点
            </li>
            <li>
              状態: {HEALTH_LEVELS.map((l) => `${l.label} = ${l.description}`).join(' ／ ')}
            </li>
          </ul>
        </details>

        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex rounded-md border p-0.5" role="radiogroup" aria-label="表示の切り替え">
            {([['stores', '店舗ごと'], ['features', '機能ごと']] as const).map(([id, label]) => (
              <button
                key={id}
                type="button"
                role="radio"
                aria-checked={view === id}
                onClick={() => setView(id)}
                data-slot={`product-health-view-${id}`}
                className={`rounded px-3 py-1 text-xs font-medium ${view === id ? 'bg-foreground text-background' : 'text-muted-foreground hover:text-foreground'}`}
              >
                {label}
              </button>
            ))}
          </div>
          <label className="flex items-center gap-1.5 text-xs">
            <input type="checkbox" checked={excludeTest} onChange={(e) => setExcludeTest(e.target.checked)} data-slot="product-health-exclude-test" />
            名前に「テスト」「デモ」などを含む店舗を除く{hiddenTestCount > 0 ? `（${hiddenTestCount} 店舗）` : ''}
          </label>
          <div className="ml-auto flex flex-wrap items-center gap-2">
            {report && <span className="text-xs text-muted-foreground">{fmtDateTime(report.generated_at)} 時点</span>}
            <Button type="button" variant="outline" size="sm" onClick={() => void load()} disabled={loading}>
              <RefreshCw className="mr-1 h-4 w-4" aria-hidden="true" />
              {loading ? '集計中…' : '集計し直す'}
            </Button>
            <Button type="button" variant="outline" size="sm" onClick={() => void download('stores')} disabled={downloading || !report} data-slot="product-health-csv-stores">
              <Download className="mr-1 h-4 w-4" aria-hidden="true" />
              店舗ごとの CSV
            </Button>
            <Button type="button" variant="outline" size="sm" onClick={() => void download('features')} disabled={downloading || !report} data-slot="product-health-csv-features">
              <Download className="mr-1 h-4 w-4" aria-hidden="true" />
              機能ごとの CSV
            </Button>
          </div>
        </div>

        {loadError && <p className="rounded-md border border-red-200 bg-red-50 p-3 text-red-700">{loadError}</p>}
        {!report && !loadError && <p className="rounded-md border bg-muted/30 p-6 text-center text-muted-foreground">集計中…</p>}
        {report && report.unavailable.length > 0 && (
          <p className="rounded-md border border-amber-200 bg-amber-50 p-3 text-xs text-amber-800">
            読み込めなかったデータがあります（{report.unavailable.join('・')}）。そのぶんは 0 件として数えています。
          </p>
        )}

        {report && (
          <>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6" data-slot="product-health-summary">
              <Tile label="店舗の数" value={`${summary.stores}`} />
              <Tile label="平均の点数" value={summary.average === null ? '—' : `${summary.average} 点`} />
              {HEALTH_LEVELS.map((l) => (
                <button
                  key={l.key}
                  type="button"
                  onClick={() => {
                    setLevel(level === l.key ? 'all' : l.key);
                    setView('stores');
                  }}
                  aria-pressed={level === l.key}
                  title={l.description}
                  className={`rounded-md border p-3 text-left ${level === l.key ? 'ring-2 ring-foreground' : ''} ${LEVEL_CLASS[l.key]}`}
                  data-slot={`product-health-level-${l.key}`}
                >
                  <p className="text-xs">{l.label}</p>
                  <p className="mt-1 text-lg font-bold">{summary.levels[l.key]} 店舗</p>
                </button>
              ))}
            </div>

            {view === 'stores' ? (
              <>
                <div className="flex flex-wrap items-center gap-2">
                  <Input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="店舗名・店舗 ID・テナントで探す" className="max-w-xs" />
                  {level !== 'all' && (
                    <Button type="button" variant="ghost" size="sm" onClick={() => setLevel('all')}>
                      「{healthLevelLabel(level)}」の絞り込みを外す
                    </Button>
                  )}
                  <span className="text-xs text-muted-foreground">{shownRows.length} 店舗（行を押すと、使っている機能が出ます）</span>
                </div>
                {shownRows.length === 0 ? (
                  <p className="rounded-md border bg-muted/30 p-6 text-center text-muted-foreground">当てはまる店舗はありません。</p>
                ) : (
                  <div className="overflow-x-auto rounded-md border">
                    <table className="w-full min-w-[920px] text-left text-xs" data-slot="product-health-stores">
                      <thead className="bg-muted/50 text-muted-foreground">
                        <tr>
                          <th className="px-3 py-2 font-medium">店舗</th>
                          <th className="px-3 py-2 font-medium">点数</th>
                          <th className="px-3 py-2 font-medium">内訳（予約 / 管理画面 / 機能 / 設定）</th>
                          <th className="px-3 py-2 text-right font-medium">30 日の予約（その前）</th>
                          <th className="px-3 py-2 font-medium">管理画面を最後に使った日</th>
                          <th className="px-3 py-2 text-right font-medium">機能の数</th>
                          <th className="px-3 py-2 font-medium">気になる点</th>
                        </tr>
                      </thead>
                      <tbody>
                        {shownRows.map((r) => (
                          <Fragment key={r.store_id}>
                            <tr className="cursor-pointer border-t hover:bg-muted/30" onClick={() => setOpenStore(openStore === r.store_id ? null : r.store_id)} data-slot="product-health-store-row">
                              <td className="px-3 py-2">
                                <span className="font-medium">{r.store_name}</span>
                                <span className="ml-2 text-muted-foreground">{r.store_id}</span>
                                {r.is_new && <Badge variant="outline" className="ml-2 text-[10px]">新しい店舗</Badge>}
                                {r.org_name && <p className="text-muted-foreground">{r.org_name}</p>}
                              </td>
                              <td className="px-3 py-2">
                                <div className="flex items-center gap-2">
                                  <span className="w-7 text-right text-sm font-bold tabular-nums">{r.score}</span>
                                  <span className="h-1.5 w-16 overflow-hidden rounded-full bg-muted" aria-hidden="true">
                                    <span className={`block h-full ${LEVEL_BAR[r.level]}`} style={{ width: `${r.score}%` }} />
                                  </span>
                                  <Badge variant="outline" className={`text-[10px] ${LEVEL_CLASS[r.level]}`}>{healthLevelLabel(r.level)}</Badge>
                                </div>
                              </td>
                              <td className="px-3 py-2 tabular-nums text-muted-foreground">
                                {r.parts.booking} / {r.parts.admin} / {r.parts.features} / {r.parts.setup}
                              </td>
                              <td className="px-3 py-2 text-right tabular-nums">
                                {r.bookings_30.toLocaleString()}
                                <span className={`ml-1 ${r.trend === 'down' ? 'text-red-600' : 'text-muted-foreground'}`}>（{r.bookings_prev_30.toLocaleString()}）</span>
                              </td>
                              <td className="px-3 py-2">
                                {fmtDate(r.last_admin_at)}
                                {r.days_since_admin !== null && <span className="ml-1 text-muted-foreground">（{r.days_since_admin} 日前）</span>}
                              </td>
                              <td className="px-3 py-2 text-right tabular-nums">{r.feature_count}</td>
                              <td className="px-3 py-2 text-amber-800">{r.alerts.join(' / ') || <span className="text-muted-foreground">—</span>}</td>
                            </tr>
                            {openStore === r.store_id && (
                              <tr className="border-t bg-muted/20" data-slot="product-health-store-detail">
                                <td colSpan={7} className="px-3 py-3">
                                  <p className="mb-2 text-muted-foreground">
                                    初期設定: Google カレンダー {r.setup.calendar ? '○' : '✕'} ／ 公式 LINE {r.setup.line ? '○' : '✕'} ／ 公開中の予約フォーム {r.setup.published_form ? '○' : '✕'}
                                    {r.created_at && ` ／ 店舗を作った日 ${fmtDate(r.created_at)}`}
                                  </p>
                                  <div className="flex flex-wrap gap-1.5">
                                    {HEALTH_FEATURES.map((f) => {
                                      const n = r.features[f.key];
                                      return (
                                        <span key={f.key} title={f.unit} className={`rounded-full border px-2 py-0.5 ${n > 0 ? 'border-green-200 bg-green-50 text-green-800' : 'bg-background text-muted-foreground'}`}>
                                          {f.label}
                                          {n > 0 ? ` ${n.toLocaleString()}` : ' —'}
                                        </span>
                                      );
                                    })}
                                  </div>
                                </td>
                              </tr>
                            )}
                          </Fragment>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </>
            ) : (
              <div className="overflow-x-auto rounded-md border">
                <table className="w-full min-w-[640px] text-left text-xs" data-slot="product-health-features">
                  <thead className="bg-muted/50 text-muted-foreground">
                    <tr>
                      <th className="px-3 py-2 font-medium">機能</th>
                      <th className="px-3 py-2 font-medium">使っている店舗（{summary.stores} 店舗のうち）</th>
                      <th className="px-3 py-2 text-right font-medium">数の合計</th>
                      <th className="px-3 py-2 font-medium">数の意味</th>
                    </tr>
                  </thead>
                  <tbody>
                    {features.map((f) => (
                      <Fragment key={f.key}>
                        <tr className="cursor-pointer border-t hover:bg-muted/30" onClick={() => setOpenFeature(openFeature === f.key ? null : f.key)} data-slot="product-health-feature-row">
                          <td className="px-3 py-2 font-medium">{f.label}</td>
                          <td className="px-3 py-2">
                            <div className="flex items-center gap-2">
                              <span className="h-2 w-40 overflow-hidden rounded-full bg-muted" aria-hidden="true">
                                <span className="block h-full bg-[#d96c0b]" style={{ width: `${f.rate ?? 0}%` }} />
                              </span>
                              <span className="tabular-nums">
                                {f.stores_using} 店舗（{f.rate ?? 0}%）
                              </span>
                            </div>
                          </td>
                          <td className="px-3 py-2 text-right tabular-nums">{f.total.toLocaleString()}</td>
                          <td className="px-3 py-2 text-muted-foreground">
                            {f.unit}（{f.kind === 'activity' ? '直近 30 日の動き' : 'いまの設定'}）
                          </td>
                        </tr>
                        {openFeature === f.key && (
                          <tr className="border-t bg-muted/20" data-slot="product-health-feature-detail">
                            <td colSpan={4} className="px-3 py-3 text-muted-foreground">
                              {f.stores_using === 0
                                ? 'この機能を使っている店舗は、まだありません。'
                                : `使っている店舗: ${baseRows
                                    .filter((r) => r.features[f.key] > 0)
                                    .sort((a, b) => b.features[f.key] - a.features[f.key])
                                    .map((r) => `${r.store_name}（${r.features[f.key].toLocaleString()}）`)
                                    .join('、')}`}
                            </td>
                          </tr>
                        )}
                      </Fragment>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            <p className="text-xs text-muted-foreground">
              件数だけを出しています（お客様の情報は出しません）。点数は目安です。新しい店舗（作って 30 日以内）は、点数が低くて当たり前です。
            </p>
          </>
        )}
      </CardContent>
    </Card>
  );
}

function Tile({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-md border bg-muted/30 p-3">
      <p className="text-xs text-muted-foreground">{label}</p>
      <p className="mt-1 text-lg font-bold">{value}</p>
    </div>
  );
}
