'use client';

/**
 * 予約フォームごとの「連携するマイカレンダー」の設定欄（基本情報 → LINE LIFF ID の下）。
 * ON にすると、店舗が連携している Google アカウントのマイカレンダーから 1 つ選べる。
 * 純粋ロジックは src/lib/form-calendar.ts
 */
import React, { useEffect, useState } from 'react';
import { Form } from '@/types/form';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { fetchWithAuth } from '@/lib/client-auth';

interface CalendarOption {
  id: string;
  summary: string;
  primary: boolean;
}

interface Props {
  form: Form;
  onUpdate: (form: Form) => void;
  theme?: 'light' | 'dark';
}

type LoadState = 'idle' | 'loading' | 'ready' | 'error';

export default function FormCalendarSettings({ form, onUpdate, theme = 'light' }: Props) {
  const current = form.config?.basic_info?.form_calendar;
  const enabled = current?.enabled === true;
  const calendarId = current?.calendar_id || '';
  const storeId = form.store_id;
  const isStay = form.config?.calendar_settings?.booking_mode === 'stay';
  const usesStaffCalendars =
    form.config?.staff_selection?.enabled === true &&
    (form.config?.staff_selection?.staff || []).some((m) => m && m.calendar_id);

  const [state, setState] = useState<LoadState>('idle');
  const [error, setError] = useState('');
  const [calendars, setCalendars] = useState<CalendarOption[]>([]);
  const [storeCalendarId, setStoreCalendarId] = useState<string | null>(null);

  const update = (patch: Partial<NonNullable<typeof current>>) => {
    onUpdate({
      ...form,
      config: {
        ...form.config,
        basic_info: {
          ...form.config?.basic_info,
          form_calendar: {
            enabled,
            calendar_id: calendarId,
            ...(current?.calendar_name ? { calendar_name: current.calendar_name } : {}),
            ...(current?.include_store_calendar === true ? { include_store_calendar: true } : {}),
            ...patch,
          },
        },
      },
    });
  };

  // ON のあいだだけ、店舗が連携している Google アカウントのマイカレンダーを読む
  useEffect(() => {
    if (!enabled || !storeId || isStay) return;
    let cancelled = false;
    (async () => {
      setState('loading');
      setError('');
      try {
        const res = await fetchWithAuth(`/api/stores/${storeId}/calendar/list`);
        const json = await res.json().catch(() => ({}));
        if (cancelled) return;
        if (!res.ok) {
          setError(
            res.status === 400
              ? 'この店舗は Google アカウントを連携していないため、マイカレンダーを選べません。店舗ページの設定で Google カレンダーを連携してください。'
              : res.status === 501
                ? 'マイカレンダーの一覧は、ローカル環境では取得できません。'
                : (json && json.error) || 'マイカレンダーの一覧を取得できませんでした。'
          );
          setState('error');
          return;
        }
        setCalendars(Array.isArray(json.calendars) ? json.calendars : []);
        setStoreCalendarId(typeof json.current_calendar_id === 'string' ? json.current_calendar_id : null);
        setState('ready');
      } catch {
        if (cancelled) return;
        setError('マイカレンダーの一覧を取得できませんでした。');
        setState('error');
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [enabled, storeId, isStay]);

  const selectedMissing = state === 'ready' && !!calendarId && !calendars.some((c) => c.id === calendarId);
  const labelOf = (c: CalendarOption) =>
    `${c.summary || c.id}${c.primary ? '（メイン）' : ''}${c.id === storeCalendarId ? '（店舗のカレンダー）' : ''}`;

  return (
    <div className="space-y-3 pt-2 border-t" data-slot="form-calendar">
      <div className="flex items-center justify-between">
        <div>
          <Label htmlFor="form_calendar_enabled">このフォームと連携するマイカレンダーを選択</Label>
          <p className="text-xs text-muted-foreground mt-0.5">
            ON にすると、このフォームの予約を、店舗のカレンダーとは別のマイカレンダーに入れられます。OFF のときは店舗のカレンダー（店舗ページの「連携するカレンダーを選択」で選んだもの）を使います。
          </p>
        </div>
        <button
          id="form_calendar_enabled"
          type="button"
          role="switch"
          aria-checked={enabled}
          disabled={isStay}
          onClick={() => update({ enabled: !enabled })}
          className={`relative inline-flex h-6 w-11 items-center rounded-full transition-colors shrink-0 ml-4 disabled:opacity-50 ${
            enabled && !isStay ? 'bg-green-500' : theme === 'light' ? 'bg-gray-300' : 'bg-gray-600'
          }`}
        >
          <span
            className={`inline-block h-4 w-4 transform rounded-full bg-white transition-transform ${
              enabled && !isStay ? 'translate-x-6' : 'translate-x-1'
            }`}
          />
        </button>
      </div>

      {isStay && (
        <p className="text-xs text-muted-foreground">日時選択モードが「宿泊」のフォームでは使えません（店舗のカレンダーを使います）。</p>
      )}

      {enabled && !isStay && (
        <div className="space-y-3">
          <div className="space-y-2">
            <Label htmlFor="form_calendar_id">どのマイカレンダーと連携しますか</Label>
            {state === 'loading' && <p className="text-sm text-muted-foreground">マイカレンダーを読み込んでいます…</p>}
            {state === 'error' && <p className="text-sm text-destructive">{error}</p>}
            {state === 'ready' && calendars.length === 0 && (
              <p className="text-sm text-destructive">書き込めるマイカレンダーが見つかりませんでした。</p>
            )}
            {state === 'ready' && calendars.length > 0 && (
              <Select
                value={calendars.some((c) => c.id === calendarId) ? calendarId : ''}
                onValueChange={(id) => {
                  const picked = calendars.find((c) => c.id === id);
                  update({ calendar_id: id, calendar_name: picked?.summary || '' });
                }}
              >
                <SelectTrigger id="form_calendar_id" data-slot="form-calendar-select">
                  <SelectValue placeholder="マイカレンダーを選択" />
                </SelectTrigger>
                <SelectContent>
                  {calendars.map((c) => (
                    <SelectItem key={c.id} value={c.id}>
                      {labelOf(c)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            )}
            {state !== 'ready' && calendarId && (
              <p className="text-xs text-muted-foreground">いまの設定: {current?.calendar_name || calendarId}</p>
            )}
            {selectedMissing && (
              <p className="text-sm text-destructive">
                設定されているマイカレンダー（{current?.calendar_name || calendarId}）が、連携中の Google アカウントに見つかりません。選び直してください。
              </p>
            )}
            {state === 'ready' && !calendarId && (
              <p className="text-xs text-destructive">マイカレンダーを選ぶまでは、店舗のカレンダーを使います。</p>
            )}
          </div>

          <label className="flex items-start gap-2 cursor-pointer">
            <input
              type="checkbox"
              className="mt-1"
              checked={current?.include_store_calendar === true}
              onChange={(e) => update({ include_store_calendar: e.target.checked })}
              data-slot="form-calendar-include-store"
            />
            <span className="text-sm">
              店舗のカレンダーの予定も、空きの判定に数える
              <span className="block text-xs text-muted-foreground">
                OFF（既定）= 選んだマイカレンダーの予定だけで〇✕を決めます。ON = 店舗のカレンダーの予定（休みの予定や、ほかのフォームの予約など）も数えます。
              </span>
            </span>
          </label>

          <div className="text-xs text-muted-foreground space-y-1">
            <p>・設定を変えたあとは「更新」を押してください（お客様のフォームに反映されます）。</p>
            <p>・すでに入っている予約の予定は、元のカレンダーに残ります。変更・キャンセルしたときも、元のカレンダーの予定が更新されます。</p>
            {usesStaffCalendars && <p>・スタッフ選択でスタッフのカレンダーに入る予約は、今までどおりスタッフのカレンダーに入ります。</p>}
            <p>・選んだマイカレンダーに手で入れた予定は、管理画面の「カレンダー」タブに灰色の「予定あり」として表示されます。</p>
          </div>
        </div>
      )}
    </div>
  );
}
