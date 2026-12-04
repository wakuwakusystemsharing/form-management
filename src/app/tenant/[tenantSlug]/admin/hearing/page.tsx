'use client';

/**
 * ヒアリングシートの一覧（運営向け）
 * この一覧には、ほかの店舗の名前が出る。画面共有は、シートを開いてから始める（シートの画面には、そのシートの内容しか出ない）。
 * /tenant/{slug}/admin/* はミドルウェアがログインを確かめる
 */
import { useCallback, useEffect, useState } from 'react';
import { useParams, useRouter } from 'next/navigation';
import { ArrowLeft, ClipboardList, Plus } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { fetchWithAuth } from '@/lib/client-auth';
import { HEARING_KINDS, hearingPendingLabel, hearingStatusLabel } from '@/lib/hearing-sheet';
import type { HearingSheet, HearingStatus } from '@/types/hearing';

type Row = Omit<HearingSheet, 'data' | 'change' | 'survey' | 'lottery' | 'wall' | 'richmenu' | 'internal_note'>;

const KIND_BADGE: Record<HearingSheet['kind'], string> = { reservation: '予約', survey: 'アンケート', lottery: '抽選', wall: '寄せ書き', richmenu: 'リッチメニュー', change: '変更' };
/** 種類 → 新しいシートの URL の最後の部分 */
const NEW_PATHS: Record<HearingSheet['kind'], string> = { reservation: 'new', survey: 'new-survey', lottery: 'new-lottery', wall: 'new-wall', richmenu: 'new-richmenu', change: 'new-change' };

const FILTERS: Array<{ id: HearingStatus | 'all'; label: string }> = [
  { id: 'all', label: 'すべて' },
  { id: 'draft', label: '入力中' },
  { id: 'ready', label: '未反映・未対応' },
  { id: 'imported', label: '反映済み・対応済み' },
];

const BADGE: Record<HearingStatus, string> = {
  draft: 'bg-slate-100 text-slate-700',
  ready: 'bg-amber-100 text-amber-800',
  imported: 'bg-emerald-100 text-emerald-800',
};

export default function HearingListPage() {
  const router = useRouter();
  const params = useParams();
  const tenantSlug = params.tenantSlug as string;
  const [rows, setRows] = useState<Row[] | null>(null);
  const [error, setError] = useState('');
  /** 「新しいシート」の、種類を選ぶ欄を開いているか */
  const [picking, setPicking] = useState(false);
  const [filter, setFilter] = useState<HearingStatus | 'all'>('all');

  const load = useCallback(async () => {
    try {
      const res = await fetchWithAuth(`/api/hearing-sheets?tenant=${encodeURIComponent(tenantSlug)}`, { credentials: 'include' });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json.error || 'ヒアリングシートの取得に失敗しました');
      setRows(json.sheets || []);
      setError('');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'ヒアリングシートの取得に失敗しました');
      setRows([]);
    }
  }, [tenantSlug]);

  useEffect(() => { void load(); }, [load]);

  const shown = (rows || []).filter((r) => filter === 'all' || r.status === filter);

  return (
    <div className="store-admin-bg min-h-screen bg-background">
      <header className="sticky top-0 z-10 border-b bg-background/95 backdrop-blur">
        <div className="flex h-14 w-full items-center gap-2 px-4 sm:px-6 lg:px-8">
          <Button variant="ghost" size="sm" onClick={() => router.push(`/tenant/${tenantSlug}/admin`)} className="h-8 px-2">
            <ArrowLeft className="h-4 w-4" />
            <span className="ml-1 hidden sm:inline">戻る</span>
          </Button>
          <ClipboardList className="h-4 w-4 text-muted-foreground" />
          <h1 className="text-sm font-semibold">ヒアリングシート</h1>
          <div className="relative ml-auto">
            <Button size="sm" onClick={() => setPicking((v) => !v)} aria-expanded={picking} aria-haspopup="menu" data-slot="hearing-new">
              <Plus className="mr-1 h-4 w-4" />新しいシート
            </Button>
            {picking && (
              <>
                <button type="button" className="fixed inset-0 z-10 cursor-default" aria-label="閉じる" onClick={() => setPicking(false)} />
                <div role="menu" className="absolute right-0 z-20 mt-2 w-80 max-w-[calc(100vw-2rem)] rounded-xl border bg-card p-1.5 shadow-lg" data-slot="hearing-new-menu">
                  {HEARING_KINDS.map((k) => (
                    <button key={k.id} type="button" role="menuitem" data-slot={`hearing-new-${k.id}`}
                      onClick={() => router.push(`/tenant/${tenantSlug}/admin/hearing/${NEW_PATHS[k.id]}`)}
                      className="block w-full rounded-lg px-3 py-2 text-left hover:bg-muted">
                      <span className="block text-sm font-medium">{k.label}</span>
                      <span className="block text-xs text-muted-foreground">{k.description}</span>
                    </button>
                  ))}
                </div>
              </>
            )}
          </div>
        </div>
      </header>
      <main className="mx-auto w-full max-w-4xl px-4 py-6 sm:px-6">
        <p className="mb-4 text-sm text-muted-foreground">
          ミーティングで聞いた内容を入力するシートです。「保存して構築に渡す」を押すと、店舗ページの「未反映の新規フォーム一覧」に出ます（新しいフォーム = 取り込める / 変更の依頼 = 読んで手で変更する）。
          <span className="mt-1 block text-xs">この一覧には、ほかの店舗の名前が出ます。画面共有は、シートを開いてから始めてください。</span>
        </p>
        <div className="mb-3 flex flex-wrap gap-2" role="radiogroup" aria-label="状態で絞り込む">
          {FILTERS.map((f) => (
            <button key={f.id} type="button" role="radio" aria-checked={filter === f.id} onClick={() => setFilter(f.id)}
              className={`rounded-full border px-3 py-1 text-sm ${filter === f.id ? 'border-foreground bg-foreground text-background' : 'bg-card hover:bg-muted'}`}>
              {f.label}
              {rows && f.id !== 'all' && <span className="ml-1 opacity-70">{rows.filter((r) => r.status === f.id).length}</span>}
            </button>
          ))}
        </div>
        {error && <p className="mb-3 rounded-md border border-red-200 bg-red-50 p-3 text-sm text-red-700">{error}</p>}
        {rows === null ? (
          <p className="py-10 text-center text-sm text-muted-foreground">読み込み中…</p>
        ) : shown.length === 0 ? (
          <p className="rounded-xl border bg-card py-10 text-center text-sm text-muted-foreground">シートはまだありません。</p>
        ) : (
          <ul className="space-y-2">
            {shown.map((r) => (
              <li key={r.id}>
                <button type="button" onClick={() => router.push(`/tenant/${tenantSlug}/admin/hearing/${r.id}`)} data-slot="hearing-row"
                  className="flex w-full flex-wrap items-center gap-x-3 gap-y-1 rounded-xl border bg-card p-3 text-left hover:bg-muted/50">
                  <Badge className={`border-0 ${BADGE[r.status]}`}>{hearingStatusLabel(r.kind, r.status)}</Badge>
                  <span className="rounded-full border px-2 py-0.5 text-xs" data-slot="hearing-row-kind">{KIND_BADGE[r.kind]}</span>
                  <span className="font-medium">{r.store_name || '（店舗名なし）'}</span>
                  <span className="text-sm text-muted-foreground">{r.title || (r.kind === 'change' ? '（内容なし）' : '（フォーム名なし）')}</span>
                  {r.pending.length > 0 && <span className="text-xs text-amber-700">あとで確認 {r.pending.map(hearingPendingLabel).join('・')}</span>}
                  <span className="ml-auto text-xs text-muted-foreground">{r.meeting_date || ''}{r.staff_name ? `　${r.staff_name}` : ''}</span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </main>
    </div>
  );
}
