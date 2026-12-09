-- 来店 QR（店頭の QR を読むと来店として記録し、公式 LINE のショップカードのポイント付与へ送る）
--
-- どの表も API（service_role）からだけ読み書きする（RLS を有効にし、ポリシーは作らない）。
-- このマイグレーションが未適用でも、既存の機能は今までどおり動く（来店 QR の一覧が空・保存すると理由が出るだけ）。

-- 店舗ごとの設定（来店 QR 用の LIFF ID）
CREATE TABLE IF NOT EXISTS visit_qr_settings (
  store_id TEXT PRIMARY KEY REFERENCES stores(id) ON DELETE CASCADE,
  liff_id TEXT,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE visit_qr_settings ENABLE ROW LEVEL SECURITY;

-- 店頭に置く QR
CREATE TABLE IF NOT EXISTS visit_qr_codes (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  store_id TEXT NOT NULL REFERENCES stores(id) ON DELETE CASCADE,
  name TEXT NOT NULL,                                 -- 名前（レジ横 / 受付 など。40 文字まで）
  code TEXT NOT NULL,                                 -- 合言葉（英小文字と数字 8 文字。QR の中身は LIFF の URL + ?c={code}）
  point_url TEXT,                                     -- 公式のショップカードのポイント付与の URL（NULL = 記録だけ）
  active BOOLEAN NOT NULL DEFAULT TRUE,               -- false = 停止（読んでも記録しない）
  scan_count INTEGER NOT NULL DEFAULT 0,              -- 読まれて記録できた回数
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT unique_visit_qr_code UNIQUE (code),
  CONSTRAINT visit_qr_code_format CHECK (code ~ '^[a-z0-9]{8}$')
);

CREATE INDEX IF NOT EXISTS idx_visit_qr_codes_store ON visit_qr_codes (store_id, created_at);

ALTER TABLE visit_qr_codes ENABLE ROW LEVEL SECURITY;

-- 読み取りの記録（店舗 × LINE ユーザー × 日 = 1 行。同じ日の 2 回目は一意制約で弾く）
CREATE TABLE IF NOT EXISTS visit_qr_scans (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  store_id TEXT NOT NULL REFERENCES stores(id) ON DELETE CASCADE,
  qr_id UUID NOT NULL REFERENCES visit_qr_codes(id) ON DELETE CASCADE,
  customer_id TEXT REFERENCES customers(id) ON DELETE SET NULL,
  line_user_id TEXT NOT NULL,
  scanned_on DATE NOT NULL,                           -- 読んだ日（日本時間）
  scanned_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT unique_visit_qr_scan_per_day UNIQUE (store_id, line_user_id, scanned_on)
);

CREATE INDEX IF NOT EXISTS idx_visit_qr_scans_store_date ON visit_qr_scans (store_id, scanned_on);
CREATE INDEX IF NOT EXISTS idx_visit_qr_scans_customer ON visit_qr_scans (customer_id) WHERE customer_id IS NOT NULL;

ALTER TABLE visit_qr_scans ENABLE ROW LEVEL SECURITY;

-- 「読まれた数」を 1 増やす（同時に読まれても数がずれないように DB 側で足す）
CREATE OR REPLACE FUNCTION visit_qr_increment_scan(p_id UUID)
RETURNS VOID
LANGUAGE sql
SECURITY DEFINER
SET search_path = public
AS $$
  UPDATE visit_qr_codes SET scan_count = scan_count + 1 WHERE id = p_id;
$$;

REVOKE ALL ON FUNCTION visit_qr_increment_scan(UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION visit_qr_increment_scan(UUID) TO service_role;

COMMENT ON TABLE visit_qr_settings IS '来店 QR の店舗ごとの設定（LIFF ID）。service_role のみ';
COMMENT ON TABLE visit_qr_codes IS '来店 QR（店頭に置く QR）。service_role のみ';
COMMENT ON TABLE visit_qr_scans IS '来店 QR の読み取りの記録（1 人 1 日 1 行）。service_role のみ';
