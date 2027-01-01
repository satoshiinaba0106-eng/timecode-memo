// デスクトップ版を実際に起動して確かめる。素材は同梱の ffmpeg で作る。
// 引数に完成したアプリの実行ファイルを渡すと、そちらの起動と変換だけを確かめる
const {_electron, chromium} = require('playwright-core'), {execFileSync, spawn} = require('node:child_process'), fs = require('node:fs'), os = require('node:os'), path = require('node:path'), assert = require('node:assert/strict');
const T = fs.mkdtempSync(path.join(os.tmpdir(), 'cue-test-')), F = path.join(__dirname, 'bin', `${process.platform}-${process.arch}`, process.platform === 'win32' ? 'ffmpeg.exe' : 'ffmpeg');
const gen = (n, ...a) => { execFileSync(F, ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc2=s=640x360:r=25:d=3', '-f', 'lavfi', '-i', 'sine=440:d=3', ...a, path.join(T, n)]); return path.join(T, n); };
const mov = gen('素材 1.mov', '-c:v', 'prores_ks', '-c:a', 'pcm_s16le'), wmv = gen('b.wmv', '-c:v', 'wmv2', '-c:a', 'wmav2'), ok = gen('ok.mp4', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac'), temps = () => fs.readdirSync(os.tmpdir()).filter(f => f.startsWith('cue-player-')).length;
const env = {...process.env, CUE_USER_DATA: path.join(T, 'data')}, extra = process.platform === 'linux' ? ['--no-sandbox'] : [], errors = [];
// 本物のドラッグと同じ入り方をさせる。ハンドルも本物になる
async function drop(p, files) { const s = await p.context().newCDPSession(p), b = await p.locator('#list').boundingBox() || await p.locator('#empty').boundingBox(); for (const type of ['dragEnter', 'dragOver', 'drop']) await s.send('Input.dispatchDragEvent', {type, x: 300, y: 500, data: {items: [], files, dragOperationsMask: 1}}); }
const loaded = (p, n) => p.waitForFunction(n => cues().length === n && cues().every(c => errs.has(c.id) || c.dur), n, {timeout: 15000}).catch(async e => { throw Error('読み込めない ' + JSON.stringify(await p.evaluate(() => cues().map(c => [c.name, c.dur, errs.get(c.id)])))); });
async function convert(p) {
  await p.evaluate(() => { window.showDirectoryPicker = () => navigator.storage.getDirectory(); document.getElementById('toast').hidden = true; }); const before = temps(), t = Date.now(); await p.click('#convgo'); await p.waitForFunction(() => !conv && !document.getElementById('toast').hidden, null, {timeout: 60000});
  console.log('変換', Date.now() - t, 'ms', await p.textContent('#toast span')); assert.equal(await p.evaluate(() => cues().filter(c => errs.has(c.id)).length), 0); assert.equal(temps(), before, '一時ファイルが残った');
}
// 変換の前後を1コマずつ比べ、抜け・重なり・ずれがないことを確かめる
async function frames() {
  const C = require('./ffmpeg.js'); let id = 1000;
  for (const [n, ...a] of [['f.mov', '-c:v', 'prores_ks', '-c:a', 'pcm_s16le'], ['f.mpg', '-c:v', 'mpeg2video', '-q:v', '3', '-c:a', 'mp2'], ['f.mkv', '-c:v', 'libx265', '-x265-params', 'log-level=none', '-pix_fmt', 'yuv420p10le', '-c:a', 'flac'], ['f.ts', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'mp2']]) for (const direct of [true, false]) {
    if (n === 'f.ts' && process.platform === 'linux') { console.log('f.ts は飛ばす: Linux 用の ffmpeg だけが TS で落ちる。Linux 版は配らない'); continue; }
    const src = gen(n, ...a), b = fs.readFileSync(src), out = path.join(T, 'o.mp4'), seen = []; id++;
    const size = await C.run(id, {src: direct ? src : '', size: b.length, need: async (x, y) => b.subarray(x, y), type: 'video', encode: false, tmp: T}, p => seen.push(p)); const parts = []; for (let at = 0; at < size; at += parts.at(-1).length) parts.push(await C.read(id, at)); await C.end(id); fs.writeFileSync(out, Buffer.concat(parts));
    const s = execFileSync(F, ['-v', 'error', '-i', src, '-i', out, '-lavfi', '[0:v]format=yuv420p,settb=AVTB,setpts=N/25/TB[a];[1:v]format=yuv420p,settb=AVTB,setpts=N/25/TB[b];[a][b]ssim=stats_file=-', '-f', 'null', '-'], {encoding: 'utf8'}).trim().split('\n').map(l => +/All:([\d.]+)/.exec(l)[1]);
    console.log(n, direct ? '直接' : '部分読み', s.length, 'コマ 最低', Math.min(...s)); assert(s.length === 75 && Math.min(...s) > .97); assert(seen.length);
  }
}
async function packaged(exe) {
  const c = spawn(exe, [...extra, '--remote-debugging-port=9333'], {env, stdio: 'ignore'}); let b;
  try {
    for (let i = 0; !b && i < 60; i++) { await new Promise(r => setTimeout(r, 500)); b = await chromium.connectOverCDP('http://127.0.0.1:9333').catch(() => null); } assert(b, '起動しない');
    const p = b.contexts()[0].pages()[0]; await p.waitForFunction(() => window.desktop && typeof proj === 'object'); await drop(p, [mov, wmv]); await loaded(p, 2); await convert(p); await p.evaluate(() => go(cues()[0])); await p.waitForFunction(() => live && pos(live) > .3); console.log('ok 完成版');
  } finally { c.kill(); }
}
async function source() {
  const open = (...a) => _electron.launch({args: [...extra, __dirname, ...a], env}), ready = async a => { const p = await a.firstWindow(); p.on('pageerror', e => errors.push(String(e))); p.on('console', m => m.type() === 'warning' && console.log('  ', m.text())); await p.waitForFunction(() => window.desktop && typeof proj === 'object'); await p.waitForTimeout(500); return p; };
  let a = await open(), p = await ready(a); await drop(p, [mov, wmv, ok]); await loaded(p, 3); console.log('再生できない件数', await p.evaluate(() => errs.size)); assert.equal(await p.evaluate(() => handles.size), 3); await convert(p);
  // 中止しても一時ファイルを残さない
  await drop(p, [mov]); await loaded(p, 4); const n = temps(); await p.evaluate(() => { const run = window.nativeRun; document.getElementById('toast').hidden = true; convertAll(); setTimeout(() => conv?.ab.abort(), 60); }); await p.waitForFunction(() => !conv && !document.getElementById('toast').hidden); console.log('中止', await p.textContent('#toast span')); await p.waitForTimeout(300); assert.equal(temps(), n);
  // 外部ディスプレイへの自動全画面。画面が1枚の環境では、2枚目があることにして確かめる
  await a.evaluate(({screen}) => { const all = screen.getAllDisplays(); if (all.length < 2) { const d = {...all[0], id: 999}; screen.getAllDisplays = () => [all[0], d]; } });
  const before = a.windows().length; await p.click('#addout'); for (let i = 0; i < 50 && a.windows().length === before; i++) await p.waitForTimeout(100); const o = a.windows().at(-1);
  await o.waitForFunction(() => document.documentElement.classList.contains('full'), null, {timeout: 5000}); await p.waitForTimeout(1500); const full = () => a.evaluate(({BrowserWindow}) => BrowserWindow.getAllWindows().filter(w => w.isFullScreen() || w.isSimpleFullScreen?.()).length); assert.equal(await full(), 1); assert.equal(await o.locator('#hint').isVisible(), false);
  await p.evaluate(() => go(cues().find(c => c.file.name === 'ok.mp4'))); await p.waitForFunction(() => live && pos(live) > .5); const px = await o.evaluate(() => [...document.querySelector('canvas').getContext('2d').getImageData(0, 0, 400, 200).data].reduce((x, y) => x + y)); if (process.env.SHOT) { await o.screenshot({path: process.env.SHOT + '-out.png'}); await p.screenshot({path: process.env.SHOT + '-main.png'}); } console.log('出力の明るさ', px / 320000); assert(px > 400 * 200 * 255 * 1.2, '出力に映らない'); await p.evaluate(() => stop(0));
  await a.evaluate(({screen}) => screen.emit('display-removed', {}, screen.getAllDisplays()[1])); await p.waitForTimeout(1500); assert.equal(await full(), 0, 'ケーブルが抜けたら全画面をやめる'); await p.evaluate(() => flush()); await p.waitForTimeout(300); await a.close();
  // 開き直すと、許可を聞かれずに素材が戻る
  a = await open(); p = await ready(a); await p.waitForFunction(() => cues().length === 4); const r = await p.evaluate(() => cues().map(c => [c.file.name, urls.has(c.id)])); console.log('開き直し', JSON.stringify(r)); assert(r.every(x => x[1])); assert.equal(await p.evaluate(() => document.getElementById('relink').hidden), true); await a.close();
  // プロジェクトをダブルクリックで開く
  const proj = path.join(T, '本番.cueplayer'); fs.writeFileSync(proj, JSON.stringify({kind: 'cue-player', v: 1, name: '本番', cues: [{id: 'x', type: 'color', name: '黒'}]}));
  a = await open(proj); p = await ready(a); await p.waitForFunction(() => window.proj?.name === '本番' || proj.name === '本番', null, {timeout: 5000}); await a.close(); assert.deepEqual(errors, []); console.log('ok デスクトップ版');
}
(process.argv[2] ? packaged(path.resolve(process.argv[2])) : frames().then(source)).then(() => { try { fs.rmSync(T, {recursive: true, force: true, maxRetries: 5}); } catch { /* 終了直後で使用中 */ } process.exit(0); }, e => { console.error(e, errors); process.exit(1); });
