import { describe, expect, it } from 'vitest';
import { JSDOM, VirtualConsole } from 'jsdom';
import { StaticReservationGenerator } from '../static-generator-reservation';
import { normalizeForm } from '../form-normalizer';
import type { Form } from '@/types/form';

type BasicInfo = Partial<Form['config']['basic_info']>;

function buildForm(bookingMode: 'calendar' | 'multiple_dates' | 'stay', basic: BasicInfo = {}): Form {
  return normalizeForm({
    id: 'form_test',
    store_id: 'st0001',
    form_type: 'line',
    config: {
      basic_info: { form_name: 'テスト予約', store_name: 'テスト店', liff_id: '', theme_color: '#3B82F6', ...basic },
      calendar_settings: { booking_mode: bookingMode },
    },
  });
}

type BookingFormLike = { completeScreenHtml: () => string; finishAfterSend: () => void };

async function load(form: Form) {
  const html = new StaticReservationGenerator().generateHTML(form.config, form.id, form.store_id, 'preview');
  const dom = new JSDOM(html, { runScripts: 'dangerously', pretendToBeVisual: true, virtualConsole: new VirtualConsole(), url: 'https://example.com/' });
  await new Promise((r) => setTimeout(r, 50));
  const win = dom.window as unknown as { bookingForm: BookingFormLike; alert: (m: string) => void; liff: unknown };
  const calls: string[] = [];
  win.alert = (m: string) => { calls.push('alert:' + m); };
  win.liff = { closeWindow: () => { calls.push('close'); } };
  return { bookingForm: win.bookingForm, calls };
}

describe('予約フォーム: 送信後の完了画面の文言', () => {
  it('カレンダー表示モードは今までどおり', async () => {
    const { bookingForm } = await load(buildForm('calendar'));
    const html = bookingForm.completeScreenHtml();
    expect(html).toContain('<div class="success">');
    expect(html).toContain('<h3>予約が完了しました！</h3>');
    expect(html).toContain('<p>ご予約ありがとうございます。</p>');
  });

  it('宿泊モードも今までどおり', async () => {
    const { bookingForm } = await load(buildForm('stay'));
    const html = bookingForm.completeScreenHtml();
    expect(html).toContain('予約が完了しました！');
    expect(html).toContain('ご予約ありがとうございます。');
  });

  it('第三希望日時選択は「確認後、ご連絡させていただきます。」', async () => {
    const { bookingForm } = await load(buildForm('multiple_dates'));
    const html = bookingForm.completeScreenHtml();
    expect(html).toContain('<div class="success">');
    expect(html).toContain('<h3>ご希望を受け付けました</h3>');
    expect(html).toContain('<p>確認後、ご連絡させていただきます。</p>');
    expect(html).not.toContain('予約が完了しました');
  });
});

describe('予約フォーム: 送信完了時に表示するメッセージの ON / OFF', () => {
  it('未設定（既存のフォーム）は今までどおり メッセージ → 閉じる', async () => {
    const { bookingForm, calls } = await load(buildForm('calendar'));
    bookingForm.finishAfterSend();
    expect(calls).toEqual(['alert:当日キャンセルは無いようにお願いいたします。', 'close']);
  });

  it('ON で文言を入れていれば、その文言を出す', async () => {
    const { bookingForm, calls } = await load(buildForm('calendar', { complete_message: ' お待ちしています ' }));
    bookingForm.finishAfterSend();
    expect(calls).toEqual(['alert:お待ちしています', 'close']);
  });

  it('OFF はメッセージを出さずに閉じる', async () => {
    const { bookingForm, calls } = await load(buildForm('calendar', { complete_message_enabled: false, complete_message: 'お待ちしています' }));
    bookingForm.finishAfterSend();
    expect(calls).toEqual(['close']);
  });

  it('OFF +「閉じない」は何もしない（完了画面のまま）', async () => {
    const { bookingForm, calls } = await load(buildForm('calendar', { complete_message_enabled: false, close_after_submit: false }));
    bookingForm.finishAfterSend();
    expect(calls).toEqual([]);
  });

  it('ON のときは「閉じない」を持っていても閉じる', async () => {
    const { bookingForm, calls } = await load(buildForm('calendar', { close_after_submit: false }));
    bookingForm.finishAfterSend();
    expect(calls).toEqual(['alert:当日キャンセルは無いようにお願いいたします。', 'close']);
  });
});

describe('normalizeForm: 送信完了メッセージの設定', () => {
  it('未設定のフォームはキーを持たない', () => {
    const bi = buildForm('calendar').config.basic_info;
    expect('complete_message_enabled' in bi).toBe(false);
    expect('close_after_submit' in bi).toBe(false);
  });

  it('false のときだけ保存する', () => {
    const bi = buildForm('calendar', { complete_message_enabled: false, close_after_submit: false }).config.basic_info;
    expect(bi.complete_message_enabled).toBe(false);
    expect(bi.close_after_submit).toBe(false);
    const on = buildForm('calendar', { complete_message_enabled: true, close_after_submit: true }).config.basic_info;
    expect('complete_message_enabled' in on).toBe(false);
    expect('close_after_submit' in on).toBe(false);
  });
});
