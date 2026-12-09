/**
 * 自動配信のきっかけ「来店 QR を読んだ ◯ 日後」（純粋ロジック）
 *
 * 1 日 1 回の判定の中で動く。読んだ日（日本時間）から days_after 日たった人に、読み取り 1 回につき 1 回送る
 * （marker = `checkin:{読んだ日}`）。ルールを ON にした日に昔の読み取りへ一斉に送らないよう、
 * 送る日を過ぎてから AUTOMATION_CHECKIN_WINDOW_DAYS 日以内の読み取りだけを対象にする。
 */
import type { AutomationTrigger } from '@/types/broadcast';

export type CheckinTrigger = Extract<AutomationTrigger, { type: 'checkin' }>;

export const CHECKIN_DAYS_MIN = 1;
export const CHECKIN_DAYS_MAX = 365;
export const AUTOMATION_CHECKIN_WINDOW_DAYS = 14;

export const CHECKIN_DEFAULT_TRIGGER: CheckinTrigger = { type: 'checkin', days_after: 3, qr_ids: [] };

/** 顧客ごとの読み取り（facts に入れる形） */
export interface CheckinFact {
  date: string; // 日本時間 YYYY-MM-DD
  qr_id: string;
}

function clampInt(v: unknown, min: number, max: number, fallback: number): number {
  const n = typeof v === 'number' ? v : typeof v === 'string' && v.trim() !== '' ? Number(v) : NaN;
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, Math.floor(n)));
}

export function normalizeCheckinTrigger(o: Record<string, unknown>): CheckinTrigger {
  const ids = Array.isArray(o.qr_ids) ? [...new Set(o.qr_ids.filter((x): x is string => typeof x === 'string' && /^[A-Za-z0-9-]{1,64}$/.test(x)))].slice(0, 20) : [];
  return { type: 'checkin', days_after: clampInt(o.days_after, CHECKIN_DAYS_MIN, CHECKIN_DAYS_MAX, CHECKIN_DEFAULT_TRIGGER.days_after), qr_ids: ids };
}

export function describeCheckinTrigger(t: CheckinTrigger, qrName?: (id: string) => string): string {
  const which = t.qr_ids.length > 0 ? `（${t.qr_ids.map((id) => (qrName ? qrName(id) : '来店 QR')).join('・')}）` : '';
  return `来店 QR を読んだ ${t.days_after} 日後${which}`;
}

function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86400000);
}

/**
 * 今日送る対象になる読み取りの marker（新しい読み取りが先）。
 * 呼び出し側が、まだ送っていない最初の 1 つを使う
 */
export function checkinTriggerMarkers(trigger: CheckinTrigger, checkins: CheckinFact[] | undefined, today: string): string[] {
  if (!checkins || checkins.length === 0) return [];
  const dates = new Set<string>();
  for (const c of checkins) {
    if (trigger.qr_ids.length > 0 && !trigger.qr_ids.includes(c.qr_id)) continue;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(c.date)) continue;
    const ago = daysBetween(c.date, today);
    if (ago >= trigger.days_after && ago < trigger.days_after + AUTOMATION_CHECKIN_WINDOW_DAYS) dates.add(c.date);
  }
  return [...dates].sort((a, b) => b.localeCompare(a)).map((d) => `checkin:${d}`);
}

/** 判定に要る読み取りは、何日前のものからか（それより前は読まない） */
export function checkinSinceDate(trigger: CheckinTrigger, today: string): string {
  const t = Date.parse(`${today}T00:00:00Z`) - (trigger.days_after + AUTOMATION_CHECKIN_WINDOW_DAYS) * 86400000;
  return new Date(t).toISOString().slice(0, 10);
}

/** 読み取りの記録を、顧客ごとにまとめる（顧客 ID が無い記録は LINE ユーザー ID で顧客を探す） */
export function buildCheckinFacts(
  scans: Array<{ customer_id: string | null; line_user_id: string; scanned_on: string; qr_id: string }>,
  customers: Array<{ id: string; line_user_id: string | null }>
): Map<string, CheckinFact[]> {
  const ids = new Set(customers.map((c) => c.id));
  const byLine = new Map<string, string>();
  for (const c of customers) if (c.line_user_id) byLine.set(c.line_user_id, c.id);
  const map = new Map<string, CheckinFact[]>();
  for (const s of scans) {
    const id = s.customer_id && ids.has(s.customer_id) ? s.customer_id : byLine.get(s.line_user_id);
    if (!id) continue;
    const list = map.get(id) ?? [];
    list.push({ date: s.scanned_on, qr_id: s.qr_id });
    map.set(id, list);
  }
  return map;
}
