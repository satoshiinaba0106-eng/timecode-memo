# 収録タイムコードメモ(TCメモ)

1つのソース(`index.html` `core.js` `app.js`)から、Web版・iPhone版・Android版を作る。

## 新しい版を出す
1. `package.json` の `version`、`core.js` の `VERSION`、`ios/App/App.xcodeproj` の `MARKETING_VERSION` を同じ値に上げ、`CHANGELOG.md` に書く
2. `npm ci && npm test && npm run build && npx cap sync`
3. Web版: `npm run build` で作られる `docs/` をコミットして main に push する(GitHub Pages が公開する)
4. Android: `cd android && ./gradlew assembleRelease`(ストア用は `bundleRelease`)
5. iPhone: Macで `npx cap open ios` → Signing でチームを選ぶ → Archive

保存データの形を変えるときは、前の版のデータを読めるようにしておくこと。

## 署名鍵
`release.keystore` と `keystore.properties` は公開・コミットしない。Androidの更新版は**同じ鍵**で署名しないと上書きできない。
アプリID `jp.tcmemo.app` は、ストアに出したあとは変えられない。

## キュープレーヤー(`player/`)
本番の動画・静止画・音声を順番に出す、PCのChrome/Edge向けの送出ツール。TCメモとは独立していて、公開中の `docs/` には含まれない。
`player/index.html` をそのまま開けば動く。`npm run build:player` で、1ファイルにまとめた `dist/cue-player.html` を作る。

- 素材はコピーせず、元のファイルを読む。並びと設定は端末に自動保存される(`.cueplayer` に書き出しもできる。素材は含まない)
- テロップは映像の上に重ねる別の層。手で出し消しするほか、キューに結び付けて自動で出せる。Excelの表を貼り付けて、まとめて作れる。動きは8種類のプリセットから選ぶ
- リピートはシングル(いまのキュー)とオール(最後まで行ったら先頭へ。読めない素材は飛ばす)
- 再生できるのはブラウザが対応する形式(MP4のH.264、WebMなど)。それ以外(ProRes、WMV、AVI など)は「変換して使う」で MP4 にする。エンジン(ffmpeg の wasm 版、GPL)は同梱せず、初回だけ jsDelivr / unpkg から取得し、`convert.js` のハッシュと照合する

### キュープレーヤーのアプリ版(Mac / Windows)

`player/desktop/` が Electron 版。画面はブラウザ版と同じファイルを使う。`player/` を変えてプッシュすると GitHub Actions(`cue-player-app.yml`)が Mac と Windows の実機でテストし、インストーラーを作って実行結果の Artifacts に置く。手元では `cd player/desktop && npm ci && npm start`。

- 署名の証明書がないため、初回の起動時に警告が出る。Developer ID などを用意したら `build.js` の `mac.identity` を変える
- ffmpeg(GPL v3)を別プログラムとして同梱する。ライセンスと入手元はアプリ内の `ffmpeg` フォルダにある
- `core.js` が計算(`test.js` で確認)、`app.js` が送出と画面

## フォント
`fonts/noto-sans-jp.woff2` は Noto Sans JP(SIL OFL 1.1、`fonts/OFL.txt`)を、JIS第1水準とかな・英数に絞ったもの。含まれない字は端末のゴシック体で表示される。
