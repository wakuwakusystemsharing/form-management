import { describe, expect, it } from 'vitest';
import {
  STORE_NOTIFICATION_EMAILS_MAX,
  isNotificationEmailFormat,
  normalizeExtraNotificationEmails,
  resolveStoreNotificationEmails,
  sendToStoreRecipients,
} from '@/lib/store-notification-emails';
import { normalizeForm } from '@/lib/form-normalizer';
import { buildSyncedConfig, FORM_SYNC_SECTION_IDS } from '@/lib/form-sync';

describe('店舗側通知メールの送り先', () => {
  it('1 つ目 + 追加のアドレスすべてに送る（空白・重複は除く）', () => {
    expect(resolveStoreNotificationEmails({ notification_email: ' a@example.com ', notification_emails: ['b@example.com', '', ' A@Example.com ', 'c@example.com'] }, 'owner@example.com'))
      .toEqual(['a@example.com', 'b@example.com', 'c@example.com']);
  });

  it('1 つ目が空でも、追加のアドレスがあればそこに送る', () => {
    expect(resolveStoreNotificationEmails({ notification_email: '', notification_emails: ['b@example.com'] }, 'owner@example.com')).toEqual(['b@example.com']);
  });

  it('どれも空なら店舗オーナーのメールアドレス（今までどおり）。それも無ければ空', () => {
    expect(resolveStoreNotificationEmails({ notification_email: '' }, ' owner@example.com ')).toEqual(['owner@example.com']);
    expect(resolveStoreNotificationEmails({ notification_emails: ['  '] }, 'owner@example.com')).toEqual(['owner@example.com']);
    expect(resolveStoreNotificationEmails(undefined, '')).toEqual([]);
    expect(resolveStoreNotificationEmails(null, null)).toEqual([]);
  });

  it('追加のアドレスが無いフォームは、今までと同じ 1 件', () => {
    expect(resolveStoreNotificationEmails({ notification_email: 'a@example.com' }, 'owner@example.com')).toEqual(['a@example.com']);
  });

  it('合わせて上限まで', () => {
    const extras = Array.from({ length: 20 }, (_, i) => `x${i}@example.com`);
    const out = resolveStoreNotificationEmails({ notification_email: 'a@example.com', notification_emails: extras }, '');
    expect(out).toHaveLength(STORE_NOTIFICATION_EMAILS_MAX);
    expect(out[0]).toBe('a@example.com');
  });

  it('追加のアドレスの正規化: 文字列だけ・上限まで（入力途中の空欄は残す）', () => {
    expect(normalizeExtraNotificationEmails(['a@example.com', 1, null, ''])).toEqual(['a@example.com', '']);
    expect(normalizeExtraNotificationEmails('a@example.com')).toEqual([]);
    expect(normalizeExtraNotificationEmails(Array.from({ length: 20 }, () => 'a@example.com'))).toHaveLength(STORE_NOTIFICATION_EMAILS_MAX - 1);
    expect(STORE_NOTIFICATION_EMAILS_MAX).toBe(10);
  });

  it('送りすぎで断られた（429）ときだけ、待ってから送り直す', async () => {
    const calls: string[] = [];
    const replies: Record<string, Array<{ ok: boolean; error?: string }>> = {
      'a@example.com': [{ ok: false, error: 'Resend 429' }, { ok: true }],
      'b@example.com': [{ ok: false, error: 'Resend 422' }],
      'c@example.com': [{ ok: false, error: 'Resend 429' }, { ok: false, error: 'Resend 429' }, { ok: false, error: 'Resend 429' }],
      'd@example.com': [{ ok: true }],
    };
    const out = await sendToStoreRecipients(Object.keys(replies), async (to) => {
      calls.push(to);
      return replies[to].shift() ?? { ok: false, error: 'none' };
    }, { waitMs: 0 });
    expect(calls).toEqual(['a@example.com', 'a@example.com', 'b@example.com', 'c@example.com', 'c@example.com', 'c@example.com', 'd@example.com']);
    expect(out).toEqual({ sent: 2, failed: 2 });
  });

  it('送信が例外になっても、ほかの送り先には送る', async () => {
    const out = await sendToStoreRecipients(['a@example.com', 'b@example.com'], async (to) => {
      if (to === 'a@example.com') throw new Error('boom');
      return { ok: true };
    }, { waitMs: 0 });
    expect(out).toEqual({ sent: 1, failed: 1 });
  });

  it('メールアドレスの形', () => {
    expect(isNotificationEmailFormat('a@example.com')).toBe(true);
    expect(isNotificationEmailFormat('a@example')).toBe(false);
    expect(isNotificationEmailFormat('a b@example.com')).toBe(false);
    expect(isNotificationEmailFormat('')).toBe(false);
  });
});

const baseForm = (calendar: Record<string, unknown>) => normalizeForm({
  id: 'f1', store_id: 'st1', status: 'active',
  config: {
    form_type: 'line',
    basic_info: { form_name: '予約', store_name: '店', liff_id: '', theme_color: '#111111' },
    menu_structure: { structure_type: 'category_based', categories: [], display_options: { show_price: true, show_duration: true, show_description: true, show_treatment_info: false } },
    custom_fields: [],
    calendar_settings: { booking_mode: 'calendar', business_hours: {}, ...calendar },
  },
} as never);

describe('店舗側通知メール: フォームの設定', () => {
  it('追加のアドレスが無いフォームはキーを持たない', () => {
    const f = baseForm({ notification_email: 'a@example.com' });
    expect('notification_emails' in f.config.calendar_settings).toBe(false);
  });

  it('追加のアドレスは残る', () => {
    const f = baseForm({ notification_email: 'a@example.com', notification_emails: ['b@example.com', 3] });
    expect(f.config.calendar_settings.notification_emails).toEqual(['b@example.com']);
  });

  it('「更新して他のフォームにも反映」では反映先のまま', () => {
    const src = baseForm({ notification_email: 'a@example.com', notification_emails: ['b@example.com'] });
    const dst = baseForm({ notification_email: 'z@example.com', notification_emails: ['y@example.com'] });
    const dstNone = baseForm({ notification_email: 'z@example.com' });
    expect(buildSyncedConfig(src.config, dst.config, FORM_SYNC_SECTION_IDS).calendar_settings.notification_emails).toEqual(['y@example.com']);
    expect(buildSyncedConfig(src.config, dstNone.config, FORM_SYNC_SECTION_IDS).calendar_settings.notification_emails ?? []).toEqual([]);
  });
});
