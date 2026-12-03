/**
 * 店舗管理者ページ（/{storeId}/admin）だけに効かせる決まりの目印
 *
 * - <html data-ui="store-admin"> を付け、CSS 側（globals.css）がそれを見る。
 *   ダイアログは body の直下に描かれるので、ページの中の要素ではなく <html> に付ける
 * - 前は「標準 / Material スタイル」を端末ごとに切り替えていた（スマホだけ色が変わっていた）。
 *   いまは 1 つの見た目にまとめ、切り替えは無い
 * - 初回の描画の前にも付けるため、同じ判定を src/app/layout.tsx のインラインスクリプトでも行う
 *   （isStoreAdminPath を変えたら UI_STYLE_INIT_SCRIPT も直す）
 */

export const STORE_ADMIN_UI = 'store-admin';

/** 前の「表示スタイル」の保存先。もう使わないので、開いたときに消す */
export const LEGACY_UI_STYLE_STORAGE_KEY = 'store_admin_ui_style';

/** 店舗管理者ページの URL か（/master-admin・/tenant/... は別の画面） */
export function isStoreAdminPath(pathname: string): boolean {
  if (pathname.startsWith('/master-admin') || pathname.startsWith('/tenant/')) return false;
  return /^\/[^/]+\/admin(\/|$)/.test(pathname);
}

/** <html> に目印を付ける */
export function applyStoreAdminUi(): void {
  if (typeof document === 'undefined') return;
  document.documentElement.setAttribute('data-ui', STORE_ADMIN_UI);
  try {
    window.localStorage.removeItem(LEGACY_UI_STYLE_STORAGE_KEY);
  } catch {
    // 保存先が使えない環境でも表示は変わらない
  }
}

/** 店舗管理者ページを離れるときに外す（ほかの管理画面に影響させない） */
export function clearStoreAdminUi(): void {
  if (typeof document === 'undefined') return;
  document.documentElement.removeAttribute('data-ui');
}

/**
 * 初回の描画の前に <html data-ui> を付けるインラインスクリプト（src/app/layout.tsx で使う）。
 * 店舗管理者ページ以外では何もしない。
 */
export const UI_STYLE_INIT_SCRIPT = `(function(){try{var p=location.pathname;if(!/^\\/[^/]+\\/admin(\\/|$)/.test(p)||p.indexOf('/master-admin')===0||p.indexOf('/tenant/')===0)return;document.documentElement.setAttribute('data-ui',${JSON.stringify(STORE_ADMIN_UI)});}catch(e){}})();`;
