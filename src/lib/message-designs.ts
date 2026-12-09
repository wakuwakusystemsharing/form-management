/**
 * リマインダー 3 種類（予約リマインダー / 当日 / 直前）とフォローメッセージの「文面の設定」（純粋ロジック）
 *
 * - 文面は種類ごとに 3 つの作り方から選ぶ:
 *     inherit … 予約リマインダーと同じ（当日・直前だけ。既定 = 今までどおり）
 *     simple  … かんたん（見出し・色・本文・末尾の一言。今までの形）
 *     flex    … 自由に作る（LINE メッセージと同じ編集画面で作った Flex）
 * - 保存先は stores.message_designs（JSONB）。予約リマインダー・フォローの「かんたん」の文面だけは、
 *   今までどおり stores.reminder_template / follow_template の列に置く（未適用の環境・古い Edge Function でもそのまま動く）
 * - 「自由に作る」の送信用メッセージ（payload）は保存時にサーバーが組み立てる。差し込みの言葉（{お名前} など）は
 *   入ったまま保存し、送るときに置き換える（fillDesignPayload）
 *
 * ※ 送るのは Supabase Edge Function（send-reminders / send-follow-messages）。
 *   resolveMessageDesign と fillDesignPayload は、同じ実装を Edge Function 側にも持っている。**直すときは両方**
 */
import type { FlexContainer } from '@/types/line-flex';
import type { MessageDesign, MessageDesignFlex, MessageDesignKind, ReminderTemplate, StoreMessageDesigns } from '@/types/store';
import { LINE_FLEX_ALT_TEXT_MAX, LINE_FLEX_MAX_JSON_BYTES, buildLinePayload, payloadBytes, resolveFlexContents, validateFlexContents } from '@/lib/line-flex-templates';
import { hasBranchLinks } from '@/lib/line-flex-branch';
import {
  REMINDER_DEFAULT_FOOTER,
  applyReminderPlaceholders,
  defaultBodyLabel,
  defaultHeaderTitle,
  resolveMessageContent,
  type ReminderContext,
} from '@/lib/reminder-template';
import { FOLLOW_DEFAULT_BODY, FOLLOW_DEFAULT_FOOTER, FOLLOW_DEFAULT_HEADER_TITLE } from '@/lib/follow-template';

export const MESSAGE_DESIGN_KINDS: Array<{ id: MessageDesignKind; label: string; altText: string }> = [
  { id: 'reminder', label: '予約リマインダー', altText: 'ご予約のお知らせ' },
  { id: 'same_day', label: '当日リマインダー', altText: '本日のご予約のお知らせ' },
  { id: 'before_time', label: '直前リマインダー', altText: 'まもなくご予約のお時間です' },
  { id: 'follow', label: 'フォローメッセージ', altText: 'ご来店ありがとうございました' },
];

export type MessageDesignMode = MessageDesign['mode'];

const KIND_IDS = MESSAGE_DESIGN_KINDS.map((k) => k.id);
const ALT_FALLBACK = 'メッセージが届いています';

export function messageDesignLabel(kind: MessageDesignKind): string {
  return MESSAGE_DESIGN_KINDS.find((k) => k.id === kind)?.label ?? '';
}

/** 予約リマインダーの文面を引き継げる種類か（当日・直前） */
export function canInheritDesign(kind: MessageDesignKind): boolean {
  return kind === 'same_day' || kind === 'before_time';
}

export function defaultDesignMode(kind: MessageDesignKind): MessageDesignMode {
  return canInheritDesign(kind) ? 'inherit' : 'simple';
}

export function designModeOf(designs: StoreMessageDesigns | null | undefined, kind: MessageDesignKind): MessageDesignMode {
  const mode = designs?.[kind]?.mode;
  if (mode === 'flex' || mode === 'simple') return mode;
  if (mode === 'inherit' && canInheritDesign(kind)) return 'inherit';
  return defaultDesignMode(kind);
}

function isObject(v: unknown): v is Record<string, unknown> {
  return !!v && typeof v === 'object' && !Array.isArray(v);
}

/** 形を整える（知らない種類・形のおかしい値は捨てる。届いた payload は使わない） */
export function normalizeMessageDesigns(raw: unknown): StoreMessageDesigns {
  const out: StoreMessageDesigns = {};
  if (!isObject(raw)) return out;
  for (const kind of KIND_IDS) {
    const d = raw[kind];
    if (!isObject(d)) continue;
    const mode = designModeOf({ [kind]: d as unknown as MessageDesign }, kind);
    const next: MessageDesign = { mode };
    if (canInheritDesign(kind) && isObject(d.simple)) next.simple = d.simple as ReminderTemplate;
    if (isObject(d.flex) && typeof d.flex.template === 'string') {
      const f = d.flex;
      next.flex = {
        template: f.template as MessageDesignFlex['template'],
        data: (isObject(f.data) ? f.data : {}) as MessageDesignFlex['data'],
        flex_override: isObject(f.flex_override) ? (f.flex_override as FlexContainer) : null,
        alt_text: typeof f.alt_text === 'string' ? f.alt_text.slice(0, LINE_FLEX_ALT_TEXT_MAX) : '',
      };
    }
    out[kind] = next;
  }
  return out;
}

/** 「かんたん」の文面（見出し・色・本文など）の形の確認 */
export function validateSimpleTemplate(t: unknown, label: string): string | null {
  if (t === null || t === undefined) return null;
  if (!isObject(t)) return `${label}の文面の形式が不正です`;
  for (const key of ['header_title', 'header_color', 'body_text', 'text_color', 'footer_text']) {
    if (key in t && t[key] !== undefined && typeof t[key] !== 'string') return `${label}の文面の形式が不正です`;
  }
  for (const key of ['show_details', 'show_footer']) {
    if (key in t && t[key] !== undefined && typeof t[key] !== 'boolean') return `${label}の文面の形式が不正です`;
  }
  if (typeof t.body_text === 'string' && t.body_text.length > 2000) return `${label}の本文は 2000 文字以内で指定してください`;
  return null;
}

/** デザインの中身（Flex）。作れないときは null */
export function designContents(flex: MessageDesignFlex | null | undefined): FlexContainer | null {
  if (!flex) return null;
  return resolveFlexContents({ template: flex.template, data: flex.data, flex_override: flex.flex_override ?? null });
}

/** デザイン 1 つの確認（保存できない理由 / null） */
export function validateDesignFlex(flex: MessageDesignFlex | null | undefined): string | null {
  if (!flex) return 'デザインがまだ作られていません。「デザインを編集」から作ってください';
  if (flex.template === 'scenario') return '分岐アンケートは使えません';
  const contents = designContents(flex);
  const err = validateFlexContents(contents);
  if (err) return err;
  if (hasBranchLinks(contents)) return '「押したら次のメッセージを送る」ボタンは使えません（URL を開くボタンにしてください）';
  if (payloadBytes(contents) > LINE_FLEX_MAX_JSON_BYTES) return 'デザインが大きすぎます（30KB まで）。パーツや画像を減らしてください';
  return null;
}

/**
 * 保存する形にする: 形を整え、「自由に作る」の種類は送信用メッセージを組み立てる。
 * 保存できない内容のときは error（どの種類かが分かる文）を返す
 */
export function prepareMessageDesigns(raw: unknown): { designs: StoreMessageDesigns; error: string | null } {
  const designs = normalizeMessageDesigns(raw);
  for (const { id, label, altText } of MESSAGE_DESIGN_KINDS) {
    const d = designs[id];
    if (!d) continue;
    if (d.simple !== undefined) {
      const err = validateSimpleTemplate(d.simple, label);
      if (err) return { designs, error: err };
    }
    if (d.mode !== 'flex') continue;
    const err = validateDesignFlex(d.flex);
    if (err) return { designs, error: `${label}: ${err}` };
    const contents = designContents(d.flex) as FlexContainer;
    d.payload = buildLinePayload((d.flex?.alt_text ?? '').trim() || altText, contents);
  }
  return { designs, error: null };
}

export type ResolvedDesign = { type: 'flex'; payload: Record<string, unknown> } | { type: 'simple'; template: ReminderTemplate | null };

interface DesignStore {
  reminder_template?: ReminderTemplate | null;
  follow_template?: ReminderTemplate | null;
  message_designs?: StoreMessageDesigns | null;
}

/** 送るときに使う文面を決める（Edge Function と同じ規則） */
export function resolveMessageDesign(store: DesignStore, kind: MessageDesignKind): ResolvedDesign {
  const designs = isObject(store.message_designs) ? (store.message_designs as StoreMessageDesigns) : {};
  const d = designs[kind];
  const mode = designModeOf(designs, kind);
  if (mode === 'inherit') return resolveMessageDesign(store, 'reminder');
  if (mode === 'flex' && isObject(d?.payload) && d?.payload?.type === 'flex') return { type: 'flex', payload: d.payload as Record<string, unknown> };
  if (kind === 'follow') return { type: 'simple', template: store.follow_template ?? null };
  if (kind === 'reminder') return { type: 'simple', template: store.reminder_template ?? null };
  // 当日・直前の「かんたん」: 個別の文面。まだ無ければ予約リマインダーの文面
  return { type: 'simple', template: isObject(d?.simple) ? (d?.simple as ReminderTemplate) : (store.reminder_template ?? null) };
}

// ---------------------------------------------------------------------------
// 差し込み
// ---------------------------------------------------------------------------

const PLACEHOLDER_RE = /\{(?:LINE名|お名前|予約日時|予約日|予約時間|メニュー名|担当スタッフ|店舗名)\}/;

function hasPlaceholder(v: unknown): boolean {
  return typeof v === 'string' && PLACEHOLDER_RE.test(v);
}
function textHasPlaceholder(node: Record<string, unknown>): boolean {
  if (hasPlaceholder(node.text)) return true;
  return Array.isArray(node.contents) && node.contents.some((s) => isObject(s) && hasPlaceholder(s.text));
}
/** 箱に残っても「見出し」としか読めないパーツか（差し込みの無い文字・区切り線・すき間） */
function isLabelPart(node: unknown): boolean {
  if (!isObject(node)) return false;
  if (node.type === 'separator' || node.type === 'filler' || node.type === 'spacer') return true;
  return node.type === 'text' && !textHasPlaceholder(node);
}

function fillAction(action: unknown, ctx: ReminderContext): unknown {
  if (!isObject(action)) return action;
  const out: Record<string, unknown> = { ...action };
  for (const key of ['label', 'text', 'displayText']) {
    if (typeof out[key] === 'string') out[key] = applyReminderPlaceholders(out[key] as string, ctx) || ' ';
  }
  return out;
}

/** パーツ 1 つに差し込む。null = 出さない */
function fillNode(node: unknown, ctx: ReminderContext, root: boolean): unknown | null {
  if (!isObject(node)) return node;
  const out: Record<string, unknown> = { ...node };
  if ('action' in out) out.action = fillAction(out.action, ctx);
  if (out.type === 'text') {
    const had = textHasPlaceholder(node);
    const text = typeof node.text === 'string' ? applyReminderPlaceholders(node.text, ctx) : node.text;
    if (Array.isArray(node.contents)) {
      const spans = node.contents
        .map((s) => (isObject(s) && typeof s.text === 'string' ? { ...s, text: applyReminderPlaceholders(s.text, ctx) } : s))
        .filter((s) => !isObject(s) || typeof s.text !== 'string' || s.text !== '');
      if (had && spans.every((s) => isObject(s) && typeof s.text === 'string' && s.text.trim() === '')) return null;
      out.contents = spans;
      out.text = typeof text === 'string' && text.trim() !== '' ? text : ' ';
      return out;
    }
    if (had && typeof text === 'string' && text.trim() === '') return null;
    out.text = text;
    return out;
  }
  if (out.type === 'box' && Array.isArray(node.contents)) {
    let dropped = false;
    const kept: Array<{ orig: unknown; filled: unknown }> = [];
    for (const child of node.contents) {
      const filled = fillNode(child, ctx, false);
      if (filled === null) dropped = true;
      else kept.push({ orig: child, filled });
    }
    // 差し込んだ結果が空で文字が消え、見出しの文字だけ（1 つまで）が残る箱は、箱ごと出さない（例: 「担当」の行）
    if (!root && dropped && kept.every((k) => isLabelPart(k.orig)) && kept.filter((k) => isObject(k.orig) && k.orig.type === 'text').length <= 1) return null;
    out.contents = kept.map((k) => k.filled);
    return out;
  }
  return out;
}

function fillBubble(bubble: unknown, ctx: ReminderContext): unknown {
  if (!isObject(bubble)) return bubble;
  const out: Record<string, unknown> = { ...bubble };
  for (const key of ['header', 'hero', 'body', 'footer']) {
    if (isObject(out[key])) out[key] = fillNode(out[key], ctx, true);
  }
  if ('action' in out) out.action = fillAction(out.action, ctx);
  return out;
}

/** 送信用メッセージ（type: flex）に、予約の内容を差し込む。元の値は書き換えない */
export function fillDesignPayload(payload: Record<string, unknown>, ctx: ReminderContext): Record<string, unknown> {
  const out: Record<string, unknown> = { ...payload };
  const alt = typeof payload.altText === 'string' ? applyReminderPlaceholders(payload.altText, ctx).trim() : '';
  out.altText = (alt || ALT_FALLBACK).slice(0, LINE_FLEX_ALT_TEXT_MAX);
  const c = payload.contents;
  if (isObject(c)) {
    out.contents = c.type === 'carousel' && Array.isArray(c.contents) ? { ...c, contents: c.contents.map((b) => fillBubble(b, ctx)) } : fillBubble(c, ctx);
  }
  return out;
}

// ---------------------------------------------------------------------------
// 「かんたん」の文面から、自由に作るデザインの出発点を作る
// ---------------------------------------------------------------------------

/** 差し込みの言葉をそのまま残すためのコンテキスト（差し込むと自分自身になる） */
function placeholderContext(daysBefore: number, beforeMinutes?: number): ReminderContext {
  return {
    storeName: '{店舗名}',
    daysBefore,
    beforeMinutes,
    lineDisplayName: '{LINE名}',
    customerName: '{お名前}',
    dateText: '{予約日時}',
    dateOnly: '{予約日}',
    timeOnly: '{予約時間}',
    menuText: '{メニュー名}',
    staffName: '{担当スタッフ}',
  };
}

export interface StarterOptions {
  daysBefore?: number; // 予約リマインダーの「何日前」
  beforeMinutes?: number; // 直前リマインダーの「何分前」
}

/**
 * いまの「かんたん」の文面と同じ見た目のカードを、差し込みの言葉入りの Flex として作る。
 * これを出発点に、編集画面で画像・ボタンなどを足していく
 */
export function buildStarterDesign(kind: MessageDesignKind, template: ReminderTemplate | null | undefined, opts: StarterOptions): MessageDesignFlex {
  const daysBefore = kind === 'reminder' ? Math.max(1, opts.daysBefore ?? 1) : 0;
  const beforeMinutes = kind === 'before_time' ? Math.max(1, opts.beforeMinutes ?? 60) : undefined;
  const ctx = placeholderContext(daysBefore, beforeMinutes);
  const defaults =
    kind === 'follow'
      ? { headerTitle: FOLLOW_DEFAULT_HEADER_TITLE, bodyText: FOLLOW_DEFAULT_BODY, footerText: FOLLOW_DEFAULT_FOOTER }
      : { headerTitle: defaultHeaderTitle(daysBefore, beforeMinutes), bodyText: defaultBodyLabel(daysBefore, beforeMinutes), footerText: REMINDER_DEFAULT_FOOTER };
  const c = resolveMessageContent(template, ctx, defaults);

  const row = (label: string, value: string, margin: string) => ({
    type: 'box',
    layout: 'vertical',
    margin,
    contents: [
      { type: 'text', text: label, color: '#666666', size: 'sm', weight: 'bold' },
      { type: 'text', text: value, wrap: true, size: 'sm', color: c.textColor, margin: 'xs' },
    ],
  });
  const body: unknown[] = [
    {
      type: 'text',
      text: c.bodyText || ' ',
      wrap: true,
      ...(c.isCustomBody ? { size: 'sm', color: c.textColor, margin: 'md' } : { weight: 'bold', size: 'lg', color: c.textColor, align: 'center', margin: 'md' }),
    },
  ];
  if (c.showDetails) {
    body.push({ type: 'separator', margin: 'lg', color: '#CCCCCC' });
    body.push({
      type: 'box',
      layout: 'vertical',
      margin: 'lg',
      contents: [
        row(kind === 'follow' ? '📅 前回のご予約' : '📅 日時', '{予約日時}', 'md'),
        row('📝 メニュー', '{メニュー名}', 'lg'),
        row('👤 担当', '{担当スタッフ}', 'lg'),
        row('👤 お名前', '{お名前}様', 'lg'),
      ],
    });
  }
  if (c.showFooter) {
    body.push({ type: 'separator', margin: 'xxl', color: '#CCCCCC' });
    body.push({ type: 'text', text: c.footerText || ' ', wrap: true, margin: 'xl', size: 'sm', align: 'center', color: '#474646' });
  }
  const contents: FlexContainer = {
    type: 'bubble',
    size: 'mega',
    header: {
      type: 'box',
      layout: 'vertical',
      contents: [
        { type: 'text', text: '{店舗名}', color: '#ffffff66', size: 'sm' },
        { type: 'text', text: c.headerTitle || ' ', color: '#ffffff', size: 'xl', weight: 'bold', wrap: true },
      ],
      paddingAll: '20px',
      backgroundColor: c.headerColor,
    },
    body: { type: 'box', layout: 'vertical', contents: body },
  };
  return {
    template: 'custom',
    data: {} as MessageDesignFlex['data'],
    flex_override: contents,
    alt_text: `${c.headerTitle}${c.isCustomBody ? '' : defaults.bodyText.replace(/\n/g, '')}`.slice(0, LINE_FLEX_ALT_TEXT_MAX),
  };
}
