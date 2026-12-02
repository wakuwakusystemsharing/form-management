/**
 * 機能ガイドの内容と、読み手・分類・検索での絞り込み（純粋ロジック）
 *
 * 設計: docs/機能ガイドページ_構成案.md
 * 機能を足したら、対応するカードを cards-*.ts に足す
 */
import { ENGAGE_GUIDE_CARDS } from './cards-engage';
import { FORM_GUIDE_CARDS } from './cards-form';
import { MANAGE_GUIDE_CARDS } from './cards-manage';
import { OPS_GUIDE_CARDS } from './cards-ops';
import { ENGAGE_GUIDE_DETAILS } from './details-engage';
import { FORM_GUIDE_DETAILS } from './details-form';
import { MANAGE_GUIDE_DETAILS } from './details-manage';
import { OPS_GUIDE_DETAILS } from './details-ops';
import { GUIDE_GOALS } from './lookup';
import type { GuideAudience, GuideCard, GuideCardDetail, GuideCategory, GuideCategoryId, GuideGoal, GuideRequest, GuideVerdict } from './types';

export type { GuideAudience, GuideCard, GuideCardDetail, GuideCategory, GuideCategoryId, GuideGoal, GuideRequest, GuideSetBy, GuideVerdict } from './types';
export { GUIDE_GOALS, GUIDE_REQUESTS } from './lookup';

export const GUIDE_CATEGORIES: GuideCategory[] = [
  { id: 'form', label: '予約フォーム', description: 'お客様が予約するフォームの作り方と、聞ける内容・日時の選び方' },
  { id: 'after_booking', label: '予約のあと', description: 'お客様が LINE で自分の予約を確認・キャンセル・変更する機能' },
  { id: 'auto_message', label: '自動で送るメッセージ', description: 'リマインダーやお礼を、決まったタイミングで自動で送る機能' },
  { id: 'reservations', label: '予約管理', description: '入った予約を見る・直す・数字で振り返る機能' },
  { id: 'customers', label: '顧客管理', description: 'お客様の情報と履歴をためて、次の来店に生かす機能' },
  { id: 'surveys', label: 'アンケート', description: '問診や感想を集めて、顧客情報や配信に生かす機能' },
  { id: 'lotteries', label: '抽選', description: 'スクラッチやガチャで、来店や友だち追加のきっかけを作る機能' },
  { id: 'walls', label: '寄せ書き', description: 'お客様の声が匿名で集まる掲示板' },
  { id: 'line_messages', label: 'LINE メッセージ', description: '画像とボタンの付いたカード型のメッセージと、その自動応答' },
  { id: 'broadcasts', label: '配信', description: '条件に合うお客様にだけメッセージを送る機能' },
  { id: 'rich_menu', label: 'リッチメニュー', description: '公式 LINE のトーク画面の下に出るメニュー' },
  { id: 'chat', label: 'トーク', description: 'お客様との 1 対 1 のやり取り' },
  { id: 'store_ops', label: '店舗の運営まわり', description: '毎日の確認・カレンダー連携・画面の出し分けなど' },
  { id: 'operator', label: '運営だけができること', description: '複数の店舗をまとめて管理する、運営（社内）向けの機能', internal: true },
];

export const GUIDE_AUDIENCES: { id: GuideAudience; label: string; description: string }[] = [
  { id: 'builder', label: '構築担当', description: 'すべての機能と、だれが設定するかを表示します' },
  { id: 'meeting', label: 'ミーティング担当', description: '提案に使えるよう、向いている店舗も表示します' },
  { id: 'closer', label: 'クローザー', description: '商談の前に、できること・できないことをつかむための表示です' },
  { id: 'store', label: '店舗管理者', description: '店舗の方に見せる内容だけを表示します' },
];

export const GUIDE_CARDS: GuideCard[] = [...FORM_GUIDE_CARDS, ...MANAGE_GUIDE_CARDS, ...ENGAGE_GUIDE_CARDS, ...OPS_GUIDE_CARDS];

/** カードの「くわしく」の段（キー = カードの ID） */
export const GUIDE_DETAILS: Record<string, GuideCardDetail> = {
  ...FORM_GUIDE_DETAILS,
  ...MANAGE_GUIDE_DETAILS,
  ...ENGAGE_GUIDE_DETAILS,
  ...OPS_GUIDE_DETAILS,
};

export const GUIDE_VERDICT_LABELS: Record<GuideVerdict, string> = {
  can: '設定でできる',
  partial: '条件つきでできる',
  cannot: 'いまはできない',
};

const INTERNAL_CATEGORY_IDS =new Set<GuideCategoryId>(GUIDE_CATEGORIES.filter((c) => c.internal).map((c) => c.id));

/** その読み手に「運営だけができること」を見せるか（社内で構築・ミーティングをする人だけ） */
export function showsInternalCards(audience: GuideAudience): boolean {
  return audience === 'builder' || audience === 'meeting';
}

/** その読み手に「こんな店舗に」を見せるか（提案する側の人だけ） */
export function showsFitFor(audience: GuideAudience): boolean {
  return audience !== 'store';
}

/** その読み手に見せる分類 */
export function guideCategoriesFor(audience: GuideAudience): GuideCategory[] {
  return GUIDE_CATEGORIES.filter((c) => !c.internal || showsInternalCards(audience));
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

function cardText(card: GuideCard): string {
  const detail = GUIDE_DETAILS[card.id];
  return [card.title, card.summary, ...card.can, ...(card.notes ?? []), card.fitFor ?? '', ...(detail ? [detail.where, ...detail.detail] : [])].join('\n').toLowerCase();
}

/**
 * 読み手・分類・検索でカードを絞り込む。
 * 検索は、空白で区切った言葉をすべて含むカードだけを返す（名前・ひとこと・できること・注意・向いている店舗・設定の場所・くわしく）
 */
export function filterGuideCards(
  cards: GuideCard[],
  opts: { audience: GuideAudience; category?: GuideCategoryId | null; query?: string }
): GuideCard[] {
  const words = normalizeGuideQuery(opts.query ?? '');
  return cards.filter((card) => {
    if (INTERNAL_CATEGORY_IDS.has(card.category) && !showsInternalCards(opts.audience)) return false;
    if (opts.category && card.category !== opts.category) return false;
    if (words.length === 0) return true;
    const text = cardText(card);
    return words.every((w) => text.includes(w));
  });
}

/** 分類ごとにまとめる（分類の並び順。カードの無い分類は返さない） */
export function groupGuideCards(cards: GuideCard[]): { category: GuideCategory; cards: GuideCard[] }[] {
  return GUIDE_CATEGORIES.map((category) => ({ category, cards: cards.filter((c) => c.category === category.id) })).filter((g) => g.cards.length > 0);
}

/**
 * その読み手に見せる「くわしく」の欄だけを残す。
 * - 設定の場所: 店舗管理者には、店舗が自分で操作できる機能のときだけ
 * - 始める前に必要なもの・つまずきやすい所: 構築担当・ミーティング担当
 * - 商談での伝え方: クローザー・ミーティング担当 / 提案のきっかけ: ミーティング担当
 */
export function guideDetailFor(card: GuideCard, audience: GuideAudience): GuideCardDetail | null {
  const detail = GUIDE_DETAILS[card.id];
  if (!detail) return null;
  const internal = showsInternalCards(audience);
  return {
    where: audience === 'store' && card.setBy === 'operator' ? '' : detail.where,
    detail: detail.detail,
    prerequisites: internal ? detail.prerequisites : undefined,
    pitfalls: internal ? detail.pitfalls : undefined,
    pitch: audience === 'closer' || audience === 'meeting' ? detail.pitch : undefined,
    trigger: audience === 'meeting' ? detail.trigger : undefined,
  };
}

/** その読み手に「対応できるかの早見表」を見せるか（社内で構築・ミーティングをする人だけ） */
export function showsRequestTable(audience: GuideAudience): boolean {
  return showsInternalCards(audience);
}

/** 逆引きを、その読み手に見えるカードだけにして返す（見えるカードが 1 枚も無い項目は出さない） */
export function guideGoalsFor(audience: GuideAudience, goals: GuideGoal[] = GUIDE_GOALS): { goal: GuideGoal; cards: GuideCard[] }[] {
  const visible = new Map(filterGuideCards(GUIDE_CARDS, { audience }).map((c) => [c.id, c]));
  return goals
    .map((goal) => ({ goal, cards: goal.cardIds.map((id) => visible.get(id)).filter((c): c is GuideCard => !!c) }))
    .filter((g) => g.cards.length > 0);
}

/** 早見表を言葉で絞り込む（要望・答え方） */
export function filterGuideRequests(requests: GuideRequest[], query: string): GuideRequest[] {
  const words = normalizeGuideQuery(query);
  if (words.length === 0) return requests;
  return requests.filter((r) => {
    const text = [r.request, r.answer].join(' ').toLowerCase();
    return words.every((w) => text.includes(w));
  });
}
