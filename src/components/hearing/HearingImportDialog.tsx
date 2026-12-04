'use client';

/**
 * 未反映の新規フォーム一覧（テナント側 店舗ページ → 予約フォーム → 新規フォーム作成 の横）
 * ヒアリングシートで「保存して構築に渡す」を押したシートを選び、その内容で予約フォーム / アンケートフォームを作る。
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
import { buildReservationConfigFromHearing, hearingImportTodos, hearingStatusLabel, matchesStoreName, pickStoreSheetRows, summarizeChangeRequest, summarizeReservationHearing } from '@/lib/hearing-sheet';

export { matchesStoreName };
import { buildSurveyConfigFromHearing, summarizeSurveyHearing, surveyImportTodos } from '@/lib/hearing-survey';
import { hearingPendingLabel } from '@/lib/hearing-sheet';
import type { Form } from '@/types/form';
import type { SurveyForm } from '@/types/survey';
import type { LotteryForm } from '@/types/lottery';
import type { WallBoardSettings } from '@/types/wall';
import { buildRichMenuInputFromHearing, guessRichMenuFormIds, richMenuImportTodos, summarizeRichMenuHearing } from '@/lib/hearing-richmenu';
import { buildWallSettingsFromHearing, summarizeWallHearing, wallImportTodos, wallSettingsChanges, wallTopicFromHearing } from '@/lib/hearing-wall';
import { createDefaultLotteryConfig } from '@/lib/lottery-normalizer';
import { validateLotteryConfigForSave } from '@/lib/lottery-validation';
import { buildLotteryConfigFromHearing, lotteryImportTodos, summarizeLotteryHearing } from '@/lib/hearing-lottery';
import type { HearingKind, HearingSheet } from '@/types/hearing';

type Row = Omit<HearingSheet, 'data' | 'change' | 'survey' | 'lottery' | 'wall' | 'richmenu'>;

const TABS: Array<[HearingKind, string]> = [['reservation', '新しい予約フォーム'], ['survey', '新しいアンケート'], ['lottery', '新しい抽選'], ['wall', '寄せ書き'], ['richmenu', 'リッチメニュー'], ['change', '変更の依頼']];

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  storeId: string;
  storeName: string;
  tenantSlug: string;
  /** 予約フォームができたとき（一覧の読み込み直しなど） */
  onImported: (form: Form) => void;
  /** アンケートフォームができたとき */
  onSurveyImported?: (form: SurveyForm) => void;
  /** 抽選フォームができたとき */
  onLotteryImported?: (form: LotteryForm | null) => void;
  /** 寄せ書きの設定に反映したとき */
  onWallImported?: () => void;
  /** リッチメニューの下書きができたとき */
  onRichMenuImported?: () => void;
  /** その店舗の予約フォーム（リッチメニューの「予約フォームを開く」で選ぶ） */
  forms?: Array<{ id: string; name: string }>;
  /** 開いたときに出す一覧（既定は新しいフォーム） */
  initialTab?: HearingKind;
  /** 取り込んだ・対応済みにした・戻した とき（店舗ページの件数の読み込み直し） */
  onChanged?: () => void;
}

const newId = (prefix: string) => `${prefix}_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;

export default function HearingImportDialog({ open, onOpenChange, storeId, storeName, tenantSlug, onImported, onSurveyImported, onLotteryImported, onWallImported, onRichMenuImported, forms = [], initialTab = 'reservation', onChanged }: Props) {
  const { toast } = useToast();
  const [rows, setRows] = useState<Row[] | null>(null);
  const [error, setError] = useState('');
  const [sheet, setSheet] = useState<HearingSheet | null>(null);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [tab, setTab] = useState<HearingKind>(initialTab);
  /** 取り込んだ・対応済みにしたシートも出す（戻すため） */
  const [showDone, setShowDone] = useState(false);
  const [confirmUndo, setConfirmUndo] = useState(false);
  /** 寄せ書き: その店舗のいまの設定（変わる所を見せるため。読めなければ null） */
  const [wallBase, setWallBase] = useState<WallBoardSettings | null>(null);
  /** リッチメニュー: 「予約フォームを開く」のボタンの番号 → 開くフォームの ID */
  const [menuFormIds, setMenuFormIds] = useState<Record<number, string>>({});

  const load = useCallback(async () => {
    setRows(null);
    setError('');
    try {
      const res = await fetchWithAuth(`/api/hearing-sheets?tenant=${encodeURIComponent(tenantSlug)}${showDone ? '' : '&status=ready'}&internal=1`, { credentials: 'include' });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json.error || 'ヒアリングシートの取得に失敗しました');
      // この店舗の名前のシートを先に。戻すときは、この店舗で取り込んだ / 対応済みにしたシートも後ろに
      setRows(pickStoreSheetRows<Row>(json.sheets || [], { id: storeId, name: storeName }, showDone));
    } catch (e) {
      setError(e instanceof Error ? e.message : 'ヒアリングシートの取得に失敗しました');
      setRows([]);
    }
  }, [tenantSlug, storeName, storeId, showDone]);

  useEffect(() => {
    if (!open) return;
    setSheet(null);
    void load();
  }, [open, load]);

  // 開いたときだけ、最初のタブに合わせる（「対応済みも表示」は閉じたら元に戻す）
  useEffect(() => {
    if (open) setTab(initialTab);
    else setShowDone(false);
  }, [open, initialTab]);

  const openSheet = async (id: string) => {
    setBusy(true);
    try {
      const res = await fetchWithAuth(`/api/hearing-sheets/${id}?internal=1`, { credentials: 'include' });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json.error || 'ヒアリングシートの取得に失敗しました');
      setSheet(json.sheet);
      setConfirmUndo(false);
      setWallBase(null);
      setMenuFormIds(json.sheet.richmenu ? guessRichMenuFormIds(json.sheet.richmenu, forms) : {});
      if (json.sheet.kind === 'wall') {
        const cur = await fetchWithAuth(`/api/stores/${storeId}/wall/settings`, { credentials: 'include', cache: 'no-store' });
        if (cur.ok) setWallBase((await cur.json()).settings || null);
      }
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
      onChanged?.();
      void load();
    } catch (e) {
      toast({ title: 'エラー', description: e instanceof Error ? e.message : '対応済みにできませんでした', variant: 'destructive' });
    } finally {
      setBusy(false);
    }
  };

  /** 取り込み・対応済みを取り消して、未反映 / 未対応に戻す（作ったフォームは消さない） */
  const undo = async () => {
    if (!sheet || busy) return;
    setBusy(true);
    try {
      const res = await fetchWithAuth(`/api/hearing-sheets/${sheet.id}/import`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, credentials: 'include',
        body: JSON.stringify({ undo: true }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json.error || '元に戻せませんでした');
      toast({ title: sheet.kind === 'change' ? '未対応に戻しました' : '未反映に戻しました', description: sheet.kind === 'change' ? undefined : sheet.kind === 'wall' ? '寄せ書きの設定は、反映したあとのままです。' : sheet.kind === 'richmenu' ? '作った下書きは残っています。要らないときは、リッチメニューのタブから削除してください。' : '作ったフォームは残っています。要らないときは、フォームの一覧から削除してください。' });
      setSheet(null);
      onChanged?.();
      void load();
    } catch (e) {
      toast({ title: 'エラー', description: e instanceof Error ? e.message : '元に戻せませんでした', variant: 'destructive' });
    } finally {
      setBusy(false);
    }
  };

  /** アンケートフォームを作る（予約フォームと同じ手順: 作る → 読み直す → シートの内容を入れて保存 → 反映済みにする） */
  const createSurvey = async () => {
    if (!sheet || !sheet.survey || busy) return;
    setBusy(true);
    let createdId = '';
    try {
      const d = sheet.survey;
      const name = d.form_name || sheet.title || '新しいアンケート';
      const config0 = buildSurveyConfigFromHearing(d, { basic_info: { title: name, liff_id: '', theme_color: '' }, questions: [], ui_settings: { submit_button_text: '', theme_color: '' } }, newId);
      // ① 作る（LIFF ID は入れない = あとで設定する。質問は最初からシートのものにする = 既定の質問を入れない）
      const created = await fetchWithAuth(`/api/stores/${storeId}/surveys`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, credentials: 'include',
        body: JSON.stringify({ form_name: name, liff_id: '', template_config: { questions: config0.questions } }),
      });
      const createdJson = await created.json().catch(() => ({}));
      if (!created.ok) throw new Error(createdJson.error || 'アンケート作成に失敗しました');
      createdId = String(createdJson.id);
      // ② 読み直す
      const loaded = await fetchWithAuth(`/api/surveys/${createdId}`, { credentials: 'include', cache: 'no-store' });
      if (!loaded.ok) throw new Error('作成したアンケートを読み込めませんでした');
      const form = (await loaded.json()) as SurveyForm;
      // ③ 注意書き・2 通目のメッセージを入れて保存（質問は ① で入れたものをそのまま使う = ID を変えない）
      const config = { ...buildSurveyConfigFromHearing(d, form.config, newId), questions: form.config.questions };
      const saved = await fetchWithAuth(`/api/surveys/${createdId}`, {
        method: 'PUT', headers: { 'Content-Type': 'application/json' }, credentials: 'include',
        body: JSON.stringify({ ...form, config }),
      });
      const savedJson = await saved.json().catch(() => ({}));
      if (!saved.ok) throw new Error(savedJson.error || 'アンケートの内容を保存できませんでした');
      // ④ シートを「反映済み」にする（失敗してもフォームはできている）
      const marked = await fetchWithAuth(`/api/hearing-sheets/${sheet.id}/import`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, credentials: 'include',
        body: JSON.stringify({ store_id: storeId, form_id: createdId }),
      });
      toast({
        title: `アンケート「${name}」を作成しました`,
        description: marked.ok ? 'LIFF ID を設定して「更新」を押すと完成です。' : 'アンケートはできましたが、シートを「反映済み」にできませんでした。',
      });
      onSurveyImported?.({ ...form, ...(savedJson as SurveyForm), config });
      onChanged?.();
      onOpenChange(false);
    } catch (e) {
      const message = e instanceof Error ? e.message : 'アンケート作成に失敗しました';
      toast({
        title: 'エラー',
        description: createdId ? `${message}（アンケートは作成済みです。一覧から開いて内容を確かめてください）` : message,
        variant: 'destructive',
      });
      if (createdId) {
        onChanged?.();
        onOpenChange(false);
      }
    } finally {
      setBusy(false);
    }
  };

  /** リッチメニュー: 下書きを作る（画像は入れない・公式 LINE には反映しない）→ 反映済みにする */
  const createRichMenuDraft = async () => {
    if (!sheet || !sheet.richmenu || busy) return;
    setBusy(true);
    let createdId = '';
    try {
      const created = await fetchWithAuth(`/api/stores/${storeId}/rich-menus`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, credentials: 'include',
        body: JSON.stringify(buildRichMenuInputFromHearing(sheet.richmenu, menuFormIds)),
      });
      const createdJson = await created.json().catch(() => ({}));
      if (!created.ok) throw new Error(createdJson.error || 'リッチメニューの下書きを作れませんでした');
      createdId = String(createdJson.id);
      const marked = await fetchWithAuth(`/api/hearing-sheets/${sheet.id}/import`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, credentials: 'include',
        body: JSON.stringify({ store_id: storeId, form_id: createdId }),
      });
      toast({
        title: `リッチメニュー「${sheet.richmenu.name || sheet.title}」の下書きを作成しました`,
        description: marked.ok ? '画像を入れて「反映する」を押すまで、公式 LINE には出ません。' : '下書きはできましたが、シートを「反映済み」にできませんでした。',
      });
      onRichMenuImported?.();
      onChanged?.();
      onOpenChange(false);
    } catch (e) {
      toast({ title: 'エラー', description: e instanceof Error ? e.message : 'リッチメニューの下書きを作れませんでした', variant: 'destructive' });
    } finally {
      setBusy(false);
    }
  };

  /** 寄せ書き: その店舗の設定に反映する（いまの設定を読む → シートの内容を重ねて保存 → お題を作る → 反映済みにする） */
  const applyWall = async () => {
    if (!sheet || !sheet.wall || busy) return;
    setBusy(true);
    try {
      const d = sheet.wall;
      // ① いまの設定を読み直す（公開 / 非公開・LIFF ID・色はそのまま残すため）
      const cur = await fetchWithAuth(`/api/stores/${storeId}/wall/settings`, { credentials: 'include', cache: 'no-store' });
      const curJson = await cur.json().catch(() => ({}));
      if (!cur.ok || !curJson.settings) throw new Error(curJson.error || '寄せ書きの設定を読み込めませんでした');
      // ② シートの内容を重ねて保存
      const saved = await fetchWithAuth(`/api/stores/${storeId}/wall/settings`, {
        method: 'PUT', headers: { 'Content-Type': 'application/json' }, credentials: 'include',
        body: JSON.stringify(buildWallSettingsFromHearing(d, curJson.settings as WallBoardSettings)),
      });
      const savedJson = await saved.json().catch(() => ({}));
      if (!saved.ok) throw new Error(savedJson.error || '寄せ書きの設定を保存できませんでした');
      // ③ 最初のお題（あれば）。作れなくても、設定は反映済み
      const topic = wallTopicFromHearing(d);
      let topicError = '';
      if (topic) {
        const made = await fetchWithAuth(`/api/stores/${storeId}/wall/topics`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, credentials: 'include', body: JSON.stringify(topic) });
        if (!made.ok) topicError = (await made.json().catch(() => ({}))).error || 'お題を作れませんでした';
      }
      // ④ シートを「反映済み」にする
      const marked = await fetchWithAuth(`/api/hearing-sheets/${sheet.id}/import`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, credentials: 'include',
        body: JSON.stringify({ store_id: storeId, form_id: 'wall' }),
      });
      toast({
        title: '寄せ書きの設定に反映しました',
        description: topicError ? `お題は作れませんでした（${topicError}）。寄せ書きのタブの「お題」から入れてください。` : marked.ok ? '公開の状態と LIFF ID は変えていません。' : '設定は反映しましたが、シートを「反映済み」にできませんでした。',
        ...(topicError ? { variant: 'destructive' as const } : {}),
      });
      onWallImported?.();
      onChanged?.();
      onOpenChange(false);
    } catch (e) {
      toast({ title: 'エラー', description: e instanceof Error ? e.message : '寄せ書きの設定に反映できませんでした', variant: 'destructive' });
    } finally {
      setBusy(false);
    }
  };

  /** 抽選フォームを作る（作る → 読み直す → シートの内容を入れて保存 → 反映済みにする） */
  const createLottery = async () => {
    if (!sheet || !sheet.lottery || busy) return;
    setBusy(true);
    let createdId = '';
    try {
      const d = sheet.lottery;
      const name = d.form_name || sheet.title || '新しい抽選';
      // 作る前に、この内容で保存できるかを確かめる（作ったあとで保存に失敗すると、見本の賞品の抽選が残るため）
      const trial = buildLotteryConfigFromHearing(d, createDefaultLotteryConfig({ title: name, lottery_type: d.lottery_type, generateId: () => newId('prize') }), newId);
      const problems = validateLotteryConfigForSave(trial);
      if (problems.length > 0) throw new Error(`この内容では作れません: ${problems.join(' / ')}`);
      // ① 作る（LIFF ID は入れない = あとで設定する。方式は作るときに決める）
      const created = await fetchWithAuth(`/api/stores/${storeId}/lotteries`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, credentials: 'include',
        body: JSON.stringify({ form_name: name, liff_id: '', lottery_type: d.lottery_type }),
      });
      const createdJson = await created.json().catch(() => ({}));
      if (!created.ok) throw new Error(createdJson.error || '抽選フォームの作成に失敗しました');
      createdId = String(createdJson.id);
      // ② 読み直す
      const loaded = await fetchWithAuth(`/api/lotteries/${createdId}`, { credentials: 'include', cache: 'no-store' });
      if (!loaded.ok) throw new Error('作成した抽選フォームを読み込めませんでした');
      const form = (await loaded.json()) as LotteryForm;
      // ③ シートの内容を入れて保存
      const config = buildLotteryConfigFromHearing(d, form.config, newId);
      const saved = await fetchWithAuth(`/api/lotteries/${createdId}`, {
        method: 'PUT', headers: { 'Content-Type': 'application/json' }, credentials: 'include',
        body: JSON.stringify({ ...form, config }),
      });
      const savedJson = await saved.json().catch(() => ({}));
      if (!saved.ok) throw new Error([savedJson.error, ...(Array.isArray(savedJson.details) ? savedJson.details : [])].filter(Boolean).join(' ') || '抽選の内容を保存できませんでした');
      // ④ シートを「反映済み」にする（失敗してもフォームはできている）
      const marked = await fetchWithAuth(`/api/hearing-sheets/${sheet.id}/import`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, credentials: 'include',
        body: JSON.stringify({ store_id: storeId, form_id: createdId }),
      });
      toast({
        title: `抽選「${name}」を作成しました`,
        description: marked.ok ? 'LIFF ID を設定して「更新」を押すと完成です。' : '抽選はできましたが、シートを「反映済み」にできませんでした。',
      });
      onLotteryImported?.(savedJson as LotteryForm);
      onChanged?.();
      onOpenChange(false);
    } catch (e) {
      const message = e instanceof Error ? e.message : '抽選フォームの作成に失敗しました';
      toast({
        title: 'エラー',
        description: createdId ? `${message}（抽選フォームは、見本の賞品のまま作成済みです。一覧から開いて内容を入れるか、削除してください）` : message,
        variant: 'destructive',
      });
      if (createdId) {
        onLotteryImported?.(null);
        onChanged?.();
        onOpenChange(false);
      }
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
      onChanged?.();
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
  const isDone = sheet?.status === 'imported';
  const isSurvey = sheet?.kind === 'survey';
  const summary = !sheet ? [] : sheet.change ? summarizeChangeRequest(sheet.change) : sheet.survey ? summarizeSurveyHearing(sheet.survey) : sheet.lottery ? summarizeLotteryHearing(sheet.lottery) : sheet.wall ? summarizeWallHearing(sheet.wall) : sheet.richmenu ? summarizeRichMenuHearing(sheet.richmenu) : summarizeReservationHearing(sheet.data);
  const todos = !sheet || isChange ? [] : sheet.survey ? surveyImportTodos({ survey: sheet.survey, pending: sheet.pending }) : sheet.lottery ? lotteryImportTodos({ lottery: sheet.lottery, pending: sheet.pending }) : sheet.wall ? wallImportTodos({ wall: sheet.wall, pending: sheet.pending }, wallBase) : sheet.richmenu ? richMenuImportTodos({ richmenu: sheet.richmenu, pending: sheet.pending }) : hearingImportTodos(sheet);
  const isRichMenu = sheet?.kind === 'richmenu';
  const menuFormButtons = sheet?.richmenu ? sheet.richmenu.buttons.map((b, i) => ({ b, i })).filter((x) => x.b.action === 'form') : [];
  const isWall = sheet?.kind === 'wall';
  const wallChanges = sheet?.wall && wallBase ? wallSettingsChanges(sheet.wall, wallBase) : null;
  const isLottery = sheet?.kind === 'lottery';
  const pendingLabels = sheet ? sheet.pending.map(hearingPendingLabel) : [];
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
            <div className="flex flex-wrap gap-2" role="tablist">
              {TABS.map(([k, label]) => (
                <button key={k} type="button" role="tab" aria-selected={tab === k} onClick={() => setTab(k)} data-slot={`hearing-import-tab-${k}`}
                  className={`rounded-full border px-3 py-1 text-sm ${tab === k ? 'border-foreground bg-foreground text-background' : 'hover:bg-muted'}`}>
                  {label}{rows ? <span className="ml-1 opacity-70">{count(k)}</span> : null}
                </button>
              ))}
            </div>
            <label className="flex w-fit cursor-pointer items-center gap-2 text-xs text-muted-foreground">
              <input type="checkbox" className="h-3.5 w-3.5" checked={showDone} onChange={(e) => setShowDone(e.target.checked)} data-slot="hearing-import-show-done" />
              この店舗で取り込んだ・対応済みにしたシートも表示（元に戻すとき）
            </label>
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
                    {r.status === 'imported' ? <span className="rounded-full bg-slate-100 px-2 py-0.5 text-xs text-slate-700" data-slot="hearing-import-done-badge">{hearingStatusLabel(r.kind, r.status)}</span> : mine && <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-xs text-emerald-800">この店舗</span>}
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
            {otherStore && !isDone && (
              <p className="rounded-md border border-amber-300 bg-amber-50 p-3 text-sm text-amber-800" data-slot="hearing-import-other-store">
                シートの店舗名（{sheet.store_name}）が、いま開いている店舗（{storeName}）と違います。{isChange ? '変更する店舗' : '作る先の店舗'}を確かめてください。
              </p>
            )}
            <dl className="space-y-3 rounded-lg border p-3 text-sm">
              {summary.map((s) => (
                <div key={s.label}>
                  <dt className="text-xs font-semibold text-muted-foreground">{s.label}{pendingLabels.includes(s.label) ? '（あとで確認）' : ''}</dt>
                  <dd className="whitespace-pre-wrap">{s.lines.join('\n')}</dd>
                </div>
              ))}
            </dl>
            {isRichMenu && !isDone && menuFormButtons.length > 0 && (
              <div className="space-y-2 rounded-lg border border-sky-300 bg-sky-50 p-3 text-sm text-sky-900" data-slot="hearing-richmenu-forms">
                <p className="font-semibold">「予約フォームを開く」のボタンで、開くフォームを選んでください</p>
                {forms.length === 0 && <p>この店舗には、まだ予約フォームがありません。選ばずに作って、あとから下書きの中で選べます。</p>}
                {menuFormButtons.map(({ b, i }) => (
                  <label key={i} className="flex flex-wrap items-center gap-2">
                    <span className="min-w-0 flex-1 basis-48">ボタン {i + 1}{b.label ? `「${b.label}」` : ''}: {b.value || '（名前なし）'}</span>
                    <select className="h-9 min-w-0 flex-1 basis-48 rounded-md border bg-background px-2 text-sm text-foreground" value={menuFormIds[i] || ''} aria-label={`ボタン ${i + 1} で開くフォーム`}
                      onChange={(e) => setMenuFormIds((prev) => ({ ...prev, [i]: e.target.value }))}>
                      <option value="">（あとで選ぶ）</option>
                      {forms.map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}
                    </select>
                  </label>
                ))}
              </div>
            )}
            {isWall && !isDone && (
              <div className="rounded-lg border border-sky-300 bg-sky-50 p-3 text-sm text-sky-900" data-slot="hearing-wall-changes">
                <p className="mb-1 font-semibold">この店舗（{storeName}）の寄せ書きの設定を、上書きします</p>
                {wallChanges === null ? (
                  <p>いまの設定を読み込めませんでした。反映はできます。</p>
                ) : wallChanges.length === 0 ? (
                  <p>いまの設定と同じ内容です（変わる所はありません）。</p>
                ) : (
                  <ul className="list-disc space-y-0.5 pl-5">{wallChanges.map((c) => <li key={c}>{c}</li>)}</ul>
                )}
                <p className="mt-1 text-xs">公開 / 非公開・LIFF ID・付箋の色・貼られている付箋は変わりません。{sheet.wall && wallTopicFromHearing(sheet.wall) ? 'お題は、新しく 1 つ作ります。' : ''}</p>
              </div>
            )}
            {todos.length > 0 && !isDone && (
              <div className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm" data-slot="hearing-import-todos">
                <p className="mb-1 font-semibold text-amber-900">{isWall ? '反映したあとにやること' : '作ったあとにやること'}</p>
                <ul className="list-disc space-y-0.5 pl-5 text-amber-900">{todos.map((t) => <li key={t}>{t}</li>)}</ul>
              </div>
            )}
            <div className="space-y-1">
              <label htmlFor="hearing-note" className="text-xs font-semibold text-muted-foreground">構築のメモ（ヒアリングシートの画面には出ません）</label>
              <Textarea id="hearing-note" rows={2} value={note} onChange={(e) => setNote(e.target.value)} onBlur={saveNote} />
            </div>
            <div className="flex justify-end gap-2">
              <Button variant="outline" disabled={busy} onClick={() => onOpenChange(false)}>閉じる</Button>
              {isDone ? (
                confirmUndo ? (
                  <span className="flex flex-wrap items-center gap-2 text-sm" data-slot="hearing-undo-confirm">
                    {isChange ? '未対応に戻しますか？' : isWall ? '未反映に戻しますか？（寄せ書きの設定は、反映したあとのままです）' : isRichMenu ? '未反映に戻しますか？（作った下書きは消えません）' : '未反映に戻しますか？（作ったフォームは消えません）'}
                    <Button variant="destructive" disabled={busy} onClick={undo} data-slot="hearing-undo-yes">{busy ? '保存中…' : 'はい'}</Button>
                    <Button variant="outline" disabled={busy} onClick={() => setConfirmUndo(false)}>いいえ</Button>
                  </span>
                ) : (
                  <Button variant="outline" disabled={busy} onClick={() => setConfirmUndo(true)} data-slot="hearing-undo">{isChange ? '未対応に戻す' : '未反映に戻す'}</Button>
                )
              ) : isChange ? (
                <Button disabled={busy} onClick={markDone} data-slot="hearing-change-done">{busy ? '保存中…' : '対応済みにする'}</Button>
              ) : (
                <Button disabled={busy} onClick={isSurvey ? createSurvey : isLottery ? createLottery : isWall ? applyWall : isRichMenu ? createRichMenuDraft : createForm} data-slot="hearing-import-create">{busy ? (isWall ? '反映中…' : '作成中…') : isSurvey ? 'このアンケートを作成' : isLottery ? 'この抽選を作成' : isWall ? 'この内容を寄せ書きに反映' : isRichMenu ? 'この下書きを作成' : 'このフォームを作成'}</Button>
              )}
            </div>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
