/**
 * 抽選の当選の「期限前のお知らせ」（純粋ロジック。Vitest 対象）
 *
 * まだ使っていない当選の有効期限が近づいたら、お客様の LINE に 1 回だけ知らせる。
 * 設定はフォームごと（config.messages.expiry_notice。未設定 = OFF）。送ったかどうかは lottery_entries.expiry_notified_at
 */
import type { LotteryConfig, LotteryEntry } from '@/types/lottery';
import { endOfDayJst, formatDateJst, startOfDayJst } from '@/lib/lottery-engine';

export const LOTTERY_EXPIRY_DAYS_OPTIONS = [1, 3, 7] as const;
export const LOTTERY_EXPIRY_DAYS_DEFAULT = 3;

export interface LotteryExpiryNoticeSettings {
  enabled: boolean;
  days_before: number;
}

const DAY_MS = 24 * 60 * 60 * 1000;

export function resolveLotteryExpiryNotice(messages: Pick<LotteryConfig['messages'], 'expiry_notice'> | null | undefined): LotteryExpiryNoticeSettings {
  const raw = messages && messages.expiry_notice ? messages.expiry_notice : null;
  const days = raw ? Number(raw.days_before) : NaN;
  return {
    enabled: !!raw && raw.enabled === true,
    days_before: (LOTTERY_EXPIRY_DAYS_OPTIONS as readonly number[]).includes(days) ? days : LOTTERY_EXPIRY_DAYS_DEFAULT,
  };
}

/** 読み込む範囲の終わり = N 日後の日の終わり（日本時間） */
export function lotteryExpiryNoticeUntil(daysBefore: number, now: Date): Date {
  return endOfDayJst(new Date(now.getTime() + daysBefore * DAY_MS));
}

type NoticeEntry = Pick<LotteryEntry, 'status' | 'expires_at' | 'entered_at'> & { expiry_notified_at?: string | null };

/** いま知らせる当選か（引換前・期限まで N 日以内・期限切れでない・まだ知らせていない・当選した日ではない） */
export function isLotteryExpiryNoticeDue(entry: NoticeEntry, settings: LotteryExpiryNoticeSettings, now: Date): boolean {
  if (!settings.enabled || entry.status !== 'drawn' || entry.expiry_notified_at || !entry.expires_at) return false;
  const expires = new Date(entry.expires_at).getTime();
  if (Number.isNaN(expires) || expires <= now.getTime()) return false;
  if (expires > lotteryExpiryNoticeUntil(settings.days_before, now).getTime()) return false;
  const entered = new Date(entry.entered_at).getTime();
  return Number.isNaN(entered) || entered < startOfDayJst(now).getTime();
}

/** お知らせのカード（賞品の名前・期限・引換コードだけ） */
export function buildLotteryExpiryNoticeMessage(input: {
  storeName: string;
  title: string;
  prizeName: string;
  entry: Pick<LotteryEntry, 'expires_at' | 'redeem_code'>;
  themeColor?: string;
}): Record<string, unknown> {
  const expires = formatDateJst(input.entry.expires_at);
  const color = input.themeColor && /^#[0-9a-fA-F]{6}$/.test(input.themeColor) ? input.themeColor : '#1b2a4e';
  const row = (label: string, value: string) => ({
    type: 'box',
    layout: 'horizontal',
    margin: 'md',
    contents: [
      { type: 'text', text: label, size: 'sm', color: '#888888', flex: 2 },
      { type: 'text', text: value, size: 'sm', align: 'end', flex: 3, wrap: true },
    ],
  });
  const body: Array<Record<string, unknown>> = [
    { type: 'text', text: '当選した賞品の有効期限が近づいています。お早めにご利用ください。', size: 'sm', wrap: true },
    { type: 'text', text: input.prizeName || '賞品', weight: 'bold', size: 'lg', wrap: true, margin: 'lg' },
    row('有効期限', `${expires} まで`),
  ];
  if (input.entry.redeem_code) body.push(row('引換コード', input.entry.redeem_code));
  if (input.storeName) body.push({ type: 'text', text: input.storeName, size: 'xs', color: '#888888', margin: 'lg', wrap: true });
  return {
    type: 'flex',
    altText: `【${input.title || '抽選'}】${input.prizeName || '賞品'} の有効期限は ${expires} までです`.slice(0, 400),
    contents: {
      type: 'bubble',
      header: {
        type: 'box',
        layout: 'vertical',
        backgroundColor: color,
        paddingAll: '14px',
        contents: [
          { type: 'text', text: '有効期限のお知らせ', color: '#ffffff', weight: 'bold', size: 'md' },
          { type: 'text', text: input.title || '抽選', color: '#ffffff', size: 'xs', margin: 'xs', wrap: true },
        ],
      },
      body: { type: 'box', layout: 'vertical', paddingAll: '16px', contents: body },
    },
  };
}
