'use client';

/**
 * 予約フォームのデザインを選ぶ欄（基本情報 → テーマカラーの上）。
 * デザインの定義と組み込みは src/lib/form-designs.ts
 */
import React from 'react';
import { Form } from '@/types/form';
import { Label } from '@/components/ui/label';
import { FORM_DESIGNS, getFormDesign, resolveFormDesign, type FormDesignDefinition, type FormDesignId } from '@/lib/form-designs';

interface Props {
  form: Form;
  onUpdate: (form: Form) => void;
}

/** デザインの見本（小さなフォームの絵）。色が決まっていないデザインは、いまのテーマカラーで描く */
function DesignSwatch({ design, themeColor }: { design: FormDesignDefinition; themeColor: string }) {
  const bg = design.swatch?.bg || '#f4f6f9';
  const primary = design.swatch?.primary || themeColor;
  const accent = design.swatch?.accent || themeColor;
  const radius = design.id === 'salon' ? 1 : design.id === 'pop' ? 8 : 4;
  const headerFilled = design.id === 'default' || design.id === 'polish' || design.id === 'pop' || design.id === 'cards';
  return (
    <div
      className="h-16 w-full overflow-hidden rounded-md border"
      style={{ backgroundColor: bg }}
      aria-hidden="true"
    >
      <div className="h-5 w-full flex items-center px-2" style={{ backgroundColor: headerFilled ? primary : 'transparent' }}>
        <span className="h-1.5 w-10 rounded-full" style={{ backgroundColor: headerFilled ? '#ffffff' : primary, opacity: 0.9 }} />
      </div>
      <div className="px-2 pt-1.5 space-y-1">
        <div className="h-2.5 w-full bg-white border" style={{ borderRadius: radius, borderColor: 'rgba(0,0,0,0.08)' }} />
        <div className="flex gap-1">
          <div className="h-2.5 flex-1" style={{ borderRadius: radius, backgroundColor: primary }} />
          <div className="h-2.5 w-4" style={{ borderRadius: radius, backgroundColor: accent }} />
        </div>
      </div>
    </div>
  );
}

export default function FormDesignPicker({ form, onUpdate }: Props) {
  const current = resolveFormDesign(form.config);
  const selected = getFormDesign(current.id);
  const themeColor = form.config?.basic_info?.theme_color || '#3B82F6';

  const save = (id: FormDesignId, useThemeColor: boolean) => {
    const def = getFormDesign(id);
    const basicInfo = { ...form.config?.basic_info };
    if (def.id === 'default') delete basicInfo.form_design;
    else basicInfo.form_design = { id: def.id, ...(def.ownColors && useThemeColor ? { use_theme_color: true } : {}) };
    onUpdate({ ...form, config: { ...form.config, basic_info: basicInfo } });
  };

  return (
    <div className="space-y-3" data-slot="form-design">
      <div>
        <Label>フォームのデザイン</Label>
        <p className="text-xs text-muted-foreground mt-0.5">
          お客様に見える予約フォームの見た目を選びます。入力する項目や予約の流れ（ステップ式を除く）は変わりません。
        </p>
      </div>

      <div className="grid grid-cols-2 sm:grid-cols-3 gap-2" role="radiogroup" aria-label="フォームのデザイン">
        {FORM_DESIGNS.map((design) => {
          const active = design.id === selected.id;
          return (
            <button
              key={design.id}
              type="button"
              role="radio"
              aria-checked={active}
              data-design={design.id}
              onClick={() => save(design.id, current.use_theme_color === true)}
              className={`text-left rounded-lg border p-2 transition-colors ${
                active ? 'border-primary ring-2 ring-primary/30 bg-primary/5' : 'border-border hover:bg-muted/50'
              }`}
            >
              <DesignSwatch design={design} themeColor={themeColor} />
              <span className="mt-1.5 flex items-center gap-1 text-sm font-medium">
                {active && <span aria-hidden="true">✓</span>}
                {design.name}
              </span>
            </button>
          );
        })}
      </div>

      <p className="text-xs text-muted-foreground">{selected.description}</p>

      {selected.ownColors && (
        <label className="flex items-start gap-2 cursor-pointer">
          <input
            type="checkbox"
            className="mt-1"
            checked={current.use_theme_color === true}
            onChange={(e) => save(selected.id, e.target.checked)}
            data-slot="form-design-use-theme-color"
          />
          <span className="text-sm">
            テーマカラーを使う
            <span className="block text-xs text-muted-foreground">
              OFF（既定）= このデザインの色で表示します（下のテーマカラーは使いません）。ON = メインの色だけ、下のテーマカラーに変えます（背景や差し色はデザインのまま）。
            </span>
          </span>
        </label>
      )}

      {selected.id !== 'default' && (
        <div className="text-xs text-muted-foreground space-y-1">
          {selected.stepped && (
            <p>・LINE の「メニューを変更」や空き待ちのお知らせから開いたときは、画面を分けずに 1 画面で表示します。</p>
          )}
          <p>・「プレビュー」で見た目を確認できます。変更したあとは「更新」を押してください（お客様のフォームに反映されます）。</p>
          <p>・店舗側手動予約フォームは、標準のデザインのままです。</p>
        </div>
      )}
    </div>
  );
}
