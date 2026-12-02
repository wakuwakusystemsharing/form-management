import { describe, expect, it } from 'vitest';
import { phoneForReservationLimit } from './reservation-limit';

describe('phoneForReservationLimit', () => {
  it('実際の電話番号はそのまま照合に使う', () => {
    expect(phoneForReservationLimit('09012345678')).toBe('09012345678');
    expect(phoneForReservationLimit(' 090-1234-5678 ')).toBe('090-1234-5678');
  });

  it('「未記入」は照合に使わない（電話番号の無いお客様どうしを同じ人として数えない）', () => {
    expect(phoneForReservationLimit('未記入')).toBeNull();
    expect(phoneForReservationLimit(' 未記入 ')).toBeNull();
  });

  it('空・未指定は照合に使わない', () => {
    expect(phoneForReservationLimit('')).toBeNull();
    expect(phoneForReservationLimit('   ')).toBeNull();
    expect(phoneForReservationLimit(null)).toBeNull();
    expect(phoneForReservationLimit(undefined)).toBeNull();
  });
});
