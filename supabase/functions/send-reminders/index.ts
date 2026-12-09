// @ts-nocheck
/**
 * 予約リマインダー送信（Edge Function）
 *
 * pg_cron（毎時 0 分）から起動される。監査対応: docs/リマインダー・フォローメッセージ_送信動作監査レポート_完全版.md（修正パッケージ A）
 *
 * 動作:
 *   1. reminder_enabled = true でトークンが空でない店舗を取得
 *   2. 店舗ごとに「現在時刻(JST) >= reminder_time」なら対象。対象日 = 今日(JST) + reminder_days_before
 *      （完全一致ではなく「以降」にしているので、cron が 1 回止まっても同じ日のうちなら次の回で回収できる。
 *        日付が変わると対象日も変わるため、前日分を翌日に送ることはない）
 *      当日リマインダー（reminder_same_day_enabled）: 「現在時刻(JST) >= reminder_same_day_time」なら対象日 = 今日。
 *      予約時刻を過ぎた予約には送らない。前日などのリマインダーとは独立に ON/OFF（同じ予約に両方送られることもある）
 *   3. 対象日の予約（キャンセル以外・line_user_id あり）を取得
 *   4. reminder_logs に (reservation_id, target_date, kind) で行を確保（sending）してから送信 → sent / failed
 *      直前リマインダー（reminder_before_time_enabled）: 予約日時 − N 分 <= 今 < 予約日時 の予約（今日・明日の予約を見る）。
 *      予定時刻を過ぎてから入った予約（created_at > 予定）・時刻の無い予約には送らない。cron は 10 分おき想定
 *      kind = 'before'（何日前）/ 'same_day'（当日）/ 'before_time'（直前）
 *      - 既に sent / skipped の予約は送らない（二重送信防止）
 *      - failed は 3 回まで再試行。sending のまま 10 分以上経った行（前回の異常終了）は再確保できる
 *      - X-Line-Retry-Key に reminder_logs.id（UUID）を付け、LINE 側でも重複を防ぐ
 *   5. 1 件ごとに try/catch + 10 秒タイムアウト。1 件の通信失敗で残りを止めない
 *
 * ※ 文面テンプレートは src/lib/reminder-template.ts と同じロジック。変更時は両方を合わせること
 * ※ 判定ロジックは src/lib/follow-message-scheduler.ts（isReminderTimeReached / reminderTargetDate）と同じ
 */
import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;

const supabase = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY);

const MAX_ATTEMPTS = 3;
const PAGE_SIZE = 1000;
const STALE_SENDING_MS = 10 * 60 * 1000;
const LINE_TIMEOUT_MS = 10 * 1000;

// ===== 日付ユーティリティ（JST） =====
function jstNow(): Date {
  return new Date(Date.now() + 9 * 60 * 60 * 1000);
}
function getTodayJst(): string {
  const d = jstNow();
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}-${String(d.getUTCDate()).padStart(2, "0")}`;
}
function getCurrentHHMMJst(): string {
  const d = jstNow();
  return `${String(d.getUTCHours()).padStart(2, "0")}:${String(d.getUTCMinutes()).padStart(2, "0")}`;
}
function addDays(dateStr: string, days: number): string {
  const [y, m, d] = dateStr.split("-").map((s) => parseInt(s, 10));
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
}
function formatDateOnlyJapanese(dateStr: string): string {
  const weekdays = ["日", "月", "火", "水", "木", "金", "土"];
  const d = new Date(dateStr);
  const [year, month, day] = dateStr.split("-");
  return `${year}年${month}月${day}日（${weekdays[d.getDay()]}）`;
}

// ===== 設定の正規化・判定（src/lib/follow-message-scheduler.ts と同じ） =====
function normalizeReminderTime(v: unknown): string {
  return typeof v === "string" && /^([01]\d|2[0-3]):00$/.test(v) ? v : "19:00";
}
function normalizeDaysBefore(value: unknown): number {
  const n = typeof value === "number" && isFinite(value) ? Math.floor(value) : 1;
  return n >= 1 && n <= 30 ? n : 1;
}
function isReminderTimeReached(reminderTime: unknown, currentHHMM: string): boolean {
  return currentHHMM >= normalizeReminderTime(reminderTime);
}
function normalizeSameDayTime(v: unknown): string {
  return typeof v === "string" && /^([01]\d|2[0-3]):00$/.test(v) ? v : "09:00";
}
/** 当日リマインダーの対象か: 予約時刻が現在時刻より後（時刻の無い予約は対象） */
function isSameDayReminderTarget(reservationTime: unknown, currentHHMM: string): boolean {
  const t = String(reservationTime || "").slice(0, 5);
  if (!/^\d{2}:\d{2}$/.test(t)) return true;
  return t > currentHHMM;
}
type ReminderKind = "before" | "same_day" | "before_time";
// targetDates: 予約日としてマッチさせる日付（before / same_day は 1 つ、before_time は今日と明日）
type ReminderJob = { kind: ReminderKind; targetDates: string[]; daysBefore: number; beforeMinutes?: number };

// ===== 直前リマインダー（src/lib/follow-message-scheduler.ts と同じ判定） =====
const BEFORE_TIME_OPTIONS = [30, 60, 90, 120, 180, 240, 360, 720];
function normalizeBeforeTimeMinutes(v: unknown): number {
  return typeof v === "number" && BEFORE_TIME_OPTIONS.includes(v) ? v : 60;
}
function formatMinutesJa(minutes: number): string {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  if (h === 0) return `${m}分`;
  return m === 0 ? `${h}時間` : `${h}時間${m}分`;
}
/** 予約日時（JST）の UTC ms。時刻が無ければ null */
function reservationAtUtcMs(reservationDate: string, reservationTime: unknown): number | null {
  const t = String(reservationTime || "").slice(0, 5);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(reservationDate) || !/^\d{2}:\d{2}$/.test(t)) return null;
  const [y, m, d] = reservationDate.split("-").map((s) => parseInt(s, 10));
  const [hh, mm] = t.split(":").map((s) => parseInt(s, 10));
  return Date.UTC(y, m - 1, d, hh, mm, 0) - 9 * 60 * 60 * 1000;
}
/** 直前リマインダーを今送るべきか: 予定 <= 今 < 予約時刻 かつ 予約作成が予定より前 */
function isBeforeTimeReminderDue(reservationDate: string, reservationTime: unknown, minutes: number, createdAt: unknown, nowMs: number): boolean {
  const at = reservationAtUtcMs(reservationDate, reservationTime);
  if (at === null) return false;
  const scheduled = at - minutes * 60 * 1000;
  if (!(nowMs >= scheduled && nowMs < at)) return false;
  if (typeof createdAt === "string" && createdAt) {
    const created = new Date(createdAt).getTime();
    if (!isNaN(created) && created > scheduled) return false;
  }
  return true;
}

// ===== リマインダー文面テンプレート =====
// ※ src/lib/reminder-template.ts（管理画面プレビュー）と同じロジック。変更時は両方を合わせること
const REMINDER_DEFAULT_HEADER_COLOR = "#877059";
const REMINDER_DEFAULT_TEXT_COLOR = "#333333";
const REMINDER_DEFAULT_FOOTER = "心よりお待ちしております";

// daysBefore: 1 = 前日、2〜 = N 日前、0 = 当日（当日リマインダー）。beforeMinutes > 0 なら直前リマインダー
function defaultHeaderTitle(daysBefore: number, beforeMinutes?: number): string {
  if (beforeMinutes && beforeMinutes > 0) return `【ご予約${formatMinutesJa(beforeMinutes)}前のお知らせ】`;
  if (daysBefore === 0) return "【予約当日メッセージ】";
  return daysBefore === 1 ? "【予約前日メッセージ】" : `【予約${daysBefore}日前メッセージ】`;
}
function defaultBodyLabel(daysBefore: number, beforeMinutes?: number): string {
  if (beforeMinutes && beforeMinutes > 0) return `${formatMinutesJa(beforeMinutes)}後にご予約のお時間です`;
  if (daysBefore === 0) return "本日の予約をお知らせします";
  return daysBefore === 1 ? "明日の予約をお知らせします" : `${daysBefore}日後の予約をお知らせします`;
}
function isValidHex(v: unknown): boolean {
  return typeof v === "string" && /^#[0-9a-fA-F]{6}$/.test(v);
}
function applyReminderPlaceholders(text: string, ctx) {
  return String(text || "")
    .replace(/\{LINE名\}/g, ctx.lineDisplayName || ctx.customerName)
    .replace(/\{お名前\}/g, ctx.customerName)
    .replace(/\{予約日時\}/g, ctx.dateText)
    .replace(/\{予約日\}/g, ctx.dateOnly)
    .replace(/\{予約時間\}/g, ctx.timeOnly)
    .replace(/\{メニュー名\}/g, ctx.menuText)
    .replace(/\{担当スタッフ\}/g, ctx.staffName || "")
    .replace(/\{店舗名\}/g, ctx.storeName);
}
function resolveReminderContent(template, ctx) {
  const t = template && typeof template === "object" ? template : {};
  const headerTitle = (t.header_title || "").trim() ? applyReminderPlaceholders(t.header_title, ctx) : defaultHeaderTitle(ctx.daysBefore, ctx.beforeMinutes);
  const headerColor = isValidHex(t.header_color) ? t.header_color : REMINDER_DEFAULT_HEADER_COLOR;
  const textColor = isValidHex(t.text_color) ? t.text_color : REMINDER_DEFAULT_TEXT_COLOR;
  const customBody = (t.body_text || "").trim() ? applyReminderPlaceholders(t.body_text, ctx).trim() : "";
  const bodyText = customBody || defaultBodyLabel(ctx.daysBefore, ctx.beforeMinutes);
  const showDetails = t.show_details !== false;
  const showFooter = t.show_footer !== false;
  const footerText = (t.footer_text || "").trim() ? applyReminderPlaceholders(t.footer_text, ctx).trim() : REMINDER_DEFAULT_FOOTER;
  return { headerTitle, headerColor, textColor, bodyText, isCustomBody: !!customBody, showDetails, showFooter, footerText };
}

function buildFlexMessage(template, ctx) {
  const c = resolveReminderContent(template, ctx);
  const detailText = (label: string, value: string, margin: string) => [
    { type: "text", text: label, color: "#666666", size: "sm", weight: "bold", margin },
    { type: "text", text: value || " ", wrap: true, size: "sm", color: c.textColor, margin: "xs" },
  ];
  const bodyContents: unknown[] = [
    {
      type: "text",
      text: c.bodyText || " ",
      wrap: true,
      // カスタム本文は左寄せ・通常サイズ、デフォルト本文は従来どおり中央・太字
      ...(c.isCustomBody
        ? { size: "sm", color: c.textColor, margin: "md" }
        : { weight: "bold", size: "lg", color: c.textColor, align: "center", margin: "md" }),
    },
  ];
  if (c.showDetails) {
    bodyContents.push({ type: "separator", margin: "lg", color: "#CCCCCC" });
    bodyContents.push({
      type: "box",
      layout: "vertical",
      contents: [
        ...detailText("📅 日時", ctx.dateText, "md"),
        ...detailText("📝 メニュー", ctx.menuText, "lg"),
        ...(ctx.staffName ? detailText("👤 担当", ctx.staffName, "lg") : []),
        ...detailText("👤 お名前", `${ctx.customerName}様`, "lg"),
      ],
      margin: "lg",
    });
  }
  if (c.showFooter) {
    bodyContents.push({ type: "separator", margin: "xxl", color: "#CCCCCC" });
    bodyContents.push({ type: "text", text: c.footerText || " ", wrap: true, margin: "xl", size: "sm", align: "center", color: "#474646" });
  }
  return {
    type: "flex",
    altText: `${c.headerTitle}${c.isCustomBody ? "" : defaultBodyLabel(ctx.daysBefore, ctx.beforeMinutes)}`.slice(0, 400),
    contents: {
      type: "bubble",
      size: "mega",
      header: {
        type: "box",
        layout: "vertical",
        contents: [
          { type: "text", text: ctx.storeName || " ", color: "#ffffff66", size: "sm" },
          { type: "text", text: c.headerTitle || " ", color: "#ffffff", size: "xl", weight: "bold", wrap: true },
        ],
        paddingAll: "20px",
        backgroundColor: c.headerColor,
      },
      body: { type: "box", layout: "vertical", contents: bodyContents },
    },
  };
}

// ===== message-designs:start =====
// リマインダー 3 種類・フォローの文面の決め方と、「自由に作る」デザインへの差し込み。
// ※ src/lib/message-designs.ts（resolveMessageDesign / fillDesignPayload）と同じ実装。直すときは両方
//   （send-reminders と send-follow-messages の、この印の間は同じ内容にする。Vitest が確かめる）
const MD_PLACEHOLDER_RE = /\{(?:LINE名|お名前|予約日時|予約日|予約時間|メニュー名|担当スタッフ|店舗名)\}/;
const MD_ALT_FALLBACK = "メッセージが届いています";
function mdIsObject(v) {
  return !!v && typeof v === "object" && !Array.isArray(v);
}
function mdApply(text, ctx) {
  return String(text || "")
    .replace(/\{LINE名\}/g, ctx.lineDisplayName || ctx.customerName)
    .replace(/\{お名前\}/g, ctx.customerName)
    .replace(/\{予約日時\}/g, ctx.dateText)
    .replace(/\{予約日\}/g, ctx.dateOnly)
    .replace(/\{予約時間\}/g, ctx.timeOnly)
    .replace(/\{メニュー名\}/g, ctx.menuText)
    .replace(/\{担当スタッフ\}/g, ctx.staffName || "")
    .replace(/\{店舗名\}/g, ctx.storeName);
}
function mdModeOf(designs, kind) {
  const inheritable = kind === "same_day" || kind === "before_time";
  const mode = mdIsObject(designs) && mdIsObject(designs[kind]) ? designs[kind].mode : undefined;
  if (mode === "flex" || mode === "simple") return mode;
  return inheritable ? "inherit" : "simple";
}
// kind: reminder / same_day / before_time / follow → { type: "flex", payload } | { type: "simple", template }
function resolveMessageDesign(store, kind) {
  const designs = mdIsObject(store.message_designs) ? store.message_designs : {};
  const d = designs[kind];
  const mode = mdModeOf(designs, kind);
  if (mode === "inherit") return resolveMessageDesign(store, "reminder");
  if (mode === "flex" && mdIsObject(d) && mdIsObject(d.payload) && d.payload.type === "flex") return { type: "flex", payload: d.payload };
  if (kind === "follow") return { type: "simple", template: store.follow_template ?? null };
  if (kind === "reminder") return { type: "simple", template: store.reminder_template ?? null };
  return { type: "simple", template: mdIsObject(d) && mdIsObject(d.simple) ? d.simple : (store.reminder_template ?? null) };
}
function mdHas(v) {
  return typeof v === "string" && MD_PLACEHOLDER_RE.test(v);
}
function mdTextHas(node) {
  if (mdHas(node.text)) return true;
  return Array.isArray(node.contents) && node.contents.some((s) => mdIsObject(s) && mdHas(s.text));
}
function mdIsLabelPart(node) {
  if (!mdIsObject(node)) return false;
  if (node.type === "separator" || node.type === "filler" || node.type === "spacer") return true;
  return node.type === "text" && !mdTextHas(node);
}
function mdFillAction(action, ctx) {
  if (!mdIsObject(action)) return action;
  const out = { ...action };
  for (const key of ["label", "text", "displayText"]) {
    if (typeof out[key] === "string") out[key] = mdApply(out[key], ctx) || " ";
  }
  return out;
}
// null = 出さない
function mdFillNode(node, ctx, root) {
  if (!mdIsObject(node)) return node;
  const out = { ...node };
  if ("action" in out) out.action = mdFillAction(out.action, ctx);
  if (out.type === "text") {
    const had = mdTextHas(node);
    const text = typeof node.text === "string" ? mdApply(node.text, ctx) : node.text;
    if (Array.isArray(node.contents)) {
      const spans = node.contents
        .map((s) => (mdIsObject(s) && typeof s.text === "string" ? { ...s, text: mdApply(s.text, ctx) } : s))
        .filter((s) => !mdIsObject(s) || typeof s.text !== "string" || s.text !== "");
      if (had && spans.every((s) => mdIsObject(s) && typeof s.text === "string" && s.text.trim() === "")) return null;
      out.contents = spans;
      out.text = typeof text === "string" && text.trim() !== "" ? text : " ";
      return out;
    }
    if (had && typeof text === "string" && text.trim() === "") return null;
    out.text = text;
    return out;
  }
  if (out.type === "box" && Array.isArray(node.contents)) {
    let dropped = false;
    const kept = [];
    for (const child of node.contents) {
      const filled = mdFillNode(child, ctx, false);
      if (filled === null) dropped = true;
      else kept.push({ orig: child, filled });
    }
    // 差し込んだ結果が空で文字が消え、見出しの文字だけ（1 つまで）が残る箱は、箱ごと出さない（例: 「担当」の行）
    if (!root && dropped && kept.every((k) => mdIsLabelPart(k.orig)) && kept.filter((k) => mdIsObject(k.orig) && k.orig.type === "text").length <= 1) return null;
    out.contents = kept.map((k) => k.filled);
    return out;
  }
  return out;
}
function mdFillBubble(bubble, ctx) {
  if (!mdIsObject(bubble)) return bubble;
  const out = { ...bubble };
  for (const key of ["header", "hero", "body", "footer"]) {
    if (mdIsObject(out[key])) out[key] = mdFillNode(out[key], ctx, true);
  }
  if ("action" in out) out.action = mdFillAction(out.action, ctx);
  return out;
}
function fillDesignPayload(payload, ctx) {
  const out = { ...payload };
  const alt = typeof payload.altText === "string" ? mdApply(payload.altText, ctx).trim() : "";
  out.altText = (alt || MD_ALT_FALLBACK).slice(0, 400);
  const c = payload.contents;
  if (mdIsObject(c)) {
    out.contents = c.type === "carousel" && Array.isArray(c.contents) ? { ...c, contents: c.contents.map((b) => mdFillBubble(b, ctx)) } : mdFillBubble(c, ctx);
  }
  return out;
}
// ===== message-designs:end =====

// ===== LINE push（タイムアウト付き。例外は投げず結果で返す） =====

// ===== 店舗が作った Flex Message の差し込み（line_flex_messages。LINE メッセージタブ） =====
// payloads / payload は保存時にサーバーで組み立て済みの LINE メッセージ。店舗ごとに最大 4 通（本体と合わせて 5 通）
async function loadFlexAttachments(storeIds: string[], column: "attach_reminder" | "attach_follow"): Promise<Map<string, { ids: string[]; messages: Record<string, unknown>[] }>> {
  const map = new Map<string, { ids: string[]; messages: Record<string, unknown>[] }>();
  if (storeIds.length === 0) return map;
  try {
    const { data, error } = await supabase
      .from("line_flex_messages")
      .select("id,store_id,payload,payloads")
      .eq("enabled", true)
      .eq(column, true)
      .in("store_id", storeIds)
      .order("updated_at", { ascending: false });
    if (error) {
      console.warn("Flex 差し込みの取得に失敗:", error.message);
      return map;
    }
    for (const row of (data || []) as Array<{ id: string; store_id: string; payload: Record<string, unknown> | null; payloads: Record<string, unknown>[] | null }>) {
      // payloads = 追加メッセージ（テキスト / 画像 / 動画 / Flex）を含む送信用の並び。無い旧データは Flex 本体 1 通
      const msgs = Array.isArray(row.payloads) && row.payloads.length > 0 ? row.payloads : row.payload ? [row.payload] : [];
      if (msgs.length === 0) continue;
      const entry = map.get(row.store_id) ?? { ids: [], messages: [] };
      if (entry.messages.length < 4) {
        entry.ids.push(row.id);
        entry.messages.push(...msgs.slice(0, 4 - entry.messages.length));
      }
      map.set(row.store_id, entry);
    }
  } catch (e) {
    console.warn("Flex 差し込みの取得エラー:", e);
  }
  return map;
}
/**
 * 1 対 1 トーク: 自動で送ったことを、会話に 1 行で残す（設計: docs/店舗管理者ページ_追加4機能_実装設計.md の 8 章）。
 * - 記録するかどうかは DB 関数 chat_record_system_events が決める（トーク機能が ON の店舗・すでに会話のあるお客様だけ）
 * - **送信が終わったあとに呼び、失敗しても送信の結果は変えない**（ログに残すだけ）
 * - 同じ送信は 1 回だけ記録される（source_key = 元の送信の ID）
 * - 文は Next.js 側の src/lib/chat-events.ts と同じ形にする（直すときは両方）
 * - 関数が無い（マイグレーション未適用）環境では、何もせずに戻る
 */
async function recordChatEvents(storeId: string, events: Array<{ line_user_id: string; kind: string; text: string; source_key: string; at: string }>) {
  if (!storeId || events.length === 0) return;
  try {
    const { error } = await supabase.rpc("chat_record_system_events", { p_store_id: storeId, p_events: events });
    if (error && !/chat_record_system_events|does not exist|schema cache|PGRST202/i.test(`${error.code ?? ""} ${error.message ?? ""}`)) {
      console.warn(`トークへの記録エラー: store=${storeId} ${error.message}`);
    }
  } catch (e) {
    console.warn(`トークへの記録エラー: store=${storeId}`, e);
  }
}

async function countFlexAttachmentSends(ids: string[]) {
  if (ids.length === 0) return;
  try {
    await supabase.rpc("line_flex_increment_reply", { p_ids: ids });
  } catch (_) { /* 統計なので失敗しても送信は成功扱い */ }
}

async function sendLinePush(accessToken: string, to: string, flexMessage: Record<string, unknown>, retryKey: string | null, extraMessages: Record<string, unknown>[] = []) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), LINE_TIMEOUT_MS);
  try {
    const headers: Record<string, string> = {
      "Content-Type": "application/json; charset=UTF-8",
      Authorization: `Bearer ${accessToken}`,
    };
    if (retryKey) headers["X-Line-Retry-Key"] = retryKey;
    const res = await fetch("https://api.line.me/v2/bot/message/push", {
      method: "POST",
      headers,
      body: JSON.stringify({ to, messages: [flexMessage, ...extraMessages].slice(0, 5) }),
      signal: controller.signal,
    });
    const body = await res.text();
    return { ok: res.ok, status: res.status, body };
  } catch (e) {
    return { ok: false, status: 0, body: e instanceof Error ? `${e.name}: ${e.message}` : String(e) };
  } finally {
    clearTimeout(timer);
  }
}

function json(payload: unknown, status = 200) {
  return new Response(JSON.stringify(payload), { status, headers: { "Content-Type": "application/json" } });
}

/** ページングして全件取得（PostgREST の既定上限 1000 行を超えても取り逃さない） */
async function fetchAll(buildQuery: (from: number, to: number) => any): Promise<any[]> {
  const out: any[] = [];
  for (let from = 0; ; from += PAGE_SIZE) {
    const { data, error } = await buildQuery(from, from + PAGE_SIZE - 1);
    if (error) throw new Error(error.message);
    out.push(...(data || []));
    if (!data || data.length < PAGE_SIZE) break;
  }
  return out;
}

/**
 * reminder_logs の行を確保する（キー = reservation_id × target_date × kind）。確保できたら行 id（= リトライキー）を返し、送らない場合は null。
 * - 行が無い: sending で INSERT（一意制約の競合 = 他の実行が確保済み → null）
 * - failed かつ attempt < MAX: 条件付き UPDATE で sending に（競合時は null）
 * - sending が STALE 以上前: 前回の異常終了とみなし再確保
 * - sent / skipped / 試行上限: null
 */
async function claimReminderLog(row, nowIso: string): Promise<{ id: string; attempt: number } | null> {
  const { data: existing, error } = await supabase
    .from("reminder_logs")
    .select("id,status,attempt_count,claimed_at")
    .eq("reservation_id", row.reservation_id)
    .eq("target_date", row.target_date)
    .eq("kind", row.kind)
    .maybeSingle();
  if (error) { console.error(`記録取得エラー: ${error.message}`); return null; }

  if (!existing) {
    const { data: inserted, error: insErr } = await supabase
      .from("reminder_logs")
      .insert({
        store_id: row.store_id,
        reservation_id: row.reservation_id,
        target_date: row.target_date,
        kind: row.kind,
        line_user_id: row.line_user_id,
        status: "sending",
        attempt_count: 1,
        claimed_at: nowIso,
      })
      .select("id")
      .maybeSingle();
    if (insErr) {
      // 23505 = 一意制約違反（同時実行が先に確保）
      if (insErr.code !== "23505") console.error(`記録作成エラー: ${insErr.message}`);
      return null;
    }
    return inserted ? { id: inserted.id, attempt: 1 } : null;
  }

  if (existing.status === "sent" || existing.status === "skipped") return null;
  const attempts = existing.attempt_count || 0;
  if (existing.status === "failed" && attempts >= MAX_ATTEMPTS) return null;
  if (existing.status === "sending") {
    const claimedAt = existing.claimed_at ? new Date(existing.claimed_at).getTime() : 0;
    if (Date.now() - claimedAt < STALE_SENDING_MS) return null; // 他の実行が処理中
  }
  const { data: claimed, error: updErr } = await supabase
    .from("reminder_logs")
    .update({ status: "sending", attempt_count: attempts + 1, claimed_at: nowIso })
    .eq("id", existing.id)
    .eq("status", existing.status)
    .eq("attempt_count", attempts)
    .select("id");
  if (updErr || !claimed || claimed.length === 0) return null;
  return { id: existing.id, attempt: attempts + 1 };
}

Deno.serve(async () => {
  const startedAt = Date.now();
  const nowIso = new Date().toISOString();
  const todayJst = getTodayJst();
  const currentHHMM = getCurrentHHMMJst();
  console.log(`リマインダー処理開始: today(JST)=${todayJst} now(JST)=${currentHHMM}`);

  // 1. リマインダー（何日前 or 当日）有効 & トークンあり の店舗
  let stores;
  try {
    const STORE_COLUMNS = "id,name,line_channel_access_token,reminder_enabled,reminder_time,reminder_days_before,reminder_template,reminder_same_day_enabled,reminder_same_day_time,reminder_before_time_enabled,reminder_before_time_minutes";
    const loadStores = (columns: string) => fetchAll((from, to) =>
      supabase
        .from("stores")
        .select(columns)
        .or("reminder_enabled.eq.true,reminder_same_day_enabled.eq.true,reminder_before_time_enabled.eq.true")
        .not("line_channel_access_token", "is", null)
        .neq("line_channel_access_token", "")
        .order("id")
        .range(from, to)
    );
    try {
      // message_designs = 当日・直前の個別の文面と「自由に作る」デザイン
      stores = await loadStores(`${STORE_COLUMNS},message_designs`);
    } catch (e) {
      // 列がまだ無い環境（マイグレーション未適用）では、今までどおりの文面で送る
      console.warn("message_designs を読めないため、今までの文面で送ります:", e instanceof Error ? e.message : e);
      stores = await loadStores(STORE_COLUMNS);
    }
  } catch (e) {
    console.error("店舗取得エラー:", e);
    return json({ error: "店舗取得に失敗しました" }, 500);
  }

  // 2. 送信時刻に達している店舗だけ対象。店舗ごとに「何日前」「当日」「直前」のジョブ（対象日）を決める
  const nowMs = Date.now();
  const storeMap = new Map<string, { token: string; name: string; store: Record<string, unknown>; jobs: ReminderJob[] }>();
  for (const s of stores) {
    const jobs: ReminderJob[] = [];
    if (s.reminder_enabled !== false && isReminderTimeReached(s.reminder_time, currentHHMM)) {
      const daysBefore = normalizeDaysBefore(s.reminder_days_before);
      jobs.push({ kind: "before", targetDates: [addDays(todayJst, daysBefore)], daysBefore });
    }
    if (s.reminder_same_day_enabled === true && currentHHMM >= normalizeSameDayTime(s.reminder_same_day_time)) {
      jobs.push({ kind: "same_day", targetDates: [todayJst], daysBefore: 0 });
    }
    if (s.reminder_before_time_enabled === true) {
      // 日付をまたぐ直前（例: 00:15 の予約の 1 時間前）も拾えるよう今日と明日の予約を見る
      jobs.push({ kind: "before_time", targetDates: [todayJst, addDays(todayJst, 1)], daysBefore: 0, beforeMinutes: normalizeBeforeTimeMinutes(s.reminder_before_time_minutes) });
    }
    if (jobs.length === 0) continue;
    storeMap.set(s.id, { token: s.line_channel_access_token, name: s.name || "店舗", store: s, jobs });
  }
  if (storeMap.size === 0) {
    console.log("送信時刻に達している店舗がありません");
    return json({ sent: 0, already: 0, skipped: 0, failed: 0 });
  }
  const storeIds = [...storeMap.keys()];
  const flexAttachMap = await loadFlexAttachments(storeIds, "attach_reminder");
  const targetDates = [...new Set([...storeMap.values()].flatMap((s) => s.jobs.flatMap((j) => j.targetDates)))];
  console.log(`対象店舗数: ${storeIds.length}件 / 対象日: ${targetDates.join(", ")}`);

  // 3. 対象日の予約
  let reservations;
  try {
    reservations = await fetchAll((from, to) =>
      supabase
        .from("reservations")
        .select("id,store_id,reservation_date,reservation_time,menu_name,submenu_name,line_user_id,status,customer_name,staff_name,created_at")
        .in("reservation_date", targetDates)
        .in("store_id", storeIds)
        .neq("status", "cancelled")
        .not("line_user_id", "is", null)
        .order("id")
        .range(from, to)
    );
  } catch (e) {
    console.error("予約取得エラー:", e);
    return json({ error: "予約取得に失敗しました" }, 500);
  }
  // 店舗ごとのジョブ（何日前 / 当日 / 直前）の対象日と一致するものだけに展開する（店舗ごとに「何日前」が違うため）。
  // 当日リマインダーは予約時刻を過ぎた予約を除く。直前は「予定 <= 今 < 予約時刻」のものだけ
  const tasks: Array<{ reservation: any; job: ReminderJob }> = [];
  for (const r of reservations) {
    if (!r.line_user_id) continue;
    const storeInfo = storeMap.get(r.store_id);
    if (!storeInfo) continue;
    for (const job of storeInfo.jobs) {
      if (!job.targetDates.includes(r.reservation_date)) continue;
      if (job.kind === "same_day" && !isSameDayReminderTarget(r.reservation_time, currentHHMM)) continue;
      if (job.kind === "before_time" && !isBeforeTimeReminderDue(r.reservation_date, r.reservation_time, job.beforeMinutes || 60, r.created_at, nowMs)) continue;
      tasks.push({ reservation: r, job });
    }
  }
  if (tasks.length === 0) {
    console.log("対象の予約がありません");
    return json({ sent: 0, already: 0, skipped: 0, failed: 0 });
  }
  reservations = reservations.filter((r) => tasks.some((t) => t.reservation.id === r.id));
  console.log(`対象予約数: ${tasks.length}件（うち当日: ${tasks.filter((t) => t.job.kind === "same_day").length}件 / 直前: ${tasks.filter((t) => t.job.kind === "before_time").length}件）`);

  // 4. {LINE名} 差し込み用の表示名
  const lineNameMap = new Map<string, string>();
  try {
    const lineUserIds = [...new Set(reservations.map((r) => r.line_user_id))];
    for (let i = 0; i < lineUserIds.length; i += 500) {
      const { data: customers } = await supabase
        .from("customers")
        .select("store_id,line_user_id,line_display_name")
        .in("store_id", storeIds)
        .in("line_user_id", lineUserIds.slice(i, i + 500));
      (customers || []).forEach((c) => {
        if (c.line_user_id && c.line_display_name) lineNameMap.set(`${c.store_id}:${c.line_user_id}`, c.line_display_name);
      });
    }
  } catch (e) {
    console.error("顧客取得エラー（LINE名はお名前で代替）:", e);
  }

  // 5. 送信済み・見送り済みをまとめて除外（毎時の起動で同じ予約を何度も確保しに行かない）
  const doneKeys = new Set<string>();
  try {
    const ids = reservations.map((r) => r.id);
    for (let i = 0; i < ids.length; i += 500) {
      const { data: logs } = await supabase
        .from("reminder_logs")
        .select("reservation_id,target_date,kind,status,attempt_count")
        .in("reservation_id", ids.slice(i, i + 500))
        .in("target_date", targetDates);
      (logs || []).forEach((l) => {
        if (l.status === "sent" || l.status === "skipped" || (l.status === "failed" && (l.attempt_count || 0) >= MAX_ATTEMPTS)) {
          doneKeys.add(`${l.reservation_id}:${l.target_date}:${l.kind || "before"}`);
        }
      });
    }
  } catch (e) {
    console.error("送信記録の取得エラー（個別確保で続行）:", e);
  }

  // 6. 送信
  let sent = 0, skipped = 0, failed = 0, already = 0;
  for (const { reservation, job } of tasks) {
    try {
      const storeInfo = storeMap.get(reservation.store_id);
      if (!storeInfo) continue;
      if (doneKeys.has(`${reservation.id}:${reservation.reservation_date}:${job.kind}`)) { already++; continue; }

      const claim = await claimReminderLog(
        { store_id: reservation.store_id, reservation_id: reservation.id, target_date: reservation.reservation_date, kind: job.kind, line_user_id: reservation.line_user_id },
        nowIso
      );
      if (!claim) { skipped++; continue; } // 送信済み / 他の実行が処理中 / 試行上限

      const menu = reservation.submenu_name ? `${reservation.menu_name} > ${reservation.submenu_name}` : reservation.menu_name || "未設定";
      const timeOnly = String(reservation.reservation_time || "").slice(0, 5);
      const dateOnly = formatDateOnlyJapanese(reservation.reservation_date);
      const customerName = reservation.customer_name || "お客";
      const messageCtx = {
        storeName: storeInfo.name,
        daysBefore: job.daysBefore,
        beforeMinutes: job.beforeMinutes,
        lineDisplayName: lineNameMap.get(`${reservation.store_id}:${reservation.line_user_id}`) || customerName,
        customerName,
        dateText: `${dateOnly} ${timeOnly}`,
        dateOnly,
        timeOnly,
        menuText: menu,
        staffName: reservation.staff_name || "",
      };
      // 種類ごとの文面: 自由に作ったデザイン（差し込みだけ行う）/ かんたん（当日・直前は、個別の文面が無ければ予約リマインダーと同じ）
      const design = resolveMessageDesign(storeInfo.store, job.kind === "before" ? "reminder" : job.kind);
      const flexMessage = design.type === "flex" ? fillDesignPayload(design.payload, messageCtx) : buildFlexMessage(design.template, messageCtx);

      const flexAttach = flexAttachMap.get(reservation.store_id);
      const result = await sendLinePush(storeInfo.token, reservation.line_user_id, flexMessage, claim.id, flexAttach?.messages ?? []);
      if (result.ok) {
        if (flexAttach) await countFlexAttachmentSends(flexAttach.ids);
        const { error } = await supabase.from("reminder_logs")
          .update({ status: "sent", sent_at: new Date().toISOString(), last_error: null })
          .eq("id", claim.id);
        if (error) console.error(`送信済み更新エラー: id=${claim.id} ${error.message}`);
        console.log(`送信成功: reservation=${reservation.id} kind=${job.kind}`);
        sent++;
        await recordChatEvents(reservation.store_id, [{
          line_user_id: reservation.line_user_id,
          kind: "reminder",
          text: `リマインダーを送信しました（${`${dateOnly} ${timeOnly}`.trim()} のご予約）`,
          source_key: `reminder:${claim.id}`,
          at: new Date().toISOString(),
        }]);
      } else {
        const lastError = `HTTP ${result.status}: ${result.body}`.slice(0, 500);
        const { error } = await supabase.from("reminder_logs")
          .update({ status: "failed", last_error: lastError })
          .eq("id", claim.id);
        if (error) console.error(`失敗更新エラー: id=${claim.id} ${error.message}`);
        console.error(`送信失敗(${claim.attempt}/${MAX_ATTEMPTS}): reservation=${reservation.id} kind=${job.kind} ${lastError}`);
        failed++;
      }
    } catch (e) {
      // 1 件の異常で残りを止めない
      console.error(`予約処理エラー: reservation=${reservation.id}`, e);
      failed++;
    }
  }

  console.log(`送信結果: 成功=${sent}件 送信済み=${already}件 見送り=${skipped}件 失敗=${failed}件 (${Date.now() - startedAt}ms)`);
  return json({ sent, already, skipped, failed });
});
