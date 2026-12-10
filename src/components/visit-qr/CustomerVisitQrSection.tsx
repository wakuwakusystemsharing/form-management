'use client';

/**
 * お客様 1 人の、来店 QR の読み取りの履歴（顧客詳細に出す。来店 QR を表示している店舗だけ）
 * 読み取りが 1 件も無いお客様では、何も出さない
 */
import { useEffect, useState } from 'react';
import { QrCode } from 'lucide-react';
import { fetchWithAuth } from '@/lib/client-auth';

interface Scan {
  id: string;
  qr_name: string;
  scanned_at: string;
}

const SHOWN_FIRST = 5;

function formatJst(iso: string): string {
  const t = Date.parse(iso);
  if (!Number.isFinite(t)) return '';
  const j = new Date(t + 9 * 60 * 60 * 1000).toISOString();
  return `${j.slice(0, 4)}/${Number(j.slice(5, 7))}/${Number(j.slice(8, 10))} ${j.slice(11, 16)}`;
}

export default function CustomerVisitQrSection({ storeId, customerId, className }: { storeId: string; customerId: string; className?: string }) {
  const [scans, setScans] = useState<Scan[] | null>(null);
  const [hasMore, setHasMore] = useState(false);
  const [open, setOpen] = useState(false);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await fetchWithAuth(`/api/stores/${encodeURIComponent(storeId)}/visit-qr/scans?customer_id=${encodeURIComponent(customerId)}`, { cache: 'no-store' });
        const json = await res.json().catch(() => null);
        if (cancelled) return;
        setScans(res.ok && Array.isArray(json?.scans) ? json.scans : []);
        setHasMore(res.ok && json?.has_more === true);
      } catch {
        if (!cancelled) setScans([]);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [storeId, customerId]);

  if (!scans || scans.length === 0) return null;
  const shown = open ? scans : scans.slice(0, SHOWN_FIRST);

  return (
    <section className={className} data-slot="customer-visit-qr">
      <div className="flex flex-wrap items-center gap-2">
        <QrCode className="h-4 w-4 text-muted-foreground" aria-hidden />
        <h3 className="text-sm font-semibold">来店 QR の読み取り</h3>
        <span className="text-xs text-muted-foreground tabular-nums">
          {scans.length}{hasMore ? ' 回以上' : ' 回'}・最後 {formatJst(scans[0].scanned_at)}
        </span>
      </div>
      <ul className="mt-2 space-y-1 text-sm">
        {shown.map((s) => (
          <li key={s.id} className="flex items-center justify-between gap-3">
            <span className="tabular-nums text-muted-foreground">{formatJst(s.scanned_at)}</span>
            <span className="min-w-0 flex-1 truncate text-right">{s.qr_name}</span>
          </li>
        ))}
      </ul>
      {scans.length > SHOWN_FIRST && (
        <button type="button" className="mt-2 text-xs font-semibold underline-offset-2 hover:underline" onClick={() => setOpen(!open)} data-slot="customer-visit-qr-toggle">
          {open ? '閉じる' : `すべて表示（${scans.length} 件）`}
        </button>
      )}
      <p className="mt-2 text-[11px] text-muted-foreground">QR を読んだ記録です。公式のショップカードのポイントの数は、公式 LINE の管理画面で確認してください。</p>
    </section>
  );
}
