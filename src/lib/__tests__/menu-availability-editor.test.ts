/**
 * メニュー / オプションの編集欄（対応時間設定・表示する期間・予約できる日の期間）が描けること
 */
import { describe, expect, it } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import MenuAvailabilityEditor from '@/components/FormEditor/Reservation/MenuAvailabilityEditor';
import { toMenuAvailabilityValue } from '../menu-availability';

const draw = (value: ReturnType<typeof toMenuAvailabilityValue>, kind: 'menu' | 'option' = 'menu', error?: string) =>
  renderToStaticMarkup(createElement(MenuAvailabilityEditor, { value, onChange: () => {}, kind, error, theme: 'light' }));

describe('MenuAvailabilityEditor', () => {
  it('OFF のときは 3 つの見出しとスイッチだけを出す', () => {
    const html = draw(toMenuAvailabilityValue(null));
    expect(html).toContain('このメニューの対応時間設定');
    expect(html).toContain('このメニューを予約フォームに表示する期間');
    expect(html).toContain('このメニューを予約できる日の期間');
    expect(html).not.toContain('曜日ごとに設定する');
    expect(html).not.toContain('type="datetime-local"');
    expect(html).not.toContain('type="date"');
  });

  it('オプションでは見出しの言葉が変わる', () => {
    expect(draw(toMenuAvailabilityValue(null), 'option')).toContain('このオプションの対応時間設定');
  });

  it('曜日ごと: 月〜日と祝日の行、対応する曜日の時間帯、時間帯を追加のボタンを出す', () => {
    const html = draw(toMenuAvailabilityValue({
      time_window_enabled: true,
      time_window_mode: 'weekday',
      time_window_days: {
        monday: { enabled: false, ranges: [] },
        saturday: { enabled: true, ranges: [{ start: '08:00', end: '12:00' }, { start: '17:00', end: '21:00' }] },
        holiday: { enabled: true, ranges: [{ start: '10:00', end: '16:00' }] },
      },
    }));
    for (const day of ['月曜日', '火曜日', '水曜日', '木曜日', '金曜日', '土曜日', '日曜日', '祝日']) expect(html).toContain(day);
    expect(html).toContain('対応しない（この曜日は✕）');
    expect(html).toContain('value="08:00"');
    expect(html).toContain('value="17:00"');
    expect(html).toContain('value="10:00"');
    expect(html).toContain('＋ 時間帯を追加');
    expect((html.match(/data-slot="menu-time-window-day"/g) || []).length).toBe(8);
  });

  it('「この予約フォームの営業時間設定を反映」ボタンは、予約フォームの設定を渡したときだけ出す（対応時間設定が OFF でも出す）', () => {
    expect(draw(toMenuAvailabilityValue(null))).not.toContain('この予約フォームの営業時間設定を反映');
    const html = renderToStaticMarkup(createElement(MenuAvailabilityEditor, {
      value: toMenuAvailabilityValue(null), onChange: () => {}, kind: 'option', theme: 'light',
      calendarSettings: { business_hours: { monday: { open: '10:00', close: '19:00', closed: false } } },
    }));
    expect(html).toContain('data-slot="menu-time-window-copy-button"');
    expect(html).toContain('この予約フォームの営業時間設定を反映');
    expect(html).toContain('このオプションの対応時間に入れます');
  });

  it('期間を ON にすると入力欄を出し、保存できない理由を出す', () => {
    const html = draw({ ...toMenuAvailabilityValue(null), displayEnabled: true, displayFrom: '2026-12-20T09:00', bookingEnabled: true, bookingFrom: '2026-12-20' }, 'menu', '理由です');
    expect(html).toContain('value="2026-12-20T09:00"');
    expect(html).toContain('value="2026-12-20"');
    expect(html).toContain('理由です');
  });
});
