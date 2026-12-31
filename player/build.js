// player/ を、ダブルクリックで開ける1つのHTMLにまとめる
const fs = require('node:fs'), path = require('node:path');
const read = f => fs.readFileSync(path.join(__dirname, f), 'utf8');
const html = read('index.html').replace(/<script src="(\w+\.js)"><\/script>/g, (_, f) => `<script>\n${read(f).replaceAll('</script', '<\\/script')}</script>`);
if (html.includes('<script src')) throw Error('まとめられなかった script があります');
fs.mkdirSync('dist', {recursive: true}); fs.writeFileSync('dist/cue-player.html', html);
console.log('dist/cue-player.html を作りました');
