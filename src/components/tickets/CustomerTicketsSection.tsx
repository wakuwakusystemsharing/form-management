'use client';

/**
 * お客様 1 人の回数券（残りの確認・使う・取り消す・渡す・手直し・終了・履歴）
 *
 * - 顧客詳細（すべての券と履歴）と、予約詳細（compact = 使える券だけ + その予約で使う / 取り消す）で同じものを使う
 * - 回数は店舗が手で減らす（予約のキャンセルでも自動では戻さない）
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { ChevronDown, History, Plus, Ticket, Undo2 } from 'lucide-react';
import { fetchWithAuth } from '@/lib/client-auth';
import {
  TICKET_LOG_LABELS,
  TICKET_NOTE_MAX,
  defaultTicketExpiry,
  findReservationUse,
  formatTicketDate,
  isTicketExpiringSoon,
  ticketRemaining,
  ticketState,
  ticketStatusText,
  ticketUseBlocker,
  type CustomerTicket,
  type TicketLog,
  type TicketPlan,
  type TicketState,
} from '@/lib/customer-tickets';

interface TicketsData {
  tickets: CustomerTicket[];
  logs: TicketLog[];
  plans: TicketPlan[];
  today: string;
}

export interface CustomerTicketsSectionProps {
  storeId: string;
  customerId: string;
  /** 予約詳細から使うとき: 「使う」にこの予約を記録し、この予約で使ったぶんの取り消しを出す */
  reservationId?: string;
  /** 予約詳細用の小さい表示（使える券だけ。渡す・手直し・終了・履歴は出さない） */
  compact?: boolean;
  /** 券が変わったとき（一覧の印を読み込み直す用） */
  onChanged?: () => void;
}

const STATE_CHIP: Record<TicketState, string> = {
  active: 'bg-emerald-50 text-emerald-800 ring-emerald-200',
  used_up: 'bg-muted text-muted-foreground ring-border',
  expired: 'bg-red-50 text-red-700 ring-red-200',
  closed: 'bg-muted text-muted-foreground ring-border',
};

const pill = 'dash-press inline-flex min-h-9 items-center gap-1 rounded-full px-3.5 text-[13px] font-semibold disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring';
const pillDark = `${pill} bg-foreground text-background`;
const pillLight = `${pill} bg-card ring-1 ring-inset ring-border`;
const field = 'h-10 w-full rounded-lg border border-input bg-background px-3 text-base md:text-sm';

function logTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleString('ja-JP', { timeZone: 'Asia/Tokyo', year: 'numeric', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' });
}

export default function CustomerTicketsSection({ storeId, customerId, reservationId, compact = false, onChanged }: CustomerTicketsSectionProps) {
  const [data, setData] = useState<TicketsData | null>(null);
  const [loadError, setLoadError] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const lock = useRef(false);
  const [issuing, setIssuing] = useState(false);
  const [issue, setIssue] = useState({ plan_id: '', purchased_on: '', expires_on: '', note: '' });
  const [openId, setOpenId] = useState<string | null>(null);
  const [panel, setPanel] = useState<'history' | 'adjust' | 'close' | null>(null);
  const [adjust, setAdjust] = useState({ remaining: '', expires_on: '', note: '' });
  const [closeReason, setCloseReason] = useState('');
  const [showEnded, setShowEnded] = useState(false);

  const load = useCallback(async () => {
    try {
      const res = await fetchWithAuth(`/api/stores/${storeId}/tickets?customer_id=${encodeURIComponent(customerId)}`, { credentials: 'include' });
      const json = await res.json().catch(() => null);
      if (!res.ok) {
        setLoadError(json?.error || '回数券の取得に失敗しました');
        return;
      }
      setData(json as TicketsData);
      setLoadError('');
    } catch {
      setLoadError('回数券の取得に失敗しました');
    }
  }, [storeId, customerId]);

  // お客様が変わるときは、置く側が key で作り直す（ここでは読み込むだけ）
  useEffect(() => {
    void load();
  }, [load]);

  /** 保存の操作をまとめる（連打しても 1 回だけ送る） */
  const send = async (url: string, method: 'POST' | 'PATCH', body: Record<string, unknown>): Promise<boolean> => {
    if (lock.current) return false;
    lock.current = true;
    setBusy(true);
    setError('');
    try {
      const res = await fetchWithAuth(url, { method, headers: { 'Content-Type': 'application/json' }, credentials: 'include', body: JSON.stringify(body) });
      const json = await res.json().catch(() => null);
      if (!res.ok) {
        setError(json?.error || '保存に失敗しました');
        if (res.status === 409) await load();
        return false;
      }
      await load();
      onChanged?.();
      return true;
    } catch {
      setError('保存に失敗しました');
      return false;
    } finally {
      lock.current = false;
      setBusy(false);
    }
  };

  const action = (ticketId: string, body: Record<string, unknown>) => send(`/api/stores/${storeId}/tickets/${ticketId}`, 'PATCH', body);

  if (loadError) {
    return compact ? null : (
      <p className="text-sm text-red-600" data-slot="customer-tickets-error">
        {loadError}
      </p>
    );
  }
  if (!data) return compact ? null : <p className="text-sm text-muted-foreground">回数券を読み込んでいます…</p>;

  const { today, logs, plans } = data;
  const usable = data.tickets.filter((t) => ticketState(t, today) === 'active');
  const ended = data.tickets.filter((t) => ticketState(t, today) !== 'active');
  // 予約詳細では、使える券と、この予約で使った券だけを出す
  const usedHere = (t: CustomerTicket) => (reservationId ? findReservationUse(logs, reservationId, t.id) : null);
  const shown = compact ? data.tickets.filter((t) => ticketState(t, today) === 'active' || usedHere(t)) : showEnded ? [...usable, ...ended] : usable;

  // 予約詳細: 券を 1 枚も持っていないお客様では何も出さない
  if (compact && shown.length === 0) return null;

  const selectedPlan = plans.find((p) => p.id === issue.plan_id) ?? null;

  const openIssue = () => {
    const first = plans[0];
    setIssue({ plan_id: first?.id ?? '', purchased_on: today, expires_on: first ? defaultTicketExpiry(first.valid_months, today) ?? '' : '', note: '' });
    setIssuing(true);
    setError('');
  };

  const openPanel = (ticket: CustomerTicket, next: 'history' | 'adjust' | 'close') => {
    if (openId === ticket.id && panel === next) {
      setOpenId(null);
      setPanel(null);
      return;
    }
    setOpenId(ticket.id);
    setPanel(next);
    setError('');
    if (next === 'adjust') setAdjust({ remaining: ticket.kind === 'count' ? String(ticketRemaining(ticket) ?? 0) : '', expires_on: ticket.expires_on ?? '', note: '' });
    if (next === 'close') setCloseReason('');
  };

  return (
    <section className={compact ? 'rounded-2xl bg-background px-4 py-3' : ''} aria-label="回数券" data-slot="customer-tickets">
      <div className="mb-2 flex items-center justify-between gap-2">
        <h4 className="flex items-center gap-1.5 text-[13px] font-semibold">
          <Ticket className="h-4 w-4 text-primary" aria-hidden="true" />
          回数券
        </h4>
        {!compact && !issuing && (
          <button type="button" className={pillLight} onClick={openIssue} data-slot="ticket-issue-open">
            <Plus className="h-4 w-4" aria-hidden="true" />
            回数券を渡す
          </button>
        )}
      </div>

      {error && (
        <p className="mb-2 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700" role="alert" data-slot="ticket-error">
          {error}
        </p>
      )}

      {/* 渡す */}
      {!compact && issuing && (
        <div className="mb-3 space-y-2.5 rounded-xl border bg-card p-3" data-slot="ticket-issue-form">
          {plans.length === 0 ? (
            <p className="text-sm text-muted-foreground">渡せる回数券の種類がありません。先に、顧客管理の「回数券」で種類を作ってください。</p>
          ) : (
            <>
              <label className="block text-xs text-muted-foreground">
                種類
                <select
                  className={`${field} mt-1`}
                  value={issue.plan_id}
                  onChange={(e) => {
                    const plan = plans.find((p) => p.id === e.target.value);
                    setIssue((s) => ({ ...s, plan_id: e.target.value, expires_on: plan ? defaultTicketExpiry(plan.valid_months, s.purchased_on || today) ?? '' : '' }));
                  }}
                >
                  {plans.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                      {p.kind === 'count' ? `（${p.count} 回）` : '（通い放題）'}
                    </option>
                  ))}
                </select>
              </label>
              <div className="grid grid-cols-2 gap-2">
                <label className="block text-xs text-muted-foreground">
                  買った日
                  <input
                    type="date"
                    className={`${field} mt-1`}
                    value={issue.purchased_on}
                    max={today}
                    onChange={(e) => setIssue((s) => ({ ...s, purchased_on: e.target.value, expires_on: selectedPlan ? defaultTicketExpiry(selectedPlan.valid_months, e.target.value) ?? '' : s.expires_on }))}
                  />
                </label>
                <label className="block text-xs text-muted-foreground">
                  期限{selectedPlan?.kind === 'count' ? '（空 = 期限なし）' : ''}
                  <input type="date" className={`${field} mt-1`} value={issue.expires_on} onChange={(e) => setIssue((s) => ({ ...s, expires_on: e.target.value }))} />
                </label>
              </div>
              <label className="block text-xs text-muted-foreground">
                メモ（任意。支払い方法など）
                <input type="text" className={`${field} mt-1`} value={issue.note} maxLength={TICKET_NOTE_MAX} onChange={(e) => setIssue((s) => ({ ...s, note: e.target.value }))} />
              </label>
              {selectedPlan?.usable_menus && <p className="text-xs text-muted-foreground">使えるメニュー: {selectedPlan.usable_menus}</p>}
            </>
          )}
          <div className="flex flex-wrap justify-end gap-2">
            <button type="button" className={pillLight} onClick={() => setIssuing(false)} disabled={busy}>
              やめる
            </button>
            {plans.length > 0 && (
              <button
                type="button"
                className={pillDark}
                disabled={busy || !issue.plan_id}
                data-slot="ticket-issue-submit"
                onClick={async () => {
                  const ok = await send(`/api/stores/${storeId}/tickets`, 'POST', { customer_id: customerId, plan_id: issue.plan_id, purchased_on: issue.purchased_on, expires_on: issue.expires_on, note: issue.note });
                  if (ok) setIssuing(false);
                }}
              >
                {busy ? '登録中…' : 'この内容で渡す'}
              </button>
            )}
          </div>
        </div>
      )}

      {shown.length === 0 && !issuing && <p className="text-sm text-muted-foreground">{ended.length > 0 ? '使える回数券はありません' : '回数券はまだありません'}</p>}

      <ul className="space-y-2">
        {shown.map((ticket) => {
          const state = ticketState(ticket, today);
          const blocker = ticketUseBlocker(ticket, today);
          const hereLog = usedHere(ticket);
          const ticketLogs = logs.filter((l) => l.ticket_id === ticket.id);
          const soon = isTicketExpiringSoon(ticket, today);
          return (
            <li key={ticket.id} className="rounded-xl border bg-card px-3 py-2.5" data-slot="ticket-item" data-state={state}>
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="min-w-0">
                  <p className="text-sm font-semibold break-words">{ticket.name}</p>
                  <p className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[13px]">
                    <span className={`inline-flex items-center rounded-full px-2 py-0.5 text-xs font-semibold ring-1 ring-inset ${STATE_CHIP[state]}`} data-slot="ticket-status">
                      {ticketStatusText(ticket, today)}
                    </span>
                    {soon && <span className="text-xs font-semibold text-amber-700">期限が近い</span>}
                    {ticket.kind === 'period' && state === 'active' && <span className="text-xs text-muted-foreground tabular-nums">これまで {ticket.used_count} 回</span>}
                  </p>
                  {!compact && (
                    <p className="mt-1 text-xs text-muted-foreground tabular-nums">
                      {formatTicketDate(ticket.purchased_on, today)} に購入
                      {ticket.kind === 'count' ? `・全 ${ticket.total_count} 回` : ''}
                      {ticket.price > 0 ? `・${ticket.price.toLocaleString()} 円` : ''}
                      {ticket.note ? `・${ticket.note}` : ''}
                    </p>
                  )}
                  {state === 'closed' && ticket.closed_reason && <p className="mt-1 text-xs text-muted-foreground">終了の理由: {ticket.closed_reason}</p>}
                  {hereLog && <p className="mt-1 text-xs font-semibold text-emerald-700" data-slot="ticket-used-here">この予約で 1 回使いました</p>}
                </div>
                <div className="flex shrink-0 flex-wrap gap-1.5">
                  {hereLog ? (
                    <button type="button" className={pillLight} disabled={busy} data-slot="ticket-undo-here" onClick={() => void action(ticket.id, { action: 'undo', log_id: hereLog.id })}>
                      <Undo2 className="h-4 w-4" aria-hidden="true" />
                      取り消す
                    </button>
                  ) : (
                    !blocker && (
                      <button
                        type="button"
                        className={pillDark}
                        disabled={busy}
                        data-slot="ticket-use"
                        onClick={() => {
                          const text = ticket.kind === 'count' ? `「${ticket.name}」を 1 回使います（残り ${ticketRemaining(ticket)} 回 → ${(ticketRemaining(ticket) ?? 1) - 1} 回）。よろしいですか？` : `「${ticket.name}」を使った記録を残します。よろしいですか？`;
                          if (!confirm(text)) return;
                          void action(ticket.id, { action: 'use', ...(reservationId ? { reservation_id: reservationId } : {}) });
                        }}
                      >
                        回数券を使う
                      </button>
                    )
                  )}
                </div>
              </div>

              {!compact && (
                <div className="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-xs">
                  <button type="button" className="inline-flex items-center gap-1 text-muted-foreground underline-offset-2 hover:underline" onClick={() => openPanel(ticket, 'history')} data-slot="ticket-history-toggle">
                    <History className="h-3.5 w-3.5" aria-hidden="true" />
                    履歴（{ticketLogs.length}）
                    <ChevronDown className={`h-3.5 w-3.5 transition-transform ${openId === ticket.id && panel === 'history' ? 'rotate-180' : ''}`} aria-hidden="true" />
                  </button>
                  {state !== 'closed' && (
                    <>
                      <button type="button" className="text-muted-foreground underline-offset-2 hover:underline" onClick={() => openPanel(ticket, 'adjust')} data-slot="ticket-adjust-toggle">
                        手直し
                      </button>
                      <button type="button" className="text-red-600 underline-offset-2 hover:underline" onClick={() => openPanel(ticket, 'close')} data-slot="ticket-close-toggle">
                        終了にする
                      </button>
                    </>
                  )}
                  {state === 'closed' && (
                    <button
                      type="button"
                      className="text-muted-foreground underline-offset-2 hover:underline"
                      disabled={busy}
                      data-slot="ticket-reopen"
                      onClick={() => {
                        if (!confirm('この回数券の終了を取り消して、また使えるようにしますか？')) return;
                        void action(ticket.id, { action: 'reopen' });
                      }}
                    >
                      終了を取り消す
                    </button>
                  )}
                </div>
              )}

              {!compact && openId === ticket.id && panel === 'history' && (
                <ul className="mt-2 space-y-1.5 border-t pt-2 text-xs" data-slot="ticket-history">
                  {ticketLogs.length === 0 && <li className="text-muted-foreground">履歴はありません</li>}
                  {ticketLogs.map((log) => (
                    <li key={log.id} className="flex flex-wrap items-center justify-between gap-x-2 gap-y-0.5">
                      <span className={log.undone_at ? 'text-muted-foreground line-through' : ''}>
                        <span className="tabular-nums text-muted-foreground">{logTime(log.created_at)}</span>　{TICKET_LOG_LABELS[log.action]}
                        {log.action === 'use' && log.used_on ? `（${formatTicketDate(log.used_on, today)}${log.reservation_id ? '・予約' : ''}）` : ''}
                        {log.note ? `　${log.note}` : ''}
                        {log.by_name ? <span className="text-muted-foreground">　{log.by_name}</span> : null}
                      </span>
                      {log.action === 'use' && !log.undone_at && (
                        <button
                          type="button"
                          className="text-muted-foreground underline underline-offset-2"
                          disabled={busy}
                          data-slot="ticket-undo"
                          onClick={() => {
                            if (!confirm('この「使った」記録を取り消して、1 回分を戻しますか？')) return;
                            void action(ticket.id, { action: 'undo', log_id: log.id });
                          }}
                        >
                          取り消す
                        </button>
                      )}
                    </li>
                  ))}
                </ul>
              )}

              {!compact && openId === ticket.id && panel === 'adjust' && (
                <div className="mt-2 space-y-2 border-t pt-2" data-slot="ticket-adjust-form">
                  <div className="grid grid-cols-2 gap-2">
                    {ticket.kind === 'count' && (
                      <label className="block text-xs text-muted-foreground">
                        残り回数
                        <input type="number" inputMode="numeric" min={0} className={`${field} mt-1`} value={adjust.remaining} onChange={(e) => setAdjust((s) => ({ ...s, remaining: e.target.value }))} />
                      </label>
                    )}
                    <label className="block text-xs text-muted-foreground">
                      期限{ticket.kind === 'count' ? '（空 = 期限なし）' : ''}
                      <input type="date" className={`${field} mt-1`} value={adjust.expires_on} onChange={(e) => setAdjust((s) => ({ ...s, expires_on: e.target.value }))} />
                    </label>
                  </div>
                  <label className="block text-xs text-muted-foreground">
                    理由（任意）
                    <input type="text" className={`${field} mt-1`} value={adjust.note} maxLength={TICKET_NOTE_MAX} onChange={(e) => setAdjust((s) => ({ ...s, note: e.target.value }))} />
                  </label>
                  <div className="flex justify-end gap-2">
                    <button type="button" className={pillLight} disabled={busy} onClick={() => setPanel(null)}>
                      やめる
                    </button>
                    <button
                      type="button"
                      className={pillDark}
                      disabled={busy}
                      data-slot="ticket-adjust-submit"
                      onClick={async () => {
                        const ok = await action(ticket.id, { action: 'adjust', ...(ticket.kind === 'count' ? { remaining: adjust.remaining } : {}), expires_on: adjust.expires_on, note: adjust.note });
                        if (ok) setPanel(null);
                      }}
                    >
                      変更を保存
                    </button>
                  </div>
                </div>
              )}

              {!compact && openId === ticket.id && panel === 'close' && (
                <div className="mt-2 space-y-2 border-t pt-2" data-slot="ticket-close-form">
                  <p className="text-xs text-muted-foreground">途中解約などで、この回数券を使えなくします。返金の計算はしません（記録だけです）。あとで「終了を取り消す」で戻せます。</p>
                  <label className="block text-xs text-muted-foreground">
                    理由
                    <input type="text" className={`${field} mt-1`} value={closeReason} maxLength={TICKET_NOTE_MAX} onChange={(e) => setCloseReason(e.target.value)} />
                  </label>
                  <div className="flex justify-end gap-2">
                    <button type="button" className={pillLight} disabled={busy} onClick={() => setPanel(null)}>
                      やめる
                    </button>
                    <button
                      type="button"
                      className={`${pill} bg-red-600 text-white`}
                      disabled={busy || !closeReason.trim()}
                      data-slot="ticket-close-submit"
                      onClick={async () => {
                        const ok = await action(ticket.id, { action: 'close', reason: closeReason });
                        if (ok) setPanel(null);
                      }}
                    >
                      終了にする
                    </button>
                  </div>
                </div>
              )}
            </li>
          );
        })}
      </ul>

      {!compact && ended.length > 0 && (
        <button type="button" className="mt-2 text-xs text-muted-foreground underline underline-offset-2" onClick={() => setShowEnded((v) => !v)} data-slot="ticket-ended-toggle">
          {showEnded ? '使い切り・期限切れ・終了の券を隠す' : `使い切り・期限切れ・終了の券も表示（${ended.length}）`}
        </button>
      )}
    </section>
  );
}
