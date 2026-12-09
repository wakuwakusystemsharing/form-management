/**
 * 来店 QR（純粋ロジック）
 *
 * 店頭に置く QR をお客様が読むと、このシステムが「だれが・いつ読んだか」を記録してから、
 * 公式 LINE のショップカードのポイント付与の画面へ送る。記録した日を起点に、自動配信で後日のメッセージを送れる。
 *
 *   QR の中身: https://liff.line.me/{来店 QR 用の LIFF ID}?c={合言葉}
 *     → LINE の中で /checkin/{storeId} が開く → 本人を確かめて記録（1 人 1 日 1 回）
 *     → ショップカードの URL が登録してあれば、そこへ移動する（ポイントは LINE 側が付ける）
 *
 * - **公式のショップカードのポイントが付いたかどうかは、このシステムには分からない**（LINE に知らせる仕組みが無い）。
 *   記録するのは「QR を読んだ」ことまで
 * - ショップカードの URL は LINE の URL だけを通す（登録した人が好きなサイトへ飛ばせないように）
 * - QR は削除しない（「停止」にする）。停止した QR は記録せず、案内だけ出す
 */
import { SOURCE_CODE_PATTERN } from '@/lib/reservation-sources';

export const VISIT_QR_NAME_MAX = 40;
export const VISIT_QR_MAX_PER_STORE = 20;
/** 来店として記録するときの、来店履歴のメモの先頭 */
export const VISIT_QR_NOTE_PREFIX = '来店QR';

export interface VisitQrCode {
  id: string;
  store_id: string;
  name: string;
  /** QR に入れる合言葉（英小文字と数字 8 文字。流入経路と同じ形） */
  code: string;
  /** 公式のショップカードのポイント付与の URL（無ければ記録だけ） */
  point_url: string | null;
  active: boolean;
  /** 読まれて記録できた回数（同じ人の同じ日の 2 回目は数えない） */
  scan_count: number;
  created_at: string;
  updated_at: string;
}

export interface VisitQrScan {
  id: string;
  store_id: string;
  qr_id: string;
  customer_id: string | null;
  line_user_id: string;
  /** 読んだ日（日本時間 YYYY-MM-DD） */
  scanned_on: string;
  scanned_at: string;
}

export type VisitQrStatus = 'ok' | 'no_liff' | 'stopped';

export function normalizeVisitQrName(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const v = value.replace(/\s+/g, ' ').trim().slice(0, VISIT_QR_NAME_MAX);
  return v ? v : null;
}

/** LIFF ID（1234567890-AbCdEfGh）。LIFF の URL を貼っても ID だけにする。形が違えば null */
export function normalizeVisitLiffId(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const v = value.trim().replace(/^https:\/\/liff\.line\.me\//i, '').replace(/[/?#].*$/, '');
  return /^\d{6,}-[A-Za-z0-9]{4,}$/.test(v) ? v : null;
}

const POINT_URL_HOSTS = ['lin.ee', 'liff.line.me', 'line.me'];

/** ショップカードの URL。空 = なし。LINE の https の URL だけを通す */
export function validatePointUrl(value: unknown): { ok: true; value: string | null } | { ok: false; error: string } {
  if (value === undefined || value === null) return { ok: true, value: null };
  if (typeof value !== 'string') return { ok: false, error: 'ショップカードの URL が正しくありません' };
  const raw = value.trim();
  if (!raw) return { ok: true, value: null };
  const error = 'ショップカードの URL は、LINE の URL（https://lin.ee/… など）を入れてください';
  if (raw.length > 500) return { ok: false, error };
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return { ok: false, error };
  }
  if (url.protocol !== 'https:' || url.username || url.password || url.port) return { ok: false, error };
  const host = url.hostname.toLowerCase();
  if (!POINT_URL_HOSTS.some((h) => host === h || (h === 'lin.ee' && host.endsWith('.lin.ee')))) return { ok: false, error };
  return { ok: true, value: raw };
}

/** QR の中身（LIFF の URL）。LIFF ID が無い・合言葉の形が違うときは null */
export function buildVisitQrUrl(liffId: string | null | undefined, code: string): string | null {
  if (!liffId || !SOURCE_CODE_PATTERN.test(code)) return null;
  return `https://liff.line.me/${liffId}?c=${code}`;
}

/** 開いた URL のクエリから合言葉を読む（LIFF は最初 `liff.state` に入れて渡してくる） */
export function readVisitCode(search: string): string | null {
  const pick = (v: string | null): string | null => (v && SOURCE_CODE_PATTERN.test(v) ? v : null);
  try {
    const q = new URLSearchParams(search.startsWith('?') ? search.slice(1) : search);
    const direct = pick(q.get('c'));
    if (direct) return direct;
    const state = q.get('liff.state');
    if (!state) return null;
    const at = state.indexOf('?');
    return pick(new URLSearchParams(at >= 0 ? state.slice(at + 1) : state).get('c'));
  } catch {
    return null;
  }
}

export function visitQrStatus(qr: Pick<VisitQrCode, 'active'>, liffId: string | null | undefined): VisitQrStatus {
  if (!qr.active) return 'stopped';
  return liffId ? 'ok' : 'no_liff';
}

export const VISIT_QR_STATUS_MESSAGES: Record<Exclude<VisitQrStatus, 'ok'>, string> = {
  no_liff: '来店 QR 用の LIFF ID が未設定です。上の「準備」で設定すると、QR コードを出せます。',
  stopped: '停止中です。読んでも記録されません。',
};

/** 日本時間の日付と時刻 */
export function visitTimeOf(now: Date): { date: string; time: string } {
  const j = new Date(now.getTime() + 9 * 60 * 60 * 1000).toISOString();
  return { date: j.slice(0, 10), time: j.slice(11, 16) };
}

export function validateVisitQrInput(
  input: { name?: unknown; point_url?: unknown },
  opts: { requireAll: boolean }
): { ok: true; name?: string; point_url?: string | null } | { ok: false; error: string } {
  const out: { ok: true; name?: string; point_url?: string | null } = { ok: true };
  if (opts.requireAll || input.name !== undefined) {
    const name = normalizeVisitQrName(input.name);
    if (!name) return { ok: false, error: 'QR の名前を入力してください（例: レジ横、受付）' };
    out.name = name;
  }
  if (opts.requireAll || input.point_url !== undefined) {
    const v = validatePointUrl(input.point_url);
    if (!v.ok) return v;
    out.point_url = v.value;
  }
  return out;
}
