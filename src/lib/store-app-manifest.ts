/**
 * 店舗管理者ページをスマホのホーム画面に追加するための設定（Web アプリ マニフェスト）。純粋ロジック
 * - 追加したアイコンを押すと、その店舗の管理画面（/{storeId}/admin）が、アドレスバーの無い画面で開く
 * - 通知を端末に直接届ける機能（プッシュ通知）は入れていない（お知らせは LINE / メールで送る）
 */

export const STORE_APP_ICONS = [
  { src: '/app-icons/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
  { src: '/app-icons/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
  { src: '/app-icons/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
];

/** ホーム画面のアイコンの下に出る名前（長い店舗名は切る） */
export function storeAppShortName(name: string | null | undefined): string {
  const n = (name || '').trim();
  if (!n) return '予約管理';
  return n.length > 12 ? `${n.slice(0, 11)}…` : n;
}

export function storeAppManifestUrl(storeId: string): string {
  return `/api/stores/${storeId}/app-manifest`;
}

export function buildStoreAppManifest(storeId: string, name: string | null | undefined) {
  const full = (name || '').trim();
  return {
    name: full ? `${full} 予約管理` : '予約管理',
    short_name: storeAppShortName(name),
    start_url: `/${storeId}/admin`,
    scope: `/${storeId}/`,
    id: `/${storeId}/admin`,
    display: 'standalone' as const,
    background_color: '#f5f5f4',
    theme_color: '#f5f5f4',
    lang: 'ja',
    icons: STORE_APP_ICONS,
  };
}
