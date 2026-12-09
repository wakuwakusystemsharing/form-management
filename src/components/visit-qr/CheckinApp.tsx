'use client';

/**
 * 来店 QR の読み取りの画面（お客様向け）
 *
 * 開く → LIFF で本人を確かめる → 読み取りを記録（POST /api/checkin/{storeId}）
 *   → ショップカードの URL があれば、そのまま公式のショップカードの画面へ移動する（ポイントは LINE 側が付ける）
 *
 * - 自動の移動は 1 回だけ（戻るボタンでこの画面に戻ってきたときに、また飛ばさない）。ボタンは常に出しておく
 * - 合言葉は LIFF の初期化で URL が書き換わる前に読んでおく
 */
import { useEffect, useRef, useState } from 'react';
import { readVisitCode } from '@/lib/visit-qr';

const IS_LOCAL = process.env.NEXT_PUBLIC_APP_ENV === 'local';
const LIFF_SDK = 'https://static.line-scdn.net/liff/edge/2.1/sdk.js';
/** 記録できたことを見せてから移動するまでの時間 */
const REDIRECT_DELAY_MS = 900;

type Phase =
  | { kind: 'loading' }
  | { kind: 'error'; title: string; body: string }
  | { kind: 'done'; storeName: string; already: boolean; pointUrl: string | null; auto: boolean };

function loadLiffSdk(): Promise<void> {
  if ((window as any).liff) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = LIFF_SDK;
    s.async = true;
    s.onload = () => resolve();
    s.onerror = () => reject(new Error('LINE の読み込みに失敗しました'));
    document.head.appendChild(s);
  });
}

function localUserId(): string {
  try {
    const k = 'checkin_local_user_id';
    let v = localStorage.getItem(k);
    if (!v) {
      v = `U_local_${Math.random().toString(36).slice(2, 10)}`;
      localStorage.setItem(k, v);
    }
    return v;
  } catch {
    return 'U_local_guest';
  }
}

/** この読み取りで、もう自動の移動をしたか（戻ってきたときに繰り返さない） */
function takeAutoRedirect(storeId: string, code: string): boolean {
  try {
    const k = `checkin_redirected_${storeId}_${code}`;
    if (sessionStorage.getItem(k)) return false;
    sessionStorage.setItem(k, '1');
    return true;
  } catch {
    return true;
  }
}

export default function CheckinApp({ storeId }: { storeId: string }) {
  const [phase, setPhase] = useState<Phase>({ kind: 'loading' });
  const started = useRef(false);

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    const code = readVisitCode(window.location.search);
    (async () => {
      try {
        if (!code) {
          setPhase({ kind: 'error', title: 'QR コードを読み取れませんでした', body: 'お店の QR コードを、もう一度読み取ってください。' });
          return;
        }
        const infoRes = await fetch(`/api/checkin/${encodeURIComponent(storeId)}`, { cache: 'no-store' });
        const info = await infoRes.json().catch(() => null);
        if (!infoRes.ok || !info) throw new Error((info && info.error) || '読み込みに失敗しました');

        const payload: Record<string, unknown> = { code };
        if (IS_LOCAL) {
          payload.line_user_id = localUserId();
        } else {
          if (!info.liff_id) {
            setPhase({ kind: 'error', title: '準備中です', body: 'もうしばらくお待ちください。' });
            return;
          }
          await loadLiffSdk();
          const liff = (window as any).liff;
          await liff.init({ liffId: info.liff_id });
          if (!liff.isLoggedIn()) {
            liff.login({ redirectUri: `${window.location.origin}${window.location.pathname}?c=${code}` });
            return;
          }
          payload.id_token = liff.getIDToken() || '';
        }

        const res = await fetch(`/api/checkin/${encodeURIComponent(storeId)}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload), cache: 'no-store' });
        const json = await res.json().catch(() => null);
        if (!res.ok || !json) {
          // ID トークンの期限切れ: ログインし直してもらう（次に読んだときに通る）
          if (res.status === 401 && !IS_LOCAL && (window as any).liff) {
            try { (window as any).liff.logout(); } catch { /* 何もしない */ }
          }
          throw new Error((json && json.error) || '記録に失敗しました');
        }
        const pointUrl = typeof json.point_url === 'string' && json.point_url ? json.point_url : null;
        const auto = !!pointUrl && takeAutoRedirect(storeId, code);
        setPhase({ kind: 'done', storeName: json.store_name || info.store_name || '', already: json.already === true, pointUrl, auto });
        if (auto && pointUrl) window.setTimeout(() => { window.location.href = pointUrl; }, REDIRECT_DELAY_MS);
      } catch (e) {
        setPhase({ kind: 'error', title: 'うまくいきませんでした', body: e instanceof Error ? e.message : 'もう一度お試しください。' });
      }
    })();
  }, [storeId]);

  const close = () => {
    try {
      const liff = (window as any).liff;
      if (liff && liff.isInClient && liff.isInClient()) liff.closeWindow();
    } catch { /* 何もしない */ }
  };

  return (
    <main className="flex min-h-dvh items-center justify-center bg-neutral-50 px-6 py-10 text-neutral-900" data-slot="checkin">
      <div className="w-full max-w-sm rounded-2xl bg-white p-7 text-center shadow-sm ring-1 ring-black/5">
        {phase.kind === 'loading' && (
          <div data-slot="checkin-loading">
            <div className="mx-auto h-10 w-10 animate-pulse rounded-full bg-neutral-200" />
            <p className="mt-4 text-sm text-neutral-500">確認しています…</p>
          </div>
        )}
        {phase.kind === 'error' && (
          <div data-slot="checkin-error">
            <h1 className="text-lg font-bold">{phase.title}</h1>
            <p className="mt-3 text-sm leading-relaxed text-neutral-600">{phase.body}</p>
          </div>
        )}
        {phase.kind === 'done' && (
          <div data-slot="checkin-done">
            <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-emerald-100 text-2xl text-emerald-700" aria-hidden>✓</div>
            <h1 className="mt-4 text-lg font-bold">ご来店ありがとうございます</h1>
            {phase.storeName && <p className="mt-1 text-sm text-neutral-500">{phase.storeName}</p>}
            <p className="mt-3 text-sm leading-relaxed text-neutral-600" data-slot="checkin-message">
              {phase.already ? '本日のご来店は、すでに記録されています。' : 'ご来店を記録しました。'}
              {phase.pointUrl && phase.auto && ' ショップカードの画面へ移動します。'}
            </p>
            {phase.pointUrl ? (
              <a href={phase.pointUrl} className="mt-6 block rounded-xl bg-neutral-900 px-4 py-3.5 text-sm font-semibold text-white active:opacity-80" data-slot="checkin-point-link">
                ショップカードを開く
              </a>
            ) : (
              <button type="button" onClick={close} className="mt-6 block w-full rounded-xl bg-neutral-900 px-4 py-3.5 text-sm font-semibold text-white active:opacity-80" data-slot="checkin-close">
                閉じる
              </button>
            )}
          </div>
        )}
      </div>
    </main>
  );
}
