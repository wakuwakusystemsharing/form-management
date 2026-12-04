import { NextResponse } from 'next/server';
import { authorizeHearing, canAccessHearingSheet } from '@/lib/hearing-access';
import { getHearingSheet, HearingTableMissingError, updateHearingSheet } from '@/lib/hearing-repository';
import { authorizeUpperAdminStoreAccess } from '@/lib/store-access';

export const dynamic = 'force-dynamic';

/**
 * POST /api/hearing-sheets/{id}/import
 * - { store_id, form_id }: そのシートから作ったフォームを記録して「反映済み」にする
 *   （フォームを作るのは画面側 = 既存のフォーム作成・更新の API。ここは記録だけ）
 * - { done: true }: 変更の依頼を「対応済み」にする（kind = change だけ。{ store_id } を付けると、対応した店舗を記録する）
 * - { undo: true }: 「未反映」/「未対応」に戻す（作ったフォームは消さない）
 */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params;
    const access = await authorizeHearing(request);
    if (!access.ok) return access.response;
    const sheet = await getHearingSheet(id);
    if (!sheet || !canAccessHearingSheet(access, sheet)) return NextResponse.json({ error: 'ヒアリングシートが見つかりません' }, { status: 404 });
    const body = await request.json().catch(() => null);

    if (body && body.undo === true) {
      const updated = await updateHearingSheet(id, { status: 'ready', imported_store_id: null, imported_form_id: null, imported_at: null });
      return NextResponse.json({ sheet: updated });
    }

    if (sheet.kind === 'change') {
      if (!body || body.done !== true) return NextResponse.json({ error: '変更の依頼は、「対応済みにする」で完了にしてください' }, { status: 400 });
      if (sheet.status !== 'ready') return NextResponse.json({ error: sheet.status === 'imported' ? 'この依頼は、すでに対応済みです' : 'この依頼は、まだ入力中です' }, { status: 409 });
      const doneStore = typeof body.store_id === 'string' ? body.store_id : '';
      if (doneStore) {
        const auth = await authorizeUpperAdminStoreAccess(request, doneStore);
        if (auth.response) return auth.response;
      }
      const updated = await updateHearingSheet(id, { status: 'imported', imported_store_id: doneStore || null, imported_at: new Date().toISOString() });
      return NextResponse.json({ sheet: updated });
    }

    const storeId = body && typeof body.store_id === 'string' ? body.store_id : '';
    const formId = body && typeof body.form_id === 'string' ? body.form_id : '';
    if (!storeId || !formId) return NextResponse.json({ error: '店舗とフォームを指定してください' }, { status: 400 });
    // 取り込み先の店舗に、運営としてアクセスできること
    const auth = await authorizeUpperAdminStoreAccess(request, storeId);
    if (auth.response) return auth.response;
    if (sheet.status === 'imported') return NextResponse.json({ error: 'このシートは、すでに反映済みです' }, { status: 409 });
    if (sheet.status !== 'ready') return NextResponse.json({ error: 'このシートは、まだ入力中です' }, { status: 409 });
    const updated = await updateHearingSheet(id, {
      status: 'imported',
      imported_store_id: storeId,
      imported_form_id: formId,
      imported_at: new Date().toISOString(),
    });
    return NextResponse.json({ sheet: updated });
  } catch (error) {
    if (error instanceof HearingTableMissingError) return NextResponse.json({ error: error.message }, { status: 503 });
    console.error('[API] hearing-sheets import error:', error);
    return NextResponse.json({ error: '取り込みの記録に失敗しました' }, { status: 500 });
  }
}
