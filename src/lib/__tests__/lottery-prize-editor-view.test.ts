// @vitest-environment jsdom
/**
 * 賞品と確率の編集（LotteryPrizeEditor）を実際に描いて、当たり方の追加設定
 * （1 日の上限 / 同じ人には 1 回まで / 必ず当たる回 / お試し計算）の表示と、変更の渡し方を確かめる
 */
import { createElement } from 'react';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/client-auth', () => ({ fetchWithAuth: vi.fn() }));

import LotteryPrizeEditor from '@/components/FormEditor/Lottery/LotteryPrizeEditor';
import type { LotteryConfig, LotteryPrize } from '@/types/lottery';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: Root;

const PRIZES: LotteryPrize[] = [
  { id: 'a', name: 'A賞', probability: 5, stock: 10 },
  { id: 'b', name: 'B賞', probability: 20, stock: 50, daily_max: 3 },
];

type Props = Parameters<typeof LotteryPrizeEditor>[0];
const onChange = vi.fn();
const onAdvancedChange = vi.fn();

async function render(props: Partial<Props> = {}) {
  await act(async () => {
    root.render(
      createElement(LotteryPrizeEditor, {
        lotteryType: 'instant',
        prizes: PRIZES,
        onChange,
        onConsolationChange: vi.fn(),
        advanced: { no_lose: false, redistribute_on_sold_out: false },
        onAdvancedChange,
        ...props,
      })
    );
  });
}

const q = (slot: string) => container.querySelector(`[data-slot="${slot}"]`) as HTMLElement | null;
const qa = (slot: string) => Array.from(container.querySelectorAll(`[data-slot="${slot}"]`)) as HTMLElement[];

/** React が見ている入力欄に値を入れる */
async function type(input: HTMLInputElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
  await act(async () => {
    setter.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

describe('賞品ごとの当たり方の設定', () => {
  it('即時抽選の賞品に「1 日の上限」「同じ人には 1 回まで」を出す', async () => {
    await render();
    expect(qa('prize-daily-max')).toHaveLength(2);
    expect(qa('prize-once-per-user')).toHaveLength(2);
    expect((qa('prize-daily-max')[1].querySelector('input') as HTMLInputElement).value).toBe('3');
  });

  it('後日抽選と残念賞には出さない', async () => {
    await render({ lotteryType: 'deferred' });
    expect(qa('prize-daily-max')).toHaveLength(0);
    expect(q('lottery-plan')).toBeNull();
    await render({ consolationPrize: { id: 'z', name: '残念賞', probability: 0, stock: null } });
    expect(qa('prize-daily-max')).toHaveLength(2);
  });

  it('1 日の上限を入れると数字で渡し、空にするとキーを外す', async () => {
    await render();
    const input = qa('prize-daily-max')[0].querySelector('input') as HTMLInputElement;
    await type(input, '2');
    expect(onChange.mock.calls.at(-1)![0][0]).toMatchObject({ id: 'a', daily_max: 2 });
    const second = qa('prize-daily-max')[1].querySelector('input') as HTMLInputElement;
    await type(second, '');
    expect(onChange.mock.calls.at(-1)![0][1].daily_max).toBeUndefined();
  });

  it('同じ人には 1 回までのチェックを渡す', async () => {
    await render();
    await act(async () => {
      (qa('prize-once-per-user')[0].querySelector('[role="checkbox"]') as HTMLElement).click();
    });
    expect(onChange.mock.calls.at(-1)![0][0]).toMatchObject({ id: 'a', once_per_user: true });
  });

  it('在庫状況に今日の当選数があれば「本日の当選」を出す', async () => {
    await render({
      stockStatus: {
        a: { id: 'a', stock: 10, issued: 2, remaining: 8, issued_today: 0 },
        b: { id: 'b', stock: 50, issued: 9, remaining: 41, issued_today: 3 },
      },
    });
    // 1 日の上限を持つ賞品だけ
    expect(qa('prize-daily-status')).toHaveLength(1);
    expect(q('prize-daily-status')!.textContent).toContain('3 / 3');
    // 上限に達した B 賞は、現在の当選確率が 0% になる
    expect(qa('prize-odds-now')[1].textContent).toContain('0%');
  });
});

describe('必ず当たる回', () => {
  it('チェックを入れると、既定の回数で ON にして渡す（ほかの詳細設定は変えない）', async () => {
    await render({ advanced: { no_lose: true, redistribute_on_sold_out: false } });
    await act(async () => {
      (q('lottery-guaranteed-win')!.querySelector('[role="checkbox"]') as HTMLElement).click();
    });
    const next = onAdvancedChange.mock.calls.at(-1)![0] as NonNullable<LotteryConfig['advanced']>;
    expect(next.no_lose).toBe(true);
    expect(next.guaranteed_win).toEqual({ enabled: true, after_losses: 4 });
  });

  it('ON のときは回数を出し、ほかの詳細設定を変えても必ず当たる回は残る', async () => {
    await render({ advanced: { no_lose: false, redistribute_on_sold_out: false, guaranteed_win: { enabled: true, after_losses: 3 } } });
    expect(q('lottery-guaranteed-win')!.textContent).toContain('4 回目は必ず当選');
    await act(async () => {
      (container.querySelector('#adv_no_lose') as HTMLElement).click();
    });
    const next = onAdvancedChange.mock.calls.at(-1)![0] as NonNullable<LotteryConfig['advanced']>;
    expect(next).toMatchObject({ no_lose: true, guaranteed_win: { enabled: true, after_losses: 3 } });
  });

  it('設定していないフォームでは、ほかの詳細設定を変えても必ず当たる回のキーを足さない', async () => {
    await render();
    await act(async () => {
      (container.querySelector('#adv_no_lose') as HTMLElement).click();
    });
    expect('guaranteed_win' in (onAdvancedChange.mock.calls.at(-1)![0] as object)).toBe(false);
  });
});

describe('お試し計算', () => {
  it('入力中の確率・在庫・1 日の上限から、なくなるまでの日数を出す', async () => {
    await render();
    const rows = qa('lottery-plan-row').map((r) => r.textContent || '');
    // 既定は 1 日 30 回: A = 1.5 個 / 日 → 10 個は 7 日、B = 6 個だが上限 3 → 50 個は 17 日
    expect(rows[0]).toContain('約 1.5 個');
    expect(rows[0]).toContain('約 7 日');
    expect(rows[1]).toContain('約 3 個');
    expect(rows[1]).toContain('1 日の上限');
    expect(rows[1]).toContain('約 17 日');
  });

  it('回数を変えると計算し直す', async () => {
    await render();
    await type(container.querySelector('#plan_draws') as HTMLInputElement, '100');
    expect(qa('lottery-plan-row')[0].textContent).toContain('約 2 日');
  });
});

describe('当選した人に付けるタグ・使える日の開始', () => {
  it('賞品ごとにタグの欄を出す。使える日の開始は即時抽選だけ', async () => {
    await render();
    expect(qa('prize-tags')).toHaveLength(2);
    expect(qa('prize-valid-from')).toHaveLength(2);
    await render({ lotteryType: 'deferred' });
    expect(qa('prize-tags')).toHaveLength(2);
    expect(qa('prize-valid-from')).toHaveLength(0);
  });

  it('使える日の開始を入れると数字で渡し、空にするとキーを外す', async () => {
    await render({ prizes: [{ id: 'a', name: 'A賞', probability: 5, stock: 10, valid_from_days: 2 }] });
    const input = q('prize-valid-from')!.querySelector('input') as HTMLInputElement;
    expect(input.value).toBe('2');
    await type(input, '1');
    expect(onChange.mock.calls.at(-1)![0][0]).toMatchObject({ id: 'a', valid_from_days: 1 });
    await type(input, '');
    expect(onChange.mock.calls.at(-1)![0][0].valid_from_days).toBeUndefined();
  });

  it('タグを足すと配列で渡す', async () => {
    await render();
    const box = qa('prize-tags')[0];
    await type(box.querySelector('input') as HTMLInputElement, '当選者');
    await act(async () => {
      (box.querySelector('button') as HTMLElement).click();
    });
    expect(onChange.mock.calls.at(-1)![0][0]).toMatchObject({ id: 'a', tags: ['当選者'] });
  });
});
