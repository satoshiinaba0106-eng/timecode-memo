const assert = require('node:assert'), C = require('./core.js');
const eq = assert.deepEqual, names = l => l.map(i => i.n).join('');
for (const [a, b] of [['9:05', '09:05'], ['11:30', '11:30'], ['13時', '13:00'], ['13時半', '13:30'], ['9時5分', '09:05'], ['午後2:30', '14:30'], ['25:00', ''], ['', ''], ['受付', '']]) eq(C.time(a), b, a);
eq(C.parse('10:00 新婦メイク / 控室\n\n11:30~12:00 挙式\tチャペル\n13時\n披露宴 開始\n・ケーキ入刀\n2時間後に撮影'), [
  {t: '10:00', n: '新婦メイク', m: '控室'}, {t: '11:30', n: '挙式', m: 'チャペル'}, {t: '13:00', n: '披露宴 開始', m: ''}, {t: '', n: 'ケーキ入刀', m: ''}, {t: '', n: '2時間後に撮影', m: ''}]);
eq(C.clean({title: 'A', date: 'x', items: [{time: '9:00', name: 'B', memo: null}, {name: ''}, null]}), {title: 'A', date: '', items: [{t: '09:00', n: 'B', m: ''}]});
eq(C.clean('x'), null); eq(C.clean(null), null); eq(C.clean({}), null);
const I = (n, o, x) => ({id: n, n, o, t: '', m: '', s: '', at: 0, u: 1, ...x});
const D = (l, h) => ({id: 'd', u: 1, now: null, date: '2026-01-02', ...h, items: Object.fromEntries(l.map(i => [i.id, i]))});
eq(names(C.queue(D([I('C', 3), I('A', 1), I('B', 2, {s: 'done'}), I('D', 4, {x: true})]))), 'AC');
eq(names(C.queue(D([I('A', 1, {s: 'later', at: 9}), I('B', 2, {s: 'later', at: 5}), I('C', 3)]))), 'CBA'); // あとで撮るは最後
eq(names(C.queue(D([I('A', 1), I('B', 2), I('C', 3)], {now: 'C'}))), 'CAB'); // 割り込みのあと元の順に戻る
eq(C.last(D([I('A', 1, {s: 'done', at: 1}), I('B', 2, {s: 'later', at: 2}), I('C', 3)])).id, 'B');
const p = D([I('A', 1, {t: '10:00'}), I('B', 2, {t: '12:00'})]);
// 挙式と披露宴で分かれた進行表
const L = s => C.parse(s), W = (...a) => a.reduce((l, s) => C.weave(l, L(s)).list, []), N = l => l.map(i => i.n).join('');
const day = ['10:00 A\nB\n11:30 C\n13:00 G', 'D\n12:00 E\nF\n14:00 H\n00:30 I'];
eq(N(W(...day)), 'ABCDEFGHI'); eq(N(W(day[1], day[0])), 'ABCDEFGHI'); // どちらを先に読んでも同じ
eq(N(W('12:00 C\n10:00 A\nB')), 'ABC'); eq(N(W('10:00 A', 'X\nY')), 'AXY'); eq(N(W('10:00 A\nB', '10:00 C')), 'ABC');
eq(N(W('10:00 A\nB\n11:00 C', '10:00 A\nB\nX\n11:00 C\n12:00 D')), 'ABXCD'); eq(C.weave(L(day[0]), L(day[0])).skip, 4); // 重なった行
eq(N(W('10:00 集合 / 新郎', '10:00 集合 / 新婦', '10:00 集合')), '集合集合'); // メモが違えば別の予定
eq([C.sorted(L('10:00 A\nB\n00:10 C')), C.sorted(L('10:00 A\n9:00 B')), C.sorted([])], [true, false, true]);
eq(C.until(p, '10:00', new Date(2026, 0, 2, 9, 48)), 12); eq(C.until(p, '10:00', new Date(2026, 0, 3)), null);
eq(C.until(p, '00:30', new Date(2026, 0, 2, 23, 30)), 60);
eq([C.rel(65), C.rel(0), C.rel(-8), C.rel(null)], ['あと1時間5分', '予定の時刻', '予定を8分過ぎ', '']);
const a = D([I('A', 1, {u: 5, s: 'done'}), I('B', 2)]), b = D([I('A', 1), I('B', 2, {u: 6, s: 'later'})], {u: 2, title: 'T'}), m = C.merge(a, b);
eq([m.title, m.items.A.s, m.items.B.s], ['T', 'done', 'later']); eq(C.stable(m), C.stable(C.merge(b, a)));
// コピーした一覧は、別の端末に同じ形で戻せる
const src = [{t: '10:00', n: 'メイク(新婦)', m: '控室 / 母', s: 'done'}, {t: '', n: '指輪', m: '', s: 'later'}, {t: '09:00', n: '挙式', m: '', s: ''}];
const pack = h => C.text(D(src.map((i, k) => I('i' + k, k, i)), h));
eq(C.unpack(pack({title: '佐藤様'})), {title: '佐藤様', date: '2026-01-02', items: src}); eq(C.unpack(pack({title: ''})).title, '');
eq(C.unpack('10:00 メイク\n11:00 挙式'), null); eq(C.unpack('2026-01-02\n10:00 メイク'), null); eq(C.unpack(''), null);
console.log('ok shotlist');
