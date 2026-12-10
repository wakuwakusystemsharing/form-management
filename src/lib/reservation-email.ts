/**
 * 予約完了時のメール送信オーケストレーション
 *
 * /api/reservations から非ブロッキングで呼び出される。
 * - お客様向け: customer_email が存在すれば送信
 * - 店舗向け:  form.config.calendar_settings の店舗側通知メール（1 つ目 + 追加のアドレスすべて）。
 *             どれも空なら store.owner_email（resolveStoreNotificationEmails）
 */

import type { Store } from '@/types/store';
import type { Form } from '@/types/form';
import { sendEmail } from './email-sender';
import { resolveStoreNotificationEmails } from './store-notification-emails';
import { buildCustomerConfirmationEmail, buildStoreNotificationEmail, type EmailReservationLike } from './email-templates';

type ReservationLike = EmailReservationLike;

export async function sendReservationEmails({
  reservation,
  store,
  form,
}: {
  reservation: ReservationLike;
  store: Pick<Store, 'name' | 'address' | 'phone' | 'postal_code' | 'owner_email'>;
  form: { config?: Partial<Form['config']> | null };
}): Promise<void> {
  // お客様向けメール
  const customerEmail = (reservation.customer_email || '').trim();
  const storeRecipients = resolveStoreNotificationEmails(form.config?.calendar_settings, store.owner_email);
  const storeRecipientPreview = storeRecipients.join(', ');
  console.log(
    `[reservation-email] start reservation=${reservation.id} customer="${customerEmail || '-'}" store="${storeRecipientPreview || '-'}" replyTo="${(store.owner_email || '').trim() || '-'}"`
  );
  if (customerEmail) {
    try {
      const built = buildCustomerConfirmationEmail({ store, reservation, form });
      const result = await sendEmail({
        to: customerEmail,
        subject: built.subject,
        body: built.body,
        fromName: built.fromName,
        replyTo: built.replyTo,
      });
      if (!result.ok) {
        console.warn(`[reservation-email] customer mail skipped/failed: ${result.error}`);
      } else {
        console.log(`[reservation-email] customer mail sent id=${result.id || '-'}`);
      }
    } catch (err) {
      console.error('[reservation-email] customer mail error:', err);
    }
  } else {
    console.log('[reservation-email] customer mail skipped (customer_email empty)');
  }

  // 店舗向けメール
  // 送り先ごとに 1 通ずつ送る（1 件が失敗しても、ほかの送り先には送る。送り先どうしのアドレスは見えない）
  if (storeRecipients.length > 0) {
    let built: ReturnType<typeof buildStoreNotificationEmail> | null = null;
    try {
      built = buildStoreNotificationEmail({ store, reservation, form });
    } catch (err) {
      console.error('[reservation-email] store mail error:', err);
    }
    for (const storeRecipient of built ? storeRecipients : []) {
      try {
        const result = await sendEmail({
          to: storeRecipient,
          subject: built!.subject,
          body: built!.body,
          fromName: built!.fromName,
          replyTo: built!.replyTo,
        });
        if (!result.ok) {
          console.warn(`[reservation-email] store mail skipped/failed: ${result.error}`);
        } else {
          console.log(`[reservation-email] store mail sent id=${result.id || '-'}`);
        }
      } catch (err) {
        console.error('[reservation-email] store mail error:', err);
      }
    }
  } else {
    console.warn('[reservation-email] no store recipient (notification_email/owner_email both empty)');
  }
}
