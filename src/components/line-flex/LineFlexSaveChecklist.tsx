'use client';

/**
 * LINE メッセージの編集画面の「更新」ボタンの上に出す、設定漏れの一覧。
 * 赤 = このままでは保存できない / 黄 = 保存はできるが、設定漏れかもしれない。押すと、その入力欄へ移動する
 */
import { splitChecklist, type ChecklistItem, type ChecklistTarget } from '@/lib/line-flex-checklist';

interface Props {
  items: ChecklistItem[];
  onJump: (target: ChecklistTarget) => void;
  /** 保存のボタンの名前（更新 / 保存 / このデザインにする） */
  saveLabel: string;
}

function Row({ item, onJump }: { item: ChecklistItem; onJump: (target: ChecklistTarget) => void }) {
  const error = item.level === 'error';
  return (
    <li>
      <button
        type="button"
        className={'group flex w-full items-start gap-1.5 rounded px-1 py-0.5 text-left hover:bg-muted ' + (error ? 'text-destructive' : 'text-amber-800')}
        data-slot="line-flex-checklist-item"
        data-level={item.level}
        data-target={item.target}
        onClick={() => onJump(item.target)}
      >
        <span aria-hidden className="mt-px shrink-0">{error ? '✕' : '!'}</span>
        <span className="min-w-0 flex-1">{item.message}</span>
        <span className="shrink-0 text-[11px] text-muted-foreground underline-offset-2 group-hover:underline">入力欄へ</span>
      </button>
    </li>
  );
}

export default function LineFlexSaveChecklist({ items, onJump, saveLabel }: Props) {
  const { errors, warnings } = splitChecklist(items);
  if (items.length === 0) {
    return (
      <div className="border-t px-5 py-2 text-xs text-emerald-700" data-slot="line-flex-checklist" data-state="ok">
        ✓ 設定漏れは見つかりませんでした
      </div>
    );
  }
  return (
    <div className="max-h-36 space-y-1.5 overflow-y-auto border-t px-5 py-2 text-xs" data-slot="line-flex-checklist" data-state={errors.length > 0 ? 'error' : 'warning'}>
      {errors.length > 0 && (
        <div data-slot="line-flex-checklist-errors">
          <p className="font-medium text-destructive">まだ設定できていない所があります（{errors.length} 件）— このままでは「{saveLabel}」できません</p>
          <ul>
            {errors.map((item) => (
              <Row key={item.key} item={item} onJump={onJump} />
            ))}
          </ul>
        </div>
      )}
      {warnings.length > 0 && (
        <div data-slot="line-flex-checklist-warnings">
          <p className="font-medium text-amber-800">念のため確認してください（{warnings.length} 件）— 「{saveLabel}」はできます</p>
          <ul>
            {warnings.map((item) => (
              <Row key={item.key} item={item} onJump={onJump} />
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
