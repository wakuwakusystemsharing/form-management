// @vitest-environment jsdom
/**
 * 予約の詳細（ReservationDetail）を実際に描いて、ボタンの出し分けと保存の呼び出しを確かめる
 */
import { createElement } from 'react';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const fetchWithAuth = vi.fn();
vi.mock('@/lib/client-auth', () => ({ fetchWithAuth: (...args: unknown[]) => fetchWithAuth(...args) }));
vi.mock('@/components/ReservationInfoRows', () => ({ default: () => null }));
vi.mock('@/components/ReservationEditForm', () => ({
  default: (p: { reservation: { id: string }; onSaved: (u: unknown) => void; onCancel: () => void }) =>
    createElement(
      'div',
      { 'data-slot': 'fake-edit-form' },
      createElement('button', { onClick: () => p.onSaved({ reservation_time: '16:00' }) }, '保存したことにする'),
      createElement('button', { onClick: p.onCancel }, 'やめる')
    ),
}));

import ReservationDetail, { type ReservationDetailProps } from '@/components/reservations/ReservationDetail';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: Root;

const base = {
  id: 'r1',
  form_id: 'f1',
  customer_name: '山田 花子',
  customer_phone: '090-1111-2222',
  reservation_date: '2026-12-05',
  reservation_time: '14:00',
  status: 'pending',
  created_at: '2026-12-01T00:00:00Z',
  customer_id: 'c1',
  selected_menus: [{ menu_name: 'カット', price: 4400, duration: 45 }],
  selected_options: [{ option_name: 'トリートメント', price: 1100 }],
};

function props(over: Partial<ReservationDetailProps> = {}): ReservationDetailProps {
  return {
    storeId: 's1',
    reservation: base,
    formConfig: undefined,
    formName: 'ご予約フォーム',
    editing: false,
    onEditingChange: vi.fn(),
    onChanged: vi.fn(),
    onOpenCustomer: vi.fn(),
    ...over,
  };
}

function render(p: ReservationDetailProps) {
  act(() => {
    root.render(createElement(ReservationDetail, p));
  });
}

const byText = (text: string) => Array.from(container.querySelectorAll('button, a')).find((b) => b.textContent?.trim() === text);

async function click(el: Element | null | undefined) {
  if (!el) throw new Error('押す要素が見つかりません');
  await act(async () => {
    el.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    await Promise.resolve();
    await Promise.resolve();
  });
}

beforeEach(() => {
  fetchWithAuth.mockReset();
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.restoreAllMocks();
});

describe('ReservationDetail', () => {
  it('お名前・状態・電話番号・フォーム・メニュー・オプションを出す', () => {
    render(props());
    const text = container.textContent ?? '';
    expect(text).toContain('山田 花子 様');
    expect(text).toContain('保留中');
    expect(text).toContain('14:00');
    expect(text).toContain('090-1111-2222');
    expect(text).toContain('ご予約フォーム');
    expect(text).toContain('カット');
    expect(text).toContain('¥4,400・45分');
    expect(text).toContain('トリートメント');
    expect(text).toContain('予約ID: r1');
  });

  it('「確認済みにする」: 確認のあと PATCH し、成功したら onChanged({ status: confirmed })', async () => {
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    fetchWithAuth.mockResolvedValue({ ok: true });
    const onChanged = vi.fn();
    render(props({ onChanged }));
    await click(byText('確認済みにする'));
    expect(fetchWithAuth).toHaveBeenCalledTimes(1);
    expect(fetchWithAuth.mock.calls[0][0]).toBe('/api/reservations/r1');
    expect(fetchWithAuth.mock.calls[0][1].method).toBe('PATCH');
    expect(JSON.parse(fetchWithAuth.mock.calls[0][1].body)).toEqual({ status: 'confirmed' });
    expect(onChanged).toHaveBeenCalledWith({ status: 'confirmed' });
  });

  it('確認で「いいえ」なら、何も送らない', async () => {
    vi.spyOn(window, 'confirm').mockReturnValue(false);
    render(props());
    await click(byText('キャンセルする'));
    expect(fetchWithAuth).not.toHaveBeenCalled();
  });

  it('保存に失敗したら、知らせるだけで onChanged は呼ばない', async () => {
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    const alert = vi.spyOn(window, 'alert').mockImplementation(() => {});
    fetchWithAuth.mockResolvedValue({ ok: false });
    const onChanged = vi.fn();
    render(props({ onChanged }));
    await click(byText('キャンセルする'));
    expect(alert).toHaveBeenCalledWith('キャンセルに失敗しました');
    expect(onChanged).not.toHaveBeenCalled();
  });

  it('外部の予約のキャンセルは、外部予約の API に送る。編集・確認済みのボタンは出さない', async () => {
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    fetchWithAuth.mockResolvedValue({ ok: true });
    const onChanged = vi.fn();
    render(props({ onChanged, reservation: { ...base, id: 'ext_9', external_id: '9', is_external: true, external_source: 'ekiten', status: 'confirmed', form_id: '' } }));
    expect(byText('予約内容を編集')).toBeUndefined();
    expect(byText('確認済みにする')).toBeUndefined();
    expect(container.textContent).toContain('エキテン予約');
    await click(byText('キャンセルする'));
    expect(fetchWithAuth.mock.calls[0][0]).toBe('/api/stores/s1/external-reservations/9');
    expect(onChanged).toHaveBeenCalledWith({ status: 'cancelled' });
  });

  it('キャンセルした予約には、編集・確認済み・キャンセルのボタンを出さない', () => {
    render(props({ reservation: { ...base, status: 'cancelled' } }));
    expect(byText('予約内容を編集')).toBeUndefined();
    expect(byText('確認済みにする')).toBeUndefined();
    expect(byText('キャンセルする')).toBeUndefined();
  });

  it('確認済みの予約には「確認済みにする」を出さない', () => {
    render(props({ reservation: { ...base, status: 'confirmed' } }));
    expect(byText('確認済みにする')).toBeUndefined();
    expect(byText('予約内容を編集')).not.toBeUndefined();
  });

  it('「予約内容を編集」で編集に入り、保存すると変わった項目を親に渡して編集を終える', async () => {
    const onEditingChange = vi.fn();
    const onChanged = vi.fn();
    render(props({ onEditingChange, onChanged }));
    await click(byText('予約内容を編集'));
    expect(onEditingChange).toHaveBeenCalledWith(true);
    render(props({ onEditingChange, onChanged, editing: true }));
    expect(container.querySelector('[data-slot="fake-edit-form"]')).not.toBeNull();
    expect(container.textContent).toContain('山田 花子 様の予約内容を編集');
    await click(byText('保存したことにする'));
    expect(onChanged).toHaveBeenCalledWith({ reservation_time: '16:00' });
    expect(onEditingChange).toHaveBeenLastCalledWith(false);
  });

  it('「顧客を開く」は、顧客にひも付いていて、開く先を渡されたときだけ', async () => {
    const onOpenCustomer = vi.fn();
    render(props({ onOpenCustomer }));
    await click(byText('顧客を開く'));
    expect(onOpenCustomer).toHaveBeenCalledWith('c1');
    render(props({ onOpenCustomer: undefined }));
    expect(byText('顧客を開く')).toBeUndefined();
    render(props({ reservation: { ...base, customer_id: null } }));
    expect(byText('顧客を開く')).toBeUndefined();
  });

  it('「電話する」は、電話番号のあるときだけ（「未記入」では出さない）', () => {
    render(props());
    expect(byText('電話する')?.getAttribute('href')).toBe('tel:09011112222');
    render(props({ reservation: { ...base, customer_phone: '未記入' } }));
    expect(byText('電話する')).toBeUndefined();
  });
});
