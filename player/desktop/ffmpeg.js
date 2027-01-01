// 同梱した ffmpeg で変換する。結果は一時ファイルに作り、画面側が読み取って保存先に書く。
const {spawn} = require('node:child_process'), fs = require('node:fs'), http = require('node:http'), path = require('node:path'), {randomUUID} = require('node:crypto'), {inspect} = require('./web/convert.js');
const EXE = process.platform === 'win32' ? 'ffmpeg.exe' : 'ffmpeg';
const bin = () => { const p = path.join(process.resourcesPath || '', 'ffmpeg', EXE); return fs.existsSync(p) ? p : path.join(__dirname, 'bin', `${process.platform}-${process.arch}`, EXE); };
const jobs = new Map(), CHUNK = 1 << 23;
function exec(job, args, progress) {
  return new Promise((res, rej) => {
    const c = job.proc = spawn(bin(), ['-hide_banner', '-nostdin', '-y', ...args], {windowsHide: true, env: {...process.env, http_proxy: '', no_proxy: '127.0.0.1'}, stdio: ['ignore', 'pipe', 'pipe']}); let log = '';
    c.stderr.on('data', d => { log = (log + d).slice(-60000); });
    c.stdout.on('data', d => { const m = [...String(d).matchAll(/out_time_us=(\d+)/g)].at(-1); if (m) progress?.(m[1] / 1e6); });
    c.on('error', rej); c.on('close', (code, sig) => job.stopped ? rej(Error('中止')) : sig ? rej(Error('変換エンジンが異常終了しました')) : res({code, log}));
  });
}
// 場所の分からない素材を、この PC の中だけで ffmpeg に読ませる。合言葉を知らない相手には返さない
function serve(job, size, need) {
  const key = '/' + randomUUID(), s = job.server = http.createServer(async (q, r) => {
    if (q.url !== key) { r.writeHead(404).end(); return; }
    const m = /^bytes=(\d+)-(\d*)/.exec(q.headers.range || ''), from = m ? +m[1] : 0, to = m && m[2] ? Math.min(size, +m[2] + 1) : size;
    if (from >= size) { r.writeHead(416, {'Content-Range': `bytes */${size}`}).end(); return; }
    r.writeHead(m ? 206 : 200, {'Accept-Ranges': 'bytes', 'Content-Type': 'application/octet-stream', 'Content-Length': to - from, ...m && {'Content-Range': `bytes ${from}-${to - 1}/${size}`}});
    for (let at = from; at < to && !r.destroyed;) { const b = await need(at, Math.min(to, at + (at === from ? 1 << 18 : 1 << 22))); if (!b?.length) { r.destroy(); return; } at += b.length; if (!r.write(b)) await new Promise(ok => { r.once('drain', ok); r.once('close', ok); }); }
    r.end();
  });
  return new Promise((ok, ng) => { s.on('error', ng); s.listen(0, '127.0.0.1', () => ok(`http://127.0.0.1:${s.address().port}${key}`)); });
}
async function run(id, {src, size: bytes, need, type, encode, tmp}, on) {
  const job = {dir: fs.mkdtempSync(path.join(tmp, 'cue-player-'))}; jobs.set(id, job);
  // ほかのファイルやネットワークを参照する素材は読まない
  const input = src ? ['-protocol_whitelist', 'file', '-i', 'file:' + src] : ['-protocol_whitelist', 'http,tcp', '-i', await serve(job, bytes, need)], i = inspect((await exec(job, input)).log), sound = ['-af', 'aresample=async=1:first_pts=0', '-ac', '2', '-c:a', 'aac', '-b:a', '192k'], [a, b] = i.fps;
  job.out = path.join(job.dir, 'out'); let args;
  if (type === 'image') args = [...input, '-frames:v', '1', '-c:v', 'png', '-f', 'image2pipe'];
  else if (type === 'audio') { if (!i.audio) throw Error('音声がありません'); args = [...input, '-map', '0:a:0', ...sound, '-f', 'mp4']; }
  else if (!i.video) throw Error('映像がありません');
  else args = [...input, '-map', '0:v:0', '-map', '0:a:0?', ...i.copy && !encode ? ['-c:v', 'copy'] : ['-vf', `yadif=deint=interlaced,scale=trunc(iw*sar/2)*2:trunc(ih/2)*2,setsar=1,fps=${a}/${b}:start_time=0`, '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '18', '-pix_fmt', 'yuv420p'], ...sound, '-f', 'mp4'];
  const r = await exec(job, ['-progress', 'pipe:1', ...args, job.out], t => i.dur && on(Math.min(.97, t / i.dur * .97)));
  if (r.code !== 0) throw Error(r.log.split('\n').filter(Boolean).at(-1) || '変換できませんでした');
  const size = (await fs.promises.stat(job.out)).size; if (!size) throw Error('変換できませんでした');
  job.fd = await fs.promises.open(job.out); return size;
}
async function read(id, at) { const {fd} = jobs.get(id), b = new Uint8Array(CHUNK), {bytesRead} = await fd.read(b, 0, CHUNK, at); return b.slice(0, bytesRead); }
async function end(id) {
  const job = jobs.get(id); if (!job) return; jobs.delete(id); job.stopped = true;
  if (job.proc && job.proc.exitCode === null && job.proc.signalCode === null) { const c = new Promise(r => job.proc.once('close', r)); job.proc.kill('SIGKILL'); await c; }
  job.server?.close(); job.server?.closeAllConnections(); await job.fd?.close(); await fs.promises.rm(job.dir, {recursive: true, force: true, maxRetries: 5});
}
const stopAll = () => { for (const [id, j] of jobs) { j.stopped = true; j.proc?.kill('SIGKILL'); end(id).catch(() => {}); } };
module.exports = {run, read, end, stopAll};
