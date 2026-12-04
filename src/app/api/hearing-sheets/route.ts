import { NextResponse } from 'next/server';
import { authorizeHearing, resolveHearingOrgSlug } from '@/lib/hearing-access';
import { createHearingSheet, HearingTableMissingError, listHearingSheets } from '@/lib/hearing-repository';
import { normalizeHearingInput, validateHearingInput } from '@/lib/hearing-sheet';
import type { HearingSheet, HearingStatus } from '@/types/hearing';

export const dynamic = 'force-dynamic';

const STATUSES: HearingStatus[] = ['draft', 'ready', 'imported'];

/** 一覧に返す形（内容そのものは入れない。構築する人のメモは internal=1 のときだけ） */
function toListItem(sheet: HearingSheet, internal: boolean) {
  const { data, change, survey, lottery, wall, richmenu, internal_note, ...rest } = sheet;
  void richmenu;
  void wall;
  void lottery;
  void data;
  void change;
  void survey;
  return { ...rest, ...(internal ? { internal_note } : {}) };
}

/**
 * GET /api/hearing-sheets?tenant=&status=&internal=1
 * ヒアリングシートの一覧（運営だけ。システム管理者は自分のテナントのぶんだけ）
 */
export async function GET(request: Request) {
  try {
    const access = await authorizeHearing(request);
    if (!access.ok) return access.response;
    const { searchParams } = new URL(request.url);
    const status = searchParams.get('status');
    // マスター管理者は tenant で絞り込める。システム管理者は常に自分のテナント
    const orgSlug = access.orgSlug ?? resolveHearingOrgSlug(access, searchParams.get('tenant'));
    const sheets = await listHearingSheets({ orgSlug, status: STATUSES.includes(status as HearingStatus) ? (status as HearingStatus) : undefined });
    const internal = searchParams.get('internal') === '1';
    return NextResponse.json({ sheets: sheets.map((s) => toListItem(s, internal)) }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    console.error('[API] hearing-sheets GET error:', error);
    return NextResponse.json({ error: 'ヒアリングシートの取得に失敗しました' }, { status: 500 });
  }
}

/** POST /api/hearing-sheets … body: { tenant, status, store_id, store_name, meeting_date, staff_name, data, pending } */
export async function POST(request: Request) {
  try {
    const access = await authorizeHearing(request);
    if (!access.ok) return access.response;
    const body = await request.json().catch(() => null);
    if (!body || typeof body !== 'object') return NextResponse.json({ error: '内容が読み取れませんでした' }, { status: 400 });
    const orgSlug = resolveHearingOrgSlug(access, body.tenant);
    if (!orgSlug) return NextResponse.json({ error: 'テナントを指定してください' }, { status: 400 });
    const input = normalizeHearingInput(body);
    const errors = validateHearingInput(input);
    if (errors.length > 0) return NextResponse.json({ error: errors[0], details: errors }, { status: 400 });
    const sheet = await createHearingSheet(orgSlug, input, { id: access.userId, email: access.email });
    const { internal_note: _note, ...rest } = sheet;
    void _note;
    return NextResponse.json({ sheet: rest }, { status: 201 });
  } catch (error) {
    if (error instanceof HearingTableMissingError) return NextResponse.json({ error: error.message }, { status: 503 });
    console.error('[API] hearing-sheets POST error:', error);
    return NextResponse.json({ error: 'ヒアリングシートを保存できませんでした' }, { status: 500 });
  }
}
