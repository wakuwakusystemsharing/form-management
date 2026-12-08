'use client';

/**
 * 顧客管理 →「回数券」: 回数券の種類（作る・変える・停止）と、回数券を持っているお客様の一覧
 *
 * - お客様に渡す・使うのは、顧客詳細の「回数券」の欄から（一覧のお客様を押すと開く）
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Pencil, Plus } from 'lucide-react';
import { fetchWithAuth } from '@/lib/client-auth';
import TicketNotifySettingsCard from '@/components/tickets/TicketNotifySettingsCard';
import TicketMismatchCard from '@/components/tickets/TicketMismatchCard';
import TicketAnalyticsCard from '@/components/tickets/TicketAnalyticsCard';
import { menuNamesFromForms } from '@/lib/broadcast-options';
import {
  TICKET_KINDS,
  TICKET_NAME_MAX,
  TICKET_NOTE_MAX,
  isTicketExpiringSoon,
  ticketState,
  ticketStatusText,
  type CustomerTicket,
  type TicketKind,
  type TicketPlan,
} from '@/lib/customer-tickets';

interface Overview {
  plans: TicketPlan[];
  tickets: Array<CustomerTicket & { customer_name: string }>;
  today: string;
  max_plans: number;
}

interface PlanForm {
  id: string | null;
  name: string;
  kind: TicketKind;
  count: string;
  price: string;
  valid_months: string;
  usable_menus: string;
  /** 予約フォームで使えるメニュー（空 = どのメニューにも使える） */
  menu_names: string[];
  limit_menus: boolean;
  count_sales: boolean;
}

const EMPTY_FORM: PlanForm = { id: null, name: '', kind: 'count', count: '5', price: '', valid_months: '6', usable_menus: '', menu_names: [], limit_menus: false, count_sales: true };

const pill = 'dash-press inline-flex min-h-9 items-center gap-1 rounded-full px-3.5 text-[13px] font-semibold disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring';
const pillDark = `${pill} bg-foreground text-background`;
const pillLight = `${pill} bg-card ring-1 ring-inset ring-border`;
const field = 'h-10 w-full rounded-lg border border-input bg-background px-3 text-base md:text-sm';

type HolderFilter = 'all' | 'soon' | 'ended';

function planSummary(plan: TicketPlan): string {
  const parts = [plan.kind === 'count' ? `${plan.count} 回` : '通い放題', plan.valid_months ? `買ってから ${plan.valid_months} か月` : '期限なし'];
  if (plan.price > 0) parts.push(`${plan.price.toLocaleString()} 円`);
  return parts.join('・');
}

export default function TicketsPanel({ storeId, onOpenCustomer }: { storeId: string; onOpenCustomer: (customerId: string) => void }) {
  const [data, setData] = useState<Overview | null>(null);
  const [loadError, setLoadError] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const lock = useRef(false);
  const [form, setForm] = useState<PlanForm | null>(null);
  const [filter, setFilter] = useState<HolderFilter>('all');
  // 予約フォームのメニューの名前（「使えるメニュー」の選択肢。読めなかったときは空）
  const [menuOptions, setMenuOptions] = useState<string[]>([]);

  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        const res = await fetchWithAuth(`/api/stores/${storeId}/forms`, { credentials: 'include' });
        const json = await res.json().catch(() => null);
        const forms = Array.isArray(json) ? json : Array.isArray(json?.forms) ? json.forms : [];
        if (alive) setMenuOptions(menuNamesFromForms(forms));
      } catch {
        /* 選択肢が出ないだけ */
      }
    })();
    return () => {
      alive = false;
    };
  }, [storeId]);

  const load = useCallback(async () => {
    try {
      const res = await fetchWithAuth(`/api/stores/${storeId}/tickets`, { credentials: 'include' });
      const json = await res.json().catch(() => null);
      if (!res.ok) {
        setLoadError(json?.error || '回数券の取得に失敗しました');
        return;
      }
      setData(json as Overview);
      setLoadError('');
    } catch {
      setLoadError('回数券の取得に失敗しました');
    }
  }, [storeId]);

  useEffect(() => {
    void load();
  }, [load]);

  const send = async (url: string, method: 'POST' | 'PUT', body: Record<string, unknown>): Promise<boolean> => {
    if (lock.current) return false;
    lock.current = true;
    setBusy(true);
    setError('');
    try {
      const res = await fetchWithAuth(url, { method, headers: { 'Content-Type': 'application/json' }, credentials: 'include', body: JSON.stringify(body) });
      const json = await res.json().catch(() => null);
      if (!res.ok) {
        setError(json?.error || '保存に失敗しました');
        return false;
      }
      await load();
      return true;
    } catch {
      setError('保存に失敗しました');
      return false;
    } finally {
      lock.current = false;
      setBusy(false);
    }
  };

  const holders = useMemo(() => {
    if (!data) return [];
    const { tickets, today } = data;
    if (filter === 'soon') return tickets.filter((t) => isTicketExpiringSoon(t, today));
    if (filter === 'ended') return tickets.filter((t) => ticketState(t, today) !== 'active');
    return tickets.filter((t) => ticketState(t, today) === 'active');
  }, [data, filter]);

  if (loadError) return <p className="py-6 text-sm text-red-600">{loadError}</p>;
  if (!data) return <p className="py-6 text-sm text-muted-foreground">読み込んでいます…</p>;

  const { plans, tickets, today } = data;
  const counts = {
    all: tickets.filter((t) => ticketState(t, today) === 'active').length,
    soon: tickets.filter((t) => isTicketExpiringSoon(t, today)).length,
    ended: tickets.filter((t) => ticketState(t, today) !== 'active').length,
  };

  const savePlan = async () => {
    if (!form) return;
    const body = { name: form.name, kind: form.kind, count: form.kind === 'count' ? form.count : null, price: form.price, valid_months: form.valid_months, usable_menus: form.usable_menus, menu_names: form.limit_menus ? form.menu_names : [], count_sales: form.count_sales };
    const ok = form.id ? await send(`/api/stores/${storeId}/ticket-plans/${form.id}`, 'PUT', body) : await send(`/api/stores/${storeId}/ticket-plans`, 'POST', body);
    if (ok) setForm(null);
  };

  return (
    <div className="grid gap-4 lg:grid-cols-[minmax(0,5fr)_minmax(0,6fr)]" data-slot="tickets-panel">
      {/* 種類 */}
      <section className="rounded-2xl bg-card p-4 ring-1 ring-black/[0.06]" aria-label="回数券の種類" data-slot="ticket-plans">
        <div className="mb-3 flex items-center justify-between gap-2">
          <div>
            <h3 className="text-[15px] font-bold">回数券の種類</h3>
            <p className="text-xs text-muted-foreground">店頭で売っている回数券を登録します</p>
          </div>
          {!form && plans.length < data.max_plans && (
            <button type="button" className={pillDark} onClick={() => { setForm(EMPTY_FORM); setError(''); }} data-slot="ticket-plan-new">
              <Plus className="h-4 w-4" aria-hidden="true" />
              種類を作る
            </button>
          )}
        </div>

        {error && (
          <p className="mb-2 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700" role="alert">
            {error}
          </p>
        )}

        {form && (
          <div className="mb-3 space-y-2.5 rounded-xl border p-3" data-slot="ticket-plan-form">
            <label className="block text-xs text-muted-foreground">
              名前
              <input type="text" className={`${field} mt-1`} value={form.name} maxLength={TICKET_NAME_MAX} placeholder="例: カット 5 回券" onChange={(e) => setForm({ ...form, name: e.target.value })} />
            </label>
            {form.id ? (
              <p className="text-xs text-muted-foreground">形: {TICKET_KINDS.find((k) => k.id === form.kind)?.label}（作ったあとは変えられません）</p>
            ) : (
              <fieldset>
                <legend className="text-xs text-muted-foreground">形</legend>
                <div className="mt-1 grid gap-1.5">
                  {TICKET_KINDS.map((k) => (
                    <label key={k.id} className={`flex cursor-pointer items-start gap-2 rounded-lg border px-3 py-2 text-sm ${form.kind === k.id ? 'border-foreground' : ''}`}>
                      <input type="radio" name="ticket-kind" className="mt-1" checked={form.kind === k.id} onChange={() => setForm({ ...form, kind: k.id, valid_months: k.id === 'period' && !form.valid_months ? '1' : form.valid_months })} />
                      <span>
                        <span className="font-semibold">{k.label}</span>
                        <span className="block text-xs text-muted-foreground">{k.description}</span>
                      </span>
                    </label>
                  ))}
                </div>
              </fieldset>
            )}
            <div className="grid grid-cols-2 gap-2">
              {form.kind === 'count' && (
                <label className="block text-xs text-muted-foreground">
                  回数
                  <input type="number" inputMode="numeric" min={1} className={`${field} mt-1`} value={form.count} onChange={(e) => setForm({ ...form, count: e.target.value })} />
                </label>
              )}
              <label className="block text-xs text-muted-foreground">
                有効期限（買ってから何か月）{form.kind === 'count' ? '・空 = 期限なし' : ''}
                <input type="number" inputMode="numeric" min={1} className={`${field} mt-1`} value={form.valid_months} onChange={(e) => setForm({ ...form, valid_months: e.target.value })} />
              </label>
              <label className="block text-xs text-muted-foreground">
                金額（円・記録用）
                <input type="number" inputMode="numeric" min={0} className={`${field} mt-1`} value={form.price} onChange={(e) => setForm({ ...form, price: e.target.value })} />
              </label>
            </div>
            <label className="block text-xs text-muted-foreground">
              使えるメニュー（任意・メモ）
              <input type="text" className={`${field} mt-1`} value={form.usable_menus} maxLength={TICKET_NOTE_MAX} placeholder="例: カット・カラー" onChange={(e) => setForm({ ...form, usable_menus: e.target.value })} />
            </label>
            <fieldset className="rounded-lg border px-3 py-2.5" data-slot="ticket-plan-booking">
              <legend className="px-1 text-xs font-semibold">予約フォームで使うとき</legend>
              <p className="text-xs text-muted-foreground">予約フォームの「回数券で予約」を ON にしているフォームで使われます。</p>
              <div className="mt-2 grid gap-1.5 text-sm">
                <label className="flex cursor-pointer items-center gap-2">
                  <input type="radio" name="ticket-menu-limit" checked={!form.limit_menus} onChange={() => setForm({ ...form, limit_menus: false })} />
                  どのメニューにも使える
                </label>
                <label className="flex cursor-pointer items-center gap-2">
                  <input type="radio" name="ticket-menu-limit" checked={form.limit_menus} onChange={() => setForm({ ...form, limit_menus: true })} data-slot="ticket-plan-limit-menus" />
                  使えるメニューを選ぶ
                </label>
              </div>
              {form.limit_menus && (
                <div className="mt-2 max-h-48 space-y-1 overflow-y-auto rounded-lg border p-2" data-slot="ticket-plan-menus">
                  {[...menuOptions, ...form.menu_names.filter((n) => !menuOptions.includes(n))].length === 0 ? (
                    <p className="text-xs text-muted-foreground">予約フォームにメニューがありません。</p>
                  ) : (
                    [...menuOptions, ...form.menu_names.filter((n) => !menuOptions.includes(n))].map((name) => (
                      <label key={name} className="flex cursor-pointer items-start gap-2 text-sm">
                        <input
                          type="checkbox"
                          className="mt-1"
                          checked={form.menu_names.includes(name)}
                          onChange={(e) => setForm({ ...form, menu_names: e.target.checked ? [...form.menu_names, name] : form.menu_names.filter((n) => n !== name) })}
                        />
                        <span className="break-words">
                          {name}
                          {!menuOptions.includes(name) && <span className="ml-1 text-xs text-muted-foreground">（いまのフォームに無いメニュー）</span>}
                        </span>
                      </label>
                    ))
                  )}
                </div>
              )}
              {form.limit_menus && form.menu_names.length === 0 && <p className="mt-1 text-xs text-amber-800">メニューを 1 つも選ばないと、どのメニューにも使える回数券になります。</p>}
              <label className="mt-3 flex cursor-pointer items-start gap-2 text-sm">
                <input type="checkbox" className="mt-1" checked={form.count_sales} onChange={(e) => setForm({ ...form, count_sales: e.target.checked })} data-slot="ticket-plan-count-sales" />
                <span>
                  回数券で予約したメニューの料金を、売上に入れる
                  <span className="block text-xs text-muted-foreground">外すと、回数券を使った予約では、メニュー 1 つぶんの料金を売上・利用金額に数えません（オプション・指名料は数えます）。</span>
                </span>
              </label>
            </fieldset>
            {form.id && <p className="text-xs text-muted-foreground">名前・回数・期限・金額の変更は、これから渡す回数券に使われます（すでに渡した回数券は変わりません）。「予約フォームで使うとき」の設定は、渡し済みの回数券にもすぐ効きます。</p>}
            <div className="flex justify-end gap-2">
              <button type="button" className={pillLight} disabled={busy} onClick={() => setForm(null)}>
                やめる
              </button>
              <button type="button" className={pillDark} disabled={busy || !form.name.trim()} onClick={() => void savePlan()} data-slot="ticket-plan-save">
                {busy ? '保存中…' : form.id ? '変更を保存' : 'この内容で作る'}
              </button>
            </div>
          </div>
        )}

        {plans.length === 0 && !form ? (
          <p className="py-4 text-sm text-muted-foreground">まだ種類がありません。「種類を作る」から、売っている回数券を登録してください。</p>
        ) : (
          <ul className="space-y-2">
            {plans.map((plan) => (
              <li key={plan.id} className={`rounded-xl border px-3 py-2.5 ${plan.active ? '' : 'opacity-60'}`} data-slot="ticket-plan-item">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="text-sm font-semibold break-words">
                      {plan.name}
                      {!plan.active && <span className="ml-2 rounded-full bg-muted px-2 py-0.5 text-[11px] font-normal">停止中</span>}
                    </p>
                    <p className="text-xs text-muted-foreground tabular-nums">{planSummary(plan)}</p>
                    {plan.usable_menus && <p className="text-xs text-muted-foreground">使えるメニュー: {plan.usable_menus}</p>}
                    {(plan.menu_names ?? []).length > 0 && <p className="text-xs text-muted-foreground break-words">予約フォームで使えるメニュー: {plan.menu_names.join('、')}</p>}
                    {plan.count_sales === false && <p className="text-xs text-muted-foreground">回数券で予約したメニューの料金は、売上に入れない</p>}
                  </div>
                  <div className="flex shrink-0 gap-1.5">
                    <button
                      type="button"
                      className={pillLight}
                      disabled={busy}
                      onClick={() => {
                        setForm({ id: plan.id, name: plan.name, kind: plan.kind, count: plan.count ? String(plan.count) : '', price: plan.price ? String(plan.price) : '', valid_months: plan.valid_months ? String(plan.valid_months) : '', usable_menus: plan.usable_menus, menu_names: plan.menu_names ?? [], limit_menus: (plan.menu_names ?? []).length > 0, count_sales: plan.count_sales !== false });
                        setError('');
                      }}
                    >
                      <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                      変更
                    </button>
                    <button type="button" className={pillLight} disabled={busy} data-slot="ticket-plan-toggle" onClick={() => void send(`/api/stores/${storeId}/ticket-plans/${plan.id}`, 'PUT', { active: !plan.active })}>
                      {plan.active ? '停止' : '再開'}
                    </button>
                  </div>
                </div>
              </li>
            ))}
          </ul>
        )}
        <p className="mt-3 text-xs text-muted-foreground">売るのをやめた種類は「停止」にします（渡し済みの回数券は、そのまま使えます）。</p>
      </section>

      {/* 持っているお客様 */}
      <section className="rounded-2xl bg-card p-4 ring-1 ring-black/[0.06]" aria-label="回数券を持っているお客様" data-slot="ticket-holders">
        <h3 className="text-[15px] font-bold">回数券を持っているお客様</h3>
        <p className="text-xs text-muted-foreground">お客様を押すと顧客詳細が開き、「回数券を渡す」「回数券を使う」ができます</p>
        <div className="mt-3 flex flex-wrap gap-1.5" role="radiogroup" aria-label="絞り込み">
          {([
            ['all', '使える券'],
            ['soon', '期限が近い'],
            ['ended', '使い切り・期限切れ'],
          ] as Array<[HolderFilter, string]>).map(([id, label]) => (
            <button
              key={id}
              type="button"
              role="radio"
              aria-checked={filter === id}
              onClick={() => setFilter(id)}
              className={`inline-flex min-h-9 items-center rounded-full px-3 text-[13px] font-semibold ${filter === id ? 'bg-foreground text-background' : 'bg-muted text-foreground'}`}
            >
              {label}
              <span className="ml-1 tabular-nums opacity-70">{counts[id]}</span>
            </button>
          ))}
        </div>
        {holders.length === 0 ? (
          <p className="py-6 text-center text-sm text-muted-foreground">{filter === 'all' ? '回数券を持っているお客様は、まだいません。顧客詳細の「回数券を渡す」から登録します。' : '当てはまる回数券はありません'}</p>
        ) : (
          <ul className="mt-2 divide-y">
            {holders.map((t) => (
              <li key={t.id}>
                <button type="button" className="dash-row flex w-full items-center justify-between gap-3 px-1 py-2.5 text-left" onClick={() => onOpenCustomer(t.customer_id)} data-slot="ticket-holder-row">
                  <span className="min-w-0">
                    <span className="block truncate text-sm font-semibold">{t.customer_name || '名前なし'} 様</span>
                    <span className="block truncate text-xs text-muted-foreground">{t.name}</span>
                  </span>
                  <span className={`shrink-0 text-right text-[13px] font-semibold tabular-nums ${ticketState(t, today) === 'expired' ? 'text-red-700' : isTicketExpiringSoon(t, today) ? 'text-amber-700' : ''}`}>{ticketStatusText(t, today)}</span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>
      <TicketMismatchCard storeId={storeId} onOpenCustomer={onOpenCustomer} />
      {plans.length > 0 && <TicketAnalyticsCard storeId={storeId} />}
      <TicketNotifySettingsCard storeId={storeId} />
    </div>
  );
}
