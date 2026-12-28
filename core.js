// タイムコード計算、記録の統合、書き出し。画面には触れない。
const Core = (() => {
  const VERSION = '1.5.0'; // package.json と同じ値(npm run build が確かめる)
  const FPS = {
    '29.97df': {label: '29.97 DF(ドロップ)', n: 30, rate: 30000 / 1001, drop: 2},
    '29.97':   {label: '29.97 NDF', n: 30, rate: 30000 / 1001, drop: 0},
    '59.94df': {label: '59.94 DF(ドロップ)', n: 60, rate: 60000 / 1001, drop: 4},
    '59.94':   {label: '59.94 NDF', n: 60, rate: 60000 / 1001, drop: 0},
    '23.976':  {label: '23.976', n: 24, rate: 24000 / 1001, drop: 0},
    '24':      {label: '24', n: 24, rate: 24, drop: 0},
    '25':      {label: '25', n: 25, rate: 25, drop: 0},
    '30':      {label: '30', n: 30, rate: 30, drop: 0},
    '60':      {label: '60', n: 60, rate: 60, drop: 0},
  };
  const p2 = n => String(n).padStart(2, '0');
  const dayFrames = k => { const {n, drop} = FPS[k]; return n * 86400 - drop * (1440 - 144); };

  // フレーム番号 -> HH:MM:SS:FF(ドロップは最後の区切りが ;)
  function toTC(f, k) {
    const {n, drop} = FPS[k], day = dayFrames(k);
    f = ((Math.floor(f) % day) + day) % day;
    if (drop) {
      const per10 = n * 600 - drop * 9, per1 = n * 60 - drop;
      const d = Math.floor(f / per10), m = f % per10;
      f += drop * 9 * d + (m >= n * 60 ? drop * (Math.floor((m - n * 60) / per1) + 1) : 0);
    }
    const s = Math.floor(f / n);
    return `${p2(Math.floor(s / 3600))}:${p2(Math.floor(s / 60) % 60)}:${p2(s % 60)}${drop ? ';' : ':'}${p2(f % n)}`;
  }
  function join(h, m, s, f, k) {
    const {n, drop} = FPS[k];
    if (drop && m % 10 && s === 0 && f < drop) f = drop; // 存在しない番号は次へ
    const mins = h * 60 + m;
    return (mins * 60 + s) * n + f - drop * (mins - Math.floor(mins / 10));
  }
  // "01:02:03:04"、"1:02:03"、数字だけ "01020304"(右詰め)を受け付ける。不正なら null
  function parse(str, k) {
    str = String(str).normalize('NFKC').trim();
    let a;
    if (/^\d{1,8}$/.test(str)) a = str.padStart(8, '0').match(/../g);
    else if (/^\d{1,2}([:;.]\d{1,2}){2,3}$/.test(str)) a = str.split(/[:;.]/);
    else return null;
    const [h, m, s, f = 0] = a.map(Number);
    return h > 23 || m > 59 || s > 59 || f >= FPS[k].n ? null : join(h, m, s, f, k);
  }
  function clockFrames(ms, k) {
    const d = new Date(ms);
    return join(d.getHours(), d.getMinutes(), d.getSeconds(), Math.floor(d.getMilliseconds() * FPS[k].n / 1000), k);
  }
  // 収録 s の、時刻 ms におけるフレーム番号
  function frameAt(s, ms) {
    if (s.stopAt) ms = Math.min(ms, s.stopAt); // 終了・一時停止中は止めた瞬間のまま
    if (s.mode === 'clock') return clockFrames(ms, s.fps) + (s.off || 0);
    return s.anchor == null ? s.base : s.base + Math.max(0, Math.floor((ms - s.anchor) / 1000 * FPS[s.fps].rate + 1e-6));
  }

  const stable = v => Array.isArray(v) ? '[' + v.map(stable).join() + ']'
    : v && typeof v === 'object' ? '{' + Object.keys(v).sort().map(k => JSON.stringify(k) + ':' + stable(v[k])).join() + '}'
    : JSON.stringify(v);
  const newer = (a, b) => a.u !== b.u ? (a.u > b.u ? a : b) : (stable(a) >= stable(b) ? a : b);
  // 2台で同時に使っても記録が消えないよう、1件ずつ新しい方を残す
  function merge(a, b) {
    if (!a || !b) return a || b;
    if (a.del || b.del) return a.del && b.del ? newer(a, b) : a.del ? a : b;
    const {ev: ea, ...ha} = a, {ev: eb, ...hb} = b, ev = {...ea};
    for (const id in eb) ev[id] = ev[id] ? newer(ev[id], eb[id]) : eb[id];
    return {...newer(ha, hb), ev};
  }

  // 時刻 at が、どの録音の何秒目か。少し前(pre 秒)から聞けるようにする。録音していない時刻なら null
  function locate(segs, at, pre = 5) {
    const i = segs.findIndex(g => at >= g.at && at <= g.end);
    return i < 0 ? null : {i, sec: Math.max(0, (at - segs[i].at) / 1000 - pre)};
  }

  const live = s => Object.values(s.ev).filter(e => !e.x);
  const events = s => live(s).filter(e => e.k !== 's').sort((a, b) => a.f - b.f || a.at - b.at);
  // スライド切り替え {k:'s', n:番号}。並びは実時刻(at)で決める。途中でカメラ合わせをしても順番が狂わない
  const slides = s => live(s).filter(e => e.k === 's').sort((a, b) => a.at - b.at);
  // その記録のときに映っていた番号。手で直した番号(p)があればそれを使う
  const autoSlide = (s, e) => s.sl ? (slides(s).findLast(x => x.at <= e.at) ?? slides(s)[0])?.n ?? null : null;
  const slideOf = (s, e) => e.p ?? autoSlide(s, e);
  function rows(s) {
    return events(s).map((e, i) => ({no: i + 1, f: e.f, tc: toTC(e.f, s.fps), slide: slideOf(s, e) ?? '',
      end: e.e == null ? '' : e.e === -1 ? '(終わり未記録)' : toTC(e.e, s.fps), tags: e.t.join('、') || '未分類', memo: e.m || ''}));
  }
  function slideRows(s) {
    if (!s.sl) return [];
    return slides(s).map((x, i, l) => ({f: x.f, tc: toTC(x.f, s.fps), slide: x.n, end: l[i + 1] ? toTC(l[i + 1].f, s.fps) : ''}));
  }
  function info(s) {
    const c = {};
    events(s).forEach(e => (e.t.length ? e.t : ['未分類']).forEach(t => c[t] = (c[t] || 0) + 1));
    return {title: s.title || '無題の収録',
      meta: [['収録日', s.date], ['講演者', s.who], ['記録者', s.by], ['フレームレート', FPS[s.fps].label], ['件数', Object.keys(c).map(t => `${t} ${c[t]}`).join('、') || 'なし']].filter(r => r[1])};
  }
  const span = r => r.tc + (r.end ? ' 〜 ' + r.end : '');
  function text(s) {
    const i = info(s), sr = slideRows(s);
    return [i.title, ...i.meta.map(m => m.join(':')), '', ...rows(s).map(r => `${span(r)}${r.slide !== '' ? ' スライド' + r.slide : ''} ${r.tags}${r.memo ? ' ' + r.memo : ''}`),
      ...(sr.length ? ['', '■ スライドの切り替え', ...sr.map(r => `${r.tc} スライド${r.slide}`)] : [])].join('\r\n') + '\r\n';
  }
  function csv(s) { // 切り替えも同じ表に時刻順で入れる(「内容」で絞り込める)
    const q = v => '"' + String(v).replace(/"/g, '""') + '"', sl = !!s.sl;
    const l = [...slideRows(s).map(r => ({...r, tags: 'スライド切り替え', memo: ''})), ...rows(s)].sort((a, b) => a.f - b.f);
    return '\ufeff' + [['No.', 'タイムコード', '終わり', ...(sl ? ['スライド'] : []), '内容', 'メモ'], ...l.map((r, i) => [i + 1, r.tc, r.end, ...(sl ? [r.slide] : []), r.tags, r.memo])].map(r => r.map(q).join()).join('\r\n') + '\r\n';
  }

  // --- docx(無圧縮ZIP) ---
  const CRC = Array.from({length: 256}, (_, n) => { for (let i = 0; i < 8; i++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1; return n >>> 0; });
  const crc = b => { let c = ~0; for (const x of b) c = CRC[(c ^ x) & 255] ^ (c >>> 8); return ~c >>> 0; };
  function zip(files) {
    const enc = new TextEncoder(), out = [], dir = [];
    let pos = 0, dirLen = 0;
    const rec = (sig, fields) => { const b = new Uint8Array(4 + fields.reduce((n, f) => n + f[0], 0)), v = new DataView(b.buffer); v.setUint32(0, sig, true); let o = 4; for (const [w, x] of fields) { w === 2 ? v.setUint16(o, x, true) : v.setUint32(o, x, true); o += w; } return b; };
    for (const [name, body] of Object.entries(files)) {
      const n = enc.encode(name), d = enc.encode(body);
      const same = [[2, 0x800], [2, 0], [2, 0], [2, 0x21], [4, crc(d)], [4, d.length], [4, d.length], [2, n.length], [2, 0]];
      const h = rec(0x04034b50, [[2, 20], ...same]);
      const c = rec(0x02014b50, [[2, 20], [2, 20], ...same, [2, 0], [2, 0], [2, 0], [4, 0], [4, pos]]);
      out.push(h, n, d); dir.push(c, n);
      pos += h.length + n.length + d.length; dirLen += c.length + n.length;
    }
    const cnt = Object.keys(files).length;
    const all = [...out, ...dir, rec(0x06054b50, [[2, 0], [2, 0], [2, cnt], [2, cnt], [4, dirLen], [4, pos], [2, 0]])];
    const res = new Uint8Array(all.reduce((n, a) => n + a.length, 0));
    let o = 0; for (const a of all) { res.set(a, o); o += a.length; }
    return res;
  }
  // 編集ソフト用マーカー。Resolve は EDL、Premiere は FCP7 XML を読み込む。
  const MARK = ['Yellow', 'Cyan', 'Pink', 'Green', 'Sand', 'Blue', 'Cream', 'Red'];
  // Premiere のマーカー色は8色で固定。pproColor は RGB を逆順(ABGR)に並べた数
  const ppro = {Yellow: 'D0A12B', Cyan: '19F4D6', Pink: 'AF8BB1', Green: '718637', Sand: 'E96F24', Blue: '428DFC', Red: 'D22C36'};
  const pproColor = c => parseInt('FF' + (ppro[c] || 'FFFFFF').replace(/(..)(..)(..)/, '$3$2$1'), 16);
  // 出来事とスライド切り替えを、同じ形のマーカーにする
  const evMarks = s => events(s).map(e => {
    const p = slideOf(s, e), c = MARK[Math.max(0, s.tags.findIndex(t => t.n === e.t[0])) % 8];
    return {f: e.f, e: e.e, name: e.t.join('、') || '未分類', note: [p != null ? 'スライド' + p : '', e.m].filter(Boolean).join(' '), c: e.t.length ? c : 'Cream'};
  });
  const slideMarks = s => slideRows(s).map(r => ({f: r.f, e: null, name: 'スライド' + r.slide, note: '', c: 'Lavender'}));
  function edl(s, marks = evMarks(s)) {
    const tc = f => toTC(f, s.fps).replace(';', ':'), line = t => t.replace(/[|\r\n]+/g, ' ');
    return [`TITLE: ${line(info(s).title)}`, `FCM: ${FPS[s.fps].drop ? 'DROP FRAME' : 'NON-DROP FRAME'}`, '',
      ...marks.flatMap((m, i) => {
        const a = tc(m.f), b = tc(m.f + 1);
        return [`${String(i + 1).padStart(3, '0')}  001      V     C        ${a} ${b} ${a} ${b}  `,
          ` |C:ResolveColor${m.c} |M:${line(m.name + (m.note ? ' ' + m.note : ''))} |D:${m.e > m.f ? m.e - m.f : 1}`, ''];
      })].join('\r\n');
  }
  // 新しいシーケンスの先頭TC:経過方式は開始TC、現在時刻方式は最初の記録の「時」ちょうど
  function seqStart(s) {
    const fs = live(s).filter(e => s.sl || e.k !== 's').map(e => e.f), first = fs.length ? Math.min(...fs) : s.start;
    return s.mode === 'clock' ? parse(toTC(first, s.fps).slice(0, 2) + '000000', s.fps) : Math.min(s.start, first);
  }
  function xmeml(s, marks = evMarks(s), title = info(s).title) {
    const x = t => String(t).replace(/[^\t\n\r\x20-\uffff]|[\ufffe\uffff]/g, '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    const {n, rate, drop} = FPS[s.fps], z = seqStart(s);
    const r = `<rate><timebase>${n}</timebase><ntsc>${rate === n ? 'FALSE' : 'TRUE'}</ntsc></rate>`;
    const len = Math.max(0, ...marks.map(m => Math.max(m.f, m.e ?? 0) - z)) + n * 60;
    return `<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE xmeml>\n<xmeml version="4">\n<sequence id="sequence-1">\n<name>${x(title)}</name>\n<duration>${len}</duration>\n${r}\n<timecode>${r}<string>${toTC(z, s.fps)}</string><frame>${z}</frame><displayformat>${drop ? 'DF' : 'NDF'}</displayformat></timecode>\n<media><video><format><samplecharacteristics>${r}<width>1920</width><height>1080</height><pixelaspectratio>square</pixelaspectratio></samplecharacteristics></format><track></track></video><audio><track></track></audio></media>\n${marks.map(m => `<marker><name>${x(m.name)}</name><comment>${x(m.note)}</comment><in>${m.f - z}</in><out>${m.e > m.f ? m.e - z : -1}</out><pproColor>${pproColor(m.c)}</pproColor></marker>`).join('\n')}\n</sequence>\n</xmeml>\n`;
  }
  function markers(s) {
    const z = toTC(seqStart(s), s.fps), sm = slideMarks(s);
    return zip({'premiere_markers.xml': xmeml(s), 'davinci_markers.edl': edl(s),
      ...(sm.length && {'premiere_slides.xml': xmeml(s, sm, info(s).title + ' スライド'), 'davinci_slides.edl': edl(s, sm)}), 'readme.txt': '\ufeff' + [
      info(s).title, `フレームレート:${FPS[s.fps].label}`, '',
      '■ Premiere Pro(premiere_markers.xml)',
      '1. 「マーカー」メニューの「コピー&ペーストにシーケンスマーカーを含める」をオンにする',
      '2. 「ファイル」>「読み込み」で premiere_markers.xml を選ぶ',
      `3. マーカー入りの新しいシーケンス(開始 ${z})ができるので、映像を、映像のタイムコードと同じ位置に置く`, '',
      '■ DaVinci Resolve(davinci_markers.edl)',
      '1. タイムラインの開始タイムコードとフレームレートを、カメラの映像に合わせる',
      '2. メディアプールでタイムラインを右クリックし、「タイムライン」>「読み込み」>「EDLからのタイムラインマーカー」を選ぶ',
      '3. davinci_markers.edl を選ぶ(タイムラインの範囲外のマーカーは入りません)', '',
      ...(sm.length ? ['■ スライドの切り替え', 'premiere_slides.xml と davinci_slides.edl に入っています。必要なときだけ、同じ手順で読み込んでください。', ''] : [])].join('\r\n')});
  }
  // バックアップ。読み込むファイルは信用せず、形の合う収録だけを受け取る
  const backup = list => JSON.stringify({app: 'tcmemo', format: 1, version: VERSION, sessions: list.filter(s => !s.del)});
  function restore(str) {
    let d; try { d = JSON.parse(str); } catch { return null; }
    if (d?.app !== 'tcmemo' || !Array.isArray(d.sessions)) return null;
    const id = v => typeof v === 'string' && /^[\w-]{1,40}$/.test(v), num = Number.isFinite, t = v => typeof v === 'string';
    const okEv = (e, k) => e && e.id === k && id(k) && num(e.f) && num(e.at) && num(e.u) && (e.e == null || num(e.e)) && (e.p == null || num(e.p)) && (e.k == null || (e.k === 's' && num(e.n))) && Array.isArray(e.t) && e.t.every(t);
    const nul = v => v == null || num(v);
    return d.sessions.filter(s => s && id(s.id) && Object.hasOwn(FPS, s.fps) && ['rec', 'clock'].includes(s.mode) && [s.at, s.u, s.start, s.base].every(num)
      && nul(s.anchor) && nul(s.stopAt) && nul(s.off) && nul(s.p0) && t(s.title) && t(s.who) && (s.by == null || t(s.by)) && t(s.date) && Array.isArray(s.tags) && s.tags.length && s.tags.every(x => x && t(x.n))
      && s.ev && typeof s.ev === 'object' && Object.entries(s.ev).every(([k, e]) => okEv(e, k)));
  }
  function docx(s) {
    const X = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>', W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"';
    const O = 'http://schemas.openxmlformats.org/', R = O + 'officeDocument/2006/relationships';
    const esc = t => String(t).replace(/[^\t\n\r\x20-\uffff]|[\ufffe\uffff]/g, '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    const run = (t, pr = '') => `<w:r>${pr && `<w:rPr>${pr}</w:rPr>`}<w:t xml:space="preserve">${esc(t)}</w:t></w:r>`;
    const para = (t, st) => `<w:p>${st ? `<w:pPr><w:pStyle w:val="${st}"/></w:pPr>` : ''}${t}</w:p>`;
    const i = info(s), rs = rows(s), sr = slideRows(s), sl = !!s.sl;
    const row = (w, cells, head) => `<w:tr><w:trPr><w:cantSplit/>${head ? '<w:tblHeader/>' : ''}</w:trPr>` + cells.map((c, j) =>
      `<w:tc><w:tcPr><w:tcW w:w="${w[j]}" w:type="dxa"/>${head ? '<w:shd w:val="clear" w:color="auto" w:fill="E4E4E4"/>' : ''}</w:tcPr>${para(run(c, head ? '<w:b/>' : ''))}</w:tc>`).join('') + '</w:tr>';
    const edge = ['top', 'left', 'bottom', 'right', 'insideH', 'insideV'].map(e => `<w:${e} w:val="single" w:sz="4" w:space="0" w:color="A0A0A0"/>`).join('');
    const table = (w, headCells, body) => `<w:tbl><w:tblPr><w:tblW w:w="${w.reduce((a, b) => a + b)}" w:type="dxa"/><w:tblBorders>${edge}</w:tblBorders><w:tblLayout w:type="fixed"/><w:tblCellMar><w:top w:w="50" w:type="dxa"/><w:left w:w="90" w:type="dxa"/><w:bottom w:w="50" w:type="dxa"/><w:right w:w="90" w:type="dxa"/></w:tblCellMar></w:tblPr><w:tblGrid>${w.map(x => `<w:gridCol w:w="${x}"/>`).join('')}</w:tblGrid>${row(w, headCells, true)}${body.map(c => row(w, c)).join('')}</w:tbl>`;
    const main = sl ? table([600, 1550, 1800, 1050, 2000, 2638], ['No.', 'タイムコード', '終わり', 'スライド', '内容', 'メモ'], rs.map(r => [r.no, r.tc, r.end, r.slide, r.tags, r.memo]))
      : table([620, 1650, 1900, 2300, 3168], ['No.', 'タイムコード', '終わり', '内容', 'メモ'], rs.map(r => [r.no, r.tc, r.end, r.tags, r.memo]));
    const second = sr.length ? para(run('スライドの切り替え'), 'Heading1') + table([1300, 2200, 2200], ['スライド', '開始', '終わり'], sr.map(r => [r.slide, r.tc, r.end])) + '<w:p/>' : '';
    return zip({
      '[Content_Types].xml': `${X}<Types xmlns="${O}package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/></Types>`,
      '_rels/.rels': `${X}<Relationships xmlns="${O}package/2006/relationships"><Relationship Id="rId1" Type="${R}/officeDocument" Target="word/document.xml"/></Relationships>`,
      'word/_rels/document.xml.rels': `${X}<Relationships xmlns="${O}package/2006/relationships"><Relationship Id="rId1" Type="${R}/styles" Target="styles.xml"/></Relationships>`,
      'word/styles.xml': `${X}<w:styles ${W}><w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Yu Gothic" w:hAnsi="Yu Gothic" w:eastAsia="Yu Gothic"/><w:sz w:val="20"/><w:lang w:val="en-US" w:eastAsia="ja-JP"/></w:rPr></w:rPrDefault></w:docDefaults><w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/></w:style><w:style w:type="paragraph" w:styleId="Heading1"><w:name w:val="heading 1"/><w:basedOn w:val="Normal"/><w:pPr><w:keepNext/><w:spacing w:after="160"/><w:outlineLvl w:val="0"/></w:pPr><w:rPr><w:b/><w:sz w:val="34"/></w:rPr></w:style></w:styles>`,
      'word/document.xml': `${X}<w:document ${W}><w:body>${para(run(i.title), 'Heading1')}${i.meta.map(m => para(run(m[0] + ':', '<w:b/>') + run(m[1]))).join('')}<w:p/>${main}<w:p/>${second}<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1134" w:right="1134" w:bottom="1134" w:left="1134" w:header="600" w:footer="600" w:gutter="0"/></w:sectPr></w:body></w:document>`,
    });
  }
  return {VERSION, FPS, toTC, parse, locate, frameAt, merge, stable, events, slides, autoSlide, slideOf, rows, slideRows, info, span, text, csv, docx, edl, xmeml, markers, backup, restore};
})();
if (typeof module !== 'undefined') module.exports = Core;
