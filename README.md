# 収録タイムコードメモ(TCメモ)

1つのソース(`index.html` `core.js` `app.js`)から、Web版・iPhone版・Android版を作る。

## 新しい版を出す
1. `package.json` の `version`、`core.js` の `VERSION`、`ios/App/App.xcodeproj` の `MARKETING_VERSION` を同じ値に上げ、`CHANGELOG.md` に書く
2. `npm ci && npm test && npm run build && npx cap sync`
3. Web版: `dist/web/` の中身を、前回と同じ場所(HTTPS)に置く
4. Android: `cd android && ./gradlew assembleRelease`(ストア用は `bundleRelease`)
5. iPhone: Macで `npx cap open ios` → Signing でチームを選ぶ → Archive

保存データの形を変えるときは、前の版のデータを読めるようにしておくこと。

## 署名鍵
`release.keystore` と `keystore.properties` は公開・コミットしない。Androidの更新版は**同じ鍵**で署名しないと上書きできない。
アプリID `jp.tcmemo.app` は、ストアに出したあとは変えられない。
