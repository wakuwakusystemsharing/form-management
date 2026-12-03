'use client';

import * as React from 'react';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { ChevronLeft } from 'lucide-react';
import { cn } from '@/lib/utils';

interface MobileSheetProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  /** スクリーンリーダー向けの説明（画面には出さない） */
  description?: string;
  /** ヘッダー左のボタン（既定: ‹ 戻る = 閉じる） */
  leftLabel?: string;
  onLeftClick?: () => void;
  /** ヘッダー右（⋯ メニューなど） */
  headerRight?: React.ReactNode;
  /** 下部固定バー（保存ボタンなど）。指定時はスマホで sticky bottom に固定 */
  footer?: React.ReactNode;
  /**
   * スマホでの開き方。full = 全画面（既定。入力の多い画面はこちら）/ sheet = 下からのシート
   * （見るだけの詳細。一覧が上に少し見えたままになり、見出しを下に引くと閉じる）。パソコンはどちらも同じダイアログ
   */
  presentation?: 'full' | 'sheet';
  /** PC 表示時の最大幅 */
  desktopClassName?: string;
  children: React.ReactNode;
}

/**
 * 顧客管理用の全画面シート。
 * - スマホ（< 768px）: 画面いっぱい（100dvh）、角丸なし、固定ヘッダー + 任意の下部固定バー。
 *   presentation="sheet" のときは、下からのシート（上を少し空け、上の角を丸める。動きと背景の濃さは globals.css）
 * - PC: 従来の中央ダイアログ
 * レイアウトは Tailwind クラスで制御する。
 * 店舗管理者ページの「スマホのダイアログは全画面」の余白は data-slot="mobile-sheet" で打ち消す（globals.css）。
 */
/** 下からのシートを、この量より下へ引いて離すと閉じる */
export const SHEET_CLOSE_DRAG_PX = 90;

/** 下からのシートになる幅か（md 未満。CSS の max-md と同じ境目） */
function isSheetWidth(): boolean {
  if (typeof window === 'undefined') return false;
  if (typeof window.matchMedia !== 'function') return true;
  return window.matchMedia('(max-width: 767px)').matches;
}

export default function MobileSheet({
  open,
  onOpenChange,
  title,
  description,
  leftLabel = '戻る',
  onLeftClick,
  headerRight,
  footer,
  presentation = 'full',
  desktopClassName = 'md:max-w-4xl',
  children,
}: MobileSheetProps) {
  const sheet = presentation === 'sheet';
  const contentRef = React.useRef<HTMLDivElement>(null);
  const drag = React.useRef<{ startY: number; dy: number } | null>(null);

  // 下からのシート: 見出しを下に引くと閉じる（スマホの幅だけ。ボタンの上から始めたときは引かない）
  const onHeaderPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!sheet || !isSheetWidth()) return;
    if ((e.target as HTMLElement).closest('button, a, input, select, textarea, [role="menuitem"]')) return;
    drag.current = { startY: e.clientY, dy: 0 };
    e.currentTarget.setPointerCapture?.(e.pointerId);
  };
  const onHeaderPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!drag.current) return;
    drag.current.dy = Math.max(0, e.clientY - drag.current.startY);
    const el = contentRef.current;
    if (el) {
      el.style.transition = 'none';
      el.style.transform = `translateY(${drag.current.dy}px)`;
    }
  };
  const endDrag = () => {
    const state = drag.current;
    if (!state) return;
    drag.current = null;
    const el = contentRef.current;
    if (state.dy >= SHEET_CLOSE_DRAG_PX) {
      // 引いた位置のまま、閉じる動き（下へ帰る）に渡す
      onOpenChange(false);
      return;
    }
    if (el) {
      el.style.transition = 'transform 200ms ease';
      el.style.transform = '';
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        ref={contentRef}
        data-slot="mobile-sheet"
        data-presentation={presentation}
        className={cn(
          'store-admin-bg bg-gray-50 p-0 gap-0 flex flex-col overflow-hidden',
          // スマホ: 全画面
          // 高さは top/bottom の両端固定で決める（100dvh 固定だとブラウザ UI の出入りで下に隙間が出る）
          'max-md:bottom-0 max-md:left-0 max-md:right-0 max-md:h-auto max-md:max-h-none max-md:w-full max-md:max-w-none max-md:translate-x-0 max-md:translate-y-0 max-md:border-0',
          // スマホ: 全画面 / 下からのシート（上を少し空けて、一覧が見えるようにする）
          sheet ? 'max-md:top-[8dvh] max-md:rounded-t-3xl max-md:rounded-b-none' : 'max-md:top-0 max-md:rounded-none',
          // PC: 従来のダイアログ
          'md:max-h-[90vh] md:rounded-lg',
          desktopClassName,
          // 既定の右上 × はヘッダー内に収める
          '[&>button[class*=absolute]]:z-20 [&>button[class*=absolute]]:top-3 [&>button[class*=absolute]]:right-3 [&>button[class*=absolute]]:h-9 [&>button[class*=absolute]]:w-9 [&>button[class*=absolute]]:flex [&>button[class*=absolute]]:items-center [&>button[class*=absolute]]:justify-center max-md:[&>button[class*=absolute]]:hidden'
        )}
        onOpenAutoFocus={(e) => e.preventDefault()}
      >
        {/* 固定ヘッダー */}
        <div
          className={cn(
            'shrink-0 sticky top-0 z-10 flex items-center gap-1 border-b bg-white/95 backdrop-blur px-2 min-h-14 md:px-4',
            sheet ? 'max-md:touch-none max-md:pt-2' : 'pt-[env(safe-area-inset-top)]'
          )}
          data-slot="mobile-sheet-header"
          onPointerDown={onHeaderPointerDown}
          onPointerMove={onHeaderPointerMove}
          onPointerUp={endDrag}
          onPointerCancel={endDrag}
        >
          {/* 下からのシート: 引いて閉じられることを示すつまみ */}
          {sheet && <span aria-hidden="true" data-slot="mobile-sheet-handle" className="absolute left-1/2 top-1.5 h-1 w-10 -translate-x-1/2 rounded-full bg-foreground/20 md:hidden" />}
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="h-11 px-2 -ml-1 md:hidden"
            onClick={() => (onLeftClick ? onLeftClick() : onOpenChange(false))}
          >
            {!sheet && <ChevronLeft className="h-5 w-5 mr-0.5" aria-hidden="true" />}
            {sheet && !onLeftClick ? '閉じる' : leftLabel}
          </Button>
          <div className="flex-1 min-w-0 text-center md:text-left md:pl-0">
            <DialogTitle className="text-base font-semibold truncate md:text-lg">{title}</DialogTitle>
            <DialogDescription className="sr-only">{description || title}</DialogDescription>
          </div>
          <div className="flex items-center gap-1 min-w-[2.75rem] justify-end md:mr-9">{headerRight}</div>
        </div>

        {/* 本文（スクロール領域） */}
        <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain" data-slot="mobile-sheet-body">
          {children}
        </div>

        {/* 下部固定バー */}
        {footer && (
          <div
            className="shrink-0 sticky bottom-0 z-10 border-t bg-white/95 backdrop-blur px-4 py-3 pb-[calc(0.75rem+env(safe-area-inset-bottom))] md:pb-3"
            data-slot="mobile-sheet-footer"
          >
            {footer}
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
