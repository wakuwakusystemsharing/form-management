/** ヒアリングシート（寄せ書き）: 正規化・足りない所・設定への重ね方・変わる所・進み具合 */
import { describe, expect, it } from 'vitest';
import {
  buildWallSettingsFromHearing,
  defaultWallHearing,
  normalizeWallHearing,
  splitWallNgWords,
  summarizeWallHearing,
  validateWallHearing,
  WALL_PENDING_ITEMS,
  WALL_SECTION_GUIDES,
  wallImportTodos,
  wallSectionStatuses,
  wallSettingsChanges,
  wallTopicFromHearing,
} from '@/lib/hearing-wall';
import { HEARING_KINDS, hearingPendingLabel, normalizeHearingInput, validateHearingInput } from '@/lib/hearing-sheet';
import { normalizeWallSettings } from '@/lib/wall-themes';
import type { WallHearingData } from '@/types/hearing';

const base = () => normalizeWallSettings('st1', { enabled: true, liff_id: '1234567890-AbCdEfGh', daily_max: 1, ng_words: ['前の言葉'], theme: { title: '前の見出し', note_colors: ['#111111', '#222222', '#333333'], background_color: '#abcdef' } });

function sample(): WallHearingData {
  return normalizeWallHearing({
    title: 'お客様の声', placeholder: '例: また来ます', preset: 'wood', font: 'handwriting', note_shape: 'rounded', note_pin: 'tape',
    moderation: 'approval', daily_max: 3, access_mode: 'friend_only', ng_words_text: '他店、前の言葉\n' + 'あ'.repeat(31),
    empathy_enabled: true, empathy_show_count: false, customer_pick_enabled: true,
    topic_title: '今年のひとこと', topic_description: '一年をふり返って', topic_starts_on: '2026-12-10', topic_ends_on: '2026-12-31', memo: '付箋はピンク系',
  });
}

describe('normalizeWallHearing', () => {
  it('おかしな値を既定に直す', () => {
    const d = normalizeWallHearing({ preset: 'x', font: 1, moderation: 'y', daily_max: 99, access_mode: 'z', topic_starts_on: '12/10', empathy_show_count: 'no' });
    expect(d).toMatchObject({ preset: 'cork', font: 'rounded', moderation: 'instant', daily_max: 1, access_mode: 'login', topic_starts_on: '', empathy_enabled: false, empathy_show_count: true });
    expect(normalizeWallHearing(null)).toEqual(defaultWallHearing());
  });

  it('NG ワードは「、」と改行で分け、長すぎる言葉は入れない', () => {
    expect(splitWallNgWords(sample().ng_words_text)).toEqual(['他店', '前の言葉']);
  });
});

describe('validateWallHearing', () => {
  it('どの欄も空で渡せる。お題は、題を入れたら期間が要る', () => {
    expect(validateWallHearing(defaultWallHearing())).toEqual([]);
    expect(validateWallHearing(sample())).toEqual([]);
    const noDate = { ...sample(), topic_ends_on: '' };
    expect(validateWallHearing(noDate)[0]).toContain('始まりの日と終わりの日');
    expect(validateWallHearing(noDate, ['wall_extras'])).toEqual([]);
    expect(wallTopicFromHearing(noDate)).toBeNull();
  });

  it('「あとで確認」でも、逆になった期間は通さない', () => {
    const d = { ...sample(), topic_starts_on: '2027-01-01' };
    expect(validateWallHearing(d, Object.keys(WALL_PENDING_ITEMS))[0]).toContain('始まりの日より前');
    expect(wallTopicFromHearing(d)).toBeNull();
  });
});

describe('buildWallSettingsFromHearing', () => {
  it('シートの内容を重ねる。公開・LIFF ID・色は元のまま。空の文言は元のまま。NG ワードは足す。base は変えない', () => {
    const b = base();
    const s = buildWallSettingsFromHearing(sample(), b);
    expect(s).toMatchObject({ enabled: true, liff_id: '1234567890-AbCdEfGh', moderation: 'approval', daily_max: 3, access_mode: 'friend_only', empathy_enabled: true, empathy_show_count: false, customer_pick_enabled: true });
    expect(s.theme).toMatchObject({ title: 'お客様の声', subtitle: b.theme.subtitle, placeholder: '例: また来ます', preset: 'wood', font: 'handwriting', note_shape: 'rounded', note_pin: 'tape', note_colors: ['#111111', '#222222', '#333333'], background_color: '#abcdef' });
    expect(s.ng_words).toEqual(['前の言葉', '他店']);
    expect(b.theme.title).toBe('前の見出し');
    expect(b.ng_words).toEqual(['前の言葉']);
    // 正規化を通しても同じ（保存できる形）
    expect(normalizeWallSettings('st1', s)).toEqual(s);
  });

  it('最初のお題', () => {
    expect(wallTopicFromHearing(sample())).toEqual({ title: '今年のひとこと', description: '一年をふり返って', starts_on: '2026-12-10', ends_on: '2026-12-31' });
    expect(wallTopicFromHearing(defaultWallHearing())).toBeNull();
  });
});

describe('変わる所・確認の内容・やること・進み具合', () => {
  it('変わる所だけを「いま → 反映後」で出す。同じ内容なら空', () => {
    const changes = wallSettingsChanges(sample(), base());
    expect(changes).toContain('見出し: 前の見出し → お客様の声');
    expect(changes).toContain('1 日に貼れる枚数: 1 枚 → 3 枚');
    expect(changes).toContain('NG ワードを足す: 他店');
    expect(changes.some((c) => c.startsWith('説明'))).toBe(false);
    const b = base();
    const same = normalizeWallHearing({ preset: b.theme.preset, font: b.theme.font, note_shape: b.theme.note_shape, note_pin: b.theme.note_pin, moderation: b.moderation, daily_max: b.daily_max, access_mode: b.access_mode });
    expect(wallSettingsChanges(same, b)).toEqual([]);
  });

  it('確認の内容', () => {
    const text = summarizeWallHearing(sample()).map((s) => `${s.label}\n${s.lines.join('\n')}`).join('\n');
    expect(text).toContain('見出し: お客様の声');
    expect(text).toContain('説明: （いまの文言のまま）');
    expect(text).toContain('1 人 1 日 3 枚まで');
    expect(text).toContain('足す NG ワード: 他店、前の言葉');
    expect(text).toContain('最初のお題: 今年のひとこと（2026-12-10 〜 2026-12-31）');
  });

  it('やること: LIFF ID と公開は、まだのときだけ', () => {
    const fresh = wallImportTodos({ wall: sample(), pending: ['wall_rules'] }, { enabled: false, liff_id: '' }).join('\n');
    expect(fresh).toContain('LIFF ID');
    expect(fresh).toContain('「公開」にする');
    expect(fresh).toContain(`あとで確認: ${WALL_PENDING_ITEMS.wall_rules}`);
    const ready = wallImportTodos({ wall: defaultWallHearing(), pending: [] }, base()).join('\n');
    expect(ready).not.toContain('LIFF ID');
    expect(ready).not.toContain('「公開」');
  });

  it('進み具合', () => {
    expect(wallSectionStatuses({ store_name: '店', meeting_date: null, wall: defaultWallHearing(), pending: [] })).toEqual({ meeting: 'todo', board: 'optional', rules: 'done', extras: 'done', memo: 'optional' });
    expect(wallSectionStatuses({ store_name: '店', meeting_date: '2026-12-04', wall: { ...sample(), topic_ends_on: '' }, pending: ['wall_rules'] })).toMatchObject({ meeting: 'done', board: 'done', rules: 'later', extras: 'todo', memo: 'done' });
  });

  it('すべての欄に「聞くこと」「注意点」がある', () => {
    for (const g of WALL_SECTION_GUIDES) {
      expect(g.ask.length, g.id).toBeGreaterThan(0);
      expect(g.notes.length, g.id).toBeGreaterThan(0);
    }
  });
});

describe('シート全体（kind = wall）', () => {
  it('寄せ書きの内容を持ち、題名は見出し（無ければ「寄せ書き」）。ほかの種類の「あとで確認」のキーは受けない', () => {
    const input = normalizeHearingInput({ kind: 'wall', status: 'ready', store_name: '店', meeting_date: '2026-12-04', wall: sample(), pending: ['wall_board', 'lottery_form'] });
    expect(input).toMatchObject({ kind: 'wall', title: 'お客様の声', lottery: null, survey: null, pending: ['wall_board'] });
    expect(validateHearingInput(input)).toEqual([]);
    expect(normalizeHearingInput({ kind: 'wall', store_name: '店', wall: {} }).title).toBe('寄せ書き');
    expect(HEARING_KINDS.map((k) => k.id)).toContain('wall');
    expect(hearingPendingLabel('wall_rules')).toBe('投稿のルール');
  });
});
