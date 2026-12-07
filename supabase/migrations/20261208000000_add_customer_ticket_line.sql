-- 回数券の LINE 連携（第 2 弾）: お客様へのお知らせ
-- - ticket_settings: 店舗ごとの設定（行なし = すべて OFF）。notify_use = 使ったあと / notify_expiry = 期限の前（expiry_days 日前から）
-- - customer_tickets.expiry_notified_for: 期限前のお知らせを送った期限（その期限については、もう知らせない。期限を延ばすと、また知らせる）
-- 先に 20261207000000_add_customer_tickets.sql を適用しておくこと
-- 未適用でも、回数券の台帳と「回数券確認」の返信は動く（お知らせは OFF のまま。設定を保存しようとすると理由を出す）
CREATE TABLE IF NOT EXISTS ticket_settings (
  store_id TEXT PRIMARY KEY REFERENCES stores(id) ON DELETE CASCADE,
  notify_use BOOLEAN NOT NULL DEFAULT false,
  notify_expiry BOOLEAN NOT NULL DEFAULT false,
  expiry_days INTEGER NOT NULL DEFAULT 14 CHECK (expiry_days IN (7, 14, 30)),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
ALTER TABLE ticket_settings ENABLE ROW LEVEL SECURITY;

ALTER TABLE customer_tickets ADD COLUMN IF NOT EXISTS expiry_notified_for DATE;
