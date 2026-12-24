// 同じソースから2つ作る: dist/web = ホーム画面に置くWeb版、dist/app = iPhone/Androidアプリの中身
const fs = require('node:fs'), {createHash} = require('node:crypto');
const {version} = require('./package.json'), read = f => fs.readFileSync(f, 'utf8');
if (require('./core.js').VERSION !== version) throw Error('core.js の VERSION を package.json の ' + version + ' に合わせてください');
const must = (s, a, b) => { if (!s.includes(a)) throw Error('見つかりません: ' + a); return s.replace(a, b); };
const base = must(read('index.html'), 'initial-scale=1"', 'initial-scale=1,viewport-fit=cover"');
const head = '<link rel="manifest" href="manifest.webmanifest">\n<link rel="apple-touch-icon" href="apple-touch-icon.png">\n<meta name="apple-mobile-web-app-title" content="TCメモ">\n<meta name="apple-mobile-web-app-capable" content="yes">\n<meta name="apple-mobile-web-app-status-bar-style" content="black-translucent">\n</head>';
const put = (dir, html) => { fs.rmSync(dir, {recursive: true, force: true}); fs.mkdirSync(dir, {recursive: true}); fs.writeFileSync(dir + '/index.html', html); for (const f of ['core.js', 'app.js']) fs.copyFileSync(f, `${dir}/${f}`); fs.copyFileSync('fonts/noto-sans-jp.woff2', dir + '/noto-sans-jp.woff2'); };
put('dist/web', must(must(base, '</head>', head), '<!--app-->', '<script>window.TC_PWA = true</script>\n'));
for (const f of ['icon-192.png', 'icon-512.png', 'apple-touch-icon.png']) fs.copyFileSync('icons/' + f, 'dist/web/' + f);
fs.writeFileSync('dist/web/manifest.webmanifest', JSON.stringify({name: '収録タイムコードメモ', short_name: 'TCメモ', lang: 'ja', start_url: './', scope: './', display: 'standalone', background_color: '#1b1b1b', theme_color: '#1b1b1b',
  icons: [192, 512].map(n => ({src: `icon-${n}.png`, sizes: `${n}x${n}`, type: 'image/png', purpose: 'any maskable'}))}, null, 1));
const hash = createHash('sha256'); for (const f of fs.readdirSync('dist/web').sort()) hash.update(fs.readFileSync('dist/web/' + f));
fs.writeFileSync('dist/web/sw.js', read('sw.js').replaceAll('__VERSION__', version + '-' + hash.digest('hex').slice(0, 8)));
// 撮影進行メモ(shotlist/)のホーム画面版。フォントは収録タイムコードメモと共用する
{
  const out = 'dist/web/shotlist/', B = 'shotlist/';
  let h = must(read(B + 'index.html'), 'initial-scale=1"', 'initial-scale=1,viewport-fit=cover"');
  h = must(h, h.match(/<link rel="stylesheet" href="https:\/\/fonts[^>]*>\n/)[0], '');
  h = must(h, '/*pwa*/', '@font-face{font-family:"Noto Sans JP";src:url(../noto-sans-jp.woff2) format("woff2");font-weight:300 700;font-display:swap}\n/* 明るい画面でも、時計や電池の白い文字が読めるようにする */\nbody::before{content:"";position:fixed;inset:0 0 auto;height:var(--top);background:#1b1b1b;z-index:2}');
  h = must(must(h, '</head>', head.replace('TCメモ', '撮影進行')), '<!--app-->', '<script>window.SHOTS_PWA = true</script>\n');
  fs.mkdirSync(out); fs.writeFileSync(out + 'index.html', h);
  for (const f of ['core.js', 'icon-192.png', 'icon-512.png', 'apple-touch-icon.png']) fs.copyFileSync(B + f, out + f);
  fs.writeFileSync(out + 'manifest.webmanifest', JSON.stringify({name: '撮影進行メモ', short_name: '撮影進行', lang: 'ja', start_url: './', scope: './', display: 'standalone', orientation: 'portrait', background_color: '#1b1b1b', theme_color: '#1b1b1b',
    icons: [192, 512].map(n => ({src: `icon-${n}.png`, sizes: `${n}x${n}`, type: 'image/png', purpose: 'any maskable'}))}, null, 1));
  const x = createHash('sha256').update(read('sw.js')); for (const f of fs.readdirSync(out).sort()) x.update(fs.readFileSync(out + f));
  let w = must(read('sw.js').replaceAll('tcmemo-', 'shots-').replaceAll('__VERSION__', x.digest('hex').slice(0, 8)), "'app.js', 'noto-sans-jp.woff2'", "'../noto-sans-jp.woff2'");
  fs.writeFileSync(out + 'sw.js', w);
}
// GitHub Pages は main ブランチの docs/ を公開する
fs.rmSync('docs', {recursive: true, force: true}); fs.cpSync('dist/web', 'docs', {recursive: true}); fs.writeFileSync('docs/.nojekyll', '');
put('dist/app', must(base, '<!--app-->', '<script src="capacitor.js"></script>\n'));
fs.copyFileSync('node_modules/@capacitor/core/dist/capacitor.js', 'dist/app/capacitor.js');
console.log('ver.' + version + ' を dist/ に作りました');
