// 再生できない素材を MP4(音声は M4A、画像は PNG)に変換する。画面には触れない。
// エンジンは ffmpeg の wasm 版(GPL)。同梱せず、初回だけ配布元から取り、ハッシュを照合して端末に残す。素材は外に送らない。
const Convert = (() => {
  const BASE = ['https://cdn.jsdelivr.net/npm/', 'https://unpkg.com/'], PKG = '@ffmpeg/core@0.12.10/dist/umd/';
  const PARTS = {'ffmpeg-core.js': 'b266ab5b952555881dd6310663986994a182acb2b7ff25cf10a25f7a37ac2b21', 'ffmpeg-core.wasm': '9f57947a5bd530d8f00c5b3f2cb2a3492faa7e5d823315342d6a8656d0a6b7b7'};
  const sha = async b => [...new Uint8Array(await crypto.subtle.digest('SHA-256', b))].map(x => x.toString(16).padStart(2, '0')).join('');

  let engine;
  async function download(signal) {
    const out = [];
    for (const [f, hash] of Object.entries(PARTS)) {
      let buf;
      for (const b of BASE) try { const r = await fetch(b + PKG + f, {signal, credentials: 'omit', referrerPolicy: 'no-referrer'}); if (!r.ok) continue; const d = await r.arrayBuffer(); if (await sha(d) === hash) { buf = d; break; } } catch (e) { if (signal.aborted) throw e; }
      if (!buf) throw Error('変換エンジンを取得できませんでした。初回だけインターネットにつないでください');
      out.push(buf);
    }
    return {js: new TextDecoder().decode(out[0]), wasm: out[1]};
  }
  // store: {get(), put(v)} 端末内の置き場所
  async function load(store, signal) { if (!engine) { engine = await store.get().catch(() => null); if (!engine) { engine = await download(signal); store.put(engine).catch(() => {}); } } return engine; }

  // ワーカーの中身。/i に素材を読み取り専用で置く。stream のときは書いた端から外へ渡し、大きな出力をメモリに溜めない
  const BODY = `;let core,jobId;const logs=[];let lastTick=0;
onmessage=async({data:d})=>{jobId=d.id;try{
if(d.wasm)core=await createFFmpegCore({wasmBinary:d.wasm});
if(d.wasm){core.FS.mkdir('/i');core.setLogger(({message:m})=>{logs.push(m);if(logs.length>400)logs.splice(0,200);const f=/^frame=\\s*(\\d+)/.exec(m),t=/time=(\\d+):(\\d+):([\\d.]+)/.exec(m);if((f||t)&&performance.now()-lastTick>200){lastTick=performance.now();postMessage({id:jobId,frame:f?+f[1]:0,time:t?t[1]*3600+t[2]*60+ +t[3]:0})}})}
if(!d.args)return postMessage({id:d.id,done:true});
logs.length=0;core.reset();
core.FS.mount(core.FS.filesystems.WORKERFS,d.mount,'/i');
if(d.list)core.FS.writeFile('/list.txt',d.list);
const S=1<<22;let buf=new Uint8Array(S),n=0,at=0;const flush=()=>{if(n){const b=buf.slice(0,n);postMessage({id:d.id,at,data:b},[b.buffer]);n=0}};
if(d.stream){core.FS.writeFile(d.out,new Uint8Array(0));const node=core.FS.lookupPath(d.out).node;node.stream_ops={...node.stream_ops,write(s,src,off,len,pos){let k=0;if(n&&pos!==at+n)flush();while(k<len){if(!n)at=pos+k;const c=Math.min(S-n,len-k);buf.set(src.subarray(off+k,off+k+c),n);n+=c;k+=c;if(n===S)flush()}node.usedBytes=Math.max(node.usedBytes,pos+len);return len}}}
core.exec(...d.args);flush();let data=null;
if(d.out&&!d.stream)try{data=core.FS.readFile(d.out)}catch{}
if(d.out)try{core.FS.unlink(d.out)}catch{}
core.FS.unmount('/i');
const f=logs.map(l=>/^frame=\\s*(\\d+)/.exec(l)).filter(Boolean).at(-1);
postMessage({id:d.id,done:true,ret:core.ret,frames:f?+f[1]:0,data,log:logs.join('\\n')},data?[data.buffer]:[])
}catch(e){postMessage({id:d.id,fail:String(e&&e.message||e)})}}`;

  class Engine {
    constructor(e) { this.w = new Worker(this.url = URL.createObjectURL(new Blob([e.js, BODY]))); this.n = 0; this.ready = this.post({wasm: e.wasm}); this.ready.catch(() => {}); }
    post(msg, on = () => {}) {
      const id = ++this.n;
      return new Promise((res, rej) => {
        this.w.onmessage = ({data: d}) => { if (d.id !== id) return; if (d.fail) rej(Error(d.fail)); else if (d.done) res(d); else on(d); };
        this.w.onerror = e => rej(Error(e.message || 'エンジンが止まりました')); this.stop = rej;
        this.w.postMessage({...msg, id});
      });
    }
    async run(msg, on) { await this.ready; return this.post(msg, on); }
    end() { this.w.terminate(); URL.revokeObjectURL(this.url); this.stop?.(new DOMException('中止', 'AbortError')); }
  }

  const STD = [[24000, 1001], [24, 1], [25, 1], [30000, 1001], [30, 1], [50, 1], [60000, 1001], [60, 1]];
  // ffmpeg の表示から、長さ・コマ数・そのまま使える H.264 かどうかを読む
  function inspect(log) {
    const d = /Duration: (\d+):(\d+):([\d.]+)/.exec(log), ls = log.split('\n').filter(l => /Stream #\d+:\d+/.test(l)), v = ls.find(l => /: Video: /.test(l) && !/attached pic/.test(l));
    const near = x => x && (STD.find(([a, b]) => Math.abs(a / b - x) < .012) || STD.find(([a, b]) => Math.abs(a / b - x) < .06)), num = u => +(new RegExp('([\\d.]+) ' + u + '\\b').exec(v || '')?.[1] || 0);
    const f = num('fps'), t = num('tbr'), fps = near(f) || near(t) || (f >= 1 && f <= 120 ? [Math.round(f * 1000), 1000] : [30, 1]);
    return {dur: d ? d[1] * 3600 + d[2] * 60 + +d[3] : 0, video: !!v, audio: ls.some(l => /: Audio: /.test(l)), fps, seek: /Input #0, (mov|matroska)\b/.test(log), copy: !!v && /Video: h264\b/.test(v) && /yuvj?420p[(,]/.test(v) && !/(top|bottom) (first|coded)|interlaced/.test(v)};
  }
  // 長さ dur 秒を、コマの境目で n 本ほどに分ける。[最初のコマ, コマ数]
  function split(dur, [a, b], cores) {
    if (!dur) return [[0, 0]];
    const total = Math.ceil(dur * a / b - 1e-6), size = Math.max(1, Math.round(Math.max(4, Math.min(20, dur / (cores * 3))) * a / b)), out = [];
    for (let s = 0; s < total; s += size) out.push([s, Math.min(size, total - s)]);
    return out;
  }

  // write(位置, データ) に順に書き出す。on(0〜1) は進み具合
  async function run({file, type, store, write, on, signal, encode = false}) {
    const e = await load(store, signal), all = []; signal.throwIfAborted();
    const open = () => { const x = new Engine(e); all.push(x); return x; }, kill = () => all.forEach(x => x.end());
    signal.addEventListener('abort', kill);
    const src = {blobs: [{name: 'src', data: file}]}; let tail = Promise.resolve();
    const sink = d => { if (d.data && d.at != null) tail = tail.then(() => write(d.at, d.data)); };
    const ok = r => { if (r.ret !== 0) throw Error(r.log.split('\n').filter(Boolean).at(-1) || '変換できませんでした'); return r; };
    try {
      const one = open(), last = async (args, m) => { let seen; ok(await one.run({...m, args, out: '/o', stream: true}, d => { sink(d); if (d.data) seen = true; if (d.time && info.dur) on(Math.min(.99, d.time / info.dur)); })); await tail; if (!seen) throw Error('変換できませんでした'); };
      const info = inspect((await one.run({mount: src, args: ['-hide_banner', '-i', '/i/src']})).log), sound = ['-af', 'aresample=async=1:first_pts=0', '-ac', '2', '-c:a', 'aac', '-b:a', '192k'];
      if (type === 'image') return await last(['-i', '/i/src', '-frames:v', '1', '-c:v', 'png', '-f', 'image2pipe', '/o'], {mount: src});
      if (type === 'audio') { if (!info.audio) throw Error('音声がありません'); return await last(['-i', '/i/src', '-map', '0:a:0', ...sound, '-f', 'mp4', '/o'], {mount: src}); }
      if (!info.video) throw Error('映像がありません');
      if (info.copy && !encode) return await last(['-i', '/i/src', '-map', '0:v:0', '-map', '0:a:0?', '-c:v', 'copy', ...sound, '-f', 'mp4', '/o'], {mount: src});
      const cores = Math.max(1, Math.min(6, (navigator.hardwareConcurrency || 4) - 1)), jobs = info.seek ? split(info.dur, info.fps, cores) : [[0, 0]], [a, b] = info.fps, // 時刻の確かな MOV/MP4 と MKV だけ分ける。MPG・AVI・WMV・MXF は途中への頭出しで1コマずれることがある
        done = jobs.map(() => 0), parts = [];
      const sum = jobs.reduce((s, j) => s + j[1], 0) || Math.ceil(info.dur * a / b), show = () => sum && on(Math.min(.97, done.reduce((x, y) => x + y) / sum * .97));
      let next = 0, audio;
      const filter = `yadif=deint=interlaced,scale=trunc(iw*sar/2)*2:trunc(ih/2)*2,setsar=1,setpts=PTS-${b / a / 2}/TB,fps=${a}/${b}:start_time=0`;
      const work = async x => {
        for (let i; (i = next++) < jobs.length;) { // 半コマ手前から読み、境目のコマの抜けや重なりを防ぐ
          const [s, n] = jobs[i], r = await x.run({mount: src, out: '/o.mp4', args: [...s ? ['-ss', String((s - .5) * b / a)] : ['-itsoffset', String(b / a / 2)], '-i', '/i/src', '-map', '0:v:0', '-vf', filter, ...n ? ['-frames:v', String(n)] : [], '-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '18', '-pix_fmt', 'yuv420p', '-an', '/o.mp4']}, d => { done[i] = Math.min(n || sum, d.frame || 0); show(); });
          if (r.ret === 0 && r.frames) parts[i] = {n: r.frames, blob: new Blob([r.data])}; else if (!i) ok({...r, ret: r.ret || 1});
          done[i] = n || sum; show();
        }
      };
      const sounds = async () => { if (info.audio) { const r = ok(await one.run({mount: src, out: '/a.m4a', args: ['-i', '/i/src', '-map', '0:a:0', '-vn', ...sound, '/a.m4a']})); audio = new Blob([r.data]); } await work(one); };
      await Promise.all([sounds(), ...Array.from({length: Math.min(cores, jobs.length) - 1}, () => work(open()))]);
      // 短い区間が許されるのは最後だけ。途中が欠けたまま音とずれたものを渡さない
      const end = parts.findLastIndex(Boolean); for (let i = 0; i < end; i++) if (parts[i]?.n !== jobs[i][1]) throw Error('途中の映像を読み取れませんでした');
      const use = parts.slice(0, end + 1), m = {blobs: [...use.map((p, i) => ({name: `p${i}`, data: p.blob})), ...audio ? [{name: 'a', data: audio}] : []]};
      await last(['-f', 'concat', '-safe', '0', '-i', '/list.txt', ...audio ? ['-i', '/i/a', '-map', '0:v:0', '-map', '1:a:0'] : [], '-c', 'copy', '-f', 'mp4', '/o'], {mount: m, list: use.map((_, i) => `file '/i/p${i}'`).join('\n')});
    } finally { signal.removeEventListener('abort', kill); kill(); }
  }
  return {run, inspect, split, OUT: {video: 'mp4', audio: 'm4a', image: 'png'}};
})();
if (typeof module !== 'undefined') module.exports = Convert;
