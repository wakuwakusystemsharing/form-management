/**
 * カレンダーの帯をつかんで動かすときの、ポインターの扱い（マウスとタッチで共通）
 *
 * - マウス: 押したまま DRAG_THRESHOLD_PX 動かすと始まる（押しただけならクリック）
 * - タッチ: LONG_PRESS_MS のあいだ動かさずに押し続けると始まる（すぐ動かしたときは、画面のスクロール）
 * - 始まったあとは、画面のスクロール（attachTouchDragGuard を入れ物に付けておく）・文字の選択・長押しのメニューを止める。画面の上下の端に寄せると、中身が自動で送られる
 * - Esc・ポインターの取り消しでやめる
 */

import { DRAG_THRESHOLD_PX } from '@/lib/reservation-calendar';

/** タッチ: これだけ押し続けるとドラッグを始める */
export const LONG_PRESS_MS = 350;
/** タッチ: 長押しのあいだにこれより動いたら、スクロールとして扱う */
export const LONG_PRESS_MOVE_PX = 10;
/** 画面の端からこの幅に入ると、自動で送る */
const AUTO_SCROLL_EDGE_PX = 56;
const AUTO_SCROLL_STEP_PX = 14;

/** タッチでのドラッグ中か（ドラッグ中は、指の動きで画面をスクロールさせない） */
let touchDragActive = false;

/**
 * カレンダーの入れ物に付けておく見張り。タッチでのドラッグ中だけ、指の動きによるスクロールを止める。
 * ブラウザは「スクロールを止められるか」を指を置いた時点で決めるので、ドラッグが始まってから付けるのでは間に合わない
 */
export function attachTouchDragGuard(el: HTMLElement): () => void {
  const onTouchMove = (te: TouchEvent) => {
    if (touchDragActive && te.cancelable) te.preventDefault();
  };
  el.addEventListener('touchmove', onTouchMove, { passive: false });
  return () => el.removeEventListener('touchmove', onTouchMove);
}

export interface DragSessionOptions {
  /** ドラッグが始まったとき */
  onStart?: () => void;
  /** 動かしているあいだ（画面の上の位置） */
  onMove: (x: number, y: number) => void;
  /** 終わったとき。dropped = 指・ボタンを離して終わった（false = やめた）。始まる前に離したときは呼ばない */
  onEnd: (dropped: boolean) => void;
  /** ドラッグ中のマウスの形 */
  cursor?: string;
}

/** 縦にスクロールできる、いちばん近い親 */
function scrollParent(el: HTMLElement | null): HTMLElement | null {
  for (let cur = el?.parentElement ?? null; cur; cur = cur.parentElement) {
    const style = window.getComputedStyle(cur);
    if ((style.overflowY === 'auto' || style.overflowY === 'scroll') && cur.scrollHeight > cur.clientHeight + 1) return cur;
  }
  return null;
}

/** pointerdown から呼ぶ。マウスの左ボタンとタッチ・ペンだけを扱う */
export function startDragSession(e: { pointerType: string; button: number; clientX: number; clientY: number; pointerId: number; currentTarget: HTMLElement }, options: DragSessionOptions): void {
  const touch = e.pointerType !== 'mouse';
  if (!touch && e.button !== 0) return;
  const source = e.currentTarget;
  const pointerId = e.pointerId;
  const startX = e.clientX;
  const startY = e.clientY;
  let lastX = startX;
  let lastY = startY;
  let active = false;
  let done = false;
  let pressTimer: number | null = null;
  let scrollTimer: number | null = null;
  const scroller = scrollParent(source);

  const activate = () => {
    if (active || done) return;
    active = true;
    document.body.style.userSelect = 'none';
    document.body.style.setProperty('-webkit-user-select', 'none');
    document.body.style.setProperty('-webkit-touch-callout', 'none');
    document.body.style.cursor = options.cursor || 'grabbing';
    if (touch) {
      touchDragActive = true;
      try {
        navigator.vibrate?.(12);
      } catch {
        // 振動に対応していない端末
      }
    }
    options.onStart?.();
    options.onMove(lastX, lastY);
  };

  const autoScroll = () => {
    if (!scroller) return;
    const rect = scroller.getBoundingClientRect();
    const step = lastY < rect.top + AUTO_SCROLL_EDGE_PX ? -AUTO_SCROLL_STEP_PX : lastY > rect.bottom - AUTO_SCROLL_EDGE_PX ? AUTO_SCROLL_STEP_PX : 0;
    if (step === 0) return;
    const before = scroller.scrollTop;
    scroller.scrollTop = before + step;
    if (scroller.scrollTop !== before) options.onMove(lastX, lastY);
  };

  const cleanup = () => {
    done = true;
    touchDragActive = false;
    if (pressTimer !== null) window.clearTimeout(pressTimer);
    if (scrollTimer !== null) window.clearInterval(scrollTimer);
    window.removeEventListener('pointermove', onMove);
    window.removeEventListener('pointerup', onUp);
    window.removeEventListener('pointercancel', onCancel);
    window.removeEventListener('keydown', onKey);
    document.removeEventListener('contextmenu', onContextMenu);
    document.body.style.userSelect = '';
    document.body.style.removeProperty('-webkit-user-select');
    document.body.style.removeProperty('-webkit-touch-callout');
    document.body.style.cursor = '';
  };
  const finish = (dropped: boolean) => {
    const wasActive = active;
    cleanup();
    if (wasActive) options.onEnd(dropped);
  };

  const onMove = (me: PointerEvent) => {
    if (me.pointerId !== pointerId) return;
    lastX = me.clientX;
    lastY = me.clientY;
    if (!active) {
      const moved = Math.hypot(lastX - startX, lastY - startY);
      if (touch) {
        // 長押しになる前に動いた = スクロール。ドラッグにはしない
        if (moved > LONG_PRESS_MOVE_PX) cleanup();
        return;
      }
      if (moved < DRAG_THRESHOLD_PX) return;
      activate();
      return;
    }
    options.onMove(lastX, lastY);
  };
  const onUp = (me: PointerEvent) => {
    if (me.pointerId === pointerId) finish(true);
  };
  const onCancel = (me: PointerEvent) => {
    if (me.pointerId === pointerId) finish(false);
  };
  const onKey = (ke: KeyboardEvent) => {
    if (ke.key === 'Escape') finish(false);
  };
  // 長押しのメニュー（コピー・画像を保存 など）を出さない
  const onContextMenu = (ce: Event) => {
    if (touch) ce.preventDefault();
  };

  window.addEventListener('pointermove', onMove);
  window.addEventListener('pointerup', onUp);
  window.addEventListener('pointercancel', onCancel);
  window.addEventListener('keydown', onKey);
  document.addEventListener('contextmenu', onContextMenu);
  if (touch) {
    pressTimer = window.setTimeout(activate, LONG_PRESS_MS);
  }
  scrollTimer = window.setInterval(() => {
    if (active) autoScroll();
  }, 40);
}
