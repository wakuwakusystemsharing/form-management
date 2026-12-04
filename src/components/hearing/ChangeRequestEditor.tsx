'use client';

/**
 * 変更の依頼の入力画面（いま使っているフォームなどの、変えたい所を残す）
 * 自動では反映しない: 構築する人が読んで、手で直す。
 * ヒアリングシートと同じく、画面共有で映ってよい画面（このシートの内容だけを出す。店舗・フォームは選ばせず、名前を文字で入れる）
 */
import { useMemo } from 'react';
import { Lightbulb, MessageCircleQuestion, Plus, Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { CHANGE_ACTIONS, CHANGE_AREA_OTHER, CHANGE_TARGETS, HEARING_LIMITS, normalizeHearingInput, validateHearingInput } from '@/lib/hearing-sheet';
import type { ChangeRequestData, ChangeRequestItem, HearingStatus } from '@/types/hearing';

export interface ChangeEditorValue {
  store_name: string;
  meeting_date: string;
  staff_name: string;
  change: ChangeRequestData;
}

interface Props {
  value: ChangeEditorValue;
  onChange: (next: ChangeEditorValue) => void;
  onSave: (status: HearingStatus) => void;
  saving: boolean;
  readOnly?: boolean;
}

const ASK = [
  'どのフォーム（メニュー・メッセージ）を変えますか？',
  'いまはどうなっていて、どう変えたいですか？',
  'いつから変えたいですか？（キャンペーンの開始日など）',
  '変える前に入っている予約は、どうしますか？',
];
const NOTES = [
  '1 つの依頼に、変えたい所を 1 つずつ書きます（「足す」「変える」「なくす」を分けると、もれが出にくくなります）',
  '料金・時間は、変える前と変えたあとの両方を書きます（例: カット 4,400 円 → 4,950 円）',
  'メニューをなくすときは、そのメニューで入っている予約が残っていないかを確かめます',
  'できるかどうか分からない内容も、そのまま書いておきます（確かめてからお返事します）',
];

export default function ChangeRequestEditor({ value, onChange, onSave, saving, readOnly }: Props) {
  const c = value.change;
  const set = (patch: Partial<ChangeRequestData>) => onChange({ ...value, change: { ...c, ...patch } });
  const setItem = (i: number, patch: Partial<ChangeRequestItem>) => set({ items: c.items.map((it, k) => (k === i ? { ...it, ...patch } : it)) });
  const target = CHANGE_TARGETS.find((t) => t.id === c.target_kind) || CHANGE_TARGETS[0];
  const missing = useMemo(() => validateHearingInput(normalizeHearingInput({ ...value, kind: 'change', status: 'ready' })), [value]);

  return (
    <div className="grid w-full items-start gap-4 lg:grid-cols-[minmax(0,1fr)_22rem] xl:grid-cols-[minmax(0,1fr)_26rem]" data-slot="change-editor">
      <div className="min-w-0 space-y-4">
        <section className="rounded-xl border bg-card p-4 sm:p-5">
          <h2 className="mb-3 text-base font-semibold">ミーティング</h2>
          <fieldset disabled={readOnly} className="grid gap-3 sm:grid-cols-3">
            <div className="space-y-1">
              <Label htmlFor="cr-store">店舗名 <span className="text-destructive">*</span></Label>
              <Input id="cr-store" value={value.store_name} maxLength={HEARING_LIMITS.name} onChange={(e) => onChange({ ...value, store_name: e.target.value })} placeholder="例: ヘアサロン サンプル" />
            </div>
            <div className="space-y-1">
              <Label htmlFor="cr-date">ミーティングの日 <span className="text-destructive">*</span></Label>
              <Input id="cr-date" type="date" value={value.meeting_date} onChange={(e) => onChange({ ...value, meeting_date: e.target.value })} />
            </div>
            <div className="space-y-1">
              <Label htmlFor="cr-staff">担当者</Label>
              <Input id="cr-staff" value={value.staff_name} maxLength={HEARING_LIMITS.name} onChange={(e) => onChange({ ...value, staff_name: e.target.value })} />
            </div>
          </fieldset>
        </section>

        <section className="rounded-xl border bg-card p-4 sm:p-5" data-slot="change-target">
          <h2 className="mb-3 text-base font-semibold">① 何を変えますか</h2>
          <fieldset disabled={readOnly} className="space-y-3">
            <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="変更するもの">
              {CHANGE_TARGETS.map((t) => (
                <button key={t.id} type="button" role="radio" aria-checked={c.target_kind === t.id} data-slot="change-target-kind"
                  onClick={() => set({ target_kind: t.id })}
                  className={`rounded-full border px-3 py-1.5 text-sm ${c.target_kind === t.id ? 'border-foreground bg-foreground text-background' : 'bg-background hover:bg-muted'}`}>
                  {t.label}
                </button>
              ))}
            </div>
            <div className="space-y-1">
              <Label htmlFor="cr-target">名前（どの{target.id === 'other' ? 'もの' : target.label}か）</Label>
              <Input id="cr-target" value={c.target_name} maxLength={HEARING_LIMITS.name} onChange={(e) => set({ target_name: e.target.value })} placeholder="例: ご予約フォーム" />
            </div>
          </fieldset>
        </section>

        <section className="rounded-xl border bg-card p-4 sm:p-5" data-slot="change-items">
          <h2 className="text-base font-semibold">② 変えたい内容</h2>
          <p className="mb-3 mt-0.5 text-xs text-muted-foreground">変えたい所を 1 つずつ書きます。いまの内容と、変えたあとの内容の両方を書くと確実です。</p>
          <fieldset disabled={readOnly} className="space-y-3">
            {c.items.map((it, i) => {
              const custom = !!it.area && !target.areas.includes(it.area);
              return (
                <div key={i} className="space-y-2 rounded-lg border bg-background p-3" data-slot="change-item">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-sm font-medium">依頼 {i + 1}</span>
                    {target.areas.length > 0 && (
                      <select className="h-10 rounded-md border bg-background px-2 text-sm" aria-label="どの部分" value={custom ? CHANGE_AREA_OTHER : it.area}
                        onChange={(e) => setItem(i, { area: e.target.value === CHANGE_AREA_OTHER ? CHANGE_AREA_OTHER : e.target.value })}>
                        <option value="">どの部分か選ぶ</option>
                        {target.areas.map((a) => <option key={a} value={a}>{a}</option>)}
                        <option value={CHANGE_AREA_OTHER}>{CHANGE_AREA_OTHER}</option>
                      </select>
                    )}
                    {(target.areas.length === 0 || custom || it.area === CHANGE_AREA_OTHER) && (
                      <Input className="w-56" value={it.area === CHANGE_AREA_OTHER ? '' : it.area} maxLength={HEARING_LIMITS.name} placeholder="どの部分か（任意）" aria-label="どの部分か"
                        onChange={(e) => setItem(i, { area: e.target.value || CHANGE_AREA_OTHER })} />
                    )}
                    <div className="flex gap-1" role="radiogroup" aria-label="どうするか">
                      {CHANGE_ACTIONS.map((a) => (
                        <button key={a.id} type="button" role="radio" aria-checked={it.action === a.id} onClick={() => setItem(i, { action: a.id })}
                          className={`rounded-md border px-2.5 py-1.5 text-sm ${it.action === a.id ? 'border-foreground bg-foreground/5 font-medium' : 'hover:bg-muted/60'}`}>
                          {a.label}
                        </button>
                      ))}
                    </div>
                    <Button type="button" variant="ghost" size="sm" className="ml-auto" aria-label="この依頼を消す" disabled={c.items.length <= 1} onClick={() => set({ items: c.items.filter((_, k) => k !== i) })}>
                      <Trash2 className="h-4 w-4" />
                    </Button>
                  </div>
                  <Textarea rows={3} value={it.detail} maxLength={HEARING_LIMITS.text} aria-label={`依頼 ${i + 1} の内容`} onChange={(e) => setItem(i, { detail: e.target.value })}
                    placeholder={it.action === 'add' ? '例: メニュー「ヘッドスパ」3,300 円 / 30 分 を足す' : it.action === 'remove' ? '例: メニュー「学生カット」をなくす' : '例: カット 4,400 円 → 4,950 円'} />
                </div>
              );
            })}
            <Button type="button" variant="outline" size="sm" disabled={c.items.length >= HEARING_LIMITS.changeItems} onClick={() => set({ items: [...c.items, { area: '', action: 'change', detail: '' }] })} data-slot="change-add-item">
              <Plus className="mr-1 h-4 w-4" />依頼を足す
            </Button>
          </fieldset>
        </section>

        <section className="rounded-xl border bg-card p-4 sm:p-5">
          <h2 className="mb-3 text-base font-semibold">③ いつまでに・メモ</h2>
          <fieldset disabled={readOnly} className="space-y-3">
            <div className="space-y-1">
              <Label htmlFor="cr-due">いつまでに（任意）</Label>
              <Input id="cr-due" value={c.due} maxLength={HEARING_LIMITS.name} onChange={(e) => set({ due: e.target.value })} placeholder="例: 1 月 1 日から / できるだけ早く" />
            </div>
            <div className="space-y-1">
              <Label htmlFor="cr-memo">メモ（任意）</Label>
              <Textarea id="cr-memo" rows={3} value={c.memo} maxLength={HEARING_LIMITS.memo} onChange={(e) => set({ memo: e.target.value })} />
            </div>
          </fieldset>
        </section>

        {!readOnly && (
          <div className="sticky bottom-0 -mx-4 border-t bg-background/95 px-4 py-3 backdrop-blur sm:mx-0 sm:rounded-xl sm:border" data-slot="hearing-actions">
            {missing.length > 0 && (
              <ul className="mb-2 list-disc space-y-0.5 pl-5 text-xs text-amber-700" data-slot="hearing-missing">
                {missing.map((m) => <li key={m}>{m}</li>)}
              </ul>
            )}
            <div className="flex flex-wrap items-center justify-end gap-2">
              <span className="mr-auto text-xs text-muted-foreground">保存しただけでは変わりません。内容を確かめてから、構築の担当が変更します。</span>
              <Button type="button" variant="outline" disabled={saving || !value.store_name.trim()} onClick={() => onSave('draft')} data-slot="hearing-save-draft">途中で保存</Button>
              <Button type="button" disabled={saving || missing.length > 0} onClick={() => onSave('ready')} data-slot="hearing-save-ready">{saving ? '保存中…' : '保存して構築に渡す'}</Button>
            </div>
          </div>
        )}
      </div>

      <aside className="sticky top-[4.5rem] hidden rounded-xl border bg-card p-4 lg:block" data-slot="hearing-guide">
        <p className="text-xs font-semibold text-muted-foreground">ヒアリングのポイント</p>
        <h2 className="mt-0.5 text-base font-semibold">変更の依頼</h2>
        <div className="mt-3">
          <p className="mb-1.5 flex items-center gap-1.5 text-sm font-semibold"><MessageCircleQuestion className="h-4 w-4" />聞くこと</p>
          <ul className="space-y-1.5 text-sm">{ASK.map((t) => <li key={t} className="rounded-lg bg-muted/50 px-3 py-2">{t}</li>)}</ul>
        </div>
        <div className="mt-4">
          <p className="mb-1.5 flex items-center gap-1.5 text-sm font-semibold"><Lightbulb className="h-4 w-4" />書くときの注意点</p>
          <ul className="list-disc space-y-1.5 pl-5 text-sm text-muted-foreground">{NOTES.map((t) => <li key={t}>{t}</li>)}</ul>
        </div>
      </aside>
    </div>
  );
}
