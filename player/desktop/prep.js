// 画面のファイルを web/ に写し、ffmpeg(GPL)を決まった版だけ取得してハッシュを照合する。引数は「darwin-arm64」など。省くとこの機種
const fs = require('node:fs'), path = require('node:path'), zlib = require('node:zlib'), {createHash} = require('node:crypto');
const BASE = 'https://github.com/eugeneware/ffmpeg-static/releases/download/b6.1.1/';
const SHA = {
  'darwin-arm64': 'a90e3db6a3fd35f6074b013f948b1aa45b31c6375489d39e572bea3f18336584', 'darwin-x64': 'ebdddc936f61e14049a2d4b549a412b8a40deeff6540e58a9f2a2da9e6b18894',
  'win32-x64': '04e1307997530f9cf2fe35cba2ca7e8875ca91da02f89d6c7243df819c94ad00', 'linux-x64': 'e7e7fb30477f717e6f55f9180a70386c62677ef8a4d4d1a5d948f4098aa3eb99'};
const sha = b => createHash('sha256').update(b).digest('hex');
async function prep(t) {
  const web = path.join(__dirname, 'web'); fs.mkdirSync(web, {recursive: true});
  for (const f of ['index.html', 'core.js', 'convert.js', 'app.js']) fs.copyFileSync(path.join(__dirname, '..', f), path.join(web, f));
  if (!SHA[t]) throw Error(`${t} 用の ffmpeg がありません`);
  const dir = path.join(__dirname, 'bin', t), exe = path.join(dir, t.startsWith('win') ? 'ffmpeg.exe' : 'ffmpeg');
  if (fs.existsSync(exe) && sha(fs.readFileSync(exe)) === SHA[t]) return;
  const get = async f => { const r = await fetch(BASE + f); if (!r.ok) throw Error(`${f}: ${r.status}`); return Buffer.from(await r.arrayBuffer()); };
  const b = zlib.gunzipSync(await get(`ffmpeg-${t}.gz`)); if (sha(b) !== SHA[t]) throw Error('ffmpeg のハッシュが合いません');
  fs.mkdirSync(dir, {recursive: true}); fs.writeFileSync(exe, b, {mode: 0o755});
  fs.writeFileSync(path.join(dir, 'LICENSE.txt'), await get(`${t}.LICENSE`)); fs.writeFileSync(path.join(dir, 'README.txt'), await get(`${t}.README`));
}
module.exports = prep;
if (require.main === module) prep(process.argv[2] || `${process.platform}-${process.arch}`).catch(e => { console.error(e.message); process.exit(1); });
