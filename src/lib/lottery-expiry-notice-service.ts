/**
 * 抽選の当選の「期限前のお知らせ」の見回り（サーバー専用）
 *
 * ON のフォーム（config.messages.expiry_notice）の、引換前で有効期限が近い当選に、店舗の公式 LINE から push する（通数を使う）。
 * 先に lottery_entries.expiry_notified_at で確保してから送る = 見回りが重なっても二重に送らない・送れなかった当選に送り直さない。
 * 例外を投げない。local は LINE と通信しない（push を渡したとき = テストだけ送る）
 */
import { getAppEnvironment } from '@/lib/env';
import { pushLineMessages, type LinePushResult } from '@/lib/line-push';
import { recordChatSystemEventsSafe } from '@/lib/chat-service';
import { lotteryExpiryEventText } from '@/lib/chat-events';
import {
  buildLotteryExpiryNoticeMessage,
  isLotteryExpiryNoticeDue,
  lotteryExpiryNoticeUntil,
  resolveLotteryExpiryNotice,
} from '@/lib/lottery-expiry-notice';
import { claimLotteryExpiryNotice, listEntriesForExpiryNotice, listLotteryFormsWithExpiryNotice } from '@/lib/lottery-repository';
import { findPrizeById, getStoreForLottery, type LotteryStoreInfo } from '@/lib/lottery-service';

type Push = (accessToken: string, to: string, messages: Array<Record<string, unknown>>) => Promise<LinePushResult>;

export interface LotteryExpiryRunSummary {
  checked: number;
  sent: number;
  failed: number;
  /** 時間切れで残りを次の回に回した */
  deferred: boolean;
}

export async function runLotteryExpiryNotices(
  opts: { storeId?: string | null; formId?: string | null; now?: Date; deadlineMs?: number; push?: Push } = {}
): Promise<LotteryExpiryRunSummary> {
  const now = opts.now ?? new Date();
  const summary: LotteryExpiryRunSummary = { checked: 0, sent: 0, failed: 0, deferred: false };
  const push: Push | null = opts.push ?? (getAppEnvironment() === 'local' ? null : pushLineMessages);
  if (!push) return summary;
  const timeUp = () => !!opts.deadlineMs && Date.now() > opts.deadlineMs;
  try {
    const forms = await listLotteryFormsWithExpiryNotice({ storeId: opts.storeId, formId: opts.formId });
    const stores = new Map<string, LotteryStoreInfo | null>();
    for (const form of forms) {
      if (timeUp()) {
        summary.deferred = true;
        break;
      }
      try {
        const settings = resolveLotteryExpiryNotice(form.config.messages);
        const until = lotteryExpiryNoticeUntil(settings.days_before, now);
        const entries = (await listEntriesForExpiryNotice(form.id, now, until)).filter((e) => isLotteryExpiryNoticeDue(e, settings, now));
        if (entries.length === 0) continue;
        if (!stores.has(form.store_id)) stores.set(form.store_id, await getStoreForLottery(form.store_id));
        const store = stores.get(form.store_id);
        if (!store?.line_channel_access_token) continue;
        for (const entry of entries) {
          if (timeUp()) {
            summary.deferred = true;
            break;
          }
          if (!entry.line_user_id || !(await claimLotteryExpiryNotice(entry.id, now))) continue;
          summary.checked++;
          const prize = findPrizeById(form.config, entry.prize_id);
          const prizeName = prize?.name || entry.prize_name || '';
          const message = buildLotteryExpiryNoticeMessage({
            storeName: store.name,
            title: form.config.basic_info.title,
            prizeName,
            entry,
            themeColor: form.config.ui_settings.theme_color,
          });
          const result = await push(store.line_channel_access_token, entry.line_user_id, [message]);
          if (result.ok) {
            summary.sent++;
            await recordChatSystemEventsSafe(form.store_id, [{ line_user_id: entry.line_user_id, kind: 'lottery', text: lotteryExpiryEventText(prizeName), source_key: `lottery:expiry:${entry.id}`, at: now }]);
          } else {
            summary.failed++;
          }
        }
      } catch (e) {
        console.error('[lottery] 期限のお知らせエラー:', form.id, e);
      }
    }
  } catch (e) {
    console.error('[lottery] 期限のお知らせの見回りエラー:', e);
  }
  return summary;
}
