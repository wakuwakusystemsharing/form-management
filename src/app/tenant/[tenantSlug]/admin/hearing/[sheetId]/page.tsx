'use client';

/**
 * ヒアリングシート 1 枚（入力の画面）。sheetId = "new" は新しいシート（予約フォーム）、"new-survey" は新しいシート（アンケート）、"new-lottery" は新しいシート（抽選）、"new-wall" は新しいシート（寄せ書き）、"new-richmenu" は新しいシート（リッチメニュー）、"new-change" は新しい変更の依頼。
 * 画面共有で映ってよい画面: 出すのは、このシートの内容だけ（上の帯にも、店舗の一覧・メールアドレスなどを出さない）
 */
import { useCallback, useEffect, useState } from 'react';
import { useParams, useRouter } from 'next/navigation';
import { ArrowLeft, ClipboardList, Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { useToast } from '@/components/ui/use-toast';
import { fetchWithAuth } from '@/lib/client-auth';
import HearingSheetEditor, { type HearingEditorValue } from '@/components/hearing/HearingSheetEditor';
import ChangeRequestEditor from '@/components/hearing/ChangeRequestEditor';
import SurveySheetEditor from '@/components/hearing/SurveySheetEditor';
import { defaultSurveyHearing } from '@/lib/hearing-survey';
import LotterySheetEditor from '@/components/hearing/LotterySheetEditor';
import { defaultLotteryHearing } from '@/lib/hearing-lottery';
import WallSheetEditor from '@/components/hearing/WallSheetEditor';
import { defaultWallHearing } from '@/lib/hearing-wall';
import RichMenuSheetEditor from '@/components/hearing/RichMenuSheetEditor';
import { defaultRichMenuHearing } from '@/lib/hearing-richmenu';
import { defaultChangeRequest, defaultReservationHearing, hearingStatusLabel } from '@/lib/hearing-sheet';
import type { ChangeRequestData, HearingKind, HearingStatus, LotteryHearingData, RichMenuHearingData, SurveyHearingData, WallHearingData } from '@/types/hearing';

type PageValue = HearingEditorValue & { change: ChangeRequestData; survey: SurveyHearingData; lottery: LotteryHearingData; wall: WallHearingData; richmenu: RichMenuHearingData };

/** 新しいシートの URL → 種類 */
const NEW_KINDS: Record<string, HearingKind> = { new: 'reservation', 'new-survey': 'survey', 'new-lottery': 'lottery', 'new-wall': 'wall', 'new-richmenu': 'richmenu', 'new-change': 'change' };
const PAGE_TITLES: Record<HearingKind, string> = { reservation: 'ヒアリングシート（予約フォーム）', survey: 'ヒアリングシート（アンケート）', lottery: 'ヒアリングシート（抽選）', wall: 'ヒアリングシート（寄せ書き）', richmenu: 'ヒアリングシート（リッチメニュー）', change: '変更の依頼' };

/** 今日（端末の日付）を YYYY-MM-DD で */
function today(): string {
  const d = new Date();
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

export default function HearingSheetPage() {
  const router = useRouter();
  const params = useParams();
  const { toast } = useToast();
  const tenantSlug = params.tenantSlug as string;
  const sheetId = params.sheetId as string;
  const isNew = sheetId in NEW_KINDS;
  const listUrl = `/tenant/${tenantSlug}/admin/hearing`;

  const [kind, setKind] = useState<HearingKind>(NEW_KINDS[sheetId] || 'reservation');
  const [value, setValue] = useState<PageValue | null>(isNew ? { store_name: '', meeting_date: today(), staff_name: '', data: defaultReservationHearing(), pending: [], change: defaultChangeRequest(), survey: defaultSurveyHearing(), lottery: defaultLotteryHearing(), wall: defaultWallHearing(), richmenu: defaultRichMenuHearing() } : null);
  const [status, setStatus] = useState<HearingStatus>('draft');
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);

  useEffect(() => {
    if (isNew) return;
    let alive = true;
    (async () => {
      try {
        const res = await fetchWithAuth(`/api/hearing-sheets/${sheetId}`, { credentials: 'include' });
        const json = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(json.error || 'ヒアリングシートの取得に失敗しました');
        if (!alive) return;
        const s = json.sheet;
        setKind(s.kind in PAGE_TITLES ? s.kind : 'reservation');
        setValue({ store_name: s.store_name, meeting_date: s.meeting_date || '', staff_name: s.staff_name, data: s.data, pending: s.pending, change: s.change || defaultChangeRequest(), survey: s.survey || defaultSurveyHearing(), lottery: s.lottery || defaultLotteryHearing(), wall: s.wall || defaultWallHearing(), richmenu: s.richmenu || defaultRichMenuHearing() });
        setStatus(s.status);
      } catch (e) {
        if (alive) setError(e instanceof Error ? e.message : 'ヒアリングシートの取得に失敗しました');
      }
    })();
    return () => { alive = false; };
  }, [isNew, sheetId]);

  // 入力の途中でページを閉じようとしたら、確かめる
  useEffect(() => {
    if (!dirty) return;
    const warn = (e: BeforeUnloadEvent) => { e.preventDefault(); };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);

  const save = useCallback(async (next: HearingStatus) => {
    if (!value || saving) return;
    setSaving(true);
    try {
      const res = await fetchWithAuth(isNew ? '/api/hearing-sheets' : `/api/hearing-sheets/${sheetId}`, {
        method: isNew ? 'POST' : 'PUT',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ tenant: tenantSlug, kind, status: next, ...value }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json.error || 'ヒアリングシートを保存できませんでした');
      setDirty(false);
      setStatus(json.sheet.status);
      toast({ title: next === 'ready' ? '保存して、構築に渡しました' : '途中まで保存しました', description: next === 'ready' ? (kind === 'change' ? '「未対応」の一覧に入りました。' : '「未反映」の一覧に入りました。') : undefined });
      if (next === 'ready') router.push(listUrl);
      else if (isNew) router.replace(`${listUrl}/${json.sheet.id}`);
    } catch (e) {
      toast({ title: 'エラー', description: e instanceof Error ? e.message : 'ヒアリングシートを保存できませんでした', variant: 'destructive' });
    } finally {
      setSaving(false);
    }
  }, [value, saving, isNew, sheetId, tenantSlug, toast, router, listUrl, kind]);

  const remove = async () => {
    try {
      const res = await fetchWithAuth(`/api/hearing-sheets/${sheetId}`, { method: 'DELETE', credentials: 'include' });
      if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || 'ヒアリングシートを削除できませんでした');
      setDirty(false);
      router.push(listUrl);
    } catch (e) {
      toast({ title: 'エラー', description: e instanceof Error ? e.message : 'ヒアリングシートを削除できませんでした', variant: 'destructive' });
    }
  };

  const readOnly = status === 'imported';

  return (
    <div className="store-admin-bg min-h-screen bg-background">
      <header className="sticky top-0 z-10 border-b bg-background/95 backdrop-blur">
        <div className="flex h-14 w-full items-center gap-2 px-4 sm:px-6 lg:px-8">
          <Button variant="ghost" size="sm" className="h-8 px-2" onClick={() => {
            if (dirty && !window.confirm('保存していない内容があります。一覧に戻りますか？')) return;
            setDirty(false);
            router.push(listUrl);
          }}>
            <ArrowLeft className="h-4 w-4" />
            <span className="ml-1 hidden sm:inline">一覧</span>
          </Button>
          <ClipboardList className="h-4 w-4 text-muted-foreground" />
          <h1 className="text-sm font-semibold">{PAGE_TITLES[kind]}</h1>
          {!isNew && <span className="rounded-full bg-muted px-2 py-0.5 text-xs text-muted-foreground">{hearingStatusLabel(kind, status)}</span>}
          {!isNew && !readOnly && (
            confirmDelete ? (
              <span className="ml-auto flex items-center gap-2 text-xs">
                このシートを削除しますか？
                <Button size="sm" variant="destructive" onClick={remove} data-slot="hearing-delete-yes">削除する</Button>
                <Button size="sm" variant="outline" onClick={() => setConfirmDelete(false)}>やめる</Button>
              </span>
            ) : (
              <Button variant="ghost" size="sm" className="ml-auto h-8 text-muted-foreground" onClick={() => setConfirmDelete(true)} aria-label="このシートを削除">
                <Trash2 className="h-4 w-4" />
              </Button>
            )
          )}
        </div>
      </header>
      <main className="w-full px-4 py-5 sm:px-6 lg:px-8">
        {error ? (
          <p className="rounded-md border border-red-200 bg-red-50 p-3 text-sm text-red-700">{error}</p>
        ) : !value ? (
          <p className="py-10 text-center text-sm text-muted-foreground">読み込み中…</p>
        ) : (
          <>
            {readOnly && <p className="mb-4 rounded-md border bg-card p-3 text-sm text-muted-foreground">{kind === 'change' ? 'この依頼は対応済みです（内容は変えられません）。' : 'このシートは反映済みです（内容は変えられません）。'}</p>}
            {kind === 'change' ? (
              <ChangeRequestEditor value={value} onChange={(v) => { setValue({ ...value, ...v }); setDirty(true); }} onSave={save} saving={saving} readOnly={readOnly} />
            ) : kind === 'richmenu' ? (
              <RichMenuSheetEditor value={value} onChange={(v) => { setValue({ ...value, ...v }); setDirty(true); }} onSave={save} saving={saving} readOnly={readOnly} />
            ) : kind === 'wall' ? (
              <WallSheetEditor value={value} onChange={(v) => { setValue({ ...value, ...v }); setDirty(true); }} onSave={save} saving={saving} readOnly={readOnly} />
            ) : kind === 'lottery' ? (
              <LotterySheetEditor value={value} onChange={(v) => { setValue({ ...value, ...v }); setDirty(true); }} onSave={save} saving={saving} readOnly={readOnly} />
            ) : kind === 'survey' ? (
              <SurveySheetEditor value={value} onChange={(v) => { setValue({ ...value, ...v }); setDirty(true); }} onSave={save} saving={saving} readOnly={readOnly} />
            ) : (
              <HearingSheetEditor value={value} onChange={(v) => { setValue({ ...value, ...v }); setDirty(true); }} onSave={save} saving={saving} readOnly={readOnly} />
            )}
          </>
        )}
      </main>
    </div>
  );
}
