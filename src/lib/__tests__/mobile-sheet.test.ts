// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import fs from 'fs';
import path from 'path';
import MobileSheet, { SHEET_CLOSE_DRAG_PX } from '@/components/customers/MobileSheet';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: Root;
const Sheet = MobileSheet as unknown as React.ComponentType<Record<string, unknown>>;

async function render(props: Record<string, unknown>) {
  await act(async () => {
    root.render(React.createElement(Sheet, { open: true, onOpenChange: () => {}, title: '予約詳細', ...props }, React.createElement('p', null, '中身')));
  });
}
// ダイアログは body の直下に描かれる
const sheet = () => document.body.querySelector('[data-slot="mobile-sheet"]') as HTMLElement | null;
const header = () => document.body.querySelector('[data-slot="mobile-sheet-header"]') as HTMLElement;
const pointer = (type: string, clientY: number, target: Element = header()) => {
  const ev = new MouseEvent(type, { bubbles: true, clientY });
  Object.defineProperty(ev, 'pointerId', { value: 1 });
  return act(async () => {
    target.dispatchEvent(ev);
  });
};

beforeEach(() => {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  window.matchMedia = vi.fn().mockReturnValue({ matches: true }) as unknown as typeof window.matchMedia;
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
});

describe('MobileSheet（スマホでの開き方）', () => {
  it('何も指定しなければ全画面（入力の多い画面は今までどおり）', async () => {
    await render({});
    expect(sheet()?.getAttribute('data-presentation')).toBe('full');
    expect(sheet()?.className).toContain('max-md:top-0');
    expect(document.body.querySelector('[data-slot="mobile-sheet-handle"]')).toBeNull();
    expect(header().textContent).toContain('戻る');
  });

  it('sheet: 上を空けて上の角を丸め、つまみを出す。左のボタンは「閉じる」', async () => {
    const onOpenChange = vi.fn();
    await render({ presentation: 'sheet', onOpenChange });
    expect(sheet()?.getAttribute('data-presentation')).toBe('sheet');
    expect(sheet()?.className).toContain('max-md:top-[8dvh]');
    expect(sheet()?.className).toContain('max-md:rounded-t-3xl');
    expect(sheet()?.className).not.toContain('max-md:top-0');
    expect(document.body.querySelector('[data-slot="mobile-sheet-handle"]')).not.toBeNull();
    const close = Array.from(header().querySelectorAll('button')).find((b) => b.textContent?.trim() === '閉じる')!;
    await act(async () => close.click());
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it('sheet: 見出しを下に大きく引いて離すと閉じる。少しだけなら元に戻る', async () => {
    const onOpenChange = vi.fn();
    await render({ presentation: 'sheet', onOpenChange });

    await pointer('pointerdown', 100);
    await pointer('pointermove', 100 + SHEET_CLOSE_DRAG_PX - 30);
    expect(sheet()!.style.transform).toBe(`translateY(${SHEET_CLOSE_DRAG_PX - 30}px)`);
    await pointer('pointerup', 100 + SHEET_CLOSE_DRAG_PX - 30);
    expect(onOpenChange).not.toHaveBeenCalled();
    expect(sheet()!.style.transform).toBe('');

    await pointer('pointerdown', 100);
    await pointer('pointermove', 100 + SHEET_CLOSE_DRAG_PX + 40);
    await pointer('pointerup', 100 + SHEET_CLOSE_DRAG_PX + 40);
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it('sheet: 上へ引いても動かない。ボタンの上から始めたときは引かない', async () => {
    const onOpenChange = vi.fn();
    await render({ presentation: 'sheet', onOpenChange });
    await pointer('pointerdown', 200);
    await pointer('pointermove', 80);
    expect(sheet()!.style.transform).toBe('translateY(0px)');
    await pointer('pointerup', 80);

    const button = header().querySelector('button')!;
    await pointer('pointerdown', 100, button);
    await pointer('pointermove', 400);
    await pointer('pointerup', 400);
    expect(onOpenChange).not.toHaveBeenCalled();
  });

  it('全画面のとき・パソコンの幅では、引いても閉じない', async () => {
    const onOpenChange = vi.fn();
    await render({ onOpenChange });
    await pointer('pointerdown', 100);
    await pointer('pointermove', 400);
    await pointer('pointerup', 400);
    expect(onOpenChange).not.toHaveBeenCalled();

    window.matchMedia = vi.fn().mockReturnValue({ matches: false }) as unknown as typeof window.matchMedia;
    await render({ presentation: 'sheet', onOpenChange });
    await pointer('pointerdown', 100);
    await pointer('pointermove', 400);
    await pointer('pointerup', 400);
    expect(onOpenChange).not.toHaveBeenCalled();
  });

  it('動きと背景の決まりは、スマホの幅のシートにだけ付ける', () => {
    const css = fs.readFileSync(path.join(process.cwd(), 'src/app/globals.css'), 'utf8').replace(/\s+/g, ' ');
    expect(css).toContain('[data-slot="mobile-sheet"][data-presentation="sheet"][data-state="open"] { animation: admin-sheet-in');
    expect(css).toContain('[data-slot="dialog-overlay"]:has(+ [data-slot="mobile-sheet"][data-presentation="sheet"])');
  });
});
