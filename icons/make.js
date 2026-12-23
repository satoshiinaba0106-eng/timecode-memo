// アイコンを作り直すとき: node icons/make.js
const {chromium} = require('playwright'), fs = require('fs'), R = __dirname + '/../';
const bars = ['#c9c9c9', '#e8d21d', '#2fd0d6', '#46cf55', '#ee6fdc', '#3451d1'];
// art = 中央の絵(108基準、安全域の内側)
const art = `<g><clipPath id="c"><rect x="27" y="29" width="54" height="50" rx="7"/></clipPath><g clip-path="url(#c)">${bars.map((c, i) => `<rect x="${27 + i * 9}" y="29" width="9.2" height="50" fill="${c}"/>`).join('')}</g><circle cx="54" cy="57" r="19" fill="#121212"/><circle cx="54" cy="57" r="14.5" fill="#dc241c"/></g>`;
const svg = (box, bg, clip = '') => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${box}" width="100%" height="100%" style="display:block">${bg ? `<rect width="108" height="108" fill="#121212" ${clip}/>` : ''}${art}</svg>`;
(async () => {
  const b = await chromium.launch(), p = await b.newPage();
  const shot = async (f, n, s) => { await p.setViewportSize({width: n, height: n}); await p.setContent(`<body style="margin:0;background:none">${s}`); await p.screenshot({path: f, omitBackground: true}); };
  await shot(R + 'icons/icon-192.png', 192, svg('10 10 88 88', 1)); await shot(R + 'icons/icon-512.png', 512, svg('10 10 88 88', 1)); await shot(R + 'icons/apple-touch-icon.png', 180, svg('18 18 72 72', 1));
  await shot(R + 'ios/App/App/Assets.xcassets/AppIcon.appiconset/AppIcon-512@2x.png', 1024, svg('18 18 72 72', 1));
  const splash = `<div style="background:#121212;height:100%;display:grid;place-items:center"><div style="width:700px;height:700px">${svg('18 18 72 72', 0)}</div></div>`;
  for (const s of ['', '-1', '-2']) await shot(R + `ios/App/App/Assets.xcassets/Splash.imageset/splash-2732x2732${s}.png`, 2732, `<style>html,body{height:100%}</style>${splash}`);
  for (const [d, k] of Object.entries({mdpi: 1, hdpi: 1.5, xhdpi: 2, xxhdpi: 3, xxxhdpi: 4})) {
    const m = R + `android/app/src/main/res/mipmap-${d}/ic_launcher`;
    await shot(m + '_foreground.png', 108 * k, svg('0 0 108 108', 0));
    for (const [e, r] of [['', 14], ['_round', 36]]) await shot(m + e + '.png', 48 * k, `<div style="height:100vh;border-radius:${r / 72 * 100}%;overflow:hidden">${svg('18 18 72 72', 1)}</div>`);
  }
  await b.close();
})();
