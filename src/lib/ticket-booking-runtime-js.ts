/**
 * 予約フォームの「回数券を使う」欄（生成 HTML に埋め込む CSS / HTML / JS）。
 * - LINE フォーム × カレンダー表示モードで「予約フォームで回数券を使う」が ON の HTML だけが動く（TICKET_BOOKING.enabled）
 * - お客様の使える券は、公開 API GET /api/tickets/available（本人確認 = LINE ユーザー ID）から取る。券が無ければ何も出さない
 * - 使えるかの判定（期限・使えるメニュー）は src/lib/ticket-booking.ts と同じ規則（直すときは両方）。最後はサーバーが確かめる
 * - 埋め込み JS はバッククォート・バックスラッシュを使わない
 */

export const TICKET_BOOKING_CSS = `
        .ticket-booking-list { display: flex; flex-direction: column; gap: 8px; }
        .ticket-booking-item { display: flex; align-items: flex-start; gap: 10px; padding: 10px 12px; border: 1px solid #d1d5db; border-radius: 8px; background: #fff; cursor: pointer; }
        .ticket-booking-item.selected { border-color: var(--primary-color); box-shadow: 0 0 0 1px var(--primary-color) inset; }
        .ticket-booking-item.disabled { opacity: 0.55; cursor: not-allowed; }
        .ticket-booking-item input { margin-top: 3px; width: 18px; height: 18px; flex-shrink: 0; }
        .ticket-booking-name { font-size: 15px; font-weight: 700; color: #111827; line-height: 1.4; }
        .ticket-booking-meta { font-size: 13px; color: #4b5563; line-height: 1.5; }
        .ticket-booking-reason { font-size: 12px; color: #b45309; line-height: 1.5; }
        .ticket-booking-note { margin-top: 6px; font-size: 12px; color: #4b5563; line-height: 1.6; }
        body.menu-change-mode #ticket-booking-field { display: none !important; }
`;

export function renderTicketBookingFieldHtml(): string {
  return `
            <!-- 回数券を使う（回数券を持っているお客様にだけ出す） -->
            <div class="field" id="ticket-booking-field" style="display:none;">
                <label class="field-label">回数券</label>
                <div class="ticket-booking-list" id="ticket-booking-list"></div>
                <p class="ticket-booking-note">回数券を選ぶと、ご予約の時点で 1 回分を使います。ご予約をキャンセルすると、回数は戻ります。</p>
            </div>`;
}

export const TICKET_BOOKING_RUNTIME_JS = `
// ---- 回数券を使う（src/lib/ticket-booking-runtime-js.ts） ----
var tbState = { tickets: [], selected: '' };

function tbEsc(s) {
    return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function tbActive(form) {
    return !!(typeof TICKET_BOOKING !== 'undefined' && TICKET_BOOKING && TICKET_BOOKING.enabled && form && form.state && form.state.lineUserId && !form.state.menuChangeMode);
}

// お客様の使える券を取りにいく（取れなかったときは、欄を出さないだけ）
function tbInit(form) {
    if (!tbActive(form)) return;
    var url = window.location.origin + '/api/tickets/available?store_id=' + encodeURIComponent(STORE_ID) + '&form_id=' + encodeURIComponent(FORM_ID) + '&line_user_id=' + encodeURIComponent(form.state.lineUserId);
    fetch(url).then(function (res) { return res.ok ? res.json() : null; }).then(function (json) {
        tbState.tickets = json && Array.isArray(json.tickets) ? json.tickets : [];
        if (!tbState.tickets.some(function (t) { return t.id === tbState.selected; })) tbState.selected = '';
        tbRender(form);
    }).catch(function () {});
}

// 選んでいるメニューの呼び名（「メニュー」と「メニュー > サブメニュー」）
function tbMenuLabels(form) {
    var out = [];
    try {
        var menus = form.buildSelectionPayload().selectedMenus || [];
        for (var i = 0; i < menus.length; i++) {
            var name = String(menus[i].menu_name || menus[i].name || '').trim();
            if (!name) continue;
            out.push(name);
            var sub = String(menus[i].submenu_name || '').trim();
            if (sub) out.push(name + ' > ' + sub);
        }
    } catch (e) {}
    return out;
}

function tbDateText(ymd) {
    var p = String(ymd || '').split('-');
    return p.length === 3 ? Number(p[0]) + '年' + Number(p[1]) + '月' + Number(p[2]) + '日' : '';
}

// その券を、いまの選択（メニュー・日付）に使えない理由（使えるなら空文字）
function tbBlocker(form, ticket, labels) {
    var date = form.state.selectedDate || '';
    if (ticket.expires_on && date && date > ticket.expires_on) return 'ご予約の日が、期限（' + tbDateText(ticket.expires_on) + '）より後のため使えません';
    var names = Array.isArray(ticket.menu_names) ? ticket.menu_names : [];
    if (names.length > 0 && labels.length > 0) {
        var hit = false;
        for (var i = 0; i < labels.length; i++) { if (names.indexOf(labels[i]) !== -1) { hit = true; break; } }
        if (!hit) return '選んだメニューには使えません（使えるメニュー: ' + names.join('、') + '）';
    }
    return '';
}

function tbRender(form) {
    var field = document.getElementById('ticket-booking-field');
    var list = document.getElementById('ticket-booking-list');
    if (!field || !list) return;
    if (!tbActive(form) || tbState.tickets.length === 0) {
        field.style.display = 'none';
        return;
    }
    var labels = tbMenuLabels(form);
    var html = '<label class="ticket-booking-item' + (tbState.selected ? '' : ' selected') + '"><input type="radio" name="ticket-booking" value=""' + (tbState.selected ? '' : ' checked') + '><span><span class="ticket-booking-name">回数券を使わない</span></span></label>';
    for (var i = 0; i < tbState.tickets.length; i++) {
        var t = tbState.tickets[i];
        var reason = tbBlocker(form, t, labels);
        if (reason && tbState.selected === t.id) tbState.selected = '';
        var on = tbState.selected === t.id;
        html += '<label class="ticket-booking-item' + (on ? ' selected' : '') + (reason ? ' disabled' : '') + '">'
            + '<input type="radio" name="ticket-booking" value="' + tbEsc(t.id) + '"' + (on ? ' checked' : '') + (reason ? ' disabled' : '') + '>'
            + '<span><span class="ticket-booking-name">' + tbEsc(t.name) + '</span>'
            + '<span class="ticket-booking-meta" style="display:block;">' + tbEsc(t.remain) + ' / ' + (t.expires_on ? tbEsc(tbDateText(t.expires_on)) + 'まで' : '期限なし') + '</span>'
            + (reason ? '<span class="ticket-booking-reason" style="display:block;">' + tbEsc(reason) + '</span>' : '')
            + '</span></label>';
    }
    list.innerHTML = html;
    if (!tbState.selected) {
        var none = list.querySelector('input[value=""]');
        if (none) { none.checked = true; none.parentNode.classList.add('selected'); }
    }
    field.style.display = '';
    var inputs = list.querySelectorAll('input[name="ticket-booking"]');
    for (var j = 0; j < inputs.length; j++) {
        inputs[j].addEventListener('change', function (ev) {
            tbState.selected = ev.target.value || '';
            tbRender(form);
        });
    }
}

// 送信するときの、使う券の ID（選んでいない・使えないときは null）
function tbSelectedId(form) {
    if (!tbActive(form) || !tbState.selected) return null;
    var labels = tbMenuLabels(form);
    for (var i = 0; i < tbState.tickets.length; i++) {
        if (tbState.tickets[i].id === tbState.selected) return tbBlocker(form, tbState.tickets[i], labels) ? null : tbState.selected;
    }
    return null;
}

`;
