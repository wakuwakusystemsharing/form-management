'use client';

/**
 * 予約カレンダー（月 / 週 / 日）
 *
 * - 店舗管理者ページの「カレンダー」タブと、テナント側 店舗ページの「カレンダー」タブで共用
 * - 日付・重なり・ドラッグの位置の計算は純粋ロジック `src/lib/reservation-calendar.ts`
 * - 予約を押すと onSelectReservation で予約の行を渡す（詳細の表示は呼び出し側）
 * - 予約の帯はマウスでつかんで別の日時に落とせる（パソコンのみ。保存は PATCH /api/reservations/{id}）
 * - 空いている所を押すと、その日時で店舗側手動予約フォームを開く（forms に手動予約できるフォームがあるとき）
 * - 予約以外の予定（Google カレンダー）は灰色で出す。ふつうは「予定あり」とだけ。予定を入れる機能・中身の表示を使う店舗では、
 *   タイトルを出し、押すと内容（CalendarEventDialog）が開き、ドラッグで動かせる。空いている所からは予定も入れられる
 *   （純粋ロジック src/lib/calendar-events.ts。保存先は Google カレンダー）
 * - 日表示は、スタッフ選択を使っている店舗ではスタッフごとの列にできる（列をまたいで落とすと担当を変更）
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { CalendarPlus, ChevronLeft, ChevronRight, Plus, Printer, Search } from 'lucide-react';
import CalendarPrintSheet from '@/components/calendar/CalendarPrintSheet';
import CalendarSearchDialog from '@/components/calendar/CalendarSearchDialog';
import CalendarViewDialog from '@/components/calendar/CalendarViewDialog';
import { hiddenCalendarsStorageKey, parseHiddenCalendarRefs, toggleHiddenCalendarRef } from '@/lib/extra-calendars';
import { buildCalendarPrintDays } from '@/lib/calendar-print';
import { Button } from '@/components/ui/button';
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from '@/components/ui/alert-dialog';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { useToast } from '@/components/ui/use-toast';
import { fetchWithAuth } from '@/lib/client-auth';
import { cn } from '@/lib/utils';
import QuickBookingDialog, { type QuickBookingDraft } from '@/components/calendar/QuickBookingDialog';
import CalendarEventDialog, { type CalendarEventDraft, type CalendarEventTarget } from '@/components/calendar/CalendarEventDialog';
import { attachTouchDragGuard, startDragSession } from '@/components/calendar/drag-session';
import { buildCalendarColorMap, resolveBusyColor } from '@/lib/calendar-colors';
import { busyEventLabel, defaultEventInput, isDraggableBusyEvent, movedEventInput, resizedEventInput, type BusyEventInfo } from '@/lib/calendar-events';
import {
  CALENDAR_VIEWS,
  STAFF_NONE_KEY,
  STAFF_NONE_LABEL,
  WEEKDAY_LABELS,
  buildMonthGrid,
  buildStaffColumns,
  calendarRange,
  calendarTitle,
  countOverlappingEvents,
  describeSlot,
  dragSnapMinutes,
  eventsForDate,
  hasUnassignedEvents,
  isDraggableEvent,
  isSameSlot,
  resizeTarget,
  jstNowMinutes,
  jstToday,
  layoutDayEvents,
  minutesToTime,
  monthCellEvents,
  moveTarget,
  overlapsBusy,
  parseYmd,
  resolveStaffIdForForm,
  shiftAnchor,
  slotAtPointer,
  staffColumnKeyOf,
  timeToMinutes,
  toCalendarEvents,
  visibleHourRange,
  weekDates,
  weekdayOf,
  type BusyBlock,
  type CalendarEvent,
  type CalendarReservationInput,
  type CalendarStaffMember,
  type CalendarView,
} from '@/lib/reservation-calendar';

const VIEW_STORAGE_KEY = 'reservation_calendar_view';
const STAFF_VIEW_STORAGE_KEY = 'reservation_calendar_staff_view';
const HOUR_HEIGHT = 48; // 1 時間の高さ（px）
const FOCUS_RELOAD_MS = 5000; // 画面に戻ってきたときの読み込み直しの間隔（これより短い間は読み込まない）

interface CalendarData {
  reservations: CalendarReservationInput[];
  busy: BusyBlock[];
  google: 'ok' | 'none' | 'error';
  /** スタッフ名 → そのスタッフの Google カレンダーの予定（スタッフごとの列のときだけ読む） */
  staffBusy: Record<string, BusyBlock[]>;
  staffGoogle: 'ok' | 'none' | 'error';
  /** 予定（予約以外の予定）を入れられるか・入れる先のカレンダー */
  canEditEvents: boolean;
  eventTargets: CalendarEventTarget[];
  /** 表示するマイカレンダーを選べるか */
  manageCalendars: boolean;
}

/** カレンダーが使うフォームの情報 */
export interface CalendarFormInfo {
  id: string;
  name: string;
  /** フォームの時間間隔（分）。ドラッグで落とすときの刻みに使う */
  timeInterval?: number | null;
  /** 店舗側手動予約フォームを開けるフォームか（LINE タイプのフォーム） */
  manual?: boolean;
  /** スタッフ選択を使っているフォームのスタッフ（スタッフごとの列と、担当の変更に使う） */
  staff?: CalendarStaffMember[];
}

export interface ReservationCalendarProps {
  storeId: string;
  /** 予約を押したとき。予約一覧の API と同じ形の行を渡す */
  onSelectReservation?: (reservation: any) => void;
  /** ドラッグで日時を変えたあと。更新後の予約の行を渡す（一覧の表示を合わせるため） */
  onReservationChanged?: (reservation: any) => void;
  /** 値が変わると読み込み直す（予約を編集・キャンセルしたあとなど） */
  reloadSignal?: unknown;
  /** その店舗の予約フォーム（ドラッグの刻みと、空いている所からの手動予約に使う） */
  forms?: CalendarFormInfo[];
  className?: string;
}

/** ドラッグ中の落とし先 */
interface DragTarget {
  id: string;
  date: string;
  startMin: number;
  durationMinutes: number;
  /** スタッフごとの列に落とすときの列 */
  staffKey?: string;
}

/** 担当の変更先 */
interface StaffChange {
  id: string;
  name: string;
}

/** 自動の読み込み直しの間隔 */
const AUTO_RELOAD_MS = 60_000;

type PointerDownHandler = (e: React.PointerEvent<HTMLElement>, ev: CalendarEvent, mode: 'grid' | 'month' | 'resize') => void;
type BusyPointerDownHandler = (e: React.PointerEvent<HTMLElement>, info: BusyEventInfo, mode: 'grid' | 'resize') => void;
/** 下の端を動かして長さを変えるときの確認 */
type ResizeConfirm = { kind: 'reservation'; event: CalendarEvent; durationMinutes: number } | { kind: 'busy'; info: BusyEventInfo; endMin: number };

/** ドラッグ中の予定（予約以外の予定）の ID に付ける印。予約の ID と混ざらないようにする */
const BUSY_DRAG_PREFIX = 'busy:';

function initialStaffView(): boolean {
  if (typeof window === 'undefined') return true;
  try {
    return window.localStorage.getItem(STAFF_VIEW_STORAGE_KEY) !== '0';
  } catch {
    return true;
  }
}

function initialView(): CalendarView {
  if (typeof window === 'undefined') return 'week';
  try {
    const saved = window.localStorage.getItem(VIEW_STORAGE_KEY);
    if (saved === 'month' || saved === 'week' || saved === 'day') return saved;
  } catch {}
  // スマホは日表示から始める
  return window.innerWidth < 768 ? 'day' : 'week';
}

/** 予約の状態ごとの色 */
function eventColor(ev: CalendarEvent): string {
  if (ev.cancelled) return 'border-red-200 bg-red-50 text-red-500 line-through opacity-70';
  if (ev.status === 'pending') return 'border-amber-300 bg-amber-50 text-amber-900';
  if (ev.status === 'completed') return 'border-slate-300 bg-slate-100 text-slate-700';
  return 'border-emerald-300 bg-emerald-50 text-emerald-900';
}

function eventTimeLabel(ev: CalendarEvent): string {
  if (ev.kind === 'stay') return '宿泊';
  if (ev.kind === 'untimed' || ev.startMin === null) return '時間未定';
  return minutesToTime(ev.startMin);
}

/** 予約フォームで回数券を使った予約の印 */
function TicketMark() {
  return (
    <span data-slot="reservation-calendar-ticket-mark" title="回数券を使う予約" className="ml-1 inline-block rounded-sm border border-current px-0.5 text-[10px] font-semibold leading-3 opacity-80">
      券
    </span>
  );
}

function eventAriaLabel(ev: CalendarEvent): string {
  return [eventTimeLabel(ev), ev.title, ev.subtitle, ev.staffName ? `担当 ${ev.staffName}` : '', ev.ticket ? '回数券を使う予約' : '', ev.cancelled ? 'キャンセル済み' : ''].filter(Boolean).join(' ');
}

/** 予定（予約以外の予定）の色。外部の予約サイトから入った予約は紫 */
function busyColor(info: BusyEventInfo): string {
  return info.external ? 'border border-purple-200 bg-purple-50 text-purple-800 hover:bg-purple-100' : 'bg-slate-200/80 text-slate-700 hover:bg-slate-300/80';
}

function shortDate(ymd: string): string {
  const p = parseYmd(ymd);
  return `${p.month}/${p.day}`;
}

export default function ReservationCalendar({ storeId, onSelectReservation, onReservationChanged, reloadSignal, forms, className }: ReservationCalendarProps) {
  const { toast } = useToast();
  const [view, setView] = useState<CalendarView>(initialView);
  const [anchor, setAnchor] = useState<string>(() => jstToday());
  const [showCancelled, setShowCancelled] = useState(false);
  const [data, setData] = useState<CalendarData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [nowTick, setNowTick] = useState(0);
  const [reloadCount, setReloadCount] = useState(0);
  // ドラッグ
  const [drag, setDrag] = useState<DragTarget | null>(null);
  const [draggingId, setDraggingId] = useState<string | null>(null);
  const [confirmMove, setConfirmMove] = useState<{ event: CalendarEvent; date: string; startMin: number; staff: StaffChange | null; staffKey?: string } | null>(null);
  const [saving, setSaving] = useState<{ id: string; date: string; startMin: number; staff: StaffChange | null; durationMinutes?: number } | null>(null);
  const [confirmResize, setConfirmResize] = useState<ResizeConfirm | null>(null);
  // スタッフごとの列（日表示だけ）
  const [staffView, setStaffView] = useState<boolean>(initialStaffView);
  // 空いている所から手動予約
  const [quickDraft, setQuickDraft] = useState<QuickBookingDraft | null>(null);
  // 予定（予約以外の予定）
  const [eventDraft, setEventDraft] = useState<CalendarEventDraft | null>(null);
  const [slotChoice, setSlotChoice] = useState<{ date: string; startMin: number; staffKey?: string } | null>(null);
  const [confirmBusyMove, setConfirmBusyMove] = useState<{ info: BusyEventInfo; date: string; startMin: number } | null>(null);

  const suppressClickRef = useRef(false);
  const rootRef = useRef<HTMLDivElement | null>(null);
  // タッチで帯を動かしているあいだ、画面がスクロールしないようにする
  useEffect(() => (rootRef.current ? attachTouchDragGuard(rootRef.current) : undefined), []);
  const lastLoadedRef = useRef(0);
  const quietReloadRef = useRef(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [printing, setPrinting] = useState(false);
  const [viewDialogOpen, setViewDialogOpen] = useState(false);
  const uiBusyRef = useRef(false);
  const savingRef = useRef(false);

  const range = useMemo(() => calendarRange(view, anchor), [view, anchor]);
  const manualForms = useMemo(() => (forms || []).filter((f) => f.manual), [forms]);
  const intervalByForm = useMemo(() => new Map((forms || []).map((f) => [f.id, f.timeInterval ?? null])), [forms]);
  const staffByForm = useMemo(() => new Map((forms || []).map((f) => [f.id, f.staff || []])), [forms]);
  const staffColumns = useMemo(() => buildStaffColumns(forms || []), [forms]);
  // スタッフごとの列で出すか（スタッフ選択を使っている店舗の、日表示だけ）
  const staffMode = view === 'day' && staffColumns.length > 0 && staffView;

  const changeView = useCallback((next: CalendarView) => {
    setView(next);
    try {
      window.localStorage.setItem(VIEW_STORAGE_KEY, next);
    } catch {}
  }, []);

  useEffect(() => {
    let cancelled = false;
    // 自動の読み込み直しのときは、画面を薄くしない（見ている最中にちらつかせない）
    if (!quietReloadRef.current) setLoading(true);
    quietReloadRef.current = false;
    (async () => {
      try {
        const res = await fetchWithAuth(`/api/stores/${storeId}/reservations/calendar?from=${range.from}&to=${range.to}${staffMode ? '&staff=1' : ''}`, { cache: 'no-store' });
        const json = await res.json().catch(() => null);
        if (cancelled) return;
        if (!res.ok || !json) {
          setError(json?.error || '予約カレンダーの取得に失敗しました');
          return;
        }
        setData({
          reservations: Array.isArray(json.reservations) ? json.reservations : [],
          busy: Array.isArray(json.busy) ? json.busy : [],
          google: json.google === 'ok' || json.google === 'error' ? json.google : 'none',
          staffBusy: json.staff_busy && typeof json.staff_busy === 'object' ? json.staff_busy : {},
          staffGoogle: json.staff_google === 'ok' || json.staff_google === 'error' ? json.staff_google : 'none',
          canEditEvents: json.events?.can_edit === true,
          eventTargets: Array.isArray(json.events?.targets) ? json.events.targets : [],
          manageCalendars: json.events?.manage_calendars === true,
        });
        setError(null);
        lastLoadedRef.current = Date.now();
      } catch {
        if (!cancelled) setError('予約カレンダーの取得に失敗しました');
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [storeId, range.from, range.to, reloadSignal, reloadCount, staffMode]);

  // 「いま」の線を 1 分ごとに動かす
  useEffect(() => {
    const timer = window.setInterval(() => setNowTick((n) => n + 1), 60_000);
    return () => window.clearInterval(timer);
  }, []);

  // 別のタブ（手動予約フォームなど）から戻ってきたら読み込み直す
  useEffect(() => {
    const onFocus = () => {
      if (document.visibilityState !== 'visible' || savingRef.current) return;
      if (Date.now() - lastLoadedRef.current < FOCUS_RELOAD_MS) return;
      setReloadCount((n) => n + 1);
    };
    window.addEventListener('focus', onFocus);
    document.addEventListener('visibilitychange', onFocus);
    return () => {
      window.removeEventListener('focus', onFocus);
      document.removeEventListener('visibilitychange', onFocus);
    };
  }, []);

  // 自動の読み込み直し: 画面を開いているあいだ、AUTO_RELOAD_MS ごとに新しい予約・予定を取り込む。
  // 画面が隠れているとき・操作の途中（ドラッグ・保存・ダイアログ）は読み込まない
  useEffect(() => {
    const timer = window.setInterval(() => {
      if (document.visibilityState !== 'visible' || uiBusyRef.current) return;
      if (Date.now() - lastLoadedRef.current < AUTO_RELOAD_MS - 1000) return;
      quietReloadRef.current = true;
      setReloadCount((n) => n + 1);
    }, AUTO_RELOAD_MS);
    return () => window.clearInterval(timer);
  }, []);

  const today = useMemo(() => jstToday(), [nowTick]); // eslint-disable-line react-hooks/exhaustive-deps
  const nowMinutes = useMemo(() => jstNowMinutes(), [nowTick]); // eslint-disable-line react-hooks/exhaustive-deps

  const baseEvents = useMemo(() => toCalendarEvents(data?.reservations || [], { includeCancelled: showCancelled }), [data, showCancelled]);
  // 保存中の予約は、動かした先に置いて見せる（失敗したら元の位置に戻る）
  const events = useMemo(() => {
    if (!saving) return baseEvents;
    return baseEvents.map((ev) =>
      ev.id === saving.id && ev.kind === 'timed'
        ? { ...ev, date: saving.date, endDate: saving.date, startMin: saving.startMin, endMin: Math.min(1440, saving.startMin + (saving.durationMinutes ?? ev.durationMinutes)), ...(saving.durationMinutes ? { durationMinutes: saving.durationMinutes } : {}), ...(saving.staff ? { staffId: saving.staff.id, staffName: saving.staff.name } : {}) }
        : ev
    );
  }, [baseEvents, saving]);
  // 表示を切っているカレンダー（名札）。端末ごと・店舗ごとに覚える
  const [hiddenRefs, setHiddenRefs] = useState<string[]>([]);
  const targetRefsKey = (data?.eventTargets || []).map((t) => t.ref).join('|');
  useEffect(() => {
    if (!targetRefsKey) return;
    try {
      const saved = parseHiddenCalendarRefs(window.localStorage.getItem(hiddenCalendarsStorageKey(storeId)), targetRefsKey.split('|'));
      setHiddenRefs((cur) => (cur.join('|') === saved.join('|') ? cur : saved)); // eslint-disable-line react-hooks/set-state-in-effect
    } catch {}
  }, [storeId, targetRefsKey]);
  const toggleCalendar = useCallback(
    (ref: string) => {
      setHiddenRefs((cur) => {
        const next = toggleHiddenCalendarRef(cur, ref);
        try {
          window.localStorage.setItem(hiddenCalendarsStorageKey(storeId), JSON.stringify(next));
        } catch {}
        return next;
      });
    },
    [storeId]
  );
  const isVisibleBlock = useCallback((b: BusyBlock) => !b.event || !hiddenRefs.includes(b.event.ref), [hiddenRefs]);
  const busy = useMemo(() => (data?.busy || []).filter(isVisibleBlock), [data, isVisibleBlock]);
  // スタッフ名 → そのスタッフの予定（表示を切っているカレンダーを除く）
  const visibleStaffBusy = useMemo(() => {
    const out: Record<string, BusyBlock[]> = {};
    for (const [name, blocks] of Object.entries(data?.staffBusy || {})) out[name] = (blocks || []).filter(isVisibleBlock);
    return out;
  }, [data, isVisibleBlock]);
  const rowsById = useMemo(() => new Map((data?.reservations || []).map((r) => [r.id, r])), [data]);
  const cancelledCount = useMemo(() => (data?.reservations || []).filter((r) => r.status === 'cancelled').length, [data]);
  // 列のキー → そのスタッフの Google カレンダーの予定
  const staffBusyByKey = useMemo(() => {
    const out: Record<string, BusyBlock[]> = {};
    for (const c of staffColumns) out[c.key] = visibleStaffBusy[c.name] || [];
    return out;
  }, [visibleStaffBusy, staffColumns]);

  const openEvent = (ev: CalendarEvent) => {
    if (suppressClickRef.current) return;
    const row = rowsById.get(ev.id);
    if (row && onSelectReservation) onSelectReservation(row);
  };
  const openDay = (date: string) => {
    if (suppressClickRef.current) return;
    setAnchor(date);
    changeView('day');
  };

  // ---- ドラッグで移動・長さの変更（マウス = つかんで動かす / タッチ = 長押ししてから動かす。src/components/calendar/drag-session.ts）
  /** 落とした直後のクリック（予約詳細・手動予約）を止める */
  const suppressNextClick = () => {
    suppressClickRef.current = true;
    window.setTimeout(() => {
      suppressClickRef.current = false;
    }, 250);
  };
  /** 下の端を動かしたとき: 帯のある列の上端から、位置 → 終了時刻 */
  const resizeLocator = (source: HTMLElement, startMin: number, snapMinutes: number) => {
    const col = source.closest<HTMLElement>('[data-cal-col]');
    return (y: number): { endMin: number; staffKey?: string } | null => {
      if (!col) return null;
      const pointerMin = Number(col.dataset.gridStart || 0) + ((y - col.getBoundingClientRect().top) / HOUR_HEIGHT) * 60;
      return { endMin: resizeTarget({ pointerMin, startMin, snapMinutes }), staffKey: col.dataset.staffKey };
    };
  };

  const onEventPointerDown: PointerDownHandler = (e, ev, mode) => {
    if (!isDraggableEvent(ev) || savingRef.current || ev.startMin === null) return;
    const snapMinutes = dragSnapMinutes(intervalByForm.get(rowsById.get(ev.id)?.form_id || '') ?? null);
    const startMin = ev.startMin;

    // 下の端をつかんだとき: 所要時間を変える（マウスだけ）
    if (mode === 'resize') {
      e.stopPropagation();
      if (e.pointerType !== 'mouse') return;
      const locate = resizeLocator(e.currentTarget, startMin, snapMinutes);
      let end: number | null = null;
      startDragSession(e, {
        cursor: 'ns-resize',
        onStart: () => setDraggingId(ev.id),
        onMove: (_x, y) => {
          const hit = locate(y);
          end = hit ? hit.endMin : null;
          setDrag(hit ? { id: ev.id, date: ev.date, startMin, durationMinutes: hit.endMin - startMin, staffKey: hit.staffKey } : null);
        },
        onEnd: (dropped) => {
          suppressNextClick();
          setDrag(null);
          setDraggingId(null);
          if (!dropped || end === null || end - startMin === ev.durationMinutes) return;
          setConfirmResize({ kind: 'reservation', event: ev, durationMinutes: end - startMin });
        },
      });
      return;
    }

    const rect = e.currentTarget.getBoundingClientRect();
    const grabOffsetMin = mode === 'grid' ? ((e.clientY - rect.top) / HOUR_HEIGHT) * 60 : 0;
    let target: DragTarget | null = null;
    const locate = (x: number, y: number): DragTarget | null => {
      for (const el of document.elementsFromPoint(x, y)) {
        if (!(el instanceof HTMLElement)) continue;
        const date = el.dataset.date;
        if (!date) continue;
        if (el.dataset.calCol !== undefined) {
          const colRect = el.getBoundingClientRect();
          const pointerMin = Number(el.dataset.gridStart || 0) + ((y - colRect.top) / HOUR_HEIGHT) * 60;
          return { id: ev.id, date, startMin: moveTarget({ pointerMin, grabOffsetMin, snapMinutes }), durationMinutes: ev.durationMinutes, staffKey: el.dataset.staffKey };
        }
        // 月表示: 日だけ変える（時刻はそのまま）
        if (el.dataset.calCell !== undefined) return { id: ev.id, date, startMin, durationMinutes: ev.durationMinutes };
      }
      return null;
    };
    startDragSession(e, {
      onStart: () => setDraggingId(ev.id),
      onMove: (x, y) => {
        target = locate(x, y);
        setDrag(target);
      },
      onEnd: (wasDropped) => {
        const dropped = wasDropped ? target : null;
        suppressNextClick();
        setDrag(null);
        setDraggingId(null);
        if (!dropped) return;
        // スタッフごとの列: 別の列に落としたら担当も変える
        const fromKey = staffColumnKeyOf(ev, staffColumns);
        const toKey = dropped.staffKey;
        let staff: StaffChange | null = null;
        if (toKey !== undefined && toKey !== fromKey) {
          if (toKey === STAFF_NONE_KEY) {
            toast({ title: '「担当なし」には動かせません', description: '担当を外すときは、予約を押して「予約内容を編集」から変更してください', variant: 'destructive' });
            return;
          }
          const column = staffColumns.find((c) => c.key === toKey);
          const staffId = resolveStaffIdForForm(column, staffByForm.get(ev.formId || ''));
          if (!column || !staffId) {
            toast({ title: '担当を変更できません', description: `この予約のフォームには「${column?.name || 'このスタッフ'}」が登録されていません`, variant: 'destructive' });
            return;
          }
          staff = { id: staffId, name: column.name };
        }
        if (!staff && isSameSlot(ev, dropped.date, dropped.startMin)) return;
        setConfirmMove({ event: ev, date: dropped.date, startMin: dropped.startMin, staff, staffKey: toKey });
      },
    });
  };

  const saveMove = async () => {
    const move = confirmMove;
    if (!move || savingRef.current) return;
    const row = rowsById.get(move.event.id) as (CalendarReservationInput & { updated_at?: string }) | undefined;
    setConfirmMove(null);
    savingRef.current = true;
    setSaving({ id: move.event.id, date: move.date, startMin: move.startMin, staff: move.staff });
    const time = minutesToTime(move.startMin);
    try {
      const res = await fetchWithAuth(`/api/reservations/${move.event.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ reservation_date: move.date, reservation_time: time, ...(move.staff ? { staff_id: move.staff.id } : {}), expected_updated_at: row?.updated_at }),
      });
      const json = await res.json().catch(() => null);
      if (!res.ok || !json) {
        toast({ title: '予約を変更できませんでした', description: json?.error || `エラーコード: ${res.status}`, variant: 'destructive' });
        // ほかの人が先に変更していたときは、最新の内容を読み込み直す
        if (json?.code === 'stale') setReloadCount((n) => n + 1);
        return;
      }
      // 読み込み直す前に、手元の表示を保存後の内容にしておく（帯が一瞬もとに戻らないように）
      setData((cur) => (cur ? { ...cur, reservations: cur.reservations.map((r) => (r.id === move.event.id ? { ...r, ...json } : r)) } : cur));
      onReservationChanged?.(json);
      const sync = json.calendar_sync;
      toast({
        title: move.staff ? '予約を変更しました' : '日時を変更しました',
        description: `${move.event.title} さん: ${describeSlot(move.date, move.startMin, move.event.durationMinutes)}${move.staff ? `（担当: ${move.staff.name}）` : ''}${sync && sync.ok === false ? '（Google カレンダーの予定は変更できませんでした）' : ''}`,
      });
      setReloadCount((n) => n + 1);
    } catch {
      toast({ title: '予約を変更できませんでした', description: '通信に失敗しました。もう一度お試しください', variant: 'destructive' });
    } finally {
      savingRef.current = false;
      setSaving(null);
    }
  };

  // ---- 空いている所から手動予約
  const manualStaffColumn = (staffKey?: string) => (staffKey && staffKey !== STAFF_NONE_KEY ? staffColumns.find((c) => c.key === staffKey) || null : null);
  const openManualSlot = (date: string, startMin: number, staffKey?: string) => {
    if (manualForms.length === 0) return;
    // そのスタッフが登録されているフォームを先に選ぶ
    const column = manualStaffColumn(staffKey);
    const preferred = column ? manualForms.find((f) => resolveStaffIdForForm(column, f.staff)) : undefined;
    setQuickDraft({ date, time: minutesToTime(startMin), formId: (preferred || manualForms[0]).id, staffName: column?.name });
  };
  // くわしく入力するとき: 店舗側手動予約フォームを新しいタブで開く
  const openManualForm = (input: { formId: string; date: string; time: string; staffId: string | null }) => {
    const minutes = timeToMinutes(input.time);
    const query = minutes === null ? `?date=${input.date}` : `?date=${input.date}&time=${encodeURIComponent(minutesToTime(minutes))}${input.staffId ? `&staff=${encodeURIComponent(input.staffId)}` : ''}`;
    window.open(`/api/stores/${storeId}/forms/${input.formId}/manual-form${query}`, '_blank', 'noopener');
  };

  // ---- 予定（予約以外の予定）を入れる・開く・動かす
  const eventTargets = useMemo(() => data?.eventTargets || [], [data]);
  const canEvents = !!data?.canEditEvents && eventTargets.length > 0;
  const openNewEvent = (date: string, startMin: number | null, staffKey?: string) => {
    if (!canEvents) return;
    // スタッフごとの列から入れるときは、そのスタッフのカレンダーを先に選ぶ
    const column = manualStaffColumn(staffKey);
    const target = (column && eventTargets.find((t) => t.kind === 'staff' && (t.names || []).includes(column.name))) || eventTargets[0];
    setEventDraft({ input: defaultEventInput(date, startMin), ref: target.ref });
  };
  const openBusyEvent = (info: BusyEventInfo) => {
    if (suppressClickRef.current) return;
    setEventDraft({
      input: { title: info.title ?? '', memo: info.memo ?? '', all_day: info.allDay, start_date: info.startDate, end_date: info.endDate, ...(info.allDay ? {} : { start_time: info.startTime || '', end_time: info.endTime || '' }) },
      ref: info.ref,
      info,
    });
  };
  // 空いている所を押したとき: 予約も予定も入れられる店舗では、どちらを入れるかを選ぶ
  const onSlotClick = (date: string, startMin: number, staffKey?: string) => {
    if (suppressClickRef.current) return;
    if (canEvents && manualForms.length > 0) setSlotChoice({ date, startMin, staffKey });
    else if (canEvents) openNewEvent(date, startMin, staffKey);
    else openManualSlot(date, startMin, staffKey);
  };
  // 予定の帯をつかんで動かす・下の端で長さを変える（変更できる・1 日の中に収まる・時間の決まった予定）
  const onBusyPointerDown: BusyPointerDownHandler = (e, info, mode) => {
    if (mode === 'resize') e.stopPropagation();
    if (!isDraggableBusyEvent(info) || savingRef.current) return;
    const s = timeToMinutes(info.startTime);
    const en = timeToMinutes(info.endTime);
    if (s === null || en === null) return;
    const id = `${BUSY_DRAG_PREFIX}${info.id}`;
    const durationMinutes = en - s;
    const snapMinutes = dragSnapMinutes(null);

    if (mode === 'resize') {
      if (e.pointerType !== 'mouse') return;
      const locate = resizeLocator(e.currentTarget, s, snapMinutes);
      let end: number | null = null;
      startDragSession(e, {
        cursor: 'ns-resize',
        onStart: () => setDraggingId(id),
        onMove: (_x, y) => {
          const hit = locate(y);
          end = hit ? hit.endMin : null;
          setDrag(hit ? { id, date: info.startDate, startMin: s, durationMinutes: hit.endMin - s, staffKey: hit.staffKey } : null);
        },
        onEnd: (dropped) => {
          suppressNextClick();
          setDrag(null);
          setDraggingId(null);
          if (!dropped || end === null || end === en) return;
          setConfirmResize({ kind: 'busy', info, endMin: end });
        },
      });
      return;
    }

    const grabOffsetMin = ((e.clientY - e.currentTarget.getBoundingClientRect().top) / HOUR_HEIGHT) * 60;
    let target: DragTarget | null = null;
    const locate = (x: number, y: number): DragTarget | null => {
      for (const el of document.elementsFromPoint(x, y)) {
        if (!(el instanceof HTMLElement) || !el.dataset.date || el.dataset.calCol === undefined) continue;
        const colRect = el.getBoundingClientRect();
        const pointerMin = Number(el.dataset.gridStart || 0) + ((y - colRect.top) / HOUR_HEIGHT) * 60;
        const startMin = Math.max(0, Math.min(1440 - durationMinutes, moveTarget({ pointerMin, grabOffsetMin, snapMinutes })));
        return { id, date: el.dataset.date, startMin, durationMinutes, staffKey: el.dataset.staffKey };
      }
      return null;
    };
    startDragSession(e, {
      onStart: () => setDraggingId(id),
      onMove: (x, y) => {
        target = locate(x, y);
        setDrag(target);
      },
      onEnd: (wasDropped) => {
        const dropped = wasDropped ? target : null;
        suppressNextClick();
        setDrag(null);
        setDraggingId(null);
        if (!dropped || (dropped.date === info.startDate && dropped.startMin === s)) return;
        setConfirmBusyMove({ info, date: dropped.date, startMin: dropped.startMin });
      },
    });
  };
  // ---- 下の端を動かして、長さを変える
  const saveResize = async () => {
    const target = confirmResize;
    if (!target || savingRef.current) return;
    setConfirmResize(null);
    savingRef.current = true;
    try {
      if (target.kind === 'reservation') {
        const ev = target.event;
        const row = rowsById.get(ev.id) as (CalendarReservationInput & { updated_at?: string }) | undefined;
        setSaving({ id: ev.id, date: ev.date, startMin: ev.startMin ?? 0, staff: null, durationMinutes: target.durationMinutes });
        const res = await fetchWithAuth(`/api/reservations/${ev.id}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ total_duration: target.durationMinutes, expected_updated_at: row?.updated_at }),
        });
        const json = await res.json().catch(() => null);
        if (!res.ok || !json) {
          toast({ title: '予約を変更できませんでした', description: json?.error || `エラーコード: ${res.status}`, variant: 'destructive' });
        } else {
          setData((cur) => (cur ? { ...cur, reservations: cur.reservations.map((r) => (r.id === ev.id ? { ...r, ...json } : r)) } : cur));
          onReservationChanged?.(json);
          const sync = json.calendar_sync;
          toast({ title: '所要時間を変更しました', description: `${ev.title} さん: ${describeSlot(ev.date, ev.startMin ?? 0, target.durationMinutes)}${sync && sync.ok === false ? '（Google カレンダーの予定は変更できませんでした）' : ''}` });
        }
      } else {
        const input = resizedEventInput(target.info, target.endMin);
        if (!input) return;
        const s = timeToMinutes(target.info.startTime) ?? 0;
        setSaving({ id: `${BUSY_DRAG_PREFIX}${target.info.id}`, date: target.info.startDate, startMin: s, staff: null });
        const res = await fetchWithAuth(`/api/stores/${storeId}/calendar-events/${encodeURIComponent(target.info.id)}`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ ...input, ref: target.info.ref }),
        });
        const json = await res.json().catch(() => null);
        if (!res.ok) toast({ title: '予定を変更できませんでした', description: json?.error || `エラーコード: ${res.status}`, variant: 'destructive' });
        else toast({ title: '予定の長さを変更しました', description: `${busyEventLabel(target.info)}: ${describeSlot(target.info.startDate, s, target.endMin - s)}` });
      }
      setReloadCount((n) => n + 1);
    } catch {
      toast({ title: '変更できませんでした', description: '通信に失敗しました。もう一度お試しください', variant: 'destructive' });
    } finally {
      savingRef.current = false;
      setSaving(null);
    }
  };
  const resizeInfo = confirmResize
    ? confirmResize.kind === 'reservation'
      ? {
          title: `${confirmResize.event.title} さん`,
          from: describeSlot(confirmResize.event.date, confirmResize.event.startMin ?? 0, confirmResize.event.durationMinutes),
          to: describeSlot(confirmResize.event.date, confirmResize.event.startMin ?? 0, confirmResize.durationMinutes),
          conflicts: countOverlappingEvents(baseEvents, { excludeId: confirmResize.event.id, date: confirmResize.event.date, startMin: confirmResize.event.startMin ?? 0, endMin: (confirmResize.event.startMin ?? 0) + confirmResize.durationMinutes }),
          note: 'メニューと料金は変わりません。Google カレンダーの予定の長さも一緒に変わります。お客様への通知は送られません。',
          recurring: false,
        }
      : (() => {
          const s = timeToMinutes(confirmResize.info.startTime) ?? 0;
          const e = timeToMinutes(confirmResize.info.endTime) ?? s;
          return {
            title: busyEventLabel(confirmResize.info),
            from: describeSlot(confirmResize.info.startDate, s, e - s),
            to: describeSlot(confirmResize.info.startDate, s, confirmResize.endMin - s),
            conflicts: countOverlappingEvents(baseEvents, { excludeId: '', date: confirmResize.info.startDate, startMin: s, endMin: confirmResize.endMin }),
            note: 'Google カレンダーの予定が変わり、予約フォームで ✕ になる時間も変わります。',
            recurring: confirmResize.info.recurring,
          };
        })()
    : null;

  const saveBusyMove = async () => {
    const move = confirmBusyMove;
    if (!move || savingRef.current) return;
    const input = movedEventInput(move.info, move.date, move.startMin);
    setConfirmBusyMove(null);
    if (!input) return;
    savingRef.current = true;
    setSaving({ id: `${BUSY_DRAG_PREFIX}${move.info.id}`, date: move.date, startMin: move.startMin, staff: null });
    try {
      const res = await fetchWithAuth(`/api/stores/${storeId}/calendar-events/${encodeURIComponent(move.info.id)}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...input, ref: move.info.ref }),
      });
      const json = await res.json().catch(() => null);
      if (!res.ok) {
        toast({ title: '予定を動かせませんでした', description: json?.error || `エラーコード: ${res.status}`, variant: 'destructive' });
      } else {
        toast({ title: '予定を動かしました', description: `${busyEventLabel(move.info)}: ${describeSlot(move.date, timeToMinutes(input.start_time) ?? move.startMin, (timeToMinutes(move.info.endTime) ?? 0) - (timeToMinutes(move.info.startTime) ?? 0))}` });
      }
      setReloadCount((n) => n + 1);
    } catch {
      toast({ title: '予定を動かせませんでした', description: '通信に失敗しました。もう一度お試しください', variant: 'destructive' });
    } finally {
      savingRef.current = false;
      setSaving(null);
    }
  };
  const busyMoveInfo = confirmBusyMove
    ? (() => {
        const input = movedEventInput(confirmBusyMove.info, confirmBusyMove.date, confirmBusyMove.startMin);
        const s = timeToMinutes(confirmBusyMove.info.startTime) ?? 0;
        const duration = (timeToMinutes(confirmBusyMove.info.endTime) ?? s) - s;
        return {
          from: describeSlot(confirmBusyMove.info.startDate, s, duration),
          to: describeSlot(confirmBusyMove.date, confirmBusyMove.startMin, duration),
          conflicts: input ? countOverlappingEvents(baseEvents, { excludeId: '', date: confirmBusyMove.date, startMin: confirmBusyMove.startMin, endMin: confirmBusyMove.startMin + duration }) : 0,
        };
      })()
    : null;

  const moveInfo = confirmMove
    ? (() => {
        const ev = confirmMove.event;
        const endMin = Math.min(1440, confirmMove.startMin + ev.durationMinutes);
        return {
          from: ev.startMin === null ? '' : describeSlot(ev.date, ev.startMin, ev.durationMinutes),
          to: describeSlot(confirmMove.date, confirmMove.startMin, ev.durationMinutes),
          // スタッフごとの列では、落とした先のスタッフの予約・予定だけを見る
          conflicts: countOverlappingEvents(confirmMove.staffKey !== undefined ? baseEvents.filter((e) => staffColumnKeyOf(e, staffColumns) === confirmMove.staffKey) : baseEvents, { excludeId: ev.id, date: confirmMove.date, startMin: confirmMove.startMin, endMin }),
          busy: overlapsBusy([...busy, ...(confirmMove.staffKey !== undefined ? staffBusyByKey[confirmMove.staffKey] || [] : [])], { date: confirmMove.date, startMin: confirmMove.startMin, endMin }),
          timeChanged: !isSameSlot(ev, confirmMove.date, confirmMove.startMin),
          // 担当だけを変えるとき（日時はそのまま）は、過ぎた日時の注意を出さない
          past: !isSameSlot(ev, confirmMove.date, confirmMove.startMin) && (confirmMove.date < today || (confirmMove.date === today && confirmMove.startMin < nowMinutes)),
        };
      })()
    : null;

  const canManual = manualForms.length > 0;
  // 「担当なし」の列は、担当の決まっていない予約がその日にあるときだけ出す
  const gridStaff = staffMode
    ? {
        columns: [...staffColumns.map((c) => ({ key: c.key, name: c.name })), ...(hasUnassignedEvents(events, staffColumns, anchor) ? [{ key: STAFF_NONE_KEY, name: STAFF_NONE_LABEL }] : [])],
        keyOf: (ev: CalendarEvent) => staffColumnKeyOf(ev, staffColumns),
        busyByKey: staffBusyByKey,
      }
    : undefined;
  // 操作の途中か（自動の読み込み直しを止める）
  useEffect(() => {
    uiBusyRef.current = !!(drag || draggingId || saving || confirmMove || confirmResize || confirmBusyMove || quickDraft || eventDraft || slotChoice || searchOpen || printing || viewDialogOpen);
  });

  // 予定の色（予定ごとの色 → カレンダーごとの色 → 灰色）。外部予約は紫のまま
  const calendarColors = useMemo(() => buildCalendarColorMap(eventTargets), [eventTargets]);
  const busyStyle = useCallback(
    (info: BusyEventInfo): React.CSSProperties | undefined => {
      const c = info.external ? null : resolveBusyColor(info, calendarColors);
      return c ? { backgroundColor: c.bg, color: c.text, boxShadow: `inset 3px 0 0 ${c.border}` } : undefined;
    },
    [calendarColors]
  );

  // 印刷の内容（日 = その日 / 週 = 7 日 / 月 = 週ごとのマス）。印刷するときだけ作る
  const printDays = useMemo(() => {
    if (!printing) return [];
    const p = parseYmd(anchor);
    const dates = view === 'day' ? [anchor] : view === 'week' ? weekDates(anchor) : buildMonthGrid(p.year, p.month).flat().map((d) => d.date);
    return buildCalendarPrintDays(dates, events, busy, staffMode ? visibleStaffBusy : {});
  }, [printing, view, anchor, events, busy, staffMode, visibleStaffBusy]);
  const endPrint = useCallback(() => setPrinting(false), []);

  const shared = { events, busy, busyStyle, onOpenEvent: openEvent, onEventPointerDown, onOpenBusy: openBusyEvent, onBusyPointerDown, drag, draggingId, savingId: saving?.id ?? null };
  const canSlot = canManual || canEvents;
  const slotHint = canManual && canEvents ? '空いている所を押すと、その日時に予約や予定を入れられます。' : canEvents ? '空いている所を押すと、その日時に予定（休み・私用など）を入れられます。' : '空いている所を押すと、その日時に予約を入れられます。';

  return (
    <div ref={rootRef} className={cn('space-y-3', className)} data-slot="reservation-calendar">
      {/* 操作 */}
      <div className="flex flex-wrap items-center gap-2">
        <div className="flex flex-1 items-center gap-1 sm:flex-none">
          <Button type="button" variant="outline" size="sm" onClick={() => setAnchor(jstToday())}>
            今日
          </Button>
          <Button type="button" variant="outline" size="icon" className="h-9 w-9" aria-label="前へ" onClick={() => setAnchor((a) => shiftAnchor(view, a, -1))}>
            <ChevronLeft className="h-4 w-4" aria-hidden="true" />
          </Button>
          <Button type="button" variant="outline" size="icon" className="h-9 w-9" aria-label="次へ" onClick={() => setAnchor((a) => shiftAnchor(view, a, 1))}>
            <ChevronRight className="h-4 w-4" aria-hidden="true" />
          </Button>
        </div>
        <h3 className="order-last min-w-0 basis-full text-base font-semibold sm:order-none sm:flex-1 sm:basis-auto" aria-live="polite">
          {calendarTitle(view, anchor)}
        </h3>
        <div className="inline-flex rounded-md border bg-background p-0.5" role="group" aria-label="表示の切り替え">
          {CALENDAR_VIEWS.map((v) => (
            <button
              key={v.id}
              type="button"
              onClick={() => changeView(v.id)}
              aria-pressed={view === v.id}
              className={cn(
                'min-w-10 rounded px-3 py-1.5 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                view === v.id ? 'bg-primary text-primary-foreground' : 'text-muted-foreground hover:bg-accent'
              )}
            >
              {v.label}
            </button>
          ))}
        </div>
        {canManual && (
          <Button type="button" size="sm" onClick={() => openManualSlot(view === 'month' && anchor.slice(0, 7) === today.slice(0, 7) ? today : anchor, 10 * 60)} data-slot="reservation-calendar-add-booking">
            <Plus className="mr-1 h-4 w-4" aria-hidden="true" />
            予約を入れる
          </Button>
        )}
        {canEvents && (
          <Button type="button" variant="outline" size="sm" onClick={() => openNewEvent(view === 'month' && anchor.slice(0, 7) === today.slice(0, 7) ? today : anchor, view === 'month' ? null : 10 * 60)} data-slot="reservation-calendar-add-event">
            <CalendarPlus className="mr-1 h-4 w-4" aria-hidden="true" />
            予定を入れる
          </Button>
        )}
        <Button type="button" variant="outline" size="sm" onClick={() => setSearchOpen(true)} data-slot="reservation-calendar-search">
          <Search className="mr-1 h-4 w-4" aria-hidden="true" />
          検索
        </Button>
        <Button type="button" variant="outline" size="sm" className="hidden md:inline-flex" disabled={!data || printing} onClick={() => setPrinting(true)} data-slot="reservation-calendar-print">
          <Printer className="mr-1 h-4 w-4" aria-hidden="true" />
          印刷
        </Button>
      </div>

      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground">
        <label className="inline-flex cursor-pointer items-center gap-1.5">
          <input type="checkbox" className="h-4 w-4 accent-[rgb(244,144,49)]" checked={showCancelled} onChange={(e) => setShowCancelled(e.target.checked)} />
          キャンセルも表示{cancelledCount > 0 ? `（${cancelledCount} 件）` : ''}
        </label>
        {view === 'day' && staffColumns.length > 0 && (
          <label className="inline-flex cursor-pointer items-center gap-1.5" data-slot="reservation-calendar-staff-toggle">
            <input
              type="checkbox"
              className="h-4 w-4 accent-[rgb(244,144,49)]"
              checked={staffView}
              onChange={(e) => {
                setStaffView(e.target.checked);
                try {
                  window.localStorage.setItem(STAFF_VIEW_STORAGE_KEY, e.target.checked ? '1' : '0');
                } catch {}
              }}
            />
            スタッフごとに表示
          </label>
        )}
        <span className="inline-flex items-center gap-1"><span className="h-3 w-3 rounded-sm border border-emerald-300 bg-emerald-50" aria-hidden="true" />確認済み</span>
        <span className="inline-flex items-center gap-1"><span className="h-3 w-3 rounded-sm border border-amber-300 bg-amber-50" aria-hidden="true" />保留中</span>
        <span className="inline-flex items-center gap-1"><span className="h-3 w-3 rounded-sm border border-slate-300 bg-slate-100" aria-hidden="true" />完了</span>
        {data?.google === 'ok' && (
          <span className="inline-flex items-center gap-1"><span className="h-3 w-3 rounded-sm bg-slate-300" aria-hidden="true" />予約以外の予定（Google カレンダー）</span>
        )}
      </div>

      {/* 表示するカレンダー: カレンダーごとの色・チェックでの出し入れ・どの予約フォームと連携しているか */}
      {eventTargets.length > 0 && (eventTargets.length > 1 || data?.manageCalendars) && (
        <div className="rounded-lg border bg-card p-3" data-slot="reservation-calendar-calendars">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-sm font-semibold">表示するカレンダー</h3>
            {data?.manageCalendars && (
              <Button type="button" variant="outline" size="sm" onClick={() => setViewDialogOpen(true)} data-slot="reservation-calendar-manage-calendars">
                カレンダーを選ぶ
              </Button>
            )}
          </div>
          <ul className="mt-2 grid gap-x-4 gap-y-2 sm:grid-cols-2">
            {eventTargets.map((t) => {
              const c = calendarColors[t.ref];
              return (
                <li key={t.ref}>
                  <label className="flex cursor-pointer items-start gap-2 text-sm" data-slot="reservation-calendar-color-legend">
                    <input type="checkbox" className="mt-0.5 h-4 w-4 accent-[rgb(244,144,49)]" checked={!hiddenRefs.includes(t.ref)} onChange={() => toggleCalendar(t.ref)} />
                    <span className="mt-1 h-3 w-3 shrink-0 rounded-sm border" style={c ? { backgroundColor: c.bg, borderColor: c.border } : { backgroundColor: '#cbd5e1', borderColor: '#94a3b8' }} aria-hidden="true" />
                    <span className="min-w-0">
                      <span className="font-medium">{t.label}</span>
                      {t.note && <span className="block text-xs text-muted-foreground" data-slot="reservation-calendar-calendar-note">{t.note}</span>}
                    </span>
                  </label>
                </li>
              );
            })}
          </ul>
          <p className="mt-2 text-[11px] text-muted-foreground">
            チェックを外すと、そのカレンダーの予定を画面から隠します（この端末だけ。予約フォームの空きは変わりません）。予約はいつも表示します。
            {eventTargets.some((t) => t.kind === 'staff') && 'スタッフのカレンダーの予定は、日表示の「スタッフごとに表示」のときに出ます。'}
          </p>
        </div>
      )}
      <p className="hidden text-xs text-muted-foreground lg:block" data-slot="reservation-calendar-hint">
        予約の帯はドラッグで別の日時に動かせます。下の端をつかむと、長さを変えられます。{staffMode ? '別のスタッフの列に落とすと、担当も変わります。' : ''}{canEvents ? '灰色の予定も、押して変更・ドラッグで移動できます。' : ''}{canSlot && view !== 'month' ? slotHint : ''}
      </p>
      <p className="text-xs text-muted-foreground lg:hidden" data-slot="reservation-calendar-hint-touch">
        予約の帯は、長押ししてから動かすと別の日時に移せます。{canSlot && view !== 'month' ? slotHint : ''}
      </p>

      {data?.google === 'error' && (
        <p className="rounded-md border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900" role="status">
          Google カレンダーの予定を読み込めませんでした。予約だけを表示しています。
        </p>
      )}
      {staffMode && data?.staffGoogle === 'error' && (
        <p className="rounded-md border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900" role="status">
          一部のスタッフの Google カレンダーの予定を読み込めませんでした。
        </p>
      )}
      {error && (
        <p className="rounded-md border border-red-200 bg-red-50 p-3 text-sm text-red-700" role="alert">
          {error}
        </p>
      )}

      <div className={cn('rounded-lg border bg-card transition-opacity', loading && !saving && 'opacity-60')} aria-busy={loading || undefined}>
        {view === 'month' ? (
          <MonthView anchor={anchor} today={today} onOpenDay={openDay} {...shared} />
        ) : (
          <TimeGridView
            dates={view === 'week' ? weekDates(anchor) : [anchor]}
            today={today}
            nowMinutes={nowMinutes}
            onOpenDay={view === 'week' ? openDay : undefined}
            onSlotClick={canSlot ? onSlotClick : undefined}
            staff={gridStaff}
            {...shared}
          />
        )}
      </div>

      {!loading && !error && data && events.length === 0 && <p className="text-center text-sm text-muted-foreground">この期間の予約はありません</p>}

      {/* ドラッグで動かしたときの確認 */}
      <AlertDialog open={!!confirmMove} onOpenChange={(open) => !open && setConfirmMove(null)}>
        <AlertDialogContent data-slot="reservation-calendar-move-confirm">
          <AlertDialogHeader>
            <AlertDialogTitle>{confirmMove?.staff ? (moveInfo?.timeChanged ? '予約の日時と担当を変更しますか？' : '予約の担当を変更しますか？') : '予約の日時を変更しますか？'}</AlertDialogTitle>
            <AlertDialogDescription asChild>
              <div className="space-y-3 text-sm text-muted-foreground">
                {confirmMove && moveInfo && (
                  <>
                    <p className="text-foreground">
                      <span className="font-medium">{confirmMove.event.title}</span> さんの予約{confirmMove.event.subtitle ? `（${confirmMove.event.subtitle}）` : ''}
                    </p>
                    <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 rounded-md border bg-muted/40 p-3">
                      <dt>変更前</dt>
                      <dd className="tabular-nums">{moveInfo.from}</dd>
                      <dt className="font-medium text-foreground">変更後</dt>
                      <dd className="font-medium tabular-nums text-foreground">{moveInfo.to}</dd>
                      {confirmMove.staff && (
                        <>
                          <dt>担当</dt>
                          <dd>
                            {confirmMove.event.staffName || '担当なし'} → <span className="font-medium text-foreground">{confirmMove.staff.name}</span>
                          </dd>
                        </>
                      )}
                    </dl>
                    {moveInfo.conflicts > 0 && <p className="rounded-md border border-amber-200 bg-amber-50 p-2 text-amber-900">この時間には、{confirmMove.staffKey !== undefined ? 'このスタッフの' : ''}ほかの予約が {moveInfo.conflicts} 件あります。</p>}
                    {moveInfo.busy && <p className="rounded-md border border-amber-200 bg-amber-50 p-2 text-amber-900">この時間には、予約以外の予定（Google カレンダー）があります。</p>}
                    {moveInfo.past && <p className="rounded-md border border-amber-200 bg-amber-50 p-2 text-amber-900">過ぎた日時です。</p>}
                    <p>Google カレンダーの予定も一緒に変わります。お客様への通知は送られません。{confirmMove.staff ? '指名料は変わりません。' : ''}</p>
                  </>
                )}
              </div>
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>やめる</AlertDialogCancel>
            <AlertDialogAction onClick={() => void saveMove()}>変更する</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* 下の端を動かして長さを変えたときの確認 */}
      <AlertDialog open={!!confirmResize} onOpenChange={(open) => !open && setConfirmResize(null)}>
        <AlertDialogContent data-slot="reservation-calendar-resize-confirm">
          <AlertDialogHeader>
            <AlertDialogTitle>{confirmResize?.kind === 'reservation' ? '予約の所要時間を変更しますか？' : '予定の長さを変更しますか？'}</AlertDialogTitle>
            <AlertDialogDescription asChild>
              <div className="space-y-3 text-sm text-muted-foreground">
                {resizeInfo && (
                  <>
                    <p className="font-medium text-foreground">{resizeInfo.title}</p>
                    <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 rounded-md border bg-muted/40 p-3">
                      <dt>変更前</dt>
                      <dd className="tabular-nums">{resizeInfo.from}</dd>
                      <dt className="font-medium text-foreground">変更後</dt>
                      <dd className="font-medium tabular-nums text-foreground">{resizeInfo.to}</dd>
                    </dl>
                    {resizeInfo.conflicts > 0 && <p className="rounded-md border border-amber-200 bg-amber-50 p-2 text-amber-900">この時間には、ほかの予約が {resizeInfo.conflicts} 件あります。</p>}
                    {resizeInfo.recurring && <p className="rounded-md border border-amber-200 bg-amber-50 p-2 text-amber-900">くり返しの予定です。変わるのは、この日のぶんだけです。</p>}
                    <p>{resizeInfo.note}</p>
                  </>
                )}
              </div>
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>やめる</AlertDialogCancel>
            <AlertDialogAction onClick={() => void saveResize()}>変更する</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* 予定（予約以外の予定）をドラッグで動かしたときの確認 */}
      <AlertDialog open={!!confirmBusyMove} onOpenChange={(open) => !open && setConfirmBusyMove(null)}>
        <AlertDialogContent data-slot="reservation-calendar-busy-move-confirm">
          <AlertDialogHeader>
            <AlertDialogTitle>予定の日時を変更しますか？</AlertDialogTitle>
            <AlertDialogDescription asChild>
              <div className="space-y-3 text-sm text-muted-foreground">
                {confirmBusyMove && busyMoveInfo && (
                  <>
                    <p className="font-medium text-foreground">{busyEventLabel(confirmBusyMove.info)}</p>
                    <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 rounded-md border bg-muted/40 p-3">
                      <dt>変更前</dt>
                      <dd className="tabular-nums">{busyMoveInfo.from}</dd>
                      <dt className="font-medium text-foreground">変更後</dt>
                      <dd className="font-medium tabular-nums text-foreground">{busyMoveInfo.to}</dd>
                    </dl>
                    {busyMoveInfo.conflicts > 0 && <p className="rounded-md border border-amber-200 bg-amber-50 p-2 text-amber-900">この時間には、予約が {busyMoveInfo.conflicts} 件あります（予約はそのまま残ります）。</p>}
                    {confirmBusyMove.info.recurring && <p className="rounded-md border border-amber-200 bg-amber-50 p-2 text-amber-900">くり返しの予定です。変わるのは、この日のぶんだけです。</p>}
                    <p>Google カレンダーの予定が変わり、予約フォームで ✕ になる時間も変わります。</p>
                  </>
                )}
              </div>
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>やめる</AlertDialogCancel>
            <AlertDialogAction onClick={() => void saveBusyMove()}>変更する</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* 空いている所を押したとき: 予約を入れるか、予定を入れるか */}
      <Dialog open={!!slotChoice} onOpenChange={(open) => !open && setSlotChoice(null)}>
        <DialogContent className="max-w-sm" data-slot="reservation-calendar-slot-choice">
          <DialogHeader>
            <DialogTitle>
              {slotChoice ? `${shortDate(slotChoice.date)}(${WEEKDAY_LABELS[weekdayOf(slotChoice.date)]}) ${minutesToTime(slotChoice.startMin)}` : ''}
            </DialogTitle>
            <DialogDescription>この日時に入れるものを選んでください。</DialogDescription>
          </DialogHeader>
          <div className="grid gap-2">
            <button
              type="button"
              className="rounded-lg border p-3 text-left hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              onClick={() => {
                const c = slotChoice;
                setSlotChoice(null);
                if (c) openManualSlot(c.date, c.startMin, c.staffKey);
              }}
            >
              <span className="block text-sm font-medium">予約を入れる</span>
              <span className="block text-xs text-muted-foreground">電話や店頭で受けた予約を、この画面で登録します</span>
            </button>
            <button
              type="button"
              className="rounded-lg border p-3 text-left hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              onClick={() => {
                const c = slotChoice;
                setSlotChoice(null);
                if (c) openNewEvent(c.date, c.startMin, c.staffKey);
              }}
              data-slot="reservation-calendar-slot-choice-event"
            >
              <span className="block text-sm font-medium">予定を入れる</span>
              <span className="block text-xs text-muted-foreground">休み・私用・外出など。この時間は予約フォームで ✕ になります</span>
            </button>
          </div>
        </DialogContent>
      </Dialog>

      <CalendarViewDialog storeId={storeId} open={viewDialogOpen} onClose={() => setViewDialogOpen(false)} onSaved={() => setReloadCount((n) => n + 1)} />
      <CalendarSearchDialog
        storeId={storeId}
        open={searchOpen}
        searchEvents={eventTargets.length > 0}
        onClose={() => setSearchOpen(false)}
        onJump={(date) => {
          setAnchor(date);
          changeView('day');
        }}
      />
      {printing && data && (
        <CalendarPrintSheet
          view={view}
          title={calendarTitle(view, anchor)}
          days={printDays}
          month={view === 'month' ? anchor.slice(0, 7) : undefined}
          includesCancelled={showCancelled}
          onDone={endPrint}
        />
      )}
      <CalendarEventDialog storeId={storeId} draft={eventDraft} targets={eventTargets} onClose={() => setEventDraft(null)} onSaved={() => setReloadCount((n) => n + 1)} />

      {/* 空いている所から予約を入れる（カレンダーの中で登録する。くわしく入れるときは店舗側手動予約フォームを開く） */}
      <QuickBookingDialog
        storeId={storeId}
        draft={quickDraft}
        forms={manualForms}
        onClose={() => setQuickDraft(null)}
        onSaved={(reservation) => {
          onReservationChanged?.(reservation);
          setReloadCount((n) => n + 1);
        }}
        onOpenManualForm={openManualForm}
      />
    </div>
  );
}

interface SharedViewProps {
  events: CalendarEvent[];
  busy: BusyBlock[];
  onOpenEvent: (ev: CalendarEvent) => void;
  onEventPointerDown: PointerDownHandler;
  /** 予定（予約以外の予定）を押したとき・つかんだとき */
  onOpenBusy: (info: BusyEventInfo) => void;
  onBusyPointerDown: BusyPointerDownHandler;
  /** 予定の帯の色（色のある予定だけ。無ければ灰色のまま） */
  busyStyle: (info: BusyEventInfo) => React.CSSProperties | undefined;
  drag: DragTarget | null;
  draggingId: string | null;
  savingId: string | null;
}

/** ドラッグ中・保存中の帯の見た目 */
/** 帯の下の端のつまみ（つかんで動かすと長さが変わる。パソコンのマウスだけ） */
function ResizeHandle({ onPointerDown }: { onPointerDown: (e: React.PointerEvent<HTMLElement>) => void }) {
  return (
    <span
      aria-hidden="true"
      onPointerDown={onPointerDown}
      onClick={(e) => e.stopPropagation()}
      className="absolute inset-x-0 bottom-0 hidden h-1.5 cursor-ns-resize hover:bg-foreground/20 lg:block"
      data-slot="reservation-calendar-resize"
    />
  );
}

function eventStateClass(ev: CalendarEvent, draggingId: string | null, savingId: string | null): string {
  return cn(isDraggableEvent(ev) && 'select-none lg:cursor-grab [-webkit-touch-callout:none]', draggingId === ev.id && 'opacity-40', savingId === ev.id && 'animate-pulse opacity-70');
}

// ---------------------------------------------------------------------------
// 月表示
// ---------------------------------------------------------------------------

function MonthView({ anchor, today, events, busy, onOpenEvent, onOpenDay, onEventPointerDown, drag, draggingId, savingId }: Omit<SharedViewProps, 'onOpenBusy' | 'onBusyPointerDown'> & { anchor: string; today: string; onOpenDay: (date: string) => void }) {
  const { year, month } = parseYmd(anchor);
  const weeks = useMemo(() => buildMonthGrid(year, month), [year, month]);
  const busyDates = useMemo(() => new Set(busy.map((b) => b.date)), [busy]);

  return (
    <div data-slot="reservation-calendar-month">
      <div className="grid grid-cols-7 border-b text-center text-xs font-medium text-muted-foreground">
        {WEEKDAY_LABELS.map((w, i) => (
          <div key={w} className={cn('py-2', i === 0 && 'text-red-500', i === 6 && 'text-blue-600')}>
            {w}
          </div>
        ))}
      </div>
      {weeks.map((week) => (
        <div key={week[0].date} className="grid grid-cols-7 border-b last:border-b-0">
          {week.map((cell) => {
            const { shown, more, total } = monthCellEvents(events, cell.date);
            const isToday = cell.date === today;
            const isDropTarget = drag?.date === cell.date;
            return (
              <div
                key={cell.date}
                className={cn('min-h-24 min-w-0 border-r p-1 last:border-r-0 md:min-h-28', !cell.inMonth && 'bg-muted/40', isDropTarget && 'bg-primary/10 ring-2 ring-inset ring-primary')}
                data-date={cell.date}
                data-cal-cell=""
              >
                <button
                  type="button"
                  onClick={() => onOpenDay(cell.date)}
                  aria-label={`${shortDate(cell.date)} の予約 ${total} 件。日表示で開く`}
                  className={cn(
                    'mb-1 inline-flex h-6 min-w-6 items-center justify-center rounded-full px-1 text-xs font-medium hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                    !cell.inMonth && 'text-muted-foreground',
                    cell.inMonth && cell.weekday === 0 && 'text-red-500',
                    cell.inMonth && cell.weekday === 6 && 'text-blue-600',
                    isToday && 'bg-primary text-primary-foreground hover:bg-primary'
                  )}
                >
                  {cell.day}
                </button>
                {busyDates.has(cell.date) && <span className="ml-1 inline-block h-1.5 w-1.5 rounded-full bg-slate-400 align-middle" title="予約以外の予定あり" aria-label="予約以外の予定あり" />}
                <div className="space-y-0.5">
                  {shown.map((ev) => (
                    <button
                      key={ev.id}
                      type="button"
                      onClick={() => onOpenEvent(ev)}
                      onPointerDown={(e) => onEventPointerDown(e, ev, 'month')}
                      aria-label={eventAriaLabel(ev)}
                      className={cn(
                        'block w-full truncate rounded border px-1 py-0.5 text-left text-[11px] leading-4 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                        eventColor(ev),
                        eventStateClass(ev, draggingId, savingId)
                      )}
                    >
                      <span className="font-medium tabular-nums">{eventTimeLabel(ev)}</span> {ev.title}
                      {ev.ticket && <TicketMark />}
                    </button>
                  ))}
                  {more > 0 && (
                    <button type="button" onClick={() => onOpenDay(cell.date)} className="block w-full rounded px-1 text-left text-[11px] leading-4 text-muted-foreground underline-offset-2 hover:underline">
                      ほか {more} 件
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      ))}
    </div>
  );
}

// ---------------------------------------------------------------------------
// 週・日表示
// ---------------------------------------------------------------------------

/** 週・日表示の 1 列（日ごと、またはスタッフごと） */
interface GridColumn {
  id: string;
  date: string;
  /** スタッフごとの列のときだけ */
  staffKey?: string;
  staffName?: string;
}

function TimeGridView({
  dates,
  today,
  nowMinutes,
  events,
  busy,
  onOpenEvent,
  onOpenDay,
  onSlotClick,
  onEventPointerDown,
  onOpenBusy,
  onBusyPointerDown,
  busyStyle,
  drag,
  draggingId,
  savingId,
  staff,
}: SharedViewProps & {
  dates: string[];
  today: string;
  nowMinutes: number;
  onOpenDay?: (date: string) => void;
  /** 空いている所を押したとき（手動予約できるフォームがあるときだけ渡す） */
  onSlotClick?: (date: string, startMin: number, staffKey?: string) => void;
  /** スタッフごとの列で出すとき（日表示だけ）。列・予約の振り分け・スタッフごとの予約以外の予定 */
  staff?: { columns: Array<{ key: string; name: string }>; keyOf: (ev: CalendarEvent) => string; busyByKey: Record<string, BusyBlock[]> };
}) {
  const { startHour, endHour } = useMemo(() => {
    const staffBusy = staff ? Object.values(staff.busyByKey).flat() : [];
    return visibleHourRange(events, staffBusy.length > 0 ? [...busy, ...staffBusy] : busy, dates);
  }, [events, busy, dates, staff]);
  const hours = Array.from({ length: endHour - startHour }, (_, i) => startHour + i);
  const gridStart = startHour * 60;
  const gridEnd = endHour * 60;
  const top = (min: number) => ((Math.max(gridStart, Math.min(gridEnd, min)) - gridStart) / 60) * HOUR_HEIGHT;

  const cols: GridColumn[] = staff ? staff.columns.map((c) => ({ id: c.key, date: dates[0], staffKey: c.key, staffName: c.name })) : dates.map((date) => ({ id: date, date }));
  const perCol = cols.map((col) => {
    const day = eventsForDate(events, col.date);
    const mine = (ev: CalendarEvent) => !staff || staff.keyOf(ev) === col.staffKey;
    // 店舗のカレンダーの予定は全員に関わるので、どのスタッフの列にも出す
    const colBusy = [...busy.filter((b) => b.date === col.date), ...(staff && col.staffKey ? (staff.busyByKey[col.staffKey] || []).filter((b) => b.date === col.date) : [])];
    const allDayBusy = colBusy.filter((b) => b.allDay);
    // 終日の予定: 中身のある予定は 1 件ずつ、中身の無い予定はまとめて「予定あり」
    const seen = new Set<string>();
    const busyAllDayEvents = allDayBusy.flatMap((b) => (b.event && !seen.has(b.event.id) ? [(seen.add(b.event.id), b.event)] : []));
    return { col, allDay: day.allDay.filter(mine), positioned: layoutDayEvents(day.timed.filter(mine)), busyAllDay: allDayBusy.length > 0, busyAllDayPlain: allDayBusy.some((b) => !b.event), busyAllDayEvents, busyTimed: colBusy.filter((b) => !b.allDay) };
  });
  const hasAllDayRow = perCol.some((d) => d.allDay.length > 0 || d.busyAllDay);
  const columns = { gridTemplateColumns: `3rem repeat(${cols.length}, minmax(0, 1fr))` };
  // 列が多いときは横にスクロールする（1 列が狭くなりすぎないように）
  const minWidth = staff ? `${3 + cols.length * 8}rem` : cols.length > 1 ? '44rem' : undefined;

  const handleColumnClick = (e: React.MouseEvent<HTMLDivElement>, col: GridColumn) => {
    if (!onSlotClick) return;
    // 予約の帯を押したときは、予約詳細を開くほうを優先する
    if ((e.target as HTMLElement).closest('button')) return;
    const rect = e.currentTarget.getBoundingClientRect();
    onSlotClick(col.date, slotAtPointer(gridStart + ((e.clientY - rect.top) / HOUR_HEIGHT) * 60), col.staffKey);
  };

  return (
    <div className="overflow-x-auto" data-slot="reservation-calendar-grid">
      <div style={{ minWidth }}>
        {/* 列の見出し（日付、またはスタッフ名） */}
        <div className="grid border-b" style={columns}>
          <div />
          {cols.map((col) => {
            if (staff) {
              return (
                <div key={col.id} className="min-w-0 border-l px-1 py-2 text-center text-sm font-semibold" data-slot="reservation-calendar-staff-head">
                  <span className={cn('block truncate', col.staffKey === STAFF_NONE_KEY && 'font-normal text-muted-foreground')}>{col.staffName}</span>
                </div>
              );
            }
            const p = parseYmd(col.date);
            const wd = weekdayOf(col.date);
            const isToday = col.date === today;
            const label = (
              <>
                <span className={cn('text-xs', wd === 0 && 'text-red-500', wd === 6 && 'text-blue-600')}>{WEEKDAY_LABELS[wd]}</span>
                <span className={cn('inline-flex h-7 min-w-7 items-center justify-center rounded-full px-1 text-sm font-semibold', isToday && 'bg-primary text-primary-foreground')}>{p.day}</span>
              </>
            );
            return (
              <div key={col.id} className="border-l py-1.5 text-center">
                {onOpenDay ? (
                  <button type="button" onClick={() => onOpenDay(col.date)} aria-label={`${shortDate(col.date)} を日表示で開く`} className="inline-flex flex-col items-center rounded px-2 hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
                    {label}
                  </button>
                ) : (
                  <div className="inline-flex flex-col items-center">{label}</div>
                )}
              </div>
            );
          })}
        </div>

        {/* 宿泊・時間未定・終日の予定 */}
        {hasAllDayRow && (
          <div className="grid border-b bg-muted/30" style={columns}>
            <div className="px-1 py-1 text-right text-[10px] leading-4 text-muted-foreground">終日</div>
            {perCol.map((d) => (
              <div key={d.col.id} className="min-w-0 space-y-0.5 border-l p-1">
                {d.busyAllDayPlain && <div className="truncate rounded bg-slate-300 px-1 py-0.5 text-[11px] leading-4 text-slate-700">予定あり</div>}
                {d.busyAllDayEvents.map((info) => (
                  <button
                    key={info.id}
                    type="button"
                    onClick={() => onOpenBusy(info)}
                    title={busyEventLabel(info)}
                    style={busyStyle(info)}
                    className={cn('block w-full truncate rounded px-1 py-0.5 text-left text-[11px] leading-4 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring', busyColor(info))}
                    data-slot="reservation-calendar-busy-event"
                  >
                    {busyEventLabel(info)}
                  </button>
                ))}
                {d.allDay.map((ev) => (
                  <button
                    key={ev.id}
                    type="button"
                    onClick={() => onOpenEvent(ev)}
                    aria-label={eventAriaLabel(ev)}
                    className={cn('block w-full truncate rounded border px-1 py-0.5 text-left text-[11px] leading-4 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring', eventColor(ev))}
                  >
                    <span className="font-medium">{eventTimeLabel(ev)}</span> {ev.title}
                    {ev.ticket && <TicketMark />}
                  </button>
                ))}
              </div>
            ))}
          </div>
        )}

        {/* 時間の目盛りと予約 */}
        <div className="grid" style={columns}>
          <div className="relative" style={{ height: hours.length * HOUR_HEIGHT }}>
            {hours.map((h, i) => (
              <div key={h} className="absolute right-1 -translate-y-1/2 text-[10px] tabular-nums text-muted-foreground" style={{ top: i * HOUR_HEIGHT }}>
                {i === 0 ? '' : `${h}:00`}
              </div>
            ))}
          </div>
          {perCol.map((d) => (
            <div
              key={d.col.id}
              className={cn('relative border-l', onSlotClick && 'cursor-cell hover:bg-accent/30')}
              style={{ height: hours.length * HOUR_HEIGHT }}
              data-date={d.col.date}
              data-cal-col=""
              data-grid-start={gridStart}
              data-staff-key={d.col.staffKey}
              onClick={(e) => handleColumnClick(e, d.col)}
            >
              {hours.map((h, i) => (
                <div key={h} className="pointer-events-none absolute inset-x-0 border-t border-border/60" style={{ top: i * HOUR_HEIGHT }} aria-hidden="true" />
              ))}
              {/* 予約以外の予定（灰色） */}
              {d.busyTimed.map((b, i) =>
                b.event ? (
                  <button
                    key={`${b.event.id}-${b.startMin}-${i}`}
                    type="button"
                    onClick={() => onOpenBusy(b.event!)}
                    onPointerDown={(e) => onBusyPointerDown(e, b.event!, 'grid')}
                    title={`${busyEventLabel(b.event)} ${minutesToTime(b.startMin)}〜${minutesToTime(b.endMin)}`}
                    className={cn(
                      'absolute inset-x-0 flex flex-col items-stretch justify-start overflow-hidden px-1 text-left text-[10px] leading-4 focus-visible:z-30 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                      busyColor(b.event),
                      isDraggableBusyEvent(b.event) && 'select-none lg:cursor-grab [-webkit-touch-callout:none]',
                      draggingId === `${BUSY_DRAG_PREFIX}${b.event.id}` && 'opacity-40',
                      savingId === `${BUSY_DRAG_PREFIX}${b.event.id}` && 'animate-pulse opacity-70'
                    )}
                    style={{ top: top(b.startMin), height: Math.max(16, top(b.endMin) - top(b.startMin)), ...busyStyle(b.event) }}
                    data-slot="reservation-calendar-busy-event"
                  >
                    <span className="block truncate font-medium">{busyEventLabel(b.event)}</span>
                    {isDraggableBusyEvent(b.event) && b.endMin - b.startMin >= 20 && <ResizeHandle onPointerDown={(e) => onBusyPointerDown(e, b.event!, 'resize')} />}
                  </button>
                ) : (
                  <div
                    key={`${b.startMin}-${b.endMin}-${i}`}
                    className="absolute inset-x-0 overflow-hidden bg-slate-200/80 px-1 text-[10px] leading-4 text-slate-600"
                    style={{ top: top(b.startMin), height: Math.max(2, top(b.endMin) - top(b.startMin)) }}
                    title={`予定あり ${minutesToTime(b.startMin)}〜${minutesToTime(b.endMin)}`}
                  >
                    予定あり
                  </div>
                )
              )}
              {d.busyAllDay && <div className="pointer-events-none absolute inset-0 bg-slate-200/50" aria-hidden="true" />}
              {/* いまの線 */}
              {d.col.date === today && nowMinutes >= gridStart && nowMinutes <= gridEnd && (
                <div className="pointer-events-none absolute inset-x-0 z-20 h-0.5 -translate-y-px bg-red-500" style={{ top: top(nowMinutes) }} aria-hidden="true" data-slot="reservation-calendar-now" />
              )}
              {/* 予約 */}
              {d.positioned.map((p) => {
                const height = Math.max(18, top(p.endMin) - top(p.startMin) - 1);
                const ev = p.event;
                return (
                  <button
                    key={ev.id}
                    type="button"
                    onClick={() => onOpenEvent(ev)}
                    onPointerDown={(e) => onEventPointerDown(e, ev, 'grid')}
                    aria-label={eventAriaLabel(ev)}
                    title={eventAriaLabel(ev)}
                    className={cn(
                      // ボタンは中身を上下の中央に置くので、上から並べる指定を入れる
                      'absolute z-10 flex flex-col items-stretch justify-start overflow-hidden rounded border px-1 py-0.5 text-left text-[11px] leading-4 shadow-sm hover:z-30 hover:shadow focus-visible:z-30 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                      eventColor(ev),
                      eventStateClass(ev, draggingId, savingId)
                    )}
                    style={{ top: top(p.startMin), height, left: `calc(${(p.column / p.columns) * 100}% + 1px)`, width: `calc(${100 / p.columns}% - 2px)` }}
                    data-slot="reservation-calendar-event"
                  >
                    <span className="block truncate font-medium">
                      <span className="tabular-nums">{eventTimeLabel(ev)}</span> {ev.title}
                      {ev.ticket && <TicketMark />}
                    </span>
                    {height >= 34 && ev.subtitle && <span className="block truncate opacity-80">{ev.subtitle}</span>}
                    {!staff && height >= 50 && ev.staffName && <span className="block truncate opacity-80">担当: {ev.staffName}</span>}
                    {isDraggableEvent(ev) && height >= 24 && <ResizeHandle onPointerDown={(e) => onEventPointerDown(e, ev, 'resize')} />}
                  </button>
                );
              })}
              {/* ドラッグ中の落とし先 */}
              {drag && drag.date === d.col.date && (!staff || drag.staffKey === d.col.staffKey) && (
                <div
                  className="pointer-events-none absolute inset-x-0.5 z-40 rounded border-2 border-dashed border-primary bg-primary/15 px-1 text-[11px] font-semibold leading-4 text-primary"
                  style={{ top: top(drag.startMin), height: Math.max(18, top(drag.startMin + drag.durationMinutes) - top(drag.startMin)) }}
                  data-slot="reservation-calendar-drop"
                >
                  {minutesToTime(drag.startMin)}〜{minutesToTime(Math.min(1440, drag.startMin + drag.durationMinutes))}
                </div>
              )}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
