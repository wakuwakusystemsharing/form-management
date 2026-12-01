/**
 * 予約フォームのデザイン（`config.basic_info.form_design`）。
 *
 * 既定（`default`）は今までどおりの見た目。それ以外のデザインは、今までのフォームの HTML・クラス名・動きには
 * 手を入れず、**後ろに CSS / JS の層を足すだけ**で見た目を変える:
 *
 *   ① 共通の層（polish.css / polish.js）… 進み具合の表示・選んだときの動き・完了画面など
 *   ② デザインごとの層（salon / pop / minimal / cards / app の CSS）
 *   ③ app だけ、1 画面 1 ステップにする JS（app.js）
 *
 * 層の中身は `src/lib/form-designs/source/` にあり、`scripts/build-form-designs.cjs` が
 * `src/lib/form-designs/generated.ts` にまとめる（source を直したら作り直す）。
 *
 * - 店舗側手動予約フォームには適用しない（既定の見た目のまま）
 * - salon / pop / minimal / app は、デザインの中で色が決まっている。`use_theme_color` を ON にすると、
 *   メインの色だけ基本情報のテーマカラーにする
 */
import { APP_CSS, APP_JS, CARDS_CSS, MINIMAL_CSS, POLISH_CSS, POLISH_JS, POP_CSS, SALON_CSS } from './form-designs/generated';

export const FORM_DESIGN_IDS = ['default', 'polish', 'salon', 'pop', 'minimal', 'cards', 'app'] as const;
export type FormDesignId = (typeof FORM_DESIGN_IDS)[number];

export interface FormDesignSettings {
  id: FormDesignId;
  /** デザインの色ではなく、基本情報のテーマカラーをメインの色に使う（色が決まっているデザインだけ） */
  use_theme_color?: boolean;
}

export interface FormDesignDefinition {
  id: FormDesignId;
  name: string;
  description: string;
  /** デザインの中で色が決まっている（テーマカラーに連動しない） */
  ownColors: boolean;
  /** 編集画面の見本に出す色（背景 / メイン / アクセント）。テーマカラーに連動するデザインは null */
  swatch: { bg: string; primary: string; accent: string } | null;
  /** 1 画面 1 ステップ（流れが変わる） */
  stepped?: boolean;
}

export const FORM_DESIGNS: FormDesignDefinition[] = [
  { id: 'default', name: '標準', description: '今までどおりのデザインです。色はテーマカラーに合わせます。', ownColors: false, swatch: null },
  { id: 'polish', name: 'ブラッシュアップ', description: '標準の見た目を整え、進み具合の表示や動きを足したデザインです。色はテーマカラーに合わせます。', ownColors: false, swatch: null },
  { id: 'salon', name: '高級サロン風', description: '生成り＋ブラウン＋ゴールド。明朝の見出しと細い線の、落ち着いたデザインです。', ownColors: true, swatch: { bg: '#f3eee6', primary: '#5c4a3a', accent: '#b3945f' } },
  { id: 'pop', name: 'ポップ', description: 'コーラル＋イエロー。丸い文字と大きな丸みの、親しみやすいデザインです。', ownColors: true, swatch: { bg: '#fff4e8', primary: '#e5483a', accent: '#ffc145' } },
  { id: 'minimal', name: 'ミニマル', description: '白地に黒、差し色は青 1 色。影や飾りをなくした、すっきりしたデザインです。', ownColors: true, swatch: { bg: '#ffffff', primary: '#111318', accent: '#2f6bff' } },
  { id: 'cards', name: 'カード分割', description: '項目ごとにカードを分け、予約ボタンを画面の下に固定します。色はテーマカラーに合わせます。', ownColors: false, swatch: null },
  {
    id: 'app',
    name: 'アプリ風ステップ式',
    description: 'お客様情報 → メニュー → 日時 → 確認 の順に、1 画面ずつ「次へ」で進みます。色はエメラルドグリーンです。',
    ownColors: true,
    swatch: { bg: '#f2f2f7', primary: '#0b8463', accent: '#086a4f' },
    stepped: true,
  },
];

const DESIGN_CSS: Record<Exclude<FormDesignId, 'default' | 'polish'>, string> = {
  salon: SALON_CSS,
  pop: POP_CSS,
  minimal: MINIMAL_CSS,
  cards: CARDS_CSS,
  app: APP_CSS,
};

/** デザインごとに追加で読み込む Google Fonts（デモと同じ指定） */
const DESIGN_FONTS: Partial<Record<FormDesignId, string>> = {
  salon: 'https://fonts.googleapis.com/css2?family=Shippori+Mincho:wght@500;600&family=Cormorant+Garamond:wght@500;600&display=swap',
  pop: 'https://fonts.googleapis.com/css2?family=Zen+Maru+Gothic:wght@500;700;900&display=swap',
  minimal: 'https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700&display=swap',
};

/**
 * 既定以外のデザインのフォームに入れる印。公開プロキシ・プレビューは、この印のある HTML にだけ
 * Google Fonts の読み込みを許可する（既定のデザインのフォームは今までどおり）
 */
export const FORM_DESIGN_FONTS_MARKER = '<meta name="pl-form-design-fonts" content="1">';

export function getFormDesign(id: unknown): FormDesignDefinition {
  return FORM_DESIGNS.find((d) => d.id === id) || FORM_DESIGNS[0];
}

/** 保存する形に整える（既定のときは undefined = キーを持たない） */
export function sanitizeFormDesign(raw: unknown): FormDesignSettings | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const r = raw as Record<string, unknown>;
  const def = FORM_DESIGNS.find((d) => d.id === r.id);
  if (!def || def.id === 'default') return undefined;
  return { id: def.id, ...(def.ownColors && r.use_theme_color === true ? { use_theme_color: true } : {}) };
}

/** そのフォームのデザイン（未設定・知らない値は既定） */
export function resolveFormDesign(config: { basic_info?: { form_design?: unknown } | null } | null | undefined): FormDesignSettings {
  return sanitizeFormDesign(config?.basic_info?.form_design) || { id: 'default' };
}

const HEX_COLOR = /^#[0-9a-fA-F]{6}$/;

/** 色を黒に寄せる（amount = 0〜1） */
export function darkenHex(hex: string, amount: number): string {
  if (!HEX_COLOR.test(hex)) return hex;
  const k = 1 - Math.max(0, Math.min(1, amount));
  const part = (i: number) => Math.round(parseInt(hex.slice(i, i + 2), 16) * k).toString(16).padStart(2, '0');
  return `#${part(1)}${part(3)}${part(5)}`;
}

/**
 * 「テーマカラーを使う」のとき、デザインの色を上書きする CSS 変数。
 * メインの色（と、デザインの中でメインの色と同じ・その濃い色として使っている変数）だけを変える。
 * テーマカラーが色コード（#rrggbb）でないときは何も返さない
 */
export function themedColorVars(id: FormDesignId, themeColor: string | null | undefined): Record<string, string> {
  const color = typeof themeColor === 'string' ? themeColor.trim() : '';
  if (!HEX_COLOR.test(color)) return {};
  switch (id) {
    case 'salon':
      return { '--primary-color': color };
    case 'pop':
      return { '--primary-color': color, '--required-bg': color, '--pl-deep': darkenHex(color, 0.2) };
    case 'minimal':
      return { '--primary-color': color, '--accent-color': color, '--required-bg': color };
    case 'app':
      return { '--primary-color': color, '--accent-color': darkenHex(color, 0.2), '--required-bg': color };
    default:
      return {};
  }
}

export interface FormDesignHtml {
  /** <head> の最後（標準の <style> の後ろ）に入れる */
  head: string;
  /** </body> の直前（標準の <script> の後ろ）に入れる */
  bodyEnd: string;
}

const EMPTY: FormDesignHtml = { head: '', bodyEnd: '' };

/**
 * フォームに足す HTML（既定のデザイン・店舗側手動予約フォームでは空）。
 * 標準の <style> / <script> より後ろに置くこと（後ろの指定が勝つ前提で作られている）
 */
export function renderFormDesign(
  config: { basic_info?: { form_design?: unknown; theme_color?: string | null } | null } | null | undefined,
  options: { manual?: boolean } = {}
): FormDesignHtml {
  if (options.manual) return EMPTY;
  const design = resolveFormDesign(config);
  if (design.id === 'default') return EMPTY;

  const head: string[] = [FORM_DESIGN_FONTS_MARKER];
  const fonts = DESIGN_FONTS[design.id];
  if (fonts) head.push(`<link rel="stylesheet" href="${fonts.replace(/&/g, '&amp;')}">`);
  head.push(`<style id="pl-polish-style">\n${POLISH_CSS}</style>`);
  if (design.id !== 'polish') head.push(`<style id="pl-theme-style">\n${DESIGN_CSS[design.id]}</style>`);
  if (design.use_theme_color) {
    const vars = themedColorVars(design.id, config?.basic_info?.theme_color);
    const body = Object.entries(vars).map(([k, v]) => `${k}: ${v};`).join(' ');
    if (body) head.push(`<style id="pl-theme-color-style">:root { ${body} }</style>`);
  }

  const bodyEnd: string[] = [`<script id="pl-polish-script">\n${POLISH_JS}</script>`];
  if (design.id === 'app') bodyEnd.push(`<script id="pl-extra-script">\n${APP_JS}</script>`);

  return { head: head.join('\n') + '\n', bodyEnd: bodyEnd.join('\n') + '\n' };
}
