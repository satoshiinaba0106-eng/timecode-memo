// node test.js
const assert = require('node:assert'), C = require('./core.js');
const T = (s, k) => C.parse(s, k);
// 既知の値:ドロップフレーム
assert.equal(C.toTC(1799, '29.97df'), '00:00:59;29');
assert.equal(C.toTC(1800, '29.97df'), '00:01:00;02');
assert.equal(C.toTC(17982, '29.97df'), '00:10:00;00');
assert.equal(C.toTC(107892, '29.97df'), '01:00:00;00');
assert.equal(C.toTC(3600, '59.94df'), '00:01:00;04');
assert.equal(C.toTC(215784, '59.94df'), '01:00:00;00');
assert.equal(C.toTC(108000, '29.97'), '01:00:00:00');
// 全方式で1日分を往復
for (const k in C.FPS) for (let f = 0; f < C.FPS[k].n * 86300; f += 997) assert.equal(T(C.toTC(f, k), k), f, k + f);
for (let f = 0; f < 40000; f++) assert.equal(T(C.toTC(f, '29.97df'), '29.97df'), f);
// 入力
assert.equal(T('01000000', '25'), 90000); assert.equal(T('1:00:00', '25'), 90000); assert.equal(T('01:00:00:00', '25'), 90000);
for (const b of ['', 'abc', '00:00:00:25', '24:00:00:00', '00:60:00:00', '123456789']) assert.equal(T(b, '25'), null);
// 1時間後のDFは実時間と一致、NDFは約3.6秒遅れる
const s = {mode: 'rec', fps: '29.97df', base: 0, anchor: 0};
assert.equal(C.toTC(C.frameAt(s, 3600000), s.fps), '01:00:00;00');
assert.equal(C.toTC(C.frameAt({...s, fps: '29.97'}, 3600000), '29.97'), '00:59:56:12');
// 統合:片方だけの記録も残り、順序によらない
const a = {id: 'x', u: 1, title: 'A', ev: {p: {u: 1, f: 1}, q: {u: 5, x: true}}}, b = {id: 'x', u: 2, title: 'B', ev: {q: {u: 3}, r: {u: 1}}};
const m = C.merge(a, b);
assert.equal(m.title, 'B'); assert.deepEqual(Object.keys(m.ev).sort(), ['p', 'q', 'r']); assert.equal(m.ev.q.x, true);
assert.equal(C.stable(m), C.stable(C.merge(b, a))); assert.equal(C.merge(a, {id: 'x', u: 0, del: true}).del, true);
console.log('ok');
// 終了と、編集ソフト用マーカー
const e = {...s, id: 'z', title: 'A&B', start: 107892, base: 107892, tags: [{n: 'ノイズ'}, {n: 'デモ', r: true}], ev: {
  a: {id: 'a', at: 1, f: 107892 + 1800, e: null, t: ['ノイズ'], m: 'x|y'}, b: {id: 'b', at: 2, f: 107892 + 3000, e: 107892 + 3600, t: ['デモ'], m: ''}}};
assert.equal(C.frameAt({...e, stopAt: 10000}, 99999), C.frameAt(e, 10000));
assert(C.edl(e).includes('01:01:00:02 01:01:00:03') && C.edl(e).includes('|C:ResolveColorYellow |M:ノイズ x y |D:1') && C.edl(e).includes('|C:ResolveColorCyan |M:デモ |D:600'));
assert(C.xmeml(e).includes('<in>1800</in><out>-1</out>') && C.xmeml(e).includes('<in>3000</in><out>3600</out>') && C.xmeml(e).includes('A&amp;B') && C.xmeml(e).includes('01:00:00;00</string><frame>107892<'));
console.log('ok markers');
// バックアップ
const full = {...e, at: 1, u: 1, who: '', date: '2026-01-01', ev: {a: {...e.ev.a, u: 1}}};
assert.deepEqual(C.restore(C.backup([full, {id: 'd', del: true}])), [full]);
assert.equal(C.restore('x'), null); assert.equal(C.restore('{"sessions":[]}'), null);
for (const bad of [{id: '../x'}, {fps: 'constructor'}, {ev: {a: {}}}, {tags: []}, {title: 1}]) assert.deepEqual(C.restore(C.backup([{...full, ...bad}])), []);
console.log('ok backup');
// スライド番号
const sl = {...full, sl: true, ev: {
  s1: {id: 's1', k: 's', at: 0, f: 107892, n: 1, t: [], u: 1}, s2: {id: 's2', k: 's', at: 5000, f: 107892 + 150, n: 2, t: [], u: 1},
  a: {id: 'a', at: 4000, f: 107892 + 120, e: null, t: ['ノイズ'], m: 'x', u: 1}, b: {id: 'b', at: 6000, f: 107892 + 180, e: null, t: [], m: '', u: 1}}};
assert.deepEqual(C.rows(sl).map(r => r.slide), [1, 2]); assert.equal(C.events(sl).length, 2);
assert.deepEqual(C.rows({...sl, ev: {...sl.ev, b: {...sl.ev.b, p: 7}}}).map(r => r.slide), [1, 7]);
assert.deepEqual(C.slideRows(sl).map(r => [r.slide, r.tc, r.end]), [[1, '01:00:00;00', '01:00:05;00'], [2, '01:00:05;00', '']]);
assert.equal(C.csv(sl).trim().split('\r\n').length, 5); assert(C.text(sl).includes('スライド1 ノイズ x'));
assert(C.edl(sl).includes('|M:ノイズ スライド1 x ') && C.xmeml(sl).includes('<comment>スライド1 x</comment>'));
assert.deepEqual(C.rows({...sl, sl: false}).map(r => r.slide), ['', '']); assert(!C.csv({...sl, sl: false}).includes('スライド'));
assert.deepEqual(C.restore(C.backup([sl])), [sl]); assert.deepEqual(C.restore(C.backup([{...sl, ev: {s1: {...sl.ev.s1, n: '<b>'}}}])), []);
console.log('ok slides');
// 記録者
assert(C.text({...sl, by: '鈴木'}).includes('記録者:鈴木')); assert(!C.text(sl).includes('記録者'));
assert.deepEqual(C.restore(C.backup([{...sl, by: 1}])), []);
console.log('ok by');
// Premiere のマーカー色:並び順がアプリの色と対応し、8種類とも別の色
{
  const tags = [...'ABCDEFGH'].map(n => ({n})), ev = Object.fromEntries(tags.map((t, i) => [t.n, {id: t.n, at: i, f: 107892 + i * 100, e: null, t: [t.n], m: ''}]));
  const col = [...C.xmeml({...e, tags, ev}).matchAll(/<pproColor>(\d+)</g)].map(m => +m[1]);
  assert.deepEqual(col, [0xff2ba1d0, 0xffd6f419, 0xffb18baf, 0xff378671, 0xff246fe9, 4294741314, 0xffffffff, 0xff362cd2]);
  assert(C.xmeml({...e, ev: {a: {...e.ev.a, t: []}}}).includes('<pproColor>4294967295<'));
}
console.log('ok colors');
// 記録の場面が、録音の何秒目か
const segs = [{at: 10000, end: 70000}, {at: 100000, end: 130000}];
assert.deepEqual(C.locate(segs, 40000), {i: 0, sec: 25}); assert.deepEqual(C.locate(segs, 102000), {i: 1, sec: 0});
for (const at of [5000, 80000, 140000]) assert.equal(C.locate(segs, at), null);
console.log('ok audio');
