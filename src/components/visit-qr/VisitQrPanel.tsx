'use client';

/**
 * 来店 QR（顧客管理 → 「来店 QR」）
 * 店頭に置く QR を作る。お客様が読むと来店として記録し、公式 LINE のショップカードのポイント付与の画面へ送る。
 * 記録した日を起点に、配信 → 自動配信 →「来店 QR を読んだあとに」で後日のメッセージを送れる。
 */
import React, { useCallback, useEffect, useState } from 'react';
import { fetchWithAuth } from '@/lib/client-auth';
import { AnalyticsCard } from '@/components/analytics/AnalyticsParts';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import { useToast } from '@/components/ui/use-toast';
import { VISIT_QR_NAME_MAX, VISIT_QR_STATUS_MESSAGES, validatePointUrl, type VisitQrStatus } from '@/lib/visit-qr';
import { decodeQrImageFile } from '@/lib/qr-image';

interface QrView {
  id: string;
  name: string;
  code: string;
  point_url: string | null;
  active: boolean;
  scan_count: number;
  qr_url: string | null;
  status: VisitQrStatus;
}

interface Recent {
  id: string;
  qr_name: string;
  customer_id: string | null;
  customer_name: string | null;
  scanned_at: string;
}

interface VisitQrPanelProps {
  storeId: string;
  /** 最近の読み取りの行を押したとき（顧客詳細を開く） */
  onOpenCustomer?: (customerId: string) => void;
}

function formatJst(iso: string): string {
  const t = Date.parse(iso);
  if (!Number.isFinite(t)) return '';
  const j = new Date(t + 9 * 60 * 60 * 1000).toISOString();
  return `${Number(j.slice(5, 7))}/${Number(j.slice(8, 10))} ${j.slice(11, 16)}`;
}

export default function VisitQrPanel({ storeId, onOpenCustomer }: VisitQrPanelProps) {
  const { toast } = useToast();
  const base = `/api/stores/${encodeURIComponent(storeId)}/visit-qr`;
  const [codes, setCodes] = useState<QrView[]>([]);
  const [recent, setRecent] = useState<Recent[]>([]);
  const [max, setMax] = useState(20);
  const [endpointUrl, setEndpointUrl] = useState('');
  const [liffId, setLiffId] = useState('');
  const [savedLiffId, setSavedLiffId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [pointUrl, setPointUrl] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [editing, setEditing] = useState<{ id: string; name: string; point_url: string } | null>(null);
  const [qrOpenId, setQrOpenId] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const res = await fetchWithAuth(base, { cache: 'no-store' });
      const json = await res.json().catch(() => null);
      if (!res.ok || !json) {
        setError(json?.error || '来店 QR の取得に失敗しました');
        return;
      }
      setCodes(Array.isArray(json.codes) ? json.codes : []);
      setRecent(Array.isArray(json.recent) ? json.recent : []);
      if (typeof json.max === 'number') setMax(json.max);
      setEndpointUrl(typeof json.endpoint_url === 'string' ? json.endpoint_url : '');
      setSavedLiffId(json.liff_id || null);
      setLiffId(json.liff_id || '');
      setError(null);
    } catch {
      setError('来店 QR の取得に失敗しました');
    } finally {
      setLoading(false);
    }
  }, [base]);

  useEffect(() => {
    void load();
  }, [load]);

  const send = async (key: string, url: string, method: 'POST' | 'PUT', body: Record<string, unknown>, done: string): Promise<boolean> => {
    if (busy) return false;
    setBusy(key);
    try {
      const res = await fetchWithAuth(url, { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
      const json = await res.json().catch(() => null);
      if (!res.ok) throw new Error(json?.error || '保存に失敗しました');
      toast({ title: done });
      await load();
      return true;
    } catch (e) {
      toast({ title: e instanceof Error ? e.message : '保存に失敗しました', variant: 'destructive' });
      return false;
    } finally {
      setBusy(null);
    }
  };

  const copy = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      toast({ title: 'コピーしました' });
    } catch {
      toast({ title: 'コピーできませんでした', variant: 'destructive' });
    }
  };

  /** QR コードの画像を選んでもらい、中身の URL を読む（画像はサーバーに送らない） */
  const readQrImage = async (file: File | null | undefined, apply: (url: string) => void) => {
    if (!file) return;
    const text = await decodeQrImageFile(file);
    if (!text) {
      toast({ title: 'QR コードを読み取れませんでした', description: 'QR コードがはっきり写っている画像を選んでください（公式 LINE の管理画面で保存した画像がおすすめです）。', variant: 'destructive' });
      return;
    }
    const v = validatePointUrl(text);
    if (!v.ok || !v.value) {
      toast({ title: 'ショップカードの QR コードではないようです', description: `読み取った内容: ${text.slice(0, 80)}`, variant: 'destructive' });
      return;
    }
    apply(v.value);
    toast({ title: 'QR コードから URL を読み取りました', description: v.value });
  };

  const create = async () => {
    if (await send('create', base, 'POST', { name, point_url: pointUrl }, '来店 QR を作成しました')) {
      setName('');
      setPointUrl('');
    }
  };

  const reachedMax = codes.length >= max;

  return (
    <div className="space-y-4" data-slot="visit-qr-panel">
      <AnalyticsCard title="準備（最初に 1 回だけ）" hint="来店 QR は LINE の中で開く小さな画面（LIFF）を使います。この店舗用の LIFF アプリを 1 つ作り、その ID を入れてください。">
        <div className="space-y-3 text-sm" data-slot="visit-qr-setup">
          <ol className="list-decimal space-y-1 pl-5 text-xs text-muted-foreground">
            <li>LINE Developers で、この店舗の LINE ログインのチャネルに LIFF アプリを足す（サイズは Tall か Full、Scope は openid）。</li>
            <li>LIFF アプリの「エンドポイント URL」に、下の URL を入れる。</li>
            <li>できた LIFF ID を下の欄に入れて「保存」を押す。</li>
          </ol>
          <div className="flex flex-wrap items-center gap-2">
            <code className="min-w-0 flex-1 break-all rounded bg-muted px-2 py-1 text-xs">{endpointUrl || '—'}</code>
            <Button type="button" variant="outline" size="sm" onClick={() => copy(endpointUrl)} disabled={!endpointUrl}>
              URL をコピー
            </Button>
          </div>
          <div className="flex flex-wrap items-end gap-2">
            <div className="min-w-0 flex-1 space-y-1">
              <label className="text-xs text-muted-foreground" htmlFor="visit-qr-liff">来店 QR 用の LIFF ID</label>
              <Input id="visit-qr-liff" value={liffId} onChange={(e) => setLiffId(e.target.value)} placeholder="1234567890-AbCdEfGh" data-slot="visit-qr-liff" />
            </div>
            <Button type="button" onClick={() => send('liff', `${base}/settings`, 'PUT', { liff_id: liffId }, 'LIFF ID を保存しました')} disabled={!!busy || liffId.trim() === (savedLiffId ?? '')} data-slot="visit-qr-liff-save">
              保存
            </Button>
          </div>
          {!loading && !savedLiffId && <p className="rounded-md border border-amber-200 bg-amber-50 p-2 text-xs text-amber-800">LIFF ID が未設定です。設定するまで QR コードは出せません。</p>}
        </div>
      </AnalyticsCard>

      <AnalyticsCard title="来店 QR を作る" hint="公式 LINE のショップカードを使っている店舗は、ポイント付与の QR コードの URL を入れると、読んだあとにそのままポイントが付きます。">
        <div className="space-y-3 text-sm">
          <div className="grid gap-2 sm:grid-cols-2">
            <div className="space-y-1">
              <label className="text-xs text-muted-foreground" htmlFor="visit-qr-name">名前</label>
              <Input id="visit-qr-name" value={name} maxLength={VISIT_QR_NAME_MAX} onChange={(e) => setName(e.target.value)} placeholder="例: レジ横" data-slot="visit-qr-name" />
            </div>
            <div className="space-y-1">
              <label className="text-xs text-muted-foreground" htmlFor="visit-qr-point">ショップカードのポイント付与の URL（任意）</label>
              <Input id="visit-qr-point" value={pointUrl} onChange={(e) => setPointUrl(e.target.value)} placeholder="https://u.lin.ee/…" data-slot="visit-qr-point-url" />
            </div>
          </div>
          <p className="text-xs text-muted-foreground">
            公式 LINE の管理画面 → ショップカード → ポイント付与 → 印刷用の QR コードを作って画像を保存し、下の「QR コードの画像から読み取る」でその画像を選ぶと、URL が入ります。空のままなら、来店の記録だけを行います。
          </p>
          <div>
            <label className="inline-flex cursor-pointer items-center rounded-md border bg-background px-3 py-2 text-xs font-semibold hover:bg-muted" data-slot="visit-qr-image-button">
              QR コードの画像から読み取る
              <input
                type="file"
                accept="image/*"
                className="sr-only"
                data-slot="visit-qr-image-input"
                onChange={async (e) => {
                  const file = e.target.files?.[0];
                  e.target.value = '';
                  await readQrImage(file, setPointUrl);
                }}
              />
            </label>
          </div>
          <Button type="button" onClick={create} disabled={!!busy || !name.trim() || reachedMax} data-slot="visit-qr-create">
            {busy === 'create' ? '作成中…' : '作成する'}
          </Button>
          {reachedMax && <p className="text-xs text-muted-foreground">来店 QR は {max} 件まで作成できます。</p>}
        </div>
      </AnalyticsCard>

      <AnalyticsCard title="来店 QR の一覧" hint="「読まれた数」は、来店として記録できた回数です（同じお客様は 1 日 1 回まで）。公式のショップカードのポイントが実際に付いたかどうかは、この画面では分かりません。">
        <div className="space-y-3 text-sm">
          {error && <p className="rounded-md border border-red-200 bg-red-50 p-3 text-red-700">{error}</p>}
          {loading && <p className="text-muted-foreground">読み込み中…</p>}
          {!loading && !error && codes.length === 0 && <p className="text-muted-foreground">まだ来店 QR がありません。上の「来店 QR を作る」から作成してください。</p>}

          {codes.map((q) => (
            <div key={q.id} className={`space-y-2 rounded-xl border p-3 ${q.active ? '' : 'bg-muted/40'}`} data-slot="visit-qr-row">
              {editing?.id === q.id ? (
                <div className="space-y-2">
                  <Input value={editing.name} maxLength={VISIT_QR_NAME_MAX} onChange={(e) => setEditing({ ...editing, name: e.target.value })} aria-label="名前" />
                  <Input value={editing.point_url} onChange={(e) => setEditing({ ...editing, point_url: e.target.value })} placeholder="ショップカードのポイント付与の URL（任意）" aria-label="ショップカードのポイント付与の URL" />
                  <label className="inline-flex cursor-pointer items-center rounded-md border bg-background px-3 py-1.5 text-xs font-semibold hover:bg-muted">
                    QR コードの画像から読み取る
                    <input
                      type="file"
                      accept="image/*"
                      className="sr-only"
                      onChange={async (e) => {
                        const file = e.target.files?.[0];
                        e.target.value = '';
                        await readQrImage(file, (url) => setEditing((cur) => (cur ? { ...cur, point_url: url } : cur)));
                      }}
                    />
                  </label>
                  <div className="flex gap-2">
                    <Button
                      type="button"
                      size="sm"
                      disabled={!!busy || !editing.name.trim()}
                      onClick={async () => {
                        if (await send(q.id, `${base}/${encodeURIComponent(q.id)}`, 'PUT', { name: editing.name, point_url: editing.point_url }, '変更しました')) setEditing(null);
                      }}
                    >
                      保存
                    </Button>
                    <Button type="button" size="sm" variant="outline" onClick={() => setEditing(null)} disabled={!!busy}>
                      やめる
                    </Button>
                  </div>
                </div>
              ) : (
                <>
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="min-w-0 flex-1 break-words font-medium">{q.name}</span>
                    {!q.active && <Badge variant="outline">停止中</Badge>}
                    <Badge variant="outline">読まれた数 {q.scan_count.toLocaleString('ja-JP')}</Badge>
                  </div>
                  <p className="break-all text-xs text-muted-foreground">{q.point_url ? `読んだあと: ショップカードへ移動（${q.point_url}）` : '読んだあと: 来店の記録だけ（ショップカードの URL は未設定）'}</p>
                  {q.status !== 'ok' && <p className="rounded-md border border-amber-200 bg-amber-50 p-2 text-xs text-amber-800">{VISIT_QR_STATUS_MESSAGES[q.status]}</p>}
                  <div className="flex flex-wrap gap-2">
                    <Button type="button" variant="outline" size="sm" onClick={() => setQrOpenId(qrOpenId === q.id ? null : q.id)} disabled={!q.qr_url}>
                      {qrOpenId === q.id ? 'QR コードを閉じる' : 'QR コードを表示'}
                    </Button>
                    <Button type="button" variant="outline" size="sm" onClick={() => setEditing({ id: q.id, name: q.name, point_url: q.point_url ?? '' })} disabled={!!busy}>
                      変更
                    </Button>
                    <Button type="button" variant="outline" size="sm" onClick={() => send(q.id, `${base}/${encodeURIComponent(q.id)}`, 'PUT', { active: !q.active }, q.active ? '停止しました' : '再開しました')} disabled={!!busy}>
                      {q.active ? '停止する' : '再開する'}
                    </Button>
                  </div>
                  {qrOpenId === q.id && q.qr_url && (
                    <div className="flex flex-wrap items-end gap-3 rounded-md border bg-white p-3">
                      {/* eslint-disable-next-line @next/next/no-img-element -- ログイン中だけ見られる動的な画像のため next/image を使わない */}
                      <img src={`${base}/${encodeURIComponent(q.id)}/qr`} alt={`「${q.name}」の QR コード`} width={180} height={180} className="h-[180px] w-[180px]" />
                      <div className="space-y-2">
                        <p className="text-xs text-muted-foreground">印刷して店頭に置いてください。公式のショップカードの QR コードの代わりに、こちらを読んでもらいます。</p>
                        <Button asChild variant="outline" size="sm">
                          <a href={`${base}/${encodeURIComponent(q.id)}/qr?download=1`} download={`visit-qr-${q.code}.png`}>
                            画像を保存
                          </a>
                        </Button>
                      </div>
                    </div>
                  )}
                </>
              )}
            </div>
          ))}
        </div>
      </AnalyticsCard>

      {recent.length > 0 && (
        <AnalyticsCard title="最近の読み取り" hint="新しい順に 20 件。読んだお客様は来店 1 回として記録されます。お客様ごとの読み取りの履歴は、顧客詳細の「来店 QR の読み取り」で見られます。">
          <ul className="divide-y text-sm" data-slot="visit-qr-recent">
            {recent.map((r) => (
              <li key={r.id} className="flex items-center justify-between gap-3 py-2">
                <span className="text-muted-foreground">{formatJst(r.scanned_at)}</span>
                <span className="min-w-0 flex-1 truncate">
                  <span className="font-medium">{r.customer_name || 'お客様（名前なし）'}</span>
                  <span className="ml-2 text-xs text-muted-foreground">{r.qr_name}</span>
                </span>
                {r.customer_id && onOpenCustomer && (
                  <Button type="button" variant="outline" size="sm" onClick={() => onOpenCustomer(r.customer_id as string)}>
                    顧客を開く
                  </Button>
                )}
              </li>
            ))}
          </ul>
        </AnalyticsCard>
      )}

      <p className="text-xs text-muted-foreground">
        読んだ日から数日後にメッセージを送るには、「配信」→「自動配信」→「来店 QR を読んだあとに」でルールを作ってください（公式 LINE の通数を使います）。
      </p>
    </div>
  );
}
