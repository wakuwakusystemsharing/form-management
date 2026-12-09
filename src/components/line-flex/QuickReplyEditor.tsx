'use client';

/**
 * クイックリプライ（メッセージの下に出る、押すと消えるボタン）の入力欄
 * LINE メッセージの編集画面と、リッチメニューの「応答メッセージを返す」（書いた文章を返すとき）で共通。
 * ボタンごとに 文字 / 動き（文字を送る / 次のメッセージを返す / URL を開く）/ タグ。最大 13 個
 */
import { ArrowDown, ArrowUp, Plus, Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import TagInput from '@/components/customers/TagInput';
import { normalizeBranchTags } from '@/lib/line-flex-branch';
import {
  QUICK_REPLY_ACTION_OPTIONS,
  QUICK_REPLY_LABEL_MAX,
  QUICK_REPLY_MAX,
  QUICK_REPLY_TEXT_MAX,
  newQuickReplyId,
  type QuickReplyActionType,
  type QuickReplyButton,
} from '@/lib/line-quick-reply';

interface Props {
  value: QuickReplyButton[];
  onChange: (next: QuickReplyButton[]) => void;
  /** 「次のメッセージを返す」で選べる LINE メッセージ */
  messages?: Array<{ id: string; name: string }>;
  /** false = 「次のメッセージを返す」を出さない（リッチメニュー） */
  allowNext?: boolean;
  /** タグの候補を出す店舗 */
  storeId?: string;
}

export default function QuickReplyEditor({ value, onChange, messages = [], allowNext = true, storeId }: Props) {
  const actions = QUICK_REPLY_ACTION_OPTIONS.filter((o) => allowNext || o.value !== 'next');
  const patch = (index: number, next: Partial<QuickReplyButton>) => onChange(value.map((b, i) => (i === index ? { ...b, ...next } : b)));
  const move = (index: number, dir: -1 | 1) => {
    const to = index + dir;
    if (to < 0 || to >= value.length) return;
    const next = [...value];
    [next[index], next[to]] = [next[to], next[index]];
    onChange(next);
  };
  const setAction = (index: number, action: QuickReplyActionType) => {
    const b = value[index];
    // 動きを変えたら、前の動きの入力は持たない
    onChange(value.map((x, i) => (i === index ? { id: b.id, label: b.label, action } : x)));
  };
  const full = value.length >= QUICK_REPLY_MAX;

  return (
    <div className="space-y-2" data-slot="quick-reply-editor">
      {value.map((b, i) => (
        <div key={b.id} className="space-y-2 rounded-md border bg-muted/30 p-2" data-slot="quick-reply-row">
          <div className="flex items-center gap-1.5">
            <Input
              aria-label={`クイックリプライ ${i + 1} つ目のボタンの文字`}
              value={b.label}
              maxLength={QUICK_REPLY_LABEL_MAX}
              placeholder="ボタンの文字（例: 予約する）"
              onChange={(e) => patch(i, { label: e.target.value })}
              className="h-9 min-w-0 flex-1"
            />
            <span className="w-10 shrink-0 text-right text-[11px] tabular-nums text-muted-foreground">{b.label.length}/{QUICK_REPLY_LABEL_MAX}</span>
            <Button type="button" size="sm" variant="ghost" className="h-7 w-7 shrink-0 p-0" disabled={i === 0} aria-label="上へ" onClick={() => move(i, -1)}><ArrowUp className="h-3.5 w-3.5" /></Button>
            <Button type="button" size="sm" variant="ghost" className="h-7 w-7 shrink-0 p-0" disabled={i === value.length - 1} aria-label="下へ" onClick={() => move(i, 1)}><ArrowDown className="h-3.5 w-3.5" /></Button>
            <Button type="button" size="sm" variant="ghost" className="h-7 w-7 shrink-0 p-0 text-destructive" aria-label="削除" data-slot="quick-reply-remove" onClick={() => onChange(value.filter((_, x) => x !== i))}><Trash2 className="h-3.5 w-3.5" /></Button>
          </div>
          <select
            aria-label={`クイックリプライ ${i + 1} つ目の動き`}
            value={b.action}
            onChange={(e) => setAction(i, e.target.value as QuickReplyActionType)}
            className="h-9 w-full rounded-md border bg-background px-2 text-base md:text-sm"
          >
            {actions.map((o) => (
              <option key={o.value} value={o.value}>押したら: {o.label}</option>
            ))}
          </select>
          {b.action === 'message' && (
            <>
              <Input
                aria-label="送る文字"
                value={b.text ?? ''}
                maxLength={QUICK_REPLY_TEXT_MAX}
                placeholder="送る文字（空ならボタンの文字をそのまま送ります）"
                onChange={(e) => patch(i, { text: e.target.value })}
                className="h-9"
              />
              <p className="text-[11px] text-muted-foreground">お客様がその文字を送ったのと同じ動きになります（「予約確認」「予約を変更」や、キーワード自動応答の言葉など）。</p>
            </>
          )}
          {b.action === 'url' && (
            <Input aria-label="開く URL" value={b.url ?? ''} placeholder="https://…（予約フォームの URL など）" onChange={(e) => patch(i, { url: e.target.value.trim() })} className="h-9" />
          )}
          {b.action === 'next' && (
            <>
              <select
                aria-label="次に返す LINE メッセージ"
                value={b.message_id ?? ''}
                onChange={(e) => patch(i, { message_id: e.target.value || undefined })}
                className="h-9 w-full rounded-md border bg-background px-2 text-base md:text-sm"
              >
                <option value="">（何も返さない = 記録とタグだけ）</option>
                {b.message_id && !messages.some((m) => m.id === b.message_id) && <option value={b.message_id}>（見つからないメッセージ。選び直してください）</option>}
                {messages.map((m) => (
                  <option key={m.id} value={m.id}>{m.name}</option>
                ))}
              </select>
              <div className="space-y-1">
                <p className="text-[11px] text-muted-foreground">押した人に付けるタグ（任意。配信の絞り込みなどに使えます）</p>
                <TagInput value={b.tags ?? []} storeId={storeId} onChange={(tags) => patch(i, { tags: normalizeBranchTags(tags) })} />
              </div>
            </>
          )}
        </div>
      ))}
      {full ? (
        <p className="text-[11px] text-muted-foreground">クイックリプライは {QUICK_REPLY_MAX} 個までです（LINE の仕様）</p>
      ) : (
        <Button type="button" size="sm" variant="outline" className="h-8 text-xs" data-slot="quick-reply-add" onClick={() => onChange([...value, { id: newQuickReplyId(), label: '', action: 'message' }])}>
          <Plus className="mr-1 h-3.5 w-3.5" />
          ボタンを足す
        </Button>
      )}
    </div>
  );
}
