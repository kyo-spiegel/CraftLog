# CraftLog

個人の制作時間を案件・工程ごとに記録する日本語 PWA です。手芸制作とデジタルコンテンツ制作を並行して計測できます。タイマーと未同期データは端末に保存され、同期後は非公開の Google スプレッドシートに集約されます。

| 内容 | 資料 |
| --- | --- |
| GitHub Pages、Google OAuth、Apps Script の設定 | [初期設定と公開](docs/setup.md) |
| タイマー、履歴、分析、レポート、バックアップの使い方 | [操作・保守マニュアル](docs/operations.md) |
| データ構造、同期、セキュリティ、設計判断 | [システム設計](docs/design.md) |
| 自動テストと実機の確認手順 | [検証記録](docs/verification.md) |

## 開発

Node.js 22.12 以降を使用します。

```powershell
npm ci
npm test
npm run build
npm run check:public
npm run preview
```

ビルドしたアプリは `http://localhost:4173/CraftLog/` で開けます。テストには架空の案件データと模擬 Google API を使います。ブラウザテストはビルド後に `npm run test:browser` で実行します。既定で Windows の Microsoft Edge に対応します。他の環境では `npx playwright install chromium` を実行してください。

- `dist/` は GitHub Pages 公開用です。
- `dist-gas/` は所有者が非公開の Apps Script プロジェクトに設置するファイルです。
