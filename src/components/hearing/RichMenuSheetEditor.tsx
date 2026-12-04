'use client';

/**
 * ヒアリングシートの入力画面（リッチメニュー）
 * ほかのシートと同じ作り: 画面共有で映ってよい（このシートの内容だけ）・最低限の項目 + 「詳細」・「あとで確認」。
 * 「予約フォームを開く」は、フォームの名前を文字で入れる（フォームの一覧は出さない）
 */
import { useMemo, useState } from 'react';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { HearingShell, MeetingFields, SaveBar, SectionCard } from '@/components/hearing/HearingParts';
import { normalizeHearingInput, validateHearingInput } from '@/lib/hearing-sheet';
import {
  defaultRichMenuLayoutId,
  fitRichMenuButtons,
  RICHMENU_HEARING_ACTIONS,
  RICHMENU_HEARING_LIMITS,
  RICHMENU_IMAGE_BY,
  RICHMENU_SECTION_GUIDES,
  richMenuLayoutOf,
  richMenuSectionStatuses,
} from '@/lib/hearing-richmenu';
import { DEFAULT_CHAT_BAR_TEXT, layoutsForSize, RICH_MENU_KEYWORDS, RICH_MENU_LIMITS, RICH_MENU_SIZES, type RichMenuSize } from '@/lib/line-rich-menu';
import type { HearingStatus, RichMenuHearingButton, RichMenuHearingData } from '@/types/hearing';

export interface RichMenuEditorValue {
  store_name: string;
  meeting_date: string;
  staff_name: string;
  richmenu: RichMenuHearingData;
  pending: string[];
}

interface Props {
  value: RichMenuEditorValue;
  onChange: (next: RichMenuEditorValue) => void;
  onSave: (status: HearingStatus) => void;
  saving: boolean;
  readOnly?: boolean;
}

/** ボタンの並びの図（番号つき。選んでいるボタンを濃く出す） */
export function RichMenuLayoutDiagram({ size, layoutId, buttons, current, onPick }: { size: RichMenuSize; layoutId: string; buttons: RichMenuHearingButton[]; current: number; onPick?: (i: number) => void }) {
  const layout = richMenuLayoutOf(size, layoutId);
  const s = RICH_MENU_SIZES[size];
  return (
    <div className="relative w-full max-w-sm overflow-hidden rounded-lg border bg-muted/40" style={{ aspectRatio: `${s.width} / ${s.height}` }} data-slot="richmenu-diagram">
      {layout.rects.map((r, i) => (
        <button key={i} type="button" onClick={() => onPick?.(i)} data-slot="richmenu-diagram-cell" aria-label={`ボタン ${i + 1}`}
          className={`absolute flex flex-col items-center justify-center border border-background p-1 text-center ${current === i ? 'bg-foreground text-background' : buttons[i]?.action && buttons[i].action !== 'none' ? 'bg-orange-100 text-foreground' : 'bg-card text-muted-foreground'}`}
          style={{ left: `${r.x * 100}%`, top: `${r.y * 100}%`, width: `${r.w * 100}%`, height: `${r.h * 100}%` }}>
          <span className="text-sm font-semibold leading-none">{i + 1}</span>
          {buttons[i]?.label && <span className="mt-0.5 line-clamp-2 text-[10px] leading-tight">{buttons[i].label}</span>}
        </button>
      ))}
    </div>
  );
}

export default function RichMenuSheetEditor({ value, onChange, onSave, saving, readOnly }: Props) {
  const d = value.richmenu;
  const [active, setActive] = useState('meeting');
  const [current, setCurrent] = useState(0);
  const set = (patch: Partial<RichMenuHearingData>) => onChange({ ...value, richmenu: { ...d, ...patch } });
  const setButton = (i: number, patch: Partial<RichMenuHearingButton>) => set({ buttons: d.buttons.map((b, k) => (k === i ? { ...b, ...patch } : b)) });
  const togglePending = (key: string) =>
    onChange({ ...value, pending: value.pending.includes(key) ? value.pending.filter((k) => k !== key) : [...value.pending, key] });
  /** 大きさ・型を変える: ボタンの数を型に合わせる（入力済みのボタンは、上から順に残す） */
  const setShape = (size: RichMenuSize, layoutId: string) => {
    const layout = richMenuLayoutOf(size, layoutId);
    set({ size, layout_id: layout.id, buttons: fitRichMenuButtons(d.buttons, layout.rects.length) });
    setCurrent((c) => Math.min(c, layout.rects.length - 1));
  };

  const statuses = useMemo(() => richMenuSectionStatuses({ ...value, meeting_date: value.meeting_date || null }), [value]);
  const missing = useMemo(() => validateHearingInput(normalizeHearingInput({ ...value, kind: 'richmenu', status: 'ready' })), [value]);
  const common = { active, onActivate: setActive, pending: value.pending, onTogglePending: togglePending, readOnly };
  const heading = (id: string) => RICHMENU_SECTION_GUIDES.find((g) => g.id === id)?.heading || '';
  const layouts = layoutsForSize(d.size);
  const layout = richMenuLayoutOf(d.size, d.layout_id);
  /** 内容の入ったボタンがあるか（並びを変えるときの注意を出す） */
  const dropped = d.buttons.filter((b) => b.label || b.action !== 'none').length;

  return (
    <HearingShell guides={RICHMENU_SECTION_GUIDES} statuses={statuses} active={active} onActivate={setActive} slot="richmenu-editor">
      <SectionCard id="meeting" heading={heading('meeting')} {...common} pendingKey={null}>
        <MeetingFields value={value} onChange={(patch) => onChange({ ...value, ...patch })} />
      </SectionCard>

      <SectionCard
        id="menu"
        heading={heading('menu')}
        pendingKey="richmenu_menu"
        {...common}
        detail={
          <>
            <div className="space-y-1">
              <Label htmlFor="rm-bar">メニューを開くバーの文言（{RICH_MENU_LIMITS.chatBarTextMax} 文字まで。空 = 「{DEFAULT_CHAT_BAR_TEXT}」）</Label>
              <Input id="rm-bar" value={d.chat_bar_text} maxLength={RICH_MENU_LIMITS.chatBarTextMax} onChange={(e) => set({ chat_bar_text: e.target.value })} placeholder="例: ご予約はこちら" />
            </div>
            <label className="flex cursor-pointer items-center gap-2 text-sm">
              <input type="checkbox" className="h-4 w-4" checked={d.open_by_default} onChange={(e) => set({ open_by_default: e.target.checked })} data-slot="richmenu-open-default" />
              トークを開いたとき、メニューを最初から開いておく
            </label>
          </>
        }
      >
        <div className="space-y-1">
          <Label htmlFor="rm-name">メニューの名前 <span className="text-destructive">*</span></Label>
          <Input id="rm-name" value={d.name} maxLength={RICH_MENU_LIMITS.nameMax} onChange={(e) => set({ name: e.target.value })} placeholder="例: 通常メニュー" />
          <p className="text-xs text-muted-foreground">管理のための名前です（お客様には見えません）。</p>
        </div>
        <div className="space-y-1">
          <Label>大きさ</Label>
          <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="大きさ">
            {(['large', 'small'] as RichMenuSize[]).map((sz) => (
              <button key={sz} type="button" role="radio" aria-checked={d.size === sz} data-slot={`richmenu-size-${sz}`}
                onClick={() => { if (d.size !== sz) setShape(sz, defaultRichMenuLayoutId(sz)); }}
                className={`rounded-lg border px-3 py-2 text-left text-sm ${d.size === sz ? 'border-foreground bg-foreground text-background' : 'bg-background hover:bg-muted'}`}>
                <span className="font-medium">{sz === 'large' ? '大きいメニュー' : '横長の小さいメニュー'}</span>
              </button>
            ))}
          </div>
        </div>
        <div className="space-y-1">
          <Label htmlFor="rm-layout">ボタンの並び</Label>
          <select id="rm-layout" className="block h-10 w-full max-w-md rounded-md border bg-background px-2 text-sm" value={layout.id} onChange={(e) => setShape(d.size, e.target.value)}>
            {layouts.map((l) => <option key={l.id} value={l.id}>{l.rects.length} 個: {l.label}</option>)}
          </select>
          {dropped > 0 && <p className="text-xs text-muted-foreground">並びを変えると、ボタンの内容は左上から順に引き継ぎます（数が減るときは、あふれたぶんが消えます）。</p>}
        </div>
        <RichMenuLayoutDiagram size={d.size} layoutId={layout.id} buttons={d.buttons} current={-1} />
      </SectionCard>

      <SectionCard id="buttons" heading={heading('buttons')} hint="上の図の番号の順に、ボタンに書く言葉と、押したときの動きを入れます。" pendingKey="richmenu_buttons" {...common}>
        <RichMenuLayoutDiagram size={d.size} layoutId={layout.id} buttons={d.buttons} current={current} onPick={setCurrent} />
        {d.buttons.map((b, i) => {
          const def = RICHMENU_HEARING_ACTIONS.find((a) => a.id === b.action);
          return (
            <div key={i} className={`space-y-2 rounded-lg border bg-background p-3 ${current === i ? 'ring-2 ring-foreground/20' : ''}`} data-slot="richmenu-button" onFocusCapture={() => setCurrent(i)}>
              <div className="flex flex-wrap items-center gap-2">
                <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-foreground text-sm font-semibold text-background">{i + 1}</span>
                <Input className="min-w-0 flex-1 basis-40" value={b.label} maxLength={RICHMENU_HEARING_LIMITS.label} placeholder="ボタンに書く言葉（例: 予約する）" aria-label={`ボタン ${i + 1} に書く言葉`} onChange={(e) => setButton(i, { label: e.target.value })} />
                <select className="h-10 min-w-0 flex-1 basis-56 rounded-md border bg-background px-2 text-sm" value={b.action} aria-label={`ボタン ${i + 1} を押したときの動き`}
                  onChange={(e) => {
                    const action = e.target.value as RichMenuHearingButton['action'];
                    setButton(i, { action, value: action === 'keyword' ? RICH_MENU_KEYWORDS[0].text : '' });
                  }}>
                  {RICHMENU_HEARING_ACTIONS.map((a) => <option key={a.id} value={a.id}>{a.label}</option>)}
                </select>
              </div>
              {b.action === 'keyword' ? (
                <select className="h-10 w-full rounded-md border bg-background px-2 text-sm" value={b.value} aria-label={`ボタン ${i + 1} の返す内容`} onChange={(e) => setButton(i, { value: e.target.value })}>
                  {RICH_MENU_KEYWORDS.map((k) => <option key={k.text} value={k.text}>{k.label}（{k.description}）</option>)}
                </select>
              ) : b.action === 'reply' ? (
                <Textarea rows={2} value={b.value} maxLength={RICHMENU_HEARING_LIMITS.value} placeholder={def?.placeholder} aria-label={`ボタン ${i + 1} の${def?.valueLabel}`} onChange={(e) => setButton(i, { value: e.target.value })} />
              ) : b.action !== 'none' ? (
                <Input value={b.value} maxLength={RICHMENU_HEARING_LIMITS.value} placeholder={def?.placeholder} aria-label={`ボタン ${i + 1} の${def?.valueLabel}`} onChange={(e) => setButton(i, { value: e.target.value })} />
              ) : null}
            </div>
          );
        })}
      </SectionCard>

      <SectionCard id="image" heading={heading('image')} hint="メニューは 1 枚の画像です。ボタンの言葉や絵も、その画像の中に入れます。" pendingKey="richmenu_image" {...common}>
        <div className="space-y-1">
          <Label>画像を用意する人</Label>
          <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="画像を用意する人">
            {RICHMENU_IMAGE_BY.map((o) => (
              <button key={o.id} type="button" role="radio" aria-checked={d.image_by === o.id} onClick={() => set({ image_by: o.id })} data-slot={`richmenu-image-${o.id}`}
                className={`rounded-lg border px-3 py-2 text-sm ${d.image_by === o.id ? 'border-foreground bg-foreground text-background' : 'bg-background hover:bg-muted'}`}>
                {o.label}
              </button>
            ))}
          </div>
        </div>
        <div className="space-y-1">
          <Label htmlFor="rm-image-note">色・雰囲気のご希望、入れたい写真やロゴ（任意）</Label>
          <Textarea id="rm-image-note" rows={3} value={d.image_note} maxLength={RICHMENU_HEARING_LIMITS.text} onChange={(e) => set({ image_note: e.target.value })} />
        </div>
      </SectionCard>

      <SectionCard id="memo" heading={heading('memo')} hint="上の項目に無いご要望は、ここに書きます（構築のときに反映します）。" {...common} pendingKey={null}>
        <Textarea rows={4} value={d.memo} maxLength={RICHMENU_HEARING_LIMITS.memo} onChange={(e) => set({ memo: e.target.value })} aria-label="そのほかの要望" />
      </SectionCard>

      {!readOnly && <SaveBar missing={missing} canDraft={!!value.store_name.trim()} saving={saving} onSave={onSave} />}
    </HearingShell>
  );
}
