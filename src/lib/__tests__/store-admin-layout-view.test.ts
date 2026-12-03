// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import fs from 'fs';
import path from 'path';

const nav = vi.hoisted(() => ({ tab: 'reservations', push: vi.fn(), replace: vi.fn() }));
vi.mock('next/navigation', () => ({
  useSearchParams: () => ({ get: (key: string) => (key === 'tab' ? nav.tab : null) }),
  useRouter: () => ({ push: nav.push, replace: nav.replace }),
}));

import StoreAdminLayout from '@/components/StoreAdminLayout';
import { isStoreAdminPath, UI_STYLE_INIT_SCRIPT, STORE_ADMIN_UI, LEGACY_UI_STYLE_STORAGE_KEY } from '@/lib/ui-style';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: Root;

const Layout = StoreAdminLayout as unknown as React.ComponentType<Record<string, unknown>>;

async function render(props: Record<string, unknown> = {}) {
  await act(async () => {
    root.render(React.createElement(Layout, { storeId: 'st0001', storeName: 'ヘアサロン サンプル', ...props }, React.createElement('div', { 'data-slot': 'content' }, '中身')));
  });
}
const q = (sel: string) => container.querySelector(sel) as HTMLElement | null;
async function scrollMain(top: number) {
  const main = q('main') as HTMLElement;
  await act(async () => {
    main.scrollTop = top;
    main.dispatchEvent(new Event('scroll', { bubbles: true }));
  });
}

beforeEach(() => {
  nav.tab = 'reservations';
  nav.push.mockClear();
  nav.replace.mockClear();
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
});

describe('店舗管理者ページだけの決まりの目印', () => {
  it('店舗管理者ページの URL だけを対象にする', () => {
    expect(isStoreAdminPath('/abc123/admin')).toBe(true);
    expect(isStoreAdminPath('/abc123/admin/lottery-scan')).toBe(true);
    expect(isStoreAdminPath('/master-admin')).toBe(false);
    expect(isStoreAdminPath('/tenant/acme/admin')).toBe(false);
    expect(isStoreAdminPath('/tenant/acme/admin/abc123')).toBe(false);
    expect(isStoreAdminPath('/abc123/reservations')).toBe(false);
    expect(isStoreAdminPath('/home')).toBe(false);
  });

  it('初回の描画の前のスクリプトも、同じ URL にだけ目印を付ける', () => {
    const run = (pathname: string) => {
      document.documentElement.removeAttribute('data-ui');
      new Function('location', UI_STYLE_INIT_SCRIPT)({ pathname });
      return document.documentElement.getAttribute('data-ui');
    };
    expect(run('/abc123/admin')).toBe(STORE_ADMIN_UI);
    expect(run('/tenant/acme/admin')).toBeNull();
    expect(run('/master-admin')).toBeNull();
    expect(run('/home')).toBeNull();
  });

  it('画面を出しているあいだだけ <html> に目印が付き、前の表示スタイルの保存値は消える', async () => {
    window.localStorage.setItem(LEGACY_UI_STYLE_STORAGE_KEY, 'm3e');
    await render();
    expect(document.documentElement.getAttribute('data-ui')).toBe(STORE_ADMIN_UI);
    expect(window.localStorage.getItem(LEGACY_UI_STYLE_STORAGE_KEY)).toBeNull();
    await act(async () => root.unmount());
    expect(document.documentElement.getAttribute('data-ui')).toBeNull();
    root = createRoot(container);
  });

  it('前のスタイル（M3E）の決まりが CSS に残っていない', () => {
    const css = fs.readFileSync(path.join(process.cwd(), 'src/app/globals.css'), 'utf8');
    expect(css).not.toContain('m3e');
    expect(css).not.toContain('--md-');
    expect(css).toContain('html[data-ui="store-admin"] [data-slot="dialog-content"]');
    expect(css).toContain('html[data-ui="store-admin"] [data-slot="loading"]');
    // 主なボタンは黒: 色を直に上書きせず、ボタンの中だけ --primary を差し替える
    const flat = css.replace(/\s+/g, ' ');
    expect(flat).toContain('html[data-ui="store-admin"] [data-slot="button"][data-variant="default"], html[data-ui="store-admin"] [data-slot="fab"] { --primary:');
  });
});

describe('スマホの上の帯', () => {
  it('最初は店舗名だけ。スクロールすると、いまの画面の名前が入る', async () => {
    await render();
    const bar = q('[data-slot="admin-topbar"]')!;
    const title = q('[data-slot="admin-topbar-title"]')!;
    expect(bar.textContent).toContain('ヘアサロン サンプル');
    expect(title.textContent).toBe('予約管理');
    expect(bar.getAttribute('data-scrolled')).toBe('false');
    expect(title.getAttribute('aria-hidden')).toBe('true');

    await scrollMain(30);
    expect(bar.getAttribute('data-scrolled')).toBe('false');
    await scrollMain(120);
    expect(bar.getAttribute('data-scrolled')).toBe('true');
    expect(title.hasAttribute('aria-hidden')).toBe(false);
    await scrollMain(0);
    expect(bar.getAttribute('data-scrolled')).toBe('false');
  });

  it('別の画面に移ると、いちばん上に戻り、名前も入れ替わる', async () => {
    await render();
    await scrollMain(300);
    expect(q('[data-slot="admin-topbar"]')!.getAttribute('data-scrolled')).toBe('true');

    nav.tab = 'customers';
    await render();
    expect((q('main') as HTMLElement).scrollTop).toBe(0);
    expect(q('[data-slot="admin-topbar"]')!.getAttribute('data-scrolled')).toBe('false');
    expect(q('[data-slot="admin-topbar-title"]')!.textContent).toBe('顧客管理');
  });
});

describe('下のメニュー', () => {
  it('いまの画面に印が付き、押すとその画面へ移る', async () => {
    await render();
    const buttons = Array.from(container.querySelectorAll('[data-slot="admin-bottom-nav"] button')) as HTMLButtonElement[];
    expect(buttons.map((b) => b.textContent)).toEqual(['ホーム', '予約', '顧客', 'アンケート', 'その他']);
    const current = buttons.filter((b) => b.getAttribute('aria-current') === 'page');
    expect(current.map((b) => b.textContent)).toEqual(['予約']);

    await act(async () => buttons[2].click());
    expect(nav.push).toHaveBeenCalledWith('/st0001/admin?tab=customers');
  });
});
