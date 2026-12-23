-- 構築ナンバー（店舗ごとの番号。運営が店舗情報の編集で 1〜100 から選ぶ。NULL = 未設定）
-- テナント側の店舗一覧で、店舗のアイコンの代わりにこの番号を出す。
-- このマイグレーションが未適用でも、既存の機能は今までどおり動く（構築ナンバーを選んで保存したときだけ理由が出る）。

ALTER TABLE stores ADD COLUMN IF NOT EXISTS build_number INTEGER;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'stores_build_number_range') THEN
    ALTER TABLE stores ADD CONSTRAINT stores_build_number_range
      CHECK (build_number IS NULL OR (build_number >= 1 AND build_number <= 100));
  END IF;
END $$;

COMMENT ON COLUMN stores.build_number IS '構築ナンバー（1〜100。NULL = 未設定）。店舗一覧のカードに表示する';
