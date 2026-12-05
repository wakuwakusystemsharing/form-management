/**
 * ヒアリングシート: リッチメニュー（純粋ロジック）
 *
 * - 入力の形（RichMenuHearingData）は「最低限」= 名前・大きさ・ボタンの並びの型・ボタンごとの「書く言葉」と「押したときの動き」
 * - 取り込むと、リッチメニューの下書きができる（buildRichMenuInputFromHearing）。画像は入れない・公式 LINE には反映しない
 * - 「予約フォームを開く」は、シートではフォームの名前を文字で書く（入力の画面にフォームの一覧を出さないため）。
 *   取り込むときに、構築する人がその店舗のフォームを選ぶ（guessRichMenuFormIds が名前から候補を選んでおく）
 * - 入力の画面は店舗の担当者にも見える（社内向けの言い方・ほかの店舗の話は書かない）
 */
import type { RichMenuHearingButton, RichMenuHearingData } from '@/types/hearing';
import { applyRichMenuLayout, DEFAULT_CHAT_BAR_TEXT, isRichMenuUri, layoutsForSize, RICH_MENU_KEYWORDS, RICH_MENU_LIMITS, type RichMenuAction, type RichMenuInput, type RichMenuLayout, type RichMenuSize } from '@/lib/line-rich-menu';

export const RICHMENU_HEARING_LIMITS = { label: 40, value: 300, text: 1000, memo: 3000 } as const;

export const RICHMENU_HEARING_ACTIONS: Array<{ id: RichMenuHearingButton['action']; label: string; valueLabel: string; placeholder: string }> = [
  { id: 'form', label: '予約フォームを開く', valueLabel: 'どのフォームか（名前）', placeholder: '例: カットの予約フォーム' },
  { id: 'uri', label: 'ホームページなどの URL を開く', valueLabel: '開く URL', placeholder: 'https://' },
  { id: 'tel', label: '電話をかける', valueLabel: '電話番号', placeholder: '例: 03-1234-5678' },
  { id: 'keyword', label: '予約の確認・変更などを返す', valueLabel: '返す内容', placeholder: '' },
  { id: 'message', label: '決まった文字を送る', valueLabel: '送る文字', placeholder: '例: クーポン' },
  { id: 'reply', label: '決まった文章を返す', valueLabel: '返す文章', placeholder: '例: 営業時間は 10:00〜19:00 です' },
  { id: 'none', label: '何もしない（飾り）', valueLabel: '', placeholder: '' },
];

export const RICHMENU_IMAGE_BY: Array<{ id: RichMenuHearingData['image_by']; label: string }> = [
  { id: 'us', label: 'こちらで作る' },
  { id: 'store', label: '店舗が用意する' },
  { id: 'undecided', label: 'まだ決めていない' },
];

/** 「あとで確認」を付けられる欄 */
export const RICHMENU_PENDING_ITEMS: Record<string, string> = {
  richmenu_menu: 'メニューの名前・形',
  richmenu_buttons: 'ボタン',
  richmenu_image: '画像',
};

const str = (v: unknown, max: number): string => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const text = (v: unknown, max: number): string => (typeof v === 'string' ? v.replace(/\r\n/g, '\n').slice(0, max) : '');
const obj = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {});

/** その大きさで、最初に選んでおく型（大 = 6 分割 / 小 = 3 分割） */
export const defaultRichMenuLayoutId = (size: RichMenuSize): string => (size === 'large' ? 'l6' : 'c3');

export function richMenuLayoutOf(size: RichMenuSize, layoutId: string): RichMenuLayout {
  const list = layoutsForSize(size);
  return list.find((l) => l.id === layoutId) || list.find((l) => l.id === defaultRichMenuLayoutId(size)) || list[0];
}

export const emptyRichMenuButton = (): RichMenuHearingButton => ({ label: '', action: 'none', value: '' });

/** ボタンの数を、型の数に合わせる（足りないぶんは空のボタン。多いぶんは捨てる） */
export function fitRichMenuButtons(buttons: RichMenuHearingButton[], count: number): RichMenuHearingButton[] {
  return Array.from({ length: count }, (_, i) => buttons[i] || emptyRichMenuButton());
}

export function defaultRichMenuHearing(): RichMenuHearingData {
  const size: RichMenuSize = 'large';
  const layout = richMenuLayoutOf(size, defaultRichMenuLayoutId(size));
  return { name: '', size, layout_id: layout.id, buttons: fitRichMenuButtons([], layout.rects.length), chat_bar_text: '', open_by_default: true, image_by: 'undecided', image_note: '', memo: '' };
}

function normalizeButton(raw: unknown): RichMenuHearingButton {
  const r = obj(raw);
  const action = RICHMENU_HEARING_ACTIONS.some((a) => a.id === r.action) ? (r.action as RichMenuHearingButton['action']) : 'none';
  let value = action === 'none' ? '' : str(r.value, RICHMENU_HEARING_LIMITS.value);
  // 予約の確認などは、決まった言葉から選ぶ（それ以外は、いちばん上の言葉にする）
  if (action === 'keyword' && !RICH_MENU_KEYWORDS.some((k) => k.text === value)) value = RICH_MENU_KEYWORDS[0].text;
  return { label: str(r.label, RICHMENU_HEARING_LIMITS.label), action, value };
}

export function normalizeRichMenuHearing(raw: unknown): RichMenuHearingData {
  const r = obj(raw);
  const size: RichMenuSize = r.size === 'small' ? 'small' : 'large';
  const layout = richMenuLayoutOf(size, typeof r.layout_id === 'string' ? r.layout_id : '');
  const buttons = (Array.isArray(r.buttons) ? r.buttons : []).slice(0, RICH_MENU_LIMITS.areasMax).map(normalizeButton);
  return {
    name: str(r.name, RICH_MENU_LIMITS.nameMax),
    size,
    layout_id: layout.id,
    buttons: fitRichMenuButtons(buttons, layout.rects.length),
    chat_bar_text: [...str(r.chat_bar_text, 40)].slice(0, RICH_MENU_LIMITS.chatBarTextMax).join(''),
    open_by_default: r.open_by_default !== false,
    image_by: RICHMENU_IMAGE_BY.some((x) => x.id === r.image_by) ? (r.image_by as RichMenuHearingData['image_by']) : 'undecided',
    image_note: text(r.image_note, RICHMENU_HEARING_LIMITS.text),
    memo: text(r.memo, RICHMENU_HEARING_LIMITS.memo),
  };
}

/** 電話番号 → tel: の形（数字・+・- だけにする。3 文字より短ければ空） */
export function richMenuTelUri(value: string): string {
  const digits = value.replace(/[０-９]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0)).replace(/[ー－‐−]/g, '-').replace(/[^0-9+\-]/g, '');
  return digits.length >= 3 && digits.length <= 20 ? `tel:${digits}` : '';
}

/** ボタン 1 つの足りない所（無ければ null） */
function buttonError(b: RichMenuHearingButton, n: number): string | null {
  if (b.action === 'none') return null;
  if (!b.value) return `ボタン ${n}: ${RICHMENU_HEARING_ACTIONS.find((a) => a.id === b.action)?.valueLabel || '内容'}を入れてください`;
  if (b.action === 'uri' && !/^https?:\/\/[^\s]+$/i.test(b.value)) return `ボタン ${n}: URL は https:// で始まるものを入れてください`;
  if (b.action === 'uri' && !isRichMenuUri(b.value)) return `ボタン ${n}: URL の形が正しくありません`;
  if (b.action === 'tel' && !richMenuTelUri(b.value)) return `ボタン ${n}: 電話番号を数字で入れてください`;
  if (b.action === 'message' && b.value.length > RICH_MENU_LIMITS.messageTextMax) return `ボタン ${n}: 送る文字が長すぎます（${RICH_MENU_LIMITS.messageTextMax} 文字まで）`;
  return null;
}

/**
 * 構築する人へ渡すのに足りない所（無ければ空）。「あとで確認」を付けた欄は、足りなくても通す。
 * ただし、形のおかしい URL・電話番号は、あとで確認でも通さない（その内容では下書きを保存できないため）
 */
export function validateRichMenuHearing(data: RichMenuHearingData, pending: string[] = []): string[] {
  const errors: string[] = [];
  const later = (key: string) => pending.includes(key);
  if (!data.name && !later('richmenu_menu')) errors.push('メニューの名前を入れてください');
  const active = data.buttons.filter((b) => b.action !== 'none');
  if (active.length === 0 && !later('richmenu_buttons')) errors.push('押したときの動きを、1 つ以上のボタンに入れてください');
  data.buttons.forEach((b, i) => {
    const e = buttonError(b, i + 1);
    if (!e) return;
    // 「内容が空」は、あとで確認なら通す。形のおかしい値は通さない
    if (!b.value && later('richmenu_buttons')) return;
    errors.push(e);
  });
  return errors;
}

/** シートのボタン → リッチメニューのボタンの動き（form は、取り込むときに選んだフォームの ID を入れる） */
function toAction(b: RichMenuHearingButton, formId: string): RichMenuAction {
  if (b.action === 'form') return { type: 'form', form_id: formId };
  if (b.action === 'uri' && b.value) return { type: 'uri', uri: b.value };
  if (b.action === 'tel' && richMenuTelUri(b.value)) return { type: 'uri', uri: richMenuTelUri(b.value) };
  if ((b.action === 'keyword' || b.action === 'message') && b.value) return { type: 'message', text: b.value };
  if (b.action === 'reply' && b.value) return { type: 'reply', mode: 'text', text: b.value.slice(0, RICH_MENU_LIMITS.replyTextMax), message_id: '' };
  return { type: 'none' };
}

/**
 * ヒアリングの内容 → リッチメニューの下書き（画像は空）。
 * formIds = ボタンの番号（0 始まり）→ 取り込むときに選んだ予約フォームの ID（選んでいなければ空のまま = 下書きは保存できる）
 */
export function buildRichMenuInputFromHearing(data: RichMenuHearingData, formIds: Record<number, string> = {}): RichMenuInput {
  const layout = richMenuLayoutOf(data.size, data.layout_id);
  const areas = (applyRichMenuLayout(layout.id, data.size, []) || []).map((area, i) => ({ ...area, action: toAction(data.buttons[i] || emptyRichMenuButton(), formIds[i] || '') }));
  return { name: data.name || 'リッチメニュー', size: data.size, image_url: '', areas, chat_bar_text: data.chat_bar_text || DEFAULT_CHAT_BAR_TEXT, open_by_default: data.open_by_default, rule: null };
}

const norm = (s: string) => s.normalize('NFKC').replace(/\s+/g, '').toLowerCase();

/** 「予約フォームを開く」のボタンごとに、名前から合いそうなフォームを選んでおく（フォームが 1 つだけなら、それ） */
export function guessRichMenuFormIds(data: RichMenuHearingData, forms: Array<{ id: string; name: string }>): Record<number, string> {
  const out: Record<number, string> = {};
  data.buttons.forEach((b, i) => {
    if (b.action !== 'form') return;
    const want = norm(b.value);
    const hit = forms.find((f) => norm(f.name) === want) || (want ? forms.find((f) => norm(f.name).includes(want) || want.includes(norm(f.name))) : undefined) || (forms.length === 1 ? forms[0] : undefined);
    if (hit) out[i] = hit.id;
  });
  return out;
}

const actionLabel = (id: RichMenuHearingButton['action']) => RICHMENU_HEARING_ACTIONS.find((a) => a.id === id)?.label || '';

/** ボタン 1 つの説明（確認の画面・画像を作るときのメモ） */
export function describeRichMenuButton(b: RichMenuHearingButton, n: number): string {
  const head = `ボタン ${n}${b.label ? `「${b.label}」` : ''}`;
  if (b.action === 'none') return `${head}: 何もしない`;
  return `${head}: ${actionLabel(b.action)}${b.value ? ` → ${b.value}` : '（内容はあとで確認）'}`;
}

/** 取り込んだあとに、構築する人が手でやること */
export function richMenuImportTodos(sheet: { richmenu: RichMenuHearingData; pending: string[] }): string[] {
  const d = sheet.richmenu;
  const by = d.image_by === 'us' ? 'こちらで作る' : d.image_by === 'store' ? '店舗から受け取る' : 'だれが用意するかを決める';
  const todos = [`画像を入れる（${by}）。ボタンに書く言葉は、下の「ボタン」のとおり`];
  if (d.buttons.some((b) => b.action === 'form')) todos.push('「予約フォームを開く」のボタンで、開くフォームが合っているか確かめる');
  todos.push('できた下書きを開いて、ボタンの位置を画像に合わせる →「反映する」で公式 LINE に出す（取り込んだだけでは出ません）');
  if (d.memo) todos.push('「そのほかの要望」を読んで、必要な設定を足す（タブ切り替え・出す相手 など）');
  for (const key of sheet.pending) todos.push(`あとで確認: ${RICHMENU_PENDING_ITEMS[key] || key}`);
  return todos;
}

/** 確認の画面に出す内容（見出し → 行） */
export function summarizeRichMenuHearing(data: RichMenuHearingData): Array<{ label: string; lines: string[] }> {
  const layout = richMenuLayoutOf(data.size, data.layout_id);
  const out: Array<{ label: string; lines: string[] }> = [
    { label: 'メニュー', lines: [data.name || '（名前なし）', `大きさ: ${data.size === 'large' ? '大' : '小'} / 並び: ${layout.label}`, `メニューバーの文言: ${data.chat_bar_text || DEFAULT_CHAT_BAR_TEXT} / ${data.open_by_default ? '最初から開いておく' : '最初は閉じておく'}`] },
    { label: 'ボタン', lines: data.buttons.map((b, i) => describeRichMenuButton(b, i + 1)) },
    { label: '画像', lines: [RICHMENU_IMAGE_BY.find((x) => x.id === data.image_by)?.label || '', ...(data.image_note ? [data.image_note] : [])] },
  ];
  if (data.memo) out.push({ label: 'そのほかの要望', lines: [data.memo] });
  return out;
}

// ---------------------------------------------------------------------------
// 入力の画面の横に出す「進み具合」と「聞くこと・注意点」
// ---------------------------------------------------------------------------

export type RichMenuSectionId = 'meeting' | 'menu' | 'buttons' | 'image' | 'memo';

export interface RichMenuSectionGuide {
  id: RichMenuSectionId;
  heading: string;
  pendingKey: string | null;
  ask: string[];
  notes: string[];
}

export const RICHMENU_SECTION_GUIDES: RichMenuSectionGuide[] = [
  {
    id: 'meeting', heading: 'ミーティング', pendingKey: null,
    ask: ['店舗名（正式な表記）', '今日の日付と、担当者の名前'],
    notes: ['店舗名は、お客様に見える表記と同じにします'],
  },
  {
    id: 'menu', heading: '① メニューの形', pendingKey: 'richmenu_menu',
    ask: ['メニューから、お客様にいちばんしてほしいことは何ですか？（予約 / 電話 / クーポンを見る など）', 'ボタンは、いくつ置きますか？', '大きいメニューと、横長の小さいメニューの、どちらにしますか？'],
    notes: [
      'リッチメニューは、公式 LINE のトーク画面の下に出る、画像のメニューです',
      'ボタンが多いと、1 つずつが小さくなって押しにくくなります。はじめは 3〜6 個がおすすめです',
      'いちばん押してほしいボタンは、大きくできます（並びの型で選びます）',
      '小さいメニューは、トークの文字が隠れにくい形です',
    ],
  },
  {
    id: 'buttons', heading: '② ボタン', pendingKey: 'richmenu_buttons',
    ask: ['左上から順に、それぞれのボタンに何と書きますか？', '押したら、何が起きるようにしますか？（予約フォームを開く / ホームページを開く / 電話 / 予約の確認）', '開くホームページや Instagram の URL、電話番号を教えてください'],
    notes: [
      '「予約フォームを開く」は、どのフォームかを名前で書いておきます（フォームがまだ無いときは、作る予定の名前で構いません）',
      '「予約の確認・変更などを返す」を選ぶと、お客様が押すだけで、これからの予約の一覧や、変更・キャンセルの案内が返ります',
      '「決まった文章を返す」は、営業時間・アクセス・よくある質問などに向いています',
      '飾りの部分（ロゴなど）は「何もしない」にします',
    ],
  },
  {
    id: 'image', heading: '③ 画像', pendingKey: 'richmenu_image',
    ask: ['メニューの画像は、どなたが用意しますか？', '色や雰囲気のご希望、入れたい写真・ロゴはありますか？'],
    notes: [
      '画像は 1 枚で、ボタンの言葉や絵も、その画像の中に入れます',
      '店舗が用意するときの大きさは、大 = 横 2500 × 縦 1686、小 = 横 2500 × 縦 843 です',
      '画像が入るまで、メニューは公式 LINE に出ません',
    ],
  },
  {
    id: 'memo', heading: 'そのほかの要望', pendingKey: null,
    ask: ['ここまでの項目に無いご要望はありますか？', 'いま、公式 LINE の管理画面でリッチメニューを出していますか？'],
    notes: [
      'タブで切り替えるメニュー・お客様によって出し分けるメニューも作れます。ご希望があれば、ここに書いておきます',
      'いま出しているメニューがあるときは、新しいメニューを出すと入れ替わります',
    ],
  },
];

export type RichMenuSectionStatus = 'done' | 'todo' | 'later' | 'optional';

/** 欄ごとの進み具合 */
export function richMenuSectionStatuses(v: { store_name: string; meeting_date: string | null; richmenu: RichMenuHearingData; pending: string[] }): Record<RichMenuSectionId, RichMenuSectionStatus> {
  const d = v.richmenu;
  const done: Record<RichMenuSectionId, boolean | null> = {
    meeting: !!v.store_name.trim() && !!v.meeting_date,
    menu: !!d.name.trim(),
    buttons: d.buttons.some((b) => b.action !== 'none') && d.buttons.every((b, i) => !buttonError(b, i + 1)),
    image: d.image_by !== 'undecided' || d.image_note.trim() ? true : null,
    memo: d.memo.trim() ? true : null,
  };
  const out = {} as Record<RichMenuSectionId, RichMenuSectionStatus>;
  for (const g of RICHMENU_SECTION_GUIDES) {
    if (g.pendingKey && v.pending.includes(g.pendingKey)) out[g.id] = 'later';
    else out[g.id] = done[g.id] === null ? 'optional' : done[g.id] ? 'done' : 'todo';
  }
  return out;
}
