# GitLab Issue - Google Spreadsheet 連携ツール 実装計画

## 概要
GitLabのIssue情報をGoogle Spreadsheetに自動同期し、ブランチ・コミット・MR情報も一緒に取得・更新するツール。

## 主要機能

### 1. Issue同期
- **state=all** で全Issue（open/closed）を取得
- **差分更新**: `updated_after` パラメータで前回以降の更新のみ取得
- 既にclosedのIssueはスキップして効率化

### 2. 差分更新の仕組み
**基準日時の選定**:
- スプレッドシート上の **openなIssueの中で最も古いupdatedAt** を取得
- この日時以降に更新されたIssue（open/closed問わず）をGitLabから取得

**理由**:
- openなIssueが更新漏れするのを防ぐ
- closedになったIssueの最終状態も確実に取得

**再取得方法**:
- バグ等で全件再取得が必要な場合は、updatedAt列を全削除して実行

### 3. ブランチとコミット情報
**ブランチの自動検出**:
- Issue番号を含むブランチ名を自動検出（`#123` or `123-`）
- Issue descriptionに明記されたブランチ名も対応

**取得情報**:
- ブランチ名、ブランチURL
- 最新コミットメッセージ、SHA、日時
- マージ状態（merged: Yes/No）

### 4. Merge Request情報
**MR検索**:
- `source_branch` パラメータでブランチからMRを検索
- `state=all` で open/closed/locked/merged 全て取得

**取得情報**:
- Merge Request URL
- Merge Request State（opened, closed, locked, merged）

### 5. 進捗率抽出
**抽出元**:
1. Issue descriptionの `## 進捗` セクション
2. コミットメッセージ（例: `#123 50%`）

**ロジック**:
- Issue番号とのマッチングで誤検出を防止
- 複数の進捗記述がある場合は最後の値を使用
- 0-100の範囲内であることを検証

### 6. カスタムフィールド抽出
Issue descriptionから以下を抽出:
- 分類（`## 分類`）
- 修正内容（`## 修正内容`）
- 詳細（`## 詳細`）
- 仕様書リンク（`[仕様書](url)`）
- チェックリストリンク（`[チェックリスト](url)`）

## データフロー

### 同期処理の流れ
1. **初期化**
   - config.jsから設定読み込み
   - 列マッピングを生成

2. **差分更新の基準日時取得**
   - スプレッドシートのopenなIssueの最も古いupdatedAtを取得

3. **GitLabからデータ取得**
   - Issues: `state=all&updated_after={基準日時}`
   - Branches: 全ブランチ取得
   - Project情報: ブランチURL構築用

4. **Issue処理**
   - 各Issueについてブランチを検索
   - ブランチが見つかったらコミット情報とMR情報を取得
   - 進捗率を抽出（description or コミット）

5. **スプレッドシート更新**
   - 既存行のみ更新（新規追加はしない）
   - 既にclosedのIssueはスキップ

## ファイル構成

```
c:\js\gitlab_appscript\
├── app_script.js      # メインスクリプト
├── config.js          # 設定ファイル（TOKEN, PROJECT_ID, 列マッピング）
├── plan.md           # このファイル（実装計画）
└── README.md         # 使い方・セットアップ手順
```

## 設定ファイル（config.js）

### CONFIG
- `GITLAB_TOKEN`: GitLab Personal Access Token
- `PROJECT_ID`: プロジェクトID
- `GITLAB_URL`: GitLab API URL
- `SHEET_NAME`: 対象シート名
- `HEADER_ROW`: ヘッダー行番号

### COLUMN_MAPPING
内部キー → シート列名のマッピング（A, B, C... 形式）

**必須列**:
- `iid`: Issue ID
- `state`: 状態（opened/closed）
- `updatedAt`: 更新日時（差分更新に使用）

**その他の列**:
- `title`, `author`, `assignee`, `createdAt`
- `category`, `fixContent`, `detail`（カスタムフィールド）
- `branch`, `lastCommitMessage`, `commitSha`, `commitDate`, `branchUrl`, `merged`
- `mergeRequestUrl`, `mergeRequestState`
- `progress`, `specLink`, `checklistLink`
- `issueUrl`, `executionTime`

## 主要関数

### メイン処理
- `syncOpenIssuesWithBranchCommits()`: 同期のエントリーポイント
- `processIssues()`: Issue配列を処理してスプレッドシートに書き込み

### データ取得
- `fetchAllPages()`: GitLab APIのページネーション対応
- `getMergeRequestByBranch()`: ブランチからMRを検索
- `getLatestProgressFromBranch()`: ブランチの最新コミットから進捗抽出

### スプレッドシート操作
- `getSheetColumnMapping()`: 列マッピングから列番号を取得
- `writeDataToRow()`: データをスプレッドシートに書き込み
- `buildIssueIdMap()`: Issue ID → 行番号のMap作成（検索高速化）
- `getLatestUpdatedAt()`: openなIssueの最古updatedAt取得

### データ抽出
- `extractFields()`: Issue descriptionからカスタムフィールド抽出
- `extractProgressFromCommitMessage()`: コミットメッセージから進捗抽出

### ユーティリティ
- `columnToIndex()`: 列名（A, B...）を列番号に変換
- `truncateText()`: テキストを指定文字数で切り詰め

## 技術的な工夫

### 1. パフォーマンス最適化
- **Issue IDマッピング**: O(n)の検索をO(1)に高速化
- **差分更新**: 全Issueではなく更新されたもののみ取得
- **closedスキップ**: 既にclosedのIssueは処理をスキップ

### 2. API制限対策
- ページ取得後に200msのウェイト
- 最大20ページに制限

### 3. エラーハンドリング
- MR取得失敗時もエラーで止まらず継続
- コミット取得失敗時もログに記録して継続

### 4. 正確なデータ取得
- Issue番号マッチングで誤検出を防止（`#123` の後ろに数字が続かない）
- ブランチ名の大文字小文字を区別しない検索

## メニュー構成

### onOpen()
スプレッドシート起動時に「GitLab連携」メニューを追加

**メニュー項目**:
- `🔄 Issueを同期`: `syncOpenIssuesWithBranchCommits` を直接実行

## デバッグ・トラブルシューティング

### デバッグ関数
- `checkHeaders()`: ヘッダーと列マッピングの確認
- `troubleshoot()`: Token・Project ID・シートの疎通確認
- `listMyProjects()`: アクセス可能なプロジェクト一覧
- `showDescriptionTemplate()`: Issue description のテンプレート表示
- `testProgressExtraction()`: 進捗抽出ロジックのテスト

## 今後の改善案
- [ ] MRのマージ日時も取得
- [ ] MRの承認者情報も取得
- [ ] パイプライン状態の取得
- [ ] ラベル情報の取得
- [ ] マイルストーン情報の取得
- [ ] 複数プロジェクトの同時同期
- [ ] 同期履歴の記録
- [ ] エラー通知機能（メール等）
