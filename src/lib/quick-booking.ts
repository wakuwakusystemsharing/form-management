/**
 * カレンダーの中での予約の登録（電話・店頭で受けた予約を、カレンダーのタブからそのまま登録する）の純粋ロジック
 *
 * - 送り先は予約フォームと同じ POST /api/reservations（manual_entry: true = 店舗側手動予約フォームからの登録と同じ扱い）。
 *   空きの確認・Google カレンダーの予定・来店履歴・フォローの予定は、既存の API がそのまま行う
 * - 入れるのは お客様・メニュー（サブメニュー / オプション）・担当スタッフ・日時・メモ。
 *   カスタム項目・性別・ご来店回数・クーポン・指名料は扱わない（必要なときは店舗側手動予約フォームを開く）
 * - 使えるのは、カレンダー表示モードの LINE 予約フォームだけ
 */
import type { FormConfig } from '@/types/form';
import { resolvePriceMax } from '@/lib/price-range';
import { flattenSubOptions } from '@/lib/sub-options';

export const QUICK_BOOKING_NAME_MAX = 60;
export const QUICK_BOOKING_MESSAGE_MAX = 500;
/** 所要時間を手で決めるときの、いちばん長い選択肢（分） */
export const QUICK_BOOKING_DURATION_MAX = 800;
/** 所要時間を手で決めるときの選択肢（分）: 10 分刻みと 15 分刻みの両方を、小さい順に */
export const QUICK_BOOKING_DURATIONS: number[] = (() => {
  const list: number[] = [];
  for (let d = 5; d <= QUICK_BOOKING_DURATION_MAX; d += 5) {
    if (d % 10 === 0 || d % 15 === 0) list.push(d);
  }
  return list;
})();

/** 所要時間の選択肢の文字: 60 分以上は「○時間○分」も横に出す（例: 90 分（1時間30分）） */
export function quickDurationLabel(minutes: number): string {
  if (!(minutes >= 60)) return `${minutes} 分`;
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return `${minutes} 分（${h}時間${m > 0 ? `${m}分` : ''}）`;
}
/** メニューを選ばないときの所要時間 */
export const QUICK_BOOKING_DEFAULT_DURATION = 60;
/** 電話番号を聞いていないときに入れる値（予約 API・顧客の照合が「電話番号なし」として扱う） */
export const QUICK_BOOKING_NO_PHONE = '未記入';

interface PricedItem {
  id: string;
  name: string;
  price: number;
  priceMax: number;
  duration: number;
}

export interface QuickMenuChoice extends PricedItem {
  categoryId: string;
  categoryName: string;
  subMenus: PricedItem[];
  options: PricedItem[];
}

export interface QuickCategoryOption extends PricedItem {
  categoryId: string;
  categoryName: string;
}

export interface QuickMenuCatalog {
  menus: QuickMenuChoice[];
  categoryOptions: QuickCategoryOption[];
  /** メニューを 2 つ以上選べるか（カテゴリーまたいでの複数選択） */
  multiple: boolean;
  maxMenus: number;
}

const int = (v: unknown): number => {
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : 0;
};

function priced(item: { id: string; name: string; price?: number; price_max?: number; duration?: number }): PricedItem {
  return { id: item.id, name: item.name, price: int(item.price), priceMax: resolvePriceMax(item), duration: int(item.duration) };
}

/** このフォームをカレンダーの中から登録できない理由（登録できるなら null） */
export function quickBookingBlocker(config: FormConfig | null | undefined): string | null {
  if (!config) return 'フォームの設定を読み込めませんでした';
  if ((config.form_type ?? 'line') !== 'line') return 'Web 予約フォームは、ここからは登録できません';
  const mode = config.calendar_settings?.booking_mode ?? 'calendar';
  if (mode === 'stay') return '宿泊のフォームは、店舗側手動予約フォームから登録してください';
  if (mode === 'multiple_dates') return '希望日時を 3 つ聞くフォームは、店舗側手動予約フォームから登録してください';
  return null;
}

/** フォームの設定 → 選べるメニュー・オプション（オプションのオプションは「親（追加）」の名前で並べる） */
export function buildQuickMenuCatalog(config: FormConfig | null | undefined): QuickMenuCatalog {
  const menus: QuickMenuChoice[] = [];
  const categoryOptions: QuickCategoryOption[] = [];
  const structure = config?.menu_structure;
  const pushMenu = (m: any, categoryId: string, categoryName: string) => {
    if (!m || typeof m.id !== 'string') return;
    menus.push({
      ...priced(m),
      categoryId,
      categoryName,
      subMenus: (m.sub_menu_items || []).map(priced),
      options: flattenSubOptions(m.options || []).map(priced),
    });
  };
  for (const cat of structure?.categories || []) {
    const name = cat.display_name || cat.name || '';
    for (const m of cat.menus || []) pushMenu(m, cat.id, name);
    for (const o of flattenSubOptions(cat.options || [])) categoryOptions.push({ ...priced(o), categoryId: cat.id, categoryName: name });
  }
  for (const m of ((structure as any)?.menus || []) as unknown[]) pushMenu(m, '', '');
  const multiple = structure?.allow_cross_category_selection === true;
  const max = int(structure?.max_cross_category_selections);
  return { menus, categoryOptions, multiple, maxMenus: multiple ? Math.min(20, max || 3) : 1 };
}

export interface QuickSelectionState {
  menuIds: string[];
  /** メニュー ID → 選んだサブメニュー ID */
  subMenuIds: Record<string, string>;
  optionIds: string[];
}

export interface QuickSelection {
  menus: Array<Record<string, unknown>>;
  options: Array<Record<string, unknown>>;
  duration: number;
  price: number;
  priceMax: number;
}

const range = (min: number, max: number) => (max > min ? { price_max: max } : {});

/** 選んだ内容 → 予約に入れるメニュー・オプションと、合計（予約フォーム・管理画面の予約編集と同じ形） */
export function buildQuickSelection(catalog: QuickMenuCatalog, state: QuickSelectionState): QuickSelection {
  const menuIds = new Set(state.menuIds);
  const optionIds = new Set(state.optionIds);
  const menus: Array<Record<string, unknown>> = [];
  const options: Array<Record<string, unknown>> = [];
  const pickedCategories = new Set<string>();
  let duration = 0;
  let price = 0;
  let priceMax = 0;
  const add = (p: { price: number; priceMax: number; duration: number }) => {
    duration += p.duration;
    price += p.price;
    priceMax += p.priceMax;
  };
  for (const m of catalog.menus) {
    if (!menuIds.has(m.id)) continue;
    pickedCategories.add(m.categoryId);
    const sub = m.subMenus.find((s) => s.id === state.subMenuIds[m.id]);
    const base = sub || m;
    add(base);
    menus.push({ menu_id: m.id, menu_name: m.name, category_name: m.categoryName, price: base.price, ...range(base.price, base.priceMax), duration: base.duration, ...(sub ? { submenu_id: sub.id, submenu_name: sub.name } : {}) });
    for (const o of m.options) {
      if (!optionIds.has(o.id)) continue;
      add(o);
      options.push({ option_id: o.id, option_name: o.name, menu_id: m.id, price: o.price, ...range(o.price, o.priceMax), duration: o.duration });
    }
  }
  // カテゴリー共通オプションは、そのカテゴリーのメニューを選んでいるときだけ
  for (const o of catalog.categoryOptions) {
    if (!optionIds.has(o.id) || !pickedCategories.has(o.categoryId)) continue;
    add(o);
    options.push({ option_id: o.id, option_name: o.name, category_id: o.categoryId, price: o.price, ...range(o.price, o.priceMax), duration: o.duration });
  }
  return { menus, options, duration, price, priceMax };
}

/** メニューを押したときの、次の選択（1 つだけのフォームは入れ替え。上限を超えるぶんは選ばない） */
export function toggleQuickMenu(catalog: QuickMenuCatalog, menuIds: string[], id: string): string[] {
  if (menuIds.includes(id)) return menuIds.filter((m) => m !== id);
  if (!catalog.multiple) return [id];
  return menuIds.length >= catalog.maxMenus ? menuIds : [...menuIds, id];
}

export interface QuickBookingInput {
  storeId: string;
  formId: string;
  name: string;
  phone?: string;
  /** 顧客の一覧から選んだお客様の LINE ユーザー ID（あれば、その顧客に紐付く） */
  lineUserId?: string | null;
  date: string;
  time: string;
  /** 担当スタッフの ID / 'none' = 指名なし（空いているスタッフに自動で割り当て）/ 空 = スタッフ選択を使わない */
  staff?: string;
  selection: QuickSelection;
  /** 所要時間を手で決めたとき（分）。null = メニューの合計 */
  durationOverride?: number | null;
  message?: string;
}

export type QuickBookingPayload = { ok: true; body: Record<string, unknown>; duration: number } | { ok: false; error: string };

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;

/** 所要時間（分）: 手で決めた値 → メニューの合計 → 既定 */
export function quickBookingDuration(selection: QuickSelection, override?: number | null): number {
  const o = int(override);
  if (o > 0) return Math.min(24 * 60, o);
  return selection.duration > 0 ? selection.duration : QUICK_BOOKING_DEFAULT_DURATION;
}

/** 入力を確かめて、POST /api/reservations に送る内容を作る */
export function buildQuickBookingPayload(input: QuickBookingInput): QuickBookingPayload {
  const name = (input.name || '').trim().slice(0, QUICK_BOOKING_NAME_MAX);
  if (!name) return { ok: false, error: 'お名前を入力してください' };
  if (!DATE_RE.test(input.date) || !TIME_RE.test(input.time)) return { ok: false, error: '日時を正しく入力してください' };
  const phone = (input.phone || '').trim();
  if (phone && phone.replace(/\D/g, '').length < 6) return { ok: false, error: '電話番号を正しく入力してください（分からないときは空のままにします）' };
  const duration = quickBookingDuration(input.selection, input.durationOverride);
  const message = (input.message || '').trim().slice(0, QUICK_BOOKING_MESSAGE_MAX);
  const staff = input.staff || '';
  return {
    ok: true,
    duration,
    body: {
      form_id: input.formId,
      store_id: input.storeId,
      customer_name: name,
      customer_phone: phone || QUICK_BOOKING_NO_PHONE,
      customer_email: null,
      selected_menus: input.selection.menus,
      selected_options: input.selection.options,
      total_price: input.selection.price,
      total_duration: duration,
      reservation_date: input.date,
      reservation_time: input.time,
      message: message || null,
      customer_info: { total_price: input.selection.price, total_duration: duration },
      line_user_id: input.lineUserId || null,
      booking_mode: 'calendar',
      staff_id: staff && staff !== 'none' ? staff : null,
      staff_no_preference: staff === 'none',
      manual_entry: true,
    },
  };
}
