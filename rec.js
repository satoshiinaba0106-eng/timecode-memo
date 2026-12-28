// 収録中の録音。音声は端末内の IndexedDB に数秒ごとに残す(途中で画面が閉じても、そこまでは聞ける)。外には送らない
const Rec = (() => {
  const md = navigator.mediaDevices;
  const R = {supported: !!(md?.getUserMedia && window.MediaRecorder && window.indexedDB), sid: null, since: 0, error: '', onchange: () => {}};
  let mr = null, token = 0;
  function db(mode, act) {
    return new Promise((ok, ng) => {
      const o = indexedDB.open('tcmemo-audio', 1);
      o.onupgradeneeded = () => o.result.createObjectStore('c', {keyPath: ['sid', 'at', 'n']});
      o.onerror = o.onblocked = () => ng(o.error);
      o.onsuccess = () => {
        const d = o.result, t = d.transaction('c', mode), q = act(t.objectStore('c'));
        t.oncomplete = () => { d.close(); ok(q.result); };
        t.onerror = t.onabort = () => { d.close(); ng(t.error); };
      };
    });
  }
  const range = sid => IDBKeyRange.bound([sid], [sid, []]);
  const fail = msg => { R.stop(); R.error = msg; R.onchange(); };

  R.start = async sid => {
    if (R.sid === sid) return;
    R.stop(); R.error = ''; R.sid = sid; R.since = 0;
    const my = ++token;
    R.onchange();
    let stream;
    try {
      // ノイズを後で聞いて確かめられるように、端末の雑音除去は切る
      stream = await md.getUserMedia({audio: {echoCancellation: false, noiseSuppression: false}});
      if (my !== token) return stream.getTracks().forEach(t => t.stop()); // 許可を待つ間に止められた
      const m = mr = new MediaRecorder(stream, {audioBitsPerSecond: 64000});
      let n = 0, at = 0;
      m.onstart = () => { at = Date.now(); if (my === token) { R.since = at; R.onchange(); } };
      m.ondataavailable = e => {
        if (!e.data.size) return;
        db('readwrite', s => s.put({sid, at, n: n++, t: Date.now(), type: m.mimeType || e.data.type, b: e.data}))
          .catch(() => { if (my === token) fail('録音を保存できません(端末の空きを確認)'); });
      };
      m.onerror = () => { if (my === token) fail('録音が止まりました'); };
      const track = stream.getAudioTracks()[0];
      track.onended = () => { if (my === token) fail('録音が止まりました'); };
      track.onmute = () => { if (my === token) { R.error = 'マイクが一時的に使えません'; R.onchange(); } };
      track.onunmute = () => { if (my === token) { R.error = ''; R.onchange(); } };
      m.start(5000);
    } catch (e) {
      stream?.getTracks().forEach(t => t.stop());
      if (my === token) fail(e.name === 'NotAllowedError' ? 'マイクが許可されていません' : '録音を始められません');
    }
  };
  R.stop = () => {
    token++;
    if (mr) { const m = mr; mr = null; if (m.state !== 'inactive') m.stop(); m.stream.getTracks().forEach(t => t.stop()); }
    const was = R.sid; R.sid = null; R.since = 0; R.error = '';
    if (was) R.onchange();
  };
  // 録音のまとまり(開始から停止まで)を古い順に返す
  R.segments = async sid => {
    const l = [];
    for (const c of await db('readonly', s => s.getAll(range(sid)))) {
      let g = l.at(-1);
      if (g?.at !== c.at) l.push(g = {at: c.at, end: c.t, type: c.type, chunks: []});
      g.end = c.t; g.chunks.push(c.b);
    }
    return l;
  };
  R.remove = sid => { if (R.sid === sid) R.stop(); return db('readwrite', s => s.delete(range(sid))); };
  return R;
})();
