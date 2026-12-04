'use client';

/**
 * ヒアリングシートの入力画面（寄せ書き）
 * ほかのシートと同じ作り: 画面共有で映ってよい（このシートの内容だけ）・最低限の項目 + 「詳細」・「あとで確認」
 */
import { useMemo, useState } from 'react';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { HearingShell, MeetingFields, SaveBar, SectionCard } from '@/components/hearing/HearingParts';
import { normalizeHearingInput, validateHearingInput } from '@/lib/hearing-sheet';
import { WALL_HEARING_ACCESS, WALL_HEARING_LIMITS, WALL_HEARING_MODERATIONS, WALL_SECTION_GUIDES, wallSectionStatuses } from '@/lib/hearing-wall';
import { DEFAULT_WALL_THEME, WALL_FONTS, WALL_NOTE_PINS, WALL_NOTE_SHAPES, WALL_THEME_PRESETS } from '@/lib/wall-themes';
import type { HearingStatus, WallHearingData } from '@/types/hearing';

export interface WallEditorValue {
  store_name: string;
  meeting_date: string;
  staff_name: string;
  wall: WallHearingData;
  pending: string[];
}

interface Props {
  value: WallEditorValue;
  onChange: (next: WallEditorValue) => void;
  onSave: (status: HearingStatus) => void;
  saving: boolean;
  readOnly?: boolean;
}

function Check({ checked, onChange, children, slot }: { checked: boolean; onChange: (v: boolean) => void; children: React.ReactNode; slot?: string }) {
  return (
    <label className="flex cursor-pointer items-center gap-2 text-sm">
      <input type="checkbox" className="h-4 w-4" checked={checked} onChange={(e) => onChange(e.target.checked)} data-slot={slot} />
      {children}
    </label>
  );
}

function Choice<T extends string>({ value, options, onChange, name }: { value: T; options: ReadonlyArray<{ id: T; label: string; hint?: string }>; onChange: (v: T) => void; name: string }) {
  return (
    <div className="flex flex-wrap gap-2" role="radiogroup" aria-label={name}>
      {options.map((o) => (
        <button key={o.id} type="button" role="radio" aria-checked={value === o.id} onClick={() => onChange(o.id)} data-slot={`wall-${name}-${o.id}`}
          className={`rounded-lg border px-3 py-2 text-left text-sm ${value === o.id ? 'border-foreground bg-foreground text-background' : 'bg-background hover:bg-muted'}`}>
          <span className="font-medium">{o.label}</span>
          {o.hint && <span className={`mt-0.5 block text-xs ${value === o.id ? 'opacity-80' : 'text-muted-foreground'}`}>{o.hint}</span>}
        </button>
      ))}
    </div>
  );
}

export default function WallSheetEditor({ value, onChange, onSave, saving, readOnly }: Props) {
  const d = value.wall;
  const [active, setActive] = useState('meeting');
  const set = (patch: Partial<WallHearingData>) => onChange({ ...value, wall: { ...d, ...patch } });
  const togglePending = (key: string) =>
    onChange({ ...value, pending: value.pending.includes(key) ? value.pending.filter((k) => k !== key) : [...value.pending, key] });

  const statuses = useMemo(() => wallSectionStatuses({ ...value, meeting_date: value.meeting_date || null }), [value]);
  const missing = useMemo(() => validateHearingInput(normalizeHearingInput({ ...value, kind: 'wall', status: 'ready' })), [value]);
  const common = { active, onActivate: setActive, pending: value.pending, onTogglePending: togglePending, readOnly };
  const heading = (id: string) => WALL_SECTION_GUIDES.find((g) => g.id === id)?.heading || '';

  return (
    <HearingShell guides={WALL_SECTION_GUIDES} statuses={statuses} active={active} onActivate={setActive} slot="wall-editor">
      <SectionCard id="meeting" heading={heading('meeting')} {...common} pendingKey={null}>
        <MeetingFields value={value} onChange={(patch) => onChange({ ...value, ...patch })} />
      </SectionCard>

      <SectionCard
        id="board"
        heading={heading('board')}
        hint="空のままにした文言は、はじめから入っている文言（または、いまの文言）のままになります。"
        pendingKey="wall_board"
        {...common}
        detail={
          <>
            <div className="space-y-1">
              <Label>文字</Label>
              <Choice name="font" value={d.font} options={WALL_FONTS} onChange={(v) => set({ font: v })} />
            </div>
            <div className="space-y-1">
              <Label>付箋の形</Label>
              <Choice name="shape" value={d.note_shape} options={WALL_NOTE_SHAPES} onChange={(v) => set({ note_shape: v })} />
            </div>
            <div className="space-y-1">
              <Label>付箋の留め方</Label>
              <Choice name="pin" value={d.note_pin} options={WALL_NOTE_PINS} onChange={(v) => set({ note_pin: v })} />
            </div>
          </>
        }
      >
        <div className="space-y-1">
          <Label htmlFor="wl-title">見出し</Label>
          <Input id="wl-title" value={d.title} maxLength={WALL_HEARING_LIMITS.title} onChange={(e) => set({ title: e.target.value })} placeholder={`例: ${DEFAULT_WALL_THEME.title}`} />
        </div>
        <div className="space-y-1">
          <Label htmlFor="wl-subtitle">説明</Label>
          <Input id="wl-subtitle" value={d.subtitle} maxLength={WALL_HEARING_LIMITS.subtitle} onChange={(e) => set({ subtitle: e.target.value })} placeholder={`例: ${DEFAULT_WALL_THEME.subtitle}`} />
        </div>
        <div className="space-y-1">
          <Label htmlFor="wl-placeholder">書くときの例文</Label>
          <Input id="wl-placeholder" value={d.placeholder} maxLength={WALL_HEARING_LIMITS.placeholder} onChange={(e) => set({ placeholder: e.target.value })} placeholder={DEFAULT_WALL_THEME.placeholder} />
        </div>
        <div className="space-y-1">
          <Label>ボードの見た目</Label>
          <Choice name="preset" value={d.preset} options={WALL_THEME_PRESETS} onChange={(v) => set({ preset: v })} />
        </div>
      </SectionCard>

      <SectionCard
        id="rules"
        heading={heading('rules')}
        pendingKey="wall_rules"
        {...common}
        detail={
          <div className="space-y-1">
            <Label htmlFor="wl-ng">付箋に書いてほしくない言葉（任意。「、」で区切る）</Label>
            <Textarea id="wl-ng" rows={2} value={d.ng_words_text} maxLength={WALL_HEARING_LIMITS.text} onChange={(e) => set({ ng_words_text: e.target.value })} placeholder="例: ほかの店の名前、スタッフの本名" />
            <p className="text-xs text-muted-foreground">連絡先・URL・一般的な悪い言葉は、はじめから確認待ちになります。ここには、このお店だけの言葉を入れます。</p>
          </div>
        }
      >
        <div className="space-y-1">
          <Label>貼られた付箋の出し方</Label>
          <Choice name="moderation" value={d.moderation} options={WALL_HEARING_MODERATIONS} onChange={(v) => set({ moderation: v })} />
        </div>
        <div className="space-y-1">
          <Label htmlFor="wl-daily">1 人が 1 日に貼れる枚数</Label>
          <select id="wl-daily" className="h-10 rounded-md border bg-background px-2 text-sm" value={d.daily_max} onChange={(e) => set({ daily_max: Number(e.target.value) })}>
            {Array.from({ length: 10 }, (_, i) => i + 1).map((n) => <option key={n} value={n}>{n} 枚</option>)}
          </select>
        </div>
        <div className="space-y-1">
          <Label>見られる人・貼れる人</Label>
          <Choice name="access" value={d.access_mode} options={WALL_HEARING_ACCESS} onChange={(v) => set({ access_mode: v })} />
        </div>
      </SectionCard>

      <SectionCard id="extras" heading={heading('extras')} hint="使うものにチェックを入れます（どれも、あとから変えられます）。" pendingKey="wall_extras" {...common}>
        <Check checked={d.empathy_enabled} onChange={(v) => set({ empathy_enabled: v })} slot="wall-empathy">ほかの方の付箋に「わかる！」を押せる</Check>
        {d.empathy_enabled && (
          <div className="pl-6">
            <Check checked={d.empathy_show_count} onChange={(v) => set({ empathy_show_count: v })} slot="wall-empathy-count">「わかる！」の数を、お客様に見せる</Check>
          </div>
        )}
        <Check checked={d.customer_pick_enabled} onChange={(v) => set({ customer_pick_enabled: v })} slot="wall-pick">付箋の色・飾りを、お客様が選べる</Check>
        <div className="space-y-2 rounded-lg border bg-background p-3" data-slot="wall-topic">
          <p className="text-sm font-medium">最初のお題（任意）</p>
          <Input value={d.topic_title} maxLength={WALL_HEARING_LIMITS.topic} placeholder="お題（例: 今年いちばんうれしかったこと）" aria-label="お題" onChange={(e) => set({ topic_title: e.target.value })} />
          {d.topic_title && (
            <>
              <Input value={d.topic_description} maxLength={WALL_HEARING_LIMITS.topicDescription} placeholder="お題の説明（任意）" aria-label="お題の説明" onChange={(e) => set({ topic_description: e.target.value })} />
              <div className="grid gap-3 sm:grid-cols-2">
                <div className="space-y-1">
                  <Label htmlFor="wl-topic-start">始まりの日 <span className="text-destructive">*</span></Label>
                  <Input id="wl-topic-start" type="date" value={d.topic_starts_on} onChange={(e) => set({ topic_starts_on: e.target.value })} />
                </div>
                <div className="space-y-1">
                  <Label htmlFor="wl-topic-end">終わりの日 <span className="text-destructive">*</span></Label>
                  <Input id="wl-topic-end" type="date" value={d.topic_ends_on} onChange={(e) => set({ topic_ends_on: e.target.value })} />
                </div>
              </div>
            </>
          )}
        </div>
      </SectionCard>

      <SectionCard id="memo" heading={heading('memo')} hint="上の項目に無いご要望は、ここに書きます（構築のときに反映します）。" {...common} pendingKey={null}>
        <Textarea rows={4} value={d.memo} maxLength={WALL_HEARING_LIMITS.memo} onChange={(e) => set({ memo: e.target.value })} aria-label="そのほかの要望" />
      </SectionCard>

      {!readOnly && <SaveBar missing={missing} canDraft={!!value.store_name.trim()} saving={saving} onSave={onSave} />}
    </HearingShell>
  );
}
