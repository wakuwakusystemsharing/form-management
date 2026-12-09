/**
 * 「リマインド/フォローの設定」の画面の中身（純粋ロジック）
 * - 店舗の行から、リマインダー 3 種類・フォローメッセージの項目だけを取り出して編集し、PUT /api/stores/{storeId} に送る
 * - 文面の決め方そのものは src/lib/message-designs.ts
 */
import type { FlexContainer } from '@/types/line-flex';
import type { FollowBase, MessageDesign, MessageDesignKind, ReminderTemplate, Store, StoreMessageDesigns } from '@/types/store';
import {
  type MessageDesignMode,
  buildStarterDesign,
  canInheritDesign,
  defaultDesignMode,
  designContents,
  designModeOf,
  fillDesignPayload,
  normalizeMessageDesigns,
} from '@/lib/message-designs';
import { buildLinePayload } from '@/lib/line-flex-templates';
import { sampleReminderContext, type ReminderContext } from '@/lib/reminder-template';
import { sampleFollowContext } from '@/lib/follow-template';

/** この画面で扱う店舗の項目（店舗情報の編集ダイアログの保存からは外す） */
export const MESSAGE_SETTING_KEYS = [
  'reminder_enabled',
  'reminder_days_before',
  'reminder_time',
  'reminder_template',
  'reminder_same_day_enabled',
  'reminder_same_day_time',
  'reminder_before_time_enabled',
  'reminder_before_time_minutes',
  'follow_enabled',
  'follow_base',
  'follow_days_after',
  'follow_time',
  'follow_template',
  'message_designs',
] as const;

export interface MessageSettings {
  reminder_enabled: boolean;
  reminder_days_before: number;
  reminder_time: string;
  reminder_template: ReminderTemplate | null;
  reminder_same_day_enabled: boolean;
  reminder_same_day_time: string;
  reminder_before_time_enabled: boolean;
  reminder_before_time_minutes: number;
  follow_enabled: boolean;
  follow_base: FollowBase;
  follow_days_after: number;
  follow_time: string;
  follow_template: ReminderTemplate | null;
  message_designs: StoreMessageDesigns;
}

export function pickMessageSettings(store: Partial<Store> | null | undefined): MessageSettings {
  const s = store || {};
  return {
    reminder_enabled: s.reminder_enabled !== false,
    reminder_days_before: s.reminder_days_before || 1,
    reminder_time: s.reminder_time || '19:00',
    reminder_template: s.reminder_template ?? null,
    reminder_same_day_enabled: s.reminder_same_day_enabled === true,
    reminder_same_day_time: s.reminder_same_day_time || '09:00',
    reminder_before_time_enabled: s.reminder_before_time_enabled === true,
    reminder_before_time_minutes: s.reminder_before_time_minutes || 60,
    follow_enabled: s.follow_enabled === true,
    follow_base: s.follow_base === 'created_at' ? 'created_at' : 'reservation_date',
    follow_days_after: s.follow_days_after || 7,
    follow_time: s.follow_time || '12:00',
    follow_template: s.follow_template ?? null,
    message_designs: normalizeMessageDesigns(s.message_designs),
  };
}

/** 店舗情報の保存に、リマインダー・フォローの項目を入れない（古い値で上書きしないため） */
export function omitMessageSettings<T extends Record<string, unknown>>(body: T): Partial<T> {
  const out: Record<string, unknown> = { ...body };
  for (const key of MESSAGE_SETTING_KEYS) delete out[key];
  return out as Partial<T>;
}

/** その種類の ON / OFF */
export function isKindEnabled(s: MessageSettings, kind: MessageDesignKind): boolean {
  if (kind === 'reminder') return s.reminder_enabled;
  if (kind === 'same_day') return s.reminder_same_day_enabled;
  if (kind === 'before_time') return s.reminder_before_time_enabled;
  return s.follow_enabled;
}

/** 「かんたん」の文面（当日・直前は個別の文面。まだ無ければ予約リマインダーの文面） */
export function simpleTemplateFor(s: MessageSettings, kind: MessageDesignKind): ReminderTemplate | null {
  if (kind === 'reminder') return s.reminder_template;
  if (kind === 'follow') return s.follow_template;
  return s.message_designs[kind]?.simple ?? s.reminder_template;
}

/** 「かんたん」の文面を変える */
export function setSimpleTemplate(s: MessageSettings, kind: MessageDesignKind, template: ReminderTemplate): MessageSettings {
  if (kind === 'reminder') return { ...s, reminder_template: template };
  if (kind === 'follow') return { ...s, follow_template: template };
  const current: MessageDesign = s.message_designs[kind] ?? { mode: 'simple' };
  return { ...s, message_designs: { ...s.message_designs, [kind]: { ...current, simple: template } } };
}

function clone<T>(v: T): T {
  return JSON.parse(JSON.stringify(v)) as T;
}

/** 自由に作るデザインの出発点（いま送られている文面と同じ見た目） */
export function starterFor(s: MessageSettings, kind: MessageDesignKind) {
  const reminderFlex = s.message_designs.reminder?.flex;
  if (canInheritDesign(kind) && designModeOf(s.message_designs, kind) === 'inherit' && designModeOf(s.message_designs, 'reminder') === 'flex' && reminderFlex) {
    return clone(reminderFlex);
  }
  return buildStarterDesign(kind, simpleTemplateFor(s, kind), { daysBefore: s.reminder_days_before, beforeMinutes: s.reminder_before_time_minutes });
}

/** 作り方を変える（作ったデザイン・個別の文面は消さない） */
export function changeDesignMode(s: MessageSettings, kind: MessageDesignKind, mode: MessageDesignMode): MessageSettings {
  const current: MessageDesign = s.message_designs[kind] ?? { mode: defaultDesignMode(kind) };
  const next: MessageDesign = { ...current, mode: mode === 'inherit' && !canInheritDesign(kind) ? 'simple' : mode };
  delete next.payload;
  if (next.mode === 'simple' && canInheritDesign(kind) && !next.simple) next.simple = clone(s.reminder_template ?? {});
  if (next.mode === 'flex' && !next.flex) next.flex = starterFor(s, kind);
  return { ...s, message_designs: { ...s.message_designs, [kind]: next } };
}

/** 自由に作るデザインを、「かんたん」の文面と同じ見た目から作り直す */
export function resetDesignFromSimple(s: MessageSettings, kind: MessageDesignKind): MessageSettings {
  const current: MessageDesign = s.message_designs[kind] ?? { mode: 'flex' };
  const flex = buildStarterDesign(kind, simpleTemplateFor(s, kind), { daysBefore: s.reminder_days_before, beforeMinutes: s.reminder_before_time_minutes });
  const next: MessageDesign = { ...current, mode: 'flex', flex };
  delete next.payload;
  return { ...s, message_designs: { ...s.message_designs, [kind]: next } };
}

/** その種類の設定が、何も設定していないのと同じか */
function isDefaultDesign(kind: MessageDesignKind, d: MessageDesign | undefined): boolean {
  if (!d) return true;
  return d.mode === defaultDesignMode(kind) && !d.flex && !d.simple;
}

/** PUT /api/stores/{storeId} に送る内容 */
export function buildMessageSettingsBody(s: MessageSettings, opts: { hadDesigns: boolean }): Record<string, unknown> {
  const { message_designs, ...rest } = s;
  const body: Record<string, unknown> = { ...rest };
  const designs: StoreMessageDesigns = {};
  for (const kind of Object.keys(message_designs) as MessageDesignKind[]) {
    const d = message_designs[kind];
    if (!d || isDefaultDesign(kind, d)) continue;
    const { payload: _payload, ...keep } = d;
    void _payload;
    designs[kind] = keep;
  }
  if (Object.keys(designs).length > 0) body.message_designs = designs;
  else if (opts.hadDesigns) body.message_designs = null;
  return body;
}

/** プレビューに使う見本の予約 */
export function sampleContextFor(s: MessageSettings, kind: MessageDesignKind, storeName: string): ReminderContext {
  if (kind === 'follow') return sampleFollowContext(storeName);
  if (kind === 'reminder') return sampleReminderContext(storeName, s.reminder_days_before);
  if (kind === 'same_day') return sampleReminderContext(storeName, 0);
  return { ...sampleReminderContext(storeName, 0), beforeMinutes: s.reminder_before_time_minutes };
}

/**
 * 自由に作ったデザインのプレビュー（見本の予約を差し込んだ内容）。
 * 「予約リマインダーと同じ」のときは予約リマインダーのデザイン。かんたん のときは null
 */
export function previewContentsFor(s: MessageSettings, kind: MessageDesignKind, storeName: string): FlexContainer | null {
  const mode = designModeOf(s.message_designs, kind);
  const source: MessageDesignKind = mode === 'inherit' ? 'reminder' : kind;
  if (designModeOf(s.message_designs, source) !== 'flex') return null;
  const contents = designContents(s.message_designs[source]?.flex);
  if (!contents) return null;
  const filled = fillDesignPayload(buildLinePayload('', contents), sampleContextFor(s, kind, storeName));
  return (filled.contents as FlexContainer) ?? null;
}
