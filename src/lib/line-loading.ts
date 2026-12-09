/**
 * 公式 LINE の「返事を待つあいだのローディング」（Messaging API の loading/start）
 *
 * お客様が操作してから返事が届くまでのあいだ、トークに「…」の動きを出す。
 * - 出るのは、お客様と公式 LINE の 1 対 1 のトークで、お客様がトーク画面を開いているときだけ
 * - 指定した秒数がたつか、公式 LINE からメッセージが届くと消える
 * - 秒数は 5〜60 秒の 5 秒刻み
 *
 * 出す操作は「必ず返事を返すもの」にしぼる（返事を返さない発言で出すと、何も届かずに消えて誤解される）:
 * - 「予約を変更」の流れ（Google カレンダーを読むので、いちばん待たせる）
 * - リッチメニューの「文字を出さずに動かす」「応答メッセージを返す」ボタン（トークに何も出ないので、押せたかが分からない）
 *
 * 店舗ごとの設定は無い（全店舗で出す）。失敗しても何も起きないだけで、返信の結果は変えない。
 */
import { parseRichMenuPostback } from '@/lib/line-rich-menu';
import { CHANGE_KEYWORD, isChangePostback } from '@/lib/reservation-change';

/** リッチメニューのボタン（返事が速いもの） */
export const LINE_LOADING_SECONDS_SHORT = 5;
/** 「予約を変更」の流れ（カレンダーを読む） */
export const LINE_LOADING_SECONDS_LONG = 10;
/** LINE の返事をここまで待つ（これより遅いときは、出すのをあきらめて返信に進む） */
export const LINE_LOADING_TIMEOUT_MS = 1500;

const LINE_LOADING_URL = 'https://api.line.me/v2/bot/chat/loading/start';

export interface LineLoadingEvent {
  type?: string;
  message?: { type?: string; text?: string };
  postback?: { data?: string };
}

/** この通知でローディングを出す秒数。出さないときは null */
export function lineLoadingSecondsForEvent(event: LineLoadingEvent | null | undefined): number | null {
  if (!event) return null;
  if (event.type === 'message') {
    return event.message?.text === CHANGE_KEYWORD ? LINE_LOADING_SECONDS_LONG : null;
  }
  if (event.type === 'postback') {
    const data = event.postback?.data;
    if (isChangePostback(data)) return LINE_LOADING_SECONDS_LONG;
    const rich = parseRichMenuPostback(data);
    if (!rich) return null;
    if (rich.kind === 'command' && rich.text === CHANGE_KEYWORD) return LINE_LOADING_SECONDS_LONG;
    return LINE_LOADING_SECONDS_SHORT;
  }
  return null;
}

function isValidLoadingSeconds(seconds: number): boolean {
  return Number.isInteger(seconds) && seconds >= 5 && seconds <= 60 && seconds % 5 === 0;
}

/**
 * ローディングを出す。出せたら true。**例外を投げない**（失敗しても、このあとの返信は今までどおり行う）。
 * 返信より後に LINE に届くと、返事のあとに「…」が残ってしまうので、呼ぶ側は返信の前にこれを待つ
 */
export async function startLineLoading(
  accessToken: string | null | undefined,
  lineUserId: string | null | undefined,
  seconds: number,
  opts: { fetchImpl?: typeof fetch; timeoutMs?: number } = {}
): Promise<boolean> {
  if (!accessToken || !lineUserId || !isValidLoadingSeconds(seconds)) return false;
  const fetchImpl = opts.fetchImpl ?? fetch;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), opts.timeoutMs ?? LINE_LOADING_TIMEOUT_MS);
  try {
    const res = await fetchImpl(LINE_LOADING_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${accessToken}` },
      body: JSON.stringify({ chatId: lineUserId, loadingSeconds: seconds }),
      signal: controller.signal,
    });
    return !!res?.ok;
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}
