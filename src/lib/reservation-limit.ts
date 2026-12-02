/**
 * 「同一ユーザーの同時予約数の上限」で、同じ人かどうかを見るときの電話番号。
 *
 * 電話番号の欄が非表示・任意で空のとき、予約には「未記入」という文字が入る。
 * これをそのまま照合に使うと、電話番号を入れていないお客様全員の予約が 1 人分として数えられ、
 * 上限に達していない人まで「既に予約があります」で止まる。
 * 「未記入」・空は「電話番号では照合しない」（null）として扱う（顧客の照合 customer-utils と同じ考え方）
 */
export const PHONE_PLACEHOLDER = '未記入';

export function phoneForReservationLimit(phone: string | null | undefined): string | null {
  if (typeof phone !== 'string') return null;
  const trimmed = phone.trim();
  if (!trimmed || trimmed === PHONE_PLACEHOLDER) return null;
  return trimmed;
}
