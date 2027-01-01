// キュープレーヤーのデスクトップ版。画面はブラウザ版と同じもので、ここは窓・全画面・ファイル・変換だけを受け持つ。
const {app, BrowserWindow, Menu, dialog, ipcMain, net, powerSaveBlocker, protocol, screen, session, shell} = require('electron');
const fs = require('node:fs'), path = require('node:path'), {pathToFileURL} = require('node:url');
const convert = require('./ffmpeg.js');
const ROOT = path.join(__dirname, 'web'), ORIGIN = 'app://player', MAC = process.platform === 'darwin';
if (process.env.CUE_USER_DATA) app.setPath('userData', process.env.CUE_USER_DATA); // テスト用

protocol.registerSchemesAsPrivileged([{scheme: 'app', privileges: {standard: true, secure: true, supportFetchAPI: true}}]);
app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');
app.commandLine.appendSwitch('disable-features', 'CalculateNativeWinOcclusion'); // 出力画面が隠れても描画を止めない
app.commandLine.appendSwitch('disable-renderer-backgrounding');

let blocker = null, main, ready = false, queue = []; const outs = new Map(); // outs: 出力の窓 → {display, full}
function openProject(file) {
  if (!file || !/\.cueplayer$/i.test(file)) return;
  if (!ready) { queue = [file]; return; }
  fs.promises.readFile(file, 'utf8').then(text => main?.webContents.send('project', path.basename(file), text), () => dialog.showErrorBox('開けませんでした', file));
}
const fromArgs = a => a.slice(1).find(x => /\.cueplayer$/i.test(x));
app.on('open-file', (e, f) => { e.preventDefault(); openProject(f); });
if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on('second-instance', (_, args) => { if (main) { if (main.isMinimized()) main.restore(); main.focus(); } openProject(fromArgs(args)); });
  app.whenReady().then(start);
}
app.on('window-all-closed', () => app.quit());

// ---- 出力の窓。空いている外部ディスプレイがあれば、そこへ自動で全画面にする ----
function setFull(w, on) {
  const o = outs.get(w); if (!o || w.isDestroyed()) return; o.full = on;
  if (MAC) w.setSimpleFullScreen(on); else w.setFullScreen(on);
  main?.webContents.send('full', o.name, on);
}
function onOutput(w, {frameName}) {
  const o = {name: frameName, full: false, display: null}; outs.set(w, o); w.setMenuBarVisibility(false);
  if (blocker === null) blocker = powerSaveBlocker.start('prevent-display-sleep');
  w.on('closed', () => { outs.delete(w); if (!outs.size && blocker !== null) { powerSaveBlocker.stop(blocker); blocker = null; } });
  w.webContents.on('before-input-event', (e, k) => { if (k.type === 'keyDown' && k.key === 'Escape' && o.full) { e.preventDefault(); setFull(w, false); } });
  const home = screen.getDisplayMatching(main.getBounds()).id, used = new Set([...outs.values()].map(x => x.display)), d = screen.getAllDisplays().find(x => x.id !== home && !used.has(x.id));
  if (!d) return;
  o.display = d.id; w.setBounds(d.bounds); setTimeout(() => { setFull(w, true); main?.focus(); }, 150);
}

function menu() {
  if (!MAC) return Menu.setApplicationMenu(null); // Windows では標準のコピー・貼り付けがそのまま効く
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    {label: app.name, submenu: [{role: 'about', label: 'キュープレーヤーについて'}, {type: 'separator'}, {role: 'hide', label: '隠す'}, {role: 'hideOthers', label: 'ほかを隠す'}, {type: 'separator'}, {role: 'quit', label: '終了'}]},
    {label: '編集', submenu: [{role: 'undo', label: '取り消す'}, {role: 'redo', label: 'やり直す'}, {type: 'separator'}, {role: 'cut', label: 'カット'}, {role: 'copy', label: 'コピー'}, {role: 'paste', label: 'ペースト'}, {role: 'selectAll', label: 'すべてを選択'}]},
    {label: 'ウインドウ', submenu: [{role: 'minimize', label: 'しまう'}, {role: 'zoom', label: '拡大／縮小'}]}]));
}

function start() {
  const allow = new Set(['fileSystem', 'fullscreen', 'screen-wake-lock', 'clipboard-sanitized-write']), mine = u => String(u || '').startsWith(ORIGIN), s = session.defaultSession;
  s.setPermissionRequestHandler((wc, p, cb) => cb(allow.has(p) && (wc === main?.webContents || [...outs.keys()].some(w => w.webContents === wc))));
  s.setPermissionCheckHandler((wc, p, origin) => allow.has(p) && mine(origin));
  protocol.handle('app', r => {
    const f = path.normalize(path.join(ROOT, decodeURIComponent(new URL(r.url).pathname)));
    return f.startsWith(ROOT + path.sep) ? net.fetch(pathToFileURL(f).href) : new Response('', {status: 404});
  });
  app.on('web-contents-created', (_, wc) => { wc.on('will-navigate', e => e.preventDefault()); wc.on('will-attach-webview', e => e.preventDefault()); });
  menu();
  const web = {preload: path.join(__dirname, 'preload.js'), sandbox: true, contextIsolation: true, nodeIntegration: false, backgroundThrottling: false, devTools: !app.isPackaged, spellcheck: false};
  main = new BrowserWindow({width: 1280, height: 800, minWidth: 900, minHeight: 600, backgroundColor: '#1e1e1e', title: 'キュープレーヤー', show: false, webPreferences: web});
  main.once('ready-to-show', () => main.show());
  main.webContents.setWindowOpenHandler(({url}) => {
    if (url === '' || url === 'about:blank') return {action: 'allow', overrideBrowserWindowOptions: {width: 960, height: 540, backgroundColor: '#000000', autoHideMenuBar: true, fullscreenable: true, webPreferences: {...web, preload: undefined}}};
    if (/^https:/.test(url)) shell.openExternal(url); return {action: 'deny'};
  });
  main.webContents.on('did-create-window', onOutput);
  // 送出中や変換中に閉じようとしたら確かめる
  main.webContents.on('will-prevent-unload', e => { if (dialog.showMessageBoxSync(main, {type: 'warning', message: '再生中、または変換中です。終了しますか？', buttons: ['終了する', 'キャンセル'], defaultId: 1, cancelId: 1}) === 0) e.preventDefault(); });
  main.on('closed', () => { main = null; convert.stopAll(); for (const w of outs.keys()) w.destroy(); });
  // 投影先のケーブルが抜けたとき、全画面の出力が操作画面に覆いかぶさらないようにする
  screen.on('display-removed', (_, d) => { for (const [w, o] of outs) if (o.display === d.id) { o.display = null; setFull(w, false); if (main) { const b = main.getBounds(); w.setBounds({x: b.x + 60, y: b.y + 60, width: 640, height: 360}); main.focus(); } } });
  let asks = 0; const waits = new Map();
  const safe = f => (e, ...a) => { if (e.sender !== main?.webContents) throw Error('拒否'); return f(...a); };
  ipcMain.handle('ready', safe(() => { ready = true; queue.splice(0).forEach(openProject); }));
  ipcMain.handle('convert', safe((id, o) => convert.run(id, {...o, tmp: app.getPath('temp'), need: (at, end) => new Promise(r => { const q = ++asks; waits.set(q, r); main?.webContents.send('need', id, q, at, end); })}, p => main?.webContents.send('progress', id, p))));
  ipcMain.on('have', (e, q, b) => { if (e.sender === main?.webContents) { waits.get(q)?.(b); waits.delete(q); } });
  ipcMain.handle('convert-read', safe((id, at) => convert.read(id, at)));
  ipcMain.handle('convert-end', safe(id => convert.end(id)));
  openProject(fromArgs(process.argv));
  main.loadURL(ORIGIN + '/index.html');
}
