// ==============================================
// GitLab Issue と Google Spreadsheet 連携
// ==============================================

function setGitLabToken() {
  const GITLAB_TOKEN = 'glpat-xxxxxxxxxxxxx';
  const PROJECT_ID = '12345';
  
  const scriptProperties = PropertiesService.getScriptProperties();
  scriptProperties.setProperty('GITLAB_TOKEN', GITLAB_TOKEN);
  scriptProperties.setProperty('PROJECT_ID', PROJECT_ID);
  scriptProperties.setProperty('GITLAB_URL', 'https://gitlab.cybercube.co.jp/api/v4');
  scriptProperties.setProperty('SHEET_NAME', 'Sheet1');
  scriptProperties.setProperty('HEADER_ROW', '1');
  
  Logger.log('✅ 設定完了！');
}

function onOpen() {
  const ui = SpreadsheetApp.getUi();
  ui.createMenu('GitLab連携')
    .addItem('🔄 Issueを同期', 'syncOpenIssuesWithBranchCommits')
    .addItem('📱 サイドバーを表示', 'showSidebar')
    .addSeparator()
    .addItem('⚙️ 基本設定', 'showSettingsDialog')
    .addItem('🔐 接続設定', 'showConnectionDialog')
    .addItem('🗂️ 列マッピング設定', 'showColumnMappingDialog')
    .addSeparator()
    .addItem('🔍 ヘッダー確認', 'checkHeaders')
    .addItem('🔍 トラブルシューティング', 'troubleshoot')
    .addItem('📋 プロジェクト一覧', 'listMyProjects')
    .addSeparator()
    .addItem('📄 テンプレート表示', 'showDescriptionTemplate')
    .addItem('🧪 進捗抽出テスト', 'testProgressExtraction')
    .addToUi();
}

function saveSettings(settings) {
  const props = PropertiesService.getScriptProperties();
  if (settings.sheetName) props.setProperty('SHEET_NAME', settings.sheetName);
  if (settings.headerRow) props.setProperty('HEADER_ROW', settings.headerRow.toString());
  return { success: true, message: '基本設定を保存しました' };
}

function saveConnectionSettings(settings) {
  const props = PropertiesService.getScriptProperties();
  if (settings.gitlabToken) props.setProperty('GITLAB_TOKEN', settings.gitlabToken);
  if (settings.projectId) props.setProperty('PROJECT_ID', settings.projectId);
  if (settings.gitlabUrl) props.setProperty('GITLAB_URL', settings.gitlabUrl);
  return { success: true, message: '接続設定を保存しました' };
}

function saveColumnMapping(mappingData) {
  const props = PropertiesService.getScriptProperties();
  const SHEET_NAME = props.getProperty('SHEET_NAME') || 'Sheet1';
  const HEADER_ROW = parseInt(props.getProperty('HEADER_ROW') || '1');

  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const sheet = ss.getSheetByName(SHEET_NAME);

  if (!sheet) {
    throw new Error(`シート "${SHEET_NAME}" が見つかりません`);
  }

  const headers = sheet.getRange(HEADER_ROW, 1, 1, sheet.getLastColumn()).getValues()[0];
  const normalizedHeaders = headers.map(h => {
    if (!h) return '';
    return String(h).replace(/\n/g, '').replace(/\s+/g, '').trim();
  });

  Logger.log('シートのヘッダー（正規化後）: ' + normalizedHeaders.filter(h => h).slice(0, 5).join(', '));

  const errors = [];

  // mappingData は逆マッピング（内部キー → 列名）の形式
  const iidColumnName = mappingData['iid'];
  if (!iidColumnName) {
    errors.push('Issue ID (iid) に対応する列が設定されていません');
  } else {
    const normalizedIidColumn = iidColumnName.replace(/\n/g, '').replace(/\s+/g, '').trim();
    Logger.log(`入力されたiid列名: "${iidColumnName}" → 正規化後: "${normalizedIidColumn}"`);

    // 空の列名チェック
    if (!normalizedIidColumn) {
      errors.push('Issue ID (iid) の列名が空白です');
    } else if (!normalizedHeaders.includes(normalizedIidColumn)) {
      errors.push(`"${iidColumnName}" という列名がシートに存在しません\nシートの列: ${normalizedHeaders.filter(h => h).slice(0, 5).join(', ')}`);
    }
  }

  if (errors.length > 0) {
    throw new Error(errors.join('\n'));
  }

  // mappingData は内部キー→列名の形式で保存（逆マッピング）
  props.setProperty('COLUMN_MAPPING', JSON.stringify(mappingData));

  return { success: true, message: '列マッピングを保存しました' };
}

function debugCurrentMapping() {
  const props = PropertiesService.getScriptProperties();
  const saved = props.getProperty('COLUMN_MAPPING');
  Logger.log('=== 現在保存されているマッピング ===');
  Logger.log('生データ: ' + saved);

  if (saved) {
    const parsed = JSON.parse(saved);
    Logger.log('キー数: ' + Object.keys(parsed).length);
    Logger.log('詳細:');
    Object.keys(parsed).forEach(key => {
      Logger.log(`  "${key}" → "${parsed[key]}"`);
    });
  } else {
    Logger.log('マッピングが保存されていません');
  }
}

function clearMapping() {
  const props = PropertiesService.getScriptProperties();
  props.deleteProperty('COLUMN_MAPPING');
  Logger.log('マッピングをクリアしました');
}

function getSettings() {
  const props = PropertiesService.getScriptProperties();
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  return {
    sheetName: props.getProperty('SHEET_NAME') || 'Sheet1',
    headerRow: parseInt(props.getProperty('HEADER_ROW') || '1'),
    availableSheets: ss.getSheets().map(sheet => sheet.getName())
  };
}

function getConnectionSettings() {
  const props = PropertiesService.getScriptProperties();
  return {
    projectId: props.getProperty('PROJECT_ID') || '',
    gitlabUrl: props.getProperty('GITLAB_URL') || 'https://gitlab.cybercube.co.jp/api/v4',
    gitlabToken: props.getProperty('GITLAB_TOKEN') || '',
    hasToken: !!props.getProperty('GITLAB_TOKEN')
  };
}

function getColumnMappingSettings() {
  Logger.log('getColumnMappingSettings() 開始');
  const props = PropertiesService.getScriptProperties();
  const savedMapping = props.getProperty('COLUMN_MAPPING');

  if (savedMapping) {
    Logger.log('保存済みマッピングを確認中');
    try {
      const parsed = JSON.parse(savedMapping);

      // 空のオブジェクトかチェック
      if (Object.keys(parsed).length === 0) {
        Logger.log('保存済みマッピングが空 - デフォルトマッピングを返却');
        return getDefaultColumnMapping();
      }

      // 逆マッピング（内部キー → 列名）で保存されているかチェック
      // キーが内部キー（iid, title など）なら逆マッピング
      const firstKey = Object.keys(parsed)[0];
      const defaultInternalKeys = ['iid', 'title', 'state', 'category', 'fixContent', 'detail',
                                    'author', 'assignee', 'createdAt', 'updatedAt', 'branch',
                                    'lastCommitMessage', 'commitSha', 'commitDate', 'progress',
                                    'specLink', 'checklistLink', 'branchUrl', 'merged', 'issueUrl', 'executionTime'];
      const isReversed = defaultInternalKeys.includes(firstKey);
      Logger.log('保存データ最初のキー: "' + firstKey + '", 逆マッピング判定: ' + isReversed);

      if (isReversed) {
        // 逆マッピングの場合、元に戻す（列名 → 内部キー）
        const normalMapping = {};
        Object.keys(parsed).forEach(internalKey => {
          const columnName = parsed[internalKey];
          // 空でない列名のみマッピングに含める（表示用）
          if (columnName) {
            normalMapping[columnName] = internalKey;
          }
        });
        Logger.log('逆マッピングを通常マッピングに変換: ' + JSON.stringify(normalMapping));
        return normalMapping;
      }

      // 通常マッピング形式の場合はそのまま返却
      Logger.log('通常マッピングをそのまま返却');
      return parsed;
    } catch (e) {
      Logger.log('JSONパースエラー - デフォルトマッピングを返却');
      return getDefaultColumnMapping();
    }
  }

  Logger.log('デフォルトマッピングを返却');
  return getDefaultColumnMapping();
}

function getColumnMapping() {
  const props = PropertiesService.getScriptProperties();
  const savedMapping = props.getProperty('COLUMN_MAPPING');

  if (savedMapping) {
    try {
      const parsed = JSON.parse(savedMapping);

      // 空のオブジェクトの場合はデフォルトを返す
      if (Object.keys(parsed).length === 0) {
        return getDefaultColumnMapping();
      }

      // 逆マッピング（内部キー → 列名）で保存されているかチェック
      // キーが内部キー（iid, title など）なら逆マッピング
      const firstKey = Object.keys(parsed)[0];
      const defaultInternalKeys = ['iid', 'title', 'state', 'category', 'fixContent', 'detail',
                                    'author', 'assignee', 'createdAt', 'updatedAt', 'branch',
                                    'lastCommitMessage', 'commitSha', 'commitDate', 'progress',
                                    'specLink', 'checklistLink', 'branchUrl', 'merged', 'issueUrl', 'executionTime'];
      const isReversed = defaultInternalKeys.includes(firstKey);

      if (isReversed) {
        // 逆マッピングの場合、元に戻す（列名 → 内部キー）
        const normalMapping = {};
        Object.keys(parsed).forEach(internalKey => {
          const columnName = parsed[internalKey];
          // 空でない列名のみマッピングに含める（処理用）
          if (columnName) {
            normalMapping[columnName] = internalKey;
          }
        });
        return normalMapping;
      }

      return parsed;
    } catch (e) {
      return getDefaultColumnMapping();
    }
  }

  return getDefaultColumnMapping();
}

function getDefaultColumnMapping() {
  return {
    'No.': 'iid',
    'Title': 'title',
    'State': 'state',
    '区分': 'category',
    'PG修正内容': 'fixContent',
    '詳細': 'detail',
    'Author': 'author',
    'Assignee': 'assignee',
    'Created At': 'createdAt',
    'Updated At': 'updatedAt',
    'Branch': 'branch',
    'Last Commit Message': 'lastCommitMessage',
    'Commit SHA': 'commitSha',
    'Commit Date': 'commitDate',
    '進捗': 'progress',
    '仕様書': 'specLink',
    'チェックリスト': 'checklistLink',
    'Branch URL': 'branchUrl',
    'Merged': 'merged',
    'Issue URL': 'issueUrl',
    '取得日時': 'executionTime'
  };
}

function showSettingsDialog() {
  const html = HtmlService.createHtmlOutput(`
    <!DOCTYPE html>
    <html>
      <head>
        <base target="_top">
        <style>
          body { font-family: Arial, sans-serif; padding: 20px; margin: 0; }
          .form-group { margin-bottom: 20px; }
          label { display: block; margin-bottom: 8px; font-weight: bold; color: #333; }
          select, input { width: 100%; padding: 10px; border: 1px solid #ddd; border-radius: 4px; font-size: 14px; box-sizing: border-box; }
          .info { font-size: 12px; color: #666; margin-top: 5px; }
          .button-group { margin-top: 30px; display: flex; gap: 10px; }
          button { flex: 1; padding: 12px; border: none; border-radius: 4px; cursor: pointer; font-size: 14px; font-weight: bold; }
          .save-btn { background-color: #4CAF50; color: white; }
          .save-btn:hover { background-color: #45a049; }
          .cancel-btn { background-color: #f44336; color: white; }
          .cancel-btn:hover { background-color: #da190b; }
          .status { padding: 12px; border-radius: 4px; margin-top: 15px; display: none; }
          .success { background-color: #d4edda; color: #155724; }
          .error { background-color: #f8d7da; color: #721c24; }
          .current-settings { background: #e3f2fd; padding: 15px; border-radius: 4px; margin-bottom: 20px; }
          .current-settings h3 { margin: 0 0 10px 0; font-size: 14px; color: #1976d2; }
          .current-settings p { margin: 5px 0; font-size: 13px; }
        </style>
      </head>
      <body>
        <div class="current-settings">
          <h3>📋 現在の基本設定</h3>
          <p id="currentSettings">読み込み中...</p>
        </div>
        <form id="settingsForm">
          <div class="form-group">
            <label for="sheetName">シート名</label>
            <select id="sheetName" required><option value="">選択してください</option></select>
            <div class="info">同期先のシートを選択してください</div>
          </div>
          <div class="form-group">
            <label for="headerRow">ヘッダー行</label>
            <input type="number" id="headerRow" min="1" max="1000" value="1" required>
            <div class="info">列名が書かれている行番号（通常は1）</div>
          </div>
          <div class="button-group">
            <button type="submit" class="save-btn">💾 保存</button>
            <button type="button" class="cancel-btn" onclick="google.script.host.close()">✕ キャンセル</button>
          </div>
        </form>
        <div id="status" class="status"></div>
        <script>
          google.script.run.withSuccessHandler(function(settings) {
            const sheetSelect = document.getElementById('sheetName');
            settings.availableSheets.forEach(function(sheet) {
              const option = document.createElement('option');
              option.value = sheet;
              option.textContent = sheet;
              if (sheet === settings.sheetName) option.selected = true;
              sheetSelect.appendChild(option);
            });
            document.getElementById('headerRow').value = settings.headerRow;
            document.getElementById('currentSettings').innerHTML = 'シート: <strong>' + settings.sheetName + '</strong><br>ヘッダー行: <strong>' + settings.headerRow + '</strong>';
          }).getSettings();
          
          document.getElementById('settingsForm').addEventListener('submit', function(e) {
            e.preventDefault();
            const settings = { sheetName: document.getElementById('sheetName').value, headerRow: parseInt(document.getElementById('headerRow').value) };
            showStatus('保存中...', 'info');
            google.script.run.withSuccessHandler(function(result) {
              showStatus('✅ ' + result.message, 'success');
              setTimeout(function() { google.script.host.close(); }, 1500);
            }).withFailureHandler(function(error) {
              showStatus('❌ エラー: ' + error, 'error');
            }).saveSettings(settings);
          });
          
          function showStatus(message, type) {
            const statusDiv = document.getElementById('status');
            statusDiv.textContent = message;
            statusDiv.className = 'status ' + type;
            statusDiv.style.display = 'block';
          }
        </script>
      </body>
    </html>
  `).setWidth(500).setHeight(400);
  SpreadsheetApp.getUi().showModalDialog(html, '⚙️ 基本設定');
}

function showConnectionDialog() {
  const html = HtmlService.createHtmlOutput(`
    <!DOCTYPE html>
    <html>
      <head>
        <base target="_top">
        <style>
          body { font-family: Arial, sans-serif; padding: 20px; margin: 0; }
          .form-group { margin-bottom: 20px; }
          label { display: block; margin-bottom: 8px; font-weight: bold; color: #333; }
          input { width: 100%; padding: 10px; border: 1px solid #ddd; border-radius: 4px; font-size: 14px; box-sizing: border-box; font-family: monospace; }
          .info { font-size: 12px; color: #666; margin-top: 5px; }
          .button-group { margin-top: 30px; display: flex; gap: 10px; }
          button { flex: 1; padding: 12px; border: none; border-radius: 4px; cursor: pointer; font-size: 14px; font-weight: bold; }
          .save-btn { background-color: #4CAF50; color: white; }
          .cancel-btn { background-color: #f44336; color: white; }
          .status { padding: 12px; border-radius: 4px; margin-top: 15px; display: none; }
          .success { background-color: #d4edda; color: #155724; }
          .error { background-color: #f8d7da; color: #721c24; }
          .current-settings { background: #e3f2fd; padding: 15px; border-radius: 4px; margin-bottom: 20px; }
          .current-settings h3 { margin: 0 0 10px 0; font-size: 14px; color: #1976d2; }
          .toggle-password { font-size: 12px; color: #2196F3; cursor: pointer; text-decoration: underline; margin-top: 5px; }
        </style>
      </head>
      <body>
        <div class="current-settings">
          <h3>🔐 現在の接続設定</h3>
          <p id="currentSettings">読み込み中...</p>
        </div>
        <form id="connectionForm">
          <div class="form-group">
            <label for="gitlabToken">GitLab Token</label>
            <input type="password" id="gitlabToken" placeholder="glpat-xxxxxxxxxxxxx">
            <span class="toggle-password" onclick="togglePassword()">👁 表示/非表示</span>
            <div class="info">※空欄の場合は既存の設定を維持します</div>
          </div>
          <div class="form-group">
            <label for="projectId">Project ID</label>
            <input type="text" id="projectId" placeholder="12345">
          </div>
          <div class="form-group">
            <label for="gitlabUrl">GitLab API URL</label>
            <input type="text" id="gitlabUrl" value="https://gitlab.cybercube.co.jp/api/v4">
          </div>
          <div class="button-group">
            <button type="submit" class="save-btn">💾 保存</button>
            <button type="button" class="cancel-btn" onclick="google.script.host.close()">✕ キャンセル</button>
          </div>
        </form>
        <div id="status" class="status"></div>
        <script>
          let passwordVisible = false;
          function togglePassword() {
            const input = document.getElementById('gitlabToken');
            passwordVisible = !passwordVisible;
            input.type = passwordVisible ? 'text' : 'password';
          }
          
          google.script.run.withSuccessHandler(function(settings) {
            document.getElementById('projectId').value = settings.projectId;
            document.getElementById('gitlabUrl').value = settings.gitlabUrl;
            if (settings.gitlabToken) document.getElementById('gitlabToken').placeholder = '●●●●●●●●●●●●●●●';
            const tokenStatus = settings.hasToken ? '設定済み ✅' : '未設定 ❌';
            document.getElementById('currentSettings').innerHTML = 'Token: <strong>' + tokenStatus + '</strong><br>プロジェクトID: <strong>' + (settings.projectId || '未設定') + '</strong>';
          }).getConnectionSettings();
          
          document.getElementById('connectionForm').addEventListener('submit', function(e) {
            e.preventDefault();
            const settings = {
              gitlabToken: document.getElementById('gitlabToken').value,
              projectId: document.getElementById('projectId').value,
              gitlabUrl: document.getElementById('gitlabUrl').value
            };
            showStatus('保存中...', 'info');
            google.script.run.withSuccessHandler(function(result) {
              showStatus('✅ ' + result.message, 'success');
              setTimeout(function() { google.script.host.close(); }, 1500);
            }).saveConnectionSettings(settings);
          });
          
          function showStatus(message, type) {
            const statusDiv = document.getElementById('status');
            statusDiv.textContent = message;
            statusDiv.className = 'status ' + type;
            statusDiv.style.display = 'block';
          }
        </script>
      </body>
    </html>
  `).setWidth(550).setHeight(550);
  SpreadsheetApp.getUi().showModalDialog(html, '🔐 GitLab接続設定');
}

function showColumnMappingDialog() {
  const html = HtmlService.createHtmlOutput(`
    <!DOCTYPE html>
    <html>
      <head>
        <base target="_top">
        <style>
          body { font-family: Arial, sans-serif; padding: 20px; }
          .info-box { background: #fff3cd; padding: 15px; border-radius: 4px; margin-bottom: 20px; }
          .mapping-container { max-height: 400px; overflow-y: auto; border: 1px solid #ddd; border-radius: 4px; padding: 10px; }
          .mapping-row { display: flex; gap: 10px; margin-bottom: 10px; }
          .mapping-row input { flex: 1; padding: 8px; border: 1px solid #ddd; border-radius: 4px; }
          .button-group { margin-top: 20px; display: flex; gap: 10px; }
          button { flex: 1; padding: 12px; border: none; border-radius: 4px; cursor: pointer; font-weight: bold; }
          .save-btn { background-color: #4CAF50; color: white; }
          .reset-btn { background-color: #ff9800; color: white; }
          .cancel-btn { background-color: #f44336; color: white; }
          .status { padding: 12px; border-radius: 4px; margin-top: 15px; display: none; }
          .success { background-color: #d4edda; color: #155724; }
          .info { background-color: #d1ecf1; color: #0c5460; }
          .error { background-color: #f8d7da; color: #721c24; }
          .loading { text-align: center; padding: 20px; color: #666; }
        </style>
      </head>
      <body>
        <div class="info-box">
          <p><strong>📝 列マッピング設定</strong></p>
          <p>左側：内部キー（固定） / 右側：Spreadsheetの列名（編集可）</p>
        </div>
        <div id="loadingMessage" class="loading">⏳ 読み込み中...</div>
        <div class="mapping-container" id="mappingContainer" style="display:none;"></div>
        <div class="button-group" style="display:none;" id="buttonGroup">
          <button class="save-btn" onclick="saveMapping()">💾 保存</button>
          <button class="reset-btn" onclick="resetToDefault()">🔄 デフォルト</button>
          <button class="cancel-btn" onclick="google.script.host.close()">✕ キャンセル</button>
        </div>
        <div id="status" class="status"></div>
        <script>
          let currentMapping = {};
          
          google.script.run
            .withSuccessHandler(function(mapping) {
              document.getElementById('loadingMessage').style.display = 'none';
              document.getElementById('mappingContainer').style.display = 'block';
              document.getElementById('buttonGroup').style.display = 'flex';
              currentMapping = mapping;
              renderMapping(mapping);
            })
            .withFailureHandler(function(error) {
              document.getElementById('loadingMessage').innerHTML = '❌ エラー: ' + error;
            })
            .getColumnMappingSettings();
          
          function renderMapping(mapping) {
            console.log('renderMapping 受け取ったmapping:', mapping);
            const container = document.getElementById('mappingContainer');
            container.innerHTML = '';

            // mapping は「列名 → 内部キー」の形式なので、逆にする必要がある
            const reverseMapping = {};
            Object.keys(mapping).forEach(function(columnName) {
              const internalKey = mapping[columnName];
              reverseMapping[internalKey] = columnName;
            });
            console.log('reverseMapping:', reverseMapping);

            // 内部キーの順序を配列で定義
            const internalKeyOrder = ['iid', 'title', 'state', 'category', 'fixContent', 'detail',
                                       'author', 'assignee', 'createdAt', 'updatedAt', 'branch',
                                       'lastCommitMessage', 'commitSha', 'commitDate', 'progress',
                                       'specLink', 'checklistLink', 'branchUrl', 'merged', 'issueUrl', 'executionTime'];

            internalKeyOrder.forEach(function(internalKey) {
              const row = document.createElement('div');
              row.className = 'mapping-row';
              const columnName = reverseMapping[internalKey] || '';

              const inputInternalKey = document.createElement('input');
              inputInternalKey.type = 'text';
              inputInternalKey.value = internalKey;
              inputInternalKey.readOnly = true;
              inputInternalKey.style.backgroundColor = '#f5f5f5';

              const inputColumnName = document.createElement('input');
              inputColumnName.type = 'text';
              inputColumnName.value = columnName;
              inputColumnName.dataset.internalKey = internalKey;
              inputColumnName.placeholder = '(空白 - スキップされます)';

              row.appendChild(inputInternalKey);
              row.appendChild(inputColumnName);
              container.appendChild(row);
            });
          }
          
          function saveMapping() {
            const inputs = document.querySelectorAll('.mapping-row input[data-internal-key]');
            const reverseMapping = {}; // 内部キー → 列名

            inputs.forEach(function(input) {
              const columnName = input.value; // trimしない - 空白もそのまま保存
              const internalKey = input.dataset.internalKey; // 内部キーを使用
              if (internalKey) {
                // 逆マッピング（内部キー → 列名）で保存
                reverseMapping[internalKey] = columnName;
              }
            });

            const iidColumnName = reverseMapping['iid'];
            if (!iidColumnName || iidColumnName.trim() === '') {
              showStatus('❌ エラー: Issue ID (iid) に対応する列が必要です（空白不可）', 'error');
              return;
            }

            showStatus('保存中...', 'info');

            google.script.run
              .withSuccessHandler(function(result) {
                showStatus('✅ ' + result.message, 'success');
                setTimeout(function() { google.script.host.close(); }, 2000);
              })
              .withFailureHandler(function(error) {
                showStatus('❌ ' + error, 'error');
              })
              .saveColumnMapping(reverseMapping);
          }
          
          function resetToDefault() {
            if (confirm('デフォルトに戻しますか?')) {
              showStatus('読み込み中...', 'info');
              google.script.run
                .withSuccessHandler(function(mapping) {
                  currentMapping = mapping;
                  renderMapping(mapping);
                  showStatus('✅ デフォルトに戻しました', 'success');
                })
                .withFailureHandler(function(error) {
                  showStatus('❌ エラー: ' + error, 'error');
                })
                .getDefaultColumnMapping();
            }
          }
          
          function showStatus(message, type) {
            const statusDiv = document.getElementById('status');
            statusDiv.textContent = message;
            statusDiv.className = 'status ' + type;
            statusDiv.style.display = 'block';
          }
        </script>
      </body>
    </html>
  `).setWidth(650).setHeight(600);
  SpreadsheetApp.getUi().showModalDialog(html, '🗂️ 列マッピング設定');
}

function showSidebar() {
  const html = HtmlService.createHtmlOutput(`
    <!DOCTYPE html>
    <html>
      <head>
        <base target="_top">
        <style>
          body { font-family: Arial, sans-serif; padding: 15px; }
          button { width: 100%; padding: 12px; margin: 8px 0; background-color: #4CAF50; color: white; border: none; border-radius: 4px; cursor: pointer; }
          button:hover { background-color: #45a049; }
          button.secondary { background-color: #2196F3; }
          button.settings { background-color: #757575; }
          hr { border: none; border-top: 1px solid #ddd; margin: 15px 0; }
          .status { margin-top: 15px; padding: 10px; border-radius: 4px; display: none; }
          .success { background-color: #d4edda; color: #155724; }
          .error { background-color: #f8d7da; color: #721c24; }
          .info { background-color: #d1ecf1; color: #0c5460; }
        </style>
      </head>
      <body>
        <h3>GitLab Issue 連携</h3>
        <div id="settingsInfo" style="font-size: 12px; padding: 8px; background: #f5f5f5; border-radius: 4px; margin-bottom: 10px;">読み込み中...</div>
        <button onclick="syncIssues()">🔄 Issueを同期</button>
        <hr>
        <button onclick="google.script.run.showSettingsDialog()" class="settings">⚙️ 基本設定</button>
        <button onclick="google.script.run.showConnectionDialog()" class="settings">🔐 接続設定</button>
        <button onclick="google.script.run.showColumnMappingDialog()" class="settings">🗂️ 列マッピング</button>
        <hr>
        <button onclick="google.script.run.checkHeaders()" class="secondary">🔍 ヘッダー確認</button>
        <button onclick="google.script.run.troubleshoot()" class="secondary">🔍 診断</button>
        <div id="status" class="status"></div>
        <script>
          google.script.run.withSuccessHandler(function(settings) {
            document.getElementById('settingsInfo').textContent = 'シート: ' + settings.sheetName + ' | ヘッダー行: ' + settings.headerRow;
          }).getSettings();
          
          function syncIssues() {
            showStatus('同期中...', 'info');
            google.script.run.withSuccessHandler(function() {
              showStatus('✅ 同期完了！', 'success');
            }).withFailureHandler(function(error) {
              showStatus('❌ エラー: ' + error, 'error');
            }).syncOpenIssuesWithBranchCommits();
          }
          
          function showStatus(message, type) {
            const statusDiv = document.getElementById('status');
            statusDiv.textContent = message;
            statusDiv.className = 'status ' + type;
            statusDiv.style.display = 'block';
            if (type === 'success') setTimeout(function() { statusDiv.style.display = 'none'; }, 3000);
          }
        </script>
      </body>
    </html>
  `).setTitle('GitLab連携').setWidth(280);
  SpreadsheetApp.getUi().showSidebar(html);
}

function getSheetColumnMapping(sheet, headerRow) {
  const COLUMN_MAPPING = getColumnMapping();
  const headers = sheet.getRange(headerRow, 1, 1, sheet.getLastColumn()).getValues()[0];
  const mapping = {};

  Logger.log('=== getSheetColumnMapping デバッグ ===');
  Logger.log('列マッピング設定:');
  Object.keys(COLUMN_MAPPING).forEach(key => {
    const normalized = key.replace(/\n/g, '').replace(/\s+/g, '').trim();
    Logger.log(`  "${key}" (正規化: "${normalized}") → ${COLUMN_MAPPING[key]}`);
  });

  headers.forEach((header, index) => {
    if (header) {
      const cleanedHeader = String(header).replace(/\n/g, '').replace(/\s+/g, '').trim();

      Object.keys(COLUMN_MAPPING).forEach(columnName => {
        // 空の列名はスキップ
        const cleanedColumnName = columnName.replace(/\n/g, '').replace(/\s+/g, '').trim();
        if (cleanedColumnName && cleanedHeader === cleanedColumnName) {
          mapping[COLUMN_MAPPING[columnName]] = index + 1;
          Logger.log(`  ✅ マッチ: シート "${cleanedHeader}" = マッピング "${cleanedColumnName}" → ${COLUMN_MAPPING[columnName]}`);
        }
      });
    }
  });

  Logger.log('');
  Logger.log('列マッピング結果:');
  Object.keys(mapping).forEach(key => Logger.log(`  ${key} → 列 ${mapping[key]}`));

  return mapping;
}

function initializeHeaders(sheet, headerRow) {
  const COLUMN_MAPPING = getColumnMapping();
  const headers = Object.keys(COLUMN_MAPPING);
  const range = sheet.getRange(headerRow, 1, 1, headers.length);
  range.setValues([headers]);
  range.setFontWeight('bold');
  range.setBackground('#f3f3f3');
  Logger.log(`ヘッダーを${headerRow}行目に作成しました`);
}

function syncOpenIssuesWithBranchCommits() {
  const props = PropertiesService.getScriptProperties();
  const GITLAB_TOKEN = props.getProperty('GITLAB_TOKEN');
  const PROJECT_ID = props.getProperty('PROJECT_ID');
  const GITLAB_URL = props.getProperty('GITLAB_URL') || 'https://gitlab.cybercube.co.jp/api/v4';
  const SHEET_NAME = props.getProperty('SHEET_NAME') || 'Sheet1';
  const HEADER_ROW = parseInt(props.getProperty('HEADER_ROW') || '1');
  
  if (!GITLAB_TOKEN || !PROJECT_ID) throw new Error('Token/PROJECT_IDが未設定です。');
  
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const sheet = ss.getSheetByName(SHEET_NAME);
  if (!sheet) throw new Error(`シート "${SHEET_NAME}" が見つかりません。`);
  
  Logger.log(`=== 同期開始 ===`);
  Logger.log(`シート: ${SHEET_NAME}`);
  Logger.log(`ヘッダー行: ${HEADER_ROW}`);
  
  const options = { 'method': 'get', 'headers': { 'PRIVATE-TOKEN': GITLAB_TOKEN } };
  const executionTime = new Date();
  
  let columnMap = {};
  if (sheet.getLastRow() >= HEADER_ROW) columnMap = getSheetColumnMapping(sheet, HEADER_ROW);
  if (!columnMap.iid) throw new Error('ID列が見つかりません。列マッピング設定で正しい列名を設定してください。');
  
  Logger.log('=== openなissueを取得中 ===');
  const issuesUrl = `${GITLAB_URL}/projects/${encodeURIComponent(PROJECT_ID)}/issues?state=opened`;
  const openIssues = fetchAllPages(issuesUrl, options);
  Logger.log(`取得したissue数: ${openIssues.length}`);

  // プロジェクトのWeb URLを取得（ブランチURL構築に使用）
  const projectUrl = `${GITLAB_URL}/projects/${encodeURIComponent(PROJECT_ID)}`;
  const projectResponse = UrlFetchApp.fetch(projectUrl, options);
  const project = JSON.parse(projectResponse.getContentText());
  const projectWebUrl = project.web_url;
  Logger.log(`プロジェクトURL: ${projectWebUrl}`);
  
  Logger.log('=== branchを取得中 ===');
  const branchesUrl = `${GITLAB_URL}/projects/${encodeURIComponent(PROJECT_ID)}/repository/branches`;
  const branches = fetchAllPages(branchesUrl, options);
  Logger.log(`取得したbranch数: ${branches.length}`);
  
  Logger.log('=== Spreadsheetに書き込み中 ===');
  const openIssueIds = new Set(openIssues.map(issue => issue.iid));

  // 既存のID列を一括取得してMapに格納（高速化）
  const issueIdMap = buildIssueIdMap(sheet, columnMap.iid, HEADER_ROW);

  openIssues.forEach((issue, index) => {
    const rowIndex = issueIdMap.get(issue.iid) || -1;
    const extractedFields = extractFields(issue.description);

    let branchName = '';
    let lastCommitMessage = '';
    let lastCommitSha = '';
    let lastCommitDate = '';
    let progress = extractedFields.progress;
    let branchUrl = '';
    let merged = '';

    const relatedBranch = branches.find(branch => {
      const branchNameLower = branch.name.toLowerCase();
      const issueId = issue.iid.toString();
      return branchNameLower.includes(`#${issueId}`) || branchNameLower.includes(`${issueId}-`);
    });

    if (relatedBranch) {
      branchName = relatedBranch.name;
      branchUrl = `${projectWebUrl}/-/tree/${branchName}?ref_type=heads`;
      merged = relatedBranch.merged ? 'Yes' : 'No';
      const commit = relatedBranch.commit;
      lastCommitMessage = commit.title;
      lastCommitSha = commit.short_id;
      lastCommitDate = new Date(commit.committed_date);
      const commitProgress = getLatestProgressFromBranch(PROJECT_ID, branchName, issue.iid, options);
      if (commitProgress && commitProgress.progress !== null) progress = commitProgress.progress;
    } else if (extractedFields.branchName) {
      branchName = extractedFields.branchName;
      const exactBranch = branches.find(b => b.name === branchName);
      if (exactBranch) {
        branchUrl = `${projectWebUrl}/-/tree/${branchName}?ref_type=heads`;
        merged = exactBranch.merged ? 'Yes' : 'No';
        const commit = exactBranch.commit;
        lastCommitMessage = commit.title;
        lastCommitSha = commit.short_id;
        lastCommitDate = new Date(commit.committed_date);
        const commitProgress = getLatestProgressFromBranch(PROJECT_ID, branchName, issue.iid, options);
        if (commitProgress && commitProgress.progress !== null) progress = commitProgress.progress;
      }
    }

    const dataObj = {
      iid: issue.iid, title: issue.title, state: 'opened',
      category: extractedFields.category, fixContent: extractedFields.fixContent, detail: extractedFields.detail,
      author: issue.author ? issue.author.name : '',
      assignee: issue.assignees && issue.assignees[0] ? issue.assignees[0].name : 'Unassigned',
      createdAt: new Date(issue.created_at), updatedAt: new Date(issue.updated_at),
      branch: branchName, lastCommitMessage: lastCommitMessage, commitSha: lastCommitSha, commitDate: lastCommitDate,
      progress: progress !== null ? `${progress}%` : '',
      specLink: extractedFields.specLink, checklistLink: extractedFields.checklistLink,
      branchUrl: branchUrl, merged: merged,
      issueUrl: issue.web_url, executionTime: executionTime
    };

    writeDataToRow(sheet, rowIndex, dataObj, columnMap, HEADER_ROW);
    Logger.log(`[${index + 1}/${openIssues.length}] 更新: #${issue.iid}`);
  });
  
  Logger.log('=== closeされたissueを確認中 ===');
  updateClosedIssues(sheet, openIssueIds, columnMap, HEADER_ROW, executionTime);
  Logger.log('✅ 同期が完了しました');
}

function writeDataToRow(sheet, rowIndex, dataObj, columnMap, headerRow) {
  // rowIndex === -1 の場合は既存行が見つからなかったので、何もしない（新規追加しない）
  if (rowIndex === -1) {
    Logger.log('警告: 既存行が見つからないため、スキップします');
    return;
  }

  Object.keys(dataObj).forEach(key => {
    const colIndex = columnMap[key];
    // 列インデックスが存在し、かつ有効な値の場合のみ書き込む
    if (colIndex && colIndex > 0) {
      sheet.getRange(rowIndex, colIndex).setValue(dataObj[key]);
    }
  });
}

function updateClosedIssues(sheet, openIssueIds, columnMap, headerRow, executionTime) {
  const lastRow = sheet.getLastRow();
  if (lastRow <= headerRow) return;
  const idCol = columnMap.iid;
  const stateCol = columnMap.state;
  const timeCol = columnMap.executionTime;
  if (!idCol || !stateCol) return;

  // ID列とState列を一括取得
  const rowCount = lastRow - headerRow;
  const ids = sheet.getRange(headerRow + 1, idCol, rowCount, 1).getValues();
  const states = sheet.getRange(headerRow + 1, stateCol, rowCount, 1).getValues();

  const updatesToState = [];
  const updatesToTime = [];
  let closedCount = 0;

  for (let i = 0; i < rowCount; i++) {
    const issueId = ids[i][0];
    const currentState = states[i][0];

    if (issueId && !openIssueIds.has(issueId) && currentState !== 'closed') {
      updatesToState.push(['closed']);
      if (timeCol) updatesToTime.push([executionTime]);
      Logger.log(`  → #${issueId} を closed に更新`);
      closedCount++;
    } else {
      updatesToState.push([currentState]);
      if (timeCol) updatesToTime.push([states[i][0]]);
    }
  }

  // 一括更新
  if (closedCount > 0) {
    sheet.getRange(headerRow + 1, stateCol, rowCount, 1).setValues(updatesToState);
    if (timeCol) {
      const times = sheet.getRange(headerRow + 1, timeCol, rowCount, 1).getValues();
      for (let i = 0; i < rowCount; i++) {
        const issueId = ids[i][0];
        const currentState = states[i][0];
        if (issueId && !openIssueIds.has(issueId) && currentState !== 'closed') {
          times[i][0] = executionTime;
        }
      }
      sheet.getRange(headerRow + 1, timeCol, rowCount, 1).setValues(times);
    }
  }

  Logger.log(`closeされたissue: ${closedCount} 件`);
}

function buildIssueIdMap(sheet, idColumn, headerRow) {
  const lastRow = sheet.getLastRow();
  if (lastRow <= headerRow) return new Map();

  const ids = sheet.getRange(headerRow + 1, idColumn, lastRow - headerRow, 1).getValues();
  const idMap = new Map();

  for (let i = 0; i < ids.length; i++) {
    const sheetId = ids[i][0];

    // 空の値はスキップ
    if (sheetId === '' || sheetId === null || sheetId === undefined) {
      continue;
    }

    try {
      // 型変換して数値化
      const sheetIdNum = typeof sheetId === 'number' ? sheetId : parseInt(sheetId);

      // 有効な数値の場合のみMapに追加
      if (!isNaN(sheetIdNum)) {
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
  const ids = sheet.getRange(headerRow + 1, idColumn, lastRow - headerRow, 1).getValues();
  Logger.log(`findRowByIssueId: 探しているissueId=${issueId} (型: ${typeof issueId}), idColumn=${idColumn}`);

  for (let i = 0; i < ids.length; i++) {
    const sheetId = ids[i][0];

    // 空の値はスキップ
    if (sheetId === '' || sheetId === null || sheetId === undefined) {
      continue;
    }

    try {
      // 型変換して比較（数値と文字列の両方に対応）
      const sheetIdNum = typeof sheetId === 'number' ? sheetId : parseInt(sheetId);
      const issueIdNum = typeof issueId === 'number' ? issueId : parseInt(issueId);

      if (i < 3) {  // 最初の3行だけログ出力
        Logger.log(`  行${i + headerRow + 1}: シートのID="${sheetId}" (型: ${typeof sheetId}) → 数値: ${sheetIdNum}`);
      }

      // 型変換後の比較のみ（厳密比較は削除）
      // NaNチェックと、元の値が有効な数値であることを確認
      if (!isNaN(sheetIdNum) && !isNaN(issueIdNum) && sheetIdNum === issueIdNum) {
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

function extractFields(description) {
  if (!description) return { category: '', fixContent: '', detail: '', branchName: '', specLink: '', checklistLink: '', progress: null };
  const categoryMatch = description.match(/##\s*分類\s*\n([^\n#]+)/);
  const fixContentMatch = description.match(/##\s*修正内容\s*\n([^\n#]+)/);
  const detailMatch = description.match(/##\s*詳細\s*\n([\s\S]+?)(?=\n##|$)/);
  const branchMatch = description.match(/##\s*branch\s*\n([^\n#]+)/i);
  const specLinkMatch = description.match(/\[仕様書\]\(([^)]+)\)/);
  const checklistLinkMatch = description.match(/\[チェックリスト\]\(([^)]+)\)/);
  const progressMatch = description.match(/##\s*進捗\s*\n(\d+)%?/);
  return {
    category: categoryMatch ? categoryMatch[1].trim() : '',
    fixContent: fixContentMatch ? fixContentMatch[1].trim() : '',
    detail: detailMatch ? truncateText(detailMatch[1].trim(), 100) : '',
    branchName: branchMatch ? branchMatch[1].trim() : '',
    specLink: specLinkMatch ? specLinkMatch[1] : '',
    checklistLink: checklistLinkMatch ? checklistLinkMatch[1] : '',
    progress: progressMatch ? parseInt(progressMatch[1]) : null
  };
}

function extractProgressFromCommitMessage(message, issueId) {
  if (!message) return null;
  const issuePattern = new RegExp(`#${issueId}(?![0-9])`, 'i');
  if (!issuePattern.test(message)) return null;
  const afterIssue = message.split(new RegExp(`#${issueId}(?![0-9])`, 'i'))[1];
  if (!afterIssue) return null;
  const progressPattern = /(\d+)\s*%/g;
  const matches = [...afterIssue.matchAll(progressPattern)];
  if (matches.length === 0) return null;
  const lastMatch = matches[matches.length - 1];
  const progress = parseInt(lastMatch[1]);
  return (progress >= 0 && progress <= 100) ? progress : null;
}

function getLatestProgressFromBranch(projectId, branchName, issueId, options) {
  const GITLAB_URL = PropertiesService.getScriptProperties().getProperty('GITLAB_URL');
  try {
    const commitsUrl = `${GITLAB_URL}/projects/${encodeURIComponent(projectId)}/repository/commits?ref_name=${encodeURIComponent(branchName)}&per_page=30`;
    const response = UrlFetchApp.fetch(commitsUrl, options);
    const commits = JSON.parse(response.getContentText());
    for (let i = 0; i < commits.length; i++) {
      const commit = commits[i];
      const progress = extractProgressFromCommitMessage(commit.message, issueId);
      if (progress !== null) {
        Logger.log(`  ✅ Issue #${issueId} の進捗を検出: ${progress}%`);
        return { progress: progress, lastUpdate: new Date(commit.committed_date), commitMessage: commit.title, commitSha: commit.short_id };
      }
    }
    return null;
  } catch (e) {
    Logger.log(`  ❌ Branch "${branchName}" のcommit取得エラー: ${e}`);
    return null;
  }
}

function truncateText(text, maxLength) {
  if (!text) return '';
  let cleaned = text.replace(/\n/g, ' ').replace(/\s+/g, ' ').replace(/[*`]/g, '').trim();
  return cleaned.length > maxLength ? cleaned.substring(0, maxLength) + '...' : cleaned;
}

function fetchAllPages(baseUrl, options, maxPages = 20) {
  let allData = [];
  let page = 1;
  let hasNextPage = true;
  const separator = baseUrl.includes('?') ? '&' : '?';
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
        const headers = response.getHeaders();
        const linkHeader = headers['Link'] || headers['link'];
        if (linkHeader && linkHeader.includes('rel="next"')) {
          page++;
          hasNextPage = true;
        } else {
          hasNextPage = false;
        }
      }
      if (hasNextPage) Utilities.sleep(200);
    } catch (e) {
      Logger.log(`  ❌ ページ ${page} の取得エラー: ${e}`);
      hasNextPage = false;
    }
  }
  return allData;
}

function checkHeaders() {
  const props = PropertiesService.getScriptProperties();
  const SHEET_NAME = props.getProperty('SHEET_NAME') || 'Sheet1';
  const HEADER_ROW = parseInt(props.getProperty('HEADER_ROW') || '1');
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const sheet = ss.getSheetByName(SHEET_NAME);
  if (!sheet) {
    Logger.log(`❌ シート "${SHEET_NAME}" が見つかりません`);
    return;
  }
  Logger.log('=== ヘッダー確認 ===');
  Logger.log(`シート名: ${SHEET_NAME}`);
  Logger.log(`ヘッダー行: ${HEADER_ROW}`);
  Logger.log('');
  Logger.log('【1】Spreadsheetのヘッダー（生データ）:');
  const headers = sheet.getRange(HEADER_ROW, 1, 1, sheet.getLastColumn()).getValues()[0];
  headers.forEach((header, index) => {
    if (header) Logger.log(`  列${index + 1}: "${header}" (長さ: ${String(header).length})`);
  });
  Logger.log('');
  Logger.log('【2】Spreadsheetのヘッダー（正規化後 - スペース削除）:');
  headers.forEach((header, index) => {
    if (header) {
      const cleaned = String(header).replace(/\n/g, '').replace(/\s+/g, '').trim();
      Logger.log(`  列${index + 1}: "${cleaned}"`);
    }
  });
  Logger.log('');
  Logger.log('【3】列マッピング設定:');
  const columnMapping = getColumnMapping();
  Object.keys(columnMapping).forEach(key => {
    const normalized = key.replace(/\n/g, '').replace(/\s+/g, '').trim();
    Logger.log(`  "${key}" (正規化: "${normalized}") → ${columnMapping[key]}`);
  });
  Logger.log('');
  Logger.log('【4】マッチング結果:');
  const mapping = getSheetColumnMapping(sheet, HEADER_ROW);
  if (Object.keys(mapping).length === 0) {
    Logger.log('  ❌ マッチする列が1つもありません！');
  } else {
    Object.keys(mapping).forEach(key => Logger.log(`  ✅ ${key} → 列${mapping[key]}`));
  }
  if (!mapping.iid) {
    Logger.log('');
    Logger.log('⚠️ ID列が見つかりません！');
    Logger.log('対処法:');
    Logger.log('1. 列マッピング設定を開いて正しい列名を入力してください');
  }
  Logger.log('');
  Logger.log('=== 確認完了 ===');
}

function troubleshoot() {
  const props = PropertiesService.getScriptProperties();
  const GITLAB_TOKEN = props.getProperty('GITLAB_TOKEN');
  const PROJECT_ID = props.getProperty('PROJECT_ID');
  const GITLAB_URL = props.getProperty('GITLAB_URL');
  const SHEET_NAME = props.getProperty('SHEET_NAME');
  const HEADER_ROW = props.getProperty('HEADER_ROW');
  Logger.log('=== 設定確認 ===');
  Logger.log(`GITLAB_URL: ${GITLAB_URL}`);
  Logger.log(`PROJECT_ID: ${PROJECT_ID}`);
  Logger.log(`SHEET_NAME: ${SHEET_NAME}`);
  Logger.log(`HEADER_ROW: ${HEADER_ROW}`);
  Logger.log(`TOKEN: ${GITLAB_TOKEN ? '設定済み' : '未設定'}`);
  Logger.log('');
  if (!GITLAB_TOKEN || !PROJECT_ID) {
    Logger.log('❌ TokenまたはPROJECT_IDが未設定です');
    return;
  }
  const options = { 'method': 'get', 'headers': { 'PRIVATE-TOKEN': GITLAB_TOKEN }, 'muteHttpExceptions': true };
  Logger.log('【1】Token確認');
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
  Logger.log('');
  Logger.log('【2】シート確認');
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const sheet = ss.getSheetByName(SHEET_NAME);
  if (sheet) {
    Logger.log(`✅ シート "${SHEET_NAME}" が存在します`);
    Logger.log(`  最終行: ${sheet.getLastRow()}`);
  } else {
    Logger.log(`❌ シート "${SHEET_NAME}" が見つかりません`);
  }
  Logger.log('');
  Logger.log('=== 診断完了 ===');
}

function listMyProjects() {
  const props = PropertiesService.getScriptProperties();
  const GITLAB_TOKEN = props.getProperty('GITLAB_TOKEN');
  const GITLAB_URL = props.getProperty('GITLAB_URL') || 'https://gitlab.cybercube.co.jp/api/v4';
  if (!GITLAB_TOKEN) {
    Logger.log('❌ Tokenが未設定です');
    return;
  }
  const options = { 'method': 'get', 'headers': { 'PRIVATE-TOKEN': GITLAB_TOKEN } };
  try {
    const url = `${GITLAB_URL}/projects?membership=true&per_page=50`;
    const response = UrlFetchApp.fetch(url, options);
    const projects = JSON.parse(response.getContentText());
    Logger.log('=== アクセス可能なプロジェクト ===');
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
  Logger.log('=== GitLab Issue Description テンプレート ===');
  Logger.log('## 分類');
  Logger.log('バグ修正');
  Logger.log('## 修正内容');
  Logger.log('ログイン画面のエラー修正');
  Logger.log('## 詳細');
  Logger.log('- [仕様書](https://docs.google.com/document/d/xxxxx)');
  Logger.log('## 進捗');
  Logger.log('80%');
  Logger.log('## branch');
  Logger.log('feature/fix-login');
}

function testProgressExtraction() {
  Logger.log('=== 進捗抽出テスト ===');
  const testCases = [
    { message: '#123 80%', issueId: 123, expected: 80 },
    { message: '#123 前回50%、今回80%', issueId: 123, expected: 80 },
    { message: '#456 80%', issueId: 123, expected: null }
  ];
  testCases.forEach((tc, i) => {
    const result = extractProgressFromCommitMessage(tc.message, tc.issueId);
    const pass = result === tc.expected;
    Logger.log(`${pass ? '✅' : '❌'} Test ${i + 1}: "${tc.message}" → ${result} (期待値: ${tc.expected})`);
  });
}