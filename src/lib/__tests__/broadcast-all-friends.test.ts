/**
 * 配信先「友だち追加している全員に送る」（純粋ロジック）
 */
import { describe, expect, it } from 'vitest';
import { ALL_FRIENDS_LABEL, describeAudience, isAllFriendsAudience, isAudienceUnfiltered, normalizeAudience, normalizeFilterAudience } from '@/lib/broadcast-audience';
import { buildAllFriendsSummary, evaluateQuota } from '@/lib/broadcast-quota';
import { fetchLineFriendCount } from '@/lib/line-friend-customers';
import { normalizeRichMenuRule } from '@/lib/line-rich-menu-rules';

describe('条件の正規化', () => {
  it('全員に送るときは、ほかの条件を捨てる', () => {
    expect(normalizeAudience({ all_friends: true, tags: { mode: 'any', values: ['カラー'] }, customer_ids: ['c1'] })).toEqual({ all_friends: true });
    expect(isAllFriendsAudience(normalizeAudience({ all_friends: true }))).toBe(true);
  });

  it('true 以外は、選んでいないものとして扱う', () => {
    expect(normalizeAudience({ all_friends: 'true', tags: { mode: 'any', values: ['カラー'] } })).toEqual({ tags: { mode: 'any', values: ['カラー'] } });
    expect(normalizeAudience({ all_friends: false })).toEqual({});
    expect(isAllFriendsAudience({})).toBe(false);
    expect(isAllFriendsAudience(null)).toBe(false);
  });

  it('要約は「友だち追加している全員」。条件なしの「すべての友だち」とは別', () => {
    expect(describeAudience({ all_friends: true })).toBe(ALL_FRIENDS_LABEL);
    expect(describeAudience({})).toBe('すべての友だち');
    expect(isAudienceUnfiltered({ all_friends: true })).toBe(true);
  });

  it('自動配信の絞り込み・リッチメニューの出す相手では使えない（外す）', () => {
    expect(normalizeFilterAudience({ all_friends: true })).toEqual({});
    expect(normalizeFilterAudience({ tags: { mode: 'all', values: ['VIP'] } })).toEqual({ tags: { mode: 'all', values: ['VIP'] } });
    expect(normalizeRichMenuRule({ audience: { all_friends: true }, order: 0 })?.audience).toEqual({});
  });
});

describe('buildAllFriendsSummary（送信前の確認の文）', () => {
  const quota = (limit: number | null, used: number, recipients: number, over: 'confirm' | 'block' = 'confirm') => evaluateQuota({ limit, used, recipients, over_limit: over });

  it('友だちの数が分かるとき: 約 N 人・配信停止の人にも届く・上限の残り', () => {
    const lines = buildAllFriendsSummary({ friendCount: 320, messages: 2, quota: quota(1000, 100, 320), optOut: 3 });
    expect(lines[0]).toContain('全員（約 320 人）に 2 通ずつ送ります');
    expect(lines).toContain('配信停止中の 3 人にも届きます。');
    expect(lines.join('\n')).toContain('今月の残り: 900 通 → 送信後 約 580 通');
    expect(lines.join('\n')).toContain('一覧・予約につながった数は出ません');
  });

  it('上限を超えるとき・送れない設定のとき', () => {
    expect(buildAllFriendsSummary({ friendCount: 320, messages: 1, quota: quota(300, 100, 320), optOut: 0 }).join('\n')).toContain('今月の上限 300 通を約 120 通超えます');
    const blocked = buildAllFriendsSummary({ friendCount: 320, messages: 1, quota: quota(300, 100, 320, 'block'), optOut: 0 });
    expect(blocked.join('\n')).toContain('上限を超える配信はできない設定です');
    expect(blocked.join('\n')).not.toContain('配信停止中');
  });

  it('友だちの数が分からないとき: 人数を出さない', () => {
    const lines = buildAllFriendsSummary({ friendCount: null, messages: 1, quota: quota(500, 20, 0), optOut: 0 });
    expect(lines[0]).toContain('人数は確認できませんでした');
    expect(lines.join('\n')).toContain('今月の配信: 20 通（上限 500 通）');
    expect(buildAllFriendsSummary({ friendCount: null, messages: 1, quota: quota(null, 20, 0), optOut: 0 }).join('\n')).toContain('上限なし');
  });
});

describe('fetchLineFriendCount（友だちの数の目安）', () => {
  const NOW = new Date('2026-12-08T03:00:00Z'); // 日本時間 12/8 12:00
  const api = (byDate: Record<string, { status: number; body: unknown }>) => {
    const calls: string[] = [];
    const impl = (async (url: unknown) => {
      const date = String(url).split('date=')[1];
      calls.push(date);
      const r = byDate[date] ?? { status: 500, body: {} };
      return { ok: r.status === 200, status: r.status, json: async () => r.body } as Response;
    }) as typeof fetch;
    return { impl, calls };
  };

  it('きのうの集計から、友だち追加した人 − ブロックした人', async () => {
    const a = api({ '20261207': { status: 200, body: { status: 'ready', followers: 350, targetedReaches: 300, blocks: 30 } } });
    expect(await fetchLineFriendCount('t', NOW, a.impl)).toBe(320);
    expect(a.calls).toEqual(['20261207']);
  });

  it('きのうの集計がまだ無ければ、おとといを見る', async () => {
    const a = api({ '20261207': { status: 200, body: { status: 'unready' } }, '20261206': { status: 200, body: { status: 'ready', followers: 10, blocks: 12 } } });
    expect(await fetchLineFriendCount('t', NOW, a.impl)).toBe(0);
    expect(a.calls).toEqual(['20261207', '20261206']);
  });

  it('取得できない・集計が無いときは null', async () => {
    expect(await fetchLineFriendCount('t', NOW, api({ '20261207': { status: 403, body: {} } }).impl)).toBeNull();
    expect(await fetchLineFriendCount('t', NOW, api({ '20261207': { status: 200, body: { status: 'out_of_service' } }, '20261206': { status: 200, body: { status: 'unready' } } }).impl)).toBeNull();
    expect(await fetchLineFriendCount('t', NOW, (async () => { throw new Error('x'); }) as unknown as typeof fetch)).toBeNull();
  });
});
