// ==============================================
// GitLab Issue と Google Spreadsheet 連携
// ==============================================

/**
 * スプレッドシートを開いたときに自動実行される関数
 * 「GitLab連携」メニューをシート上部に追加する
 */
function onOpen() {
  const ui = SpreadsheetApp.getUi();
  ui.createMenu("GitLab連携")
    .addItem("🔄 Issueを同期", "syncOpenIssuesWithBranchCommits")
    .addToUi(); // メニューをUIに追加
}

/**
 * 列名（A, B, C...）を列番号（1, 2, 3...）に変換する関数
 *
 * @param {string|number} column - 列名（例: "A", "AB"）または列番号
 * @returns {number|null} - 列番号（1始まり）、変換失敗時はnull
 *
 * 例:
 *   columnToIndex("A")  => 1
 *   columnToIndex("Z")  => 26
 *   columnToIndex("AA") => 27
 *   columnToIndex(5)    => 5
 */
function columnToIndex(column) {
  if (!column) return null;

  // 既に数値の場合はそのまま返す
  if (typeof column === "number") return column;

  // 文字列の場合（"A", "B", "AA"など）
  if (typeof column === "string") {
    const col = column.trim().toUpperCase();
    // A-Z のみで構成されているかチェック
    if (/^[A-Z]+$/.test(col)) {
      let result = 0;
      // 26進数として計算（A=1, B=2, ..., Z=26, AA=27）
      for (let i = 0; i < col.length; i++) {
        result = result * 26 + (col.charCodeAt(i) - 64);
      }
      return result;
    }
  }

  return null;
}

/**
 * config.gsで定義されたCOLUMN_MAPPINGから列番号マッピングを生成
 *
 * @returns {Object} - 内部キー（iid, title等）と列番号のマッピング
 *
 * 例:
 *   { iid: 1, title: 2, state: 3, ... }
 */
function getSheetColumnMapping() {
  const mapping = {};

  Logger.log("=== getSheetColumnMapping ===");
  Logger.log("列マッピング設定:");

  // COLUMN_MAPPINGの各項目を処理
  Object.keys(COLUMN_MAPPING).forEach((internalKey) => {
    const columnSpec = COLUMN_MAPPING[internalKey];

    // 空の列名はスキップ
    if (!columnSpec || columnSpec.trim() === "") {
      Logger.log(`  ⏭ スキップ: "${internalKey}" - 列名が空`);
      return;
    }

    // 列名を列番号に変換
    const colIndex = columnToIndex(columnSpec);
    if (colIndex) {
      mapping[internalKey] = colIndex;
      Logger.log(`  ✅ "${internalKey}" → 列 ${columnSpec} (${colIndex})`);
    } else {
      Logger.log(`  ❌ "${internalKey}" → "${columnSpec}" は無効な列指定`);
    }
  });

  Logger.log("列マッピング結果: " + JSON.stringify(mapping));
  return mapping;
}

/**
 * メイン処理: GitLabのopenなissueを取得してスプレッドシートに同期
 *
 * 処理の流れ:
 * 1. GitLabからopenなissueとbranchを取得
 * 2. issueとbranchを紐付けてコミット情報を取得
 * 3. スプレッドシートの既存行を更新（新規追加はしない）
 * 4. GitLabでcloseされたissueをシート上でもcloseに更新
 */
function syncOpenIssuesWithBranchCommits() {
  // config.gsから設定を読み込み
  const GITLAB_TOKEN = CONFIG.GITLAB_TOKEN;
  const PROJECT_ID = CONFIG.PROJECT_ID;
  const GITLAB_URL = CONFIG.GITLAB_URL;
  const SHEET_NAME = CONFIG.SHEET_NAME;
  const HEADER_ROW = CONFIG.HEADER_ROW;

  // 必須設定のチェック
  if (!GITLAB_TOKEN || !PROJECT_ID)
    throw new Error("Token/PROJECT_IDが未設定です。");

  // スプレッドシートの取得
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const sheet = ss.getSheetByName(SHEET_NAME);
  if (!sheet) throw new Error(`シート "${SHEET_NAME}" が見つかりません。`);

  Logger.log(`=== 同期開始 ===`);
  Logger.log(`シート: ${SHEET_NAME}`);
  Logger.log(`ヘッダー行: ${HEADER_ROW}`);

  // GitLab API認証用オプション
  const options = { method: "get", headers: { "PRIVATE-TOKEN": GITLAB_TOKEN } };
  const executionTime = new Date();

  // 列マッピングの取得（内部キー → 列番号）
  const columnMap = getSheetColumnMapping();
  if (!columnMap.iid)
    throw new Error(
      "ID列が見つかりません。COLUMN_MAPPINGで iid を設定してください。"
    );
  if (!columnMap.state)
    throw new Error(
      "State列が見つかりません。COLUMN_MAPPINGで state を設定してください。"
    );
  if (!columnMap.updatedAt)
    throw new Error(
      "UpdatedAt列が見つかりません。COLUMN_MAPPINGで updatedAt を設定してください。"
    );

  // --- Step 1: スプレッドシートから最新のupdatedAt日時を取得 ---
  const latestUpdatedAt = getLatestUpdatedAt(sheet, columnMap, HEADER_ROW);
  if (latestUpdatedAt) {
    Logger.log(`最新の更新日時: ${latestUpdatedAt}`);
    Logger.log(`${latestUpdatedAt} 以降に更新されたissueのみ取得します`);
  } else {
    Logger.log('初回実行: 全issueを取得します');
  }

  // --- Step 2: GitLabから更新されたissueを取得（open/closed両方） ---
  Logger.log("=== issueを取得中 ===");
  let issuesUrl = `${GITLAB_URL}/projects/${encodeURIComponent(
    PROJECT_ID
  )}/issues?state=all`;

  // 差分更新: 前回以降に更新されたissueのみ取得
  if (latestUpdatedAt) {
    issuesUrl += `&updated_after=${latestUpdatedAt.toISOString()}`;
  }

  const allIssues = fetchAllPages(issuesUrl, options);
  Logger.log(`取得したissue数: ${allIssues.length}`);

  // --- Step 3: プロジェクト情報を取得（ブランチURL構築用） ---
  const projectUrl = `${GITLAB_URL}/projects/${encodeURIComponent(PROJECT_ID)}`;
  const projectResponse = UrlFetchApp.fetch(projectUrl, options);
  const project = JSON.parse(projectResponse.getContentText());
  const projectWebUrl = project.web_url;
  Logger.log(`プロジェクトURL: ${projectWebUrl}`);

  // --- Step 4: GitLabから全branchを取得 ---
  Logger.log("=== branchを取得中 ===");
  const branchesUrl = `${GITLAB_URL}/projects/${encodeURIComponent(
    PROJECT_ID
  )}/repository/branches`;
  const branches = fetchAllPages(branchesUrl, options);
  Logger.log(`取得したbranch数: ${branches.length}`);

  // --- Step 5: スプレッドシートへの書き込み準備 ---
  Logger.log("=== Spreadsheetに書き込み中 ===");

  // 既存行の検索を高速化するため、ID列を一括取得してMapに格納
  // Map: issueId => 行番号
  const issueIdMap = buildIssueIdMap(sheet, columnMap.iid, HEADER_ROW);

  // --- Step 6: 取得したissueを処理（open/closed両方） ---
  if (allIssues.length > 0) {
    Logger.log(`=== ${allIssues.length} 件のissueを処理中 ===`);
    processIssues(
      allIssues,
      sheet,
      issueIdMap,
      branches,
      projectWebUrl,
      columnMap,
      HEADER_ROW,
      executionTime,
      options
    );
  } else {
    Logger.log('更新されたissueはありません');
  }

  Logger.log("✅ 同期が完了しました");
}

/**
 * スプレッドシートからopenなissueの中で最も古いupdatedAt日時を取得
 *
 * @param {Sheet} sheet - 対象シート
 * @param {Object} columnMap - 列マッピング
 * @param {number} headerRow - ヘッダー行番号
 * @returns {Date|null} - openなissueの中で最も古いupdatedAt日時、データがない場合はnull
 *
 * 用途:
 * - 差分更新のため、openなissueの最も古い更新日時を取得
 * - この日時以降に更新されたissue（open/closed両方）をGitLabから取得する
 * - これにより、openなissueが更新漏れすることを防ぐ
 *
 * 再取得方法:
 * - バグ等で全件再取得が必要な場合は、updatedAt列のデータを全削除して実行
 */
function getLatestUpdatedAt(sheet, columnMap, headerRow) {
  const lastRow = sheet.getLastRow();
  if (lastRow <= headerRow) return null; // データ行がない

  const updatedAtCol = columnMap.updatedAt;
  const stateCol = columnMap.state;

  // updatedAt列とstate列を全て取得
  const rowCount = lastRow - headerRow;
  const updatedAtValues = sheet
    .getRange(headerRow + 1, updatedAtCol, rowCount, 1)
    .getValues();
  const stateValues = sheet
    .getRange(headerRow + 1, stateCol, rowCount, 1)
    .getValues();

  // openなissueの中で最も古い日時を探す
  let oldestOpenDate = null;
  for (let i = 0; i < updatedAtValues.length; i++) {
    const updatedAt = updatedAtValues[i][0];
    const state = stateValues[i][0];

    // openなissueのみチェック
    if (state === "opened" && updatedAt instanceof Date) {
      if (!oldestOpenDate || updatedAt < oldestOpenDate) {
        oldestOpenDate = updatedAt;
      }
    }
  }

  return oldestOpenDate;
}

/**
 * issueリストを処理してスプレッドシートに書き込む（共通関数）
 *
 * @param {Array} issues - 処理対象のissueリスト
 * @param {Sheet} sheet - 対象シート
 * @param {Map} issueIdMap - issueId => 行番号のマップ
 * @param {Array} branches - 全branchのリスト
 * @param {string} projectWebUrl - プロジェクトのWeb URL
 * @param {Object} columnMap - 列マッピング
 * @param {number} headerRow - ヘッダー行番号
 * @param {Date} executionTime - 実行日時
 * @param {Object} options - GitLab API認証オプション
 */
function processIssues(
  issues,
  sheet,
  issueIdMap,
  branches,
  projectWebUrl,
  columnMap,
  headerRow,
  executionTime,
  options
) {
  const PROJECT_ID = CONFIG.PROJECT_ID;

  issues.forEach((issue, index) => {
    // シート内の既存行を検索（見つからない場合は -1）
    const rowIndex = issueIdMap.get(issue.iid) || -1;

    // --- 最適化: 既にclosedのissueはスキップ ---
    if (issue.state === "closed" && rowIndex !== -1) {
      const currentState = sheet.getRange(rowIndex, columnMap.state).getValue();
      if (currentState === "closed") {
        Logger.log(`#${issue.iid}: 既にclosed - スキップ`);
        return;
      }
    }

    // issue descriptionから各種フィールドを抽出
    const extractedFields = extractFields(issue.description);

    // branch関連情報の初期化
    let branchName = "";
    let lastCommitMessage = "";
    let lastCommitSha = "";
    let lastCommitDate = "";
    let progress = extractedFields.progress;
    let branchUrl = "";
    let merged = "";

    // --- ブランチの自動検出 ---
    const relatedBranch = branches.find((branch) => {
      const branchNameLower = branch.name.toLowerCase();
      const issueId = issue.iid.toString();
      return (
        branchNameLower.includes(`#${issueId}`) ||
        branchNameLower.includes(`${issueId}-`)
      );
    });

    // MR関連の変数初期化
    let mergeRequestUrl = "";
    let mergeRequestState = "";

    // --- パターン1: 自動検出でブランチが見つかった場合 ---
    if (relatedBranch) {
      branchName = relatedBranch.name;
      branchUrl = `${projectWebUrl}/-/tree/${branchName}?ref_type=heads`;
      merged = relatedBranch.merged ? "Yes" : "No";
      const commit = relatedBranch.commit;
      lastCommitMessage = commit.title;
      lastCommitSha = commit.short_id;
      lastCommitDate = new Date(commit.committed_date);
      const commitProgress = getLatestProgressFromBranch(
        PROJECT_ID,
        branchName,
        issue.iid,
        options
      );
      if (commitProgress && commitProgress.progress !== null)
        progress = commitProgress.progress;

      // branchからMRを検索
      const mrInfo = getMergeRequestByBranch(PROJECT_ID, branchName, options);
      if (mrInfo) {
        mergeRequestUrl = mrInfo.web_url;
        mergeRequestState = mrInfo.state; // opened, closed, locked, merged
      }
    }
    // --- パターン2: issue descriptionにbranch名が明記されている場合 ---
    else if (extractedFields.branchName) {
      branchName = extractedFields.branchName;
      const exactBranch = branches.find((b) => b.name === branchName);
      if (exactBranch) {
        branchUrl = `${projectWebUrl}/-/tree/${branchName}?ref_type=heads`;
        merged = exactBranch.merged ? "Yes" : "No";
        const commit = exactBranch.commit;
        lastCommitMessage = commit.title;
        lastCommitSha = commit.short_id;
        lastCommitDate = new Date(commit.committed_date);
        const commitProgress = getLatestProgressFromBranch(
          PROJECT_ID,
          branchName,
          issue.iid,
          options
        );
        if (commitProgress && commitProgress.progress !== null)
          progress = commitProgress.progress;

        // branchからMRを検索
        const mrInfo = getMergeRequestByBranch(PROJECT_ID, branchName, options);
        if (mrInfo) {
          mergeRequestUrl = mrInfo.web_url;
          mergeRequestState = mrInfo.state;
        }
      }
    }

    // --- データオブジェクトを作成 ---
    const dataObj = {
      iid: issue.iid,
      title: issue.title,
      state: issue.state, // "opened" または "closed"
      category: extractedFields.category,
      fixContent: extractedFields.fixContent,
      detail: extractedFields.detail,
      author: issue.author ? issue.author.name : "",
      assignee:
        issue.assignees && issue.assignees[0]
          ? issue.assignees[0].name
          : "Unassigned",
      createdAt: new Date(issue.created_at),
      updatedAt: new Date(issue.updated_at),
      branch: branchName,
      lastCommitMessage: lastCommitMessage,
      commitSha: lastCommitSha,
      commitDate: lastCommitDate,
      progress: progress !== null ? `${progress}%` : "",
      specLink: extractedFields.specLink,
      checklistLink: extractedFields.checklistLink,
      branchUrl: branchUrl,
      merged: merged,
      mergeRequestUrl: mergeRequestUrl, // MRのURL
      mergeRequestState: mergeRequestState, // MRの状態 (opened, closed, locked, merged)
      issueUrl: issue.web_url,
      executionTime: executionTime,
    };

    writeDataToRow(sheet, rowIndex, dataObj, columnMap, headerRow);
    Logger.log(`[${index + 1}/${issues.length}] 更新: #${issue.iid} (${issue.state})`);
  });
}

/**
 * スプレッドシートの指定行にデータを書き込む
 *
 * @param {Sheet} sheet - 対象シート
 * @param {number} rowIndex - 書き込む行番号（-1の場合は何もしない）
 * @param {Object} dataObj - 書き込むデータ（内部キー: 値 の形式）
 * @param {Object} columnMap - 列マッピング（内部キー: 列番号）
 * @param {number} headerRow - ヘッダー行番号
 *
 * 注意: 既存行のみ更新し、新規行は追加しない（rowIndex === -1の場合）
 */
function writeDataToRow(sheet, rowIndex, dataObj, columnMap, headerRow) {
  // rowIndex === -1 = 既存行が見つからなかった
  // → 新規追加はせずスキップ
  if (rowIndex === -1) {
    Logger.log("警告: 既存行が見つからないため、スキップします");
    return;
  }

  // dataObjの各フィールドをシートに書き込み
  Object.keys(dataObj).forEach((key) => {
    const colIndex = columnMap[key]; // 内部キー（iid, title等）に対応する列番号
    // 列番号が有効な場合のみ書き込む
    if (colIndex && colIndex > 0) {
      sheet.getRange(rowIndex, colIndex).setValue(dataObj[key]);
    }
  });
}

/**
 * シート上のissue IDと行番号のマップを作成（検索の高速化）
 *
 * @param {Sheet} sheet - 対象シート
 * @param {number} idColumn - ID列の列番号
 * @param {number} headerRow - ヘッダー行番号
 * @returns {Map<number, number>} - issueId => 行番号 のMap
 *
 * 目的:
 * - 毎回findRowByIssueId()で検索すると遅いため、事前に全IDを読み込んでMapに格納
 * - O(n)の検索をO(1)に高速化
 */
function buildIssueIdMap(sheet, idColumn, headerRow) {
  const lastRow = sheet.getLastRow();
  if (lastRow <= headerRow) return new Map(); // データ行がない

  // ID列を一括取得
  const ids = sheet
    .getRange(headerRow + 1, idColumn, lastRow - headerRow, 1)
    .getValues();
  const idMap = new Map();

  for (let i = 0; i < ids.length; i++) {
    const sheetId = ids[i][0];

    // 空セルはスキップ
    if (sheetId === "" || sheetId === null || sheetId === undefined) {
      continue;
    }

    try {
      // 文字列でも数値でも対応できるよう、数値化して格納
      const sheetIdNum =
        typeof sheetId === "number" ? sheetId : parseInt(sheetId);

      // 有効な数値の場合のみMapに追加
      if (!isNaN(sheetIdNum)) {
        // キー: issueId, 値: 行番号（1始まり）
        idMap.set(sheetIdNum, i + headerRow + 1);
      }
    } catch (e) {
      // 型変換エラーはスキップ
      continue;
    }
  }

  Logger.log(`buildIssueIdMap: ${idMap.size} 件のIDをマップに格納しました`);
  return idMap;
}

function findRowByIssueId(sheet, issueId, idColumn, headerRow) {
  const lastRow = sheet.getLastRow();
  if (lastRow <= headerRow) return -1;
  const ids = sheet
    .getRange(headerRow + 1, idColumn, lastRow - headerRow, 1)
    .getValues();
  Logger.log(
    `findRowByIssueId: 探しているissueId=${issueId} (型: ${typeof issueId}), idColumn=${idColumn}`
  );

  for (let i = 0; i < ids.length; i++) {
    const sheetId = ids[i][0];

    // 空の値はスキップ
    if (sheetId === "" || sheetId === null || sheetId === undefined) {
      continue;
    }

    try {
      // 型変換して比較（数値と文字列の両方に対応）
      const sheetIdNum =
        typeof sheetId === "number" ? sheetId : parseInt(sheetId);
      const issueIdNum =
        typeof issueId === "number" ? issueId : parseInt(issueId);

      if (i < 3) {
        // 最初の3行だけログ出力
        Logger.log(
          `  行${
            i + headerRow + 1
          }: シートのID="${sheetId}" (型: ${typeof sheetId}) → 数値: ${sheetIdNum}`
        );
      }

      // 型変換後の比較のみ（厳密比較は削除）
      // NaNチェックと、元の値が有効な数値であることを確認
      if (
        !isNaN(sheetIdNum) &&
        !isNaN(issueIdNum) &&
        sheetIdNum === issueIdNum
      ) {
        Logger.log(`  → マッチ！行${i + headerRow + 1}を返す`);
        return i + headerRow + 1;
      }
    } catch (e) {
      // 型変換エラーはスキップ
      continue;
    }
  }

  Logger.log(`  → 見つからず、新規追加（-1を返す）`);
  return -1;
}

/**
 * GitLab issue descriptionから各種フィールドを抽出
 *
 * @param {string} description - GitLab issueのdescription
 * @returns {Object} - 抽出された各フィールド
 *
 * 抽出項目:
 * - ## 分類
 * - ## 修正内容
 * - ## 詳細
 * - ## branch
 * - ## 進捗
 * - [仕様書](url)
 * - [チェックリスト](url)
 *
 * 使い方（issue description例）:
 * ```
 * ## 分類
 * バグ修正
 *
 * ## 修正内容
 * ログイン画面のエラー修正
 *
 * ## 詳細
 * - [仕様書](https://docs.google.com/document/d/xxxxx)
 *
 * ## 進捗
 * 80%
 *
 * ## branch
 * feature/fix-login
 * ```
 */
function extractFields(description) {
  // descriptionがない場合は空オブジェクトを返す
  if (!description)
    return {
      category: "",
      fixContent: "",
      detail: "",
      branchName: "",
      specLink: "",
      checklistLink: "",
      progress: null,
    };

  // 各セクションを正規表現でマッチング
  const categoryMatch = description.match(/##\s*分類\s*\n([^\n#]+)/);
  const fixContentMatch = description.match(/##\s*修正内容\s*\n([^\n#]+)/);
  const detailMatch = description.match(/##\s*詳細\s*\n([\s\S]+?)(?=\n##|$)/);
  const branchMatch = description.match(/##\s*branch\s*\n([^\n#]+)/i);
  const specLinkMatch = description.match(/\[仕様書\]\(([^)]+)\)/);
  const checklistLinkMatch = description.match(/\[チェックリスト\]\(([^)]+)\)/);
  const progressMatch = description.match(/##\s*進捗\s*\n(\d+)%?/);

  return {
    category: categoryMatch ? categoryMatch[1].trim() : "",
    fixContent: fixContentMatch ? fixContentMatch[1].trim() : "",
    detail: detailMatch ? truncateText(detailMatch[1].trim(), 100) : "",
    branchName: branchMatch ? branchMatch[1].trim() : "",
    specLink: specLinkMatch ? specLinkMatch[1] : "",
    checklistLink: checklistLinkMatch ? checklistLinkMatch[1] : "",
    progress: progressMatch ? parseInt(progressMatch[1]) : null,
  };
}

/**
 * コミットメッセージから進捗率を抽出
 *
 * @param {string} message - コミットメッセージ
 * @param {number} issueId - 対象のissue ID
 * @returns {number|null} - 進捗率（0-100）、見つからない場合はnull
 *
 * 例:
 *   "#123 50%" → 50
 *   "#123 前回30%、今回80%" → 80（最後に出現した数値）
 *   "#456 50%" (issueId=123の場合) → null（issueIdが一致しない）
 */
function extractProgressFromCommitMessage(message, issueId) {
  if (!message) return null;

  // issueId が含まれているかチェック（#123の形式、誤マッチ防止で後ろに数字が続かない）
  const issuePattern = new RegExp(`#${issueId}(?![0-9])`, "i");
  if (!issuePattern.test(message)) return null;

  // #123 以降のテキストを取得
  const afterIssue = message.split(new RegExp(`#${issueId}(?![0-9])`, "i"))[1];
  if (!afterIssue) return null;

  // "数値%" のパターンをすべて抽出
  const progressPattern = /(\d+)\s*%/g;
  const matches = [...afterIssue.matchAll(progressPattern)];
  if (matches.length === 0) return null;

  // 最後に出現した進捗率を使用
  const lastMatch = matches[matches.length - 1];
  const progress = parseInt(lastMatch[1]);
  return progress >= 0 && progress <= 100 ? progress : null;
}

/**
 * branchからMerge Requestを検索
 *
 * @param {string} projectId - GitLab project ID
 * @param {string} branchName - ブランチ名
 * @param {Object} options - GitLab API認証オプション
 * @returns {Object|null} - MR情報、見つからない場合はnull
 *
 * 処理内容:
 * 1. source_branchでMRを検索（state=all で open/closed/merged 全て）
 * 2. 最初に見つかったMRを返す
 */
function getMergeRequestByBranch(projectId, branchName, options) {
  const GITLAB_URL = CONFIG.GITLAB_URL;
  try {
    const mrUrl = `${GITLAB_URL}/projects/${encodeURIComponent(
      projectId
    )}/merge_requests?source_branch=${encodeURIComponent(branchName)}&state=all&per_page=1`;
    const response = UrlFetchApp.fetch(mrUrl, options);
    const mrs = JSON.parse(response.getContentText());

    if (mrs.length > 0) {
      Logger.log(`  ✅ Branch "${branchName}" のMRを検出: !${mrs[0].iid}`);
      return mrs[0]; // 最初のMRを返す
    }
    return null;
  } catch (e) {
    Logger.log(`  ❌ Branch "${branchName}" のMR取得エラー: ${e}`);
    return null;
  }
}

/**
 * ブランチの最新コミットから進捗率を抽出
 *
 * @param {string} projectId - GitLab project ID
 * @param {string} branchName - ブランチ名
 * @param {number} issueId - issue ID
 * @param {Object} options - GitLab API認証オプション
 * @returns {Object|null} - 進捗情報、見つからない場合はnull
 *
 * 処理内容:
 * 1. ブランチの最新30件のコミットを取得
 * 2. 各コミットメッセージから "#123 50%" のような進捗記述を探す
 * 3. 見つかった場合、その進捗率とコミット情報を返す
 */
function getLatestProgressFromBranch(projectId, branchName, issueId, options) {
  const GITLAB_URL = CONFIG.GITLAB_URL;
  try {
    // ブランチの最新30件のコミットを取得
    const commitsUrl = `${GITLAB_URL}/projects/${encodeURIComponent(
      projectId
    )}/repository/commits?ref_name=${encodeURIComponent(
      branchName
    )}&per_page=30`;
    const response = UrlFetchApp.fetch(commitsUrl, options);
    const commits = JSON.parse(response.getContentText());

    // 各コミットメッセージから進捗を検索（新しい順）
    for (let i = 0; i < commits.length; i++) {
      const commit = commits[i];
      const progress = extractProgressFromCommitMessage(
        commit.message,
        issueId
      );
      if (progress !== null) {
        Logger.log(`  ✅ Issue #${issueId} の進捗を検出: ${progress}%`);
        return {
          progress: progress,
          lastUpdate: new Date(commit.committed_date),
          commitMessage: commit.title,
          commitSha: commit.short_id,
        };
      }
    }
    return null; // 進捗記述が見つからなかった
  } catch (e) {
    Logger.log(`  ❌ Branch "${branchName}" のcommit取得エラー: ${e}`);
    return null;
  }
}

/**
 * テキストを指定文字数で切り詰める（改行・Markdown記号を除去）
 *
 * @param {string} text - 元のテキスト
 * @param {number} maxLength - 最大文字数
 * @returns {string} - 整形後のテキスト
 */
function truncateText(text, maxLength) {
  if (!text) return "";
  // 改行を空白に、連続空白を1つに、Markdown記号（*`）を除去
  let cleaned = text
    .replace(/\n/g, " ")
    .replace(/\s+/g, " ")
    .replace(/[*`]/g, "")
    .trim();
  return cleaned.length > maxLength
    ? cleaned.substring(0, maxLength) + "..."
    : cleaned;
}

/**
 * GitLab APIのページネーション対応で全データを取得
 *
 * @param {string} baseUrl - 基本URL
 * @param {Object} options - API認証オプション
 * @param {number} maxPages - 最大ページ数（デフォルト20）
 * @returns {Array} - 全データの配列
 *
 * 処理内容:
 * 1. per_page=100 で1ページごとに取得
 * 2. Linkヘッダーに rel="next" があれば次ページを取得
 * 3. データがなくなるか maxPages に達したら終了
 * 4. 各ページ取得後、200msのウェイトを入れてAPI制限対策
 */
function fetchAllPages(baseUrl, options, maxPages = 20) {
  let allData = [];
  let page = 1;
  let hasNextPage = true;
  const separator = baseUrl.includes("?") ? "&" : "?";

  while (hasNextPage && page <= maxPages) {
    const url = `${baseUrl}${separator}per_page=100&page=${page}`;
    Logger.log(`  ページ ${page} を取得中...`);
    try {
      const response = UrlFetchApp.fetch(url, options);
      const data = JSON.parse(response.getContentText());

      if (data.length === 0) {
        hasNextPage = false;
      } else {
        allData = allData.concat(data);
        Logger.log(`    → ${data.length} 件取得（累計: ${allData.length} 件）`);

        // Linkヘッダーで次ページの有無を確認
        const headers = response.getHeaders();
        const linkHeader = headers["Link"] || headers["link"];
        if (linkHeader && linkHeader.includes('rel="next"')) {
          page++;
          hasNextPage = true;
        } else {
          hasNextPage = false;
        }
      }

      // 次ページがある場合は少し待機（API制限対策）
      if (hasNextPage) Utilities.sleep(200);
    } catch (e) {
      Logger.log(`  ❌ ページ ${page} の取得エラー: ${e}`);
      hasNextPage = false;
    }
  }
  return allData;
}

function checkHeaders() {
  const SHEET_NAME = CONFIG.SHEET_NAME;
  const HEADER_ROW = CONFIG.HEADER_ROW;
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const sheet = ss.getSheetByName(SHEET_NAME);
  if (!sheet) {
    Logger.log(`❌ シート "${SHEET_NAME}" が見つかりません`);
    return;
  }
  Logger.log("=== ヘッダー確認 ===");
  Logger.log(`シート名: ${SHEET_NAME}`);
  Logger.log(`ヘッダー行: ${HEADER_ROW}`);
  Logger.log("");
  Logger.log("【1】列マッピング設定:");
  Object.keys(COLUMN_MAPPING).forEach((key) => {
    Logger.log(`  "${key}" → "${COLUMN_MAPPING[key]}"`);
  });
  Logger.log("");
  Logger.log("【2】マッピング結果:");
  const mapping = getSheetColumnMapping();
  if (Object.keys(mapping).length === 0) {
    Logger.log("  ❌ マッチする列が1つもありません！");
  } else {
    Object.keys(mapping).forEach((key) =>
      Logger.log(`  ✅ ${key} → 列${mapping[key]}`)
    );
  }
  if (!mapping.iid) {
    Logger.log("");
    Logger.log("⚠️ ID列が見つかりません！");
    Logger.log("対処法:");
    Logger.log("1. COLUMN_MAPPINGで iid を設定してください");
  }
  Logger.log("");
  Logger.log("=== 確認完了 ===");
}

function troubleshoot() {
  const GITLAB_TOKEN = CONFIG.GITLAB_TOKEN;
  const PROJECT_ID = CONFIG.PROJECT_ID;
  const GITLAB_URL = CONFIG.GITLAB_URL;
  const SHEET_NAME = CONFIG.SHEET_NAME;
  const HEADER_ROW = CONFIG.HEADER_ROW;

  Logger.log("=== 設定確認 ===");
  Logger.log(`GITLAB_URL: ${GITLAB_URL}`);
  Logger.log(`PROJECT_ID: ${PROJECT_ID}`);
  Logger.log(`SHEET_NAME: ${SHEET_NAME}`);
  Logger.log(`HEADER_ROW: ${HEADER_ROW}`);
  Logger.log(`TOKEN: ${GITLAB_TOKEN ? "設定済み" : "未設定"}`);
  Logger.log("");
  if (!GITLAB_TOKEN || !PROJECT_ID) {
    Logger.log("❌ TokenまたはPROJECT_IDが未設定です");
    return;
  }
  const options = {
    method: "get",
    headers: { "PRIVATE-TOKEN": GITLAB_TOKEN },
    muteHttpExceptions: true,
  };
  Logger.log("【1】Token確認");
  try {
    const userUrl = `${GITLAB_URL}/user`;
    const userResponse = UrlFetchApp.fetch(userUrl, options);
    const statusCode = userResponse.getResponseCode();
    if (statusCode === 200) {
      const user = JSON.parse(userResponse.getContentText());
      Logger.log(`✅ Token有効`);
      Logger.log(`  ユーザー名: ${user.username}`);
    } else {
      Logger.log(`❌ Token無効 - ステータス: ${statusCode}`);
      return;
    }
  } catch (e) {
    Logger.log(`❌ Tokenエラー: ${e}`);
    return;
  }
  Logger.log("");
  Logger.log("【2】シート確認");
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const sheet = ss.getSheetByName(SHEET_NAME);
  if (sheet) {
    Logger.log(`✅ シート "${SHEET_NAME}" が存在します`);
    Logger.log(`  最終行: ${sheet.getLastRow()}`);
  } else {
    Logger.log(`❌ シート "${SHEET_NAME}" が見つかりません`);
  }
  Logger.log("");
  Logger.log("=== 診断完了 ===");
}

function listMyProjects() {
  const GITLAB_TOKEN = CONFIG.GITLAB_TOKEN;
  const GITLAB_URL = CONFIG.GITLAB_URL;
  if (!GITLAB_TOKEN) {
    Logger.log("❌ Tokenが未設定です");
    return;
  }
  const options = { method: "get", headers: { "PRIVATE-TOKEN": GITLAB_TOKEN } };
  try {
    const url = `${GITLAB_URL}/projects?membership=true&per_page=50`;
    const response = UrlFetchApp.fetch(url, options);
    const projects = JSON.parse(response.getContentText());
    Logger.log("=== アクセス可能なプロジェクト ===");
    Logger.log(`合計: ${projects.length} 件`);
    projects.forEach((project, index) => {
      Logger.log(`${index + 1}. ${project.name}`);
      Logger.log(`   ID: ${project.id}`);
    });
  } catch (e) {
    Logger.log(`❌ エラー: ${e}`);
  }
}

function showDescriptionTemplate() {
  Logger.log("=== GitLab Issue Description テンプレート ===");
  Logger.log("## 分類");
  Logger.log("バグ修正");
  Logger.log("## 修正内容");
  Logger.log("ログイン画面のエラー修正");
  Logger.log("## 詳細");
  Logger.log("- [仕様書](https://docs.google.com/document/d/xxxxx)");
  Logger.log("## 進捗");
  Logger.log("80%");
  Logger.log("## branch");
  Logger.log("feature/fix-login");
}

function testProgressExtraction() {
  Logger.log("=== 進捗抽出テスト ===");
  const testCases = [
    { message: "#123 80%", issueId: 123, expected: 80 },
    { message: "#123 前回50%、今回80%", issueId: 123, expected: 80 },
    { message: "#456 80%", issueId: 123, expected: null },
  ];
  testCases.forEach((tc, i) => {
    const result = extractProgressFromCommitMessage(tc.message, tc.issueId);
    const pass = result === tc.expected;
    Logger.log(
      `${pass ? "✅" : "❌"} Test ${i + 1}: "${
        tc.message
      }" → ${result} (期待値: ${tc.expected})`
    );
  });
}
