'use client';

/**
 * 未反映の新規フォーム一覧（テナント側 店舗ページ → 予約フォーム → 新規フォーム作成 の横）
 * ヒアリングシートで「保存して構築に渡す」を押したシートを選び、その内容で予約フォームを作る。
 * 作る手順は既存の API だけ: フォームを作る（POST）→ 読み直す（GET）→ シートの内容を入れて保存（PUT）→ シートを「反映済み」にする。
 * LIFF ID・スタッフごとのカレンダーなどは、できたフォームを開いて設定する。
 */
import { useCallback, useEffect, useState } from 'react';
import { ArrowLeft, ClipboardList } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Textarea } from '@/components/ui/textarea';
import { useToast } from '@/components/ui/use-toast';
import { fetchWithAuth } from '@/lib/client-auth';
import { buildReservationConfigFromHearing, hearingImportTodos, RESERVATION_PENDING_ITEMS, summarizeChangeRequest, summarizeReservationHearing } from '@/lib/hearing-sheet';
import type { Form } from '@/types/form';
import type { HearingKind, HearingSheet } from '@/types/hearing';

type Row = Omit<HearingSheet, 'data' | 'change'>;

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  storeId: string;
  storeName: string;
  tenantSlug: string;
  /** フォームができたとき（一覧の読み込み直しなど） */
  onImported: (form: Form) => void;
  /** 開いたときに出す一覧（既定は新しいフォーム） */
  initialTab?: HearingKind;
}

/** 店舗名が同じ・含むシートを先に並べる */
export function matchesStoreName(sheetStore: string, storeName: string): boolean {
  const a = sheetStore.replace(/\s/g, '').toLowerCase();
  const b = storeName.replace(/\s/g, '').toLowerCase();
  return !!a && !!b && (a.includes(b) || b.includes(a));
}

const newId = (prefix: string) => `${prefix}_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;

export default function HearingImportDialog({ open, onOpenChange, storeId, storeName, tenantSlug, onImported, initialTab = 'reservation' }: Props) {
  const { toast } = useToast();
  const [rows, setRows] = useState<Row[] | null>(null);
  const [error, setError] = useState('');
  const [sheet, setSheet] = useState<HearingSheet | null>(null);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [tab, setTab] = useState<HearingKind>(initialTab);

  const load = useCallback(async () => {
    setRows(null);
    setError('');
    try {
      const res = await fetchWithAuth(`/api/hearing-sheets?tenant=${encodeURIComponent(tenantSlug)}&status=ready&internal=1`, { credentials: 'include' });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json.error || 'ヒアリングシートの取得に失敗しました');
      const list: Row[] = json.sheets || [];
      // この店舗の名前のシートを先に
      list.sort((a, b) => Number(matchesStoreName(b.store_name, storeName)) - Number(matchesStoreName(a.store_name, storeName)));
      setRows(list);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'ヒアリングシートの取得に失敗しました');
      setRows([]);
    }
  }, [tenantSlug, storeName]);

  useEffect(() => {
    if (!open) return;
    setSheet(null);
    setTab(initialTab);
    void load();
  }, [open, load, initialTab]);

  const openSheet = async (id: string) => {
    setBusy(true);
    try {
      const res = await fetchWithAuth(`/api/hearing-sheets/${id}?internal=1`, { credentials: 'include' });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json.error || 'ヒアリングシートの取得に失敗しました');
      setSheet(json.sheet);
      setNote(json.sheet.internal_note || '');
    } catch (e) {
      toast({ title: 'エラー', description: e instanceof Error ? e.message : 'ヒアリングシートの取得に失敗しました', variant: 'destructive' });
    } finally {
      setBusy(false);
    }
  };

  const saveNote = async () => {
    if (!sheet || note === (sheet.internal_note || '')) return;
    const res = await fetchWithAuth(`/api/hearing-sheets/${sheet.id}`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, credentials: 'include', body: JSON.stringify({ internal_note: note }) });
    if (res.ok) setSheet({ ...sheet, internal_note: note });
  };

  /** 変更の依頼を「対応済み」にする（フォームは、この画面とは別に手で直す） */
  const markDone = async () => {
    if (!sheet || busy) return;
    setBusy(true);
    try {
      const res = await fetchWithAuth(`/api/hearing-sheets/${sheet.id}/import`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, credentials: 'include',
        body: JSON.stringify({ done: true, store_id: storeId }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json.error || '対応済みにできませんでした');
      toast({ title: '対応済みにしました' });
      setSheet(null);
      void load();
    } catch (e) {
      toast({ title: 'エラー', description: e instanceof Error ? e.message : '対応済みにできませんでした', variant: 'destructive' });
    } finally {
      setBusy(false);
    }
  };

  const createForm = async () => {
    if (!sheet || busy) return;
    setBusy(true);
    let createdId = '';
    try {
      const d = sheet.data;
      // ① フォームを作る（LIFF ID は入れない = あとで設定する）
      const created = await fetchWithAuth(`/api/stores/${storeId}/forms`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, credentials: 'include',
        body: JSON.stringify({ form_name: d.form_name || sheet.title || '新しいフォーム', form_type: d.form_type }),
      });
      const createdJson = await created.json().catch(() => ({}));
      if (!created.ok) throw new Error(createdJson.error || 'フォーム作成に失敗しました');
      createdId = String(createdJson.id);
      // ② 正規化された形で読み直す
      const loaded = await fetchWithAuth(`/api/forms/${createdId}`, { credentials: 'include', cache: 'no-store' });
      if (!loaded.ok) throw new Error('作成したフォームを読み込めませんでした');
      const form = (await loaded.json()) as Form;
      // ③ シートの内容を入れて保存
      const config = buildReservationConfigFromHearing(d, form.config, newId);
      const saved = await fetchWithAuth(`/api/forms/${createdId}`, {
        method: 'PUT', headers: { 'Content-Type': 'application/json' }, credentials: 'include',
        body: JSON.stringify({ ...form, config }),
      });
      const savedJson = await saved.json().catch(() => ({}));
      if (!saved.ok) throw new Error(savedJson.error || 'フォームの内容を保存できませんでした');
      // ④ シートを「反映済み」にする（失敗してもフォームはできている）
      const marked = await fetchWithAuth(`/api/hearing-sheets/${sheet.id}/import`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, credentials: 'include',
        body: JSON.stringify({ store_id: storeId, form_id: createdId }),
      });
      toast({
        title: `フォーム「${d.form_name || sheet.title}」を作成しました`,
        description: marked.ok ? 'LIFF ID などを設定して「更新」を押すと完成です。' : 'フォームはできましたが、シートを「反映済み」にできませんでした。',
      });
      onImported(savedJson as Form);
      onOpenChange(false);
    } catch (e) {
      const message = e instanceof Error ? e.message : 'フォーム作成に失敗しました';
      toast({
        title: 'エラー',
        description: createdId ? `${message}（フォームは作成済みです。一覧から開いて内容を確かめてください）` : message,
        variant: 'destructive',
      });
      if (createdId) onOpenChange(false);
    } finally {
      setBusy(false);
    }
  };

  const isChange = sheet?.kind === 'change';
  const summary = !sheet ? [] : sheet.change ? summarizeChangeRequest(sheet.change) : summarizeReservationHearing(sheet.data);
  const todos = sheet && !isChange ? hearingImportTodos(sheet) : [];
  const shownRows = (rows || []).filter((r) => r.kind === tab);
  const count = (k: HearingKind) => (rows || []).filter((r) => r.kind === k).length;
  const otherStore = sheet ? !matchesStoreName(sheet.store_name, storeName) : false;

  return (
    <Dialog open={open} onOpenChange={(v) => { if (!busy) onOpenChange(v); }}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-2xl" data-slot="hearing-import-dialog">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2"><ClipboardList className="h-4 w-4" />未反映の新規フォーム一覧</DialogTitle>
          <DialogDescription>ヒアリングシートで入力された内容です。新しいフォームはこの店舗（{storeName}）に作れます。変更の依頼は、読んで手で変更してから「対応済み」にします。</DialogDescription>
        </DialogHeader>

        {!sheet ? (
          <div className="space-y-2">
            <div className="flex gap-2" role="tablist">
              {([['reservation', '新しいフォーム'], ['change', '変更の依頼']] as Array<[HearingKind, string]>).map(([k, label]) => (
                <button key={k} type="button" role="tab" aria-selected={tab === k} onClick={() => setTab(k)} data-slot={`hearing-import-tab-${k}`}
                  className={`rounded-full border px-3 py-1 text-sm ${tab === k ? 'border-foreground bg-foreground text-background' : 'hover:bg-muted'}`}>
                  {label}{rows ? <span className="ml-1 opacity-70">{count(k)}</span> : null}
                </button>
              ))}
            </div>
            {error && <p className="rounded-md border border-red-200 bg-red-50 p-3 text-sm text-red-700">{error}</p>}
            {rows === null ? (
              <p className="py-8 text-center text-sm text-muted-foreground">読み込み中…</p>
            ) : shownRows.length === 0 ? (
              <p className="py-8 text-center text-sm text-muted-foreground">{tab === 'change' ? '未対応の変更の依頼はありません。' : '未反映のシートはありません。'}</p>
            ) : (
              shownRows.map((r) => {
                const mine = matchesStoreName(r.store_name, storeName);
                return (
                  <button key={r.id} type="button" disabled={busy} onClick={() => openSheet(r.id)} data-slot="hearing-import-row"
                    className={`flex w-full flex-wrap items-center gap-x-3 gap-y-1 rounded-lg border p-3 text-left hover:bg-muted/50 ${mine ? 'border-foreground/40' : ''}`}>
                    <span className="font-medium">{r.store_name}</span>
                    <span className="text-sm text-muted-foreground">{r.title || '（フォーム名なし）'}</span>
                    {mine && <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-xs text-emerald-800">この店舗</span>}
                    {r.pending.length > 0 && <span className="text-xs text-amber-700">あとで確認 {r.pending.length} 件</span>}
                    <span className="ml-auto text-xs text-muted-foreground">{r.meeting_date || ''}{r.staff_name ? `　${r.staff_name}` : ''}</span>
                  </button>
                );
              })
            )}
          </div>
        ) : (
          <div className="space-y-4" data-slot="hearing-import-confirm">
            <Button variant="ghost" size="sm" className="h-8 px-2" disabled={busy} onClick={() => setSheet(null)}>
              <ArrowLeft className="mr-1 h-4 w-4" />一覧に戻る
            </Button>
            <p className="text-sm">
              <span className="font-medium">{sheet.store_name}</span>
              <span className="ml-2 text-muted-foreground">{sheet.meeting_date || ''}{sheet.staff_name ? `　担当: ${sheet.staff_name}` : ''}</span>
            </p>
            {otherStore && (
              <p className="rounded-md border border-amber-300 bg-amber-50 p-3 text-sm text-amber-800" data-slot="hearing-import-other-store">
                シートの店舗名（{sheet.store_name}）が、いま開いている店舗（{storeName}）と違います。{isChange ? '変更する店舗' : '作る先の店舗'}を確かめてください。
              </p>
            )}
            <dl className="space-y-3 rounded-lg border p-3 text-sm">
              {summary.map((s) => (
                <div key={s.label}>
                  <dt className="text-xs font-semibold text-muted-foreground">{s.label}{sheet.pending.some((k) => RESERVATION_PENDING_ITEMS[k] === s.label) ? '（あとで確認）' : ''}</dt>
                  <dd className="whitespace-pre-wrap">{s.lines.join('\n')}</dd>
                </div>
              ))}
            </dl>
            {todos.length > 0 && (
              <div className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm" data-slot="hearing-import-todos">
                <p className="mb-1 font-semibold text-amber-900">作ったあとにやること</p>
                <ul className="list-disc space-y-0.5 pl-5 text-amber-900">{todos.map((t) => <li key={t}>{t}</li>)}</ul>
              </div>
            )}
            <div className="space-y-1">
              <label htmlFor="hearing-note" className="text-xs font-semibold text-muted-foreground">構築のメモ（ヒアリングシートの画面には出ません）</label>
              <Textarea id="hearing-note" rows={2} value={note} onChange={(e) => setNote(e.target.value)} onBlur={saveNote} />
            </div>
            <div className="flex justify-end gap-2">
              <Button variant="outline" disabled={busy} onClick={() => onOpenChange(false)}>閉じる</Button>
              {isChange ? (
                <Button disabled={busy} onClick={markDone} data-slot="hearing-change-done">{busy ? '保存中…' : '対応済みにする'}</Button>
              ) : (
                <Button disabled={busy} onClick={createForm} data-slot="hearing-import-create">{busy ? '作成中…' : 'このフォームを作成'}</Button>
              )}
            </div>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
