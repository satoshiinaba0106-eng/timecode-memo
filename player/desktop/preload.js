const {contextBridge, ipcRenderer: ipc, webUtils} = require('electron');
let n = 0; const on = {}, files = new Map();
ipc.on('progress', (_, id, p) => on[id]?.(p));
ipc.on('need', async (_, id, req, at, end) => { let b = null; try { b = new Uint8Array(await files.get(id).slice(at, end).arrayBuffer()); } catch { /* 抜かれた・消された */ } ipc.send('have', req, b); });
contextBridge.exposeInMainWorld('desktop', {
  // ページから任意の場所は指定できない。場所の分からないファイルは、求められた部分だけを読んで渡す
  convert(file, type, encode, progress) { const id = ++n; on[id] = progress; files.set(id, file); return {id, done: ipc.invoke('convert', id, {src: webUtils.getPathForFile(file), size: file.size, type, encode})}; },
  read: (id, at) => ipc.invoke('convert-read', id, at),
  end: id => { delete on[id]; files.delete(id); return ipc.invoke('convert-end', id); },
  onProject: f => { ipc.on('project', (_, name, text) => f(name, text)); ipc.invoke('ready'); },
  onFull: f => { ipc.on('full', (_, name, v) => f(name, v)); },
});
