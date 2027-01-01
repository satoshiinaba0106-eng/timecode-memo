// 配布用のファイルを作る。Mac は Apple シリコンと Intel を別々に作る
const builder = require('electron-builder'), prep = require('./prep.js'), {Arch, Platform} = builder;
const P = {darwin: [Platform.MAC, 'dmg', ['arm64', 'x64']], win32: [Platform.WINDOWS, 'nsis', ['x64']], linux: [Platform.LINUX, 'dir', ['x64']]}[process.platform];
(async () => {
  for (const arch of P[2]) { const t = `${process.platform}-${arch}`; await prep(t);
    await builder.build({targets: P[0].createTarget(P[1], Arch[arch]), publish: 'never', config: {
      appId: 'io.github.satoshiinaba0106.cueplayer', productName: 'Cue Player', electronLanguages: ['ja', 'en-US', 'en'], directories: {output: 'dist', buildResources: 'assets'},
      files: ['main.js', 'preload.js', 'ffmpeg.js', 'web/**', '!node_modules/**'], extraResources: [{from: `bin/${t}`, to: 'ffmpeg'}], asar: true, npmRebuild: false, icon: 'assets/icon.png', artifactName: 'CuePlayer-${version}-${os}-${arch}.${ext}',
      fileAssociations: [{ext: 'cueplayer', name: 'Cue Player Project', role: 'Editor'}],
      electronFuses: {runAsNode: false, enableNodeOptionsEnvironmentVariable: false, enableNodeCliInspectArguments: false, onlyLoadAppFromAsar: true},
      // 署名の証明書がないため、Mac は Apple シリコンで起動できる最小限の署名(ad-hoc)だけを付ける
      mac: {category: 'public.app-category.video', identity: '-', hardenedRuntime: false, gatekeeperAssess: false},
      nsis: {oneClick: false, perMachine: false, allowToChangeInstallationDirectory: true, shortcutName: 'キュープレーヤー', installerLanguages: ['ja_JP'], language: '1041'},
    }}); }
})().catch(e => { console.error(e); process.exit(1); });
