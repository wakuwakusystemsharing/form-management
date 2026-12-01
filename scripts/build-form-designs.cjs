/**
 * 予約フォームのデザイン（src/lib/form-designs/source/ の CSS / JS）を、
 * フォーム生成が読み込める TypeScript（src/lib/form-designs/generated.ts）にまとめる。
 *
 *   node scripts/build-form-designs.cjs          … generated.ts を作り直す
 *   node scripts/build-form-designs.cjs --check  … 作り直さずに、いまの generated.ts が source と合っているかだけ確かめる
 *
 * source のファイルを直したら、必ずこのスクリプトを実行する（Vitest が食い違いを検出する）。
 */
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const SOURCE_DIR = path.join(ROOT, 'src', 'lib', 'form-designs', 'source');
const OUT_FILE = path.join(ROOT, 'src', 'lib', 'form-designs', 'generated.ts');

const FILES = [
  ['POLISH_CSS', 'polish.css'],
  ['POLISH_JS', 'polish.js'],
  ['SALON_CSS', 'salon.css'],
  ['POP_CSS', 'pop.css'],
  ['MINIMAL_CSS', 'minimal.css'],
  ['CARDS_CSS', 'cards.css'],
  ['APP_CSS', 'app.css'],
  ['APP_JS', 'app.js'],
];

function build() {
  const lines = [
    '// このファイルは scripts/build-form-designs.cjs が作る。直接編集しない（source/ のファイルを直して作り直す）',
    '',
  ];
  for (const [name, file] of FILES) {
    const text = fs.readFileSync(path.join(SOURCE_DIR, file), 'utf8').replace(/\r\n/g, '\n');
    // <style> / <script> の中に埋め込むので、閉じタグ・HTML コメントの始まりがあると壊れる
    if (/<\/(style|script)/i.test(text) || text.includes('<!--')) {
      throw new Error(`${file}: </style>・</script>・<!-- を含めることはできません`);
    }
    lines.push(`export const ${name}: string = ${JSON.stringify(text)};`, '');
  }
  return lines.join('\n');
}

const next = build();
if (process.argv.includes('--check')) {
  const current = fs.existsSync(OUT_FILE) ? fs.readFileSync(OUT_FILE, 'utf8').replace(/\r\n/g, '\n') : '';
  if (current !== next) {
    console.error('generated.ts が source と合っていません。node scripts/build-form-designs.cjs を実行してください。');
    process.exit(1);
  }
  console.log('ok');
} else {
  fs.writeFileSync(OUT_FILE, next);
  console.log(`wrote ${path.relative(ROOT, OUT_FILE)} (${next.length} chars)`);
}
