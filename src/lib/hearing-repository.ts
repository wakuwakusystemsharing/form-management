/**
 * ヒアリングシートの保存先 — サーバー専用（fs / Supabase に依存。クライアントから import しない）
 * - local 環境は data/hearing_sheets.json、それ以外は hearing_sheets テーブル（RLS ポリシー無し = service_role だけ）
 * - テーブルが未適用の環境では、一覧は空・保存は HearingTableMissingError
 */
import fs from 'fs';
import path from 'path';
import { randomBytes } from 'crypto';
import { getAppEnvironment } from '@/lib/env';
import { createAdminClient } from '@/lib/supabase';
import { defaultReservationHearing, normalizeChangeRequest, normalizeReservationHearing, type HearingSheetInput } from '@/lib/hearing-sheet';
import { normalizeSurveyHearing } from '@/lib/hearing-survey';
import { normalizeLotteryHearing } from '@/lib/hearing-lottery';
import { normalizeWallHearing } from '@/lib/hearing-wall';
import { normalizeRichMenuHearing } from '@/lib/hearing-richmenu';
import type { HearingSheet, HearingStatus } from '@/types/hearing';

const TABLE = 'hearing_sheets';
// 呼ぶたびに決める（テストが作業フォルダーを差し替えられるように）
const dataDir = () => path.join(process.cwd(), 'data');
const localFile = () => path.join(dataDir(), 'hearing_sheets.json');
const isLocal = () => getAppEnvironment() === 'local';

export class HearingTableMissingError extends Error {
  constructor() {
    super('マイグレーションがまだ適用されていません（運営にご連絡ください）');
  }
}

const isMissingTable = (error: { code?: string; message?: string } | null | undefined) =>
  !!error && (error.code === '42P01' || error.code === 'PGRST205' || /hearing_sheets/.test(error.message || '') && /not find|does not exist/i.test(error.message || ''));

function readLocal(): HearingSheet[] {
  try {
    if (!fs.existsSync(localFile())) return [];
    const data = JSON.parse(fs.readFileSync(localFile(), 'utf-8'));
    return Array.isArray(data) ? data.map(toSheet) : [];
  } catch {
    return [];
  }
}

function writeLocal(rows: HearingSheet[]): void {
  if (!fs.existsSync(dataDir())) fs.mkdirSync(dataDir(), { recursive: true });
  fs.writeFileSync(localFile(), JSON.stringify(rows, null, 2));
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function client(): any {
  const c = createAdminClient();
  if (!c) throw new Error('Supabase 接続エラー');
  return c;
}

const STATUSES: HearingStatus[] = ['draft', 'ready', 'imported'];
const strOrNull = (v: unknown): string | null => (typeof v === 'string' && v ? v : null);

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function toSheet(row: any): HearingSheet {
  let data = row.data;
  if (typeof data === 'string') {
    try { data = JSON.parse(data); } catch { data = {}; }
  }
  let pending = row.pending;
  if (typeof pending === 'string') {
    try { pending = JSON.parse(pending); } catch { pending = []; }
  }
  // 予約フォーム以外は、内容を同じ data 列に入れている（local の JSON は change / survey に持つ）
  const isChange = row.kind === 'change';
  const isSurvey = row.kind === 'survey';
  const isLottery = row.kind === 'lottery';
  const isWall = row.kind === 'wall';
  const isRichMenu = row.kind === 'richmenu';
  return {
    id: String(row.id),
    org_slug: String(row.org_slug ?? ''),
    kind: isChange ? 'change' : isSurvey ? 'survey' : isLottery ? 'lottery' : isWall ? 'wall' : isRichMenu ? 'richmenu' : 'reservation',
    status: STATUSES.includes(row.status) ? row.status : 'draft',
    title: String(row.title ?? ''),
    store_id: strOrNull(row.store_id),
    store_name: String(row.store_name ?? ''),
    meeting_date: typeof row.meeting_date === 'string' ? row.meeting_date.slice(0, 10) : null,
    staff_name: String(row.staff_name ?? ''),
    data: isChange || isSurvey || isLottery || isWall || isRichMenu ? defaultReservationHearing() : normalizeReservationHearing(data),
    change: isChange ? normalizeChangeRequest(row.change ?? data) : null,
    survey: isSurvey ? normalizeSurveyHearing(row.survey ?? data) : null,
    lottery: isLottery ? normalizeLotteryHearing(row.lottery ?? data) : null,
    wall: isWall ? normalizeWallHearing(row.wall ?? data) : null,
    richmenu: isRichMenu ? normalizeRichMenuHearing(row.richmenu ?? data) : null,
    pending: Array.isArray(pending) ? pending.filter((k: unknown): k is string => typeof k === 'string') : [],
    internal_note: String(row.internal_note ?? ''),
    imported_store_id: strOrNull(row.imported_store_id),
    imported_form_id: strOrNull(row.imported_form_id),
    imported_at: strOrNull(row.imported_at),
    created_by: strOrNull(row.created_by),
    created_by_email: strOrNull(row.created_by_email),
    created_at: String(row.created_at ?? ''),
    updated_at: String(row.updated_at ?? row.created_at ?? ''),
  };
}

const newId = () => randomBytes(9).toString('base64url').replace(/[^A-Za-z0-9]/g, 'x').slice(0, 12).toLowerCase();

export interface HearingListFilter {
  /** null = すべてのテナント（マスター管理者） */
  orgSlug: string | null;
  status?: HearingStatus;
}

/** 新しい順の一覧 */
export async function listHearingSheets(filter: HearingListFilter): Promise<HearingSheet[]> {
  if (isLocal()) {
    return readLocal()
      .filter((s) => (!filter.orgSlug || s.org_slug === filter.orgSlug) && (!filter.status || s.status === filter.status))
      .sort((a, b) => (a.updated_at < b.updated_at ? 1 : -1));
  }
  let query = client().from(TABLE).select('*').order('updated_at', { ascending: false }).limit(500);
  if (filter.orgSlug) query = query.eq('org_slug', filter.orgSlug);
  if (filter.status) query = query.eq('status', filter.status);
  const { data, error } = await query;
  if (error) {
    if (isMissingTable(error)) return [];
    throw new Error(error.message);
  }
  return (data || []).map(toSheet);
}

export async function getHearingSheet(id: string): Promise<HearingSheet | null> {
  if (!/^[a-z0-9]{6,32}$/.test(id)) return null;
  if (isLocal()) return readLocal().find((s) => s.id === id) || null;
  const { data, error } = await client().from(TABLE).select('*').eq('id', id).maybeSingle();
  if (error) {
    if (isMissingTable(error)) return null;
    throw new Error(error.message);
  }
  return data ? toSheet(data) : null;
}

function inputColumns(input: HearingSheetInput) {
  return {
    kind: input.kind,
    status: input.status,
    title: input.title,
    store_id: input.store_id,
    store_name: input.store_name,
    meeting_date: input.meeting_date,
    staff_name: input.staff_name,
    data: input.change ?? input.survey ?? input.lottery ?? input.wall ?? input.richmenu ?? input.data,
    pending: input.pending,
  };
}

export async function createHearingSheet(orgSlug: string, input: HearingSheetInput, by: { id: string | null; email: string | null }): Promise<HearingSheet> {
  const now = new Date().toISOString();
  const row = {
    id: newId(),
    org_slug: orgSlug,
    ...inputColumns(input),
    internal_note: '',
    imported_store_id: null,
    imported_form_id: null,
    imported_at: null,
    created_by: by.id,
    created_by_email: by.email,
    created_at: now,
    updated_at: now,
  };
  if (isLocal()) {
    const rows = readLocal();
    const sheet = toSheet(row);
    writeLocal([sheet, ...rows]);
    return sheet;
  }
  const { data, error } = await client().from(TABLE).insert(row).select('*').single();
  if (error) {
    if (isMissingTable(error)) throw new HearingTableMissingError();
    throw new Error(error.message);
  }
  return toSheet(data);
}

/** 内容の更新・取り込みの記録・メモ。無ければ null */
export async function updateHearingSheet(id: string, patch: Partial<ReturnType<typeof inputColumns>> & Partial<Pick<HearingSheet, 'internal_note' | 'imported_store_id' | 'imported_form_id' | 'imported_at' | 'status'>>): Promise<HearingSheet | null> {
  const update = { ...patch, updated_at: new Date().toISOString() };
  if (isLocal()) {
    const rows = readLocal();
    const i = rows.findIndex((s) => s.id === id);
    if (i < 0) return null;
    const merged: Record<string, unknown> = { ...rows[i], ...update };
    // 内容を保存し直したときは、前の内容（change）を捨てて data から読み直す
    if ('data' in update) {
      delete merged.change;
      delete merged.survey;
      delete merged.lottery;
      delete merged.wall;
      delete merged.richmenu;
    }
    rows[i] = toSheet(merged);
    writeLocal(rows);
    return rows[i];
  }
  const { data, error } = await client().from(TABLE).update(update).eq('id', id).select('*').maybeSingle();
  if (error) {
    if (isMissingTable(error)) throw new HearingTableMissingError();
    throw new Error(error.message);
  }
  return data ? toSheet(data) : null;
}

export async function deleteHearingSheet(id: string): Promise<boolean> {
  if (isLocal()) {
    const rows = readLocal();
    const next = rows.filter((s) => s.id !== id);
    if (next.length === rows.length) return false;
    writeLocal(next);
    return true;
  }
  const { error } = await client().from(TABLE).delete().eq('id', id);
  if (error) throw new Error(error.message);
  return true;
}

export { inputColumns as hearingInputColumns };
