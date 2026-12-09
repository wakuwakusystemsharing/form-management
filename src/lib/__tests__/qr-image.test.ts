import { describe, expect, it } from 'vitest';
import QRCode from 'qrcode';
import { decodeQrPixels } from '@/lib/qr-image';

/** QR コードを、1 マス = scale px・まわりに余白を付けた画素（RGBA）にする */
function qrPixels(text: string, scale: number): { data: Uint8ClampedArray; size: number } {
  const qr = QRCode.create(text, { errorCorrectionLevel: 'M' });
  const n = qr.modules.size;
  const margin = 4;
  const size = (n + margin * 2) * scale;
  const data = new Uint8ClampedArray(size * size * 4).fill(255);
  for (let y = 0; y < n; y++) {
    for (let x = 0; x < n; x++) {
      if (!qr.modules.data[y * n + x]) continue;
      for (let dy = 0; dy < scale; dy++) {
        for (let dx = 0; dx < scale; dx++) {
          const i = (((y + margin) * scale + dy) * size + (x + margin) * scale + dx) * 4;
          data[i] = data[i + 1] = data[i + 2] = 0;
        }
      }
    }
  }
  return { data, size };
}

describe('QR コードの画像から中身を読む', () => {
  it('QR の中身の URL が読める', () => {
    const { data, size } = qrPixels('https://u.lin.ee/Qyzr6MX', 6);
    expect(decodeQrPixels(data, size, size)).toBe('https://u.lin.ee/Qyzr6MX');
  });

  it('QR の無い画像・大きさの合わない画素は null', () => {
    expect(decodeQrPixels(new Uint8ClampedArray(100 * 100 * 4).fill(255), 100, 100)).toBeNull();
    expect(decodeQrPixels(new Uint8ClampedArray(10), 100, 100)).toBeNull();
    expect(decodeQrPixels(new Uint8ClampedArray(0), 0, 0)).toBeNull();
  });
});
