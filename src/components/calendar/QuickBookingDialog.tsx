'use client';

/**
 * カレンダーの中での予約の登録（電話・店頭で受けた予約を、別のタブを開かずに登録する）
 *
 * - 送り先は POST /api/reservations（manual_entry: true = 店舗側手動予約フォームからの登録と同じ扱い。純粋ロジック src/lib/quick-booking.ts）
 * - 入れるのは お客様・メニュー・担当・日時・メモ。カスタム項目などを入れるときは「くわしく入力する」で店舗側手動予約フォームを開く
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { useToast } from '@/components/ui/use-toast';
import { fetchWithAuth, syncAuthCookie } from '@/lib/client-auth';
import type { FormConfig } from '@/types/form';
import { cn } from '@/lib/utils';
import {
  QUICK_BOOKING_DURATIONS,
  QUICK_BOOKING_MESSAGE_MAX,
  QUICK_BOOKING_NAME_MAX,
  buildQuickBookingPayload,
  buildQuickMenuCatalog,
  buildQuickSelection,
  quickBookingBlocker,
  quickBookingDuration,
  quickDurationLabel,
  toggleQuickMenu,
} from '@/lib/quick-booking';

export interface QuickBookingForm {
  id: string;
  name: string;
}

/** 開くときに渡す内容 */
export interface QuickBookingDraft {
  date: string;
  /** "HH:MM" */
  time: string;
  formId: string;
  /** スタッフごとの列から開いたときの、そのスタッフの名前 */
  staffName?: string;
}

interface Props {
  storeId: string;
  draft: QuickBookingDraft | null;
  forms: QuickBookingForm[];
  onClose: () => void;
  /** 登録できたあと（カレンダーを読み込み直す） */
  onSaved: (reservation: unknown) => void;
  /** 「くわしく入力する」= 店舗側手動予約フォームを開く */
  onOpenManualForm: (input: { formId: string; date: string; time: string; staffId: string | null }) => void;
}

interface CustomerHit {
  id: string;
  name: string;
  phone: string | null;
  line_user_id: string | null;
}

const fieldClass = 'h-10 rounded-md border bg-background px-2 text-base md:text-sm';
const yen = (n: number) => `¥${n.toLocaleString('ja-JP')}`;

function endTime(time: string, minutes: number): string {
  const [h, m] = time.split(':').map(Number);
  if (!Number.isFinite(h) || !Number.isFinite(m)) return '';
  const end = h * 60 + m + minutes;
  return `${String(Math.floor(end / 60) % 24).padStart(2, '0')}:${String(end % 60).padStart(2, '0')}${end >= 1440 ? '（翌日）' : ''}`;
}

export default function QuickBookingDialog({ draft, onClose, ...rest }: Props) {
  // 中身は開くたびに作り直す（前の入力を残さない）
  return (
    <Dialog open={!!draft} onOpenChange={(open) => !open && onClose()}>
      {draft && <QuickBookingBody draft={draft} onClose={onClose} {...rest} />}
    </Dialog>
  );
}

function QuickBookingBody({ storeId, draft, forms, onClose, onSaved, onOpenManualForm }: Props & { draft: QuickBookingDraft }) {
  const { toast } = useToast();
  const [formId, setFormId] = useState(draft.formId);
  const [loaded, setLoaded] = useState<{ formId: string; config: FormConfig | null } | null>(null);
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [picked, setPicked] = useState<CustomerHit | null>(null);
  const [hits, setHits] = useState<CustomerHit[]>([]);
  const [date, setDate] = useState(draft.date);
  const [time, setTime] = useState(draft.time);
  const [staff, setStaff] = useState('');
  const [menuIds, setMenuIds] = useState<string[]>([]);
  const [subMenuIds, setSubMenuIds] = useState<Record<string, string>>({});
  const [optionIds, setOptionIds] = useState<string[]>([]);
  const [durationOverride, setDurationOverride] = useState<number | null>(null);
  const [message, setMessage] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const lock = useRef(false);

  // フォームの設定（メニュー・スタッフ）
  useEffect(() => {
    let cancelled = false;
    (async () => {
      let config: FormConfig | null = null;
      try {
        const res = await fetchWithAuth(`/api/forms/${formId}`, { cache: 'no-store' });
        const json = res.ok ? await res.json().catch(() => null) : null;
        config = json?.config && typeof json.config === 'object' ? (json.config as FormConfig) : null;
      } catch {
        config = null;
      }
      if (cancelled) return;
      setLoaded({ formId, config });
      // フォームを変えたら、メニューと担当は選び直す
      setMenuIds([]);
      setSubMenuIds({});
      setOptionIds([]);
      const list = config?.staff_selection?.enabled === true ? config.staff_selection.staff || [] : [];
      setStaff(list.length === 0 ? '' : list.find((s) => s.name === draft.staffName)?.id || 'none');
    })();
    return () => {
      cancelled = true;
    };
  }, [formId, draft.staffName]);

  const config = loaded && loaded.formId === formId ? loaded.config : null;
  const loading = !loaded || loaded.formId !== formId;
  const blocker = loading ? null : quickBookingBlocker(config);
  const catalog = useMemo(() => buildQuickMenuCatalog(config), [config]);
  const selection = useMemo(() => buildQuickSelection(catalog, { menuIds, subMenuIds, optionIds }), [catalog, menuIds, subMenuIds, optionIds]);
  const duration = quickBookingDuration(selection, durationOverride);
  const staffList = config?.staff_selection?.enabled === true ? config.staff_selection.staff || [] : [];
  const pickedCategories = new Set(catalog.menus.filter((m) => menuIds.includes(m.id)).map((m) => m.categoryId));

  // お客様を名前・電話番号で探す（入力を止めてから 0.3 秒後）
  const query = picked ? '' : name.trim();
  useEffect(() => {
    if (query.length < 1) return;
    let cancelled = false;
    const timer = window.setTimeout(async () => {
      try {
        const res = await fetchWithAuth(`/api/stores/${storeId}/customers?search=${encodeURIComponent(query)}&limit=6`, { cache: 'no-store' });
        const json = res.ok ? await res.json().catch(() => null) : null;
        if (!cancelled) setHits(Array.isArray(json?.customers) ? json.customers : []);
      } catch {
        if (!cancelled) setHits([]);
      }
    }, 300);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [query, storeId]);
  const shownHits = query.length < 1 ? [] : hits;

  const pick = (c: CustomerHit) => {
    setPicked(c);
    setName(c.name || '');
    setPhone(c.phone && c.phone !== '未記入' ? c.phone : '');
  };

  const toggleOption = (id: string) => setOptionIds((cur) => (cur.includes(id) ? cur.filter((o) => o !== id) : [...cur, id]));

  const submit = async () => {
    if (lock.current || blocker) return;
    const built = buildQuickBookingPayload({ storeId, formId, name, phone, lineUserId: picked?.line_user_id || null, date, time, staff, selection, durationOverride, message });
    if (!built.ok) {
      setError(built.error);
      return;
    }
    lock.current = true;
    setBusy(true);
    setError(null);
    try {
      // 手動予約だけの設定（満席でも登録 など）は、ログインを確認できた送信にだけ効くので、先にログインを確かめ直す
      await syncAuthCookie().catch(() => false);
      const res = await fetchWithAuth('/api/reservations', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(built.body) });
      const json = await res.json().catch(() => null);
      if (!res.ok || !json) {
        setError(json?.error || `予約を登録できませんでした（エラーコード: ${res.status}）`);
        return;
      }
      toast({ title: '予約を登録しました', description: `${built.body.customer_name} さん: ${date} ${time}〜${endTime(time, built.duration)}` });
      onSaved(json);
      onClose();
    } catch {
      setError('通信に失敗しました。もう一度お試しください');
    } finally {
      lock.current = false;
      setBusy(false);
    }
  };

  const openManual = () => {
    onOpenManualForm({ formId, date, time, staffId: staff && staff !== 'none' ? staff : null });
    onClose();
  };

  return (
    <DialogContent className="max-h-[90dvh] max-w-lg overflow-y-auto" data-slot="quick-booking-dialog">
      <DialogHeader>
        <DialogTitle>予約を入れる</DialogTitle>
        <DialogDescription>電話や店頭で受けた予約を登録します。Google カレンダーにも予定が入ります。お客様への通知は送られません。</DialogDescription>
      </DialogHeader>

      <div className="space-y-4 text-sm">
        {forms.length > 1 && (
          <div className="space-y-1.5">
            <Label htmlFor="quick-booking-form">フォーム</Label>
            <select id="quick-booking-form" value={formId} onChange={(e) => setFormId(e.target.value)} className={`${fieldClass} w-full`}>
              {forms.map((f) => (
                <option key={f.id} value={f.id}>
                  {f.name}
                </option>
              ))}
            </select>
          </div>
        )}

        {/* お客様 */}
        <div className="space-y-1.5">
          <Label htmlFor="quick-booking-name">お名前</Label>
          <Input
            id="quick-booking-name"
            value={name}
            maxLength={QUICK_BOOKING_NAME_MAX}
            placeholder="お名前を入力（登録済みのお客様は候補が出ます）"
            autoComplete="off"
            onChange={(e) => {
              setName(e.target.value);
              setPicked(null);
            }}
          />
          {picked && (
            <p className="text-xs text-emerald-700" data-slot="quick-booking-picked">
              登録済みのお客様を選んでいます{picked.line_user_id ? '（LINE 連携あり）' : ''}。
              <button type="button" className="ml-1 underline" onClick={() => setPicked(null)}>
                選び直す
              </button>
            </p>
          )}
          {shownHits.length > 0 && (
            <ul className="divide-y rounded-md border" data-slot="quick-booking-customers">
              {shownHits.map((c) => (
                <li key={c.id}>
                  <button type="button" onClick={() => pick(c)} className="flex w-full items-center justify-between gap-2 px-3 py-2 text-left hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
                    <span className="min-w-0 truncate font-medium">{c.name}</span>
                    <span className="shrink-0 text-xs tabular-nums text-muted-foreground">{c.phone && c.phone !== '未記入' ? c.phone : c.line_user_id ? 'LINE 連携あり' : ''}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="quick-booking-phone">電話番号（任意）</Label>
          <Input id="quick-booking-phone" type="tel" inputMode="tel" value={phone} maxLength={20} autoComplete="off" onChange={(e) => setPhone(e.target.value)} />
        </div>

        {/* 日時 */}
        <div className="grid grid-cols-[auto_1fr] items-center gap-x-3 gap-y-3">
          <Label htmlFor="quick-booking-date" className="text-muted-foreground">
            日時
          </Label>
          <div className="flex flex-wrap items-center gap-2">
            <input id="quick-booking-date" type="date" value={date} onChange={(e) => setDate(e.target.value)} className={fieldClass} />
            <input type="time" step={300} aria-label="開始の時刻" value={time} onChange={(e) => setTime(e.target.value)} className={`${fieldClass} w-32`} />
            <span className="text-xs tabular-nums text-muted-foreground">〜 {endTime(time, duration)}</span>
          </div>
          <Label htmlFor="quick-booking-duration" className="text-muted-foreground">
            所要時間
          </Label>
          <select
            id="quick-booking-duration"
            value={durationOverride === null ? '' : String(durationOverride)}
            onChange={(e) => setDurationOverride(e.target.value ? Number(e.target.value) : null)}
            className={`${fieldClass} min-w-0`}
          >
            <option value="">{selection.duration > 0 ? `メニューに合わせる（${quickDurationLabel(selection.duration)}）` : quickDurationLabel(duration)}</option>
            {QUICK_BOOKING_DURATIONS.map((d) => (
              <option key={d} value={d}>
                {quickDurationLabel(d)}
              </option>
            ))}
          </select>
          {staffList.length > 0 && (
            <>
              <Label htmlFor="quick-booking-staff" className="text-muted-foreground">
                担当
              </Label>
              <select id="quick-booking-staff" value={staff} onChange={(e) => setStaff(e.target.value)} className={`${fieldClass} min-w-0`}>
                <option value="none">指名なし（空いているスタッフ）</option>
                {staffList.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
            </>
          )}
        </div>

        {/* メニュー */}
        {loading ? (
          <p className="text-xs text-muted-foreground">メニューを読み込んでいます…</p>
        ) : blocker ? (
          <p className="rounded-md border border-amber-200 bg-amber-50 p-2 text-amber-900" role="status">
            {blocker}
          </p>
        ) : (
          catalog.menus.length > 0 && (
            <fieldset className="space-y-2" data-slot="quick-booking-menus">
              <legend className="text-sm font-medium">
                メニュー<span className="ml-2 text-xs font-normal text-muted-foreground">{catalog.multiple ? `${catalog.maxMenus} つまで` : '1 つ'}・選ばなくても登録できます</span>
              </legend>
              <div className="max-h-56 space-y-1 overflow-y-auto rounded-md border p-1.5 [scrollbar-gutter:stable]">
                {catalog.menus.map((m, i) => {
                  const on = menuIds.includes(m.id);
                  const head = m.categoryName && (i === 0 || catalog.menus[i - 1].categoryId !== m.categoryId);
                  return (
                    <div key={m.id}>
                      {head && <p className="px-1.5 pb-0.5 pt-1.5 text-[11px] font-medium text-muted-foreground">{m.categoryName}</p>}
                      <button
                        type="button"
                        aria-pressed={on}
                        onClick={() => setMenuIds((cur) => toggleQuickMenu(catalog, cur, m.id))}
                        className={cn('flex w-full items-center justify-between gap-2 rounded px-2 py-1.5 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring', on ? 'bg-foreground text-background' : 'hover:bg-accent')}
                      >
                        <span className="min-w-0 truncate">{m.name}</span>
                        <span className="shrink-0 text-xs tabular-nums opacity-80">
                          {m.subMenus.length > 0 ? '' : `${yen(m.price)}${m.priceMax > m.price ? `〜${yen(m.priceMax)}` : ''}${m.duration ? ` / ${m.duration}分` : ''}`}
                        </span>
                      </button>
                      {on && m.subMenus.length > 0 && (
                        <select
                          aria-label={`${m.name} の種類`}
                          value={subMenuIds[m.id] || ''}
                          onChange={(e) => setSubMenuIds((cur) => ({ ...cur, [m.id]: e.target.value }))}
                          className={`${fieldClass} ml-3 mt-1 w-[calc(100%-0.75rem)]`}
                        >
                          <option value="">種類を選ぶ</option>
                          {m.subMenus.map((s) => (
                            <option key={s.id} value={s.id}>
                              {s.name}（{yen(s.price)}
                              {s.duration ? ` / ${s.duration}分` : ''}）
                            </option>
                          ))}
                        </select>
                      )}
                      {on && m.options.length > 0 && (
                        <div className="ml-3 mt-1 flex flex-wrap gap-1.5">
                          {m.options.map((o) => (
                            <OptionChip key={o.id} label={o.name} price={o.price} on={optionIds.includes(o.id)} onClick={() => toggleOption(o.id)} />
                          ))}
                        </div>
                      )}
                    </div>
                  );
                })}
                {catalog.categoryOptions.some((o) => pickedCategories.has(o.categoryId)) && (
                  <div className="flex flex-wrap gap-1.5 border-t px-1.5 pb-1 pt-2">
                    {catalog.categoryOptions
                      .filter((o) => pickedCategories.has(o.categoryId))
                      .map((o) => (
                        <OptionChip key={o.id} label={o.name} price={o.price} on={optionIds.includes(o.id)} onClick={() => toggleOption(o.id)} />
                      ))}
                  </div>
                )}
              </div>
              {selection.menus.length > 0 && (
                <p className="text-xs tabular-nums text-muted-foreground" data-slot="quick-booking-total">
                  合計: {yen(selection.price)}
                  {selection.priceMax > selection.price ? `〜${yen(selection.priceMax)}` : ''} / {selection.duration} 分
                </p>
              )}
            </fieldset>
          )
        )}

        <div className="space-y-1.5">
          <Label htmlFor="quick-booking-message">メモ（任意）</Label>
          <Textarea id="quick-booking-message" rows={2} value={message} maxLength={QUICK_BOOKING_MESSAGE_MAX} onChange={(e) => setMessage(e.target.value)} />
        </div>

        <p className="text-xs text-muted-foreground">
          性別・ご来店回数・カスタム項目・指名料を入れるときは、
          <button type="button" className="underline" onClick={openManual} data-slot="quick-booking-open-manual">
            手動予約フォームでくわしく入力
          </button>
          してください。
        </p>
      </div>

      {error && (
        <p className="rounded-md border border-red-200 bg-red-50 p-2 text-sm text-red-700" role="alert">
          {error}
        </p>
      )}

      <DialogFooter className="gap-2">
        <Button type="button" variant="outline" disabled={busy} onClick={onClose}>
          やめる
        </Button>
        <Button type="button" disabled={busy || loading || !!blocker} onClick={() => void submit()} data-slot="quick-booking-save">
          {busy ? '登録中…' : '予約を登録する'}
        </Button>
      </DialogFooter>
    </DialogContent>
  );
}

function OptionChip({ label, price, on, onClick }: { label: string; price: number; on: boolean; onClick: () => void }) {
  return (
    <button
      type="button"
      aria-pressed={on}
      onClick={onClick}
      className={cn('rounded-full border px-2.5 py-1 text-xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring', on ? 'border-foreground bg-foreground text-background' : 'text-muted-foreground hover:bg-accent')}
    >
      {label}
      {price > 0 ? ` +${yen(price)}` : ''}
    </button>
  );
}
