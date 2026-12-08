/**
 * カレンダーの印刷に使う内容（純粋ロジック）
 * - 日表示 = その日の予定表（時刻順の一覧）
 * - 週・月表示 = カレンダーの形（日ごとのマスに、時刻順で並べる）
 * 画面に出している内容（キャンセルの表示・予定の中身の表示の設定）と同じものを出す
 */
import { busyEventLabel } from '@/lib/calendar-events';
import { minutesToTime, type BusyBlock, type CalendarEvent } from '@/lib/reservation-calendar';

export interface CalendarPrintItem {
  kind: 'reservation' | 'event';
  /** "10:00〜11:00" / "終日" / "時間未定" / "宿泊" */
  time: string;
  /** 並べ替え用（0 時からの分。終日・宿泊・時間未定は −1 = いちばん上） */
  sortMin: number;
  /** お客様のお名前（様つき）/ 予定のタイトル */
  title: string;
  /** メニュー（予約だけ） */
  sub: string;
  /** 担当 / スタッフの予定のスタッフ名 */
  staff: string;
  /** 「保留中」「キャンセル」など、知らせておく状態（無ければ空） */
  note: string;
}

export interface CalendarPrintDay {
  date: string;
  items: CalendarPrintItem[];
}

function reservationNote(ev: CalendarEvent): string {
  if (ev.cancelled) return 'キャンセル';
  if (ev.status === 'pending') return ev.ticket ? '保留中・回数券' : '保留中';
  return ev.ticket ? '回数券' : '';
}

/**
 * 日ごとの印刷の内容。
 * staffBusy = スタッフ名 → そのスタッフのカレンダーの予定（スタッフごとに表示しているときだけ渡す）
 */
export function buildCalendarPrintDays(dates: string[], events: CalendarEvent[], busy: BusyBlock[], staffBusy: Record<string, BusyBlock[]> = {}): CalendarPrintDay[] {
  return dates.map((date) => {
    const items: CalendarPrintItem[] = [];
    for (const ev of events) {
      if (date < ev.date || date > ev.endDate) continue;
      const base = { kind: 'reservation' as const, title: `${ev.title || '（お名前なし）'} 様`, sub: ev.subtitle || '', staff: ev.staffName || '', note: reservationNote(ev) };
      if (ev.kind === 'stay') items.push({ ...base, time: '宿泊', sortMin: -1 });
      else if (ev.kind === 'timed' && ev.startMin !== null && ev.endMin !== null) items.push({ ...base, time: `${minutesToTime(ev.startMin)}〜${minutesToTime(ev.endMin)}`, sortMin: ev.startMin });
      else items.push({ ...base, time: '時間未定', sortMin: -1 });
    }
    const seen = new Set<string>();
    const pushBusy = (b: BusyBlock, staff: string) => {
      if (b.date !== date) return;
      const time = b.allDay ? '終日' : `${minutesToTime(b.startMin)}〜${minutesToTime(b.endMin)}`;
      // 同じ予定を 2 回出さない（同じカレンダーを使うスタッフが複数いるとき）
      const key = `${b.event?.id || 'plain'}|${time}|${staff}`;
      if (seen.has(key)) return;
      seen.add(key);
      items.push({ kind: 'event', time, sortMin: b.allDay ? -1 : b.startMin, title: busyEventLabel(b.event), sub: '', staff, note: '' });
    };
    for (const b of busy) pushBusy(b, '');
    for (const [name, blocks] of Object.entries(staffBusy)) for (const b of blocks || []) pushBusy(b, name);
    items.sort((a, b) => a.sortMin - b.sortMin || a.time.localeCompare(b.time) || a.title.localeCompare(b.title, 'ja'));
    return { date, items };
  });
}

/** 印刷の見出しの下に出す件数（キャンセルは数えない） */
export function countPrintReservations(days: CalendarPrintDay[]): number {
  return days.reduce((n, d) => n + d.items.filter((i) => i.kind === 'reservation' && i.note !== 'キャンセル').length, 0);
}
