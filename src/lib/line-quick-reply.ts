/**
 * クイックリプライ（メッセージの下に出る、押すと消えるボタン）の純粋ロジック
 *
 * LINE の決まり（2026-12 に公式ドキュメントで確認）:
 * - 1 つのメッセージにボタン 13 個まで。ボタンの文字は 20 文字まで
 * - **複数通を送るときは、いちばん最後のメッセージに付けたボタンだけが出る**
 * - お客様がどれかを押す、またはトークに新しいメッセージが届くと消える（＝あとで見返して押すボタンには向かない）
 * - スマホの LINE だけ。パソコンの LINE ではメッセージ本体だけが出る
 *
 * ボタンの動きは 3 つ:
 * - `message` = 文字を送る（お客様が送ったのと同じ。予約確認などのコマンド・キーワード自動応答がそのまま動く）
 * - `next`    = 次のメッセージを返す（押した人にタグを付けられる。LINE メッセージの分岐と同じ仕組み = postback `lf:{メッセージID}:{ボタンID}`。
 *               返す LINE メッセージを選ばなければ、記録とタグ付けだけ）
 * - `url`     = URL を開く
 */
import type { LineFlexBranch } from '@/types/line-flex';
import { buildPostbackData, normalizeBranchTags } from '@/lib/line-flex-branch';

export const QUICK_REPLY_MAX = 13;
export const QUICK_REPLY_LABEL_MAX = 20;
export const QUICK_REPLY_TEXT_MAX = 300;
/** 回答の集計で、クイックリプライのボタンをまとめる見出し */
export const QUICK_REPLY_QUESTION = 'クイックリプライ';

export type QuickReplyActionType = 'message' | 'next' | 'url';

export interface QuickReplyButton {
  /** ボタンの ID（英数字・_・-。押されたときの対応表のキーにもなるので、保存したあとは変えない） */
  id: string;
  /** ボタンの文字（20 文字まで） */
  label: string;
  action: QuickReplyActionType;
  /** message: 送る文字（空 = ボタンの文字をそのまま送る） */
  text?: string;
  /** next: 返す LINE メッセージの ID（空 = 何も返さない） */
  message_id?: string;
  /** url: 開く URL（https / http / tel:） */
  url?: string;
  /** next: 押した人に付ける顧客タグ */
  tags?: string[];
}

export const QUICK_REPLY_ACTION_OPTIONS: Array<{ value: QuickReplyActionType; label: string; hint: string }> = [
  { value: 'message', label: '文字を送る', hint: 'お客様がその文字を送ったのと同じ動きになります（予約確認・キーワード自動応答など）' },
  { value: 'next', label: '次のメッセージを返す', hint: '保存済みの LINE メッセージを返します。押した人にタグも付けられます' },
  { value: 'url', label: 'URL を開く', hint: '予約フォームやホームページを開きます' },
];

const ID_PATTERN = /^[A-Za-z0-9_-]{1,40}$/;

/** 新しいボタンの ID（画面で作る） */
export function newQuickReplyId(): string {
  return `qr${Math.random().toString(36).slice(2, 10)}`;
}

const str = (v: unknown): string => (typeof v === 'string' ? v.trim() : '');

/** 保存する形に整える（動きに関係ない項目は持たない。ID の無い・重なるものは振り直す。13 個まで） */
export function normalizeQuickReplies(raw: unknown, opts: { allowNext?: boolean } = {}): QuickReplyButton[] {
  if (!Array.isArray(raw)) return [];
  const allowNext = opts.allowNext !== false;
  const out: QuickReplyButton[] = [];
  const used = new Set<string>();
  for (const v of raw) {
    if (!v || typeof v !== 'object' || Array.isArray(v)) continue;
    if (out.length >= QUICK_REPLY_MAX) break;
    const o = v as Record<string, unknown>;
    let id = str(o.id);
    if (!ID_PATTERN.test(id) || used.has(id)) {
      let n = out.length + 1;
      while (used.has(`qr${n}`)) n += 1;
      id = `qr${n}`;
    }
    used.add(id);
    let action: QuickReplyActionType = o.action === 'next' || o.action === 'url' ? o.action : 'message';
    if (action === 'next' && !allowNext) action = 'message';
    const button: QuickReplyButton = { id, label: str(o.label), action };
    if (action === 'message') {
      const text = o.action === 'next' ? '' : str(o.text);
      if (text) button.text = text;
    } else if (action === 'url') {
      const url = str(o.url);
      if (url) button.url = url;
    } else {
      const messageId = str(o.message_id);
      if (messageId) button.message_id = messageId;
      const tags = normalizeBranchTags(o.tags);
      if (tags.length > 0) button.tags = tags;
    }
    out.push(button);
  }
  return out;
}

export function isQuickReplyUrl(value: string): boolean {
  return /^https?:\/\/[^\s]+$/i.test(value) || /^tel:[0-9+\-]{3,20}$/.test(value);
}

/** message のボタンが送る文字 */
export function quickReplyText(button: Pick<QuickReplyButton, 'label' | 'text'>): string {
  return (button.text ?? '').trim() || button.label.trim();
}

/**
 * 保存できる内容か。問題があれば、どのボタンかが分かる文を返す。
 * `existingIds` = 同じ店舗の LINE メッセージの ID（渡したときだけ、返す LINE メッセージがあるかを確かめる）
 */
export function validateQuickReplies(buttons: QuickReplyButton[], opts: { existingIds?: ReadonlySet<string>; selfId?: string } = {}): string | null {
  if (buttons.length > QUICK_REPLY_MAX) return `クイックリプライは ${QUICK_REPLY_MAX} 個までです（LINE の仕様）`;
  for (const [i, b] of buttons.entries()) {
    const at = `クイックリプライ ${i + 1} つ目`;
    const label = b.label.trim();
    if (!label) return `${at}: ボタンの文字を入力してください`;
    if (label.length > QUICK_REPLY_LABEL_MAX) return `${at}: ボタンの文字は ${QUICK_REPLY_LABEL_MAX} 文字までです`;
    if (b.action === 'message') {
      if (quickReplyText(b).length > QUICK_REPLY_TEXT_MAX) return `${at}: 送る文字は ${QUICK_REPLY_TEXT_MAX} 文字までです`;
    } else if (b.action === 'url') {
      if (!b.url || !isQuickReplyUrl(b.url)) return `${at}: URL を入力してください（https:// か tel: で始まるもの）`;
    } else {
      const tags = b.tags ?? [];
      if (!b.message_id && tags.length === 0) return `${at}: 次に返す LINE メッセージを選ぶか、付けるタグを入れてください`;
      if (b.message_id && b.message_id !== opts.selfId && opts.existingIds && !opts.existingIds.has(b.message_id)) {
        return `${at}: 次に返す LINE メッセージが見つかりません（削除された可能性があります）。選び直してください`;
      }
    }
  }
  return null;
}

export interface LineQuickReply {
  items: Array<{ type: 'action'; action: Record<string, unknown> }>;
}

/**
 * LINE に送る quickReply と、押されたときの対応表（`next` のボタンだけ。キー = ボタンの ID）を作る。
 * `messageId`（そのボタンを持つ LINE メッセージ）が無い場所では `next` のボタンは作らない
 */
export function buildQuickReply(
  buttons: QuickReplyButton[],
  opts: { messageId?: string; showText: boolean }
): { quickReply: LineQuickReply | null; branches: Record<string, LineFlexBranch> } {
  const items: LineQuickReply['items'] = [];
  const branches: Record<string, LineFlexBranch> = {};
  for (const b of buttons.slice(0, QUICK_REPLY_MAX)) {
    const label = b.label.trim().slice(0, QUICK_REPLY_LABEL_MAX);
    if (!label) continue;
    if (b.action === 'message') {
      items.push({ type: 'action', action: { type: 'message', label, text: quickReplyText(b).slice(0, QUICK_REPLY_TEXT_MAX) } });
    } else if (b.action === 'url') {
      if (b.url && isQuickReplyUrl(b.url)) items.push({ type: 'action', action: { type: 'uri', label, uri: b.url } });
    } else if (opts.messageId) {
      const action: Record<string, unknown> = { type: 'postback', label, data: buildPostbackData(opts.messageId, b.id) };
      if (opts.showText) action.displayText = label;
      items.push({ type: 'action', action });
      branches[b.id] = {
        label,
        question: QUICK_REPLY_QUESTION,
        tags: normalizeBranchTags(b.tags),
        next: b.message_id ? { type: 'message', id: b.message_id } : { type: 'none' },
      };
    }
  }
  return { quickReply: items.length > 0 ? { items } : null, branches };
}

type Message = Record<string, unknown>;

function withoutQuickReply(message: Message): Message {
  if (!('quickReply' in message)) return message;
  const out = { ...message };
  delete out.quickReply;
  return out;
}

/** 最後のメッセージに quickReply を付けた配列を返す（元の配列・メッセージは書き換えない。null なら何も付けない） */
export function attachQuickReply(messages: Message[], quickReply: LineQuickReply | null): Message[] {
  if (messages.length === 0) return [];
  const out = messages.map(withoutQuickReply);
  if (quickReply) out[out.length - 1] = { ...out[out.length - 1], quickReply };
  return out;
}

/**
 * いくつかのメッセージをつなげて送るとき用: 途中のメッセージに付いている quickReply を外す
 * （LINE が出すのは最後の 1 通のものだけ）。外すものが無ければ、渡した配列をそのまま返す
 */
export function keepLastQuickReply<T extends Message>(messages: T[]): T[] {
  if (!messages.slice(0, -1).some((m) => m && typeof m === 'object' && 'quickReply' in m)) return messages;
  return messages.map((m, i) => (i === messages.length - 1 ? m : (withoutQuickReply(m) as T)));
}

/** 一覧に出す短い説明（例: クイックリプライ 3 個） */
export function describeQuickReplies(buttons: QuickReplyButton[] | null | undefined): string {
  const n = (buttons ?? []).length;
  return n > 0 ? `クイックリプライ ${n} 個` : '';
}
