import { describe, expect, it } from 'vitest';
import { resolveSyncedCustomerName } from '@/lib/customer-name-sync';

const on = { sync_customer_name: true };

describe('お名前を顧客情報の顧客名に反映する', () => {
  it('未設定・OFF のフォームでは置き換えない（今までどおり）', () => {
    expect(resolveSyncedCustomerName({}, { name: '山田 花子', currentName: 'はなこ' })).toBeNull();
    expect(resolveSyncedCustomerName({ sync_customer_name: false }, { name: '山田 花子' })).toBeNull();
    expect(resolveSyncedCustomerName(null, { name: '山田 花子' })).toBeNull();
  });

  it('ON のフォームでは、入力されたお名前で置き換える', () => {
    expect(resolveSyncedCustomerName(on, { name: ' 山田 花子 ', currentName: 'はなこ', lineDisplayName: 'はなこ' })).toBe('山田 花子');
  });

  it('いまの顧客名と同じなら何もしない', () => {
    expect(resolveSyncedCustomerName(on, { name: '山田 花子', currentName: '山田 花子' })).toBeNull();
  });

  it('手動予約・お名前の欄が無いフォーム・未記入 では置き換えない', () => {
    expect(resolveSyncedCustomerName(on, { name: '山田 花子', manualEntry: true })).toBeNull();
    expect(resolveSyncedCustomerName({ ...on, show_customer_name: false }, { name: 'はなこ' })).toBeNull();
    expect(resolveSyncedCustomerName(on, { name: '未記入' })).toBeNull();
    expect(resolveSyncedCustomerName(on, { name: '  ' })).toBeNull();
  });

  it('お名前が任意のフォームで、LINE の表示名と同じ名前は、補われた名前とみなして置き換えない', () => {
    expect(resolveSyncedCustomerName({ ...on, require_customer_name: false }, { name: 'はなこ', lineDisplayName: 'はなこ', currentName: '山田 花子' })).toBeNull();
    expect(resolveSyncedCustomerName({ ...on, require_customer_name: false }, { name: '山田 華子', lineDisplayName: 'はなこ', currentName: '山田 花子' })).toBe('山田 華子');
    // 必須のフォームでは、LINE の表示名と同じでも入力された名前
    expect(resolveSyncedCustomerName(on, { name: 'はなこ', lineDisplayName: 'はなこ', currentName: '山田 花子' })).toBe('はなこ');
  });

  it('長すぎる名前は 100 文字まで', () => {
    expect(resolveSyncedCustomerName(on, { name: 'あ'.repeat(150) })).toHaveLength(100);
  });
});
