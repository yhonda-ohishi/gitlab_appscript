# GitLab Issue - Google Spreadsheet 連携ツール

GitLabのIssueをGoogle Spreadsheetに自動同期するGoogle Apps Scriptツールです。

## 機能概要

### 主な機能
- 📊 GitLabのIssue（open/closed）をSpreadsheetに自動同期
- 🔄 差分更新（前回以降に更新されたIssueのみ取得）
- 🌿 ブランチのコミット情報を自動取得
- 🔗 Merge Request情報の取得（URL、状態）
- 📈 コミットメッセージから進捗率を自動抽出
- ⚡ パフォーマンス最適化（Issue IDマッピング、closedスキップ）

### 同期される情報
- **Issue基本情報**: ID, タイトル, 状態, 作成者, アサイン先, 作成日時, 更新日時
- **カスタムフィールド**: 区分, 修正内容, 詳細, 仕様書リンク, チェックリストリンク
- **ブランチ情報**: ブランチ名, URL, 最新コミット, コミット日時, マージ状態
- **MR情報**: MR URL, MR状態（opened, closed, locked, merged）
- **進捗情報**: Issue説明文またはコミットメッセージから抽出

## セットアップ

### 1. ファイル構成
```
c:\js\gitlab_appscript\
├── app_script.js      # メインスクリプト
├── config.js          # 設定ファイル
├── plan.md           # 実装計画
└── README.md         # このファイル
```

### 2. Google Apps Scriptへのデプロイ

#### clasp を使う場合（推奨）
```bash
# claspのインストール
npm install -g @google/clasp

# ログイン
clasp login

# 新規プロジェクト作成
clasp create --type standalone --title "GitLab Spreadsheet連携"

# ファイルをpush
clasp push
```

#### 手動でコピーする場合
1. Google Spreadsheetを開く
2. `拡張機能` → `Apps Script` を選択
3. `app_script.js` の内容をコピー&ペースト
4. 新しいファイルを追加して `config.js` の内容をコピー&ペースト

### 3. 設定ファイル（config.js）の編集

```javascript
const CONFIG = {
  GITLAB_TOKEN: 'glpat-xxxxxxxxxxxxx',  // 自分のTokenに変更
  PROJECT_ID: '12345',                   // 自分のProject IDに変更
  GITLAB_URL: 'https://gitlab.example.com/api/v4',
  SHEET_NAME: 'Sheet1',                  // 対象シート名
  HEADER_ROW: 1                          // ヘッダー行番号
};
```

#### GitLab Tokenの取得方法
1. GitLabにログイン
2. `Settings` → `Access Tokens` を開く
3. `Add new token` をクリック
4. スコープで `api`, `read_api`, `read_repository` を選択
5. トークンを生成してコピー

#### Project IDの確認方法
1. GitLabでプロジェクトを開く
2. `Settings` → `General` を開く
3. "Project ID" が表示されている

### 4. 列マッピング（config.js）の設定

```javascript
const COLUMN_MAPPING = {
  'iid': 'A',           // Issue ID（必須）
  'title': 'B',         // Title
  'state': 'C',         // State（必須）
  'updatedAt': 'J',     // Updated At（必須）
  // ... 他の列
};
```

**必須列**:
- `iid`: Issue ID
- `state`: 状態（opened/closed）
- `updatedAt`: 更新日時（差分更新に使用）

### 5. スプレッドシートの準備

ヘッダー行（通常は1行目）に以下のような列名を設定:

| A | B | C | D | E | ... |
|---|---|---|---|---|-----|
| No. | Title | State | 区分 | PG修正内容 | ... |

## 使い方

### メニューからの実行

1. Spreadsheetを開く
2. `GitLab連携` メニューが表示される（表示されない場合は再読み込み）
3. `🔄 Issueを同期` をクリック

### 初回実行

初回は全Issueを取得します（`updated_after` パラメータなし）。

### 2回目以降の実行

**openなIssueの中で最も古いupdatedAt** 以降に更新されたIssueのみを取得します。

これにより:
- openなIssueが更新漏れすることを防ぐ
- closedになったIssueの最終状態も確実に取得

### 全件再取得

バグ等で全件再取得が必要な場合:
1. スプレッドシートの `updatedAt` 列のデータを全削除
2. 同期を実行

## GitLab Issue の説明文フォーマット

カスタムフィールドや進捗を自動抽出するために、以下の形式で記述してください:

```markdown
## 分類
バグ修正

## 修正内容
ログイン画面のエラー修正

## 詳細
- [仕様書](https://docs.google.com/document/d/xxxxx)
- [チェックリスト](https://docs.google.com/spreadsheets/d/xxxxx)

## 進捗
80%

## branch
feature/fix-login
```

### 抽出される項目
- `## 分類` → category
- `## 修正内容` → fixContent
- `## 詳細` → detail（100文字で切り詰め）
- `[仕様書](url)` → specLink
- `[チェックリスト](url)` → checklistLink
- `## 進捗` → progress
- `## branch` → branchName

## 進捗率の抽出ルール

### 1. Issueの説明文から
```markdown
## 進捗
80%
```

### 2. コミットメッセージから
```
#123 修正完了 80%
```

**ルール**:
- Issue番号（`#123`）の後に進捗率（`0-100%`）を記載
- 複数ある場合は最後の値を使用
- 例: `#123 前回50%、今回80%` → 80% が抽出される

## ブランチの自動検出

以下のパターンでブランチを自動検出します:

1. ブランチ名に `#123` が含まれる
2. ブランチ名に `123-` が含まれる（例: `123-fix-login`）
3. Issue descriptionの `## branch` に明記されている

## Merge Request情報の取得

ブランチが検出された場合、そのブランチの `source_branch` を持つMRを自動検索します。

**取得情報**:
- MR URL
- MR状態（opened, closed, locked, merged）

## トラブルシューティング

### 同期が実行されない

1. `実行ログ` を確認（Apps Scriptエディタ → 実行数）
2. エラーメッセージを確認

### Tokenエラー

```
Token/PROJECT_IDが未設定です。
```

→ `config.js` の `GITLAB_TOKEN` と `PROJECT_ID` を確認

### シートが見つからない

```
シート "Sheet1" が見つかりません。
```

→ `config.js` の `SHEET_NAME` を確認

### 列が見つからない

```
ID列が見つかりません。
```

→ `config.js` の `COLUMN_MAPPING` で `iid`, `state`, `updatedAt` が設定されているか確認

### デバッグ関数

Apps Scriptエディタで以下の関数を実行:

- `checkHeaders()`: 列マッピングの状態を確認
- `troubleshoot()`: Token・Project ID・シートの疎通確認
- `listMyProjects()`: アクセス可能なプロジェクト一覧
- `showDescriptionTemplate()`: Issue descriptionのテンプレート表示
- `testProgressExtraction()`: 進捗抽出ロジックのテスト

## 技術仕様

### データ保存
- 設定: `PropertiesService.getScriptProperties()`
- 保存キー: `GITLAB_CONFIG`

### API制限対策
- ページネーション対応（最大20ページ、1ページ100件）
- リクエスト間に200msの待機時間

### パフォーマンス最適化
- **Issue IDマッピング**: `Map` を使ってO(1)で行検索
- **差分更新**: `updated_after` パラメータで必要なIssueのみ取得
- **closedスキップ**: 既にclosedのIssueは処理をスキップ

### 同期処理フロー
1. スプレッドシートからopenなIssueの最古updatedAtを取得
2. GitLabから `state=all&updated_after={日時}` でIssueを取得
3. ブランチ一覧を取得
4. 各Issueについて:
   - ブランチを検索
   - コミット情報を取得
   - MR情報を取得
   - 進捗率を抽出
5. スプレッドシートの既存行を更新

## 列マッピング一覧

| 内部キー | デフォルト列名 | 説明 | 必須 |
|---------|--------------|------|-----|
| iid | A | Issue ID | ✅ |
| title | B | Issueタイトル | |
| state | C | 状態（opened/closed） | ✅ |
| category | D | 区分 | |
| fixContent | E | PG修正内容 | |
| detail | F | 詳細 | |
| author | G | 作成者 | |
| assignee | H | アサイン先 | |
| createdAt | I | 作成日時 | |
| updatedAt | J | 更新日時 | ✅ |
| branch | K | ブランチ名 | |
| lastCommitMessage | L | 最新コミットメッセージ | |
| commitSha | M | コミットSHA | |
| commitDate | N | コミット日時 | |
| progress | O | 進捗率 | |
| specLink | P | 仕様書リンク | |
| checklistLink | Q | チェックリストリンク | |
| branchUrl | R | ブランチURL | |
| merged | S | マージ済み（Yes/No） | |
| mergeRequestUrl | T | MR URL | |
| mergeRequestState | U | MR状態 | |
| issueUrl | V | Issue URL | |
| executionTime | W | 同期実行日時 | |

## 更新履歴

### 2025-10-07
- `menuSyncIssues()` ラッパー関数を削除
- メニューから `syncOpenIssuesWithBranchCommits` を直接呼び出すように変更

### 2025-10-06
- Merge Request情報の取得機能を追加（URL、状態）
- 差分更新ロジックを改善（openなIssueの最古updatedAtを基準に）
- `state=all` で全Issue（open/closed）を取得するように変更
- 既にclosedのIssueをスキップする最適化を追加

### 2025-10-05
- 初回リリース
- Issue同期、ブランチ・コミット情報取得、進捗抽出機能を実装

## ライセンス
このプロジェクトは社内ツールとして開発されています。

## サポート
問題が発生した場合は、開発チームに連絡してください。
