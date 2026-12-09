import type { GuideGoal, GuideRequest } from './types';

/**
 * 逆引き（やりたいことから機能を探す）
 * 機能の名前を知らない人のための入口。cardIds は、まず見てほしい順
 */
export const GUIDE_GOALS: GuideGoal[] = [
  { id: 'no-show', label: '無断キャンセル・予約忘れを減らしたい', cardIds: ['auto-reminder', 'after-cancel-rules', 'after-confirm-cancel'] },
  { id: 'fill-openings', label: 'キャンセルで空いた枠を埋めたい', cardIds: ['after-waitlist', 'bc-openings'] },
  { id: 'repeat', label: 'リピートを増やしたい', cardIds: ['auto-follow', 'bc-automation', 'cus-chart'] },
  { id: 'dormant', label: '来なくなったお客様を呼び戻したい', cardIds: ['bc-automation', 'bc-segment', 'cus-analytics'] },
  { id: 'less-calls', label: '予約や変更の電話を減らしたい', cardIds: ['form-basic', 'after-change', 'after-confirm-cancel'] },
  { id: 'double-booking', label: '二重予約を防ぎたい', cardIds: ['form-calendar-mode', 'ops-gcal', 'ops-external-mail', 'form-menu-capacity'] },
  { id: 'nomination', label: 'スタッフの指名を受けたい', cardIds: ['form-staff', 'rsv-calendar'] },
  { id: 'new-friends', label: '友だちや新しいお客様を増やしたい', cardIds: ['lot-instant', 'rsv-sources', 'lm-keyword'] },
  { id: 'know-customers', label: 'お客様の悩みや好みを知りたい', cardIds: ['sv-form', 'lm-branch', 'sv-tags', 'form-custom-fields'] },
  { id: 'right-message', label: '合う人に合う内容を送りたい（通数を抑えたい）', cardIds: ['bc-segment', 'sv-tags', 'rm-rules', 'bc-settings'] },
  { id: 'handover', label: 'お客様の情報をスタッフ間で引き継ぎたい', cardIds: ['cus-chart', 'cus-detail', 'ops-digest'] },
  { id: 'numbers', label: '数字で振り返りたい', cardIds: ['rsv-analytics', 'ops-digest', 'bc-results', 'cus-analytics', 'sv-analytics'] },
  { id: 'ad-effect', label: 'チラシや SNS の効果を知りたい', cardIds: ['rsv-sources'] },
  { id: 'inquiries', label: 'LINE の問い合わせを見落としたくない', cardIds: ['chat-talk', 'chat-notify'] },
  { id: 'voices', label: 'お客様の声を集めたい', cardIds: ['wall-board', 'sv-form', 'sv-analytics'] },
  { id: 'line-look', label: '公式 LINE の見た目をよくしたい', cardIds: ['rm-create', 'lm-templates', 'form-design'] },
  { id: 'simple-screen', label: 'スタッフが迷わない管理画面にしたい', cardIds: ['ops-menu-visibility', 'ops-settings'] },
];

/**
 * 対応できるかの早見表（社内向け）
 * ミーティングの場で、よくある要望にすぐ答えるための一覧
 */
export const GUIDE_REQUESTS: GuideRequest[] = [
  {
    id: 'req-per-menu-limit',
    request: 'このメニューだけ、同じ時間に受ける件数を決めたい',
    verdict: 'can',
    answer: 'メニュー / オプションごとの枠数で設定できます。フォームの更新が必要です。',
    cardIds: ['form-menu-capacity'],
  },
  {
    id: 'req-staff-hours',
    request: 'スタッフごとに出勤の曜日や時間を変えたい',
    verdict: 'can',
    answer: 'スタッフごとの希望日時設定で、営業時間・休み・受付の期間を個別に決められます。',
    cardIds: ['form-staff'],
  },
  {
    id: 'req-temporary-day',
    request: '定休日や祝日に、この日だけ営業したい / この日だけ休みたい',
    verdict: 'can',
    answer: '営業する日は臨時営業日で登録します。休む日は、Google カレンダーにその日の予定を入れると受け付けなくなります。',
    cardIds: ['form-business-rules', 'ops-gcal'],
  },
  {
    id: 'req-price-range',
    request: '料金を「〜円から」「要相談」と出したい',
    verdict: 'can',
    answer: '料金の幅、または自由な文字での表示で対応できます。',
    cardIds: ['form-price-range'],
  },
  {
    id: 'req-change-by-customer',
    request: 'お客様に、自分で予約の日時やメニューを変えてほしい',
    verdict: 'can',
    answer: '公式 LINE で「予約を変更」と送ってもらえば変えられます。リッチメニューにボタンを置くと使ってもらいやすくなります。',
    cardIds: ['after-change', 'rm-actions'],
  },
  {
    id: 'req-waitlist',
    request: '満席のとき、キャンセル待ちを受けたい',
    verdict: 'can',
    answer: '空き待ちの設定を ON にします。お知らせに通数を使うことを伝えます。',
    cardIds: ['after-waitlist'],
  },
  {
    id: 'req-birthday',
    request: '誕生月のお客様にメッセージを送りたい',
    verdict: 'partial',
    answer: '自動配信でできますが、顧客に誕生日が入っている人だけが対象です。アンケートで誕生日を集めると、自動で顧客情報に入ります。',
    cardIds: ['bc-automation', 'sv-customer-fields'],
  },
  {
    id: 'req-other-sites',
    request: 'ホットペッパーなど、ほかのサイトの予約と重ならないようにしたい',
    verdict: 'partial',
    answer: 'ホットペッパーとエキテンは、予約通知メールから Google カレンダーに自動で入れられます。ほかのサイトは、そのサイトが Google カレンダーと連携できるかによります。',
    cardIds: ['ops-external-mail', 'ops-gcal'],
  },
  {
    id: 'req-notify-on-store-change',
    request: '店舗が予約を変更・キャンセルしたとき、お客様に自動で知らせたい',
    verdict: 'cannot',
    answer: 'いまは自動では知らせません。店舗から連絡してもらいます（トークを使っている店舗なら、トークから送れます）。',
    cardIds: ['rsv-list', 'chat-talk'],
  },
  {
    id: 'req-tickets',
    request: '回数券の残りの回数を管理したい',
    verdict: 'partial',
    answer: '店頭で売った回数券・通い放題の券を記録して、店舗が残りと期限を管理できます。お客様は公式 LINE で「回数券確認」と送ると残りを見られ、LINE の予約フォームで回数券を使って予約できます（予約した時点で 1 回減り、キャンセルで戻ります）。回数券をオンラインで買うことは、いまはできません。',
    cardIds: ['cus-tickets'],
  },
  {
    id: 'req-payment',
    request: '予約のときに事前決済をしたい / キャンセル料を自動で請求したい',
    verdict: 'cannot',
    answer: '決済の機能はありません。キャンセル料は金額の記録と表示までです。',
    cardIds: ['after-cancel-rules', 'form-stay'],
  },
  {
    id: 'req-staff-change-by-customer',
    request: 'お客様に、LINE で担当スタッフを変えてほしい',
    verdict: 'cannot',
    answer: 'LINE からは担当を変えられません。店舗が管理画面の予約の編集やカレンダーで変えます。',
    cardIds: ['after-change', 'rsv-calendar'],
  },
  {
    id: 'req-drag-on-phone',
    request: 'スマートフォンでも、カレンダーの予約をつかんで動かしたい',
    verdict: 'can',
    answer: '予約の帯を長押ししてから動かすと、別の日時に移せます。所要時間を変えるときは「予約内容を編集」から変えます。',
    cardIds: ['rsv-calendar'],
  },
  {
    id: 'req-delete-bad-notes',
    request: '寄せ書きの、評価の低い付箋を消したい',
    verdict: 'cannot',
    answer: '消せるのは規約違反の付箋だけです。導入の前に伝えておきます。',
    cardIds: ['wall-moderation'],
  },
  {
    id: 'req-hide-features',
    request: 'スタッフには、予約の一覧だけを見せたい',
    verdict: 'can',
    answer: '「店舗管理者に表示するメニュー」で、タブや項目を隠せます（運営が設定します）。',
    cardIds: ['ops-menu-visibility'],
  },
  {
    id: 'req-room-calendar',
    request: '部屋や設備ごとに、予約を別々のカレンダーで管理したい',
    verdict: 'partial',
    answer: 'フォームを部屋ごとに分ければ、フォームごとの Google カレンダーで管理できます。店舗が自分の Google アカウントで連携していることが条件です。',
    cardIds: ['form-form-calendar'],
  },
  {
    id: 'req-reminder-text',
    request: 'リマインダーの文章や送る時間を変えたい',
    verdict: 'can',
    answer: '文章・何日前か・時刻を変えられます（運営が設定します）。当日・直前のお知らせも足せ、それぞれ別の文面にできます。画像やボタンを入れたカードにもできます。',
    cardIds: ['auto-reminder'],
  },
  {
    id: 'req-sheet',
    request: 'アンケートの回答を、スプレッドシートで見たい',
    verdict: 'can',
    answer: '自動で転記できます。最初に、シートの共有の設定が必要です。',
    cardIds: ['sv-sheets'],
  },
  {
    id: 'req-vip-menu',
    request: '常連のお客様にだけ、別のリッチメニューを出したい',
    verdict: 'partial',
    answer: 'お客様ごとの切り替えでできます。チャネルシークレットの登録が必要です。',
    cardIds: ['rm-rules', 'op-line-signature'],
  },
];
