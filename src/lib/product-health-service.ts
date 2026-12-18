/**
 * プロダクトヘルススコアの材料を読む（サーバー専用）
 * - 全店舗ぶんを、表ごとに 1 回ずつ読む（必要な列だけ・1000 件ずつ全件）
 * - 表・列がまだ無い環境（マイグレーション未適用）では、その機能を 0 件として、ほかの集計は返す
 * - 件数と日時だけを扱う。お客様の情報・LINE のトークンは外に出さない
 */
import fs from 'fs';
import path from 'path';
import { getAppEnvironment } from '@/lib/env';
import { createAdminClient } from '@/lib/supabase';
import { fetchAllRows } from '@/lib/supabase-fetch-all';
import { HEALTH_WINDOW_DAYS, computeProductHealth, type HealthFeatureKey, type HealthRaw, type HealthStoreRow } from '@/lib/product-health';

const DAY_MS = 24 * 60 * 60 * 1000;
const DATA_DIR = path.join(process.cwd(), 'data');

export interface ProductHealthReport {
  generated_at: string;
  window_days: number;
  rows: HealthStoreRow[];
  /** 読めなかった材料（その機能は 0 件として数えている） */
  unavailable: string[];
}

function readJsonArray<T>(file: string): T[] {
  const p = path.join(DATA_DIR, file);
  if (!fs.existsSync(p)) return [];
  try {
    const arr = JSON.parse(fs.readFileSync(p, 'utf-8'));
    return Array.isArray(arr) ? (arr as T[]) : [];
  } catch {
    return [];
  }
}

type Row = Record<string, any>;

function loadLocalRaw(): HealthRaw {
  const stores = readJsonArray<Row>('stores.json');
  const published: string[] = [];
  for (const s of stores) {
    const forms = readJsonArray<Row>(`forms_${s.id}.json`);
    if (forms.some((f) => f.status === 'active')) published.push(s.id);
  }
  return {
    stores: stores.map((s) => ({
      id: s.id,
      name: s.name || '',
      created_at: s.created_at || null,
      calendar: !!s.google_calendar_id,
      line: !!s.line_channel_access_token,
    })),
    reservations: readJsonArray<Row>('reservations.json').map((r) => ({
      store_id: r.store_id,
      status: r.status,
      created_at: r.created_at,
      manual: r.customer_info?.entry_source === 'staff_manual',
    })),
    events: [
      ...readJsonArray<Row>('survey_responses.json').map((r) => ({ feature: 'survey' as const, store_id: r.store_id, at: r.submitted_at || r.created_at })),
      ...readJsonArray<Row>('lottery_entries.json')
        .filter((r) => r.status !== 'cancelled')
        .map((r) => ({ feature: 'lottery' as const, store_id: r.store_id, at: r.entered_at || r.created_at })),
    ],
    settings: stores.flatMap((s) => storeSettings(s)),
    logins: [],
    published_form_store_ids: published,
  };
}

/** 店舗の行から読める設定（リマインダー・フォロー） */
function storeSettings(s: Row): HealthRaw['settings'] {
  const out: HealthRaw['settings'] = [];
  const reminders = [s.reminder_enabled, s.reminder_same_day_enabled, s.reminder_before_time_enabled].filter((v) => v === true).length;
  if (reminders > 0) out.push({ feature: 'reminder', store_id: s.id, count: reminders });
  if (s.follow_enabled === true) out.push({ feature: 'follow', store_id: s.id, count: 1 });
  return out;
}

async function loadSupabaseRaw(now: Date): Promise<{ raw: HealthRaw; unavailable: string[] }> {
  const client = createAdminClient();
  if (!client) throw new Error('Supabase 接続エラー');
  const db = client as any;
  const since30 = new Date(now.getTime() - HEALTH_WINDOW_DAYS * DAY_MS).toISOString();
  const since60 = new Date(now.getTime() - HEALTH_WINDOW_DAYS * 2 * DAY_MS).toISOString();
  const unavailable: string[] = [];

  /** 読めなかったら空にして、名前を控える */
  const safe = async <T,>(name: string, run: () => Promise<T[]>): Promise<T[]> => {
    try {
      return await run();
    } catch (e) {
      console.error(`[product-health] ${name} を読めませんでした:`, e);
      unavailable.push(name);
      return [];
    }
  };
  /** 表から、条件に合う行を全部読む */
  const all = (table: string, columns: string, filter: (q: any) => any = (q) => q, orderBy = 'id') =>
    fetchAllRows<Row>((from, to) => filter(db.from(table).select(columns)).order(orderBy, { ascending: true }).range(from, to));

  const { data: storeData, error: storeError } = await db.from('stores').select('*');
  if (storeError) throw new Error(storeError.message || '店舗の取得に失敗しました');
  const storeRows = (storeData || []) as Row[];

  const [
    orgs, reservations, forms, admins,
    surveys, lottery, wall, broadcasts, chat, tickets, visitQr, waitlist, external,
    automations, lineMessages, richMenus, sources, digests,
  ] = await Promise.all([
    safe('テナント', () => all('organizations', 'id, name')),
    safe('予約', () => all('reservations', 'id, store_id, status, created_at, entry_source:customer_info->>entry_source', (q) => q.gte('created_at', since60))),
    safe('予約フォーム', () => all('reservation_forms', 'id, store_id', (q) => q.eq('status', 'active'))),
    safe('店舗管理者', () => all('store_admins', 'user_id, store_id', undefined, 'user_id')),
    safe('アンケート', () => all('surveys', 'id, store_id, submitted_at', (q) => q.gte('submitted_at', since30))),
    safe('抽選', () => all('lottery_entries', 'id, store_id, entered_at', (q) => q.gte('entered_at', since30).neq('status', 'cancelled'))),
    safe('寄せ書き', () => all('wall_posts', 'id, store_id, created_at', (q) => q.gte('created_at', since30).neq('status', 'deleted'))),
    safe('配信', () => all('broadcasts', 'id, store_id, created_at', (q) => q.gte('created_at', since30).is('automation_id', null).in('status', ['scheduled', 'sending', 'sent']))),
    safe('トーク', () => all('chat_messages', 'id, store_id, created_at', (q) => q.gte('created_at', since30).eq('direction', 'out'))),
    safe('回数券', () => all('customer_ticket_logs', 'id, store_id, action, created_at', (q) => q.gte('created_at', since30).in('action', ['issue', 'use']))),
    safe('来店 QR', () => all('visit_qr_scans', 'id, store_id, scanned_at', (q) => q.gte('scanned_at', since30))),
    safe('空き待ち', () => all('waitlist_entries', 'id, store_id, created_at', (q) => q.gte('created_at', since30))),
    safe('外部予約メール連携', () => all('external_reservations', 'id, store_id, created_at', (q) => q.gte('created_at', since30).eq('status', 'created'))),
    safe('自動配信', () => all('broadcast_automations', 'id, store_id', (q) => q.eq('enabled', true))),
    safe('LINE メッセージ', () => all('line_flex_messages', 'id, store_id', (q) => q.eq('enabled', true))),
    safe('リッチメニュー', () => all('line_rich_menus', 'id, store_id', (q) => q.eq('status', 'published'))),
    safe('流入経路', () => all('reservation_sources', 'id, store_id', (q) => q.eq('active', true))),
    safe('今日の予約まとめ', () => all('store_digest_settings', 'store_id, settings', undefined, 'store_id')),
  ]);

  // 店舗管理者の最後のログイン
  const logins: HealthRaw['logins'] = [];
  if (admins.length > 0) {
    try {
      const lastSignIn = new Map<string, string>();
      for (let page = 1; page <= 50; page += 1) {
        const { data, error } = await client.auth.admin.listUsers({ page, perPage: 1000 });
        if (error) throw error;
        const users = data?.users || [];
        for (const u of users) if (u.last_sign_in_at) lastSignIn.set(u.id, u.last_sign_in_at);
        if (users.length < 1000) break;
      }
      for (const a of admins) {
        const at = lastSignIn.get(a.user_id);
        if (at) logins.push({ store_id: a.store_id, at });
      }
    } catch (e) {
      console.error('[product-health] ログインの記録を読めませんでした:', e);
      unavailable.push('ログインの記録');
    }
  }

  const orgName = new Map(orgs.map((o) => [o.id, o.name as string]));
  const ev = (feature: HealthFeatureKey, rows: Row[], at: string, admin = false) =>
    rows.map((r) => ({ feature, store_id: r.store_id as string, at: r[at] as string, admin }));
  const countByStore = (feature: HealthFeatureKey, rows: Row[]): HealthRaw['settings'] => {
    const counts = new Map<string, number>();
    for (const r of rows) counts.set(r.store_id, (counts.get(r.store_id) || 0) + 1);
    return [...counts].map(([store_id, count]) => ({ feature, store_id, count }));
  };
  const digestOn = (settings: any) =>
    !!settings && typeof settings === 'object' && [settings.morning, settings.monthly, settings.reservation].some((v) => v?.enabled === true);

  const raw: HealthRaw = {
    stores: storeRows.map((s) => ({
      id: s.id,
      name: s.name || '',
      org_name: s.org_id ? orgName.get(s.org_id) || '' : '',
      created_at: s.created_at || null,
      calendar: !!s.google_calendar_id,
      line: !!s.line_channel_access_token,
    })),
    reservations: reservations.map((r) => ({ store_id: r.store_id, status: r.status, created_at: r.created_at, manual: r.entry_source === 'staff_manual' })),
    events: [
      ...ev('survey', surveys, 'submitted_at'),
      ...ev('lottery', lottery, 'entered_at'),
      ...ev('wall', wall, 'created_at'),
      ...ev('broadcast', broadcasts, 'created_at', true),
      ...ev('chat', chat, 'created_at', true),
      // 「渡した」は店舗の操作。「使った」は予約フォームから自動で減ることもあるので、管理画面の利用には数えない
      ...tickets.map((r) => ({ feature: 'ticket' as const, store_id: r.store_id as string, at: r.created_at as string, admin: r.action === 'issue' })),
      ...ev('visit_qr', visitQr, 'scanned_at'),
      ...ev('waitlist', waitlist, 'created_at'),
      ...ev('external', external, 'created_at'),
    ],
    settings: [
      ...storeRows.flatMap((s) => storeSettings(s)),
      ...countByStore('automation', automations),
      ...countByStore('line_message', lineMessages),
      ...countByStore('rich_menu', richMenus),
      ...countByStore('source', sources),
      ...digests.filter((d) => digestOn(d.settings)).map((d) => ({ feature: 'digest' as const, store_id: d.store_id as string, count: 1 })),
    ],
    logins,
    published_form_store_ids: [...new Set(forms.map((f) => f.store_id as string))],
  };
  return { raw, unavailable };
}

export async function getProductHealthReport(now: Date = new Date()): Promise<ProductHealthReport> {
  const loaded = getAppEnvironment() === 'local' ? { raw: loadLocalRaw(), unavailable: [] as string[] } : await loadSupabaseRaw(now);
  return {
    generated_at: now.toISOString(),
    window_days: HEALTH_WINDOW_DAYS,
    rows: computeProductHealth(loaded.raw, now),
    unavailable: loaded.unavailable,
  };
}
