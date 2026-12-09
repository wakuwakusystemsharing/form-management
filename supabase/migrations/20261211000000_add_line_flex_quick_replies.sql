-- LINE メッセージのクイックリプライ（メッセージの下に出る、押すと消えるボタン）
-- 1 つのメッセージに最大 13 個。形: [{ id, label, action: 'message' | 'next' | 'url', text?, message_id?, url?, tags? }]
-- 送信用メッセージ（payloads）の最後の 1 通には、保存時にサーバーが quickReply を入れる。
-- 「次のメッセージを返す」のボタンは、分岐と同じ対応表（branches）を使う。
--
-- staging / production へは Dashboard の SQL Editor で手動適用する。
-- 未適用でも、クイックリプライを使っていないメッセージは今までどおり保存できる。

ALTER TABLE line_flex_messages
  ADD COLUMN IF NOT EXISTS quick_replies JSONB NOT NULL DEFAULT '[]'::jsonb;

COMMENT ON COLUMN line_flex_messages.quick_replies IS 'クイックリプライのボタン（最大 13 個）。最後の 1 通の下に出る';
