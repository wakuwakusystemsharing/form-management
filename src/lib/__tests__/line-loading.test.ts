/**
 * 公式 LINE の「返事を待つあいだのローディング」（Messaging API の loading/start）
 * - どの操作で出すか（「予約を変更」の流れ / リッチメニューの文字を出さないボタン）
 * - LINE への送り方（失敗しても例外を投げない）
 */
import { describe, expect, it, vi } from 'vitest';
import { buildChangePostback } from '@/lib/reservation-change';
import {
  LINE_LOADING_SECONDS_LONG,
  LINE_LOADING_SECONDS_SHORT,
  lineLoadingSecondsForEvent,
  startLineLoading,
} from '@/lib/line-loading';

const USER = 'U1234567890abcdef';

describe('lineLoadingSecondsForEvent（どの操作で出すか）', () => {
  it('「予約を変更」と送ったとき・その流れのボタンは長め', () => {
    expect(lineLoadingSecondsForEvent({ type: 'message', message: { type: 'text', text: '予約を変更' } })).toBe(LINE_LOADING_SECONDS_LONG);
    const data = buildChangePostback({ kind: 'dates', reservationId: 'r1', page: 0 });
    expect(lineLoadingSecondsForEvent({ type: 'postback', postback: { data } })).toBe(LINE_LOADING_SECONDS_LONG);
    expect(lineLoadingSecondsForEvent({ type: 'postback', postback: { data: 'rc:t:abc:2026-12-10' } })).toBe(LINE_LOADING_SECONDS_LONG);
  });

  it('リッチメニューの「文字を出さずに動かす」「応答メッセージを返す」ボタンは短め', () => {
    expect(lineLoadingSecondsForEvent({ type: 'postback', postback: { data: 'rmc:予約確認' } })).toBe(LINE_LOADING_SECONDS_SHORT);
    expect(lineLoadingSecondsForEvent({ type: 'postback', postback: { data: 'rma:menu1:area1' } })).toBe(LINE_LOADING_SECONDS_SHORT);
  });

  it('文字を出さないボタンで「予約を変更」を送るときは長め', () => {
    expect(lineLoadingSecondsForEvent({ type: 'postback', postback: { data: 'rmc:予約を変更' } })).toBe(LINE_LOADING_SECONDS_LONG);
  });

  it('それ以外では出さない（ふつうの発言・ほかのコマンド・分岐や空き待ちのボタン・友だち追加）', () => {
    expect(lineLoadingSecondsForEvent({ type: 'message', message: { type: 'text', text: 'こんにちは' } })).toBeNull();
    expect(lineLoadingSecondsForEvent({ type: 'message', message: { type: 'text', text: '予約確認' } })).toBeNull();
    expect(lineLoadingSecondsForEvent({ type: 'message', message: { type: 'text', text: '予約を変更したいです' } })).toBeNull();
    expect(lineLoadingSecondsForEvent({ type: 'message', message: { type: 'image' } })).toBeNull();
    expect(lineLoadingSecondsForEvent({ type: 'postback', postback: { data: 'lf:msg1:b1' } })).toBeNull();
    expect(lineLoadingSecondsForEvent({ type: 'postback', postback: { data: 'wl:x:entry1' } })).toBeNull();
    expect(lineLoadingSecondsForEvent({ type: 'postback', postback: { data: 'rm:switch:x' } })).toBeNull();
    expect(lineLoadingSecondsForEvent({ type: 'follow' })).toBeNull();
    expect(lineLoadingSecondsForEvent({})).toBeNull();
  });

  it('秒数は LINE の決まり（5〜60 秒の 5 秒刻み）に合っている', () => {
    for (const s of [LINE_LOADING_SECONDS_SHORT, LINE_LOADING_SECONDS_LONG]) {
      expect(s % 5).toBe(0);
      expect(s).toBeGreaterThanOrEqual(5);
      expect(s).toBeLessThanOrEqual(60);
    }
  });
});

describe('startLineLoading（LINE への送り方）', () => {
  it('お客様のユーザー ID と秒数を loading/start に送る', async () => {
    const fetchImpl = vi.fn().mockResolvedValue({ ok: true, status: 202 });
    const ok = await startLineLoading('token-abc', USER, 10, { fetchImpl });
    expect(ok).toBe(true);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    const [url, init] = fetchImpl.mock.calls[0];
    expect(url).toBe('https://api.line.me/v2/bot/chat/loading/start');
    expect(init.method).toBe('POST');
    expect(init.headers.Authorization).toBe('Bearer token-abc');
    expect(JSON.parse(init.body)).toEqual({ chatId: USER, loadingSeconds: 10 });
    expect(init.signal).toBeDefined();
  });

  it('LINE がエラーを返しても、通信が失敗しても、例外を投げずに false', async () => {
    expect(await startLineLoading('t', USER, 5, { fetchImpl: vi.fn().mockResolvedValue({ ok: false, status: 400 }) })).toBe(false);
    expect(await startLineLoading('t', USER, 5, { fetchImpl: vi.fn().mockRejectedValue(new Error('network')) })).toBe(false);
  });

  it('トークン・ユーザー ID が無いとき、秒数がおかしいときは送らない', async () => {
    const fetchImpl = vi.fn();
    expect(await startLineLoading('', USER, 5, { fetchImpl })).toBe(false);
    expect(await startLineLoading('t', '', 5, { fetchImpl })).toBe(false);
    expect(await startLineLoading('t', USER, 7, { fetchImpl })).toBe(false);
    expect(await startLineLoading('t', USER, 65, { fetchImpl })).toBe(false);
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('LINE の返事が遅いときは打ち切る（返信を待たせない）', async () => {
    const fetchImpl = vi.fn((_url: string, init: { signal: AbortSignal }) =>
      new Promise((_resolve, reject) => {
        init.signal.addEventListener('abort', () => reject(new Error('aborted')));
      })
    );
    const ok = await startLineLoading('t', USER, 5, { fetchImpl: fetchImpl as unknown as typeof fetch, timeoutMs: 20 });
    expect(ok).toBe(false);
  });
});
