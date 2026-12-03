'use client';

/**
 * カレンダーの「予定」（予約以外の予定 = 休み・私用・外出など）を入れる・変更する・消すダイアログ
 *
 * - 保存先は Google カレンダー（POST / PUT / DELETE /api/stores/{storeId}/calendar-events）。入れた時間は予約フォームで ✕ になる
 * - 変更できない予定（外部予約・予定を入れる機能を使わない店舗）は、内容を見るだけ
 * - 中身を表示しない設定の店舗では、Google カレンダーで入れた予定のタイトル・メモは空で出る。空のまま保存すれば、元の内容は変わらない
 */
import { useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { useToast } from '@/components/ui/use-toast';
import { fetchWithAuth } from '@/lib/client-auth';
import {
  CALENDAR_EVENT_MEMO_MAX,
  CALENDAR_EVENT_TITLE_MAX,
  EVENT_REPEAT_OPTIONS,
  busyEventLabel,
  describeEventRepeat,
  externalSourceLabel,
  validateCalendarEventInput,
  type BusyEventInfo,
  type CalendarEventInput,
  type EventCalendarKind,
  type EventRepeat,
  type EventRepeatFreq,
  type EventScope,
} from '@/lib/calendar-events';
import { WEEKDAY_LABELS, parseYmd, weekdayOf } from '@/lib/reservation-calendar';
import { EVENT_COLORS } from '@/lib/calendar-colors';

export interface CalendarEventTarget {
  ref: string;
  kind: EventCalendarKind;
  label: string;
  names?: string[];
  /** 「このカレンダーは〇〇予約フォームと連携しているカレンダーです」などの説明 */
  note?: string;
}

/** 開くときに渡す内容。info があれば既存の予定（変更 / 見るだけ）、無ければ新しい予定 */
export interface CalendarEventDraft {
  input: CalendarEventInput;
  /** 入れる先のカレンダー（名札） */
  ref: string;
  info?: BusyEventInfo;
}

interface Props {
  storeId: string;
  draft: CalendarEventDraft | null;
  targets: CalendarEventTarget[];
  onClose: () => void;
  /** 保存・削除のあと（カレンダーを読み込み直す） */
  onSaved: () => void;
}

/** よく使うタイトル（押すとタイトルに入る） */
const TITLE_PRESETS = ['休み', '休憩', '外出', '予約不可'];

function dateLabel(ymd: string): string {
  const p = parseYmd(ymd);
  return `${p.month}/${p.day}(${WEEKDAY_LABELS[weekdayOf(ymd)]})`;
}

function rangeLabel(info: BusyEventInfo): string {
  if (info.allDay) return info.startDate === info.endDate ? `${dateLabel(info.startDate)} 終日` : `${dateLabel(info.startDate)} 〜 ${dateLabel(info.endDate)} 終日`;
  if (info.startDate === info.endDate) return `${dateLabel(info.startDate)} ${info.startTime}〜${info.endTime}`;
  return `${dateLabel(info.startDate)} ${info.startTime} 〜 ${dateLabel(info.endDate)} ${info.endTime}`;
}

const fieldClass = 'h-10 rounded-md border bg-background px-2 text-base md:text-sm';

export default function CalendarEventDialog({ draft, onClose, ...rest }: Props) {
  // 中身は開くたびに作り直す（前の入力を残さない）
  return (
    <Dialog open={!!draft} onOpenChange={(open) => !open && onClose()}>
      {draft && <EventDialogBody draft={draft} onClose={onClose} {...rest} />}
    </Dialog>
  );
}

function EventDialogBody({ storeId, draft, targets, onClose, onSaved }: Props & { draft: CalendarEventDraft }) {
  const { toast } = useToast();
  const initialColor = draft.input.color ?? draft.info?.color ?? '';
  const [form, setForm] = useState<CalendarEventInput>(() => ({ ...draft.input, title: draft.input.title ?? '', memo: draft.input.memo ?? '', color: initialColor }));
  const [ref, setRef] = useState(draft.ref);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  // くり返し（入れるときだけ）と、くり返しの予定を変える範囲
  const [repeatFreq, setRepeatFreq] = useState<EventRepeatFreq | ''>('');
  const [repeatDays, setRepeatDays] = useState<number[]>([]);
  const [repeatUntil, setRepeatUntil] = useState('');
  const [scope, setScope] = useState<EventScope>('one');
  // 連打しても 1 回だけ送る（画面の状態が変わる前の 2 回目を止める）
  const lock = useRef(false);

  const info = draft.info;
  const readOnly = !!info && !info.editable;
  // 中身を表示しない設定で、Google カレンダーから入った予定（タイトル・メモが届いていない）
  const hidden = !!info && info.title === null;
  const target = targets.find((t) => t.ref === (info?.ref || ref));
  const targetLabel = target?.label;

  const patch = (next: Partial<CalendarEventInput>) => setForm((cur) => ({ ...cur, ...next }));

  // 開始日の曜日は、毎週のくり返しに必ず入る
  const startWeekday = /^\d{4}-\d{2}-\d{2}$/.test(form.start_date) ? weekdayOf(form.start_date) : null;
  const repeat: EventRepeat | null = repeatFreq
    ? {
        freq: repeatFreq,
        ...(repeatFreq === 'weekly' ? { weekdays: [...new Set([...(startWeekday === null ? [] : [startWeekday]), ...repeatDays])].sort((a, b) => a - b) } : {}),
        ...(repeatUntil ? { until: repeatUntil } : {}),
      }
    : null;

  const send = async (run: () => Promise<Response>, done: string, failed: string) => {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setError(null);
    try {
      const res = await run();
      const json = await res.json().catch(() => null);
      if (!res.ok) {
        setError(json?.error || `${failed}（エラーコード: ${res.status}）`);
        return;
      }
      toast({ title: done });
      onSaved();
      onClose();
    } catch {
      setError('通信に失敗しました。もう一度お試しください');
    } finally {
      lock.current = false;
      setBusy(false);
    }
  };

  const save = () => {
    // 中身が届いていない予定は、入力したときだけタイトル・メモを書き換える
    const body: Record<string, unknown> = { ...form, ref: info?.ref || ref };
    if (!info && repeat) body.repeat = repeat;
    // 色は、変えたときだけ送る（変えていない予定の色を書き換えない）
    if (info ? (form.color ?? '') === initialColor : !form.color) delete body.color;
    if (info?.recurring) body.scope = scope;
    if (hidden) {
      if (!String(form.title || '').trim()) delete body.title;
      if (!String(form.memo || '').trim()) delete body.memo;
    }
    const checked = validateCalendarEventInput(body);
    if (!checked.ok) {
      setError(checked.error);
      return;
    }
    const url = info ? `/api/stores/${storeId}/calendar-events/${encodeURIComponent(info.id)}` : `/api/stores/${storeId}/calendar-events`;
    void send(
      () => fetchWithAuth(url, { method: info ? 'PUT' : 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }),
      info ? (info.recurring && scope === 'all' ? 'くり返しの予定をすべて変更しました' : '予定を変更しました') : repeat ? 'くり返しの予定を入れました' : '予定を入れました',
      '予定を保存できませんでした'
    );
  };

  const remove = (target: EventScope = 'one') => {
    if (!info) return;
    void send(
      () => fetchWithAuth(`/api/stores/${storeId}/calendar-events/${encodeURIComponent(info.id)}?ref=${encodeURIComponent(info.ref)}${target === 'all' ? '&scope=all' : ''}`, { method: 'DELETE' }),
      target === 'all' ? 'くり返しの予定をすべて削除しました' : '予定を削除しました',
      '予定を削除できませんでした'
    );
  };

  return (
      <DialogContent className="max-w-md" data-slot="calendar-event-dialog">
        <DialogHeader>
          <DialogTitle>{readOnly ? (info?.external ? '外部の予約' : '予定') : info ? '予定を変更する' : '予定を入れる'}</DialogTitle>
          <DialogDescription>
            {readOnly
              ? info?.external
                ? '外部の予約サイトから入った予約です。キャンセルなどの操作は、予約管理から行います。'
                : 'Google カレンダーに入っている予定です。'
              : '休み・私用・外出などの予定です。Google カレンダーに保存され、この時間は予約フォームで ✕ になります。'}
          </DialogDescription>
        </DialogHeader>

        {readOnly && info && (
          <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-2 text-sm" data-slot="calendar-event-readonly">
            {info.external ? (
              <>
                <dt className="text-muted-foreground">予約サイト</dt>
                <dd className="font-medium">{externalSourceLabel(info.external.source)}</dd>
                <dt className="text-muted-foreground">お名前</dt>
                <dd className="font-medium">{info.external.name ? `${info.external.name} 様` : '（不明）'}</dd>
                {info.external.menu && (
                  <>
                    <dt className="text-muted-foreground">メニュー</dt>
                    <dd className="whitespace-pre-wrap break-words">{info.external.menu}</dd>
                  </>
                )}
                {info.external.staff && (
                  <>
                    <dt className="text-muted-foreground">担当</dt>
                    <dd>{info.external.staff}</dd>
                  </>
                )}
              </>
            ) : (
              <>
                <dt className="text-muted-foreground">タイトル</dt>
                <dd className="break-words font-medium">{busyEventLabel(info)}</dd>
              </>
            )}
            <dt className="text-muted-foreground">日時</dt>
            <dd className="tabular-nums">{rangeLabel(info)}</dd>
            {targetLabel && (
              <>
                <dt className="text-muted-foreground">カレンダー</dt>
                <dd>{targetLabel}</dd>
              </>
            )}
            {!info.external && info.memo && (
              <>
                <dt className="text-muted-foreground">メモ</dt>
                <dd className="whitespace-pre-wrap break-words">{info.memo}</dd>
              </>
            )}
          </dl>
        )}

        {!readOnly && (
          <div className="space-y-4 text-sm">
            <div className="space-y-1.5">
              <Label htmlFor="calendar-event-title">タイトル</Label>
              <Input
                id="calendar-event-title"
                value={form.title || ''}
                maxLength={CALENDAR_EVENT_TITLE_MAX}
                placeholder={hidden ? '（変えないときは空のまま）' : '例: 休み'}
                onChange={(e) => patch({ title: e.target.value })}
              />
              {!info && (
                <div className="flex flex-wrap gap-1.5" data-slot="calendar-event-presets">
                  {TITLE_PRESETS.map((t) => (
                    <button key={t} type="button" onClick={() => patch({ title: t })} className="rounded-full border px-2.5 py-1 text-xs text-muted-foreground hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
                      {t}
                    </button>
                  ))}
                </div>
              )}
              {hidden && <p className="text-xs text-muted-foreground">この店舗は、予定の中身を表示しない設定です。空のまま保存すると、タイトルとメモは今のまま変わりません。</p>}
            </div>

            <label className="inline-flex cursor-pointer items-center gap-2">
              <input
                type="checkbox"
                className="h-4 w-4 accent-[rgb(244,144,49)]"
                checked={form.all_day}
                onChange={(e) => patch(e.target.checked ? { all_day: true } : { all_day: false, start_time: form.start_time || '10:00', end_time: form.end_time || '11:00' })}
              />
              終日（1 日じゅう）
            </label>

            <div className="grid grid-cols-[auto_1fr] items-center gap-x-3 gap-y-3">
              <Label htmlFor="calendar-event-start-date" className="text-muted-foreground">
                開始
              </Label>
              <div className="flex flex-wrap gap-2">
                <input
                  id="calendar-event-start-date"
                  type="date"
                  value={form.start_date}
                  // 開始日を変えたら、終了日が前にならないように合わせる
                  onChange={(e) => patch({ start_date: e.target.value, ...(e.target.value && (form.end_date < e.target.value || form.end_date === form.start_date) ? { end_date: e.target.value } : {}) })}
                  className={fieldClass}
                />
                {!form.all_day && <input type="time" step={300} aria-label="開始の時刻" value={form.start_time || ''} onChange={(e) => patch({ start_time: e.target.value })} className={`${fieldClass} w-32`} />}
              </div>
              <Label htmlFor="calendar-event-end-date" className="text-muted-foreground">
                終了
              </Label>
              <div className="flex flex-wrap gap-2">
                <input id="calendar-event-end-date" type="date" value={form.end_date} min={form.start_date} onChange={(e) => patch({ end_date: e.target.value })} className={fieldClass} />
                {!form.all_day && <input type="time" step={300} aria-label="終了の時刻" value={form.end_time || ''} onChange={(e) => patch({ end_time: e.target.value })} className={`${fieldClass} w-32`} />}
              </div>
              {info ? (
                targetLabel && (
                  <>
                    <span className="text-muted-foreground">カレンダー</span>
                    <span>{targetLabel}</span>
                  </>
                )
              ) : (
                targets.length > 1 && (
                  <>
                    <Label htmlFor="calendar-event-target" className="text-muted-foreground">
                      カレンダー
                    </Label>
                    <select id="calendar-event-target" value={ref} onChange={(e) => setRef(e.target.value)} className={`${fieldClass} min-w-0`}>
                      {targets.map((t) => (
                        <option key={t.ref} value={t.ref}>
                          {t.label}
                        </option>
                      ))}
                    </select>
                  </>
                )
              )}
            </div>

            {target?.note && (
              <p className="rounded-md bg-muted/60 px-2 py-1.5 text-xs text-muted-foreground" data-slot="calendar-event-target-note">
                {target.note}
              </p>
            )}

            <div className="space-y-1.5" data-slot="calendar-event-color">
              <span className="text-sm font-medium">色（任意）</span>
              <div className="flex flex-wrap items-center gap-1.5" role="radiogroup" aria-label="予定の色">
                <button
                  type="button"
                  role="radio"
                  aria-checked={!form.color}
                  onClick={() => patch({ color: '' })}
                  className={`h-8 rounded-full border px-2.5 text-xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${!form.color ? 'border-foreground font-medium' : 'text-muted-foreground hover:bg-accent'}`}
                >
                  なし
                </button>
                {EVENT_COLORS.map((c) => (
                  <button
                    key={c.id}
                    type="button"
                    role="radio"
                    aria-checked={form.color === c.id}
                    aria-label={c.label}
                    title={c.label}
                    onClick={() => patch({ color: c.id })}
                    className="h-8 w-8 rounded-full border-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    style={{ backgroundColor: c.bg, borderColor: form.color === c.id ? c.text : c.border, boxShadow: form.color === c.id ? `0 0 0 2px #fff, 0 0 0 4px ${c.text}` : undefined }}
                  />
                ))}
              </div>
              <p className="text-xs text-muted-foreground">「なし」は、カレンダーごとの色になります。選んだ色は、Google カレンダーでも同じ色で表示されます。</p>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="calendar-event-memo">メモ（任意）</Label>
              <Textarea id="calendar-event-memo" rows={3} value={form.memo || ''} maxLength={CALENDAR_EVENT_MEMO_MAX} onChange={(e) => patch({ memo: e.target.value })} />
            </div>

            {!info && (
              <div className="space-y-2" data-slot="calendar-event-repeat">
                <div className="flex flex-wrap items-center gap-2">
                  <Label htmlFor="calendar-event-repeat" className="text-muted-foreground">
                    くり返し
                  </Label>
                  <select id="calendar-event-repeat" value={repeatFreq} onChange={(e) => setRepeatFreq(e.target.value as EventRepeatFreq | '')} className={fieldClass}>
                    <option value="">しない</option>
                    {EVENT_REPEAT_OPTIONS.map((o) => (
                      <option key={o.id} value={o.id}>
                        {o.label}
                      </option>
                    ))}
                  </select>
                </div>
                {repeatFreq === 'weekly' && (
                  <div className="flex flex-wrap gap-1.5" role="group" aria-label="くり返す曜日">
                    {WEEKDAY_LABELS.map((label, day) => {
                      const fixed = day === startWeekday;
                      const on = fixed || repeatDays.includes(day);
                      return (
                        <button
                          key={label}
                          type="button"
                          aria-pressed={on}
                          disabled={fixed}
                          onClick={() => setRepeatDays((cur) => (cur.includes(day) ? cur.filter((d) => d !== day) : [...cur, day]))}
                          className={`h-9 w-9 rounded-full border text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${on ? 'border-foreground bg-foreground text-background' : 'text-muted-foreground hover:bg-accent'}`}
                        >
                          {label}
                        </button>
                      );
                    })}
                  </div>
                )}
                {repeatFreq && (
                  <>
                    <div className="flex flex-wrap items-center gap-2">
                      <Label htmlFor="calendar-event-repeat-until" className="text-muted-foreground">
                        いつまで
                      </Label>
                      <input id="calendar-event-repeat-until" type="date" value={repeatUntil} min={form.start_date} onChange={(e) => setRepeatUntil(e.target.value)} className={fieldClass} />
                      <span className="text-xs text-muted-foreground">空なら、期限なし</span>
                    </div>
                    {repeat && startWeekday !== null && (
                      <p className="text-xs text-muted-foreground" data-slot="calendar-event-repeat-summary">
                        {describeEventRepeat(repeat, form.start_date)} にくり返します。
                        {repeatFreq === 'weekly' && '開始日の曜日は、必ず入ります。'}
                        {repeatFreq === 'monthly' && Number(form.start_date.slice(8)) > 28 && 'その日が無い月には入りません。'}
                      </p>
                    )}
                  </>
                )}
              </div>
            )}
            {info?.recurring && (
              <fieldset className="space-y-1.5 rounded-md border border-amber-200 bg-amber-50 p-2 text-xs text-amber-900" data-slot="calendar-event-scope">
                <legend className="sr-only">変える範囲</legend>
                <p className="font-medium">くり返しの予定です。どこまで変えますか？</p>
                <label className="flex cursor-pointer items-center gap-2">
                  <input type="radio" name="calendar-event-scope" checked={scope === 'one'} onChange={() => setScope('one')} />
                  この日だけ
                </label>
                <label className="flex cursor-pointer items-center gap-2">
                  <input type="radio" name="calendar-event-scope" checked={scope === 'all'} onChange={() => setScope('all')} />
                  くり返しのすべて（タイトル・メモ・時刻が変わります。日付は変わりません）
                </label>
              </fieldset>
            )}
            {!info && targets.find((t) => t.ref === ref)?.kind === 'store' && targets.some((t) => t.kind === 'staff') && (
              <p className="text-xs text-muted-foreground">スタッフ選択を使っている予約フォームは、スタッフごとのカレンダーで空きを見ます。スタッフの予約を止めるときは、「カレンダー」でそのスタッフを選んでください。</p>
            )}
          </div>
        )}

        {error && (
          <p className="rounded-md border border-red-200 bg-red-50 p-2 text-sm text-red-700" role="alert">
            {error}
          </p>
        )}

        <DialogFooter className="gap-2 sm:justify-between">
          {!readOnly && info ? (
            confirmDelete ? (
              <div className="flex flex-wrap items-center gap-2">
                <Button type="button" className="bg-red-600 text-white hover:bg-red-700" disabled={busy} onClick={() => remove('one')} data-slot="calendar-event-delete-confirm">
                  {info.recurring ? 'この日だけ削除' : '削除する'}
                </Button>
                {info.recurring && (
                  <Button type="button" className="bg-red-600 text-white hover:bg-red-700" disabled={busy} onClick={() => remove('all')} data-slot="calendar-event-delete-all">
                    すべて削除
                  </Button>
                )}
                <Button type="button" variant="outline" disabled={busy} onClick={() => setConfirmDelete(false)}>
                  やめる
                </Button>
              </div>
            ) : (
              <Button type="button" variant="outline" className="text-red-600 hover:text-red-700" disabled={busy} onClick={() => setConfirmDelete(true)} data-slot="calendar-event-delete">
                この予定を削除
              </Button>
            )
          ) : (
            <span />
          )}
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" disabled={busy} onClick={onClose}>
              {readOnly ? '閉じる' : 'やめる'}
            </Button>
            {!readOnly && !confirmDelete && (
              <Button type="button" disabled={busy} onClick={save} data-slot="calendar-event-save">
                {busy ? '保存中…' : info ? '変更する' : '予定を入れる'}
              </Button>
            )}
          </div>
        </DialogFooter>
      </DialogContent>
  );
}
