import { describe, expect, it } from 'vitest';
import { buildStoreAdminNav, normalizeAdminVisibleOptions, resolveAdminVisibleOptions, resolveVisibleTabs } from '@/lib/store-admin-tabs';

describe('resolveVisibleTabs', () => {
  it('null / 不正値はすべて表示', () => {
    expect(resolveVisibleTabs(null)).toEqual(['dashboard', 'reservations', 'customers', 'surveys', 'lotteries', 'walls', 'broadcasts', 'settings']);
    expect(resolveVisibleTabs('x')).toHaveLength(8);
    expect(resolveVisibleTabs(['nope'])).toHaveLength(8);
  });
  it('有効な ID だけを定義順で返す', () => {
    expect(resolveVisibleTabs(['settings', 'customers', 'zzz'])).toEqual(['customers', 'settings']);
  });
});

describe('normalizeAdminVisibleOptions', () => {
  it('不正なキー・値を捨てる', () => {
    expect(normalizeAdminVisibleOptions({ reservation_forms: false, foo: true, survey_forms: 'yes' })).toEqual({ reservation_forms: false });
    expect(normalizeAdminVisibleOptions(null)).toEqual({});
    expect(normalizeAdminVisibleOptions([true])).toEqual({});
  });
});

describe('resolveAdminVisibleOptions', () => {
  it('未設定なら親タブに連動する', () => {
    const r = resolveAdminVisibleOptions(['dashboard', 'customers', 'settings'], null);
    expect(r).toEqual({
      reservation_forms: false,
      survey_forms: false,
      survey_analytics: false,             // アンケート管理 OFF に連動
      lottery_forms: false,
      customer_reservation_history: false, // 予約管理 OFF に連動
      customer_lottery_history: false,     // 抽選管理 OFF に連動
      customer_survey_history: false,      // アンケート管理 OFF に連動
      customer_tickets: false,             // 未設定は非表示
      visit_qr: false,                     // 未設定は非表示
      store_digest: true,                  // 設定 ON に連動
      calendar: false,                     // 予約管理 OFF に連動
      calendar_events: false,              // 予約管理 OFF に連動
      calendar_event_titles: false,        // 未設定は非表示
      calendar_extra: false,               // 未設定は非表示
      rich_menu: false,                    // 未設定は非表示
      line_messages: false,                // 未設定は非表示
      chat: false,                         // 未設定は非表示
      feature_guide: false,                // 未設定は非表示
    });
    // 何も設定していない店舗: リッチメニュー・トーク以外はすべて表示
    const all = resolveAdminVisibleOptions(null, null);
    expect(all.rich_menu).toBe(false);
    expect(all.chat).toBe(false);
    expect(all.feature_guide).toBe(false);
    expect(all.calendar_event_titles).toBe(false);
    expect(all.calendar_extra).toBe(false);
    expect(resolveAdminVisibleOptions(null, { calendar_extra: true }).calendar_extra).toBe(true);
    expect(resolveAdminVisibleOptions(null, null, true).calendar_extra).toBe(true);
    expect(all.calendar_events).toBe(true);
    expect(all.customer_tickets).toBe(false);
    expect(resolveAdminVisibleOptions(null, { customer_tickets: true }).customer_tickets).toBe(true);
    expect(Object.entries(all).filter(([k]) => k !== 'rich_menu' && k !== 'line_messages' && k !== 'chat' && k !== 'feature_guide' && k !== 'calendar_event_titles' && k !== 'calendar_extra' && k !== 'customer_tickets' && k !== 'visit_qr').every(([, v]) => v)).toBe(true);
    // 機能ガイド: チェックを入れた店舗だけ。「設定」を隠していても出せる。運営が開いたときは常に表示
    expect(resolveAdminVisibleOptions(['dashboard', 'settings'], null).feature_guide).toBe(false);
    expect(resolveAdminVisibleOptions(['dashboard'], { feature_guide: true }).feature_guide).toBe(true);
    expect(resolveAdminVisibleOptions(null, null, true).feature_guide).toBe(true);
    expect(buildStoreAdminNav(['dashboard', 'settings'], { calendar: false, guide: true })).toEqual(['dashboard', 'guide', 'settings']);
    expect(buildStoreAdminNav(['dashboard', 'settings'], { calendar: false })).not.toContain('guide');
  });
  it('今日の予約まとめ・月次レポートは「設定」に連動し、個別に隠せる', () => {
    expect(resolveAdminVisibleOptions(['dashboard', 'settings'], null).store_digest).toBe(true);
    expect(resolveAdminVisibleOptions(['dashboard'], null).store_digest).toBe(false);
    expect(resolveAdminVisibleOptions(['dashboard', 'settings'], { store_digest: false }).store_digest).toBe(false);
    // 運営が開いたときは常に表示
    expect(resolveAdminVisibleOptions(['dashboard', 'settings'], { store_digest: false }, true).store_digest).toBe(true);
    expect(normalizeAdminVisibleOptions({ store_digest: false })).toEqual({ store_digest: false });
  });
  it('カレンダーは「予約管理」に連動し、個別に表示・非表示にできる', () => {
    // 何も設定していない店舗（すべて表示）では出る
    expect(resolveAdminVisibleOptions(null, null).calendar).toBe(true);
    // 予約管理を非表示にしている店舗では出ない（予約を見せない設定の店舗で、予約が見えてしまわないように）
    expect(resolveAdminVisibleOptions(['dashboard', 'customers'], null).calendar).toBe(false);
    // 予約管理は非表示のまま、カレンダーだけ表示
    expect(resolveAdminVisibleOptions(['dashboard', 'customers'], { calendar: true }).calendar).toBe(true);
    // 予約管理は表示のまま、カレンダーだけ非表示
    expect(resolveAdminVisibleOptions(['dashboard', 'reservations'], { calendar: false }).calendar).toBe(false);
  });
  it('メニューの並び: カレンダーは予約管理のすぐ後ろ', () => {
    expect(buildStoreAdminNav(resolveVisibleTabs(null), { calendar: true })).toEqual(['dashboard', 'reservations', 'calendar', 'customers', 'surveys', 'lotteries', 'walls', 'broadcasts', 'settings']);
    expect(buildStoreAdminNav(resolveVisibleTabs(null), { calendar: false })).not.toContain('calendar');
    expect(buildStoreAdminNav(['dashboard', 'customers'], { calendar: true })).toEqual(['dashboard', 'calendar', 'customers']);
  });
  it('リッチメニューは、チェックを入れた店舗だけに出る（未設定は、どのタブを出していても非表示）', () => {
    expect(resolveAdminVisibleOptions(null, null).rich_menu).toBe(false);
    expect(resolveAdminVisibleOptions(['dashboard', 'broadcasts'], null).rich_menu).toBe(false);
    expect(resolveAdminVisibleOptions(['dashboard'], { rich_menu: true }).rich_menu).toBe(true);
    // 運営が開いたときは常に表示
    expect(resolveAdminVisibleOptions(null, null, true).rich_menu).toBe(true);
    expect(normalizeAdminVisibleOptions({ rich_menu: true })).toEqual({ rich_menu: true });
  });
  it('トークは、チェックを入れた店舗だけに出る（未設定は非表示）。並びは顧客管理のすぐ後ろ', () => {
    expect(resolveAdminVisibleOptions(null, null).chat).toBe(false);
    expect(resolveAdminVisibleOptions(['dashboard', 'customers'], null).chat).toBe(false);
    expect(resolveAdminVisibleOptions(['dashboard'], { chat: true }).chat).toBe(true);
    // 運営が開いたときは表示（トーク機能が ON の店舗かどうかは、画面側で確かめる）
    expect(resolveAdminVisibleOptions(null, null, true).chat).toBe(true);
    expect(normalizeAdminVisibleOptions({ chat: true })).toEqual({ chat: true });
    expect(buildStoreAdminNav(resolveVisibleTabs(null), { calendar: false, chat: true })).toEqual(['dashboard', 'reservations', 'customers', 'chat', 'surveys', 'lotteries', 'walls', 'broadcasts', 'settings']);
    expect(buildStoreAdminNav(['dashboard'], { calendar: false, chat: true })).toEqual(['dashboard', 'chat']);
    expect(buildStoreAdminNav(resolveVisibleTabs(null), { calendar: true, richMenu: true })).not.toContain('chat');
  });
  it('LINE メッセージは、チェックを入れた店舗だけに出る（未設定は非表示）。並びは配信のすぐ下', () => {
    expect(resolveAdminVisibleOptions(null, null).line_messages).toBe(false);
    expect(resolveAdminVisibleOptions(['dashboard', 'broadcasts'], null).line_messages).toBe(false);
    // 「配信」を隠していても、ここだけ出せる
    expect(resolveAdminVisibleOptions(['dashboard'], { line_messages: true }).line_messages).toBe(true);
    // 運営が開いたときは常に表示
    expect(resolveAdminVisibleOptions(null, null, true).line_messages).toBe(true);
    expect(normalizeAdminVisibleOptions({ line_messages: true })).toEqual({ line_messages: true });
    expect(buildStoreAdminNav(resolveVisibleTabs(null), { calendar: false, richMenu: true, lineMessages: true })).toEqual(['dashboard', 'reservations', 'customers', 'surveys', 'lotteries', 'walls', 'broadcasts', 'linemessages', 'richmenu', 'settings']);
    expect(buildStoreAdminNav(['dashboard'], { calendar: false, lineMessages: true })).toEqual(['dashboard', 'linemessages']);
    expect(buildStoreAdminNav(resolveVisibleTabs(null), { calendar: true, richMenu: true })).not.toContain('linemessages');
  });
  it('メニューの並び: リッチメニューは配信のすぐ後ろ', () => {
    expect(buildStoreAdminNav(resolveVisibleTabs(null), { calendar: false, richMenu: true })).toEqual(['dashboard', 'reservations', 'customers', 'surveys', 'lotteries', 'walls', 'broadcasts', 'richmenu', 'settings']);
    expect(buildStoreAdminNav(['dashboard'], { calendar: false, richMenu: true })).toEqual(['dashboard', 'richmenu']);
    expect(buildStoreAdminNav(resolveVisibleTabs(null), { calendar: true })).not.toContain('richmenu');
  });
  it('明示的な設定が連動より優先される', () => {
    const r = resolveAdminVisibleOptions(['dashboard', 'customers', 'reservations'], {
      customer_reservation_history: false, // 予約管理 ON でも履歴は隠す
      customer_lottery_history: true,      // 抽選管理 OFF でも抽選履歴は出す
      reservation_forms: false,            // 予約管理 ON でもフォーム管理は隠す
    });
    expect(r.customer_reservation_history).toBe(false);
    expect(r.customer_lottery_history).toBe(true);
    expect(r.reservation_forms).toBe(false);
    expect(r.survey_forms).toBe(false);
  });
  it('上位管理者はすべて表示', () => {
    const r = resolveAdminVisibleOptions(['dashboard'], { reservation_forms: false }, true);
    expect(Object.values(r).every(Boolean)).toBe(true);
  });
});
