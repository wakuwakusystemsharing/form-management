-- 抽選の当選の「期限前のお知らせ」
-- lottery_entries.expiry_notified_at: 期限前のお知らせを送った日時（NULL = まだ送っていない。1 つの当選につき 1 回だけ送る）
-- 設定（ON / OFF・何日前から）はフォームの config.messages.expiry_notice（JSONB）に持つので、ほかの列は足さない
-- 未適用でも、抽選・引換は今までどおり動く（お知らせは送られないだけ）
-- staging / production へは Dashboard の SQL Editor で手動適用する。見回りの cron（run_lottery_notices）はここに含めない（本番だけ Dashboard から登録）
ALTER TABLE lottery_entries ADD COLUMN IF NOT EXISTS expiry_notified_at TIMESTAMPTZ;

-- 見回りが読む行（引換前・期限あり・まだ知らせていない）だけの小さなインデックス
CREATE INDEX IF NOT EXISTS idx_lottery_entries_expiry_notice
  ON lottery_entries (lottery_form_id, expires_at)
  WHERE status = 'drawn' AND expiry_notified_at IS NULL AND expires_at IS NOT NULL;
