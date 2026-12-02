import { describe, it, expect } from 'vitest';
import { shouldSendReservationEmails, resolveNotifyStoreEmailOnLine } from '../reservation-email-policy';
import { normalizeForm } from '../form-normalizer';
import { buildSyncedConfig, FORM_SYNC_SECTION_IDS } from '../form-sync';

describe('shouldSendReservationEmails', () => {
  it('Web 予約フォームは今までどおり常に送る（設定・手動予約に依らない）', () => {
    expect(shouldSendReservationEmails({ form_type: 'web' }, { manualEntry: false })).toBe(true);
    expect(shouldSendReservationEmails({ form_type: 'web', calendar_settings: { notify_store_email_on_line: false } }, { manualEntry: true })).toBe(true);
  });

  it('LINE 予約フォームは、設定が OFF・未設定なら送らない（今までどおり）', () => {
    expect(shouldSendReservationEmails({ form_type: 'line' }, { manualEntry: false })).toBe(false);
    expect(shouldSendReservationEmails({ form_type: 'line', calendar_settings: {} }, { manualEntry: false })).toBe(false);
    expect(shouldSendReservationEmails({ form_type: 'line', calendar_settings: { notify_store_email_on_line: false } }, { manualEntry: false })).toBe(false);
    // form_type が無い旧データは LINE 扱い
    expect(shouldSendReservationEmails({ calendar_settings: {} }, { manualEntry: false })).toBe(false);
  });

  it('LINE 予約フォームで設定が ON なら送る', () => {
    expect(shouldSendReservationEmails({ form_type: 'line', calendar_settings: { notify_store_email_on_line: true } }, { manualEntry: false })).toBe(true);
    expect(shouldSendReservationEmails({ calendar_settings: { notify_store_email_on_line: true } }, { manualEntry: false })).toBe(true);
  });

  it('設定が ON でも、店舗側手動予約フォームからの登録では送らない', () => {
    expect(shouldSendReservationEmails({ form_type: 'line', calendar_settings: { notify_store_email_on_line: true } }, { manualEntry: true })).toBe(false);
  });

  it('true 以外の値は OFF として扱う', () => {
    expect(resolveNotifyStoreEmailOnLine({ calendar_settings: { notify_store_email_on_line: 'true' } })).toBe(false);
    expect(resolveNotifyStoreEmailOnLine(null)).toBe(false);
    expect(resolveNotifyStoreEmailOnLine(undefined)).toBe(false);
  });
});

describe('normalizeForm: notify_store_email_on_line', () => {
  const base = (cs: Record<string, unknown>) => ({
    id: 'f1',
    store_id: 's1',
    config: { basic_info: { form_name: 'テスト' }, calendar_settings: cs },
  });

  it('未設定は false、true はそのまま残る', () => {
    expect(normalizeForm(base({}) as never).config.calendar_settings.notify_store_email_on_line).toBe(false);
    expect(normalizeForm(base({ notify_store_email_on_line: true }) as never).config.calendar_settings.notify_store_email_on_line).toBe(true);
  });
});

describe('「更新して他のフォームにも反映」', () => {
  it('notify_store_email_on_line は通知先メールと同じく反映先のまま', () => {
    const source = normalizeForm({ id: 'a', store_id: 's1', config: { basic_info: { form_name: 'A' }, calendar_settings: { notify_store_email_on_line: true, notification_email: 'a@example.com' } } } as never).config;
    const target = normalizeForm({ id: 'b', store_id: 's1', config: { basic_info: { form_name: 'B' }, calendar_settings: { notify_store_email_on_line: false, notification_email: 'b@example.com' } } } as never).config;
    const out = buildSyncedConfig(source, target, FORM_SYNC_SECTION_IDS);
    expect(out.calendar_settings.notify_store_email_on_line).toBe(false);
    expect(out.calendar_settings.notification_email).toBe('b@example.com');
  });
});
