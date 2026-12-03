'use client';

/**
 * 店舗管理者ページの「アンケート管理」タブ
 *
 * - 上の切り替えで「回答一覧 / フォーム / 分析」に分ける（開くとすぐ届いた回答の一覧）
 * - 回答一覧は 1 件 1 行で、日付ごとにまとめる。行を押すと回答の中身が出る
 * - この部品の横幅が広いとき（SURVEY_PANE_MIN_WIDTH 以上）は、一覧の右に中身を並べる。狭いときは重ねて開く
 * - 回答・フォームの読み込みは親（ページ）が行う。ここは表示と絞り込み、どの回答を開いているかだけを持つ
 */
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { ChevronRight, ClipboardList, Copy, Edit, ExternalLink, Eye, FileText } from 'lucide-react';
import { stickyTabsClass, stickyToolsClass, STICKY_TOOLS_ALONE } from '@/lib/admin-sticky';
import GuidePillTabs from '@/components/feature-guide/GuidePillTabs';
import { GuideHint } from '@/components/StoreAdminGuide';
import MobileSheet from '@/components/customers/MobileSheet';
import SurveyResponseDetail from '@/components/surveys/SurveyResponseDetail';
import { SearchBar } from '@/components/ui/search-bar';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { STORE_ADMIN_HINTS } from '@/lib/store-admin-guide';
import { jstToday } from '@/lib/reservation-calendar';
import {
  SURVEY_PANE_MIN_WIDTH,
  SURVEY_RESPONSE_PAGE_SIZE,
  filterSurveyResponses,
  groupSurveyResponsesByDay,
  sortSurveyResponses,
  surveyAnswerPreview,
  surveyRespondentName,
  surveySubmittedParts,
  type SurveyResponseRow,
  type SurveysView,
} from '@/lib/survey-response-list';

const VIEW_LABELS: Record<SurveysView, string> = { list: '回答一覧', forms: 'フォーム', analytics: '分析' };

const FORM_STATUS: Record<string, { label: string; tone: string }> = {
  active: { label: '公開中', tone: 'bg-emerald-50 text-emerald-800' },
  inactive: { label: '非公開', tone: 'bg-slate-100 text-slate-600' },
  paused: { label: '一時停止', tone: 'bg-amber-50 text-amber-800' },
};

export interface SurveysTabProps {
  storeId: string;
  view: SurveysView;
  onViewChange: (view: SurveysView) => void;
  /** 「フォーム」を出すか（店舗管理者に表示するメニューの「フォーム管理」） */
  canSeeForms: boolean;
  /** 「分析」を出すか（店舗管理者に表示するメニューの「分析を表示」） */
  canSeeAnalytics: boolean;

  forms: any[];
  responses: any[];
  search: string;
  onSearchChange: (value: string) => void;
  /** 読み込みに使った検索の言葉（入力が落ち着いたあとの値） */
  appliedSearch: string;

  onEditForm: (form: any) => void;
  onCopyFormUrl: (form: any) => void;
  /** 回答した人の顧客詳細を開く（顧客管理を出している店舗だけ渡す） */
  onOpenCustomer?: (customerId: string) => void;
  /** 「分析」の中身 */
  analytics: ReactNode;
}

const surveyTitle = (form: any): string => form?.config?.basic_info?.title || 'アンケート';

export default function SurveysTab(props: SurveysTabProps) {
  const { storeId, view, forms, responses, canSeeForms, canSeeAnalytics } = props;
  const rootRef = useRef<HTMLDivElement>(null);
  const [wide, setWide] = useState(false);
  const [formFilter, setFormFilter] = useState('all');
  const [limit, setLimit] = useState(SURVEY_RESPONSE_PAGE_SIZE);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  /** 狭い画面で、回答の中身を重ねて開いているか */
  const [sheetOpen, setSheetOpen] = useState(false);

  // 画面の幅ではなく、この部品の横幅で決める（左のメニューのぶん狭くなるため）
  useEffect(() => {
    const el = rootRef.current;
    if (!el) return;
    const update = () => setWide(el.clientWidth >= SURVEY_PANE_MIN_WIDTH);
    update();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(update);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const today = jstToday();
  const formNameById = useMemo(() => {
    const map = new Map<string, string>();
    for (const f of forms) map.set(f.id, surveyTitle(f));
    return map;
  }, [forms]);
  const formNameOf = (response: any): string =>
    formNameById.get(response.survey_form_id) ?? (response.survey_forms ? response.survey_forms?.config?.basic_info?.title || response.survey_forms?.name || 'アンケート' : '削除されたアンケート');

  // 選んでいたアンケートが無くなったら「すべて」として扱う
  const activeFormFilter = formFilter === 'all' || formNameById.has(formFilter) ? formFilter : 'all';
  const filtered = useMemo(() => sortSurveyResponses(filterSurveyResponses(responses as SurveyResponseRow[], activeFormFilter)), [responses, activeFormFilter]);
  const groups = useMemo(() => groupSurveyResponsesByDay(filtered.slice(0, limit), today), [filtered, limit, today]);

  const views = (['list', ...(canSeeForms ? ['forms'] : []), ...(canSeeAnalytics ? ['analytics'] : [])] as SurveysView[]).map((id) => ({ id, label: VIEW_LABELS[id] }));
  const showPane = wide && view === 'list';
  // いまの一覧に無い回答は、選んでいないものとして扱う
  const selected = selectedId !== null ? (filtered.find((r) => r.id === selectedId) ?? null) : null;

  const select = (response: SurveyResponseRow) => {
    setSelectedId(response.id);
    setSheetOpen(!showPane);
  };
  const detailOf = (response: SurveyResponseRow, onOpenCustomer: SurveysTabProps['onOpenCustomer']) => (
    <SurveyResponseDetail key={response.id} response={response} formName={formNameOf(response)} today={today} onOpenCustomer={onOpenCustomer} />
  );

  return (
    <div ref={rootRef} className="w-full p-4 lg:p-6" data-slot="surveys-tab">
      <header className="mb-4">
        <h1 className="admin-page-title text-[22px] font-bold leading-snug">アンケート管理</h1>
        <p className="text-[13px] text-muted-foreground">お客様から届いたアンケートの回答を確認します</p>
      </header>

      {views.length > 1 && (
        <div className={stickyTabsClass(!wide)} data-slot="surveys-view-tabs">
          <GuidePillTabs items={views} value={view} onChange={props.onViewChange} label="アンケート管理の表示" />
        </div>
      )}

      {view === 'forms' && (
        <section data-slot="surveys-forms">
          <div className="mb-3">
            <GuideHint text={STORE_ADMIN_HINTS.surveyForms} />
          </div>
          {forms.length === 0 ? (
            <div className="rounded-2xl bg-card py-10 text-center text-sm text-muted-foreground">
              <FileText className="mx-auto mb-2 h-8 w-8 opacity-50" aria-hidden="true" />
              まだアンケートが作成されていません
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-3 md:grid-cols-2 2xl:grid-cols-3">
              {forms.map((form) => {
                const status = FORM_STATUS[form.status] ?? { label: '不明', tone: 'bg-slate-100 text-slate-600' };
                const deployUrl: string | undefined = form.static_deploy?.deploy_url;
                const count = responses.filter((r) => r.survey_form_id === form.id).length;
                return (
                  <article key={form.id} className="flex flex-col gap-3 rounded-2xl bg-card p-4" data-slot="survey-form-card">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <h3 className="break-words text-[15px] font-semibold">{surveyTitle(form)}</h3>
                        <p className="text-xs text-muted-foreground">最終更新 {new Date(form.updated_at).toLocaleDateString('ja-JP')}</p>
                      </div>
                      <div className="flex shrink-0 flex-col items-end gap-1">
                        <span className={`whitespace-nowrap rounded-full px-2.5 py-0.5 text-xs font-semibold ${status.tone}`}>{status.label}</span>
                        {form.draft_status === 'draft' && <span className="whitespace-nowrap rounded-full bg-primary/10 px-2.5 py-0.5 text-xs font-semibold text-primary">下書きあり</span>}
                      </div>
                    </div>

                    {deployUrl ? (
                      <div className="flex items-center justify-between gap-2 rounded-xl bg-background py-1.5 pl-3 pr-1.5">
                        <span className="text-[13px] font-medium">公開中URL</span>
                        <span className="flex gap-1.5">
                          <button
                            type="button"
                            onClick={() => window.open(deployUrl, '_blank')}
                            className="dash-press inline-flex min-h-8 items-center gap-1 rounded-full bg-card px-3 text-xs font-semibold ring-1 ring-inset ring-border focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                          >
                            <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                            開く
                          </button>
                          <button
                            type="button"
                            onClick={() => props.onCopyFormUrl(form)}
                            className="dash-press inline-flex min-h-8 items-center gap-1 rounded-full bg-card px-3 text-xs font-semibold ring-1 ring-inset ring-border focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                          >
                            <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                            コピー
                          </button>
                        </span>
                      </div>
                    ) : (
                      <p className="rounded-xl bg-amber-50 px-3 py-2 text-xs text-amber-900">準備中 - 数秒後にページを再読み込みしてください</p>
                    )}

                    <div className="mt-auto flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={() => props.onEditForm(form)}
                        className="dash-press inline-flex min-h-9 items-center gap-1.5 rounded-full bg-foreground px-4 text-[13px] font-semibold text-background focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
                      >
                        <Edit className="h-4 w-4" aria-hidden="true" />
                        編集
                      </button>
                      <button
                        type="button"
                        onClick={() => window.open(`/preview/${storeId}/surveys/${form.id}`, '_blank')}
                        className="dash-press inline-flex min-h-9 items-center gap-1.5 rounded-full bg-card px-4 text-[13px] font-semibold ring-1 ring-inset ring-border focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                      >
                        <Eye className="h-4 w-4" aria-hidden="true" />
                        プレビュー
                      </button>
                      {!props.appliedSearch && (
                        <button
                          type="button"
                          data-slot="survey-form-responses"
                          onClick={() => {
                            setFormFilter(form.id);
                            setLimit(SURVEY_RESPONSE_PAGE_SIZE);
                            props.onViewChange('list');
                          }}
                          className="dash-press ml-auto inline-flex min-h-9 items-center gap-0.5 rounded-full px-2 text-[13px] font-semibold text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                        >
                          回答 <span className="tabular-nums">{count}</span> 件
                          <ChevronRight className="h-4 w-4" aria-hidden="true" />
                        </button>
                      )}
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </section>
      )}

      {view === 'analytics' && (
        <section data-slot="surveys-analytics">
          <div className="mb-3">
            <GuideHint text={STORE_ADMIN_HINTS.surveyAnalytics} />
          </div>
          {props.analytics}
        </section>
      )}

      {view === 'list' && (
        <section data-slot="surveys-list">
          <div className="mb-3">
            <GuideHint text={STORE_ADMIN_HINTS.surveyResponses} />
          </div>

          {/* 切り替えを出していない店舗では、上の段が無いので、いちばん上に貼り付ける */}
          <div className={stickyToolsClass(!wide)} style={views.length > 1 ? undefined : STICKY_TOOLS_ALONE} data-slot="surveys-tools">
          <div className="flex flex-wrap items-center gap-2">
            <div className="min-w-[9rem] flex-1 sm:min-w-[14rem]">
              <SearchBar value={props.search} onChange={props.onSearchChange} placeholder="回答内容 / 回答者で検索…" ariaLabel="アンケート回答を検索" />
            </div>
            {forms.length > 1 && (
              <Select
                value={activeFormFilter}
                onValueChange={(v) => {
                  setFormFilter(v);
                  setLimit(SURVEY_RESPONSE_PAGE_SIZE);
                }}
              >
                <SelectTrigger className="w-[8.5rem] max-w-full sm:w-[12.5rem]" aria-label="アンケートで絞り込み">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">すべてのアンケート</SelectItem>
                  {forms.map((f) => (
                    <SelectItem key={f.id} value={f.id}>
                      {surveyTitle(f)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            )}
          </div>
          </div>

          <div className={showPane ? 'grid grid-cols-[minmax(0,1.5fr)_minmax(21rem,1fr)] items-start gap-4' : ''}>
            <div className="min-w-0">
              {filtered.length === 0 ? (
                <div className="rounded-2xl bg-card px-4 py-10 text-center text-sm text-muted-foreground" data-slot="surveys-empty">
                  <ClipboardList className="mx-auto mb-2 h-8 w-8 opacity-50" aria-hidden="true" />
                  {props.appliedSearch ? (
                    `「${props.appliedSearch}」に一致する回答が見つかりませんでした`
                  ) : responses.length === 0 ? (
                    <>
                      まだ回答がありません
                      <span className="mt-1 block text-xs">アンケートフォームを公開すると、回答がここに表示されます</span>
                    </>
                  ) : (
                    'このアンケートの回答はまだありません'
                  )}
                </div>
              ) : (
                <>
                  <p className="mb-1 px-1 text-xs tabular-nums text-muted-foreground" data-slot="surveys-total">
                    {filtered.length} 件
                  </p>
                  {groups.map((group) => (
                    <div key={group.date || 'none'} className="mb-3" data-slot="surveys-day">
                      <h2 className="flex items-baseline gap-2 px-1 pb-1.5 pt-1 text-[13px] font-bold">
                        {group.label}
                        {group.sub && <span className="font-normal text-muted-foreground">{group.sub}</span>}
                        <span className="font-normal text-muted-foreground">{group.items.length} 件</span>
                      </h2>
                      <ul className="rounded-2xl bg-card p-1.5">
                        {group.items.map((response, i) => {
                          const current = showPane && selected?.id === response.id;
                          const prevCurrent = showPane && i > 0 && selected?.id === group.items[i - 1].id;
                          const name = surveyRespondentName(response);
                          const preview = surveyAnswerPreview(response);
                          const { time } = surveySubmittedParts(response.submitted_at);
                          return (
                            <li key={response.id} className={i === 0 || current || prevCurrent ? '' : 'border-t border-border'}>
                              <button
                                type="button"
                                data-slot="survey-response-row"
                                aria-current={current ? 'true' : undefined}
                                onClick={() => select(response)}
                                className={`dash-row grid w-full grid-cols-[3.25rem_minmax(0,1fr)_auto] items-start gap-3 rounded-xl px-2 py-3 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
                                  current ? 'bg-primary/10 shadow-[inset_3px_0_0_hsl(var(--primary))]' : ''
                                }`}
                              >
                                <span className="text-base font-bold leading-tight tabular-nums">{time || '—'}</span>
                                <span className="min-w-0">
                                  <span className={`block break-words font-semibold ${name ? '' : 'text-muted-foreground'}`}>{name || '名前なし'}</span>
                                  <span className="block break-words text-[13px] text-muted-foreground">{formNameOf(response)}</span>
                                  {preview && <span className="mt-0.5 line-clamp-2 block break-words text-[13px]">{preview}</span>}
                                </span>
                                <ChevronRight className="mt-1 h-4 w-4 shrink-0 text-muted-foreground/60" aria-hidden="true" />
                              </button>
                            </li>
                          );
                        })}
                      </ul>
                    </div>
                  ))}
                  {filtered.length > limit && (
                    <div className="py-2 text-center">
                      <button
                        type="button"
                        onClick={() => setLimit((n) => n + SURVEY_RESPONSE_PAGE_SIZE)}
                        className="dash-press rounded-full bg-card px-5 py-2 text-sm font-semibold ring-1 ring-inset ring-border focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                      >
                        さらに表示（残り {filtered.length - limit} 件）
                      </button>
                    </div>
                  )}
                </>
              )}
            </div>

            {showPane && (
              <aside className="sticky top-4 max-h-[calc(100dvh-2rem)] overflow-y-auto rounded-2xl bg-card p-5" data-slot="surveys-pane" aria-label="回答の内容">
                {selected ? detailOf(selected, props.onOpenCustomer) : <p className="py-16 text-center text-sm text-muted-foreground">回答を選ぶと、ここに内容が出ます</p>}
              </aside>
            )}
          </div>

          {/* 狭い画面: 回答の中身を重ねて開く（スマホ = 全画面） */}
          <MobileSheet presentation="sheet" open={!showPane && sheetOpen && selected !== null} onOpenChange={setSheetOpen} title="回答の内容" description="アンケートの回答の内容" desktopClassName="md:max-w-xl">
            <div className="p-4">
              {selected &&
                detailOf(
                  selected,
                  props.onOpenCustomer
                    ? (customerId) => {
                        // 重ねて開いた画面を閉じてから、顧客詳細を開く（2 つを重ねない）
                        setSheetOpen(false);
                        props.onOpenCustomer?.(customerId);
                      }
                    : undefined
                )}
            </div>
          </MobileSheet>
        </section>
      )}
    </div>
  );
}
