'use client';

/**
 * 顧客管理 →「回数券」→ お客様へのお知らせ（LINE）
 * - 「回数券確認」の案内（返信なので通数を使わない。設定は無い）
 * - 使ったあと・期限前のお知らせの ON / OFF（公式 LINE の通数を使う。既定は OFF）
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { MessageCircle } from 'lucide-react';
import { fetchWithAuth } from '@/lib/client-auth';
import { TICKET_EXPIRY_NOTICE_DAYS, TICKET_KEYWORD, TICKET_NOTIFY_DEFAULTS, type TicketNotifySettings } from '@/lib/customer-ticket-line';

const pill = 'dash-press inline-flex min-h-9 items-center gap-1 rounded-full px-3.5 text-[13px] font-semibold disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring';

export default function TicketNotifySettingsCard({ storeId }: { storeId: string }) {
  const [saved, setSaved] = useState<TicketNotifySettings | null>(null);
  const [draft, setDraft] = useState<TicketNotifySettings>(TICKET_NOTIFY_DEFAULTS);
  const [message, setMessage] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const lock = useRef(false);

  const load = useCallback(async () => {
    try {
      const res = await fetchWithAuth(`/api/stores/${storeId}/ticket-settings`, { credentials: 'include' });
      const json = await res.json().catch(() => null);
      if (!res.ok || !json?.settings) return;
      setSaved(json.settings);
      setDraft(json.settings);
    } catch {
      /* 読めないときは欄を出さない */
    }
  }, [storeId]);

  useEffect(() => {
    void load();
  }, [load]);

  if (!saved) return null;

  const dirty = draft.notify_use !== saved.notify_use || draft.notify_expiry !== saved.notify_expiry || draft.expiry_days !== saved.expiry_days;

  const run = async (fn: () => Promise<void>) => {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setMessage(null);
    try {
      await fn();
    } catch {
      setMessage({ kind: 'error', text: '通信に失敗しました' });
    } finally {
      lock.current = false;
      setBusy(false);
    }
  };

  const save = () =>
    run(async () => {
      const res = await fetchWithAuth(`/api/stores/${storeId}/ticket-settings`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, credentials: 'include', body: JSON.stringify(draft) });
      const json = await res.json().catch(() => null);
      if (!res.ok) {
        setMessage({ kind: 'error', text: json?.error || '保存に失敗しました' });
        return;
      }
      setSaved(json.settings);
      setDraft(json.settings);
      setMessage({ kind: 'ok', text: '保存しました' });
    });

  const runNow = () =>
    run(async () => {
      const res = await fetchWithAuth(`/api/stores/${storeId}/ticket-settings/run`, { method: 'POST', credentials: 'include' });
      const json = await res.json().catch(() => null);
      if (!res.ok) {
        setMessage({ kind: 'error', text: json?.error || '確認に失敗しました' });
        return;
      }
      const parts = [`送信 ${json.sent} 件`];
      if (json.failed) parts.push(`失敗 ${json.failed} 件`);
      if (json.skipped) parts.push(`LINE 未連携などで対象外 ${json.skipped} 件`);
      setMessage({ kind: 'ok', text: json.checked === 0 ? 'いま知らせる回数券はありませんでした' : `期限のお知らせを確認しました（${parts.join('・')}）` });
    });

  return (
    <section className="rounded-2xl bg-card p-4 ring-1 ring-black/[0.06] lg:col-span-2" aria-label="お客様へのお知らせ" data-slot="ticket-notify-settings">
      <h3 className="flex items-center gap-1.5 text-[15px] font-bold">
        <MessageCircle className="h-4 w-4 text-primary" aria-hidden="true" />
        お客様へのお知らせ（LINE）
      </h3>

      <div className="mt-3 rounded-xl bg-muted/60 px-3 py-2.5 text-sm" data-slot="ticket-keyword-guide">
        <p className="font-semibold">お客様が自分で残りを見る</p>
        <p className="mt-0.5 text-[13px] text-muted-foreground">
          お客様が公式 LINE で「{TICKET_KEYWORD}」と送ると、使える回数券の残りと期限が返ります。返信なので、公式 LINE の通数は使いません。設定は要りません（リッチメニューに「{TICKET_KEYWORD}」と送るボタンを置くと便利です）。
        </p>
      </div>

      <div className="mt-3 space-y-2.5">
        <label className="flex cursor-pointer items-start gap-2.5 rounded-xl border px-3 py-2.5">
          <input type="checkbox" className="mt-1 h-4 w-4" checked={draft.notify_use} onChange={(e) => setDraft({ ...draft, notify_use: e.target.checked })} data-slot="ticket-notify-use" />
          <span className="text-sm">
            <span className="font-semibold">使ったあとに知らせる</span>
            <span className="block text-[13px] text-muted-foreground">「回数券を使う」を押すと、お客様に「1 回分を使いました。残り 2 回です」と送ります。</span>
          </span>
        </label>
        <div className="rounded-xl border px-3 py-2.5">
          <label className="flex cursor-pointer items-start gap-2.5">
            <input type="checkbox" className="mt-1 h-4 w-4" checked={draft.notify_expiry} onChange={(e) => setDraft({ ...draft, notify_expiry: e.target.checked })} data-slot="ticket-notify-expiry" />
            <span className="text-sm">
              <span className="font-semibold">期限の前に知らせる</span>
              <span className="block text-[13px] text-muted-foreground">期限が近づいた回数券を持っているお客様に、1 日 1 回の確認で知らせます（1 枚の回数券の、1 つの期限につき 1 回）。</span>
            </span>
          </label>
          {draft.notify_expiry && (
            <label className="mt-2 flex items-center gap-2 pl-6 text-[13px]">
              期限の
              <select className="h-9 rounded-lg border border-input bg-background px-2 text-base md:text-sm" value={draft.expiry_days} onChange={(e) => setDraft({ ...draft, expiry_days: Number(e.target.value) })} data-slot="ticket-notify-days">
                {TICKET_EXPIRY_NOTICE_DAYS.map((d) => (
                  <option key={d} value={d}>
                    {d} 日前
                  </option>
                ))}
              </select>
              から
            </label>
          )}
        </div>
      </div>

      <p className="mt-2 text-xs text-amber-800">この 2 つのお知らせは、送るたびに公式 LINE の通数を 1 通使います。LINE と連携していないお客様には送られません。</p>

      {message && (
        <p className={`mt-2 rounded-lg px-3 py-2 text-sm ${message.kind === 'ok' ? 'bg-emerald-50 text-emerald-800' : 'bg-red-50 text-red-700'}`} role="status" data-slot="ticket-notify-message">
          {message.text}
        </p>
      )}

      <div className="mt-3 flex flex-wrap justify-end gap-2">
        {saved.notify_expiry && !dirty && (
          <button type="button" className={`${pill} bg-card ring-1 ring-inset ring-border`} disabled={busy} onClick={() => void runNow()} data-slot="ticket-notify-run">
            期限のお知らせを今すぐ確認
          </button>
        )}
        <button type="button" className={`${pill} bg-foreground text-background`} disabled={busy || !dirty} onClick={() => void save()} data-slot="ticket-notify-save">
          {busy ? '保存中…' : '設定を保存'}
        </button>
      </div>
    </section>
  );
}
