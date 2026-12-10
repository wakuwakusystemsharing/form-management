/**
 * QR コードの画像から、中身の文字（URL）を読む。
 *
 * 公式 LINE の管理画面からは、ショップカードのポイント付与の QR コードを画像でしか取り出せないので、
 * その画像を選んでもらい、ブラウザの中で中身の URL を読む（画像はサーバーに送らない）。
 */
import jsQR from 'jsqr';

/** 読むときに試す横幅（px）。大きすぎる画像は、縮めたほうが読める */
export const QR_IMAGE_WIDTHS = [800, 1200, 500, 1600];
export const QR_IMAGE_MAX_BYTES = 15 * 1024 * 1024;

/** 画素（RGBA）から QR の中身を読む。読めなければ null */
export function decodeQrPixels(data: Uint8ClampedArray, width: number, height: number): string | null {
  if (width <= 0 || height <= 0 || data.length < width * height * 4) return null;
  const found = jsQR(data, width, height);
  const text = found?.data?.trim();
  return text ? text : null;
}

/** 画像ファイルから QR の中身を読む（ブラウザだけ）。読めなければ null */
export async function decodeQrImageFile(file: Blob): Promise<string | null> {
  if (typeof document === 'undefined' || file.size > QR_IMAGE_MAX_BYTES) return null;
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('画像を読み込めませんでした'));
      el.src = url;
    });
    const w0 = img.naturalWidth;
    const h0 = img.naturalHeight;
    if (!w0 || !h0) return null;
    for (const target of QR_IMAGE_WIDTHS) {
      const scale = Math.min(1, target / w0);
      const w = Math.max(1, Math.round(w0 * scale));
      const h = Math.max(1, Math.round(h0 * scale));
      const canvas = document.createElement('canvas');
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      if (!ctx) return null;
      // 背景が透明な画像は、白の上に描く
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, w, h);
      ctx.drawImage(img, 0, 0, w, h);
      const text = decodeQrPixels(ctx.getImageData(0, 0, w, h).data, w, h);
      if (text) return text;
      // 元の大きさより大きくはしないので、同じ大きさをくり返さない
      if (scale === 1) break;
    }
    return null;
  } catch {
    return null;
  } finally {
    URL.revokeObjectURL(url);
  }
}
