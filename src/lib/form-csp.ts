/**
 * お客様のフォーム（公開プロキシ・プレビュー）の Content-Security-Policy。
 *
 * 既定のデザインのフォームは今までどおり（外部のスタイルシート・フォントは読み込まない）。
 * 既定以外のデザインのフォーム（HTML に FORM_DESIGN_FONTS_MARKER がある）だけ、Google Fonts を許可する
 * （デザインが指定している書体を出すため。src/lib/form-designs.ts）
 */
import { FORM_DESIGN_FONTS_MARKER } from './form-designs';

const SCRIPT_SRC = "script-src 'unsafe-inline' 'unsafe-eval' https://static.line-scdn.net https://cdn.jsdelivr.net";
// LIFF SDK が内部で取得する manifest（liffsdk.line-scdn.net）と、住所入力の郵便番号検索（zipcloud）を許可する
const CONNECT_SRC = "connect-src 'self' https://api.line.me https://liff.line.me https://liffsdk.line-scdn.net https://script.google.com https://script.googleusercontent.com https://zipcloud.ibsnet.co.jp";

export function buildFormContentSecurityPolicy(html: string): string {
  const fonts = typeof html === 'string' && html.includes(FORM_DESIGN_FONTS_MARKER);
  const styleSrc = fonts ? "style-src 'unsafe-inline' https://fonts.googleapis.com" : "style-src 'unsafe-inline'";
  const fontSrc = fonts ? "font-src 'self' data: https://fonts.gstatic.com" : "font-src 'self' data:";
  return `default-src 'self'; ${SCRIPT_SRC}; ${styleSrc}; img-src 'self' data: https:; ${fontSrc}; ${CONNECT_SRC};`;
}
