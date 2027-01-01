'use strict';
const $ = id => document.getElementById(id), C = Core, now = () => performance.now() / 1000;
const TAGS = ['', '#8f5a56', '#8f7a48', '#5f8a63', '#4f8288', '#5f6fa0', '#8a6394'];
let proj = C.clean({kind: 'cue-player', cues: []});
const files = new Map(), handles = new Map(), urls = new Map(), errs = new Map(); // キューID -> 素材。プロジェクトの外に持つ
let sel = null, nextId = null;
const cues = () => proj.cues, byId = id => cues().find(c => c.id === id);
const uid = () => 'c' + Math.random().toString(36).slice(2, 10);

let toastT;
function toast(msg, undo) {
  const t = $('toast'), b = t.lastElementChild;
  t.firstElementChild.textContent = msg; t.hidden = false; b.hidden = !undo;
  b.onclick = () => { t.hidden = true; undo(); };
  clearTimeout(toastT); toastT = setTimeout(() => t.hidden = true, undo ? 8000 : 5000);
}

// ---- 音 ----
let ac, master, meter, meterBuf;
function audio() {
  if (!ac) {
    ac = new AudioContext(); master = ac.createGain(); meter = ac.createAnalyser(); meter.fftSize = 1024; meterBuf = new Float32Array(1024);
    master.gain.value = +$('master').value; master.connect(meter); meter.connect(ac.destination);
  }
  if (ac.state === 'suspended') ac.resume();
}

// ---- 素材の準備。始点で待たせておき、押した瞬間に出す ----
const ready = new Map();
function prepare(c) {
  let m = ready.get(c.id);
  if (m) return m;
  m = {cue: c, el: null, ok: false};
  const url = urls.get(c.id);
  if (c.type === 'color') { m.ok = true; m.wait = Promise.resolve(); }
  else if (!url) m.wait = Promise.reject(Error('ファイルが見つかりません'));
  else if (c.type === 'image') { m.el = new Image(); m.el.src = url; m.wait = m.el.decode().then(() => { m.ok = true; }, () => { throw Error('この画像は表示できません'); }); }
  else {
    const el = m.el = document.createElement(c.type === 'video' ? 'video' : 'audio'); // どちらも画面には付けない
    el.preload = 'auto'; el.playsInline = true;
    m.wait = new Promise((res, rej) => {
      const done = () => { if (el.readyState >= 2 && !el.seeking) { m.ok = true; res(); } };
      el.onerror = () => rej(Error('このファイルの形式は再生できません'));
      el.onloadedmetadata = () => { if (C.span(c).a > 0) el.currentTime = C.span(c).a; };
      el.onloadeddata = el.onseeked = el.oncanplay = done;
    });
    el.src = url; el.load();
  }
  m.wait.catch(() => { if (ready.get(c.id) === m) ready.delete(c.id); });
  ready.set(c.id, m);
  return m;
}
function dispose(m) {
  if (m.src) { m.src.disconnect(); m.gain.disconnect(); }
  if (m.el?.pause) { m.el.onerror = null; m.el.pause(); m.el.removeAttribute('src'); m.el.load(); }
}
function forget(id) { const m = ready.get(id); if (m) { ready.delete(id); dispose(m); } }
// 次に使うものだけを待たせる
function stock() {
  const want = new Set([nextId]);
  if (live) { const f = followOf(live.cue); if (f) want.add(f.id); if (loops(live) && C.isMedia(live.cue)) want.add(live.cue.id); }
  for (const id of ready.keys()) if (!want.has(id) && id !== pending) forget(id);
  for (const id of want) { const c = byId(id); if (c && (c.type === 'color' || urls.has(id))) prepare(c); }
}

// ---- リピート ----
const usable = c => c.type === 'color' || urls.has(c.id) && !errs.has(c.id);
const followOf = c => C.follow(cues(), c, proj.repeat === 'all', usable);
const loops = l => l.more > 0 || proj.repeat === 'one'; // まだ頭に戻って繰り返すか
function showRepeat() { $('rone').setAttribute('aria-pressed', proj.repeat === 'one'); $('rall').setAttribute('aria-pressed', proj.repeat === 'all'); }
function setRepeat(r) {
  proj.repeat = r; showRepeat();
  if (live && !nextId) nextId = (followOf(live.cue) || C.after(cues(), live.cue, r === 'all', usable))?.id || null;
  renderList(); stock(); save();
}

// ---- 送出 ----
let live = null, leaving = [], pending = null, token = 0, black = false, testing = false;
const pos = l => C.isMedia(l.cue) ? l.m.el.currentTime : l.t;
const rate = l => C.isMedia(l.cue) ? l.cue.speed : 1;
function wire(m) { // 音を出す直前に配線する
  if (!m.el?.play || m.src) return;
  m.src = ac.createMediaElementSource(m.el); m.gain = ac.createGain(); m.gain.gain.value = 0; m.src.connect(m.gain); m.gain.connect(master);
}
function run(l) { if (!C.isMedia(l.cue)) return; l.m.el.playbackRate = l.cue.speed; l.m.el.play().catch(() => { if (l === live && l.on) { l.on = false; toast('再生を始められませんでした'); } }); }

async function go(c) {
  if (!c) return;
  audio(); wake();
  const my = ++token, m = prepare(c);
  pending = c.id;
  if (!m.ok) try { await m.wait; } catch (e) { // 失敗しても、いま出ているものは止めない
    if (my === token) { pending = null; toast(`「${c.name}」${e.message}`); }
    errs.set(c.id, e.message); renderList(); return false;
  }
  if (my !== token) return false;
  pending = null; ready.delete(c.id); wire(m);
  const l = {cue: c, m, on: c.start === 'play', t: 0, past: 0, more: c.loop ? c.loop - 1 : Infinity, lv: 0, skipIn: false};
  const x = live && c.xfade;
  if (x) { l.x = {at: now(), d: x}; l.skipIn = true; leave(live, x); }
  else { live && dispose(live.m); clearLeaving(); }
  live = l; if (l.on) run(l);
  const tl = telById(c.telop); tl ? showTelop(tl, true) : hideTelop(true);
  const f = followOf(c) || C.after(cues(), c, proj.repeat === 'all', usable);
  nextId = f?.id || null; // 最後まで来たら空にし、押し間違いで出し直さない
  stock(); step(); renderList(); return true;
}
function leave(l, d) { l.out = {at: now(), d, from: l.lv}; leaving.push(l); }
function clearLeaving() { leaving.forEach(l => dispose(l.m)); leaving = []; }
function stop(d) {
  token++; pending = null;
  if (live) { if (d) leave(live, d); else dispose(live.m); live = null; }
  if (!d) clearLeaving();
  hideTelop(true);
  stock(); renderList();
}
function panic() { const d = live ? 1 : 0; hideTelop(); if (!d) shows = []; stop(d); }
function toggle() {
  if (!live || live.held) return go(byId(nextId));
  audio(); live.on = !live.on;
  live.on ? run(live) : live.m.el?.pause?.();
}
function seek(t) {
  if (!live) return;
  const l = live, {a, b} = C.span(l.cue); t = Math.max(a, Math.min(b, t));
  if (l.held) { l.held = false; l.on = false; }
  l.asked = false;
  if (C.isMedia(l.cue)) {
    const v = l.m.el;
    if (v.videoWidth && v.readyState >= 2 && !v.seeking) { // 移動中に黒くならないよう、いまの絵を残す
      const k = l.m.keep ||= document.createElement('canvas'); k.width = v.videoWidth; k.height = v.videoHeight; k.getContext('2d').drawImage(v, 0, 0);
    }
    v.currentTime = t; if (l.on && v.paused) run(l);
  } else l.t = t;
  l.past = Math.max(l.past, l.cue.fadeIn);
}
function again(l) { // 繰り返し:待たせておいた2つ目に差し替え、つなぎ目を空けない
  if (isFinite(l.more) && l.more > 0 && proj.repeat !== 'one') l.more--;
  if (!C.isMedia(l.cue)) { l.t = 0; return; }
  const m = ready.get(l.cue.id);
  if (m?.ok) { ready.delete(l.cue.id); wire(m); m.gain.gain.value = l.m.gain.gain.value; const old = l.m; l.m = m; run(l); dispose(old); stock(); }
  else { l.m.el.currentTime = C.span(l.cue).a; run(l); }
}

let last = now();
function step() {
  const t = now(), dt = t - last; last = t;
  for (const s of [...shows]) { s.lv = Math.max(0, Math.min(1, s.lv + (s.on ? (s.a !== 'fade' && s.a !== 'cut' && shows[0] !== s ? 0 : dt / s.d) : -dt / Math.min(s.d, .6)))); if (!s.on && (!s.lv || s.a === 'cut')) shows.splice(shows.indexOf(s), 1); }
  for (const l of [...leaving]) {
    const p = (t - l.out.at) / l.out.d;
    if (p >= 1) { leaving.splice(leaving.indexOf(l), 1); dispose(l.m); continue; }
    if (C.isMedia(l.cue) && l.on && pos(l) >= C.span(l.cue).b) l.m.el.pause();
    l.lv = l.out.from * (1 - p); gain(l);
  }
  const l = live; if (!l) return;
  if (l.on && !l.held) { l.past += dt; if (!C.isMedia(l.cue)) l.t += dt; }
  const {b} = C.span(l.cue), left = (b - pos(l)) / rate(l), f = loops(l) ? null : followOf(l.cue);
  if (C.isMedia(l.cue) && l.m.el.playbackRate !== l.cue.speed) l.m.el.playbackRate = l.cue.speed;
  if (l.on && !l.held && !(l.m.el?.seeking)) {
    const over = left <= .003 || l.m.el?.ended;
    if (over && loops(l)) { again(l); return; }
    if (f && !l.asked && (over || left <= Math.min(f.xfade, C.pass(l.cue) / 2))) {
      l.asked = true; go(f).then(ok => { if (!ok && live === l && pending === null) l.held = true; });
      if (live !== l) return;
    } else if (over && !f) { if (l.cue.end === 'stop' || l.cue.end === 'next') return stop(0); l.held = true; }
    if (over) l.m.el?.pause?.();
  }
  const xp = l.x ? Math.min(1, (t - l.x.at) / l.x.d) : 1;
  l.lv = xp * C.level(l.cue, l.past, loops(l) ? Infinity : Math.max(0, (b - pos(l)) / rate(l)), l.skipIn);
  gain(l);
}
function gain(l) { if (l.m.gain) l.m.gain.gain.setTargetAtTime((l.x || l.out ? Math.sqrt(l.lv) : l.lv) * l.cue.vol, ac.currentTime, .008); }
// 画面が隠れても間引かれないよう、進行は Worker の時計で回す
const ticker = new Worker(URL.createObjectURL(new Blob(['setInterval(()=>postMessage(0),8)'])));
ticker.onmessage = step;

// ---- 描画。1枚の stage に描き、プレビューと各出力へ写す ----
const stage = document.createElement('canvas'), g = stage.getContext('2d', {alpha: false});
let drawn = 0;
function drawLayer(l) {
  const c = l.cue, W = stage.width, H = stage.height;
  if (c.type === 'audio' || l.lv <= 0) return;
  g.globalAlpha = l.lv; g.globalCompositeOperation = 'lighter'; // 足し算で重ねると、2枚の途中が暗くならない
  if (c.type === 'color') { g.fillStyle = c.color; g.fillRect(0, 0, W, H); return; }
  let s = l.m.el, w = s.videoWidth || s.naturalWidth, h = s.videoHeight || s.naturalHeight;
  if (c.type === 'video' && (s.seeking || s.readyState < 2)) { if (!l.m.keep) return; s = l.m.keep; }
  if (!w) return;
  const [dw, dh] = C.fit(W, H, w, h, c.fit);
  g.translate(W / 2 + W * c.x / 100, H / 2 + H * c.y / 100); g.rotate(c.rot * Math.PI / 180); g.scale(c.scale * (c.flipX ? -1 : 1), c.scale * (c.flipY ? -1 : 1));
  g.drawImage(s, -dw / 2, -dh / 2, dw, dh); g.setTransform(1, 0, 0, 1, 0, 0);
}
function pattern() {
  const W = stage.width, H = stage.height, k = ['#bfbfbf', '#bfbf00', '#00bfbf', '#00bf00', '#bf00bf', '#bf0000', '#0000bf'];
  k.forEach((c, i) => { g.fillStyle = c; g.fillRect(Math.floor(W * i / 7), 0, Math.ceil(W / 7), H * .75); });
  for (let i = 0; i < 11; i++) { g.fillStyle = `rgb(${Array(3).fill(Math.round(i * 25.5))})`; g.fillRect(Math.floor(W * i / 11), H * .75, Math.ceil(W / 11), H * .25); }
  g.strokeStyle = '#fff'; g.lineWidth = 4; g.strokeRect(2, 2, W - 4, H - 4); g.beginPath(); g.arc(W / 2, H / 2, Math.min(W, H) * .45, 0, 7); g.stroke();
  g.fillStyle = '#000'; g.fillRect(W * .35, H * .44, W * .3, H * .12); g.fillStyle = '#fff'; g.font = `${H * .06}px sans-serif`; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(`${W} × ${H}`, W / 2, H / 2);
}
function draw() {
  drawn = performance.now();
  g.globalAlpha = 1; g.globalCompositeOperation = 'source-over'; g.fillStyle = '#000'; g.fillRect(0, 0, stage.width, stage.height);
  if (testing) return pattern();
  if (black) return;
  leaving.forEach(drawLayer); if (live) drawLayer(live);
  g.globalCompositeOperation = 'source-over';
  for (const s of shows) drawShow(g, s, s.lv, stage.width, stage.height);
  g.globalAlpha = 1;
}

// ---- テロップ。キューとは別の層で、映像の上に重ねる ----
let shows = [], telSel = null, tab = 'cue';
const telById = id => proj.telops.find(t => t.id === id), shownTel = () => shows.find(s => s.on);
const FONT = {gothic: '"Hiragino Sans","Yu Gothic UI","Noto Sans JP",Meiryo,sans-serif', mincho: '"Hiragino Mincho ProN","Yu Mincho","Noto Serif JP",serif'};
function showTelop(t, auto = false, swap = false) { // 出した時点の内容を写し取る。直している途中の文字を客席に見せないため
  if (!t.text.trim() && !t.sub.trim()) { if (!auto) toast('文字を入れてから出してください'); return; }
  for (const s of shows) off(s, swap);
  shows.push({t: {...t}, on: true, lv: 0, auto, ...swap ? {a: 'fade', d: .3} : {a: t.anim, d: t.time}}); // 文字を直しただけのときは、動きをやり直さず静かに入れ替える wake(); renderTel();
}
function off(s, swap) { if (!s.on) return; s.on = false; s.from = s.lv; if (swap) { s.a = 'fade'; s.d = .3; } else { s.a = s.t.anim; s.d = s.t.time; } }
function hideTelop(autoOnly) { for (const s of shows) if (!autoOnly || s.auto) off(s); renderTel(); }
function plate(s, W, H) { // 1枚の透明な絵に描いておき、毎回は写すだけにする
  if (s.art?.W === W && s.art.H === H) return s.art;
  const [band, word, all] = [0, 0, 0].map(() => { const c = document.createElement('canvas'); c.width = W; c.height = H; return c; });
  const box = drawTelop(word.getContext('2d'), s.t, W, H, band.getContext('2d')), x = all.getContext('2d'); x.drawImage(band, 0, 0); x.drawImage(word, 0, 0);
  return s.art = {W, H, band, word, all, box};
}
// 進み具合 p(0〜1)の姿を描く。消えるときは同じ動きを逆にたどる
function drawShow(x, s, p, W, H) {
  const {band, word, all, box} = plate(s, W, H); if (!box || p <= 0 && s.a !== 'cut') return;
  const ease = v => 1 - (1 - Math.max(0, Math.min(1, v))) ** 3, e = ease(p), {l, top, bw, bh, rows} = box, pad = bh * .1;
  const part = (img, rects, dy = 0) => { x.save(); x.beginPath(); for (const r of rects) x.rect(...r); x.clip(); x.drawImage(img, 0, dy); x.restore(); };
  x.save();
  if (s.a === 'cut' || p >= 1) x.drawImage(all, 0, 0);
  else if (s.a === 'rise') { x.globalAlpha = e; x.drawImage(all, 0, (1 - e) * H * .05); }
  else if (s.a === 'side') x.drawImage(all, s.t.at % 3 === 2 ? (1 - e) * (W - l + pad) : (e - 1) * (l + bw + pad), 0);
  else if (s.a === 'wipe') part(all, [[l - pad, top - pad, (bw + pad * 2) * e, bh + pad * 2]]);
  else if (s.a === 'zoom') { const k = .85 + .15 * e, cx = l + bw / 2, cy = top + bh / 2; x.globalAlpha = e; x.translate(cx, cy); x.scale(k, k); x.drawImage(all, -cx, -cy); }
  else if (s.a === 'open') { part(band, [[l, top, bw * ease(p / .55), bh]]); const q = ease((p - .4) / .6); x.globalAlpha = q; part(word, [[l - pad, top - pad, bw + pad * 2, bh + pad * 2]], (1 - q) * bh * .5); }
  else if (s.a === 'type') {
    const q = s.on ? p : s.from, n = rows.reduce((a, r) => a + r.stops.length, 0); let k = Math.floor(Math.max(0, (q - .1) / .9) * n); // 消えるときは打った所までをフェード
    if (!s.on) x.globalAlpha = Math.min(1, p / (s.from || 1)); const ga = x.globalAlpha;
    x.globalAlpha = ga * Math.min(1, q / .1); x.drawImage(band, 0, 0); x.globalAlpha = ga;
    const rects = []; for (const r of rows) { const m = Math.min(k, r.stops.length); k -= m; if (m) rects.push([r.x - pad, r.y, r.stops[m - 1] + pad + (m === r.stops.length ? pad : -W / 960), r.h]); }
    if (rects.length) part(word, rects);
  } else { x.globalAlpha = p; x.drawImage(all, 0, 0); }
  x.restore();
}
function drawTelop(x, t, W, H, bx = x) { // bx に帯、x に文字を描き、置いた場所を返す
  const rows = (s, k, w) => s.trim() ? s.trim().split('\n').map(s => ({s, k, w})) : [], all = [...rows(t.text, 1, 600), ...rows(t.sub, .55, 400)]; if (!all.length) return;
  const font = (r, px) => `${r.w} ${px * r.k}px ${FONT[t.font]}`, mx = W * .05, my = H * .06; // 端が切れる画面でも読める余白
  let px = H * t.size / 100; const band = t.look === 'band';
  const wide = () => Math.max(...all.map(r => { x.font = font(r, px); return x.measureText(r.s).width; })), high = () => all.reduce((h, r) => h + px * r.k * 1.3, 0);
  px *= Math.min(1, (W - mx * 2) / (wide() + (band ? px * 1.2 : 0)), (H - my * 2) / (high() + (band ? px * .7 : 0))); // はみ出すなら縮める
  const w = wide(), h = high(), px1 = band ? px * .6 : 0, py = band ? px * .35 : 0, bw = w + px1 * 2, bh = h + py * 2, cx = t.at % 3, cy = Math.floor(t.at / 3);
  const l = mx + (W - mx * 2 - bw) * cx / 2, top = my + (H - my * 2 - bh) * cy / 2;
  if (band) { bx.globalAlpha = .75; bx.fillStyle = t.band; bx.fillRect(l, top, bw, bh); bx.globalAlpha = 1; }
  x.textAlign = ['left', 'center', 'right'][cx]; x.textBaseline = 'middle'; x.lineJoin = 'round';
  let y = top + py; const out = [];
  for (const r of all) {
    const lh = px * r.k * 1.3, tx = l + px1 + w * cx / 2; x.font = font(r, px);
    if (t.look === 'edge') { x.strokeStyle = t.band; x.lineWidth = px * r.k * .18; x.strokeText(r.s, tx, y + lh / 2); }
    x.fillStyle = t.ink; x.fillText(r.s, tx, y + lh / 2);
    const ch = [...r.s], stops = ch.map((_, i) => x.measureText(ch.slice(0, i + 1).join('')).width); out.push({x: tx - stops.at(-1) * cx / 2, y, h: lh, stops}); y += lh;
  }
  return {l, top, bw, bh, rows: out};
}
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const title = t => (t.text.trim() || t.sub.trim()).split('\n')[0] || '(文字なし)';
const telIn = [...$('telform').querySelectorAll('[data-m]')];
function setTab(k) { tab = k; $('cuepane').hidden = k !== 'cue'; $('telpane').hidden = k !== 'tel'; $('tabcue').setAttribute('aria-selected', k === 'cue'); $('tabtel').setAttribute('aria-selected', k === 'tel'); renderTel(); if (k === 'cue') inspect(false); }
$('tabcue').onclick = () => setTab('cue'); $('tabtel').onclick = () => { setTab('tel'); fillTel(); };
function renderTel() {
  if (!telById(telSel)) telSel = proj.telops[0]?.id || null;
  const t = telById(telSel), on = shownTel();
  $('telbox').hidden = $('telform').hidden = !t;
  const top = $('tels').scrollTop;
  $('tels').replaceChildren(...proj.telops.map(o => {
    const li = document.createElement('li'), b = document.createElement('button'), a = document.createElement('span'); a.textContent = title(o); b.append(a);
    if (on?.t.id === o.id) { const s = document.createElement('span'); s.className = 'out'; s.textContent = '表示中'; b.append(s); }
    b.setAttribute('aria-current', o.id === telSel); b.onclick = () => { telSel = o.id; renderTel(); fillTel(); }; b.ondblclick = () => showTelop(o); li.append(b); return li;
  }));
  $('tels').scrollTop = top;
  if (!t) return;
  const mine = on?.t.id === t.id; text($('telgo'), mine ? '消す' : '出す'); $('telgo').className = mine ? 'on' : 'box'; $('telup').hidden = !mine || same(on.t, t);
  $('telall').hidden = proj.telops.length < 2; $('telall').disabled = proj.telops.every(o => same(look(o), look(t)));
}
function fillTel() {
  const t = telById(telSel); if (!t) return;
  const box = $('tels'), cur = box.querySelector('[aria-current=true]')?.getBoundingClientRect(), br = box.getBoundingClientRect(); // 一覧の中だけを動かし、設定欄の位置は変えない
  if (cur) box.scrollTop += Math.min(0, cur.top - br.top) + Math.max(0, cur.bottom - br.bottom);
  for (const el of telIn) { el.value = t[el.dataset.m]; if (el.type === 'range') knob(el); }
  $('bandbox').hidden = t.look === 'plain'; $('timebox').hidden = $('telplay').hidden = t.anim === 'cut'; text($('timeo'), t.time.toFixed(1) + '秒');
  $('anims').replaceChildren(...Object.entries(C.ANIMS).map(([k, [n, d]]) => { const b = document.createElement('button'); b.type = 'button'; b.textContent = n; b.setAttribute('aria-pressed', t.anim === k); b.onclick = () => { if (t.anim !== k) { t.anim = k; t.time = d; } telChanged(); fillTel(); demo(); }; return b; }));
  $('at').replaceChildren(...['左上', '上', '右上', '左', '中央', '右', '左下', '下', '右下'].map((n, i) => { const b = document.createElement('button'); b.type = 'button'; b.setAttribute('aria-label', n); b.setAttribute('aria-pressed', t.at === i); b.onclick = () => { t.at = i; telChanged(); fillTel(); }; return b; }));
}
function telChanged() { renderTel(); save(); }
$('telform').onsubmit = e => e.preventDefault();
$('telform').oninput = e => { const el = e.target, t = telById(telSel), k = el.dataset.m; if (!k || !t) return; t[k] = el.type === 'range' ? +el.value : el.value; if (el.type === 'range') knob(el); if (k === 'time') { text($('timeo'), t.time.toFixed(1) + '秒'); demo(); } if (k === 'look') $('bandbox').hidden = t.look === 'plain'; telChanged(); };
function toggleTel() { const t = telById(telSel); if (!t) return; shownTel()?.t.id === t.id ? hideTelop() : showTelop(t); }
$('telgo').onclick = toggleTel; $('telup').onclick = () => { const s = shownTel(), t = telById(telSel); if (s && t) showTelop(t, s.auto, true); };
function addTel(o) { const t = C.telop(uid(), o); proj.telops.push(t); telSel = t.id; telChanged(); fillTel(); $('telform').querySelector('textarea').focus(); }
$('teladd').onclick = () => addTel({...proj.telops.at(-1), text: '', sub: ''}); // 見た目は直前のものを引き継ぐ
// 表計算からまとめて追加
let prows = [];
const plines = () => C.lines(prows, $('phead').checked, +$('pcol').value);
function showPaste() {
  const l = plines(); $('rows').hidden = !l.length; $('padd').disabled = !l.length; text($('padd'), l.length ? l.length + '枚を追加' : '追加');
  $('rows').replaceChildren(...l.map(t => { const li = document.createElement('li'); for (const [s, c] of [[t.text, ''], [t.sub, 'dim']]) { const e = document.createElement('span'); e.textContent = s; e.className = c; li.append(e); } return li; }));
}
const colNames = () => { const c = $('pcol'), v = c.value, n = Math.max(0, ...prows.map(r => r.length)), h = $('phead').checked; c.replaceChildren(...Array.from({length: n}, (_, i) => new Option(h && prows[0][i] || `${i + 1}列目`, i))); c.value = v; };
$('telpaste').onclick = () => { $('ptext').value = ''; $('ptext').oninput(); $('paste').showModal(); $('ptext').focus(); };
$('ptext').oninput = () => { prows = C.table($('ptext').value); const g = C.guess(prows); $('phead').checked = g.head; colNames(); $('pcol').value = g.col; $('popt').hidden = !prows.length; showPaste(); };
$('phead').onchange = () => { colNames(); showPaste(); }; $('pcol').onchange = showPaste;
$('pcancel').onclick = () => $('paste').close();
$('padd').onclick = () => {
  const p = proj, look = p.telops.at(-1), made = plines().map(t => C.telop(uid(), {...look, ...t})); if (!made.length) return;
  p.telops.push(...made); telSel = made[0].id; $('paste').close(); telChanged(); fillTel();
  toast(`テロップを${made.length}枚追加しました`, () => { if (proj !== p) return; if (made.some(t => shownTel()?.t.id === t.id)) return toast('表示中のテロップがあるため、取り消せません'); p.telops = p.telops.filter(t => !made.includes(t)); telChanged(); fillTel(); });
};
// 見た目と動きを全部にそろえる。文字は変えず、表示中のものは「反映」を押すまでそのまま
const LOOK = ['at', 'size', 'look', 'font', 'ink', 'band', 'anim', 'time'], look = t => Object.fromEntries(LOOK.map(k => [k, t[k]]));
$('telall').onclick = () => {
  const p = proj, l = look(telById(telSel)), old = p.telops.filter(t => !same(look(t), l)).map(t => [t, look(t)]);
  for (const [t] of old) Object.assign(t, l);
  telChanged(); const on = shownTel(), wait = on && old.some(([t]) => t.id === on.t.id);
  toast(`ほかの${old.length}枚を同じ見た目と動きにしました${wait ? '。表示中の1枚は、選んで「直した内容を反映」を押すと変わります' : ''}`, () => { if (proj !== p) return; for (const [t, o] of old) Object.assign(t, o); telChanged(); fillTel(); });
};
$('teldup').onclick = () => addTel(telById(telSel));
function removeTel() {
  const t = telById(telSel); if (!t) return; if (shownTel()?.t.id === t.id) return toast('表示中のテロップは削除できません');
  const i = proj.telops.indexOf(t), p = proj; p.telops.splice(i, 1); telSel = (p.telops[i] || p.telops[i - 1])?.id || null; telChanged(); fillTel();
  toast(`「${title(t)}」を削除しました`, () => { if (proj !== p) return; p.telops.splice(i, 0, t); telSel = t.id; telChanged(); fillTel(); });
}
$('teldel').onclick = removeTel;
const tx = $('telview').getContext('2d', {alpha: false}); let telKey, telArt, demoAt = -99;
const demo = () => demoAt = now(); $('telplay').onclick = demo; // 見本:出る→1秒見せる→消える→元に戻る
function paintTel() { // 仕上がりの確認。出力とは別に、直した内容をすぐ映す
  const t = telById(telSel); if (tab !== 'tel' || !t) return;
  const v = $('telview'), h = Math.round(640 * stage.height / stage.width); if (v.height !== h) v.height = h;
  const k = JSON.stringify(t) + h; if (k !== telKey) { telKey = k; telArt = {t}; }
  tx.fillStyle = '#5a5a5a'; tx.fillRect(0, 0, 640, h); 
  const u = now() - demoAt, d = t.time, o = Math.min(d, .6), v2 = u < d ? u / d : u < d + 1 ? 1 : u < d + 1 + o ? 1 - (u - d - 1) / o : u < d + 1.4 + o ? 0 : 1;
  Object.assign(telArt, {a: t.anim, on: u < d + 1, from: 1}); if (v2 || t.anim === 'cut') drawShow(tx, telArt, v2, 640, h);
}

const outs = new Set(), timers = new Set();
function popup(set, title, body) {
  const name = 'out' + uid(), w = window.open('', name, 'popup,width=960,height=540');
  if (!w) return toast('画面を開けませんでした。ポップアップを許可して、もう一度押してください'), null;
  w.document.write(`<!DOCTYPE html><html lang="ja"><title>${title}</title><style>html,body{margin:0;height:100%;background:#000;color:#fff;overflow:hidden;font-family:"Hiragino Sans","Yu Gothic UI",sans-serif;font-variant-numeric:tabular-nums}#hint{position:fixed;inset:auto 0 24px;text-align:center;font-size:16px;text-shadow:0 0 4px #000}:fullscreen,.full{cursor:none}:fullscreen #hint,.full #hint{display:none}</style>${body}<div id="hint">投影する画面へ動かしてから、クリックすると全画面になります</div>`);
  w.document.close(); w.cueName = name;
  w.onclick = () => w.document.fullscreenElement || w.document.documentElement.requestFullscreen();
  w.onkeydown = e => { if (!(e.key === 'Escape' && w.document.fullscreenElement)) onkey(e); };
  w.onpagehide = () => { set.delete(w); showOuts(); };
  set.add(w); showOuts(); wake();
  // 2枚目の画面があれば移す。許可の確認に答えるまで待たせないよう、開いたあとで行う
  if (!window.desktop) window.getScreenDetails?.().then(d => {
    const s = d.screens.find(s => s !== d.currentScreen);
    if (s && !w.closed && !w.document.fullscreenElement) { w.moveTo(s.availLeft, s.availTop); w.resizeTo(s.availWidth, s.availHeight); }
  }).catch(() => {}); // 許可されなければ手で動かす
  return w;
}
window.desktop?.onFull((name, v) => { for (const w of [...outs, ...timers]) if (w.cueName === name) w.document.documentElement.classList.toggle('full', v); }); // デスクトップ版が自動で全画面にしたとき
function showOuts() { $('addout').textContent = outs.size ? `出力画面を追加(${outs.size}枚表示中)` : '出力画面を開く'; }
$('addout').onclick = () => {
  const w = popup(outs, '出力', '<style>canvas{width:100%;height:100%;object-fit:contain;display:block}</style><canvas></canvas>'); if (!w) return;
  const cv = w.document.querySelector('canvas'), x = cv.getContext('2d', {alpha: false});
  (function loop() { // 出力先の画面の更新に合わせて描く
    if (w.closed || !outs.has(w)) return;
    if (performance.now() - drawn > 4) draw();
    if (cv.width !== stage.width || cv.height !== stage.height) { cv.width = stage.width; cv.height = stage.height; }
    x.drawImage(stage, 0, 0); w.requestAnimationFrame(loop);
  })();
};
$('addtimer').onclick = () => popup(timers, '残り時間', '<style>body{display:flex;flex-direction:column;justify-content:center;text-align:center;gap:3vh}#n,#x{font-size:5vw;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;padding:0 3vw}#x{color:#aaa;font-size:3.5vw}#l{font-size:19vw;line-height:1}</style><div id="n"></div><div id="l"></div><div id="x"></div>');

let lock; async function wake() { try { if (!lock || lock.released) lock = await navigator.wakeLock?.request('screen'); } catch { /* 使えない環境 */ } }
document.addEventListener('visibilitychange', () => { if (!document.hidden && (live || outs.size)) wake(); });

// ---- 画面の更新 ----
const vx = $('view').getContext('2d', {alpha: false});
const text = (el, s) => { if (el.textContent !== s) el.textContent = s; };
let seeking = false, shown;
const knob = el => el.style.setProperty('--p', (el.value - el.min) / (el.max - el.min) * 100 + '%'); // つまみの左側を明るくする
function picture(el, c) { // 縮小画像がなければ、色か種類の名前
  el.style.background = c?.type === 'color' ? c.color : ''; el.style.backgroundImage = c?.thumb ? `url(${c.thumb})` : '';
  el.textContent = c && !c.thumb && c.type !== 'color' ? C.TYPES[c.type] : '';
}
function showNext(n) {
  const k = n ? [n.id, n.name, n.color, n.thumb.length].join() : ''; if (k === shown) return; shown = k;
  document.body.classList.toggle('armed', !!n); picture($('nextpic'), n);
  const b = document.createElement('b'); b.textContent = '次'; $('nextname').replaceChildren(...n ? [b, n.name] : []);
}
function paint() {
  requestAnimationFrame(paint);
  if (performance.now() - drawn > (outs.size ? 40 : 4)) draw();
  const v = $('view'), vh = Math.round(960 * stage.height / stage.width); if (v.height !== vh) v.height = vh;
  vx.drawImage(stage, 0, 0, v.width, v.height); paintTel();
  const l = live, {a, b} = l ? C.span(l.cue) : {a: 0, b: 0}, p = l ? pos(l) : 0, left = l ? Math.max(0, (b - p) / rate(l)) : 0;
  const st = testing ? 'テスト表示中' : black ? '暗転中' : pending ? '準備中' : !l ? '停止中' : l.held ? '終わりで停止' : !l.on ? '一時停止' : proj.repeat === 'one' ? 'リピート中' : l.more ? (isFinite(l.more) ? `再生中(あと${l.more}回)` : 'ループ中') : '再生中';
  text($('state'), st); $('state').className = l?.on && !l.held ? 'on' : '';
  text($('nowname'), l ? l.cue.name : ''); const rem = C.time(left); text($('left'), rem);
  const soon = !!l && l.on && !loops(l) && left <= 10; $('left').className = soon ? 'soon' : l ? '' : 'idle'; document.body.classList.toggle('onair', !!l && !black && !testing);
  text($('past'), C.time((p - a) / (l ? rate(l) : 1))); text($('all'), l ? C.time((b - a) / rate(l)) : C.time(0));
  const n = byId(nextId); showNext(n);
  $('seek').disabled = !l || !isFinite(b); if (!seeking) $('seek').value = l && isFinite(b) ? (p - a) / (b - a || 1) : 0; knob($('seek'));
  text($('play'), l?.on && !l.held ? '一時停止' : '再生'); $('unloop').hidden = !l || !loops(l); $('go').disabled = !n;
  const row = l && $('list').querySelector('.live .fill'); if (row) row.style.width = isFinite(b) ? (p - a) / (b - a || 1) * 100 + '%' : 0;
  const same = l && sel === l.cue.id && C.isMedia(l.cue); $('run').hidden = !same; if (same) $('run').style.left = p / l.cue.dur * 100 + '%';
  if (meter) { meter.getFloatTimeDomainData(meterBuf); let k = 0; for (const s of meterBuf) k = Math.max(k, Math.abs(s)); const db = k ? 20 * Math.log10(k) : -60; $('meter').firstElementChild.style.width = Math.max(0, Math.min(100, -db / 60 * 100)) + '%'; }
  for (const w of timers) { const q = id => w.document.getElementById(id); if (!q('l')) continue; text(q('n'), l ? l.cue.name : ''); text(q('l'), rem); q('l').style.color = soon ? '#ff6b60' : ''; text(q('x'), n ? '次: ' + n.name : ''); }
}

const AFTER = {stop: '', hold: '最後の絵で止める', next: '次へ進む', goto: '指定へ飛ぶ'};
function renderList() {
  const box = $('list'); const none = !cues().length; $('empty').hidden = !none; box.hidden = $('listbar').hidden = none; document.body.classList.toggle('blank', none && !proj.telops.length);
  box.replaceChildren(...cues().map((c, i) => {
    const li = document.createElement('li'); li.dataset.id = c.id; li.draggable = true;
    const on = live?.cue === c; li.className = [sel === c.id && 'sel', on && 'live', nextId === c.id && 'nx'].filter(Boolean).join(' ');
    const add = (cls, s) => { const d = document.createElement('div'); d.className = cls; if (s != null) d.textContent = s; li.append(d); return d; };
    add('fill'); add('no', i + 1);
    picture(add('th'), c);
    const cv = conv?.now === c.id ? convText() : '';
    const m = add(''), nm = document.createElement('div'), sb = document.createElement('div'), bad = errs.get(c.id) || (c.type !== 'color' && !urls.has(c.id) && 'ファイルが見つかりません');
    nm.className = 'nm'; nm.textContent = c.name; if (c.tag) { const d = document.createElement('i'); d.style.setProperty('--c', c.tag); nm.prepend(d); } sb.className = 'sub dim' + (bad && !cv ? ' bad' : ''); sb.textContent = cv || bad || c.note; m.append(nm); if (sb.textContent) m.append(sb);
    const g = cues().findIndex(x => x.id === c.goto);
    add('dim after', [c.loop === 0 ? 'ループ' : c.loop > 1 ? c.loop + '回' : '', c.end === 'goto' && g >= 0 ? `${g + 1}へ飛ぶ` : AFTER[c.end]].filter(Boolean).join('、'));
    add('ln', isFinite(C.pass(c)) ? C.time(C.pass(c)) : C.isMedia(c) ? '--' : '無期限'); add('bd', on ? '再生中' : nextId === c.id ? '次' : '');
    return li;
  }));
  const sum = cues().reduce((s, c) => s + (isFinite(C.total(c)) ? C.total(c) : 0), 0);
  text($('sum'), cues().length ? `${cues().length}件、合計 ${C.time(sum)}` : '');
  const lost = cues().filter(c => c.type !== 'color' && !urls.has(c.id));
  $('relink').hidden = !lost.length; text($('lost'), `${lost.length}件の素材を読み込めていません。`); $('grant').hidden = !lost.some(c => handles.has(c.id));
  if (!byId(nextId)) nextId = null;
  showConv();
}
function pickCue(id, scroll) { sel = nextId = id; renderList(); inspect(); stock(); if (scroll) $('list').querySelector('.sel')?.scrollIntoView({block: 'nearest'}); }

// ---- 設定 ----
const inputs = [...$('form').querySelectorAll('[data-k]')], peek = $('peek');
let peekAt = 0;
$('form').onsubmit = e => e.preventDefault();
function inspect(fresh = true) {
  const c = byId(sel); $('none').hidden = !!c; $('form').hidden = !c; if (!c) { peek.removeAttribute('src'); return; }
  for (const el of $('form').querySelectorAll('[data-for]')) el.hidden = !el.dataset.for.split(' ').includes(c.type);
  const gt = $('gotobox').querySelector('select'); gt.replaceChildren(new Option('選んでください', ''), ...cues().map((x, i) => new Option(`${i + 1} ${x.name}`, x.id))); $('gotobox').hidden = c.end !== 'goto';
  const ts = $('form').querySelector('[data-k=telop]'); ts.replaceChildren(new Option('出さない', ''), ...proj.telops.map(t => new Option(title(t), t.id)));
  for (const el of inputs) {
    const v = c[el.dataset.k]; if (el === document.activeElement && !fresh) continue;
    if (el.type === 'checkbox') el.checked = v; else if (el.dataset.t === 'time') el.value = v == null ? '' : C.time(v);
    else { if (el.dataset.k === 'loop' && ![...el.options].some(o => +o.value === v)) el.add(new Option(v + '回', v)); el.value = v; if (el.type === 'range') knob(el); }
  }
  $('volo').textContent = Math.round(c.vol * 100) + '%';
  $('tags').replaceChildren(...TAGS.map((t, i) => { const b = document.createElement('button'); b.type = 'button'; b.style.setProperty('--c', t || 'transparent'); b.setAttribute('aria-pressed', c.tag === t); b.setAttribute('aria-label', i ? '色' + i : '色なし'); b.textContent = t ? '' : '×'; b.onclick = () => { c.tag = t; changed(); }; return b; }));
  if (C.isMedia(c) && fresh) {
    const u = c.type === 'video' && urls.get(c.id); if (u ? peek.src !== u : peek.src) u ? peek.src = u : peek.removeAttribute('src');
    movePeek(c, C.span(c).a); wave(c);
  }
  trimView(c);
}
function movePeek(c, t) { peekAt = Math.max(0, Math.min(c.dur, t)); if (c.type === 'video' && peek.src) peek.currentTime = peekAt; trimView(c); }
function trimView(c) {
  if (!C.isMedia(c) || !c.dur) return;
  const {a, b} = C.span(c), pc = t => t / c.dur * 100 + '%';
  $('hA').style.left = $('cutA').style.width = pc(a); $('hB').style.left = $('cutB').style.left = pc(b); $('cutB').style.right = 0; $('at').style.left = pc(peekAt);
  text($('attime'), C.time(peekAt));
}
function setTrim(c, k, t) {
  const {a, b} = C.span(c);
  if (k === 'in') c.in = Math.max(0, Math.min(t, b - .1)); else c.out = t >= c.dur - .01 ? null : Math.max(a + .1, t);
}
$('trim').onpointerdown = e => {
  const c = byId(sel), box = $('trim'); if (!c?.dur) return;
  const r = box.getBoundingClientRect(), {a, b} = C.span(c), off = t => Math.abs(e.clientX - r.left - t / c.dur * r.width), near = Math.min(off(a), off(b));
  const k = near > 10 ? null : off(a) <= off(b) ? 'in' : 'out'; // 端でもつかめるよう、近いほうのつまみを選ぶ
  const mv = e => { const t = (e.clientX - r.left) / r.width * c.dur; if (k) { setTrim(c, k, t); movePeek(c, c[k] ?? c.dur); } else movePeek(c, t); };
  box.setPointerCapture(e.pointerId); if (!k) mv(e);
  box.onpointermove = mv; box.onpointerup = box.onpointercancel = () => { box.onpointermove = box.onpointerup = box.onpointercancel = null; if (k) { forget(c.id); changed(); } };
};
$('setA').onclick = () => { const c = byId(sel); setTrim(c, 'in', peekAt); forget(c.id); changed(); };
$('setB').onclick = () => { const c = byId(sel); setTrim(c, 'out', peekAt); changed(); };
$('form').oninput = $('form').onchange = e => {
  const el = e.target, k = el.dataset.k, c = byId(sel); if (!k || !c) return;
  if (el.dataset.t === 'time') {
    if (e.type !== 'change') return;
    const v = el.value.trim() === '' && k === 'out' ? c.dur : C.parse(el.value);
    if (v == null) toast('時間は 1:30 や 90 のように入れてください'); else if (k === 'len') c.len = Math.min(v, C.LIM.len[1]); else setTrim(c, k, v);
    el.value = c[k] == null ? '' : C.time(c[k]);
  } else if (el.type === 'checkbox') c[k] = el.checked;
  else if (C.LIM[k]) { const v = Number(el.value); if (el.value === '' || !isFinite(v)) { if (e.type === 'change') el.value = c[k]; return; } c[k] = Math.max(C.LIM[k][0], Math.min(C.LIM[k][1], v)); if (e.type === 'change') el.value = c[k]; }
  else c[k] = el.value;
  if (k === 'in') forget(c.id);
  if (k === 'loop' && live?.cue === c) live.more = c.loop ? Math.min(live.more, c.loop - 1) : Infinity;
  changed();
};
function changed() { renderList(); inspect(false); stock(); save(); }

const waves = new Map();
async function wave(c) {
  const cv = $('wave'), x = cv.getContext('2d'); x.clearRect(0, 0, cv.width, cv.height);
  let w = waves.get(c.id);
  if (!w && files.has(c.id) && files.get(c.id).size < 5e8 && c.dur < 3600) { // 大きすぎる素材はメモリを使い切るので描かない
    w = files.get(c.id).arrayBuffer().then(b => new OfflineAudioContext(1, 1, 8000).decodeAudioData(b)).then(b => {
      const d = b.getChannelData(0), n = cv.width, s = d.length / n, r = new Float32Array(n);
      for (let i = 0; i < n; i++) for (let j = Math.floor(i * s); j < (i + 1) * s; j++) r[i] = Math.max(r[i], Math.abs(d[j] || 0));
      return r;
    }).catch(() => null); // 音声なし
    waves.set(c.id, w);
  }
  const r = await w; if (!r || sel !== c.id) return;
  x.clearRect(0, 0, cv.width, cv.height); x.fillStyle = '#6d8296'; r.forEach((v, i) => x.fillRect(i, 64 - v * 60, 1, Math.max(1, v * 120)));
}

// ---- 素材を足す ----
const EXT = {video: /\.(mp4|m4v|mov|webm|mkv|ogv|avi|wmv|asf|mpe?g|m2v|vob|ts|mts|m2ts|mxf|flv|3gp|dv)$/i, audio: /\.(mp3|wav|m4a|aac|flac|ogg|opus|aif|aiff|wma|ac3|amr|caf)$/i, image: /\.(jpe?g|png|gif|webp|avif|svg|bmp|tiff?|tga)$/i};
const kind = f => Object.keys(EXT).find(k => EXT[k].test(f.name)) || Object.keys(EXT).find(k => f.type.startsWith(k + '/'));
function attach(c, file, handle) {
  forget(c.id); if (urls.has(c.id) && live?.cue !== c) URL.revokeObjectURL(urls.get(c.id));
  files.set(c.id, file); urls.set(c.id, URL.createObjectURL(file)); errs.delete(c.id); waves.delete(c.id); if (handle) handles.set(c.id, handle);
}
async function probe(c) { // 長さと縮小画像を調べる
  const small = (s, w, h) => { const cv = document.createElement('canvas'); cv.width = 368; cv.height = 207; const x = cv.getContext('2d'), [a, b] = C.fit(368, 207, w, h, 'contain'); x.drawImage(s, 184 - a / 2, 103.5 - b / 2, a, b); return cv.toDataURL('image/jpeg', .7); };
  try {
    if (c.type === 'image') { const i = new Image(); i.src = urls.get(c.id); await i.decode(); c.thumb = small(i, i.naturalWidth, i.naturalHeight); return; }
    const v = document.createElement(c.type); v.muted = true; v.preload = 'auto'; v.src = urls.get(c.id);
    const ev = n => new Promise((r, j) => { v['on' + n] = r; v.onerror = j; });
    await ev('loadedmetadata');
    if (!isFinite(v.duration)) { v.currentTime = 1e9; await ev('durationchange'); } // 長さの情報を持たない録画
    c.dur = v.duration;
    if (c.type === 'video') { if (!v.videoWidth) throw 0; v.currentTime = Math.min(c.dur * .1, 5); await ev('seeked'); c.thumb = small(v, v.videoWidth, v.videoHeight); }
    v.removeAttribute('src'); v.load();
  } catch { errs.set(c.id, 'このファイルの形式は再生できません'); }
}
async function addFiles(list, at = cues().length) { // list: [{file, handle}]
  const made = [], skip = [];
  for (const {file, handle} of list) {
    const type = kind(file); if (!type) { if (!file.name.startsWith('.')) skip.push(file.name); continue; }
    const c = C.make(uid(), type, {name: file.name.replace(/\.[^.]+$/, ''), file: {name: file.name, size: file.size}}); attach(c, file, handle); made.push(c);
  }
  cues().splice(at, 0, ...made); if (made.length && !nextId) sel = nextId = made[0].id;
  renderList();
  for (const c of made) { await probe(c); if (byId(c.id)) renderList(); }
  if (made.length) { inspect(); stock(); save(); }
  if (skip.length) toast(`対応していないファイルを除きました: ${skip.slice(0, 3).join('、')}${skip.length > 3 ? ' ほか' : ''}`);
}
async function expand(h) { // フォルダは中身を名前順に
  if (h.kind === 'file') return [{file: await h.getFile(), handle: h}];
  const a = []; for await (const x of h.values()) a.push(x); a.sort((x, y) => x.name.localeCompare(y.name, 'ja', {numeric: true}));
  return (await Promise.all(a.map(expand))).flat();
}
let pickThen;
async function choose(then) {
  if (window.showOpenFilePicker) { try { then((await Promise.all((await showOpenFilePicker({multiple: true})).map(expand))).flat()); } catch (e) { if (e.name !== 'AbortError') toast('ファイルを開けませんでした'); } return; }
  pickThen = then; $('pick').click();
}
$('pick').onchange = e => { const l = [...e.target.files].map(file => ({file})); e.target.value = ''; (pickThen || addFiles)(l); pickThen = null; };
$('addfile').onclick = $('first').onclick = () => choose(l => addFiles(l));
$('addcolor').onclick = () => { const c = C.make(uid(), 'color', {name: '黒', len: 0}); cues().push(c); pickCue(c.id, true); save(); };

function relink(list) { // 名前と大きさ、だめなら名前だけで結び直す
  let n = 0;
  for (const c of cues()) if (c.file && !urls.has(c.id)) {
    const f = list.find(x => x.file.name === c.file.name && x.file.size === c.file.size) || list.find(x => x.file.name === c.file.name);
    if (f) { attach(c, f.file, f.handle); n++; if (!c.dur || !c.thumb) probe(c).then(renderList); }
  }
  toast(n ? `${n}件を結び直しました` : '同じ名前のファイルがありませんでした'); renderList(); inspect(); stock(); save();
}
$('find').onclick = () => choose(relink);
async function reopen(ask) {
  for (const c of cues()) { const h = handles.get(c.id); if (!h || urls.has(c.id)) continue;
    try { if (await h[ask ? 'requestPermission' : 'queryPermission']({mode: 'read'}) === 'granted') attach(c, await h.getFile()); } catch { /* 移動・削除された */ } }
  renderList(); inspect(); stock();
}
$('grant').onclick = () => reopen(true);

// ---- 変換。使えない素材を MP4 などにし、選んだフォルダに保存してキューを差し替える ----
let conv = null; const convBad = new Set(); // convBad: 変換してもだめだったもの
const convList = () => cues().filter(c => errs.has(c.id) && files.has(c.id) && !convBad.has(c.id));
function convText() {
  const s = (performance.now() - conv.t0) / 1000, rest = conv.p > .03 && s > 3 ? s / conv.p * (1 - conv.p) : 0;
  return conv.p == null ? window.desktop ? '変換の準備中' : '変換エンジンを準備中(初回だけ約32MBをダウンロード)' : `変換中 ${Math.floor(conv.p * 100)}%` + (rest ? `、あと約${rest > 90 ? Math.round(rest / 60) + '分' : Math.max(1, Math.round(rest)) + '秒'}` : '');
}
function showConv() {
  const l = convList(); $('conv').hidden = !conv && !l.length; $('convgo').hidden = !!conv; $('convstop').hidden = $('convbar').hidden = !conv;
  text($('convmsg'), conv ? `${conv.i + 1} / ${conv.n}件目 ${convText()}` : `${l.length}件はそのままでは再生できません。MP4などに変換すると使えます。`); if (conv) $('convbar').value = conv.p || 0;
  const r = conv && $('list').querySelector(`[data-id="${conv.now}"] .sub`); if (r) text(r, convText());
}
const engineStore = {get: async () => { const d = await db; return new Promise((r, j) => { const q = d.transaction('kv').objectStore('kv').get('engine-0.12.10'); q.onsuccess = () => r(q.result); q.onerror = () => j(q.error); }); }, put: async v => { (await db).transaction('kv', 'readwrite').objectStore('kv').put(v, 'engine-0.12.10'); }};
async function freeName(dir, base, ext) { // すでにあるファイルには上書きしない
  for (let i = 1; ; i++) { const n = `${base}${i > 1 ? '-' + i : ''}.${ext}`; try { await dir.getFileHandle(n); } catch (e) { if (e.name === 'NotFoundError') return n; if (e.name !== 'TypeMismatchError') throw e; } }
}
async function nativeRun({file, type, encode, on, write, signal}) { // デスクトップ版は同梱の ffmpeg を使う
  const j = desktop.convert(file, type, encode, on), stop = () => desktop.end(j.id); signal.addEventListener('abort', stop);
  try { const size = await j.done; for (let at = 0; at < size;) { signal.throwIfAborted(); const d = await desktop.read(j.id, at); if (!d.length) throw Error('変換結果を読み取れませんでした'); await write(at, d); at += d.length; } }
  finally { signal.removeEventListener('abort', stop); await stop(); }
}
async function convertOne(c, dir, signal, encode) {
  const ext = Convert.OUT[c.type], base = c.file.name.replace(/\.[^.]+$/, ''), name = dir ? await freeName(dir, base, ext) : `${base}.${ext}`; let h, w, blob = new Blob([]);
  if (dir) { h = await dir.getFileHandle(name, {create: true}); w = await h.createWritable(); }
  try {
    await (window.desktop ? nativeRun : Convert.run)({file: files.get(c.id), type: c.type, store: engineStore, signal, encode, on: p => { conv.p = p; },
      write: async (at, data) => { if (w) await w.write({type: 'write', position: at, data}); else blob = new Blob([blob.slice(0, at), data, blob.slice(at + data.length)]); }});
    signal.throwIfAborted(); await w?.close();
  } catch (e) { await w?.abort().catch(() => {}); await dir?.removeEntry(name).catch(() => {}); throw e; }
  const type = {mp4: 'video/mp4', m4a: 'audio/mp4', png: 'image/png'}[ext], got = h ? await h.getFile() : new File([blob], name, {type}), t = {...c, dur: 0, thumb: ''};
  // 差し替える前に、本当に再生できるか確かめる
  const id = t.id = 'try' + uid(); urls.set(id, URL.createObjectURL(got)); await probe(t); URL.revokeObjectURL(urls.get(id)); urls.delete(id);
  if (errs.delete(id)) { await dir?.removeEntry(name).catch(() => {}); if (!encode && c.type === 'video') return convertOne(c, dir, signal, true); throw Error('変換後も再生できません'); }
  if (!byId(c.id)) return;
  attach(c, got, h); if (!h) handles.delete(c.id); c.file = {name: got.name, size: got.size}; c.dur = t.dur; c.thumb = t.thumb;
  if (!h) { const a = document.createElement('a'); a.href = URL.createObjectURL(got); a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 60000); }
}
async function convertAll() {
  const l = convList(); if (conv || !l.length) return; if (live) return toast('再生中は映像が乱れるおそれがあるため、停止してから変換してください');
  let dir = null; if (window.showDirectoryPicker) try { dir = await showDirectoryPicker({id: 'convert', mode: 'readwrite'}); } catch (e) { if (e.name !== 'AbortError') toast('保存先のフォルダを開けませんでした'); return; }
  const ab = new AbortController(), p = proj; let ok = 0, err = ''; conv = {ab, n: l.length, i: 0, p: null, t0: 0}; wake();
  const tick = setInterval(showConv, 300);
  for (const [i, c] of l.entries()) {
    if (proj !== p || ab.signal.aborted) break; if (!byId(c.id)) continue;
    Object.assign(conv, {i, now: c.id, p: i ? 0 : null, t0: performance.now()}); renderList();
    try { await convertOne(c, dir, ab.signal, false); ok++; }
    catch (e) { if (ab.signal.aborted) break; console.warn('変換できません:', c.file.name, e); err = e.message; if (/エンジンを取得/.test(err) || e.name === 'QuotaExceededError') break; convBad.add(c.id); errs.set(c.id, 'この素材は変換もできませんでした'); }
  }
  clearInterval(tick); const stopped = ab.signal.aborted; conv = null; if (proj !== p) return renderList();
  renderList(); inspect(); stock(); save();
  toast(stopped ? `変換を中止しました${ok ? `(${ok}件は完了)` : ''}` : /エンジンを取得/.test(err) ? err : ok === l.length ? `${ok}件を変換しました` : `${l.length}件のうち${ok}件を変換しました。残りは変換できませんでした`);
}
$('convgo').onclick = convertAll; $('convstop').onclick = () => conv?.ab.abort();

// ---- 保存。この端末には自動、ほかへ持ち出すときはファイル ----
const db = new Promise((res, rej) => { const r = indexedDB.open('cue-player', 1); r.onupgradeneeded = () => r.result.createObjectStore('kv'); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
db.catch(() => {});
let saveT, warned;
function save() { clearTimeout(saveT); saveT = setTimeout(flush, 300); }
async function flush() {
  clearTimeout(saveT); saveT = null;
  try { const tx = (await db).transaction('kv', 'readwrite'), keep = new Map([...handles].filter(([id]) => byId(id)));
    tx.objectStore('kv').put({proj, handles: keep}, 'last'); await new Promise((r, j) => { tx.oncomplete = r; tx.onabort = tx.onerror = () => j(tx.error); }); }
  catch { if (!warned) { warned = true; toast('この端末に自動保存できません。「保存」でファイルに残してください'); } }
}
function use(p) { conv?.ab.abort(); convBad.clear(); stop(0); for (const id of [...ready.keys()]) forget(id); for (const u of urls.values()) URL.revokeObjectURL(u); for (const m of [files, handles, urls, errs, waves]) m.clear(); proj = p; sel = nextId = p.cues[0]?.id || null; $('title').value = p.name; $('size').value = p.size; resize(); shows = []; telSel = null; showRepeat(); renderList(); inspect(); renderTel(); fillTel(); }
function resize() { const [w, h] = proj.size.split('x').map(Number); stage.width = w; stage.height = h; }
$('save').onclick = () => { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([JSON.stringify(proj, null, 1)], {type: 'application/json'})); a.download = (proj.name || 'プロジェクト').replace(/[\\/:*?"<>|]/g, '_') + '.cueplayer'; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 1000); toast('キューの並びと設定を保存しました。素材のファイルは含まれません'); };
$('open').onclick = () => { if (live) return toast('再生中は開けません。先に停止してください'); $('pickproj').click(); };
$('pickproj').onchange = async e => {
  const f = e.target.files[0]; e.target.value = ''; if (f) openProject(f.name, await f.text());
};
function openProject(name, body) {
  if (live) return toast('再生中は開けません。先に停止してください'); const p = C.load(body); if (!p) return toast('このファイルはプロジェクトとして読めません');
  const old = proj, h = new Map(handles), fl = new Map(files); use(p); save();
  toast(`「${p.name || name}」を開きました`, () => { use(old); h.forEach((v, k) => handles.set(k, v)); for (const c of cues()) if (fl.has(c.id)) attach(c, fl.get(c.id)); renderList(); inspect(); save(); });
}
$('title').oninput = e => { proj.name = e.target.value; save(); };
$('size').replaceChildren(...C.SIZES.map(s => new Option(s.replace('x', ' × '), s))); $('size').onchange = e => { proj.size = e.target.value; resize(); save(); };

// ---- 並べ替えと削除 ----
function move(id, to) { const from = cues().findIndex(c => c.id === id); if (from < 0) return; const [c] = cues().splice(from, 1); cues().splice(to > from ? to - 1 : to, 0, c); changed(); }
function remove() {
  const c = byId(sel); if (!c) return; if (live?.cue === c || pending === c.id) return toast('再生中のキューは削除できません'); if (conv?.now === c.id) return toast('変換中のキューは削除できません。先に中止してください');
  const i = cues().indexOf(c); cues().splice(i, 1); forget(c.id); const n = cues()[i] || cues()[i - 1]; if (nextId === c.id) nextId = n?.id || null; sel = n?.id || null; renderList(); inspect(); stock(); save();
  toast(`「${c.name}」を削除しました`, () => { cues().splice(i, 0, c); pickCue(c.id, true); save(); });
}
$('del').onclick = remove;
$('dup').onclick = () => { const c = byId(sel), d = {...c, id: uid(), name: c.name + ' のコピー'}; if (files.has(c.id)) attach(d, files.get(c.id), handles.get(c.id)); cues().splice(cues().indexOf(c) + 1, 0, d); pickCue(d.id, true); save(); };
$('list').onclick = e => { const li = e.target.closest('li'); if (li) pickCue(li.dataset.id); };
$('list').ondblclick = e => { const li = e.target.closest('li'); if (li) go(byId(li.dataset.id)); };
let dragId; const unover = () => document.querySelectorAll('.over').forEach(x => x.classList.remove('over'));
$('list').ondragstart = e => { dragId = e.target.closest('li')?.dataset.id; e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', ''); };
$('list').ondragend = () => { dragId = null; unover(); };
document.ondragover = e => { e.preventDefault(); unover(); if (!dragId) document.body.classList.add('drag'); e.target.closest?.('#list li')?.classList.add('over'); };
document.ondragleave = e => { if (!e.relatedTarget) { document.body.classList.remove('drag'); unover(); } };
document.ondrop = async e => {
  e.preventDefault(); document.body.classList.remove('drag'); unover();
  const li = e.target.closest?.('#list li'), at = li ? cues().findIndex(c => c.id === li.dataset.id) : cues().length;
  if (dragId) { move(dragId, at); dragId = null; return; }
  const got = [...e.dataTransfer.items].filter(i => i.kind === 'file').map(i => { const file = i.getAsFile(); return {file, h: i.getAsFileSystemHandle?.()}; }); // await の前に全部取り出す
  const list = (await Promise.all(got.map(async ({file, h}) => { try { const x = await h; if (x) return await expand(x); } catch { /* 下で File を使う */ } return file ? [{file}] : []; }))).flat();
  if (list.length) addFiles(list, at);
};

// ---- 操作 ----
$('go').onclick = () => go(byId(nextId)); $('play').onclick = toggle; $('stop').onclick = panic; $('rew').onclick = () => live && seek(C.span(live.cue).a);
for (const b of document.querySelectorAll('[data-tail]')) b.onclick = () => { if (!live) return; const e = C.span(live.cue).b; if (isFinite(e)) seek(e - b.dataset.tail * rate(live)); };
const unloop = () => { if (live) { live.more = 0; proj.repeat === 'one' ? setRepeat('none') : stock(); } };
$('rone').onclick = () => setRepeat(proj.repeat === 'one' ? 'none' : 'one'); $('rall').onclick = () => setRepeat(proj.repeat === 'all' ? 'none' : 'all'); $('unloop').onclick = unloop;
const blackout = () => { black = !black; $('black').setAttribute('aria-pressed', black); }; $('black').onclick = blackout;
$('test').onclick = $('testoff').onclick = () => { testing = !testing; $('test').setAttribute('aria-pressed', testing); $('testoff').hidden = !testing; };
$('menu').onclick = e => { if (e.target.closest('button')) $('menu').hidePopover(); };
for (const d of document.querySelectorAll('dialog')) d.onclose = () => document.activeElement?.blur(); // 開いたボタンに戻ったフォーカスを外し、Space を再生に使えるようにする
$('help').onclick = () => $('keys').showModal();
$('seek').oninput = e => { seeking = true; const {a, b} = live ? C.span(live.cue) : {}; if (live) seek(a + (b - a) * e.target.value); }; $('seek').onchange = () => seeking = false;
knob($('master'));
$('master').oninput = e => { knob(e.target); audio(); master.gain.setTargetAtTime(+e.target.value, ac.currentTime, .01); };
// マウスで押したボタンにフォーカスを残さない(次の Space がそのボタンを押してしまうため)
document.addEventListener('click', e => { const b = e.target.closest('button,input[type=range],input[type=checkbox]'); if (e.detail && b === document.activeElement) b?.blur(); }); // 押した結果として移った入力欄のフォーカスは残す
function onkey(e) {
  if (e.isComposing || document.querySelector('dialog[open]') || $('menu').matches(':popover-open')) return; // Esc で閉じるだけにし、送出は止めない
  const t = e.target, typing = t.matches?.('input:not([type=range],[type=checkbox]),textarea,select');
  if (typing) { if (e.key === 'Escape') t.blur(); return; }
  if (e.metaKey || e.ctrlKey) return;
  const i = cues().findIndex(c => c.id === sel), k = e.key;
  if ((k === ' ' || k === 'Enter') && t.matches?.('button,input')) return;
  if (e.repeat && !k.startsWith('Arrow')) return e.preventDefault(); // 押しっぱなしで二重に進めない
  if (k === ' ') toggle(); else if (k === 'Enter') go(byId(nextId)); else if (k === 'Escape') panic();
  else if ((k === 'ArrowUp' || k === 'ArrowDown') && t.type !== 'range') { const d = k === 'ArrowUp' ? -1 : 1; if (e.altKey) { if (cues()[i + d]) move(sel, d < 0 ? i - 1 : i + 2); } else { const c = cues()[Math.max(0, Math.min(cues().length - 1, i + d))]; if (c) pickCue(c.id, true); } }
  else if (k === 'l' || k === 'L') unloop(); else if (k === 'b' || k === 'B') blackout(); else if (k === 'r' || k === 'R') setRepeat({none: 'one', one: 'all', all: 'none'}[proj.repeat]); else if (k === 't' || k === 'T') toggleTel(); else if (k === 'Delete' || k === 'Backspace') tab === 'tel' ? removeTel() : remove(); else return;
  e.preventDefault();
}
document.addEventListener('keydown', onkey);
addEventListener('beforeunload', e => { if (saveT) flush(); if (live || conv || shownTel()) { e.preventDefault(); e.returnValue = ''; } });
addEventListener('pagehide', () => { for (const w of [...outs, ...timers]) w.close(); });

resize(); showOuts(); renderList(); renderTel(); paint();
db.then(d => new Promise(r => { const q = d.transaction('kv').objectStore('kv').get('last'); q.onsuccess = () => r(q.result); q.onerror = () => r(null); })).then(async s => {
  const p = s && C.clean(s.proj); if (!p || cues().length) return;
  use(p); if (s.handles instanceof Map) s.handles.forEach((h, id) => handles.set(id, h)); await reopen(false);
}).catch(() => {}).finally(() => window.desktop?.onProject(openProject));
