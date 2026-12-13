# 初期設定と公開

## GitHub Pages

1. PowerShell から GitHub CLI を本人のアカウントで認証します。PATH に `gh` がない Windows では、たとえば `& 'C:\Program Files\GitHub CLI\gh.exe' auth status` で確認できます。

   ```powershell
   gh auth login --hostname github.com --web --git-protocol https --scopes workflow
   gh auth status
   ```

2. 公開先の所有者について、既存の公開・非公開リポジトリと Pages サイトの一覧を確認します。Pages のプロジェクトサイトは、所有者が同じ場合に `https://<owner>.github.io` のオリジンを共有します。`/CraftLog/` はブラウザの保存データを隔離する境界になりません。専用の無料 GitHub Organization を割り当てると、既存の個人サイトや他の組織からオリジンを分けられます。その組織の Pages には CraftLog だけを置き、管理権限を本人に限定します。同じオリジンにすでにサイトがある場合は、全サイトと公開権限を確認できるまでフラグを有効にしません。 [GitHub Pages の URL 構造](https://docs.github.com/en/pages/getting-started-with-github-pages/what-is-github-pages)
3. 選んだ所有者に同名リポジトリがないことを確認します。Git のコミット作成者情報も公開されます。本人名やメールを公開したくない場合は、リポジトリ単位で公開用の著者名と GitHub の noreply メールを設定します。`npm run build` と `npm run check:public` を実行し、差分も確認してから新規の公開リポジトリを作成します。

   ```powershell
   gh repo create <owner>/CraftLog --public --source . --remote origin --push
   ```

4. リポジトリの **Settings → Pages → Build and deployment → Source** を **GitHub Actions** にします。オリジンと公開内容の確認が済んだら、リポジトリ変数を設定して初回のワークフローを実行します。

   ```powershell
   gh variable set CRAFTLOG_ORIGIN_VERIFIED --body true
   gh workflow run pages.yml
   gh run list --workflow pages.yml
   ```

5. Actions の GitHub Pages デプロイ結果から URL を開きます。以後は `main` の更新時にテスト・ビルド・公開が実行されます。

## 非公開の Apps Script

1. 本人の Google アカウントで Apps Script の新規プロジェクトを作ります。拡張機能から掲示板に紐づける操作は不要です。
2. `npm run build` を実行します。エディタに `dist-gas/Entry.gs` と `dist-gas/CraftLog.gs` の内容を別ファイルとして貼り付けます。プロジェクトの設定で「マニフェスト ファイルをエディタで表示する」を選び、`dist-gas/appsscript.json` の内容を貼り付けます。`clasp` を使う場合は、本人の認証後に `dist-gas/` を rootDir とするプロジェクトにアップロードできます。`.clasp.json` は公開対象外です。追加したサービス Drive v3・Sheets v4 がエディタに表示されることを確認します。標準 Cloud プロジェクトを Apps Script に紐づけた場合は、その Cloud プロジェクトでも両 API を有効にします。 [Advanced Drive Service](https://developers.google.com/apps-script/advanced/drive) · [Advanced Sheets Service](https://developers.google.com/apps-script/advanced/sheets)
3. 作成済みの専用表と保存フォルダを使う場合は、スクリプト プロパティに `PREPARED_DATASET_ID`、`REPORTS_FOLDER_ID`、`BACKUPS_FOLDER_ID` を設定します。専用表の URL の `/d/` と次の `/` の間がスプレッドシート ID です。
4. 本人のアカウントで `setupCraftLog` を実行し、Apps Script の権限を許可します。専用表が設定されている場合は本人情報を登録します。未設定の場合は、マイドライブに専用表とレポート・バックアップのフォルダを作成します。実行ログで専用表を開き、すべて本人所有かつ「制限付き」になっていることを確認します。
5. まずテスト用の別掲示板で連携を設定します。読み取り確認のあと、`installCraftLogTriggers` を本人が実行します。Apps Script の **トリガー** で `runCraftLogWorker` が登録されていることを確認します。クラウドの処理は15分間隔で、週次・月次の境界を検出します。 [インストール可能なトリガー](https://developers.google.com/apps-script/guides/triggers/installable)

## Google Cloud とログイン

1. 本人の Google アカウントで Google Cloud の専用プロジェクトを作り、**Google Sheets API・Google Drive API・Google Picker API** を有効にします。課金アカウントを接続する必要はありません。
2. Google Auth Platform の新規設定では **Personal mode の初期設定** を開き、本人のみのアプリとして設定します。規約への同意は本人が行います。画面の都合で External / Testing を使用する場合は、本人のみをテストユーザーに追加します。テストユーザーの認可は同意から7日で失効します。Apps Script の定期実行は別にセットアップします。 [Personal mode の初期設定](https://support.google.com/cloud/answer/15544987#personal-mode)
3. **データアクセス** で `openid`、`email`、`https://www.googleapis.com/auth/drive.file` を指定します。**クライアント** で種類を「ウェブ アプリケーション」とし、承認済みの JavaScript 生成元に公開 URL のオリジンだけを追加します。例は `https://your-craftlog-owner.github.io` です。`/CraftLog/` は入力しません。ローカル実機確認をするときは利用するオリジンも登録します。ログインは GIS のポップアップを使います。 [GIS トークンモデル](https://developers.google.com/identity/oauth2/web/guides/use-token-model)
4. API キーは Picker 用にブラウザキーを一つ作ります。API 制限で Google Picker API を選び、ウェブサイト制限に公開オリジンの `/*` と `https://docs.google.com/*` を追加します。同じ Cloud プロジェクトの **プロジェクト番号** も控えます。クライアントシークレットはサーバー用で、CraftLog の初期設定には入力しません。 [Picker の設定](https://developers.google.com/workspace/drive/picker/guides/web-picker)
5. 公開ページのログイン画面に、本人のメール、CraftLog 専用表の ID、ウェブクライアント ID、Cloud プロジェクト番号、ブラウザキーを入力します。Google で本人を選択し、Picker が表示されたら手順で準備した **制作実績用の専用表だけ** を選びます。スマホでは [QRコードで接続設定を引き継ぐ](operations.md#スマホに接続設定を引き継ぐ) と5項目の入力を省けます。Google の本人確認は端末ごとに行います。

## 既存掲示板の接続

Apps Script の **プロジェクトの設定 → スクリプト プロパティ** に、本人だけがアクセスできるよう値を入力します。実際のファイル ID、タブ、列、資料リンクを GitHub に置かないでください。

| プロパティ | 入力 |
| --- | --- |
| `BOARD_ID` | 制作依頼掲示板の ID。CraftLog 専用表と別ファイル |
| `BOARD_MAPPING` | 下記の形式で、掲示板の見出しと状態を対応づけた JSON |
| `BOARD_WRITE_APPROVED` | 書き戻しを承認済みの場合だけ `yes` |
| `BOARD_TOTALS_TAB` と `BOARD_TOTALS_GID` | 承認済みの専用実績タブ名と、そのタブの URL の `gid` |

以下は架空の見出しと状態を使った例です。

```json
{
  "tab": "制作リスト",
  "headerRow": 1,
  "numericUnit": "hours",
  "fields": {
    "number": "番号",
    "name": "タイトル",
    "status": "受付状況",
    "estimate": "予定時間",
    "brief": "関連資料"
  },
  "statuses": {
    "active": ["制作中"],
    "paused": ["募集中", "保留"],
    "completed": ["完了"],
    "excluded": ["除外"]
  }
}
```

- 専用表 `BoardRegistry` に表示番号の控え、固定案件 ID、`craft` または `digital`、工程 JSON、`取込`、照合キーを記入します。固定案件 ID と工程 ID は半角英数・ハイフン・アンダースコアで作成し、名前や番号の変更時も維持します。工程 JSON の例は `[{"id":"draft","name":"下描き","estimate":{"min":900,"max":1800}},{"id":"finish","name":"仕上げ","estimate":null}]` です。見積もりの数値は秒です。
- 既定の照合キーは依頼書リンク内のファイル ID です。安定した独立の列があれば `fields.anchor` に見出しを指定し、その列の値を対照表に記入します。依頼書そのものを差し替えた場合は、同一案件であることを確認して照合キーだけ更新します。依頼書や固定列のない行は、固定キーの付与を承認するまで保留します。
- `refreshCraftLogBoard` を手動実行し、専用表の `Catalog` とアプリの案件一覧を確認します。未定義状態は保留、読めない見積もりは未設定となります。エラー履歴に件数が出ます。
- 書き戻しを行うには、掲示板に空の専用タブを1枚追加する承認を得た上で、新規タブの1行目に `固定案件ID`、`表示案件番号`、`固定工程ID`、`実績秒` を順番どおりに作ります。案件合計は工程 ID の空欄行、工程合計は ID のある行で確認できます。タブは CraftLog 専用にし、数式や別用途のデータを置かないでください。既存画面に累計を表示したい場合は、現行数式への影響を確認してから別途合意します。

## 初回の動作確認

1. テスト用掲示板から取得できる案件でタイマーを開始・終了します。作業履歴と専用表の `Events` に反映されたことを確認します。
2. Apps Script の `runCraftLogWorker` を実行し、`Actuals`、`Jobs`、Drive のレポートとバックアップを確認します。アプリの同期を実行すると処理結果を表示できます。
3. 本番の案件を渡す前に、検証記録の実機・本人権限の確認手順を実施します。
