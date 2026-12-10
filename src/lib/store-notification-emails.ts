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
export const STORE_NOTIFICATION_EMAILS_MAX = 10;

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

/** 送りすぎ（メールの送信サービスの 1 秒あたりの上限）で断られたときに、待ってから送り直す回数と待ち時間 */
export const STORE_NOTIFICATION_RETRY_MAX = 2;
export const STORE_NOTIFICATION_RETRY_WAIT_MS = 1100;

/**
 * 送り先ごとに 1 通ずつ、順番に送る（1 件が失敗しても、ほかの送り先には送る。例外を投げない）。
 * 送り先が多いと、送信サービスの 1 秒あたりの上限（429）に当たることがあるので、そのときだけ少し待って送り直す。
 */
export async function sendToStoreRecipients(
  recipients: string[],
  send: (to: string) => Promise<{ ok: boolean; id?: string; error?: string }>,
  options: { waitMs?: number; onResult?: (to: string, result: { ok: boolean; id?: string; error?: string }) => void } = {},
): Promise<{ sent: number; failed: number }> {
  const waitMs = options.waitMs ?? STORE_NOTIFICATION_RETRY_WAIT_MS;
  let sent = 0;
  let failed = 0;
  for (const to of recipients) {
    let result: { ok: boolean; id?: string; error?: string } = { ok: false, error: 'not sent' };
    for (let attempt = 0; attempt <= STORE_NOTIFICATION_RETRY_MAX; attempt++) {
      try {
        result = await send(to);
      } catch (e) {
        result = { ok: false, error: e instanceof Error ? e.message : 'unexpected error' };
      }
      if (result.ok || !/\b429\b/.test(result.error || '')) break;
      if (attempt < STORE_NOTIFICATION_RETRY_MAX) await new Promise((r) => setTimeout(r, waitMs));
    }
    if (result.ok) sent++;
    else failed++;
    options.onResult?.(to, result);
  }
  return { sent, failed };
}
