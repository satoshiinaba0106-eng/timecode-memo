// node player/test.js
const assert = require('node:assert'), C = require('./core.js');
assert.equal(C.time(0), '00:00.0'); assert.equal(C.time(83.45), '01:23.4'); assert.equal(C.time(3723.5), '1:02:03.5'); assert.equal(C.time(-1), '00:00.0'); assert.equal(C.time(Infinity), '--:--.-');
for (let i = 0; i < 50000; i += 7) assert.equal(C.parse(C.time(i / 10)), i / 10 % 1 ? C.parse(C.time(i / 10)) : i / 10);
assert.equal(C.parse('90'), 90); assert.equal(C.parse('1:30'), 90); assert.equal(C.parse('１：３０．５'), 90.5);
for (const b of ['', 'a', '-1', '1:', '1:2:3:4']) assert.equal(C.parse(b), null);
// 範囲と長さ
const v = C.make('v', 'video', {dur: 20, in: 5, out: 15, speed: 2});
assert.deepEqual(C.span(v), {a: 5, b: 15}); assert.equal(C.pass(v), 5); assert.equal(C.total({...v, loop: 3}), 15); assert.equal(C.total({...v, loop: 0}), Infinity);
assert.deepEqual(C.span({...v, out: 99}), {a: 5, b: 20}); assert.equal(C.total(C.make('i', 'image', {len: 0})), Infinity);
// 自動で続くキュー
const l = [C.make('a', 'color', {end: 'next'}), C.make('b', 'color', {end: 'goto', goto: 'a'}), C.make('c', 'color', {end: 'next'})];
assert.equal(C.follow(l, l[0]), l[1]); assert.equal(C.follow(l, l[1]), l[0]); assert.equal(C.follow(l, l[2]), null); assert.equal(C.follow(l, {...l[1], goto: 'x'}), null); assert.equal(C.follow(l, v), null);
// オールリピート:先頭へ戻る、使えないものは飛ばす、明示の指定は守る
const q = [C.make('a', 'color'), C.make('b', 'color'), C.make('c', 'color', {end: 'hold'}), C.make('d', 'color', {end: 'goto', goto: 'b'})];
assert.equal(C.follow(q, q[0]), null); assert.equal(C.follow(q, q[0], true), q[1]); assert.equal(C.follow(q, q[2], true), null); assert.equal(C.follow(q, q[3], true), q[1]);
assert.equal(C.follow(q, q[0], true, x => x.id !== 'b'), q[2]); assert.equal(C.follow(l, l[2], true), l[0]); assert.equal(C.follow([q[0]], q[0], true), q[0]); assert.equal(C.follow(q, q[0], true, () => false), null);
// フェード
const f = {fadeIn: 2, fadeOut: 4};
assert.equal(C.level(f, 0, 10), 0); assert.equal(C.level(f, 1, 10), .5); assert.equal(C.level(f, 5, 10), 1); assert.equal(C.level(f, 5, 1), .25); assert.equal(C.level(f, 0, 10, true), 1); assert.equal(C.level({}, 0, 0), 1);
// 収め方
assert.deepEqual(C.fit(1920, 1080, 1000, 1000, 'contain'), [1080, 1080]); assert.deepEqual(C.fit(1920, 1080, 1000, 1000, 'cover'), [1920, 1920]); assert.deepEqual(C.fit(1920, 1080, 10, 10, 'fill'), [1920, 1080]);
// 保存と読み込み
const p = {kind: 'cue-player', v: 1, name: '本番', size: '1280x720', cues: [v, ...l], telops: [C.telop('t', {text: '山田 花子', sub: '講師', at: 8, look: 'edge', anim: 'open', time: 1})], repeat: 'all'};
assert.deepEqual(C.load(JSON.stringify(p)), p);
assert.equal(C.load('x'), null); assert.equal(C.load('{}'), null); assert.equal(C.load('null'), null);
const bad = C.clean({...p, size: '9x9', cues: [null, {id: 'a', type: 'constructor'}, {id: '"><', type: 'color'}, {id: 'ok', type: 'color', speed: 0, vol: 'x', end: 'boom', thumb: 'http://x', color: 'red', in: 5, out: 2}, {id: 'ok', type: 'color'}]});
assert.deepEqual([bad.size, bad.cues.length], ['1920x1080', 1]);
assert.deepEqual([bad.cues[0].speed, bad.cues[0].vol, bad.cues[0].end, bad.cues[0].thumb, bad.cues[0].color, bad.cues[0].out], [.25, 1, 'stop', '', '#000000', null]);
// テロップがない古いプロジェクトも読める。不正な値は既定に戻す
assert.deepEqual(C.clean({kind: 'cue-player', cues: []}).telops, []);
assert.deepEqual(C.clean({kind: 'cue-player', cues: [], telops: [null, {id: '<'}, {id: 'a', text: 1, at: 9, size: 99, look: 'x', anim: 'constructor', time: 9, ink: 'red'}, {id: 'a'}]}).telops, [C.telop('a')]);
// 表計算からの貼り付け
const tb = C.table('氏名\t会社\t役職\r\n山田 花子\tA社\t部長\r\n\t\t\r\n"佐藤\n""太郎"""\t\t顧問\r\n\tB社\t\r\n');
assert.deepEqual(tb, [['氏名', '会社', '役職'], ['山田 花子', 'A社', '部長'], ['佐藤\n"太郎"', '', '顧問'], ['', 'B社', '']]);
assert.deepEqual(C.guess(tb), {head: true, col: 0}); assert.deepEqual(C.guess([['所属', '氏名']]), {head: true, col: 1}); assert.deepEqual(C.guess([['山田', '部長']]), {head: false, col: 0}); assert.deepEqual(C.guess([]), {head: false, col: 0});
assert.deepEqual(C.lines(tb, true, 0), [{text: '山田 花子', sub: 'A社　部長'}, {text: '佐藤\n"太郎"', sub: '顧問'}]);
assert.deepEqual(C.lines([['A社', '山田']], false, 1), [{text: '山田', sub: 'A社'}]);
assert.deepEqual(C.table(''), []); assert.deepEqual(C.table('"閉じない\t"い"う'), [['"閉じない', '"い"う']]);
// 変換の下調べと区切り
const V = require('./convert.js'), L = (v, d = '00:01:00.50') => `Input #0, mov,mp4, from 'x':\n  Duration: ${d}, start: 0.0\n  Stream #0:0[0x1]: Video: ${v}\n  Stream #0:1: Audio: aac`;
assert.deepEqual(V.inspect(L('prores (HQ) (apch / 0x6), yuv422p10le(progressive), 1920x1080, 29.97 fps, 29.97 tbr, 30k tbn')), {dur: 60.5, video: true, audio: true, fps: [30000, 1001], seek: true, copy: false});
assert.deepEqual(V.inspect(L('h264 (High), yuv420p(tv, bt709, progressive), 1920x1080, 30 fps, 30 tbr')).fps, [30, 1]); assert.equal(V.inspect(L('h264 (High), yuv420p(tv, progressive), 25 fps')).copy, true);
assert.equal(V.inspect(L('h264 (High), yuv420p(tv, top first), 25 fps')).copy, false); assert.equal(V.inspect(L('h264 (High 10), yuv420p10le(tv), 25 fps')).copy, false);
assert.deepEqual(V.inspect(L('wmv2, yuv420p, 1k tbr', 'N/A')), {dur: 0, video: true, audio: true, fps: [30, 1], seek: true, copy: false}); assert.equal(V.inspect('Stream #0:0: Audio: mp3').video, false); assert.equal(V.inspect('Input #0, mpeg, from').seek, false);
for (const [d, f, n] of [[61.3, [30000, 1001], 3], [0.01, [25, 1], 6], [3600, [60, 1], 6]]) { let at = 0; for (const [s, c] of V.split(d, f, n)) { assert.equal(s, at); assert(c > 0); at += c; } assert.equal(at, Math.ceil(d * f[0] / f[1] - 1e-6)); }
console.log('ok player');
