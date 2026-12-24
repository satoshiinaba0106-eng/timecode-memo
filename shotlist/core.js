// 撮影の順番、文章の読み取り、記録の統合。画面には触れない。
const Shots = (() => {
  // s: ''=まだ 'done'=撮影済み 'later'=あとで撮る、o=並び順、x=削除、u=更新時刻
  const items = d => Object.values(d.items).filter(i => !i.x).sort((a, b) => a.o - b.o || (a.id < b.id ? -1 : 1));
  // これから撮る順。「あとで撮る」は最後に回し、押した順に並べる。now は割り込みで先に撮るもの
  function queue(d) {
    const l = items(d), q = [...l.filter(i => !i.s), ...l.filter(i => i.s === 'later').sort((a, b) => a.at - b.at)];
    const n = q.findIndex(i => i.id === d.now);
    if (n > 0) q.unshift(...q.splice(n, 1));
    return q;
  }
  const last = d => items(d).filter(i => i.s).sort((a, b) => b.at - a.at)[0]; // 「戻す」の対象

  const nfkc = s => String(s ?? '').normalize('NFKC').replace(/[〜~]/g, '~').trim();
  const TIME = /(午前|午後|am|pm)?\s*(\d{1,2})\s*(?::\s*(\d{2})|時\s*(?:(\d{1,2})\s*分|(半))?)/i;
  function time(s) { // '' か 'HH:MM'
    const m = nfkc(s).match(TIME); if (!m) return '';
    let h = +m[2]; const n = m[5] ? 30 : +(m[3] ?? m[4] ?? 0);
    if (/午後|pm/i.test(m[1] || '') && h < 12) h += 12;
    return h > 23 || n > 59 ? '' : `${String(h).padStart(2, '0')}:${String(n).padStart(2, '0')}`;
  }
  // 貼り付けた文章を1行1件にする。時刻だけの行は次の行につなげる
  function parse(text) {
    const out = []; let held = '';
    const lead = new RegExp('^[\\s・●■◆○◯□*-]*' + TIME.source + '(?!間)', 'i'), end = new RegExp('^\\s*[~-]\\s*(?:' + TIME.source + ')?', 'i');
    for (const raw of String(text).split(/\r?\n/)) {
      let l = nfkc(raw.replace(/\t/g, ' / ')); if (!l) continue;
      let t = '';
      const m = l.match(lead);
      if (m && time(m[0])) { t = time(m[0]); l = l.slice(m[0].length).replace(end, ''); }
      l = l.replace(/^[\s/・:|●■◆○◯□*-]+/, '').replace(/[\s/|]+$/, '');
      if (!l) { held = t || held; continue; }
      const [n, ...m2] = l.split(/\s+[/|]\s+|\s{2,}/);
      out.push({t: t || held, n, m: m2.filter(Boolean).join(' / ')}); held = '';
    }
    return out;
  }
  // 「一覧をコピー」(text)の文章なら、撮影名・日付・撮影の状態ごと元に戻す。違えば null
  function unpack(s) {
    const l = String(s).split(/\r?\n/).map(x => x.trim()).filter(Boolean), k = l.findIndex(x => /^\d{4}-\d{2}-\d{2}$/.test(x)), rows = l.slice(k + 1);
    if (k < 0 || k > 1 || !rows.length || !rows.every(x => /^[✓△・] /.test(x))) return null;
    return {title: k ? l[0] : '', date: l[k], items: rows.map(x => {
      const [, t = '', r] = x.slice(2).match(/^(?:(\d\d:\d\d) )?(.*)$/), [n, ...m] = r.split(' / ');
      return {t, n, m: m.join(' / '), s: {'✓': 'done', '△': 'later'}[x[0]] || ''};
    })};
  }
  // Claude の答えを確かめて整える。使えない形なら null
  function clean(r) {
    const l = Array.isArray(r) ? r : r?.items; if (!Array.isArray(l)) return null;
    const str = v => typeof v === 'string' || typeof v === 'number' ? String(v).trim() : '';
    return {title: str(r.title).slice(0, 80), date: /^\d{4}-\d{2}-\d{2}$/.test(r.date) ? r.date : '',
      items: l.map(i => ({t: time(str(i?.time)), n: str(i?.name).slice(0, 120), m: str(i?.memo).slice(0, 400)})).filter(i => i.n)};
  }
  // 並べるときの時刻(分)。朝4時より前は、前の日から続く深夜とみなす。時刻がなければ null
  const key = t => { if (!t) return null; const [h, m] = t.split(':'); return (h < 4 ? +h + 24 : +h) * 60 + +m; };
  const later = (l, k) => { // k より後の最初の位置。次の行に付く行(b)とは離さない
    let i = l.findIndex(x => key(x.t) > k); if (i < 0) return l.length;
    while (i && !l[i - 1].t && l[i - 1].b) i--;
    return i;
  };
  const flat = s => nfkc(s).replace(/\s/g, '');
  const same = (a, b) => a.t === b.t && flat(a.n) === flat(b.n) && flat(a.m).includes(flat(b.m));
  // 進行表 add を今の並び l に時刻順で差し込む。時刻のない行は、同じ表の直前の行に付いて動く。
  // 重ねて撮ったスクショの同じ行(時刻・名前が同じで、メモに新しい内容がない)は入れない
  function weave(l, add) {
    const out = [...l], groups = []; let g = null, skip = 0;
    for (const i of add) {
      if (!g || g.k != null && (i.t || i.b)) groups.push(g = {k: null, l: []});
      if (i.t) g.k = key(i.t); // 表の先頭にある時刻のない行は、最初の時刻の行と一緒に動く
      g.l.push(i);
    }
    for (const {k, l: rows} of groups) {
      if (k != null) for (let n = 0; !rows[n].t; n++) rows[n] = {...rows[n], b: 1}; // 次の時刻の行に付く印
      let at = k == null ? out.length : later(out, k), dup = -1;
      for (const i of rows) {
        const d = i.t ? out.findIndex(x => same(x, i)) : dup >= 0 && out[dup + 1] && same(out[dup + 1], i) ? dup + 1 : -1;
        if (d >= 0) { dup = d; skip++; continue; }
        if (dup >= 0) { at = dup + 1; dup = -1; } // 重複した行に続く新しい行は、その直後に置く
        out.splice(at++, 0, i);
      }
    }
    return {list: out, skip};
  }
  const sorted = l => { const k = l.map(i => key(i.t)).filter(k => k != null); return k.every((v, i) => !i || k[i - 1] <= v); };

  // 予定まで何分か。その日でなければ null
  function until(d, t, now = new Date()) {
    const p = n => String(n).padStart(2, '0');
    if (!t || d.date !== `${now.getFullYear()}-${p(now.getMonth() + 1)}-${p(now.getDate())}`) return null;
    const [h, m] = t.split(':'), n = h * 60 + +m - now.getHours() * 60 - now.getMinutes();
    return n < -720 ? n + 1440 : n; // 夜に見る 00:30 は、日付をまたいだ予定とみなす
  }
  const span = n => n >= 60 ? `${Math.floor(n / 60)}時間${n % 60 ? n % 60 + '分' : ''}` : n + '分';
  const rel = n => n == null ? '' : n > 0 ? `あと${span(n)}` : n === 0 ? '予定の時刻' : `予定を${span(-n)}過ぎ`;
  const text = d => [d.title, d.date, '', ...items(d).map(i => `${i.s === 'done' ? '✓' : i.s === 'later' ? '△' : '・'} ${[i.t, i.n].filter(Boolean).join(' ')}${i.m ? ' / ' + i.m.replace(/\s*\n\s*/g, ' / ') : ''}`)].join('\n').trim();

  const stable = v => Array.isArray(v) ? '[' + v.map(stable).join() + ']'
    : v && typeof v === 'object' ? '{' + Object.keys(v).sort().map(k => JSON.stringify(k) + ':' + stable(v[k])).join() + '}' : JSON.stringify(v);
  const newer = (a, b) => a.u !== b.u ? (a.u > b.u ? a : b) : (stable(a) >= stable(b) ? a : b);
  function merge(a, b) { // 2台で使っても消えないよう、1件ずつ新しい方を残す
    if (!a || !b) return a || b;
    if (a.del || b.del) return a.del && b.del ? newer(a, b) : a.del ? a : b;
    const {items: ia, ...ha} = a, {items: ib, ...hb} = b, m = {...ia};
    for (const id in ib) m[id] = m[id] ? newer(m[id], ib[id]) : ib[id];
    return {...newer(ha, hb), items: m};
  }
  return {items, queue, last, time, parse, unpack, clean, weave, sorted, until, rel, text, stable, merge};
})();
if (typeof module !== 'undefined') module.exports = Shots;
