/**
 * 1 対 1 トーク（④）の純粋ロジック — DB・通信に依存しない
 * 設計: docs/店舗管理者ページ_追加4機能_実装設計.md の 8 章
 *
 * - 既定は OFF。運営（マスター管理者・システム管理者）が店舗ごとに ON にした店舗だけ、会話を保存する
 * - フォームが自動で送る文（【…】）・コマンド（「予約確認」など）には「自動」の印を付け、未読に数えない
 */
import { matchesKeyword } from './line-flex-templates';
import { CHANGE_KEYWORD } from './reservation-change';
import { STAFF_REGISTER_KEYWORD } from './store-digest';
import { WAITLIST_KEYWORD } from './waitlist';
import { TICKET_KEYWORD } from './customer-ticket-line';

// ---------------------------------------------------------------------------
// 設定
// ---------------------------------------------------------------------------

/** 会話の保存期間（年） */
export const CHAT_RETENTION_OPTIONS = [1, 2, 3] as const;
export type ChatRetentionYears = (typeof CHAT_RETENTION_OPTIONS)[number];
export const CHAT_DEFAULT_RETENTION_YEARS: ChatRetentionYears = 1;

export interface ChatSettings {
  /** トーク機能を使う（運営だけが変えられる） */
  enabled: boolean;
  retention_years: ChatRetentionYears;
  /** 最後に ON にした日時 */
  enabled_at: string | null;
  updated_at: string | null;
}

export const CHAT_DEFAULT_SETTINGS: ChatSettings = { enabled: false, retention_years: CHAT_DEFAULT_RETENTION_YEARS, enabled_at: null, updated_at: null };

const isRetention = (v: unknown): v is ChatRetentionYears => (CHAT_RETENTION_OPTIONS as readonly unknown[]).includes(v);

/** 保存されている値（どんな形でも）を設定にする。読めない値は既定（OFF・1 年） */
export function normalizeChatSettings(raw: unknown): ChatSettings {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const years = Number(r.retention_years);
  return {
    enabled: r.enabled === true,
    retention_years: isRetention(years) ? years : CHAT_DEFAULT_RETENTION_YEARS,
    enabled_at: typeof r.enabled_at === 'string' && r.enabled_at ? r.enabled_at : null,
    updated_at: typeof r.updated_at === 'string' && r.updated_at ? r.updated_at : null,
  };
}

export type ChatSettingsValidation = { ok: true; value: { enabled: boolean; retention_years: ChatRetentionYears } } | { ok: false; error: string };

/** 画面から届いた設定の検証（指定の無い項目は、いまの値のまま） */
export function validateChatSettingsInput(raw: unknown, current: ChatSettings): ChatSettingsValidation {
  if (!raw || typeof raw !== 'object') return { ok: false, error: '設定の内容が正しくありません' };
  const r = raw as Record<string, unknown>;
  let enabled = current.enabled;
  if (r.enabled !== undefined) {
    if (typeof r.enabled !== 'boolean') return { ok: false, error: 'トーク機能の ON / OFF が正しくありません' };
    enabled = r.enabled;
  }
  let years = current.retention_years;
  if (r.retention_years !== undefined) {
    const n = Number(r.retention_years);
    if (!isRetention(n)) return { ok: false, error: '保存期間は 1 年 / 2 年 / 3 年から選んでください' };
    years = n;
  }
  return { ok: true, value: { enabled, retention_years: years } };
}

/**
 * ON にできない理由（できるなら null）。
 * 偽の通知を会話として保存しないよう、Webhook の署名チェック（チャネルシークレットの登録）が済んだ店舗だけ ON にできる
 */
export function chatEnableBlocker(input: { secretSet: boolean; tableMissing?: boolean; local?: boolean }): string | null {
  if (input.tableMissing) return 'データベースの更新（マイグレーション）がまだ適用されていません';
  if (input.local) return null;
  if (!input.secretSet) return '先に「LINE 通知の署名チェック」でチャネルシークレットを登録してください（偽の通知を会話として保存しないためです）';
  return null;
}

// ---------------------------------------------------------------------------
// 届いたメッセージ
// ---------------------------------------------------------------------------

export type ChatMessageKind = 'text' | 'image' | 'sticker' | 'video' | 'audio' | 'file' | 'location' | 'other';
/** 自動の印の種類: フォームの送信文 / コマンド / キーワード自動応答の合言葉 / フォームの送信文に続けて送られた文 */
export type ChatAutoKind = 'form' | 'command' | 'keyword' | 'follow_up' | 'system';

export const CHAT_TEXT_MAX = 5000;
export const CHAT_PREVIEW_MAX = 60;
/** フォームの送信文のあと、この時間内に同じ人から届いた文は「フォームが続けて送った文」（2 通目・追加メッセージ）とみなす */
export const CHAT_FOLLOW_UP_WINDOW_MS = 3000;

export interface ChatInbound {
  lineUserId: string;
  /** LINE 側のメッセージ ID（同じ通知が 2 回届いても 1 件にするための鍵） */
  lineMessageId: string;
  kind: ChatMessageKind;
  text: string | null;
  /** スタンプの番号など（本文以外の小さな情報） */
  meta: Record<string, string> | null;
  /** LINE の通知に入っている日時（届いた順ではなく、送られた順に並べる） */
  at: string;
}

type LineEventLike = {
  type?: string;
  timestamp?: number;
  source?: { type?: string; userId?: string };
  message?: { id?: string; type?: string; text?: string; packageId?: string; stickerId?: string };
};

const KIND_BY_LINE_TYPE: Record<string, ChatMessageKind> = { text: 'text', image: 'image', sticker: 'sticker', video: 'video', audio: 'audio', file: 'file', location: 'location' };

/**
 * LINE の通知 1 件を、保存する形にする。保存しないものは null:
 * メッセージ以外（友だち追加・ボタン操作など）/ グループ・複数人トーク / ユーザー ID・メッセージ ID の無いもの
 */
export function toChatInbound(ev: unknown, now: Date = new Date()): ChatInbound | null {
  const e = (ev && typeof ev === 'object' ? ev : {}) as LineEventLike;
  if (e.type !== 'message' || !e.message) return null;
  if (e.source?.type && e.source.type !== 'user') return null;
  const lineUserId = typeof e.source?.userId === 'string' ? e.source.userId : '';
  const lineMessageId = typeof e.message.id === 'string' ? e.message.id : '';
  if (!lineUserId || !lineMessageId) return null;
  const kind = KIND_BY_LINE_TYPE[String(e.message.type)] ?? 'other';
  const ts = typeof e.timestamp === 'number' && Number.isFinite(e.timestamp) && e.timestamp > 0 ? new Date(e.timestamp) : now;
  let text: string | null = null;
  let meta: Record<string, string> | null = null;
  if (kind === 'text') {
    text = String(e.message.text ?? '').slice(0, CHAT_TEXT_MAX);
    if (!text) return null;
  } else if (kind === 'sticker') {
    const stickerId = String(e.message.stickerId ?? '');
    const packageId = String(e.message.packageId ?? '');
    if (/^\d+$/.test(stickerId)) meta = { sticker_id: stickerId, ...(/^\d+$/.test(packageId) ? { package_id: packageId } : {}) };
  }
  return { lineUserId, lineMessageId, kind, text, meta, at: ts.toISOString() };
}

const KIND_LABELS: Record<ChatMessageKind, string> = {
  text: 'メッセージ',
  image: '画像',
  sticker: 'スタンプ',
  video: '動画',
  audio: '音声',
  file: 'ファイル',
  location: '位置情報',
  other: 'メッセージ',
};

export const chatKindLabel = (kind: ChatMessageKind): string => KIND_LABELS[kind] ?? KIND_LABELS.other;

/** 会話の一覧に出す 1 行（文字は改行をつめて 60 文字まで。文字以外は「画像が送られました」の形） */
export function buildChatPreview(kind: ChatMessageKind, text: string | null): string {
  if (kind === 'text') {
    const t = (text ?? '').replace(/\s+/g, ' ').trim();
    return t.length > CHAT_PREVIEW_MAX ? `${t.slice(0, CHAT_PREVIEW_MAX)}…` : t;
  }
  return `${chatKindLabel(kind)}が送られました`;
}

// ---------------------------------------------------------------------------
// 「自動」の印（フォームの送信文・コマンド）
// ---------------------------------------------------------------------------

/** このシステムが決めているコマンド（完全一致） */
export const CHAT_SYSTEM_COMMANDS: readonly string[] = ['予約確認', '予約をキャンセル', CHANGE_KEYWORD, WAITLIST_KEYWORD, TICKET_KEYWORD];
/** 「キャンセル: 3」「キャンセル確定: 3」（予約のキャンセルのボタンが送る文） */
const CANCEL_COMMAND_HEADS = ['キャンセル:', 'キャンセル確定:'];
/** フォームの送信文は「【フォーム名】」「【空き待ち登録】」「【メニュー変更】」のように、1 行目が【…】で始まる */
const FORM_MESSAGE_PATTERN = /^【[^】\n]{1,100}】/;

export interface ChatAutoContext {
  /** その店舗のキーワード自動応答の合言葉（LINE メッセージの「キーワード」） */
  keywords?: ReadonlyArray<string>;
  /** その店舗の「配信停止」「配信再開」の合言葉 */
  optKeywords?: ReadonlyArray<string>;
}

/**
 * お客様の手で書いた文ではなく、フォーム・ボタンが送った文かを見分ける（文字のメッセージだけ）。
 * 印を付けないと、予約が入るたびに未読が増え、通知が飛ぶ。
 */
export function classifyAutoMessage(text: string | null | undefined, ctx: ChatAutoContext = {}): ChatAutoKind | null {
  const raw = text ?? '';
  const t = raw.trim();
  if (!t) return null;
  if (FORM_MESSAGE_PATTERN.test(t)) return 'form';
  if (CHAT_SYSTEM_COMMANDS.includes(t)) return 'command';
  if (CANCEL_COMMAND_HEADS.some((h) => t.startsWith(h))) return 'command';
  // 「スタッフ登録 4821」「スタッフ登録解除」（Webhook と同じく、先頭が一致すれば対象）
  if (t.startsWith(STAFF_REGISTER_KEYWORD)) return 'command';
  if ((ctx.optKeywords ?? []).some((k) => k && k.trim() === t)) return 'command';
  if (matchesKeyword(ctx.keywords ?? [], t)) return 'keyword';
  return null;
}

/**
 * フォームの送信文のすぐあと（3 秒以内）に同じ人から届いた文か。
 * フォームは送信文に続けて「2 通目の固定テキスト」「選択肢ごとの追加メッセージ」を一度に送るので、それも自動の文として扱う
 */
export function isFormFollowUp(prev: { autoKind: ChatAutoKind | null; at: string } | null | undefined, at: string): boolean {
  if (!prev || (prev.autoKind !== 'form' && prev.autoKind !== 'follow_up')) return false;
  const a = Date.parse(prev.at);
  const b = Date.parse(at);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return false;
  return Math.abs(b - a) <= CHAT_FOLLOW_UP_WINDOW_MS;
}

// ---------------------------------------------------------------------------
// 保存される形
// ---------------------------------------------------------------------------

export interface ChatThread {
  id: string;
  store_id: string;
  line_user_id: string;
  customer_id: string | null;
  last_message_at: string;
  last_message_preview: string | null;
  unread_count: number;
  /** open = 対応中 / done = 対応済み */
  status: 'open' | 'done';
  notified_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface ChatMessage {
  id: string;
  thread_id: string;
  store_id: string;
  /** in = お客様から / out = 店舗から / system = 自動の記録 */
  direction: 'in' | 'out' | 'system';
  kind: ChatMessageKind;
  text: string | null;
  meta: Record<string, string> | null;
  media_path: string | null;
  auto: boolean;
  auto_kind: ChatAutoKind | null;
  line_message_id: string | null;
  client_key: string | null;
  send_status: 'sending' | 'sent' | 'failed' | null;
  send_error: string | null;
  sent_by: string | null;
  created_at: string;
}

/** 設定画面に出す件数（会話の中身は含めない） */
export interface ChatStats {
  threads: number;
  messages: number;
  last_message_at: string | null;
}

// ---------------------------------------------------------------------------
// 画面に返す形（④-2）。LINE ユーザー ID は画面に出さない
// ---------------------------------------------------------------------------

export const CHAT_UNKNOWN_NAME = '（お名前不明）';

export interface ChatThreadView {
  id: string;
  /** 顧客の名前（顧客が見つからない人は「（お名前不明）」） */
  name: string;
  customer_id: string | null;
  last_message_at: string;
  preview: string | null;
  unread_count: number;
  status: 'open' | 'done';
  /** ブロック（友だち解除）の通知が来ている = 返信しても届かない */
  blocked: boolean;
}

export interface ChatMessageView {
  id: string;
  direction: 'in' | 'out' | 'system';
  kind: ChatMessageKind;
  text: string | null;
  auto: boolean;
  auto_kind: ChatAutoKind | null;
  /** スタンプの画像（LINE の公開 URL。番号が分かるものだけ） */
  sticker_url: string | null;
  /** 画像の URL（お客様から届いた画像 = ログインが要る API / 店舗が送った画像 = 公開の URL）。保存できていなければ null */
  image_url: string | null;
  /** お客様から届いた画像を、LINE から取得できなかった（「画像（読み込めませんでした）」と出す） */
  image_failed: boolean;
  send_status: 'sending' | 'sent' | 'failed' | null;
  send_error: string | null;
  /** 返信したスタッフ（メールアドレス） */
  sent_by_name: string | null;
  created_at: string;
}

/** 会話の一覧の名前: 顧客の名前 → 「（お名前不明）」 */
export function chatDisplayName(customerName: string | null | undefined): string {
  const n = (customerName ?? '').trim();
  return n || CHAT_UNKNOWN_NAME;
}

/** スタンプの画像の URL（番号が数字のときだけ） */
export function stickerImageUrl(meta: Record<string, string> | null | undefined): string | null {
  const id = meta?.sticker_id;
  return id && /^\d+$/.test(id) ? `https://stickershop.line-scdn.net/stickershop/v1/sticker/${id}/android/sticker.png` : null;
}

export function toChatMessageView(m: ChatMessage): ChatMessageView {
  return {
    id: String(m.id),
    direction: m.direction,
    kind: m.kind,
    text: m.text,
    auto: m.auto === true,
    auto_kind: m.auto_kind,
    sticker_url: m.kind === 'sticker' ? stickerImageUrl(m.meta) : null,
    image_url: chatImageViewUrl(m),
    image_failed: m.kind === 'image' && m.direction === 'in' && !m.media_path && m.meta?.media_error === '1',
    send_status: m.send_status,
    send_error: m.send_error,
    sent_by_name: m.meta?.sent_by_name || null,
    created_at: m.created_at,
  };
}

/** all = すべて / unread = 未読のある会話 / open = 対応中（対応済みにしていない会話） */
export type ChatThreadFilter = 'all' | 'unread' | 'open';

export const isChatThreadFilter = (v: unknown): v is ChatThreadFilter => v === 'all' || v === 'unread' || v === 'open';

/** 一覧の並び: 未読のある会話が上、その中は新しい順 */
export function sortChatThreads<T extends { unread_count: number; last_message_at: string }>(threads: ReadonlyArray<T>): T[] {
  return [...threads].sort((a, b) => {
    const ua = a.unread_count > 0 ? 1 : 0;
    const ub = b.unread_count > 0 ? 1 : 0;
    if (ua !== ub) return ub - ua;
    return a.last_message_at < b.last_message_at ? 1 : a.last_message_at > b.last_message_at ? -1 : 0;
  });
}

/** 名前での絞り込み（大文字小文字・前後の空白を無視。空なら全部） */
export function matchesChatSearch(name: string, search: string | null | undefined): boolean {
  const q = (search ?? '').trim().toLowerCase();
  return !q || name.toLowerCase().includes(q);
}

// ---------------------------------------------------------------------------
// 返信（④-2）
// ---------------------------------------------------------------------------

/** 送信ボタンを押したときに画面が作る ID。LINE の再送防止の鍵（X-Line-Retry-Key）にも使うので UUID の形だけを通す */
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export function normalizeClientKey(value: unknown): string | null {
  const v = typeof value === 'string' ? value.trim().toLowerCase() : '';
  return UUID_PATTERN.test(v) ? v : null;
}

/** imageUrl があれば画像の返信（text は空）、無ければ文字の返信 */
export type ChatReplyValidation = { ok: true; text: string; imageUrl: string | null; clientKey: string } | { ok: false; error: string };

/**
 * 返信の検証。
 * - 文字: 空でない・5000 文字まで
 * - 画像（image_url）: この店舗が「画像を送る」でアップロードした画像の URL だけ（ほかの URL を LINE に送らせない）
 * - 送信の ID が正しい形
 */
export function validateChatReply(raw: unknown, opts: { storeId?: string } = {}): ChatReplyValidation {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  if (r.image_url !== undefined && r.image_url !== null && r.image_url !== '') {
    const imageUrl = typeof r.image_url === 'string' ? r.image_url.trim() : '';
    if (!opts.storeId || !isChatOutboundImageUrl(imageUrl, opts.storeId)) return { ok: false, error: '送れる画像ではありません。もう一度、画像を選び直してください' };
    const key = normalizeClientKey(r.client_key);
    if (!key) return { ok: false, error: '送信の情報が正しくありません。画面を読み込み直してください' };
    return { ok: true, text: '', imageUrl, clientKey: key };
  }
  const text = typeof r.text === 'string' ? r.text.replace(/\r\n/g, '\n').trim() : '';
  if (!text) return { ok: false, error: 'メッセージを入力してください' };
  if (text.length > CHAT_TEXT_MAX) return { ok: false, error: `メッセージは ${CHAT_TEXT_MAX} 文字までです（いま ${text.length} 文字）` };
  const clientKey = normalizeClientKey(r.client_key);
  if (!clientKey) return { ok: false, error: '送信の情報が正しくありません。画面を読み込み直してください' };
  return { ok: true, text, imageUrl: null, clientKey };
}

/** 「送信中」のまま、この時間がたった返信は、もう一度送れる（サーバーが途中で止まったとき用） */
export const CHAT_SENDING_STALE_MS = 30000;

/**
 * 同じ送信の ID の返信がすでにあるとき、どうするか。
 * - done   … 送信済み。何もしない（二重に送らない）
 * - wait   … いま送っている最中。何もしない
 * - resend … 失敗した / 送信中のまま止まっている → 同じ ID でもう一度送る（LINE 側も同じ鍵なので二重にならない）
 */
export function decideResend(existing: { send_status: 'sending' | 'sent' | 'failed' | null; created_at: string; updated_at?: string | null }, now: Date = new Date()): 'done' | 'wait' | 'resend' {
  if (existing.send_status === 'sent') return 'done';
  if (existing.send_status === 'failed') return 'resend';
  const startedAt = Date.parse(existing.updated_at || existing.created_at);
  return Number.isFinite(startedAt) && now.getTime() - startedAt < CHAT_SENDING_STALE_MS ? 'wait' : 'resend';
}

/** LINE に送れなかった理由（画面に出す文） */
export function describeChatSendError(status: number, body: string | null | undefined): string {
  const b = (body ?? '').toLowerCase();
  if (status === 401 || status === 403) return 'LINE のチャネルアクセストークンを確認してください（運営にお問い合わせください）';
  if (status === 429) return b.includes('monthly limit') ? '今月の通数の上限に達しています' : 'LINE への送信が混み合っています。少し待ってから、もう一度送ってください';
  if (status === 400) return 'このお客様には送れませんでした（ブロックされているか、友だちではない可能性があります）';
  if (status === 0) return 'LINE と通信できませんでした。もう一度送ってください';
  if (status >= 500) return 'LINE 側でエラーが起きました。少し待ってから、もう一度送ってください';
  return `LINE に送れませんでした（${status}）`;
}

// ---------------------------------------------------------------------------
// 新着の確認の間隔（未読バッジ・一覧）
// ---------------------------------------------------------------------------

/** 新着があった直後は 15 秒おき、新着が無い間は 30 秒まで延ばす */
export const CHAT_POLL_MIN_MS = 15000;
export const CHAT_POLL_MAX_MS = 30000;

/** 次に確認するまでの時間（changed = 前回から何か変わった） */
export function nextChatPollDelay(prevDelayMs: number, changed: boolean): number {
  if (changed) return CHAT_POLL_MIN_MS;
  return Math.min(CHAT_POLL_MAX_MS, Math.max(CHAT_POLL_MIN_MS, prevDelayMs) + 5000);
}

// ---------------------------------------------------------------------------
// 画像（④-4）
// ---------------------------------------------------------------------------

/** お客様から届いた画像の上限（これより大きい画像は保存しない） */
export const CHAT_INBOUND_IMAGE_MAX_BYTES = 10 * 1024 * 1024;
/** 店舗が送る画像の上限（LINE のプレビュー画像の上限 = 1MB。画面で縮めてからアップロードする） */
export const CHAT_OUTBOUND_IMAGE_MAX_BYTES = 1024 * 1024;
/** 店舗が送る画像の長いほうの辺の上限（画面で縮める） */
export const CHAT_OUTBOUND_IMAGE_MAX_SIDE = 1600;
/** お客様から届いた画像の保存先（公開しないバケツ） */
export const CHAT_MEDIA_BUCKET = 'chat-media';
/** 店舗が送る画像の置き場（公開のバケツの下。LINE が取りに来るので公開の URL が要る。名前は推測できない 32 桁） */
export const CHAT_OUTBOUND_IMAGE_DIR = 'chat_images';

const IMAGE_EXT_BY_TYPE: Record<string, string> = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/gif': 'gif', 'image/webp': 'webp' };

/** 画像の種類（Content-Type）→ 拡張子。画像でなければ null */
export function chatImageExt(contentType: string | null | undefined): string | null {
  const t = (contentType ?? '').split(';')[0].trim().toLowerCase();
  return IMAGE_EXT_BY_TYPE[t] ?? null;
}

export function chatImageContentType(pathOrExt: string): string {
  const ext = pathOrExt.split('.').pop()?.toLowerCase() ?? '';
  return Object.entries(IMAGE_EXT_BY_TYPE).find(([, e]) => e === ext)?.[0] ?? 'image/jpeg';
}

/** お客様から届いた画像の保存先（公開しないバケツの中のパス） */
export function chatInboundImagePath(storeId: string, threadId: string, messageId: string, ext: string): string {
  return `${storeId}/${threadId}/${messageId}.${ext}`;
}

/** 店舗が送る画像の保存先（公開のバケツの中のパス）。name = 推測できない 32 桁の 16 進数 */
export function chatOutboundImagePath(storeId: string, name: string, ext: 'jpg' | 'png'): string {
  return `${CHAT_OUTBOUND_IMAGE_DIR}/${storeId}/${name}.${ext}`;
}

/** URL（またはパス）から、店舗が送る画像の保存先のパスを取り出す。その店舗の置き場のものでなければ null */
export function chatOutboundImagePathFromUrl(url: string, storeId: string): string | null {
  if (!url || url.includes('..')) return null;
  const m = url.match(/(?:^|\/)(chat_images\/([A-Za-z0-9_-]{1,64})\/[0-9a-f]{32}\.(?:jpg|png))(?:[?#].*)?$/);
  return m && m[2] === storeId ? m[1] : null;
}

/**
 * 返信で送ってよい画像の URL か: その店舗の置き場（chat_images/{storeId}/）にある画像で、https（local はサイト内のパスも可）。
 * 画面から渡された URL をそのまま LINE に送ると、どんな URL でも送れてしまうので、ここで絞る
 */
export function isChatOutboundImageUrl(url: string, storeId: string): boolean {
  if (!chatOutboundImagePathFromUrl(url, storeId)) return false;
  return url.startsWith('https://') || url.startsWith('/chat_images/');
}

/** 画面に出す画像の URL */
function chatImageViewUrl(m: ChatMessage): string | null {
  if (m.kind !== 'image') return null;
  if (m.direction === 'out') return m.meta?.image_url || null;
  return m.media_path ? `/api/stores/${encodeURIComponent(m.store_id)}/chat/media/${encodeURIComponent(String(m.id))}` : null;
}

// ---------------------------------------------------------------------------
// 定型文（④-4）
// ---------------------------------------------------------------------------

export const CHAT_TEMPLATE_MAX = 30;
export const CHAT_TEMPLATE_TITLE_MAX = 30;
export const CHAT_TEMPLATE_TEXT_MAX = 1000;

export interface ChatReplyTemplate {
  id: string;
  /** 一覧に出す名前 */
  title: string;
  /** 入力欄に入れる文 */
  text: string;
}

/** 保存されている値を定型文の配列にする（読めない行は捨てる） */
export function normalizeChatTemplates(raw: unknown): ChatReplyTemplate[] {
  if (!Array.isArray(raw)) return [];
  const out: ChatReplyTemplate[] = [];
  const seen = new Set<string>();
  for (const item of raw) {
    const r = (item && typeof item === 'object' ? item : {}) as Record<string, unknown>;
    const title = typeof r.title === 'string' ? r.title.trim().slice(0, CHAT_TEMPLATE_TITLE_MAX) : '';
    const text = typeof r.text === 'string' ? r.text.replace(/\r\n/g, '\n').trim().slice(0, CHAT_TEMPLATE_TEXT_MAX) : '';
    if (!title || !text) continue;
    let id = typeof r.id === 'string' && /^[A-Za-z0-9_-]{1,40}$/.test(r.id) ? r.id : `t${out.length + 1}`;
    while (seen.has(id)) id = `${id}_`;
    seen.add(id);
    out.push({ id, title, text });
    if (out.length >= CHAT_TEMPLATE_MAX) break;
  }
  return out;
}

export type ChatTemplatesValidation = { ok: true; value: ChatReplyTemplate[] } | { ok: false; error: string };

/** 画面から届いた定型文の検証（30 個まで・名前 30 文字まで・文 1000 文字まで） */
export function validateChatTemplates(raw: unknown): ChatTemplatesValidation {
  if (!Array.isArray(raw)) return { ok: false, error: '定型文の内容が正しくありません' };
  if (raw.length > CHAT_TEMPLATE_MAX) return { ok: false, error: `定型文は ${CHAT_TEMPLATE_MAX} 個までです` };
  for (const [i, item] of raw.entries()) {
    const r = (item && typeof item === 'object' ? item : {}) as Record<string, unknown>;
    const title = typeof r.title === 'string' ? r.title.trim() : '';
    const text = typeof r.text === 'string' ? r.text.trim() : '';
    if (!title) return { ok: false, error: `${i + 1} 個目の定型文の名前を入力してください` };
    if (title.length > CHAT_TEMPLATE_TITLE_MAX) return { ok: false, error: `定型文の名前は ${CHAT_TEMPLATE_TITLE_MAX} 文字までです（「${title.slice(0, 10)}…」）` };
    if (!text) return { ok: false, error: `「${title}」の文を入力してください` };
    if (text.length > CHAT_TEMPLATE_TEXT_MAX) return { ok: false, error: `「${title}」の文は ${CHAT_TEMPLATE_TEXT_MAX} 文字までです` };
  }
  return { ok: true, value: normalizeChatTemplates(raw) };
}

// ---------------------------------------------------------------------------
// 対応済みの切り替え（④-4）
// ---------------------------------------------------------------------------

export type ChatThreadStatus = 'open' | 'done';
export const isChatThreadStatus = (v: unknown): v is ChatThreadStatus => v === 'open' || v === 'done';
