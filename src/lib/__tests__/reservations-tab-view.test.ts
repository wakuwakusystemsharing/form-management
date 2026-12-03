// @vitest-environment jsdom
/**
 * 店舗管理者ページの「予約管理」タブ（ReservationsTab）を実際に描いて、操作を確かめる
 *
 * jsdom は幅を測れない（0 になる）ので、ふつうは「狭い画面」の動き（押すとダイアログで開く）になる。
 * 広い画面の動き（一覧の右に詳細を並べる）は、幅を差し替えて確かめる
 */
import { createElement } from 'react';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/components/WaitlistPanel', () => ({ default: () => null }));

import ReservationsTab, { RESERVATION_PAGE_SIZE, type ReservationsTabProps } from '@/components/reservations/ReservationsTab';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: Root;

const rsv = (id: string, date: string, time: string, name: string, extra: Record<string, unknown> = {}) => ({
  id,
  form_id: 'f1',
  store_id: 's1',
  customer_name: name,
  customer_phone: '090',
  reservation_date: date,
  reservation_time: time,
  status: 'confirmed',
  created_at: '2026-11-30T00:00:00Z',
  selected_menus: [{ menu_name: 'カット', duration: 45 }],
  ...extra,
});

const FORM = { id: 'f1', status: 'active', updated_at: '2026-11-01T00:00:00Z', config: { form_type: 'line', basic_info: { form_name: 'ご予約フォーム' } }, static_deploy: { deploy_url: 'https://example.com/f1' } };
const WEB_FORM = { id: 'f2', status: 'inactive', updated_at: '2026-11-01T00:00:00Z', config: { form_type: 'web', basic_info: { form_name: 'ホームページ用' } } };

const LIST = [
  rsv('far', '2026-12-10', '10:00', '遠藤'),
  rsv('today2', '2026-12-02', '15:00', '今井'),
  rsv('today1', '2026-12-02', '09:00', '朝倉', { staff_name: '佐藤' }),
  rsv('past', '2026-12-01', '10:00', '過田'),
  rsv('cx', '2026-12-05', '10:00', '取消', { status: 'cancelled' }),
];

function props(over: Partial<ReservationsTabProps> = {}): ReservationsTabProps {
  return {
    storeId: 's1',
    view: 'list',
    onViewChange: vi.fn(),
    canSeeForms: true,
    showCalendar: true,
    onOpenCalendar: vi.fn(),
    reservations: LIST,
    forms: [FORM],
    search: '',
    onSearchChange: vi.fn(),
    appliedSearch: '',
    selectedId: null,
    onSelect: vi.fn(),
    detail: null,
    onEditForm: vi.fn(),
    onManualSettings: vi.fn(),
    onCopyFormUrl: vi.fn(),
    analytics: createElement('p', { 'data-slot': 'fake-analytics' }, '分析の中身'),
    ...over,
  };
}

function render(p: ReservationsTabProps) {
  act(() => {
    root.render(createElement(ReservationsTab, p));
  });
}

function click(el: Element | null | undefined) {
  if (!el) throw new Error('押す要素が見つかりません');
  act(() => {
    el.dispatchEvent(new MouseEvent('click', { bubbles: true }));
  });
}

const buttonByText = (text: string) => Array.from(container.querySelectorAll('button')).find((b) => b.textContent?.trim().startsWith(text));
const dayLabels = () => Array.from(container.querySelectorAll('[data-slot="reservations-day"] h2')).map((h) => h.textContent);
const rowNames = () =>
  // 行の 2 つ目の列の先頭が「お名前 様」（お名前と「 様」は別々の文字のかたまり）
  Array.from(container.querySelectorAll('[data-slot="reservations-day"] li button')).map((b) => b.querySelector('span.min-w-0 > span')?.firstChild?.textContent);

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-12-02T03:00:00Z')); // 日本時間 12/2 12:00
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const sticky = (name: string) => container.querySelector(`[data-slot="${name}"]`)?.classList.contains('admin-sticky');

describe('予約一覧', () => {
  it('狭い画面では、切り替えと検索・絞り込みを上に貼り付ける。検索と「これから / 過去」は同じ入れ物に入る', () => {
    render(props());
    expect(sticky('reservations-view-tabs')).toBe(true);
    expect(sticky('reservations-tools')).toBe(true);
    const tools = container.querySelector('[data-slot="reservations-tools"]')!;
    expect(tools.querySelector('input')).not.toBeNull();
    expect(tools.querySelector('[aria-label="予約の絞り込み"]')).not.toBeNull();
    // 一覧そのものは、貼り付く入れ物の外
    expect(tools.querySelector('[data-slot="reservations-day"]')).toBeNull();
  });

  it('広い画面（右に詳細の欄を出す幅）では貼り付けない', () => {
    vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(1200);
    render(props());
    expect(sticky('reservations-view-tabs')).toBe(false);
    expect(sticky('reservations-tools')).toBe(false);
  });

  it('最初は「これから」を、近い日・早い時刻から日付ごとに出す（過去・キャンセルは出さない）', () => {
    render(props());
    expect(rowNames()).toEqual(['朝倉', '今井', '遠藤']);
    expect(dayLabels()[0]).toContain('今日');
    expect(dayLabels()[0]).toContain('2 件');
    expect(buttonByText('これから')?.getAttribute('aria-pressed')).toBe('true');
    expect(buttonByText('これから')?.textContent).toContain('3');
    expect(buttonByText('キャンセル')?.textContent).toContain('1');
    expect(buttonByText('すべて')?.textContent).toContain('5');
  });

  it('行に 時刻・所要時間・メニュー・担当・状態 を出す', () => {
    render(props());
    const row = container.querySelector('[data-slot="reservations-day"] li button')!;
    expect(row.textContent).toContain('09:00');
    expect(row.textContent).toContain('45分');
    expect(row.textContent).toContain('カット・担当 佐藤');
    expect(row.textContent).toContain('確認済み');
  });

  it('「過去」「キャンセル」「すべて」に切り替えられる', () => {
    render(props());
    click(buttonByText('過去'));
    expect(rowNames()).toEqual(['過田']);
    click(buttonByText('キャンセル'));
    expect(rowNames()).toEqual(['取消']);
    click(buttonByText('すべて'));
    expect(rowNames()).toEqual(['遠藤', '取消', '朝倉', '今井', '過田']);
  });

  it('狭い画面では、予約を押すと inline = false（親がダイアログで開く）', () => {
    const onSelect = vi.fn();
    render(props({ onSelect }));
    click(container.querySelector('[data-slot="reservations-day"] li button'));
    expect(onSelect).toHaveBeenCalledTimes(1);
    expect(onSelect.mock.calls[0][0].id).toBe('today1');
    expect(onSelect.mock.calls[0][1]).toBe(false);
    expect(container.querySelector('[data-slot="reservations-pane"]')).toBeNull();
  });

  it('広い画面では、右の欄を出し、予約を押すと inline = true。選んだ予約に印が付き、詳細が欄に出る', () => {
    vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(1200);
    const onSelect = vi.fn();
    render(props({ onSelect, selectedId: 'today2', detail: createElement('p', null, '詳細の中身') }));
    const pane = container.querySelector('[data-slot="reservations-pane"]')!;
    expect(pane.textContent).toContain('詳細の中身');
    const current = container.querySelectorAll('[aria-current="true"]');
    expect(current).toHaveLength(1);
    expect(current[0].textContent).toContain('今井');
    click(container.querySelector('[data-slot="reservations-day"] li button'));
    expect(onSelect.mock.calls[0][1]).toBe(true);
  });

  it('広い画面で、選んだ予約がいまの一覧に無いときは、欄に案内を出す（別の予約の詳細を出さない）', () => {
    vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(1200);
    render(props({ selectedId: 'past', detail: createElement('p', null, '詳細の中身') }));
    const pane = container.querySelector('[data-slot="reservations-pane"]')!;
    expect(pane.textContent).not.toContain('詳細の中身');
    expect(pane.textContent).toContain('予約を選ぶと');
    expect(container.querySelectorAll('[aria-current="true"]')).toHaveLength(0);
  });

  it('探し始めると「すべて」に切り替わり、消すと「これから」に戻る', () => {
    const onSearchChange = vi.fn();
    render(props({ onSearchChange }));
    const input = container.querySelector('input') as HTMLInputElement;
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
    act(() => {
      setter.call(input, '過');
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    expect(onSearchChange).toHaveBeenCalledWith('過');
    expect(buttonByText('すべて')?.getAttribute('aria-pressed')).toBe('true');
    render(props({ onSearchChange, search: '過' }));
    act(() => {
      setter.call(input, '');
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    expect(buttonByText('これから')?.getAttribute('aria-pressed')).toBe('true');
  });

  it('当てはまる予約が無いときの案内', () => {
    render(props({ reservations: [] }));
    expect(container.querySelector('[data-slot="reservations-empty"]')?.textContent).toBe('予約がありません');
    render(props({ reservations: [LIST[3]] }));
    expect(container.querySelector('[data-slot="reservations-empty"]')?.textContent).toContain('「これから」の予約はありません');
    render(props({ reservations: [], appliedSearch: 'やまだ' }));
    expect(container.querySelector('[data-slot="reservations-empty"]')?.textContent).toContain('「やまだ」に一致する予約が見つかりませんでした');
  });

  it(`${RESERVATION_PAGE_SIZE} 件を超えるぶんは「さらに表示」で足す。先に出るのは近い予約`, () => {
    const many = Array.from({ length: RESERVATION_PAGE_SIZE + 5 }, (_, i) => {
      const day = String(3 + Math.floor(i / 10)).padStart(2, '0');
      return rsv(`m${i}`, `2026-12-${day}`, `1${i % 10}:00`, `客${i}`);
    }).reverse(); // API と同じく、遠い予約が先
    render(props({ reservations: many }));
    expect(rowNames()).toHaveLength(RESERVATION_PAGE_SIZE);
    expect(rowNames()[0]).toBe('客0');
    click(buttonByText('さらに表示'));
    expect(rowNames()).toHaveLength(RESERVATION_PAGE_SIZE + 5);
    expect(buttonByText('さらに表示')).toBeUndefined();
  });

  it('宿泊の予約・外部の予約・店舗で登録した予約の印', () => {
    render(
      props({
        reservations: [
          rsv('stay', '2026-12-03', '15:00', '宿田', { checkout_date: '2026-12-05', stay_nights: 2 }),
          rsv('ext', '2026-12-03', '16:00', '外山', { is_external: true, external_source: 'salonboard', form_id: '' }),
          rsv('man', '2026-12-03', '17:00', '手島', { customer_info: { entry_source: 'staff_manual' } }),
        ],
      })
    );
    const rows = Array.from(container.querySelectorAll('[data-slot="reservations-day"] li button')).map((b) => b.textContent ?? '');
    expect(rows[0]).toContain('宿泊');
    expect(rows[0]).toContain('2泊');
    expect(rows[1]).toContain('ホットペッパー予約');
    expect(rows[2]).toContain('店舗登録（LINEなし）');
  });
});

describe('切り替えとフォーム', () => {
  it('「フォーム」「分析」を押すと onViewChange を呼ぶ。フォーム管理を出していない店舗では「フォーム」を出さない', () => {
    const onViewChange = vi.fn();
    render(props({ onViewChange }));
    click(Array.from(container.querySelectorAll('[role="tab"]')).find((b) => b.textContent === 'フォーム'));
    expect(onViewChange).toHaveBeenCalledWith('forms');
    render(props({ onViewChange, canSeeForms: false }));
    expect(Array.from(container.querySelectorAll('[role="tab"]')).map((b) => b.textContent)).toEqual(['予約一覧', '分析']);
  });

  it('分析では、渡された中身だけを出す（一覧は出さない）', () => {
    render(props({ view: 'analytics' }));
    expect(container.querySelector('[data-slot="fake-analytics"]')).not.toBeNull();
    expect(container.querySelector('[data-slot="reservations-list"]')).toBeNull();
  });

  it('フォームのカード: 編集・コピー・手動予約の設定が親に届く。Web フォームには手動予約を出さない', () => {
    const onEditForm = vi.fn();
    const onCopyFormUrl = vi.fn();
    const onManualSettings = vi.fn();
    render(props({ view: 'forms', forms: [FORM, WEB_FORM], onEditForm, onCopyFormUrl, onManualSettings }));
    const cards = container.querySelectorAll('[data-slot="reservation-form-card"]');
    expect(cards).toHaveLength(2);
    expect(cards[0].textContent).toContain('ご予約フォーム');
    expect(cards[0].textContent).toContain('公開中');
    expect(cards[0].textContent).toContain('店舗側手動予約フォーム');
    expect(cards[1].textContent).toContain('非公開');
    expect(cards[1].textContent).toContain('準備中');
    expect(cards[1].textContent).not.toContain('店舗側手動予約フォーム');
    click(Array.from(cards[0].querySelectorAll('button')).find((b) => b.textContent?.trim() === '編集'));
    expect(onEditForm).toHaveBeenCalledWith(FORM);
    click(Array.from(cards[0].querySelectorAll('button')).find((b) => b.textContent?.trim() === 'コピー'));
    expect(onCopyFormUrl).toHaveBeenCalledWith(FORM);
    click(cards[0].querySelector('[data-slot="manual-form-settings-button"]'));
    expect(onManualSettings).toHaveBeenCalledWith({ id: 'f1', name: 'ご予約フォーム' });
  });

  it('「予約を入れる」: 手動予約できるフォームが 1 つならそのまま開き、無ければボタンを出さない', () => {
    const open = vi.spyOn(window, 'open').mockReturnValue(null);
    render(props());
    click(buttonByText('予約を入れる'));
    expect(open).toHaveBeenCalledWith('/api/stores/s1/forms/f1/manual-form', '_blank');
    render(props({ forms: [WEB_FORM] }));
    expect(buttonByText('予約を入れる')).toBeUndefined();
  });

  it('「カレンダーで見る」は、カレンダーを出している店舗だけ', () => {
    const onOpenCalendar = vi.fn();
    render(props({ onOpenCalendar }));
    click(buttonByText('カレンダーで見る'));
    expect(onOpenCalendar).toHaveBeenCalledTimes(1);
    render(props({ showCalendar: false }));
    expect(buttonByText('カレンダーで見る')).toBeUndefined();
  });
});
