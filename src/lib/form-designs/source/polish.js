/* ==========================================================================
   予約フォーム ブラッシュアップ層（JS）
   既存の script の「後ろ」に置く。window.bookingForm や既存の関数は一切
   書き換えず、画面の変化を見て（MutationObserver）動きと表示を足すだけ。
   失敗しても予約処理には影響しないよう、全体を try/catch で囲んでいる。
   ========================================================================== */
(function () {
    'use strict';
    if (window.__plPolishInit) return;
    window.__plPolishInit = true;

    var reduceMotion = false;
    try { reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches; } catch (e) {}
    var canAnimate = !reduceMotion && typeof Element !== 'undefined' && typeof Element.prototype.animate === 'function';

    var EASE = 'cubic-bezier(0.22, 1, 0.36, 1)';
    var SPRING = 'cubic-bezier(0.34, 1.4, 0.64, 1)';
    var SPRING_MS = 450;
    var POP = 'cubic-bezier(0.34, 1.7, 0.64, 1)';
    var POP_MS = 450;
    try {
        if (window.CSS && CSS.supports && CSS.supports('transition-timing-function', 'linear(0, 1)')) {
            SPRING = 'linear(0, 0.107, 0.325, 0.559, 0.76, 0.906, 0.998, 1.045, 1.061, 1.058, 1.046, 1.031, 1.017, 1.008, 1.001, 0.998, 0.996, 0.996, 0.997, 0.998, 0.999, 0.999, 1, 1, 1)';
            SPRING_MS = 720;
            POP = 'linear(0, 0.31, 0.828, 1.211, 1.302, 1.188, 1.031, 0.926, 0.91, 0.947, 0.997, 1.025, 1.027, 1.014, 0.999, 0.992, 0.992, 0.996, 1.001, 1.003, 1.002, 1.001, 1, 0.999, 1)';
            POP_MS = 900;
        }
    } catch (e) {}

    function $(id) { return document.getElementById(id); }
    function animate(el, frames, opts) {
        if (!canAnimate || !el) return null;
        try { return el.animate(frames, opts); } catch (e) { return null; }
    }
    function isShown(el) {
        return !!el && el.offsetParent !== null;
    }
    function safe(fn) {
        return function () {
            try { return fn.apply(this, arguments); } catch (e) { /* 見た目だけの処理なので握りつぶす */ }
        };
    }
    function bounce() {
        try { return getComputedStyle(document.documentElement).getPropertyValue('--pl-bounce').trim() !== '0'; } catch (e) { return true; }
    }
    var CHECK_SVG = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>';

    /* ------------------------------------------------------------------
       1. 進み具合（ステップ表示）
       ------------------------------------------------------------------ */
    var steps = [];
    var stepsNav = null;

    function summaryHas(prefix) {
        var box = $('summary-content');
        return !!box && !!box.querySelector('.summary-edit-button[data-field^="' + prefix + '"]');
    }
    function infoFields() {
        return ['name-field', 'phone-field', 'email-field', 'email-confirm-field']
            .map($).filter(function (f) { return f && f.querySelector('input'); });
    }
    function firstEmptyInfoField() {
        var list = infoFields();
        for (var i = 0; i < list.length; i++) {
            var input = list[i].querySelector('input');
            if (isShown(list[i]) && !input.value.trim()) return list[i];
        }
        return null;
    }
    function infoDone() {
        var shown = infoFields().filter(isShown);
        if (!shown.length) return true;
        if (firstEmptyInfoField()) return false;
        var a = $('customer-email'), b = $('customer-email-confirm');
        if (a && b && isShown(a) && isShown(b) && a.value.trim() !== b.value.trim()) return false;
        return true;
    }

    function buildSteps() {
        var content = document.querySelector('.form-content');
        if (!content || content.querySelector('.pl-steps') || content.querySelector('.success')) return;
        var defs = [];
        if (infoFields().length) {
            defs.push({ label: 'お客様情報', done: infoDone, target: function () { return firstEmptyInfoField() || infoFields()[0]; }, anchor: function () { return infoFields()[0]; } });
        }
        if ($('menu-field')) {
            defs.push({ label: 'メニュー', done: function () { return summaryHas('menu-field'); }, target: function () { return $('menu-field'); } });
        }
        if ($('datetime-field')) {
            defs.push({ label: '日時', done: function () { return summaryHas('datetime-field'); }, target: function () { return isShown($('datetime-field')) ? $('datetime-field') : $('menu-field'); }, anchor: function () { return $('datetime-field'); } });
        }
        if (defs.length < 2) return; // 項目が少ないフォームでは出さない
        defs.push({ label: '確認・送信', done: function () { return false; }, target: function () { return document.querySelector('.summary-box') || $('submit-button'); } });

        stepsNav = document.createElement('nav');
        stepsNav.className = 'pl-steps';
        stepsNav.setAttribute('aria-label', '入力の進み具合');
        var ol = document.createElement('ol');
        steps = defs.map(function (def, i) {
            var li = document.createElement('li');
            li.className = 'pl-step';
            li.setAttribute('role', 'button');
            li.setAttribute('tabindex', '0');
            li.innerHTML = '<span class="pl-step-dot">' + (i + 1) + CHECK_SVG + '</span><span class="pl-step-label">' + def.label + '</span>';
            var go = safe(function () {
                var t = def.target();
                if (t && isShown(t)) t.scrollIntoView({ behavior: reduceMotion ? 'auto' : 'smooth', block: 'center' });
            });
            li.addEventListener('click', go);
            li.addEventListener('keydown', function (e) {
                if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); go(); }
            });
            ol.appendChild(li);
            return { el: li, def: def };
        });
        stepsNav.appendChild(ol);
        content.insertBefore(stepsNav, content.firstChild);
        updateSteps();
    }

    // チェック = 入力済みかどうか / 青いリング = いま画面に見えている場所（スクロール連動）
    function currentStepIndex() {
        var doc = document.documentElement;
        // 一番下までスクロールしたら最後のステップ
        if (window.innerHeight + window.pageYOffset >= doc.scrollHeight - 4) return steps.length - 1;
        var line = window.innerHeight * 0.42;
        var idx = 0;
        steps.forEach(function (s, i) {
            var t = s.def.anchor ? s.def.anchor() : s.def.target();
            if (!t || !isShown(t)) return;
            if (t.getBoundingClientRect().top <= line) idx = i;
        });
        return idx;
    }
    var updateSteps = safe(function () {
        if (!stepsNav || !stepsNav.isConnected) return;
        var cur = currentStepIndex();
        steps.forEach(function (s, i) {
            var done = i < steps.length - 1 && s.def.done();
            s.el.classList.toggle('is-done', done);
            s.el.classList.toggle('is-current', i === cur);
            s.el.classList.toggle('is-reached', i <= cur);
            if (i === cur) s.el.setAttribute('aria-current', 'step'); else s.el.removeAttribute('aria-current');
        });
        updateRemaining();
    });
    var stepsTimer = 0;
    function queueSteps() {
        clearTimeout(stepsTimer);
        stepsTimer = setTimeout(updateSteps, 60);
    }
    var scrollTick = false;
    function onScroll() {
        if (scrollTick) return;
        scrollTick = true;
        (window.requestAnimationFrame || setTimeout)(function () { scrollTick = false; updateSteps(); });
    }

    /* ------------------------------------------------------------------
       2. メールアドレスの一致表示
       ------------------------------------------------------------------ */
    function setupEmailMatch() {
        var a = $('customer-email'), b = $('customer-email-confirm');
        var fa = $('email-field'), fb = $('email-confirm-field');
        if (!a || !b || !fa || !fb) return;
        var looksValid = function (v) { return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v); };
        var sync = safe(function () {
            var va = a.value.trim(), vb = b.value.trim();
            fa.classList.toggle('pl-ok', looksValid(va));
            fb.classList.toggle('pl-ok', !!vb && va === vb && looksValid(va));
            // 入力途中は赤くしない。確認欄から離れた時点で不一致なら赤 + 小さく揺らす
            if (!vb || va === vb || va.indexOf(vb) === 0) fb.classList.remove('pl-ng');
        });
        a.addEventListener('input', sync);
        b.addEventListener('input', sync);
        b.addEventListener('blur', safe(function () {
            var va = a.value.trim(), vb = b.value.trim();
            var bad = !!vb && va !== vb;
            fb.classList.toggle('pl-ng', bad);
            if (bad && !reduceMotion) {
                fb.classList.remove('pl-shake');
                void fb.offsetWidth;
                fb.classList.add('pl-shake');
            }
        }));
        sync();
    }

    /* ------------------------------------------------------------------
       3. カテゴリー開閉・サブメニューの出現
       ------------------------------------------------------------------ */
    function setupCategoryMotion() {
        var root = $('menu-field');
        if (!root || typeof MutationObserver === 'undefined') return;
        var wasOpen = new WeakMap();
        root.querySelectorAll('.category-section').forEach(function (sec) {
            wasOpen.set(sec, sec.style.display !== 'none');
        });
        new MutationObserver(safe(function (records) {
            records.forEach(function (r) {
                if (r.type === 'attributes') {
                    var sec = r.target;
                    if (!sec.classList || !sec.classList.contains('category-section')) return;
                    var open = sec.style.display !== 'none';
                    var before = wasOpen.get(sec);
                    wasOpen.set(sec, open);
                    if (open && before === false) openSection(sec);
                } else {
                    r.addedNodes.forEach(function (n) {
                        if (n.nodeType === 1 && n.classList && n.classList.contains('submenu-container')) {
                            animate(n, [{ opacity: 0, transform: 'translateY(-8px)' }, { opacity: 1, transform: 'none' }], { duration: 420, easing: EASE });
                        }
                    });
                }
            });
        })).observe(root, { attributes: true, attributeFilter: ['style'], childList: true, subtree: true });
    }
    function openSection(sec) {
        var h = sec.offsetHeight;
        if (!h) return;
        var prevOverflow = sec.style.overflow;
        sec.style.overflow = 'hidden';
        var anim = animate(sec, [{ height: '0px', opacity: 0 }, { height: h + 'px', opacity: 1 }], { duration: 460, easing: EASE });
        var restore = function () { sec.style.overflow = prevOverflow; };
        if (anim) { anim.onfinish = restore; anim.oncancel = restore; } else restore();
        // 中の項目を上から順に出す
        var items = sec.querySelectorAll('.menu-item, .category-option-item, .menu-option-item');
        for (var i = 0; i < items.length && i < 8; i++) {
            animate(items[i], [{ opacity: 0, transform: 'translateY(10px)' }, { opacity: 1, transform: 'none' }],
                { duration: 480, delay: 60 + i * 45, easing: EASE, fill: 'backwards' });
        }
    }

    /* ------------------------------------------------------------------
       4. 選んだ瞬間の「ポン」
       ------------------------------------------------------------------ */
    function setupPressPop() {
        document.addEventListener('click', safe(function (e) {
            if (!e.target || !e.target.closest) return;
            var el = e.target.closest('.menu-item, .submenu-item, .menu-option-item, .category-option-item, .choice-button, .choice-label, .agreement-button');
            if (!el) return;
            if (bounce()) animate(el, [{ transform: 'scale(0.965)' }, { transform: 'scale(1)' }], { duration: POP_MS, easing: POP });
            else animate(el, [{ transform: 'scale(0.985)' }, { transform: 'scale(1)' }], { duration: 320, easing: EASE });
        }), true);
    }

    /* ------------------------------------------------------------------
       5. カレンダー: 週・月の切り替えと月表示のロール
       ------------------------------------------------------------------ */
    function setupCalendarMotion() {
        var table = $('calendar-table'), month = $('current-month');
        if (!table || typeof MutationObserver === 'undefined') return;
        var dir = 0;
        document.addEventListener('click', function (e) {
            var btn = e.target && e.target.closest ? e.target.closest('.month-button, .week-button') : null;
            if (!btn) return;
            var call = btn.getAttribute('onclick') || '';
            dir = call.indexOf("'prev'") !== -1 ? -1 : 1;
            setCalendarBusy(true);
        }, true);
        new MutationObserver(safe(function () {
            setCalendarBusy(false);
            if (!dir) return; // 枠を選んだだけの再描画では動かさない
            var d = dir;
            dir = 0;
            animate(table, [{ opacity: 0.25, transform: 'translateX(' + (d * 14) + 'px)' }, { opacity: 1, transform: 'none' }], { duration: 380, easing: EASE });
        })).observe(table, { childList: true });
    }

    /* ------------------------------------------------------------------
       6. ご予約内容: 新しく入った行だけ光らせて出す
       ------------------------------------------------------------------ */
    function setupSummaryMotion() {
        var box = $('summary-content');
        if (!box || typeof MutationObserver === 'undefined') return;
        var keyOf = function (item) {
            var s = item.querySelector('strong');
            return s ? s.textContent : item.textContent.slice(0, 12);
        };
        var known = {};
        box.querySelectorAll('.summary-item').forEach(function (it) { known[keyOf(it)] = true; });
        new MutationObserver(safe(function () {
            var now = {};
            box.querySelectorAll('.summary-item').forEach(function (it) {
                var k = keyOf(it);
                now[k] = true;
                if (!known[k]) {
                    animate(it, [{ opacity: 0, transform: 'translateY(8px)' }, { opacity: 1, transform: 'none' }], { duration: 420, easing: EASE });
                }
            });
            known = now;
            queueSteps();
        })).observe(box, { childList: true });
    }

    /* ------------------------------------------------------------------
       7. 予約するボタン（送信中）と完了画面
       ------------------------------------------------------------------ */
    function setupSubmitState() {
        var btn = $('submit-button');
        if (!btn || typeof MutationObserver === 'undefined') return;
        var sync = safe(function () {
            btn.classList.toggle('pl-loading', btn.disabled && /送信中|処理中|登録中/.test(btn.textContent || ''));
        });
        new MutationObserver(sync).observe(btn, { attributes: true, attributeFilter: ['disabled'], childList: true, characterData: true, subtree: true });
        sync();
    }
    function setupSuccess() {
        var content = document.querySelector('.form-content');
        if (!content || typeof MutationObserver === 'undefined') return;
        var enhance = safe(function () {
            var ok = content.querySelector(':scope > .success');
            if (!ok || ok.classList.contains('pl-success')) return;
            ok.classList.add('pl-success');
            var mark = document.createElement('div');
            mark.className = 'pl-success-mark';
            mark.setAttribute('aria-hidden', 'true');
            mark.innerHTML = CHECK_SVG;
            if (!reduceMotion) {
                var burst = document.createElement('span');
                burst.className = 'pl-burst';
                var colors = ['var(--primary-color)', 'var(--accent-color)', '#22a55b', '#f5b83d', '#ff7a90'];
                var html = '';
                for (var i = 0; i < 14; i++) {
                    var ang = (Math.PI * 2 * i) / 14 + (i % 2 ? 0.18 : -0.12);
                    var dist = 58 + (i % 3) * 16;
                    html += '<i style="--pl-x:' + Math.round(Math.cos(ang) * dist) + 'px;--pl-y:' + Math.round(Math.sin(ang) * dist) + 'px;background:' + colors[i % colors.length] + ';' + (i % 2 ? 'width:6px;height:6px;' : '') + '"></i>';
                }
                burst.innerHTML = html;
                mark.appendChild(burst);
            }
            ok.insertBefore(mark, ok.firstChild);
            appendBooked(ok);
            var nav = $('sideNav');
            if (nav) nav.classList.add('pl-hidden');
            try { content.scrollIntoView({ behavior: reduceMotion ? 'auto' : 'smooth', block: 'start' }); } catch (e) {}
        });
        new MutationObserver(enhance).observe(content, { childList: true });
        enhance();
    }

    /* ------------------------------------------------------------------
       8. 追従ナビ: 送信ボタンが見えている間は隠す
       ------------------------------------------------------------------ */
    function setupSideNav() {
        var nav = $('sideNav'), btn = $('submit-button');
        if (!nav || !btn || typeof IntersectionObserver === 'undefined') return;
        new IntersectionObserver(safe(function (entries) {
            // 完了画面でボタン自体が消えた後は、隠したままにする
            nav.classList.toggle('pl-hidden', !btn.isConnected || entries[entries.length - 1].isIntersecting);
        }), { threshold: 0.2 }).observe(btn);
    }

    /* ------------------------------------------------------------------
       9. 残りの項目（ご予約内容の下の案内 ＋ 画面下の細いバー）  共-19 / D-1
       ------------------------------------------------------------------ */
    var todoBox = null, todoBar = null;
    function remainingSteps() {
        // メニュー変更フォーム: 「変更内容」からは入力済みかどうかを判定できないので、残りの項目は無い扱いにする
        // （入力のチェックは、送信のときに予約フォームの本体が行う）
        if (document.body.classList.contains('menu-change-mode')) return [];
        return steps.filter(function (s, i) { return i < steps.length - 1 && !s.def.done(); });
    }
    function goToStep(s) {
        var t = s.def.target();
        if (t && isShown(t)) t.scrollIntoView({ behavior: reduceMotion ? 'auto' : 'smooth', block: 'center' });
    }
    function setupRemaining() {
        var summary = $('summary-content');
        if (!steps.length) return;
        if (summary && !todoBox) {
            todoBox = document.createElement('div');
            todoBox.className = 'pl-todo';
            summary.parentNode.insertBefore(todoBox, summary.nextSibling);
        }
        if (!todoBar) {
            // 既定では非表示。テーマ側（カード分割など）が表示に切り替える
            todoBar = document.createElement('button');
            todoBar.type = 'button';
            todoBar.className = 'pl-todo-bar';
            todoBar.addEventListener('click', safe(function () {
                var left = remainingSteps();
                if (left.length) goToStep(left[0]);
            }));
            document.body.appendChild(todoBar);
        }
        // 進み具合の表示を作ったとき（この入れ物ができる前）に 1 回数えているので、次の回で必ず描き直す
        // （そのままだと、入力が変わるまで「あと ○ 項目」が空のままになる）
        lastRemainKey = null;
        updateRemaining();
    }
    var lastRemainKey = null;
    var updateRemaining = safe(function () {
        if (!steps.length) return;
        var left = remainingSteps();
        var key = left.map(function (s) { return s.def.label; }).join('|');
        document.body.classList.toggle('pl-all-done', left.length === 0);
        if (key === lastRemainKey) return;
        lastRemainKey = key;
        if (todoBox && todoBox.isConnected) {
            todoBox.innerHTML = '';
            todoBox.classList.toggle('is-done', left.length === 0);
            var lead = document.createElement('span');
            lead.className = 'pl-todo-lead';
            lead.textContent = left.length ? 'あと ' + left.length + ' 項目' : '入力がそろいました。内容をご確認ください。';
            todoBox.appendChild(lead);
            left.forEach(function (s) {
                var b = document.createElement('button');
                b.type = 'button';
                b.className = 'pl-todo-chip';
                b.textContent = s.def.label;
                b.addEventListener('click', safe(function () { goToStep(s); }));
                todoBox.appendChild(b);
            });
        }
        if (todoBar) {
            todoBar.innerHTML = left.length
                ? '<span class="pl-todo-bar-count">あと ' + left.length + ' 項目</span><span class="pl-todo-bar-names"></span><span class="pl-todo-bar-go" aria-hidden="true">入力する</span>'
                : '';
            var names = todoBar.querySelector('.pl-todo-bar-names');
            if (names) names.textContent = left.map(function (s) { return s.def.label; }).join('・');
        }
    });

    /* ------------------------------------------------------------------
       10. オプションの選択状態に印を付ける  共-5
       既存スクリプトは選んだオプションの色を直接書き換える（クラスは付けない）。
       その色の変化を見て .pl-opt-on を付け外しする。
       ------------------------------------------------------------------ */
    function setupOptionState() {
        var root = $('menu-field');
        if (!root || typeof MutationObserver === 'undefined') return;
        var SEL = '.menu-option-item, .category-option-item';
        var sync = function (el) {
            var bg = (el.style.backgroundColor || '').replace(/\s/g, '').toLowerCase();
            var on = el.classList.contains('selected') || (!!bg && bg !== 'white' && bg !== '#fff' && bg !== '#ffffff' && bg !== 'rgb(255,255,255)' && bg !== 'transparent');
            if (on !== el.classList.contains('pl-opt-on')) {
                el.classList.toggle('pl-opt-on', on);
                el.setAttribute('aria-pressed', on ? 'true' : 'false');
            }
        };
        var syncAll = safe(function () { root.querySelectorAll(SEL).forEach(sync); });
        new MutationObserver(safe(function (records) {
            var all = false;
            records.forEach(function (r) {
                if (r.type === 'attributes' && r.target.matches && r.target.matches(SEL)) sync(r.target);
                else if (r.type === 'childList') all = true;
            });
            if (all) syncAll();
        })).observe(root, { attributes: true, attributeFilter: ['style', 'class'], childList: true, subtree: true });
        syncAll();
        setTimeout(syncAll, 600);
    }

    /* ------------------------------------------------------------------
       11. カテゴリー: 閉じるときに下の項目が跳ねないようにする ＋ 開閉状態の読み上げ  共-13 / 共-16
       閉じる処理は既存スクリプトが一瞬で行う。閉じた直後に、同じ高さの空白を置いて
       それを縮めることで、下に続く項目が滑らかに上がってくるようにする。
       ------------------------------------------------------------------ */
    function setupCategoryClose() {
        var root = $('menu-field');
        if (!root || typeof MutationObserver === 'undefined') return;
        var heights = new WeakMap();
        var open = new WeakMap();
        var sections = root.querySelectorAll('.category-section');
        var headerOf = function (sec) {
            var id = (sec.id || '').replace('category-section-', '');
            return id ? root.querySelector('.category-header[data-category-id="' + id + '"]') : null;
        };
        var remember = function (sec) { var h = sec.offsetHeight; if (h > 0) heights.set(sec, h); };
        sections.forEach(function (sec) {
            var isOpen = sec.style.display !== 'none';
            open.set(sec, isOpen);
            remember(sec);
            var h = headerOf(sec);
            if (h) h.setAttribute('aria-expanded', isOpen ? 'true' : 'false');
        });
        if (typeof ResizeObserver !== 'undefined') {
            var ro = new ResizeObserver(safe(function (entries) { entries.forEach(function (e) { remember(e.target); }); }));
            sections.forEach(function (sec) { ro.observe(sec); });
        }
        new MutationObserver(safe(function (records) {
            records.forEach(function (r) {
                var sec = r.target;
                if (!sec.classList || !sec.classList.contains('category-section')) return;
                var isOpen = sec.style.display !== 'none';
                var was = open.get(sec);
                open.set(sec, isOpen);
                var h = headerOf(sec);
                if (h) h.setAttribute('aria-expanded', isOpen ? 'true' : 'false');
                if (was && !isOpen && canAnimate) {
                    var px = heights.get(sec) || 0;
                    if (!px) return;
                    var spacer = document.createElement('div');
                    spacer.className = 'pl-collapse-spacer';
                    spacer.setAttribute('aria-hidden', 'true');
                    sec.parentNode.insertBefore(spacer, sec.nextSibling);
                    var anim = animate(spacer, [{ height: px + 'px' }, { height: '0px' }], { duration: 320, easing: EASE });
                    var done = function () { if (spacer.parentNode) spacer.parentNode.removeChild(spacer); };
                    if (anim) { anim.onfinish = done; anim.oncancel = done; } else done();
                }
            });
        })).observe(root, { attributes: true, attributeFilter: ['style'], subtree: true });
    }

    /* ------------------------------------------------------------------
       12. カレンダー: 読み込み中の表示・表示中の週の日付・土日の色  共-14 / 共-18 / 共-3
       ------------------------------------------------------------------ */
    var busyTimer = 0;
    function setCalendarBusy(on) {
        var wrap = document.querySelector('.calendar-table-wrapper');
        if (!wrap) return;
        clearTimeout(busyTimer);
        wrap.classList.toggle('pl-busy', !!on);
        // 取得に失敗して再描画が来なくても、薄いまま残さない
        if (on) busyTimer = setTimeout(function () { wrap.classList.remove('pl-busy'); }, 6000);
    }
    function setupCalendarExtras() {
        var table = $('calendar-table'), month = $('current-month');
        if (!table || typeof MutationObserver === 'undefined') return;
        var lastLabel = month ? month.textContent : '';
        var decorate = safe(function () {
            var heads = table.querySelectorAll('thead th:not(:first-child)');
            if (!heads.length) return;
            heads.forEach(function (th) {
                var t = th.textContent || '';
                th.classList.toggle('pl-sat', t.indexOf('土') !== -1);
                th.classList.toggle('pl-sun', t.indexOf('日') !== -1);
            });
            if (!month) return;
            // 見出しを「表示中の週」に合わせる（既存スクリプトが入れた「2026年11月」から年だけ借りる）
            var first = (heads[0].textContent.match(/(\d{1,2})\/(\d{1,2})/) || []);
            var last = (heads[heads.length - 1].textContent.match(/(\d{1,2})\/(\d{1,2})/) || []);
            var ym = (month.getAttribute('data-pl-orig') || month.textContent || '').match(/(\d{4})年\s*(\d{1,2})月/);
            var current = month.textContent || '';
            if (/年\s*\d{1,2}月$/.test(current)) month.setAttribute('data-pl-orig', current);
            ym = (month.getAttribute('data-pl-orig') || '').match(/(\d{4})年\s*(\d{1,2})月/);
            if (!first.length || !last.length || !ym) return;
            // 年またぎ: 見出しの月より週の先頭の月が大きければ前年の週（例: 1月表示で 12/29 始まり）
            var year = parseInt(ym[1], 10);
            if (parseInt(first[1], 10) > parseInt(ym[2], 10) && parseInt(ym[2], 10) === 1) year -= 1;
            var label = year + '年 ' + first[1] + '/' + first[2] + '〜' + last[1] + '/' + last[2];
            if (month.textContent !== label) month.textContent = label;
            if (label !== lastLabel) {
                lastLabel = label;
                animate(month, [{ opacity: 0, transform: 'translateY(70%)' }, { opacity: 1, transform: 'none' }], { duration: SPRING_MS, easing: SPRING });
            }
        });
        new MutationObserver(decorate).observe(table, { childList: true });
        if (month) new MutationObserver(safe(function () { if (/年\s*\d{1,2}月$/.test(month.textContent || '')) decorate(); })).observe(month, { childList: true, characterData: true, subtree: true });
        decorate();
    }

    /* ------------------------------------------------------------------
       13. ヘッダーの重複・入力欄のまとまり・完了画面の予約内容  共-17 / D-2 / 共-20
       ------------------------------------------------------------------ */
    function setupHeader() {
        var head = document.querySelector('.form-header');
        if (!head) return;
        var h1 = head.querySelector('h1'), p = head.querySelector('p');
        if (h1 && p && h1.textContent.trim() === p.textContent.trim()) p.classList.add('pl-dup');
    }
    // 文字入力だけの項目が続くところに印を付ける（カード分割テーマが 1 枚のカードにまとめる）
    var groupFields = safe(function () {
        var content = document.querySelector('.form-content');
        if (!content) return;
        var run = [];
        var flush = function () {
            run.forEach(function (el, i) {
                el.classList.toggle('pl-group-first', run.length > 1 && i === 0);
                el.classList.toggle('pl-group-mid', run.length > 1 && i > 0 && i < run.length - 1);
                el.classList.toggle('pl-group-last', run.length > 1 && i === run.length - 1);
            });
            run = [];
        };
        Array.prototype.forEach.call(content.children, function (el) {
            if (!isShown(el)) return;
            var simple = el.classList.contains('field') && !!el.querySelector(':scope > input.input') &&
                !el.querySelector('button, select, textarea, .choice-label');
            if (simple) run.push(el);
            else { flush(); el.classList.remove('pl-group-first', 'pl-group-mid', 'pl-group-last'); }
        });
        flush();
    });
    // 送信の直前に「メニュー・担当・日時」の行を控えておき、完了画面に出す
    var bookedRows = [];
    function setupBookedCapture() {
        var btn = $('submit-button');
        if (!btn) return;
        btn.addEventListener('click', safe(function () {
            var box = $('summary-content');
            if (!box) return;
            bookedRows = [];
            box.querySelectorAll('.summary-item').forEach(function (item) {
                var edit = item.querySelector('.summary-edit-button');
                var f = edit ? (edit.getAttribute('data-field') || '') : '';
                if (!/^(menu-field|staff-field|datetime-field|stay-field)/.test(f)) return;
                var clone = item.cloneNode(true);
                clone.querySelectorAll('button').forEach(function (b) { b.parentNode.removeChild(b); });
                clone.removeAttribute('style');
                clone.className = 'pl-booked-row';
                bookedRows.push(clone);
            });
        }), true);
    }
    function appendBooked(ok) {
        if (!bookedRows.length || ok.querySelector('.pl-booked')) return;
        var box = document.createElement('div');
        box.className = 'pl-booked';
        var title = document.createElement('div');
        title.className = 'pl-booked-title';
        title.textContent = 'ご予約内容';
        box.appendChild(title);
        bookedRows.forEach(function (r) { box.appendChild(r); });
        ok.appendChild(box);
    }

    /* ------------------------------------------------------------------
       起動
       ------------------------------------------------------------------ */
    var init = safe(function () {
        [buildSteps, setupEmailMatch, setupCategoryMotion, setupPressPop, setupCalendarMotion,
            setupSummaryMotion, setupSubmitState, setupSuccess, setupSideNav,
            setupRemaining, setupOptionState, setupCategoryClose, setupCalendarExtras, setupHeader, setupBookedCapture, groupFields].forEach(function (fn) { safe(fn)(); });
        document.addEventListener('input', queueSteps, true);
        document.addEventListener('change', queueSteps, true);
        document.addEventListener('click', queueSteps, true);
        window.addEventListener('scroll', onScroll, { passive: true });
        window.addEventListener('resize', onScroll, { passive: true });
        // メニュー変更フォームに切り替わったら（予約の内容を読み込んだあとに切り替わる）、残りの項目を数え直す
        if (typeof MutationObserver !== 'undefined') {
            var wasChangeMode = document.body.classList.contains('menu-change-mode');
            new MutationObserver(safe(function () {
                var now = document.body.classList.contains('menu-change-mode');
                if (now === wasChangeMode) return;
                wasChangeMode = now;
                queueSteps();
            })).observe(document.body, { attributes: true, attributeFilter: ['class'] });
        }
        // 既存スクリプトの初期化（前回入力の復元など）が終わった後にもう一度そろえる
        setTimeout(updateSteps, 400);
        setTimeout(function () { document.body.classList.add('pl-ready'); updateSteps(); groupFields(); }, 1100);
    });
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
    else init();
})();
