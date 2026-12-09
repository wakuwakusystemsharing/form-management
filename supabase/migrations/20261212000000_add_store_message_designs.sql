-- リマインダー 3 種類（予約リマインダー / 当日 / 直前）とフォローメッセージの文面の設定
--   { "reminder": {...}, "same_day": {...}, "before_time": {...}, "follow": {...} }
--   各種類 = { mode: 'inherit' | 'simple' | 'flex', simple?: 見出し・色・本文, flex?: デザイン, payload?: 送信用メッセージ }
-- NULL = 今までどおり（当日・直前は予約リマインダーと同じ文面）
ALTER TABLE stores
  ADD COLUMN IF NOT EXISTS message_designs JSONB;

COMMENT ON COLUMN stores.message_designs IS 'リマインダー 3 種類・フォローメッセージの文面の設定（当日・直前の個別の文面 / 自由に作るデザイン）。NULL = 今までどおり';
