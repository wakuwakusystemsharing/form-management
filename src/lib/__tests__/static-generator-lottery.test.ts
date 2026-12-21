import { describe, expect, it } from 'vitest';
import { normalizeLotteryForm } from '@/lib/lottery-normalizer';
import { StaticLotteryGenerator } from '@/lib/static-generator-lottery';
import { buildQrImageUrl, extractQrToken, QR_TOKEN_PATTERN } from '@/lib/lottery-qr';

function makeForm(config: Record<string, unknown> = {}) {
  return normalizeLotteryForm({
    id: 'form1',
    store_id: 'st1',
    status: 'active',
    config: {
      basic_info: { title: '夏の<くじ>', liff_id: '1234567890-abcdefgh', theme_color: '#1b2a4e', notice: 'お一人様1回' },
      prizes: [
        { id: 'a', name: 'A賞', description: '30% "OFF"', probability: 10, stock: 3, image_url: 'https://img/a.png' },
        { id: 'b', name: 'B賞', probability: 20, stock: null },
      ],
      entry_rules: {
        limit: 'daily',
        require_friend: true,
        when_sold_out: 'lose',
        pre_questions: [
          { id: 'q1', type: 'text', title: 'お名前', required: true },
          { id: 'q2', type: 'radio', title: '来店動機', required: false, allow_other: true, options: [
            { label: 'HP', value: 'HP' },
            { label: '紹介', value: '紹介', follow_up: { enabled: true, title: 'ご紹介者', type: 'text', required: true } },
          ] },
          { id: 'q3', type: 'select', title: '年代', required: false, options: [{ label: '20代', value: '20代' }] },
          { id: 'q4', type: 'checkbox', title: '興味', required: false, options: [{ label: 'A', value: 'A' }] },
          { id: 'q5', type: 'date', title: '来店日', required: false },
        ],
      },
      ...config,
    },
  });
}

const gen = new StaticLotteryGenerator();

describe('StaticLotteryGenerator', () => {
  it('本番モード: LIFF SDK を読み込み、設定を JSON で埋め込み、HTML をエスケープする', () => {
    const html = gen.generateHTML(makeForm(), 'production');
    expect(html).toContain('<script src="https://static.line-scdn.net/liff/edge/2.1/sdk.js"></script>');
    expect(html).not.toContain('preview-banner">');
    expect(html).toContain('<title>夏の&lt;くじ&gt;</title>');
    expect(html).toContain('30% &quot;OFF&quot;');
    expect(html).toContain('"form_id":"form1"');
    expect(html).toContain('"store_id":"st1"');
    expect(html).toContain('"liff_id":"1234567890-abcdefgh"');
    expect(html).toContain('var IS_PREVIEW = false;');
    // JS 側の演出クラスと本体
    expect(html).toContain('class="anim-scratch"');
    expect(html).toContain('function startScratch()');
    expect(html).toContain('function startGacha()');
    expect(html).toContain('function startDrum()');
    expect(html).toContain('/api/lotteries/draw');
    expect(html).toContain('/my-result');
  });

  it('プレビューモード: LIFF を読み込まず、バナーを出す', () => {
    const html = gen.generateHTML(makeForm(), 'preview');
    expect(html).not.toContain('static.line-scdn.net/liff');
    expect(html).toContain('preview-banner');
    expect(html).toContain('var IS_PREVIEW = true;');
  });

  it('埋め込んだ JS にバッククォートを含まない（テンプレート崩れ防止）', () => {
    const html = gen.generateHTML(makeForm(), 'production');
    const scriptStart = html.indexOf('var FORM_CONFIG');
    const script = html.slice(scriptStart);
    expect(script).not.toContain('`');
    // 改行エスケープが JS 文字列として正しく出ている
    expect(script).toContain("split('\\n')");
    expect(script).toContain("replace(/\\n/g, '<br>')");
  });

  it('事前質問: 各タイプ・その他・追加質問を描画する', () => {
    const html = gen.generateHTML(makeForm(), 'production');
    expect(html).toContain('id="q-q1"');
    expect(html).toContain('Q1. お名前<span class="required">必須</span>');
    expect(html).toContain('id="choices-q2"');
    expect(html).toContain('data-other="1"');
    expect(html).toContain('id="other-q2"');
    expect(html).toContain('id="followup-q2-1-0"');
    expect(html).toContain('id="fu-q2-1-0"');
    expect(html).toContain('<select id="q-q3"');
    expect(html).toContain('id="choices-q4"');
    expect(html).toContain('type="date" id="q-q5"');
  });

  it('事前質問が無ければ質問セクションを出さない', () => {
    const html = gen.generateHTML(makeForm({ entry_rules: { limit: 'once', require_friend: false, when_sold_out: 'lose', pre_questions: [] } }), 'production');
    expect(html).not.toContain('id="questionsSection"');
  });

  it('注意事項: 参加制限・友だち必須・引換方式に応じた文言', () => {
    const html = gen.generateHTML(makeForm(), 'production');
    expect(html).toContain('お一人様 1 日 1 回まで参加できます');
    expect(html).toContain('参加には公式 LINE の友だち追加が必要です');
    expect(html).toContain('引換コードをご提示ください');
    expect(html).toContain('お一人様1回'); // 店舗が書いた notice
    const qr = gen.generateHTML(makeForm({ redeem_method: 'qr' }), 'production');
    expect(qr).toContain('QR コードをご提示ください');
  });

  it('演出の切り替え: gacha / simple のステージを出す', () => {
    const gacha = gen.generateHTML(makeForm({ presentation: { animation: 'gacha' } }), 'production');
    expect(gacha).toContain('class="anim-gacha"');
    expect(gacha).toContain('id="gachaLever"');
    const simple = gen.generateHTML(makeForm({ presentation: { animation: 'simple' } }), 'production');
    expect(simple).toContain('id="drumText"');
    expect(simple).not.toContain('id="scratchCanvas"');
  });

  it('ガチャ: 本体とハンドルは画像（public/lottery-assets）。読み込めないときの簡易表示と、カプセル・光の部品を持つ', () => {
    const html = gen.generateHTML(makeForm({ presentation: { animation: 'gacha' } }), 'production');
    expect(html).toContain('src="/lottery-assets/gacha-machine.webp"');
    expect(html).toContain('src="/lottery-assets/gacha-handle.webp"');
    // 画像が読み込めなかったら no-image を付けて、CSS で描いた簡易版に切り替える
    expect(html).toContain("classList.add('no-image')");
    expect(html).toContain('class="gacha-fallback"');
    expect(html).toContain('id="gachaCapsule"');
    expect(html).toContain('class="gacha-rays"');
    // ハンドルを回す → カプセルが出る → 震えて開く
    expect(html).toContain("gacha.classList.add('turning')");
    expect(html).toContain("capsule.classList.add('rattle')");
    expect(html).toContain("gacha.classList.add('burst')");
  });

  it('おみくじ: 筒と棒は画像（public/lottery-assets）。読み込めないときの簡易表示と、棒の文字・商品名の欄を持つ', () => {
    const html = gen.generateHTML(makeForm({ presentation: { animation: 'omikuji' } }), 'production');
    expect(html).toContain('class="anim-omikuji"');
    expect(html).toContain('src="/lottery-assets/omikuji-box.webp"');
    expect(html).toContain('src="/lottery-assets/omikuji-stick.webp"');
    expect(html).toContain("classList.add('no-image')");
    expect(html).toContain('id="omikujiBox"');
    expect(html).toContain('id="omikujiStickText"');
    expect(html).toContain('id="omikujiPrize"');
    expect(html).not.toContain('id="scratchCanvas"');
    expect(html).not.toContain('id="gachaLever"');
    // 1 回タップで 振る → 逆さにして棒が出る → 棒の文字と商品名
    expect(html).toContain('function startOmikuji()');
    expect(html).toContain("if (anim === 'omikuji') startOmikuji();");
    expect(html).toContain("omikuji.classList.add('shaking')");
    expect(html).toContain("omikuji.classList.add('pouring')");
    expect(html).toContain("omikuji.classList.add('shown')");
    // もう一度抽選するときのために、前の状態を消してから始める
    expect(html).toContain("omikuji.classList.remove('shaking', 'pouring', 'shown', 'win')");
  });

  it('自動で結果を送る設定: 既定は OFF。ON のフォームは、出たばかりの結果を自動でトークに送り、ボタンを出さない', () => {
    const off = gen.generateHTML(makeForm(), 'production');
    expect(off).toContain('"auto_send":false');
    const on = gen.generateHTML(makeForm({ messages: { auto_send: true } }), 'production');
    expect(on).toContain('"auto_send":true');
    // どちらの HTML にも同じ仕組みが入っていて、設定で動きが決まる
    for (const html of [off, on]) {
      expect(html).toContain("var autoSend = FORM_CONFIG.auto_send === true && !opts.existing;");
      // 自動で送るときは、ボタンを描かない
      expect(html).toContain('if (!autoSend && (!opts.existing || !result.__sent)) {');
      expect(html).toContain('if (autoSend) autoSendResult(result);');
      // 送れなかったときだけ、ボタンを出す
      expect(html).toContain('function showSendFallback()');
      expect(html).toContain("actions.insertAdjacentHTML('afterbegin', sendButtonHtml())");
    }
    // 自動で送ったあとは画面を閉じない（結果を見られるように）・同じ結果は 1 回だけ
    const fn = on.slice(on.indexOf('async function autoSendResult'), on.indexOf('async function sendResult'));
    expect(fn).toContain('liff.sendMessages(resultMessages(result))');
    expect(fn).toContain('markMessageSent()');
    expect(fn).not.toContain('closeWindow');
    expect(fn).not.toContain('alert(');
    expect(fn).toContain('if (autoSentIds[key]) return;');
    // プレビューでは送らない
    expect(fn.indexOf('if (IS_PREVIEW)')).toBeLessThan(fn.indexOf('liff.sendMessages'));
  });

  it('おみくじ: 棒は筒の穴から出る（穴の位置の窓で切り取り、筒より手前に置く）。文字は拡大・ぼかし・縦書きの指定を使わない', () => {
    const html = gen.generateHTML(makeForm({ presentation: { animation: 'omikuji' } }), 'production');
    // 棒は「窓」の中にある
    expect(html).toMatch(/<div class="omikuji-stick-clip" id="omikujiStickClip">\s*<div class="omikuji-stick" id="omikujiStick">/);
    const css = (name: string) => {
      const at = html.indexOf('\n        ' + name + ' {');
      return at < 0 ? '' : html.slice(at, html.indexOf('}', at));
    };
    const clip = css('.omikuji-stick-clip');
    expect(clip).toContain('overflow: hidden');
    expect(clip).toContain('z-index: 3'); // 筒（z-index 2）より手前
    expect(clip).toContain('width: 11px'); // 穴の幅
    // 窓は、逆さにした筒と同じ上下の動きをする
    const frames = (name: string) => {
      const at = html.indexOf('@keyframes ' + name + ' {');
      if (at < 0) return '';
      const rest = html.slice(html.indexOf('{', at) + 1);
      // 1 行で書いた @keyframes は行の終わりまで、複数行のものは同じ字下げの } まで
      const end = rest.startsWith(' ') ? rest.indexOf('\n') : rest.search(/\n {8}\}/);
      return rest.slice(0, end);
    };
    const boxPour = frames('omikuji-pour');
    const clipPour = frames('omikuji-clip-pour');
    expect(clipPour).toContain('translateY(-54px)');
    expect(clipPour.replace(/\s+/g, ' ').trim()).toBe(boxPour.replace(/ rotate\([^)]*\)/g, '').replace(/\s+/g, ' ').trim());
    // 出てくるあいだの棒は穴に入る太さ（46px × 0.217 = 約 10px）。出きったら元の大きさ（拡大しない）
    expect(html).toContain('translateY(12px) scale(.217, .36); } 100% { opacity: 1; transform: translateY(-176px) scale(1); }');
    expect(html).not.toMatch(/omikuji-stick-show[^}]*scale\(1\.\d/);
    // 文字: ぼかし・縦書きの指定を使わない。1 文字ずつ縦に積む
    const ink = frames('omikuji-ink');
    expect(ink).not.toContain('blur');
    expect(ink).not.toContain('scale');
    const text = css('.omikuji-stick-text');
    expect(text).not.toContain('writing-mode');
    expect(html).not.toContain('text-combine');
    expect(html).toContain('<span class="ch">');
  });

  it('おみくじ: 棒に書く文字は 賞品の順番（1等・2等…）/ 残念賞 / はずれ', () => {
    const html = gen.generateHTML(makeForm({ presentation: { animation: 'omikuji' } }), 'production');
    const m = html.match(/function omikujiStickLabel\(result\) \{[\s\S]*?\n        \}/);
    expect(m).not.toBeNull();
    const fn = new Function('FORM_CONFIG', m![0] + '; return omikujiStickLabel;')({ prizes: [{ id: 'a' }, { id: 'b' }] });
    expect(fn({ entry: { status: 'drawn' }, prize: { id: 'a' } })).toEqual({ num: '1', text: '等' });
    expect(fn({ entry: { status: 'drawn' }, prize: { id: 'b' } })).toEqual({ num: '2', text: '等' });
    expect(fn({ entry: { status: 'drawn', is_consolation: true }, prize: { id: 'z' } })).toEqual({ num: '', text: '残念賞' });
    expect(fn({ entry: { status: 'drawn' }, prize: { id: 'unknown' } })).toEqual({ num: '', text: '当たり' });
    expect(fn({ entry: { status: 'lost' }, prize: null })).toEqual({ num: '', text: 'はずれ' });
  });

  it('スクラッチ: 4 割削れたら開く。前の位置から線でつないで削り、指を離したときにも判定する', () => {
    const html = gen.generateHTML(makeForm({ presentation: { animation: 'scratch' } }), 'production');
    expect(html).toContain('var SCRATCH_REVEAL_RATIO = 0.4;');
    expect(html).not.toContain('clearedRatio() >= 0.55');
    expect(html).toContain('ctx.lineTo(p.x, p.y);');
    expect(html).toContain('rect.height * SCRATCH_BRUSH_RATIO');
    expect(html).toMatch(/function up\(\) \{[^}]*clearedRatio\(\) >= SCRATCH_REVEAL_RATIO/);
    // 迷った人向けの自動オープンは 12 秒
    expect(html).toContain('}, 12000);');
  });

  it('確率・在庫の表示は設定で ON/OFF', () => {
    const off = gen.generateHTML(makeForm(), 'production');
    expect(off).not.toContain('data-prize-stock');
    const on = gen.generateHTML(makeForm({ presentation: { show_probability: true, show_stock: true } }), 'production');
    expect(on).toContain('data-prize-stock="a"');
    expect(on).toContain('残り3');
    expect(on).toContain('はずれ <span id="loseNoteValue">70</span>%');
  });

  it('後日抽選: ボタン文言と締切バッジ', () => {
    const html = gen.generateHTML(makeForm({
      lottery_type: 'deferred',
      basic_info: { title: 'キャンペーン', liff_id: '1234567890-abcdefgh', period: { end_at: '2026-09-30T23:59:59+09:00' } },
      prizes: [{ id: 'a', name: 'A賞', probability: 0, stock: 2 }],
    }), 'production');
    expect(html).toContain('>応募する</button>');
    expect(html).toContain('応募締切 9/30（水）');
    expect(html).toContain('お一人様 1 口まで応募できます');
    expect(html).toContain('"lottery_type":"deferred"');
  });

  it('期間バッジ: 開始〜終了', () => {
    const html = gen.generateHTML(makeForm({
      basic_info: { title: 'T', liff_id: '1234567890-abcdefgh', period: { start_at: '2026-09-01T00:00:00+09:00', end_at: '2026-09-30T23:59:59+09:00' } },
    }), 'production');
    expect(html).toContain('9/1（火） 〜 9/30（水）');
  });

  it('使用済みボタン・確認ダイアログ・使用済み表示の JS を埋め込む。OFF なら設定に反映される', () => {
    const on = gen.generateHTML(makeForm(), 'production');
    expect(on).toContain('function openRedeemConfirm()');
    expect(on).toContain('function confirmSelfRedeem()');
    expect(on).toContain('この賞品を使用済みにする');
    expect(on).toContain('使用済みにしますか？');
    expect(on).toContain('この賞品は使用済みです');
    expect(on).toContain('"allow_self_redeem":true');
    const off = gen.generateHTML(makeForm({ presentation: { allow_self_redeem: false } }), 'production');
    expect(off).toContain('"allow_self_redeem":false');
  });

  it('使える日の開始: まだ使えない当選には「ご利用開始」を出し、使用済みにするボタンを出さない', () => {
    const html = gen.generateHTML(makeForm(), 'production');
    expect(html).toContain('result.is_before_valid_from === true');
    expect(html).toContain('ご利用開始');
    expect(html).toContain('validFromNote');
    // まだ使えないときは、使用済みにするボタンより先に案内を出す
    expect(html.indexOf('if (notYet) {')).toBeLessThan(html.indexOf('selfRedeemButton'));
  });

  it('顧客に付けるタグ（店舗の中だけで使う設定）は、お客様のフォームに入れない', () => {
    const form = makeForm({
      prizes: [{ id: 'a', name: 'A賞', probability: 10, stock: 3, tags: ['ひみつのタグ'], valid_from_days: 1 }],
      consolation_prize: { id: 'z', name: '残念賞', tags: ['ざんねんタグ'] },
      entry_rules: { limit: 'once', require_friend: false, when_sold_out: 'lose', pre_questions: [], entry_tags: ['さんかタグ'] },
    });
    const html = gen.generateHTML(form, 'production');
    expect(html).not.toContain('ひみつのタグ');
    expect(html).not.toContain('ざんねんタグ');
    expect(html).not.toContain('さんかタグ');
  });

  it('ルーレット: 円盤・針・まん中のボタンを出し、賞品から区切りを作って当たった所で止める', () => {
    const html = gen.generateHTML(makeForm({ presentation: { animation: 'roulette' } }), 'production');
    expect(html).toContain('id="roulette"');
    expect(html).toContain('id="rouletteWheel"');
    expect(html).toContain('roulette-pointer');
    expect(html).toContain('function buildRoulette()');
    expect(html).toContain('function startRoulette()');
    expect(html).toContain("else if (anim === 'roulette') startRoulette();");
    // 区切りは 賞品 + はずれ（残念賞があれば残念賞）。当たった区切りのまん中で止める
    expect(html).toContain('function rouletteSegments()');
    expect(html).toContain('function rouletteTargetIndex(result, segs)');
    // ほかの演出のフォームには、円盤を出さない
    expect(gen.generateHTML(makeForm(), 'production')).not.toContain('id="roulette"');
    // 「動きを減らす」設定の端末では回さない
    expect(html).toMatch(/prefers-reduced-motion[\s\S]*roulette-wheel/);
  });

  it('不正なテーマカラーは既定色に落とす', () => {
    const html = gen.generateHTML(makeForm({ basic_info: { title: 'T', liff_id: 'x', theme_color: 'javascript:alert(1)' } }), 'production');
    expect(html).toContain('--primary-color: #1b2a4e;');
    expect(html).not.toContain('--primary-color: javascript');
  });

  it('タイトルに </script> が含まれてもスクリプトを閉じられない', () => {
    const html = gen.generateHTML(makeForm({ basic_info: { title: 'x</script><script>alert(1)</script>', liff_id: '1234567890-abcdefgh' } }), 'production');
    const scriptStart = html.indexOf('var FORM_CONFIG');
    const script = html.slice(scriptStart);
    expect(script).not.toContain('</script><script>alert');
    expect(script).toContain('x\\u003c/script\\u003e');
    expect(html).toContain('<title>x&lt;/script&gt;&lt;script&gt;alert(1)&lt;/script&gt;</title>');
  });
});

describe('lottery-qr', () => {
  it('トークン形式', () => {
    expect(QR_TOKEN_PATTERN.test('a'.repeat(32))).toBe(true);
    expect(QR_TOKEN_PATTERN.test('A'.repeat(32))).toBe(false);
    expect(QR_TOKEN_PATTERN.test('a'.repeat(31))).toBe(false);
  });
  it('画像 URL', () => {
    expect(buildQrImageUrl('x'.repeat(32), 'https://app')).toBe('https://app/api/lotteries/qr/' + 'x'.repeat(32) + '.png');
  });
  it('スキャン結果からトークンを取り出す', () => {
    const t = 'k'.repeat(32);
    expect(extractQrToken(t)).toBe(t);
    expect(extractQrToken(`https://app/r/${t}`)).toBe(t);
    expect(extractQrToken(`https://app/r/${t}?x=1`)).toBe(t);
    expect(extractQrToken('https://evil/r/short')).toBeNull();
    expect(extractQrToken('')).toBeNull();
  });
});

describe('StaticLotteryGenerator: 在庫の最新化と当選一覧', () => {
  it('在庫 API・当選一覧 API を呼ぶ JS と、当選一覧バー / モーダル / 再度抽選ボタンを含む', () => {
    const html = gen.generateHTML(makeForm({ presentation: { show_stock: true }, entry_rules: { limit: 'period_n', period_max: 3, require_friend: false, when_sold_out: 'lose', pre_questions: [] } }), 'production');
    expect(html).toContain("'/stock'");
    expect(html).toContain("'/my-entries?id_token='");
    expect(html).toContain('id="myWinsBar"');
    expect(html).toContain('id="winsModal"');
    expect(html).toContain('再度抽選する');
    expect(html).toContain('あなたが当選した一覧');
    expect(html).toContain('function refreshStock()');
    expect(html).toContain('function loadMyWins()');
    expect(html).toContain('"period_max":3');
    // 「残り N」はデプロイ時の値を初期表示し、data-prize-stock で後から差し替える
    expect(html).toContain('data-prize-stock="a" data-stock="3">残り3</span>');
    // 再度抽選の判定はサーバーの remaining_entries を使う（旧: limit !== 'once' の固定判定は残さない）
    expect(html).toContain('result.remaining_entries');
    expect(html).not.toContain("FORM_CONFIG.entry_rules.limit !== 'once';");
  });
});

describe('StaticLotteryGenerator: 埋め込み JS の動作（JSDOM）', { timeout: 20000 }, () => {
  async function loadPreview(config: Record<string, unknown> = {}) {
    const { JSDOM, VirtualConsole } = await import('jsdom');
    const html = gen.generateHTML(makeForm({ presentation: { show_stock: true }, ...config }), 'preview');
    const dom = new JSDOM(html, { runScripts: 'dangerously', pretendToBeVisual: true, virtualConsole: new VirtualConsole(), url: 'https://example.com/' });
    await new Promise((r) => setTimeout(r, 30));
    return dom.window as unknown as Window & Record<string, any>;
  }
  const win = (id: string, remaining: number, extra: Record<string, unknown> = {}) => ({
    entry: { id, status: 'drawn', is_win: true, is_consolation: false, prize_id: 'a', prize_name: 'A賞', redeem_code: 'ABC234', qr_token: null, expires_at: null, entered_at: '2026-09-10T03:00:00Z', redeemed_at: null, ...extra },
    is_expired: false, prize: null, message_text: 'x', second_message: null, is_existing: false, remaining_entries: remaining,
  });

  it('applyStock が「残り N」を最新の残数に差し替える（在庫なしは赤字）', async () => {
    const w = await loadPreview();
    const el = () => w.document.querySelector('.prize-stock[data-prize-stock="a"]') as HTMLElement;
    expect(el().textContent).toBe('残り3');
    w.applyStock({ id: 'a', stock: 60, issued: 22, remaining: 38 });
    expect(el().textContent).toBe('残り38');
    w.applyStock({ id: 'a', stock: 60, issued: 60, remaining: 0 });
    expect(el().textContent).toBe('在庫なし');
    expect(el().classList.contains('sold-out')).toBe(true);
  });

  it('当選後: 残り回数が 1 以上なら「再度抽選する」、当選があれば「あなたが当選した一覧」を表示', async () => {
    const w = await loadPreview({ entry_rules: { limit: 'period_n', period_max: 3, require_friend: false, when_sold_out: 'lose', pre_questions: [] } });
    w.state.wins = [win('e1', 2)];
    w.showResult(win('e2', 2), { existing: false });
    const panel = w.document.getElementById('resultPanel') as HTMLElement;
    expect(panel.textContent).toContain('LINE に結果を送る');
    expect(panel.textContent).toContain('再度抽選する');
    // 今回の当選も一覧に即反映される（過去 1 件 + 今回 = 2 件）
    expect(panel.textContent).toContain('あなたが当選した一覧（2件）');
    // 一覧モーダル
    w.openWinsList();
    const list = w.document.getElementById('winsList') as HTMLElement;
    expect(list.querySelectorAll('.wins-item').length).toBe(2);
    expect(list.textContent).toContain('A賞');
    expect(list.textContent).toContain('ABC234');
    expect((w.document.getElementById('winsModal') as HTMLElement).classList.contains('hidden')).toBe(false);
    w.closeWinsList();
    expect((w.document.getElementById('winsModal') as HTMLElement).classList.contains('hidden')).toBe(true);
  });

  it('残り回数 0 のときは「再度抽選する」を出さない', async () => {
    const w = await loadPreview();
    w.state.wins = [];
    w.showResult(win('e1', 0), { existing: false });
    const panel = w.document.getElementById('resultPanel') as HTMLElement;
    expect(panel.textContent).toContain('LINE に結果を送る');
    expect(panel.textContent).not.toContain('再度抽選する');
    // 初めての当選でも一覧ボタンは出る（今回の当選 1 件）
    expect(panel.textContent).toContain('あなたが当選した一覧（1件）');
  });

  it('はずれのときは一覧ボタンを出さない（当選が無い場合）', async () => {
    const w = await loadPreview();
    w.state.wins = [];
    w.showResult({ ...win('e1', 0), entry: { ...win('e1', 0).entry, status: 'lost', is_win: false, prize_id: null, prize_name: null, redeem_code: null } }, { existing: false });
    const panel = w.document.getElementById('resultPanel') as HTMLElement;
    expect(panel.textContent).not.toContain('あなたが当選した一覧');
    expect((w.document.getElementById('myWinsBar') as HTMLElement).classList.contains('hidden')).toBe(true);
  });
});

describe('StaticLotteryGenerator: 詳細設定（現在の確率 / 抽選終了）', () => {
  it('確率表示の span と抽選終了バナー、確率変動の JS を含む', () => {
    const html = gen.generateHTML(makeForm({ presentation: { show_probability: true }, advanced: { no_lose: true, redistribute_on_sold_out: true } }), 'production');
    expect(html).toContain('"advanced":{"no_lose":true,"redistribute_on_sold_out":true}');
    expect(html).toContain('data-prize-prob="a">10%</span>');
    expect(html).toContain('id="loseNoteValue">70</span>');
    expect(html).toContain('id="closedBanner"');
    expect(html).toContain('function applyOdds(');
    expect(html).toContain('function showClosed(');
    expect(html).toContain('賞品がなくなったので抽選は終了いたしました。');
  });

  it('applyOdds / showClosed が画面を更新し、抽選が終了状態になる', async () => {
    const { JSDOM, VirtualConsole } = await import('jsdom');
    const html = gen.generateHTML(makeForm({ presentation: { show_probability: true }, advanced: { no_lose: true, redistribute_on_sold_out: true } }), 'preview');
    const dom = new JSDOM(html, { runScripts: 'dangerously', pretendToBeVisual: true, virtualConsole: new VirtualConsole(), url: 'https://example.com/' });
    await new Promise((r) => setTimeout(r, 30));
    const w = dom.window as unknown as Window & Record<string, any>;
    w.applyOdds({ prizes: { a: 0, b: 30 }, lose: 70, changed: true });
    expect(w.document.querySelector('.prize-prob[data-prize-prob="b"]')?.textContent).toBe('現在 30%');
    expect(w.document.getElementById('loseNoteValue')?.textContent).toBe('70');
    w.showClosed('賞品がなくなったので抽選は終了いたしました。');
    expect(w.state.closed).toBe(true);
    const banner = w.document.getElementById('closedBanner') as HTMLElement;
    expect(banner.classList.contains('hidden')).toBe(false);
    expect(banner.textContent).toBe('賞品がなくなったので抽選は終了いたしました。');
  }, 20000);
});

describe('賞品の並べ方（presentation.prize_layout）', () => {
  it('未設定は横に並べる = 今までの HTML のまま（文字をまとめる箱を足さない・設定にキーを持たない）', () => {
    const form = makeForm();
    expect('prize_layout' in form.config.presentation).toBe(false);
    expect('prize_layout' in makeForm({ presentation: { prize_layout: 'row' } }).config.presentation).toBe(false);
    expect('prize_layout' in makeForm({ presentation: { prize_layout: 'grid' } }).config.presentation).toBe(false);
    const html = gen.generateHTML(form, 'production');
    expect(html).toContain('<div class="prize-list" id="prizeList">');
    expect(html).not.toContain('<div class="prize-body">');
  });

  it('縦 1 列: 画像のあとに、名前・説明・確率 / 残りをまとめた箱を出す（在庫の表示の書き換えに使う印は同じ）', async () => {
    const form = makeForm({
      presentation: { prize_layout: 'list', show_probability: true, show_stock: true },
      consolation_prize: { id: 'z', name: '参加賞', probability: 0, stock: null },
    });
    expect(form.config.presentation.prize_layout).toBe('list');
    const html = gen.generateHTML(form, 'production');
    expect(html).toContain('<div class="prize-list prize-list--list" id="prizeList">');
    const { JSDOM } = await import('jsdom');
    const doc = new JSDOM(html).window.document;
    const cards = Array.from(doc.querySelectorAll('#prizeList .prize-card'));
    expect(cards).toHaveLength(3);
    for (const card of cards) {
      expect(card.children).toHaveLength(2);
      expect(card.children[0].classList.contains('prize-image')).toBe(true);
      expect(card.children[1].className).toBe('prize-body');
    }
    const first = cards[0];
    expect((first.querySelector('img.prize-image') as HTMLImageElement).getAttribute('src')).toBe('https://img/a.png');
    expect(first.querySelector('.prize-body .prize-name')!.textContent).toBe('A賞');
    expect(first.querySelector('.prize-body .prize-desc')!.textContent).toBe('30% "OFF"');
    expect(first.querySelector('.prize-body [data-prize-prob="a"]')!.textContent).toBe('10%');
    expect(first.querySelector('.prize-body [data-prize-stock="a"]')!.textContent).toBe('残り3');
    expect(cards[1].querySelector('.prize-image.placeholder')).not.toBeNull();
    expect(cards[2].classList.contains('consolation')).toBe(true);
    expect(cards[2].querySelector('.prize-name small')!.textContent).toBe('残念賞');
  });
});
