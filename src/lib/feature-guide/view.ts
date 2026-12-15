/**
 * 機能ガイドの「画面に渡す形」と、その上での絞り込み（純粋ロジック）
 *
 * - このファイルは内容（cards-*.ts / details-*.ts / lookup.ts）を読み込まない。
 *   画面の部品（FeatureGuideContent）はここだけを使うので、読み手に見せない欄
 *   （社内向けの注意・商談での伝え方・運営だけの分類・早見表）が、その読み手のブラウザに届かない
 * - 画面に渡す形（GuideViewData）は、サーバー側で buildGuideViewData(audience) が作る
 */
import type { StoreAdminOptionKey, StoreAdminTabId } from '@/lib/store-admin-tabs';
import type { GuideAudience, GuideCardDetail, GuideCategory, GuideCategoryId, GuideImage, GuideVerdict } from './types';

export interface GuideViewCard {
  id: string;
  category: GuideCategoryId;
  title: string;
  summary: string;
  can: string[];
  notes?: string[];
  /** こんな店舗に（見せない読み手のときは入れない） */
  fitFor?: string;
  /** 運営が設定する機能のときの注記（例: 「運営が設定」「設定は運営が行います」） */
  operatorNote?: string;
  /** 画面の画像（ある機能だけ） */
  images?: GuideImage[];
  /** その読み手に見せる欄だけにした「くわしく」 */
  detail: GuideCardDetail | null;
  storeTab?: StoreAdminTabId;
  storeOption?: StoreAdminOptionKey;
}

export interface GuideViewGoal {
  id: string;
  label: string;
  cardIds: string[];
}

export interface GuideViewRequest {
  id: string;
  request: string;
  verdict: GuideVerdict;
  verdictLabel: string;
  answer: string;
  cardIds: string[];
}

export interface GuideViewData {
  audience: GuideAudience;
  categories: GuideCategory[];
  cards: GuideViewCard[];
  goals: GuideViewGoal[];
  /** 対応できるかの早見表。見せない読み手のときは null */
  requests: GuideViewRequest[] | null;
  /** 「くわしく」を最初から開いて見せるか */
  detailOpenByDefault: boolean;
}

/** 検索の言葉を正規化（前後の空白を取り、英字は小文字に、全角の空白は半角に） */
export function normalizeGuideQuery(query: string): string[] {
  return query
    .replace(/　/g, ' ')
    .toLowerCase()
    .split(' ')
    .map((w) => w.trim())
    .filter(Boolean);
}

function viewCardText(card: GuideViewCard): string {
  const d = card.detail;
  return [card.title, card.summary, ...card.can, ...(card.notes ?? []), card.fitFor ?? '', ...(d ? [d.where, ...d.detail] : [])].join('\n').toLowerCase();
}

/** 分類・検索でカードを絞り込む（検索は、空白で区切った言葉をすべて含むカードだけ） */
export function filterViewCards(cards: GuideViewCard[], opts: { category?: GuideCategoryId | null; query?: string }): GuideViewCard[] {
  const words = normalizeGuideQuery(opts.query ?? '');
  return cards.filter((card) => {
    if (opts.category && card.category !== opts.category) return false;
    if (words.length === 0) return true;
    const text = viewCardText(card);
    return words.every((w) => text.includes(w));
  });
}

/** 分類ごとにまとめる（分類の並び順。カードの無い分類は返さない） */
export function groupViewCards(categories: GuideCategory[], cards: GuideViewCard[]): { category: GuideCategory; cards: GuideViewCard[] }[] {
  return categories.map((category) => ({ category, cards: cards.filter((c) => c.category === category.id) })).filter((g) => g.cards.length > 0);
}

/** 早見表を言葉で絞り込む（要望・答え方） */
export function filterViewRequests(requests: GuideViewRequest[], query: string): GuideViewRequest[] {
  const words = normalizeGuideQuery(query);
  if (words.length === 0) return requests;
  return requests.filter((r) => {
    const text = [r.request, r.answer].join(' ').toLowerCase();
    return words.every((w) => text.includes(w));
  });
}

// ---------------------------------------------------------------------------
// 店舗ごとの絞り込み（店舗管理者ページの「機能ガイド」タブ）
// ---------------------------------------------------------------------------

/** その店舗の店舗管理者に見えているタブと項目 */
export interface GuideStoreScope {
  tabs: StoreAdminTabId[];
  options: Partial<Record<StoreAdminOptionKey, boolean>>;
}

/** 「フォーム管理を表示」の項目。隠していても、フォームの機能そのものは店舗で使われている */
const FORM_MANAGEMENT_OPTIONS: StoreAdminOptionKey[] = ['reservation_forms', 'survey_forms', 'lottery_forms'];

export const GUIDE_OPERATOR_NOTE_FOR_STORE = '設定は運営が行います';

/**
 * その店舗で、カードをどう見せるか。
 * - own      … 店舗管理者の画面にその機能が出ている
 * - operator … フォームの機能で、タブは出ているが「フォーム管理」を隠している = 機能は使われているが、設定は運営が行う
 * - hidden   … その店舗の画面に出していない機能（載せない）
 * タブにも項目にもひも付かないカード（運営が設定する機能など）は、どの店舗にも載せる
 */
export function guideCardStoreState(card: Pick<GuideViewCard, 'storeTab' | 'storeOption'>, scope: GuideStoreScope): 'own' | 'operator' | 'hidden' {
  const tabOk = !card.storeTab || scope.tabs.includes(card.storeTab);
  if (card.storeOption) {
    if (!tabOk) return 'hidden';
    if (scope.options[card.storeOption] === true) return 'own';
    return card.storeTab && FORM_MANAGEMENT_OPTIONS.includes(card.storeOption) ? 'operator' : 'hidden';
  }
  return tabOk ? 'own' : 'hidden';
}

/**
 * 店舗管理者向けの内容を、その店舗で見えている機能だけにする。
 * - 載せないカードを外し、カードの無くなった分類・逆引きの項目も外す
 * - 「設定は運営が行う」扱いのカードは、設定の場所を出さず、注記を付ける
 */
export function scopeGuideViewData(data: GuideViewData, scope: GuideStoreScope): GuideViewData {
  const cards: GuideViewCard[] = [];
  for (const card of data.cards) {
    const state = guideCardStoreState(card, scope);
    if (state === 'hidden') continue;
    if (state === 'operator') {
      cards.push({ ...card, operatorNote: GUIDE_OPERATOR_NOTE_FOR_STORE, detail: card.detail ? { ...card.detail, where: '' } : null });
    } else if (scope.options.line_messages === true && card.category === 'line_messages' && card.operatorNote) {
      // 「LINE メッセージ」のタブを出している店舗では、店舗管理者も作れるので「設定は運営が行います」を付けない
      cards.push({ ...card, operatorNote: undefined });
    } else {
      cards.push(card);
    }
  }
  const ids = new Set(cards.map((c) => c.id));
  return {
    ...data,
    cards,
    categories: data.categories.filter((cat) => cards.some((c) => c.category === cat.id)),
    goals: data.goals.map((g) => ({ ...g, cardIds: g.cardIds.filter((id) => ids.has(id)) })).filter((g) => g.cardIds.length > 0),
  };
}
