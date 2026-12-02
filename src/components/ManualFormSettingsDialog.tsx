'use client';

/**
 * 店舗側手動予約フォームの設定（フォームごと）
 *
 * 店舗管理者ページの 予約管理 → フォーム管理 と、テナント側 店舗ページの予約フォームのカードから開く。
 * ここで決めた内容は、スタッフが使う手動予約フォームだけに効く（お客様に公開している予約フォームは変わらない）。
 * 手動予約フォームは開くたびにサーバーで作るので、保存するだけで反映される（保存＆デプロイは不要）。
 *
 * 保存は「いまのフォームを読み直す → manual_form_settings だけ差し替える → フォーム全体を PUT」。
 * 既定値・正規化は src/lib/manual-form-settings.ts
 */
import { useEffect, useState } from 'react';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useToast } from '@/components/ui/use-toast';
import { fetchWithAuth } from '@/lib/client-auth';
import {
  MANUAL_LIMIT_MAX,
  defaultManualHoursRange,
  normalizeManualFormSettings,
} from '@/lib/manual-form-settings';
import type { Form, ManualFormSettings } from '@/types/form';

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  formId: string | null;
  formName?: string;
  /** 保存できたとき、保存後のフォームを渡す（一覧の更新用） */
  onSaved?: (form: Form) => void;
}

const HOUR_OPTIONS = Array.from({ length: 25 }, (_, h) => String(h).padStart(2, '0') + ':00');

function Toggle({ checked, disabled, onChange, label }: { checked: boolean; disabled?: boolean; onChange: (v: boolean) => void; label: string }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors disabled:opacity-50 ${checked ? 'bg-[rgb(244,144,49)]' : 'bg-gray-300'}`}
    >
      <span className={`inline-block h-4 w-4 transform rounded-full bg-white transition-transform ${checked ? 'translate-x-6' : 'translate-x-1'}`} />
    </button>
  );
}

function Row({ label, hint, warn, children, disabled }: { label: string; hint?: string; warn?: string; children: React.ReactNode; disabled?: boolean }) {
  return (
    <div className={`flex items-start justify-between gap-3 ${disabled ? 'opacity-50' : ''}`}>
      <div className="min-w-0">
        <p className="text-sm font-medium">{label}</p>
        {hint && <p className="text-xs text-muted-foreground mt-0.5">{hint}</p>}
        {warn && <p className="text-xs text-red-600 mt-0.5">{warn}</p>}
      </div>
      {children}
    </div>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="rounded-lg border p-3 space-y-3">
      <h4 className="text-sm font-semibold">{title}</h4>
      {children}
    </section>
  );
}

export default function ManualFormSettingsDialog({ open, onOpenChange, formId, formName, onSaved }: Props) {
  const { toast } = useToast();
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [loadError, setLoadError] = useState('');
  const [form, setForm] = useState<Form | null>(null);
  const [settings, setSettings] = useState<ManualFormSettings>({});
  const [limitText, setLimitText] = useState('0');

  useEffect(() => {
    if (!open || !formId) return;
    let cancelled = false;
    setLoading(true);
    setLoadError('');
    setForm(null);
    (async () => {
      try {
        const res = await fetchWithAuth(`/api/forms/${formId}`, { credentials: 'include', cache: 'no-store' });
        if (!res.ok) throw new Error('load');
        const data = (await res.json()) as Form;
        if (cancelled) return;
        const current = normalizeManualFormSettings(data.config?.manual_form_settings) || {};
        setForm(data);
        setSettings(current);
        setLimitText(String(current.max_concurrent_reservations_per_user || 0));
      } catch {
        if (!cancelled) setLoadError('フォームの設定を読み込めませんでした。時間をおいてもう一度お試しください。');
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => { cancelled = true; };
  }, [open, formId]);

  const cs = form?.config?.calendar_settings;
  const bookingMode = cs?.booking_mode || 'calendar';
  const isStay = bookingMode === 'stay';
  const isCalendar = bookingMode === 'calendar';
  const formLimit = typeof cs?.max_concurrent_reservations_per_user === 'number' ? cs.max_concurrent_reservations_per_user : 0;
  const defaultRange = defaultManualHoursRange(cs);
  const hoursOpen = settings.hours_open || defaultRange.open;
  const hoursClose = settings.hours_close || defaultRange.close;
  const showName = settings.show_customer_name !== false;
  const showPhone = settings.show_customer_phone ?? (cs?.show_customer_phone !== false);

  const patch = (p: Partial<ManualFormSettings>) => setSettings((prev) => ({ ...prev, ...p }));

  const handleSave = async () => {
    if (!formId || !form) return;
    const limit = Math.floor(Number(limitText));
    if (!Number.isFinite(limit) || limit < 0 || limit > MANUAL_LIMIT_MAX) {
      toast({ title: 'エラー', description: `同時予約数の上限は 0〜${MANUAL_LIMIT_MAX} の数字で入力してください（0 = 制限なし）`, variant: 'destructive' });
      return;
    }
    if (Number(hoursOpen.slice(0, 2)) >= Number(hoursClose.slice(0, 2))) {
      toast({ title: 'エラー', description: '選べる時間の範囲は、開始を終了より前にしてください', variant: 'destructive' });
      return;
    }
    setSaving(true);
    try {
      // ほかの画面での変更を消さないよう、保存の直前にフォームを読み直す
      const latestRes = await fetchWithAuth(`/api/forms/${formId}`, { credentials: 'include', cache: 'no-store' });
      if (!latestRes.ok) throw new Error('フォームの読み込みに失敗しました');
      const latest = (await latestRes.json()) as Form;
      const next = normalizeManualFormSettings({
        ...settings,
        max_concurrent_reservations_per_user: limit,
        // 時間の範囲は「営業時間外・定休日も選べる」のときだけ持つ
        hours_open: settings.ignore_business_hours ? hoursOpen : undefined,
        hours_close: settings.ignore_business_hours ? hoursClose : undefined,
      });
      const body = { ...latest, config: { ...latest.config, manual_form_settings: next } };
      const res = await fetchWithAuth(`/api/forms/${formId}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify(body),
      });
      const saved = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(saved?.error || '保存に失敗しました');
      toast({ title: '保存しました', description: '次に店舗側手動予約フォームを開いたときから反映されます' });
      onSaved?.(saved as Form);
      onOpenChange(false);
    } catch (e) {
      toast({ title: 'エラー', description: e instanceof Error ? e.message : '保存に失敗しました', variant: 'destructive' });
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={(v) => { if (!saving) onOpenChange(v); }}>
      <DialogContent className="max-w-xl max-h-[90vh] overflow-y-auto" data-slot="dialog-content">
        <DialogHeader>
          <DialogTitle>店舗側手動予約フォームの設定</DialogTitle>
          <DialogDescription>
            {formName ? `「${formName}」の` : ''}スタッフが使う手動予約フォームだけに効く設定です。お客様に公開している予約フォームは変わりません。保存すると、次に手動予約フォームを開いたときから反映されます。
          </DialogDescription>
        </DialogHeader>

        {loading && <p className="text-sm text-muted-foreground py-6 text-center">読み込み中…</p>}
        {loadError && <p className="text-sm text-red-600 py-6 text-center">{loadError}</p>}

        {form && !loading && (
          <div className="space-y-4" data-slot="manual-form-settings">
            <Section title="同じお客様の予約数">
              <div className="space-y-1.5">
                <label htmlFor="manual-limit" className="text-sm font-medium">同一ユーザーの同時予約数の上限（手動予約）</label>
                <div className="flex items-center gap-2">
                  <Input
                    id="manual-limit"
                    type="number"
                    inputMode="numeric"
                    min={0}
                    max={MANUAL_LIMIT_MAX}
                    value={limitText}
                    onChange={(e) => setLimitText(e.target.value)}
                    className="w-24"
                  />
                  <span className="text-sm text-muted-foreground">件まで（0 = 制限なし）</span>
                </div>
                <p className="text-xs text-muted-foreground">
                  手動予約フォームでは、予約フォームの上限（いま {formLimit > 0 ? `${formLimit} 件` : '制限なし'}）は使わず、ここの件数で見ます。0 のままなら、同じお客様の予約を何件でもまとめて登録できます。
                </p>
              </div>
              <Row
                label="登録のあと「同じお客様で続けて登録する」を出す"
                hint={isStay ? '宿泊のフォームでは出ません。' : 'お客様・お名前・メニューを残したまま、日時だけ選び直して次の予約を登録できます。'}
                disabled={isStay}
              >
                <Toggle label="同じお客様で続けて登録する" checked={settings.continuous_booking !== false} disabled={isStay} onChange={(v) => patch({ continuous_booking: v })} />
              </Row>
            </Section>

            <Section title="選べる日時">
              {isStay && <p className="text-xs text-muted-foreground">宿泊のフォームでは、この欄の設定は使いません。</p>}
              <Row
                label="受付期間の制限を外す"
                hint="事前予約可能日数・予約受付開始日 / 開始時間・条件付き予約受付開始時間を見ません。当日の直前や、1 年先までの日付も登録できます。"
                disabled={isStay}
              >
                <Toggle label="受付期間の制限を外す" checked={settings.ignore_booking_period === true} disabled={isStay} onChange={(v) => patch({ ignore_booking_period: v })} />
              </Row>
              <Row
                label="営業時間外・定休日も選べる"
                hint="定休日・祝日・✕にする時間帯・メニューの対応時間設定を見ず、下の時間の範囲ならどの曜日でも選べます。"
                disabled={isStay}
              >
                <Toggle label="営業時間外・定休日も選べる" checked={settings.ignore_business_hours === true} disabled={isStay} onChange={(v) => patch({ ignore_business_hours: v })} />
              </Row>
              {settings.ignore_business_hours === true && !isStay && (
                <div className="flex flex-wrap items-center gap-2 pl-1">
                  <span className="text-sm">選べる時間の範囲</span>
                  <select
                    aria-label="選べる時間の開始"
                    className="h-9 rounded-md border bg-background px-2 text-base md:text-sm"
                    value={hoursOpen}
                    onChange={(e) => patch({ hours_open: e.target.value, hours_close: hoursClose })}
                  >
                    {HOUR_OPTIONS.slice(0, 24).map((h) => <option key={h} value={h}>{h}</option>)}
                  </select>
                  <span className="text-sm">〜</span>
                  <select
                    aria-label="選べる時間の終了"
                    className="h-9 rounded-md border bg-background px-2 text-base md:text-sm"
                    value={hoursClose}
                    onChange={(e) => patch({ hours_open: hoursOpen, hours_close: e.target.value })}
                  >
                    {HOUR_OPTIONS.slice(1).map((h) => <option key={h} value={h}>{h}</option>)}
                  </select>
                  <p className="basis-full text-xs text-muted-foreground">はじめは、営業時間のいちばん早い開始〜いちばん遅い終了（{defaultRange.open}〜{defaultRange.close}）です。</p>
                </div>
              )}
              <Row
                label="満席（✕）の時間にも登録できる"
                hint={isCalendar ? '満席の時間が「満」と表示され、選んで登録できます。メニューごとの枠数も見ません。' : 'カレンダーで日時を選ぶフォームだけで使えます。'}
                warn={isCalendar && settings.allow_full_slots === true ? 'ほかの予約と重なっても止めません。重なりは店舗で確認してください。' : undefined}
                disabled={!isCalendar}
              >
                <Toggle label="満席の時間にも登録できる" checked={settings.allow_full_slots === true} disabled={!isCalendar} onChange={(v) => patch({ allow_full_slots: v })} />
              </Row>
            </Section>

            <Section title="入力する項目">
              <Row
                label="必須項目を任意にする"
                hint="メニュー・オプション・担当スタッフ・カスタム項目・追加質問・同意の必須チェックをしません。電話で聞けた内容だけで登録できます（お客様の選択と日時は必要です）。"
              >
                <Toggle label="必須項目を任意にする" checked={settings.skip_required === true} onChange={(v) => patch({ skip_required: v })} />
              </Row>
              <Row label="「お名前」を表示" hint="OFF のときは LINE 表示名（無ければ「未記入」）で登録します。">
                <Toggle label="お名前を表示" checked={showName} onChange={(v) => patch({ show_customer_name: v })} />
              </Row>
              <Row label="「お名前」を必須にする" hint="OFF のときは空のまま登録できます。" disabled={!showName}>
                <Toggle label="お名前を必須にする" checked={settings.require_customer_name !== false} disabled={!showName} onChange={(v) => patch({ require_customer_name: v })} />
              </Row>
              <Row label="「電話番号」を表示" hint="OFF のときは「未記入」で登録します。">
                <Toggle label="電話番号を表示" checked={showPhone} onChange={(v) => patch({ show_customer_phone: v })} />
              </Row>
              <Row label="「電話番号」を必須にする" hint="OFF のときは空のまま登録できます（「未記入」で登録します）。" disabled={!showPhone}>
                <Toggle label="電話番号を必須にする" checked={settings.require_customer_phone !== false} disabled={!showPhone} onChange={(v) => patch({ require_customer_phone: v })} />
              </Row>
            </Section>

            <div className="flex justify-end gap-2 pt-1">
              <Button variant="outline" onClick={() => onOpenChange(false)} disabled={saving}>キャンセル</Button>
              <Button onClick={handleSave} disabled={saving}>{saving ? '保存中…' : '保存'}</Button>
            </div>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
