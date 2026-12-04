/**
 * ヒアリングシート（純粋ロジック）
 *
 * ミーティング担当者が店舗から聞いた内容を入力する → 「未反映」の一覧に入る → 構築する人が店舗ページで取り込む。
 * - 入力の形（ReservationHearingData）は「最低限動くのに必要な項目」+ 各項目の「詳細」
 * - 取り込むときに buildReservationConfigFromHearing で予約フォームの設定（FormConfig）に直す
 *   （LIFF ID・カレンダーとの連携など、運営が決める項目はシートに入れない = 画面共有で映ってよい）
 * - 「あとで確認」（pending）= その場で決まらなかった項目の印
 */
import type { FormConfig, MenuCategory, MenuItem, MenuOption } from '@/types/form';
import type {
  ChangeAction,
  ChangeRequestData,
  ChangeTargetKind,
  HearingCategory,
  HearingCustomField,
  HearingCustomFieldType,
  HearingDayHours,
  HearingKind,
  HearingMenu,
  HearingOption,
  HearingSheet,
  HearingStatus,
  HearingWeekday,
  ReservationHearingData,
  LotteryHearingData,
  RichMenuHearingData,
  SurveyHearingData,
  WallHearingData,
} from '@/types/hearing';
import { normalizeRichMenuHearing, RICHMENU_PENDING_ITEMS, validateRichMenuHearing } from '@/lib/hearing-richmenu';
import { normalizeWallHearing, validateWallHearing, WALL_PENDING_ITEMS, wallSheetTitle } from '@/lib/hearing-wall';
import { LOTTERY_PENDING_ITEMS, normalizeLotteryHearing, validateLotteryHearing } from '@/lib/hearing-lottery';
import { normalizeSurveyHearing, SURVEY_PENDING_ITEMS, validateSurveyHearing } from '@/lib/hearing-survey';

export const HEARING_KINDS: Array<{ id: HearingKind; label: string; description: string }> = [
  { id: 'reservation', label: '予約フォーム', description: '新しい予約フォームの内容（メニュー・営業時間・日時の選び方など）' },
  { id: 'survey', label: 'アンケートフォーム', description: '新しいアンケートの内容（質問・答え方・選択肢など）' },
  { id: 'lottery', label: '抽選フォーム', description: '新しい抽選の内容（賞品・当たる確率・参加のルールなど）' },
  { id: 'wall', label: '寄せ書き', description: '寄せ書きの文言・投稿のルール・お題（その店舗の設定に反映する）' },
  { id: 'richmenu', label: 'リッチメニュー', description: 'トーク画面の下に出すメニューの、ボタンの並びと動き（下書きができる）' },
  { id: 'change', label: '変更の依頼', description: 'いま使っているフォームなどの、変えたい所' },
];

export const HEARING_STATUS_LABELS: Record<HearingStatus, string> = {
  draft: '入力中',
  ready: '未反映',
  imported: '反映済み',
};

export const HEARING_WEEKDAYS: Array<{ key: HearingWeekday; label: string }> = [
  { key: 'monday', label: '月' },
  { key: 'tuesday', label: '火' },
  { key: 'wednesday', label: '水' },
  { key: 'thursday', label: '木' },
  { key: 'friday', label: '金' },
  { key: 'saturday', label: '土' },
  { key: 'sunday', label: '日' },
];

export const HEARING_TIME_INTERVALS = [10, 15, 20, 30, 45, 60, 120] as const;

export const HEARING_LIMITS = {
  categories: 20,
  menus: 50,
  options: 20,
  staff: 30,
  customFields: 20,
  fieldOptions: 30,
  changeItems: 30,
  name: 60,
  text: 1000,
  memo: 3000,
} as const;

/** 「あとで確認」を付けられる項目（キー → 画面に出す名前） */
export const RESERVATION_PENDING_ITEMS: Record<string, string> = {
  form_name: 'フォーム名',
  form_type: 'フォームの種類',
  menus: 'メニュー',
  booking_mode: '日時の選び方',
  business_hours: '営業時間',
  booking_rules: '受付のルール',
  customer_items: 'お客様に聞く項目',
  staff: 'スタッフの指名',
  cancel: 'キャンセルの決まり',
  design: '見た目・注意書き',
};

const str = (v: unknown, max: number): string => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const text = (v: unknown, max: number): string => (typeof v === 'string' ? v.replace(/\r\n/g, '\n').slice(0, max) : '');
const int = (v: unknown, fallback: number, min: number, max: number): number => {
  const n = typeof v === 'number' ? v : typeof v === 'string' && v.trim() !== '' ? Number(v) : NaN;
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, Math.round(n)));
};
const obj = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
const HHMM = /^([01][0-9]|2[0-3]):[0-5][0-9]$/;
const YMD = /^[0-9]{4}-[0-9]{2}-[0-9]{2}$/;
const HEX = /^#[0-9a-fA-F]{6}$/;

export const DEFAULT_THEME_COLOR = '#13ca5e';

function defaultHours(): Record<HearingWeekday, HearingDayHours> {
  const out = {} as Record<HearingWeekday, HearingDayHours>;
  for (const d of HEARING_WEEKDAYS) out[d.key] = { open: '09:00', close: '18:00', closed: false };
  return out;
}

export function emptyHearingMenu(): HearingMenu {
  return { name: '', price: 0, duration: 60, description: '', options: [] };
}

/** 新しいシートの最初の内容 */
export function defaultReservationHearing(): ReservationHearingData {
  return {
    form_name: '',
    form_type: 'line',
    categories: [{ name: '', menus: [emptyHearingMenu()] }],
    booking_mode: 'calendar',
    time_interval: 30,
    business_hours: defaultHours(),
    multiple_selection: false,
    holidays_closed: false,
    advance_booking_days: 30,
    min_advance_days: 0,
    max_concurrent: 1,
    ask_gender: false,
    ask_visit_count: false,
    custom_fields: [],
    ask_phone: true,
    ask_email: false,
    ask_message: true,
    staff_enabled: false,
    staff_names: [],
    staff_allow_no_preference: true,
    cancel_deadline_hours: 0,
    cancel_policy_text: '',
    notice: '',
    theme_color: DEFAULT_THEME_COLOR,
    memo: '',
  };
}

function normalizeOption(raw: unknown): HearingOption {
  const r = obj(raw);
  return { name: str(r.name, HEARING_LIMITS.name), price: int(r.price, 0, 0, 9999999), duration: int(r.duration, 0, 0, 1440) };
}

function normalizeMenu(raw: unknown): HearingMenu {
  const r = obj(raw);
  return {
    name: str(r.name, HEARING_LIMITS.name),
    price: int(r.price, 0, 0, 9999999),
    duration: int(r.duration, 60, 0, 1440),
    description: text(r.description, HEARING_LIMITS.text),
    options: (Array.isArray(r.options) ? r.options : []).slice(0, HEARING_LIMITS.options).map(normalizeOption),
  };
}

export const HEARING_FIELD_TYPES: Array<{ id: HearingCustomFieldType; label: string; choice?: boolean }> = [
  { id: 'text', label: '1 行で書く' },
  { id: 'textarea', label: '文章で書く' },
  { id: 'radio', label: '1 つ選ぶ', choice: true },
  { id: 'checkbox', label: 'いくつでも選ぶ', choice: true },
  { id: 'select', label: 'プルダウンから選ぶ', choice: true },
  { id: 'date', label: '日付' },
  { id: 'birthday', label: '誕生日' },
  { id: 'address', label: '住所' },
];

export const isChoiceFieldType = (type: HearingCustomFieldType) => HEARING_FIELD_TYPES.some((t) => t.id === type && t.choice);

export function emptyHearingCustomField(): HearingCustomField {
  return { label: '', type: 'text', required: false, options: [] };
}

function normalizeCustomField(raw: unknown): HearingCustomField {
  const r = obj(raw);
  const type = HEARING_FIELD_TYPES.some((t) => t.id === r.type) ? (r.type as HearingCustomFieldType) : 'text';
  return {
    label: str(r.label, HEARING_LIMITS.name),
    type,
    required: r.required === true,
    options: isChoiceFieldType(type) ? (Array.isArray(r.options) ? r.options : []).slice(0, HEARING_LIMITS.fieldOptions).map((o) => str(o, HEARING_LIMITS.name)) : [],
  };
}

/** 名前の入っている追加の質問だけ（選択肢も、空の行は除く） */
export function filledCustomFields(data: ReservationHearingData): HearingCustomField[] {
  return data.custom_fields.filter((f) => f.label).map((f) => ({ ...f, options: f.options.filter(Boolean) }));
}

/**
 * 「第一〜第三希望を出す」のフォームでは使わない欄（画面に出さない・取り込みでも入れない）。
 * 予約がその場で決まらないので、同時に受ける件数・スタッフごとの空き・LINE からのキャンセルの期限は関係しない
 */
export function hearingHiddenSections(data: Pick<ReservationHearingData, 'booking_mode'>): HearingSectionId[] {
  return data.booking_mode === 'multiple_dates' ? ['rules', 'staff', 'cancel'] : [];
}

function normalizeCategory(raw: unknown): HearingCategory {
  const r = obj(raw);
  return {
    name: str(r.name, HEARING_LIMITS.name),
    menus: (Array.isArray(r.menus) ? r.menus : []).slice(0, HEARING_LIMITS.menus).map(normalizeMenu),
  };
}

/** 保存する形に整える（欠けている項目は既定値。入力の途中でも保存できるよう、空の名前はそのまま残す） */
export function normalizeReservationHearing(raw: unknown): ReservationHearingData {
  const r = obj(raw);
  const d = defaultReservationHearing();
  const hoursRaw = obj(r.business_hours);
  const hours = defaultHours();
  for (const day of HEARING_WEEKDAYS) {
    const h = obj(hoursRaw[day.key]);
    hours[day.key] = {
      open: typeof h.open === 'string' && HHMM.test(h.open) ? h.open : hours[day.key].open,
      close: typeof h.close === 'string' && HHMM.test(h.close) ? h.close : hours[day.key].close,
      closed: h.closed === true,
    };
  }
  const categories = (Array.isArray(r.categories) ? r.categories : []).slice(0, HEARING_LIMITS.categories).map(normalizeCategory);
  const interval = int(r.time_interval, d.time_interval, 1, 1440);
  const flag = (v: unknown, fallback: boolean) => (typeof v === 'boolean' ? v : fallback);
  return {
    form_name: str(r.form_name, HEARING_LIMITS.name),
    form_type: r.form_type === 'web' ? 'web' : 'line',
    categories: categories.length > 0 ? categories : d.categories,
    booking_mode: r.booking_mode === 'multiple_dates' ? 'multiple_dates' : 'calendar',
    time_interval: ((HEARING_TIME_INTERVALS as readonly number[]).includes(interval) ? interval : d.time_interval) as ReservationHearingData['time_interval'],
    business_hours: hours,
    multiple_selection: flag(r.multiple_selection, d.multiple_selection),
    holidays_closed: flag(r.holidays_closed, d.holidays_closed),
    advance_booking_days: int(r.advance_booking_days, d.advance_booking_days, 1, 365),
    min_advance_days: int(r.min_advance_days, d.min_advance_days, 0, 60),
    max_concurrent: int(r.max_concurrent, d.max_concurrent, 1, 99),
    ask_gender: flag(r.ask_gender, d.ask_gender),
    ask_visit_count: flag(r.ask_visit_count, d.ask_visit_count),
    custom_fields: (Array.isArray(r.custom_fields) ? r.custom_fields : []).slice(0, HEARING_LIMITS.customFields).map(normalizeCustomField),
    ask_phone: flag(r.ask_phone, d.ask_phone),
    ask_email: flag(r.ask_email, d.ask_email),
    ask_message: flag(r.ask_message, d.ask_message),
    staff_enabled: flag(r.staff_enabled, d.staff_enabled),
    staff_names: (Array.isArray(r.staff_names) ? r.staff_names : []).map((n) => str(n, HEARING_LIMITS.name)).slice(0, HEARING_LIMITS.staff),
    staff_allow_no_preference: flag(r.staff_allow_no_preference, d.staff_allow_no_preference),
    cancel_deadline_hours: int(r.cancel_deadline_hours, d.cancel_deadline_hours, 0, 720),
    cancel_policy_text: text(r.cancel_policy_text, HEARING_LIMITS.text),
    notice: text(r.notice, HEARING_LIMITS.text),
    theme_color: typeof r.theme_color === 'string' && HEX.test(r.theme_color) ? r.theme_color : d.theme_color,
    memo: text(r.memo, HEARING_LIMITS.memo),
  };
}

/** 名前の入っているメニューだけ（入力の途中の空の行は数えない） */
export function filledCategories(data: ReservationHearingData): HearingCategory[] {
  return data.categories
    .map((c) => ({ ...c, menus: c.menus.filter((m) => m.name).map((m) => ({ ...m, options: m.options.filter((o) => o.name) })) }))
    .filter((c) => c.menus.length > 0);
}

/**
 * 「未反映」にして構築する人へ渡すのに足りない所（無ければ空）。
 * 入力中の保存（draft）では見ない。「あとで確認」を付けた項目は、足りなくても通す
 */
export function validateReservationHearing(data: ReservationHearingData, pending: string[] = []): string[] {
  const errors: string[] = [];
  const later = (key: string) => pending.includes(key);
  if (!data.form_name && !later('form_name')) errors.push('フォーム名を入れてください');
  const cats = filledCategories(data);
  if (cats.length === 0 && !later('menus')) errors.push('メニューを 1 つ以上入れてください（名前・料金・所要時間）');
  if (cats.length > 1 && cats.some((c) => !c.name)) errors.push('カテゴリーを 2 つ以上に分けるときは、カテゴリーの名前を入れてください');
  if (!later('business_hours')) {
    const open = HEARING_WEEKDAYS.filter((d) => !data.business_hours[d.key].closed);
    if (open.length === 0) errors.push('営業している曜日を 1 つ以上選んでください');
    for (const d of open) {
      const h = data.business_hours[d.key];
      if (h.close <= h.open) errors.push(`${d.label}曜日の営業時間を確認してください（終了は開始より後の時刻にしてください）`);
    }
  }
  const hidden = hearingHiddenSections(data);
  if (!hidden.includes('staff') && data.staff_enabled && data.staff_names.filter(Boolean).length === 0 && !later('staff')) errors.push('指名できるスタッフの名前を 1 人以上入れてください');
  if (!later('customer_items')) {
    for (const f of filledCustomFields(data)) {
      if (isChoiceFieldType(f.type) && f.options.length === 0) errors.push(`追加の質問「${f.label}」の選択肢を 1 つ以上入れてください`);
    }
  }
  return errors;
}

// ---------------------------------------------------------------------------
// シート全体（店舗名・ミーティングの日など）
// ---------------------------------------------------------------------------

// ---------------------------------------------------------------------------
// 変更の依頼（いま使っているフォームなどの、変えたい所。自動では反映しない = 構築する人が読んで手で直す）
// ---------------------------------------------------------------------------

export const CHANGE_TARGETS: Array<{ id: ChangeTargetKind; label: string; areas: string[] }> = [
  { id: 'reservation', label: '予約フォーム', areas: ['メニュー・料金・所要時間', 'オプション', '営業時間・定休日', '受付のルール（期間・件数）', 'お客様に聞く項目', 'スタッフ', 'キャンセルの決まり', '見た目・注意書き', '確認メッセージ・リマインダー'] },
  { id: 'survey', label: 'アンケートフォーム', areas: ['質問', '選択肢', '質問の順番', '見た目・説明文', '送信後のメッセージ'] },
  { id: 'lottery', label: '抽選フォーム', areas: ['賞品', '当選の確率', '在庫', '参加できる回数', '受付の期間', '演出・見た目', 'メッセージ'] },
  { id: 'wall', label: '寄せ書き', areas: ['見出し・説明', '見た目', '公開の方法', '投稿のルール', 'お題'] },
  { id: 'richmenu', label: 'リッチメニュー', areas: ['画像', 'ボタンの数・配置', 'ボタンを押したときの動き', '出す相手'] },
  { id: 'line', label: 'LINE のメッセージ・配信', areas: ['自動で返すメッセージ', 'リマインダー', 'フォローメッセージ', '配信'] },
  { id: 'other', label: 'そのほか', areas: [] },
];

export const CHANGE_ACTIONS: Array<{ id: ChangeAction; label: string }> = [
  { id: 'change', label: '変える' },
  { id: 'add', label: '足す' },
  { id: 'remove', label: 'なくす' },
];

export const CHANGE_AREA_OTHER = 'そのほか';

export const changeTargetLabel = (kind: ChangeTargetKind) => CHANGE_TARGETS.find((t) => t.id === kind)?.label || 'そのほか';

export function defaultChangeRequest(): ChangeRequestData {
  return { target_kind: 'reservation', target_name: '', items: [{ area: '', action: 'change', detail: '' }], due: '', memo: '' };
}

export function normalizeChangeRequest(raw: unknown): ChangeRequestData {
  const r = obj(raw);
  const kind = CHANGE_TARGETS.some((t) => t.id === r.target_kind) ? (r.target_kind as ChangeTargetKind) : 'reservation';
  const items = (Array.isArray(r.items) ? r.items : []).slice(0, HEARING_LIMITS.changeItems).map((it) => {
    const i = obj(it);
    return {
      area: str(i.area, HEARING_LIMITS.name),
      action: (CHANGE_ACTIONS.some((a) => a.id === i.action) ? i.action : 'change') as ChangeAction,
      detail: text(i.detail, HEARING_LIMITS.text),
    };
  });
  return {
    target_kind: kind,
    target_name: str(r.target_name, HEARING_LIMITS.name),
    items: items.length > 0 ? items : defaultChangeRequest().items,
    due: str(r.due, HEARING_LIMITS.name),
    memo: text(r.memo, HEARING_LIMITS.memo),
  };
}

/** 内容の入っている依頼だけ */
export const filledChangeItems = (data: ChangeRequestData) => data.items.filter((i) => i.detail.trim());

/** 構築する人へ渡すのに足りない所（無ければ空） */
export function validateChangeRequest(data: ChangeRequestData): string[] {
  const errors: string[] = [];
  if (!data.target_name && data.target_kind !== 'other' && data.target_kind !== 'wall' && data.target_kind !== 'line') errors.push('変更するフォームなどの名前を入れてください');
  if (filledChangeItems(data).length === 0) errors.push('変えたい内容を 1 つ以上入れてください');
  return errors;
}

/** 一覧・確認の画面に出す内容 */
export function summarizeChangeRequest(data: ChangeRequestData): Array<{ label: string; lines: string[] }> {
  const out: Array<{ label: string; lines: string[] }> = [
    { label: '変更するもの', lines: [`${changeTargetLabel(data.target_kind)}${data.target_name ? `「${data.target_name}」` : ''}`] },
  ];
  filledChangeItems(data).forEach((it, i) => {
    const action = CHANGE_ACTIONS.find((a) => a.id === it.action)?.label || '変える';
    out.push({ label: `依頼 ${i + 1}: ${it.area || 'そのほか'}（${action}）`, lines: [it.detail] });
  });
  if (data.due) out.push({ label: 'いつまでに', lines: [data.due] });
  if (data.memo) out.push({ label: 'メモ', lines: [data.memo] });
  return out;
}

/** シートの店舗名が、その店舗のものか（空白のちがい・一部だけの名前でも合うとみなす） */
export function matchesStoreName(sheetStore: string, storeName: string): boolean {
  const a = sheetStore.replace(/\s/g, '').toLowerCase();
  const b = storeName.replace(/\s/g, '').toLowerCase();
  return !!a && !!b && (a.includes(b) || b.includes(a));
}

type SheetRowLike = Pick<HearingSheet, 'kind' | 'status' | 'store_name' | 'imported_store_id'>;

/** 店舗ページのボタンに出す件数: その店舗の名前のシートのうち、まだ取り込んでいない / 対応していないもの */
export function countPendingSheetsForStore(rows: SheetRowLike[], storeName: string): Record<HearingKind, number> {
  const out: Record<HearingKind, number> = { reservation: 0, survey: 0, lottery: 0, wall: 0, richmenu: 0, change: 0 };
  for (const r of rows) {
    if (r.status === 'ready' && matchesStoreName(r.store_name, storeName)) out[r.kind] += 1;
  }
  return out;
}

/**
 * 店舗ページの一覧に出すシート: 未反映・未対応のすべて（その店舗の名前のものを先に）。
 * includeDone のときは、その店舗で取り込んだ / 対応済みにしたシートも後ろに並べる（戻すため）
 */
export function pickStoreSheetRows<T extends SheetRowLike>(rows: T[], store: { id: string; name: string }, includeDone: boolean): T[] {
  const mine = (r: T) => Number(matchesStoreName(r.store_name, store.name));
  const ready = rows.filter((r) => r.status === 'ready').sort((a, b) => mine(b) - mine(a));
  if (!includeDone) return ready;
  const done = rows.filter((r) => r.status === 'imported' && (r.imported_store_id === store.id || (!r.imported_store_id && mine(r) === 1)));
  return [...ready, ...done];
}

/** 状態の名前（変更の依頼は「未対応 / 対応済み」） */
export function hearingStatusLabel(kind: HearingKind, status: HearingStatus): string {
  if (kind === 'change') return status === 'ready' ? '未対応' : status === 'imported' ? '対応済み' : '入力中';
  return HEARING_STATUS_LABELS[status];
}

export interface HearingSheetInput {
  kind: HearingKind;
  status: HearingStatus;
  title: string;
  store_id: string | null;
  store_name: string;
  meeting_date: string | null;
  staff_name: string;
  data: ReservationHearingData;
  change: ChangeRequestData | null;
  survey: SurveyHearingData | null;
  lottery: LotteryHearingData | null;
  wall: WallHearingData | null;
  richmenu: RichMenuHearingData | null;
  pending: string[];
}

/** 「あとで確認」の欄の名前（種類をまたいで引く） */
export const hearingPendingLabel = (key: string): string => RESERVATION_PENDING_ITEMS[key] || SURVEY_PENDING_ITEMS[key] || LOTTERY_PENDING_ITEMS[key] || WALL_PENDING_ITEMS[key] || RICHMENU_PENDING_ITEMS[key] || key;

/** 画面から届いた内容 → 保存する形。status は draft / ready だけ（反映済みは取り込みの操作でだけ付く） */
export function normalizeHearingInput(raw: unknown): HearingSheetInput {
  const r = obj(raw);
  const kind: HearingKind = r.kind === 'change' || r.kind === 'survey' || r.kind === 'lottery' || r.kind === 'wall' || r.kind === 'richmenu' ? r.kind : 'reservation';
  const richmenu = kind === 'richmenu' ? normalizeRichMenuHearing(r.richmenu) : null;
  const wall = kind === 'wall' ? normalizeWallHearing(r.wall) : null;
  const lottery = kind === 'lottery' ? normalizeLotteryHearing(r.lottery) : null;
  const change = kind === 'change' ? normalizeChangeRequest(r.change) : null;
  const survey = kind === 'survey' ? normalizeSurveyHearing(r.survey) : null;
  const data = kind === 'reservation' ? normalizeReservationHearing(r.data) : defaultReservationHearing();
  // 「あとで確認」は、その種類の欄のキーだけを受ける
  const pendingKeys = kind === 'survey' ? SURVEY_PENDING_ITEMS : kind === 'lottery' ? LOTTERY_PENDING_ITEMS : kind === 'wall' ? WALL_PENDING_ITEMS : kind === 'richmenu' ? RICHMENU_PENDING_ITEMS : kind === 'reservation' ? RESERVATION_PENDING_ITEMS : {};
  const pending = (Array.isArray(r.pending) ? r.pending : []).filter((k): k is string => typeof k === 'string' && k in pendingKeys);
  return {
    kind,
    status: r.status === 'ready' ? 'ready' : 'draft',
    title: change ? `${changeTargetLabel(change.target_kind)}の変更${change.target_name ? `: ${change.target_name}` : ''}`.slice(0, 120) : survey ? survey.form_name : lottery ? lottery.form_name : wall ? wallSheetTitle(wall) : richmenu ? richmenu.name : data.form_name || str(r.title, HEARING_LIMITS.name),
    store_id: typeof r.store_id === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(r.store_id) ? r.store_id : null,
    store_name: str(r.store_name, HEARING_LIMITS.name),
    meeting_date: typeof r.meeting_date === 'string' && YMD.test(r.meeting_date) ? r.meeting_date : null,
    staff_name: str(r.staff_name, HEARING_LIMITS.name),
    data,
    change,
    survey,
    lottery,
    wall,
    richmenu,
    pending: [...new Set(pending)],
  };
}

/** シートを保存できない理由（無ければ空）。入力中は店舗名だけ、未反映にするときは内容も確かめる */
export function validateHearingInput(input: HearingSheetInput): string[] {
  const errors: string[] = [];
  if (!input.store_name) errors.push('店舗名を入れてください');
  if (input.status === 'ready') {
    if (!input.meeting_date) errors.push('ミーティングの日を入れてください');
    errors.push(...(input.change ? validateChangeRequest(input.change) : input.survey ? validateSurveyHearing(input.survey, input.pending) : input.lottery ? validateLotteryHearing(input.lottery, input.pending) : input.wall ? validateWallHearing(input.wall, input.pending) : input.richmenu ? validateRichMenuHearing(input.richmenu, input.pending) : validateReservationHearing(input.data, input.pending)));
  }
  return errors;
}

// ---------------------------------------------------------------------------
// 取り込み: ヒアリングの内容 → 予約フォームの設定
// ---------------------------------------------------------------------------

const VISIT_OPTIONS = [
  { value: 'first', label: '初回' },
  { value: 'repeat', label: '2回目以降' },
];

/**
 * ヒアリングの内容を、作ったばかりの予約フォームの設定（base）に入れる。base は変えない。
 * - メニュー・オプションの ID は idFor() で新しく振る
 * - LIFF ID・カレンダーとの連携・通知先などは base のまま（取り込んだあとに運営が設定する）
 * - スタッフの指名: 名前だけを入れて OFF のままにする（スタッフごとの Google カレンダーを設定してから ON にする）
 */
export function buildReservationConfigFromHearing(data: ReservationHearingData, base: FormConfig, idFor: (prefix: string) => string): FormConfig {
  const cats = filledCategories(data);
  const categories: MenuCategory[] = cats.map((c, ci) => {
    const name = c.name || (cats.length === 1 ? 'メニュー' : `カテゴリー${ci + 1}`);
    const menus: MenuItem[] = c.menus.map((m) => {
      const options: MenuOption[] = m.options.map((o) => ({ id: idFor('option'), name: o.name, price: o.price, duration: o.duration }));
      return {
        id: idFor('menu'),
        name: m.name,
        price: m.price,
        duration: m.duration,
        ...(m.description ? { description: m.description } : {}),
        ...(options.length > 0 ? { options } : {}),
      } as MenuItem;
    });
    return { id: idFor('category'), name, display_name: name, menus, options: [], selection_mode: 'single' } as MenuCategory;
  });

  const cs = base.calendar_settings;
  const business_hours = {} as FormConfig['calendar_settings']['business_hours'];
  for (const d of HEARING_WEEKDAYS) business_hours[d.key] = { ...data.business_hours[d.key] };
  // 第三希望日時モードの曜日別の受付時間（"0" = 日曜）
  const weekdayHours: Record<string, { open: string; close: string; closed: boolean }> = {};
  const DAY_INDEX: HearingWeekday[] = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
  DAY_INDEX.forEach((key, i) => { weekdayHours[String(i)] = { ...data.business_hours[key] }; });

  const staffNames = data.staff_names.filter(Boolean);
  const hidden = hearingHiddenSections(data);
  const config: FormConfig = {
    ...base,
    form_type: data.form_type,
    basic_info: {
      ...base.basic_info,
      form_name: data.form_name || base.basic_info.form_name,
      theme_color: data.theme_color,
      ...(data.notice ? { notice: data.notice } : {}),
    },
    menu_structure: {
      ...base.menu_structure,
      structure_type: 'category_based',
      categories,
      allow_cross_category_selection: data.multiple_selection,
    },
    gender_selection: { ...base.gender_selection, enabled: data.ask_gender },
    visit_count_selection: {
      ...base.visit_count_selection,
      enabled: data.ask_visit_count,
      options: base.visit_count_selection?.options?.length ? base.visit_count_selection.options : VISIT_OPTIONS,
    },
    calendar_settings: {
      ...cs,
      booking_mode: data.booking_mode,
      time_interval: data.time_interval,
      business_hours,
      // 第一〜第三希望のフォームでは、受付のルールの欄を出さない = 元の設定のまま
      ...(hidden.includes('rules') ? {} : { advance_booking_days: data.advance_booking_days, min_advance_days: data.min_advance_days, max_concurrent_events: data.max_concurrent }),
      holidays_as_closed: data.holidays_closed,
      show_customer_phone: data.ask_phone,
      show_customer_email: data.ask_email,
      show_message_field: data.ask_message,
      ...(data.booking_mode === 'multiple_dates'
        ? { multiple_dates_settings: { ...(cs.multiple_dates_settings || {}), time_interval: data.time_interval, weekday_hours: weekdayHours } as FormConfig['calendar_settings']['multiple_dates_settings'] }
        : {}),
    },
    ...(hidden.includes('cancel')
      ? {}
      : {
          cancel_rules: {
            ...(base.cancel_rules || {}),
            deadline_hours: data.cancel_deadline_hours,
            ...(data.cancel_policy_text ? { policy_text: data.cancel_policy_text, show_policy_on_form: true } : {}),
          },
        }),
  };
  const fields = filledCustomFields(data);
  if (fields.length > 0) {
    config.custom_fields = [
      ...(base.custom_fields || []),
      ...fields.map((f) => ({
        id: idFor('field'),
        type: f.type,
        title: f.label,
        required: f.required,
        ...(isChoiceFieldType(f.type) ? { options: f.options.map((o) => ({ label: o, value: o })) } : {}),
      })),
    ] as FormConfig['custom_fields'];
  }
  if (!hidden.includes('staff') && data.staff_enabled && staffNames.length > 0) {
    config.staff_selection = {
      ...(base.staff_selection || {}),
      enabled: false,
      allow_no_preference: data.staff_allow_no_preference,
      staff: staffNames.map((name) => ({ id: idFor('staff'), name, calendar_id: '' })),
    };
  }
  return config;
}

/** 取り込んだあとに、構築する人が手でやること（確認の画面に出す） */
export function hearingImportTodos(sheet: Pick<HearingSheet, 'data' | 'pending'>): string[] {
  const d = sheet.data;
  const todos: string[] = [];
  if (d.form_type === 'line') todos.push('LIFF ID を入れてから「更新」する');
  if (!hearingHiddenSections(d).includes('staff') && d.staff_enabled && d.staff_names.filter(Boolean).length > 0) todos.push('スタッフごとの Google カレンダーを設定してから、スタッフ選択を ON にする（取り込みでは OFF のまま名前だけ入ります）');
  if (d.memo) todos.push('「そのほかの要望」を読んで、必要な設定を足す');
  for (const key of sheet.pending) todos.push(`あとで確認: ${RESERVATION_PENDING_ITEMS[key] || key}`);
  return todos;
}

const yen = (n: number) => `${n.toLocaleString('ja-JP')}円`;

/** 確認の画面・一覧に出す内容（見出し → 行） */
export function summarizeReservationHearing(data: ReservationHearingData): Array<{ label: string; lines: string[] }> {
  const out: Array<{ label: string; lines: string[] }> = [];
  out.push({ label: 'フォーム', lines: [`${data.form_name || '（フォーム名なし）'}（${data.form_type === 'line' ? 'LINE' : 'Web'}）`] });
  const menuLines: string[] = [];
  for (const c of filledCategories(data)) {
    if (c.name) menuLines.push(`【${c.name}】`);
    for (const m of c.menus) {
      menuLines.push(`${m.name} ${yen(m.price)} / ${m.duration}分`);
      for (const o of m.options) menuLines.push(`　＋ ${o.name} ${yen(o.price)}${o.duration ? ` / ${o.duration}分` : ''}`);
    }
  }
  if (data.multiple_selection) menuLines.push('メニューを 2 つ以上選べる');
  out.push({ label: 'メニュー', lines: menuLines.length > 0 ? menuLines : ['（なし）'] });
  out.push({
    label: '日時',
    lines: [
      data.booking_mode === 'calendar' ? 'カレンダーで空いている時間を選ぶ' : '第一〜第三希望の日時を選ぶ',
      `${data.time_interval}分ごと`,
      ...HEARING_WEEKDAYS.map((d) => {
        const h = data.business_hours[d.key];
        return `${d.label}: ${h.closed ? '定休日' : `${h.open}〜${h.close}`}`;
      }),
      ...(data.holidays_closed ? ['祝日は休み'] : []),
    ],
  });
  const hidden = hearingHiddenSections(data);
  if (!hidden.includes('rules')) {
    out.push({
      label: '受付のルール',
      lines: [
        `${data.min_advance_days === 0 ? '当日' : `${data.min_advance_days}日後`}から ${data.advance_booking_days}日先まで`,
        `同じ時間に ${data.max_concurrent}件まで`,
      ],
    });
  }
  const ask = ['お名前', ...(data.ask_phone ? ['電話番号'] : []), ...(data.ask_email ? ['メールアドレス'] : []), ...(data.ask_gender ? ['性別'] : []), ...(data.ask_visit_count ? ['ご来店回数'] : []), ...(data.ask_message ? ['メッセージ'] : [])];
  const fieldLines = filledCustomFields(data).map((f) => {
    const type = HEARING_FIELD_TYPES.find((t) => t.id === f.type)?.label || '';
    return `追加の質問: ${f.label}（${type}${f.required ? '・必須' : ''}）${f.options.length > 0 ? ` ${f.options.join(' / ')}` : ''}`;
  });
  out.push({ label: 'お客様に聞く項目', lines: [ask.join('・'), ...fieldLines] });
  if (!hidden.includes('staff') && data.staff_enabled) out.push({ label: 'スタッフの指名', lines: [data.staff_names.filter(Boolean).join('・') || '（名前なし）', data.staff_allow_no_preference ? '「指名なし」も選べる' : '必ず指名する'] });
  if (!hidden.includes('cancel')) {
    out.push({
      label: 'キャンセル',
      lines: [data.cancel_deadline_hours === 0 ? 'LINE からいつでもキャンセルできる' : `LINE からのキャンセルは ${data.cancel_deadline_hours}時間前まで`, ...(data.cancel_policy_text ? [data.cancel_policy_text] : [])],
    });
  }
  if (data.notice) out.push({ label: '注意書き', lines: [data.notice] });
  if (data.memo) out.push({ label: 'そのほかの要望', lines: [data.memo] });
  return out;
}

// ---------------------------------------------------------------------------
// 入力の画面の横に出す「進み具合」と「聞くこと・注意点」
// （画面共有で店舗の担当者にも見える。社内向けの言い方・ほかの店舗の話は書かない）
// ---------------------------------------------------------------------------

export type HearingSectionId = 'meeting' | 'form' | 'menus' | 'datetime' | 'hours' | 'rules' | 'customer' | 'staff' | 'cancel' | 'design' | 'memo';

export interface HearingSectionGuide {
  id: HearingSectionId;
  title: string;
  /** 「あとで確認」のキー（付けられない欄は null） */
  pendingKey: string | null;
  /** この欄で聞くこと */
  ask: string[];
  /** 決めるときの注意点 */
  notes: string[];
}

export const HEARING_SECTION_GUIDES: HearingSectionGuide[] = [
  {
    id: 'meeting', title: 'ミーティング', pendingKey: null,
    ask: ['店舗名（正式な表記）', '今日の日付と、担当者の名前'],
    notes: ['店舗名は、お客様に見える表記と同じにします（予約の確認メッセージなどに出ます）'],
  },
  {
    id: 'form', title: 'フォーム', pendingKey: 'form_name',
    ask: ['フォームの名前（例: ご予約フォーム / カウンセリング予約）', 'お客様は、公式 LINE から予約しますか？ それともホームページや Instagram から予約しますか？'],
    notes: [
      'LINE で予約 = 公式 LINE のトークから開きます。予約の確認・リマインダーが LINE で届きます',
      'Web で予約 = URL だけで開けます。LINE の友だちでない方も予約でき、確認はメールで届きます',
      '用途が違うとき（例: 新規の方用と、2 回目以降の方用）は、フォームを分けて作れます。シートも 1 つずつ作ります',
    ],
  },
  {
    id: 'menus', title: 'メニュー', pendingKey: 'menus',
    ask: ['メニューの名前・料金（税込か税抜か）・所要時間', 'メニューに足せるオプションはありますか？（例: トリートメント +1,100 円 / +10 分）', 'メニューを 2 つ以上まとめて予約することはありますか？'],
    notes: [
      '所要時間は、次の予約を入れられるまでの時間で入れます（片付け・準備の時間を含める）',
      '所要時間ぶん、予約のカレンダーが埋まります。短すぎると予約が重なります',
      'メニューが多いときは「詳細」→「カテゴリーを足す」でグループに分けると、お客様が選びやすくなります',
      '料金を出したくないメニュー・「〜円から」の表記は、「そのほかの要望」に書きます',
    ],
  },
  {
    id: 'datetime', title: '日時の選び方', pendingKey: 'booking_mode',
    ask: ['その場で予約を確定させますか？ それとも、希望を聞いてから店舗で日時を決めますか？', '予約の開始時刻は、何分ごとに選べるようにしますか？'],
    notes: [
      '空いている時間を選ぶ = Google カレンダーの予定を見て 〇✕ を出します。店舗の Google カレンダーとの連携が必要です',
      '第一〜第三希望を出す = 予約は確定しません。店舗からお客様へ、決まった日時を連絡します',
      '時間の刻みは、メニューの所要時間に合わせると無駄な空きが出にくくなります（60 分のメニューが中心なら 30 分か 60 分）',
    ],
  },
  {
    id: 'hours', title: '営業時間', pendingKey: 'business_hours',
    ask: ['曜日ごとの、予約を受け付ける時間', '定休日はありますか？', '祝日は営業しますか？', '最後の予約は、何時開始まで受けますか？'],
    notes: [
      '終了の時刻は「最後の予約が終わる時刻」です。18:00 までで 60 分のメニューなら、最後の開始は 17:00 です',
      'お昼休みなど、途中で受け付けない時間があるときは「そのほかの要望」に書きます',
      '不定休・臨時の休みは、Google カレンダーに予定を入れると、その時間が ✕ になります',
    ],
  },
  {
    id: 'rules', title: '受付のルール', pendingKey: 'booking_rules',
    ask: ['同じ時間に、何件まで予約を受けられますか？（席・ベッド・スタッフの数）', '当日の予約は受けますか？ 何日前までに予約が必要ですか？', '何日先まで予約を受けますか？'],
    notes: [
      '1 人で対応する店舗は「1 件」です。2 件以上にすると、同じ時間に予約が重なって入ります',
      '当日の「◯ 時間前まで」のような細かい締め切りは、「そのほかの要望」に書きます',
    ],
  },
  {
    id: 'customer', title: 'お客様に聞く項目', pendingKey: 'customer_items',
    ask: ['予約のときに、お客様から聞いておきたいことは何ですか？', '電話番号は必要ですか？', 'ほかに、予約の前に知っておきたいことはありますか？（例: 来店のきっかけ・気になっている所）'],
    notes: [
      '項目が多いほど、予約の途中でやめる方が増えます。当日に聞けば足りることは入れないのがおすすめです',
      'ここに無い質問は、「詳細」→「質問を足す」で自由に作れます（1 行で書く / 1 つ選ぶ / いくつでも選ぶ など）',
      '選んでもらう質問は、選択肢も一緒に聞いておきます',
      'Web で予約のフォームは、確認メールを送るためにメールアドレスが必要です',
    ],
  },
  {
    id: 'staff', title: 'スタッフの指名', pendingKey: 'staff',
    ask: ['お客様がスタッフを指名できるようにしますか？', '指名できるスタッフの名前（お客様に見える表記）', '指名しないお客様の予約は、どなたが担当しますか？', '指名料はありますか？'],
    notes: [
      'スタッフごとに Google カレンダーが必要です（スタッフごとの予定で空きを出すため）。用意できるかを確かめます',
      '指名料・スタッフごとの出勤日や時間は、「そのほかの要望」に書きます',
    ],
  },
  {
    id: 'cancel', title: 'キャンセルの決まり', pendingKey: 'cancel',
    ask: ['お客様が自分でキャンセルできるのは、いつまでにしますか？', '期限を過ぎたあとは、電話で連絡してもらいますか？', 'キャンセル料はありますか？'],
    notes: [
      '期限を過ぎると、LINE からはキャンセルできず「店舗へご連絡ください」と案内が出ます',
      '日時・メニューの変更も、同じ期限までお客様が LINE からできます',
      'キャンセル料の決まり（例: 前日 50%）は、「そのほかの要望」に書きます',
    ],
  },
  {
    id: 'design', title: '見た目・注意書き', pendingKey: 'design',
    ask: ['お店のイメージカラーはありますか？（ロゴやホームページの色）', '予約の前に、お客様に必ず読んでほしいことはありますか？'],
    notes: ['注意書きは、フォームのいちばん上に出ます。長いと読まれにくいので、3 行くらいまでがおすすめです', 'ロゴの画像・デザインの種類は、構築のときに設定します'],
  },
  {
    id: 'memo', title: 'そのほかの要望', pendingKey: null,
    ask: ['ここまでの項目に無いご要望はありますか？', 'いま使っている予約の方法で、困っていることはありますか？', 'いつから使い始めたいですか？'],
    notes: ['「できるかどうか分からない」ことも、そのまま書いておきます（構築のときに確かめて、お返事します）'],
  },
];

const CIRCLED = ['①', '②', '③', '④', '⑤', '⑥', '⑦', '⑧', '⑨'];

/** いま出している欄と、番号つきの見出し（出していない欄は入れない。番号は詰める） */
export function visibleHearingSections(data: Pick<ReservationHearingData, 'booking_mode'>): Array<HearingSectionGuide & { heading: string }> {
  const hidden = hearingHiddenSections(data);
  let n = 0;
  return HEARING_SECTION_GUIDES.filter((g) => !hidden.includes(g.id)).map((g) => ({
    ...g,
    heading: g.id === 'meeting' || g.id === 'memo' ? g.title : `${CIRCLED[n++]} ${g.title}`,
  }));
}

/** done = 入力済み / todo = まだ（必要な項目が足りない）/ later = あとで確認 / optional = 任意（初期値のままでも渡せる） */
export type HearingSectionStatus = 'done' | 'todo' | 'later' | 'optional';

/** 欄ごとの進み具合（横の一覧に出す） */
export function hearingSectionStatuses(v: { store_name: string; meeting_date: string | null; data: ReservationHearingData; pending: string[] }): Record<HearingSectionId, HearingSectionStatus> {
  const d = v.data;
  const out = {} as Record<HearingSectionId, HearingSectionStatus>;
  const hoursOk = (() => {
    const open = HEARING_WEEKDAYS.filter((day) => !d.business_hours[day.key].closed);
    return open.length > 0 && open.every((day) => d.business_hours[day.key].close > d.business_hours[day.key].open);
  })();
  const required: Partial<Record<HearingSectionId, boolean>> = {
    meeting: !!v.store_name.trim() && !!v.meeting_date,
    form: !!d.form_name.trim(),
    menus: filledCategories(d).length > 0,
    hours: hoursOk,
    staff: !d.staff_enabled || d.staff_names.some((n) => n.trim()),
  };
  for (const g of HEARING_SECTION_GUIDES) {
    if (g.pendingKey && v.pending.includes(g.pendingKey)) out[g.id] = 'later';
    else if (g.id in required) out[g.id] = required[g.id] ? (g.id === 'staff' && !d.staff_enabled ? 'optional' : 'done') : 'todo';
    else out[g.id] = g.id === 'memo' ? (d.memo.trim() ? 'done' : 'optional') : 'optional';
  }
  return out;
}
