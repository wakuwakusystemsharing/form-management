'use client';

/**
 * ヒアリングシートの入力画面で共通に使う部品（アンケート以降の種類が使う。予約フォームの画面は自前で同じ形を描いている）
 * 3 列 = 左: 進み具合 / 真ん中: 入力 / 右: ヒアリングのポイント（いまさわっている欄の「聞くこと」「決めるときの注意点」）
 */
import { useState, type ReactNode } from 'react';
import { Check as CheckIcon, ChevronDown, ChevronUp, Circle, Clock, Lightbulb, MessageCircleQuestion } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import type { HearingStatus } from '@/types/hearing';

export type PartStatus = 'done' | 'todo' | 'later' | 'optional';

export interface PartGuide {
  id: string;
  heading: string;
  pendingKey: string | null;
  ask: string[];
  notes: string[];
}

const STATUS_LABEL: Record<PartStatus, string> = { done: '入力済み', todo: 'まだ', later: 'あとで確認', optional: '' };

function StatusMark({ status }: { status: PartStatus }) {
  if (status === 'done') return <CheckIcon className="h-4 w-4 shrink-0 text-emerald-600" />;
  if (status === 'later') return <Clock className="h-4 w-4 shrink-0 text-amber-600" />;
  return <Circle className={`h-4 w-4 shrink-0 ${status === 'todo' ? 'text-red-400' : 'text-muted-foreground/40'}`} />;
}

/** 3 列の枠。children = 真ん中の入力の列 */
export function HearingShell({ guides, statuses, active, onActivate, children, slot }: {
  guides: PartGuide[];
  statuses: Record<string, PartStatus>;
  active: string;
  onActivate: (id: string) => void;
  children: ReactNode;
  slot: string;
}) {
  const guide = guides.find((g) => g.id === active) || guides[0];
  const jumpTo = (id: string) => {
    onActivate(id);
    document.getElementById(`hs-sec-${id}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };
  return (
    <div className="grid w-full items-start gap-4 lg:grid-cols-[13rem_minmax(0,1fr)_22rem] xl:grid-cols-[15rem_minmax(0,1fr)_26rem]" data-slot={slot}>
      <nav className="sticky top-[4.5rem] hidden rounded-xl border bg-card p-3 lg:block" aria-label="入力の進み具合" data-slot="hearing-progress">
        <p className="mb-2 px-1 text-xs font-semibold text-muted-foreground">進み具合</p>
        <ul className="space-y-0.5">
          {guides.map((g) => (
            <li key={g.id}>
              <button type="button" onClick={() => jumpTo(g.id)} data-slot="hearing-progress-item" data-status={statuses[g.id]} aria-current={active === g.id}
                className={`flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-sm ${active === g.id ? 'bg-foreground/5 font-medium' : 'hover:bg-muted/60'}`}>
                <StatusMark status={statuses[g.id]} />
                <span className="min-w-0 flex-1 truncate">{g.heading}</span>
                {statuses[g.id] !== 'optional' && statuses[g.id] !== 'done' && <span className={`shrink-0 text-[11px] ${statuses[g.id] === 'todo' ? 'text-red-500' : 'text-amber-700'}`}>{STATUS_LABEL[statuses[g.id]]}</span>}
              </button>
            </li>
          ))}
        </ul>
      </nav>
      <div className="min-w-0 space-y-4">{children}</div>
      <aside className="sticky top-[4.5rem] hidden max-h-[calc(100dvh-5.5rem)] overflow-y-auto rounded-xl border bg-card p-4 lg:block" aria-live="polite" data-slot="hearing-guide">
        <p className="text-xs font-semibold text-muted-foreground">ヒアリングのポイント</p>
        <h2 className="mt-0.5 text-base font-semibold" data-slot="hearing-guide-title">{guide.heading}</h2>
        <div className="mt-3">
          <p className="mb-1.5 flex items-center gap-1.5 text-sm font-semibold"><MessageCircleQuestion className="h-4 w-4" />聞くこと</p>
          <ul className="space-y-1.5 text-sm">{guide.ask.map((t) => <li key={t} className="rounded-lg bg-muted/50 px-3 py-2">{t}</li>)}</ul>
        </div>
        <div className="mt-4">
          <p className="mb-1.5 flex items-center gap-1.5 text-sm font-semibold"><Lightbulb className="h-4 w-4" />決めるときの注意点</p>
          <ul className="list-disc space-y-1.5 pl-5 text-sm text-muted-foreground">{guide.notes.map((t) => <li key={t}>{t}</li>)}</ul>
        </div>
        <p className="mt-4 border-t pt-3 text-xs text-muted-foreground">その場で決まらないときは、欄の右上の「あとで確認」にチェックを入れて先へ進めます。</p>
      </aside>
    </div>
  );
}

/** 1 つの欄。pendingKey があれば「あとで確認」、detail があれば「詳細」を出す */
export function SectionCard({ id, heading, hint, active, onActivate, pendingKey, pending, onTogglePending, detail, children, readOnly }: {
  id: string;
  heading: string;
  hint?: string;
  active: string;
  onActivate: (id: string) => void;
  pendingKey?: string | null;
  pending?: string[];
  onTogglePending?: (key: string) => void;
  detail?: ReactNode;
  children: ReactNode;
  readOnly?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const later = !!pendingKey && !!pending?.includes(pendingKey);
  return (
    <section
      id={`hs-sec-${id}`}
      data-slot={`hearing-section-${id}`}
      data-active={active === id}
      onFocusCapture={() => onActivate(id)}
      onPointerDownCapture={() => onActivate(id)}
      className={`scroll-mt-20 rounded-xl border bg-card p-4 transition-shadow sm:p-5 ${later ? 'border-amber-400' : ''} ${active === id ? 'ring-2 ring-foreground/15' : ''}`}
    >
      <div className="mb-3 flex flex-wrap items-start justify-between gap-2">
        <div>
          <h2 className="text-base font-semibold">{heading}</h2>
          {hint && <p className="mt-0.5 text-xs text-muted-foreground">{hint}</p>}
        </div>
        {pendingKey && onTogglePending && (
          <label className={`flex cursor-pointer items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs ${later ? 'border-amber-400 bg-amber-50 text-amber-800' : 'text-muted-foreground'}`}>
            <input type="checkbox" className="h-3.5 w-3.5" checked={later} disabled={readOnly} onChange={() => onTogglePending(pendingKey)} data-slot={`hearing-pending-${pendingKey}`} />
            <Clock className="h-3.5 w-3.5" />
            あとで確認
          </label>
        )}
      </div>
      <fieldset disabled={readOnly} className="space-y-3">
        {children}
        {detail && (
          <div>
            <Button type="button" variant="outline" size="sm" onClick={() => setOpen((v) => !v)} data-slot={`hearing-detail-${id}`} aria-expanded={open}>
              {open ? <ChevronUp className="mr-1 h-4 w-4" /> : <ChevronDown className="mr-1 h-4 w-4" />}
              詳細
            </Button>
            {open && <div className="mt-3 space-y-3 rounded-lg bg-muted/40 p-3">{detail}</div>}
          </div>
        )}
      </fieldset>
    </section>
  );
}

/** 店舗名・ミーティングの日・担当者 */
export function MeetingFields({ value, onChange }: {
  value: { store_name: string; meeting_date: string; staff_name: string };
  onChange: (patch: Partial<{ store_name: string; meeting_date: string; staff_name: string }>) => void;
}) {
  return (
    <div className="grid gap-3 sm:grid-cols-3">
      <div className="space-y-1">
        <Label htmlFor="hp-store">店舗名 <span className="text-destructive">*</span></Label>
        <Input id="hp-store" value={value.store_name} maxLength={60} onChange={(e) => onChange({ store_name: e.target.value })} placeholder="例: ヘアサロン サンプル" />
      </div>
      <div className="space-y-1">
        <Label htmlFor="hp-date">ミーティングの日 <span className="text-destructive">*</span></Label>
        <Input id="hp-date" type="date" value={value.meeting_date} onChange={(e) => onChange({ meeting_date: e.target.value })} />
      </div>
      <div className="space-y-1">
        <Label htmlFor="hp-staff">担当者</Label>
        <Input id="hp-staff" value={value.staff_name} maxLength={60} onChange={(e) => onChange({ staff_name: e.target.value })} />
      </div>
    </div>
  );
}

/** 下に貼り付く保存のボタン */
export function SaveBar({ missing, canDraft, saving, onSave, note }: {
  missing: string[];
  canDraft: boolean;
  saving: boolean;
  onSave: (status: HearingStatus) => void;
  note?: string;
}) {
  return (
    <div className="sticky bottom-0 -mx-4 border-t bg-background/95 px-4 py-3 backdrop-blur sm:mx-0 sm:rounded-xl sm:border" data-slot="hearing-actions">
      {missing.length > 0 && (
        <ul className="mb-2 list-disc space-y-0.5 pl-5 text-xs text-amber-700" data-slot="hearing-missing">
          {missing.map((m) => <li key={m}>{m}</li>)}
        </ul>
      )}
      <div className="flex flex-wrap items-center justify-end gap-2">
        <span className="mr-auto text-xs text-muted-foreground">{note || '決まらない項目は「あとで確認」を付けると、そのまま保存できます。'}</span>
        <Button type="button" variant="outline" disabled={saving || !canDraft} onClick={() => onSave('draft')} data-slot="hearing-save-draft">途中で保存</Button>
        <Button type="button" disabled={saving || missing.length > 0} onClick={() => onSave('ready')} data-slot="hearing-save-ready">{saving ? '保存中…' : '保存して構築に渡す'}</Button>
      </div>
    </div>
  );
}
