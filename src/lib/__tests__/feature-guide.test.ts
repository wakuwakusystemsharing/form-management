import { describe, expect, it } from 'vitest';
import {
  GUIDE_AUDIENCES,
  GUIDE_CARDS,
  GUIDE_CATEGORIES,
  filterGuideCards,
  groupGuideCards,
  guideCategoriesFor,
  normalizeGuideQuery,
  showsFitFor,
  showsInternalCards,
} from '@/lib/feature-guide';
import { STORE_ADMIN_OPTION_KEYS, STORE_ADMIN_TAB_IDS } from '@/lib/store-admin-tabs';

describe('機能ガイドの内容', () => {
  it('カードの ID は重複しない', () => {
    const ids = GUIDE_CARDS.map((c) => c.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('どのカードも、名前・ひとこと・できること が入っている', () => {
    for (const card of GUIDE_CARDS) {
      expect(card.title.trim(), card.id).not.toBe('');
      expect(card.summary.trim(), card.id).not.toBe('');
      expect(card.can.length, card.id).toBeGreaterThan(0);
      for (const line of [...card.can, ...(card.notes ?? [])]) expect(line.trim(), card.id).not.toBe('');
    }
  });

  it('どのカードも、ある分類に入っている。カードの無い分類は無い', () => {
    const categoryIds = new Set(GUIDE_CATEGORIES.map((c) => c.id));
    for (const card of GUIDE_CARDS) expect(categoryIds.has(card.category), card.id).toBe(true);
    for (const category of GUIDE_CATEGORIES) {
      expect(GUIDE_CARDS.some((c) => c.category === category.id), category.id).toBe(true);
    }
  });

  it('店舗管理者ページのタブ・項目は、すべてどれかのカードで説明している', () => {
    for (const tab of STORE_ADMIN_TAB_IDS) {
      expect(GUIDE_CARDS.some((c) => c.storeTab === tab), `タブ ${tab}`).toBe(true);
    }
    for (const key of STORE_ADMIN_OPTION_KEYS) {
      expect(GUIDE_CARDS.some((c) => c.storeOption === key), `項目 ${key}`).toBe(true);
    }
  });

  it('金額（料金・プラン）は載せない', () => {
    // 機能の例としての「¥5,000」は料金表示のカードだけに許す
    for (const card of GUIDE_CARDS) {
      if (card.id === 'form-price-range') continue;
      const text = [card.title, card.summary, ...card.can, ...(card.notes ?? []), card.fitFor ?? ''].join('\n');
      expect(/¥\s?\d|月額|初期費用/.test(text), card.id).toBe(false);
    }
  });

  it('運営だけの分類のカードは、運営が設定するものだけ', () => {
    for (const card of GUIDE_CARDS.filter((c) => c.category === 'operator')) {
      expect(card.setBy, card.id).toBe('operator');
      expect(card.storeTab, card.id).toBeUndefined();
      expect(card.storeOption, card.id).toBeUndefined();
    }
  });
});

describe('読み手ごとの出し分け', () => {
  it('読み手は 4 種類', () => {
    expect(GUIDE_AUDIENCES.map((a) => a.id).sort()).toEqual(['builder', 'closer', 'meeting', 'store']);
  });

  it('運営だけの分類は、構築担当とミーティング担当にだけ見せる', () => {
    expect(showsInternalCards('builder')).toBe(true);
    expect(showsInternalCards('meeting')).toBe(true);
    expect(showsInternalCards('closer')).toBe(false);
    expect(showsInternalCards('store')).toBe(false);

    for (const audience of ['closer', 'store'] as const) {
      expect(filterGuideCards(GUIDE_CARDS, { audience }).some((c) => c.category === 'operator')).toBe(false);
      expect(guideCategoriesFor(audience).some((c) => c.id === 'operator')).toBe(false);
    }
    expect(filterGuideCards(GUIDE_CARDS, { audience: 'builder' }).length).toBe(GUIDE_CARDS.length);
    expect(guideCategoriesFor('meeting').some((c) => c.id === 'operator')).toBe(true);
  });

  it('「こんな店舗に」は、店舗管理者には見せない', () => {
    expect(showsFitFor('store')).toBe(false);
    expect(showsFitFor('closer')).toBe(true);
    expect(showsFitFor('meeting')).toBe(true);
    expect(showsFitFor('builder')).toBe(true);
  });
});

describe('絞り込みと検索', () => {
  it('分類で絞り込む', () => {
    const cards = filterGuideCards(GUIDE_CARDS, { audience: 'builder', category: 'chat' });
    expect(cards.length).toBeGreaterThan(0);
    expect(cards.every((c) => c.category === 'chat')).toBe(true);
  });

  it('言葉で検索する（名前・ひとこと・できること・注意）', () => {
    const cards = filterGuideCards(GUIDE_CARDS, { audience: 'builder', query: 'リマインダー' });
    expect(cards.some((c) => c.id === 'auto-reminder')).toBe(true);
    expect(filterGuideCards(GUIDE_CARDS, { audience: 'builder', query: 'この言葉はどこにも無いはず' })).toEqual([]);
  });

  it('空白で区切った言葉は、すべて含むカードだけ（全角の空白も区切り）', () => {
    expect(normalizeGuideQuery('  空き待ち　LINE ')).toEqual(['空き待ち', 'line']);
    const cards = filterGuideCards(GUIDE_CARDS, { audience: 'builder', query: '空き待ち　先着順' });
    expect(cards.map((c) => c.id)).toContain('after-waitlist');
    expect(cards.every((c) => c.category !== 'surveys')).toBe(true);
  });

  it('分類ごとにまとめる（分類の並び順。カードの無い分類は出さない）', () => {
    const groups = groupGuideCards(filterGuideCards(GUIDE_CARDS, { audience: 'store' }));
    expect(groups.map((g) => g.category.id)).toEqual(GUIDE_CATEGORIES.filter((c) => !c.internal).map((c) => c.id));
    expect(groupGuideCards([])).toEqual([]);
  });
});
