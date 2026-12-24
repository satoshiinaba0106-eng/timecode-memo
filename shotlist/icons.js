// アイコンを作り直すとき: node shotlist/icons.js
const {chromium} = require('playwright');
const art = '<rect width="108" height="108" fill="#1f1f1f"/><rect x="24" y="26" width="60" height="28" rx="6" fill="#48708f"/><path d="m45 40 6.5 6.5L64 34" fill="none" stroke="#fff" stroke-width="5" stroke-linecap="round" stroke-linejoin="round"/><rect x="24" y="60" width="60" height="9" rx="3" fill="#dedede"/><rect x="24" y="75" width="42" height="9" rx="3" fill="#777"/>';
(async () => {
  const b = await chromium.launch(), p = await b.newPage();
  for (const [f, n, box] of [['icon-192', 192, '4 4 100 100'], ['icon-512', 512, '4 4 100 100'], ['apple-touch-icon', 180, '12 12 84 84']]) {
    await p.setViewportSize({width: n, height: n});
    await p.setContent(`<body style="margin:0"><svg viewBox="${box}" style="display:block;width:100%;height:100%">${art}</svg>`);
    await p.screenshot({path: `${__dirname}/${f}.png`});
  }
  await b.close();
})();
