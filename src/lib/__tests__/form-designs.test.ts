/**
 * 予約フォームのデザイン: 設定の正規化・フォームへの組み込み・層が頼っている部品名・ステップ式の安全策
 */
import fs from 'fs';
import path from 'path';
import { execFileSync } from 'child_process';
import { describe, expect, it } from 'vitest';
import { JSDOM, VirtualConsole } from 'jsdom';
import { StaticReservationGenerator } from '@/lib/static-generator-reservation';
import { normalizeForm } from '@/lib/form-normalizer';
import { buildSyncedConfig } from '@/lib/form-sync';
import { buildFormContentSecurityPolicy } from '@/lib/form-csp';
import {
  FORM_DESIGNS,
  FORM_DESIGN_FONTS_MARKER,
  FORM_DESIGN_IDS,
  darkenHex,
  getFormDesign,
  renderFormDesign,
  resolveFormDesign,
  sanitizeFormDesign,
  themedColorVars,
  type FormDesignId,
} from '@/lib/form-designs';
import type { Form, FormConfig } from '@/types/form';

const ROOT = path.join(__dirname, '..', '..', '..');
const SOURCE_DIR = path.join(ROOT, 'src', 'lib', 'form-designs', 'source');
const NON_DEFAULT = FORM_DESIGN_IDS.filter((id) => id !== 'default');

function makeForm(design?: unknown, extra: Record<string, unknown> = {}): Form {
  const day = { open: '09:00', close: '18:00', closed: false };
  return normalizeForm({
    id: 'form_test',
    store_id: 'st0001',
    form_type: 'line',
    config: {
      basic_info: { form_name: 'テスト予約', store_name: 'テスト店', liff_id: '', theme_color: '#3B82F6', ...(design ? { form_design: design } : {}) },
      menu_structure: {
        categories: [
          {
            id: 'cat1',
            name: 'カット',
            menus: [{ id: 'm1', name: 'カット', price: 4400, duration: 60, options: [{ id: 'o1', name: 'トリートメント', price: 1100, duration: 10 }] }],
            options: [],
          },
        ],
      },
      calendar_settings: {
        booking_mode: 'calendar',
        business_hours: { monday: day, tuesday: day, wednesday: day, thursday: day, friday: day, saturday: day, sunday: day },
        advance_booking_days: 60,
      },
      ...extra,
    },
  });
}
const generate = (form: Form, mode?: 'manual' | 'preview') => new StaticReservationGenerator().generateHTML(form.config, form.id, form.store_id, mode);

describe('設定の正規化', () => {
  it('標準・未設定・知らない値はキーを持たない', () => {
    expect(sanitizeFormDesign(undefined)).toBeUndefined();
    expect(sanitizeFormDesign({ id: 'default' })).toBeUndefined();
    expect(sanitizeFormDesign({ id: 'unknown' })).toBeUndefined();
    expect(resolveFormDesign({ basic_info: { form_design: { id: 'unknown' } } })).toEqual({ id: 'default' });
    expect('form_design' in makeForm().config.basic_info).toBe(false);
  });

  it('「テーマカラーを使う」は、色が決まっているデザインだけに残す', () => {
    expect(sanitizeFormDesign({ id: 'salon', use_theme_color: true, other: 1 })).toEqual({ id: 'salon', use_theme_color: true });
    expect(sanitizeFormDesign({ id: 'salon' })).toEqual({ id: 'salon' });
    expect(sanitizeFormDesign({ id: 'cards', use_theme_color: true })).toEqual({ id: 'cards' });
    expect(sanitizeFormDesign({ id: 'polish', use_theme_color: true })).toEqual({ id: 'polish' });
    expect(makeForm({ id: 'app', use_theme_color: true }).config.basic_info.form_design).toEqual({ id: 'app', use_theme_color: true });
  });

  it('デザインの一覧: 7 種類。知らない ID は標準', () => {
    expect(FORM_DESIGNS.map((d) => d.id)).toEqual([...FORM_DESIGN_IDS]);
    expect(getFormDesign('nope').id).toBe('default');
    expect(FORM_DESIGNS.filter((d) => d.ownColors).map((d) => d.id)).toEqual(['salon', 'pop', 'minimal', 'app']);
    for (const d of FORM_DESIGNS) expect(!!d.swatch).toBe(d.ownColors);
  });

  it('「更新して他のフォームにも反映」: 基本情報と一緒にデザインも反映する', () => {
    const source = makeForm({ id: 'pop' }).config as FormConfig;
    const target = makeForm().config as FormConfig;
    expect(buildSyncedConfig(source, target, ['basic_display']).basic_info.form_design).toEqual({ id: 'pop' });
    expect(buildSyncedConfig(target, source, ['basic_display']).basic_info.form_design).toBeUndefined();
  });
});

describe('テーマカラーを使う', () => {
  it('メインの色（と、同じ色・その濃い色として使っている所）だけを変える', () => {
    expect(themedColorVars('salon', '#336699')).toEqual({ '--primary-color': '#336699' });
    expect(themedColorVars('minimal', '#336699')).toEqual({ '--primary-color': '#336699', '--accent-color': '#336699', '--required-bg': '#336699' });
    expect(themedColorVars('app', '#336699')['--accent-color']).toBe(darkenHex('#336699', 0.2));
    expect(themedColorVars('pop', '#336699')['--pl-deep']).toBe(darkenHex('#336699', 0.2));
    expect(themedColorVars('cards', '#336699')).toEqual({});
  });

  it('色コードでないテーマカラーは使わない（CSS に入れない）', () => {
    for (const bad of ['red', '#fff', '#12345g', 'red; } body { display:none', '', null, undefined]) {
      expect(themedColorVars('salon', bad as string)).toEqual({});
    }
    expect(darkenHex('#ffffff', 0.5)).toBe('#808080');
    expect(darkenHex('bad', 0.5)).toBe('bad');
  });

  it('ON のときだけ、デザインの後ろに色の上書きを足す', () => {
    const on = renderFormDesign({ basic_info: { form_design: { id: 'salon', use_theme_color: true }, theme_color: '#336699' } });
    expect(on.head).toContain('<style id="pl-theme-color-style">:root { --primary-color: #336699; }</style>');
    expect(on.head.indexOf('pl-theme-color-style')).toBeGreaterThan(on.head.indexOf('pl-theme-style'));
    const off = renderFormDesign({ basic_info: { form_design: { id: 'salon' }, theme_color: '#336699' } });
    expect(off.head).not.toContain('pl-theme-color-style');
  });
});

describe('フォームへの組み込み', () => {
  it('標準のデザインのフォームには何も足さない', () => {
    const html = generate(makeForm());
    expect(html).not.toContain('pl-polish');
    expect(html).not.toContain('pl-theme');
    expect(html).not.toContain(FORM_DESIGN_FONTS_MARKER);
    expect(renderFormDesign(makeForm().config)).toEqual({ head: '', bodyEnd: '' });
  });

  it.each(NON_DEFAULT)('%s: 標準の <style> / <script> の後ろに層を足す', (id) => {
    const html = generate(makeForm({ id }));
    const baseStyleEnd = html.indexOf('</style>');
    expect(html.indexOf('<style id="pl-polish-style">')).toBeGreaterThan(baseStyleEnd);
    expect(html.indexOf('</head>')).toBeGreaterThan(html.indexOf('<style id="pl-polish-style">'));
    expect(html.indexOf('<script id="pl-polish-script">')).toBeGreaterThan(html.indexOf('window.bookingForm = new BookingForm(FORM_CONFIG);'));
    expect(html.includes('<style id="pl-theme-style">')).toBe(id !== 'polish');
    expect(html.includes('<script id="pl-extra-script">')).toBe(id === 'app');
    expect(html).toContain(FORM_DESIGN_FONTS_MARKER);
    // 足した層で <style> / <script> の数が合っている（途中で閉じていない）
    expect((html.match(/<style/g) || []).length).toBe((html.match(/<\/style>/g) || []).length);
    expect(html.trimEnd().endsWith('</html>')).toBe(true);
  });

  it('プレビューには出す。店舗側手動予約フォームには出さない', () => {
    const form = makeForm({ id: 'pop' });
    expect(generate(form, 'preview')).toContain('pl-theme-style');
    expect(generate(form, 'manual')).not.toContain('pl-polish');
  });

  it('配信の設定: 標準のフォームは今までどおり。デザインを選んだフォームだけ Google Fonts を許可する', () => {
    const before = "default-src 'self'; script-src 'unsafe-inline' 'unsafe-eval' https://static.line-scdn.net https://cdn.jsdelivr.net; style-src 'unsafe-inline'; img-src 'self' data: https:; font-src 'self' data:; connect-src 'self' https://api.line.me https://liff.line.me https://liffsdk.line-scdn.net https://script.google.com https://script.googleusercontent.com https://zipcloud.ibsnet.co.jp;";
    expect(buildFormContentSecurityPolicy(generate(makeForm()))).toBe(before);
    const designed = buildFormContentSecurityPolicy(generate(makeForm({ id: 'salon' })));
    expect(designed).toContain("style-src 'unsafe-inline' https://fonts.googleapis.com;");
    expect(designed).toContain("font-src 'self' data: https://fonts.gstatic.com;");
    expect(designed).toContain("script-src 'unsafe-inline' 'unsafe-eval' https://static.line-scdn.net https://cdn.jsdelivr.net;");
  });

  it('お客様が入力した文字では、Google Fonts を許可する印を作れない', () => {
    const html = generate(makeForm(undefined, { basic_info: { form_name: FORM_DESIGN_FONTS_MARKER, store_name: FORM_DESIGN_FONTS_MARKER, liff_id: '', theme_color: '#3B82F6', notice: FORM_DESIGN_FONTS_MARKER } }));
    // FORM_CONFIG（JSON）に入るぶんは < が < になり、画面に出すぶんは &lt; になる
    expect(html).not.toContain(FORM_DESIGN_FONTS_MARKER);
  });
});

describe('層の中身', () => {
  it('generated.ts が source と合っている', () => {
    const out = execFileSync(process.execPath, [path.join(ROOT, 'scripts', 'build-form-designs.cjs'), '--check'], { encoding: 'utf8' });
    expect(out.trim()).toBe('ok');
  });

  it('層が頼っているクラス名・ID が、いまのフォームにある（フォーム側の名前を変えたら気づけるように）', () => {
    const generatorSource = [
      'static-generator-reservation.ts', 'waitlist-runtime-js.ts', 'stay-runtime-js.ts', 'multiple-dates-runtime-js.ts',
      'searchable-select-runtime-js.ts', 'address-field-runtime-js.ts', 'choice-style.ts', 'survey-follow-up-runtime-js.ts',
    ].map((f) => fs.readFileSync(path.join(ROOT, 'src', 'lib', f), 'utf8')).join('\n');
    // 層の JS が自分で付け外しする印（フォーム側には無くてよい）
    const own = (name: string) => /^[.#]pl-/.test(name) || /^\.is-(reached|current|done|shown|visited)$/.test(name);
    const missing: string[] = [];
    for (const file of fs.readdirSync(SOURCE_DIR)) {
      const text = fs.readFileSync(path.join(SOURCE_DIR, file), 'utf8');
      const names = new Set<string>();
      if (file.endsWith('.css')) {
        const css = text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/url\([^)]*\)/g, '').replace(/"[^"]*"|'[^']*'/g, '""');
        const selectors = css.split('}').map((block) => block.split('{')[0]).join(' ');
        for (const m of selectors.matchAll(/([.#])(-?[A-Za-z_][\w-]*)/g)) names.add(m[1] + m[2]);
      } else {
        for (const m of text.matchAll(/\$\('([\w-]+)'\)/g)) names.add('#' + m[1]);
        // セレクタの文字列（'.menu-item, .submenu-item' など）の中のクラス名
        for (const lit of text.matchAll(/'([^'\n]*)'/g)) {
          if (!/^[\s.#\[:>]/.test(lit[1]) && !/[.#][a-z]/.test(lit[1])) continue;
          for (const m of lit[1].matchAll(/(^|[\s,>(+~])([.#])(-?[A-Za-z_][\w-]*)/g)) names.add(m[2] + m[3]);
        }
      }
      for (const name of names) {
        if (own(name) || /^#[0-9a-fA-F]{3,8}$/.test(name)) continue;
        if (!generatorSource.includes(name.slice(1))) missing.push(`${file}: ${name}`);
      }
    }
    expect(missing).toEqual([]);
  });

  it('外部のアイコン用書体（Font Awesome）に頼らない（配信の設定で読み込めないため、アイコンは SVG で描く）', () => {
    for (const file of fs.readdirSync(SOURCE_DIR)) {
      const text = fs.readFileSync(path.join(SOURCE_DIR, file), 'utf8');
      expect(text, file).not.toContain('Font Awesome');
      // アイコン用書体の文字コード（content: "＼f06a" の形）も使わない
      expect(/content:\s*"\\f[0-9a-f]{3}"/i.test(text), file).toBe(false);
    }
    const polish = fs.readFileSync(path.join(SOURCE_DIR, 'polish.css'), 'utf8');
    // 注意書きの「！」・電話・外部リンク・矢印の 4 つを、マスクで描いている（-webkit- 付きと両方）
    const count = (needle: string) => polish.split(needle).length - 1;
    expect(count('\n    mask: url("data:image/svg+xml')).toBe(4);
    expect(count('\n    -webkit-mask: url("data:image/svg+xml')).toBe(4);
    // デザインを選んだフォームの配信の設定でも、アイコン用書体の読み込み元は許可していない（data: の画像は許可）
    const csp = buildFormContentSecurityPolicy(generate(makeForm({ id: 'salon' })));
    expect(csp).not.toContain('cdnjs');
    expect(csp).toContain("img-src 'self' data: https:;");
  });

  it('「更新して他のフォームにも反映」の説明に、デザインも反映されることを書いている', async () => {
    const { FORM_SYNC_SECTIONS } = await import('@/lib/form-sync');
    expect(FORM_SYNC_SECTIONS.find((sec) => sec.id === 'basic_display')?.description).toContain('フォームのデザイン');
  });

  it('層が頼っている「修正」ボタンの印・項目の ID が、いまのフォームにある', () => {
    const html = generate(makeForm());
    for (const needle of ['id="menu-field"', 'id="datetime-field"', 'id="message-field"', 'class="summary-box"', 'id="summary-content"', 'id="submit-button"', 'id="calendar-table"', 'id="current-month"', 'class="form-content"', 'class="form-header"']) {
      expect(html, needle).toContain(needle);
    }
    const source = fs.readFileSync(path.join(ROOT, 'src', 'lib', 'static-generator-reservation.ts'), 'utf8');
    for (const field of ['data-field="menu-field', 'data-field="datetime-field', 'menu-change-mode', '<div class="success">']) {
      expect(source, field).toContain(field);
    }
  });
});

interface Loaded {
  dom: JSDOM;
  doc: Document;
  errors: string[];
}

async function load(design: FormDesignId, url = 'https://example.com/'): Promise<Loaded> {
  const errors: string[] = [];
  const vc = new VirtualConsole();
  vc.on('jsdomError', (e: Error) => {
    // jsdom に無い機能（画面のスクロールなど）の知らせは除く
    if (!/Not implemented/.test(String(e?.message))) errors.push(String(e?.message || e));
  });
  const dom = new JSDOM(generate(makeForm(design === 'default' ? undefined : { id: design })), {
    runScripts: 'dangerously',
    pretendToBeVisual: true,
    virtualConsole: vc,
    url,
    beforeParse(window) {
      (window as unknown as { fetch: unknown }).fetch = async () => ({ ok: false, status: 404, json: async () => ({}) });
      (window as unknown as { scrollTo: unknown }).scrollTo = () => {};
    },
  });
  await new Promise((r) => setTimeout(r, 120));
  return { dom, doc: dom.window.document, errors };
}

describe('フォームの上で動かす（jsdom）', () => {
  it.each(FORM_DESIGN_IDS)('%s: エラーを出さずに読み込め、予約フォームの本体も動いている', async (id) => {
    const { dom, doc, errors } = await load(id);
    expect(errors).toEqual([]);
    expect((dom.window as unknown as { bookingForm?: unknown }).bookingForm).toBeTruthy();
    expect(doc.getElementById('submit-button')).toBeTruthy();
    // 進み具合の表示は、標準のデザインには出ない
    expect(!!doc.querySelector('.pl-steps')).toBe(id !== 'default');
    dom.window.close();
  });

  it('メニュー変更フォームでは、「あと N 項目（メニュー・日時）」の案内を出さない', async () => {
    // メニュー変更フォームの「変更内容」には「修正」ボタンが無いので、そのままだとメニュー・日時が未入力のまま残って見える
    for (const file of ['polish.css']) {
      // Windows では改行が CRLF で取り出されることがあるので、そろえてから比べる
      const css = fs.readFileSync(path.join(SOURCE_DIR, file), 'utf8').replace(/\r\n/g, '\n');
      expect(css).toContain('body.menu-change-mode .pl-todo,\nbody.menu-change-mode .pl-todo-bar { display: none !important; }');
    }
    const { dom, doc, errors } = await load('cards');
    doc.body.click();
    await new Promise((r) => setTimeout(r, 120));
    expect(doc.body.classList.contains('pl-all-done')).toBe(false);
    expect(doc.querySelector('.pl-todo')?.textContent).toContain('あと');
    doc.body.classList.add('menu-change-mode');
    await new Promise((r) => setTimeout(r, 120));
    // 残りの項目は無い扱い（カード分割の「予約ボタンを画面下に固定」もそろった状態になる）
    expect(doc.body.classList.contains('pl-all-done')).toBe(true);
    expect(doc.querySelectorAll('.pl-todo-chip')).toHaveLength(0);
    expect(errors).toEqual([]);
    dom.window.close();
  });

  it('アプリ風ステップ式: 4 つの画面に分かれ、「次へ」で進む', async () => {
    const { dom, doc, errors } = await load('app');
    expect(doc.body.classList.contains('pl-wz')).toBe(true);
    const keys = new Set(Array.from(doc.querySelectorAll('.form-content > [data-pl-wz]')).map((el) => el.getAttribute('data-pl-wz')));
    expect([...keys]).toEqual(['info', 'menu', 'datetime', 'confirm']);
    expect(doc.getElementById('menu-field')?.getAttribute('data-pl-wz')).toBe('menu');
    expect(doc.getElementById('menu-field')?.classList.contains('pl-wz-hide')).toBe(true);
    expect(doc.querySelector('.pl-wz-count')?.textContent).toBe('STEP 1 / 4');
    (doc.querySelector('.pl-wz-next') as HTMLButtonElement).click();
    expect(doc.querySelector('.pl-wz-count')?.textContent).toBe('STEP 2 / 4');
    expect(doc.getElementById('menu-field')?.classList.contains('pl-wz-hide')).toBe(false);
    expect(doc.getElementById('submit-button')?.getAttribute('data-pl-wz')).toBe('confirm');
    expect(errors).toEqual([]);
    dom.window.close();
  });

  it('アプリ風ステップ式: メニュー変更フォーム・空き待ちのお知らせから開いたときは、ステップ分けをしない', async () => {
    for (const url of [
      'https://example.com/?change=abc123',
      'https://example.com/?waitlist=wl_1',
      'https://example.com/?liff.state=' + encodeURIComponent('?change=abc123'),
      'https://example.com/?liff.state=' + encodeURIComponent('/?waitlist=wl_1'),
    ]) {
      const { dom, doc } = await load('app', url);
      expect(doc.body.classList.contains('pl-wz'), url).toBe(false);
      expect(doc.querySelector('.pl-wz-bar'), url).toBeNull();
      expect(doc.querySelector('.pl-wz-hide'), url).toBeNull();
      dom.window.close();
    }
    // 関係のないパラメータ（流入経路など）では、ステップ分けをする
    const normal = await load('app', 'https://example.com/?src=abcd2345');
    expect(normal.doc.body.classList.contains('pl-wz')).toBe(true);
    normal.dom.window.close();
  });

  it('アプリ風ステップ式: あとからメニュー変更フォームに切り替わったら、ステップ分けをやめて元に戻す', async () => {
    const { dom, doc, errors } = await load('app');
    const proto = dom.window.Element.prototype as unknown as { scrollIntoView: unknown };
    const hooked = proto.scrollIntoView;
    expect(doc.body.classList.contains('pl-wz')).toBe(true);
    doc.body.classList.add('menu-change-mode');
    await new Promise((r) => setTimeout(r, 30));
    expect(doc.body.classList.contains('pl-wz')).toBe(false);
    expect(doc.querySelector('.pl-wz-head')).toBeNull();
    expect(doc.querySelector('.pl-wz-bar')).toBeNull();
    expect(doc.querySelector('.pl-wz-hide')).toBeNull();
    // 差し替えていた scrollIntoView を元に戻している
    expect(proto.scrollIntoView).not.toBe(hooked);
    expect(errors).toEqual([]);
    dom.window.close();
  });
});
