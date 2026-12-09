import { describe, expect, it } from 'vitest';
import {
  VISIT_QR_NAME_MAX,
  buildVisitQrUrl,
  normalizeVisitLiffId,
  normalizeVisitQrName,
  readVisitCode,
  validatePointUrl,
  validateVisitQrInput,
  visitQrStatus,
  visitTimeOf,
} from '@/lib/visit-qr';

describe('来店 QR: 名前と LIFF ID', () => {
  it('名前は前後の空白を除き、長すぎるぶんは切る。空なら null', () => {
    expect(normalizeVisitQrName('  レジ横  ')).toBe('レジ横');
    expect(normalizeVisitQrName('a\nb')).toBe('a b');
    expect(normalizeVisitQrName('あ'.repeat(60))?.length).toBe(VISIT_QR_NAME_MAX);
    expect(normalizeVisitQrName('   ')).toBeNull();
    expect(normalizeVisitQrName(1)).toBeNull();
  });

  it('LIFF ID は「数字-英数字」の形だけ通す', () => {
    expect(normalizeVisitLiffId(' 1234567890-AbCdEfGh ')).toBe('1234567890-AbCdEfGh');
    expect(normalizeVisitLiffId('https://liff.line.me/1234567890-AbCdEfGh')).toBe('1234567890-AbCdEfGh');
    expect(normalizeVisitLiffId('abc')).toBeNull();
    expect(normalizeVisitLiffId('')).toBeNull();
  });
});

describe('来店 QR: ショップカードの URL', () => {
  it('空は「ショップカードなし」として通す', () => {
    expect(validatePointUrl('')).toEqual({ ok: true, value: null });
    expect(validatePointUrl(undefined)).toEqual({ ok: true, value: null });
  });

  it('LINE の URL（lin.ee / liff.line.me / line.me）だけを通す', () => {
    expect(validatePointUrl(' https://u.lin.ee/Abc123 ')).toEqual({ ok: true, value: 'https://u.lin.ee/Abc123' });
    expect(validatePointUrl('https://lin.ee/Abc123')).toMatchObject({ ok: true });
    expect(validatePointUrl('https://liff.line.me/1654883656-XqwKRkd4/?shopcardProgramId=X&printablePointId=Y')).toMatchObject({ ok: true });
  });

  it('LINE 以外の URL・http・形のおかしい値は通さない（好きな所へ飛ばせないように）', () => {
    for (const bad of ['https://example.com/a', 'http://u.lin.ee/Abc', 'https://evil-lin.ee/x', 'https://lin.ee.evil.com/x', 'javascript:alert(1)', 'u.lin.ee/Abc', 'https://user@lin.ee/x']) {
      expect(validatePointUrl(bad).ok, bad).toBe(false);
    }
  });
});

describe('来店 QR: QR の中身と読み取り', () => {
  it('QR の中身は LIFF の URL + 合言葉', () => {
    expect(buildVisitQrUrl('1234567890-AbCdEfGh', 'abcd2345')).toBe('https://liff.line.me/1234567890-AbCdEfGh?c=abcd2345');
    expect(buildVisitQrUrl(null, 'abcd2345')).toBeNull();
    expect(buildVisitQrUrl('1234567890-AbCdEfGh', 'BAD')).toBeNull();
  });

  it('合言葉は ?c= からも、LIFF の liff.state からも読める', () => {
    expect(readVisitCode('?c=abcd2345')).toBe('abcd2345');
    expect(readVisitCode('?liff.state=' + encodeURIComponent('?c=abcd2345'))).toBe('abcd2345');
    expect(readVisitCode('?liff.state=' + encodeURIComponent('/?c=abcd2345&x=1'))).toBe('abcd2345');
    expect(readVisitCode('?c=<script>')).toBeNull();
    expect(readVisitCode('')).toBeNull();
  });

  it('状態: LIFF ID が無ければ no_liff、停止中は stopped', () => {
    expect(visitQrStatus({ active: true }, '1234567890-AbCdEfGh')).toBe('ok');
    expect(visitQrStatus({ active: true }, null)).toBe('no_liff');
    expect(visitQrStatus({ active: false }, '1234567890-AbCdEfGh')).toBe('stopped');
  });

  it('読み取りの日付と時刻は日本時間', () => {
    // 2026-12-09 23:30 UTC = 12-10 08:30 JST
    expect(visitTimeOf(new Date('2026-12-09T23:30:00Z'))).toEqual({ date: '2026-12-10', time: '08:30' });
  });
});

describe('来店 QR: 入力の検証', () => {
  it('作るときは名前が必須。URL は任意', () => {
    expect(validateVisitQrInput({ name: 'レジ横' }, { requireAll: true })).toEqual({ ok: true, name: 'レジ横', point_url: null });
    expect(validateVisitQrInput({ name: '' }, { requireAll: true }).ok).toBe(false);
    expect(validateVisitQrInput({ name: 'a', point_url: 'https://example.com' }, { requireAll: true }).ok).toBe(false);
  });

  it('変えるときは、届いた項目だけを見る', () => {
    expect(validateVisitQrInput({ point_url: 'https://u.lin.ee/Abc' }, { requireAll: false })).toEqual({ ok: true, point_url: 'https://u.lin.ee/Abc' });
    expect(validateVisitQrInput({}, { requireAll: false })).toEqual({ ok: true });
  });
});
