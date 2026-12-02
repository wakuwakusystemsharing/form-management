import { NextRequest, NextResponse } from 'next/server';
import { getCurrentUser } from '@/lib/auth-helper';
import { getAppEnvironment } from '@/lib/env';
import { isMasterAdmin } from '@/lib/supabase';
import { buildGuideLinkPath, disableGuideLink, getGuideLinkState, reissueGuideLink, type GuideLinkState } from '@/lib/feature-guide-link';

export const dynamic = 'force-dynamic';

const NO_STORE = { headers: { 'Cache-Control': 'no-store' } };

/** マスター管理者だけが呼べる（local は認証スキップ）。だめなときは、そのまま返すレスポンス */
async function requireMaster(request: NextRequest): Promise<NextResponse | null> {
  if (getAppEnvironment() === 'local') return null;
  const user = await getCurrentUser(request);
  if (!user) return NextResponse.json({ error: '認証されていません' }, { status: 401 });
  if (!(await isMasterAdmin(user.id))) return NextResponse.json({ error: 'マスター管理者権限が必要です' }, { status: 403 });
  return null;
}

function toBody(state: GuideLinkState) {
  return { issued: !!state.token, path: state.token ? buildGuideLinkPath(state.token) : null, updated_at: state.updated_at };
}

/**
 * 機能ガイドのクローザー用リンク（合言葉つき。全員で 1 本）。**マスター管理者だけ**
 * - GET    いまのリンク（発行していなければ issued: false）
 * - POST   発行する・出し直す（前のリンクは使えなくなる）
 * - DELETE 止める（だれも開けなくなる）
 */
export async function GET(request: NextRequest) {
  try {
    const denied = await requireMaster(request);
    if (denied) return denied;
    return NextResponse.json(toBody(await getGuideLinkState()), NO_STORE);
  } catch (error) {
    console.error('[API] feature guide link error:', error);
    return NextResponse.json({ error: 'リンクの取得に失敗しました' }, { status: 500 });
  }
}

export async function POST(request: NextRequest) {
  try {
    const denied = await requireMaster(request);
    if (denied) return denied;
    return NextResponse.json(toBody(await reissueGuideLink()), NO_STORE);
  } catch (error) {
    console.error('[API] feature guide link reissue error:', error);
    return NextResponse.json({ error: 'リンクの発行に失敗しました' }, { status: 500 });
  }
}

export async function DELETE(request: NextRequest) {
  try {
    const denied = await requireMaster(request);
    if (denied) return denied;
    return NextResponse.json(toBody(await disableGuideLink()), NO_STORE);
  } catch (error) {
    console.error('[API] feature guide link disable error:', error);
    return NextResponse.json({ error: 'リンクの停止に失敗しました' }, { status: 500 });
  }
}
