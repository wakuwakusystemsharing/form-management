'use client';

/**
 * 機能ガイドのクローザー用リンクの発行（マスター管理者のページ → 「機能ガイド」タブ）
 *
 * クローザー（商談担当）は管理画面のアカウントを持たないので、合言葉の入ったリンクを渡して読んでもらう。
 * リンクは全員で 1 本。出し直すと前のリンクは使えなくなる
 */
import { useCallback, useEffect, useState } from 'react';
import { Copy, ExternalLink, RefreshCw } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from '@/components/ui/alert-dialog';
import { useToast } from '@/components/ui/use-toast';
import { fetchWithAuth } from '@/lib/client-auth';

interface LinkState {
  issued: boolean;
  path: string | null;
  updated_at: string | null;
}

type ConfirmKind = 'reissue' | 'disable' | null;

function formatDateTime(iso: string | null): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleString('ja-JP', { timeZone: 'Asia/Tokyo', year: 'numeric', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' });
}

export default function FeatureGuideLinkPanel() {
  const { toast } = useToast();
  const [state, setState] = useState<LinkState | null>(null);
  const [loadError, setLoadError] = useState('');
  const [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState<ConfirmKind>(null);

  const load = useCallback(async () => {
    try {
      const res = await fetchWithAuth('/api/master-admin/feature-guide-link', { credentials: 'include', cache: 'no-store' });
      const json = await res.json().catch(() => null);
      if (!res.ok || !json) {
        setLoadError(json?.error || 'リンクの状態を読み込めませんでした');
        return;
      }
      setLoadError('');
      setState(json as LinkState);
    } catch {
      setLoadError('リンクの状態を読み込めませんでした');
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const change = async (method: 'POST' | 'DELETE', done: string) => {
    if (busy) return;
    setBusy(true);
    try {
      const res = await fetchWithAuth('/api/master-admin/feature-guide-link', { method, credentials: 'include' });
      const json = await res.json().catch(() => null);
      if (!res.ok || !json) {
        toast({ title: json?.error || '変更できませんでした', variant: 'destructive' });
        return;
      }
      setState(json as LinkState);
      toast({ title: done });
    } catch {
      toast({ title: '変更できませんでした', variant: 'destructive' });
    } finally {
      setBusy(false);
      setConfirm(null);
    }
  };

  const url = state?.path && typeof window !== 'undefined' ? `${window.location.origin}${state.path}` : '';

  const copy = async () => {
    if (!url) return;
    try {
      await navigator.clipboard.writeText(url);
      toast({ title: 'リンクをコピーしました' });
    } catch {
      toast({ title: 'コピーできませんでした。リンクを選んでコピーしてください', variant: 'destructive' });
    }
  };

  return (
    <div className="space-y-4" data-slot="feature-guide-link">
      <Card>
        <CardHeader>
          <CardTitle className="text-base">クローザー用のリンク</CardTitle>
          <CardDescription>
            管理画面のアカウントを持たないクローザー（商談担当）に、機能ガイドを読んでもらうためのリンクです。リンクを知っている人は、ログインなしで読めます。見えるのは「クローザー向け」の内容だけで、料金・運営だけの機能・社内向けの注意は含みません。
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          {loadError && (
            <div className="rounded-md border border-dashed p-4 text-sm">
              <p className="text-muted-foreground">{loadError}</p>
              <Button type="button" variant="outline" size="sm" className="mt-2" onClick={() => void load()}>
                もう一度読み込む
              </Button>
            </div>
          )}

          {!loadError && !state && <p className="text-sm text-muted-foreground">読み込み中…</p>}

          {state && !state.issued && (
            <div className="space-y-3">
              <p className="text-sm">まだリンクを発行していません。いまは、クローザーが機能ガイドを開く方法がありません。</p>
              <Button type="button" onClick={() => void change('POST', 'リンクを発行しました')} disabled={busy}>
                リンクを発行する
              </Button>
            </div>
          )}

          {state && state.issued && (
            <div className="space-y-3">
              <div>
                <p className="mb-1 text-xs font-medium text-muted-foreground">いまのリンク{state.updated_at ? `（${formatDateTime(state.updated_at)} に発行）` : ''}</p>
                <div className="flex flex-col gap-2 sm:flex-row">
                  <input
                    readOnly
                    value={url}
                    onFocus={(e) => e.currentTarget.select()}
                    aria-label="クローザー用のリンク"
                    className="min-w-0 flex-1 rounded-md border bg-muted px-3 py-2 font-mono text-xs"
                  />
                  <div className="flex gap-2">
                    <Button type="button" variant="outline" size="sm" onClick={() => void copy()}>
                      <Copy className="mr-1 h-4 w-4" aria-hidden="true" />
                      コピー
                    </Button>
                    <Button type="button" variant="outline" size="sm" asChild>
                      <a href={state.path ?? '#'} target="_blank" rel="noreferrer">
                        <ExternalLink className="mr-1 h-4 w-4" aria-hidden="true" />
                        開く
                      </a>
                    </Button>
                  </div>
                </div>
              </div>
              <div className="flex flex-wrap gap-2">
                <Button type="button" variant="outline" size="sm" onClick={() => setConfirm('reissue')} disabled={busy}>
                  <RefreshCw className="mr-1 h-4 w-4" aria-hidden="true" />
                  リンクを出し直す
                </Button>
                <Button type="button" variant="ghost" size="sm" className="text-destructive" onClick={() => setConfirm('disable')} disabled={busy}>
                  リンクを止める
                </Button>
              </div>
            </div>
          )}

          <ul className="list-disc space-y-1 pl-5 text-xs text-muted-foreground">
            <li>リンクは全員で 1 本です。人が入れ替わったとき・社外に漏れたかもしれないときは「リンクを出し直す」を押してください（前のリンクは使えなくなります）。</li>
            <li>構築担当・ミーティング担当は、テナント側の管理画面の右上「機能ガイド」から、すべての内容を読めます。</li>
            <li>店舗の方に見せるときは、店舗ページの「店舗管理者に表示するメニュー」で「機能ガイドを表示」にチェックを入れます。</li>
          </ul>
        </CardContent>
      </Card>

      <AlertDialog open={confirm !== null} onOpenChange={(open) => !open && setConfirm(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{confirm === 'disable' ? 'リンクを止めますか？' : 'リンクを出し直しますか？'}</AlertDialogTitle>
            <AlertDialogDescription>
              {confirm === 'disable'
                ? 'いまのリンクは使えなくなり、クローザーは機能ガイドを開けなくなります。もう一度使うときは、新しいリンクを発行して配り直します。'
                : 'いまのリンクは使えなくなります。新しいリンクを、クローザーの全員に配り直してください。'}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={busy}>やめる</AlertDialogCancel>
            <AlertDialogAction
              disabled={busy}
              onClick={(e) => {
                e.preventDefault();
                void change(confirm === 'disable' ? 'DELETE' : 'POST', confirm === 'disable' ? 'リンクを止めました' : '新しいリンクを発行しました');
              }}
            >
              {confirm === 'disable' ? '止める' : '出し直す'}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
