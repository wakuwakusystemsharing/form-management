/**
 * 抽選フォーム用 静的 HTML ジェネレータ（LINE LIFF 専用）
 *
 * - 結果はサーバー（POST /api/lotteries/draw）で確定し、この HTML は演出と表示だけを担当する
 * - vanilla JS のみ（React なし）。テンプレートリテラル内の JS はバッククォートを使わない
 * - mode = 'preview': LIFF を使わず、抽選 API も呼ばずにクライアント側で仮抽選して演出だけ確認する
 *
 * 設計書: docs/抽選フォーム_実装設計.md（4. 画面デザイン案 / 8. 静的 HTML）
 */
import type { LotteryConfig, LotteryForm } from '@/types/lottery';
import { ADDRESS_CSS, ADDRESS_RUNTIME_JS, renderAddressFieldHtml } from './address-field-runtime-js';
import { BIRTHDAY_CSS, BIRTHDAY_RUNTIME_JS, renderBirthdayFieldHtml } from './multiple-dates-runtime-js';
import { FOLLOW_UP_NESTED_CSS, FOLLOW_UP_RUNTIME_JS, renderFollowUpBlocksHtml } from './survey-follow-up-runtime-js';
import type { SurveyQuestion } from '@/types/survey';
import { computeAccentColor } from './color-utils';
import { renderColoredTextHtml } from './colored-text';
import { getLoseProbability } from './lottery-engine';
import { toPublicPrize } from './lottery-prize-extras';

/** ガチャ演出の画像（public/lottery-assets/。フォームは公開プロキシ経由でアプリと同じオリジンから配信されるので、絶対パスで読める） */
export const GACHA_MACHINE_IMAGE = '/lottery-assets/gacha-machine.webp';
export const GACHA_HANDLE_IMAGE = '/lottery-assets/gacha-handle.webp';
/** おみくじ演出の画像（筒と、文字の入っていない棒。棒の文字は HTML で重ねる） */
export const OMIKUJI_BOX_IMAGE = '/lottery-assets/omikuji-box.webp';
export const OMIKUJI_STICK_IMAGE = '/lottery-assets/omikuji-stick.webp';

export type LotteryGenerateMode = 'production' | 'preview';

const OTHER_OPTION_VALUE = '__other__';

export class StaticLotteryGenerator {
  static readonly OTHER_OPTION_VALUE = OTHER_OPTION_VALUE;

  generateHTML(form: LotteryForm, mode: LotteryGenerateMode = 'production'): string {
    const config: LotteryConfig = JSON.parse(JSON.stringify(form.config));
    const isPreview = mode === 'preview';
    const themeColor = /^#[0-9a-fA-F]{6}$/.test(config.basic_info.theme_color) ? config.basic_info.theme_color : '#1b2a4e';
    const accentColor = computeAccentColor(themeColor);
    const title = config.basic_info.title || '抽選';
    const isDeferred = config.lottery_type === 'deferred';

    const runtime = {
      form_id: form.id,
      store_id: form.store_id,
      mode,
      lottery_type: config.lottery_type,
      redeem_method: config.redeem_method,
      liff_id: config.basic_info.liff_id || '',
      title,
      store_name: config.basic_info.store_name || '',
      // 顧客に付けるタグ（店舗の中だけで使う設定）は、お客様のフォームに入れない
      prizes: config.prizes.map((p) => toPublicPrize(p)),
      consolation_prize: toPublicPrize(config.consolation_prize) ?? null,
      lose_probability: getLoseProbability(config.prizes),
      entry_rules: {
        limit: config.entry_rules.limit,
        period_max: config.entry_rules.period_max ?? 1,
        require_friend: config.entry_rules.require_friend,
        pre_questions: config.entry_rules.pre_questions,
      },
      presentation: config.presentation,
      advanced: config.advanced ?? { no_lose: false, redistribute_on_sold_out: false },
      messages: {
        win_text: config.messages.win_text,
        lose_text: config.messages.lose_text,
        entry_text: config.messages.entry_text,
      },
      // 抽選を行ったら自動的に結果をチャットに送信する（ON のとき「LINE に結果を送る」ボタンは出さない）
      auto_send: config.messages.auto_send === true,
      second_message:
        config.basic_info.second_message?.enabled && config.basic_info.second_message.text.trim()
          ? config.basic_info.second_message.text.trim()
          : null,
      deferred: config.deferred ?? null,
      period: config.basic_info.period ?? null,
      ui: config.ui_settings,
    };

    return `<!DOCTYPE html>
<html lang="ja">
<head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0, viewport-fit=cover">
    <title>${this.escapeHtml(title)}</title>
    <link rel="icon" href="data:,">
    <link rel="preconnect" href="https://fonts.googleapis.com">
    <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
    <link href="https://fonts.googleapis.com/css2?family=Noto+Sans+JP:wght@400;500;700;900&family=Poppins:wght@600;800&display=swap" rel="stylesheet">
    <style>
        ${this.generateCSS(themeColor, accentColor)}
    </style>
</head>
<body class="anim-${config.presentation.animation}">
    ${isPreview ? '<div class="preview-banner">プレビュー（抽選は記録されません・LINE への送信も行いません）</div>' : ''}

    <div class="form-container">
        <header class="form-header">
            ${config.basic_info.logo_url ? `<img class="form-logo" src="${this.escapeAttr(config.basic_info.logo_url)}" alt="">` : ''}
            <h1>${this.escapeHtml(title)}</h1>
            ${this.renderPeriodBadge(config)}
        </header>

        <main class="form-content" id="mainContent">
            <section class="stage" id="stage" aria-live="polite">
                <div class="stage-deco" aria-hidden="true"><span></span><span></span><span></span><span></span><span></span><span></span></div>
                <div class="stage-inner" id="stageInner">
                    ${this.renderStageIdle(config)}
                </div>
            </section>

            <div class="closed-banner hidden" id="closedBanner" role="status"></div>

            <div class="my-wins-bar hidden" id="myWinsBar">
                <button type="button" class="my-wins-button" onclick="openWinsList()">🎁 あなたが当選した一覧<span id="myWinsCount"></span></button>
            </div>

            <section class="section">
                <h2 class="field-label">賞品</h2>
                <div class="prize-list${config.presentation.prize_layout === 'list' ? ' prize-list--list' : ''}" id="prizeList">
                    ${config.prizes.map((p, i) => this.renderPrizeCard(p, i, config)).join('\n')}
                    ${config.consolation_prize ? this.renderPrizeCard(config.consolation_prize, -1, config, true) : ''}
                </div>
                ${config.presentation.show_probability ? `<p class="prize-note" id="loseNote">はずれ <span id="loseNoteValue">${this.escapeHtml(String(getLoseProbability(config.prizes)))}</span>%</p>` : ''}
            </section>

            ${this.renderNotice(config)}

            ${config.entry_rules.pre_questions.length > 0 ? `
            <section class="section" id="questionsSection">
                <form id="preQuestions" onsubmit="return false;">
                    ${config.entry_rules.pre_questions.map((q, i) => this.renderQuestion(q, i)).join('\n')}
                </form>
            </section>` : ''}

            <section class="result hidden" id="resultPanel" aria-live="assertive"></section>
        </main>

        <footer class="form-footer" id="formFooter">
            <button type="button" class="submit-button" id="drawButton" onclick="startDraw()">${this.escapeHtml(isDeferred ? (config.ui_settings.submit_button_text === '抽選する' ? '応募する' : config.ui_settings.submit_button_text) : config.ui_settings.submit_button_text || '抽選する')}</button>
        </footer>
    </div>

    <div class="confetti-layer" id="confettiLayer" aria-hidden="true"></div>

    <div class="wins-modal hidden" id="winsModal" role="dialog" aria-modal="true" aria-labelledby="winsModalTitle" onclick="if (event.target === this) closeWinsList()">
        <div class="wins-modal-card">
            <div class="wins-modal-head">
                <h3 id="winsModalTitle">あなたが当選した一覧</h3>
                <button type="button" class="wins-close" onclick="closeWinsList()" aria-label="閉じる">×</button>
            </div>
            <p class="wins-modal-hint">タップすると引換コード・QR コードを表示します</p>
            <div class="wins-list" id="winsList"></div>
        </div>
    </div>

    ${isPreview ? '' : '<script src="https://static.line-scdn.net/liff/edge/2.1/sdk.js"></script>'}
    <script>
        var FORM_CONFIG = ${this.embedJson(runtime)};
        var OTHER_OPTION_VALUE = ${JSON.stringify(OTHER_OPTION_VALUE)};
        var IS_PREVIEW = ${isPreview ? 'true' : 'false'};
        var STORAGE_KEY = 'lottery_' + FORM_CONFIG.form_id;
        var REDUCED_MOTION = false;
        try { REDUCED_MOTION = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches; } catch (e) {}

        var state = {
            idToken: null,
            lineUserId: null,
            displayName: null,
            friendFlag: null,
            result: null,        // LotteryDrawResponse
            wins: [],            // このユーザーの当選一覧（LotteryDrawResponse[]）
            closed: false,       // はずれ 0% で全賞品の在庫が尽きた（抽選終了）
            revealed: false,
            busy: false,
            gateBlocked: false
        };

        ${BIRTHDAY_RUNTIME_JS}
        ${ADDRESS_RUNTIME_JS}
        ${FOLLOW_UP_RUNTIME_JS}
        ${this.generateHelpersJS()}
        ${this.generateQuestionsJS()}
        ${this.generateLiffJS()}
        ${this.generateDrawJS()}
        ${this.generateAnimationJS()}
        ${this.generateResultJS()}
        ${this.generateStockAndWinsJS()}

        document.addEventListener('DOMContentLoaded', function () {
            initQuestions();
            bdInitAll();
            adInitAll();
            refreshStock();
            if (IS_PREVIEW) {
                var banner = document.querySelector('.preview-banner');
                if (banner) banner.setAttribute('role', 'status');
                return;
            }
            initLiff();
        });
    </script>
</body>
</html>`;
  }

  // ---------------------------------------------------------------------------
  // HTML パーツ
  // ---------------------------------------------------------------------------

  private renderPeriodBadge(config: LotteryConfig): string {
    const period = config.basic_info.period;
    if (!period || (!period.start_at && !period.end_at)) return '';
    const fmt = (iso?: string) => {
      if (!iso) return '';
      const t = new Date(iso);
      if (Number.isNaN(t.getTime())) return '';
      const jst = new Date(t.getTime() + 9 * 60 * 60 * 1000);
      const dow = ['日', '月', '火', '水', '木', '金', '土'][jst.getUTCDay()];
      return `${jst.getUTCMonth() + 1}/${jst.getUTCDate()}（${dow}）`;
    };
    const start = fmt(period.start_at);
    const end = fmt(period.end_at);
    const label = config.lottery_type === 'deferred'
      ? (end ? `応募締切 ${end}` : '')
      : `${start || ''}${start && end ? ' 〜 ' : ''}${end ? (start ? end : `〜 ${end}`) : ''}`;
    if (!label) return '';
    return `<p class="period-badge">${this.escapeHtml(label)}</p>`;
  }

  private renderStageIdle(config: LotteryConfig): string {
    const isDeferred = config.lottery_type === 'deferred';
    const hint = isDeferred ? '応募するボタンを押してください' : '下のボタンを押して抽選スタート';
    switch (config.presentation.animation) {
      case 'gacha':
        return `
                    <div class="gacha" id="gacha">
                        <div class="gacha-rays" aria-hidden="true"></div>
                        <div class="gacha-machine">
                            <img class="gacha-img" src="${GACHA_MACHINE_IMAGE}" alt="" draggable="false" onerror="this.closest('.gacha').classList.add('no-image')">
                            <span class="gacha-handle" id="gachaLever"><img src="${GACHA_HANDLE_IMAGE}" alt="" draggable="false"></span>
                            <!-- 画像を読み込めなかったときの簡易表示 -->
                            <div class="gacha-fallback" aria-hidden="true">
                                <div class="gacha-dome"><span class="gacha-ball b1"></span><span class="gacha-ball b2"></span><span class="gacha-ball b3"></span><span class="gacha-ball b4"></span><span class="gacha-ball b5"></span></div>
                                <div class="gacha-body"><div class="gacha-lever"></div><div class="gacha-slot"></div></div>
                            </div>
                        </div>
                        <div class="gacha-capsule hidden" id="gachaCapsule"><div class="cap-top"></div><div class="cap-bottom"></div><div class="cap-band"></div></div>
                        <div class="gacha-sparks" aria-hidden="true"><i></i><i></i><i></i><i></i><i></i><i></i><i></i><i></i></div>
                    </div>
                    <p class="stage-hint" id="stageHint">${this.escapeHtml(hint)}</p>`;
      case 'omikuji':
        return `
                    <div class="omikuji" id="omikuji">
                        <div class="omikuji-scene">
                            <div class="omikuji-rays" aria-hidden="true"></div>
                            <div class="omikuji-stick-clip" id="omikujiStickClip">
                                <div class="omikuji-stick" id="omikujiStick">
                                    <img src="${OMIKUJI_STICK_IMAGE}" alt="" draggable="false" onerror="this.closest('.omikuji').classList.add('no-image')">
                                    <span class="omikuji-stick-text" id="omikujiStickText"></span>
                                </div>
                            </div>
                            <div class="omikuji-box" id="omikujiBox">
                                <img src="${OMIKUJI_BOX_IMAGE}" alt="" draggable="false" onerror="this.closest('.omikuji').classList.add('no-image')">
                                <!-- 画像を読み込めなかったときの簡易表示 -->
                                <div class="omikuji-box-fallback" aria-hidden="true"><span></span></div>
                            </div>
                            <div class="omikuji-sparks" aria-hidden="true"><i></i><i></i><i></i><i></i><i></i><i></i><i></i><i></i></div>
                        </div>
                        <div class="omikuji-prize" id="omikujiPrize"></div>
                    </div>
                    <p class="stage-hint" id="stageHint">${this.escapeHtml(hint)}</p>`;
      case 'roulette':
        return `
                    <div class="roulette" id="roulette">
                        <div class="roulette-pointer" aria-hidden="true"></div>
                        <div class="roulette-wheel" id="rouletteWheel"></div>
                        <div class="roulette-hub" aria-hidden="true">GO</div>
                    </div>
                    <p class="stage-hint" id="stageHint">${this.escapeHtml(hint)}</p>`;
      case 'simple':
        return `
                    <div class="drum" id="drum"><span class="drum-text" id="drumText">？</span></div>
                    <p class="stage-hint" id="stageHint">${this.escapeHtml(hint)}</p>`;
      case 'scratch':
      default: {
        const style = config.presentation.scratch_style;
        const cls = style === 'gold' ? 'gold' : style === 'image' ? 'image' : 'silver';
        return `
                    <div class="scratch ${cls}" id="scratch">
                        <div class="scratch-under" id="scratchUnder"><span class="scratch-under-text">？</span></div>
                        <canvas id="scratchCanvas" class="scratch-canvas hidden"></canvas>
                        <div class="scratch-cover" id="scratchCover"${style === 'image' && config.presentation.scratch_image_url ? ` style="background-image:url('${this.escapeAttr(config.presentation.scratch_image_url)}')"` : ''}><span>SCRATCH</span></div>
                    </div>
                    <p class="stage-hint" id="stageHint">${this.escapeHtml(hint)}</p>`;
      }
    }
  }

  private renderPrizeCard(prize: LotteryConfig['prizes'][number], index: number, config: LotteryConfig, isConsolation = false): string {
    const rank = /^#[0-9a-fA-F]{6}$/.test(prize.rank_color || '')
      ? prize.rank_color!
      : ['#d4af37', '#a8a9ad', '#cd7f32'][index] || '#6b7280';
    const meta: string[] = [];
    if (config.presentation.show_probability && config.lottery_type === 'instant' && !isConsolation) {
      meta.push(`<span class="prize-prob" data-prize-prob="${this.escapeAttr(prize.id)}">${prize.probability}%</span>`);
    }
    if (config.presentation.show_stock && prize.stock !== null && prize.stock !== undefined) {
      meta.push(`<span class="prize-stock" data-prize-stock="${this.escapeAttr(prize.id)}" data-stock="${prize.stock}">${config.lottery_type === 'deferred' ? `${prize.stock}名` : `残り${prize.stock}`}</span>`);
    }
    const imageHtml = prize.image_url ? `<img class="prize-image" src="${this.escapeAttr(prize.image_url)}" alt="">` : '<div class="prize-image placeholder" aria-hidden="true">🎁</div>';
    // 縦 1 列: 左に画像、右に名前・説明（文字をまとめる箱を足す）。横に並べるときの HTML は今までどおり
    if (config.presentation.prize_layout === 'list') {
      return `
                    <div class="prize-card${isConsolation ? ' consolation' : ''}" style="--rank:${rank}">
                        ${imageHtml}
                        <div class="prize-body">
                            <div class="prize-name">${this.escapeHtml(prize.name)}${isConsolation ? '<small>残念賞</small>' : ''}</div>
                            ${prize.description ? `<div class="prize-desc">${this.escapeHtml(prize.description)}</div>` : ''}
                            ${meta.length ? `<div class="prize-meta">${meta.join(' ・ ')}</div>` : ''}
                        </div>
                    </div>`;
    }
    return `
                    <div class="prize-card${isConsolation ? ' consolation' : ''}" style="--rank:${rank}">
                        ${imageHtml}
                        <div class="prize-name">${this.escapeHtml(prize.name)}${isConsolation ? '<small>残念賞</small>' : ''}</div>
                        ${prize.description ? `<div class="prize-desc">${this.escapeHtml(prize.description)}</div>` : ''}
                        ${meta.length ? `<div class="prize-meta">${meta.join(' ・ ')}</div>` : ''}
                    </div>`;
  }

  private renderNotice(config: LotteryConfig): string {
    const lines: string[] = [];
    switch (config.entry_rules.limit) {
      case 'daily': lines.push('お一人様 1 日 1 回まで参加できます'); break;
      case 'period_n': lines.push(`お一人様 期間中 ${config.entry_rules.period_max ?? 1} 回まで参加できます`); break;
      default: lines.push(config.lottery_type === 'deferred' ? 'お一人様 1 口まで応募できます' : 'お一人様 1 回まで参加できます');
    }
    if (config.entry_rules.require_friend) lines.push('参加には公式 LINE の友だち追加が必要です');
    if (config.lottery_type === 'instant') {
      lines.push(config.redeem_method === 'qr' ? '当選された方は店頭で QR コードをご提示ください' : '当選された方は店頭で引換コードをご提示ください');
    } else {
      lines.push('抽選結果は当選された方にのみ LINE でお知らせします');
    }
    const custom = (config.basic_info.notice || '').trim();
    return `
            <section class="section notice-box">
                <h2 class="notice-title">ご注意</h2>
                <ul class="notice-list">${lines.map((l) => `<li>${this.escapeHtml(l)}</li>`).join('')}</ul>
                ${custom ? `<div class="notice-text">${this.escapeHtml(custom)}</div>` : ''}
            </section>`;
  }

  private renderQuestion(q: SurveyQuestion, index: number): string {
    const requiredMark = q.required ? '<span class="required">必須</span>' : '';
    const id = this.escapeAttr(q.id);
    let field = '';
    switch (q.type) {
      case 'textarea':
        field = `<textarea id="q-${id}" class="input" rows="3" placeholder="${this.escapeAttr(q.placeholder || '入力してください')}"></textarea>`;
        break;
      case 'date':
        field = `<input type="date" id="q-${id}" class="input">`;
        break;
      case 'datetime':
        field = `<input type="datetime-local" id="q-${id}" class="input">`;
        break;
      case 'birthday':
        field = renderBirthdayFieldHtml(`q-${id}`);
        break;
      case 'address':
        field = renderAddressFieldHtml(`q-${id}`);
        break;
      case 'select': {
        const opts = (q.options || []).map((o) => `<option value="${this.escapeAttr(o.value)}">${this.escapeHtml(o.label)}</option>`).join('');
        const other = q.allow_other ? `<option value="${OTHER_OPTION_VALUE}">その他</option>` : '';
        field = `<select id="q-${id}" class="input" onchange="onQuestionChange('${id}')"><option value="">選択してください</option>${opts}${other}</select>`;
        break;
      }
      case 'radio':
      case 'checkbox': {
        const buttons = (q.options || []).map((o, i) =>
          `<button type="button" class="choice-button" data-index="${i}" data-value="${this.escapeAttr(o.value)}" onclick="selectChoice(this, '${id}', '${q.type}')">${this.escapeHtml(o.label)}</button>`
        ).join('');
        const other = q.allow_other
          ? `<button type="button" class="choice-button" data-other="1" data-value="${OTHER_OPTION_VALUE}" onclick="selectChoice(this, '${id}', '${q.type}')">その他</button>`
          : '';
        field = `<div class="choice-group" id="choices-${id}">${buttons}${other}</div>`;
        break;
      }
      case 'text':
      default:
        field = `<input type="text" id="q-${id}" class="input" placeholder="${this.escapeAttr(q.placeholder || '入力してください')}">`;
    }
    const otherInput = q.allow_other && (q.type === 'radio' || q.type === 'checkbox' || q.type === 'select')
      ? `<input type="text" id="other-${id}" class="input other-input hidden" placeholder="その他の内容を入力してください">`
      : '';
    // 選択肢ごとの追加質問（複数・入れ子。アンケートと共通の描画）
    const followUps = renderFollowUpBlocksHtml(q.id, q.title, q.options, {
      labelClass: 'follow-up-title',
      buttonGroupClass: 'choice-group',
      textAs: 'input',
    });
    return `
                    <div class="question" id="question-${id}">
                        <label class="field-label">Q${index + 1}. ${this.escapeHtml(q.title)}${requiredMark}</label>
                        ${q.description ? `<p class="question-desc">${renderColoredTextHtml(q.description)}</p>` : ''}
                        ${field}
                        ${otherInput}
                        ${followUps}
                    </div>`;
  }

  // ---------------------------------------------------------------------------
  // JS パーツ（バッククォート不使用）
  // ---------------------------------------------------------------------------

  private generateHelpersJS(): string {
    return `
        function $(id) { return document.getElementById(id); }
        function escapeHtml(s) {
            return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
                return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
            });
        }
        function formatDateJst(iso) {
            if (!iso) return '';
            var t = new Date(iso);
            if (isNaN(t.getTime())) return '';
            var jst = new Date(t.getTime() + 9 * 60 * 60 * 1000);
            var p = function (n) { return (n < 10 ? '0' : '') + n; };
            return jst.getUTCFullYear() + '/' + p(jst.getUTCMonth() + 1) + '/' + p(jst.getUTCDate());
        }
        function setBusy(busy) {
            state.busy = busy;
            var btn = $('drawButton');
            if (btn) btn.disabled = busy || state.gateBlocked;
        }
        function showFooter(show) {
            var f = $('formFooter');
            if (f) f.classList.toggle('hidden', !show);
        }
        function scrollToStage() {
            var st = $('stage');
            if (st && st.scrollIntoView) st.scrollIntoView({ behavior: REDUCED_MOTION ? 'auto' : 'smooth', block: 'center' });
        }
        function findPrize(prizeId) {
            if (!prizeId) return null;
            for (var i = 0; i < FORM_CONFIG.prizes.length; i++) if (FORM_CONFIG.prizes[i].id === prizeId) return FORM_CONFIG.prizes[i];
            if (FORM_CONFIG.consolation_prize && FORM_CONFIG.consolation_prize.id === prizeId) return FORM_CONFIG.consolation_prize;
            return null;
        }
        function rankColor(prize) {
            if (prize && /^#[0-9a-fA-F]{6}$/.test(prize.rank_color || '')) return prize.rank_color;
            var idx = -1;
            for (var i = 0; i < FORM_CONFIG.prizes.length; i++) if (prize && FORM_CONFIG.prizes[i].id === prize.id) idx = i;
            return ['#d4af37', '#a8a9ad', '#cd7f32'][idx] || '#6b7280';
        }
        function loadLocal(key) {
            try { var s = localStorage.getItem(key); return s ? JSON.parse(s) : null; } catch (e) { return null; }
        }
        function saveLocal(key, value) {
            try { if (value === null) localStorage.removeItem(key); else localStorage.setItem(key, JSON.stringify(value)); } catch (e) {}
        }
        function showGate(title, body) {
            if ($('line-only-gate')) return;
            state.gateBlocked = true;
            var gate = document.createElement('div');
            gate.id = 'line-only-gate';
            gate.setAttribute('role', 'dialog');
            gate.setAttribute('aria-modal', 'true');
            gate.innerHTML = '<div class="line-only-gate-card"><div class="line-only-gate-icon" aria-hidden="true">LINE</div><h2>' + escapeHtml(title) + '</h2><p>' + body + '</p></div>';
            document.body.appendChild(gate);
            document.body.classList.add('line-only-blocked');
            setBusy(false);
        }`;
  }

  private generateQuestionsJS(): string {
    return `
        function initQuestions() {
            var qs = FORM_CONFIG.entry_rules.pre_questions || [];
            for (var i = 0; i < qs.length; i++) {
                if (qs[i].type === 'select') onQuestionChange(qs[i].id);
            }
        }
        function getQuestion(qid) {
            var qs = FORM_CONFIG.entry_rules.pre_questions || [];
            for (var i = 0; i < qs.length; i++) if (qs[i].id === qid) return qs[i];
            return null;
        }
        function selectChoice(el, qid, type) {
            var group = el.parentElement;
            if (type === 'radio') {
                var all = group.querySelectorAll('.choice-button');
                for (var i = 0; i < all.length; i++) all[i].classList.remove('selected');
                el.classList.add('selected');
            } else {
                el.classList.toggle('selected');
            }
            onQuestionChange(qid);
        }
        // 追加質問内の選択が変わったとき（共通ランタイムから呼ばれる）: 入れ子の追加質問の表示を更新
        function fuOnChange(qid) { onQuestionChange(qid); }
        function selectedIndexes(q) {
            var out = [];
            if (q.type === 'select') {
                var sel = $('q-' + q.id);
                if (!sel) return out;
                for (var i = 0; i < (q.options || []).length; i++) if (q.options[i].value === sel.value) out.push(i);
                return out;
            }
            var group = $('choices-' + q.id);
            if (!group) return out;
            var btns = group.querySelectorAll('.choice-button.selected');
            for (var j = 0; j < btns.length; j++) {
                if (btns[j].dataset.other) continue;
                out.push(parseInt(btns[j].dataset.index, 10));
            }
            return out;
        }
        function isOtherSelected(q) {
            if (q.type === 'select') { var sel = $('q-' + q.id); return !!sel && sel.value === OTHER_OPTION_VALUE; }
            var group = $('choices-' + q.id);
            return !!group && !!group.querySelector('.choice-button.selected[data-other]');
        }
        function onQuestionChange(qid) {
            var q = getQuestion(qid);
            if (!q) return;
            var other = $('other-' + qid);
            if (other) other.classList.toggle('hidden', !isOtherSelected(q));
            fuUpdateVisibility(qid, q.options, selectedIndexes(q), [], true);
        }
        // 回答を { 質問タイトル: 値 } で集める。必須未入力があればエラー文言を返す
        function collectAnswers() {
            var qs = FORM_CONFIG.entry_rules.pre_questions || [];
            var answers = {};
            for (var i = 0; i < qs.length; i++) {
                var q = qs[i];
                var value = '';
                if (q.type === 'radio' || q.type === 'checkbox' || q.type === 'select') {
                    var vals = [];
                    var idx = selectedIndexes(q);
                    for (var k = 0; k < idx.length; k++) vals.push(q.options[idx[k]].value);
                    if (isOtherSelected(q)) {
                        var otherEl = $('other-' + q.id);
                        var otherText = otherEl ? String(otherEl.value || '').trim() : '';
                        if (!otherText) return { error: '「' + q.title + '」のその他の内容を入力してください' };
                        vals.push('その他（' + otherText + '）');
                    }
                    value = vals.join(', ');
                } else {
                    var el = $('q-' + q.id);
                    value = el ? String(el.value || '').trim() : '';
                }
                if (q.required && !value) return { error: '「' + q.title + '」を入力してください' };
                answers[q.title] = value;
                if (q.options) {
                    // 選択中の選択肢の追加質問（複数・入れ子）を親の直後に追加
                    var fuResult = fuCollect(q.id, q.title, q.options, selectedIndexes(q), [], answers, null);
                    if (fuResult && fuResult.error) return { error: '「' + fuResult.title + '」を入力してください' };
                }
            }
            return { answers: answers };
        }`;
  }

  private generateLiffJS(): string {
    return `
        function isOutsideLineClient() {
            try {
                if (typeof liff === 'undefined' || typeof liff.isInClient !== 'function') return false;
                return liff.isInClient() !== true;
            } catch (e) { return false; }
        }
        async function initLiff() {
            var liffId = FORM_CONFIG.liff_id;
            if (!liffId || liffId.length < 10) {
                showGate('準備中です', 'この抽選フォームはまだ公開設定が完了していません。店舗にお問い合わせください。');
                return;
            }
            if (isOutsideLineClient()) {
                showGate('公式LINEから開いてください', 'この抽選は公式LINEから開かれた場合のみご参加いただけます。<br>お手数ですが、公式LINEのトークから開き直してください。');
                return;
            }
            try {
                await liff.init({ liffId: liffId });
            } catch (err) {
                console.error('LIFF init failed', err);
                showGate('読み込みに失敗しました', 'LINE の初期化に失敗しました。トークから開き直してください。');
                return;
            }
            if (isOutsideLineClient()) {
                showGate('公式LINEから開いてください', 'この抽選は公式LINEから開かれた場合のみご参加いただけます。<br>お手数ですが、公式LINEのトークから開き直してください。');
                return;
            }
            if (!liff.isLoggedIn()) {
                liff.login({ redirectUri: window.location.href });
                return;
            }
            try { state.idToken = liff.getIDToken(); } catch (e) { console.warn('getIDToken failed', e); }
            try {
                var profile = await liff.getProfile();
                if (profile && profile.displayName) state.displayName = profile.displayName;
            } catch (e) { console.warn('getProfile failed', e); }
            try {
                var decoded = liff.getDecodedIDToken();
                if (decoded && decoded.sub) state.lineUserId = decoded.sub;
                if (!state.displayName && decoded && decoded.name) state.displayName = decoded.name;
            } catch (e) {}
            try {
                var friendship = await liff.getFriendship();
                if (friendship && typeof friendship.friendFlag === 'boolean') state.friendFlag = friendship.friendFlag;
            } catch (e) { console.warn('getFriendship failed', e); }

            if (FORM_CONFIG.entry_rules.require_friend && state.friendFlag === false) {
                showGate('友だち追加が必要です', 'この抽選に参加するには公式LINEの友だち追加が必要です。<br>友だち追加をしてから、もう一度トークから開いてください。');
                return;
            }
            if (!state.idToken) {
                // ID トークンが取れない（古いセッション）→ 再ログインは 1 回だけ。
                // それでも取れないのは LIFF の Scope に openid が無いケースなので、無限リロードせず案内を出す
                var tokenRetryKey = STORAGE_KEY + '_tokenRetry';
                var tokenRetried = false;
                try { tokenRetried = sessionStorage.getItem(tokenRetryKey) === '1'; } catch (e) {}
                if (!tokenRetried) {
                    try { sessionStorage.setItem(tokenRetryKey, '1'); } catch (e) {}
                    try { liff.logout(); } catch (e) {}
                    liff.login({ redirectUri: window.location.href });
                    return;
                }
                try { sessionStorage.removeItem(tokenRetryKey); } catch (e) {}
                showGate('設定の確認が必要です', 'LINE の本人確認情報（ID トークン）を取得できません。<br>店舗にお問い合わせください。<br><small>（管理者向け: LINE Developers の LIFF 設定で Scope に「openid」を追加してください）</small>');
                return;
            }
            try { sessionStorage.removeItem(STORAGE_KEY + '_tokenRetry'); } catch (e) {}
            await trySendPendingMessage();
            await loadMyWins();
            await loadExistingResult();
        }
        function authBody(extra) {
            var body = extra || {};
            body.id_token = state.idToken;
            if (state.lineUserId) body.line_user_id = state.lineUserId;
            if (state.displayName) body.line_display_name = state.displayName;
            body.line_friend_flag = state.friendFlag;
            return body;
        }
        async function loadExistingResult() {
            try {
                var url = window.location.origin + '/api/lotteries/' + encodeURIComponent(FORM_CONFIG.form_id) + '/my-result?id_token=' + encodeURIComponent(state.idToken || '')
                    + (state.lineUserId ? '&line_user_id=' + encodeURIComponent(state.lineUserId) : '');
                var res = await fetch(url, { cache: 'no-store' });
                if (!res.ok) return;
                var json = await res.json();
                if (json && json.result) {
                    // 「再度抽選する」はサーバーが返す残り回数（remaining_entries）で判定する
                    showResult(json.result, { existing: true });
                }
            } catch (e) { console.warn('my-result failed', e); }
        }`;
  }

  private generateDrawJS(): string {
    return `
        async function startDraw() {
            if (state.busy || state.gateBlocked) return;
            if (state.closed) { alert(FORM_CONFIG_CLOSED_MESSAGE); return; }
            var collected = collectAnswers();
            if (collected.error) { alert(collected.error); return; }
            setBusy(true);
            if (IS_PREVIEW) {
                var fake = previewDraw(collected.answers);
                beginReveal(fake);
                return;
            }
            try {
                var res = await fetch(window.location.origin + '/api/lotteries/draw', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify(authBody({
                        lottery_form_id: FORM_CONFIG.form_id,
                        store_id: FORM_CONFIG.store_id,
                        answers: collected.answers
                    }))
                });
                var json = null;
                try { json = await res.json(); } catch (e) {}
                if (res.status === 409 && json && json.existing_result) {
                    alert(json.error || 'すでに参加済みです');
                    showResult(json.existing_result, { existing: true, canRetry: false });
                    return;
                }
                if (res.status === 401 && !IS_PREVIEW) {
                    // ID トークン失効なら再ログインで直るが、チャネル ID の不一致などは何度やっても直らないので
                    // 再ログインは 1 回だけ試し、2 回目はサーバーが返したエラー内容を表示する
                    var retryKey = STORAGE_KEY + '_authRetry';
                    var retried = false;
                    try { retried = sessionStorage.getItem(retryKey) === '1'; } catch (e) {}
                    if (!retried) {
                        try { sessionStorage.setItem(retryKey, '1'); } catch (e) {}
                        try { liff.logout(); } catch (e) {}
                        liff.login({ redirectUri: window.location.href });
                        return;
                    }
                    try { sessionStorage.removeItem(retryKey); } catch (e) {}
                    var detail = json && json.details ? '\\n\\n詳細: ' + json.details : '';
                    alert(((json && json.error) || 'LINE の認証に失敗しました') + detail + '\\n\\n店舗の「LINE ログインチャネル ID」が、この LIFF を作成した LINE ログインチャネルのものか確認してください。');
                    setBusy(false);
                    return;
                }
                if (!res.ok || !json || !json.entry) {
                    alert((json && json.error) || '抽選の実行に失敗しました。時間をおいて再度お試しください');
                    setBusy(false);
                    return;
                }
                beginReveal(json);
            } catch (err) {
                console.error('draw failed', err);
                alert('通信に失敗しました。電波の良い場所で再度お試しください');
                setBusy(false);
            }
        }
        // プレビュー用の仮抽選（確率に従うが在庫・回数は見ない。サーバーには何も送らない）
        function previewDraw(answers) {
            var now = new Date();
            if (FORM_CONFIG.lottery_type === 'deferred') {
                return { entry: { id: 'preview', status: 'entered', is_win: false, is_consolation: false, prize_id: null, prize_name: null, redeem_code: null, qr_token: null, expires_at: null, entered_at: now.toISOString() }, prize: null, message_text: renderTemplate(FORM_CONFIG.messages.entry_text, null, null), second_message: null, is_existing: false };
            }
            var r = Math.random() * 100, cum = 0, prize = null;
            for (var i = 0; i < FORM_CONFIG.prizes.length; i++) {
                var p = FORM_CONFIG.prizes[i];
                if (!(p.probability > 0)) continue;
                cum += p.probability;
                if (r < cum) { prize = p; break; }
            }
            var consolation = false;
            if (!prize && FORM_CONFIG.consolation_prize) { prize = FORM_CONFIG.consolation_prize; consolation = true; }
            var code = null, qr = null, expires = null;
            if (prize) {
                var alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
                code = '';
                for (var k = 0; k < 6; k++) code += alphabet[Math.floor(Math.random() * alphabet.length)];
                if (FORM_CONFIG.redeem_method === 'qr') qr = 'preview';
                if (prize.expires_at) expires = prize.expires_at + 'T14:59:59.999Z';
                else if (typeof prize.expires_in_days === 'number') expires = new Date(now.getTime() + (prize.expires_in_days + 1) * 86400000).toISOString();
            }
            var entry = { id: 'preview', status: prize ? 'drawn' : 'lost', is_win: !!prize && !consolation, is_consolation: consolation, prize_id: prize ? prize.id : null, prize_name: prize ? prize.name : null, redeem_code: code, qr_token: qr, expires_at: expires, entered_at: now.toISOString() };
            // プレビューでは複数回参加できる設定なら「再度抽選する」ボタンを見せる
            var previewRemaining = FORM_CONFIG.entry_rules.limit === 'once' ? 0 : 1;
            return { entry: entry, prize: prize, message_text: renderTemplate(prize ? FORM_CONFIG.messages.win_text : FORM_CONFIG.messages.lose_text, entry, prize), second_message: null, is_existing: false, remaining_entries: previewRemaining };
        }
        function renderTemplate(template, entry, prize) {
            var values = {
                '{抽選名}': FORM_CONFIG.title,
                '{賞品名}': prize ? (prize.description ? prize.name + '「' + prize.description + '」' : prize.name) : '',
                '{引換コード}': entry && entry.redeem_code ? entry.redeem_code : '',
                '{有効期限}': entry ? formatDateJst(entry.expires_at) : '',
                '{店舗名}': FORM_CONFIG.store_name,
                '{LINE名}': state.displayName || '',
                '{抽選日}': FORM_CONFIG.deferred ? formatDateJst(FORM_CONFIG.deferred.draw_scheduled_at) : ''
            };
            var keys = Object.keys(values);
            var out = [];
            var lines = String(template || '').split('\\n');
            for (var i = 0; i < lines.length; i++) {
                var line = lines[i];
                var used = keys.filter(function (k) { return line.indexOf(k) !== -1; });
                if (used.length > 0 && used.every(function (k) { return !values[k]; })) continue;
                for (var j = 0; j < used.length; j++) line = line.split(used[j]).join(values[used[j]]);
                out.push(line);
            }
            return out.join('\\n').trim();
        }`;
  }

  private generateAnimationJS(): string {
    return `
        // 結果を受け取ってから演出を開始する。演出が終わったら showResult()
        function beginReveal(result) {
            state.result = result;
            state.revealed = false;
            showFooter(false);
            scrollToStage();
            var anim = FORM_CONFIG.presentation.animation;
            var isEntry = result.entry.status === 'entered';
            if (REDUCED_MOTION || isEntry) { revealNow(); return; }
            if (anim === 'gacha') startGacha();
            else if (anim === 'omikuji') startOmikuji();
            else if (anim === 'roulette') startRoulette();
            else if (anim === 'simple') startDrum();
            else startScratch();
        }
        function revealNow() {
            if (state.revealed) return;
            state.revealed = true;
            var hint = $('stageHint');
            if (hint) hint.textContent = '';
            showResult(state.result, { existing: false, canRetry: false });
        }
        function resultLabel(result) {
            if (!result || !result.entry) return '？';
            if (result.entry.status === 'entered') return '応募完了';
            if (result.prize) return result.prize.name;
            return 'はずれ';
        }

        // ---- スクラッチ ----
        // スクラッチ: 全体の 4 割が削れたら開く（横に大きく 1 回こするとおよそ 4 割）。削る太さ（半径）は枠の高さの 22%（最低 26px）
        var SCRATCH_REVEAL_RATIO = 0.4;
        var SCRATCH_BRUSH_RATIO = 0.22;
        var SCRATCH_BRUSH_MIN = 26;
        function startScratch() {
            var under = $('scratchUnder');
            var canvas = $('scratchCanvas');
            var cover = $('scratchCover');
            var hint = $('stageHint');
            if (!under || !canvas || !cover) { revealNow(); return; }
            var color = state.result.prize ? rankColor(state.result.prize) : '#6b7280';
            under.innerHTML = '<span class="scratch-under-text" style="color:' + color + '">' + escapeHtml(resultLabel(state.result)) + '</span>';
            if (hint) hint.textContent = '指でこすって結果を見てね';
            var rect = cover.getBoundingClientRect();
            var dpr = window.devicePixelRatio || 1;
            canvas.width = Math.max(1, Math.floor(rect.width * dpr));
            canvas.height = Math.max(1, Math.floor(rect.height * dpr));
            canvas.style.width = rect.width + 'px';
            canvas.style.height = rect.height + 'px';
            var ctx = canvas.getContext('2d');
            ctx.scale(dpr, dpr);
            var style = FORM_CONFIG.presentation.scratch_style;
            var g = ctx.createLinearGradient(0, 0, rect.width, rect.height);
            if (style === 'gold') { g.addColorStop(0, '#f6e27a'); g.addColorStop(0.5, '#d4af37'); g.addColorStop(1, '#b8860b'); }
            else { g.addColorStop(0, '#e6e6e6'); g.addColorStop(0.5, '#b8b8b8'); g.addColorStop(1, '#d9d9d9'); }
            ctx.fillStyle = g;
            ctx.fillRect(0, 0, rect.width, rect.height);
            if (style === 'image' && FORM_CONFIG.presentation.scratch_image_url) {
                var img = new Image();
                img.crossOrigin = 'anonymous';
                img.onload = function () { try { ctx.drawImage(img, 0, 0, rect.width, rect.height); } catch (e) {} };
                img.src = FORM_CONFIG.presentation.scratch_image_url;
            }
            ctx.fillStyle = 'rgba(0,0,0,0.35)';
            ctx.font = 'bold 22px Poppins, sans-serif';
            ctx.textAlign = 'center';
            ctx.fillText('SCRATCH', rect.width / 2, rect.height / 2 + 8);
            cover.classList.add('hidden');
            canvas.classList.remove('hidden');
            ctx.globalCompositeOperation = 'destination-out';
            // 削る太さは枠の高さに合わせる（指 2〜3 往復で開く）。速くこすっても点々にならないよう、前の位置から線でつなぐ
            var BRUSH = Math.max(SCRATCH_BRUSH_MIN, rect.height * SCRATCH_BRUSH_RATIO);
            ctx.lineCap = 'round';
            ctx.lineJoin = 'round';
            ctx.lineWidth = BRUSH * 2;
            var scratching = false, moves = 0, last = null, finished = false;
            function pos(ev) {
                var r = canvas.getBoundingClientRect();
                var t = ev.touches ? ev.touches[0] : ev;
                return { x: t.clientX - r.left, y: t.clientY - r.top };
            }
            function scratchAt(p) {
                ctx.beginPath();
                if (last) {
                    ctx.moveTo(last.x, last.y);
                    ctx.lineTo(p.x, p.y);
                    ctx.stroke();
                } else {
                    ctx.arc(p.x, p.y, BRUSH, 0, Math.PI * 2);
                    ctx.fill();
                }
                last = p;
                moves++;
                if (moves % 3 === 0 && clearedRatio() >= SCRATCH_REVEAL_RATIO) finishScratch();
            }
            function clearedRatio() {
                try {
                    var data = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
                    var cleared = 0, total = data.length / 4;
                    for (var i = 3; i < data.length; i += 4 * 4) if (data[i] === 0) cleared++;
                    return cleared / (total / 4);
                } catch (e) { return 1; }
            }
            function finishScratch() {
                if (finished) return;
                finished = true;
                canvas.style.transition = 'opacity .4s';
                canvas.style.opacity = '0';
                setTimeout(revealNow, 350);
            }
            function down(ev) { scratching = true; last = null; scratchAt(pos(ev)); ev.preventDefault(); }
            function move(ev) { if (!scratching) return; scratchAt(pos(ev)); ev.preventDefault(); }
            // 指を離したときにも判定する（こすり終わりで開く）
            function up() { if (!scratching) return; scratching = false; last = null; if (clearedRatio() >= SCRATCH_REVEAL_RATIO) finishScratch(); }
            canvas.addEventListener('touchstart', down, { passive: false });
            canvas.addEventListener('touchmove', move, { passive: false });
            canvas.addEventListener('touchend', up);
            canvas.addEventListener('mousedown', down);
            canvas.addEventListener('mousemove', move);
            window.addEventListener('mouseup', up);
            // 削らずに 12 秒経ったら自動で開ける（操作に迷った人向け）
            setTimeout(function () { if (!state.revealed) finishScratch(); }, 12000);
        }

        // ---- ガチャ ----
        // ハンドルを回す → 本体が揺れる → カプセルが取り出し口から転がり出る → タップで手前に来て震え、光と一緒に開く
        function startGacha() {
            var gacha = $('gacha'), lever = $('gachaLever'), capsule = $('gachaCapsule'), hint = $('stageHint');
            if (!gacha || !capsule) { revealNow(); return; }
            if (hint) hint.textContent = 'ハンドルをタップして回そう！';
            gacha.classList.add('armed');
            var pulled = false, opened = false;
            function open() {
                if (opened) return;
                opened = true;
                if (hint) hint.textContent = '';
                capsule.classList.remove('ready');
                capsule.classList.add('rattle');
                setTimeout(function () {
                    capsule.classList.remove('rattle');
                    capsule.classList.add('open');
                    gacha.classList.add('burst');
                    setTimeout(revealNow, REDUCED_MOTION ? 200 : 750);
                }, REDUCED_MOTION ? 0 : 650);
            }
            function pull() {
                if (pulled) return;
                pulled = true;
                gacha.classList.remove('armed');
                gacha.classList.add('turning');
                if (hint) hint.textContent = 'ガチャガチャ…';
                setTimeout(function () {
                    gacha.classList.remove('turning');
                    capsule.style.setProperty('--cap', state.result.prize ? rankColor(state.result.prize) : '#9ca3af');
                    capsule.classList.remove('hidden');
                    capsule.classList.add('drop');
                    setTimeout(function () {
                        if (opened) return;
                        capsule.classList.add('ready');
                        if (hint) hint.textContent = 'カプセルをタップして開けよう';
                    }, REDUCED_MOTION ? 0 : 900);
                    capsule.addEventListener('click', function (ev) { ev.stopPropagation(); open(); });
                    setTimeout(open, 8000);
                }, REDUCED_MOTION ? 200 : 1500);
            }
            if (lever) lever.addEventListener('click', pull);
            gacha.addEventListener('click', pull);
            setTimeout(function () { if (!pulled) pull(); }, 6000);
        }

        // ---- おみくじ ----
        // 筒をタップ（1 回だけ）→ カラカラ振る → 逆さにしてトントン → 棒が 1 本出る → 棒の文字（等級）と、その下に商品名
        var OMIKUJI_SHAKE_MS = 1300;
        var OMIKUJI_POUR_MS = 1500;
        var OMIKUJI_SHOW_MS = 2000;
        function omikujiStickLabel(result) {
            if (!result || !result.prize) return { num: '', text: 'はずれ' };
            if (result.entry && result.entry.is_consolation) return { num: '', text: '残念賞' };
            var idx = -1;
            for (var i = 0; i < FORM_CONFIG.prizes.length; i++) if (FORM_CONFIG.prizes[i].id === result.prize.id) idx = i;
            if (idx < 0) return { num: '', text: '当たり' };
            return { num: String(idx + 1), text: '等' };
        }
        function startOmikuji() {
            var omikuji = $('omikuji'), box = $('omikujiBox'), stickText = $('omikujiStickText'), prizeEl = $('omikujiPrize'), hint = $('stageHint');
            if (!omikuji || !box || !stickText) { revealNow(); return; }
            // もう一度抽選するときのために、前の状態を消してから始める
            omikuji.classList.remove('shaking', 'pouring', 'shown', 'win');
            stickText.innerHTML = '';
            if (prizeEl) prizeEl.textContent = '';
            void omikuji.offsetWidth;
            omikuji.classList.add('armed');
            if (hint) hint.textContent = 'おみくじ筒をタップして振ろう！';
            var result = state.result;
            var started = false;
            function shake() {
                if (started) return;
                started = true;
                omikuji.onclick = null;
                omikuji.classList.remove('armed');
                omikuji.classList.add('shaking');
                if (hint) hint.textContent = 'カラカラ…';
                setTimeout(function () {
                    var label = omikujiStickLabel(result);
                    var color = result.prize ? rankColor(result.prize) : '#9ca3af';
                    // 棒の文字は 1 文字ずつ縦に積む（数字は 2 桁でも 1 マス）
                    var stickHtml = label.num ? '<span class="ch' + (label.num.length > 1 ? ' num2' : '') + '">' + escapeHtml(label.num) + '</span>' : '';
                    var stickChars = Array.from(label.text);
                    for (var ci = 0; ci < stickChars.length; ci++) stickHtml += '<span class="ch">' + escapeHtml(stickChars[ci]) + '</span>';
                    stickText.innerHTML = stickHtml;
                    omikuji.style.setProperty('--rank', color);
                    if (prizeEl) prizeEl.textContent = result.prize ? result.prize.name : '';
                    omikuji.classList.remove('shaking');
                    omikuji.classList.add('pouring');
                    if (hint) hint.textContent = '';
                    setTimeout(function () {
                        if (result.prize) omikuji.classList.add('win');
                        omikuji.classList.add('shown');
                        setTimeout(revealNow, OMIKUJI_SHOW_MS);
                    }, OMIKUJI_POUR_MS);
                }, OMIKUJI_SHAKE_MS);
            }
            omikuji.onclick = shake;
            // タップしないまま 6 秒たったら自動で始める（操作に迷った人向け）
            setTimeout(shake, 6000);
        }

        // ---- ルーレット ----
        // 円盤の区切り = 賞品（上から順）+ はずれ（残念賞があれば残念賞。はずれ 0% で残念賞も無ければ出さない）。
        // どの区切りも同じ大きさ（当たりやすさは見た目に出さない）。結果はサーバーが決めていて、当たった区切りのまん中あたりで止める
        var ROULETTE_COLORS = ['#f59e0b', '#ef4444', '#3b82f6', '#10b981', '#8b5cf6', '#ec4899', '#14b8a6', '#f97316'];
        var ROULETTE_SPIN_MS = 4600;
        var rouletteAngle = 0;
        function rouletteSegments() {
            var segs = [];
            var prizes = FORM_CONFIG.prizes || [];
            for (var i = 0; i < prizes.length; i++) segs.push({ id: prizes[i].id, name: prizes[i].name || '', kind: 'prize', color: ROULETTE_COLORS[i % ROULETTE_COLORS.length] });
            var adv = FORM_CONFIG.advanced || {};
            if (FORM_CONFIG.consolation_prize) segs.push({ id: FORM_CONFIG.consolation_prize.id, name: '残念賞', kind: 'lose', color: '#9ca3af' });
            else if (!adv.no_lose) segs.push({ id: '', name: 'はずれ', kind: 'lose', color: '#9ca3af' });
            return segs;
        }
        function rouletteLabel(seg, index, count) {
            if (seg.kind === 'lose') return seg.name;
            var max = count <= 4 ? 7 : count <= 6 ? 5 : count <= 8 ? 4 : 0;
            if (max === 0) return String(index + 1) + '等';
            var chars = Array.from(seg.name);
            return chars.length > max ? chars.slice(0, max - 1).join('') + '…' : seg.name;
        }
        function rouletteTargetIndex(result, segs) {
            var isPrize = !!(result && result.prize) && !(result.entry && result.entry.is_consolation);
            for (var i = 0; i < segs.length; i++) {
                if (isPrize && segs[i].kind === 'prize' && segs[i].id === result.prize.id) return i;
                if (!isPrize && segs[i].kind === 'lose') return i;
            }
            return -1;
        }
        function buildRoulette() {
            var wheel = $('rouletteWheel');
            if (!wheel) return;
            var segs = rouletteSegments();
            var n = segs.length;
            if (n === 0) return;
            var step = 360 / n;
            var stops = [];
            var html = '';
            for (var i = 0; i < n; i++) {
                stops.push(segs[i].color + ' ' + (i * step) + 'deg ' + ((i + 1) * step) + 'deg');
                var mid = i * step + step / 2;
                html += '<span class="roulette-label" style="transform: rotate(' + mid + 'deg) translateY(-92px);"><b>' + escapeHtml(rouletteLabel(segs[i], i, n)) + '</b></span>';
                if (n > 1) html += '<i class="roulette-line" style="transform: rotate(' + (i * step) + 'deg);"></i>';
            }
            wheel.style.background = n === 1 ? segs[0].color : 'conic-gradient(' + stops.join(', ') + ')';
            wheel.innerHTML = html;
        }
        function startRoulette() {
            var box = $('roulette'), wheel = $('rouletteWheel'), hint = $('stageHint');
            var segs = rouletteSegments();
            var result = state.result;
            var target = rouletteTargetIndex(result, segs);
            if (!box || !wheel || target < 0) { revealNow(); return; }
            // もう一度抽選するときのために、前の状態を消してから始める
            box.classList.remove('spinning', 'stopped', 'win');
            box.classList.add('armed');
            if (hint) hint.textContent = 'ルーレットをタップして回そう！';
            var started = false;
            function spin() {
                if (started) return;
                started = true;
                box.onclick = null;
                box.classList.remove('armed');
                box.classList.add('spinning');
                if (hint) hint.textContent = '';
                var step = 360 / segs.length;
                // 針は真上。区切りのまん中から、区切りの幅の 3 割までずらして止める（毎回同じ位置に止まらないように）
                var offset = (Math.random() - 0.5) * step * 0.6;
                var stopAt = 360 - (target * step + step / 2 + offset);
                var base = Math.ceil(rouletteAngle / 360) * 360;
                rouletteAngle = base + 360 * 6 + stopAt;
                wheel.style.transform = 'rotate(' + rouletteAngle + 'deg)';
                setTimeout(function () {
                    box.classList.remove('spinning');
                    box.classList.add('stopped');
                    if (result.prize && !(result.entry && result.entry.is_consolation)) box.classList.add('win');
                    if (hint) hint.textContent = resultLabel(result);
                    setTimeout(revealNow, 1100);
                }, ROULETTE_SPIN_MS);
            }
            box.onclick = spin;
            // タップしないまま 6 秒たったら自動で回す（操作に迷った人向け）
            setTimeout(spin, 6000);
        }
        if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', buildRoulette);
        else buildRoulette();

        // ---- シンプル（ドラムロール） ----
        function startDrum() {
            var text = $('drumText'), drum = $('drum'), hint = $('stageHint');
            if (!text) { revealNow(); return; }
            var names = FORM_CONFIG.prizes.map(function (p) { return p.name; });
            names.push('はずれ');
            if (hint) hint.textContent = '';
            if (drum) drum.classList.add('rolling');
            var i = 0, delay = 60, elapsed = 0, total = 1800;
            function tick() {
                text.textContent = names[i++ % names.length];
                elapsed += delay;
                if (elapsed >= total) {
                    text.textContent = resultLabel(state.result);
                    text.style.color = state.result.prize ? rankColor(state.result.prize) : '#ffffff';
                    if (drum) drum.classList.remove('rolling');
                    setTimeout(revealNow, 500);
                    return;
                }
                delay = Math.min(260, delay * 1.08);
                setTimeout(tick, delay);
            }
            tick();
        }

        function launchConfetti() {
            if (!FORM_CONFIG.presentation.confetti || REDUCED_MOTION) return;
            var layer = $('confettiLayer');
            if (!layer) return;
            var colors = ['#f94144', '#f3722c', '#f9c74f', '#90be6d', '#43aa8b', '#577590', '#d4af37'];
            for (var i = 0; i < 90; i++) {
                var el = document.createElement('i');
                el.style.left = Math.random() * 100 + '%';
                el.style.background = colors[i % colors.length];
                el.style.animationDelay = (Math.random() * 0.8) + 's';
                el.style.animationDuration = (2 + Math.random() * 1.5) + 's';
                el.style.transform = 'rotate(' + Math.random() * 360 + 'deg)';
                layer.appendChild(el);
            }
            setTimeout(function () { layer.innerHTML = ''; }, 4000);
        }`;
  }

  private generateResultJS(): string {
    return `
        function showResult(result, opts) {
            state.result = result;
            opts = opts || {};
            var entry = result.entry;
            var prize = result.prize || findPrize(entry.prize_id);
            var panel = $('resultPanel');
            if (!panel) return;
            var pres = FORM_CONFIG.presentation;
            // 仮当選（provisional）は確定するまでお客様には「応募済み」として見せる
            var isEntry = entry.status === 'entered' || entry.status === 'provisional';
            var isWin = !isEntry && !!prize;
            var html = '';
            if (isEntry) {
                var complete = FORM_CONFIG.deferred && FORM_CONFIG.deferred.entry_complete_text ? FORM_CONFIG.deferred.entry_complete_text : '応募を受け付けました';
                var drawDate = FORM_CONFIG.deferred ? formatDateJst(FORM_CONFIG.deferred.draw_scheduled_at) : '';
                html += '<h2 class="result-title">応募を受け付けました</h2>';
                html += '<div class="result-card" style="--rank:' + (rankColor(null)) + '">';
                html += '<div class="result-body"><p class="result-text">' + escapeHtml(complete).replace(/\\n/g, '<br>') + '</p>';
                if (drawDate) html += '<div class="result-row"><span>抽選日</span><strong>' + escapeHtml(drawDate) + '</strong></div>';
                html += '<div class="result-row"><span>応募日時</span><strong>' + escapeHtml(formatDateJst(entry.entered_at)) + '</strong></div></div></div>';
            } else if (isWin) {
                var color = rankColor(prize);
                html += '<h2 class="result-title win">' + escapeHtml(entry.is_consolation ? '残念賞をプレゼント！' : pres.win_title) + '</h2>';
                html += '<div class="result-card" style="--rank:' + color + '">';
                if (prize.image_url) html += '<img class="result-image" src="' + escapeHtml(prize.image_url) + '" alt="">';
                html += '<div class="result-body">';
                html += '<div class="result-prize" style="color:' + color + '">' + escapeHtml(prize.name) + (entry.is_consolation ? ' <small>残念賞</small>' : '') + '</div>';
                if (prize.description) html += '<div class="result-desc">' + escapeHtml(prize.description) + '</div>';
                html += '<hr class="result-sep">';
                if (FORM_CONFIG.redeem_method === 'qr' && entry.qr_token) {
                    if (entry.qr_token === 'preview') html += '<div class="result-qr preview-qr">QR</div>';
                    else html += '<div class="result-qr-wrap"><img class="result-qr" src="' + window.location.origin + '/api/lotteries/qr/' + encodeURIComponent(entry.qr_token) + '.png" alt="引換用 QR コード"></div>';
                    html += '<div class="result-label">スキャンできない場合はこちら</div>';
                }
                if (entry.redeem_code) {
                    html += '<div class="result-label">引換コード</div>';
                    html += '<button type="button" class="result-code" onclick="copyCode(this)" data-code="' + escapeHtml(entry.redeem_code) + '">' + escapeHtml(entry.redeem_code) + '</button>';
                }
                var exp = formatDateJst(entry.expires_at);
                var isRedeemed = entry.status === 'redeemed';
                // 使える日の開始（賞品の設定）: まだ使えない当選には、いつから使えるかを出す
                var validFrom = result.valid_from ? formatDateJst(result.valid_from) : '';
                var notYet = !isRedeemed && result.is_before_valid_from === true && !!validFrom;
                if (notYet) html += '<div class="result-row"><span>ご利用開始</span><strong>' + escapeHtml(validFrom) + ' から</strong></div>';
                if (exp) html += '<div class="result-row"><span>有効期限</span><strong>' + escapeHtml(exp) + '</strong></div>';
                var isExpired = !isRedeemed && !!result.is_expired;
                if (isRedeemed) {
                    html += '<div class="result-used"><span class="result-used-mark">✓</span>この賞品は使用済みです' + (entry.redeemed_at ? '<small>' + escapeHtml(formatDateJst(entry.redeemed_at)) + ' に使用</small>' : '') + '</div>';
                } else if (isExpired) {
                    html += '<div class="result-used expired">有効期限が切れています</div>';
                } else {
                    html += '<p class="result-note">' + escapeHtml(prize.redeem_note || '店頭でこの画面をご提示ください') + '</p>';
                    if (notYet) {
                        html += '<p class="redeem-hint" id="validFromNote">この賞品は ' + escapeHtml(validFrom) + ' からご利用いただけます</p>';
                    } else if (pres.allow_self_redeem !== false && entry.id) {
                        html += '<button type="button" class="redeem-button" id="selfRedeemButton" onclick="openRedeemConfirm()">この賞品を使用済みにする</button>';
                        html += '<p class="redeem-hint">店頭でスタッフに確認してもらってから押してください。一度使用済みにすると元に戻せません</p>';
                    }
                }
                html += '</div></div>';
            } else {
                html += '<div class="result-lose-icon" aria-hidden="true">🍀</div>';
                html += '<h2 class="result-title lose">' + escapeHtml(pres.lose_title) + '</h2>';
                html += '<p class="result-text">' + escapeHtml(pres.lose_message || '次回のご来店をお待ちしております').replace(/\\n/g, '<br>') + '</p>';
            }
            if (opts.existing) {
                html += '<p class="result-existing">' + (isEntry ? '応募済みです' : 'こちらは前回の結果です') + '（' + escapeHtml(formatDateJst(entry.entered_at)) + '）</p>';
            }
            // 新しい当選は当選一覧にも即反映（サーバーからの再取得で上書きされる）
            if (isWin && !opts.existing && entry.id && entry.id !== 'preview') {
                var dup = false;
                for (var wi = 0; wi < state.wins.length; wi++) if (state.wins[wi].entry && state.wins[wi].entry.id === entry.id) dup = true;
                if (!dup) state.wins.unshift(result);
                renderWinsBar();
            }
            // 再度抽選できるか: 即時抽選で、サーバーが返した残り回数が 1 以上（参加回数「期間中 N 回」で N ≥ 2 など）
            var remaining = typeof result.remaining_entries === 'number' ? result.remaining_entries : null;
            var canRetry = !isEntry && FORM_CONFIG.lottery_type === 'instant' && opts.canRetry !== false && remaining !== null && remaining > 0;
            // 自動で送る設定のとき、いま出たばかりの結果は自動でトークに送る（ボタンは出さない。送れなかったときだけ出す）
            var autoSend = FORM_CONFIG.auto_send === true && !opts.existing;
            if (autoSend) html += '<p class="result-auto-send" id="autoSendNote" aria-live="polite"></p>';
            html += '<div class="result-actions" id="resultActions">';
            if (!autoSend && (!opts.existing || !result.__sent)) {
                html += sendButtonHtml();
            }
            if (canRetry) {
                html += '<button type="button" class="secondary-button" onclick="retryDraw()">再度抽選する' + (remaining !== null ? '<small>あと ' + remaining + ' 回</small>' : '') + '</button>';
            }
            if (state.wins.length > 0) {
                html += '<button type="button" class="secondary-button wins-button" onclick="openWinsList()">あなたが当選した一覧（' + state.wins.length + '件）</button>';
            }
            html += '</div>';
            panel.innerHTML = html;
            panel.classList.remove('hidden');
            panel.classList.toggle('is-redeemed', entry.status === 'redeemed');
            var stageInner = $('stageInner');
            if (stageInner && !opts.existing) stageInner.classList.add('done');
            var qsec = $('questionsSection');
            if (qsec) qsec.classList.add('hidden');
            showFooter(false);
            setBusy(false);
            if (isWin && !entry.is_consolation && !opts.existing) launchConfetti();
            if (!opts.existing || opts.canRetry === false || opts.fromList) {
                setTimeout(function () { if (panel.scrollIntoView) panel.scrollIntoView({ behavior: REDUCED_MOTION ? 'auto' : 'smooth', block: 'start' }); }, 100);
            }
            if (autoSend) autoSendResult(result);
            // 抽選直後は在庫と当選一覧をサーバーの最新に合わせる
            if (!opts.existing && !IS_PREVIEW) { refreshStock(); loadMyWins(); }
        }
        // ---- お客様自身の「使用済みにする」 ----
        function openRedeemConfirm() {
            if ($('redeemConfirm')) return;
            var dlg = document.createElement('div');
            dlg.id = 'redeemConfirm';
            dlg.className = 'confirm-overlay';
            dlg.setAttribute('role', 'dialog');
            dlg.setAttribute('aria-modal', 'true');
            dlg.innerHTML =
                '<div class="confirm-card">' +
                    '<h3>使用済みにしますか？</h3>' +
                    '<p>この操作は取り消せません。店頭でスタッフに確認してもらってから「はい」を押してください。</p>' +
                    '<div class="confirm-actions">' +
                        '<button type="button" class="confirm-no" onclick="closeRedeemConfirm()">いいえ</button>' +
                        '<button type="button" class="confirm-yes" id="redeemYes" onclick="confirmSelfRedeem()">はい</button>' +
                    '</div>' +
                '</div>';
            document.body.appendChild(dlg);
        }
        function closeRedeemConfirm() {
            var dlg = $('redeemConfirm');
            if (dlg) dlg.remove();
        }
        async function confirmSelfRedeem() {
            var result = state.result;
            if (!result || !result.entry) { closeRedeemConfirm(); return; }
            var yes = $('redeemYes');
            if (yes) { yes.disabled = true; yes.textContent = '処理中...'; }
            if (IS_PREVIEW) {
                closeRedeemConfirm();
                showResult(Object.assign({}, result, { entry: Object.assign({}, result.entry, { status: 'redeemed', redeemed_at: new Date().toISOString() }) }), { existing: true, canRetry: false });
                return;
            }
            try {
                var res = await fetch(window.location.origin + '/api/lotteries/' + encodeURIComponent(FORM_CONFIG.form_id) + '/my-result', {
                    method: 'PATCH',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify(authBody({ redeem: true, entry_id: result.entry.id }))
                });
                var json = null;
                try { json = await res.json(); } catch (e) {}
                closeRedeemConfirm();
                if (!res.ok || !json || !json.result) {
                    alert((json && json.error) || '使用済みにできませんでした。時間をおいて再度お試しください');
                    return;
                }
                showResult(json.result, { existing: true, canRetry: false });
                loadMyWins();
            } catch (err) {
                console.error('self redeem failed', err);
                closeRedeemConfirm();
                alert('通信に失敗しました。電波の良い場所で再度お試しください');
            }
        }

        function retryDraw() {
            refreshStock();
            var panel = $('resultPanel');
            if (panel) { panel.classList.add('hidden'); panel.innerHTML = ''; }
            var qsec = $('questionsSection');
            if (qsec) qsec.classList.remove('hidden');
            var stageInner = $('stageInner');
            if (stageInner) stageInner.classList.remove('done');
            showFooter(true);
            window.scrollTo({ top: 0, behavior: REDUCED_MOTION ? 'auto' : 'smooth' });
        }
        function copyCode(btn) {
            var code = btn.dataset.code;
            if (!code || !navigator.clipboard) return;
            navigator.clipboard.writeText(code).then(function () {
                var original = btn.textContent;
                btn.textContent = 'コピーしました';
                setTimeout(function () { btn.textContent = original; }, 1200);
            }).catch(function () {});
        }
        function sendButtonHtml() {
            return '<button type="button" class="submit-button" id="sendButton" onclick="sendResult()">' + (IS_PREVIEW ? 'LINE に結果を送る（プレビュー）' : 'LINE に結果を送る') + '</button>';
        }
        function resultMessages(result) {
            var messages = [{ type: 'text', text: result.message_text }];
            if (result.second_message && result.second_message.text) messages.push({ type: 'text', text: result.second_message.text });
            return messages;
        }
        // ---- 抽選を行ったら自動的に結果をチャットに送信する ----
        // 結果の画面は閉じない（お客様が結果を見られるように）。同じ結果は 1 回だけ送る。
        // 送れなかったとき（LINE の外で開いている・送信の失敗）は「LINE に結果を送る」ボタンを出して、手で送れるようにする
        var autoSentIds = {};
        function setAutoSendNote(text, isError) {
            var note = $('autoSendNote');
            if (!note) return;
            note.textContent = text;
            note.classList.toggle('is-error', !!isError);
        }
        function showSendFallback() {
            var actions = $('resultActions');
            if (actions && !$('sendButton')) actions.insertAdjacentHTML('afterbegin', sendButtonHtml());
            setAutoSendNote('結果を自動で送信できませんでした。下のボタンから送信してください。', true);
        }
        async function autoSendResult(result) {
            if (!result || !result.entry) return;
            if (IS_PREVIEW) {
                setAutoSendNote('（プレビュー）実際のフォームでは、ここで結果が自動で LINE のトークに送信されます。', false);
                return;
            }
            var key = String(result.entry.id || '');
            if (autoSentIds[key]) return;
            autoSentIds[key] = true;
            if (isOutsideLineClient()) { showSendFallback(); return; }
            setAutoSendNote('結果を LINE のトークに送信しています…', false);
            try {
                await liff.sendMessages(resultMessages(result));
                result.__sent = true;
                await markMessageSent();
                setAutoSendNote('結果を LINE のトークに送信しました。', false);
            } catch (err) {
                console.error('auto sendMessages failed', err);
                showSendFallback();
            }
        }
        async function sendResult() {
            var result = state.result;
            if (!result) return;
            var messages = resultMessages(result);
            if (IS_PREVIEW) {
                alert('（プレビュー）LINE に送る内容:\\n\\n' + messages.map(function (m) { return m.text; }).join('\\n\\n---\\n\\n'));
                return;
            }
            var btn = $('sendButton');
            if (btn) btn.disabled = true;
            if (isOutsideLineClient()) {
                alert('LINE アプリ内から開いてください。');
                if (btn) btn.disabled = false;
                return;
            }
            try {
                await liff.sendMessages(messages);
                await markMessageSent();
                alert('抽選結果を LINE に送信しました。');
                liff.closeWindow();
            } catch (err) {
                console.error('sendMessages failed', err);
                var errText = String((err && err.message) || err);
                if (/access[_ ]?token|login first|expired|unauthorized|401|403/i.test(errText)) {
                    saveLocal(STORAGE_KEY + '_pendingMessage', { messages: messages, savedAt: Date.now() });
                    try { liff.logout(); } catch (e) {}
                    liff.login({ redirectUri: window.location.href });
                    return;
                }
                alert('抽選結果は保存されています。\\n（LINE トークへの送信に失敗しました。この画面をスクリーンショットで保存してください）');
                if (btn) btn.disabled = false;
            }
        }
        async function markMessageSent() {
            try {
                await fetch(window.location.origin + '/api/lotteries/' + encodeURIComponent(FORM_CONFIG.form_id) + '/my-result', {
                    method: 'PATCH',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify(authBody({ message_sent: true }))
                });
            } catch (e) {}
        }
        async function trySendPendingMessage() {
            var pending = loadLocal(STORAGE_KEY + '_pendingMessage');
            if (!pending || !Array.isArray(pending.messages) || pending.messages.length === 0) return;
            saveLocal(STORAGE_KEY + '_pendingMessage', null);
            if (typeof pending.savedAt !== 'number' || Date.now() - pending.savedAt > 15 * 60 * 1000) return;
            if (isOutsideLineClient()) return;
            try {
                await liff.sendMessages(pending.messages);
                await markMessageSent();
                alert('抽選結果を LINE に送信しました。');
                liff.closeWindow();
            } catch (err) {
                console.error('pending resend failed', err);
            }
        }`;
  }

  private generateStockAndWinsJS(): string {
    return `
        // ---- 在庫の最新化（静的 HTML の「残り N」はデプロイ時の値なので、サーバーから現在値を取り直す） ----
        async function refreshStock() {
            if (IS_PREVIEW) return;
            try {
                var res = await fetch(window.location.origin + '/api/lotteries/' + encodeURIComponent(FORM_CONFIG.form_id) + '/stock', { cache: 'no-store' });
                if (!res.ok) return;
                var json = await res.json();
                if (!json || !Array.isArray(json.prizes)) return;
                for (var i = 0; i < json.prizes.length; i++) applyStock(json.prizes[i]);
                if (json.odds) applyOdds(json.odds);
                if (json.all_sold_out && json.closed_message) showClosed(json.closed_message);
            } catch (e) { console.warn('stock refresh failed', e); }
        }
        // 現在の当選確率（在庫切れの再配分 / はずれ 0% で設定値から変わっていれば「現在 X%」と表示）
        function applyOdds(odds) {
            var els = document.querySelectorAll('.prize-prob');
            for (var i = 0; i < els.length; i++) {
                var el = els[i];
                var id = el.dataset ? el.dataset.prizeProb : null;
                if (!id || !odds.prizes || typeof odds.prizes[id] !== 'number') continue;
                el.textContent = (odds.changed ? '現在 ' : '') + odds.prizes[id] + '%';
                el.classList.toggle('changed', !!odds.changed);
            }
            var lose = $('loseNoteValue');
            if (lose && typeof odds.lose === 'number') {
                lose.textContent = String(odds.lose);
                var note = $('loseNote');
                if (note) note.classList.toggle('changed', !!odds.changed);
            }
        }
        // はずれ 0% で全賞品の在庫が尽きた: 案内を出して抽選ボタンを隠す（当選一覧は見られる）
        var FORM_CONFIG_CLOSED_MESSAGE = '賞品がなくなったので抽選は終了いたしました。';
        function showClosed(message) {
            state.closed = true;
            FORM_CONFIG_CLOSED_MESSAGE = message || FORM_CONFIG_CLOSED_MESSAGE;
            var banner = $('closedBanner');
            if (banner) { banner.textContent = FORM_CONFIG_CLOSED_MESSAGE; banner.classList.remove('hidden'); }
            var hint = $('stageHint');
            if (hint) hint.textContent = FORM_CONFIG_CLOSED_MESSAGE;
            showFooter(false);
        }
        function applyStock(p) {
            if (!p || !p.id) return;
            var all = document.querySelectorAll('.prize-stock');
            for (var i = 0; i < all.length; i++) {
                var el = all[i];
                if (!el.dataset || el.dataset.prizeStock !== p.id) continue;
                if (FORM_CONFIG.lottery_type === 'deferred') {
                    if (typeof p.stock === 'number') el.textContent = p.stock + '名';
                    continue;
                }
                if (typeof p.remaining !== 'number') { el.textContent = ''; el.classList.remove('sold-out'); continue; }
                el.textContent = p.remaining > 0 ? '残り' + p.remaining : '在庫なし';
                el.classList.toggle('sold-out', p.remaining <= 0);
                el.setAttribute('data-stock', String(p.remaining));
            }
        }
        // ---- あなたが当選した一覧 ----
        async function loadMyWins() {
            if (IS_PREVIEW || !state.idToken && !state.lineUserId) return;
            try {
                var url = window.location.origin + '/api/lotteries/' + encodeURIComponent(FORM_CONFIG.form_id) + '/my-entries?id_token=' + encodeURIComponent(state.idToken || '')
                    + (state.lineUserId ? '&line_user_id=' + encodeURIComponent(state.lineUserId) : '');
                var res = await fetch(url, { cache: 'no-store' });
                if (!res.ok) return;
                var json = await res.json();
                if (json && Array.isArray(json.wins)) {
                    state.wins = json.wins;
                    renderWinsBar();
                    var modal = $('winsModal');
                    if (modal && !modal.classList.contains('hidden')) renderWinsList();
                }
            } catch (e) { console.warn('my-entries failed', e); }
        }
        function renderWinsBar() {
            var bar = $('myWinsBar');
            var count = $('myWinsCount');
            if (!bar) return;
            bar.classList.toggle('hidden', state.wins.length === 0);
            if (count) count.textContent = state.wins.length > 0 ? '（' + state.wins.length + '件）' : '';
        }
        function winStatusLabel(win) {
            var e = win.entry || {};
            if (e.status === 'redeemed') return { text: '使用済み', cls: 'used' };
            if (win.is_expired) return { text: '期限切れ', cls: 'expired' };
            return { text: '有効', cls: 'valid' };
        }
        function renderWinsList() {
            var list = $('winsList');
            if (!list) return;
            if (state.wins.length === 0) { list.innerHTML = '<p class="wins-empty">当選はまだありません</p>'; return; }
            var html = '';
            for (var i = 0; i < state.wins.length; i++) {
                var win = state.wins[i];
                var e = win.entry || {};
                var prize = win.prize || findPrize(e.prize_id) || { name: e.prize_name || '' };
                var st = winStatusLabel(win);
                html += '<button type="button" class="wins-item ' + st.cls + '" style="--rank:' + rankColor(prize) + '" onclick="showWinFromList(' + i + ')">';
                html += '<div class="wins-item-main"><div class="wins-item-name">' + escapeHtml(prize.name || '') + (e.is_consolation ? ' <small>残念賞</small>' : '') + '</div>';
                html += '<div class="wins-item-meta">' + escapeHtml(formatDateJst(e.entered_at)) + ' 当選' + (e.redeem_code ? ' ・ コード ' + escapeHtml(e.redeem_code) : '') + '</div>';
                var exp = formatDateJst(e.expires_at);
                if (exp) html += '<div class="wins-item-meta">有効期限 ' + escapeHtml(exp) + '</div>';
                html += '</div><span class="wins-item-status">' + st.text + '</span></button>';
            }
            list.innerHTML = html;
        }
        function openWinsList() {
            var modal = $('winsModal');
            if (!modal) return;
            renderWinsList();
            modal.classList.remove('hidden');
            document.body.classList.add('wins-open');
        }
        function closeWinsList() {
            var modal = $('winsModal');
            if (modal) modal.classList.add('hidden');
            document.body.classList.remove('wins-open');
        }
        function showWinFromList(index) {
            var win = state.wins[index];
            if (!win) return;
            closeWinsList();
            showResult(win, { existing: true, fromList: true });
        }`;
  }

  // ---------------------------------------------------------------------------
  // CSS
  // ---------------------------------------------------------------------------

  private generateCSS(primary: string, accent: string): string {
    return `
        :root {
            --primary-color: ${primary};
            --accent-color: ${accent};
            --bg-color: #f4f6f9;
            --text-color: #333333;
            --white: #ffffff;
            --required-bg: #ff4c4c;
        }
        * { box-sizing: border-box; margin: 0; padding: 0; }
        html { -webkit-text-size-adjust: 100%; }
        body {
            font-family: 'Noto Sans JP', 'Poppins', -apple-system, BlinkMacSystemFont, sans-serif;
            background-color: var(--bg-color);
            color: var(--text-color);
            line-height: 1.6;
            min-height: 100dvh;
            padding-bottom: env(safe-area-inset-bottom);
        }
        button { touch-action: manipulation; -webkit-tap-highlight-color: transparent; font-family: inherit; cursor: pointer; }
        .hidden { display: none !important; }
        .preview-banner {
            background: #fff4d6; color: #7a4d00; font-size: 12px; text-align: center; padding: 8px 12px;
            border-bottom: 1px solid #f1d38a; position: sticky; top: 0; z-index: 20;
        }
        .form-container { max-width: 500px; margin: 0 auto; padding: 10px 0 120px; }
        .form-header {
            background-color: var(--primary-color); color: var(--white); text-align: center;
            padding: 22px 16px 18px; border-radius: 4px 4px 0 0; border-top: 4px solid var(--accent-color);
        }
        .form-logo { max-height: 56px; max-width: 70%; margin-bottom: 8px; object-fit: contain; }
        .form-header h1 { font-size: 22px; font-weight: 700; letter-spacing: 1px; line-height: 1.4; }
        .period-badge {
            display: inline-block; margin-top: 10px; padding: 3px 14px; border-radius: 999px;
            background: rgba(255,255,255,0.92); color: var(--primary-color); font-size: 13px; font-weight: 700;
        }
        .form-content { background: var(--white); border-radius: 0 0 4px 4px; box-shadow: 0 2px 20px rgba(0,0,0,0.08); padding: 20px 18px 24px; }
        .section { margin-top: 26px; }
        .field-label {
            display: flex; align-items: center; flex-wrap: wrap; gap: 6px; padding: 8px 14px; margin-bottom: 12px;
            font-weight: 700; font-size: 16px; color: var(--primary-color);
            border-bottom: 2px solid var(--primary-color); border-left: 6px solid var(--accent-color); line-height: 1.4;
        }
        .required { margin-left: auto; background: var(--required-bg); color: var(--white); font-size: 11px; padding: 2px 6px; border-radius: 2px; font-weight: normal; }

        /* 演出ステージ */
        .stage {
            position: relative; overflow: hidden; border-radius: 10px; min-height: 240px;
            background: linear-gradient(145deg, var(--primary-color) 0%, color-mix(in srgb, var(--primary-color) 55%, #000) 100%);
            display: flex; align-items: center; justify-content: center; padding: 22px 16px;
        }
        @supports not (color: color-mix(in srgb, red 50%, blue)) {
            .stage { background: var(--primary-color); }
        }
        .stage-deco span {
            position: absolute; width: 14px; height: 14px; border-radius: 50%; background: var(--accent-color); opacity: .35;
            animation: float 6s ease-in-out infinite;
        }
        .stage-deco span:nth-child(1) { left: 8%; top: 18%; }
        .stage-deco span:nth-child(2) { left: 84%; top: 12%; width: 9px; height: 9px; animation-delay: -1s; }
        .stage-deco span:nth-child(3) { left: 14%; top: 78%; width: 8px; height: 8px; animation-delay: -2s; }
        .stage-deco span:nth-child(4) { left: 90%; top: 70%; animation-delay: -3s; }
        .stage-deco span:nth-child(5) { left: 50%; top: 6%; width: 7px; height: 7px; animation-delay: -4s; }
        .stage-deco span:nth-child(6) { left: 66%; top: 88%; width: 10px; height: 10px; animation-delay: -5s; }
        @keyframes float { 0%, 100% { transform: translateY(0); } 50% { transform: translateY(-10px); } }
        .stage-inner { position: relative; z-index: 1; width: 100%; text-align: center; }
        .stage-inner.done { opacity: .85; }
        .stage-hint { color: rgba(255,255,255,0.92); font-size: 14px; font-weight: 500; margin-top: 12px; min-height: 1.6em; }

        /* スクラッチ */
        .scratch { position: relative; width: 100%; max-width: 320px; height: 150px; margin: 0 auto; border-radius: 10px; overflow: hidden; box-shadow: 0 8px 24px rgba(0,0,0,0.25); }
        .scratch-under { position: absolute; inset: 0; background: var(--white); display: flex; align-items: center; justify-content: center; }
        .scratch-under-text { font-family: 'Poppins', 'Noto Sans JP', sans-serif; font-size: 30px; font-weight: 800; letter-spacing: 1px; color: var(--primary-color); padding: 0 12px; text-align: center; line-height: 1.2; }
        .scratch-canvas { position: absolute; inset: 0; touch-action: none; cursor: crosshair; }
        .scratch-cover { position: absolute; inset: 0; display: flex; align-items: center; justify-content: center; background: linear-gradient(135deg, #e6e6e6, #b8b8b8 50%, #d9d9d9); background-size: cover; background-position: center; }
        .scratch.gold .scratch-cover { background: linear-gradient(135deg, #f6e27a, #d4af37 50%, #b8860b); }
        .scratch-cover span { font-family: 'Poppins', sans-serif; font-weight: 800; font-size: 22px; letter-spacing: 3px; color: rgba(0,0,0,0.35); }

        /* おみくじ（筒と棒は画像 public/lottery-assets/。棒の文字と商品名は HTML で重ねる）
           場面の高さは 290px。筒は逆さになったあと上へ消え、棒が真ん中に残る */
        .omikuji { position: relative; width: 290px; max-width: 100%; margin: 0 auto; cursor: pointer; -webkit-tap-highlight-color: transparent; --rank: #9ca3af; }
        .omikuji-scene { position: relative; height: 290px; }
        .omikuji-box { position: absolute; left: 50%; top: 50px; width: 90px; height: 220px; margin-left: -45px; z-index: 2; transform-origin: 50% 50%; filter: drop-shadow(0 12px 14px rgba(0,0,0,0.38)); }
        .omikuji-box img { display: block; width: 100%; height: 100%; object-fit: contain; user-select: none; -webkit-user-drag: none; }
        .omikuji.armed .omikuji-box { animation: omikuji-nudge 1.8s ease-in-out infinite; }
        .omikuji.shaking .omikuji-box { animation: omikuji-shake 1.3s ease-in-out both; }
        .omikuji.pouring .omikuji-box { animation: omikuji-pour 1.5s cubic-bezier(.4,0,.3,1) both; }
        .omikuji.shown .omikuji-box { animation: omikuji-leave .55s ease-in both; }
        @keyframes omikuji-nudge { 0%, 68%, 100% { transform: rotate(0); } 76% { transform: rotate(-7deg); } 86% { transform: rotate(6deg); } 94% { transform: rotate(-2deg); } }
        @keyframes omikuji-shake {
            0% { transform: translateY(0) rotate(0); }
            10% { transform: translateY(-14px) rotate(-20deg); } 22% { transform: translateY(4px) rotate(18deg); }
            34% { transform: translateY(-12px) rotate(-22deg); } 46% { transform: translateY(4px) rotate(20deg); }
            58% { transform: translateY(-12px) rotate(-18deg); } 70% { transform: translateY(4px) rotate(16deg); }
            82% { transform: translateY(-8px) rotate(-10deg); } 92% { transform: translateY(0) rotate(5deg); }
            100% { transform: translateY(0) rotate(0); }
        }
        /* 逆さにして（〜38%）、トントンと 2 回振る。棒はその 2 回で少しずつ出る */
        @keyframes omikuji-pour {
            0% { transform: translateY(0) rotate(0); }
            38% { transform: translateY(-54px) rotate(180deg); }
            50% { transform: translateY(-70px) rotate(180deg); } 58% { transform: translateY(-50px) rotate(180deg); }
            72% { transform: translateY(-70px) rotate(180deg); } 80% { transform: translateY(-50px) rotate(180deg); }
            100% { transform: translateY(-54px) rotate(180deg); }
        }
        @keyframes omikuji-leave { 0% { transform: translateY(-54px) rotate(180deg); opacity: 1; } 100% { transform: translateY(-250px) rotate(168deg); opacity: 0; } }

        /*
         * 棒は「筒の穴」から出す。
         * - 穴の位置と大きさは筒の画像（269×660）から測った値: 幅 33px・上から 27〜36px → 画面では 幅 約 11px・筒の上の端から 約 10px
         *   （筒の画像を差し替えたら、.omikuji-stick-clip の top / width と、棒の縮小の倍率を合わせ直す）
         * - .omikuji-stick-clip = 穴の位置に置いた「窓」。逆さにした筒と同じ動き（omikuji-clip-pour = omikuji-pour の上下の動き）で動き、
         *   窓より上（= 穴の中）の棒を隠す。筒より手前（z-index 3）に置くので、棒は筒のうしろからではなく穴から出て見える
         * - 出てくるあいだの棒は、穴に入る太さ（幅 10px）に縮めておく。出きったら窓の切り取りをやめ、真ん中で元の大きさ（scale 1）に戻す
         *   = 文字を載せるときの棒は拡大していない（拡大した層に文字を載せると、端末によって文字がぼやける）
         */
        .omikuji-stick-clip { position: absolute; left: 50%; top: 258px; width: 11px; height: 130px; margin-left: -5.5px; z-index: 3; overflow: hidden; border-radius: 50% 50% 0 0 / 2px 2px 0 0; pointer-events: none; }
        .omikuji.pouring .omikuji-stick-clip { animation: omikuji-clip-pour 1.5s cubic-bezier(.4,0,.3,1) both; }
        .omikuji.shown .omikuji-stick-clip { animation: none; transform: translateY(-54px); overflow: visible; border-radius: 0; }
        @keyframes omikuji-clip-pour {
            0% { transform: translateY(0); }
            38% { transform: translateY(-54px); }
            50% { transform: translateY(-70px); } 58% { transform: translateY(-50px); }
            72% { transform: translateY(-70px); } 80% { transform: translateY(-50px); }
            100% { transform: translateY(-54px); }
        }
        .omikuji-stick { position: absolute; left: 50%; top: 0; width: 46px; height: 234px; margin-left: -23px; opacity: 0; transform-origin: 50% 0; transform: translateY(-88px) scale(.217, .36); }
        .omikuji-stick img { display: block; width: 100%; height: 100%; object-fit: fill; user-select: none; -webkit-user-drag: none; filter: drop-shadow(0 5px 6px rgba(0,0,0,0.32)); }
        .omikuji.pouring .omikuji-stick { animation: omikuji-stick-out 1.5s linear both; }
        .omikuji.shown .omikuji-stick { animation: omikuji-stick-show .6s cubic-bezier(.2,.9,.3,1.12) both; }
        /* トントンの 2 回で少しずつ出て、最後に穴から抜け落ちる */
        @keyframes omikuji-stick-out {
            0%, 44% { opacity: 0; transform: translateY(-88px) scale(.217, .36); }
            45% { opacity: 1; transform: translateY(-88px) scale(.217, .36); }
            58% { opacity: 1; transform: translateY(-54px) scale(.217, .36); } 72% { opacity: 1; transform: translateY(-54px) scale(.217, .36); }
            80% { opacity: 1; transform: translateY(-20px) scale(.217, .36); } 88% { opacity: 1; transform: translateY(-20px) scale(.217, .36); }
            100% { opacity: 1; transform: translateY(12px) scale(.217, .36); }
        }
        @keyframes omikuji-stick-show { 0% { opacity: 1; transform: translateY(12px) scale(.217, .36); } 100% { opacity: 1; transform: translateY(-176px) scale(1); } }
        .omikuji-stick-text {
            position: absolute; left: 0; right: 0; top: 22%; bottom: 8%; display: flex; flex-direction: column; align-items: center; justify-content: center;
            font-family: 'Hiragino Mincho ProN', 'Yu Mincho', 'Noto Serif JP', serif; font-weight: 800; font-size: 28px; line-height: 1;
            color: #3b2416; opacity: 0; white-space: nowrap; text-decoration: none;
        }
        .omikuji.win .omikuji-stick-text { color: #b3261e; }
        /* 縦書きの指定は使わず、1 文字ずつ縦に積む（iPhone の LINE で、文字に細い線が重なる・ぼやけることがあったため） */
        .omikuji-stick-text .ch { display: block; height: 1em; margin: 2px 0; text-align: center; }
        .omikuji-stick-text .ch.num2 { font-size: .8em; height: 1.25em; line-height: 1.25em; letter-spacing: -1px; }
        /* 文字は、棒が元の大きさに戻ってから出す。ぼかし・拡大は使わない（端末によって文字がくずれて見えるため） */
        .omikuji.shown .omikuji-stick-text { animation: omikuji-ink .3s ease-out .62s both; }
        @keyframes omikuji-ink { 0% { opacity: 0; } 100% { opacity: 1; } }

        /* 画像を読み込めなかったときの簡易表示 */
        .omikuji-box-fallback { display: none; }
        .omikuji.no-image .omikuji-box img, .omikuji.no-image .omikuji-stick img { display: none; }
        .omikuji.no-image .omikuji-box-fallback {
            display: block; position: absolute; inset: 0; border-radius: 10px;
            background: linear-gradient(90deg, #8a5a2b 0%, #c98d4f 22%, #e0a868 50%, #c98d4f 78%, #8a5a2b 100%);
            box-shadow: inset 0 18px 0 #b3261e, inset 0 22px 0 #d4af37, inset 0 -18px 0 #b3261e, inset 0 -22px 0 #d4af37;
        }
        .omikuji.no-image .omikuji-box-fallback span { position: absolute; left: 50%; top: 5px; width: 22px; height: 9px; margin-left: -11px; border-radius: 50%; background: #2a1708; }
        .omikuji.no-image .omikuji-stick { border-radius: 8px 8px 3px 3px; background: linear-gradient(180deg, #b3261e 0 12%, #f3e2bd 12% 100%); }

        /* 商品名（棒が出きったあと、場面の下に出す） */
        .omikuji-prize {
            min-height: 2.9em; margin-top: 6px; padding: 0 4px; display: flex; align-items: center; justify-content: center;
            font-family: 'Poppins', 'Noto Sans JP', sans-serif; font-size: 22px; font-weight: 800; line-height: 1.3; letter-spacing: .5px;
            color: #ffffff; text-shadow: 0 2px 8px rgba(0,0,0,.45); opacity: 0; word-break: keep-all; overflow-wrap: anywhere;
        }
        .omikuji.shown .omikuji-prize { animation: omikuji-prize-in .5s cubic-bezier(.2,.9,.3,1.3) .85s both; }
        @keyframes omikuji-prize-in { 0% { opacity: 0; transform: translateY(10px) scale(.86); } 100% { opacity: 1; transform: translateY(0) scale(1); } }

        /* 当たりのときだけ、棒のうしろに光と星を出す */
        .omikuji-rays { position: absolute; left: 50%; top: 144px; width: 340px; height: 340px; margin: -170px 0 0 -170px; border-radius: 50%; opacity: 0; pointer-events: none; z-index: 0;
            background: repeating-conic-gradient(from 0deg, color-mix(in srgb, var(--rank) 60%, #fff) 0 9deg, rgba(255,255,255,0) 9deg 22deg);
            -webkit-mask-image: radial-gradient(circle, #000 0, rgba(0,0,0,.5) 38%, rgba(0,0,0,0) 68%); mask-image: radial-gradient(circle, #000 0, rgba(0,0,0,.5) 38%, rgba(0,0,0,0) 68%); }
        .omikuji.shown.win .omikuji-rays { animation: omikuji-rays 1.6s ease-out .3s both; }
        @keyframes omikuji-rays { 0% { opacity: 0; transform: scale(.3) rotate(0); } 30% { opacity: .85; } 100% { opacity: .28; transform: scale(1) rotate(50deg); } }
        .omikuji-sparks { position: absolute; left: 50%; top: 144px; width: 0; height: 0; z-index: 4; pointer-events: none; }
        .omikuji-sparks i { position: absolute; left: -5px; top: -5px; width: 10px; height: 10px; opacity: 0; background: #fff8c9; clip-path: polygon(50% 0, 62% 38%, 100% 50%, 62% 62%, 50% 100%, 38% 62%, 0 50%, 38% 38%); }
        .omikuji.shown.win .omikuji-sparks i { animation: gacha-spark .8s ease-out .45s both; }
        .omikuji-sparks i:nth-child(1) { --sx: -88px; --sy: -74px; } .omikuji-sparks i:nth-child(2) { --sx: 88px; --sy: -74px; }
        .omikuji-sparks i:nth-child(3) { --sx: -108px; --sy: 4px; } .omikuji-sparks i:nth-child(4) { --sx: 108px; --sy: 4px; }
        .omikuji-sparks i:nth-child(5) { --sx: -56px; --sy: -118px; } .omikuji-sparks i:nth-child(6) { --sx: 56px; --sy: -118px; }
        .omikuji-sparks i:nth-child(7) { --sx: -74px; --sy: 82px; } .omikuji-sparks i:nth-child(8) { --sx: 74px; --sy: 82px; }

        /* ガチャ（本体とハンドルは画像 public/lottery-assets/。カプセルはランク色で描く） */
        .gacha { position: relative; width: 200px; margin: 0 auto; padding-bottom: 34px; cursor: pointer; -webkit-tap-highlight-color: transparent; }
        .gacha-machine { position: relative; width: 100%; filter: drop-shadow(0 12px 18px rgba(0,0,0,0.35)); transform-origin: 50% 100%; }
        .gacha-img { display: block; width: 100%; height: auto; user-select: none; -webkit-user-drag: none; }
        /* ハンドルの位置と大きさは、本体画像の銀色の丸い台座に合わせた値 */
        .gacha-handle { position: absolute; left: 49.4%; top: 68.8%; width: 31%; transform: translate(-50%, -50%); filter: drop-shadow(0 3px 4px rgba(0,0,0,0.35)); }
        .gacha-handle img { display: block; width: 100%; height: auto; user-select: none; -webkit-user-drag: none; }
        .gacha.armed .gacha-handle img { animation: gacha-nudge 1.6s ease-in-out infinite; }
        .gacha.turning .gacha-handle img { animation: gacha-turn 1.5s cubic-bezier(.45,.05,.3,1) forwards; }
        .gacha.turning .gacha-machine { animation: gacha-shake .18s linear infinite; }
        @keyframes gacha-nudge { 0%, 70%, 100% { transform: rotate(0); } 80% { transform: rotate(-14deg); } 90% { transform: rotate(10deg); } }
        @keyframes gacha-turn { 0% { transform: rotate(0); } 100% { transform: rotate(720deg); } }
        @keyframes gacha-shake { 0% { transform: rotate(-1.4deg) translateY(0); } 50% { transform: rotate(1.4deg) translateY(1px); } 100% { transform: rotate(-1.4deg) translateY(0); } }
        .gacha-fallback { display: none; }
        .gacha.no-image .gacha-img, .gacha.no-image .gacha-handle { display: none; }
        .gacha.no-image .gacha-fallback { display: block; width: 160px; margin: 0 auto; }
        .gacha-dome { position: relative; width: 150px; height: 120px; margin: 0 auto; border-radius: 75px 75px 10px 10px; background: rgba(255,255,255,0.22); border: 3px solid rgba(255,255,255,0.7); overflow: hidden; }
        .gacha-ball { position: absolute; width: 34px; height: 34px; border-radius: 50%; bottom: 8px; }
        .gacha-ball.b1 { left: 10px; background: #f94144; } .gacha-ball.b2 { left: 45px; bottom: 30px; background: #f9c74f; }
        .gacha-ball.b3 { left: 80px; background: #43aa8b; } .gacha-ball.b4 { left: 105px; bottom: 34px; background: #577590; }
        .gacha-ball.b5 { left: 60px; bottom: 60px; background: #f3722c; }
        .gacha-body { position: relative; width: 160px; height: 86px; margin: -4px auto 0; background: var(--accent-color); border-radius: 10px 10px 14px 14px; }
        .gacha-lever { position: absolute; left: 50%; top: 16px; width: 44px; height: 44px; margin-left: -22px; border-radius: 50%; background: var(--white); border: 6px solid rgba(0,0,0,0.25); }
        .gacha-slot { position: absolute; left: 50%; bottom: 8px; width: 60px; height: 18px; margin-left: -30px; background: rgba(0,0,0,0.35); border-radius: 6px; }

        /* カプセル: 上半分がランク色、下半分が半透明の白。光沢つき */
        .gacha-capsule { position: absolute; left: 50%; bottom: 0; width: 68px; height: 68px; margin-left: -34px; z-index: 3; cursor: pointer; transform-origin: 50% 60%; filter: drop-shadow(0 6px 8px rgba(0,0,0,0.35)); }
        .gacha-capsule.drop { animation: gacha-drop .9s cubic-bezier(.3,.7,.4,1) both; }
        .gacha-capsule.ready { animation: gacha-ready 1.1s ease-in-out infinite; }
        .gacha-capsule.rattle { animation: gacha-rattle .65s ease-in-out both; }
        .gacha-capsule.open { animation: gacha-pop .75s ease-out both; }
        @keyframes gacha-drop {
            0% { transform: translateY(-62px) scale(.55) rotate(-200deg); opacity: 0; }
            20% { opacity: 1; }
            55% { transform: translateY(0) scale(1) rotate(-20deg); }
            70% { transform: translateY(-16px) scale(1) rotate(8deg); }
            85% { transform: translateY(0) scale(1) rotate(-3deg); }
            93% { transform: translateY(-5px) scale(1) rotate(0); }
            100% { transform: translateY(0) scale(1) rotate(0); opacity: 1; }
        }
        @keyframes gacha-ready { 0%, 100% { transform: translateY(0) scale(1); } 50% { transform: translateY(-6px) scale(1.06); } }
        @keyframes gacha-rattle {
            0% { transform: translateY(0) scale(1); }
            25% { transform: translateY(-74px) scale(1.5) rotate(-9deg); }
            40% { transform: translateY(-74px) scale(1.5) rotate(9deg); }
            55% { transform: translateY(-74px) scale(1.5) rotate(-7deg); }
            70% { transform: translateY(-74px) scale(1.5) rotate(7deg); }
            85% { transform: translateY(-74px) scale(1.5) rotate(-4deg); }
            100% { transform: translateY(-74px) scale(1.55) rotate(0); }
        }
        @keyframes gacha-pop { 0% { transform: translateY(-74px) scale(1.55); opacity: 1; } 60% { opacity: 1; } 100% { transform: translateY(-74px) scale(2); opacity: 0; } }
        .cap-top, .cap-bottom { position: absolute; left: 0; width: 68px; height: 34px; transition: transform .5s cubic-bezier(.2,.8,.3,1.2); }
        .cap-top {
            top: 0; border-radius: 34px 34px 0 0;
            background:
                radial-gradient(circle at 30% 30%, rgba(255,255,255,.95) 0 7%, rgba(255,255,255,0) 8%),
                radial-gradient(ellipse at 34% 34%, rgba(255,255,255,.5), rgba(255,255,255,0) 46%),
                linear-gradient(180deg, var(--cap, #ccc), color-mix(in srgb, var(--cap, #ccc) 72%, #000));
            background-color: var(--cap, #ccc);
            box-shadow: inset 0 -3px 0 rgba(0,0,0,.14), inset 0 0 0 1px rgba(255,255,255,.25);
        }
        .cap-bottom {
            bottom: 0; border-radius: 0 0 34px 34px;
            background: linear-gradient(180deg, rgba(255,255,255,.96), rgba(226,232,240,.9));
            box-shadow: inset 0 -6px 10px rgba(0,0,0,.12), inset 0 0 0 1px rgba(255,255,255,.6);
        }
        .cap-band { position: absolute; left: 0; top: 32px; width: 68px; height: 4px; background: rgba(0,0,0,.18); transition: opacity .2s; }
        .gacha-capsule.open .cap-top { transform: translateY(-26px) rotate(-24deg); }
        .gacha-capsule.open .cap-bottom { transform: translateY(14px) rotate(8deg); }
        .gacha-capsule.open .cap-band { opacity: 0; }

        /* 開く瞬間の光と星 */
        .gacha-rays { position: absolute; left: 50%; bottom: 74px; width: 360px; height: 360px; margin: 0 0 -180px -180px; border-radius: 50%; opacity: 0; pointer-events: none; z-index: 2;
            background: repeating-conic-gradient(from 0deg, rgba(255,255,255,.55) 0deg 9deg, rgba(255,255,255,0) 9deg 22deg);
            -webkit-mask-image: radial-gradient(circle, #000 12%, rgba(0,0,0,.5) 36%, transparent 66%); mask-image: radial-gradient(circle, #000 12%, rgba(0,0,0,.5) 36%, transparent 66%); }
        .gacha.burst .gacha-rays { animation: gacha-rays .9s ease-out both; }
        @keyframes gacha-rays { 0% { opacity: 0; transform: scale(.3) rotate(0); } 30% { opacity: 1; } 100% { opacity: 0; transform: scale(1.25) rotate(60deg); } }
        .gacha-sparks { position: absolute; left: 50%; bottom: 108px; width: 0; height: 0; z-index: 4; pointer-events: none; }
        .gacha-sparks i { position: absolute; left: -5px; top: -5px; width: 10px; height: 10px; opacity: 0; background: #fff8c9; clip-path: polygon(50% 0, 62% 38%, 100% 50%, 62% 62%, 50% 100%, 38% 62%, 0 50%, 38% 38%); }
        .gacha.burst .gacha-sparks i { animation: gacha-spark .8s ease-out both; }
        .gacha-sparks i:nth-child(1) { --sx: -92px; --sy: -70px; } .gacha-sparks i:nth-child(2) { --sx: 92px; --sy: -70px; animation-delay: .04s; }
        .gacha-sparks i:nth-child(3) { --sx: -120px; --sy: 6px; animation-delay: .08s; } .gacha-sparks i:nth-child(4) { --sx: 120px; --sy: 6px; animation-delay: .02s; }
        .gacha-sparks i:nth-child(5) { --sx: -60px; --sy: -112px; animation-delay: .06s; } .gacha-sparks i:nth-child(6) { --sx: 60px; --sy: -112px; animation-delay: .1s; }
        .gacha-sparks i:nth-child(7) { --sx: -70px; --sy: 60px; animation-delay: .05s; } .gacha-sparks i:nth-child(8) { --sx: 70px; --sy: 60px; animation-delay: .09s; }
        @keyframes gacha-spark { 0% { opacity: 0; transform: translate(0, 0) scale(.4) rotate(0); } 25% { opacity: 1; } 100% { opacity: 0; transform: translate(var(--sx), var(--sy)) scale(1.5) rotate(120deg); } }

        /* ドラムロール */
        /* ルーレット（画像は使わない。円盤は conic-gradient、区切りの名前は HTML で重ねる） */
        .roulette { position: relative; width: 264px; height: 264px; max-width: 100%; margin: 6px auto 0; cursor: pointer; -webkit-tap-highlight-color: transparent; }
        .roulette-wheel { position: absolute; inset: 0; border-radius: 50%; border: 6px solid #fff; box-shadow: 0 0 0 3px rgba(0,0,0,0.18), 0 12px 22px rgba(0,0,0,0.35); background: #9ca3af; transform: rotate(0deg); transition: transform 4.5s cubic-bezier(.12,.72,.08,1); overflow: hidden; }
        .roulette-label { position: absolute; left: 50%; top: 50%; width: 0; height: 0; pointer-events: none; }
        .roulette-label b { position: absolute; left: -60px; top: -9px; width: 120px; text-align: center; color: #fff; font-size: 13px; font-weight: 800; line-height: 18px; white-space: nowrap; text-shadow: 0 1px 2px rgba(0,0,0,0.45); }
        .roulette-line { position: absolute; left: 50%; top: 0; width: 2px; height: 50%; margin-left: -1px; background: rgba(255,255,255,0.75); transform-origin: 50% 100%; pointer-events: none; }
        .roulette-pointer { position: absolute; left: 50%; top: -12px; width: 0; height: 0; margin-left: -13px; border-left: 13px solid transparent; border-right: 13px solid transparent; border-top: 26px solid #fff; filter: drop-shadow(0 3px 3px rgba(0,0,0,0.4)); z-index: 3; }
        .roulette-hub { position: absolute; left: 50%; top: 50%; width: 62px; height: 62px; margin: -31px 0 0 -31px; border-radius: 50%; background: #fff; color: var(--primary-color); font-size: 15px; font-weight: 900; letter-spacing: 1px; display: flex; align-items: center; justify-content: center; box-shadow: 0 3px 8px rgba(0,0,0,0.35); z-index: 2; }
        .roulette.armed .roulette-hub { animation: roulette-pulse 1.4s ease-in-out infinite; }
        .roulette.stopped .roulette-pointer { animation: roulette-tick .45s ease-out both; }
        .roulette.stopped.win .roulette-wheel { box-shadow: 0 0 0 3px rgba(0,0,0,0.18), 0 0 26px 8px rgba(255,236,150,0.85); }
        @keyframes roulette-pulse { 0%, 100% { transform: scale(1); } 50% { transform: scale(1.09); } }
        @keyframes roulette-tick { 0% { transform: translateY(0); } 40% { transform: translateY(5px); } 100% { transform: translateY(0); } }
        .drum { width: 100%; max-width: 320px; height: 120px; margin: 0 auto; border-radius: 12px; background: rgba(255,255,255,0.12); border: 2px solid rgba(255,255,255,0.5); display: flex; align-items: center; justify-content: center; }
        .drum.rolling { border-color: var(--accent-color); }
        .drum-text { color: var(--white); font-size: 30px; font-weight: 900; letter-spacing: 1px; text-align: center; padding: 0 12px; }

        /* 賞品 */
        .prize-list { display: flex; gap: 10px; overflow-x: auto; padding: 4px 2px 10px; scroll-snap-type: x mandatory; -webkit-overflow-scrolling: touch; }
        .prize-card { flex: 0 0 132px; scroll-snap-align: start; background: #fafafa; border: 1px solid #e5e7eb; border-left: 5px solid var(--rank); border-radius: 8px; padding: 10px; }
        .prize-card.consolation { opacity: .85; }
        .prize-image { width: 100%; height: 84px; object-fit: cover; border-radius: 6px; background: #eee; }
        .prize-image.placeholder { display: flex; align-items: center; justify-content: center; font-size: 34px; }
        .prize-name { font-weight: 700; font-size: 15px; margin-top: 8px; color: var(--rank); }
        .prize-name small { display: block; font-size: 11px; color: #888; font-weight: 500; }
        .prize-desc { font-size: 12px; color: #555; margin-top: 2px; line-height: 1.4; }
        .prize-meta { font-size: 12px; color: #777; margin-top: 6px; }
        .prize-stock.sold-out { color: #b91c1c; font-weight: 700; }
        /* 賞品を縦 1 列に並べる（左に画像、右に名前・説明） */
        .prize-list--list { flex-direction: column; overflow-x: visible; scroll-snap-type: none; padding: 4px 0 6px; }
        .prize-list--list .prize-card { flex: 0 0 auto; display: flex; align-items: flex-start; gap: 12px; padding: 12px; }
        .prize-list--list .prize-image { flex: 0 0 96px; width: 96px; height: 96px; }
        .prize-list--list .prize-body { flex: 1 1 auto; min-width: 0; }
        .prize-list--list .prize-name { margin-top: 0; font-size: 16px; overflow-wrap: anywhere; }
        .prize-list--list .prize-desc { font-size: 13px; margin-top: 4px; line-height: 1.5; white-space: pre-line; overflow-wrap: anywhere; }
        .prize-prob.changed, .prize-note.changed { color: var(--primary-color); font-weight: 700; }
        .closed-banner { margin: 0 0 14px; padding: 12px 14px; border-radius: 8px; background: #fdecec; border: 1px solid #f5b5b5; color: #b91c1c; font-size: 14px; font-weight: 700; text-align: center; }
        .prize-note { font-size: 12px; color: #777; text-align: right; }

        /* 注意事項 */
        .notice-box { background: #fff9ea; border: 1px solid #f1d38a; border-radius: 6px; padding: 12px 14px; }
        .notice-title { font-size: 14px; font-weight: 700; color: #7a4d00; margin-bottom: 6px; }
        .notice-list { padding-left: 18px; font-size: 13px; color: #5a4a2a; }
        .notice-text { white-space: pre-wrap; font-size: 13px; color: #5a4a2a; margin-top: 8px; border-top: 1px dashed #e7c87a; padding-top: 8px; }

        /* 事前質問 */
        .question { margin-bottom: 22px; }
        .question-desc { font-size: 13px; color: #666; margin: -6px 0 10px; }
        .input { width: 100%; padding: 14px; border: 1px solid #ccc; border-radius: 2px; font-size: 16px; background: #fafafa; font-family: inherit; }
        ${BIRTHDAY_CSS}
        ${ADDRESS_CSS}
        .input:focus { outline: none; border-color: var(--primary-color); background: var(--white); box-shadow: 0 0 0 1px var(--primary-color); }
        .other-input, .follow-up { margin-top: 10px; }
        .follow-up { padding: 10px; background: #f7f8fa; border-radius: 6px; }
        .follow-up-title { display: flex; gap: 6px; align-items: center; font-size: 14px; font-weight: 700; margin-bottom: 8px; }
        ${FOLLOW_UP_NESTED_CSS}
        .choice-group { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; }
        .choice-button { padding: 12px 8px; border: 1px solid #ccc; border-radius: 2px; background: var(--white); font-weight: 500; font-size: 15px; color: var(--text-color); }
        .choice-button.selected { background: var(--primary-color); border-color: var(--primary-color); color: var(--white); box-shadow: 0 2px 8px rgba(0,0,0,0.3); }

        /* 結果 */
        .result { margin-top: 26px; text-align: center; }
        .result-title { font-size: 22px; font-weight: 900; color: var(--primary-color); margin-bottom: 14px; }
        .result-title.lose { color: #555; }
        .result-lose-icon { font-size: 44px; margin-bottom: 4px; }
        .result-card { text-align: left; background: var(--white); border: 1px solid #e5e7eb; border-left: 8px solid var(--rank); border-radius: 10px; overflow: hidden; box-shadow: 0 6px 24px rgba(0,0,0,0.12); }
        .result-image { width: 100%; max-height: 180px; object-fit: cover; display: block; }
        .result-body { padding: 16px 18px 18px; }
        .result-prize { font-size: 28px; font-weight: 900; line-height: 1.2; }
        .result-prize small { font-size: 12px; color: #888; font-weight: 500; }
        .result-desc { font-size: 16px; margin-top: 4px; }
        .result-sep { border: 0; border-top: 1px dashed #ddd; margin: 14px 0; }
        .result-label { font-size: 12px; color: #888; margin-top: 8px; }
        .result-code { display: block; width: 100%; margin-top: 4px; padding: 12px; border: 2px dashed var(--rank); border-radius: 8px; background: #fafafa; font-family: 'Poppins', monospace; font-size: 30px; font-weight: 800; letter-spacing: 6px; text-align: center; color: var(--text-color); }
        .result-qr { display: block; width: 180px; height: 180px; margin: 4px auto 0; border: 1px solid #eee; border-radius: 8px; background: #fff; }
        .preview-qr { display: flex; align-items: center; justify-content: center; font-weight: 800; color: #999; }
        .result-row { display: flex; justify-content: space-between; align-items: center; margin-top: 10px; font-size: 14px; }
        .result-row span { color: #888; }
        .result-text { font-size: 15px; color: #555; }
        .result-note { margin-top: 12px; font-size: 13px; color: #555; background: #f7f8fa; padding: 10px; border-radius: 6px; }
        .result-existing { font-size: 12px; color: #888; margin-top: 10px; }
        /* 使用済み */
        .redeem-button { display: block; width: 100%; margin-top: 14px; min-height: 48px; padding: 12px; font-size: 15px; font-weight: 700; color: var(--primary-color); background: var(--white); border: 2px solid var(--primary-color); border-radius: 6px; }
        .redeem-button:active { background: #f1f3f5; }
        .redeem-hint { margin-top: 6px; font-size: 11px; color: #888; text-align: center; }
        .result-used { margin-top: 14px; padding: 14px; border-radius: 8px; background: #e5e7eb; color: #374151; font-weight: 700; font-size: 16px; text-align: center; }
        .result-used small { display: block; margin-top: 4px; font-size: 12px; font-weight: 500; color: #6b7280; }
        .result-used-mark { display: inline-block; width: 22px; height: 22px; line-height: 22px; border-radius: 50%; background: #6b7280; color: #fff; font-size: 13px; margin-right: 6px; }
        .result-used.expired { background: #fef3c7; color: #92400e; }
        .result-qr-wrap { position: relative; width: 180px; margin: 4px auto 0; }
        .result.is-redeemed .result-card { opacity: .75; filter: grayscale(.6); }
        .result.is-redeemed .result-code { position: relative; }
        .result.is-redeemed .result-code::after, .result.is-redeemed .result-qr-wrap::after { content: '使用済み'; position: absolute; inset: 0; display: flex; align-items: center; justify-content: center; background: rgba(255,255,255,0.75); color: #6b7280; font-size: 18px; font-weight: 800; letter-spacing: 2px; border-radius: 8px; }
        .confirm-overlay { position: fixed; inset: 0; z-index: 90; background: rgba(15,23,42,0.6); display: flex; align-items: center; justify-content: center; padding: 24px; }
        .confirm-card { background: var(--white); border-radius: 12px; padding: 22px 20px; max-width: 340px; width: 100%; box-shadow: 0 20px 60px rgba(0,0,0,0.35); }
        .confirm-card h3 { font-size: 17px; margin-bottom: 8px; }
        .confirm-card p { font-size: 13px; color: #555; line-height: 1.7; }
        .confirm-actions { display: flex; gap: 10px; margin-top: 16px; }
        .confirm-actions button { flex: 1; min-height: 46px; border-radius: 6px; font-size: 15px; font-weight: 700; border: 0; }
        .confirm-no { background: #e5e7eb; color: #374151; }
        .confirm-yes { background: var(--primary-color); color: var(--white); }
        .confirm-yes:disabled { opacity: .6; }
        .result-actions { margin-top: 18px; }
        .result-auto-send { margin-top: 14px; font-size: 13px; color: #2e7d32; min-height: 1.4em; }
        .result-auto-send.is-error { color: #b3261e; }
        .result-actions .submit-button + .secondary-button, .result-actions .secondary-button + .secondary-button { margin-top: 10px; }
        .secondary-button { display: block; width: 100%; min-height: 48px; padding: 10px 14px; font-size: 15px; font-weight: 700; color: var(--primary-color); background: var(--white); border: 2px solid var(--primary-color); border-radius: 6px; }
        .secondary-button small { display: block; font-size: 11px; font-weight: 500; color: #888; margin-top: 2px; }
        .secondary-button:active { background: #f1f3f5; }

        /* あなたが当選した一覧 */
        .my-wins-bar { margin: 0 0 14px; }
        .my-wins-button { display: block; width: 100%; min-height: 44px; padding: 10px 14px; font-size: 14px; font-weight: 700; color: var(--primary-color); background: #fff8e6; border: 1px solid #f2d27a; border-radius: 8px; text-align: left; }
        .my-wins-button span { color: #888; font-weight: 500; font-size: 12px; }
        .wins-modal { position: fixed; inset: 0; z-index: 30; display: flex; align-items: flex-end; justify-content: center; background: rgba(0,0,0,0.45); padding: 0; }
        .wins-modal-card { width: 100%; max-width: 560px; max-height: 80vh; display: flex; flex-direction: column; background: var(--white); border-radius: 14px 14px 0 0; padding: 14px 16px calc(16px + env(safe-area-inset-bottom)); box-shadow: 0 -8px 30px rgba(0,0,0,0.25); }
        @media (min-width: 600px) { .wins-modal { align-items: center; padding: 20px; } .wins-modal-card { border-radius: 14px; } }
        .wins-modal-head { display: flex; align-items: center; justify-content: space-between; }
        .wins-modal-head h3 { margin: 0; font-size: 16px; font-weight: 700; }
        .wins-close { width: 36px; height: 36px; border: 0; background: #f1f3f5; border-radius: 50%; font-size: 20px; line-height: 1; color: #555; }
        .wins-modal-hint { margin: 6px 0 10px; font-size: 12px; color: #888; }
        .wins-list { overflow-y: auto; -webkit-overflow-scrolling: touch; display: flex; flex-direction: column; gap: 8px; }
        .wins-item { display: flex; align-items: center; gap: 10px; width: 100%; text-align: left; padding: 10px 12px; background: #fafafa; border: 1px solid #e5e7eb; border-left: 5px solid var(--rank); border-radius: 8px; }
        .wins-item:active { background: #f1f3f5; }
        .wins-item-main { flex: 1; min-width: 0; }
        .wins-item-name { font-size: 15px; font-weight: 700; color: var(--rank); }
        .wins-item-name small { font-size: 11px; color: #888; font-weight: 500; }
        .wins-item-meta { font-size: 12px; color: #666; margin-top: 2px; }
        .wins-item-status { flex: 0 0 auto; font-size: 12px; font-weight: 700; padding: 3px 8px; border-radius: 999px; background: #e6f4ea; color: #1e7b34; }
        .wins-item.used .wins-item-status { background: #eee; color: #777; }
        .wins-item.expired .wins-item-status { background: #fdecec; color: #b91c1c; }
        .wins-item.used .wins-item-name, .wins-item.expired .wins-item-name { opacity: .6; }
        .wins-empty { font-size: 13px; color: #888; text-align: center; padding: 20px 0; }
        body.wins-open { overflow: hidden; }

        /* フッター（固定ボタン） */
        .form-footer { position: fixed; left: 0; right: 0; bottom: 0; padding: 12px 16px calc(12px + env(safe-area-inset-bottom)); background: rgba(255,255,255,0.96); backdrop-filter: blur(6px); box-shadow: 0 -4px 20px rgba(0,0,0,0.08); z-index: 10; }
        .form-footer .submit-button { max-width: 500px; margin: 0 auto; }
        .submit-button { display: block; width: 100%; min-height: 56px; padding: 14px; font-size: 18px; font-weight: 700; color: var(--white); background: var(--accent-color); border: 0; border-radius: 6px; box-shadow: 0 4px 10px rgba(0,0,0,0.25); border-bottom: 4px solid rgba(0,0,0,0.25); }
        .submit-button:active { transform: translateY(2px); border-bottom-width: 2px; box-shadow: none; }
        .submit-button:disabled { opacity: .55; cursor: not-allowed; }

        /* 紙吹雪 */
        .confetti-layer { position: fixed; inset: 0; pointer-events: none; overflow: hidden; z-index: 30; }
        .confetti-layer i { position: absolute; top: -12px; width: 9px; height: 14px; opacity: .95; animation: fall 3s linear forwards; }
        @keyframes fall { to { transform: translateY(105vh) rotate(720deg); opacity: .7; } }

        /* LINE 外ゲート */
        #line-only-gate { position: fixed; inset: 0; z-index: 100; background: rgba(15,23,42,0.72); display: flex; align-items: center; justify-content: center; padding: 24px; }
        .line-only-gate-card { background: var(--white); border-radius: 12px; padding: 28px 22px; max-width: 360px; width: 100%; text-align: center; box-shadow: 0 20px 60px rgba(0,0,0,0.35); }
        .line-only-gate-icon { display: inline-block; background: #06c755; color: #fff; font-weight: 800; letter-spacing: 1px; padding: 6px 14px; border-radius: 8px; margin-bottom: 12px; }
        .line-only-gate-card h2 { font-size: 18px; margin-bottom: 10px; color: var(--text-color); }
        .line-only-gate-card p { font-size: 14px; color: #555; line-height: 1.7; }
        body.line-only-blocked { overflow: hidden; }

        @media (prefers-reduced-motion: reduce) {
            .omikuji-box, .omikuji-stick-clip, .omikuji-stick, .omikuji-stick-text, .omikuji-prize, .omikuji-rays, .omikuji-sparks i { animation: none !important; }
            .omikuji.shown .omikuji-box { opacity: 0; }
            .omikuji.shown .omikuji-stick { opacity: 1; transform: translateY(-176px) scale(1); }
            .omikuji.shown .omikuji-stick-text, .omikuji.shown .omikuji-prize { opacity: 1; }
            .roulette-wheel { transition: none !important; }
            .roulette-hub, .roulette-pointer { animation: none !important; }
            .stage-deco span, .gacha-handle img, .gacha-machine, .gacha-capsule, .gacha-rays, .gacha-sparks i { animation: none !important; }
            .gacha-capsule.open { opacity: 0; }
        }
        @media (max-width: 600px) {
            .form-container { padding: 0 0 120px; }
            .form-header { border-radius: 0; }
            .form-content { border-radius: 0; box-shadow: none; padding: 18px 14px 24px; }
            .form-header h1 { font-size: 20px; }
        }
    `;
  }

  // ---------------------------------------------------------------------------

  /** <script> 内に JSON を埋め込む。"</script>" や "<!--" でスクリプトを閉じられないよう < > & を \\u エスケープする */
  private embedJson(value: unknown): string {
    return JSON.stringify(value)
      .replace(/</g, '\\u003c')
      .replace(/>/g, '\\u003e')
      .replace(/&/g, '\\u0026')
      .replace(/\u2028/g, '\\u2028')
      .replace(/\u2029/g, '\\u2029');
  }

  private escapeHtml(text: string): string {
    return String(text ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  private escapeAttr(text: string): string {
    return this.escapeHtml(text);
  }
}
