import { NextResponse } from 'next/server';
import { getAppEnvironment } from '@/lib/env';
import { createAdminClient } from '@/lib/supabase';
import { authorizeStoreAccess } from '@/lib/store-access';
import { getCalendarClientForStore } from '@/lib/google-calendar';
import { normalizeForm } from '@/lib/form-normalizer';
import { evaluateFormCalendarStatus, type FormCalendarStatus } from '@/lib/form-calendar';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

interface FormCalendarRow {
  form_id: string;
  status: FormCalendarStatus;
  calendar_name: string;
}

/**
 * GET /api/stores/[storeId]/form-calendars
 * 「このフォームと連携するマイカレンダー」を ON にしている予約フォームについて、そのカレンダーがいまも使えるかを返す
 * （フォーム一覧の表示用。src/lib/form-calendar.ts）。カレンダーの ID は返さない。
 * ON にしているフォームが無い店舗では、Google には問い合わせない
 */
export async function GET(request: Request, { params }: { params: Promise<{ storeId: string }> }) {
  try {
    const { storeId } = await params;
    const auth = await authorizeStoreAccess(request, storeId);
    if (auth.response) return auth.response;

    // local は Google カレンダーを使わない
    if (getAppEnvironment() === 'local') return NextResponse.json({ forms: [] });

    const adminClient = createAdminClient();
    if (!adminClient) return NextResponse.json({ error: 'Supabase 接続エラー' }, { status: 500 });

    const { data: store } = await (adminClient as any)
      .from('stores')
      .select('google_calendar_id, google_calendar_source')
      .eq('id', storeId)
      .maybeSingle();
    if (!store) return NextResponse.json({ error: '店舗が見つかりません' }, { status: 404 });

    const { data: formRows } = await (adminClient as any)
      .from('reservation_forms')
      .select('id, store_id, config')
      .eq('store_id', storeId);
    const configs: Array<{ id: string; config: unknown }> = (Array.isArray(formRows) ? formRows : []).map((row: any) => {
      try {
        return { id: String(row.id), config: normalizeForm(row).config };
      } catch {
        return { id: String(row.id), config: null };
      }
    });

    // まず Google に問い合わせずに、対象のフォームがあるかを見る
    const targets = configs.filter((f) => evaluateFormCalendarStatus(f.config as any, store, null) !== null);
    if (targets.length === 0) return NextResponse.json({ forms: [] });

    // 連携中の Google アカウントで書き込めるカレンダー（取得できなければ null = 確認できなかった）
    let writableIds: string[] | null = null;
    if (store.google_calendar_source === 'store_oauth') {
      try {
        const client = await getCalendarClientForStore(storeId);
        if (client) {
          const list = await client.calendarList.list();
          writableIds = (list.data.items || [])
            .filter((c) => c.accessRole === 'writer' || c.accessRole === 'owner')
            .map((c) => c.id || '')
            .filter(Boolean);
        }
      } catch (e) {
        console.error(`[API] form-calendars: カレンダー一覧の取得に失敗 (store=${storeId}):`, e instanceof Error ? e.message : e);
      }
    }

    const forms: FormCalendarRow[] = [];
    for (const f of targets) {
      const info = evaluateFormCalendarStatus(f.config as any, store, writableIds);
      if (info) forms.push({ form_id: f.id, status: info.status, calendar_name: info.name });
    }
    return NextResponse.json({ forms });
  } catch (error) {
    console.error('[API] GET /api/stores/[storeId]/form-calendars error:', error);
    return NextResponse.json({ error: 'マイカレンダーの状態を確認できませんでした' }, { status: 500 });
  }
}
