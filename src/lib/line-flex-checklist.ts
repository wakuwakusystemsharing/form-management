/**
 * LINE メッセージの編集画面の「設定漏れ」の一覧（純粋ロジック）。
 * error = このままでは保存できない / warning = 保存はできるが、設定漏れかもしれない
 */
import type { LineFlexItem, LineFlexTemplate, LineFlexTemplateData } from '@/types/line-flex';
import type { ScenarioData } from '@/types/line-flex';
import { checkFlexSpec, describeFlexSpecIssue } from '@/lib/flex-json-check';
import { LINE_FLEX_ATTACH_MAX } from '@/lib/line-flex-items';
import { validateScenario } from '@/lib/line-flex-scenario';
import { isFlexActionUrl, LINE_FLEX_KEYWORD_LEN_MAX, LINE_FLEX_KEYWORD_MAX, LINE_FLEX_RESERVED_KEYWORDS } from '@/lib/line-flex-templates';

/** 押したときに移動する入力欄 */
export type ChecklistTarget = 'name' | 'content' | 'json' | 'items' | 'send' | 'quick' | 'alt' | 'other';

export interface ChecklistItem {
  key: string;
  level: 'error' | 'warning';
  message: string;
  target: ChecklistTarget;
}

/** 同じ店舗のほかの LINE メッセージ（キーワードの重なり・このメッセージを使っているかを見る） */
export interface ChecklistOther {
  id: string;
  name: string;
  keywords?: string[];
  items?: LineFlexItem[];
  quick_replies?: Array<{ action?: string; message_id?: string }> | null;
}

export interface ChecklistInput {
  /** リマインダー・フォローのデザインを作る画面（名前・送り方が無い） */
  design: boolean;
  selfId: string;
  name: string;
  /** Flex Message なし（テキストなどだけを送る） */
  noFlex: boolean;
  template: LineFlexTemplate;
  data: LineFlexTemplateData;
  /** 自由編集・JSON の直接編集の内容があるか */
  hasOverride: boolean;
  /** いまの Flex（テンプレートか自由編集から作ったもの） */
  contents: unknown;
  contentsError: string | null;
  jsonError: string | null;
  designError?: string | null;
  altText: string;
  items: LineFlexItem[];
  itemsError: string | null;
  /** 追加の Flex（JSON）の欄のエラー */
  itemJsonError: string | null;
  quickRepliesError: string | null;
  /** 入力欄に書いたままのキーワード */
  keywordsText: string;
  /** 実際に登録されるキーワード */
  keywords: string[];
  attachConfirm: boolean;
  attachReminder: boolean;
  attachFollow: boolean;
  sendOnFollow: boolean;
  enabled: boolean;
  others: ChecklistOther[];
}

const HIDDEN_BUTTON_NOTES_MAX = 3;
const SPEC_NOTES_MAX = 2;

/** テンプレートの入力のうち、「文字はあるのにリンク先が無い」などで出なくなるボタンを探す */
export function findHiddenTemplateButtons(data: unknown): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  const push = (message: string) => {
    if (!seen.has(message)) {
      seen.add(message);
      out.push(message);
    }
  };
  const pair = (label: unknown, url: unknown) => {
    const l = typeof label === 'string' ? label.trim() : '';
    const u = typeof url === 'string' ? url.trim() : '';
    if (l && !u) push('ボタン「' + l + '」のリンク先が入っていません（このボタンは表示されません）');
    else if (l && !isFlexActionUrl(u)) push('ボタン「' + l + '」のリンク先が正しくありません（https:// か tel: で始めてください。このボタンは表示されません）');
    else if (!l && u) push('リンク先だけが入っていて、文字の無いボタンがあります（このボタンは表示されません）');
  };
  const walk = (node: unknown, depth: number) => {
    if (!node || typeof node !== 'object' || depth > 8) return;
    if (Array.isArray(node)) {
      for (const child of node) walk(child, depth + 1);
      return;
    }
    const obj = node as Record<string, unknown>;
    if ('label' in obj && 'url' in obj) pair(obj.label, obj.url);
    if ('button_label' in obj && 'button_url' in obj && typeof obj.button_url === 'string' && obj.button_url.trim() !== '') pair(obj.button_label, obj.button_url);
    for (const value of Object.values(obj)) walk(value, depth + 1);
  };
  walk(data, 0);
  return out;
}

function rawKeywordCount(text: string): number {
  const seen = new Set<string>();
  for (const part of text.split(/[\n,、，]/)) {
    const k = part.trim().toLowerCase();
    if (k) seen.add(k);
  }
  return seen.size;
}

export function buildLineFlexChecklist(input: ChecklistInput): ChecklistItem[] {
  const out: ChecklistItem[] = [];
  const error = (key: string, target: ChecklistTarget, message: string) => out.push({ key, level: 'error', target, message });
  const warn = (key: string, target: ChecklistTarget, message: string) => out.push({ key, level: 'warning', target, message });
  const { design, noFlex } = input;

  // ---- このままでは保存できないもの ----
  if (!design && !input.name.trim()) error('name', 'name', '「管理用の名前」が入っていません');
  let flexBroken = false;
  if (!noFlex) {
    if (input.jsonError) {
      flexBroken = true;
      error('json', 'json', 'JSON に間違いがあります: ' + input.jsonError);
    } else if (input.contentsError) {
      flexBroken = true;
      if (input.template === 'custom' && !input.hasOverride) error('json-empty', 'json', 'Flex Message の JSON がまだ入っていません');
      else error('contents', 'content', input.contentsError);
    } else if (input.template === 'scenario' && !input.hasOverride) {
      const scenarioError = validateScenario(input.data as ScenarioData, new Set(input.others.filter((o) => o.id !== input.selfId).map((o) => o.id)));
      if (scenarioError) error('scenario', 'content', scenarioError);
    }
    if (design && input.designError && !flexBroken) error('design', 'content', input.designError);
    if (!design && !input.altText.trim()) error('alt', 'alt', '「通知・トーク一覧に出る文（代替テキスト）」が入っていません');
  }
  if (design) {
    appendFlexNotes(input, flexBroken, warn);
    return out;
  }
  if (input.itemJsonError) error('item-json', 'items', '送る内容の並びの Flex（JSON）: ' + input.itemJsonError);
  else if (input.itemsError) error('items', 'items', '送る内容の並び: ' + input.itemsError);
  if (input.quickRepliesError) error('quick', 'quick', input.quickRepliesError);
  const reserved = input.keywords.find((k) => LINE_FLEX_RESERVED_KEYWORDS.includes(k));
  if (reserved) error('keyword-reserved', 'send', 'キーワード「' + reserved + '」は、システムが使う言葉のため登録できません');
  for (const other of input.others) {
    if (other.id === input.selfId) continue;
    const hit = input.keywords.find((k) => (other.keywords ?? []).some((x) => x.toLowerCase() === k.toLowerCase()));
    if (hit) {
      error('keyword-conflict', 'send', 'キーワード「' + hit + '」は、「' + other.name + '」で使われています');
      break;
    }
  }

  // ---- 保存はできるが、設定漏れかもしれないもの ----
  appendFlexNotes(input, flexBroken, warn);
  const attached = input.attachConfirm || input.attachReminder || input.attachFollow;
  if (input.keywords.length === 0 && !attached && !input.sendOnFollow) {
    const usedBy = input.others.find(
      (o) =>
        o.id !== input.selfId &&
        ((o.items ?? []).some((it) => it.type === 'ref' && it.message_id === input.selfId) || (o.quick_replies ?? []).some((b) => b.action === 'next' && b.message_id === input.selfId))
    );
    if (!usedBy) {
      warn('no-trigger', 'send', '「送り方」が 1 つも設定されていません（キーワード・あいさつメッセージ・自動メッセージに添える）。配信・リッチメニュー・ほかのメッセージのボタンから使うとき以外は、お客様に送られません');
    }
  }
  if (rawKeywordCount(input.keywordsText) > input.keywords.length) {
    warn('keyword-dropped', 'send', '登録されないキーワードがあります（1 つ ' + LINE_FLEX_KEYWORD_LEN_MAX + ' 文字まで・' + LINE_FLEX_KEYWORD_MAX + ' 個まで）。入力欄の下に出ている言葉だけが登録されます');
  }
  if (attached && input.items.length > LINE_FLEX_ATTACH_MAX) {
    warn('attach-over', 'items', '自動メッセージに添えるときは、先頭の ' + LINE_FLEX_ATTACH_MAX + ' 通までが送られます（いまは ' + input.items.length + ' 通）');
  }
  if (!input.enabled) warn('disabled', 'other', '「有効」が OFF です（キーワード応答・あいさつメッセージ・自動メッセージへの差し込みは止まります）');
  return out;
}

function appendFlexNotes(input: ChecklistInput, flexBroken: boolean, warn: (key: string, target: ChecklistTarget, message: string) => void): void {
  if (input.noFlex || flexBroken) return;
  // テンプレートの入力のままのとき: 出なくなるボタン
  if (!input.hasOverride && input.template !== 'custom' && input.template !== 'scenario') {
    findHiddenTemplateButtons(input.data)
      .slice(0, HIDDEN_BUTTON_NOTES_MAX)
      .forEach((message, i) => warn('button-' + i, 'content', message));
  }
  // 自由編集・JSON の内容: LINE が受け付けない形になっていないか
  const issues = checkFlexSpec(input.contents);
  issues.slice(0, SPEC_NOTES_MAX).forEach((issue, i) => {
    warn('spec-' + i, input.hasOverride ? 'json' : 'content', (issue.level === 'error' ? 'LINE で送れないおそれがあります — ' : '') + describeFlexSpecIssue(issue));
  });
  if (issues.length > SPEC_NOTES_MAX) warn('spec-more', input.hasOverride ? 'json' : 'content', 'ほかにも ' + (issues.length - SPEC_NOTES_MAX) + ' 件あります（「JSON を開く」で確かめられます）');
}

/** 一覧を、保存できない理由と、念のための注意に分ける */
export function splitChecklist(items: ChecklistItem[]): { errors: ChecklistItem[]; warnings: ChecklistItem[] } {
  return { errors: items.filter((x) => x.level === 'error'), warnings: items.filter((x) => x.level === 'warning') };
}
