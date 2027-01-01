// 時間の計算、キューの進み方、フェード、プロジェクトの読み書き。画面には触れない。
const Core = (() => {
  const TYPES = {video: '動画', image: '静止画', audio: '音声', color: '単色'};
  const p2 = n => String(n).padStart(2, '0');
  const isMedia = c => c.type === 'video' || c.type === 'audio';

  // 秒 -> 1:02:03.4(1時間未満は 02:03.4)
  function time(s) {
    if (!isFinite(s)) return '--:--.-';
    const d = Math.floor(Math.max(0, s) * 10 + 1e-6), h = Math.floor(d / 36000);
    return `${h ? h + ':' : ''}${p2(Math.floor(d / 600) % 60)}:${p2(Math.floor(d / 10) % 60)}.${d % 10}`;
  }
  // "90"、"1:30"、"1:02:03.5" -> 秒。不正なら null
  function parse(str) {
    str = String(str).normalize('NFKC').trim();
    if (!/^(\d+:){0,2}\d+(\.\d+)?$/.test(str)) return null;
    return str.split(':').reduce((a, b) => a * 60 + Number(b), 0);
  }

  const BASE = {name: '', note: '', tag: '', len: 10, dur: 0, in: 0, out: null, start: 'play', end: 'stop', goto: '', loop: 1,
    fadeIn: 0, fadeOut: 0, xfade: 0, speed: 1, vol: 1, fit: 'contain', scale: 1, x: 0, y: 0, rot: 0, flipX: false, flipY: false, color: '#000000', file: null, thumb: '', telop: ''};
  const make = (id, type, o = {}) => ({...BASE, id, type, ...o});

  // テロップ。at は画面を3×3に分けた位置(左上0〜右下8)、size は画面の高さに対する文字の大きさ(%)
  const TELOP = {text: '', sub: '', at: 6, size: 7, look: 'band', font: 'gothic', ink: '#ffffff', band: '#000000', anim: 'fade', time: .4};
  // 動きのプリセット。[名前, 選んだときの秒数]
  const ANIMS = {fade: ['フェード', .4], rise: ['浮き上がる', .5], side: ['横から入る', .6], wipe: ['左から開く', .6], open: ['帯から文字', 1], type: ['1文字ずつ', 1.2], zoom: ['ふくらむ', .4], cut: ['動きなし', .4]};
  const telop = (id, o = {}) => ({...TELOP, ...o, id});

  // 表計算から貼り付けた文字 -> 行と列。改行を含むセルは "..." で囲まれて届く。空の行は除く
  function table(text) {
    const rows = [[]], s = String(text).replace(/\r\n?/g, '\n');
    for (let i = 0; i <= s.length;) {
      const q = /^"((?:[^"]|"")*)"(?=[\t\n]|$)/.exec(s.slice(i)), cell = q ? q[0] : /^[^\t\n]*/.exec(s.slice(i))[0];
      rows.at(-1).push((q ? q[1].replaceAll('""', '"') : cell).trim());
      i += cell.length; if (s[i] === '\n') rows.push([]); i++;
    }
    return rows.filter(r => r.some(Boolean));
  }
  // 見出しの行があるか、どの列が名前かの見当
  const NAME = /^(お?名前|氏名|登壇者名?|講師名?|出演者名?|発表者名?|name)$/i, HEAD = /^(ふりがな|フリガナ|よみ|読み|肩書き?|役職|所属|所属先|会社名?|部署名?|団体名?|組織名?|no\.?|番号|title|company)$/i;
  function guess(rows) {
    const r = rows[0] || [], n = r.findIndex(c => NAME.test(c));
    return {head: n >= 0 || r.some(c => HEAD.test(c)), col: Math.max(0, n)};
  }
  // main の列を大きい文字、残りの列を小さい文字にする
  const lines = (rows, head, main) => rows.slice(head ? 1 : 0).map(r => ({text: (r[main] || '').slice(0, 500), sub: r.filter((c, i) => c && i !== main).join('　').slice(0, 500)})).filter(t => t.text);

  // 使う範囲。静止画と単色は len 秒(0 なら次の操作まで出し続ける)
  function span(c) {
    if (!isMedia(c)) return {a: 0, b: c.len || Infinity};
    const end = c.dur || Infinity, b = c.out == null ? end : Math.min(c.out, end), a = Math.min(c.in, b);
    return {a, b};
  }
  const pass = c => { const {a, b} = span(c); return (b - a) / (isMedia(c) ? c.speed : 1); }; // 1回分の実時間
  const total = c => c.loop ? pass(c) * c.loop : Infinity;

  // c の次のキュー。all なら最後の次は先頭に戻り、使えない(ok でない)ものは飛ばす
  function after(list, c, all, ok = () => true) {
    const i = list.findIndex(x => x.id === c.id);
    if (!all) return list[i + 1] || null;
    for (let n = 1; n <= list.length; n++) { const x = list[(i + n) % list.length]; if (ok(x)) return x; }
    return null;
  }
  // 終わったあとに自動で始まるキュー。オールリピート中は「停止」でも次へ進む(「最後の絵で止める」は明示の指定なので守る)
  function follow(list, c, all, ok) {
    if (c.end === 'next' || all && c.end === 'stop') return after(list, c, all, ok);
    if (c.end === 'goto') return list.find(x => x.id === c.goto) || null;
    return null;
  }
  // 明るさと音量(0〜1)。past = 始まってからの秒、left = 終わりまでの秒
  function level(c, past, left, skipIn) {
    const i = skipIn || !c.fadeIn ? 1 : past / c.fadeIn, o = !c.fadeOut ? 1 : left / c.fadeOut;
    return Math.max(0, Math.min(1, i, o));
  }
  // 画面 W×H に素材 w×h を収める大きさ
  function fit(W, H, w, h, how) {
    if (how === 'fill') return [W, H];
    const k = how === 'none' ? 1 : how === 'cover' ? Math.max(W / w, H / h) : Math.min(W / w, H / h);
    return [w * k, h * k];
  }

  const SIZES = ['1920x1080', '1280x720', '3840x2160', '1920x1200', '1024x768', '1080x1920'];
  const LIM = {len: [0, 86400], dur: [0, 1e6], in: [0, 1e6], loop: [0, 999], fadeIn: [0, 60], fadeOut: [0, 60], xfade: [0, 60], speed: [.25, 4], vol: [0, 2], scale: [.05, 10], x: [-200, 200], y: [-200, 200], rot: [-360, 360]};
  const ONE = {start: ['play', 'pause'], end: ['stop', 'hold', 'next', 'goto'], fit: ['contain', 'cover', 'fill', 'none']};
  const num = (v, k, d) => typeof v === 'number' && isFinite(v) ? Math.max(LIM[k][0], Math.min(LIM[k][1], v)) : d;
  // 外から来たプロジェクトを、知っている項目と範囲だけにする。プロジェクトでなければ null
  function clean(p) {
    if (!p || p.kind !== 'cue-player' || !Array.isArray(p.cues)) return null;
    const seen = new Set(), cues = [];
    for (const r of p.cues) {
      if (!r || !Object.hasOwn(TYPES, r.type) || !/^[\w-]{1,40}$/.test(r.id) || seen.has(r.id)) continue;
      seen.add(r.id);
      const c = make(r.id, r.type);
      for (const k in LIM) c[k] = num(r[k], k, c[k]);
      c.loop = Math.round(c.loop);
      for (const k in ONE) if (ONE[k].includes(r[k])) c[k] = r[k];
      for (const k of ['name', 'note', 'goto', 'telop']) if (typeof r[k] === 'string') c[k] = r[k].slice(0, 2000);
      for (const k of ['flipX', 'flipY']) c[k] = r[k] === true;
      for (const k of ['color', 'tag']) if (/^#[0-9a-f]{6}$/i.test(r[k])) c[k] = r[k];
      if (typeof r.out === 'number' && r.out > c.in) c.out = r.out;
      if (r.file && typeof r.file.name === 'string') c.file = {name: r.file.name, size: Number(r.file.size) || 0};
      if (/^data:image\/(jpeg|png);base64,[\w+/=]+$/.test(r.thumb)) c.thumb = r.thumb;
      cues.push(c);
    }
    const tseen = new Set(), telops = [];
    for (const r of Array.isArray(p.telops) ? p.telops : []) {
      if (!r || !/^[\w-]{1,40}$/.test(r.id) || tseen.has(r.id)) continue;
      tseen.add(r.id);
      const t = telop(r.id);
      for (const k of ['text', 'sub']) if (typeof r[k] === 'string') t[k] = r[k].slice(0, 500);
      for (const k of ['ink', 'band']) if (/^#[0-9a-f]{6}$/i.test(r[k])) t[k] = r[k];
      if (Number.isInteger(r.at) && r.at >= 0 && r.at < 9) t.at = r.at;
      if (typeof r.size === 'number' && r.size >= 2 && r.size <= 20) t.size = r.size;
      if (['band', 'edge', 'plain'].includes(r.look)) t.look = r.look;
      if (typeof r.anim === 'string' && Object.hasOwn(ANIMS, r.anim)) t.anim = r.anim;
      if (typeof r.time === 'number' && r.time >= .1 && r.time <= 3) t.time = r.time;
      if (['gothic', 'mincho'].includes(r.font)) t.font = r.font;
      telops.push(t);
    }
    return {kind: 'cue-player', v: 1, name: typeof p.name === 'string' ? p.name.slice(0, 200) : '', size: SIZES.includes(p.size) ? p.size : SIZES[0], cues, telops, repeat: ['one', 'all'].includes(p.repeat) ? p.repeat : 'none'};
  }
  function load(text) { try { return clean(JSON.parse(text)); } catch { return null; } }

  return {TYPES, ANIMS, SIZES, LIM, isMedia, time, parse, make, telop, table, guess, lines, span, pass, total, after, follow, level, fit, clean, load};
})();
if (typeof module !== 'undefined') module.exports = Core;
