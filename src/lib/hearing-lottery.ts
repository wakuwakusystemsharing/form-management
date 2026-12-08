/**
 * ヒアリングシート: 抽選フォーム（純粋ロジック）
 *
 * - 入力の形（LotteryHearingData）は「最低限」= 抽選名・その場で結果 / 後日抽選・賞品（名前・確率・数）・参加できる回数・演出 + 各欄の「詳細」
 * - 取り込むときに buildLotteryConfigFromHearing で抽選の設定（LotteryConfig）に直す（LIFF ID・色・文面は元のまま）
 * - 入力の画面は店舗の担当者にも見える（社内向けの言い方・ほかの店舗の話は書かない）
 */
import type { LotteryConfig, LotteryPrize } from '@/types/lottery';
import type { SurveyQuestion } from '@/types/survey';
import type { LotteryHearingData, LotteryHearingPrize, LotteryHearingQuestion, SurveyHearingType } from '@/types/hearing';
import { isSurveyChoiceType, SURVEY_HEARING_TYPES } from '@/lib/hearing-survey';

export const LOTTERY_HEARING_LIMITS = { prizes: 20, questions: 20, name: 60, title: 200, text: 1000, memo: 3000 } as const;

export const LOTTERY_TYPES: Array<{ id: LotteryHearingData['lottery_type']; label: string; hint: string }> = [
  { id: 'instant', label: 'その場で結果が出る', hint: '参加するとすぐに、当たり・はずれが分かります' },
  { id: 'deferred', label: '応募を集めて、あとで抽選する', hint: '締切まで応募を集め、当選した方にだけ LINE でお知らせします' },
];

export const LOTTERY_LIMITS: Array<{ id: LotteryHearingData['limit']; label: string }> = [
  { id: 'once', label: '1 人 1 回だけ' },
  { id: 'daily', label: '1 日 1 回' },
  { id: 'period_n', label: '期間中に決めた回数まで' },
];

export const LOTTERY_ANIMATIONS: Array<{ id: LotteryHearingData['animation']; label: string }> = [
  { id: 'scratch', label: 'スクラッチ（こすって開く）' },
  { id: 'gacha', label: 'ガチャ（ハンドルを回す）' },
  { id: 'omikuji', label: 'おみくじ（筒を振る）' },
  { id: 'roulette', label: 'ルーレット（円盤を回す）' },
  { id: 'simple', label: 'シンプル（すぐ結果）' },
];

/** 「あとで確認」を付けられる欄 */
export const LOTTERY_PENDING_ITEMS: Record<string, string> = {
  lottery_form: '抽選の名前・方式',
  lottery_prizes: '賞品',
  lottery_rules: '参加のルール',
  lottery_look: '見せ方・引き換え',
};

const str = (v: unknown, max: number): string => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const text = (v: unknown, max: number): string => (typeof v === 'string' ? v.replace(/\r\n/g, '\n').slice(0, max) : '');
const obj = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
const pick = <T extends string>(v: unknown, list: Array<{ id: T }>, fallback: T): T => (list.some((x) => x.id === v) ? (v as T) : fallback);
const date = (v: unknown): string => (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : '');
/** 0 以上の整数（それ以外は null） */
const count = (v: unknown, max: number): number | null => {
  if (v === null || v === undefined || v === '') return null;
  const n = Number(v);
  return Number.isInteger(n) && n >= 0 ? Math.min(n, max) : null;
};

export function emptyLotteryPrize(): LotteryHearingPrize {
  return { name: '', description: '', probability: 0, stock: null, expires_in_days: 30 };
}

export function emptyLotteryQuestion(): LotteryHearingQuestion {
  return { title: '', type: 'text', required: true, options_text: '' };
}

export function defaultLotteryHearing(): LotteryHearingData {
  return {
    form_name: '', lottery_type: 'instant', prizes: [emptyLotteryPrize()],
    consolation_enabled: false, consolation_name: '', consolation_description: '', no_lose: false,
    limit: 'once', period_max: 3, period_start: '', period_end: '', draw_date: '', require_friend: false, pre_questions: [],
    animation: 'scratch', show_probability: false, show_stock: false, auto_send: false, redeem_method: 'code', allow_self_redeem: true,
    notice: '', memo: '',
  };
}

function normalizePrize(raw: unknown): LotteryHearingPrize {
  const r = obj(raw);
  const p = Number(r.probability);
  return {
    name: str(r.name, LOTTERY_HEARING_LIMITS.name),
    description: str(r.description, LOTTERY_HEARING_LIMITS.title),
    // 小数第 2 位まで（0.5% のような確率も入れられる）
    probability: Number.isFinite(p) && p >= 0 ? Math.min(100, Math.round(p * 100) / 100) : 0,
    stock: count(r.stock, 1000000),
    expires_in_days: count(r.expires_in_days, 3650),
  };
}

function normalizeQuestion(raw: unknown): LotteryHearingQuestion {
  const r = obj(raw);
  const type = SURVEY_HEARING_TYPES.some((t) => t.id === r.type) ? (r.type as SurveyHearingType) : 'text';
  return {
    title: str(r.title, LOTTERY_HEARING_LIMITS.title),
    type,
    required: r.required !== false,
    options_text: isSurveyChoiceType(type) ? text(r.options_text, LOTTERY_HEARING_LIMITS.text) : '',
  };
}

export function normalizeLotteryHearing(raw: unknown): LotteryHearingData {
  const r = obj(raw);
  const d = defaultLotteryHearing();
  const lotteryType = pick(r.lottery_type, LOTTERY_TYPES, 'instant');
  const prizes = (Array.isArray(r.prizes) ? r.prizes : []).slice(0, LOTTERY_HEARING_LIMITS.prizes).map(normalizePrize);
  const max = Number(r.period_max);
  return {
    form_name: str(r.form_name, LOTTERY_HEARING_LIMITS.name),
    lottery_type: lotteryType,
    prizes: prizes.length > 0 ? prizes : d.prizes,
    consolation_enabled: r.consolation_enabled === true,
    consolation_name: str(r.consolation_name, LOTTERY_HEARING_LIMITS.name),
    consolation_description: str(r.consolation_description, LOTTERY_HEARING_LIMITS.title),
    no_lose: r.no_lose === true,
    // 後日抽選は 1 人 1 回だけ
    limit: lotteryType === 'deferred' ? 'once' : pick(r.limit, LOTTERY_LIMITS, 'once'),
    period_max: Number.isInteger(max) && max >= 1 ? Math.min(max, 100) : d.period_max,
    period_start: date(r.period_start),
    period_end: date(r.period_end),
    draw_date: date(r.draw_date),
    require_friend: r.require_friend === true,
    pre_questions: (Array.isArray(r.pre_questions) ? r.pre_questions : []).slice(0, LOTTERY_HEARING_LIMITS.questions).map(normalizeQuestion),
    animation: pick(r.animation, LOTTERY_ANIMATIONS, 'scratch'),
    show_probability: r.show_probability === true,
    show_stock: r.show_stock === true,
    auto_send: r.auto_send === true,
    redeem_method: r.redeem_method === 'qr' ? 'qr' : 'code',
    allow_self_redeem: r.allow_self_redeem !== false,
    notice: text(r.notice, LOTTERY_HEARING_LIMITS.text),
    memo: text(r.memo, LOTTERY_HEARING_LIMITS.memo),
  };
}

/** 名前の入っている賞品だけ */
export const filledLotteryPrizes = (data: LotteryHearingData): LotteryHearingPrize[] => data.prizes.filter((p) => p.name);
export const filledLotteryQuestions = (data: LotteryHearingData): LotteryHearingQuestion[] => data.pre_questions.filter((q) => q.title);
/** 選択肢の文字 → 選択肢（「、」「,」改行で区切る。同じものは 1 つ） */
export const splitLotteryOptions = (value: string): string[] => [...new Set(value.split(/[、,，\n]/).map((s) => s.trim()).filter(Boolean))].slice(0, 30);

/** 当たる確率の合計と、はずれの確率（その場で結果を出す抽選だけ） */
export function lotteryOdds(data: LotteryHearingData): { total: number; lose: number; over: boolean } {
  const total = Math.round(filledLotteryPrizes(data).reduce((sum, p) => sum + p.probability, 0) * 100) / 100;
  return { total, lose: Math.max(0, Math.round((100 - total) * 100) / 100), over: total > 100 };
}

/**
 * 構築する人へ渡すのに足りない所（無ければ空）。「あとで確認」を付けた欄は、足りなくても通す。
 * ただし「確率の合計が 100% を超えている」「受付の終わりが始まりより前」は、あとで確認でも通さない（その内容では作れないため）
 */
export function validateLotteryHearing(data: LotteryHearingData, pending: string[] = []): string[] {
  const errors: string[] = [];
  const later = (key: string) => pending.includes(key);
  const deferred = data.lottery_type === 'deferred';
  if (!data.form_name && !later('lottery_form')) errors.push('抽選の名前を入れてください');
  const prizes = filledLotteryPrizes(data);
  if (!later('lottery_prizes')) {
    if (prizes.length === 0) errors.push('賞品を 1 つ以上入れてください');
    if (deferred && prizes.some((p) => !p.stock)) errors.push('後日抽選では、賞品ごとに当選する人数を 1 以上で入れてください');
    if (!deferred && prizes.length > 0 && prizes.every((p) => p.probability === 0) && !data.no_lose) errors.push('当たる確率を入れてください（いまは、どの賞品も 0% です）');
    if (data.consolation_enabled && !data.consolation_name) errors.push('残念賞の名前を入れてください');
  }
  if (!deferred && lotteryOdds(data).over) errors.push(`当たる確率の合計が 100% を超えています（いま ${lotteryOdds(data).total}%）`);
  if (!later('lottery_rules')) {
    if (deferred && !data.period_end) errors.push('後日抽選では、応募の締切の日を入れてください');
    for (const q of filledLotteryQuestions(data)) {
      if (isSurveyChoiceType(q.type) && splitLotteryOptions(q.options_text).length === 0) errors.push(`質問「${q.title}」の選択肢を入れてください`);
    }
  }
  if (data.period_start && data.period_end && data.period_start > data.period_end) errors.push('受付の終わりの日が、始まりの日より前になっています');
  return errors;
}

const RANK_COLORS = ['#d4af37', '#a8a9ad', '#cd7f32'];

/**
 * ヒアリングの内容を、作ったばかりの抽選の設定（base）に入れる。base は変えない。
 * LIFF ID・色・当選 / はずれの文面などは base のまま（取り込んだあとに運営が設定する）。
 * 「あとで確認」で賞品・締切が空のときは、base の値を残す（そのままでは保存できない設定にしないため）
 */
export function buildLotteryConfigFromHearing(data: LotteryHearingData, base: LotteryConfig, idFor: (prefix: string) => string): LotteryConfig {
  const deferred = base.lottery_type === 'deferred';
  const filled = filledLotteryPrizes(data);
  const prizes: LotteryPrize[] = filled.map((p, i) => ({
    id: idFor('prize'),
    name: p.name,
    ...(p.description ? { description: p.description } : {}),
    ...(RANK_COLORS[i] ? { rank_color: RANK_COLORS[i] } : {}),
    probability: deferred ? 0 : p.probability,
    stock: deferred ? p.stock || 1 : p.stock,
    ...(p.expires_in_days !== null ? { expires_in_days: p.expires_in_days } : {}),
  }));
  const questions: SurveyQuestion[] = filledLotteryQuestions(data).map((q) => {
    const options = isSurveyChoiceType(q.type) ? splitLotteryOptions(q.options_text).map((label) => ({ label, value: label })) : [];
    return { id: idFor('q'), type: q.type, title: q.title, required: q.required, ...(options.length > 0 ? { options } : {}) } as SurveyQuestion;
  });
  const period: { start_at?: string; end_at?: string } = { ...(base.basic_info.period || {}) };
  if (data.period_start) period.start_at = `${data.period_start}T00:00:00+09:00`;
  if (data.period_end) period.end_at = `${data.period_end}T23:59:59+09:00`;
  const limit = deferred ? 'once' : data.limit;
  const { consolation_prize: _dropped, ...rest } = base;
  void _dropped;
  return {
    ...rest,
    redeem_method: data.redeem_method,
    basic_info: {
      ...base.basic_info,
      title: data.form_name || base.basic_info.title,
      ...(data.notice ? { notice: data.notice } : {}),
      ...(period.start_at || period.end_at ? { period } : {}),
    },
    ...(deferred ? { deferred: { entry_complete_text: base.deferred?.entry_complete_text || '', ...(data.draw_date ? { draw_scheduled_at: `${data.draw_date}T12:00:00+09:00` } : {}) } } : {}),
    prizes: prizes.length > 0 ? prizes : base.prizes,
    ...(data.consolation_enabled && data.consolation_name && !deferred
      ? { consolation_prize: { id: idFor('prize'), name: data.consolation_name, ...(data.consolation_description ? { description: data.consolation_description } : {}), probability: 0, stock: null } }
      : {}),
    entry_rules: {
      ...base.entry_rules,
      limit,
      ...(limit === 'period_n' ? { period_max: data.period_max } : {}),
      require_friend: data.require_friend,
      pre_questions: questions,
    },
    presentation: { ...base.presentation, animation: data.animation, show_probability: data.show_probability, show_stock: data.show_stock, allow_self_redeem: data.allow_self_redeem },
    messages: { ...base.messages, ...(data.auto_send ? { auto_send: true } : {}) },
    advanced: { no_lose: !deferred && data.no_lose, redistribute_on_sold_out: base.advanced?.redistribute_on_sold_out ?? false },
  };
}

/** 取り込んだあとに、構築する人が手でやること */
export function lotteryImportTodos(sheet: { lottery: LotteryHearingData; pending: string[] }): string[] {
  const d = sheet.lottery;
  const todos = ['LIFF ID を入れてから「更新」する', '賞品の画像・当選したときの文面を確かめる'];
  if (d.lottery_type === 'deferred') todos.push('後日抽選は、店舗の LINE チャネルアクセストークンが必要（無いと作れません）');
  if (d.redeem_method === 'qr') todos.push('QR コードでの引き換えの手順（読み取りの画面）を店舗に伝える');
  if (d.memo) todos.push('「そのほかの要望」を読んで、必要な設定を足す');
  for (const key of sheet.pending) todos.push(`あとで確認: ${LOTTERY_PENDING_ITEMS[key] || key}`);
  return todos;
}

const label = <T extends string>(list: Array<{ id: T; label: string }>, id: T) => list.find((x) => x.id === id)?.label || '';

/** 確認の画面に出す内容（見出し → 行） */
export function summarizeLotteryHearing(data: LotteryHearingData): Array<{ label: string; lines: string[] }> {
  const deferred = data.lottery_type === 'deferred';
  const odds = lotteryOdds(data);
  const out: Array<{ label: string; lines: string[] }> = [{ label: '抽選', lines: [data.form_name || '（名前なし）', label(LOTTERY_TYPES, data.lottery_type)] }];
  const prizeLines = filledLotteryPrizes(data).map((p) => {
    const parts = [deferred ? `当選 ${p.stock ?? '?'} 人` : `${p.probability}%`];
    if (!deferred) parts.push(p.stock === null ? '数は決めない' : `${p.stock} 個`);
    parts.push(p.expires_in_days === null ? '期限なし' : `当選から ${p.expires_in_days} 日`);
    return `・${p.name}${p.description ? `（${p.description}）` : ''}: ${parts.join(' / ')}`;
  });
  if (!deferred) {
    if (data.consolation_enabled) prizeLines.push(`・残念賞: ${data.consolation_name}${data.consolation_description ? `（${data.consolation_description}）` : ''}`);
    prizeLines.push(data.no_lose ? 'はずれは作らない（必ず何かが当たる）' : `当たる確率の合計 ${odds.total}% / はずれ ${odds.lose}%`);
  }
  out.push({ label: '賞品', lines: prizeLines.length > 0 ? prizeLines : ['（まだありません）'] });
  const rules = [deferred ? '1 人 1 回だけ' : data.limit === 'period_n' ? `期間中に ${data.period_max} 回まで` : label(LOTTERY_LIMITS, data.limit)];
  if (data.period_start || data.period_end) rules.push(`受付の期間: ${data.period_start || '（決めない）'} 〜 ${data.period_end || '（決めない）'}`);
  if (deferred && data.draw_date) rules.push(`抽選する予定の日: ${data.draw_date}`);
  if (data.require_friend) rules.push('友だち追加している方だけ参加できる');
  for (const q of filledLotteryQuestions(data)) {
    const options = splitLotteryOptions(q.options_text);
    rules.push(`参加の前に聞く: ${q.title}（${label(SURVEY_HEARING_TYPES, q.type)}${q.required ? '・必須' : '・任意'}${options.length > 0 ? `: ${options.join(' / ')}` : ''}）`);
  }
  out.push({ label: '参加のルール', lines: rules });
  const look = [];
  if (!deferred) look.push(`演出: ${label(LOTTERY_ANIMATIONS, data.animation)}`);
  if (data.show_probability && !deferred) look.push('当たる確率をお客様に見せる');
  if (data.show_stock) look.push('残りの数をお客様に見せる');
  if (data.auto_send) look.push('結果を自動でトークに送る');
  look.push(data.redeem_method === 'qr' ? '引き換え: QR コードを店舗が読み取る' : '引き換え: 画面のコードを見せる');
  if (!data.allow_self_redeem) look.push('お客様は自分で「使用済み」にできない');
  out.push({ label: '見せ方・引き換え', lines: look });
  if (data.notice) out.push({ label: '注意書き', lines: [data.notice] });
  if (data.memo) out.push({ label: 'そのほかの要望', lines: [data.memo] });
  return out;
}

// ---------------------------------------------------------------------------
// 入力の画面の横に出す「進み具合」と「聞くこと・注意点」
// ---------------------------------------------------------------------------

export type LotterySectionId = 'meeting' | 'form' | 'prizes' | 'rules' | 'look' | 'memo';

export interface LotterySectionGuide {
  id: LotterySectionId;
  heading: string;
  pendingKey: string | null;
  ask: string[];
  notes: string[];
}

export const LOTTERY_SECTION_GUIDES: LotterySectionGuide[] = [
  {
    id: 'meeting', heading: 'ミーティング', pendingKey: null,
    ask: ['店舗名（正式な表記）', '今日の日付と、担当者の名前'],
    notes: ['店舗名は、お客様に見える表記と同じにします'],
  },
  {
    id: 'form', heading: '① 抽選', pendingKey: 'lottery_form',
    ask: ['何のための抽選ですか？（友だちを増やす / 来店のお礼 / 周年のイベント など）', '抽選の名前（例: 3 周年ありがとう抽選会）', '参加したその場で結果を出しますか？ それとも、応募を集めてあとで抽選しますか？'],
    notes: [
      '「その場で結果」は、当たる確率を決めて、参加するとすぐ結果が出ます。店頭で引き換える特典に向いています',
      '「あとで抽選」は、当選する人数を決めて、締切のあとに抽選します。数の少ない大きな賞品に向いています',
      '抽選の方式は、参加が始まったあとは変えられません',
    ],
  },
  {
    id: 'prizes', heading: '② 賞品', pendingKey: 'lottery_prizes',
    ask: ['賞品を、良い順に教えてください（名前と内容）', 'それぞれ、どのくらいの確率で当てますか？ 何個用意しますか？', '当選した特典は、いつまで使えますか？', 'はずれた方にも、何か渡しますか？（残念賞）'],
    notes: [
      '当たる確率の合計は 100% までです。残りが「はずれ」になります（下に合計が出ます）',
      '用意する数を決めると、その数が出たあとは当たらなくなります。数を決めない賞品は、空のままにします',
      '「はずれを作らない」にすると、賞品の数の合計が、抽選できる回数の上限になります',
      '割引などの特典は、原価と当たる数から、かかる費用を先に見ておきます',
    ],
  },
  {
    id: 'rules', heading: '③ 参加のルール', pendingKey: 'lottery_rules',
    ask: ['1 人が何回まで参加できますか？（1 回だけ / 1 日 1 回 / 期間中に何回まで）', 'いつからいつまで受け付けますか？', '友だち追加している方だけにしますか？', '参加の前に、聞いておきたいことはありますか？（お名前・来店のきっかけ など）'],
    notes: [
      '「あとで抽選」は、1 人 1 回だけです。応募の締切の日が必ず要ります',
      '参加の前の質問が多いと、参加をやめる方が増えます。1〜2 問がおすすめです',
      '「1 日 1 回」は、毎日開いてもらうきっかけになります',
    ],
  },
  {
    id: 'look', heading: '④ 見せ方・引き換え', pendingKey: 'lottery_look',
    ask: ['結果の出し方は、どれにしますか？（スクラッチ / ガチャ / おみくじ / シンプル）', '当選した特典は、店頭でどうやって引き換えますか？', '当たる確率や残りの数を、お客様に見せますか？'],
    notes: [
      '引き換えは、当選の画面をスタッフに見せてもらう形です。コードを見せるか、QR コードを店舗が読み取るかを選べます',
      'お客様が自分で「使用済み」にできる形にすると、スタッフの操作が要りません。スタッフだけが引き換えたいときは外します',
      '「結果を自動でトークに送る」にすると、お客様が送信ボタンを押さなくても、結果がトークに残ります',
    ],
  },
  {
    id: 'memo', heading: 'そのほかの要望', pendingKey: null,
    ask: ['ここまでの項目に無いご要望はありますか？', 'いつから始めたいですか？ どこで知らせますか？（店頭のポップ / 配信 / リッチメニュー）'],
    notes: ['賞品の画像・当選したときの文面・色は、作ったあとに設定します。ご希望があれば、ここに書いておきます'],
  },
];

export type LotterySectionStatus = 'done' | 'todo' | 'later' | 'optional';

/** 欄ごとの進み具合 */
export function lotterySectionStatuses(v: { store_name: string; meeting_date: string | null; lottery: LotteryHearingData; pending: string[] }): Record<LotterySectionId, LotterySectionStatus> {
  const d = v.lottery;
  const deferred = d.lottery_type === 'deferred';
  const prizes = filledLotteryPrizes(d);
  const done: Record<LotterySectionId, boolean | null> = {
    meeting: !!v.store_name.trim() && !!v.meeting_date,
    form: !!d.form_name.trim(),
    prizes: prizes.length > 0 && !lotteryOdds(d).over && (deferred ? prizes.every((p) => !!p.stock) : d.no_lose || prizes.some((p) => p.probability > 0)),
    rules: deferred ? !!d.period_end : true,
    look: true,
    memo: d.memo.trim() ? true : null,
  };
  const out = {} as Record<LotterySectionId, LotterySectionStatus>;
  for (const g of LOTTERY_SECTION_GUIDES) {
    if (g.pendingKey && v.pending.includes(g.pendingKey)) out[g.id] = 'later';
    else out[g.id] = done[g.id] === null ? 'optional' : done[g.id] ? 'done' : 'todo';
  }
  return out;
}
