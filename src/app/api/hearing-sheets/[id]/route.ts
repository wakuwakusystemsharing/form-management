import { NextResponse } from 'next/server';
import { authorizeHearing, canAccessHearingSheet } from '@/lib/hearing-access';
import { deleteHearingSheet, getHearingSheet, hearingInputColumns, HearingTableMissingError, updateHearingSheet } from '@/lib/hearing-repository';
import { HEARING_LIMITS, normalizeHearingInput, validateHearingInput } from '@/lib/hearing-sheet';
import type { HearingSheet } from '@/types/hearing';

export const dynamic = 'force-dynamic';

type Params = { params: Promise<{ id: string }> };

async function load(request: Request, id: string): Promise<{ response: NextResponse } | { sheet: HearingSheet }> {
  const access = await authorizeHearing(request);
  if (!access.ok) return { response: access.response };
  const sheet = await getHearingSheet(id);
  // ほかのテナントのシートは「無い」ものとして返す
  if (!sheet || !canAccessHearingSheet(access, sheet)) return { response: NextResponse.json({ error: 'ヒアリングシートが見つかりません' }, { status: 404 }) };
  return { sheet };
}

/** 構築する人のメモは、internal=1 のときだけ返す（ヒアリングシートの画面 = 画面共有で映る画面には渡さない） */
function toResponse(sheet: HearingSheet, internal: boolean) {
  const { internal_note, ...rest } = sheet;
  return internal ? { ...rest, internal_note } : rest;
}

/** GET /api/hearing-sheets/{id}?internal=1 */
export async function GET(request: Request, { params }: Params) {
  try {
    const { id } = await params;
    const found = await load(request, id);
    if ('response' in found) return found.response;
    const internal = new URL(request.url).searchParams.get('internal') === '1';
    return NextResponse.json({ sheet: toResponse(found.sheet, internal) }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    console.error('[API] hearing-sheets/[id] GET error:', error);
    return NextResponse.json({ error: 'ヒアリングシートの取得に失敗しました' }, { status: 500 });
  }
}

/**
 * PUT /api/hearing-sheets/{id}
 * - 内容の保存: { status, store_id, store_name, meeting_date, staff_name, data, pending }（反映済みのシートは変えられない）
 * - 構築する人のメモだけ: { internal_note }
 */
export async function PUT(request: Request, { params }: Params) {
  try {
    const { id } = await params;
    const found = await load(request, id);
    if ('response' in found) return found.response;
    const body = await request.json().catch(() => null);
    if (!body || typeof body !== 'object') return NextResponse.json({ error: '内容が読み取れませんでした' }, { status: 400 });

    if (typeof body.internal_note === 'string' && body.data === undefined) {
      const updated = await updateHearingSheet(id, { internal_note: body.internal_note.slice(0, HEARING_LIMITS.memo) });
      return updated ? NextResponse.json({ sheet: toResponse(updated, true) }) : NextResponse.json({ error: 'ヒアリングシートが見つかりません' }, { status: 404 });
    }

    if (found.sheet.status === 'imported') {
      return NextResponse.json({ error: 'このシートは反映済みのため、変更できません' }, { status: 409 });
    }
    // 種類（予約フォーム / 変更の依頼）は、作ったあとは変えられない
    const input = normalizeHearingInput({ ...body, kind: found.sheet.kind });
    const errors = validateHearingInput(input);
    if (errors.length > 0) return NextResponse.json({ error: errors[0], details: errors }, { status: 400 });
    const updated = await updateHearingSheet(id, hearingInputColumns(input));
    return updated ? NextResponse.json({ sheet: toResponse(updated, false) }) : NextResponse.json({ error: 'ヒアリングシートが見つかりません' }, { status: 404 });
  } catch (error) {
    if (error instanceof HearingTableMissingError) return NextResponse.json({ error: error.message }, { status: 503 });
    console.error('[API] hearing-sheets/[id] PUT error:', error);
    return NextResponse.json({ error: 'ヒアリングシートを保存できませんでした' }, { status: 500 });
  }
}

/** DELETE /api/hearing-sheets/{id} */
export async function DELETE(request: Request, { params }: Params) {
  try {
    const { id } = await params;
    const found = await load(request, id);
    if ('response' in found) return found.response;
    await deleteHearingSheet(id);
    return NextResponse.json({ success: true });
  } catch (error) {
    console.error('[API] hearing-sheets/[id] DELETE error:', error);
    return NextResponse.json({ error: 'ヒアリングシートを削除できませんでした' }, { status: 500 });
  }
}
