'use client';

import React, { useState } from 'react';
import type { LotteryConfig, LotteryPrize, LotteryPrizeStockStatus, LotteryType } from '@/types/lottery';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Card, CardContent } from '@/components/ui/card';
import { Checkbox } from '@/components/ui/checkbox';
import { ArrowDown, ArrowUp, ImagePlus, Plus, Trash2 } from 'lucide-react';
import { computeEffectiveOdds, generateLotteryId, getLoseProbability, validatePrizes } from '@/lib/lottery-engine';
import { fetchWithAuth } from '@/lib/client-auth';
import TagInput from '@/components/customers/TagInput';
import { VALID_FROM_DAYS_MAX } from '@/lib/lottery-prize-extras';
import {
  GUARANTEE_AFTER_LOSSES_MAX,
  GUARANTEE_AFTER_LOSSES_MIN,
  applyDrawRuleBlocks,
  blockedPrizeIds,
  prizeDailyMax,
  resolveGuaranteedWin,
  simulateLotteryPlan,
} from '@/lib/lottery-draw-rules';

interface LotteryPrizeEditorProps {
  lotteryType: LotteryType;
  prizes: LotteryPrize[];
  consolationPrize?: LotteryPrize;
  onChange: (prizes: LotteryPrize[]) => void;
  onConsolationChange: (prize: LotteryPrize | undefined) => void;
  /** 後日抽選で抽選実行後は賞品を変更できない */
  locked?: boolean;
  /** 賞品 ID → 現在の在庫状況（GET /api/lotteries/[id]/stock）。未取得なら表示しない */
  stockStatus?: Record<string, LotteryPrizeStockStatus>;
  /** 詳細設定（はずれ 0% / 在庫切れ時の確率変動）。onAdvancedChange が無ければ表示しない */
  advanced?: LotteryConfig['advanced'];
  onAdvancedChange?: (advanced: NonNullable<LotteryConfig['advanced']>) => void;
  /** 賞品画像のアップロード先の店舗。省略時はアップロードできず URL の入力だけ */
  storeId?: string;
  /** 抽選フォームの ID。あるときだけ「在庫リセット」を出す（POST /api/lotteries/[id]/stock-reset） */
  formId?: string;
  /** 在庫リセットのあと: 新しい在庫状況を親に渡す（賞品の stock_reset_base は onChange / onConsolationChange で渡す） */
  onStockReset?: (prizes: LotteryPrizeStockStatus[]) => void;
}

/**
 * 賞品の画像: 枠（または「画像を選ぶ」）を押すと、パソコン・スマートフォンの中の画像を選んでアップロードできる。
 * URL を直接入れることもできる（「URL で指定する」を開く）
 */
function PrizeImageField({ prizeId, value, storeId, onChange }: { prizeId: string; value: string | undefined; storeId?: string; onChange: (url: string | undefined) => void }) {
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [urlOpen, setUrlOpen] = useState(false);
  const inputId = `prize_image_${prizeId}`;
  const upload = async (file: File) => {
    if (!storeId) return;
    setUploading(true);
    setError(null);
    try {
      const fd = new FormData();
      fd.append('file', file, file.name);
      fd.append('storeId', storeId);
      fd.append('menuId', `lottery_prize_${prizeId}`);
      // 同じ場所にアップロード済みの画像は差し替える（外部の URL を入れていた場合は消さない）
      if (value && value.includes(`lottery_prize_${prizeId}_`)) fd.append('oldImageUrl', value);
      const res = await fetchWithAuth('/api/upload/menu-image', { method: 'POST', body: fd, credentials: 'include' });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json.url) throw new Error(json.error || '画像のアップロードに失敗しました');
      onChange(json.url as string);
    } catch (e) {
      setError(e instanceof Error ? e.message : '画像のアップロードに失敗しました');
    } finally {
      setUploading(false);
    }
  };
  return (
    <div className="space-y-1.5" data-slot="prize-image-field">
      <Label htmlFor={storeId ? inputId : undefined}>画像</Label>
      <div className="flex flex-wrap items-center gap-3">
        <label
          htmlFor={storeId ? inputId : undefined}
          className={`flex h-20 w-20 shrink-0 items-center justify-center overflow-hidden rounded-md border bg-muted/40 ${storeId ? 'cursor-pointer hover:border-primary' : ''}`}
          title={storeId ? 'クリックして画像を選ぶ' : undefined}
        >
          {value ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={value} alt="" className="h-full w-full object-cover" />
          ) : (
            <ImagePlus className="h-6 w-6 text-muted-foreground" aria-hidden="true" />
          )}
        </label>
        <div className="min-w-0 space-y-1">
          {storeId && (
            <div className="flex flex-wrap items-center gap-2">
              <label htmlFor={inputId} className={`inline-flex cursor-pointer items-center rounded-md border px-3 py-1.5 text-sm hover:bg-muted ${uploading ? 'pointer-events-none opacity-60' : ''}`}>
                {uploading ? 'アップロード中…' : value ? '画像を変更' : '画像を選ぶ'}
              </label>
              {value && (
                <button type="button" className="text-sm text-destructive hover:underline" onClick={() => onChange(undefined)}>
                  削除
                </button>
              )}
              <input
                id={inputId}
                type="file"
                accept="image/jpeg,image/png,image/gif,image/webp"
                className="hidden"
                disabled={uploading}
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) upload(f);
                  e.target.value = '';
                }}
              />
            </div>
          )}
          <p className="text-xs text-muted-foreground">パソコン・スマートフォンの中の画像を選べます（JPEG / PNG / GIF / WebP、5MB まで）</p>
          {storeId && (
            <button type="button" className="text-xs text-muted-foreground underline-offset-2 hover:underline" onClick={() => setUrlOpen((v) => !v)}>
              {urlOpen ? 'URL の入力を閉じる' : 'URL で指定する'}
            </button>
          )}
        </div>
      </div>
      {(urlOpen || !storeId) && <Input value={value || ''} onChange={(e) => onChange(e.target.value || undefined)} placeholder="https://..." />}
      {error && <p className="text-xs text-destructive">{error}</p>}
    </div>
  );
}

const RANK_PRESETS = [
  { label: '金', color: '#d4af37' },
  { label: '銀', color: '#a8a9ad' },
  { label: '銅', color: '#cd7f32' },
  { label: '赤', color: '#e11d48' },
  { label: '青', color: '#2563eb' },
  { label: '緑', color: '#16a34a' },
];

function numberOrNull(value: string): number | null {
  if (value.trim() === '') return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

/**
 * 賞品と確率の編集
 * - 即時抽選: 当選確率（%）と在庫。確率合計 ≤ 100、残りは「はずれ」
 * - 後日抽選: 当選数（= 在庫）のみ
 */
export default function LotteryPrizeEditor({
  lotteryType,
  prizes,
  consolationPrize,
  onChange,
  onConsolationChange,
  locked = false,
  stockStatus,
  advanced,
  onAdvancedChange,
  storeId,
  formId,
  onStockReset,
}: LotteryPrizeEditorProps) {
  // 在庫リセット: 確認を出している賞品・通信中の賞品・うまくいかなかった理由
  const [resetAsking, setResetAsking] = useState<string | null>(null);
  const [resetBusy, setResetBusy] = useState<string | null>(null);
  const [resetError, setResetError] = useState<{ id: string; text: string } | null>(null);
  const [resetDone, setResetDone] = useState<string | null>(null);
  const resetStock = async (prizeId: string, patch: (p: Partial<LotteryPrize>) => void) => {
    if (!formId || resetBusy) return;
    setResetBusy(prizeId);
    setResetError(null);
    setResetDone(null);
    try {
      const res = await fetchWithAuth(`/api/lotteries/${formId}/stock-reset`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ prize_id: prizeId }),
      });
      const json = await res.json().catch(() => null);
      if (!res.ok || !json) throw new Error((json && json.error) || '在庫リセットに失敗しました');
      // 編集中の設定にも入れておく（このあと「更新」を押しても、リセットが元に戻らないように）
      const base = typeof json.stock_reset_base === 'number' && json.stock_reset_base > 0 ? json.stock_reset_base : undefined;
      patch({ stock_reset_base: base });
      if (Array.isArray(json.prizes) && onStockReset) onStockReset(json.prizes as LotteryPrizeStockStatus[]);
      setResetDone(prizeId);
    } catch (e) {
      setResetError({ id: prizeId, text: e instanceof Error ? e.message : '在庫リセットに失敗しました' });
    } finally {
      setResetBusy(null);
      setResetAsking(null);
    }
  };
  const isInstant = lotteryType === 'instant';
  const guaranteed = resolveGuaranteedWin(advanced);
  const adv: NonNullable<LotteryConfig['advanced']> = {
    no_lose: advanced?.no_lose === true,
    redistribute_on_sold_out: advanced?.redistribute_on_sold_out === true,
    // 必ず当たる回は、設定があるときだけ持つ
    ...(advanced?.guaranteed_win ? { guaranteed_win: guaranteed } : {}),
  };
  // お試し計算: 1 日に引く人数の目安
  const [planDraws, setPlanDraws] = useState('30');
  // 現在の当選確率（在庫状況が取れているときだけ。在庫切れの再配分 / はずれ 0% を反映）
  const odds = (() => {
    if (!isInstant || !stockStatus) return null;
    const counts: Record<string, number> = {};
    const today: Record<string, number> = {};
    Object.values(stockStatus).forEach((st) => { counts[st.id] = st.issued; today[st.id] = st.issued_today ?? 0; });
    // 1 日の上限に達した賞品は「いまは出ない」として確率を出す（サーバーの在庫状況と同じ見方）
    const base = { lottery_type: lotteryType, prizes, consolation_prize: consolationPrize, advanced: adv };
    const blocked = blockedPrizeIds(base, { todayCounts: today, userPrizeIds: [] });
    return computeEffectiveOdds(applyDrawRuleBlocks(base, blocked.all), counts);
  })();
  const totalDraws = (() => {
    const stocks = [...prizes, ...(consolationPrize ? [consolationPrize] : [])].map((p) => p.stock);
    return stocks.every((v): v is number => typeof v === 'number' && Number.isFinite(v)) ? stocks.reduce((a, b) => a + b, 0) : null;
  })();
  const errors = validatePrizes({ lottery_type: lotteryType, prizes, consolation_prize: consolationPrize });
  const loseProbability = getLoseProbability(prizes);
  const totalProbability = Math.round(prizes.reduce((s, p) => s + (p.probability || 0), 0) * 100) / 100;

  const update = (index: number, patch: Partial<LotteryPrize>) => {
    onChange(prizes.map((p, i) => (i === index ? { ...p, ...patch } : p)));
  };
  const move = (index: number, dir: -1 | 1) => {
    const next = [...prizes];
    const target = index + dir;
    if (target < 0 || target >= next.length) return;
    [next[index], next[target]] = [next[target], next[index]];
    onChange(next);
  };
  const add = () => {
    onChange([
      ...prizes,
      {
        id: generateLotteryId(),
        name: `${String.fromCharCode(65 + Math.min(prizes.length, 25))}賞`,
        probability: isInstant ? 5 : 0,
        stock: isInstant ? null : 1,
        rank_color: RANK_PRESETS[Math.min(prizes.length, 2)].color,
        expires_in_days: 30,
      },
    ]);
  };
  const remove = (index: number) => {
    if (!confirm('この賞品を削除しますか？')) return;
    onChange(prizes.filter((_, i) => i !== index));
  };

  const renderPrizeFields = (prize: LotteryPrize, patch: (p: Partial<LotteryPrize>) => void, isConsolation: boolean) => (
    <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
      <div className="space-y-1.5">
        <Label>賞品名 <span className="text-destructive">*</span></Label>
        <Input value={prize.name} onChange={(e) => patch({ name: e.target.value })} placeholder="例：A賞" disabled={locked} />
      </div>
      <div className="space-y-1.5">
        <Label>内容（説明）</Label>
        <Input value={prize.description || ''} onChange={(e) => patch({ description: e.target.value || undefined })} placeholder="例：お会計 10% OFF" disabled={locked} />
      </div>
      {!isConsolation && isInstant && (
        <div className="space-y-1.5">
          <Label>当選確率（%） <span className="text-destructive">*</span></Label>
          <Input
            type="number"
            min={0}
            max={100}
            step={0.1}
            value={Number.isFinite(prize.probability) ? prize.probability : ''}
            onChange={(e) => patch({ probability: numberOrNull(e.target.value) ?? 0 })}
            disabled={locked}
          />
          {odds && typeof odds.prizes[prize.id] === 'number' && (odds.changed || adv.no_lose || adv.redistribute_on_sold_out) && (
            <p className="text-xs text-muted-foreground" data-slot="prize-odds-now">
              現在の当選確率：
              <strong className={odds.prizes[prize.id] !== prize.probability ? 'text-[rgb(200,100,10)]' : 'text-foreground'}>{odds.prizes[prize.id]}%</strong>
              {odds.prizes[prize.id] !== prize.probability && '（在庫・1 日の上限により変動中）'}
            </p>
          )}
        </div>
      )}
      <div className="space-y-1.5">
        <Label>
          {isInstant ? '在庫数（空 = 無制限）' : '当選数'}
          {!isInstant && !isConsolation && <span className="text-destructive"> *</span>}
        </Label>
        <Input
          type="number"
          min={0}
          step={1}
          value={prize.stock ?? ''}
          onChange={(e) => patch({ stock: numberOrNull(e.target.value) })}
          placeholder={isInstant ? '無制限' : '例：3'}
          disabled={locked}
        />
        {isInstant && stockStatus && stockStatus[prize.id] && (() => {
          const st = stockStatus[prize.id];
          // 入力中の値で残りを計算（保存前でも「この在庫にすると残り N」が分かる）
          const stock = typeof prize.stock === 'number' && Number.isFinite(prize.stock) ? prize.stock : null;
          const remaining = stock === null ? null : Math.max(0, stock - st.issued);
          // 在庫リセット: 在庫に上限があり、当選が 1 件以上あるときだけ押せる
          const canReset = !!formId && stock !== null;
          return (
            <div className="space-y-1.5">
              <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                <p className="text-xs text-muted-foreground" data-slot="prize-stock-status">
                  現在の残り：
                  <strong className={remaining === 0 ? 'text-destructive' : 'text-foreground'}>
                    {remaining === null ? '無制限' : `${remaining}`}
                  </strong>
                  {`（当選 ${st.issued} 件）`}
                </p>
                {canReset && resetAsking !== prize.id && (
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    className="h-7 px-2 text-xs"
                    disabled={st.issued === 0 || resetBusy !== null}
                    onClick={() => { setResetAsking(prize.id); setResetError(null); setResetDone(null); }}
                    data-slot="prize-stock-reset"
                  >
                    在庫リセット
                  </Button>
                )}
              </div>
              {canReset && resetAsking === prize.id && (
                <div className="rounded-md border border-amber-300 bg-amber-50 p-2 text-xs text-amber-900" role="alertdialog" data-slot="prize-stock-reset-confirm">
                  <p className="font-medium">本当にリセットしますか？</p>
                  <p className="mt-0.5">「{prize.name || 'この賞品'}」の残りを {stock} に戻します（いまの残り {remaining}）。これまでの当選の履歴は消えません。「はい」を押すとすぐに反映され、元に戻せません。</p>
                  <div className="mt-2 flex gap-2">
                    <Button type="button" size="sm" className="h-7 px-3 text-xs" disabled={resetBusy !== null} onClick={() => resetStock(prize.id, patch)} data-slot="prize-stock-reset-yes">
                      {resetBusy === prize.id ? 'リセット中…' : 'はい'}
                    </Button>
                    <Button type="button" size="sm" variant="outline" className="h-7 px-3 text-xs" disabled={resetBusy !== null} onClick={() => setResetAsking(null)} data-slot="prize-stock-reset-no">
                      いいえ
                    </Button>
                  </div>
                </div>
              )}
              {resetDone === prize.id && <p className="text-xs text-emerald-700" data-slot="prize-stock-reset-done">在庫をリセットしました。</p>}
              {resetError && resetError.id === prize.id && <p className="text-xs text-destructive" role="alert">{resetError.text}</p>}
            </div>
          );
        })()}
      </div>
      {!isConsolation && isInstant && (
        <div className="space-y-1.5" data-slot="prize-daily-max">
          <Label>1 日の上限（空 = 上限なし）</Label>
          <Input
            type="number"
            min={1}
            step={1}
            value={prize.daily_max ?? ''}
            onChange={(e) => {
              const n = numberOrNull(e.target.value);
              patch({ daily_max: n !== null && Number.isInteger(n) && n >= 1 ? n : undefined });
            }}
            placeholder="例：2"
          />
          <p className="text-xs text-muted-foreground">
            この賞品が 1 日（0 時〜24 時）に出る数です。上限に達すると、その日は当たった分がはずれ（残念賞）になります。
            {prizeDailyMax(prize) !== null && stockStatus && stockStatus[prize.id] && typeof stockStatus[prize.id].issued_today === 'number' && (
              <span className="ml-1 text-foreground" data-slot="prize-daily-status">
                本日の当選：<strong>{stockStatus[prize.id].issued_today}</strong> / {prizeDailyMax(prize)}
              </span>
            )}
          </p>
        </div>
      )}
      {!isConsolation && isInstant && (
        <div className="flex items-start gap-2 md:pt-6" data-slot="prize-once-per-user">
          <Checkbox
            id={`once_${prize.id}`}
            checked={prize.once_per_user === true}
            onCheckedChange={(checked) => patch({ once_per_user: checked === true ? true : undefined })}
          />
          <div className="space-y-1">
            <Label htmlFor={`once_${prize.id}`} className="cursor-pointer">同じ人には 1 回まで</Label>
            <p className="text-xs text-muted-foreground">一度この賞品に当たった人には、もう出しません（その人が当たった分は、はずれ・残念賞になります）。</p>
          </div>
        </div>
      )}
      <div className="space-y-1.5">
        <Label>有効期限（当選日から N 日。空 = 無期限）</Label>
        <Input
          type="number"
          min={0}
          step={1}
          value={prize.expires_in_days ?? ''}
          onChange={(e) => patch({ expires_in_days: numberOrNull(e.target.value) ?? undefined })}
          placeholder="例：30"
        />
      </div>
      <div className="space-y-1.5">
        <Label>有効期限（固定日付。日数より優先）</Label>
        <Input type="date" value={prize.expires_at || ''} onChange={(e) => patch({ expires_at: e.target.value || undefined })} />
      </div>
      {isInstant && (
        <div className="space-y-1.5" data-slot="prize-valid-from">
          <Label>使える日の開始（当選の N 日後から。空 = 当選した日から）</Label>
          <Input
            type="number"
            min={1}
            max={VALID_FROM_DAYS_MAX}
            step={1}
            value={prize.valid_from_days ?? ''}
            onChange={(e) => {
              const n = numberOrNull(e.target.value);
              patch({ valid_from_days: n !== null && Number.isInteger(n) && n >= 1 ? Math.min(n, VALID_FROM_DAYS_MAX) : undefined });
            }}
            placeholder="例：1（翌日から）"
          />
          <p className="text-xs text-muted-foreground">
            1 = 当選の翌日から使えます。その日より前は、当選画面に「ご利用開始」の日付を出し、お客様の「使用済みにする」も店舗の引換もできません。
          </p>
        </div>
      )}
      <PrizeImageField prizeId={prize.id} value={prize.image_url} storeId={storeId} onChange={(url) => patch({ image_url: url })} />
      <div className="space-y-1.5">
        <Label>ランク色</Label>
        <div className="flex items-center gap-2 flex-wrap">
          {RANK_PRESETS.map((r) => (
            <button
              key={r.color}
              type="button"
              title={r.label}
              onClick={() => patch({ rank_color: r.color })}
              className={`h-7 w-7 rounded-full border-2 ${prize.rank_color === r.color ? 'border-foreground' : 'border-transparent'}`}
              style={{ backgroundColor: r.color }}
            />
          ))}
          <Input
            type="color"
            value={/^#[0-9a-fA-F]{6}$/.test(prize.rank_color || '') ? prize.rank_color : '#6b7280'}
            onChange={(e) => patch({ rank_color: e.target.value })}
            className="h-8 w-12 p-1"
          />
        </div>
      </div>
      <div className="md:col-span-2 space-y-1.5">
        <Label>引換方法（結果画面・LINE メッセージに表示）</Label>
        <Textarea rows={2} value={prize.redeem_note || ''} onChange={(e) => patch({ redeem_note: e.target.value || undefined })} placeholder="例：店頭でこの画面をご提示ください" />
      </div>
      <div className="md:col-span-2 space-y-1.5" data-slot="prize-tags">
        <Label htmlFor={`prize_tags_${prize.id}`}>この賞品に当たった人に付けるタグ（任意）</Label>
        <TagInput
          id={`prize_tags_${prize.id}`}
          value={prize.tags || []}
          onChange={(tags) => patch({ tags: tags.length > 0 ? tags : undefined })}
          storeId={storeId}
        />
        <p className="text-xs text-muted-foreground">
          当選すると、その人の顧客情報にこのタグが付きます。配信の「配信先の条件」などで使えます。お客様の画面には出ません。
        </p>
      </div>
    </div>
  );

  return (
    <div className="space-y-5">
      {locked && (
        <p className="rounded-md border border-orange-300 bg-orange-50 px-3 py-2 text-sm text-orange-800">
          抽選実行後のため、賞品名・内容・当選数は変更できません。
        </p>
      )}

      {isInstant && onAdvancedChange && (
        <details className="rounded-md border bg-muted/30 px-3 py-2 text-sm" data-slot="lottery-advanced">
          <summary className="cursor-pointer select-none font-medium">
            詳細設定
            {(adv.no_lose || adv.redistribute_on_sold_out || guaranteed.enabled) && (
              <span className="ml-2 text-xs font-normal text-[rgb(200,100,10)]">
                {[adv.no_lose ? 'はずれ0%' : null, adv.redistribute_on_sold_out ? '確率変動' : null, guaranteed.enabled ? '必ず当たる回' : null].filter(Boolean).join(' / ')} ON
              </span>
            )}
          </summary>
          <div className="mt-3 space-y-3">
            <div className="flex items-start gap-2">
              <Checkbox
                id="adv_no_lose"
                checked={adv.no_lose}
                onCheckedChange={(checked) => onAdvancedChange({ ...adv, no_lose: checked === true })}
              />
              <div className="space-y-1">
                <Label htmlFor="adv_no_lose" className="cursor-pointer">はずれ0%にする</Label>
                <p className="text-xs text-muted-foreground">
                  はずれ分の確率は残念賞へ、残念賞が無い（または在庫切れ）ときは残っている賞品へ繰り上げます。
                  賞品と残念賞の在庫数の合計がこの抽選フォームで抽選できる合計回数になり、全ユーザー合わせて在庫が尽きると
                  「賞品がなくなったので抽選は終了いたしました。」と表示して抽選できなくなります（フォームを開いた時点で表示）。
                </p>
                {adv.no_lose && (
                  <p className="text-xs">
                    抽選できる合計回数：
                    <strong>{totalDraws === null ? '上限なし（在庫が無制限の賞品があります）' : `${totalDraws} 回`}</strong>
                    {odds && totalDraws !== null && (
                      <span className="text-muted-foreground">
                        {'（残り '}
                        {Math.max(0, totalDraws - Object.values(stockStatus || {}).reduce((a, st) => a + st.issued, 0))}
                        {' 回）'}
                      </span>
                    )}
                    {odds?.all_sold_out && <span className="ml-1 text-destructive">在庫が尽きたため現在は抽選終了です</span>}
                  </p>
                )}
              </div>
            </div>
            <div className="flex items-start gap-2">
              <Checkbox
                id="adv_redistribute"
                checked={adv.redistribute_on_sold_out}
                onCheckedChange={(checked) => onAdvancedChange({ ...adv, redistribute_on_sold_out: checked === true })}
              />
              <div className="space-y-1">
                <Label htmlFor="adv_redistribute" className="cursor-pointer">賞品の在庫が0になったら他の賞品の当選確率を変動させる</Label>
                <p className="text-xs text-muted-foreground">
                  在庫切れになった賞品の確率を、残っている賞品へ設定した確率の比で上乗せします（例: A賞 10% が在庫切れ → B賞 20% / C賞 10% なら B賞 26.67% / C賞 13.33%）。
                  変動中は各賞品の下に「現在の当選確率」が表示され、フォームでも確率表示が ON なら「現在 X%」と出ます。
                </p>
              </div>
            </div>
            <div className="flex items-start gap-2" data-slot="lottery-guaranteed-win">
              <Checkbox
                id="adv_guaranteed"
                checked={guaranteed.enabled}
                onCheckedChange={(checked) => onAdvancedChange({ ...adv, guaranteed_win: { enabled: checked === true, after_losses: guaranteed.after_losses } })}
              />
              <div className="space-y-1">
                <Label htmlFor="adv_guaranteed" className="cursor-pointer">はずれが続いたら、次は必ず当たるようにする</Label>
                <p className="text-xs text-muted-foreground">
                  同じ人のはずれ（残念賞を含む）が決めた回数だけ続くと、その次の抽選は必ず当選になります。当たる賞品は、残っている賞品から設定した確率の比で選びます。
                  残っている賞品が無いときは、ふつうの抽選になります。参加回数が「1 人 1 回」のフォームでは効きません。
                </p>
                {guaranteed.enabled && (
                  <div className="flex flex-wrap items-center gap-2 text-xs">
                    <span>はずれが</span>
                    <Input
                      type="number"
                      min={GUARANTEE_AFTER_LOSSES_MIN}
                      max={GUARANTEE_AFTER_LOSSES_MAX}
                      step={1}
                      className="h-8 w-20"
                      value={guaranteed.after_losses}
                      onChange={(e) => {
                        const n = numberOrNull(e.target.value);
                        onAdvancedChange({ ...adv, guaranteed_win: resolveGuaranteedWin({ ...adv, guaranteed_win: { enabled: true, after_losses: n ?? guaranteed.after_losses } }) });
                      }}
                      aria-label="はずれが続く回数"
                    />
                    <span>回続いたら、{guaranteed.after_losses + 1} 回目は必ず当選</span>
                  </div>
                )}
              </div>
            </div>
          </div>
        </details>
      )}

      {isInstant && (
        <div className={`rounded-md border px-3 py-2 text-sm ${totalProbability > 100 ? 'border-destructive bg-destructive/10 text-destructive' : 'bg-muted/50'}`}>
          当選確率の合計 <strong>{totalProbability}%</strong> ／ はずれ <strong>{loseProbability}%</strong>
          {totalProbability > 100 && '（100% を超えています）'}
          {odds && odds.changed && (
            <span className="ml-2 text-xs text-[rgb(200,100,10)]">現在: はずれ {odds.lose}%{odds.consolation !== null ? `（残念賞 ${odds.consolation}%）` : ''}</span>
          )}
        </div>
      )}

      {isInstant && prizes.length > 0 && (() => {
        const plan = simulateLotteryPlan({ prizes }, Number(planDraws));
        return (
          <details className="rounded-md border bg-muted/30 px-3 py-2 text-sm" data-slot="lottery-plan">
            <summary className="cursor-pointer select-none font-medium">お試し計算（賞品が何日でなくなるか）</summary>
            <div className="mt-3 space-y-3">
              <div className="flex flex-wrap items-center gap-2">
                <Label htmlFor="plan_draws">1 日に抽選される回数（目安）</Label>
                <Input id="plan_draws" type="number" min={0} step={1} className="h-8 w-24" value={planDraws} onChange={(e) => setPlanDraws(e.target.value)} />
                <span className="text-xs text-muted-foreground">回</span>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead>
                    <tr className="border-b text-left text-muted-foreground">
                      <th className="py-1 pr-3 font-normal">賞品</th>
                      <th className="py-1 pr-3 font-normal">1 日に出る数</th>
                      <th className="py-1 pr-3 font-normal">在庫</th>
                      <th className="py-1 font-normal">なくなるまで</th>
                    </tr>
                  </thead>
                  <tbody>
                    {plan.rows.map((r) => (
                      <tr key={r.id} className="border-b last:border-0" data-slot="lottery-plan-row">
                        <td className="py-1 pr-3">{r.name || '（名前なし）'}</td>
                        <td className="py-1 pr-3 tabular-nums">約 {r.per_day} 個{r.capped && <span className="ml-1 text-[rgb(200,100,10)]">（1 日の上限）</span>}</td>
                        <td className="py-1 pr-3 tabular-nums">{r.stock === null ? '無制限' : `${r.stock} 個`}</td>
                        <td className="py-1 tabular-nums">{r.days_to_sell_out === null ? (r.stock === null ? 'なくならない' : '出ない') : `約 ${r.days_to_sell_out} 日`}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <p className="text-xs">
                1 日の当選：<strong>約 {plan.wins_per_day} 個</strong> ／ はずれ：<strong>約 {plan.lose_per_day} 回</strong>
              </p>
              <p className="text-xs text-muted-foreground">
                入力中の確率・在庫・1 日の上限から出した目安です（保存前でも計算します）。実際の結果は抽選なので前後します。在庫切れのあとの確率変動・「同じ人には 1 回まで」・「必ず当たる」は計算に入れていません。
              </p>
            </div>
          </details>
        );
      })()}

      <div className="space-y-4">
        {prizes.map((prize, index) => (
          <Card key={prize.id} className="border-border/70">
            <CardContent className="p-4 space-y-3">
              <div className="flex items-center gap-2">
                <span className="inline-block h-3 w-3 rounded-full" style={{ backgroundColor: prize.rank_color || '#6b7280' }} />
                <span className="text-sm font-semibold">賞品 {index + 1}</span>
                <div className="ml-auto flex items-center gap-1">
                  <Button type="button" size="sm" variant="ghost" onClick={() => move(index, -1)} disabled={index === 0 || locked} title="上へ"><ArrowUp className="h-4 w-4" /></Button>
                  <Button type="button" size="sm" variant="ghost" onClick={() => move(index, 1)} disabled={index === prizes.length - 1 || locked} title="下へ"><ArrowDown className="h-4 w-4" /></Button>
                  <Button type="button" size="sm" variant="ghost" className="text-destructive" onClick={() => remove(index)} disabled={locked} title="削除"><Trash2 className="h-4 w-4" /></Button>
                </div>
              </div>
              {renderPrizeFields(prize, (p) => update(index, p), false)}
            </CardContent>
          </Card>
        ))}
        <Button type="button" variant="outline" onClick={add} disabled={locked}>
          <Plus className="mr-2 h-4 w-4" />
          賞品を追加
        </Button>
      </div>

      {isInstant && (
        <Card className="border-dashed">
          <CardContent className="p-4 space-y-3">
            <div className="flex items-center gap-2">
              <Checkbox
                id="consolation_enabled"
                checked={!!consolationPrize}
                onCheckedChange={(checked) => {
                  if (checked) {
                    onConsolationChange({ id: generateLotteryId(), name: '残念賞', probability: 0, stock: null, rank_color: '#6b7280', expires_in_days: 30 });
                  } else {
                    onConsolationChange(undefined);
                  }
                }}
              />
              <Label htmlFor="consolation_enabled" className="cursor-pointer">残念賞を設定する（はずれのときに必ず付与）</Label>
            </div>
            {consolationPrize && renderPrizeFields(consolationPrize, (p) => onConsolationChange({ ...consolationPrize, ...p }), true)}
          </CardContent>
        </Card>
      )}

      {errors.length > 0 && (
        <ul className="rounded-md border border-destructive/40 bg-destructive/5 px-3 py-2 text-sm text-destructive list-disc pl-6">
          {errors.map((e, i) => <li key={i}>{e.message}</li>)}
        </ul>
      )}
    </div>
  );
}
