// @vitest-environment jsdom
/**
 * 店舗管理者ページの「アンケート管理」タブ（SurveysTab）を実際に描いて、操作を確かめる
 *
 * jsdom は幅を測れない（0 になる）ので、ふつうは「狭い画面」の動き（押すと重ねて開く）になる。
 * 広い画面の動き（一覧の右に中身を並べる）は、幅を差し替えて確かめる
 */
import { createElement } from 'react';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/components/customers/MobileSheet', () => ({
  default: (p: { open: boolean; title: string; children: unknown }) =>
    p.open ? createElement('div', { 'data-slot': 'fake-sheet', 'data-title': p.title }, p.children as never) : null,
}));
vi.mock('@/lib/reservation-calendar', async (orig) => ({ ...(await orig<typeof import('@/lib/reservation-calendar')>()), jstToday: () => '2026-12-03' }));

import SurveysTab, { type SurveysTabProps } from '@/components/surveys/SurveysTab';
import { SURVEY_RESPONSE_PAGE_SIZE } from '@/lib/survey-response-list';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: Root;

const FORM_A = { id: 'A', status: 'active', updated_at: '2026-11-01T00:00:00Z', config: { basic_info: { title: '来店後アンケート' } }, static_deploy: { deploy_url: 'https://example.com/a' } };
const FORM_B = { id: 'B', status: 'inactive', draft_status: 'draft', updated_at: '2026-11-01T00:00:00Z', config: { basic_info: { title: 'カウンセリング' } } };

const LINE_ID = 'Uaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
const LIST = [
  { id: 'r1', survey_form_id: 'A', submitted_at: '2026-12-03T05:20:00Z', line_user_id: LINE_ID, line_display_name: 'はな', customer_id: 'c1', customer_name: '山田 花子', responses: { 満足度: 'とても満足', ご意見: '丁寧でよかったです' } },
  { id: 'r2', survey_form_id: 'A', submitted_at: '2026-12-03T02:05:00Z', line_user_id: 'Ubbb', line_display_name: 'みさき', customer_id: null, responses: { 満足度: '満足' } },
  { id: 'r3', survey_form_id: 'B', submitted_at: '2026-12-02T09:40:00Z', line_user_id: null, responses: '{"お悩み":"くせ毛"}' },
  { id: 'r4', survey_form_id: 'gone', submitted_at: '2026-11-20T03:00:00Z', responses: { Q: '前のアンケート' } },
];

function props(over: Partial<SurveysTabProps> = {}): SurveysTabProps {
  return {
    storeId: 's1',
    view: 'list',
    onViewChange: vi.fn(),
    canSeeForms: true,
    canSeeAnalytics: true,
    forms: [FORM_A, FORM_B],
    responses: LIST,
    search: '',
    onSearchChange: vi.fn(),
    appliedSearch: '',
    onEditForm: vi.fn(),
    onCopyFormUrl: vi.fn(),
    onOpenCustomer: vi.fn(),
    analytics: createElement('p', { 'data-slot': 'fake-analytics' }, '分析の中身'),
    ...over,
  };
}

function render(p: SurveysTabProps) {
  act(() => {
    root.render(createElement(SurveysTab, p));
  });
}
function click(el: Element | null | undefined) {
  if (!el) throw new Error('押す要素が見つかりません');
  act(() => {
    el.dispatchEvent(new MouseEvent('click', { bubbles: true }));
  });
}
/** 部品の横幅を差し替える（jsdom は測れないため） */
function withWidth(width: number, fn: () => void) {
  const original = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'clientWidth');
  Object.defineProperty(HTMLElement.prototype, 'clientWidth', { configurable: true, get: () => width });
  try {
    fn();
  } finally {
    // 元の定義は Element 側にあるので、ここで足したものは消す（残すと、あとのテストも広い画面になる）
    if (original) Object.defineProperty(HTMLElement.prototype, 'clientWidth', original);
    else delete (HTMLElement.prototype as unknown as Record<string, unknown>).clientWidth;
  }
}
const slot = (name: string) => container.querySelector(`[data-slot="${name}"]`);
const rows = () => Array.from(container.querySelectorAll('[data-slot="survey-response-row"]'));
const tabs = () => Array.from(container.querySelectorAll('[role="tab"]')).map((b) => b.textContent?.trim());
const byText = (text: string, scope: ParentNode = container) => Array.from(scope.querySelectorAll('button')).find((b) => b.textContent?.trim() === text);

beforeEach(() => {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

const sticky = (name: string) => container.querySelector(`[data-slot="${name}"]`)?.classList.contains('admin-sticky');

describe('アンケート管理タブ: 切り替えと検索を上に貼り付ける', () => {
  it('狭い画面では貼り付ける', () => {
    render(props());
    expect(sticky('surveys-view-tabs')).toBe(true);
    expect(sticky('surveys-tools')).toBe(true);
    expect(slot('surveys-tools')?.querySelector('input')).not.toBeNull();
    expect(slot('surveys-tools')?.querySelector('[data-slot="survey-response-row"]')).toBeNull();
  });

  it('広い画面（右に中身の欄を出す幅）では貼り付けない', () => {
    withWidth(1200, () => {
      render(props());
      expect(sticky('surveys-view-tabs')).toBe(false);
      expect(sticky('surveys-tools')).toBe(false);
    });
  });

  it('切り替えを出していない店舗では、検索をいちばん上に貼り付ける', () => {
    render(props());
    expect((slot('surveys-tools') as HTMLElement).style.getPropertyValue('--admin-tools-top')).toBe('');
    render(props({ canSeeForms: false, canSeeAnalytics: false }));
    expect(slot('surveys-view-tabs')).toBeNull();
    expect((slot('surveys-tools') as HTMLElement).style.getPropertyValue('--admin-tools-top')).toBe('0px');
  });
});

describe('アンケート管理タブ: 上の切り替え', () => {
  it('回答一覧 / フォーム / 分析。出していないものは出さない', () => {
    render(props());
    expect(tabs()).toEqual(['回答一覧', 'フォーム', '分析']);
    render(props({ canSeeForms: false }));
    expect(tabs()).toEqual(['回答一覧', '分析']);
    render(props({ canSeeForms: false, canSeeAnalytics: false }));
    expect(tabs()).toEqual([]);
    expect(slot('surveys-list')).not.toBeNull();
  });

  it('押すと onViewChange。選んでいる内容だけを描く', () => {
    const onViewChange = vi.fn();
    render(props({ onViewChange }));
    click(Array.from(container.querySelectorAll('[role="tab"]')).find((b) => b.textContent?.trim() === '分析'));
    expect(onViewChange).toHaveBeenCalledWith('analytics');
    render(props({ view: 'analytics' }));
    expect(slot('fake-analytics')).not.toBeNull();
    expect(slot('surveys-list')).toBeNull();
    expect(slot('surveys-forms')).toBeNull();
  });
});

describe('アンケート管理タブ: 回答一覧', () => {
  it('1 件 1 行で、日付ごとに新しい順。回答した人・アンケート名・回答の出だしを出す', () => {
    render(props());
    const days = Array.from(container.querySelectorAll('[data-slot="surveys-day"] h2')).map((h) => h.textContent ?? '');
    expect(days[0]).toContain('今日');
    expect(days[0]).toContain('2 件');
    expect(days[1]).toContain('昨日');
    expect(days[2]).toContain('11月20日');
    const list = rows();
    expect(list).toHaveLength(4);
    expect(list[0].textContent).toContain('14:20');
    expect(list[0].textContent).toContain('山田 花子');
    expect(list[0].textContent).toContain('来店後アンケート');
    expect(list[0].textContent).toContain('満足度: とても満足 / ご意見: 丁寧でよかったです');
    expect(list[1].textContent).toContain('みさき');
    expect(list[2].textContent).toContain('名前なし');
    expect(list[2].textContent).toContain('お悩み: くせ毛');
    expect(list[3].textContent).toContain('削除されたアンケート');
    expect(slot('surveys-total')?.textContent).toContain('4 件');
  });

  it('LINE のユーザー ID は画面のどこにも出さない', () => {
    render(props());
    click(rows()[0]);
    expect(container.innerHTML).not.toContain(LINE_ID);
  });

  it('狭い画面: 行を押すと重ねて開き、質問と回答・「顧客を開く」を出す', () => {
    const onOpenCustomer = vi.fn();
    render(props({ onOpenCustomer }));
    expect(slot('surveys-pane')).toBeNull();
    expect(slot('fake-sheet')).toBeNull();
    click(rows()[0]);
    const sheet = slot('fake-sheet');
    expect(sheet?.getAttribute('data-title')).toBe('回答の内容');
    const answers = sheet?.querySelector('[data-slot="survey-response-answers"]')?.textContent ?? '';
    expect(answers).toContain('満足度');
    expect(answers).toContain('丁寧でよかったです');
    expect(sheet?.textContent).toContain('今日');
    click(byText('顧客を開く', sheet!));
    expect(onOpenCustomer).toHaveBeenCalledWith('c1');
    // 顧客詳細と重ねない
    expect(slot('fake-sheet')).toBeNull();
  });

  it('顧客にひも付かない回答・顧客管理を出していない店舗では「顧客を開く」を出さない', () => {
    render(props());
    click(rows()[1]);
    expect(byText('顧客を開く')).toBeUndefined();
    render(props({ onOpenCustomer: undefined }));
    click(rows()[0]);
    expect(byText('顧客を開く')).toBeUndefined();
  });

  it('広い画面: 一覧の右の欄に中身を出す（重ねて開かない）。選んだ行に印', () => {
    withWidth(1200, () => {
      render(props());
      const pane = slot('surveys-pane');
      expect(pane?.textContent).toContain('回答を選ぶと、ここに内容が出ます');
      click(rows()[1]);
      expect(slot('fake-sheet')).toBeNull();
      expect(slot('surveys-pane')?.textContent).toContain('みさき');
      expect(slot('surveys-pane')?.textContent).toContain('満足');
      expect(rows()[1].getAttribute('aria-current')).toBe('true');
      expect(rows()[0].getAttribute('aria-current')).toBeNull();
    });
  });

  it('選んでいた回答が一覧から無くなったら、右の欄は選ぶ前に戻る', () => {
    withWidth(1200, () => {
      render(props());
      click(rows()[0]);
      expect(slot('surveys-pane')?.textContent).toContain('山田 花子');
      render(props({ responses: LIST.slice(1) }));
      expect(slot('surveys-pane')?.textContent).toContain('回答を選ぶと、ここに内容が出ます');
    });
  });

  it('回答が無いとき・検索に合わないときの案内', () => {
    render(props({ responses: [] }));
    expect(slot('surveys-empty')?.textContent).toContain('まだ回答がありません');
    render(props({ responses: [], appliedSearch: 'パーマ' }));
    expect(slot('surveys-empty')?.textContent).toContain('「パーマ」に一致する回答が見つかりませんでした');
  });

  it(`一度に出すのは ${SURVEY_RESPONSE_PAGE_SIZE} 件。「さらに表示」で足す`, () => {
    const many = Array.from({ length: SURVEY_RESPONSE_PAGE_SIZE + 5 }, (_, i) => ({ id: `m${i}`, survey_form_id: 'A', submitted_at: `2026-11-${String((i % 28) + 1).padStart(2, '0')}T03:00:00Z`, responses: { Q: String(i) } }));
    render(props({ responses: many }));
    expect(rows()).toHaveLength(SURVEY_RESPONSE_PAGE_SIZE);
    click(Array.from(container.querySelectorAll('button')).find((b) => b.textContent?.includes('さらに表示')));
    expect(rows()).toHaveLength(SURVEY_RESPONSE_PAGE_SIZE + 5);
  });
});

describe('アンケート管理タブ: フォーム', () => {
  it('カードに 状態・公開中URL・編集・プレビュー・回答の件数。ID と作成日は出さない', () => {
    const onEditForm = vi.fn();
    const onCopyFormUrl = vi.fn();
    render(props({ view: 'forms', onEditForm, onCopyFormUrl }));
    const cards = Array.from(container.querySelectorAll('[data-slot="survey-form-card"]'));
    expect(cards).toHaveLength(2);
    expect(cards[0].textContent).toContain('来店後アンケート');
    expect(cards[0].textContent).toContain('公開中');
    expect(cards[0].textContent).toContain('回答 2 件');
    expect(cards[0].textContent).not.toContain('アンケートID');
    expect(cards[1].textContent).toContain('非公開');
    expect(cards[1].textContent).toContain('下書きあり');
    expect(cards[1].textContent).toContain('準備中');
    click(byText('編集', cards[0]));
    expect(onEditForm).toHaveBeenCalledWith(FORM_A);
    click(byText('コピー', cards[0]));
    expect(onCopyFormUrl).toHaveBeenCalledWith(FORM_A);
  });

  it('「回答 N 件」を押すと、そのアンケートに絞り込んだ回答一覧へ', () => {
    const onViewChange = vi.fn();
    const p = props({ view: 'forms', onViewChange });
    render(p);
    click(container.querySelectorAll('[data-slot="survey-form-responses"]')[1]);
    expect(onViewChange).toHaveBeenCalledWith('list');
    render({ ...p, view: 'list' });
    expect(rows()).toHaveLength(1);
    expect(rows()[0].textContent).toContain('カウンセリング');
  });

  it('フォームが無いときの案内', () => {
    render(props({ view: 'forms', forms: [] }));
    expect(slot('surveys-forms')?.textContent).toContain('まだアンケートが作成されていません');
  });
});
