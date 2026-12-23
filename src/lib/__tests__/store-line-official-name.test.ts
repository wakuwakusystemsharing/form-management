import { describe, expect, it } from 'vitest';
import { LINE_OFFICIAL_NAME_MAX, matchesStoreSearch, parseLineOfficialNameInput, resolveLineOfficialName } from '../store-line-official-name';

describe('公式LINE名', () => {
  it('resolveLineOfficialName: 前後の空白を取り、空は未設定', () => {
    expect(resolveLineOfficialName('  サロン公式  ')).toBe('サロン公式');
    expect(resolveLineOfficialName('   ')).toBeNull();
    expect(resolveLineOfficialName(null)).toBeNull();
    expect(resolveLineOfficialName(123)).toBeNull();
  });

  it('parseLineOfficialNameInput: 空 = 未設定 / 長すぎる・文字でないものはエラー', () => {
    expect(parseLineOfficialNameInput('')).toEqual({ value: null });
    expect(parseLineOfficialNameInput(null)).toEqual({ value: null });
    expect(parseLineOfficialNameInput(' サロン ')).toEqual({ value: 'サロン' });
    expect(parseLineOfficialNameInput('あ'.repeat(LINE_OFFICIAL_NAME_MAX))).toEqual({ value: 'あ'.repeat(LINE_OFFICIAL_NAME_MAX) });
    expect(parseLineOfficialNameInput('あ'.repeat(LINE_OFFICIAL_NAME_MAX + 1)).error).toBeTruthy();
    expect(parseLineOfficialNameInput(5).error).toBeTruthy();
  });
});

describe('matchesStoreSearch（店舗一覧の検索）', () => {
  const store = { name: '美容室A', owner_name: '佐藤', owner_email: 'Sato@example.com', phone: '06-1234', address: '大阪市', line_official_name: 'Hair Salon エー' };
  it('今までの項目（店舗名・オーナー名・メール・電話・住所）で探せる', () => {
    for (const q of ['美容室', '佐藤', 'sato@', '06-12', '大阪']) expect(matchesStoreSearch(store, q)).toBe(true);
  });
  it('公式LINE名でも探せる（大文字・小文字を区別しない）', () => {
    expect(matchesStoreSearch(store, 'hair salon')).toBe(true);
    expect(matchesStoreSearch(store, 'エー')).toBe(true);
  });
  it('合わない言葉は false、空は true', () => {
    expect(matchesStoreSearch(store, 'ネイル')).toBe(false);
    expect(matchesStoreSearch(store, '  ')).toBe(true);
  });
  it('項目が欠けていても落ちない', () => {
    expect(matchesStoreSearch({ name: 'B店' }, 'b店')).toBe(true);
    expect(matchesStoreSearch({ name: 'B店', line_official_name: null }, 'line')).toBe(false);
  });
});
