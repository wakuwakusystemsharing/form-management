'use client';

/**
 * ヒアリングシートの入力画面（抽選フォーム）
 * ほかのシートと同じ作り: 画面共有で映ってよい（このシートの内容だけ）・最低限の項目 + 「詳細」・「あとで確認」
 */
import { useMemo, useState } from 'react';
import { Plus, Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { HearingShell, MeetingFields, SaveBar, SectionCard } from '@/components/hearing/HearingParts';
import { normalizeHearingInput, validateHearingInput } from '@/lib/hearing-sheet';
import {
  emptyLotteryPrize,
  emptyLotteryQuestion,
  LOTTERY_ANIMATIONS,
  LOTTERY_HEARING_LIMITS,
  LOTTERY_LIMITS,
  LOTTERY_SECTION_GUIDES,
  LOTTERY_TYPES,
  lotteryOdds,
  lotterySectionStatuses,
} from '@/lib/hearing-lottery';
import { isSurveyChoiceType, SURVEY_HEARING_TYPES } from '@/lib/hearing-survey';
import type { HearingStatus, LotteryHearingData, LotteryHearingPrize, LotteryHearingQuestion } from '@/types/hearing';

export interface LotteryEditorValue {
  store_name: string;
  meeting_date: string;
  staff_name: string;
  lottery: LotteryHearingData;
  pending: string[];
}

interface Props {
  value: LotteryEditorValue;
  onChange: (next: LotteryEditorValue) => void;
  onSave: (status: HearingStatus) => void;
  saving: boolean;
  readOnly?: boolean;
}

/** 数字の欄: 空 = null */
const toCount = (v: string): number | null => (v.trim() === '' || !Number.isFinite(Number(v)) || Number(v) < 0 ? null : Math.floor(Number(v)));

function Check({ checked, onChange, children, slot }: { checked: boolean; onChange: (v: boolean) => void; children: React.ReactNode; slot?: string }) {
  return (
    <label className="flex cursor-pointer items-center gap-2 text-sm">
      <input type="checkbox" className="h-4 w-4" checked={checked} onChange={(e) => onChange(e.target.checked)} data-slot={slot} />
      {children}
    </label>
  );
}

function Choice<T extends string>({ value, options, onChange, name }: { value: T; options: Array<{ id: T; label: string; hint?: string }>; onChange: (v: T) => void; name: string }) {
  return (
    <div className="flex flex-wrap gap-2" role="radiogroup" aria-label={name}>
      {options.map((o) => (
        <button key={o.id} type="button" role="radio" aria-checked={value === o.id} onClick={() => onChange(o.id)} data-slot={`lottery-${name}-${o.id}`}
          className={`rounded-lg border px-3 py-2 text-left text-sm ${value === o.id ? 'border-foreground bg-foreground text-background' : 'bg-background hover:bg-muted'}`}>
          <span className="font-medium">{o.label}</span>
          {o.hint && <span className={`mt-0.5 block text-xs ${value === o.id ? 'opacity-80' : 'text-muted-foreground'}`}>{o.hint}</span>}
        </button>
      ))}
    </div>
  );
}

export default function LotterySheetEditor({ value, onChange, onSave, saving, readOnly }: Props) {
  const d = value.lottery;
  const deferred = d.lottery_type === 'deferred';
  const [active, setActive] = useState('meeting');
  const set = (patch: Partial<LotteryHearingData>) => onChange({ ...value, lottery: { ...d, ...patch } });
  const setPrize = (i: number, patch: Partial<LotteryHearingPrize>) => set({ prizes: d.prizes.map((p, k) => (k === i ? { ...p, ...patch } : p)) });
  const setQuestion = (i: number, patch: Partial<LotteryHearingQuestion>) => set({ pre_questions: d.pre_questions.map((q, k) => (k === i ? { ...q, ...patch } : q)) });
  const togglePending = (key: string) =>
    onChange({ ...value, pending: value.pending.includes(key) ? value.pending.filter((k) => k !== key) : [...value.pending, key] });

  const statuses = useMemo(() => lotterySectionStatuses({ ...value, meeting_date: value.meeting_date || null }), [value]);
  const missing = useMemo(() => validateHearingInput(normalizeHearingInput({ ...value, kind: 'lottery', status: 'ready' })), [value]);
  const odds = lotteryOdds(d);
  const common = { active, onActivate: setActive, pending: value.pending, onTogglePending: togglePending, readOnly };
  const heading = (id: string) => LOTTERY_SECTION_GUIDES.find((g) => g.id === id)?.heading || '';

  return (
    <HearingShell guides={LOTTERY_SECTION_GUIDES} statuses={statuses} active={active} onActivate={setActive} slot="lottery-editor">
      <SectionCard id="meeting" heading={heading('meeting')} {...common} pendingKey={null}>
        <MeetingFields value={value} onChange={(patch) => onChange({ ...value, ...patch })} />
      </SectionCard>

      <SectionCard
        id="form"
        heading={heading('form')}
        pendingKey="lottery_form"
        {...common}
        detail={
          <div className="space-y-1">
            <Label htmlFor="lt-notice">参加の前に読んでほしい注意書き（任意）</Label>
            <Textarea id="lt-notice" rows={3} value={d.notice} maxLength={LOTTERY_HEARING_LIMITS.text} onChange={(e) => set({ notice: e.target.value })} />
          </div>
        }
      >
        <div className="space-y-1">
          <Label htmlFor="lt-form-name">抽選の名前 <span className="text-destructive">*</span></Label>
          <Input id="lt-form-name" value={d.form_name} maxLength={LOTTERY_HEARING_LIMITS.name} onChange={(e) => set({ form_name: e.target.value })} placeholder="例: 3 周年ありがとう抽選会" />
        </div>
        <div className="space-y-1">
          <Label>結果の出し方</Label>
          <Choice name="type" value={d.lottery_type} options={LOTTERY_TYPES} onChange={(v) => set({ lottery_type: v, ...(v === 'deferred' ? { limit: 'once' as const } : {}) })} />
        </div>
      </SectionCard>

      <SectionCard
        id="prizes"
        heading={heading('prizes')}
        hint={deferred ? '賞品の名前・内容と、当選する人数を入れます。' : '賞品の名前・内容・当たる確率・用意する数を入れます。数を決めない賞品は、数を空のままにします。'}
        pendingKey="lottery_prizes"
        {...common}
        detail={
          <>
            <p className="text-xs text-muted-foreground">当選した特典を使える期間は、賞品ごとの「使える日数」で決めます（空 = 期限なし）。</p>
            {d.prizes.map((p, i) => (
              <div key={i} className="flex flex-wrap items-center gap-2 text-sm">
                <span className="min-w-0 flex-1 truncate">{p.name || `賞品 ${i + 1}`}</span>
                <span className="text-muted-foreground">当選から</span>
                <Input className="w-24" inputMode="numeric" value={p.expires_in_days ?? ''} aria-label={`賞品 ${i + 1} の使える日数`} onChange={(e) => setPrize(i, { expires_in_days: toCount(e.target.value) })} />
                <span className="text-muted-foreground">日</span>
              </div>
            ))}
            {!deferred && (
              <>
                <Check checked={d.consolation_enabled} onChange={(v) => set({ consolation_enabled: v })} slot="lottery-consolation">はずれた方に、残念賞を渡す</Check>
                {d.consolation_enabled && (
                  <div className="grid gap-2 sm:grid-cols-2">
                    <Input value={d.consolation_name} maxLength={LOTTERY_HEARING_LIMITS.name} placeholder="残念賞の名前（例: 参加賞）" aria-label="残念賞の名前" onChange={(e) => set({ consolation_name: e.target.value })} />
                    <Input value={d.consolation_description} maxLength={LOTTERY_HEARING_LIMITS.title} placeholder="内容（例: 次回 100 円引き）" aria-label="残念賞の内容" onChange={(e) => set({ consolation_description: e.target.value })} />
                  </div>
                )}
                <Check checked={d.no_lose} onChange={(v) => set({ no_lose: v })} slot="lottery-no-lose">はずれを作らない（必ず何かが当たる。賞品が無くなったら抽選は終わり）</Check>
              </>
            )}
          </>
        }
      >
        {d.prizes.map((p, i) => (
          <div key={i} className="flex flex-wrap items-center gap-2 rounded-lg border bg-background p-3" data-slot="lottery-prize">
            <Input className="min-w-0 flex-1 basis-40" value={p.name} maxLength={LOTTERY_HEARING_LIMITS.name} placeholder={`賞品の名前（例: ${['A賞', 'B賞', 'C賞'][i] || '賞'}）`} aria-label={`賞品 ${i + 1} の名前`} onChange={(e) => setPrize(i, { name: e.target.value })} />
            <Input className="min-w-0 flex-[2] basis-56" value={p.description} maxLength={LOTTERY_HEARING_LIMITS.title} placeholder="内容（例: お会計 10% OFF）" aria-label={`賞品 ${i + 1} の内容`} onChange={(e) => setPrize(i, { description: e.target.value })} />
            {!deferred && (
              <label className="flex items-center gap-1 text-sm">
                <Input className="w-20" inputMode="decimal" value={p.probability === 0 ? '' : p.probability} placeholder="0" aria-label={`賞品 ${i + 1} の当たる確率`} onChange={(e) => setPrize(i, { probability: Number.isFinite(Number(e.target.value)) && Number(e.target.value) >= 0 ? Number(e.target.value) : 0 })} />%
              </label>
            )}
            <label className="flex items-center gap-1 text-sm">
              <Input className="w-20" inputMode="numeric" value={p.stock ?? ''} placeholder={deferred ? '1' : '決めない'} aria-label={deferred ? `賞品 ${i + 1} の当選する人数` : `賞品 ${i + 1} の用意する数`} onChange={(e) => setPrize(i, { stock: toCount(e.target.value) })} />{deferred ? '人' : '個'}
            </label>
            <Button type="button" variant="ghost" size="sm" aria-label="この賞品を消す" disabled={d.prizes.length <= 1} onClick={() => set({ prizes: d.prizes.filter((_, k) => k !== i) })}>
              <Trash2 className="h-4 w-4" />
            </Button>
          </div>
        ))}
        <div className="flex flex-wrap items-center gap-3">
          <Button type="button" variant="outline" size="sm" disabled={d.prizes.length >= LOTTERY_HEARING_LIMITS.prizes} onClick={() => set({ prizes: [...d.prizes, emptyLotteryPrize()] })} data-slot="lottery-add-prize">
            <Plus className="mr-1 h-4 w-4" />賞品を足す
          </Button>
          {!deferred && (
            <p className={`text-sm ${odds.over ? 'font-semibold text-red-600' : 'text-muted-foreground'}`} data-slot="lottery-odds" aria-live="polite">
              当たる確率の合計 {odds.total}%{odds.over ? '（100% を超えています）' : d.no_lose ? '（はずれは作らない）' : ` / はずれ ${odds.lose}%`}
            </p>
          )}
        </div>
      </SectionCard>

      <SectionCard
        id="rules"
        heading={heading('rules')}
        pendingKey="lottery_rules"
        {...common}
        detail={
          <>
            <Check checked={d.require_friend} onChange={(v) => set({ require_friend: v })}>友だち追加している方だけ参加できる</Check>
            <div className="space-y-2">
              <p className="text-sm font-medium">参加の前に聞く質問（任意）</p>
              {d.pre_questions.map((q, i) => (
                <div key={i} className="space-y-1.5 rounded-lg border bg-background p-2" data-slot="lottery-question">
                  <div className="flex flex-wrap items-center gap-2">
                    <Input className="min-w-0 flex-1 basis-48" value={q.title} maxLength={LOTTERY_HEARING_LIMITS.title} placeholder="質問文（例: お名前）" aria-label={`参加の前の質問 ${i + 1}`} onChange={(e) => setQuestion(i, { title: e.target.value })} />
                    <select className="h-10 rounded-md border bg-background px-2 text-sm" value={q.type} aria-label="答え方" onChange={(e) => setQuestion(i, { type: e.target.value as LotteryHearingQuestion['type'] })}>
                      {SURVEY_HEARING_TYPES.map((t) => <option key={t.id} value={t.id}>{t.label}</option>)}
                    </select>
                    <Check checked={q.required} onChange={(v) => setQuestion(i, { required: v })}>必須</Check>
                    <Button type="button" variant="ghost" size="sm" aria-label="この質問を消す" onClick={() => set({ pre_questions: d.pre_questions.filter((_, k) => k !== i) })}>
                      <Trash2 className="h-4 w-4" />
                    </Button>
                  </div>
                  {isSurveyChoiceType(q.type) && (
                    <Input value={q.options_text} maxLength={LOTTERY_HEARING_LIMITS.text} placeholder="選択肢を「、」で区切って入れる（例: Instagram、紹介、通りがかり）" aria-label={`参加の前の質問 ${i + 1} の選択肢`} onChange={(e) => setQuestion(i, { options_text: e.target.value })} />
                  )}
                </div>
              ))}
              <Button type="button" variant="ghost" size="sm" className="h-8 text-xs" disabled={d.pre_questions.length >= LOTTERY_HEARING_LIMITS.questions} onClick={() => set({ pre_questions: [...d.pre_questions, emptyLotteryQuestion()] })} data-slot="lottery-add-question">
                <Plus className="mr-1 h-3.5 w-3.5" />質問を足す
              </Button>
            </div>
          </>
        }
      >
        <div className="space-y-1">
          <Label>参加できる回数</Label>
          {deferred ? (
            <p className="text-sm text-muted-foreground" data-slot="lottery-limit-fixed">「あとで抽選する」は、1 人 1 回だけです。</p>
          ) : (
            <div className="flex flex-wrap items-center gap-2">
              <Choice name="limit" value={d.limit} options={LOTTERY_LIMITS} onChange={(v) => set({ limit: v })} />
              {d.limit === 'period_n' && (
                <label className="flex items-center gap-1 text-sm">
                  <Input className="w-20" inputMode="numeric" value={d.period_max} aria-label="期間中に参加できる回数" onChange={(e) => set({ period_max: Math.max(1, toCount(e.target.value) ?? 1) })} />回まで
                </label>
              )}
            </div>
          )}
        </div>
        <div className="grid gap-3 sm:grid-cols-3">
          <div className="space-y-1">
            <Label htmlFor="lt-start">受付を始める日（任意）</Label>
            <Input id="lt-start" type="date" value={d.period_start} onChange={(e) => set({ period_start: e.target.value })} />
          </div>
          <div className="space-y-1">
            <Label htmlFor="lt-end">{deferred ? <>応募の締切の日 <span className="text-destructive">*</span></> : '受付を終える日（任意）'}</Label>
            <Input id="lt-end" type="date" value={d.period_end} onChange={(e) => set({ period_end: e.target.value })} />
          </div>
          {deferred && (
            <div className="space-y-1">
              <Label htmlFor="lt-draw">抽選する予定の日（任意）</Label>
              <Input id="lt-draw" type="date" value={d.draw_date} onChange={(e) => set({ draw_date: e.target.value })} />
            </div>
          )}
        </div>
      </SectionCard>

      <SectionCard
        id="look"
        heading={heading('look')}
        pendingKey="lottery_look"
        {...common}
        detail={
          <>
            {!deferred && <Check checked={d.show_probability} onChange={(v) => set({ show_probability: v })}>当たる確率を、お客様に見せる</Check>}
            <Check checked={d.show_stock} onChange={(v) => set({ show_stock: v })}>残りの数を、お客様に見せる</Check>
            <Check checked={d.auto_send} onChange={(v) => set({ auto_send: v })}>結果を自動でトークに送る（送信ボタンを出さない）</Check>
            <Check checked={d.allow_self_redeem} onChange={(v) => set({ allow_self_redeem: v })}>お客様が自分で「使用済みにする」を押せる</Check>
          </>
        }
      >
        {!deferred && (
          <div className="space-y-1">
            <Label>結果の演出</Label>
            <Choice name="animation" value={d.animation} options={LOTTERY_ANIMATIONS} onChange={(v) => set({ animation: v })} />
          </div>
        )}
        <div className="space-y-1">
          <Label>引き換えの方法</Label>
          <Choice name="redeem" value={d.redeem_method} options={[{ id: 'code', label: '画面のコードを見せる' }, { id: 'qr', label: 'QR コードを店舗が読み取る' }]} onChange={(v) => set({ redeem_method: v })} />
        </div>
      </SectionCard>

      <SectionCard id="memo" heading={heading('memo')} hint="上の項目に無いご要望は、ここに書きます（構築のときに反映します）。" {...common} pendingKey={null}>
        <Textarea rows={4} value={d.memo} maxLength={LOTTERY_HEARING_LIMITS.memo} onChange={(e) => set({ memo: e.target.value })} aria-label="そのほかの要望" />
      </SectionCard>

      {!readOnly && <SaveBar missing={missing} canDraft={!!value.store_name.trim()} saving={saving} onSave={onSave} />}
    </HearingShell>
  );
}
