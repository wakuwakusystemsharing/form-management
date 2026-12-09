import { describe, expect, it } from 'vitest';
import {
  MESSAGE_SETTING_KEYS,
  buildMessageSettingsBody,
  changeDesignMode,
  omitMessageSettings,
  pickMessageSettings,
  previewContentsFor,
  resetDesignFromSimple,
  simpleTemplateFor,
} from '@/lib/message-settings';
import { buildStarterDesign } from '@/lib/message-designs';

const store = {
  id: 'st0001',
  name: 'サンプル店',
  owner_name: 'a',
  owner_email: 'a@example.com',
  line_channel_access_token: 'tok',
  reminder_enabled: true,
  reminder_days_before: 2,
  reminder_time: '18:00',
  reminder_template: { body_text: '前日の文', header_color: '#112233' },
  reminder_before_time_minutes: 90,
  follow_template: { body_text: 'お礼の文' },
} as never;

describe('pickMessageSettings / omitMessageSettings', () => {
  it('リマインダー・フォローの項目だけを取り出す（店舗名・トークンは入れない）', () => {
    const s = pickMessageSettings(store);
    expect(s.reminder_days_before).toBe(2);
    expect(s.reminder_template).toEqual({ body_text: '前日の文', header_color: '#112233' });
    expect(s.message_designs).toEqual({});
    expect(Object.keys(s).sort()).toEqual([...MESSAGE_SETTING_KEYS].sort());
  });
  it('店舗情報の保存からは、リマインダー・フォローの項目を外す', () => {
    const rest = omitMessageSettings({ name: 'a', reminder_enabled: false, follow_time: '12:00', message_designs: {}, phone: '03' });
    expect(rest).toEqual({ name: 'a', phone: '03' });
  });
});

describe('changeDesignMode', () => {
  const base = pickMessageSettings(store);
  it('当日を かんたん にすると、予約リマインダーの文面を写して始める', () => {
    const next = changeDesignMode(base, 'same_day', 'simple');
    expect(next.message_designs.same_day).toEqual({ mode: 'simple', simple: { body_text: '前日の文', header_color: '#112233' } });
    // 元の値は書き換えない
    expect(base.message_designs).toEqual({});
  });
  it('自由に作る にすると、いまの文面と同じ見た目のデザインから始める', () => {
    const next = changeDesignMode(base, 'before_time', 'flex');
    const d = next.message_designs.before_time;
    expect(d?.mode).toBe('flex');
    expect(JSON.stringify(d?.flex)).toContain('前日の文');
    expect(JSON.stringify(d?.flex)).toContain('#112233');
    // 直前リマインダーの見出しは「何分前」の設定から
    expect(JSON.stringify(changeDesignMode({ ...base, reminder_template: null }, 'before_time', 'flex').message_designs.before_time?.flex)).toContain('【ご予約1時間30分前のお知らせ】');
  });
  it('予約リマインダーを自由に作っている店舗で、当日を自由に作る にすると、そのデザインを写す', () => {
    const flex = { ...buildStarterDesign('reminder', null, {}), alt_text: '目印' };
    const withFlex = { ...base, message_designs: { reminder: { mode: 'flex' as const, flex } } };
    const next = changeDesignMode(withFlex, 'same_day', 'flex');
    expect(next.message_designs.same_day?.flex?.alt_text).toBe('目印');
    expect(next.message_designs.same_day?.flex).not.toBe(flex);
  });
  it('作ったデザイン・個別の文面は、作り方を変えても消さない', () => {
    const a = changeDesignMode(base, 'follow', 'flex');
    const flex = a.message_designs.follow?.flex;
    const b = changeDesignMode(a, 'follow', 'simple');
    expect(b.message_designs.follow).toEqual({ mode: 'simple', flex });
    expect(changeDesignMode(b, 'follow', 'flex').message_designs.follow?.flex).toEqual(flex);
    const c = changeDesignMode(changeDesignMode(base, 'same_day', 'simple'), 'same_day', 'inherit');
    expect(c.message_designs.same_day?.mode).toBe('inherit');
    expect(c.message_designs.same_day?.simple).toBeTruthy();
  });
});

describe('resetDesignFromSimple', () => {
  it('作ったデザインを消して、かんたん の文面と同じ見た目に戻す', () => {
    const s = changeDesignMode(pickMessageSettings(store), 'reminder', 'flex');
    s.message_designs.reminder = { mode: 'flex', flex: { template: 'notice_card', data: {} as never, alt_text: '別のもの' } };
    const next = resetDesignFromSimple(s, 'reminder');
    expect(next.message_designs.reminder?.flex?.template).toBe('custom');
    expect(JSON.stringify(next.message_designs.reminder?.flex)).toContain('前日の文');
  });
});

describe('simpleTemplateFor', () => {
  it('予約リマインダー・フォローは列の文面、当日・直前は個別の文面（無ければ予約リマインダー）', () => {
    const s = pickMessageSettings(store);
    expect(simpleTemplateFor(s, 'reminder')).toEqual(s.reminder_template);
    expect(simpleTemplateFor(s, 'follow')).toEqual(s.follow_template);
    expect(simpleTemplateFor(s, 'same_day')).toEqual(s.reminder_template);
    expect(simpleTemplateFor({ ...s, message_designs: { same_day: { mode: 'simple', simple: { body_text: 'x' } } } }, 'same_day')).toEqual({ body_text: 'x' });
  });
});

describe('buildMessageSettingsBody', () => {
  it('設定を使っていない店舗では message_designs を送らない（列が未適用でも保存できる）', () => {
    const body = buildMessageSettingsBody(pickMessageSettings(store), { hadDesigns: false });
    expect('message_designs' in body).toBe(false);
    expect(body.reminder_time).toBe('18:00');
    expect(body.reminder_enabled).toBe(true);
  });
  it('既定と同じだけの設定（当日 = 同じ）は、使っていないのと同じ扱い', () => {
    const s = changeDesignMode(pickMessageSettings(store), 'same_day', 'inherit');
    expect('message_designs' in buildMessageSettingsBody(s, { hadDesigns: false })).toBe(false);
  });
  it('使っていれば送る。payload は送らない', () => {
    const s = changeDesignMode(pickMessageSettings(store), 'follow', 'flex');
    s.message_designs.follow = { ...s.message_designs.follow!, payload: { type: 'flex' } };
    const body = buildMessageSettingsBody(s, { hadDesigns: false });
    const d = body.message_designs as Record<string, Record<string, unknown>>;
    expect(d.follow.mode).toBe('flex');
    expect('payload' in d.follow).toBe(false);
  });
  it('前に設定があった店舗で全部やめたら null を送る', () => {
    expect(buildMessageSettingsBody(pickMessageSettings(store), { hadDesigns: true }).message_designs).toBeNull();
  });
});

describe('previewContentsFor', () => {
  it('自由に作ったデザインに、見本の予約を差し込んだ内容を返す', () => {
    const s = changeDesignMode(pickMessageSettings(store), 'reminder', 'flex');
    const c = JSON.stringify(previewContentsFor(s, 'reminder', 'サンプル店'));
    expect(c).toContain('山田 花子様');
    expect(c).toContain('サンプル店');
    expect(c).not.toContain('{予約日時}');
  });
  it('「同じ」の当日は、予約リマインダーのデザインを見せる。かんたん のときは null', () => {
    const s = changeDesignMode(pickMessageSettings(store), 'reminder', 'flex');
    expect(previewContentsFor(s, 'same_day', 'サンプル店')).toBeTruthy();
    expect(previewContentsFor(pickMessageSettings(store), 'same_day', 'サンプル店')).toBeNull();
  });
});
