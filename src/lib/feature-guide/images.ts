/**
 * 機能ガイドのカードに添える画面の画像（キー = カードの ID）
 *
 * - 画像は public/feature-guide/ に置く（WebP）。**見本のデータで撮ったものだけ**を置く
 *   （店舗名「ヘアサロン サンプル」・架空の名前と電話番号。実在のお客様・店舗の情報を写さない）
 * - すべてのカードには付けない。言葉だけでは伝わりにくい機能にしぼる（画面を変えたら撮り直しが要るため）
 * - 画面の見た目を変えたときは、その機能の画像を撮り直す
 */
import type { GuideImage } from './types';

const phone = (name: string, alt: string, caption?: string): GuideImage => ({ src: `/feature-guide/${name}.webp`, alt, caption, frame: 'phone' });
const screen = (name: string, alt: string, caption?: string): GuideImage => ({ src: `/feature-guide/${name}.webp`, alt, caption, frame: 'screen' });

export const GUIDE_IMAGES: Record<string, GuideImage[]> = {
  'form-menu': [phone('form-menu', '予約フォームのメニューを選ぶ画面', 'お客様の画面: カテゴリーを開いて、メニューとサブメニューを選びます')],
  'form-calendar-mode': [phone('form-calendar', '予約フォームの希望日時を選ぶ画面', 'お客様の画面: 空いている時間は 〇、埋まっている時間は ✕ で出ます')],
  'form-design': [screen('form-designs', '予約フォームのデザイン 3 種類を並べた画面', '左から 高級サロン風 / ポップ / アプリ風ステップ式（ほかに 標準・ブラッシュアップ・ミニマル・カード分割）')],
  'sv-form': [phone('survey-form', 'アンケートフォームの画面', 'お客様の画面: 選択式・自由記述・誕生日などを組み合わせて作れます')],
  'lot-instant': [phone('lottery-form', '抽選フォームの画面', 'お客様の画面: スクラッチを削ると、その場で結果が出ます')],
  'wall-board': [phone('wall-board', '寄せ書きのボードの画面', 'お客様の画面: 匿名の付箋が並びます。左上の絵文字は、お店からのスタンプです')],
  'lm-templates': [phone('line-flex', 'LINE のトーク画面に届くクーポンのカード', 'トーク画面での見え方（クーポン・キャンペーンのテンプレート）')],
  'rsv-calendar': [screen('admin-calendar', '管理画面のカレンダー（週の表示）', '管理画面: 色は予約の状態です。パソコンでは、予約をつかんで別の日時に動かせます')],
  'rsv-analytics': [screen('admin-analytics', '管理画面の予約の分析', '管理画面: 期間とフォームを選んで、予約数・キャンセル・売上を見ます')],
  'cus-list': [screen('admin-customers', '管理画面の顧客一覧', '管理画面: 名前・電話番号・タグで探せます。行を押すと右に顧客詳細が出ます（写っている名前・電話番号・内容は見本です）')],
  'chat-talk': [screen('admin-chat', '管理画面のトーク', '管理画面: 左に会話の一覧、まんなかに会話、右に顧客の情報が出ます')],
  'ops-digest': [screen('admin-report', '管理画面の月次レポート', '管理画面: 月ごとの 予約数・売上・リピート率・人気メニュー')],
};
