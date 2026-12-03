'use client';

/**
 * カレンダーの検索: 予約（お名前・電話番号・メール）と、予約以外の予定（タイトル・メモ）を探し、選んだ日のカレンダーへ移る
 * - 予約 = 既存の GET /api/stores/{storeId}/reservations?search=（すべての期間。キャンセルを含む）
 * - 予定 = GET /api/stores/{storeId}/calendar-events/search?q=（1 か月前 〜 1 年先。中身を見られる予定だけ）
 */
import { useEffect, useRef, useState } from 'react';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { fetchWithAuth } from '@/lib/client-auth';
import { sortEventSearchResults, type BusyEventInfo } from '@/lib/calendar-events';
import { WEEKDAY_LABELS, isValidYmd, jstToday, parseYmd, weekdayOf } from '@/lib/reservation-calendar';

interface Props {
  storeId: string;
  open: boolean;
  /** 予定も探すか（予定を入れる機能・中身の表示を使う店舗だけ） */
  searchEvents: boolean;
  onClose: () => void;
  /** 結果を選んだとき（その日の日表示へ移る） */
  onJump: (date: string) => void;
}

interface ReservationHit {
  id: string;
  date: string;
  time: string;
  name: string;
  menu: string;
  cancelled: boolean;
}

const SEARCH_LIMIT = 30;

function dateLabel(ymd: string, today: string): string {
  const p = parseYmd(ymd);
  const year = ymd.slice(0, 4) === today.slice(0, 4) ? '' : `${p.year}/`;
  return `${year}${p.month}/${p.day}(${WEEKDAY_LABELS[weekdayOf(ymd)]})`;
}

function toReservationHits(rows: unknown, today: string): ReservationHit[] {
  const list = Array.isArray(rows) ? rows : [];
  const hits: Array<ReservationHit & { startDate: string; startTime: string }> = [];
  for (const raw of list) {
    const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
    if (typeof r.id !== 'string' || !isValidYmd(r.reservation_date)) continue;
    const time = typeof r.reservation_time === 'string' ? r.reservation_time.slice(0, 5) : '';
    const menu = typeof r.menu_name === 'string' && r.menu_name !== '未選択' ? r.menu_name : '';
    hits.push({ id: r.id, date: r.reservation_date, time, name: typeof r.customer_name === 'string' ? r.customer_name : '', menu, cancelled: r.status === 'cancelled', startDate: r.reservation_date, startTime: time });
  }
  return sortEventSearchResults(hits, today).slice(0, SEARCH_LIMIT);
}

export default function CalendarSearchDialog({ open, onClose, ...rest }: Props) {
  // 中身は開くたびに作り直す（前の検索を残さない）
  return (
    <Dialog open={open} onOpenChange={(next) => !next && onClose()}>
      {open && <SearchBody onClose={onClose} {...rest} />}
    </Dialog>
  );
}

function SearchBody({ storeId, searchEvents, onClose, onJump }: Omit<Props, 'open'>) {
  const [text, setText] = useState('');
  const [state, setState] = useState<{ query: string; reservations: ReservationHit[]; events: Array<BusyEventInfo & { calendar?: string }>; error: string | null } | null>(null);
  const [loading, setLoading] = useState(false);
  const seq = useRef(0);
  const today = jstToday();
  const query = text.replace(/\s+/g, ' ').trim();

  useEffect(() => {
    if (!query) return;
    const mine = ++seq.current;
    // 打ち終わるのを少し待ってから探す
    const timer = window.setTimeout(async () => {
      setLoading(true);
      const q = encodeURIComponent(query);
      const [rsv, evs] = await Promise.all([
        fetchWithAuth(`/api/stores/${storeId}/reservations?search=${q}`, { cache: 'no-store' })
          .then(async (res) => (res.ok ? toReservationHits(await res.json(), today) : null))
          .catch(() => null),
        searchEvents
          ? fetchWithAuth(`/api/stores/${storeId}/calendar-events/search?q=${q}`, { cache: 'no-store' })
              .then(async (res) => (res.ok ? (((await res.json())?.events as Array<BusyEventInfo & { calendar?: string }>) ?? []) : null))
              .catch(() => null)
          : Promise.resolve([] as Array<BusyEventInfo & { calendar?: string }>),
      ]);
      if (mine !== seq.current) return;
      setState({ query, reservations: rsv ?? [], events: evs ?? [], error: rsv === null || evs === null ? '一部を検索できませんでした。時間をおいてもう一度お試しください' : null });
      setLoading(false);
    }, 400);
    return () => window.clearTimeout(timer);
  }, [query, storeId, searchEvents, today]);

  const shown = query && state && state.query === query ? state : null;
  const jump = (date: string) => {
    onJump(date);
    onClose();
  };
  const rowClass = 'flex w-full items-baseline gap-2 rounded-md px-2 py-2 text-left text-sm hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring';

  return (
    <DialogContent className="max-w-md" data-slot="calendar-search-dialog">
      <DialogHeader>
        <DialogTitle>カレンダーを検索</DialogTitle>
        <DialogDescription>
          {searchEvents ? '予約はお名前・電話番号・メールで、予定はタイトル・メモで探します。' : '予約を、お名前・電話番号・メールで探します。'}選ぶと、その日のカレンダーに移ります。
        </DialogDescription>
      </DialogHeader>
      <Input autoFocus value={text} maxLength={50} placeholder="例: 山田 / 休み" onChange={(e) => setText(e.target.value)} aria-label="探す言葉" data-slot="calendar-search-input" />

      <div className="max-h-[55dvh] min-h-24 space-y-3 overflow-y-auto" aria-live="polite">
        {!query ? (
          <p className="px-2 text-sm text-muted-foreground">探す言葉を入れてください。</p>
        ) : !shown ? (
          <p className="px-2 text-sm text-muted-foreground">{loading ? '探しています…' : ''}</p>
        ) : (
          <>
            {shown.error && <p className="rounded-md border border-amber-200 bg-amber-50 p-2 text-xs text-amber-900">{shown.error}</p>}
            {shown.reservations.length === 0 && shown.events.length === 0 && !shown.error && <p className="px-2 text-sm text-muted-foreground">見つかりませんでした。</p>}
            {shown.reservations.length > 0 && (
              <section data-slot="calendar-search-reservations">
                <h3 className="px-2 pb-1 text-xs font-semibold text-muted-foreground">予約（{shown.reservations.length} 件{shown.reservations.length >= SEARCH_LIMIT ? '以上' : ''}）</h3>
                <ul>
                  {shown.reservations.map((r) => (
                    <li key={r.id}>
                      <button type="button" className={rowClass} onClick={() => jump(r.date)}>
                        <span className="w-28 shrink-0 tabular-nums text-muted-foreground">
                          {dateLabel(r.date, today)} {r.time}
                        </span>
                        <span className="min-w-0 flex-1">
                          <span className={r.cancelled ? 'line-through' : 'font-medium'}>{r.name || '（お名前なし）'} 様</span>
                          {r.menu && <span className="ml-2 text-xs text-muted-foreground">{r.menu}</span>}
                          {r.cancelled && <span className="ml-2 text-xs text-muted-foreground">キャンセル</span>}
                        </span>
                      </button>
                    </li>
                  ))}
                </ul>
              </section>
            )}
            {shown.events.length > 0 && (
              <section data-slot="calendar-search-events">
                <h3 className="px-2 pb-1 text-xs font-semibold text-muted-foreground">予定（{shown.events.length} 件）</h3>
                <ul>
                  {shown.events.map((ev, i) => (
                    <li key={`${ev.id}-${i}`}>
                      <button type="button" className={rowClass} onClick={() => jump(ev.startDate)}>
                        <span className="w-28 shrink-0 tabular-nums text-muted-foreground">
                          {dateLabel(ev.startDate, today)} {ev.allDay ? '終日' : ev.startTime}
                        </span>
                        <span className="min-w-0 flex-1">
                          <span className="font-medium">{ev.title}</span>
                          {ev.calendar && <span className="ml-2 text-xs text-muted-foreground">{ev.calendar}</span>}
                        </span>
                      </button>
                    </li>
                  ))}
                </ul>
              </section>
            )}
          </>
        )}
      </div>
    </DialogContent>
  );
}
