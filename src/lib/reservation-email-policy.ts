/**
 * 予約が入ったときに、予約のメール（店舗あての通知 + お客様あての確認）を送るかどうか。
 *
 * - Web 予約フォーム: 常に送る（今までどおり）
 * - LINE 予約フォーム: 「LINE予約フォームでも店舗通知メールを送る」
 *   （calendar_settings.notify_store_email_on_line）が ON のときだけ送る。
 *   スタッフが店舗側手動予約フォームから登録した予約では送らない
 *
 * 送り先は reservation-email.ts（店舗 = notification_email > owner_email、
 * お客様 = 予約のメールアドレスがあるときだけ）。
 */

type ConfigLike = {
  form_type?: unknown;
  calendar_settings?: { notify_store_email_on_line?: unknown } | null;
} | null | undefined;

/** 「LINE予約フォームでも店舗通知メールを送る」が ON か（未設定・true 以外は OFF） */
export function resolveNotifyStoreEmailOnLine(config: ConfigLike): boolean {
  return config?.calendar_settings?.notify_store_email_on_line === true;
}

export function shouldSendReservationEmails(
  config: ConfigLike,
  opts: { manualEntry: boolean }
): boolean {
  if (!config) return false;
  if (config.form_type === 'web') return true;
  if (opts.manualEntry) return false;
  return resolveNotifyStoreEmailOnLine(config);
}
