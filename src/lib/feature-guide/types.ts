/**
 * 機能ガイド（このシステムで何ができるかをまとめた資料）の型
 *
 * - 内容は 1 か所（cards-*.ts）にだけ書き、読み手と深さで出し分ける
 * - 設計: docs/機能ガイドページ_構成案.md
 */
import type { StoreAdminOptionKey, StoreAdminTabId } from '@/lib/store-admin-tabs';

/** 読み手。closer = 商談担当 / builder = 構築担当 / meeting = ミーティング担当 / store = 店舗管理者 */
export type GuideAudience = 'closer' | 'builder' | 'meeting' | 'store';

export type GuideCategoryId =
  | 'form'
  | 'after_booking'
  | 'auto_message'
  | 'reservations'
  | 'customers'
  | 'surveys'
  | 'lotteries'
  | 'walls'
  | 'line_messages'
  | 'broadcasts'
  | 'rich_menu'
  | 'chat'
  | 'store_ops'
  | 'operator';

export interface GuideCategory {
  id: GuideCategoryId;
  label: string;
  /** 分類のひとこと説明 */
  description: string;
  /** true = 運営（社内）だけに見せる分類 */
  internal?: boolean;
}

/** だれが設定・操作するか。store = 店舗管理者もできる / operator = 運営が行う */
export type GuideSetBy = 'store' | 'operator';

/**
 * カードの「くわしく」の段と、読み手ごとの欄（details-*.ts にカードの ID をキーにして書く）
 */
export interface GuideCardDetail {
  /** 設定・操作の場所（画面に出ている名前で） */
  where: string;
  /** ③ くわしく: 細かい決まり */
  detail: string[];
  /** 始める前に必要なもの（構築担当・ミーティング担当に見せる） */
  prerequisites?: string[];
  /** つまずきやすい所（構築担当・ミーティング担当に見せる） */
  pitfalls?: string[];
  /** 商談での伝え方の下書き（クローザー・ミーティング担当に見せる） */
  pitch?: string;
  /** 提案のきっかけの下書き（ミーティング担当に見せる） */
  trigger?: string;
}

/**
 * カードに添える画面の画像（images.ts にカードの ID をキーにして書く）。
 * 画像は public/feature-guide/ に置く。**見本のデータで撮ったものだけ**（実在のお客様・店舗の情報を写さない）
 */
export interface GuideImage {
  /** サイト内のパス（/feature-guide/{名前}.webp） */
  src: string;
  /** 何が写っているか（画像が出ないとき・読み上げ用） */
  alt: string;
  /** 画像の下に出す説明 */
  caption?: string;
  /** phone = お客様のスマホの画面（縦長）/ screen = 管理画面（横長） */
  frame: 'phone' | 'screen';
}

/** 逆引き（やりたいことから機能を探す） */
export interface GuideGoal {
  id: string;
  /** お客様（店舗）の悩み・やりたいこと */
  label: string;
  /** 効く機能のカード ID（上から、まず見てほしい順） */
  cardIds: string[];
}

/** can = 設定でできる / partial = 条件つきで・一部できる / cannot = いまはできない（開発が必要） */
export type GuideVerdict = 'can' | 'partial' | 'cannot';

/** 対応できるかの早見表（よくある要望への答え。社内向け） */
export interface GuideRequest {
  id: string;
  /** 店舗から出る要望 */
  request: string;
  verdict: GuideVerdict;
  /** その場での答え方 */
  answer: string;
  cardIds: string[];
}

export interface GuideCard {
  id: string;
  category: GuideCategoryId;
  /** 画面に出ている名前と同じ言葉を使う */
  title: string;
  /** ① ひとことで（1〜2 文） */
  summary: string;
  /** ② できること */
  can: string[];
  /** ② できないこと・注意 */
  notes?: string[];
  /** ② こんな店舗に（クローザー・ミーティング担当に見せる） */
  fitFor?: string;
  setBy: GuideSetBy;
  /** 店舗管理者ページのどのタブの機能か（そのタブを表示している店舗にだけ出す。第 3 弾で使う） */
  storeTab?: StoreAdminTabId;
  /** 店舗管理者ページのどの項目の機能か（その項目を表示している店舗にだけ出す。第 3 弾で使う） */
  storeOption?: StoreAdminOptionKey;
}
