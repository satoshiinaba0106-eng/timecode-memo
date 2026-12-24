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

## フォント
`fonts/noto-sans-jp.woff2` は Noto Sans JP(SIL OFL 1.1、`fonts/OFL.txt`)を、JIS第1水準とかな・英数に絞ったもの。含まれない字は端末のゴシック体で表示される。

## 撮影進行メモ(`shotlist/`)
結婚式などの撮影で、撮る順番を管理するスマホ縦画面の別アプリ。同じソースから2つの版を出す。iPhone/Androidアプリ版には含まれない。

- **claude.ai 版**: スクショをClaudeが読み取る。端末間で同期する
- **ホーム画面版**: 圏外でも開ける。`npm run build` が `docs/shotlist/` に作り、main に入ると GitHub Pages の `/shotlist/` で公開される。スクショの読み取りはできず、claude.ai 版の「一覧をコピー」を貼り付けて移す

claude.ai 版について:

- `index.html`(画面)と `core.js`(順番・読み取りの処理)を、claude.ai のアーティファクトとして公開して使う
- 必要な機能の宣言: `db`(端末間の同期)、`user`、`sample: {images: true}`(スクショの読み取り)、`ui: {claims: "all"}`
- アイコンを作り直すとき: `node shotlist/icons.js`
