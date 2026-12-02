/**
 * 予約に付ける小さな印（外部予約メール連携の媒体 / 店舗側手動予約フォームで登録した予約）
 */

const EXTERNAL_SOURCE_LABELS: Record<string, string> = {
  salonboard: 'ホットペッパー',
  ekiten: 'エキテン',
};

/** 外部予約メール連携（媒体）の印。外部の予約でなければ何も出さない */
export function ExternalBadge({ reservation }: { reservation: unknown }) {
  const r = (reservation ?? {}) as { is_external?: boolean; external_source?: string };
  if (!r.is_external) return null;
  return (
    <span className="whitespace-nowrap rounded-full border border-purple-200 bg-purple-50 px-1.5 py-0.5 text-[10px] font-medium text-purple-700">
      {EXTERNAL_SOURCE_LABELS[r.external_source || ''] || '外部'}予約
    </span>
  );
}

/** 店舗側手動予約フォーム（スタッフの代理登録）で作った予約の印 */
export function ManualEntryBadge({ reservation }: { reservation: unknown }) {
  const r = (reservation ?? {}) as { customer_info?: { entry_source?: string } | null; line_user_id?: string | null };
  if (r.customer_info?.entry_source !== 'staff_manual') return null;
  return (
    <span className="whitespace-nowrap rounded-full border border-[rgb(244,144,49)]/40 bg-[rgb(254,225,190)] px-1.5 py-0.5 text-[10px] font-medium text-[rgb(200,100,10)]">
      店舗登録{r.line_user_id ? '' : '（LINEなし）'}
    </span>
  );
}
