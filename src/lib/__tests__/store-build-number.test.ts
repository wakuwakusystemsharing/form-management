import { describe, expect, it } from 'vitest';
import { BUILD_NUMBER_OPTIONS, parseBuildNumberInput, resolveBuildNumber } from '../store-build-number';

describe('構築ナンバー', () => {
  it('選べるのは 1〜100', () => {
    expect(BUILD_NUMBER_OPTIONS).toHaveLength(100);
    expect(BUILD_NUMBER_OPTIONS[0]).toBe(1);
    expect(BUILD_NUMBER_OPTIONS[99]).toBe(100);
  });

  it('resolveBuildNumber: 1〜100 の整数だけを番号として扱う', () => {
    expect(resolveBuildNumber(1)).toBe(1);
    expect(resolveBuildNumber(100)).toBe(100);
    expect(resolveBuildNumber('37')).toBe(37);
    expect(resolveBuildNumber(0)).toBeNull();
    expect(resolveBuildNumber(101)).toBeNull();
    expect(resolveBuildNumber(1.5)).toBeNull();
    expect(resolveBuildNumber('')).toBeNull();
    expect(resolveBuildNumber('abc')).toBeNull();
    expect(resolveBuildNumber(null)).toBeNull();
    expect(resolveBuildNumber(undefined)).toBeNull();
  });

  it('parseBuildNumberInput: 空は「未設定」、範囲の外はエラー', () => {
    expect(parseBuildNumberInput(null)).toEqual({ value: null });
    expect(parseBuildNumberInput('')).toEqual({ value: null });
    expect(parseBuildNumberInput(5)).toEqual({ value: 5 });
    expect(parseBuildNumberInput('5')).toEqual({ value: 5 });
    expect(parseBuildNumberInput(0).error).toBeTruthy();
    expect(parseBuildNumberInput(101).error).toBeTruthy();
    expect(parseBuildNumberInput('x').error).toBeTruthy();
  });
});
