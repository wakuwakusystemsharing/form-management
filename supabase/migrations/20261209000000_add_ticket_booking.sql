-- 予約フォームで回数券を使う（回数券の第 3 弾）
-- - ticket_plans.menu_names: 予約フォームでこの回数券を使えるメニューの名前（空 = どのメニューにも使える）
-- - ticket_plans.count_sales: 回数券で予約したメニューの料金を売上に入れるか（既定 true = 今までどおり）
-- 先に 20261207000000_add_customer_tickets.sql を適用しておくこと
-- 未適用でも、既定の値（どのメニューにも使える・売上に入れる）のままなら今までどおり動く
-- （使えるメニューを選ぶ・売上に入れない を保存しようとすると、理由を出す）
ALTER TABLE ticket_plans ADD COLUMN IF NOT EXISTS menu_names JSONB NOT NULL DEFAULT '[]'::jsonb;
ALTER TABLE ticket_plans ADD COLUMN IF NOT EXISTS count_sales BOOLEAN NOT NULL DEFAULT true;
