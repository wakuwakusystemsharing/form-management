-- 回数券（店舗側の台帳）
-- - ticket_plans: 回数券の種類（店舗ごと）。kind = count（回数型）/ period（期間型 = 通い放題）
-- - customer_tickets: お客様の持っている券（渡した時点の名前・回数・金額を持つ）。残り = total_count - used_count
-- - customer_ticket_logs: 履歴（渡した / 使った / 使用を取り消した / 手直し / 終了 / 終了の取り消し）
-- 支払いは扱わない（金額は記録だけ）。回数は店舗が手で減らす
-- RLS ポリシー無し = service_role だけ（API が店舗へのアクセス権を確かめる）
-- 未適用でも既存の機能は動く（一覧が空になり、保存しようとすると理由を出す）
CREATE TABLE IF NOT EXISTS ticket_plans (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  store_id TEXT NOT NULL REFERENCES stores(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('count', 'period')),
  count INTEGER CHECK (count IS NULL OR count >= 1),
  price INTEGER NOT NULL DEFAULT 0 CHECK (price >= 0),
  valid_months INTEGER CHECK (valid_months IS NULL OR valid_months >= 1),
  usable_menus TEXT NOT NULL DEFAULT '',
  active BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_ticket_plans_store ON ticket_plans(store_id, created_at);
ALTER TABLE ticket_plans ENABLE ROW LEVEL SECURITY;

CREATE TABLE IF NOT EXISTS customer_tickets (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  store_id TEXT NOT NULL REFERENCES stores(id) ON DELETE CASCADE,
  customer_id TEXT NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
  plan_id UUID REFERENCES ticket_plans(id) ON DELETE SET NULL,
  name TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('count', 'period')),
  total_count INTEGER CHECK (total_count IS NULL OR total_count >= 0),
  used_count INTEGER NOT NULL DEFAULT 0 CHECK (used_count >= 0),
  price INTEGER NOT NULL DEFAULT 0 CHECK (price >= 0),
  purchased_on DATE NOT NULL,
  expires_on DATE,
  note TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'closed')),
  closed_reason TEXT NOT NULL DEFAULT '',
  closed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (kind <> 'count' OR (total_count IS NOT NULL AND used_count <= total_count))
);
CREATE INDEX IF NOT EXISTS idx_customer_tickets_store_customer ON customer_tickets(store_id, customer_id);
CREATE INDEX IF NOT EXISTS idx_customer_tickets_store_status ON customer_tickets(store_id, status, created_at DESC);
ALTER TABLE customer_tickets ENABLE ROW LEVEL SECURITY;

CREATE TABLE IF NOT EXISTS customer_ticket_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  store_id TEXT NOT NULL REFERENCES stores(id) ON DELETE CASCADE,
  ticket_id UUID NOT NULL REFERENCES customer_tickets(id) ON DELETE CASCADE,
  customer_id TEXT NOT NULL,
  action TEXT NOT NULL CHECK (action IN ('issue', 'use', 'undo', 'adjust', 'close', 'reopen')),
  reservation_id TEXT,
  used_on DATE,
  note TEXT NOT NULL DEFAULT '',
  by_name TEXT NOT NULL DEFAULT '',
  undone_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_customer_ticket_logs_ticket ON customer_ticket_logs(ticket_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_customer_ticket_logs_store_customer ON customer_ticket_logs(store_id, customer_id, created_at DESC);
ALTER TABLE customer_ticket_logs ENABLE ROW LEVEL SECURITY;
