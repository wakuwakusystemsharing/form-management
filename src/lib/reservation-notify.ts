/**
 * 予約が入った・キャンセルされた・変更されたときの、スタッフへのお知らせ（純粋ロジック）
 *
 * - 設定は「今日の予約まとめ・月次レポート」と同じ場所（store_digest_settings.settings の reservation）に持つ = DB の変更なし。
 *   送り先（メール / LINE のスタッフ）も、まとめ・レポートと共通
 * - 知らせるのは、お客様の操作だけ（予約フォームからの予約・LINE からのキャンセル / 予約の変更）。
 *   店舗が管理画面で入れた予約・変更・キャンセルは知らせない（自分たちの操作のため）
 * - お知らせには お名前・日時・メニュー・担当 を載せる。アレルギーなどの注意・メッセージの本文・電話番号は載せない
 */

export type ReservationNotifyKind = 'created' | 'cancelled' | 'changed';

export interface ReservationNotifySettings {
  enabled: boolean;
  /** 新しい予約が入ったとき */
  created: boolean;
  /** お客様が LINE でキャンセルしたとき */
  cancelled: boolean;
  /** お客様が LINE で日時・メニューを変えたとき */
  changed: boolean;
  /** 夜間は LINE で知らせない（日本時間の「時」。日付またぎ可。メールは時間帯に関係なく送る） */
  quiet: { enabled: boolean; start: number; end: number };
}

export const RESERVATION_NOTIFY_DEFAULTS: ReservationNotifySettings = { enabled: false, created: true, cancelled: true, changed: true, quiet: { enabled: false, start: 22, end: 8 } };

export const RESERVATION_NOTIFY_KINDS: Array<{ id: ReservationNotifyKind; label: string; hint: string }> = [
  { id: 'created', label: '新しい予約が入ったとき', hint: 'お客様が予約フォームから予約したとき' },
  { id: 'cancelled', label: 'キャンセルされたとき', hint: 'お客様が公式 LINE でキャンセルしたとき' },
  { id: 'changed', label: '予約が変更されたとき', hint: 'お客様が公式 LINE で日時・メニューを変えたとき' },
];

export function normalizeReservationNotifySettings(raw: unknown): ReservationNotifySettings {
  const r = raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
  // 項目ごとの ON / OFF は、未設定なら ON（全体の ON / OFF は、未設定なら OFF）
  const flag = (v: unknown) => v !== false;
  const q = r.quiet && typeof r.quiet === 'object' ? (r.quiet as Record<string, unknown>) : {};
  const hour = (v: unknown, fallback: number) => (typeof v === 'number' && Number.isInteger(v) && v >= 0 && v <= 23 ? v : fallback);
  return {
    enabled: r.enabled === true,
    created: flag(r.created),
    cancelled: flag(r.cancelled),
    changed: flag(r.changed),
    quiet: { enabled: q.enabled === true, start: hour(q.start, 22), end: hour(q.end, 8) },
  };
}

/** いまが「LINE で知らせない時間帯」か（日本時間）。OFF、または始まりと終わりが同じなら false */
export function isReservationNotifyQuietTime(settings: ReservationNotifySettings | null | undefined, now: Date): boolean {
  const quiet = settings?.quiet;
  if (!quiet || quiet.enabled !== true || quiet.start === quiet.end) return false;
  const hour = new Date(now.getTime() + 9 * 3600000).getUTCHours();
  return quiet.start < quiet.end ? hour >= quiet.start && hour < quiet.end : hour >= quiet.start || hour < quiet.end;
}

/** その出来事を知らせる設定か */
export function shouldNotifyReservation(settings: ReservationNotifySettings | null | undefined, kind: ReservationNotifyKind): boolean {
  return !!settings && settings.enabled && settings[kind] === true;
}

/** お知らせに使う予約の内容（予約の行から、要る項目だけ） */
export interface ReservationNotifyInfo {
  customer_name?: string | null;
  reservation_date?: string | null;
  reservation_time?: string | null;
  checkout_date?: string | null;
  menu_name?: string | null;
  submenu_name?: string | null;
  staff_name?: string | null;
  selected_menus?: unknown;
}

const WEEKDAYS = ['日', '月', '火', '水', '木', '金', '土'];

/** "12/10（木）14:00"（日付は文字列のまま数字で扱う） */
export function formatNotifyDateTime(date: unknown, time: unknown): string {
  const m = typeof date === 'string' ? /^(\d{4})-(\d{2})-(\d{2})/.exec(date) : null;
  if (!m) return '日時未定';
  const weekday = WEEKDAYS[new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]))).getUTCDay()];
  const t = typeof time === 'string' ? /^(\d{1,2}):(\d{2})/.exec(time) : null;
  return `${Number(m[2])}/${Number(m[3])}（${weekday}）${t ? `${t[1].padStart(2, '0')}:${t[2]}` : ''}`;
}

/** メニューの名前（2 つ以上選んだ予約は「、」でつなぐ） */
export function notifyMenuText(info: ReservationNotifyInfo): string {
  const list = Array.isArray(info.selected_menus) ? info.selected_menus : [];
  const names = list
    .map((m) => {
      const r = m && typeof m === 'object' ? (m as Record<string, unknown>) : {};
      const name = typeof r.menu_name === 'string' && r.menu_name ? r.menu_name : typeof r.name === 'string' ? r.name : '';
      const sub = typeof r.submenu_name === 'string' ? r.submenu_name : '';
      return name ? (sub ? `${name} > ${sub}` : name) : '';
    })
    .filter(Boolean);
  if (names.length > 0) return names.join('、');
  const base = info.menu_name && info.menu_name !== '未選択' ? info.menu_name : '';
  return base ? (info.submenu_name ? `${base} > ${info.submenu_name}` : base) : '';
}

const HEADS: Record<ReservationNotifyKind, string> = { created: '新しい予約が入りました', cancelled: '予約がキャンセルされました', changed: '予約が変更されました' };

function whenText(info: ReservationNotifyInfo): string {
  const start = formatNotifyDateTime(info.reservation_date, info.reservation_time);
  return info.checkout_date ? `${start} 〜 ${formatNotifyDateTime(info.checkout_date, null)}` : start;
}

export interface ReservationNotifyContent {
  kind: ReservationNotifyKind;
  storeName: string;
  reservation: ReservationNotifyInfo;
  /** 変更の前の内容（changed のとき） */
  before?: ReservationNotifyInfo | null;
  /** 管理画面のカレンダーの URL */
  url: string;
}

function detailLines(c: ReservationNotifyContent): string[] {
  const r = c.reservation;
  const lines = [`お名前: ${(r.customer_name || '').trim() || '（お名前なし）'} 様`];
  if (c.kind === 'changed' && c.before) {
    const from = whenText(c.before);
    const to = whenText(r);
    lines.push(from === to ? `日時: ${to}` : `日時: ${from} → ${to}`);
    const menuFrom = notifyMenuText(c.before);
    const menuTo = notifyMenuText(r);
    if (menuTo) lines.push(menuFrom && menuFrom !== menuTo ? `メニュー: ${menuFrom} → ${menuTo}` : `メニュー: ${menuTo}`);
  } else {
    lines.push(`日時: ${whenText(r)}`);
    const menu = notifyMenuText(r);
    if (menu) lines.push(`メニュー: ${menu}`);
  }
  if (r.staff_name) lines.push(`担当: ${r.staff_name}`);
  return lines;
}

/** LINE に送る文（1 通のテキスト） */
export function buildReservationNotifyLineText(c: ReservationNotifyContent): string {
  return [`【${HEADS[c.kind]}】`, ...detailLines(c), '', c.url].join('\n');
}

export function buildReservationNotifyEmail(c: ReservationNotifyContent): { subject: string; body: string } {
  const name = (c.reservation.customer_name || '').trim();
  return {
    subject: `【${HEADS[c.kind]}】${name ? `${name} 様｜` : ''}${whenText(c.reservation)}`,
    body: [`${c.storeName} の${HEADS[c.kind].replace('ました', 'ましたので、お知らせします')}。`, '', ...detailLines(c), '', 'くわしい内容は、管理画面で確認できます。', c.url].join('\n'),
  };
}

/** 管理画面のカレンダーの URL */
export function buildCalendarAdminUrl(origin: string, storeId: string): string {
  return `${origin.replace(/\/+$/, '')}/${storeId}/admin?tab=calendar`;
}
