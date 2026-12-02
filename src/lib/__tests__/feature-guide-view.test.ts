// @vitest-environment jsdom
/**
 * 機能ガイドの画面（FeatureGuideView）を実際に描いて、ボタンの操作を確かめる
 *
 * 画面は 左 = 分類の目次 / 真ん中 = 機能の一覧 / 右 = 選んだ機能の内容。
 * jsdom は幅を測れない（0 になる）ので、ふつうは「幅が広いとき」の動きになる。狭いときの動きは幅を差し替えて確かめる
 */
import { createElement } from 'react';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import FeatureGuideView from '@/components/feature-guide/FeatureGuideView';
import FeatureGuideContent from '@/components/feature-guide/FeatureGuideContent';
import { GUIDE_CARDS, GUIDE_GOALS, GUIDE_REQUESTS, buildGuideViewData, scopeGuideViewData } from '@/lib/feature-guide';
import { STORE_ADMIN_TAB_IDS, resolveAdminVisibleOptions } from '@/lib/store-admin-tabs';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: Root;

function render(props: { initialAudience: 'closer' | 'builder' | 'meeting' | 'store'; allowAudienceSwitch?: boolean }) {
  act(() => {
    root.render(createElement(FeatureGuideView, props));
  });
}

function click(el: Element | null | undefined) {
  if (!el) throw new Error('押す要素が見つかりません');
  act(() => {
    el.dispatchEvent(new MouseEvent('click', { bubbles: true }));
  });
}

function buttonByText(text: string): HTMLButtonElement | undefined {
  return Array.from(container.querySelectorAll('button')).find((b) => b.textContent?.trim() === text);
}

function typeQuery(value: string) {
  const input = container.querySelector('input') as HTMLInputElement;
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
  act(() => {
    setter.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

const SHEET = '[data-slot="feature-guide-sheet"]';
const PRINT = '[data-slot="feature-guide-print"]';
const cardCount = () => container.querySelectorAll('[data-slot="feature-guide-card"]').length;
const cardByTitle = (title: string) =>
  Array.from(container.querySelectorAll('[data-slot="feature-guide-card"]')).find((el) => el.querySelector('h3')?.textContent === title);
/** 右の欄（選んだ機能の内容） */
const pane = () => container.querySelector('[data-slot="feature-guide-pane"]') as HTMLElement;
const paneTitle = () => pane().querySelector('h2')?.textContent;
const isCurrent = (title: string) => cardByTitle(title)!.querySelector('button')!.getAttribute('aria-current') === 'true';

/** 一覧のその機能を押して、右の欄に出す */
function selectCard(title: string): HTMLElement {
  const card = cardByTitle(title);
  if (!card) throw new Error(`機能が見つかりません: ${title}`);
  click(card.querySelector('button'));
  return pane();
}

const originalScrollIntoView = Element.prototype.scrollIntoView;

beforeEach(() => {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  Element.prototype.scrollIntoView = () => {};
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  Element.prototype.scrollIntoView = originalScrollIntoView;
});

describe('機能ガイドの画面', () => {
  it('一覧には「ひとことで」が並び、機能を押すと右の欄に「できること」が出る', () => {
    render({ initialAudience: 'builder', allowAudienceSwitch: true });
    expect(cardCount()).toBe(GUIDE_CARDS.length);
    // 一覧には、中身（できること・注意）を出さない
    expect(cardByTitle('空き待ち（キャンセル待ち）')!.textContent).not.toContain('できること');
    // 最初は、一覧の先頭の機能が右の欄に出ている
    expect(paneTitle()).toBe(GUIDE_CARDS[0].title);
    expect(isCurrent(GUIDE_CARDS[0].title)).toBe(true);

    const body = selectCard('空き待ち（キャンセル待ち）');
    expect(paneTitle()).toBe('空き待ち（キャンセル待ち）');
    expect(body.textContent).toContain('できること');
    expect(body.textContent).toContain('できないこと・注意');
    // 構築担当には「くわしく」を最初から開いて見せる
    expect(body.textContent).toContain('設定の場所');
    expect(body.textContent).toContain('つまずきやすい所');
    expect(body.textContent).not.toContain('商談での伝え方');
    expect(isCurrent('空き待ち（キャンセル待ち）')).toBe(true);
    expect(isCurrent(GUIDE_CARDS[0].title)).toBe(false);
    // 幅が広いとき（右の欄があるとき）は、下からのシートを出さない
    expect(document.querySelector(SHEET)).toBeNull();
  });

  it('読み手を切り替えると、見える分類と欄が変わる', () => {
    render({ initialAudience: 'builder', allowAudienceSwitch: true });
    expect(buttonByText('運営だけができること')).toBeTruthy();
    expect(buttonByText('対応できるかの早見表')).toBeTruthy();

    click(buttonByText('クローザー'));
    expect(buttonByText('運営だけができること')).toBeUndefined();
    expect(buttonByText('対応できるかの早見表')).toBeUndefined();
    expect(cardCount()).toBeLessThan(GUIDE_CARDS.length);

    const body = selectCard('空き待ち（キャンセル待ち）');
    expect(body.textContent).toContain('商談での伝え方（下書き）');
    expect(body.textContent).not.toContain('提案のきっかけ');
    // クローザーには「くわしく」を閉じて見せ、押すと開く。社内向けの欄は出さない
    expect(body.textContent).not.toContain('設定の場所:');
    click(Array.from(body.querySelectorAll('button')).find((b) => b.textContent?.includes('くわしく')));
    expect(body.textContent).toContain('設定の場所:');
    expect(body.textContent).not.toContain('つまずきやすい所');

    click(buttonByText('店舗管理者'));
    // 選んでいた機能は、読み手を変えても選んだまま
    expect(paneTitle()).toBe('空き待ち（キャンセル待ち）');
    expect(pane().textContent).not.toContain('商談での伝え方');
    expect(pane().textContent).not.toContain('こんな店舗に');
  });

  it('読み手を切り替えられない表示では、切り替えのボタンを出さない', () => {
    render({ initialAudience: 'store' });
    expect(container.textContent).not.toContain('だれ向けの表示にしますか');
    expect(buttonByText('対応できるかの早見表')).toBeUndefined();
  });

  it('言葉で検索できる。選んでいた機能が見つからなくなったら、右の欄は一覧の先頭にする', () => {
    render({ initialAudience: 'builder', allowAudienceSwitch: true });
    selectCard('空き待ち（キャンセル待ち）');
    typeQuery('リマインダー');
    expect(cardCount()).toBeGreaterThan(0);
    expect(cardCount()).toBeLessThan(GUIDE_CARDS.length);
    expect(cardByTitle('リマインダー（予約のお知らせ）')).toBeTruthy();
    expect(paneTitle()).toBe(container.querySelector('[data-slot="feature-guide-card"] h3')!.textContent);

    typeQuery('この言葉はどこにも無いはず');
    expect(cardCount()).toBe(0);
    expect(container.textContent).toContain('当てはまる機能が見つかりませんでした');
    expect(pane().textContent).toContain('機能を選ぶと、ここに内容が出ます');

    typeQuery('');
    expect(cardCount()).toBe(GUIDE_CARDS.length);
    expect(paneTitle()).toBe('空き待ち（キャンセル待ち）');
  });

  it('分類の目次: すべての分類が並び、押すとその分類へ移る（絞り込まない）', () => {
    const scrolled: string[] = [];
    Element.prototype.scrollIntoView = function (this: Element) {
      scrolled.push((this as HTMLElement).dataset.category ?? '');
    };
    render({ initialAudience: 'builder', allowAudienceSwitch: true });
    const data = buildGuideViewData('builder');
    const nav = container.querySelector('[data-slot="feature-guide-nav"]')!;
    expect(nav.querySelectorAll('a').length).toBe(data.categories.length);
    expect(container.querySelectorAll('[data-slot="feature-guide-section"]').length).toBe(data.categories.length);

    // 幅が狭いときの目次（チップ）
    click(buttonByText('トーク'));
    expect(scrolled).toEqual(['chat']);
    expect(cardCount()).toBe(GUIDE_CARDS.length);
    expect(buttonByText('トーク')!.getAttribute('aria-current')).toBe('true');
    const currentLink = () => Array.from(nav.querySelectorAll('a')).find((a) => a.getAttribute('aria-current') === 'true');
    expect(currentLink()?.textContent).toContain('トーク');

    // 幅が広いときの目次（左の列）
    click(Array.from(nav.querySelectorAll('a')).find((a) => a.textContent?.includes('抽選')));
    expect(scrolled).toEqual(['chat', 'lotteries']);
    expect(currentLink()?.textContent).toContain('抽選');
  });

  it('やりたいことから探す（逆引き）', () => {
    render({ initialAudience: 'closer' });
    click(buttonByText('やりたいことから探す'));
    expect(container.querySelectorAll('[data-slot="feature-guide-goal"]').length).toBe(GUIDE_GOALS.length);
    expect(container.textContent).toContain('無断キャンセル・予約忘れを減らしたい');
    // 検索の欄・分類の目次は出さない
    expect(container.querySelector('input')).toBeNull();
    expect(container.querySelector('[data-slot="feature-guide-nav"]')).toBeNull();
    // 機能を押すと、右の欄に内容が出る
    const goalCard = container.querySelectorAll('[data-slot="feature-guide-goal"] [data-slot="feature-guide-card"]')[1];
    click(goalCard.querySelector('button'));
    expect(paneTitle()).toBe(goalCard.querySelector('h3')!.textContent);
    expect(pane().textContent).toContain('できること');
  });

  it('早見表から、関係する機能の内容を右の欄に出せる（早見表は見たまま）', () => {
    render({ initialAudience: 'meeting', allowAudienceSwitch: true });
    click(buttonByText('対応できるかの早見表'));
    expect(container.querySelectorAll('[data-slot="feature-guide-request"]').length).toBe(GUIDE_REQUESTS.length);
    expect(container.textContent).toContain('いまはできない');

    typeQuery('決済');
    expect(container.querySelectorAll('[data-slot="feature-guide-request"]').length).toBe(1);

    click(buttonByText('キャンセルルールとキャンセル料'));
    expect(container.querySelectorAll('[data-slot="feature-guide-request"]').length).toBe(1);
    expect(paneTitle()).toBe('キャンセルルールとキャンセル料');
    expect(pane().textContent).toContain('できること');
    // ミーティング担当には「提案のきっかけ」も出る
    expect(pane().textContent).toContain('提案のきっかけ（下書き）');
  });

  it('早見表を見ているときに社内でない読み手へ切り替えると、一覧に戻る', () => {
    render({ initialAudience: 'builder', allowAudienceSwitch: true });
    click(buttonByText('対応できるかの早見表'));
    click(buttonByText('店舗管理者'));
    expect(container.querySelectorAll('[data-slot="feature-guide-request"]').length).toBe(0);
    expect(cardCount()).toBeGreaterThan(0);
  });

  it('幅が狭いとき（右の欄が無いとき）は、内容を下からのシートで見せる。閉じると片付ける', () => {
    vi.useFakeTimers();
    const width = vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(390);
    try {
      render({ initialAudience: 'closer' });
      expect(document.querySelector(SHEET)).toBeNull();
      click(cardByTitle('空き待ち（キャンセル待ち）')!.querySelector('button'));
      const sheet = document.querySelector(SHEET)!;
      expect(sheet.parentElement).toBe(document.body);
      expect(sheet.querySelector('[role="dialog"]')?.getAttribute('aria-label')).toBe('空き待ち（キャンセル待ち）');
      expect(sheet.textContent).toContain('できること');
      expect(sheet.textContent).toContain('商談での伝え方（下書き）');

      click(sheet.querySelector('button[aria-label="閉じる"]'));
      expect(document.querySelector(SHEET)?.getAttribute('data-state')).toBe('closing');
      act(() => {
        vi.advanceTimersByTime(300);
      });
      expect(document.querySelector(SHEET)).toBeNull();

      // Esc でも閉じる
      click(cardByTitle('カレンダー')!.querySelector('button'));
      expect(document.querySelector(SHEET)).toBeTruthy();
      act(() => {
        window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
      });
      act(() => {
        vi.advanceTimersByTime(300);
      });
      expect(document.querySelector(SHEET)).toBeNull();
    } finally {
      width.mockRestore();
      vi.useRealTimers();
    }
  });

  it('「印刷・PDF にする」: すべて開いた印刷用の一覧を描いてから、ブラウザの印刷を開く', () => {
    vi.useFakeTimers();
    const print = vi.fn();
    window.print = print;
    try {
      render({ initialAudience: 'meeting', allowAudienceSwitch: true });
      expect(document.querySelector(PRINT)).toBeNull();
      click(buttonByText('印刷・PDF にする'));
      const sheet = document.querySelector(PRINT)!;
      expect(sheet.parentElement).toBe(document.body);
      expect(document.documentElement.classList.contains('guide-print')).toBe(true);
      expect(sheet.querySelectorAll('.guide-print-card').length).toBe(GUIDE_CARDS.length + GUIDE_REQUESTS.length);
      expect(sheet.textContent).toContain('機能ガイド（ミーティング担当向け）');
      expect(sheet.textContent).toContain('細かい決まり');
      expect(sheet.textContent).toContain('提案のきっかけ（下書き）');
      expect(sheet.textContent).toContain('対応できるかの早見表');
      expect(sheet.querySelector('button')).toBeNull();
      act(() => {
        vi.advanceTimersByTime(100);
      });
      expect(print).toHaveBeenCalledTimes(1);
      // 印刷が終わったら、印刷用の一覧を片付ける
      act(() => {
        window.dispatchEvent(new Event('afterprint'));
      });
      expect(document.querySelector(PRINT)).toBeNull();
      expect(document.documentElement.classList.contains('guide-print')).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });

  it('分類の見出しの印刷ボタン: その分類だけを印刷する（早見表は付けない）', () => {
    vi.useFakeTimers();
    window.print = vi.fn();
    try {
      render({ initialAudience: 'builder', allowAudienceSwitch: true });
      click(container.querySelector('button[aria-label="「トーク」だけを印刷・PDF にする"]'));
      const sheet = document.querySelector(PRINT)!;
      expect(sheet.querySelectorAll('.guide-print-card').length).toBe(GUIDE_CARDS.filter((c) => c.category === 'chat').length);
      expect(sheet.textContent).toContain('絞り込んだ一部');
      expect(sheet.textContent).not.toContain('対応できるかの早見表');
    } finally {
      act(() => {
        window.dispatchEvent(new Event('afterprint'));
      });
      vi.useRealTimers();
    }
  });

  it('言葉で絞り込んでいるときは、絞り込んだ機能だけを印刷する', () => {
    vi.useFakeTimers();
    window.print = vi.fn();
    try {
      render({ initialAudience: 'builder', allowAudienceSwitch: true });
      typeQuery('リマインダー');
      const shown = cardCount();
      click(buttonByText('印刷・PDF にする'));
      const sheet = document.querySelector(PRINT)!;
      expect(sheet.querySelectorAll('.guide-print-card').length).toBe(shown);
      expect(sheet.textContent).toContain('絞り込んだ一部');
      expect(sheet.textContent).not.toContain('対応できるかの早見表');
    } finally {
      act(() => {
        window.dispatchEvent(new Event('afterprint'));
      });
      vi.useRealTimers();
    }
  });

  it('店舗管理者のタブ: その店舗で見えている機能だけを描く（社内向けの欄は出ない）', () => {
    const data = scopeGuideViewData(buildGuideViewData('store'), { tabs: [...STORE_ADMIN_TAB_IDS], options: resolveAdminVisibleOptions(null, { reservation_forms: false }) });
    act(() => {
      root.render(createElement(FeatureGuideContent, { data, printTitle: '機能ガイド（テスト店）' }));
    });
    expect(cardCount()).toBe(data.cards.length);
    expect(cardByTitle('リッチメニューの作成と反映')).toBeUndefined();
    expect(buttonByText('対応できるかの早見表')).toBeUndefined();
    expect(buttonByText('リッチメニュー')).toBeUndefined();
    expect(cardByTitle('空き待ち（キャンセル待ち）')!.textContent).toContain('設定は運営が行います');
    const body = selectCard('空き待ち（キャンセル待ち）');
    expect(body.textContent).toContain('設定は運営が行います');
    click(Array.from(body.querySelectorAll('button')).find((b) => b.textContent?.includes('くわしく')));
    expect(body.textContent).toContain('細かい決まり');
    expect(body.textContent).not.toContain('設定の場所:');
    expect(body.textContent).not.toContain('商談での伝え方');
    expect(body.textContent).not.toContain('つまずきやすい所');
  });

  it('画像のある機能は、選ぶと画像が出る（一覧には画像を読み込まない）', () => {
    render({ initialAudience: 'closer' });
    expect(container.querySelectorAll('[data-slot="feature-guide-card"] img').length).toBe(0);
    expect(cardByTitle('カレンダー')!.querySelector('[aria-label="画面の画像あり"]')).toBeTruthy();
    const body = selectCard('カレンダー');
    expect(container.querySelectorAll('[data-slot="feature-guide-images"]').length).toBe(1);
    const img = body.querySelector('[data-slot="feature-guide-images"] img') as HTMLImageElement;
    expect(img.getAttribute('src')).toBe('/feature-guide/admin-calendar.webp');
    expect(img.getAttribute('alt')).not.toBe('');
    expect(img.getAttribute('loading')).toBe('lazy');
    expect(body.querySelector('[data-slot="feature-guide-images"] a')?.getAttribute('target')).toBe('_blank');
    expect(body.textContent).toContain('管理画面:');
  });
});
