/**
 * 機能ガイドのクローザー用リンク（合言葉つきのリンク）
 *
 * - クローザー（商談担当）は管理画面のアカウントを持たないので、推測できない合言葉の入った
 *   リンク `/guide/{合言葉}` を知っている人だけが、ログインなしで機能ガイドを読める
 * - リンクは全員で 1 本。マスター管理者が発行・出し直し・停止する。出し直すと前のリンクは使えなくなる
 * - 保存先: admin_settings（key = feature_guide_closer_token。RLS でマスター管理者だけ。ここでは service_role で読む）。
 *   local は data/feature_guide_link.json
 * - 見せるのは「クローザー向け」の内容だけ（運営だけの分類・社内向けの注意・早見表は含めない）
 */
import { randomBytes, timingSafeEqual } from 'crypto';
import fs from 'fs';
import path from 'path';
import { getAppEnvironment } from '@/lib/env';
import { getSupabaseAdminClient } from '@/lib/supabase';

const SETTING_KEY = 'feature_guide_closer_token';
const LOCAL_FILE = path.join(process.cwd(), 'data', 'feature_guide_link.json');
/** 紛らわしい文字（0 o 1 l）を使わない 32 種類 */
const TOKEN_ALPHABET = 'abcdefghijkmnpqrstuvwxyz23456789';
export const GUIDE_LINK_TOKEN_LENGTH = 32;
const TOKEN_PATTERN = /^[a-z0-9]{32}$/;

export interface GuideLinkState {
  /** 発行していないときは null */
  token: string | null;
  updated_at: string | null;
}

const NOT_ISSUED: GuideLinkState = { token: null, updated_at: null };

/** 合言葉を作る（32 文字。1 文字 = 5 ビットなので、全部で 160 ビット） */
export function generateGuideLinkToken(): string {
  const bytes = randomBytes(GUIDE_LINK_TOKEN_LENGTH);
  let out = '';
  for (let i = 0; i < GUIDE_LINK_TOKEN_LENGTH; i++) out += TOKEN_ALPHABET[bytes[i] % TOKEN_ALPHABET.length];
  return out;
}

export function isGuideLinkTokenShape(value: unknown): value is string {
  return typeof value === 'string' && TOKEN_PATTERN.test(value);
}

/** 届いた合言葉が、保存してある合言葉と同じか（形がおかしい・未発行は false） */
export function matchesGuideLinkToken(given: unknown, saved: string | null): boolean {
  if (!isGuideLinkTokenShape(given) || !isGuideLinkTokenShape(saved)) return false;
  return timingSafeEqual(Buffer.from(given), Buffer.from(saved));
}

export function buildGuideLinkPath(token: string): string {
  return `/guide/${token}`;
}

function readLocal(): GuideLinkState {
  try {
    const v = JSON.parse(fs.readFileSync(LOCAL_FILE, 'utf8')) as Partial<GuideLinkState>;
    if (!isGuideLinkTokenShape(v.token)) return NOT_ISSUED;
    return { token: v.token, updated_at: typeof v.updated_at === 'string' ? v.updated_at : null };
  } catch {
    return NOT_ISSUED;
  }
}

function writeLocal(state: GuideLinkState): void {
  const dir = path.dirname(LOCAL_FILE);
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(LOCAL_FILE, JSON.stringify(state, null, 2));
}

/** いまのリンクの状態。読み取りに失敗したときは「発行していない」として返す（公開ページを開かせない側に倒す） */
export async function getGuideLinkState(): Promise<GuideLinkState> {
  if (getAppEnvironment() === 'local') return readLocal();
  const supabase = getSupabaseAdminClient();
  if (!supabase) return NOT_ISSUED;
  const { data, error } = await (supabase as any).from('admin_settings').select('value,updated_at').eq('key', SETTING_KEY).maybeSingle();
  if (error) {
    console.error('[FeatureGuideLink] 読み取りに失敗しました:', error);
    return NOT_ISSUED;
  }
  if (!isGuideLinkTokenShape(data?.value)) return NOT_ISSUED;
  return { token: data.value, updated_at: typeof data.updated_at === 'string' ? data.updated_at : null };
}

async function saveToken(token: string | null): Promise<GuideLinkState> {
  const updatedAt = new Date().toISOString();
  if (getAppEnvironment() === 'local') {
    writeLocal({ token, updated_at: updatedAt });
  } else {
    const supabase = getSupabaseAdminClient();
    if (!supabase) throw new Error('Supabase に接続できません');
      const { error } = await (supabase as any).from('admin_settings').upsert({ key: SETTING_KEY, value: token ?? '', updated_at: updatedAt }, { onConflict: 'key' });
    if (error) throw new Error(error.message || '保存に失敗しました');
  }
  return token ? { token, updated_at: updatedAt } : NOT_ISSUED;
}

/** リンクを発行する・出し直す（前のリンクは使えなくなる） */
export async function reissueGuideLink(): Promise<GuideLinkState> {
  return saveToken(generateGuideLinkToken());
}

/** リンクを止める（だれも開けなくなる） */
export async function disableGuideLink(): Promise<GuideLinkState> {
  return saveToken(null);
}

/** 届いた合言葉で、機能ガイドを見せてよいか */
export async function verifyGuideLinkToken(given: unknown): Promise<boolean> {
  if (!isGuideLinkTokenShape(given)) return false;
  const state = await getGuideLinkState();
  return matchesGuideLinkToken(given, state.token);
}
