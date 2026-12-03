/**
 * 店舗管理者ページの一覧（予約・顧客・アンケート）で、
 * 「切り替え」と「検索・絞り込み」をスクロールしても上に残すためのクラス
 *
 * - 見た目は globals.css の `.admin-sticky` / `.admin-sticky-tabs` / `.admin-sticky-tools`
 *   （スマホ・タブレットの幅 = 1023px 以下でだけ効く。パソコン幅は今までどおり）
 * - **右に詳細の欄を出す幅（部品の横幅が 960px 以上）では付けない**。
 *   右の欄も上に貼り付くので、両方を貼り付けると、欄の上が切り替えの下に隠れる
 */

/** 上の段: 「予約一覧 / フォーム / 分析」などの切り替え */
export function stickyTabsClass(sticky: boolean): string {
  return sticky ? 'admin-sticky admin-sticky-tabs mb-4' : 'mb-4';
}

/** 下の段: 検索・絞り込み（縦に並べる入れ物。あいだは gap で空ける） */
export function stickyToolsClass(sticky: boolean, extra = ''): string {
  const base = `mb-3 flex flex-col gap-3${extra ? ` ${extra}` : ''}`;
  return sticky ? `admin-sticky admin-sticky-tools ${base}` : base;
}

/** 上の段（切り替え）を出していない画面で、下の段をいちばん上に貼り付ける */
export const STICKY_TOOLS_ALONE = { '--admin-tools-top': '0px' } as React.CSSProperties;
