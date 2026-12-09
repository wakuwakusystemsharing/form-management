'use client';

/**
 * 「リマインド/フォローの設定」（テナント側 店舗ページ → 予約フォームのタブ）
 * - 予約リマインダー / 当日リマインダー / 直前リマインダー / フォローメッセージ の ON / OFF・送るタイミング・文面
 * - 文面は種類ごとに「かんたん」（見出し・色・本文）か「自由に作る」（LINE メッセージと同じ編集画面）。
 *   当日・直前は「予約リマインダーと同じ」も選べる（既定）
 * - 保存は PUT /api/stores/{storeId}（この画面の項目だけを送る）。ロジックは src/lib/message-settings.ts
 */
import React, { useEffect, useRef, useState } from 'react';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { useToast } from '@/components/ui/use-toast';
import ReminderTemplateEditor from '@/components/ReminderTemplateEditor';
import FollowTemplateEditor from '@/components/FollowTemplateEditor';
import FlexPreview from '@/components/line-flex/FlexPreview';
import LineFlexEditorDialog, { type FlexFormOption } from '@/components/line-flex/LineFlexEditorDialog';
import { fetchWithAuth } from '@/lib/client-auth';
import { FOLLOW_DAYS_AFTER_OPTIONS, REMINDER_BEFORE_TIME_OPTIONS, formatMinutesJa } from '@/lib/follow-message-scheduler';
import { formLiffUrl } from '@/lib/line-flex-templates';
import { MESSAGE_DESIGN_KINDS, canInheritDesign, designModeOf, messageDesignLabel, validateDesignFlex, type MessageDesignMode } from '@/lib/message-designs';
import {
  type MessageSettings,
  buildMessageSettingsBody,
  changeDesignMode,
  isKindEnabled,
  pickMessageSettings,
  previewContentsFor,
  resetDesignFromSimple,
  setSimpleTemplate,
  simpleTemplateFor,
} from '@/lib/message-settings';
import type { LineFlexMessage } from '@/types/line-flex';
import type { MessageDesignFlex, MessageDesignKind, Store } from '@/types/store';

interface Props {
  storeId: string;
  store: Store;
  open: boolean;
  onClose: () => void;
  onSaved: (store: Store) => void;
}

const HOURS = Array.from({ length: 15 }, (_, i) => `${String(i + 7).padStart(2, '0')}:00`);

const MODE_LABELS: Record<MessageDesignMode, { label: string; hint: string }> = {
  inherit: { label: '予約リマインダーと同じ', hint: '予約リマインダーの文面をそのまま使います（かんたん のときは、最初の見出しだけこの種類のものになります）' },
  simple: { label: 'かんたん', hint: '見出し・色・本文・末尾の一言を入れるだけ' },
  flex: { label: '自由に作る', hint: '画像・ボタン・色・並びを自由に変えられます（LINE メッセージと同じ編集画面）' },
};

function Toggle({ checked, onChange, label }: { checked: boolean; onChange: (v: boolean) => void; label: string }) {
  return (
    <div className="flex items-center gap-3">
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        aria-label={label}
        data-slot="message-settings-toggle"
        onClick={() => onChange(!checked)}
        className={`relative inline-flex h-6 w-11 items-center rounded-full transition-colors ${checked ? 'bg-primary' : 'bg-gray-300'}`}
      >
        <span className={`inline-block h-4 w-4 transform rounded-full bg-white transition-transform ${checked ? 'translate-x-6' : 'translate-x-1'}`} />
      </button>
      <span className="text-sm text-muted-foreground">{checked ? '有効' : '無効'}</span>
    </div>
  );
}

function Pick({ label, value, options, onChange, width = 'w-[150px]' }: { label: string; value: string; options: Array<{ value: string; label: string }>; onChange: (v: string) => void; width?: string }) {
  return (
    <div className="space-y-1">
      <Label className="text-xs">{label}</Label>
      <Select value={value} onValueChange={onChange}>
        <SelectTrigger className={width}><SelectValue /></SelectTrigger>
        <SelectContent>
          {options.map((o) => (
            <SelectItem key={o.value} value={o.value}>{o.label}</SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
}

/** 設定の中身（ダイアログの外でも描けるように分けてある = テスト用） */
export function MessageSettingsForm({
  value,
  onChange,
  storeName,
  hasToken,
  onEditDesign,
}: {
  value: MessageSettings;
  onChange: (next: MessageSettings) => void;
  storeName: string;
  hasToken: boolean;
  onEditDesign: (kind: MessageDesignKind) => void;
}) {
  const [kind, setKind] = useState<MessageDesignKind>('reminder');
  const s = value;
  const patch = (p: Partial<MessageSettings>) => onChange({ ...s, ...p });
  const enabled = isKindEnabled(s, kind);
  const mode = designModeOf(s.message_designs, kind);
  const modes: MessageDesignMode[] = canInheritDesign(kind) ? ['inherit', 'simple', 'flex'] : ['simple', 'flex'];
  const preview = previewContentsFor(s, kind, storeName);
  const designError = mode === 'flex' ? validateDesignFlex(s.message_designs[kind]?.flex) : null;
  const reminderMode = designModeOf(s.message_designs, 'reminder');

  const setEnabled = (v: boolean) => {
    if (kind === 'reminder') patch({ reminder_enabled: v });
    else if (kind === 'same_day') patch({ reminder_same_day_enabled: v });
    else if (kind === 'before_time') patch({ reminder_before_time_enabled: v });
    else patch({ follow_enabled: v });
  };

  return (
    <div className="space-y-4" data-slot="message-settings-form">
      <div className="flex flex-wrap gap-2" role="tablist">
        {MESSAGE_DESIGN_KINDS.map((k) => {
          const on = isKindEnabled(s, k.id);
          const active = k.id === kind;
          return (
            <button
              key={k.id}
              type="button"
              role="tab"
              aria-selected={active}
              data-slot={`message-settings-tab-${k.id}`}
              onClick={() => setKind(k.id)}
              className={`flex items-center gap-2 rounded-full border px-3 py-1.5 text-sm transition-colors ${active ? 'border-foreground bg-foreground text-background' : 'bg-background hover:bg-muted'}`}
            >
              {k.label}
              <span className={`rounded-full px-1.5 py-0.5 text-[10px] font-semibold leading-none ${on ? 'bg-emerald-100 text-emerald-800' : 'bg-gray-200 text-gray-600'}`}>{on ? 'ON' : 'OFF'}</span>
            </button>
          );
        })}
      </div>

      <section className="space-y-3 rounded-lg border p-3" data-slot="message-settings-timing">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h4 className="text-sm font-medium">{messageDesignLabel(kind)}</h4>
          <Toggle checked={enabled} onChange={setEnabled} label={`${messageDesignLabel(kind)}を送る`} />
        </div>
        {enabled && !hasToken && (
          <p className="rounded bg-red-50 px-2 py-1 text-xs text-red-700">
            LINE チャネルアクセストークンが未設定のため、送信されません。店舗情報の編集で設定してください。
          </p>
        )}

        {kind === 'reminder' && (
          <>
            <p className="text-xs text-muted-foreground">予約日の前の日（または数日前）の決まった時刻に、予約のお知らせを LINE で送ります。</p>
            {enabled && (
              <>
                <div className="flex flex-wrap items-start gap-4">
                  <Pick
                    label="何日前に送るか"
                    value={String(s.reminder_days_before)}
                    options={Array.from({ length: 7 }, (_, i) => ({ value: String(i + 1), label: i === 0 ? '前日（1日前）' : `${i + 1}日前` }))}
                    onChange={(v) => patch({ reminder_days_before: parseInt(v, 10) })}
                  />
                  <Pick label="送る時刻" value={s.reminder_time} options={HOURS.map((h) => ({ value: h, label: h }))} onChange={(v) => patch({ reminder_time: v })} />
                </div>
                <p className="text-xs text-muted-foreground">
                  {s.reminder_days_before === 1 ? '翌日' : `${s.reminder_days_before}日後`}の予約があるお客様に、{s.reminder_time} に送ります（設定時刻から数分以内に届きます。同じ予約には 1 回だけ）。
                </p>
              </>
            )}
          </>
        )}

        {kind === 'same_day' && (
          <>
            <p className="text-xs text-muted-foreground">予約の当日の決まった時刻に「本日の予約」を送ります。予約リマインダーとは別に ON / OFF できます（両方 ON なら 2 回届きます）。</p>
            {enabled && (
              <>
                <Pick label="送る時刻" value={s.reminder_same_day_time} options={HOURS.map((h) => ({ value: h, label: h }))} onChange={(v) => patch({ reminder_same_day_time: v })} />
                <p className="text-xs text-muted-foreground">当日に予約があるお客様へ {s.reminder_same_day_time} に送ります。その時点で予約時刻を過ぎている予約には送りません。</p>
              </>
            )}
          </>
        )}

        {kind === 'before_time' && (
          <>
            <p className="text-xs text-muted-foreground">予約時間の少し前に送ります。予約リマインダー・当日リマインダーとは別に ON / OFF できます。</p>
            {enabled && (
              <>
                <Pick
                  label="何分前に送るか"
                  width="w-[170px]"
                  value={String(s.reminder_before_time_minutes)}
                  options={REMINDER_BEFORE_TIME_OPTIONS.map((m) => ({ value: String(m), label: `${formatMinutesJa(m)}前` }))}
                  onChange={(v) => patch({ reminder_before_time_minutes: parseInt(v, 10) })}
                />
                <p className="text-xs text-muted-foreground">
                  予約時間の {formatMinutesJa(s.reminder_before_time_minutes)}前に送ります（送信は 10 分おきなので、最大 10 分ほど遅れることがあります）。送る時刻を過ぎてから入った予約・時刻の無い予約には送りません。
                </p>
              </>
            )}
          </>
        )}

        {kind === 'follow' && (
          <>
            <p className="text-xs text-muted-foreground">来店のあとに、お礼や次回のご予約の案内を LINE で送ります。</p>
            {enabled && (
              <>
                <div className="space-y-1">
                  <Label className="text-xs">いつを基準にするか</Label>
                  <div className="flex flex-wrap gap-4 text-sm">
                    <label className="flex cursor-pointer items-center gap-2">
                      <input type="radio" name="message_settings_follow_base" className="h-4 w-4" checked={s.follow_base === 'reservation_date'} onChange={() => patch({ follow_base: 'reservation_date' })} />
                      予約日（来店日）
                    </label>
                    <label className="flex cursor-pointer items-center gap-2">
                      <input type="radio" name="message_settings_follow_base" className="h-4 w-4" checked={s.follow_base === 'created_at'} onChange={() => patch({ follow_base: 'created_at' })} />
                      予約を受け付けた日
                    </label>
                  </div>
                </div>
                <div className="flex flex-wrap items-start gap-4">
                  <Pick
                    label="何日後に送るか"
                    value={String(s.follow_days_after)}
                    options={FOLLOW_DAYS_AFTER_OPTIONS.map((d) => ({ value: String(d), label: d === 1 ? '翌日（1日後）' : `${d}日後` }))}
                    onChange={(v) => patch({ follow_days_after: parseInt(v, 10) })}
                  />
                  <Pick label="送る時刻" value={s.follow_time} options={HOURS.map((h) => ({ value: h, label: h }))} onChange={(v) => patch({ follow_time: v })} />
                </div>
                <p className="text-xs text-muted-foreground">
                  {s.follow_base === 'reservation_date' ? '予約日（来店日）' : '予約を受け付けた日'}の {s.follow_days_after} 日後 {s.follow_time} に送ります。そのあとに次の予約が入っているお客様・同じ日に予約リマインダーが届くお客様には送りません。
                </p>
              </>
            )}
          </>
        )}
      </section>

      <section className="space-y-3 rounded-lg border p-3" data-slot="message-settings-design">
        <h4 className="text-sm font-medium">送る文面</h4>
        <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="文面の作り方">
          {modes.map((m) => (
            <button
              key={m}
              type="button"
              role="radio"
              aria-checked={mode === m}
              title={MODE_LABELS[m].hint}
              data-slot={`message-settings-mode-${m}`}
              onClick={() => { if (mode !== m) onChange(changeDesignMode(s, kind, m)); }}
              className={`rounded-md border px-3 py-1.5 text-sm transition-colors ${mode === m ? 'border-foreground bg-foreground text-background' : 'bg-background hover:bg-muted'}`}
            >
              {MODE_LABELS[m].label}
            </button>
          ))}
        </div>
        <p className="text-xs text-muted-foreground">{MODE_LABELS[mode].hint}</p>

        {mode === 'inherit' && reminderMode !== 'flex' && (
          <p className="rounded bg-muted/50 px-2 py-1.5 text-xs text-muted-foreground" data-slot="message-settings-inherit-note">
            予約リマインダーの文面（タブ「予約リマインダー」の「送る文面」）で送ります。この種類だけ別の文面にしたいときは、「かんたん」か「自由に作る」を選んでください。
          </p>
        )}

        {mode === 'simple' && kind === 'follow' && (
          <FollowTemplateEditor storeName={storeName} value={simpleTemplateFor(s, kind)} onChange={(t) => onChange(setSimpleTemplate(s, kind, t))} />
        )}
        {mode === 'simple' && kind !== 'follow' && (
          <ReminderTemplateEditor
            storeName={storeName}
            daysBefore={kind === 'reminder' ? s.reminder_days_before : 0}
            beforeMinutes={kind === 'before_time' ? s.reminder_before_time_minutes : undefined}
            value={simpleTemplateFor(s, kind)}
            onChange={(t) => onChange(setSimpleTemplate(s, kind, t))}
          />
        )}

        {(mode === 'flex' || (mode === 'inherit' && reminderMode === 'flex')) && (
          <div className="grid grid-cols-1 gap-4 md:grid-cols-[minmax(0,1fr)_360px]">
            <div className="space-y-2">
              {mode === 'inherit' ? (
                <p className="rounded bg-muted/50 px-2 py-1.5 text-xs text-muted-foreground" data-slot="message-settings-inherit-note">
                  予約リマインダーで作ったデザインをそのまま送ります。この種類だけ別のデザインにしたいときは「自由に作る」を選ぶと、いまのデザインを写して始められます。
                </p>
              ) : (
                <>
                  <div className="flex flex-wrap gap-2">
                    <Button type="button" onClick={() => onEditDesign(kind)} data-slot="message-settings-edit-design">デザインを編集</Button>
                    <Button
                      type="button"
                      variant="outline"
                      data-slot="message-settings-reset-design"
                      onClick={() => {
                        if (window.confirm('いまのデザインを消して、「かんたん」の文面と同じ見た目から作り直します。よろしいですか？')) onChange(resetDesignFromSimple(s, kind));
                      }}
                    >
                      「かんたん」の文面から作り直す
                    </Button>
                  </div>
                  {designError && <p className="text-xs text-destructive">{designError}</p>}
                  <ul className="list-disc space-y-1 pl-4 text-xs text-muted-foreground">
                    <li>文字の中の {'{お名前}'} {'{予約日時}'} {'{メニュー名}'} などは、送るときにお客様ごとの内容に置き換わります（右は見本の予約を入れた表示です）。</li>
                    <li>「デザインを編集」で、プレビューの文字・画像を直接さわって変えられます。画像・ボタンの追加、テンプレートからの作り直しもできます。</li>
                    <li>「押したら次のメッセージを送る」ボタンと、ボタンのタップ数の計測は使えません。</li>
                  </ul>
                </>
              )}
            </div>
            <div className="space-y-1">
              <Label className="text-xs">プレビュー（見本の予約で表示）</Label>
              <div className="max-h-[520px] overflow-y-auto rounded-md border [scrollbar-gutter:stable]" data-slot="message-settings-preview">
                <FlexPreview contents={preview} altText="" />
              </div>
            </div>
          </div>
        )}

        <p className="text-[11px] text-muted-foreground">
          LINE メッセージのタブで「{kind === 'follow' ? 'フォローメッセージ' : '予約リマインダー'}のあとに送る」にしたメッセージは、この文面のあとに続けて送られます。
        </p>
      </section>
    </div>
  );
}

export default function MessageSettingsDialog({ storeId, store, open, onClose, onSaved }: Props) {
  const { toast } = useToast();
  const [draft, setDraft] = useState<MessageSettings>(() => pickMessageSettings(store));
  const [saving, setSaving] = useState(false);
  const [dirty, setDirty] = useState(false);
  // 編集中のデザイン（initial は開いた時点の内容。描くたびに作り直すと、編集画面が入力中の内容を初期化してしまう）
  const [editor, setEditor] = useState<{ kind: MessageDesignKind; initial: LineFlexMessage | null } | null>(null);
  const editing = editor?.kind ?? null;
  const [forms, setForms] = useState<FlexFormOption[]>([]);
  // 初期化は開いたときだけ（開いているあいだに親の store が変わっても、入力中の内容を消さない）
  const wasOpen = useRef(false);
  useEffect(() => {
    if (open && !wasOpen.current) {
      setDraft(pickMessageSettings(store));
      setDirty(false);
      setEditor(null);
    }
    wasOpen.current = open;
  }, [open, store]);

  // 「デザインを編集」のボタンのリンク先に出す予約フォーム
  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    (async () => {
      try {
        const res = await fetchWithAuth(`/api/stores/${encodeURIComponent(storeId)}/forms`, { credentials: 'include', cache: 'no-store' });
        if (!res.ok || cancelled) return;
        const list = await res.json();
        setForms((Array.isArray(list) ? list : []).map((f: any) => ({ id: String(f.id), name: f.config?.basic_info?.form_name || f.form_name || f.name || '予約フォーム', liffUrl: formLiffUrl(f), form: f })));
      } catch {
        /* 補助のデータなので、失敗しても続ける */
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [open, storeId]);

  const change = (next: MessageSettings) => {
    setDraft(next);
    setDirty(true);
  };

  const save = async () => {
    for (const k of MESSAGE_DESIGN_KINDS) {
      if (designModeOf(draft.message_designs, k.id) !== 'flex') continue;
      const err = validateDesignFlex(draft.message_designs[k.id]?.flex);
      if (err) {
        toast({ title: `${k.label}: ${err}`, variant: 'destructive' });
        return;
      }
    }
    setSaving(true);
    try {
      const body = buildMessageSettingsBody(draft, { hadDesigns: !!store.message_designs && Object.keys(store.message_designs).length > 0 });
      const res = await fetchWithAuth(`/api/stores/${encodeURIComponent(storeId)}`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, credentials: 'include', body: JSON.stringify(body) });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json.error || '保存に失敗しました');
      toast({ title: 'リマインド/フォローの設定を保存しました' });
      setDirty(false);
      onSaved(json as Store);
      onClose();
    } catch (e) {
      toast({ title: e instanceof Error ? e.message : '保存に失敗しました', variant: 'destructive' });
    } finally {
      setSaving(false);
    }
  };

  const close = () => {
    if (dirty && !window.confirm('保存していない変更があります。閉じてもよろしいですか？')) return;
    onClose();
  };

  const openEditor = (kind: MessageDesignKind) => {
    const flex = draft.message_designs[kind]?.flex ?? null;
    const initial: LineFlexMessage | null = flex
      ? ({
          id: `design${kind.replace(/_/g, '')}`.slice(0, 12).padEnd(12, '0'),
          store_id: storeId,
          name: messageDesignLabel(kind),
          template: flex.template,
          data: flex.data,
          flex_override: flex.flex_override ?? null,
          alt_text: flex.alt_text ?? '',
          keywords: [],
          attach_confirm: false,
          attach_reminder: false,
          attach_follow: false,
          enabled: true,
          track_taps: false,
          items: [{ key: 'main', type: 'main' }],
          payload: null,
          payloads: null,
          links: {},
          reply_count: 0,
          tap_counts: {},
          branches: {},
          branch_payloads: {},
          show_choice_text: true,
          created_at: '',
          updated_at: '',
        } as LineFlexMessage)
      : null;
    setEditor({ kind, initial });
  };

  const submitDesign = (value: MessageDesignFlex) => {
    if (!editing) return;
    const current = draft.message_designs[editing] ?? { mode: 'flex' as const };
    change({ ...draft, message_designs: { ...draft.message_designs, [editing]: { ...current, mode: 'flex', flex: value } } });
    setEditor(null);
  };

  return (
    <>
      <Dialog open={open} onOpenChange={(o) => { if (!o) close(); }}>
        <DialogContent className="max-w-[calc(100%-1rem)] sm:max-w-5xl max-h-[92dvh] overflow-hidden flex flex-col p-0" data-slot="message-settings-dialog">
          <DialogHeader className="px-5 pt-5 pb-3 border-b">
            <DialogTitle>リマインド/フォローの設定</DialogTitle>
            <DialogDescription>予約のお知らせ（予約リマインダー・当日・直前）と、来店後のフォローメッセージを、種類ごとに設定します。変更は「保存」を押すと反映されます。</DialogDescription>
          </DialogHeader>
          <div className="flex-1 overflow-y-auto px-5 py-4 [scrollbar-gutter:stable]">
            <MessageSettingsForm value={draft} onChange={change} storeName={store.name} hasToken={!!(store.line_channel_access_token || '').trim()} onEditDesign={openEditor} />
          </div>
          <div className="border-t px-5 py-3 flex flex-wrap items-center gap-2">
            <Button type="button" onClick={save} disabled={saving} data-slot="message-settings-save">{saving ? '保存中…' : '保存'}</Button>
            {dirty && <span className="text-[11px] text-amber-700">保存していない変更があります</span>}
            <Button type="button" variant="ghost" className="ml-auto" onClick={close}>閉じる</Button>
          </div>
        </DialogContent>
      </Dialog>
      {editor && editing && (
        <LineFlexEditorDialog
          storeId={storeId}
          store={{ name: store.name, phone: store.phone, address: store.address, website_url: store.website_url, logo_url: store.logo_url, theme_color: store.theme_color }}
          forms={forms}
          open
          initial={editor.initial}
          onClose={() => setEditor(null)}
          onSaved={() => {}}
          design={{ title: `${messageDesignLabel(editing)}のデザイン`, onSubmit: submitDesign }}
        />
      )}
    </>
  );
}
