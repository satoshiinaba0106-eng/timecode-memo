{
const $ = id => document.getElementById(id);
const {FPS, toTC, parse, frameAt, merge, stable, events, slides, slideOf} = Core;
const esc = t => String(t).replace(/[&<>"']/g, c => `&#${c.charCodeAt()};`);
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
const COLORS = ['#c4a860', '#6da3a8', '#b586a6', '#86a878', '#c08f66', '#8a99c4', '#a3a3a3', '#bf857e'] // くすませたラベル色;
const TAGS = [{n: 'ノイズ'}, {n: '言い直し'}, {n: 'ページ送りミス'}, {n: 'デモ', r: true}];
const PRE = 'tcmemo.s.', PREF = 'tcmemo.pref';
const today = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };

/* ---------- 保存:まず端末、次にクラウド ---------- */
const all = {};
let cur = null, pending = null, localOK = true, cloud = 'off', col = null, remote = null;
const dirty = new Set();
const readLS = k => { try { return JSON.parse(localStorage.getItem(k)); } catch { return null; } };
const writeLS = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); localOK = true; } catch { localOK = false; } };
try { for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i); if (k.startsWith(PRE)) { const s = readLS(k); if (s) all[s.id] = s; } } } catch { localOK = false; }

function save(s, push = true) {
  s = all[s.id] = merge(s, readLS(PRE + s.id)); // 別タブの記録も失わない
  writeLS(PRE + s.id, s);
  if (push) { dirty.add(s.id); flush(); }
  status();
  return s;
}
const head = (s, ch) => save({...s, ...ch, u: Date.now()});
const put = (s, e) => save({...s, ev: {...s.ev, [e.id]: {...e, u: Date.now()}}});

let busy = false, retry;
async function flush() {
  if (busy || !col || !remote) return;
  busy = true; clearTimeout(retry);
  try {
    while (dirty.size) {
      const id = dirty.values().next().value, body = JSON.parse(JSON.stringify(all[id]));
      dirty.delete(id);
      cloud = 'busy'; status();
      try { await col.doc(id).set(body); remote[id] = body; cloud = 'ok'; }
      catch (e) { dirty.add(id); throw e; }
    }
  } catch { cloud = 'wait'; retry = setTimeout(flush, 15000); }
  busy = false; status();
}
addEventListener('online', flush);
addEventListener('storage', e => { if (e.key?.startsWith(PRE) && e.newValue) { const s = readLS(e.key); if (s) { all[s.id] = merge(all[s.id], s); render(); } } });

// スマホアプリでは、OSに消されうる localStorage に加えてアプリ内のファイルにも残す
const native = window.Capacitor?.isNativePlatform?.() ? {fs: Capacitor.registerPlugin('Filesystem'), share: Capacitor.registerPlugin('Share')} : null;
const FILE = /^tc-([\w-]+)\.json$/;
async function fileStore() {
  const docs = [];
  for (const f of (await native.fs.readdir({path: '', directory: 'DATA'})).files) {
    if (!FILE.test(f.name)) continue;
    try { const d = JSON.parse((await native.fs.readFile({path: f.name, directory: 'DATA', encoding: 'utf8'})).data); docs.push({data: () => d}); } catch {}
  }
  return {
    doc: id => ({set: b => native.fs.writeFile({path: `tc-${id}.json`, directory: 'DATA', encoding: 'utf8', data: JSON.stringify(b)})}),
    onSnapshot: next => next({docs, metadata: {fromCache: false}}),
  };
}
// Web版の2つ目の保存場所。localStorage が一時的に空で返ることがあるため、IndexedDB にも残す
function idb(mode, act) { // iOS は裏に回ると接続を切ることがあるので、毎回開く
  return new Promise((ok, ng) => {
    const o = indexedDB.open('tcmemo', 1);
    o.onupgradeneeded = () => o.result.createObjectStore('s', {keyPath: 'id'});
    o.onerror = o.onblocked = () => ng(o.error);
    o.onsuccess = () => {
      const db = o.result, t = db.transaction('s', mode), q = act(t.objectStore('s'));
      t.oncomplete = () => { db.close(); ok(q.result); };
      t.onerror = t.onabort = () => { db.close(); ng(t.error); };
    };
  });
}
async function idbStore() {
  const l = await idb('readonly', s => s.getAll());
  navigator.storage?.persist?.().catch(() => {}); // 端末の空き不足などで消されにくくする
  return {
    doc: () => ({set: b => idb('readwrite', s => s.put(b))}),
    onSnapshot: next => next({docs: l.map(d => ({data: () => d})), metadata: {fromCache: false}}),
  };
}
let shared = false; // ほかの端末からも見られる保存先か
async function connect() {
  if (native) { col = await fileStore(); return listen(); }
  if (!window.claude?.use) { col = await idbStore(); return listen(); }
  const [db, user] = await Promise.all([claude.use('db'), claude.use('user')]);
  const me = await user?.id();
  if (!db || !me) return;
  col = db.collection('data/users/' + me); shared = true;
  cloud = 'wait'; status();
  listen();
}
function listen() {
  col.onSnapshot(q => {
    if (!q.metadata.fromCache) remote = {};
    let changed = false;
    for (const d of q.docs) {
      const r = JSON.parse(JSON.stringify(d.data()));
      if (!r.ev && !r.del) continue;
      if (!q.metadata.fromCache) remote[r.id] = r;
      const m = merge(all[r.id], r);
      if (stable(m) !== stable(all[r.id] ?? null)) { all[r.id] = m; writeLS(PRE + r.id, m); changed = true; }
    }
    if (!q.metadata.fromCache) {
      for (const id in all) if (!remote[id] || stable(remote[id]) !== stable(all[id])) dirty.add(id);
      if (!dirty.size && !busy) cloud = 'ok';
      flush();
    }
    if (changed) { if (!cur && location.hash.startsWith('#s-')) route(); else render(); } // 開いていた収録に戻る
    status();
  }, () => { col = null; cloud = 'off'; status(); });
}
function status() {
  $('saved').textContent = native && cloud !== 'busy' && (cloud === 'ok' || localOK) ? 'このスマホの中に保存されています。機種変更の前にはバックアップを保存してください。'
    : cloud === 'ok' && shared ? '保存済み。同じアカウントで開けば、パソコンからも見られます。'
    : cloud === 'ok' ? 'この端末の中に保存されています。終わったら書き出してください。'
    : cloud === 'busy' ? '保存しています…'
    : !localOK ? 'この端末に保存できません。画面を閉じる前に書き出してください。'
    : cloud === 'wait' && shared ? 'この端末に保存済み。通信がつながると、ほかの端末からも見られます。'
    : 'このブラウザの中に保存されています。終わったら書き出してください。';
}

/* ---------- 画面 ---------- */
const S = () => all[cur];
const audioExt = type => type.includes('mp4') ? 'm4a' : type.includes('ogg') ? 'ogg' : 'webm';
const running = s => !s.stopAt && (s.mode === 'clock' || s.anchor != null);
const ended = s => !!s.stopAt && s.end;
const color = (s, n) => COLORS[Math.max(0, s.tags.findIndex(t => t.n === n)) % COLORS.length];
const chips = (s, e) => e.t.length ? e.t.map(n => `<span class="tag" style="--c:${color(s, n)}">${esc(n)}</span>`).join('') : '<span class="tag off">未分類</span>';

// 一覧の帯:収録のどのあたりで何が起きたかを、編集ソフトのタイムラインのように見せる
function strip(s) {
  const ev = events(s); if (!ev.length) return '';
  const a = s.mode === 'rec' ? Math.min(s.start, ev[0].f) : ev[0].f, z = Math.max(ev.at(-1).f, s.mode === 'rec' || s.stopAt ? frameAt(s, Date.now()) : 0, a + 1);
  return `<span class="tl" aria-hidden="true">${ev.map(e => `<i style="left:${(1 + 98 * (e.f - a) / (z - a)).toFixed(2)}%;--c:${e.t.length ? color(s, e.t[0]) : 'var(--dim)'}"></i>`).join('')}</span>`;
}

/* ---------- 明るい表示・暗い表示 ---------- */
function look(v) {
  if (v) { if (v === 'light') document.documentElement.dataset.look = v; else delete document.documentElement.dataset.look; try { localStorage.setItem('tcmemo.look', v); } catch {} }
  const light = document.documentElement.dataset.look === 'light';
  document.querySelectorAll('[data-look-btn]').forEach(b => { b.ariaLabel = b.title = light ? '暗い表示にする' : '明るい表示にする'; });
  document.querySelector('meta[name=theme-color]').content = light ? '#e9e9e9' : '#1b1b1b';
}
document.querySelectorAll('[data-look-btn]').forEach(b => b.onclick = e => { look(document.documentElement.dataset.look === 'light' ? 'dark' : 'light'); if (e.detail) b.blur(); });
look();

function route() {
  const id = location.hash.slice(3);
  cur = location.hash.startsWith('#s-') && all[id] && !all[id].del ? id : null;
  pending = null; $('toast').hidden = true;
  render(true);
  wake();
}
function render(bottom) {
  if (cur && S().del) cur = null;
  $('home').hidden = !!cur; $('desk').hidden = !cur;
  if (!cur) {
    const l = Object.values(all).filter(s => !s.del).sort((a, b) => b.at - a.at);
    $('empty').hidden = l.length > 0; $('list').hidden = !l.length;
    $('list').innerHTML = l.map(s => `<li><button data-id="${esc(s.id)}"><span class="two"><b>${esc(s.title || '無題の収録')}</b><span class="dim">${s.mode === 'rec' && running(s) ? '<span class="live">収録中</span> ' : ''}${Rec.sid === s.id ? '<span class="live">録音中</span> ' : ''}${events(s).length}件</span></span><span class="dim">${esc([s.date, s.who].filter(Boolean).join(' '))}</span>${strip(s)}</button></li>`).join('');
    status();
    return;
  }
  const s = S(), on = running(s), ev = events(s), log = $('log');
  const fresh = s.anchor == null && s.base === s.start && !ev.length;
  $('ttl').textContent = s.title || '無題の収録';
  $('run').textContent = (ended(s) ? '収録終了' : on && s.mode === 'clock' ? '現在時刻で進行中' : on ? '収録中' : fresh ? '開始待ち' : '一時停止中') + ' ' + FPS[s.fps].label.split('(')[0];
  $('run').className = on && s.mode === 'rec' ? 'live' : 'dim';
  $('end').hidden = !on; $('out').hidden = on; $('undoStop').hidden = !s.stopAt;
  $('undoStop').textContent = ended(s) ? '終了を取り消す' : '停止を取り消す';
  drawMic();
  $('slide').hidden = !s.sl; $('cn').textContent = nowSlide(s);
  $('next').disabled = ended(s); $('prev').disabled = ended(s) || nowSlide(s) <= 1;
  $('mark').className = ended(s) ? 'done' : '';
  $('mark').textContent = ended(s) ? '書き出す' : on ? 'タイムコードを記録' : fresh ? '収録開始' : '収録を再開';
  const top = log.scrollTop;
  log.innerHTML = ev.map(e => `<li><button class="row" data-id="${esc(e.id)}"><span class="tc">${toTC(e.f, s.fps)}${e.e > -1 && e.e != null ? '<br>〜 ' + toTC(e.e, s.fps) : ''}</span>${slideOf(s, e) != null ? `<span class="pg">S${Number(slideOf(s, e))}</span>` : ''}${e.id === pending ? '' : chips(s, e)}${e.m ? `<span class="memo">${esc(e.m)}</span>` : ''}</button>${e.e === -1 ? `<button data-end="${esc(e.id)}">終わりを記録</button>` : ''}</li>`).join('')
    || `<li class="none">${on ? '何か起きたら、下の大きなボタンを押してください。' : 'カメラの録画と同時に「収録開始」を押してください。'}</li>`;
  const p = pending && s.ev[pending];
  $('pick').hidden = !p;
  if (p) {
    $('toast').hidden = true;
    $('ptc').textContent = toTC(p.f, s.fps);
    $('ptags').innerHTML = s.tags.map((t, i) => `<button data-i="${i}" style="--c:${COLORS[i % 8]}">${esc(t.n)}</button>`).join('');
  }
  log.scrollTop = bottom ? log.scrollHeight : top;
  tick();
}
let last = '';
function tick() { if (!cur || S().del) return; const t = toTC(frameAt(S(), Date.now()), S().fps); if (t !== last || $('now').textContent !== t) $('now').textContent = last = t; }
(function loop() { requestAnimationFrame(loop); tick(); })();

let tt, tfn;
function toast(msg, act, fn) {
  const log = $('log'), end = log.scrollHeight - log.scrollTop - log.clientHeight < 8;
  $('tmsg').textContent = msg; $('tact').textContent = act; tfn = fn; $('toast').hidden = false; if (end) log.scrollTop = log.scrollHeight;
  clearTimeout(tt); tt = setTimeout(() => $('toast').hidden = true, 7000);
}
$('tact').onclick = () => { $('toast').hidden = true; tfn(); };

let lock;
async function wake() { // 収録中は画面を消さない(使えない環境では何もしない)
  try {
    if ((cur || Rec.sid) && document.visibilityState === 'visible') { if (!lock || lock.released) lock = await navigator.wakeLock.request('screen'); }
    else { await lock?.release(); lock = null; }
  } catch {}
}
document.addEventListener('visibilitychange', wake);

/* ---------- 録音 ---------- */
// タイムコードの記録とは独立。録音に失敗しても、記録は続けられる
function drawMic() {
  const s = S(), b = $('mic'), here = !!s && Rec.sid === s.id;
  b.hidden = !s || !(here || (s.au && !ended(s)));
  if (b.hidden) return;
  b.textContent = Rec.error ? `⚠ ${Rec.error}(押して再開)` : !here ? '録音を開始' : Rec.since ? '● 録音中(押して停止)' : 'マイクを準備中…';
  b.className = Rec.error || here ? 'live' : '';
}
const record = () => { const s = S(); if (s.au && Rec.supported && !ended(s)) Rec.start(s.id); };
Rec.onchange = () => { if (cur) drawMic(); else render(); wake(); };
$('mic').onclick = e => { e.currentTarget.blur(); if (Rec.sid === cur && !Rec.error) return Rec.stop(); Rec.stop(); record(); };

/* ---------- 記録 ---------- */
let downAt = 0, startedAt = 0, endedAt = 0;
$('mark').addEventListener('pointerdown', () => downAt = Date.now());
$('mark').onclick = () => { const n = Date.now(); hit(n - downAt < 1500 ? downAt : n); downAt = 0; };
function hit(at) { // at = 指が触れた瞬間
  const s = S(); wake();
  if (ended(s)) { if (at - endedAt > 600) $('out').click(); return; }
  if (!running(s)) { startedAt = at; head(s, s.mode === 'clock' ? {stopAt: null} : {base: frameAt(s, at), anchor: at, stopAt: null}); firstSlide(at); record(); return render(); }
  if (at - startedAt < 600) return; // 収録開始の二度押し対策
  navigator.vibrate?.(30);
  const f = Math.max(0, frameAt(s, at) - Math.round((s.lead || 0) * FPS[s.fps].rate));
  pending = uid();
  put(s, {id: pending, at: at - (s.lead || 0) * 1000, f, e: null, t: [], m: ''}); // at も補正し、起きた時点のスライドに結び付ける
  render(true);
}
function choose(i) {
  const s = S(), t = s.tags[i], e = s.ev[pending];
  if (!t || !e) return;
  put(s, {...e, t: [t.n], e: t.r ? -1 : null});
  pending = null; navigator.vibrate?.(15); render(true);
  toast(`${t.n} を記録しました`, 'メモを書く', () => editEv(e.id));
}
function removeEv(id) {
  const s = S(), e = s.ev[id];
  put(s, {...e, x: true}); if (pending === id) pending = null; render();
  toast('記録を取り消しました', '元に戻す', () => { put(S(), {...e, x: false}); render(); });
}
$('ptags').onclick = e => { const b = e.target.closest('button'); if (b) choose(+b.dataset.i); };
$('cancel').onclick = () => removeEv(pending);
$('log').onclick = e => {
  const b = e.target.closest('button'); if (!b) return;
  if (b.dataset.end) { const s = S(), v = s.ev[b.dataset.end]; put(s, {...v, e: Math.max(v.f, frameAt(s, Date.now()))}); render(); }
  else editEv(b.dataset.id);
};
// 終了は右上+確認の2段階。誤って止めても anchor は残るので、続きのタイムコードに戻せる
let askAt = 0;
$('end').onclick = () => { askAt = Date.now(); $('dEnd').showModal(); $('goOn').focus(); };
const stop = end => {
  if (Rec.sid === cur) Rec.stop();
  head(S(), {stopAt: askAt, end}); endedAt = Date.now(); pending = null; $('toast').hidden = true;
  $('dEnd').close(); render(true);
};
$('okEnd').onclick = () => stop(true);
$('okPause').onclick = () => stop(false);
$('undoStop').onclick = () => { head(S(), {stopAt: null, end: false}); record(); render(); };
addEventListener('keydown', e => { // パソコン用:スペースで記録、数字で種類
  if (!cur || e.repeat || e.isComposing || document.querySelector('dialog[open]')) return;
  if (e.code === 'Space' && document.activeElement === document.body) { e.preventDefault(); hit(Date.now()); }
  else if (S().sl && ['ArrowRight', 'PageDown'].includes(e.key)) { e.preventDefault(); toSlide(nowSlide(S()) + 1); }
  else if (S().sl && ['ArrowLeft', 'PageUp'].includes(e.key)) { e.preventDefault(); toSlide(nowSlide(S()) - 1); }
  else if (pending && /^[1-8]$/.test(e.key)) choose(e.key - 1);
});

/* ---------- スライド番号 ---------- */
const nowSlide = s => slides(s).at(-1)?.n ?? s.p0 ?? 1;
function firstSlide(at) { // 収録が動き出したら、最初のスライドの開始を残す
  const s = S(); if (s.sl && running(s) && !slides(s).length) put(s, {id: uid(), k: 's', at, f: frameAt(s, at), n: nowSlide(s), t: []});
}
const UNDO = 10000; // この時間内の「戻る」は、押し間違いの取り消しとして扱う(「次へ」で戻す側は3秒。前を少し見せて進む講演があるため)
function toSlide(n, at = Date.now()) {
  const s = S(), l = slides(s), a = l.at(-1), b = l.at(-2);
  if (n < 1 || n > 9999 || ended(s) || n === nowSlide(s)) return;
  if (!a && !running(s)) head(s, {p0: n}); // 開始前は、最初の番号を決めるだけ
  else if (b && b.n === n && at - a.at < (n < a.n ? UNDO : 3000)) { // すぐ「戻る」= 押し間違いの取り消し
    put(s, {...a, x: true}); render();
    if (!pending) toast(`スライド${a.n}を取り消しました`, n < a.n ? '本当に戻った' : '取り消さない', () => { // 講演者が実際に戻した場合
      put(S(), {...a, x: false}); put(S(), {id: uid(), k: 's', at, f: frameAt(s, at), n, t: []}); render();
    });
    return;
  }
  else if (b && n > b.n && n < a.n && at - a.at < UNDO) put(s, {...a, n}); // 進めすぎを直した
  else if (b && at - a.at < 1000) put(s, {...a, n}); // 続けて押した = 途中のスライドは飛ばした
  else put(s, {id: uid(), k: 's', at, f: frameAt(s, at), n, t: []});
  render();
}
const step = d => e => { if (e.detail) e.currentTarget.blur(); toSlide(nowSlide(S()) + d); };
$('next').onclick = step(1);
$('prev').onclick = step(-1);
const num = v => { v = String(v).normalize('NFKC').trim(); return /^\d{1,4}$/.test(v) && +v > 0 ? +v : null; };
function drawHist() {
  const s = S(), l = slides(s);
  $('jump').hidden = ended(s); $('lHist').hidden = !l.length;
  $('hist').innerHTML = l.map(x => `<div class="srow" data-id="${esc(x.id)}"><input class="tc" inputmode="numeric" aria-label="切り替えのタイムコード" value="${toTC(x.f, s.fps)}"><input inputmode="numeric" maxlength="4" aria-label="スライド番号" value="${Number(x.n)}"><button class="plain">消す</button></div>`).reverse().join('');
}
$('num').onclick = () => { $('fNow').value = nowSlide(S()); $('ePg').textContent = ''; drawHist(); $('dPg').showModal(); $('fNow').select(); };
$('okNow').onclick = () => {
  const n = num($('fNow').value);
  if (!n) return $('ePg').textContent = 'スライド番号は1〜9999の数字で入れてください。';
  toSlide(n); $('dPg').close();
};
$('fNow').onkeydown = e => { if (e.key === 'Enter' && !e.isComposing) $('okNow').click(); };
$('hist').onchange = e => {
  const s = S(), r = e.target.closest('.srow'), x = s.ev[r.dataset.id], [a, b] = r.querySelectorAll('input'), f = parse(a.value, s.fps), n = num(b.value);
  if (f == null || !n) { $('ePg').textContent = '読み取れない値だったので、元に戻しました。'; a.value = toTC(x.f, s.fps); b.value = x.n; return; }
  $('ePg').textContent = '';
  put(s, {...x, f, n, at: x.at + (f - x.f) / FPS[s.fps].rate * 1000}); render(); // 時刻を動かしたら並びも動かす
};
$('hist').onclick = e => { const b = e.target.closest('button'); if (b) { const s = S(); put(s, {...s.ev[b.parentNode.dataset.id], x: true}); render(); drawHist(); } };

/* ---------- 設定 ---------- */
let editing = null;
$('fFps').innerHTML = Object.entries(FPS).map(([k, v]) => `<option value="${k}">${v.label}</option>`).join('');
const tagRow = (t, i) => `<div class="trow" style="--c:${COLORS[i % 8]}"><input value="${esc(t.n)}" aria-label="種類の名前" maxlength="20" data-old="${esc(t.n)}"><label><input type="checkbox" ${t.r ? 'checked' : ''}>区間</label><button class="plain" aria-label="この種類を外す">外す</button></div>`;
const tagVals = () => [...$('fTags').children].map(r => { const [a, b] = r.querySelectorAll('input'); return {n: a.value.trim(), r: b.checked}; });
const drawTags = l => { $('fTags').innerHTML = l.map(tagRow).join(''); $('addTag').hidden = l.length >= 8; };
$('addTag').onclick = () => { drawTags([...tagVals(), {n: ''}]); $('fTags').lastChild.querySelector('input').focus(); };
$('fTags').onclick = e => { const b = e.target.closest('button'); if (b) { const i = [...$('fTags').children].indexOf(b.parentNode); drawTags(tagVals().filter((_, j) => j !== i)); } };
$('fMode').onchange = () => $('lStart').hidden = $('fMode').value === 'clock';
function openSet(s) {
  editing = s?.id || null;
  const v = s || {title: '', who: '', mode: 'rec', fps: '29.97df', start: 0, lead: 0, sl: true, au: false, by: '', tags: TAGS, ...readLS(PREF)};
  $('hSet').textContent = s ? '収録の設定' : '新しい収録';
  $('okSet').textContent = s ? '保存' : '収録画面へ';
  $('fSl').checked = !!v.sl;
  $('fAu').checked = !!v.au && Rec.supported; $('lAu').hidden = !Rec.supported;
  $('fTitle').value = v.title; $('fWho').value = v.who; $('fBy').value = v.by || ''; $('fMode').value = v.mode; $('fFps').value = v.fps; $('fLead').value = v.lead;
  $('fStart').value = toTC(v.start, v.fps);
  const locked = !!s && (events(s).length > 0 || slides(s).length > 1 || s.anchor != null || !!s.stopAt || s.base !== s.start);
  $('fMode').disabled = $('fFps').disabled = $('fStart').disabled = locked; $('lock').hidden = !locked;
  $('lock').textContent = '収録を始めたあとは、進み方・フレームレート・開始タイムコードは変えられません。ずれは「カメラ合わせ」で直せます。';
  $('delS').hidden = !s; $('eSet').textContent = ''; $('fMode').onchange();
  drawTags(v.tags); $('dSet').showModal();
}
$('okSet').onclick = () => {
  const fps = $('fFps').value, start = parse($('fStart').value, fps), tags = tagVals().filter(t => t.n);
  if (start == null) return $('eSet').textContent = '開始タイムコードは 01:00:00:00 か、数字8けたで入れてください。';
  if (!tags.length) return $('eSet').textContent = '種類を1つ以上入れてください。';
  if (new Set(tags.map(t => t.n)).size < tags.length) return $('eSet').textContent = '同じ名前の種類があります。';
  const v = {title: $('fTitle').value.trim(), who: $('fWho').value.trim(), by: $('fBy').value.trim(), lead: +$('fLead').value, sl: $('fSl').checked, au: $('fAu').checked, tags};
  const tech = {mode: $('fMode').value, fps, start};
  writeLS(PREF, {...tech, lead: v.lead, sl: v.sl, au: v.au, by: v.by, tags});
  if (editing) {
    const s = all[editing];
    if ($('fFps').disabled) head(s, v);
    else { slides(s).forEach(x => put(S(), {...x, x: true})); head(S(), {...v, ...tech, base: start}); } // 時刻の数え方が変わるので付け直す
    if (!v.au && Rec.sid === editing) Rec.stop();
    firstSlide(Date.now()); render();
  } else {
    const n = Date.now(), id = uid();
    save({id, at: n, u: n, date: today(), ...v, ...tech, base: start, anchor: null, off: 0, ev: {}});
    cur = id; firstSlide(n);
    location.hash = 's-' + id;
  }
  $('dSet').close();
};
$('delS').onclick = () => $('dAsk').showModal();
$('okAsk').onclick = () => {
  Rec.remove(editing).catch(() => {});
  save({id: editing, at: all[editing].at, u: Date.now(), del: true});
  $('dAsk').close(); $('dSet').close(); location.hash = 'list';
};
$('new').onclick = () => openSet();
$('set').onclick = () => openSet(S());
$('back').onclick = () => location.hash = 'list';
$('list').onclick = e => { const b = e.target.closest('button'); if (b) location.hash = 's-' + b.dataset.id; };

/* ---------- カメラ合わせ ---------- */
$('sync').onclick = () => {
  const s = S(), n = FPS[s.fps].n, f = frameAt(s, Date.now()) + n * 10;
  $('fSync').value = toTC(f, s.fps).slice(0, 8) + (FPS[s.fps].drop ? ';00' : ':00');
  $('fShift').checked = false; $('eSync').textContent = ''; $('dSync').showModal();
};
$('okSync').onclick = () => {
  const at = Date.now(), s = S(), f = parse($('fSync').value, s.fps);
  if (f == null) return $('eSync').textContent = 'タイムコードは 01:23:45:00 か、数字8けたで入れてください。';
  const d = f - frameAt(s, at);
  if ($('fShift').checked) {
    const ev = {};
    for (const id in s.ev) { const e = s.ev[id]; ev[id] = {...e, f: Math.max(0, e.f + d), e: e.e > -1 && e.e != null ? Math.max(0, e.e + d) : e.e, u: at}; }
    save({...s, ev});
  }
  const t = all[cur];
  head(t, s.mode === 'clock' ? {off: (s.off || 0) + d} : {base: f, anchor: s.anchor == null ? null : s.stopAt || at});
  $('dSync').close(); render();
  toast(`${d < 0 ? '−' : '+'}${(Math.abs(d) / FPS[s.fps].rate).toFixed(1)}秒 合わせました`, '閉じる', () => {});
};

/* ---------- 記録の修正 ---------- */
let evId = null;
function editEv(id) {
  const s = S(), e = s.ev[id]; evId = id;
  if (pending === id) { pending = null; render(); }
  $('fIn').value = toTC(e.f, s.fps); $('fEnd').value = e.e > -1 && e.e != null ? toTC(e.e, s.fps) : ''; $('fMemo').value = e.m; $('lPg').hidden = !s.sl && e.p == null; $('fPg').value = slideOf(s, e) ?? ''; $('eEv').textContent = '';
  const names = [...new Set([...s.tags.map(t => t.n), ...e.t])];
  $('fEvTags').innerHTML = names.map(n => `<button data-n="${esc(n)}" aria-pressed="${e.t.includes(n)}" style="--c:${color(s, n)}">${esc(n)}</button>`).join('');
  $('dEv').showModal();
  loadPlayer(e);
}
let playURL = '', playFor = 0;
function unloadPlayer() {
  playFor++; const a = $('audio');
  a.pause(); a.removeAttribute('src'); a.load();
  if (playURL) URL.revokeObjectURL(playURL);
  playURL = ''; $('play').hidden = true;
}
async function loadPlayer(e) { // この記録の場面に録音があれば、その少し前に頭出しする
  unloadPlayer();
  const my = playFor, segs = await Rec.segments(cur).catch(() => []), hit = Core.locate(segs, e.at);
  if (my !== playFor || !hit) return;
  const g = segs[hit.i], busy = Rec.sid === cur; // 録音中に再生すると、その音も録れてしまう
  $('play').hidden = false; $('audio').hidden = busy;
  $('playMsg').textContent = busy ? 'この場面の録音があります。録音を止めると聞けます。' : 'この場面の録音(5秒前から)';
  if (busy) return;
  const a = $('audio');
  a.onloadedmetadata = () => a.currentTime = hit.sec;
  a.src = playURL = URL.createObjectURL(new Blob(g.chunks, {type: g.type}));
}
$('dEv').addEventListener('close', unloadPlayer);
$('fEvTags').onclick = e => { const b = e.target.closest('button'); if (b) b.setAttribute('aria-pressed', b.getAttribute('aria-pressed') !== 'true'); };
$('okEv').onclick = () => {
  const s = S(), e = s.ev[evId], f = parse($('fIn').value, s.fps), raw = $('fEnd').value.trim(), end = raw ? parse(raw, s.fps) : null;
  if (f == null || (raw && end == null)) return $('eEv').textContent = 'タイムコードは 01:23:45:00 か、数字8けたで入れてください。';
  if (end != null && end < f) return $('eEv').textContent = '終わりは、始まりより後にしてください。';
  const pr = $('fPg').value.trim(), pn = pr ? num(pr) : null, at = e.at + (f - e.f) / FPS[s.fps].rate * 1000;
  if (pr && !pn) return $('eEv').textContent = 'スライド番号は1〜9999の数字で入れてください。';
  const t = [...$('fEvTags').children].filter(b => b.getAttribute('aria-pressed') === 'true').map(b => b.dataset.n);
  const isRange = t.some(n => s.tags.find(x => x.n === n)?.r), wasRange = e.t.some(n => s.tags.find(x => x.n === n)?.r);
  const open = isRange && (e.e === -1 || !wasRange);
  put(s, {...e, at, f, p: pn === Core.autoSlide(s, {at}) || (pn === slideOf(s, e) && e.p == null) ? null : pn, e: end ?? (open ? -1 : null), t, m: $('fMemo').value.trim()});
  $('dEv').close(); render();
};
$('delEv').onclick = () => { $('dEv').close(); removeEv(evId); };
$('fMemo').onkeydown = e => { if (e.key === 'Enter' && !e.isComposing) $('okEv').click(); };

/* ---------- 書き出し ---------- */
$('out').onclick = () => {
  const s = S(), i = Core.info(s), r = Core.rows(s), sr = Core.slideRows(s);
  $('paper').innerHTML = `<h3>${esc(i.title)}</h3>${i.meta.map(m => `<div>${m[0]}:${esc(m[1])}</div>`).join('')}<table>${r.map(x => `<tr><td class="tc">${x.tc}${x.end ? '<br>〜 ' + x.end : ''}</td><td>${x.slide !== '' ? 'S' + Number(x.slide) : ''}</td><td><b>${esc(x.tags)}</b>${x.memo ? '<br>' + esc(x.memo) : ''}</td></tr>`).join('') || '<tr><td>記録はまだありません。</td></tr>'}</table>${sr.length ? `<table><tr><th colspan="2">スライドの切り替え</th></tr>${sr.map(x => `<tr><td class="tc">${x.tc}</td><td>スライド${Number(x.slide)}</td></tr>`).join('')}</table>` : ''}`;
  $('xMsg').textContent = ''; $('dOut').showModal();
  drawAudio();
};
let audio = [];
async function drawAudio() {
  const id = cur;
  $('xAudio').innerHTML = ''; $('xAudioDel').hidden = true; audio = [];
  const l = await Rec.segments(id).catch(() => []);
  if (id !== cur) return;
  audio = l;
  $('xAudio').innerHTML = l.map((g, i) => `<button data-i="${i}">録音${i + 1}を保存(${new Date(g.at).toTimeString().slice(0, 5)}から約${Math.max(1, Math.round((g.end - g.at) / 60000))}分)</button>`).join('');
  $('xAudioDel').hidden = !l.length || Rec.sid === id;
  $('xAudioDel').textContent = 'この収録の録音を削除';
}
$('xAudio').onclick = e => {
  const b = e.target.closest('button'); if (!b) return;
  const g = audio[b.dataset.i];
  give(audioExt(g.type), g.chunks, `録音${+b.dataset.i + 1}`, g.type.split(';')[0]);
};
let delAsk = 0;
$('xAudioDel').onclick = async () => {
  if (Date.now() - delAsk > 5000) { delAsk = Date.now(); return $('xAudioDel').textContent = 'もう一度押すと削除します(元に戻せません)'; }
  delAsk = 0; await Rec.remove(cur); drawAudio(); $('xMsg').textContent = '録音を削除しました。記録は残っています。';
};
const dl = window.claude?.use ? claude.use('downloads').catch(() => null) : null;
const b64 = u8 => { let t = ''; for (let i = 0; i < u8.length; i += 8192) t += String.fromCharCode(...u8.subarray(i, i + 8192)); return btoa(t); };
// ファイルを渡して、結果の文を返す
async function deliver(filename, data, type = '') { // data は文字列、バイト列、または音声の断片の配列
  try {
    if (native) {
      // 録音は大きいので、断片ごとに書き足す
      const parts = Array.isArray(data) ? data : [typeof data === 'string' ? new TextEncoder().encode(data) : data];
      let uri;
      for (const [i, p] of parts.entries()) {
        const bytes = p instanceof Blob ? new Uint8Array(await p.arrayBuffer()) : p, o = {path: filename, directory: 'CACHE', data: b64(bytes)};
        if (i) await native.fs.appendFile(o); else ({uri} = await native.fs.writeFile(o));
      }
      await native.share.share({title: filename, files: [uri]});
      return `${filename} を共有画面に渡しました。`;
    }
    if (dl) {
      const d = await dl; if (!d) throw {code: 'unavailable'};
      await d.save({filename, data: Array.isArray(data) ? new Blob(data, {type}) : data}); return `${filename} を保存しました。`;
    }
    const file = new File(Array.isArray(data) ? data : [data], filename, {type});
    if (matchMedia('(pointer:coarse)').matches && navigator.canShare?.({files: [file]})) {
      await navigator.share({files: [file]}); return `${filename} を共有画面に渡しました。`;
    }
    const a = document.createElement('a'); a.href = URL.createObjectURL(file); a.download = filename; a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 10000);
    return `${filename} を保存しました。`;
  } catch (e) {
    return e.code === 'declined' || e.name === 'AbortError' || /cancel/i.test(e.message) ? '保存をやめました。' : e.code === 'rate_limited' ? '少し待ってから、もう一度押してください。' : 'この画面ではファイルを保存できません。「文章としてコピー」か、別のブラウザで試してください。';
  }
}
async function give(ext, data, kind = 'タイムコード', type) {
  const s = S(), filename = `${s.date}_${(s.title || '無題の収録').replace(/[\\/:*?"<>|\s]+/g, '_').slice(0, 40)}_${kind}.${ext}`;
  $('xMsg').textContent = '保存の準備をしています…';
  $('xMsg').textContent = await deliver(filename, data, type);
}
$('xDocx').onclick = () => give('docx', Core.docx(S()));
$('xCsv').onclick = () => give('csv', Core.csv(S()));
$('xTxt').onclick = () => give('txt', Core.text(S()));
$('xMark').onclick = () => give('zip', Core.markers(S()), 'マーカー');
$('xCopy').onclick = async () => {
  try { await navigator.clipboard.writeText(Core.text(S())); $('xMsg').textContent = 'コピーしました。メールやメモに貼り付けられます。'; }
  catch { getSelection().selectAllChildren($('paper')); $('xMsg').textContent = '自動でコピーできませんでした。選択された文章を長押ししてコピーしてください。'; }
};

/* ---------- バックアップと版 ---------- */
$('ver').textContent = 'ver.' + Core.VERSION;
$('bak').onclick = async () => { $('bMsg').textContent = await deliver(`${today()}_TCメモ_バックアップ.json`, Core.backup(Object.values(all))); };
$('res').onclick = () => $('fRes').click();
$('fRes').onchange = async () => {
  const f = $('fRes').files[0]; if (!f) return;
  const l = Core.restore(await f.text()); $('fRes').value = '';
  if (!l) return $('bMsg').textContent = 'このアプリのバックアップではないようです。';
  for (const s of l) save(all[s.id]?.del ? {...s, id: uid()} : s); // 削除済みの収録は、新しい収録として戻す
  render(); $('bMsg').textContent = `${l.length}件の収録を読み込みました。今ある記録は残しています。`;
};
// ホーム画面に置くWeb版:新しい版は、一覧で「更新する」を押したときだけ入れ替える(収録中に勝手に変えない)
if (window.TC_PWA && !native && 'serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').then(reg => {
  let asked = false;
  const show = () => $('fresh').hidden = !!cur || !reg.waiting || !navigator.serviceWorker.controller;
  reg.addEventListener('updatefound', () => reg.installing?.addEventListener('statechange', show));
  addEventListener('hashchange', show); show();
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') reg.update().catch(() => {}); });
  $('okNew').onclick = () => { asked = true; reg.waiting?.postMessage('update'); };
  navigator.serviceWorker.addEventListener('controllerchange', () => { if (asked) location.reload(); });
}).catch(() => {});

window.tcBack = () => { // Android の「戻る」から呼ばれる
  const d = [...document.querySelectorAll('dialog[open]')].pop();
  if (d) d.close(); else if (cur) location.hash = 'list'; else return false;
  return true;
};
document.querySelectorAll('[data-close]').forEach(b => b.onclick = () => b.closest('dialog').close());
addEventListener('hashchange', route);
route();
connect().catch(() => { cloud = 'off'; status(); });
}
