/**
 * ヒアリングシートの API の認可 — サーバー専用
 * - 使えるのは運営（マスター管理者・システム管理者）だけ。店舗管理者は 403、未ログインは 401
 * - システム管理者は自分のテナントのシートだけ（orgSlug）。マスター管理者はすべて（orgSlug = null）
 * - local 環境は認証スキップ（すべて見える）
 */
import { NextResponse } from 'next/server';
import { getAppEnvironment } from '@/lib/env';
import { getCurrentUserRole } from '@/lib/auth-helper';
import { isServiceAdmin } from '@/lib/supabase';
import type { HearingSheet } from '@/types/hearing';

export type HearingAccess =
  | { ok: true; orgSlug: string | null; userId: string | null; email: string | null }
  | { ok: false; response: NextResponse };

const deny = (status: number, error: string): HearingAccess => ({ ok: false, response: NextResponse.json({ error }, { status }) });

export async function authorizeHearing(request: Request): Promise<HearingAccess> {
  if (getAppEnvironment() === 'local') return { ok: true, orgSlug: null, userId: null, email: null };
  const role = await getCurrentUserRole(request);
  if (!role) return deny(401, '認証が必要です');
  if (role.role === 'master' || (role.email && isServiceAdmin(role.email))) return { ok: true, orgSlug: null, userId: role.userId, email: role.email || null };
  if (role.role === 'system') {
    if (!role.orgSlug) return deny(403, '所属テナントが見つかりません');
    return { ok: true, orgSlug: role.orgSlug, userId: role.userId, email: role.email || null };
  }
  return deny(403, 'この操作は管理者（運営）だけが行えます');
}

/** そのシートを見てよいか（ほかのテナントのシートは「無い」ものとして扱う） */
export function canAccessHearingSheet(access: { orgSlug: string | null }, sheet: Pick<HearingSheet, 'org_slug'>): boolean {
  return access.orgSlug === null || access.orgSlug === sheet.org_slug;
}

const SLUG = /^[a-z0-9][a-z0-9_-]{0,63}$/i;

/** シートを入れるテナント: システム管理者 = 自分のテナント / マスター管理者・local = 指定したテナント */
export function resolveHearingOrgSlug(access: { orgSlug: string | null }, requested: unknown): string | null {
  if (access.orgSlug) return access.orgSlug;
  return typeof requested === 'string' && SLUG.test(requested) ? requested : null;
}
