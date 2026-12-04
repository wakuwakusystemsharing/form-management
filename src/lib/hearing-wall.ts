/**
 * ヒアリングシート: 寄せ書き（純粋ロジック）
 *
 * 寄せ書きは 1 店舗に 1 つなので、取り込みは「新しく作る」ではなく「その店舗の設定に反映する」。
 * - buildWallSettingsFromHearing: いまの設定（base）にシートの内容を重ねる。公開 / 非公開・LIFF ID・色は base のまま
 * - 最初のお題（任意）は、設定とは別に作る（wallTopicFromHearing）
 * - 入力の画面は店舗の担当者にも見える（社内向けの言い方・ほかの店舗の話は書かない）
 */
import type { WallBoardSettings } from '@/types/wall';
import type { WallHearingData } from '@/types/hearing';
import { DEFAULT_WALL_THEME, WALL_FONTS, WALL_NG_WORD_MAX_LENGTH, WALL_NOTE_PINS, WALL_NOTE_SHAPES, WALL_THEME_PRESETS } from '@/lib/wall-themes';

export const WALL_HEARING_LIMITS = { title: 40, subtitle: 80, placeholder: 80, topic: 40, topicDescription: 120, text: 1000, memo: 3000 } as const;

export const WALL_HEARING_MODERATIONS: Array<{ id: WallHearingData['moderation']; label: string; hint: string }> = [
  { id: 'instant', label: '貼るとすぐ表示', hint: 'にぎわいが出やすい。問題のある言葉を含む付箋だけ、確認待ちになります' },
  { id: 'approval', label: 'お店が確認してから表示', hint: 'すべての付箋を、お店が見てから公開します' },
];

export const WALL_HEARING_ACCESS: Array<{ id: WallHearingData['access_mode']; label: string }> = [
  { id: 'login', label: 'だれでも見られる・貼れる' },
  { id: 'friend_to_post', label: '貼るのは友だちだけ（見るのはだれでも）' },
  { id: 'friend_only', label: '見るのも貼るのも友だちだけ' },
];

/** 「あとで確認」を付けられる欄 */
export const WALL_PENDING_ITEMS: Record<string, string> = {
  wall_board: 'ボードの文言・見た目',
  wall_rules: '投稿のルール',
  wall_extras: '追加の機能・お題',
};

const str = (v: unknown, max: number): string => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const text = (v: unknown, max: number): string => (typeof v === 'string' ? v.replace(/\r\n/g, '\n').slice(0, max) : '');
const obj = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
const pick = <T extends string>(v: unknown, list: ReadonlyArray<{ id: T }>, fallback: T): T => (list.some((x) => x.id === v) ? (v as T) : fallback);
const date = (v: unknown): string => (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v)) ? v : '');

export function defaultWallHearing(): WallHearingData {
  return {
    title: '', subtitle: '', placeholder: '',
    preset: DEFAULT_WALL_THEME.preset, font: DEFAULT_WALL_THEME.font, note_shape: DEFAULT_WALL_THEME.note_shape, note_pin: DEFAULT_WALL_THEME.note_pin,
    moderation: 'instant', daily_max: 1, access_mode: 'login', ng_words_text: '',
    empathy_enabled: false, empathy_show_count: true, customer_pick_enabled: false,
    topic_title: '', topic_description: '', topic_starts_on: '', topic_ends_on: '',
    memo: '',
  };
}

export function normalizeWallHearing(raw: unknown): WallHearingData {
  const r = obj(raw);
  const d = defaultWallHearing();
  const max = Number(r.daily_max);
  return {
    title: str(r.title, WALL_HEARING_LIMITS.title),
    subtitle: str(r.subtitle, WALL_HEARING_LIMITS.subtitle),
    placeholder: str(r.placeholder, WALL_HEARING_LIMITS.placeholder),
    preset: pick(r.preset, WALL_THEME_PRESETS, d.preset),
    font: pick(r.font, WALL_FONTS, d.font),
    note_shape: pick(r.note_shape, WALL_NOTE_SHAPES, d.note_shape),
    note_pin: pick(r.note_pin, WALL_NOTE_PINS, d.note_pin),
    moderation: r.moderation === 'approval' ? 'approval' : 'instant',
    daily_max: Number.isInteger(max) && max >= 1 && max <= 10 ? max : 1,
    access_mode: pick(r.access_mode, WALL_HEARING_ACCESS, 'login'),
    ng_words_text: text(r.ng_words_text, WALL_HEARING_LIMITS.text),
    empathy_enabled: r.empathy_enabled === true,
    empathy_show_count: r.empathy_show_count !== false,
    customer_pick_enabled: r.customer_pick_enabled === true,
    topic_title: str(r.topic_title, WALL_HEARING_LIMITS.topic),
    topic_description: str(r.topic_description, WALL_HEARING_LIMITS.topicDescription),
    topic_starts_on: date(r.topic_starts_on),
    topic_ends_on: date(r.topic_ends_on),
    memo: text(r.memo, WALL_HEARING_LIMITS.memo),
  };
}

/** NG ワードの文字 → 言葉（「、」「,」改行で区切る。長すぎる言葉は入れない。同じものは 1 つ） */
export const splitWallNgWords = (value: string): string[] =>
  [...new Set(value.split(/[、,，\n]/).map((s) => s.trim()).filter((s) => s && s.length <= WALL_NG_WORD_MAX_LENGTH))];

/** シートの題名（一覧に出す）。見出しが無ければ「寄せ書き」 */
export const wallSheetTitle = (data: WallHearingData): string => data.title || '寄せ書き';

/**
 * 構築する人へ渡すのに足りない所（無ければ空）。
 * 見出し・説明・例文は空でもよい（空 = いまの文言のまま）。お題は、題を入れたら期間が要る（あとで確認でも通さない = その内容では作れないため）
 */
export function validateWallHearing(data: WallHearingData, pending: string[] = []): string[] {
  const errors: string[] = [];
  if (data.topic_title) {
    if (!data.topic_starts_on || !data.topic_ends_on) {
      if (!pending.includes('wall_extras')) errors.push('お題の、始まりの日と終わりの日を入れてください');
    } else if (data.topic_ends_on < data.topic_starts_on) {
      errors.push('お題の終わりの日が、始まりの日より前になっています');
    }
  }
  return errors;
}

/**
 * ヒアリングの内容を、その店舗のいまの設定（base）に重ねる。base は変えない。
 * 公開 / 非公開（enabled）・LIFF ID・付箋の色・背景の色は base のまま。空の文言は base のまま。追加の NG ワードは、いまの言葉に足す
 */
export function buildWallSettingsFromHearing(data: WallHearingData, base: WallBoardSettings): WallBoardSettings {
  return {
    ...base,
    moderation: data.moderation,
    access_mode: data.access_mode,
    daily_max: data.daily_max,
    empathy_enabled: data.empathy_enabled,
    empathy_show_count: data.empathy_show_count,
    customer_pick_enabled: data.customer_pick_enabled,
    theme: {
      ...base.theme,
      preset: data.preset,
      font: data.font,
      note_shape: data.note_shape,
      note_pin: data.note_pin,
      title: data.title || base.theme.title,
      subtitle: data.subtitle || base.theme.subtitle,
      placeholder: data.placeholder || base.theme.placeholder,
    },
    ng_words: [...new Set([...base.ng_words, ...splitWallNgWords(data.ng_words_text)])].slice(0, 100),
  };
}

/** 最初のお題（題と期間がそろっているときだけ） */
export function wallTopicFromHearing(data: WallHearingData): { title: string; description: string; starts_on: string; ends_on: string } | null {
  if (!data.topic_title || !data.topic_starts_on || !data.topic_ends_on || data.topic_ends_on < data.topic_starts_on) return null;
  return { title: data.topic_title, description: data.topic_description, starts_on: data.topic_starts_on, ends_on: data.topic_ends_on };
}

const label = <T extends string>(list: ReadonlyArray<{ id: T; label: string }>, id: T) => list.find((x) => x.id === id)?.label || '';

/** いまの設定とシートの内容で、変わる所（反映の前に見せる。「項目: いま → 反映後」） */
export function wallSettingsChanges(data: WallHearingData, base: WallBoardSettings): string[] {
  const next = buildWallSettingsFromHearing(data, base);
  const out: string[] = [];
  const add = (name: string, before: string, after: string) => { if (before !== after) out.push(`${name}: ${before} → ${after}`); };
  add('見出し', base.theme.title, next.theme.title);
  add('説明', base.theme.subtitle, next.theme.subtitle);
  add('書くときの例文', base.theme.placeholder, next.theme.placeholder);
  add('ボードの見た目', label(WALL_THEME_PRESETS, base.theme.preset), label(WALL_THEME_PRESETS, next.theme.preset));
  add('文字', label(WALL_FONTS, base.theme.font), label(WALL_FONTS, next.theme.font));
  add('付箋の形', label(WALL_NOTE_SHAPES, base.theme.note_shape), label(WALL_NOTE_SHAPES, next.theme.note_shape));
  add('付箋の留め方', label(WALL_NOTE_PINS, base.theme.note_pin), label(WALL_NOTE_PINS, next.theme.note_pin));
  add('公開のしかた', label(WALL_HEARING_MODERATIONS, base.moderation), label(WALL_HEARING_MODERATIONS, next.moderation));
  add('1 日に貼れる枚数', `${base.daily_max} 枚`, `${next.daily_max} 枚`);
  add('見られる人・貼れる人', label(WALL_HEARING_ACCESS, base.access_mode), label(WALL_HEARING_ACCESS, next.access_mode));
  const onOff = (v: boolean) => (v ? '使う' : '使わない');
  add('「わかる！」ボタン', onOff(base.empathy_enabled), onOff(next.empathy_enabled));
  if (next.empathy_enabled) add('「わかる！」の数', base.empathy_show_count ? '見せる' : '見せない', next.empathy_show_count ? '見せる' : '見せない');
  add('付箋の色・飾りをお客様が選ぶ', onOff(base.customer_pick_enabled), onOff(next.customer_pick_enabled));
  const added = next.ng_words.filter((w) => !base.ng_words.includes(w));
  if (added.length > 0) out.push(`NG ワードを足す: ${added.join('、')}`);
  return out;
}

/** 反映したあとに、構築する人が手でやること */
export function wallImportTodos(sheet: { wall: WallHearingData; pending: string[] }, base?: Pick<WallBoardSettings, 'enabled' | 'liff_id'> | null): string[] {
  const todos: string[] = [];
  if (!base || !base.liff_id) todos.push('寄せ書きの LIFF ID を設定する');
  if (!base || !base.enabled) todos.push('準備ができたら、寄せ書きを「公開」にする');
  todos.push('付箋の色・背景の色を確かめる（シートでは変えません）');
  if (sheet.wall.memo) todos.push('「そのほかの要望」を読んで、必要な設定を足す');
  for (const key of sheet.pending) todos.push(`あとで確認: ${WALL_PENDING_ITEMS[key] || key}`);
  return todos;
}

/** 確認の画面に出す内容（見出し → 行） */
export function summarizeWallHearing(data: WallHearingData): Array<{ label: string; lines: string[] }> {
  const keep = '（いまの文言のまま）';
  const out: Array<{ label: string; lines: string[] }> = [
    { label: 'ボードの文言', lines: [`見出し: ${data.title || keep}`, `説明: ${data.subtitle || keep}`, `書くときの例文: ${data.placeholder || keep}`] },
    { label: '見た目', lines: [`${label(WALL_THEME_PRESETS, data.preset)} / 文字: ${label(WALL_FONTS, data.font)} / 付箋: ${label(WALL_NOTE_SHAPES, data.note_shape)}・${label(WALL_NOTE_PINS, data.note_pin)}`] },
  ];
  const rules = [label(WALL_HEARING_MODERATIONS, data.moderation), `1 人 1 日 ${data.daily_max} 枚まで`, label(WALL_HEARING_ACCESS, data.access_mode)];
  const ng = splitWallNgWords(data.ng_words_text);
  if (ng.length > 0) rules.push(`足す NG ワード: ${ng.join('、')}`);
  out.push({ label: '投稿のルール', lines: rules });
  const extras = [];
  extras.push(data.empathy_enabled ? `「わかる！」ボタンを使う（数は${data.empathy_show_count ? '見せる' : '見せない'}）` : '「わかる！」ボタンは使わない');
  extras.push(data.customer_pick_enabled ? '付箋の色・飾りをお客様が選べる' : '付箋の色・飾りは自動');
  if (data.topic_title) extras.push(`最初のお題: ${data.topic_title}（${data.topic_starts_on || '?'} 〜 ${data.topic_ends_on || '?'}）${data.topic_description ? ` ${data.topic_description}` : ''}`);
  out.push({ label: '追加の機能・お題', lines: extras });
  if (data.memo) out.push({ label: 'そのほかの要望', lines: [data.memo] });
  return out;
}

// ---------------------------------------------------------------------------
// 入力の画面の横に出す「進み具合」と「聞くこと・注意点」
// ---------------------------------------------------------------------------

export type WallSectionId = 'meeting' | 'board' | 'rules' | 'extras' | 'memo';

export interface WallSectionGuide {
  id: WallSectionId;
  heading: string;
  pendingKey: string | null;
  ask: string[];
  notes: string[];
}

export const WALL_SECTION_GUIDES: WallSectionGuide[] = [
  {
    id: 'meeting', heading: 'ミーティング', pendingKey: null,
    ask: ['店舗名（正式な表記）', '今日の日付と、担当者の名前'],
    notes: ['店舗名は、お客様に見える表記と同じにします'],
  },
  {
    id: 'board', heading: '① ボードの文言・見た目', pendingKey: 'wall_board',
    ask: ['寄せ書きで、お客様に何を書いてもらいたいですか？（感想 / スタッフへのひとこと / 次に来る方へのおすすめ など）', 'ボードのいちばん上に出す見出しと、説明の文', '書くときの例文（お客様が書き出しやすいように）', 'お店の雰囲気に合う見た目は、どれですか？'],
    notes: [
      '寄せ書きは、名前を出さずに貼れる付箋のボードです。だれが書いたかは、お店にも分かりません',
      '見出し・説明・例文を空にすると、はじめから入っている文言のままになります',
      '見た目は、コルクボード・木目・ホワイトボード・黒板から選べます。付箋の色は、作ったあとに設定します',
    ],
  },
  {
    id: 'rules', heading: '② 投稿のルール', pendingKey: 'wall_rules',
    ask: ['貼られた付箋は、すぐ表示しますか？ お店が見てから表示しますか？', '1 人が 1 日に何枚まで貼れるようにしますか？', '友だち追加している方だけにしますか？', '付箋に書いてほしくない言葉はありますか？（ほかの店の名前 など）'],
    notes: [
      '「すぐ表示」でも、連絡先・URL・問題のある言葉を含む付箋は、自動で確認待ちになります',
      '「お店が見てから表示」は安心ですが、確認が遅れるとボードが動かなくなります。だれが・いつ見るかを決めておきます',
      'お店が付箋を非公開にできるのは、規約に反するときだけです（低い評価を理由には消せません）',
      '1 文は 140 文字までです',
    ],
  },
  {
    id: 'extras', heading: '③ 追加の機能・お題', pendingKey: 'wall_extras',
    ask: ['ほかの方の付箋に「わかる！」を押せるようにしますか？', '付箋の色や飾りを、お客様が選べるようにしますか？', '最初に、書いてもらう「お題」を出しますか？（例: 今年いちばんうれしかったこと）'],
    notes: [
      'お題があると、何を書くか迷わず、貼ってもらいやすくなります。期間を決めて出します',
      'お題は、同じ期間に 1 つだけです。次のお題は、作ったあとに足せます',
      '「わかる！」の数は、見せない設定にもできます（数で並べ替えることはありません）',
    ],
  },
  {
    id: 'memo', heading: 'そのほかの要望', pendingKey: null,
    ask: ['ここまでの項目に無いご要望はありますか？', 'いつから始めたいですか？ どこで知らせますか？（店頭のポップ / リッチメニュー / 配信）'],
    notes: ['付箋の色・背景の色のご希望があれば、ここに書いておきます'],
  },
];

export type WallSectionStatus = 'done' | 'todo' | 'later' | 'optional';

/** 欄ごとの進み具合（寄せ書きは、どの欄も空のままで渡せる = 「まだ」になるのは、ミーティングと、期間の無いお題だけ） */
export function wallSectionStatuses(v: { store_name: string; meeting_date: string | null; wall: WallHearingData; pending: string[] }): Record<WallSectionId, WallSectionStatus> {
  const d = v.wall;
  const topicOk = !d.topic_title || (!!d.topic_starts_on && !!d.topic_ends_on && d.topic_ends_on >= d.topic_starts_on);
  const done: Record<WallSectionId, boolean | null> = {
    meeting: !!v.store_name.trim() && !!v.meeting_date,
    board: d.title || d.subtitle || d.placeholder ? true : null,
    rules: true,
    extras: topicOk,
    memo: d.memo.trim() ? true : null,
  };
  const out = {} as Record<WallSectionId, WallSectionStatus>;
  for (const g of WALL_SECTION_GUIDES) {
    if (g.pendingKey && v.pending.includes(g.pendingKey)) out[g.id] = 'later';
    else out[g.id] = done[g.id] === null ? 'optional' : done[g.id] ? 'done' : 'todo';
  }
  return out;
}
