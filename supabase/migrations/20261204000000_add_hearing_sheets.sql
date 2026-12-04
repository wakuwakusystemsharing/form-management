-- ヒアリングシート（ミーティングで聞いた内容を入力し、あとでフォームとして取り込む）
-- - kind: 'reservation'（予約フォームの新規作成）ほか。data = 種類ごとの入力内容（JSONB）
-- - status: draft（入力中）/ ready（未反映 = 取り込み待ち）/ imported（反映済み）
-- - store_id: 店舗がまだ無いときは NULL（store_name に文字で入れておき、取り込むときに店舗を決める）
-- RLS ポリシー無し = service_role だけ（API が、運営かどうか・テナントを確かめる）
-- 未適用でも既存の機能は動く（一覧が空になり、保存しようとすると理由を出す）
CREATE TABLE IF NOT EXISTS hearing_sheets (
  id TEXT PRIMARY KEY,
  org_slug TEXT NOT NULL,
  kind TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'ready', 'imported')),
  title TEXT NOT NULL DEFAULT '',
  store_id TEXT,
  store_name TEXT NOT NULL DEFAULT '',
  meeting_date DATE,
  staff_name TEXT NOT NULL DEFAULT '',
  data JSONB NOT NULL DEFAULT '{}'::jsonb,
  pending JSONB NOT NULL DEFAULT '[]'::jsonb,
  internal_note TEXT NOT NULL DEFAULT '',
  imported_store_id TEXT,
  imported_form_id TEXT,
  imported_at TIMESTAMPTZ,
  created_by UUID,
  created_by_email TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_hearing_sheets_org_status ON hearing_sheets(org_slug, status, updated_at DESC);
ALTER TABLE hearing_sheets ENABLE ROW LEVEL SECURITY;
