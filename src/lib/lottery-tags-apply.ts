/**
 * 抽選の結果に合わせて、顧客にタグを足す（サーバー専用）
 * - 即時抽選: 抽選のたびに、参加した人のタグ + 当たった賞品のタグ
 * - 後日抽選: 応募のとき = 参加した人のタグ / 当選の確定のとき = 賞品のタグ
 * 顧客は LINE のユーザー ID で探す。居ない・付けられないときは何もしない（例外を投げない = 抽選の結果は変えない）
 */
import { findCustomerByLineOrPhone, updateCustomer } from '@/lib/customer-utils';
import { mergeCustomerTags } from '@/lib/survey-tags';

export async function applyLotteryTags(storeId: string, lineUserId: string, tags: string[]): Promise<void> {
  if (!lineUserId || tags.length === 0) return;
  try {
    const customer = await findCustomerByLineOrPhone(storeId, lineUserId, null);
    if (!customer) return;
    const before = Array.isArray(customer.tags) ? customer.tags : [];
    const merged = mergeCustomerTags(customer.tags, tags);
    const changed = merged.length !== before.length || merged.some((t, i) => before[i] !== t);
    if (changed) await updateCustomer(customer.id, { tags: merged });
  } catch (error) {
    console.warn('[lottery] tag apply failed (ignored):', error);
  }
}
