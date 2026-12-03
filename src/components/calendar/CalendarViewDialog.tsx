'use client';

/**
 * 「表示するカレンダーを選ぶ」: 連携中の Google アカウントのマイカレンダーから、カレンダーのタブに出すものを選ぶ
 * - GET / PUT /api/stores/{storeId}/calendar-view（カレンダーの ID は受け取らない。名札 key でやりとりする）
 * - 予約フォームなどですでに使っているカレンダーは、選ばなくても出る（外せない）
 * - 足したカレンダーは、見る・予定を入れるためのもの。予約フォームの空きには影響しない
 */
import { useEffect, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { useToast } from '@/components/ui/use-toast';
import { fetchWithAuth } from '@/lib/client-auth';
import { EXTRA_CALENDAR_MAX, type CalendarChoice } from '@/lib/extra-calendars';

interface Props {
  storeId: string;
  open: boolean;
  onClose: () => void;
  /** 保存のあと（カレンダーを読み込み直す） */
  onSaved: () => void;
}

export default function CalendarViewDialog({ open, onClose, ...rest }: Props) {
  return (
    <Dialog open={open} onOpenChange={(next) => !next && onClose()}>
      {open && <Body onClose={onClose} {...rest} />}
    </Dialog>
  );
}

function Body({ storeId, onClose, onSaved }: Omit<Props, 'open'>) {
  const { toast } = useToast();
  const [choices, setChoices] = useState<CalendarChoice[] | null>(null);
  const [selected, setSelected] = useState<string[]>([]);
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const lock = useRef(false);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await fetchWithAuth(`/api/stores/${storeId}/calendar-view`, { cache: 'no-store' });
        const json = await res.json().catch(() => null);
        if (cancelled) return;
        if (!res.ok || !json) setMessage(json?.error || 'カレンダーの一覧を取得できませんでした');
        else if (!json.available) setMessage(json.reason || 'この店舗では使えません');
        else {
          const list = (Array.isArray(json.calendars) ? json.calendars : []) as CalendarChoice[];
          setChoices(list);
          setSelected(list.filter((c) => c.selected && !c.inUse).map((c) => c.key));
        }
      } catch {
        if (!cancelled) setMessage('通信に失敗しました。もう一度お試しください');
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [storeId]);

  const save = async () => {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setMessage(null);
    try {
      const res = await fetchWithAuth(`/api/stores/${storeId}/calendar-view`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ keys: selected }) });
      const json = await res.json().catch(() => null);
      if (!res.ok) {
        setMessage(json?.error || `保存できませんでした（エラーコード: ${res.status}）`);
        return;
      }
      toast({ title: '表示するカレンダーを保存しました' });
      onSaved();
      onClose();
    } catch {
      setMessage('通信に失敗しました。もう一度お試しください');
    } finally {
      lock.current = false;
      setBusy(false);
    }
  };

  const over = selected.length > EXTRA_CALENDAR_MAX;

  return (
    <DialogContent className="max-w-md" data-slot="calendar-view-dialog">
      <DialogHeader>
        <DialogTitle>表示するカレンダーを選ぶ</DialogTitle>
        <DialogDescription>連携している Google アカウントのマイカレンダーから、この画面に出すものを選びます。足したカレンダーは、見る・予定を入れるためのもので、予約フォームの空きには影響しません。</DialogDescription>
      </DialogHeader>

      {message && (
        <p className="rounded-md border border-amber-200 bg-amber-50 p-2 text-sm text-amber-900" role="alert">
          {message}
        </p>
      )}
      {!choices && !message && <p className="text-sm text-muted-foreground">読み込んでいます…</p>}
      {choices && (
        <ul className="max-h-[55dvh] space-y-1 overflow-y-auto" data-slot="calendar-view-choices">
          {choices.length === 0 && <li className="text-sm text-muted-foreground">予定を入れられるマイカレンダーがありません。</li>}
          {choices.map((c) => {
            const checked = c.inUse || selected.includes(c.key);
            return (
              <li key={c.key}>
                <label className={`flex items-start gap-2 rounded-md px-2 py-2 text-sm ${c.inUse ? '' : 'cursor-pointer hover:bg-accent'}`}>
                  <input
                    type="checkbox"
                    className="mt-0.5 h-4 w-4 accent-[rgb(244,144,49)]"
                    checked={checked}
                    disabled={c.inUse}
                    onChange={() => setSelected((cur) => (cur.includes(c.key) ? cur.filter((k) => k !== c.key) : [...cur, c.key]))}
                  />
                  <span className="min-w-0">
                    <span className="font-medium">{c.name}</span>
                    {c.primary && <span className="ml-1.5 text-xs text-muted-foreground">（メイン）</span>}
                    {c.note && <span className="block text-xs text-muted-foreground">{c.note}</span>}
                    {c.inUse && <span className="block text-xs text-muted-foreground">予約で使っているので、いつも表示します。</span>}
                  </span>
                </label>
              </li>
            );
          })}
        </ul>
      )}
      {over && <p className="text-xs text-red-600">追加で表示できるカレンダーは {EXTRA_CALENDAR_MAX} 個までです。</p>}

      <DialogFooter className="gap-2">
        <Button type="button" variant="outline" disabled={busy} onClick={onClose}>
          やめる
        </Button>
        {choices && (
          <Button type="button" disabled={busy || over} onClick={save} data-slot="calendar-view-save">
            {busy ? '保存中…' : '保存'}
          </Button>
        )}
      </DialogFooter>
    </DialogContent>
  );
}
