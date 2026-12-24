/**
 * Flex Message の JSON を直接編集するときの確認（純粋ロジック）。
 * - 書き間違い（カンマ・括弧・引用符など）を「何行目のどのあたりか」と理由つきで返す
 * - JSON としては正しいが、LINE が受け付けない形（type の間違い・必要な項目の抜けなど）を、場所つきで返す
 * LINE の Flex Message の仕様のうち、はっきりしている決まりだけを見る（ここで通っても、LINE が断ることはある）
 */
import { LINE_FLEX_MAX_JSON_BYTES, payloadBytes, validateFlexContents } from '@/lib/line-flex-templates';

export interface FlexJsonSyntaxError {
  /** 何が間違っているか */
  message: string;
  /** どう直すか（あれば） */
  hint?: string;
  /** 文字の位置（0 始まり） */
  index: number;
  /** 行（1 始まり） */
  line: number;
  /** その行の中の位置（1 始まり） */
  column: number;
  /** 間違いのある行と、その前の行 */
  excerpt: Array<{ no: number; text: string; current: boolean }>;
}

export interface FlexSpecIssue {
  level: 'error' | 'warning';
  /** 場所（例: 2 枚目のカード › body › 上から 3 番目（button）） */
  where: string;
  message: string;
}

export type FlexJsonCheck =
  | { status: 'empty' }
  | { status: 'syntax'; error: FlexJsonSyntaxError }
  | { status: 'invalid'; issues: FlexSpecIssue[] }
  | { status: 'ok'; contents: Record<string, unknown>; warnings: FlexSpecIssue[]; summary: { bubbles: number; bytes: number } };

export const FLEX_SPEC_ISSUES_MAX = 30;

// ---------------------------------------------------------------------------
// 書き間違いの場所を探す
// ---------------------------------------------------------------------------

class Fail {
  constructor(
    public index: number,
    public message: string,
    public hint?: string
  ) {}
}

const WS = /[ \t\r\n]/;
const NUMBER = /-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?/y;
const WORD = /[A-Za-z_$][\w$]*/y;
const FULLWIDTH_SPACE = '　';
const FULLWIDTH_COLON = '：';
const FULLWIDTH_SYMBOLS = '，：｛｝［］';
const FANCY_QUOTES = '“”„‟‘’＂';

function lineOf(text: string, index: number): number {
  let line = 1;
  for (let i = 0; i < index && i < text.length; i++) if (text[i] === '\n') line++;
  return line;
}

/** JSON の書き間違いを探す。見つからなければ null */
function scanJson(text: string): Fail | null {
  let i = 0;
  const n = text.length;
  const ws = () => {
    while (i < n && WS.test(text[i])) i++;
  };
  /** いまの位置より前の、空白でない最後の文字の位置 */
  const lastSolid = () => {
    let k = i - 1;
    while (k > 0 && WS.test(text[k])) k--;
    return Math.max(0, k);
  };
  const unexpected = (fallback: string, hint?: string): never => {
    if (i >= n) throw new Fail(Math.max(0, n - 1), 'JSON が途中で終わっています', '閉じる括弧 } や ] が足りないことが多いです。コピーが途中で切れていないかも確かめてください');
    const ch = text[i];
    if (ch === FULLWIDTH_SPACE) throw new Fail(i, '全角スペースが入っています', '半角スペースに直すか、消してください');
    if (FANCY_QUOTES.includes(ch)) throw new Fail(i, '全角（または飾りつき）の引用符「' + ch + '」が使われています', '半角の " に直してください（メモ帳やチャットに貼ると、自動で変わってしまうことがあります）');
    if (ch === "'") throw new Fail(i, "文字を ' で囲んでいます", 'JSON では、半角の " で囲みます');
    if (ch === '/' && (text[i + 1] === '/' || text[i + 1] === '*')) throw new Fail(i, 'コメント（// や /* */）は JSON に書けません', 'コメントを消してください');
    if (FULLWIDTH_SYMBOLS.includes(ch)) throw new Fail(i, '全角の記号「' + ch + '」が使われています', '半角の記号に直してください');
    throw new Fail(i, fallback, hint);
  };

  const string = () => {
    const start = i;
    i++;
    for (;;) {
      if (i >= n) throw new Fail(start, '" が閉じられていません', 'この " に対応する、終わりの " を足してください');
      const ch = text[i];
      if (ch === '"') {
        i++;
        return;
      }
      if (ch === '\n') throw new Fail(start, '文字の途中で改行しています（終わりの " が無いか、文の中に改行が入っています）', '終わりの " を足してください。文の中で改行したいときは \\n と書きます');
      if (ch < ' ') throw new Fail(i, '文字の中に、タブなどの使えない文字が入っています', 'その文字を消してください（タブは \\t と書きます）');
      if (ch === '\\') {
        const next = text[i + 1];
        if (next === 'u') {
          if (!/^[0-9a-fA-F]{4}$/.test(text.slice(i + 2, i + 6))) throw new Fail(i, 'バックスラッシュと u のあとは、4 桁の英数字（16 進数）が必要です');
          i += 6;
          continue;
        }
        if (next === undefined || !'"\\/bfnrt'.includes(next)) throw new Fail(i, '\\ のあとに使えない文字があります', '\\ そのものを書きたいときは \\\\ と書きます');
        i += 2;
        continue;
      }
      i++;
    }
  };

  const value = (): void => {
    ws();
    if (i >= n) unexpected('');
    const ch = text[i];
    if (ch === '{') return object();
    if (ch === '[') return array();
    if (ch === '"') return string();
    if (ch === '-' || (ch >= '0' && ch <= '9')) {
      NUMBER.lastIndex = i;
      const m = NUMBER.exec(text);
      if (!m) throw new Fail(i, '数字の書き方が正しくありません');
      i += m[0].length;
      if (i < n && /[0-9]/.test(text[i])) throw new Fail(i - m[0].length, '数字の先頭に 0 は付けられません', '先頭の 0 を消すか、" で囲んで文字にしてください');
      return;
    }
    for (const lit of ['true', 'false', 'null']) {
      if (text.startsWith(lit, i) && !/[\w$]/.test(text[i + lit.length] ?? '')) {
        i += lit.length;
        return;
      }
    }
    WORD.lastIndex = i;
    const w = WORD.exec(text);
    if (w) {
      const word = w[0];
      if (/^(true|false|null)$/i.test(word)) throw new Fail(i, '「' + word + '」は小文字で書きます（true / false / null）');
      throw new Fail(i, '「' + word + '」が " で囲まれていません', '文字は "' + word + '" のように、半角の " で囲みます');
    }
    if (ch === ',') throw new Fail(i, 'カンマ「,」が余分にあります（値が入っていません）', 'カンマを 1 つ消してください');
    if (ch === '}' || ch === ']') throw new Fail(i, '値が入る所に「' + ch + '」があります', '「:」のあとの値が抜けていないか確かめてください');
    unexpected('値が入る所に、使えない文字「' + ch + '」があります');
  };

  const afterValue = (open: number, close: '}' | ']', commaAt: { at: number }): boolean => {
    ws();
    if (i >= n) {
      throw new Fail(open, lineOf(text, open) + ' 行目の「' + text[open] + '」が閉じられていません', '対応する「' + close + '」を足してください。コピーが途中で切れていないかも確かめてください');
    }
    const ch = text[i];
    if (ch === ',') {
      commaAt.at = i;
      i++;
      return true;
    }
    if (ch === close) {
      i++;
      return false;
    }
    if (ch === '}' || ch === ']') throw new Fail(i, '括弧の種類が合っていません（「' + text[open] + '」を「' + ch + '」で閉じています）', '「' + close + '」に直すか、括弧の数を確かめてください');
    if (ch === '"' || ch === '{' || ch === '[' || /[\w-]/.test(ch)) throw new Fail(lastSolid(), 'カンマ「,」が抜けています', 'この行の終わりに , を足してください');
    return unexpected('ここに使えない文字「' + ch + '」があります', 'カンマ「,」か「' + close + '」が入る所です');
  };

  function object(): void {
    const open = i;
    i++;
    ws();
    if (text[i] === '}') {
      i++;
      return;
    }
    const commaAt = { at: -1 };
    for (;;) {
      ws();
      if (i >= n) throw new Fail(open, lineOf(text, open) + ' 行目の「{」が閉じられていません', '対応する「}」を足してください。コピーが途中で切れていないかも確かめてください');
      if (text[i] !== '"') {
        if (text[i] === '}' && commaAt.at >= 0) throw new Fail(commaAt.at, '最後の項目のあとに、余分なカンマ「,」があります', 'このカンマを消してください');
        WORD.lastIndex = i;
        const w = WORD.exec(text);
        if (w) throw new Fail(i, '項目の名前「' + w[0] + '」が " で囲まれていません', '"' + w[0] + '" のように、半角の " で囲みます');
        unexpected('項目の名前（"type" など）が入る所に「' + text[i] + '」があります');
      }
      string();
      ws();
      if (text[i] !== ':') {
        if (i < n && (text[i] === '=' || text[i] === FULLWIDTH_COLON)) throw new Fail(i, '項目の名前のあとは、半角のコロン「:」です（いまは「' + text[i] + '」）');
        throw new Fail(lastSolid(), '項目の名前のあとのコロン「:」がありません', '"名前": 値 の形にしてください');
      }
      i++;
      value();
      if (!afterValue(open, '}', commaAt)) return;
    }
  }

  function array(): void {
    const open = i;
    i++;
    ws();
    if (text[i] === ']') {
      i++;
      return;
    }
    const commaAt = { at: -1 };
    for (;;) {
      ws();
      if (text[i] === ']' && commaAt.at >= 0) throw new Fail(commaAt.at, '最後の項目のあとに、余分なカンマ「,」があります', 'このカンマを消してください');
      if (i >= n) throw new Fail(open, lineOf(text, open) + ' 行目の「[」が閉じられていません', '対応する「]」を足してください。コピーが途中で切れていないかも確かめてください');
      value();
      if (!afterValue(open, ']', commaAt)) return;
    }
  }

  try {
    value();
    ws();
    if (i < n) {
      const ch = text[i];
      if (ch === ',') throw new Fail(i, 'いちばん最後に、余分なカンマ「,」があります', 'このカンマを消してください');
      if (ch === '}' || ch === ']') throw new Fail(i, '閉じる括弧「' + ch + '」が 1 つ多いです', 'この括弧を消すか、開く括弧の数を確かめてください');
      if (ch === '{' || ch === '[') throw new Fail(i, 'JSON が 2 つ続けて入っています', '貼り付けるのは 1 つだけにしてください（カードを並べたいときは carousel を使います）');
      unexpected('JSON の終わりのあとに、余分な文字「' + ch + '」があります', '余分な文字を消してください');
    }
    return null;
  } catch (e) {
    if (e instanceof Fail) return e;
    throw e;
  }
}

function toSyntaxError(text: string, fail: { index: number; message: string; hint?: string }): FlexJsonSyntaxError {
  const index = Math.min(Math.max(0, fail.index), Math.max(0, text.length - 1));
  const before = text.slice(0, index);
  const line = before.split('\n').length;
  const column = index - (before.lastIndexOf('\n') + 1) + 1;
  const lines = text.split('\n');
  const excerpt: FlexJsonSyntaxError['excerpt'] = [];
  for (let no = Math.max(1, line - 1); no <= Math.min(lines.length, line); no++) {
    excerpt.push({ no, text: lines[no - 1].replace(/\r$/, ''), current: no === line });
  }
  return { message: fail.message, hint: fail.hint, index, line, column, excerpt };
}

/** JSON の書き間違いの場所（書き間違いが無ければ null） */
export function findJsonSyntaxError(text: string): FlexJsonSyntaxError | null {
  const fail = scanJson(text);
  if (fail) return toSyntaxError(text, fail);
  try {
    JSON.parse(text);
    return null;
  } catch {
    // 自前の確認は通ったが、ブラウザが読めなかった（ふつうは起きない）
    return toSyntaxError(text, { index: 0, message: 'JSON として読み取れません', hint: 'カンマや括弧の抜けを確かめてください' });
  }
}

// ---------------------------------------------------------------------------
// LINE の決まり
// ---------------------------------------------------------------------------

const BUBBLE_SIZES = ['nano', 'micro', 'deca', 'hecto', 'kilo', 'mega', 'giga'];
const BOX_LAYOUTS = ['horizontal', 'vertical', 'baseline'];
const COMPONENT_TYPES = ['box', 'button', 'image', 'video', 'icon', 'text', 'span', 'separator', 'filler', 'spacer'];
const ACTION_TYPES = ['uri', 'message', 'postback', 'datetimepicker', 'clipboard'];
const BLOCK_LABELS: Record<string, string> = { header: 'header（上の帯）', hero: 'hero（上の画像）', body: 'body（本文）', footer: 'footer（下のボタンの所）' };
const COLOR_KEYS = ['color', 'backgroundColor', 'borderColor', 'endColor', 'startColor', 'centerColor'];
const COLOR = /^#[0-9a-fA-F]{6}(?:[0-9a-fA-F]{2})?$/;
const HTTPS = /^https:\/\/\S+$/i;
/** ボタンのリンク先（https / http / tel / line / mailto と、このシステムの「次のメッセージを送る」の書き方） */
const ACTION_URI = /^(?:https?:\/\/\S+|tel:\S+|line:\/\/\S+|mailto:\S+|next:\S+|choice:\S+)$/i;

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => !!v && typeof v === 'object' && !Array.isArray(v);
const show = (v: unknown): string => (typeof v === 'string' ? v : JSON.stringify(v) ?? String(v)).slice(0, 30);

function componentName(node: Obj): string {
  const type = typeof node.type === 'string' ? node.type : '?';
  const text = type === 'text' && typeof node.text === 'string' ? node.text : type === 'button' && isObj(node.action) && typeof node.action.label === 'string' ? node.action.label : '';
  const short = text.replace(/\s+/g, ' ').trim().slice(0, 12);
  return short ? type + '「' + short + '」' : type;
}

/** JSON としては正しい Flex（bubble / carousel）を、LINE の決まりに照らして確かめる */
export function checkFlexSpec(contents: unknown): FlexSpecIssue[] {
  const issues: FlexSpecIssue[] = [];
  const add = (level: FlexSpecIssue['level'], where: string[], message: string) => {
    if (issues.length < FLEX_SPEC_ISSUES_MAX) issues.push({ level, where: where.join(' › ') || '全体', message });
  };
  if (!isObj(contents)) return issues;

  const checkColors = (node: Obj, where: string[]) => {
    for (const key of COLOR_KEYS) {
      const v = node[key];
      if (v === undefined || v === null) continue;
      if (typeof v !== 'string' || !COLOR.test(v)) add('error', where, key + ' は #RRGGBB の形（例: #06C755）にしてください（いまは「' + show(v) + '」）');
    }
  };

  const checkAction = (action: unknown, where: string[], needLabel: boolean) => {
    if (!isObj(action)) {
      add('error', where, 'action は { } で囲んだ形にしてください');
      return;
    }
    const type = action.type;
    if (typeof type !== 'string' || !ACTION_TYPES.includes(type)) {
      add('error', where, 'action の type は ' + ACTION_TYPES.join(' / ') + ' のどれかにしてください（いまは「' + show(type ?? 'なし') + '」）');
      return;
    }
    if (needLabel && (typeof action.label !== 'string' || !action.label.trim())) add('error', where, 'ボタンの文字（action の label）が入っていません');
    if (type === 'uri') {
      if (typeof action.uri !== 'string' || !action.uri.trim()) add('error', where, 'リンク先（action の uri）が入っていません');
      else if (!ACTION_URI.test(action.uri.trim())) add('error', where, 'リンク先（uri）は https:// か tel: で始めてください（いまは「' + show(action.uri) + '」）');
    } else if (type === 'message') {
      if (typeof action.text !== 'string' || !action.text.trim()) add('error', where, '送る文字（action の text）が入っていません');
    } else if (type === 'postback') {
      if (typeof action.data !== 'string' || !action.data) add('error', where, 'action の data が入っていません');
      else if (action.data.length > 300) add('error', where, 'action の data は 300 文字までです');
    } else if (type === 'clipboard') {
      if (typeof action.clipboardText !== 'string' || !action.clipboardText) add('error', where, 'コピーする文字（action の clipboardText）が入っていません');
    }
  };

  const checkUrl = (node: Obj, key: string, where: string[], label: string) => {
    const v = node[key];
    if (typeof v !== 'string' || !v.trim()) add('error', where, label + '（' + key + '）が入っていません');
    else if (!HTTPS.test(v.trim())) add('error', where, label + '（' + key + '）は https:// で始まる URL にしてください（いまは「' + show(v) + '」）');
    else if (v.length > 2000) add('error', where, label + '（' + key + '）は 2000 文字までです');
  };

  const checkComponent = (node: unknown, where: string[], parent: 'block' | 'hero' | 'horizontal' | 'vertical' | 'baseline') => {
    if (!isObj(node)) {
      add('error', where, 'パーツは { } で囲んだ形にしてください（いまは「' + show(node) + '」）');
      return;
    }
    const type = node.type;
    if (typeof type !== 'string') {
      add('error', where, 'type がありません（box / text / button / image などを入れてください）');
      return;
    }
    if (!COMPONENT_TYPES.includes(type)) {
      add('error', where, 'type「' + show(type) + '」は使えません（' + COMPONENT_TYPES.filter((t) => t !== 'spacer').join(' / ') + ' のどれか）');
      return;
    }
    checkColors(node, where);
    if (node.action !== undefined && type !== 'button') checkAction(node.action, where, false);
    if (type === 'video' && parent !== 'hero') add('error', where, 'video は hero（上の画像の所）にだけ置けます');
    if (type === 'span') add('error', where, 'span は text の contents の中にだけ置けます');
    if (type === 'icon' && parent !== 'baseline') add('error', where, 'icon は、layout が baseline の box の中にだけ置けます');
    if (parent === 'baseline' && !['icon', 'text', 'filler', 'spacer', 'span'].includes(type)) add('error', where, 'layout が baseline の box には、text / icon / filler だけ入れられます（いまは ' + type + '）');

    switch (type) {
      case 'box': {
        const layout = node.layout;
        if (typeof layout !== 'string' || !BOX_LAYOUTS.includes(layout)) add('error', where, 'box の layout は ' + BOX_LAYOUTS.join(' / ') + ' のどれかにしてください（いまは「' + show(layout ?? 'なし') + '」）');
        if (!Array.isArray(node.contents)) {
          add('error', where, 'box の contents は [ ] で囲んだ並びにしてください' + (node.contents === undefined ? '（contents がありません）' : ''));
          break;
        }
        const inner = layout === 'baseline' ? 'baseline' : layout === 'horizontal' ? 'horizontal' : 'vertical';
        node.contents.forEach((child, idx) => {
          const pos = (inner === 'vertical' ? '上から ' : '左から ') + (idx + 1) + ' 番目（' + (isObj(child) ? componentName(child) : '?') + '）';
          checkComponent(child, [...where, pos], inner);
        });
        break;
      }
      case 'text': {
        const spans = Array.isArray(node.contents) ? node.contents : null;
        if (node.text !== undefined && typeof node.text !== 'string') add('error', where, 'text は " で囲んだ文字にしてください（数字のままでは送れません。いまは ' + show(node.text) + '）');
        else if ((typeof node.text !== 'string' || node.text.length === 0) && !(spans && spans.length > 0)) add('error', where, '文字（text）が空です。LINE は、空の文字を受け付けません');
        spans?.forEach((s, idx) => {
          const w = [...where, idx + 1 + ' つ目の span'];
          if (!isObj(s) || s.type !== 'span') add('error', w, 'text の contents には span だけ入れられます');
          else {
            if (typeof s.text !== 'string') add('error', w, 'span の text は " で囲んだ文字にしてください');
            checkColors(s, w);
          }
        });
        break;
      }
      case 'button': {
        if (node.action === undefined) add('error', where, 'ボタンに action（押したときの動き）がありません');
        else checkAction(node.action, where, true);
        if (node.style !== undefined && !['primary', 'secondary', 'link'].includes(String(node.style))) add('error', where, 'button の style は primary / secondary / link のどれかにしてください（いまは「' + show(node.style) + '」）');
        if (node.height !== undefined && !['sm', 'md'].includes(String(node.height))) add('error', where, 'button の height は sm / md のどちらかにしてください（いまは「' + show(node.height) + '」）');
        break;
      }
      case 'image':
        checkUrl(node, 'url', where, '画像の URL');
        break;
      case 'icon':
        checkUrl(node, 'url', where, 'アイコンの URL');
        break;
      case 'video':
        checkUrl(node, 'url', where, '動画の URL');
        checkUrl(node, 'previewUrl', where, '動画のサムネイル画像');
        if (!isObj(node.altContent)) add('error', where, 'video には altContent（動画を出せない端末で見せる画像など）が必要です');
        else checkComponent(node.altContent, [...where, 'altContent'], 'hero');
        break;
      default:
        break;
    }
  };

  const checkBubble = (bubble: Obj, where: string[]) => {
    if (bubble.size !== undefined && !BUBBLE_SIZES.includes(String(bubble.size))) add('error', where, 'size は ' + BUBBLE_SIZES.join(' / ') + ' のどれかにしてください（いまは「' + show(bubble.size) + '」）');
    let blocks = 0;
    for (const key of ['header', 'hero', 'body', 'footer']) {
      const block = bubble[key];
      if (block === undefined || block === null) continue;
      blocks++;
      const w = [...where, BLOCK_LABELS[key]];
      if (!isObj(block)) {
        add('error', w, key + ' は { } で囲んだ形にしてください');
        continue;
      }
      if (key === 'hero') {
        if (!['box', 'image', 'video'].includes(String(block.type))) add('error', w, 'hero の type は image / box / video のどれかにしてください（いまは「' + show(block.type ?? 'なし') + '」）');
        else checkComponent(block, w, 'hero');
      } else if (block.type !== 'box') {
        add('error', w, key + ' の type は box にしてください（いまは「' + show(block.type ?? 'なし') + '」）。文字やボタンは、box の contents の中に入れます');
      } else {
        checkComponent(block, w, 'block');
      }
    }
    if (blocks === 0) add('warning', where, 'カードの中身（header / hero / body / footer）がありません');
    if ('contents' in bubble) add('error', where, 'bubble に contents は書けません。中身は body などの中に入れます（例: "body": { "type": "box", "layout": "vertical", "contents": [ … ] }）');
  };

  if (contents.type === 'carousel') {
    const list = Array.isArray(contents.contents) ? contents.contents : [];
    list.forEach((b, idx) => {
      if (isObj(b) && b.type === 'bubble') checkBubble(b, [idx + 1 + ' 枚目のカード']);
    });
  } else if (contents.type === 'bubble') {
    checkBubble(contents, []);
  }

  const bytes = payloadBytes(contents);
  if (bytes > LINE_FLEX_MAX_JSON_BYTES) add('warning', [], '大きすぎます（' + Math.round(bytes / 1024) + 'KB。LINE の上限は ' + LINE_FLEX_MAX_JSON_BYTES / 1024 + 'KB）。カードや文章を減らしてください');
  return issues;
}

/** いちばん外側の形の間違いを、貼り付けたものに合わせた言葉で返す（問題なければ null） */
function describeShapeError(parsed: unknown): string | null {
  if (Array.isArray(parsed)) {
    const bubbles = parsed.length > 0 && parsed.every((x) => isObj(x) && x.type === 'bubble');
    return bubbles
      ? 'いちばん外側が [ ] になっています。カードを並べるときは { "type": "carousel", "contents": [ … ] } の形で囲んでください'
      : 'いちばん外側が [ ] になっています。{ で始まる bubble か carousel を貼り付けてください';
  }
  if (!isObj(parsed)) return 'Flex Message の JSON ではありません。{ で始まる bubble か carousel を貼り付けてください';
  if (Array.isArray(parsed.messages)) return 'messages から始まる JSON（送信の命令の全体）が貼り付けられています。その中の、type が bubble か carousel の部分だけを貼り付けてください';
  const type = parsed.type;
  if (type === undefined) return 'いちばん外側に "type" がありません。"type": "bubble" か "type": "carousel" で始めてください';
  if (type === 'flex') return '"type": "flex" の中に contents がありません。contents に bubble か carousel を入れてください';
  if (typeof type === 'string' && ['text', 'image', 'video', 'sticker', 'template', 'audio', 'location', 'imagemap'].includes(type)) {
    return 'これは Flex Message ではなく、ふつうの「' + type + '」メッセージの JSON です。Flex Message（type が bubble か carousel）を貼り付けてください';
  }
  if (typeof type === 'string' && COMPONENT_TYPES.includes(type)) {
    return 'いちばん外側が「' + type + '」になっています。bubble の中（"body" など）に入れてください（例: { "type": "bubble", "body": { … } }）';
  }
  return null;
}

/** JSON の欄に入れた文字を確かめる（書き間違い → いちばん外側の形 → LINE の決まり の順） */
export function checkFlexJsonText(text: string): FlexJsonCheck {
  if (!text.trim()) return { status: 'empty' };
  const syntax = findJsonSyntaxError(text);
  if (syntax) return { status: 'syntax', error: syntax };
  let parsed: unknown = JSON.parse(text);
  // { type: 'flex', altText, contents } ごと貼られたら contents を使う
  if (isObj(parsed) && parsed.type === 'flex' && isObj(parsed.contents)) parsed = parsed.contents;
  const shape = describeShapeError(parsed) ?? validateFlexContents(parsed);
  if (shape) return { status: 'invalid', issues: [{ level: 'error', where: '全体', message: shape }] };
  const contents = parsed as Record<string, unknown>;
  const issues = checkFlexSpec(contents);
  if (issues.some((x) => x.level === 'error')) return { status: 'invalid', issues };
  const bubbles = contents.type === 'carousel' && Array.isArray(contents.contents) ? contents.contents.length : 1;
  return { status: 'ok', contents, warnings: issues, summary: { bubbles, bytes: payloadBytes(contents) } };
}

/** 場所つきの 1 行にする */
export function describeFlexSpecIssue(issue: FlexSpecIssue): string {
  return (issue.where === '全体' ? '' : issue.where + ': ') + issue.message;
}

/** 保存を止めるときに出す 1 行（問題なければ null） */
export function flexJsonCheckMessage(check: FlexJsonCheck): string | null {
  if (check.status === 'syntax') return 'JSON として読み取れません（' + check.error.line + ' 行目: ' + check.error.message + '）';
  if (check.status === 'invalid') {
    const errors = check.issues.filter((x) => x.level === 'error');
    const first = errors[0] ?? check.issues[0];
    return describeFlexSpecIssue(first) + (errors.length > 1 ? '（ほか ' + (errors.length - 1) + ' 件）' : '');
  }
  return null;
}
