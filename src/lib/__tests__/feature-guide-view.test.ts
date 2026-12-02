// @vitest-environment jsdom
/**
 * 機能ガイドの画面（FeatureGuideView）を実際に描いて、ボタンの操作を確かめる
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

const cardCount = () => container.querySelectorAll('[data-slot="feature-guide-card"]').length;
const cardByTitle = (title: string) =>
  Array.from(container.querySelectorAll('[data-slot="feature-guide-card"]')).find((el) => el.querySelector('h3')?.textContent === title);

beforeEach(() => {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  Element.prototype.scrollIntoView = () => {};
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

describe('機能ガイドの画面', () => {
  it('最初は「ひとことで」だけが並び、カードを押すと「できること」が開く', () => {
    render({ initialAudience: 'builder', allowAudienceSwitch: true });
    expect(cardCount()).toBe(GUIDE_CARDS.length);
    expect(container.textContent).not.toContain('できないこと・注意');

    const card = cardByTitle('空き待ち（キャンセル待ち）')!;
    click(card.querySelector('button'));
    expect(card.textContent).toContain('できること');
    expect(card.textContent).toContain('できないこと・注意');
    // 構築担当には「くわしく」を最初から開いて見せる
    expect(card.textContent).toContain('設定の場所');
    expect(card.textContent).toContain('つまずきやすい所');
    expect(card.textContent).not.toContain('商談での伝え方');

    click(card.querySelector('button'));
    expect(card.textContent).not.toContain('できないこと・注意');
  });

  it('読み手を切り替えると、見える分類と欄が変わる', () => {
    render({ initialAudience: 'builder', allowAudienceSwitch: true });
    expect(buttonByText('運営だけができること')).toBeTruthy();
    expect(buttonByText('対応できるかの早見表')).toBeTruthy();

    click(buttonByText('クローザー'));
    expect(buttonByText('運営だけができること')).toBeUndefined();
    expect(buttonByText('対応できるかの早見表')).toBeUndefined();
    expect(cardCount()).toBeLessThan(GUIDE_CARDS.length);

    const card = cardByTitle('空き待ち（キャンセル待ち）')!;
    click(card.querySelector('button'));
    expect(card.textContent).toContain('商談での伝え方（下書き）');
    expect(card.textContent).not.toContain('提案のきっかけ');
    // クローザーには「くわしく」を閉じて見せ、押すと開く。社内向けの欄は出さない
    expect(card.textContent).not.toContain('設定の場所:');
    click(Array.from(card.querySelectorAll('button')).find((b) => b.textContent?.includes('くわしく')));
    expect(card.textContent).toContain('設定の場所:');
    expect(card.textContent).not.toContain('つまずきやすい所');

    click(buttonByText('店舗管理者'));
    const storeCard = cardByTitle('空き待ち（キャンセル待ち）')!;
    expect(storeCard.textContent).not.toContain('商談での伝え方');
    expect(storeCard.textContent).not.toContain('こんな店舗に');
  });

  it('読み手を切り替えられない表示では、切り替えのボタンを出さない', () => {
    render({ initialAudience: 'store' });
    expect(container.textContent).not.toContain('だれ向けの表示にしますか');
    expect(buttonByText('対応できるかの早見表')).toBeUndefined();
  });

  it('言葉で検索・分類で絞り込める', () => {
    render({ initialAudience: 'builder', allowAudienceSwitch: true });
    typeQuery('リマインダー');
    expect(cardCount()).toBeGreaterThan(0);
    expect(cardCount()).toBeLessThan(GUIDE_CARDS.length);
    expect(cardByTitle('リマインダー（予約のお知らせ）')).toBeTruthy();

    typeQuery('この言葉はどこにも無いはず');
    expect(cardCount()).toBe(0);
    expect(container.textContent).toContain('当てはまる機能が見つかりませんでした');

    typeQuery('');
    click(buttonByText('トーク'));
    expect(cardCount()).toBe(GUIDE_CARDS.filter((c) => c.category === 'chat').length);
  });

  it('「すべて開く」「すべて閉じる」', () => {
    render({ initialAudience: 'store' });
    click(buttonByText('抽選'));
    click(buttonByText('すべて開く'));
    expect(container.querySelectorAll('[data-slot="feature-guide-card"] ul').length).toBeGreaterThan(0);
    click(buttonByText('すべて閉じる'));
    expect(container.querySelectorAll('[data-slot="feature-guide-card"] ul').length).toBe(0);
  });

  it('やりたいことから探す（逆引き）', () => {
    render({ initialAudience: 'closer' });
    click(buttonByText('やりたいことから探す'));
    expect(container.querySelectorAll('[data-slot="feature-guide-goal"]').length).toBe(GUIDE_GOALS.length);
    expect(container.textContent).toContain('無断キャンセル・予約忘れを減らしたい');
    // 検索の欄は出さない
    expect(container.querySelector('input')).toBeNull();
  });

  it('早見表から、機能の一覧のそのカードへ移れる', () => {
    render({ initialAudience: 'meeting', allowAudienceSwitch: true });
    click(buttonByText('対応できるかの早見表'));
    expect(container.querySelectorAll('[data-slot="feature-guide-request"]').length).toBe(GUIDE_REQUESTS.length);
    expect(container.textContent).toContain('いまはできない');

    typeQuery('決済');
    expect(container.querySelectorAll('[data-slot="feature-guide-request"]').length).toBe(1);

    click(buttonByText('キャンセルルールとキャンセル料'));
    // 一覧に戻り、検索は消え、そのカードが開いている
    expect(cardCount()).toBe(GUIDE_CARDS.length);
    expect(cardByTitle('キャンセルルールとキャンセル料')!.textContent).toContain('できること');
    // ミーティング担当には「提案のきっかけ」も出る
    expect(cardByTitle('キャンセルルールとキャンセル料')!.textContent).toContain('提案のきっかけ（下書き）');
  });

  it('早見表を見ているときに社内でない読み手へ切り替えると、一覧に戻る', () => {
    render({ initialAudience: 'builder', allowAudienceSwitch: true });
    click(buttonByText('対応できるかの早見表'));
    click(buttonByText('店舗管理者'));
    expect(container.querySelectorAll('[data-slot="feature-guide-request"]').length).toBe(0);
    expect(cardCount()).toBeGreaterThan(0);
  });

  it('「印刷・PDF にする」: すべて開いた印刷用の一覧を描いてから、ブラウザの印刷を開く', () => {
    vi.useFakeTimers();
    const print = vi.fn();
    window.print = print;
    try {
      render({ initialAudience: 'meeting', allowAudienceSwitch: true });
      expect(document.querySelector('[data-slot="feature-guide-print"]')).toBeNull();
      click(buttonByText('印刷・PDF にする'));
      const sheet = document.querySelector('[data-slot="feature-guide-print"]')!;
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
      expect(document.querySelector('[data-slot="feature-guide-print"]')).toBeNull();
      expect(document.documentElement.classList.contains('guide-print')).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });

  it('絞り込んでいるときは、絞り込んだカードだけを印刷する（早見表は付けない）', () => {
    vi.useFakeTimers();
    window.print = vi.fn();
    try {
      render({ initialAudience: 'builder', allowAudienceSwitch: true });
      click(buttonByText('トーク'));
      click(buttonByText('印刷・PDF にする'));
      const sheet = document.querySelector('[data-slot="feature-guide-print"]')!;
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

  it('店舗管理者のタブ: その店舗で見えている機能だけを描く（社内向けの欄は出ない）', () => {
    const data = scopeGuideViewData(buildGuideViewData('store'), { tabs: [...STORE_ADMIN_TAB_IDS], options: resolveAdminVisibleOptions(null, { reservation_forms: false }) });
    act(() => {
      root.render(createElement(FeatureGuideContent, { data, printTitle: '機能ガイド（テスト店）' }));
    });
    expect(cardCount()).toBe(data.cards.length);
    expect(cardByTitle('リッチメニューの作成と反映')).toBeUndefined();
    expect(buttonByText('対応できるかの早見表')).toBeUndefined();
    expect(buttonByText('リッチメニュー')).toBeUndefined();
    const card = cardByTitle('空き待ち（キャンセル待ち）')!;
    expect(card.textContent).toContain('設定は運営が行います');
    click(card.querySelector('button'));
    click(Array.from(card.querySelectorAll('button')).find((b) => b.textContent?.includes('くわしく')));
    expect(card.textContent).toContain('細かい決まり');
    expect(card.textContent).not.toContain('設定の場所:');
    expect(card.textContent).not.toContain('商談での伝え方');
    expect(card.textContent).not.toContain('つまずきやすい所');
  });

  it('画像のある機能は、カードを開くと画像が出る（閉じているあいだは読み込まない）', () => {
    render({ initialAudience: 'closer' });
    expect(container.querySelectorAll('[data-slot="feature-guide-images"]').length).toBe(0);
    const card = cardByTitle('カレンダー')!;
    click(card.querySelector('button'));
    const img = card.querySelector('[data-slot="feature-guide-images"] img') as HTMLImageElement;
    expect(img.getAttribute('src')).toBe('/feature-guide/admin-calendar.webp');
    expect(img.getAttribute('alt')).not.toBe('');
    expect(img.getAttribute('loading')).toBe('lazy');
    expect(card.querySelector('[data-slot="feature-guide-images"] a')?.getAttribute('target')).toBe('_blank');
    expect(card.textContent).toContain('管理画面:');
  });
});
