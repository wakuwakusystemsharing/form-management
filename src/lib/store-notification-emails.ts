/**
 * 店舗側通知メールの送り先（予約フォームごと）。
 *
 * - 1 つ目は今までどおり `calendar_settings.notification_email`
 * - 2 つ目からは `calendar_settings.notification_emails`（追加のアドレス）
 * - どれも空なら、店舗オーナーのメールアドレス（今までどおり）
 *
 * 予約の通知・キャンセルの通知・予約変更の通知が、同じ送り先を使う。
 */

/** 送り先は、1 つ目と追加を合わせてこの数まで */
export const STORE_NOTIFICATION_EMAILS_MAX = 5;

/** メールアドレスの形か（email-sender と同じ見方） */
export function isNotificationEmailFormat(value: unknown): boolean {
  if (typeof value !== 'string') return false;
  return /^[^\s@<>",;]+@[^\s@<>",;]+\.[^\s@<>",;]+$/.test(value.trim());
}

/** 追加のアドレスを保存する形にする（文字列だけ・上限まで。入力途中の空欄は残す） */
export function normalizeExtraNotificationEmails(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.filter((v): v is string => typeof v === 'string').slice(0, STORE_NOTIFICATION_EMAILS_MAX - 1);
}

/** 実際に送る先（空白・重複を除く。設定が無ければ店舗オーナーのメールアドレス） */
export function resolveStoreNotificationEmails(
  calendarSettings: { notification_email?: unknown; notification_emails?: unknown } | null | undefined,
  ownerEmail: string | null | undefined,
): string[] {
  const raw: unknown[] = [calendarSettings?.notification_email, ...(Array.isArray(calendarSettings?.notification_emails) ? (calendarSettings?.notification_emails as unknown[]) : [])];
  const out: string[] = [];
  const seen = new Set<string>();
  for (const v of raw) {
    if (typeof v !== 'string') continue;
    const email = v.trim();
    if (!email || seen.has(email.toLowerCase())) continue;
    seen.add(email.toLowerCase());
    out.push(email);
    if (out.length >= STORE_NOTIFICATION_EMAILS_MAX) break;
  }
  if (out.length > 0) return out;
  const owner = (ownerEmail || '').trim();
  return owner ? [owner] : [];
}
