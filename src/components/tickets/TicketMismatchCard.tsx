'use client';

/**
 * 顧客管理 →「回数券」→ 食い違いの確認
 * 予約フォームで回数券を使った予約と、回数券の記録が合っていないもの（キャンセルしたのに回数が戻っていない など）を出す。
 * 開いたときに 1 回確かめ、食い違いがあるときだけ一覧を出す
 */
import { useCallback, useEffect, useState } from 'react';
import { TriangleAlert } from 'lucide-react';
import { fetchWithAuth } from '@/lib/client-auth';
import type { TicketMismatch } from '@/lib/ticket-booking';

const pill = 'dash-press inline-flex min-h-9 items-center gap-1 rounded-full bg-card px-3.5 text-[13px] font-semibold ring-1 ring-inset ring-border disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring';

function dateText(ymd: string | null): string {
  const m = ymd ? /^(\d{4})-(\d{2})-(\d{2})/.exec(ymd) : null;
  return m ? `${Number(m[2])}/${Number(m[3])} の予約` : '予約';
}

export default function TicketMismatchCard({ storeId, onOpenCustomer }: { storeId: string; onOpenCustomer: (customerId: string) => void }) {
  const [rows, setRows] = useState<TicketMismatch[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);

  const check = useCallback(async () => {
    setBusy(true);
    try {
      const res = await fetchWithAuth(`/api/stores/${storeId}/tickets/check`, { credentials: 'include' });
      const json = await res.json().catch(() => null);
      if (!res.ok || !Array.isArray(json?.mismatches)) {
        setFailed(true);
        return;
      }
      setRows(json.mismatches);
      setFailed(false);
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  }, [storeId]);

  useEffect(() => {
    void check();
  }, [check]);

  const has = !!rows && rows.length > 0;

  return (
    <section className={`rounded-2xl p-4 ring-1 lg:col-span-2 ${has ? 'bg-amber-50 ring-amber-200' : 'bg-card ring-black/[0.06]'}`} aria-label="食い違いの確認" data-slot="ticket-mismatches">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="flex items-center gap-1.5 text-[15px] font-bold">
            {has && <TriangleAlert className="h-4 w-4 text-amber-700" aria-hidden="true" />}
            予約との食い違いの確認
          </h3>
          <p className="text-xs text-muted-foreground">
            {failed ? '確認できませんでした。もう一度お試しください。' : rows === null ? '確認しています…' : has ? `回数券の記録と予約が合っていないものが ${rows.length} 件あります。お客様を押して、回数券の欄で直してください。` : '回数券の記録と予約は合っています。'}
          </p>
        </div>
        <button type="button" className={pill} disabled={busy} onClick={() => void check()} data-slot="ticket-mismatch-check">
          {busy ? '確認中…' : 'もう一度確認'}
        </button>
      </div>
      {has && (
        <ul className="mt-2 divide-y divide-amber-200">
          {rows.map((m, i) => (
            <li key={`${m.reservation_id}:${m.ticket_id}:${i}`}>
              <button type="button" className="dash-row flex w-full flex-col gap-0.5 px-1 py-2.5 text-left" disabled={!m.customer_id} onClick={() => m.customer_id && onOpenCustomer(m.customer_id)} data-slot="ticket-mismatch-row">
                <span className="text-sm font-semibold">
                  {m.customer_name || '名前なし'} 様 ・ {m.ticket_name}
                </span>
                <span className="text-xs text-amber-900">
                  {dateText(m.reservation_date)}: {m.text}
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
