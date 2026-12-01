/* ==========================================================================
   予約フォーム 1 画面 1 ステップ化（JS）  ※ テーマ E（アプリ風）専用
   polish.js の「後ろ」に置く。フォームの項目そのものは動かさず、
   「いまのステップ以外の項目を隠す」だけで 4 画面に分ける。
   既存の予約処理（入力チェック・送信）は書き換えない。

   1 か所だけ既存の動きに手を足している:
   既存スクリプトは未入力の項目へ scrollIntoView で移動する。隠れている
   ステップの項目だと移動できないため、scrollIntoView が呼ばれたら先に
   そのステップへ切り替える（「修正」ボタンもこの仕組みで該当画面へ戻る）。
   ========================================================================== */
(function () {
    'use strict';
    if (window.__plWizardInit) return;
    window.__plWizardInit = true;

    var EASE = 'cubic-bezier(0.22, 1, 0.36, 1)';
    var reduceMotion = false;
    try { reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches; } catch (e) {}

    var DEFS = {
        info: { title: 'お客様情報', lead: 'ご連絡先を入力してください。', next: '次へ' },
        menu: { title: 'メニュー', lead: 'ご希望のメニューをお選びください。', next: '次へ' },
        datetime: { title: '日時', lead: 'ご希望の日時をお選びください。', next: '確認へ進む' },
        confirm: { title: 'ご確認', lead: '内容をご確認のうえ、予約を確定してください。', next: '' }
    };
    var ORDER = ['info', 'menu', 'datetime', 'confirm'];

    var content, head, bar, nextBtn, backBtn, errorEl, countEl, fillEl, titleEl, leadEl;
    var steps = [];      // 実際に項目があるステップのキー（順番どおり）
    var current = 0;
    var maxVisited = 0;  // いちばん先まで進んだステップ（そこまでは名前を押して戻れる）
    var depth = 0;       // 履歴に積んだ数（「戻る」で 1 つずつ戻すため）
    var namesEl;
    var intro;             // 大きな見出し（ステップ分けをやめるときに消す）
    var originalScroll;    // 差し替える前の scrollIntoView
    var scrollHooked = false;
    var stopped = false;   // ステップ分けをやめた（メニュー変更フォームなど）

    /* ---- このシステム向けの安全策 ----
       メニュー変更フォーム（?change=）と、空き待ちのお知らせから開いたフォーム（?waitlist=）は、
       メニュー・日時が入力済みの状態で開く。画面を分けると行き先が分かりにくいので、
       ステップ分けをせず 1 画面で表示する（色や部品の見た目はこのデザインのまま）。
       LIFF は URL を liff.state に入れて渡すことがあるので、そちらも見る */
    function isSpecialEntry() {
        try {
            var search = String(window.location.search || '');
            var all = search;
            var m = /[?&]liff\.state=([^&]*)/.exec(search);
            if (m) all += '&' + decodeURIComponent(m[1]);
            return /(^|[?&])(change|waitlist)=/.test(all);
        } catch (e) { return false; }
    }
    function stop() {
        if (stopped) return;
        stopped = true;
        try {
            if (scrollHooked) {
                if (originalScroll) Element.prototype.scrollIntoView = originalScroll;
                else delete Element.prototype.scrollIntoView;
                scrollHooked = false;
            }
        } catch (e) {}
        try {
            document.body.classList.remove('pl-wz', 'pl-wz-last', 'pl-wz-typing');
            [head, intro, bar].forEach(function (el) { if (el && el.parentNode) el.parentNode.removeChild(el); });
            if (content) {
                Array.prototype.forEach.call(content.children, function (el) { el.classList.remove('pl-wz-hide', 'pl-wz-solo'); });
            }
        } catch (e) {}
    }

    function $(id) { return document.getElementById(id); }
    function isShown(el) { return !!el && el.offsetParent !== null; }
    function summaryHas(prefix) {
        var box = $('summary-content');
        return !!box && !!box.querySelector('.summary-edit-button[data-field^="' + prefix + '"]');
    }

    /* ---- 項目をステップに振り分ける（上から順に、境目の項目が来たら次のステップ） ---- */
    function keyStartingAt(el) {
        var id = el.id || '';
        if (id === 'menu-field') return 'menu';
        if (/^datetime-field/.test(id) || id === 'stay-field') return 'datetime';
        if (id === 'message-field' || (el.classList && el.classList.contains('summary-box'))) return 'confirm';
        return null;
    }
    function assign() {
        var key = 'info';
        var used = {};
        Array.prototype.forEach.call(content.children, function (el) {
            if (el.classList.contains('pl-steps')) return;
            var k = keyStartingAt(el);
            if (k && ORDER.indexOf(k) > ORDER.indexOf(key)) key = k;
            el.setAttribute('data-pl-wz', key);
            used[key] = true;
        });
        ORDER.forEach(function (k) {
            var fields = Array.prototype.filter.call(content.children, function (el) { return el.getAttribute('data-pl-wz') === k && el.classList.contains('field'); });
            fields.forEach(function (el) { el.classList.toggle('pl-wz-solo', fields.length === 1 && k !== 'info' && k !== 'confirm'); });
        });
        var keepKey = steps[current];
        steps = ORDER.filter(function (k) { return used[k]; });
        var idx = steps.indexOf(keepKey);
        current = idx >= 0 ? idx : Math.min(current, Math.max(0, steps.length - 1));
    }

    function apply() {
        var key = steps[current];
        Array.prototype.forEach.call(content.children, function (el) {
            var k = el.getAttribute('data-pl-wz');
            if (k) el.classList.toggle('pl-wz-hide', k !== key);
        });
        var def = DEFS[key] || DEFS.info;
        var last = current === steps.length - 1;
        countEl.textContent = 'STEP ' + (current + 1) + ' / ' + steps.length;
        fillEl.style.transform = 'scaleX(' + ((current + 1) / steps.length) + ')';
        titleEl.textContent = def.title;
        leadEl.textContent = def.lead;
        backBtn.disabled = current === 0;
        nextBtn.textContent = def.next || '次へ';
        document.body.classList.toggle('pl-wz-last', last);
        setError('');
        renderNames();
    }

    function renderNames() {
        if (!namesEl) return;
        if (namesEl.children.length !== steps.length) {
            namesEl.innerHTML = '';
            steps.forEach(function (k, i) {
                var li = document.createElement('li');
                li.style.flex = '1 1 0';
                li.style.minWidth = '0';
                var b = document.createElement('button');
                b.type = 'button';
                b.className = 'pl-wz-name';
                b.style.width = '100%';
                b.textContent = (DEFS[k] || DEFS.info).title;
                b.addEventListener('click', function () { if (i <= maxVisited && i !== current) go(i); });
                li.appendChild(b);
                namesEl.appendChild(li);
            });
        }
        Array.prototype.forEach.call(namesEl.querySelectorAll('.pl-wz-name'), function (b, i) {
            b.classList.toggle('is-current', i === current);
            b.classList.toggle('is-visited', i !== current && i <= maxVisited);
            b.disabled = i > maxVisited;
            if (i === current) b.setAttribute('aria-current', 'step'); else b.removeAttribute('aria-current');
        });
    }

    // fromHistory: ブラウザの「戻る／進む」から呼ばれたとき（履歴には積まない）
    function go(index, silent, fromHistory) {
        index = Math.max(0, Math.min(steps.length - 1, index));
        if (index === current) return;
        var dir = index > current ? 1 : -1;
        current = index;
        if (current > maxVisited) maxVisited = current;
        if (!fromHistory) {
            try {
                if (silent) history.replaceState({ plWz: current }, '');
                else { history.pushState({ plWz: current }, ''); depth++; }
            } catch (e) {}
        }
        apply();
        if (!silent) window.scrollTo(0, 0);
        if (reduceMotion || !head.animate) return;
        var frames = [{ opacity: 0, transform: 'translateX(' + (dir * 28) + 'px)' }, { opacity: 1, transform: 'none' }];
        [titleEl, leadEl].concat(Array.prototype.filter.call(content.children, function (el) {
            return el.getAttribute('data-pl-wz') === steps[current];
        })).forEach(function (el, i) {
            try { el.animate(frames, { duration: 420, delay: Math.min(i, 6) * 35, easing: EASE, fill: 'backwards' }); } catch (e) {}
        });
    }

    /* ---- 「次へ」を押したときの軽い確認（最終的な入力チェックは既存の送信処理が行う） ---- */
    function setError(msg) {
        errorEl.textContent = msg || '';
        errorEl.classList.toggle('is-shown', !!msg);
    }
    function nudge(field) {
        if (!field) return;
        var input = field.querySelector('input, textarea, select');
        try { field.scrollIntoView({ behavior: reduceMotion ? 'auto' : 'smooth', block: 'center' }); } catch (e) {}
        if (input && isShown(input)) { try { input.focus({ preventScroll: true }); } catch (e) {} }
        if (reduceMotion) return;
        field.classList.remove('pl-shake');
        void field.offsetWidth;
        field.classList.add('pl-shake');
    }
    function check(key) {
        if (key === 'info') {
            var ids = ['name-field', 'phone-field', 'email-field', 'email-confirm-field'];
            for (var i = 0; i < ids.length; i++) {
                var f = $(ids[i]);
                var input = f && f.querySelector('input');
                if (!f || !input || !isShown(f) || !f.querySelector('.field-label .required')) continue;
                if (!input.value.trim()) return { field: f, msg: '未入力の項目があります。' };
            }
            var a = $('customer-email'), b = $('customer-email-confirm');
            if (a && b && isShown(a) && isShown(b) && a.value.trim() !== b.value.trim()) {
                return { field: $('email-confirm-field'), msg: 'メールアドレスが一致しません。' };
            }
            // 「必須」の付いた選択ボタン（性別・来店回数など）が未選択
            var groups = content.querySelectorAll('[data-pl-wz="info"].field');
            for (var g = 0; g < groups.length; g++) {
                var fld = groups[g];
                if (!isShown(fld) || !fld.querySelector('.field-label .required')) continue;
                if (fld.querySelector('.choice-button, .choice-label') && !fld.querySelector('.choice-button.selected, .choice-label.selected')) {
                    return { field: fld, msg: '未選択の項目があります。' };
                }
            }
        }
        if (key === 'menu') {
            var dt = $('datetime-field');
            // 日時の欄が「メニューを選ぶまで非表示」のフォームでは、メニュー未選択のまま進めない
            if (dt && dt.style.display === 'none' && !summaryHas('menu-field')) {
                return { field: $('menu-field'), msg: 'メニューをお選びください。' };
            }
        }
        if (key === 'datetime') {
            var d = $('datetime-field');
            if (d && isShown(d) && d.querySelector('.field-label .required') && !summaryHas('datetime-field')) {
                return { field: d, msg: 'ご希望の日時をお選びください。' };
            }
        }
        return null;
    }

    /* ---- 画面の部品（上: 戻る・進み具合・大きな見出し / 下: 次へボタン） ---- */
    function build() {
        head = document.createElement('div');
        head.className = 'pl-wz-head';
        head.innerHTML =
            '<div class="pl-wz-nav">' +
                '<button type="button" class="pl-wz-back" aria-label="前の画面に戻る"><span aria-hidden="true">‹</span> 戻る</button>' +
                '<span class="pl-wz-count" aria-live="polite"></span>' +
            '</div>' +
            '<div class="pl-wz-track" aria-hidden="true"><i class="pl-wz-fill"></i></div>' +
            '<ol class="pl-wz-names"></ol>';
        content.parentNode.insertBefore(head, content);
        // 大きな見出しは固定しない（スクロールすると流れていき、上の細い帯だけが残る）
        intro = document.createElement('div');
        intro.className = 'pl-wz-intro';
        intro.innerHTML = '<h2 class="pl-wz-title"></h2><p class="pl-wz-lead"></p>';
        content.parentNode.insertBefore(intro, content);

        bar = document.createElement('div');
        bar.className = 'pl-wz-bar';
        bar.innerHTML = '<div class="pl-wz-bar-inner"><p class="pl-wz-error" role="alert"></p><button type="button" class="pl-wz-next"></button></div>';
        document.body.appendChild(bar);

        backBtn = head.querySelector('.pl-wz-back');
        namesEl = head.querySelector('.pl-wz-names');
        countEl = head.querySelector('.pl-wz-count');
        fillEl = head.querySelector('.pl-wz-fill');
        titleEl = intro.querySelector('.pl-wz-title');
        leadEl = intro.querySelector('.pl-wz-lead');
        nextBtn = bar.querySelector('.pl-wz-next');
        errorEl = bar.querySelector('.pl-wz-error');

        backBtn.addEventListener('click', function () {
            // 履歴に積んであれば、ブラウザの「戻る」と同じ道筋で戻る
            if (depth > 0) { try { history.back(); return; } catch (e) {} }
            go(current - 1, false, true);
        });
        window.addEventListener('popstate', function (e) {
            if (!document.body.classList.contains('pl-wz')) return;
            var st = e.state;
            if (!st || typeof st.plWz !== 'number') return;
            depth = Math.max(0, depth - 1);
            go(st.plWz, false, true);
        });
        try { history.replaceState({ plWz: current }, ''); } catch (e) {}

        // E-4: 文字を入力している間は下の固定バーを隠す
        var isTyping = function (el) {
            if (!el || !el.tagName) return false;
            var tag = el.tagName.toLowerCase();
            if (tag === 'textarea') return true;
            if (tag !== 'input') return false;
            var t = (el.getAttribute('type') || 'text').toLowerCase();
            return ['checkbox', 'radio', 'button', 'submit', 'hidden', 'range', 'file'].indexOf(t) === -1;
        };
        content.addEventListener('focusin', function (e) { if (isTyping(e.target)) document.body.classList.add('pl-wz-typing'); });
        content.addEventListener('focusout', function () {
            setTimeout(function () { if (!isTyping(document.activeElement)) document.body.classList.remove('pl-wz-typing'); }, 120);
        });

        // E-10: Enter で次の入力欄へ。最後の欄なら「次へ」
        content.addEventListener('keydown', function (e) {
            if (e.key !== 'Enter' || e.isComposing || e.keyCode === 229) return;   // 日本語の変換確定の Enter は対象外
            var el = e.target;
            if (!el || !el.tagName || el.tagName.toLowerCase() !== 'input' || !isTyping(el)) return;
            e.preventDefault();
            var list = Array.prototype.filter.call(content.querySelectorAll('[data-pl-wz="' + steps[current] + '"] input.input'), isShown);
            var i = list.indexOf(el);
            if (i >= 0 && i < list.length - 1) { list[i + 1].focus(); return; }
            el.blur();
            if (current < steps.length - 1) nextBtn.click();
        });

        // E-8: カレンダーの日付見出しを、上の固定バーのすぐ下に貼り付けるための高さ
        var syncHead = function () { try { document.documentElement.style.setProperty('--pl-wz-head-h', head.offsetHeight + 'px'); } catch (e) {} };
        syncHead();
        window.addEventListener('resize', syncHead, { passive: true });
        setTimeout(syncHead, 600);
        nextBtn.addEventListener('click', function () {
            var bad = null;
            try { bad = check(steps[current]); } catch (e) {}
            if (bad) { setError(bad.msg); nudge(bad.field); return; }
            go(current + 1);
        });
        document.addEventListener('input', function () { setError(''); }, true);
        content.addEventListener('click', function () { setError(''); }, true);
    }

    function init() {
        content = document.querySelector('.form-content');
        if (!content || content.querySelector(':scope > .success')) return;
        // メニュー変更フォーム・空き待ちのお知らせから開いたフォームでは、ステップ分けをしない
        if (isSpecialEntry() || document.body.classList.contains('menu-change-mode')) return;
        assign();
        if (steps.length < 2) return; // 分けるほど項目がないフォームでは何もしない
        build();
        document.body.classList.add('pl-wz');
        apply();

        // 隠れているステップの項目へ移動しようとしたら、先にそのステップを表示する
        var original = Element.prototype.scrollIntoView;
        originalScroll = original;
        scrollHooked = true;
        Element.prototype.scrollIntoView = function () {
            try {
                var c = this;
                while (c && c.parentElement !== content) c = c.parentElement;
                var k = c && c.getAttribute && c.getAttribute('data-pl-wz');
                if (k && steps.indexOf(k) !== -1 && steps.indexOf(k) !== current && document.body.classList.contains('pl-wz')) go(steps.indexOf(k), true);
            } catch (e) {}
            return original ? original.apply(this, arguments) : undefined;
        };

        if (typeof MutationObserver !== 'undefined') {
            // 項目が後から足された／完了画面に切り替わった
            // あとからメニュー変更フォームに切り替わったとき（URL から判断できなかった場合の保険）
            new MutationObserver(function () {
                if (document.body.classList.contains('menu-change-mode')) stop();
            }).observe(document.body, { attributes: true, attributeFilter: ['class'] });
            new MutationObserver(function () {
                if (stopped) return;
                try {
                    if (content.querySelector(':scope > .success')) {
                        document.body.classList.remove('pl-wz', 'pl-wz-last');
                        document.body.classList.add('pl-wz-done');
                        return;
                    }
                    assign();
                    apply();
                } catch (e) {}
            }).observe(content, { childList: true });
        }
    }

    function start() { try { init(); } catch (e) { stop(); } }
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start);
    else start();
})();
