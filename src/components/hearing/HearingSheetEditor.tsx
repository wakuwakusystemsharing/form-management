'use client';

/**
 * ヒアリングシートの入力画面（予約フォーム）
 * ミーティング中に、店舗の担当者と画面共有しながら入力する画面。
 * - 出すのは、このシートの内容だけ（ほかの店舗の名前・LIFF ID・構築する人のメモは出さない）
 * - 各欄は「最低限の項目」だけを並べ、「詳細」を押すと細かい項目が開く
 * - その場で決まらない欄には「あとで確認」を付けられる（足りなくても「未反映」にできる）
 */
import { useMemo, useState, type ReactNode } from 'react';
import { Check as CheckIcon, ChevronDown, ChevronUp, Circle, Clock, Lightbulb, MessageCircleQuestion, Plus, Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import {
  emptyHearingCustomField,
  emptyHearingMenu,
  HEARING_FIELD_TYPES,
  isChoiceFieldType,
  visibleHearingSections,
  HEARING_LIMITS,
  hearingSectionStatuses,
  type HearingSectionId,
  type HearingSectionStatus,
  HEARING_TIME_INTERVALS,
  HEARING_WEEKDAYS,
  normalizeHearingInput,
  validateHearingInput,
} from '@/lib/hearing-sheet';
import type { HearingCustomField, HearingMenu, HearingStatus, ReservationHearingData } from '@/types/hearing';

export interface HearingEditorValue {
  store_name: string;
  meeting_date: string;
  staff_name: string;
  data: ReservationHearingData;
  pending: string[];
}

interface Props {
  value: HearingEditorValue;
  onChange: (next: HearingEditorValue) => void;
  /** status = draft（入力中のまま保存）/ ready（未反映の一覧に入れる） */
  onSave: (status: HearingStatus) => void;
  saving: boolean;
  /** 反映済みのシートは見るだけ */
  readOnly?: boolean;
}

const CANCEL_HOURS = [0, 1, 2, 3, 6, 12, 24, 48, 72];

function Section({
  slot, title, hint, pendingKey, pending, onTogglePending, detail, children, readOnly, active, onActivate,
}: {
  slot: HearingSectionId;
  active: HearingSectionId;
  onActivate: (id: HearingSectionId) => void;
  title: string;
  hint?: string;
  pendingKey: string;
  pending: string[];
  onTogglePending: (key: string) => void;
  detail?: ReactNode;
  children: ReactNode;
  readOnly?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const later = pending.includes(pendingKey);
  return (
    <section
      id={`hs-sec-${slot}`}
      data-slot={`hearing-section-${slot}`}
      data-active={active === slot}
      onFocusCapture={() => onActivate(slot)}
      onPointerDownCapture={() => onActivate(slot)}
      className={`scroll-mt-20 rounded-xl border bg-card p-4 transition-shadow sm:p-5 ${later ? 'border-amber-400' : ''} ${active === slot ? 'ring-2 ring-foreground/15' : ''}`}
    >
      <div className="mb-3 flex flex-wrap items-start justify-between gap-2">
        <div>
          <h2 className="text-base font-semibold">{title}</h2>
          {hint && <p className="mt-0.5 text-xs text-muted-foreground">{hint}</p>}
        </div>
        <label className={`flex cursor-pointer items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs ${later ? 'border-amber-400 bg-amber-50 text-amber-800' : 'text-muted-foreground'}`}>
          <input type="checkbox" className="h-3.5 w-3.5" checked={later} disabled={readOnly} onChange={() => onTogglePending(pendingKey)} data-slot={`hearing-pending-${pendingKey}`} />
          <Clock className="h-3.5 w-3.5" />
          あとで確認
        </label>
      </div>
      <fieldset disabled={readOnly} className="space-y-3">
        {children}
        {detail && (
          <div>
            <Button type="button" variant="outline" size="sm" onClick={() => setOpen((v) => !v)} data-slot={`hearing-detail-${slot}`} aria-expanded={open}>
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

function Check({ label, checked, onChange, slot }: { label: string; checked: boolean; onChange: (v: boolean) => void; slot?: string }) {
  return (
    <label className="flex cursor-pointer items-center gap-2 text-sm">
      <input type="checkbox" className="h-4 w-4" checked={checked} onChange={(e) => onChange(e.target.checked)} data-slot={slot} />
      {label}
    </label>
  );
}

function Choice<T extends string>({ value, options, onChange, slot }: { value: T; options: Array<{ value: T; label: string; note?: string }>; onChange: (v: T) => void; slot: string }) {
  return (
    <div className="grid gap-2 sm:grid-cols-2" role="radiogroup" data-slot={slot}>
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          role="radio"
          aria-checked={value === o.value}
          onClick={() => onChange(o.value)}
          className={`rounded-lg border p-3 text-left text-sm transition-colors ${value === o.value ? 'border-foreground bg-foreground/5 font-medium' : 'hover:bg-muted/50'}`}
        >
          {o.label}
          {o.note && <span className="mt-0.5 block text-xs font-normal text-muted-foreground">{o.note}</span>}
        </button>
      ))}
    </div>
  );
}

const num = (v: string) => (v === '' ? 0 : Math.max(0, Math.round(Number(v)) || 0));

const STATUS_LABEL: Record<HearingSectionStatus, string> = { done: '入力済み', todo: 'まだ', later: 'あとで確認', optional: '' };

function StatusMark({ status }: { status: HearingSectionStatus }) {
  if (status === 'done') return <CheckIcon className="h-4 w-4 shrink-0 text-emerald-600" />;
  if (status === 'later') return <Clock className="h-4 w-4 shrink-0 text-amber-600" />;
  return <Circle className={`h-4 w-4 shrink-0 ${status === 'todo' ? 'text-red-400' : 'text-muted-foreground/40'}`} />;
}

export default function HearingSheetEditor({ value, onChange, onSave, saving, readOnly }: Props) {
  const d = value.data;
  const [active, setActive] = useState<HearingSectionId>('meeting');
  const statuses = useMemo(() => hearingSectionStatuses({ ...value, meeting_date: value.meeting_date || null }), [value]);
  // 「第一〜第三希望を出す」のときは、受付のルール・スタッフの指名・キャンセルの決まりを出さない（番号は詰める）
  const sections = useMemo(() => visibleHearingSections(d), [d]);
  const shown = (id: HearingSectionId) => sections.some((g) => g.id === id);
  const heading = (id: HearingSectionId) => sections.find((g) => g.id === id)?.heading || '';
  const guide = sections.find((g) => g.id === active) || sections[0];
  const jumpTo = (id: HearingSectionId) => {
    setActive(id);
    document.getElementById(`hs-sec-${id}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };
  const plainSection = (id: HearingSectionId) => ({
    id: `hs-sec-${id}`,
    'data-active': active === id,
    onFocusCapture: () => setActive(id),
    onPointerDownCapture: () => setActive(id),
    className: `scroll-mt-20 rounded-xl border bg-card p-4 transition-shadow sm:p-5 ${active === id ? 'ring-2 ring-foreground/15' : ''}`,
  });
  const set = (patch: Partial<ReservationHearingData>) => onChange({ ...value, data: { ...d, ...patch } });
  const togglePending = (key: string) =>
    onChange({ ...value, pending: value.pending.includes(key) ? value.pending.filter((k) => k !== key) : [...value.pending, key] });
  const sectionProps = { pending: value.pending, onTogglePending: togglePending, readOnly, active, onActivate: setActive };

  /** 「未反映」にするのに足りない所（保存ボタンの上に出す） */
  const missing = useMemo(() => validateHearingInput(normalizeHearingInput({ ...value, status: 'ready' })), [value]);

  const setMenu = (ci: number, mi: number, patch: Partial<HearingMenu>) =>
    set({ categories: d.categories.map((c, i) => (i !== ci ? c : { ...c, menus: c.menus.map((m, j) => (j !== mi ? m : { ...m, ...patch })) })) });
  const multiCategory = d.categories.length > 1;

  return (
    <div className="grid w-full items-start gap-4 lg:grid-cols-[13rem_minmax(0,1fr)_22rem] xl:grid-cols-[15rem_minmax(0,1fr)_26rem]" data-slot="hearing-editor">
      {/* 左: 進み具合（押すとその欄へ移る） */}
      <nav className="sticky top-[4.5rem] hidden rounded-xl border bg-card p-3 lg:block" aria-label="入力の進み具合" data-slot="hearing-progress">
        <p className="mb-2 px-1 text-xs font-semibold text-muted-foreground">進み具合</p>
        <ul className="space-y-0.5">
          {sections.map((g) => (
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

      <div className="min-w-0 space-y-4">
      <section {...plainSection('meeting')} data-slot="hearing-section-meeting">
        <h2 className="mb-3 text-base font-semibold">ミーティング</h2>
        <fieldset disabled={readOnly} className="grid gap-3 sm:grid-cols-3">
          <div className="space-y-1">
            <Label htmlFor="hs-store">店舗名 <span className="text-destructive">*</span></Label>
            <Input id="hs-store" value={value.store_name} maxLength={HEARING_LIMITS.name} onChange={(e) => onChange({ ...value, store_name: e.target.value })} placeholder="例: ヘアサロン サンプル" />
          </div>
          <div className="space-y-1">
            <Label htmlFor="hs-date">ミーティングの日 <span className="text-destructive">*</span></Label>
            <Input id="hs-date" type="date" value={value.meeting_date} onChange={(e) => onChange({ ...value, meeting_date: e.target.value })} />
          </div>
          <div className="space-y-1">
            <Label htmlFor="hs-staff">担当者</Label>
            <Input id="hs-staff" value={value.staff_name} maxLength={HEARING_LIMITS.name} onChange={(e) => onChange({ ...value, staff_name: e.target.value })} />
          </div>
        </fieldset>
      </section>

      <Section slot="form" title={heading('form')} pendingKey="form_name" {...sectionProps}>
        <div className="space-y-1">
          <Label htmlFor="hs-form-name">フォーム名 <span className="text-destructive">*</span></Label>
          <Input id="hs-form-name" value={d.form_name} maxLength={HEARING_LIMITS.name} onChange={(e) => set({ form_name: e.target.value })} placeholder="例: ご予約フォーム" />
        </div>
        <Choice
          slot="hearing-form-type"
          value={d.form_type}
          onChange={(v) => set({ form_type: v })}
          options={[
            { value: 'line', label: 'LINE で予約', note: '公式 LINE のトークから開くフォーム' },
            { value: 'web', label: 'Web で予約', note: 'URL だけで開けるフォーム（メールで通知）' },
          ]}
        />
      </Section>

      <Section
        slot="menus"
        title={heading('menus')}
        hint="名前・料金・所要時間を入れます。オプションは各メニューの「オプションを足す」から。"
        pendingKey="menus"
        {...sectionProps}
        detail={
          <>
            <Check label="メニューを 2 つ以上選べるようにする" checked={d.multiple_selection} onChange={(v) => set({ multiple_selection: v })} />
            <div>
              <Button type="button" variant="outline" size="sm" disabled={d.categories.length >= HEARING_LIMITS.categories} onClick={() => set({ categories: [...d.categories, { name: '', menus: [emptyHearingMenu()] }] })} data-slot="hearing-add-category">
                <Plus className="mr-1 h-4 w-4" />カテゴリーを足す（メニューをグループに分ける）
              </Button>
            </div>
          </>
        }
      >
        {d.categories.map((cat, ci) => (
          <div key={ci} className={multiCategory ? 'space-y-2 rounded-lg border p-3' : 'space-y-2'} data-slot="hearing-category">
            {multiCategory && (
              <div className="flex items-center gap-2">
                <Input value={cat.name} maxLength={HEARING_LIMITS.name} placeholder={`カテゴリー名（例: カット）`} aria-label="カテゴリー名" onChange={(e) => set({ categories: d.categories.map((c, i) => (i === ci ? { ...c, name: e.target.value } : c)) })} />
                <Button type="button" variant="ghost" size="sm" aria-label="このカテゴリーを消す" onClick={() => set({ categories: d.categories.filter((_, i) => i !== ci) })}>
                  <Trash2 className="h-4 w-4" />
                </Button>
              </div>
            )}
            {cat.menus.map((menu, mi) => (
              <div key={mi} className="rounded-lg border bg-background p-3" data-slot="hearing-menu">
                <div className="grid grid-cols-[1fr_auto] gap-2 sm:grid-cols-[1fr_7rem_6rem_auto]">
                  <Input value={menu.name} maxLength={HEARING_LIMITS.name} placeholder="メニュー名" aria-label="メニュー名" onChange={(e) => setMenu(ci, mi, { name: e.target.value })} className="col-span-2 sm:col-span-1" />
                  <div className="flex items-center gap-1">
                    <Input type="number" min={0} inputMode="numeric" value={menu.price || ''} placeholder="0" aria-label="料金（円）" onChange={(e) => setMenu(ci, mi, { price: num(e.target.value) })} />
                    <span className="text-xs text-muted-foreground">円</span>
                  </div>
                  <div className="flex items-center gap-1">
                    <Input type="number" min={0} step={5} inputMode="numeric" value={menu.duration || ''} placeholder="0" aria-label="所要時間（分）" onChange={(e) => setMenu(ci, mi, { duration: num(e.target.value) })} />
                    <span className="text-xs text-muted-foreground">分</span>
                  </div>
                  <Button type="button" variant="ghost" size="sm" aria-label="このメニューを消す" disabled={cat.menus.length <= 1 && d.categories.length <= 1} onClick={() => set({ categories: d.categories.map((c, i) => (i === ci ? { ...c, menus: c.menus.filter((_, j) => j !== mi) } : c)) })}>
                    <Trash2 className="h-4 w-4" />
                  </Button>
                </div>
                {menu.options.map((opt, oi) => (
                  <div key={oi} className="mt-2 grid grid-cols-[1fr_auto] gap-2 pl-4 sm:grid-cols-[1fr_7rem_6rem_auto]" data-slot="hearing-option">
                    <Input value={opt.name} maxLength={HEARING_LIMITS.name} placeholder="オプション名" aria-label="オプション名" className="col-span-2 sm:col-span-1" onChange={(e) => setMenu(ci, mi, { options: menu.options.map((o, k) => (k === oi ? { ...o, name: e.target.value } : o)) })} />
                    <div className="flex items-center gap-1">
                      <Input type="number" min={0} inputMode="numeric" value={opt.price || ''} placeholder="0" aria-label="オプションの料金（円）" onChange={(e) => setMenu(ci, mi, { options: menu.options.map((o, k) => (k === oi ? { ...o, price: num(e.target.value) } : o)) })} />
                      <span className="text-xs text-muted-foreground">円</span>
                    </div>
                    <div className="flex items-center gap-1">
                      <Input type="number" min={0} step={5} inputMode="numeric" value={opt.duration || ''} placeholder="0" aria-label="オプションの時間（分）" onChange={(e) => setMenu(ci, mi, { options: menu.options.map((o, k) => (k === oi ? { ...o, duration: num(e.target.value) } : o)) })} />
                      <span className="text-xs text-muted-foreground">分</span>
                    </div>
                    <Button type="button" variant="ghost" size="sm" aria-label="このオプションを消す" onClick={() => setMenu(ci, mi, { options: menu.options.filter((_, k) => k !== oi) })}>
                      <Trash2 className="h-4 w-4" />
                    </Button>
                  </div>
                ))}
                <div className="mt-2 flex flex-wrap gap-2">
                  <Button type="button" variant="ghost" size="sm" className="h-8 text-xs" disabled={menu.options.length >= HEARING_LIMITS.options} onClick={() => setMenu(ci, mi, { options: [...menu.options, { name: '', price: 0, duration: 0 }] })} data-slot="hearing-add-option">
                    <Plus className="mr-1 h-3.5 w-3.5" />オプションを足す
                  </Button>
                </div>
                {(menu.description || menu.options.length > 0) && (
                  <Textarea value={menu.description} maxLength={HEARING_LIMITS.text} rows={2} placeholder="メニューの説明（任意）" aria-label="メニューの説明" className="mt-2" onChange={(e) => setMenu(ci, mi, { description: e.target.value })} />
                )}
              </div>
            ))}
            <Button type="button" variant="outline" size="sm" disabled={cat.menus.length >= HEARING_LIMITS.menus} onClick={() => set({ categories: d.categories.map((c, i) => (i === ci ? { ...c, menus: [...c.menus, emptyHearingMenu()] } : c)) })} data-slot="hearing-add-menu">
              <Plus className="mr-1 h-4 w-4" />メニューを足す
            </Button>
          </div>
        ))}
      </Section>

      <Section slot="datetime" title={heading('datetime')} pendingKey="booking_mode" {...sectionProps}>
        <Choice
          slot="hearing-booking-mode"
          value={d.booking_mode}
          onChange={(v) => set({ booking_mode: v })}
          options={[
            { value: 'calendar', label: '空いている時間を選ぶ', note: 'カレンダーに 〇✕ が出て、その場で予約が決まる' },
            { value: 'multiple_dates', label: '第一〜第三希望を出す', note: '希望の日時を 3 つまで送り、店舗が決めて連絡する' },
          ]}
        />
        <div className="flex items-center gap-2">
          <Label htmlFor="hs-interval" className="shrink-0">時間の刻み</Label>
          <select id="hs-interval" className="h-10 rounded-md border bg-background px-2 text-sm" value={d.time_interval} onChange={(e) => set({ time_interval: Number(e.target.value) as ReservationHearingData['time_interval'] })}>
            {HEARING_TIME_INTERVALS.map((n) => <option key={n} value={n}>{n}分ごと</option>)}
          </select>
        </div>
      </Section>

      <Section
        slot="hours"
        title={heading('hours')}
        hint="予約を受け付ける時間です。休みの曜日は「定休日」にチェックを入れます。"
        pendingKey="business_hours"
        {...sectionProps}
        detail={<Check label="祝日は休みにする" checked={d.holidays_closed} onChange={(v) => set({ holidays_closed: v })} />}
      >
        <div className="space-y-1.5">
          {HEARING_WEEKDAYS.map((day) => {
            const h = d.business_hours[day.key];
            const setDay = (patch: Partial<typeof h>) => set({ business_hours: { ...d.business_hours, [day.key]: { ...h, ...patch } } });
            return (
              <div key={day.key} className="flex flex-wrap items-center gap-2" data-slot="hearing-day">
                <span className="w-6 text-sm font-medium">{day.label}</span>
                <Input type="time" className="w-28" value={h.open} disabled={h.closed} aria-label={`${day.label}曜日の開始`} onChange={(e) => setDay({ open: e.target.value })} />
                <span className="text-muted-foreground">〜</span>
                <Input type="time" className="w-28" value={h.close} disabled={h.closed} aria-label={`${day.label}曜日の終了`} onChange={(e) => setDay({ close: e.target.value })} />
                <Check label="定休日" checked={h.closed} onChange={(v) => setDay({ closed: v })} />
              </div>
            );
          })}
        </div>
        <Button type="button" variant="ghost" size="sm" className="h-8 text-xs" onClick={() => {
          const m = d.business_hours.monday;
          const next = { ...d.business_hours };
          for (const day of HEARING_WEEKDAYS) next[day.key] = { ...next[day.key], open: m.open, close: m.close };
          set({ business_hours: next });
        }}>
          月曜日の時間をすべての曜日に入れる
        </Button>
      </Section>

      {shown('rules') && (
      <Section
        slot="rules"
        title={heading('rules')}
        hint={`予約できる期間: ${d.min_advance_days === 0 ? '当日' : `${d.min_advance_days}日後`}から ${d.advance_booking_days}日先まで（変えるときは「詳細」）`}
        pendingKey="booking_rules"
        {...sectionProps}
        detail={
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1">
              <Label htmlFor="hs-min">何日後から予約できるか</Label>
              <Input id="hs-min" type="number" min={0} max={60} value={d.min_advance_days} onChange={(e) => set({ min_advance_days: num(e.target.value) })} />
              <p className="text-xs text-muted-foreground">0 = 当日から</p>
            </div>
            <div className="space-y-1">
              <Label htmlFor="hs-adv">何日先まで予約できるか</Label>
              <Input id="hs-adv" type="number" min={1} max={365} value={d.advance_booking_days} onChange={(e) => set({ advance_booking_days: Math.max(1, num(e.target.value)) })} />
            </div>
          </div>
        }
      >
        <div className="flex flex-wrap items-center gap-2">
          <Label htmlFor="hs-max" className="shrink-0">同じ時間に受けられる予約</Label>
          <Input id="hs-max" type="number" min={1} max={99} className="w-24" value={d.max_concurrent} onChange={(e) => set({ max_concurrent: Math.max(1, num(e.target.value)) })} />
          <span className="text-sm text-muted-foreground">件まで</span>
        </div>
      </Section>
      )}

      <Section
        slot="customer"
        title={heading('customer')}
        hint="お名前は必ず聞きます。"
        pendingKey="customer_items"
        {...sectionProps}
        detail={
          <>
            <Check label="性別" checked={d.ask_gender} onChange={(v) => set({ ask_gender: v })} />
            <Check label="ご来店回数（初回 / 2回目以降）" checked={d.ask_visit_count} onChange={(v) => set({ ask_visit_count: v })} />
            <div className="space-y-2 border-t pt-3" data-slot="hearing-custom-fields">
              <p className="text-sm font-medium">追加の質問（自由に作る項目）</p>
              {d.custom_fields.map((f, i) => {
                const setField = (patch: Partial<HearingCustomField>) => set({ custom_fields: d.custom_fields.map((x, k) => (k === i ? { ...x, ...patch } : x)) });
                return (
                  <div key={i} className="space-y-2 rounded-lg border bg-background p-3" data-slot="hearing-custom-field">
                    <div className="grid gap-2 sm:grid-cols-[1fr_12rem_auto_auto]">
                      <Input value={f.label} maxLength={HEARING_LIMITS.name} placeholder="質問（例: ご来店のきっかけ）" aria-label="質問" onChange={(e) => setField({ label: e.target.value })} />
                      <select className="h-10 rounded-md border bg-background px-2 text-sm" value={f.type} aria-label="答え方" onChange={(e) => {
                        const type = e.target.value as HearingCustomField['type'];
                        setField({ type, options: isChoiceFieldType(type) ? (f.options.length > 0 ? f.options : ['']) : [] });
                      }}>
                        {HEARING_FIELD_TYPES.map((t) => <option key={t.id} value={t.id}>{t.label}</option>)}
                      </select>
                      <Check label="必須" checked={f.required} onChange={(v) => setField({ required: v })} />
                      <Button type="button" variant="ghost" size="sm" aria-label="この質問を消す" onClick={() => set({ custom_fields: d.custom_fields.filter((_, k) => k !== i) })}>
                        <Trash2 className="h-4 w-4" />
                      </Button>
                    </div>
                    {isChoiceFieldType(f.type) && (
                      <div className="space-y-1.5 pl-4">
                        {f.options.map((o, oi) => (
                          <div key={oi} className="flex items-center gap-2">
                            <Input value={o} maxLength={HEARING_LIMITS.name} placeholder={`選択肢 ${oi + 1}`} aria-label={`選択肢 ${oi + 1}`} onChange={(e) => setField({ options: f.options.map((x, k) => (k === oi ? e.target.value : x)) })} />
                            <Button type="button" variant="ghost" size="sm" aria-label="この選択肢を消す" onClick={() => setField({ options: f.options.filter((_, k) => k !== oi) })}>
                              <Trash2 className="h-4 w-4" />
                            </Button>
                          </div>
                        ))}
                        <Button type="button" variant="ghost" size="sm" className="h-8 text-xs" disabled={f.options.length >= HEARING_LIMITS.fieldOptions} onClick={() => setField({ options: [...f.options, ''] })} data-slot="hearing-add-field-option">
                          <Plus className="mr-1 h-3.5 w-3.5" />選択肢を足す
                        </Button>
                      </div>
                    )}
                  </div>
                );
              })}
              <Button type="button" variant="outline" size="sm" disabled={d.custom_fields.length >= HEARING_LIMITS.customFields} onClick={() => set({ custom_fields: [...d.custom_fields, emptyHearingCustomField()] })} data-slot="hearing-add-custom-field">
                <Plus className="mr-1 h-4 w-4" />質問を足す
              </Button>
            </div>
          </>
        }
      >
        <div className="flex flex-wrap gap-x-5 gap-y-2">
          <Check label="電話番号" checked={d.ask_phone} onChange={(v) => set({ ask_phone: v })} />
          <Check label="メールアドレス" checked={d.ask_email} onChange={(v) => set({ ask_email: v })} />
          <Check label="メッセージ（自由に書く欄）" checked={d.ask_message} onChange={(v) => set({ ask_message: v })} />
        </div>
      </Section>

      {shown('staff') && (
      <Section slot="staff" title={heading('staff')} pendingKey="staff" {...sectionProps}>
        <Check label="お客様がスタッフを指名できるようにする" checked={d.staff_enabled} onChange={(v) => set({ staff_enabled: v, staff_names: v && d.staff_names.length === 0 ? [''] : d.staff_names })} slot="hearing-staff-enabled" />
        {d.staff_enabled && (
          <div className="space-y-2">
            {d.staff_names.map((name, i) => (
              <div key={i} className="flex items-center gap-2">
                <Input value={name} maxLength={HEARING_LIMITS.name} placeholder="スタッフの名前" aria-label="スタッフの名前" onChange={(e) => set({ staff_names: d.staff_names.map((n, k) => (k === i ? e.target.value : n)) })} />
                <Button type="button" variant="ghost" size="sm" aria-label="このスタッフを消す" onClick={() => set({ staff_names: d.staff_names.filter((_, k) => k !== i) })}>
                  <Trash2 className="h-4 w-4" />
                </Button>
              </div>
            ))}
            <Button type="button" variant="outline" size="sm" disabled={d.staff_names.length >= HEARING_LIMITS.staff} onClick={() => set({ staff_names: [...d.staff_names, ''] })}>
              <Plus className="mr-1 h-4 w-4" />スタッフを足す
            </Button>
            <Check label="「指名なし」も選べるようにする" checked={d.staff_allow_no_preference} onChange={(v) => set({ staff_allow_no_preference: v })} />
          </div>
        )}
      </Section>
      )}

      {shown('cancel') && (
      <Section
        slot="cancel"
        title={heading('cancel')}
        pendingKey="cancel"
        {...sectionProps}
        detail={
          <div className="space-y-1">
            <Label htmlFor="hs-policy">フォームに出すキャンセルの案内（任意）</Label>
            <Textarea id="hs-policy" rows={3} value={d.cancel_policy_text} maxLength={HEARING_LIMITS.text} onChange={(e) => set({ cancel_policy_text: e.target.value })} placeholder="例: 当日のキャンセルはお電話でご連絡ください。" />
          </div>
        }
      >
        <div className="flex flex-wrap items-center gap-2">
          <Label htmlFor="hs-cancel" className="shrink-0">お客様が LINE からキャンセルできるのは</Label>
          <select id="hs-cancel" className="h-10 rounded-md border bg-background px-2 text-sm" value={d.cancel_deadline_hours} onChange={(e) => set({ cancel_deadline_hours: Number(e.target.value) })}>
            {[...new Set([...CANCEL_HOURS, d.cancel_deadline_hours])].sort((a, b) => a - b).map((n) => <option key={n} value={n}>{n === 0 ? 'いつでも' : `予約の ${n}時間前まで`}</option>)}
          </select>
        </div>
      </Section>
      )}

      <Section
        slot="design"
        title={heading('design')}
        pendingKey="design"
        {...sectionProps}
        detail={
          <div className="space-y-1">
            <Label htmlFor="hs-notice">フォームの上に出す注意書き（任意）</Label>
            <Textarea id="hs-notice" rows={3} value={d.notice} maxLength={HEARING_LIMITS.text} onChange={(e) => set({ notice: e.target.value })} />
          </div>
        }
      >
        <div className="flex items-center gap-2">
          <Label htmlFor="hs-color" className="shrink-0">フォームの色</Label>
          <input id="hs-color" type="color" className="h-10 w-14 cursor-pointer rounded border bg-background" value={d.theme_color} onChange={(e) => set({ theme_color: e.target.value })} />
          <span className="text-xs text-muted-foreground">{d.theme_color}</span>
        </div>
      </Section>

      <section {...plainSection('memo')} data-slot="hearing-section-memo">
        <h2 className="text-base font-semibold">そのほかの要望</h2>
        <p className="mb-2 mt-0.5 text-xs text-muted-foreground">上の項目に無いご要望は、ここに書きます（構築のときに反映します）。</p>
        <Textarea rows={4} value={d.memo} maxLength={HEARING_LIMITS.memo} disabled={readOnly} onChange={(e) => set({ memo: e.target.value })} aria-label="そのほかの要望" />
      </section>

      {!readOnly && (
        <div className="sticky bottom-0 -mx-4 border-t bg-background/95 px-4 py-3 backdrop-blur sm:mx-0 sm:rounded-xl sm:border" data-slot="hearing-actions">
          {missing.length > 0 && (
            <ul className="mb-2 list-disc space-y-0.5 pl-5 text-xs text-amber-700" data-slot="hearing-missing">
              {missing.map((m) => <li key={m}>{m}</li>)}
            </ul>
          )}
          <div className="flex flex-wrap items-center justify-end gap-2">
            <span className="mr-auto text-xs text-muted-foreground">決まらない項目は「あとで確認」を付けると、そのまま保存できます。</span>
            <Button type="button" variant="outline" disabled={saving || !value.store_name.trim()} onClick={() => onSave('draft')} data-slot="hearing-save-draft">途中で保存</Button>
            <Button type="button" disabled={saving || missing.length > 0} onClick={() => onSave('ready')} data-slot="hearing-save-ready">{saving ? '保存中…' : '保存して構築に渡す'}</Button>
          </div>
        </div>
      )}
      </div>

      {/* 右: いま入力している欄で「聞くこと」と「注意点」 */}
      <aside className="sticky top-[4.5rem] hidden max-h-[calc(100dvh-5.5rem)] overflow-y-auto rounded-xl border bg-card p-4 lg:block" aria-live="polite" data-slot="hearing-guide">
        <p className="text-xs font-semibold text-muted-foreground">ヒアリングのポイント</p>
        <h2 className="mt-0.5 text-base font-semibold" data-slot="hearing-guide-title">{guide.heading}</h2>
        <div className="mt-3">
          <p className="mb-1.5 flex items-center gap-1.5 text-sm font-semibold"><MessageCircleQuestion className="h-4 w-4" />聞くこと</p>
          <ul className="space-y-1.5 text-sm">
            {guide.ask.map((t) => <li key={t} className="rounded-lg bg-muted/50 px-3 py-2">{t}</li>)}
          </ul>
        </div>
        <div className="mt-4">
          <p className="mb-1.5 flex items-center gap-1.5 text-sm font-semibold"><Lightbulb className="h-4 w-4" />決めるときの注意点</p>
          <ul className="list-disc space-y-1.5 pl-5 text-sm text-muted-foreground">
            {guide.notes.map((t) => <li key={t}>{t}</li>)}
          </ul>
        </div>
        <p className="mt-4 border-t pt-3 text-xs text-muted-foreground">その場で決まらないときは、欄の右上の「あとで確認」にチェックを入れて先へ進めます。</p>
      </aside>
    </div>
  );
}
