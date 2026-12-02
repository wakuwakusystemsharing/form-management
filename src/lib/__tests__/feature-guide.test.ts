import fs from 'fs';
import path from 'path';
import { describe, expect, it } from 'vitest';
import {
  GUIDE_AUDIENCES,
  GUIDE_CARDS,
  GUIDE_CATEGORIES,
  GUIDE_DETAILS,
  GUIDE_GOALS,
  GUIDE_IMAGES,
  GUIDE_REQUESTS,
  GUIDE_VERDICT_LABELS,
  buildGuideViewData,
  filterGuideCards,
  filterGuideRequests,
  groupGuideCards,
  guideCategoriesFor,
  guideDetailFor,
  guideGoalsFor,
  normalizeGuideQuery,
  showsFitFor,
  showsInternalCards,
  showsRequestTable,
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

describe('くわしく・逆引き・早見表', () => {
  it('すべてのカードに「くわしく」がある。カードの無い ID の「くわしく」は無い', () => {
    const ids = new Set(GUIDE_CARDS.map((c) => c.id));
    for (const card of GUIDE_CARDS) {
      const detail = GUIDE_DETAILS[card.id];
      expect(detail, card.id).toBeTruthy();
      expect(detail.where.trim(), card.id).not.toBe('');
      expect(detail.detail.length, card.id).toBeGreaterThan(0);
    }
    for (const id of Object.keys(GUIDE_DETAILS)) expect(ids.has(id), id).toBe(true);
  });

  it('社内向けの欄は、読み手で出し分ける', () => {
    const card = GUIDE_CARDS.find((c) => c.id === 'after-waitlist')!;
    const builder = guideDetailFor(card, 'builder')!;
    expect(builder.prerequisites?.length).toBeGreaterThan(0);
    expect(builder.pitfalls?.length).toBeGreaterThan(0);
    expect(builder.pitch).toBeUndefined();
    expect(builder.trigger).toBeUndefined();

    const meeting = guideDetailFor(card, 'meeting')!;
    expect(meeting.pitch).toBeTruthy();
    expect(meeting.trigger).toBeTruthy();
    expect(meeting.pitfalls?.length).toBeGreaterThan(0);

    const closer = guideDetailFor(card, 'closer')!;
    expect(closer.pitch).toBeTruthy();
    expect(closer.trigger).toBeUndefined();
    expect(closer.prerequisites).toBeUndefined();
    expect(closer.pitfalls).toBeUndefined();

    const store = guideDetailFor(card, 'store')!;
    expect(store.pitch).toBeUndefined();
    expect(store.trigger).toBeUndefined();
    expect(store.prerequisites).toBeUndefined();
    expect(store.pitfalls).toBeUndefined();
    expect(store.where).not.toBe('');
    expect(store.detail.length).toBeGreaterThan(0);
  });

  it('運営が設定する機能の「設定の場所」は、店舗管理者には見せない', () => {
    const card = GUIDE_CARDS.find((c) => c.id === 'auto-reminder')!;
    expect(card.setBy).toBe('operator');
    expect(guideDetailFor(card, 'store')!.where).toBe('');
    expect(guideDetailFor(card, 'closer')!.where).not.toBe('');
  });

  it('逆引き・早見表が指すカードは、すべて実在する', () => {
    const ids = new Set(GUIDE_CARDS.map((c) => c.id));
    for (const goal of GUIDE_GOALS) {
      expect(goal.cardIds.length, goal.id).toBeGreaterThan(0);
      for (const id of goal.cardIds) expect(ids.has(id), `${goal.id} → ${id}`).toBe(true);
    }
    for (const req of GUIDE_REQUESTS) {
      expect(req.cardIds.length, req.id).toBeGreaterThan(0);
      for (const id of req.cardIds) expect(ids.has(id), `${req.id} → ${id}`).toBe(true);
    }
    expect(new Set(GUIDE_GOALS.map((g) => g.id)).size).toBe(GUIDE_GOALS.length);
    expect(new Set(GUIDE_REQUESTS.map((r) => r.id)).size).toBe(GUIDE_REQUESTS.length);
  });

  it('逆引きは、その読み手に見えないカードを出さない', () => {
    const goals = [{ id: 'g1', label: 'テスト', cardIds: ['op-ranking', 'rsv-list'] }, { id: 'g2', label: '運営だけ', cardIds: ['op-ranking'] }];
    expect(guideGoalsFor('store', goals).map((g) => [g.goal.id, g.cards.map((c) => c.id)])).toEqual([['g1', ['rsv-list']]]);
    expect(guideGoalsFor('builder', goals).map((g) => g.cards.length)).toEqual([2, 1]);
    // 実際の逆引きは、店舗管理者・クローザーにもすべての項目が出る
    expect(guideGoalsFor('store').length).toBe(GUIDE_GOALS.length);
  });

  it('早見表は社内の人にだけ見せ、言葉で絞り込める', () => {
    expect(showsRequestTable('builder')).toBe(true);
    expect(showsRequestTable('meeting')).toBe(true);
    expect(showsRequestTable('closer')).toBe(false);
    expect(showsRequestTable('store')).toBe(false);
    expect(filterGuideRequests(GUIDE_REQUESTS, '').length).toBe(GUIDE_REQUESTS.length);
    expect(filterGuideRequests(GUIDE_REQUESTS, '決済').map((r) => r.id)).toEqual(['req-payment']);
    expect(Object.keys(GUIDE_VERDICT_LABELS).sort()).toEqual(['can', 'cannot', 'partial']);
  });

  it('「くわしく」の言葉でも検索できる', () => {
    expect(filterGuideCards(GUIDE_CARDS, { audience: 'builder', query: '合言葉' }).map((c) => c.id)).toContain('ops-digest');
  });

  it('金額（料金・プラン）は「くわしく」にも載せない', () => {
    for (const [id, d] of Object.entries(GUIDE_DETAILS)) {
      const text = [d.where, ...d.detail, ...(d.prerequisites ?? []), ...(d.pitfalls ?? []), d.pitch ?? '', d.trigger ?? ''].join(' ');
      expect(/¥\s?\d|月額|初期費用/.test(text), id).toBe(false);
    }
  });
});

describe('画面の画像', () => {
  const dir = path.join(process.cwd(), 'public', 'feature-guide');

  it('画像を付けたカードは実在し、画像のファイルが置いてある', () => {
    const ids = new Set(GUIDE_CARDS.map((c) => c.id));
    const used = new Set<string>();
    for (const [id, images] of Object.entries(GUIDE_IMAGES)) {
      expect(ids.has(id), id).toBe(true);
      expect(images.length, id).toBeGreaterThan(0);
      for (const image of images) {
        expect(image.src.startsWith('/feature-guide/') && image.src.endsWith('.webp'), id).toBe(true);
        expect(/^[a-z0-9-]+$/.test(path.basename(image.src, '.webp')), id).toBe(true);
        expect(image.alt.trim(), id).not.toBe('');
        expect(['phone', 'screen']).toContain(image.frame);
        const file = path.join(dir, path.basename(image.src));
        expect(fs.existsSync(file), image.src).toBe(true);
        // 1 枚 200KB まで（開いたときに重くならないように）
        expect(fs.statSync(file).size, image.src).toBeLessThan(200 * 1024);
        used.add(path.basename(image.src));
      }
    }
    // 使っていない画像を置きっぱなしにしない
    for (const name of fs.readdirSync(dir)) expect(used.has(name), name).toBe(true);
  });

  it('画像は、どの読み手にも同じものを見せる（その読み手に見えるカードのぶんだけ）', () => {
    for (const audience of ['builder', 'meeting', 'closer', 'store'] as const) {
      const data = buildGuideViewData(audience);
      for (const card of data.cards) expect(card.images, card.id).toEqual(GUIDE_IMAGES[card.id]);
      expect(data.cards.some((c) => (c.images?.length ?? 0) > 0)).toBe(true);
    }
  });

  it('画像の説明にも金額を載せない', () => {
    for (const [id, images] of Object.entries(GUIDE_IMAGES)) {
      for (const image of images) expect(/¥\s?\d|月額|初期費用/.test([image.alt, image.caption ?? ''].join(' ')), id).toBe(false);
    }
  });
});
