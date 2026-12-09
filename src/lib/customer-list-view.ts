/**
 * 顧客管理の一覧の表示に使う小さな判定（純粋ロジック）
 */
import type { CustomerSegment } from '@/types/form';

/** 顧客詳細を一覧の右に並べる、部品の横幅の下限（px）。これより狭いときは今までどおり重ねて開く */
export const CUSTOMER_PANE_MIN_WIDTH = 960;

/** 顧客管理の上の切り替え（既定は一覧。知らない値も一覧。「回数券」は表示している店舗だけ） */
export type CustomersView = 'list' | 'analytics' | 'tickets' | 'visitqr';
export function resolveCustomersView(view: string | null | undefined, opts: { tickets?: boolean; visitQr?: boolean } = {}): CustomersView {
  if (view === 'analytics') return 'analytics';
  if (view === 'tickets' && opts.tickets) return 'tickets';
  if (view === 'visitqr' && opts.visitQr) return 'visitqr';
  return 'list';
}

/**
 * 一覧に「注意あり」の印を出すか（アレルギー・既往歴のどちらかに登録がある）。
 * 印だけを出し、中身は一覧に出さない（要配慮個人情報。中身は顧客詳細の赤い帯で見る）
 */
export function hasCustomerCaution(customer: { allergies?: string | null; medical_history?: string | null }): boolean {
  const filled = (v: unknown) => typeof v === 'string' && v.trim() !== '';
  return filled(customer.allergies) || filled(customer.medical_history);
}

/** セグメントのバッジの色（一覧と顧客詳細で共通） */
export function segmentBadgeClass(segment: CustomerSegment): string {
  switch (segment) {
    case 'vip':
      return 'bg-amber-100 text-amber-900';
    case 'new':
      return 'bg-emerald-100 text-emerald-800';
    case 'repeat':
      return 'bg-blue-100 text-blue-800';
    case 'dormant':
      return 'bg-slate-200 text-slate-600';
    default:
      return 'bg-muted text-muted-foreground';
  }
}

/** 一覧の右に出す「最終来店 11/12」（今年でなければ年も付ける。日付は文字列のまま扱う） */
export function lastVisitLabel(date: string | null | undefined, today: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(date ?? ''));
  if (!m) return '来店なし';
  const md = `${Number(m[2])}/${Number(m[3])}`;
  return `最終来店 ${m[1] === today.slice(0, 4) ? md : `${m[1]}/${md}`}`;
}
