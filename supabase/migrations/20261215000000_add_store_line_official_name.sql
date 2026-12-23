-- 公式LINE名（店舗の公式 LINE アカウントの名前。運営が店舗情報の編集で入れる。NULL = 未設定）
-- テナント側の店舗一覧のカードに出し、検索でも探せる。
-- このマイグレーションが未適用でも、既存の機能は今までどおり動く（公式LINE名を入れて保存したときだけ理由が出る）。

ALTER TABLE stores ADD COLUMN IF NOT EXISTS line_official_name TEXT;

COMMENT ON COLUMN stores.line_official_name IS '公式LINE名（50 文字まで。NULL = 未設定）。店舗一覧のカードに表示・検索の対象';
