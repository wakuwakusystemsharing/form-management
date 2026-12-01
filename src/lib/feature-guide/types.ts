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
