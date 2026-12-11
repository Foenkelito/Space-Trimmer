'use strict';

(() => {
  const settingsApi = globalThis.LCLTSettings;
  if (!settingsApi) {
    throw new Error('settings.js did not initialize before scanner.js.');
  }

  const carrier = document.getElementById(settingsApi.CONFIG_CARRIER_ID);
  let rawLaunchPayload = null;
  if (carrier) {
    try {
      rawLaunchPayload = JSON.parse(carrier.textContent || 'null');
    } catch (_) {
      rawLaunchPayload = null;
    }
    carrier.remove();
  }

  const launchContext = settingsApi.normalizeLaunchPayload(rawLaunchPayload);
  const PAGE_SCOPE = settingsApi.libraryScopeForUrl(location.href);
  if (!PAGE_SCOPE || (launchContext && launchContext.libraryScope !== PAGE_SCOPE)) {
    throw new Error('The Library scope changed before launch. Reopen the extension on the intended All or Documents view.');
  }
  const USER_SETTINGS = launchContext?.settings ?? settingsApi.normalizeSettings(settingsApi.DEFAULTS);
  const PANEL_ID = 'local-chatgpt-library-trimmer-configurable-delete-v0-4-4';
  const existing = document.getElementById(PANEL_ID);
  if (existing) {
    const selectedRowsExist = Boolean(document.querySelector(
      '[data-page-table-selection-id][aria-selected="true"]'
    ));
    if (existing.dataset.running === 'true' || selectedRowsExist) {
      existing.hidden = false;
      existing.style.display = 'block';
      existing.dispatchEvent(new CustomEvent('lclt-relaunch-blocked-v0-4-4', {
        detail: {
          reason: existing.dataset.running === 'true'
            ? 'The current trimmer operation is still running.'
            : 'Native Library rows remain selected. Clear them before applying different settings.'
        }
      }));
      return;
    }
    existing.remove();
  }

  const CONFIG = Object.freeze({
    keepCount: USER_SETTINGS.keepCount,
    batchSize: USER_SETTINGS.batchSize,
    confirmationPhrase: settingsApi.confirmationPhrase(USER_SETTINGS, PAGE_SCOPE),
    libraryScope: PAGE_SCOPE,
    scopeLabel: settingsApi.scopeLabel(PAGE_SCOPE),
    maxBatchesPerRun: USER_SETTINGS.maxBatchesPerRun,
    autoStartMode: USER_SETTINGS.autoStartMode,
    autoStartDelayMs: USER_SETTINGS.autoStartDelayMs,
    reportDetail: USER_SETTINGS.reportDetail,
    autoDownloadFinalReport: USER_SETTINGS.autoDownloadFinalReport,
    showProtectedList: USER_SETTINGS.showProtectedList,
    rememberSettings: USER_SETTINGS.rememberSettings,
    selectionActionDelayMs: USER_SETTINGS.selectionActionDelayMs,
    arrivalPolicy: USER_SETTINGS.arrivalPolicy,
    freezeStabilityRounds: USER_SETTINGS.freezeStabilityRounds,
    freezeStabilityPauseMs: USER_SETTINGS.freezeStabilityPauseMs,
    rowSelector: [
      '[role="row"][data-page-table-selectable-row="true"][data-page-table-selection-id]',
      '[data-page-table-selectable-row="true"][data-page-table-selection-id]',
      '[data-page-table-row="true"][data-page-table-selection-id]'
    ].join(','),
    explicitScrollRootSelector: '[data-scroll-root]',
    tableScrollSurfaceSelector: '[data-scroll-from-top], [data-testid="page-table-background"], [data-page-table-background="true"]',
    nativeIdPrefix: 'libfile_',
    actionTestIdPrefix: 'file-row-actions-',
    selectionTestIdPrefix: 'artifact-checkbox-bridge-',
    toolbarTestId: 'page-table-toolbar-shell',
    floatingToolbarTestId: 'artifacts-surface-floating-selection-controls',
    stepFraction: 0.55,
    minimumStepPx: 180,
    settlePollMs: 120,
    settleStablePolls: 3,
    settleTimeoutMs: 1600,
    selectionPollMs: 60,
    selectionTimeoutMs: 5000,
    selectionLateGraceMs: 1600,
    preparedSelectionMaxPasses: 3,
    preparedSelectionStableMs: 500,
    bottomPauseMs: 900,
    bottomStableRounds: 4,
    firstNBottomStableRounds: 6,
    operationTimeoutMs: 10 * 60 * 1000,
    firstNTimeoutMs: USER_SETTINGS.firstNTimeoutMs,
    surfaceReadyTimeoutMs: 20 * 1000,
    surfaceReadyPollMs: 250,
    toolbarReadyTimeoutMs: 8000,
    nativeInitialResponseTimeoutMs: Math.min(USER_SETTINGS.deleteNoProgressMs, USER_SETTINGS.deleteAttemptTimeoutMs),
    deleteProgressPollMs: 250,
    deleteNoProgressMs: USER_SETTINGS.deleteNoProgressMs,
    deleteAttemptTimeoutMs: USER_SETTINGS.deleteAttemptTimeoutMs,
    deleteMaxAttempts: USER_SETTINGS.deleteMaxAttempts,
    nativeErrorRetryMaxAttempts: USER_SETTINGS.nativeErrorRetryMaxAttempts,
    nativeErrorRetryPauseMs: USER_SETTINGS.nativeErrorRetryPauseMs,
    clearMaxPasses: USER_SETTINGS.clearMaxPasses,
    clearSettleMs: 1800,
    residualReadyStableMs: 5000,
    recoverySettleTimeoutMs: 20000,
    maxConsecutiveNoProgressBatches: 3,
    failureFolderName: 'Deletion failures',
    libraryLoadRetryMaxAttempts: 3,
    libraryLoadRetryPauseMs: 5000,
    libraryLoadRetryTimeoutMs: 30000,
    repeatBatchPauseMs: USER_SETTINGS.repeatBatchPauseMs
  });

  const AUTO_START_LABEL = settingsApi.autoStartLabel(CONFIG.autoStartMode);
  const FREEZE_BUTTON_LABEL = `Freeze newest ${CONFIG.keepCount}`;
  const state = {
    running: false,
    stopRequested: false,
    phase: 'IDLE',
    runMode: null,
    runBatchCount: 0,
    runLimitReached: false,
    report: null,
    downloadUrl: null,
    autoDownloadTriggered: false,
    adapter: null,
    originalTop: 0,
    freezeComplete: false,
    keepTargetSatisfied: false,
    allAvailableBelowKeepCount: false,
    freezeCollectionEvidence: null,
    lastProtectedRecheckEvidence: null,
    protectedSetStable: false,
    protectedRecords: [],
    snapshotProtectedIds: new Set(),
    protectedIds: new Set(),
    protectedBoundaryId: null,
    protectedEnvelopeRecords: [],
    additionalProtectedRecords: [],
    additionalProtectedIds: new Set(),
    currentAdditionalProtectedCount: 0,
    cumulativeAdditionalProtectedCount: 0,
    concurrentAdditionsDetected: false,
    snapshotTopMatch: true,
    deletedIds: new Set(),
    completedBatchCount: 0,
    processedBatchCount: 0,
    partialBatchCount: 0,
    deferredIds: new Set(),
    deferredRecords: [],
    movedIds: new Set(),
    currentBatchMoveActive: false,
    currentMoveSubmitted: false,
    currentMoveDialog: null,
    consecutiveNoProgressBatches: 0,
    eligibleExhausted: false,
    recoveryDismissals: [],
    confirmedDeletedCount: 0,
    currentBatchRecords: [],
    currentBatchDestructiveStarted: false,
    currentBatchDeleteInvoked: false,
    deleteControlEvidence: [],
    deleteAttemptLog: [],
    toolbarDeleteInvocations: 0,
    confirmationDeleteInvocations: 0,
    nativeErrorRetryInvocations: 0,
    nativeErrorRetryLog: [],
    libraryLoadRetryLog: [],
    preparingBatchIds: [],
    preparedSelectionReconciliations: [],
    directDeleteWithoutDialogCount: 0,
    firstBatchVerified: false,
    completionReached: false,
    lastError: null,
    recoveryRequired: false,
    settings: USER_SETTINGS,
    launchContext
  };

  const host = document.createElement('section');
  host.id = PANEL_ID;
  host.setAttribute('aria-label', 'Local ChatGPT Library Trimmer configurable delete');
  host.style.position = 'fixed';
  host.style.top = '16px';
  host.style.right = '16px';
  host.style.zIndex = '2147483647';
  host.style.display = 'block';
  document.documentElement.appendChild(host);

  const shadow = host.attachShadow({ mode: 'open' });
  shadow.innerHTML = `
    <style>
      :host { all: initial; }
      * { box-sizing: border-box; }
      .panel {
        width: min(520px, calc(100vw - 32px));
        max-height: calc(100vh - 32px);
        overflow: auto;
        padding: 16px;
        border: 1px solid rgba(127, 127, 127, 0.35);
        border-radius: 12px;
        background: #ffffff;
        color: #171717;
        box-shadow: 0 16px 48px rgba(0, 0, 0, 0.28);
        font-family: -apple-system, BlinkMacSystemFont, "SF Pro Text", system-ui, sans-serif;
        font-size: 13px;
        line-height: 1.4;
      }
      @media (prefers-color-scheme: dark) {
        .panel { background: #1f1f1f; color: #f2f2f2; }
        .muted { color: #b7b7b7 !important; }
        .box, .summary, .protected, .delete-section { border-color: rgba(255, 255, 255, 0.17) !important; }
        code, input[type="text"] { background: rgba(255, 255, 255, 0.08) !important; color: #f2f2f2 !important; }
      }
      .header { display: flex; align-items: flex-start; gap: 12px; }
      h1 { margin: 0; font-size: 17px; line-height: 1.25; }
      .version { margin: 3px 0 0; font-size: 11px; color: #666; }
      .spacer { flex: 1; }
      button, .download {
        min-height: 34px;
        padding: 7px 11px;
        border: 1px solid rgba(127, 127, 127, 0.35);
        border-radius: 8px;
        background: transparent;
        color: inherit;
        font: inherit;
        font-weight: 600;
        text-decoration: none;
        cursor: pointer;
      }
      button.primary { background: #111; color: #fff; border-color: #111; }
      button.danger { background: #b42318; color: #fff; border-color: #b42318; }
      @media (prefers-color-scheme: dark) {
        button.primary { background: #f3f3f3; color: #111; border-color: #f3f3f3; }
      }
      button:disabled, .download[aria-disabled="true"] { opacity: 0.45; cursor: default; pointer-events: none; }
      button.close { min-width: 34px; padding: 4px; font-size: 18px; line-height: 1; }
      .box, .delete-section {
        margin-top: 12px;
        padding: 10px;
        border: 1px solid rgba(127, 127, 127, 0.25);
        border-radius: 9px;
      }
      .warning { border-left: 4px solid #b78103; }
      .safe { border-left: 4px solid #16803c; }
      .error { border-left: 4px solid #b42318; }
      .muted { color: #666; }
      .small { font-size: 11px; }
      code {
        padding: 1px 4px;
        border-radius: 4px;
        background: rgba(0, 0, 0, 0.055);
        font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
        font-size: 11px;
        overflow-wrap: anywhere;
      }
      .confirmations { display: grid; gap: 8px; margin-top: 8px; }
      .confirmation { display: grid; grid-template-columns: 18px 1fr; gap: 8px; align-items: start; }
      .confirmation input { width: 16px; height: 16px; margin: 1px 0 0; }
      .controls { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 12px; }
      .status { margin-top: 12px; white-space: pre-wrap; }
      progress { width: 100%; height: 8px; margin-top: 8px; }
      .summary {
        display: grid;
        grid-template-columns: 1fr auto;
        gap: 5px 12px;
        margin-top: 12px;
        padding: 10px;
        border: 1px solid rgba(127, 127, 127, 0.25);
        border-radius: 9px;
      }
      .summary dt { color: #666; }
      .summary dd { margin: 0; text-align: right; font-weight: 600; max-width: 280px; overflow-wrap: anywhere; }
      .protected {
        margin-top: 12px;
        padding: 10px;
        border: 1px solid rgba(127, 127, 127, 0.25);
        border-radius: 9px;
      }
      .protected h2, .delete-section h2 { margin: 0 0 8px; font-size: 13px; }
      ol { margin: 0; padding-left: 26px; }
      li { margin: 0 0 7px; padding-left: 2px; }
      .file-name { overflow-wrap: anywhere; }
      .file-meta { margin-top: 1px; font-size: 10px; color: #666; overflow-wrap: anywhere; }
      .phrase-label { display: block; margin-top: 8px; }
      input[type="text"] {
        width: 100%;
        margin-top: 6px;
        min-height: 36px;
        border: 1px solid rgba(127, 127, 127, 0.4);
        border-radius: 8px;
        padding: 7px 9px;
        background: rgba(0,0,0,0.035);
        color: inherit;
        font: 12px ui-monospace, SFMono-Regular, Menlo, monospace;
      }
      .hidden { display: none !important; }
    </style>
    <div class="panel" role="dialog" aria-modal="false" aria-labelledby="lclt-title">
      <div class="header">
        <div>
          <h1 id="lclt-title">${CONFIG.scopeLabel} — Configurable Delete</h1>
          <p class="version muted">v0.5.0 · classic Library · recoverable Trash</p>
        </div>
        <div class="spacer"></div>
        <button class="close" id="lclt-close" type="button" aria-label="Close">×</button>
      </div>

      <div class="box error">
        <strong>This version can delete files in the chosen Library scope.</strong>
        It uses ChatGPT's native bulk Delete control and native confirmation dialog. It does not empty Trash or permanently delete files.
      </div>

      <div class="box warning">
        The newest <strong>${CONFIG.keepCount}</strong> exact <code>libfile_…</code> identities must be loaded, frozen, and rechecked before deletion is enabled. Older files in this scope are deleted in batches of up to <strong>${CONFIG.batchSize}</strong>. Unresolved files are skipped after bounded retries and retained in the report. After deletion retries, one native move to <strong>Deletion failures</strong> is attempted. Moved files remain stored and are counted separately. A local recovery log retains failed-file identities; use Settings → Download last run log after a reload. Three consecutive batches with no progress stop the run. Partial batches are reconciled up to <strong>${CONFIG.deleteMaxAttempts}</strong> times, and an exact native <strong>Try again</strong> error action may be invoked up to <strong>${CONFIG.nativeErrorRetryMaxAttempts}</strong> times per attempt.
      </div>

      <div class="box safe">
        <strong>Loaded configuration</strong><br>
        Keep: <strong>${CONFIG.keepCount}</strong> · Batch: <strong>${CONFIG.batchSize}</strong> · Delete attempts: <strong>${CONFIG.deleteMaxAttempts}</strong> · Native error retries: <strong>${CONFIG.nativeErrorRetryMaxAttempts}</strong> · Clear passes: <strong>${CONFIG.clearMaxPasses}</strong><br>
        Auto-start: <strong>${AUTO_START_LABEL}</strong> · Batch pause: <strong>${CONFIG.repeatBatchPauseMs} ms</strong> · Run batch cap: <strong>${CONFIG.maxBatchesPerRun === 0 ? 'unlimited' : CONFIG.maxBatchesPerRun}</strong><br>
        Downloaded reports: <strong>${CONFIG.reportDetail === 'FULL' ? 'include filenames and Library IDs' : 'filenames and Library IDs redacted'}</strong>. Settings are locked for this panel instance.
      </div>

      <div class="box">
        <strong>Required declarations</strong>
        <div class="confirmations">
          <label class="confirmation">
            <input id="lclt-confirm-documents" type="checkbox">
            <span>I confirm this scope: <strong>${CONFIG.scopeLabel}</strong>.</span>
          </label>
          <label class="confirmation">
            <input id="lclt-confirm-sort" type="checkbox">
            <span>I have sorted the current result by <strong>Modified, newest first (shortest time since modification)</strong>.</span>
          </label>
          <label class="confirmation">
            <input id="lclt-confirm-stable" type="checkbox">
            <span>Search is clear, uploads/filter changes are paused, and no Library rows are currently selected.</span>
          </label>
        </div>
      </div>

      <div class="controls">
        <button class="primary" id="lclt-freeze" type="button" disabled>${FREEZE_BUTTON_LABEL}</button>
        <button id="lclt-clear" type="button">Clear selected rows</button>
        <button id="lclt-stop" type="button" disabled>Stop after current batch</button>
        <a class="download" id="lclt-download" aria-disabled="true">Download JSON</a>
      </div>

      <div class="status" id="lclt-status" role="status" aria-live="polite">Complete the three declarations to load and freeze exactly the newest ${CONFIG.keepCount}.</div>
      <progress id="lclt-progress" max="100" value="0"></progress>

      <dl class="summary hidden" id="lclt-summary"></dl>

      <section class="delete-section hidden" id="lclt-delete-section">
        <h2>Repeated deletion</h2>
        <p class="small muted">Run one batch or process older files in this scope. Deletion stays disabled until exactly ${CONFIG.keepCount} newest identities are loaded, frozen and rechecked.</p>
        <label class="phrase-label" for="lclt-phrase">
          Type <code>${CONFIG.confirmationPhrase}</code>
          <input id="lclt-phrase" type="text" autocomplete="off" spellcheck="false">
        </label>
        <div class="controls">
          <button class="danger" id="lclt-delete-one" type="button" disabled>Delete one batch</button>
          <button class="danger" id="lclt-delete-all" type="button" disabled>Delete all older files in this scope</button>
        </div>
      </section>

      <section class="protected hidden" id="lclt-protected">
        <h2 id="lclt-protected-heading">Protected newest ${CONFIG.keepCount} file identities</h2>
        <ol id="lclt-protected-list"></ol>
      </section>
    </div>
  `;

  const ui = {
    close: shadow.getElementById('lclt-close'),
    freeze: shadow.getElementById('lclt-freeze'),
    clear: shadow.getElementById('lclt-clear'),
    stop: shadow.getElementById('lclt-stop'),
    download: shadow.getElementById('lclt-download'),
    status: shadow.getElementById('lclt-status'),
    progress: shadow.getElementById('lclt-progress'),
    summary: shadow.getElementById('lclt-summary'),
    deleteSection: shadow.getElementById('lclt-delete-section'),
    phrase: shadow.getElementById('lclt-phrase'),
    deleteOne: shadow.getElementById('lclt-delete-one'),
    deleteAll: shadow.getElementById('lclt-delete-all'),
    protected: shadow.getElementById('lclt-protected'),
    protectedHeading: shadow.getElementById('lclt-protected-heading'),
    protectedList: shadow.getElementById('lclt-protected-list'),
    confirmDocuments: shadow.getElementById('lclt-confirm-documents'),
    confirmSort: shadow.getElementById('lclt-confirm-sort'),
    confirmStable: shadow.getElementById('lclt-confirm-stable')
  };

  function setStatus(message, kind = 'normal') {
    ui.status.textContent = message;
    ui.status.classList.remove('error');
    if (kind === 'error') ui.status.classList.add('error');
  }

  function normalizeSpace(value) {
    return String(value ?? '').replace(/\s+/g, ' ').trim();
  }

  function isNativeItemId(value) {
    const itemId = normalizeSpace(value);
    return itemId.startsWith(CONFIG.nativeIdPrefix) && itemId.length > CONFIG.nativeIdPrefix.length;
  }


  function declarations() {
    return {
      scopeConfirmed: ui.confirmDocuments.checked,
      newestFirstConfirmed: ui.confirmSort.checked,
      stableTableAndNoSelectionConfirmed: ui.confirmStable.checked
    };
  }

  function declarationsComplete() {
    return Object.values(declarations()).every(Boolean);
  }

  function destructiveConfirmationValid() {
    return normalizeSpace(ui.phrase.value) === CONFIG.confirmationPhrase;
  }

  function updateControls(showDeclarationStatus = false) {
    host.dataset.running = state.running ? 'true' : 'false';
    const hasCurrentSelection = state.currentBatchRecords.length > 0 || selectedNativeIds().length > 0;
    const exactKeepReady =
      state.freezeComplete &&
      state.keepTargetSatisfied &&
      state.protectedSetStable &&
      state.protectedRecords.length === CONFIG.keepCount &&
      !state.recoveryRequired;
    ui.freeze.disabled = state.running || !declarationsComplete() || hasCurrentSelection || state.recoveryRequired;
    ui.clear.disabled = state.running || !hasCurrentSelection || state.recoveryRequired;
    ui.stop.disabled = !state.running;
    ui.deleteOne.disabled = state.running || !exactKeepReady || !destructiveConfirmationValid() || hasCurrentSelection;
    ui.deleteAll.disabled =
      state.running ||
      !exactKeepReady ||
      !destructiveConfirmationValid() ||
      hasCurrentSelection;

    if (showDeclarationStatus && !state.running && !state.freezeComplete) {
      if (declarationsComplete()) {
        setStatus(`Ready to load and freeze exactly the newest ${CONFIG.keepCount} file identities.`);
      } else {
        setStatus(`Complete the three declarations to load and freeze the newest ${CONFIG.keepCount}.`);
      }
    }
  }

  function validateRoute() {
    if (settingsApi.libraryScopeForUrl(location.href) !== CONFIG.libraryScope) {
      throw new Error('The Library scope changed. Reopen the panel and freeze a new protected set on the intended view.');
    }
    if (activeSearchValues().length > 0) {
      throw new Error('Clear Library search before continuing. The protected set must cover the complete chosen view.');
    }
    const foreignSelection = Array.from(document.querySelectorAll('[data-page-table-selection-id][aria-selected="true"]'))
      .some((row) => !isNativeItemId(row.getAttribute('data-page-table-selection-id')));
    if (foreignSelection) throw new Error('A folder or non-file row is selected. Clear native selection before continuing.');
    if (getSortEvidence().explicitlyWrong) throw new Error('Sort Modified newest first (shortest time since modification first), then freeze again.');
  }

  function validateDocumentsView() {
    validateRoute();
    const documentsFilter = document.querySelector('button[aria-label="Clear Documents filter"]');
    const listView = document.querySelector('button[aria-label="List view"][aria-pressed="true"]');
    const scopeMatches = CONFIG.libraryScope === 'documents' ? Boolean(documentsFilter) : !documentsFilter;
    const activeFilters = Array.from(document.querySelectorAll('button[aria-label]'))
      .filter((button) => /^Clear .+ filter$/i.test(button.getAttribute('aria-label') || ''));
    if (!scopeMatches || !listView || activeFilters.length !== (CONFIG.libraryScope === 'documents' ? 1 : 0)) {
      throw new Error('Use List view with only the chosen Documents filter, or All with no filters, then reopen the panel.');
    }
    if (!getSortEvidence().newestModifiedFirst) throw new Error('Choose Modified newest first before freezing or selecting files.');
  }

  function activeSearchValues() {
    const values = [];
    const inputs = document.querySelectorAll('input[type="search"], input[placeholder*="search" i], input[aria-label*="search" i]');
    for (const input of inputs) {
      // File-selection checkboxes can contain SEARCH in their filename label.
      // Their default value is "on", not an active Library search query.
      if (input.type !== 'text' && input.type !== 'search') continue;
      const value = normalizeSpace(input.value);
      if (value) values.push(value);
    }
    return [...new Set(values)];
  }

  function getMountedRows() {
    return Array.from(document.querySelectorAll(CONFIG.rowSelector))
      .filter((row) => row.isConnected)
      .sort((left, right) => {
        const delta = left.getBoundingClientRect().top - right.getBoundingClientRect().top;
        if (Math.abs(delta) > 0.5) return delta;
        const relation = left.compareDocumentPosition(right);
        return relation & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1;
      });
  }

  function parseRow(row) {
    const itemId = normalizeSpace(row.getAttribute('data-page-table-selection-id'));
    if (!itemId) return { kind: 'skip', reason: 'missing-selection-id' };
    if (!isNativeItemId(itemId)) {
      return { kind: 'skip', itemId, reason: 'non-native-or-non-file-id' };
    }

    // Protected-set membership is authorized solely by the exact Library item identity.
    // Filename and row-action controls are optional display metadata.
    const expectedActionTestId = `${CONFIG.actionTestIdPrefix}${itemId}`;
    const actionButton = Array.from(row.querySelectorAll('button[data-testid]')).find(
      (button) => button.getAttribute('data-testid') === expectedActionTestId
    ) ?? null;

    const actionLabel = normalizeSpace(actionButton?.getAttribute('aria-label'));
    const prefixMatch = actionLabel.match(/^Open actions menu for\s+(.+)$/i);
    let filename = prefixMatch ? normalizeSpace(prefixMatch[1]) : '';

    if (!filename) {
      const nameButton = Array.from(row.querySelectorAll('button[aria-label]')).find((button) => {
        if (button === actionButton || button.getAttribute('aria-haspopup') === 'menu') return false;
        const label = normalizeSpace(button.getAttribute('aria-label'));
        return Boolean(label) && label.toLowerCase() !== 'select';
      });
      filename = normalizeSpace(nameButton?.getAttribute('aria-label'));
    }

    const cells = Array.from(row.querySelectorAll(':scope > [role="gridcell"]'))
      .map((cell) => normalizeSpace(cell.textContent))
      .filter(Boolean);
    const metadata = cells
      .filter((cellText) => !filename || (cellText !== filename && !filename.includes(cellText)))
      .slice(0, 4);

    return {
      kind: 'file',
      itemId,
      filename: filename || '(name unavailable; protected by Library item identity)',
      filenameReadable: Boolean(filename),
      metadata,
      actionTestId: expectedActionTestId,
      actionControlFound: Boolean(actionButton),
      selectionTestId: `${CONFIG.selectionTestIdPrefix}${itemId}`,
      selected: isRowSelected(row),
      protectionAuthority: 'data-page-table-selection-id'
    };
  }

  function findRowById(itemId) {
    for (const row of document.querySelectorAll(CONFIG.rowSelector)) {
      if (normalizeSpace(row.getAttribute('data-page-table-selection-id')) === itemId) return row;
    }
    return null;
  }

  function parseBatchRow(row) {
    const itemId = normalizeSpace(row.getAttribute('data-page-table-selection-id'));
    if (!isNativeItemId(itemId)) {
      return { kind: 'skip', itemId, reason: 'non-native-or-non-file-id' };
    }
    const bridge = getSelectionBridge(row, itemId);
    if (!bridge) {
      return { kind: 'ambiguous', itemId, reason: 'matching-selection-bridge-not-found' };
    }

    const fullRecord = parseRow(row);
    if (fullRecord.kind === 'file') return fullRecord;
    return {
      kind: 'file',
      itemId,
      filename: '(filename not required during selection mode)',
      metadata: [],
      actionTestId: `${CONFIG.actionTestIdPrefix}${itemId}`,
      selectionTestId: `${CONFIG.selectionTestIdPrefix}${itemId}`,
      selected: isRowSelected(row)
    };
  }

  function isRowSelected(row) {
    return normalizeSpace(row?.getAttribute('aria-selected')).toLowerCase() === 'true';
  }

  function selectedNativeIds() {
    return getMountedRows()
      .filter((row) => isRowSelected(row))
      .map((row) => normalizeSpace(row.getAttribute('data-page-table-selection-id')))
      .filter((itemId) => isNativeItemId(itemId));
  }

  function getSelectionBridge(row, itemId) {
    const expected = `${CONFIG.selectionTestIdPrefix}${itemId}`;
    return Array.from(row.querySelectorAll('button[data-testid]'))
      .find((button) => button.getAttribute('data-testid') === expected) ?? null;
  }


  async function waitForSelectionState(itemId, expected, allowMissing = !expected) {
    const deadline = performance.now() + CONFIG.selectionTimeoutMs;
    while (performance.now() < deadline) {
      assertNotStopped();
      const row = findRowById(itemId);
      if (!row && allowMissing) return null;
      if (row && isRowSelected(row) === expected) return row;
      await sleep(CONFIG.selectionPollMs);
    }

    await sleep(CONFIG.selectionLateGraceMs);
    const finalRow = findRowById(itemId);
    if (!finalRow && allowMissing) return null;
    if (finalRow && isRowSelected(finalRow) === expected) return finalRow;
    throw new Error(`Row ${itemId} did not reach aria-selected=${expected} within the bounded wait.`);
  }

  async function setRowSelection(row, expected, allowMissing = !expected) {
    if (expected) validateDocumentsView();
    const itemId = normalizeSpace(row.getAttribute('data-page-table-selection-id'));
    if (!isNativeItemId(itemId)) {
      throw new Error('Refused to change a row without an exact native libfile_ identity.');
    }

    // A prior selection can cause the page to replace the remaining row nodes.
    // Wait only for this exact identity; never use a detached captured node.
    const deadline = performance.now() + CONFIG.selectionTimeoutMs;
    let waitedForRow = false;
    let currentRow;
    while (true) {
      assertNotStopped();
      if (expected) validateDocumentsView();
      else validateRoute();
      currentRow = findRowById(itemId);
      if (currentRow?.isConnected && performance.now() <= deadline) break;
      if (allowMissing) return;
      if (performance.now() >= deadline) {
        throw new Error(`The exact row ${itemId} did not reconnect within ${CONFIG.selectionTimeoutMs / 1000} seconds. No selection click was issued for it.`);
      }
      waitedForRow = true;
      await sleep(Math.min(CONFIG.selectionPollMs, deadline - performance.now()));
    }

    if (expected) {
      if (waitedForRow || currentRow !== row) {
        // The ordering may also have changed while the node was absent.
        assertSelectedRowsBelowCurrentBoundary([itemId]);
      }
      if (state.protectedIds.has(itemId) || state.deletedIds.has(itemId)) {
        throw new Error(`Refused to select a protected or already deleted identity: ${itemId}.`);
      }
    }
    if (isRowSelected(currentRow) === expected) return;
    const bridge = getSelectionBridge(currentRow, itemId);
    if (!bridge) throw new Error(`Exact selection bridge not found for ${itemId}.`);
    if (!bridge.isConnected || !currentRow.contains(bridge)) {
      throw new Error(`Exact selection bridge is not connected to row ${itemId}.`);
    }
    if (bridge.disabled || bridge.getAttribute('aria-disabled') === 'true') {
      throw new Error(`Selection bridge is disabled for ${itemId}.`);
    }

    bridge.click();
    if (CONFIG.selectionActionDelayMs > 0) await sleep(CONFIG.selectionActionDelayMs);
    await waitForSelectionState(itemId, expected, allowMissing);
  }

  function hasUsableBox(element) {
    return element instanceof Element && element.clientHeight > 0 && element.clientWidth > 0;
  }

  function hasScrollableStyle(element) {
    if (!(element instanceof Element)) return false;
    const style = getComputedStyle(element);
    const overflow = `${style.overflowY} ${style.overflow}`;
    return /auto|scroll|overlay/.test(overflow);
  }

  function hasScrollRange(element) {
    return element instanceof Element && element.scrollHeight > element.clientHeight + 2;
  }

  function isExplicitScrollRoot(element) {
    return element instanceof Element && element.matches(CONFIG.explicitScrollRootSelector);
  }

  function candidateContainsRow(element, firstRow) {
    return !firstRow || element === firstRow || element.contains(firstRow);
  }

  function findScrollElement(firstRow = document.querySelector(CONFIG.rowSelector)) {
    const explicitAncestor = firstRow?.closest(CONFIG.explicitScrollRootSelector) ?? null;
    if (hasUsableBox(explicitAncestor) && candidateContainsRow(explicitAncestor, firstRow)) {
      return explicitAncestor;
    }

    let current = firstRow?.parentElement ?? null;
    while (current && current !== document.body && current !== document.documentElement) {
      if (hasUsableBox(current) && candidateContainsRow(current, firstRow) && hasScrollableStyle(current)) {
        return current;
      }
      current = current.parentElement;
    }

    const selectors = [
      CONFIG.explicitScrollRootSelector,
      CONFIG.tableScrollSurfaceSelector,
      '[data-testid="page-table-container"]',
      'main',
      '[role="main"]'
    ].join(',');

    const candidates = Array.from(document.querySelectorAll(selectors))
      .filter((element) => hasUsableBox(element))
      .filter((element) => candidateContainsRow(element, firstRow))
      .filter((element) => isExplicitScrollRoot(element) || hasScrollableStyle(element));

    if (candidates.length > 0) {
      candidates.sort((left, right) => {
        const leftExplicit = isExplicitScrollRoot(left) ? 1 : 0;
        const rightExplicit = isExplicitScrollRoot(right) ? 1 : 0;
        if (leftExplicit !== rightExplicit) return rightExplicit - leftExplicit;
        const leftRange = hasScrollRange(left) ? 1 : 0;
        const rightRange = hasScrollRange(right) ? 1 : 0;
        if (leftRange !== rightRange) return rightRange - leftRange;
        return left.getBoundingClientRect().height - right.getBoundingClientRect().height;
      });
      return candidates[0];
    }

    const documentScroller = document.scrollingElement;
    if (
      documentScroller &&
      candidateContainsRow(documentScroller, firstRow) &&
      (hasScrollRange(documentScroller) || documentScroller.scrollHeight > window.innerHeight + 2)
    ) {
      return documentScroller;
    }
    return null;
  }

  function describeElement(element) {
    if (!(element instanceof Element)) return null;
    const style = getComputedStyle(element);
    return {
      tag: element.tagName.toLowerCase(),
      id: element.id || '',
      dataScrollRoot: element.hasAttribute('data-scroll-root'),
      dataScrollFromTop: element.hasAttribute('data-scroll-from-top'),
      dataTestId: normalizeSpace(element.getAttribute('data-testid')),
      overflowY: style.overflowY,
      clientHeight: element.clientHeight,
      scrollHeight: element.scrollHeight,
      scrollTop: element.scrollTop
    };
  }

  function captureDomDiagnostics(selectedScrollElement = null) {
    const explicitRoots = Array.from(document.querySelectorAll(CONFIG.explicitScrollRootSelector));
    return {
      matchingRowCount: document.querySelectorAll(CONFIG.rowSelector).length,
      nativeIdentityRowCount: getMountedRows().filter((row) =>
        isNativeItemId(row.getAttribute('data-page-table-selection-id'))
      ).length,
      selectionIdElementCount: document.querySelectorAll('[data-page-table-selection-id]').length,
      selectableRowCount: document.querySelectorAll('[data-page-table-selectable-row="true"][data-page-table-selection-id]').length,
      exactSelectionBridgeCount: document.querySelectorAll('button[data-testid^="artifact-checkbox-bridge-libfile_"]').length,
      exactActionControlCount: document.querySelectorAll('button[data-testid^="file-row-actions-libfile_"]').length,
      legacyRowCount: document.querySelectorAll('[data-page-table-row="true"][data-page-table-selection-id]').length,
      rowItemCount: document.querySelectorAll('[data-page-table-row-item="true"]').length,
      dataScrollRootCount: explicitRoots.length,
      dataScrollFromTopCount: document.querySelectorAll('[data-scroll-from-top]').length,
      pageTableBackgroundCount: document.querySelectorAll('[data-testid="page-table-background"], [data-page-table-background="true"]').length,
      firstRowFound: Boolean(document.querySelector(CONFIG.rowSelector)),
      selectedScrollElement: describeElement(selectedScrollElement),
      explicitScrollRoots: explicitRoots.slice(0, 8).map(describeElement)
    };
  }

  async function waitForLibrarySurface() {
    const deadline = performance.now() + CONFIG.surfaceReadyTimeoutMs;
    let lastDiagnostics = captureDomDiagnostics(null);
    while (performance.now() < deadline) {
      assertNotStopped();
      validateRoute();
      const firstRow = document.querySelector(CONFIG.rowSelector);
      const scrollElement = findScrollElement(firstRow);
      lastDiagnostics = captureDomDiagnostics(scrollElement);
      if (firstRow && scrollElement) return { scrollElement, diagnostics: lastDiagnostics };
      await sleep(CONFIG.surfaceReadyPollMs);
    }
    throw new Error(
      'The Library row/scroll surface was not ready after 20 seconds. ' +
      `Matching rows: ${lastDiagnostics.matchingRowCount}; ` +
      `selection-ID elements: ${lastDiagnostics.selectionIdElementCount}; ` +
      `data-scroll-root elements: ${lastDiagnostics.dataScrollRootCount}.`
    );
  }

  function createScrollAdapter(element) {
    const isDocument = element === document.scrollingElement;
    return {
      element,
      get top() {
        return isDocument ? window.scrollY : element.scrollTop;
      },
      set top(value) {
        const safe = Math.max(0, Number(value) || 0);
        if (isDocument) window.scrollTo(0, safe);
        else element.scrollTop = safe;
      },
      get clientHeight() {
        return isDocument ? window.innerHeight : element.clientHeight;
      },
      get scrollHeight() {
        return element.scrollHeight;
      },
      get maxTop() {
        return Math.max(0, this.scrollHeight - this.clientHeight);
      }
    };
  }

  async function verifyScrollAdapter(adapter) {
    const originalTop = adapter.top;
    const maxTop = adapter.maxTop;
    if (maxTop <= 2) {
      return {
        method: 'no-positive-scroll-range-observed/v0.4.4',
        verified: false,
        positiveScrollRange: false,
        originalTop: Math.round(originalTop),
        restoredTop: Math.round(originalTop),
        maxTop: Math.round(maxTop),
        clientHeight: adapter.clientHeight,
        scrollHeight: adapter.scrollHeight
      };
    }

    const distance = Math.min(12, Math.max(2, maxTop));
    const targetTop = originalTop + distance <= maxTop
      ? originalTop + distance
      : Math.max(0, originalTop - distance);

    adapter.top = targetTop;
    await sleep(80);
    const observedTop = adapter.top;
    adapter.top = originalTop;
    await sleep(80);
    const restoredTop = adapter.top;

    if (Math.abs(observedTop - originalTop) < 0.75) {
      throw new Error(
        `The selected Library scroll root did not respond to a reversible scroll probe ` +
        `(original=${Math.round(originalTop)}, target=${Math.round(targetTop)}, observed=${Math.round(observedTop)}).`
      );
    }
    if (Math.abs(restoredTop - originalTop) >= 0.75) {
      throw new Error(
        `The selected Library scroll root moved during the probe but did not restore exactly ` +
        `(original=${Math.round(originalTop)}, restored=${Math.round(restoredTop)}).`
      );
    }

    return {
      method: 'reversible-scrollTop-probe/v0.4.4',
      verified: true,
      positiveScrollRange: true,
      originalTop: Math.round(originalTop),
      targetTop: Math.round(targetTop),
      observedTop: Math.round(observedTop),
      restoredTop: Math.round(restoredTop),
      maxTop: Math.round(maxTop)
    };
  }

  function visibleSignature(adapter) {
    const ids = getMountedRows()
      .map((row) => `${normalizeSpace(row.getAttribute('data-page-table-selection-id'))}:${normalizeSpace(row.getAttribute('aria-selected'))}`)
      .filter(Boolean)
      .join('|');
    return `${Math.round(adapter.top)}:${adapter.scrollHeight}:${ids}`;
  }

  function sleep(milliseconds) {
    return new Promise((resolve) => window.setTimeout(resolve, milliseconds));
  }

  function assertNotStopped() {
    // A stop request may interrupt scanning/selection. Once native Delete has
    // started for a batch, the current batch is allowed to settle or fail;
    // the stop is then honored before another batch begins.
    if (state.stopRequested && !state.currentBatchDestructiveStarted) {
      const error = new Error('Operation stopped by user.');
      error.name = 'OperationStoppedError';
      throw error;
    }
  }

  async function waitForSettle(adapter) {
    const deadline = performance.now() + CONFIG.settleTimeoutMs;
    let previous = '';
    let stable = 0;
    while (performance.now() < deadline) {
      assertNotStopped();
      await sleep(CONFIG.settlePollMs);
      const signature = visibleSignature(adapter);
      if (signature === previous) stable += 1;
      else stable = 0;
      previous = signature;
      if (stable >= CONFIG.settleStablePolls) return;
    }
  }

  function collectMounted(seen, skipped, ambiguous) {
    let added = 0;
    for (const row of getMountedRows()) {
      const record = parseRow(row);
      if (record.kind === 'file') {
        if (!seen.has(record.itemId)) {
          seen.set(record.itemId, { ...record, ordinal: seen.size + 1 });
          added += 1;
        }
      } else if (record.kind === 'ambiguous') {
        const key = `${record.itemId ?? 'unknown'}:${record.reason}`;
        ambiguous.set(key, record);
      } else {
        const key = `${record.itemId ?? 'unknown'}:${record.reason}`;
        skipped.set(key, record);
      }
    }
    return added;
  }

  function percentFor(adapter) {
    if (adapter.maxTop <= 0) return 100;
    return Math.max(0, Math.min(100, (adapter.top / adapter.maxTop) * 100));
  }

  async function collectFirstN(adapter, count) {
    const seen = new Map();
    const started = performance.now();
    let bottomStable = 0;
    let bottomProbeCount = 0;
    let stableBottomReached = false;
    let timedOut = false;

    adapter.top = 0;
    await waitForSettle(adapter);

    while (seen.size < count) {
      assertNotStopped();
      validateRoute();
      if (performance.now() - started > CONFIG.firstNTimeoutMs) {
        timedOut = true;
        break;
      }

      collectMounted(seen, new Map(), new Map());
      ui.progress.value = Math.min(100, (seen.size / count) * 100);
      setStatus(`Loading and freezing newest identities… ${Math.min(seen.size, count)} of ${count} identified.`);
      if (seen.size >= count) break;

      const nearBottom = adapter.top + adapter.clientHeight >= adapter.scrollHeight - 6;
      if (nearBottom) {
        bottomProbeCount += 1;
        const beforeHeight = adapter.scrollHeight;
        const beforeSeen = seen.size;

        // The Library initially mounted only 20 rows in the live report. Re-touching
        // the current bottom and waiting gives ChatGPT time to append the next batch.
        adapter.top = adapter.maxTop;
        await sleep(CONFIG.bottomPauseMs);
        await waitForSettle(adapter);
        collectMounted(seen, new Map(), new Map());

        const grew = adapter.scrollHeight > beforeHeight + 4;
        const gained = seen.size > beforeSeen;
        if (grew || gained) bottomStable = 0;
        else bottomStable += 1;

        ui.progress.value = Math.min(100, (seen.size / count) * 100);
        setStatus(
          `Loading and freezing newest identities… ${Math.min(seen.size, count)} of ${count} identified.\n` +
          `Bottom probe ${bottomProbeCount}; stable rounds ${bottomStable}/${CONFIG.firstNBottomStableRounds}.`
        );

        if (seen.size >= count) break;
        if (bottomStable >= CONFIG.firstNBottomStableRounds) {
          stableBottomReached = true;
          break;
        }
        continue;
      }

      bottomStable = 0;
      const step = Math.max(CONFIG.minimumStepPx, Math.floor(adapter.clientHeight * CONFIG.stepFraction));
      const next = Math.min(adapter.maxTop, adapter.top + step);
      if (next <= adapter.top + 1) {
        adapter.top = adapter.maxTop;
        await sleep(CONFIG.bottomPauseMs);
      } else {
        adapter.top = next;
      }
      await waitForSettle(adapter);
    }

    const records = Array.from(seen.values()).slice(0, count);
    return {
      records,
      requestedCount: count,
      observedCount: seen.size,
      reachedRequestedCount: records.length === count,
      stableBottomReached,
      timedOut,
      bottomProbeCount,
      stableBottomRounds: bottomStable,
      elapsedMs: Math.round(performance.now() - started),
      finalScrollTop: Math.round(adapter.top),
      finalScrollHeight: Math.round(adapter.scrollHeight),
      finalMaxTop: Math.round(adapter.maxTop)
    };
  }

  function getSortEvidence() {
    const controls = Array.from(document.querySelectorAll(
      '[data-page-table-list-header="true"] button[data-page-table-header-cell-focus-target="true"]'
    ));
    const active = controls.filter((button) => button.getAttribute('aria-pressed') === 'true');
    const modified = active.find((button) => normalizeSpace(button.textContent) === 'Modified');
    const arrow = modified?.querySelector('svg');
    // Observed September 13: active Modified + this rotated sort arrow displays
    // newest modified files first. Folders precede files and are never eligible.
    const knownArrow = arrow?.querySelector('use')?.getAttribute('href')?.endsWith('#75ee4d');
    const newestModifiedFirst = active.length === 1 && Boolean(modified) &&
      Boolean(knownArrow) && arrow.classList.contains('rotate-180');
    return {
      machineDetected: controls.length > 0,
      newestModifiedFirst,
      explicitlyWrong: controls.length > 0 && !newestModifiedFirst,
      headers: controls.map((button) => ({
        text: normalizeSpace(button.textContent),
        active: button.getAttribute('aria-pressed') === 'true',
        direction: button === modified && newestModifiedFirst ? 'descending' : 'unverified'
      }))
    };
  }

  function getDocumentFilterEvidence() {
    const selector = [
      'button', '[role="button"]', '[role="option"]', '[role="menuitemcheckbox"]',
      '[role="checkbox"]', '[aria-pressed]', '[aria-selected]', '[aria-checked]'
    ].join(',');

    const candidates = Array.from(document.querySelectorAll(selector))
      .map((element) => {
        const text = normalizeSpace(element.textContent);
        const ariaLabel = normalizeSpace(element.getAttribute('aria-label'));
        const title = normalizeSpace(element.getAttribute('title'));
        const searchable = `${text} ${ariaLabel} ${title}`.toLowerCase();
        if (!/\bdocuments?\b/.test(searchable)) return null;
        const signals = {
          ariaPressed: normalizeSpace(element.getAttribute('aria-pressed')),
          ariaSelected: normalizeSpace(element.getAttribute('aria-selected')),
          ariaChecked: normalizeSpace(element.getAttribute('aria-checked')),
          dataState: normalizeSpace(element.getAttribute('data-state'))
        };
        const active =
          signals.ariaPressed === 'true' ||
          signals.ariaSelected === 'true' ||
          signals.ariaChecked === 'true' ||
          /^(active|checked|on|selected)$/.test(signals.dataState.toLowerCase());
        return {
          tag: element.tagName.toLowerCase(),
          role: normalizeSpace(element.getAttribute('role')),
          text: text.slice(0, 160),
          ariaLabel: ariaLabel.slice(0, 160),
          title: title.slice(0, 160),
          signals,
          active
        };
      })
      .filter(Boolean)
      .slice(0, 20);

    return {
      machineDetectedActive: settingsApi.libraryScopeForUrl(location.href) === CONFIG.libraryScope &&
        (CONFIG.libraryScope === 'all' || Boolean(document.querySelector('button[aria-label="Clear Documents filter"]'))),
      libraryScope: CONFIG.libraryScope,
      routeCategory: new URL(location.href).searchParams.get('category'),
      candidates
    };
  }

  async function sha256Hex(text) {
    const data = new TextEncoder().encode(text);
    const digest = await crypto.subtle.digest('SHA-256', data);
    return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
  }

  function sameIds(left, right) {
    if (left.length !== right.length) return false;
    return left.every((record, index) => record.itemId === right[index].itemId);
  }


  function orderedNativeRecords() {
    const seen = new Set();
    const records = [];
    for (const row of getMountedRows()) {
      const record = parseRow(row);
      if (record.kind !== 'file' || seen.has(record.itemId)) continue;
      seen.add(record.itemId);
      records.push({ ...record, ordinal: records.length + 1 });
    }
    return records;
  }

  function analyzeProtectedEnvelope(records, frozenRecords = state.protectedRecords) {
    const frozenIds = frozenRecords.map(record => record.itemId);
    const frozenSet = new Set(frozenIds);
    const matched = new Set();
    const observedFrozen = [];
    const envelope = [];
    const additional = [];
    let orderError = frozenSet.size !== frozenIds.length ? 'Duplicate frozen protected identity.' : null;
    for (const record of records) {
      if (matched.size === frozenIds.length) break;
      envelope.push({...record, ordinal: envelope.length + 1});
      if (frozenSet.has(record.itemId)) {
        if (matched.has(record.itemId)) { orderError = 'Duplicate mounted protected identity.'; break; }
        matched.add(record.itemId);
        observedFrozen.push(record.itemId);
      } else additional.push(record);
    }
    // Protection is by exact identity. A permutation cannot release an original
    // protected file: the envelope ends only after EVERY frozen ID is found.
    // Every intervening file is additionally protected, including new arrivals.
    const complete = !orderError && frozenIds.length > 0 && matched.size === frozenIds.length;
    return {
      complete, matchedFrozenCount: matched.size, frozenCount: frozenIds.length,
      boundaryId: complete ? envelope.at(-1).itemId : null,
      envelope, additional, orderError,
      relativeOrderChanged: complete && observedFrozen.some((id, i) => id !== frozenIds[i]),
      signature: envelope.map(record => record.itemId).join('\n')
    };
  }

  function commitProtectedEnvelope(analysis) {
    if (!analysis.complete || analysis.orderError) {
      throw new Error(analysis.orderError || 'The complete frozen protected boundary could not be reconstructed.');
    }

    if (CONFIG.arrivalPolicy === 'STOP' && analysis.additional.length > 0) {
      throw new Error(
        `${analysis.additional.length} row(s) appeared above or inside the frozen protected boundary. ` +
        'The configured strict concurrent-row policy requires a new freeze.'
      );
    }

    const cumulative = new Map(state.additionalProtectedRecords.map((record) => [record.itemId, record]));
    for (const record of analysis.additional) {
      if (!state.snapshotProtectedIds.has(record.itemId)) cumulative.set(record.itemId, record);
    }
    state.additionalProtectedRecords = [...cumulative.values()];
    state.additionalProtectedIds = new Set(cumulative.keys());
    state.currentAdditionalProtectedCount = analysis.additional.length;
    state.cumulativeAdditionalProtectedCount = state.additionalProtectedRecords.length;
    state.concurrentAdditionsDetected = state.cumulativeAdditionalProtectedCount > 0;
    state.snapshotTopMatch = analysis.additional.length === 0 && analysis.envelope.length === state.protectedRecords.length;
    state.protectedEnvelopeRecords = analysis.envelope;
    state.protectedIds = new Set([...state.snapshotProtectedIds, ...state.additionalProtectedIds]);
  }

  async function collectProtectedEnvelope(adapter) {
    if (state.protectedRecords.length === 0 || !state.protectedBoundaryId) {
      throw new Error('No frozen protected snapshot is available.');
    }

    const started = performance.now();
    let stableRounds = 0;
    let previousSignature = null;
    let bottomStable = 0;
    let previousHeight = -1;
    let lastAnalysis = null;

    adapter.top = 0;
    await waitForSettle(adapter);

    while (performance.now() - started <= CONFIG.firstNTimeoutMs) {
      assertNotStopped();
      validateRoute();
      const records = orderedNativeRecords();
      const analysis = analyzeProtectedEnvelope(records);
      lastAnalysis = analysis;
      if (analysis.orderError) throw new Error(analysis.orderError);

      if (analysis.complete) {
        if (analysis.signature === previousSignature) stableRounds += 1;
        else stableRounds = 1;
        previousSignature = analysis.signature;
        setStatus(
          `Rechecking frozen boundary… ${analysis.matchedFrozenCount}/${analysis.frozenCount} snapshot identities found; ` +
          `${analysis.additional.length} additional protected row(s); stability ${stableRounds}/2.`
        );
        if (stableRounds >= 2) {
          return {
            ...analysis,
            timedOut: false,
            stableRounds,
            elapsedMs: Math.round(performance.now() - started),
            observedMountedCount: records.length,
            finalScrollTop: Math.round(adapter.top),
            finalScrollHeight: Math.round(adapter.scrollHeight),
            finalMaxTop: Math.round(adapter.maxTop)
          };
        }
        await sleep(CONFIG.freezeStabilityPauseMs);
        await waitForSettle(adapter);
        continue;
      }

      stableRounds = 0;
      previousSignature = null;
      const nearBottom = adapter.top + adapter.clientHeight >= adapter.scrollHeight - 6;
      if (nearBottom) {
        const beforeHeight = adapter.scrollHeight;
        adapter.top = adapter.maxTop;
        await sleep(CONFIG.bottomPauseMs);
        await waitForSettle(adapter);
        if (adapter.scrollHeight > beforeHeight + 4 || adapter.scrollHeight !== previousHeight) bottomStable = 0;
        else bottomStable += 1;
        previousHeight = adapter.scrollHeight;
        if (bottomStable >= CONFIG.firstNBottomStableRounds) break;
      } else {
        bottomStable = 0;
        previousHeight = adapter.scrollHeight;
        const step = Math.max(CONFIG.minimumStepPx, Math.floor(adapter.clientHeight * CONFIG.stepFraction));
        adapter.top = Math.min(adapter.maxTop, adapter.top + step);
        await waitForSettle(adapter);
      }
    }

    const detail = lastAnalysis
      ? `${lastAnalysis.matchedFrozenCount}/${lastAnalysis.frozenCount} frozen identities were found`
      : 'no frozen identities were reconstructed';
    throw new Error(`The frozen protected boundary could not be reconstructed before timeout or stable bottom (${detail}).`);
  }

  async function collectStableTopN(adapter, count) {
    const started = performance.now();
    const observations = [];
    let candidate = null;
    let stableRounds = 0;

    while (performance.now() - started <= CONFIG.firstNTimeoutMs) {
      const collection = await collectFirstN(adapter, count);
      observations.push(collection);
      if (collection.records.length === 0) {
        throw new Error('No native libfile_ row identities were found.');
      }
      if (collection.records.length < count) {
        return {
          records: collection.records,
          observations,
          stableRounds: 1,
          keepTargetSatisfied: false,
          allAvailableBelowKeepCount: collection.stableBottomReached,
          elapsedMs: Math.round(performance.now() - started)
        };
      }

      if (candidate && sameIds(candidate, collection.records)) stableRounds += 1;
      else {
        candidate = collection.records;
        stableRounds = 1;
      }

      setStatus(
        `Stabilizing newest-${count} snapshot… matching observation ${stableRounds}/${CONFIG.freezeStabilityRounds}.`
      );
      if (stableRounds >= CONFIG.freezeStabilityRounds) {
        return {
          records: candidate,
          observations,
          stableRounds,
          keepTargetSatisfied: true,
          allAvailableBelowKeepCount: false,
          elapsedMs: Math.round(performance.now() - started)
        };
      }
      await sleep(CONFIG.freezeStabilityPauseMs);
    }

    throw new Error(`The newest-${count} snapshot did not stabilize within the configured protected-set timeout.`);
  }

  const ACTIONABLE_CONTROL_SELECTOR = 'button, [role="button"], input[type="button"], input[type="submit"]';

  function labelledByText(element) {
    const ids = normalizeSpace(element.getAttribute('aria-labelledby')).split(' ').filter(Boolean);
    const root = element.getRootNode();
    return normalizeSpace(ids.map((id) => {
      const local = typeof root?.getElementById === 'function' ? root.getElementById(id) : null;
      return local?.textContent || document.getElementById(id)?.textContent || '';
    }).join(' '));
  }

  function accessibleName(element) {
    const inputValue = element instanceof HTMLInputElement ? element.value : '';
    return normalizeSpace(
      element.getAttribute('aria-label') ||
      labelledByText(element) ||
      element.getAttribute('title') ||
      inputValue ||
      element.innerText ||
      element.textContent
    );
  }

  function isVisibleEnabledControl(element) {
    if (!(element instanceof HTMLElement)) return false;
    if (element.disabled || normalizeSpace(element.getAttribute('aria-disabled')).toLowerCase() === 'true') return false;
    const style = getComputedStyle(element);
    if (style.display === 'none' || style.visibility === 'hidden' || style.opacity === '0') return false;
    return element.getClientRects().length > 0;
  }

  function deepQueryAll(root, selector) {
    const results = [];
    const seenElements = new Set();
    const seenRoots = new Set();
    const queue = [root];
    while (queue.length > 0) {
      const current = queue.shift();
      if (!current || seenRoots.has(current)) continue;
      seenRoots.add(current);
      if (current instanceof Element && current.matches(selector) && !seenElements.has(current)) {
        seenElements.add(current);
        results.push(current);
      }
      if (typeof current.querySelectorAll !== 'function') continue;
      for (const element of current.querySelectorAll(selector)) {
        if (!seenElements.has(element)) {
          seenElements.add(element);
          results.push(element);
        }
      }
      for (const element of current.querySelectorAll('*')) {
        if (element.shadowRoot) queue.push(element.shadowRoot);
      }
    }
    return results;
  }

  function composedParent(element) {
    if (!(element instanceof Element)) return null;
    if (element.assignedSlot) return element.assignedSlot;
    if (element.parentElement) return element.parentElement;
    const root = element.getRootNode();
    return root && root.host instanceof Element ? root.host : null;
  }

  function composedContains(ancestor, descendant) {
    let current = descendant;
    while (current) {
      if (current === ancestor) return true;
      current = composedParent(current);
    }
    return false;
  }

  function composedCommonAncestor(left, right) {
    const leftAncestors = new Set();
    let current = left;
    while (current) {
      leftAncestors.add(current);
      current = composedParent(current);
    }
    current = right;
    while (current) {
      if (leftAncestors.has(current)) return current;
      current = composedParent(current);
    }
    return null;
  }

  function visibleRect(element) {
    if (!(element instanceof Element)) return null;
    const rect = element.getBoundingClientRect();
    if (!Number.isFinite(rect.left) || rect.width <= 0 || rect.height <= 0) return null;
    return rect;
  }

  function controlAssociationMode(dialog, control) {
    if (composedContains(host, control)) return null;
    if (composedContains(dialog, control)) return 'dialog-descendant';
    if (control.closest?.(`[data-testid="${CONFIG.toolbarTestId}"]`)) return null;

    const dialogRect = visibleRect(dialog);
    const controlRect = visibleRect(control);
    if (dialogRect && controlRect) {
      const centerX = controlRect.left + controlRect.width / 2;
      const centerY = controlRect.top + controlRect.height / 2;
      const horizontallyNear = centerX >= dialogRect.left - 40 && centerX <= dialogRect.right + 40;
      const verticallyNear = centerY >= dialogRect.top - 40 && centerY <= dialogRect.bottom + 240;
      if (horizontallyNear && verticallyNear) return 'dialog-spatial-region';
    }

    const common = composedCommonAncestor(dialog, control);
    if (common && common !== document.body && common !== document.documentElement) {
      const commonRect = visibleRect(common);
      const viewportArea = Math.max(1, innerWidth * innerHeight);
      const commonArea = commonRect ? commonRect.width * commonRect.height : viewportArea;
      if (commonArea < viewportArea * 0.9 && /\bdelete\b/i.test(normalizeSpace(common.textContent))) {
        return 'shared-modal-container';
      }
    }
    return null;
  }

  function visibleDeleteDialogs() {
    return deepQueryAll(document, 'dialog, [role="dialog"], [role="alertdialog"]')
      .filter((dialog) => dialog instanceof HTMLElement && isVisibleEnabledControl(dialog))
      .filter((dialog) => !composedContains(host, dialog))
      .filter((dialog) => /\bdelete\b/i.test(normalizeSpace(dialog.innerText || dialog.textContent)));
  }

  function dialogControlRecords(dialog) {
    const records = new Map();
    for (const control of deepQueryAll(dialog, ACTIONABLE_CONTROL_SELECTOR)) {
      if (!isVisibleEnabledControl(control)) continue;
      records.set(control, {
        control,
        associationMode: 'dialog-descendant',
        label: accessibleName(control)
      });
    }
    for (const control of deepQueryAll(document, ACTIONABLE_CONTROL_SELECTOR)) {
      if (records.has(control) || !isVisibleEnabledControl(control)) continue;
      const associationMode = controlAssociationMode(dialog, control);
      if (!associationMode) continue;
      records.set(control, {
        control,
        associationMode,
        label: accessibleName(control)
      });
    }
    return [...records.values()];
  }

  function confirmationInspection() {
    const dialogs = visibleDeleteDialogs();
    const candidatesByButton = new Map();
    const retryCandidatesByButton = new Map();
    const diagnostics = [];
    for (const dialog of dialogs) {
      const dialogText = normalizeSpace(dialog.innerText || dialog.textContent);
      const containsRecentlyDeletedText = /\brecently deleted\b/i.test(dialogText);
      // Current Library wording establishes recoverability explicitly. Merely
      // mentioning Trash, or exposing a button called Delete, is insufficient.
      const containsRecoverableTrashText = /\bwill be moved to trash and permanently deleted after 30 days\b/i.test(dialogText);
      const containsRecoverableDeleteText = containsRecentlyDeletedText || containsRecoverableTrashText;
      const controls = dialogControlRecords(dialog);
      const controlLabels = controls.map((entry) => entry.label).filter(Boolean);
      const permanentActionLabels = controlLabels.filter((label) => /(?:delete forever|delete permanently|permanently delete|erase permanently|empty trash)/i.test(label));
      for (const entry of controls) {
        const label = entry.label.toLowerCase();
        const exactDeleteConfirmation = /^delete(?:\s+\d+)?(?:\s+(?:files?|documents?|items?))?$/.test(label);
        const isRecallConfirmation = entry.control.getAttribute('data-testid') === 'confirm-delete-recall-file-button';
        const qualifiedDeleteConfirmation = containsRecentlyDeletedText || (containsRecoverableTrashText && isRecallConfirmation);
        const exactNativeRetry = /^try again$/.test(label);
        if (exactDeleteConfirmation && qualifiedDeleteConfirmation && permanentActionLabels.length === 0 && !candidatesByButton.has(entry.control)) {
          candidatesByButton.set(entry.control, { dialog, ...entry, containsRecentlyDeletedText, containsRecoverableTrashText });
        }
        if (
          exactNativeRetry &&
          containsRecoverableDeleteText &&
          permanentActionLabels.length === 0 &&
          !retryCandidatesByButton.has(entry.control)
        ) {
          retryCandidatesByButton.set(entry.control, { dialog, ...entry, containsRecentlyDeletedText, containsRecoverableTrashText });
        }
      }
      const rect = visibleRect(dialog);
      const headingCount = normalizeSpace(dialog.querySelector('h1, h2, h3, [role="heading"]')?.textContent)
        .match(/^Delete (\d+) files?\?$/i);
      diagnostics.push({
        role: normalizeSpace(dialog.getAttribute('role')) || dialog.tagName.toLowerCase(),
        textLength: dialogText.length,
        deleteHeadingCount: headingCount ? Number(headingCount[1]) : null,
        busy: dialog.getAttribute('aria-busy') === 'true' ||
          Boolean(dialog.querySelector('[aria-busy="true"], [role="progressbar"]')),
        containsDeleteText: /\bdelete\b/i.test(dialogText),
        containsRecentlyDeletedText,
        containsRecoverableTrashText,
        containsTryAgainText: /\btry again\b/i.test(dialogText),
        associatedControlCount: controls.length,
        buttonLabels: controlLabels.slice(0, 20),
        retryActionLabels: controlLabels.filter((label) => /^try again$/i.test(label)).slice(0, 10),
        associationModes: [...new Set(controls.map((entry) => entry.associationMode))],
        permanentActionLabels: permanentActionLabels.slice(0, 10),
        rect: rect ? {
          left: Math.round(rect.left),
          top: Math.round(rect.top),
          width: Math.round(rect.width),
          height: Math.round(rect.height)
        } : null
      });
    }

    const candidates = [...candidatesByButton.values()];
    if (candidates.length > 1) {
      throw new Error(`Expected exactly one associated Delete confirmation control; found ${candidates.length}.`);
    }
    if (candidates.length === 1) {
      const candidate = candidates[0];
      return {
        kind: 'READY',
        confirmationDeleteButton: candidate.control,
        dialog: candidate.dialog,
        evidence: {
          dialogRole: normalizeSpace(candidate.dialog.getAttribute('role')) || candidate.dialog.tagName.toLowerCase(),
          dialogTextLength: normalizeSpace(candidate.dialog.innerText || candidate.dialog.textContent).length,
          confirmLabel: candidate.label,
          associationMode: candidate.associationMode,
          dataTestId: normalizeSpace(candidate.control.getAttribute('data-testid')),
          containsRecentlyDeletedText: candidate.containsRecentlyDeletedText,
          containsRecoverableTrashText: candidate.containsRecoverableTrashText
        },
        diagnostics
      };
    }

    const retryCandidates = [...retryCandidatesByButton.values()];
    if (retryCandidates.length > 1) {
      throw new Error(`Expected at most one associated native Try again control; found ${retryCandidates.length}.`);
    }
    if (retryCandidates.length === 1) {
      const candidate = retryCandidates[0];
      return {
        kind: 'RETRY_READY',
        nativeRetryButton: candidate.control,
        evidence: {
          dialogRole: normalizeSpace(candidate.dialog.getAttribute('role')) || candidate.dialog.tagName.toLowerCase(),
          dialogTextLength: normalizeSpace(candidate.dialog.innerText || candidate.dialog.textContent).length,
          retryLabel: candidate.label,
          associationMode: candidate.associationMode,
          containsRecentlyDeletedText: candidate.containsRecentlyDeletedText,
          containsRecoverableTrashText: candidate.containsRecoverableTrashText
        },
        diagnostics
      };
    }

    return {
      kind: dialogs.length > 0 ? 'PENDING' : 'NONE',
      diagnostics
    };
  }

  function nativeToolbarControls() {
    // The current Library renders bulk actions in a floating control group.
    // Keep both observed containers; unrelated page/dialog Delete buttons are excluded.
    const selector = `[data-testid="${CONFIG.toolbarTestId}"], [data-testid="${CONFIG.floatingToolbarTestId}"]`;
    const controls = new Map();
    for (const toolbar of document.querySelectorAll(selector)) {
      for (const element of toolbar.querySelectorAll('button, [role="button"]')) {
        if (isVisibleEnabledControl(element)) controls.set(element, { toolbar, element });
      }
    }
    return Array.from(controls.values());
  }

  function findDeleteControlEvidence() {
    return nativeToolbarControls()
      .map(({ toolbar, element }) => ({
        label: accessibleName(element),
        dataTestId: normalizeSpace(element.getAttribute('data-testid')),
        role: normalizeSpace(element.getAttribute('role')) || element.tagName.toLowerCase(),
        toolbarTestId: normalizeSpace(toolbar.getAttribute('data-testid'))
      }))
      .filter((entry) => /\bdelete\b|\btrash\b/.test(`${entry.label} ${entry.dataTestId}`.toLowerCase()))
      .slice(0, 10);
  }

  async function verifyProtectedSet(adapter) {
    try {
      const collection = await collectProtectedEnvelope(adapter);
      state.lastProtectedRecheckEvidence = collection;
      state.protectedSetStable = collection.complete && !collection.orderError;
      if (!state.protectedSetStable) {
        throw new Error('The frozen protected snapshot is missing or out of order. No further deletion was authorized.');
      }
      commitProtectedEnvelope(collection);
      return collection;
    } catch (error) {
      state.protectedSetStable = false;
      throw error;
    }
  }

  function assertProtectedNotSelected() {
    for (const row of document.querySelectorAll(CONFIG.rowSelector)) {
      const itemId = normalizeSpace(row.getAttribute('data-page-table-selection-id'));
      if (state.protectedIds.has(itemId) && isRowSelected(row)) {
        throw new Error(`Protected row became selected: ${itemId}.`);
      }
    }
  }


  function assertSelectedRowsBelowCurrentBoundary(selectedIds) {
    const analysis = analyzeProtectedEnvelope(orderedNativeRecords(), state.protectedRecords);
    if (analysis.orderError) throw new Error(analysis.orderError);
    if (!analysis.complete) {
      throw new Error('The complete frozen boundary was not present immediately before native Delete.');
    }
    commitProtectedEnvelope(analysis);
    const protectedPrefix = new Set(analysis.envelope.map((record) => record.itemId));
    const overlap = selectedIds.filter((itemId) => protectedPrefix.has(itemId));
    if (overlap.length > 0) {
      throw new Error(`${overlap.length} selected row(s) entered the protected boundary immediately before Delete.`);
    }
  }

  function sameIdSet(left, right) {
    if (left.length !== right.length) return false;
    const rightSet = new Set(right);
    return left.every((value) => rightSet.has(value));
  }

  function assertLibraryLoadRecoveryAllowed() {
    assertNotStopped();
    validateDocumentsView();
    if (!['SELECTING', 'VERIFYING_PROTECTED_SET', 'RECOVERING_LIBRARY_TABLE'].includes(state.phase) ||
        state.currentBatchDeleteInvoked || state.currentBatchMoveActive || state.currentBatchDestructiveStarted ||
        state.currentBatchRecords.length || state.recoveryRequired) {
      throw new Error('Library listing recovery is permitted only before a native batch operation.');
    }
    const dialogs = deepQueryAll(document, 'dialog, [role="dialog"], [role="alertdialog"]')
      .filter(dialog => dialog.isConnected && !composedContains(host, dialog) &&
        dialog.getAttribute('aria-hidden') !== 'true' && isVisibleEnabledControl(dialog));
    if (dialogs.length) throw new Error('A native dialog blocks Library listing recovery.');
  }

  function libraryLoadFailureInspection() {
    // Exact native table error observed in Safari. A filename, toast, own panel,
    // or Delete-dialog retry cannot substitute for this read-only listing action.
    const candidates = [];
    for (const table of document.querySelectorAll('main [data-testid="page-table-background"]')) {
      for (const button of table.querySelectorAll('button')) {
        const panel = button.parentElement;
        if (!button.isConnected || !isVisibleEnabledControl(button) ||
            accessibleName(button) !== 'Try again' || !panel ||
            button.closest('dialog, [role="dialog"], [role="alertdialog"], [data-page-table-selection-id]')) continue;
        const children = Array.from(panel.children);
        if (children.length !== 2 || children[0].tagName !== 'P' || children[1] !== button ||
            normalizeSpace(children[0].textContent) !== 'Failed to load files.') continue;
        candidates.push(button);
      }
    }
    if (candidates.length > 1) throw new Error('Ambiguous native Library loading retries.');
    return candidates[0] ?? null;
  }

  async function recoverLibraryListing(attempt) {
    assertLibraryLoadRecoveryAllowed();
    if (!libraryLoadFailureInspection()) return false;
    state.phase = 'RECOVERING_LIBRARY_TABLE';
    state.protectedSetStable = false;
    const entry = {attempt, batchNumber: state.processedBatchCount + 1,
      at: new Date().toISOString(), action: 'NATIVE_LISTING_RETRY', submitted: false, recovered: false};
    state.libraryLoadRetryLog.push(entry);
    await writeRecoveryJournal();
    setStatus(`Library files did not load. Waiting before retry ${attempt}/${CONFIG.libraryLoadRetryMaxAttempts}…`);
    await sleep(CONFIG.libraryLoadRetryPauseMs * attempt);
    assertLibraryLoadRecoveryAllowed();
    const listingRetryButton = libraryLoadFailureInspection();
    if (listingRetryButton) {
      entry.submitted = true;
      listingRetryButton.click();
    }
    const deadline = performance.now() + CONFIG.libraryLoadRetryTimeoutMs;
    while (performance.now() < deadline) {
      assertLibraryLoadRecoveryAllowed();
      if (!libraryLoadFailureInspection() && getMountedRows().length > 0) break;
      await sleep(CONFIG.surfaceReadyPollMs);
    }
    if (libraryLoadFailureInspection() || !getMountedRows().length) {
      const error = new Error('The native Library listing did not recover within its bounded wait.');
      error.code = 'LCLT_LISTING_NOT_RECOVERED';
      throw error;
    }
    const surface = await waitForLibrarySurface();
    state.adapter = createScrollAdapter(surface.scrollElement);
    assertLibraryLoadRecoveryAllowed();
    // Clear the unfinished selection through its observed native toolbar. Rows
    // outside the reloaded first page may still be selected in the application.
    const clearControls = nativeToolbarControls().filter(({element}) => accessibleName(element) === 'Clear selection');
    if (clearControls.length > 1) throw new Error('Ambiguous native selection cleanup after listing recovery.');
    if (clearControls.length === 1) {
      await writeRecoveryJournal();
      assertLibraryLoadRecoveryAllowed();
      const fresh = nativeToolbarControls().filter(({element}) => accessibleName(element) === 'Clear selection');
      if (fresh.length !== 1 || fresh[0].element !== clearControls[0].element) {
        throw new Error('Native selection cleanup changed before use.');
      }
      const listingClearButton = fresh[0].element;
      listingClearButton.click();
      const clearDeadline = performance.now() + CONFIG.selectionTimeoutMs;
      while (performance.now() < clearDeadline) {
        assertLibraryLoadRecoveryAllowed();
        if (!nativeToolbarControls().some(({element}) => accessibleName(element) === 'Clear selection') &&
            selectedNativeIds().length === 0) break;
        await sleep(CONFIG.selectionPollMs);
      }
    }
    assertLibraryLoadRecoveryAllowed();
    if (selectedNativeIds().length ||
        nativeToolbarControls().some(({element}) => accessibleName(element) === 'Clear selection')) {
      throw new Error('Unfinished native selection could not be cleared after listing recovery.');
    }
    state.preparingBatchIds = [];
    entry.recovered = true;
    await writeRecoveryJournal();
    // The caller must reload and reverify the ORIGINAL frozen identities before
    // rebuilding a selection. Recovery never creates a new protected snapshot.
    return true;
  }

  async function prepareBatchWithListingRecovery() {
    let retries = 0;
    while (true) {
      try {
        state.phase = 'VERIFYING_PROTECTED_SET';
        setStatus(`Rechecking the protected ${CONFIG.keepCount} file identities before selecting the next batch…`);
        await verifyProtectedSet(state.adapter);
        assertProtectedNotSelected();
        state.phase = 'SELECTING';
        return await scanAndSelectNextBatch(state.adapter);
      } catch (error) {
        if (error?.name === 'OperationStoppedError') throw error;
        assertLibraryLoadRecoveryAllowed();
        if (!libraryLoadFailureInspection()) throw error;
        while (libraryLoadFailureInspection()) {
          if (retries >= CONFIG.libraryLoadRetryMaxAttempts) {
            throw new Error(`Library listing recovery exhausted ${retries} bounded retries. No new Delete was issued.`);
          }
          retries += 1;
          try { await recoverLibraryListing(retries); break; }
          catch (recoveryError) {
            assertLibraryLoadRecoveryAllowed();
            if (recoveryError?.code !== 'LCLT_LISTING_NOT_RECOVERED' || !libraryLoadFailureInspection()) throw recoveryError;
          }
        }
      }
    }
  }

  function assertPreparedSelectionSafe(ids) {
    assertNotStopped();
    validateDocumentsView();
    if (state.currentBatchDeleteInvoked || state.currentBatchMoveActive || state.recoveryRequired ||
        !['SELECTING', 'DELETING'].includes(state.phase)) {
      throw new Error('Prepared selection reconciliation is only permitted before native Delete.');
    }
    const ownedIds = state.phase === 'SELECTING' ? state.preparingBatchIds : state.currentBatchRecords.map(record => record.itemId);
    if (!ids.length || ids.length > CONFIG.batchSize || new Set(ids).size !== ids.length ||
        ids.some(id => !isNativeItemId(id) || !ownedIds.includes(id))) {
      throw new Error('Prepared selection is not bound to the exact owned batch identities.');
    }
    const dialogs = deepQueryAll(document, 'dialog, [role="dialog"], [role="alertdialog"]')
      .filter(dialog => dialog.isConnected && !composedContains(host, dialog) &&
        dialog.getAttribute('aria-hidden') !== 'true' && isVisibleEnabledControl(dialog));
    if (dialogs.length) throw new Error('A native dialog blocks prepared selection reconciliation.');
    if (ids.some(id => state.protectedIds.has(id) || state.deletedIds.has(id) || state.deferredIds.has(id))) {
      throw new Error('A prepared identity is protected, already deleted, or deferred.');
    }
    assertProtectedNotSelected();
    const selected = selectedNativeIds();
    if (selected.some(id => !ids.includes(id))) throw new Error('An unexpected native selection is outside the prepared batch.');
    assertSelectedRowsBelowCurrentBoundary(ids);
  }

  async function reconcilePreparedSelection(adapter, ids) {
    const entry = {batchNumber: state.processedBatchCount + 1, targetCount: ids.length,
      at: new Date().toISOString(), rounds: [], complete: false};
    state.preparedSelectionReconciliations.push(entry);
    for (let pass = 1; pass <= CONFIG.preparedSelectionMaxPasses; pass += 1) {
      assertNotStopped();
      validateDocumentsView();
      await verifyProtectedSet(adapter);
      assertPreparedSelectionSafe(ids);
      const before = batchPresence(ids);
      const round = {pass, missingBefore: before.absent.length,
        selectedBefore: before.presentSelected.length, unselectedBefore: before.presentUnselected.length, reselected: 0};
      entry.rounds.push(round);
      if (before.absent.length) {
        setStatus(`Reloading ${before.absent.length} temporarily unmounted prepared rows; keeping the exact ${ids.length}-file batch…`);
        // Scroll only to reacquire these exact IDs. Absence before Delete is
        // never deletion evidence and never permits substitution with other rows.
        const unresolved = await scanForKnownIds(adapter, before.absent, async () => {
          assertPreparedSelectionSafe(ids);
          return true;
        }, true);
        if (unresolved.size) {
          throw new Error(`Could not reload ${unresolved.size} exact prepared identities. No Delete was issued.`);
        }
      }
      assertPreparedSelectionSafe(ids);
      let presence = batchPresence(ids);
      if (presence.absent.length) continue;
      for (const itemId of presence.presentUnselected) {
        assertPreparedSelectionSafe(ids);
        const row = findRowById(itemId);
        if (!row?.isConnected) break;
        if (!isRowSelected(row)) {
          await setRowSelection(row, true, false);
          round.reselected += 1;
        }
      }
      assertPreparedSelectionSafe(ids);
      presence = batchPresence(ids);
      if (presence.absent.length || !sameIdSet(ids, selectedNativeIds())) continue;
      await sleep(CONFIG.preparedSelectionStableMs);
      assertPreparedSelectionSafe(ids);
      presence = batchPresence(ids);
      round.missingAfter = presence.absent.length;
      round.selectedAfter = presence.presentSelected.length;
      if (!presence.absent.length && sameIdSet(ids, selectedNativeIds())) {
        entry.complete = true;
        return;
      }
    }
    throw new Error(`Exact prepared selection did not stabilize within ${CONFIG.preparedSelectionMaxPasses} passes. No Delete was issued.`);
  }

  async function scanAndSelectNextBatch(adapter) {
    state.preparingBatchIds = [];
    const selected = [];
    const encounteredEligible = new Set();
    const started = performance.now();
    let bottomStable = 0;
    let previousHeight = -1;
    let boundaryObserved = false;

    adapter.top = 0;
    await waitForSettle(adapter);

    try {
      while (selected.length < CONFIG.batchSize) {
        assertNotStopped();
        validateRoute();
        if (performance.now() - started > CONFIG.operationTimeoutMs) {
          throw new Error('Batch preparation exceeded ten minutes.');
        }

        const orderedRecords = orderedNativeRecords();
        const analysis = analyzeProtectedEnvelope(orderedRecords, state.protectedRecords);
        if (analysis.orderError) throw new Error(analysis.orderError);
        const protectedPrefixIds = new Set();
        if (analysis.complete) {
          commitProtectedEnvelope(analysis);
          boundaryObserved = true;
          for (const record of analysis.envelope) protectedPrefixIds.add(record.itemId);
        }

        let newEligibleThisRound = 0;
        for (const row of getMountedRows()) {
          const itemId = normalizeSpace(row.getAttribute('data-page-table-selection-id'));
          if (!isNativeItemId(itemId)) continue;

          // No row is eligible until the complete frozen boundary is present in
          // the current ordered DOM. Recompute this prefix every round so rows
          // inserted at the top during a long scan cannot inherit an old
          // boundaryCrossed=true state and become deletion candidates.
          if (!analysis.complete || protectedPrefixIds.has(itemId)) {
            if (isRowSelected(row) && !encounteredEligible.has(itemId)) {
              throw new Error(`A protected-prefix row was already selected: ${itemId}. Clear native selections before continuing.`);
            }
            continue;
          }

          if (encounteredEligible.has(itemId)) continue;
          const record = parseBatchRow(row);
          if (record.kind !== 'file') continue;
          encounteredEligible.add(itemId);

          if (isRowSelected(row)) {
            throw new Error(`Pre-existing selected row detected: ${record.itemId}. Clear all native selections before continuing.`);
          }
          if (state.protectedIds.has(record.itemId) || state.deletedIds.has(record.itemId) || state.deferredIds.has(record.itemId)) continue;

          state.preparingBatchIds.push(itemId);
          await setRowSelection(row, true, false);
          selected.push({
            ...record,
            deletionOrdinal: state.confirmedDeletedCount + selected.length + 1
          });
          newEligibleThisRound += 1;
          ui.progress.value = (selected.length / CONFIG.batchSize) * 100;
          setStatus(`Selecting deletion batch ${state.processedBatchCount + 1}… ${selected.length} of ${CONFIG.batchSize} older rows selected.`);
          if (selected.length >= CONFIG.batchSize) break;
        }

        if (selected.length >= CONFIG.batchSize) break;
        const nearBottom = adapter.top + adapter.clientHeight >= adapter.scrollHeight - 6;
        if (nearBottom) {
          const beforeHeight = adapter.scrollHeight;
          await sleep(CONFIG.bottomPauseMs);
          assertNotStopped();
          const grew = adapter.scrollHeight > beforeHeight + 4;
          if (newEligibleThisRound > 0 || grew || adapter.scrollHeight !== previousHeight) bottomStable = 0;
          else bottomStable += 1;
          previousHeight = adapter.scrollHeight;
          adapter.top = adapter.maxTop;
          await waitForSettle(adapter);
          if (bottomStable >= CONFIG.bottomStableRounds) break;
          continue;
        }

        bottomStable = 0;
        previousHeight = adapter.scrollHeight;
        const step = Math.max(CONFIG.minimumStepPx, Math.floor(adapter.clientHeight * CONFIG.stepFraction));
        const next = Math.min(adapter.maxTop, adapter.top + step);
        if (next <= adapter.top + 1) await sleep(CONFIG.bottomPauseMs);
        else {
          adapter.top = next;
          await waitForSettle(adapter);
        }
      }

      if (!boundaryObserved) {
        throw new Error('The frozen protected boundary was not reached while preparing the deletion batch.');
      }

      // Reconstruct the boundary once more after selection. New rows may have
      // arrived while the page was being traversed; they are protected rather
      // than added to the deletion selection.
      const batchIds = selected.map((record) => record.itemId);
      if (batchIds.length) await reconcilePreparedSelection(adapter, batchIds);
      else await verifyProtectedSet(adapter);
      assertProtectedNotSelected();
      const selectedIds = selectedNativeIds();
      if (!sameIdSet(batchIds, selectedIds)) {
        throw new Error(`Selected-row verification mismatch: expected ${batchIds.length}, observed ${selectedIds.length}.`);
      }
      if (batchIds.some((itemId) => state.protectedIds.has(itemId))) {
        throw new Error('A selected deletion identity entered the protected snapshot envelope.');
      }
      if (new Set(batchIds).size !== batchIds.length) throw new Error('Duplicate item identity detected while preparing the batch.');
      state.preparingBatchIds = [];
      return selected;
    } catch (error) {
      if (libraryLoadFailureInspection()) throw error;
      const priorStop = state.stopRequested;
      state.stopRequested = false;
      try {
        await clearSelectionByIds(adapter, state.preparingBatchIds, false);
      } catch (_) {
        // The report records any residual selection; preserve the original error.
      }
      state.stopRequested = priorStop;
      throw error;
    }
  }

  async function scanForKnownIds(adapter, targetIds, callback, respectStop = true) {
    const unresolved = new Set(targetIds);
    if (unresolved.size === 0) return unresolved;
    const started = performance.now();
    let bottomStable = 0;
    let previousHeight = -1;

    adapter.top = 0;
    if (respectStop) await waitForSettle(adapter);
    else await sleep(100);

    while (unresolved.size > 0) {
      if (respectStop) assertNotStopped();
      validateRoute();
      if (performance.now() - started > CONFIG.operationTimeoutMs) break;

      let resolvedThisRound = 0;
      for (const row of getMountedRows()) {
        const itemId = normalizeSpace(row.getAttribute('data-page-table-selection-id'));
        if (!unresolved.has(itemId)) continue;
        const resolved = await callback(row, itemId);
        if (resolved) {
          unresolved.delete(itemId);
          resolvedThisRound += 1;
        }
      }

      if (unresolved.size === 0) break;
      const nearBottom = adapter.top + adapter.clientHeight >= adapter.scrollHeight - 6;
      if (nearBottom) {
        const beforeHeight = adapter.scrollHeight;
        await sleep(CONFIG.bottomPauseMs);
        const grew = adapter.scrollHeight > beforeHeight + 4;
        if (resolvedThisRound > 0 || grew || adapter.scrollHeight !== previousHeight) bottomStable = 0;
        else bottomStable += 1;
        previousHeight = adapter.scrollHeight;
        adapter.top = adapter.maxTop;
        if (respectStop) await waitForSettle(adapter);
        else await sleep(100);
        if (bottomStable >= CONFIG.bottomStableRounds) break;
        continue;
      }

      bottomStable = 0;
      previousHeight = adapter.scrollHeight;
      const step = Math.max(CONFIG.minimumStepPx, Math.floor(adapter.clientHeight * CONFIG.stepFraction));
      adapter.top = Math.min(adapter.maxTop, adapter.top + step);
      if (respectStop) await waitForSettle(adapter);
      else await sleep(100);
    }
    return unresolved;
  }

  async function clearSelectionByIds(adapter, ids, respectStop = true) {
    let residual = new Set(ids);
    for (let pass = 1; pass <= CONFIG.clearMaxPasses && residual.size > 0; pass += 1) {
      const targetThisPass = [...residual];
      await scanForKnownIds(adapter, targetThisPass, async (row, itemId) => {
        if (!isRowSelected(row)) return true;
        try {
          if (!respectStop) state.stopRequested = false;
          await setRowSelection(row, false, true);
        } catch (_) {
          // Reconcile the full residual set after this pass; do not fail on one delayed React update.
        }
        const live = findRowById(itemId);
        return !live || !isRowSelected(live);
      }, respectStop);

      await sleep(CONFIG.clearSettleMs);
      residual = new Set([...residual].filter((itemId) => {
        const row = findRowById(itemId);
        return Boolean(row && isRowSelected(row));
      }));
    }
    if (residual.size > 0) {
      throw new Error(`Could not clear ${residual.size} selected row(s) after ${CONFIG.clearMaxPasses} reconciliation passes.`);
    }
  }

  async function ensureIdsSelected(adapter, ids) {
    const target = ids.filter((itemId) => {
      const row = findRowById(itemId);
      return Boolean(row && !isRowSelected(row));
    });
    if (target.length === 0) return;
    const unresolved = await scanForKnownIds(adapter, target, async (row) => {
      if (isRowSelected(row)) return true;
      try {
        await setRowSelection(row, true, false);
      } catch (_) {
        return false;
      }
      return isRowSelected(findRowById(normalizeSpace(row.getAttribute('data-page-table-selection-id'))));
    }, true);
    if (unresolved.size > 0) throw new Error(`Could not reselect ${unresolved.size} residual row(s) for deletion retry.`);
  }

  function batchPresence(ids) {
    const absent = [];
    const presentSelected = [];
    const presentUnselected = [];
    for (const itemId of ids) {
      const row = findRowById(itemId);
      if (!row) absent.push(itemId);
      else if (isRowSelected(row)) presentSelected.push(itemId);
      else presentUnselected.push(itemId);
    }
    return {
      absent,
      presentSelected,
      presentUnselected,
      present: [...presentSelected, ...presentUnselected]
    };
  }

  function deletionTableHealth() {
    const records = orderedNativeRecords();
    const analysis = analyzeProtectedEnvelope(records, state.protectedRecords);
    const scrollRootConnected = Boolean(state.adapter?.element?.isConnected);
    const healthy = Boolean(
      scrollRootConnected &&
      analysis.complete &&
      !analysis.orderError &&
      records.length >= state.protectedRecords.length
    );
    return {
      healthy,
      scrollRootConnected,
      mountedNativeCount: records.length,
      matchedFrozenCount: analysis.matchedFrozenCount,
      frozenCount: analysis.frozenCount,
      protectedBoundaryComplete: analysis.complete,
      protectedRelativeOrderChanged: analysis.relativeOrderChanged,
      orderError: analysis.orderError,
      reason: healthy
        ? null
        : analysis.orderError ||
          (!scrollRootConnected
            ? 'scroll-root-disconnected'
            : records.length === 0
              ? 'native-table-temporarily-empty'
              : `protected-boundary-incomplete-${analysis.matchedFrozenCount}-of-${analysis.frozenCount}`)
    };
  }

  function authoritativeBatchPresence(ids) {
    const presence = batchPresence(ids);
    const tableHealth = deletionTableHealth();
    return {
      ...presence,
      authoritative: tableHealth.healthy,
      tableHealth
    };
  }

  function findUniqueToolbarDeleteControl() {
    const candidates = nativeToolbarControls()
      .filter(({ element }) => accessibleName(element).toLowerCase() === 'delete');
    if (candidates.length === 0) return null;
    if (candidates.length !== 1) {
      throw new Error(`Expected exactly one visible native toolbar Delete control; found ${candidates.length}.`);
    }
    const candidate = candidates[0];
    return {
      toolbarDeleteButton: candidate.element,
      evidence: {
        label: accessibleName(candidate.element),
        dataTestId: normalizeSpace(candidate.element.getAttribute('data-testid')),
        toolbarTestId: normalizeSpace(candidate.toolbar.getAttribute('data-testid'))
      }
    };
  }

  async function waitForUniqueToolbarDeleteControl() {
    const deadline = performance.now() + CONFIG.toolbarReadyTimeoutMs;
    while (performance.now() < deadline) {
      validateRoute();
      assertProtectedNotSelected();
      const candidate = findUniqueToolbarDeleteControl();
      if (candidate) return candidate;
      await sleep(100);
    }
    throw new Error('The native bulk Delete control did not become available after the batch was selected.');
  }

  function visibleDialogDiagnostics() {
    try {
      return confirmationInspection().diagnostics.slice(0, 10);
    } catch (error) {
      return [{ inspectionError: error instanceof Error ? error.message : String(error) }];
    }
  }

  function findUniqueConfirmationDeleteControl() {
    const inspection = confirmationInspection();
    if (inspection.kind !== 'READY') return null;
    return {
      confirmationDeleteButton: inspection.confirmationDeleteButton,
      evidence: inspection.evidence
    };
  }


  function createNativeRetryContext() {
    return {
      invocations: 0,
      confirmationIssued: false,
      lastInvocationAt: Number.NEGATIVE_INFINITY,
      evidence: []
    };
  }

  async function clickBoundedNativeRetry(inspection, retryContext, attemptNumber) {
    if (inspection.kind !== 'RETRY_READY') return false;
    if (CONFIG.nativeErrorRetryMaxAttempts === 0) {
      throw new Error(
        'ChatGPT exposed an exact native Try again action after the soft-delete request failed, but native error retries are disabled in Settings.'
      );
    }
    if (retryContext.invocations >= CONFIG.nativeErrorRetryMaxAttempts) {
      throw new Error(
        `The native Try again action remained after ${CONFIG.nativeErrorRetryMaxAttempts} bounded retry attempt(s).`
      );
    }

    const waitMs = Math.max(
      0,
      CONFIG.nativeErrorRetryPauseMs - (performance.now() - retryContext.lastInvocationAt)
    );
    if (waitMs > 0) await sleep(waitMs);

    validateRoute();
    const fresh = confirmationInspection();
    if (fresh.kind !== 'RETRY_READY') return false;
    const nativeRetry = {
      nativeRetryButton: fresh.nativeRetryButton,
      evidence: fresh.evidence
    };
    retryContext.invocations += 1;
    retryContext.lastInvocationAt = performance.now();
    retryContext.evidence.push({
      ...nativeRetry.evidence,
      retryOrdinal: retryContext.invocations,
      batchNumber: state.processedBatchCount + 1,
      deleteAttemptNumber: attemptNumber
    });
    state.nativeErrorRetryInvocations += 1;
    state.nativeErrorRetryLog.push(retryContext.evidence.at(-1));
    nativeRetry.nativeRetryButton.click();
    setStatus(
      `ChatGPT reported a transient native deletion failure for batch ${state.processedBatchCount + 1}.\n` +
      `Pressed its exact Try again action (${retryContext.invocations}/${CONFIG.nativeErrorRetryMaxAttempts}); waiting for the same batch to reconcile…`
    );
    await sleep(250);
    return true;
  }

  async function waitForNativeDeleteResponse(batchIds, attemptNumber, toolbarEvidence, clickedConfirmations, retryContext) {
    const started = performance.now();
    const initialPresence = authoritativeBatchPresence(batchIds);
    const initialPresent = initialPresence.present.length;
    let pendingDialogSeen = false;
    let progressSeen = false;
    let tableUnavailableSeen = !initialPresence.authoritative;

    while (performance.now() - started < CONFIG.deleteAttemptTimeoutMs) {
      validateRoute();
      assertProtectedNotSelected();
      const current = authoritativeBatchPresence(batchIds);
      const inspection = confirmationInspection();

      if (inspection.kind === 'READY') {
        const confirmation = {
          confirmationDeleteButton: inspection.confirmationDeleteButton,
          evidence: inspection.evidence
        };
        if (!clickedConfirmations.has(confirmation.confirmationDeleteButton)) {
          clickedConfirmations.add(confirmation.confirmationDeleteButton);
          state.confirmationDeleteInvocations += 1;
          state.currentBatchDeleteInvoked = true;
          retryContext.confirmationIssued = true;
          clickNativeConfirmation(confirmation);
          return {
            attemptNumber,
            mode: toolbarEvidence ? 'DIALOG_CONFIRMED' : 'PENDING_DIALOG_CONFIRMED',
            toolbar: toolbarEvidence,
            confirmation: confirmation.evidence,
            nativeErrorRetries: [...retryContext.evidence],
            delayedDialogRecovery: pendingDialogSeen || progressSeen || tableUnavailableSeen
          };
        }
        pendingDialogSeen = true;
      } else if (inspection.kind === 'RETRY_READY') {
        pendingDialogSeen = true;
        await clickBoundedNativeRetry(inspection, retryContext, attemptNumber);
        continue;
      }

      if (!current.authoritative) {
        tableUnavailableSeen = true;
        pendingDialogSeen = pendingDialogSeen || inspection.kind !== 'NONE';
        setStatus(
          `Native Delete is active for batch ${state.processedBatchCount + 1}, attempt ${attemptNumber}/${CONFIG.deleteMaxAttempts}.\n` +
          `The Library table is temporarily non-authoritative (${current.tableHealth.reason}); waiting rather than treating missing rows as deleted…`
        );
        await sleep(150);
        continue;
      }

      if (current.present.length < initialPresent) progressSeen = true;
      if (current.present.length === 0) {
        if (inspection.kind === 'NONE') {
          state.directDeleteWithoutDialogCount += 1;
          return {
            attemptNumber,
            mode: 'DIRECT_DELETE_COMPLETED_WITHOUT_DIALOG',
            toolbar: toolbarEvidence,
            confirmation: null,
            nativeErrorRetries: [...retryContext.evidence],
            delayedDialogRecovery: pendingDialogSeen || tableUnavailableSeen
          };
        }
        pendingDialogSeen = true;
        setStatus(
          `All target rows for batch ${state.processedBatchCount + 1} are authoritatively absent.\n` +
          'Waiting for the remaining native Delete dialog to close before continuing…'
        );
        await sleep(150);
        continue;
      }

      if (inspection.kind === 'PENDING') {
        pendingDialogSeen = true;
        setStatus(
          `Native Delete dialog detected for batch ${state.processedBatchCount + 1}, attempt ${attemptNumber}/${CONFIG.deleteMaxAttempts}.\n` +
          'Waiting for its associated Delete or exact Try again control to become actionable…'
        );
      } else if (inspection.kind === 'NONE' && progressSeen) {
        state.directDeleteWithoutDialogCount += 1;
        return {
          attemptNumber,
          mode: 'DIRECT_DELETE_PROGRESS_WITHOUT_DIALOG',
          toolbar: toolbarEvidence,
          confirmation: null,
          nativeErrorRetries: [...retryContext.evidence],
          delayedDialogRecovery: tableUnavailableSeen
        };
      }

      const elapsed = performance.now() - started;
      if (!pendingDialogSeen && !tableUnavailableSeen && elapsed >= CONFIG.nativeInitialResponseTimeoutMs) {
        throw new Error(
          `Native Delete was clicked, but no confirmation dialog or authoritative deletion progress appeared within ${Math.round(CONFIG.nativeInitialResponseTimeoutMs / 1000)} seconds. ` +
          `Dialog diagnostics: ${JSON.stringify(visibleDialogDiagnostics())}`
        );
      }
      await sleep(150);
    }

    const finalPresence = authoritativeBatchPresence(batchIds);
    if (pendingDialogSeen || tableUnavailableSeen) {
      throw new Error(
        `A native Delete or retry dialog remained active, or the Library table remained non-authoritative, within ${Math.round(CONFIG.deleteAttemptTimeoutMs / 1000)} seconds. ` +
        `Table health: ${JSON.stringify(finalPresence.tableHealth)}. ` +
        `Dialog diagnostics: ${JSON.stringify(visibleDialogDiagnostics())}`
      );
    }
    throw new Error(
      `Native Delete produced no actionable confirmation or authoritative progress within ${Math.round(CONFIG.deleteAttemptTimeoutMs / 1000)} seconds. ` +
      `Table health: ${JSON.stringify(finalPresence.tableHealth)}. ` +
      `Dialog diagnostics: ${JSON.stringify(visibleDialogDiagnostics())}`
    );
  }

  async function invokeNativeDelete(batchIds, attemptNumber) {
    validateDocumentsView();
    assertProtectedNotSelected();
    const selectedIds = selectedNativeIds();
    const presence = batchPresence(batchIds);
    if (!state.currentBatchDeleteInvoked && presence.absent.length) {
      throw new Error('An exact prepared identity unmounted before the first Delete. No Delete was issued.');
    }
    if (!sameIdSet(selectedIds, presence.present)) {
      throw new Error(`Native selection mismatch before Delete: expected ${presence.present.length}, observed ${selectedIds.length}.`);
    }

    assertSelectedRowsBelowCurrentBoundary(selectedIds);
    assertProtectedNotSelected();
    const clickedConfirmations = new WeakSet();
    const retryContext = createNativeRetryContext();
    const existingInspection = confirmationInspection();
    if (existingInspection.kind !== 'NONE') {
      if (!state.currentBatchDeleteInvoked) {
        throw new Error('A native Delete or Try again dialog was already open before this batch invoked Delete. Reload before continuing so its batch scope cannot be confused.');
      }
      const invocation = await waitForNativeDeleteResponse(batchIds, attemptNumber, null, clickedConfirmations, retryContext);
      return { invocation, clickedConfirmations, retryContext };
    }

    const { toolbarDeleteButton, evidence } = await waitForUniqueToolbarDeleteControl();
    validateDocumentsView();
    assertSelectedRowsBelowCurrentBoundary(selectedIds);
    assertProtectedNotSelected();
    state.deleteControlEvidence = [evidence];
    await writeRecoveryJournal();
    // Storage is asynchronous: recheck the exact selection and control after it.
    validateDocumentsView();
    assertProtectedNotSelected();
    if (!sameIdSet(selectedIds, selectedNativeIds()) ||
        findUniqueToolbarDeleteControl()?.toolbarDeleteButton !== toolbarDeleteButton ||
        confirmationInspection().kind !== 'NONE') throw new Error('Native selection or toolbar changed while saving the recovery log.');
    assertSelectedRowsBelowCurrentBoundary(selectedIds);
    state.toolbarDeleteInvocations += 1;
    state.currentBatchDeleteInvoked = true;
    toolbarDeleteButton.click();
    const invocation = await waitForNativeDeleteResponse(batchIds, attemptNumber, evidence, clickedConfirmations, retryContext);
    return { invocation, clickedConfirmations, retryContext };
  }

  function clickNativeConfirmation(confirmation) {
    validateRoute();
    const fresh = confirmationInspection();
    if (fresh.kind !== 'READY' || fresh.confirmationDeleteButton !== confirmation.confirmationDeleteButton) {
      throw new Error('The native soft-delete confirmation changed before the click. Stop and inspect the current dialog.');
    }
    confirmation.confirmationDeleteButton.click();
  }

  async function waitForDeletionProgress(batchIds, attemptNumber, clickedConfirmations, retryContext) {
    const started = performance.now();
    let lastProgressAt = started;
    const initialPresence = authoritativeBatchPresence(batchIds);
    let priorPresent = initialPresence.present.length;
    let bestAbsent = initialPresence.authoritative ? batchIds.length - priorPresent : 0;
    let pendingDialogSeen = false;
    let tableUnavailableSeen = !initialPresence.authoritative;
    const lateConfirmations = [];
    let postConfirmationTransition = false;
    let dismissalCandidate = null;
    let dismissalStableAt = 0;
    let recoveryStatus = null;

    while (performance.now() - started < CONFIG.deleteAttemptTimeoutMs) {
      validateRoute();
      assertProtectedNotSelected();
      const presence = authoritativeBatchPresence(batchIds);
      const inspection = confirmationInspection();
      if (retryContext.confirmationIssued && inspection.kind !== 'READY') postConfirmationTransition = true;
      // A partial result, or a busy/dismissed-to-ready transition, must be observed
      // after our confirmation. An untouched confirmation cannot authorize recovery.
      const canRecover = retryContext.confirmationIssued &&
        (postConfirmationTransition || (presence.authoritative && presence.absent.length > 0));
      const candidate = canRecover ? inspectResidualDismissal(batchIds, inspection, presence) : null;
      recoveryStatus = {submittedCount: batchIds.length, confirmationIssued: retryContext.confirmationIssued,
        postConfirmationTransition, inspectionKind: inspection.kind, recoveryEligible: Boolean(candidate)};
      if (!candidate || !dismissalCandidate || candidate.button !== dismissalCandidate.button ||
          candidate.dialog !== dismissalCandidate.dialog || candidate.signature !== dismissalCandidate.signature) {
        dismissalCandidate = candidate;
        dismissalStableAt = performance.now();
      } else if (performance.now() - dismissalStableAt >= CONFIG.residualReadyStableMs) {
        const recovered = await dismissSettledResidualDialog(batchIds, dismissalCandidate);
        return {presence: recovered, lateConfirmations, nativeErrorRetries: [...retryContext.evidence],
          tableUnavailableSeen, residualDialogDismissed: true};
      }

      if (inspection.kind === 'READY') {
        const confirmation = {
          confirmationDeleteButton: inspection.confirmationDeleteButton,
          evidence: inspection.evidence
        };
        if (!retryContext.confirmationIssued && !clickedConfirmations.has(confirmation.confirmationDeleteButton)) {
          clickedConfirmations.add(confirmation.confirmationDeleteButton);
          state.confirmationDeleteInvocations += 1;
          retryContext.confirmationIssued = true;
          clickNativeConfirmation(confirmation);
          lateConfirmations.push(confirmation.evidence);
          lastProgressAt = performance.now();
          pendingDialogSeen = false;
          await sleep(150);
          continue;
        }
        pendingDialogSeen = true;
      } else if (inspection.kind === 'RETRY_READY') {
        pendingDialogSeen = true;
        await clickBoundedNativeRetry(inspection, retryContext, attemptNumber);
        lastProgressAt = performance.now();
        continue;
      }

      if (!presence.authoritative) {
        tableUnavailableSeen = true;
        pendingDialogSeen = pendingDialogSeen || inspection.kind !== 'NONE';
        ui.progress.value = 0;
        setStatus(
          `Deleting batch ${state.processedBatchCount + 1}, attempt ${attemptNumber}/${CONFIG.deleteMaxAttempts}…\n` +
          `The Library table is temporarily non-authoritative (${presence.tableHealth.reason}). Missing rows are not being counted as deleted.` +
          (pendingDialogSeen ? '\nA native Delete or Try again dialog is active; waiting for bounded recovery.' : '') +
          (state.stopRequested ? '\nStop requested: this batch will finish or fail before the run stops.' : '')
        );
        await sleep(CONFIG.deleteProgressPollMs);
        continue;
      }

      const absentCount = presence.absent.length;
      if (absentCount > bestAbsent || presence.present.length < priorPresent) {
        bestAbsent = Math.max(bestAbsent, absentCount);
        priorPresent = presence.present.length;
        lastProgressAt = performance.now();
      }

      if (presence.present.length === 0) {
        if (inspection.kind === 'NONE') {
          return {
            presence,
            lateConfirmations,
            nativeErrorRetries: [...retryContext.evidence],
            tableUnavailableSeen
          };
        }
        pendingDialogSeen = true;
      } else if (inspection.kind === 'PENDING') {
        pendingDialogSeen = true;
      } else if (inspection.kind === 'NONE') {
        pendingDialogSeen = false;
      }

      ui.progress.value = batchIds.length === 0 ? 0 : (absentCount / batchIds.length) * 100;
      setStatus(
        `Deleting batch ${state.processedBatchCount + 1}, attempt ${attemptNumber}/${CONFIG.deleteMaxAttempts}…\n` +
        `${absentCount} of ${batchIds.length} target rows are authoritatively absent; ${presence.present.length} residual.` +
        (pendingDialogSeen ? '\nA native Delete or Try again dialog is still settling; waiting rather than issuing another toolbar click.' : '') +
        (state.stopRequested ? '\nStop requested: this batch will finish or fail before the run stops.' : '')
      );
      if (!pendingDialogSeen && performance.now() - lastProgressAt >= CONFIG.deleteNoProgressMs) {
        return {
          presence,
          lateConfirmations,
          nativeErrorRetries: [...retryContext.evidence],
          tableUnavailableSeen
        };
      }
      await sleep(CONFIG.deleteProgressPollMs);
    }

    const finalPresence = authoritativeBatchPresence(batchIds);
    if (pendingDialogSeen || !finalPresence.authoritative) {
      throw new Error(
        `Native deletion did not reach a safely settled state within ${Math.round(CONFIG.deleteAttemptTimeoutMs / 1000)} seconds. ` +
        `Authoritative residual: ${finalPresence.authoritative ? finalPresence.present.length : 'unknown'}. ` +
        `Table health: ${JSON.stringify(finalPresence.tableHealth)}. ` +
        `Recovery checks: ${JSON.stringify(recoveryStatus)}. ` +
        `Dialog diagnostics: ${JSON.stringify(visibleDialogDiagnostics())}`
      );
    }
    return {
      presence: finalPresence,
      lateConfirmations,
      nativeErrorRetries: [...retryContext.evidence],
      tableUnavailableSeen
    };
  }

  function inspectResidualDismissal(batchIds, inspection, presence) {
    if (!state.currentBatchDeleteInvoked || inspection.kind !== 'READY' ||
        !presence.authoritative || presence.present.length === 0) return null;
    const dialog = inspection.dialog;
    const confirm = inspection.confirmationDeleteButton;
    if (!dialog?.isConnected || !composedContains(dialog, confirm) ||
        confirm.getAttribute('data-testid') !== 'confirm-delete-recall-file-button' ||
        !inspection.evidence.containsRecoverableTrashText || visibleDeleteDialogs().length !== 1) return null;
    if (dialog.getAttribute('aria-busy') === 'true' ||
        dialog.querySelector('[aria-busy="true"], [role="progressbar"]')) return null;
    const heading = dialog.querySelector('h1, h2, h3, [role="heading"]');
    const count = normalizeSpace(heading?.textContent).match(/^Delete (\d+) files?\?$/i);
    const ids = new Set(batchIds);
    const ownedIds = new Set(state.currentBatchRecords.map(record => record.itemId));
    if (!ids.size || ids.size !== batchIds.length ||
        batchIds.some(id => !ownedIds.has(id) || state.protectedIds.has(id))) return null;
    // After partial deletion the native heading may retain the submitted count.
    // Only this attempt's exact submitted size or its current residual can match;
    // the larger enclosing batch does not authorize a later residual attempt.
    const displayedCount = count ? Number(count[1]) : null;
    if (displayedCount !== presence.present.length && displayedCount !== batchIds.length) return null;
    if (presence.present.some(id => !ids.has(id) || state.protectedIds.has(id))) return null;
    if (selectedNativeIds().some(id => !presence.present.includes(id))) return null;
    const controls = dialogControlRecords(dialog).filter(entry =>
      entry.associationMode === 'dialog-descendant' && composedContains(dialog, entry.control));
    const cancels = controls.filter(entry => /^cancel$/i.test(entry.label));
    if (cancels.length !== 1 || !isVisibleEnabledControl(cancels[0].control)) return null;
    return {dialog, button: cancels[0].control,
      signature: JSON.stringify([displayedCount, [...presence.present].sort()]),
      residualCount: presence.present.length, submittedCount: batchIds.length, displayedCount};
  }

  async function dismissSettledResidualDialog(batchIds, candidate) {
    validateDocumentsView();
    await verifyProtectedSet(state.adapter);
    assertProtectedNotSelected();
    const before = authoritativeBatchPresence(batchIds);
    const fresh = inspectResidualDismissal(batchIds, confirmationInspection(), before);
    if (!fresh || fresh.button !== candidate.button || fresh.dialog !== candidate.dialog ||
        fresh.signature !== candidate.signature) throw new Error('Residual dialog changed before safe dismissal.');
    assertSelectedRowsBelowCurrentBoundary(before.present);
    // Cancel is the only added native action. It must be inside the exact,
    // idle, recoverable Delete dialog bound to this attempt's submitted/residual count.
    candidate.button.click();
    state.recoveryDismissals.push({batchNumber: state.processedBatchCount + 1,
      residualCount: before.present.length, submittedCount: fresh.submittedCount,
      displayedCount: fresh.displayedCount, action: 'CANCEL_SETTLED_RESIDUAL', at: new Date().toISOString()});
    const started = performance.now();
    let stable = 0;
    let previous = null;
    while (performance.now() - started < CONFIG.recoverySettleTimeoutMs) {
      validateDocumentsView();
      assertProtectedNotSelected();
      const current = authoritativeBatchPresence(batchIds);
      const signature = [...current.present].sort().join('\n');
      if (current.authoritative && confirmationInspection().kind === 'NONE' &&
          !selectedNativeIds().some(id => !current.present.includes(id))) {
        stable = signature === previous ? stable + 1 : 1;
        previous = signature;
        if (stable >= 3) return current;
      } else { stable = 0; previous = null; }
      await sleep(500);
    }
    throw new Error('Cancel did not restore a stable, authoritative Library table.');
  }

  async function finalizeSettledBatch(records, attemptCount) {
    const ids = records.map(record => record.itemId);
    validateDocumentsView();
    if (confirmationInspection().kind !== 'NONE') throw new Error('A native dialog still owns the current batch.');
    await verifyProtectedSet(state.adapter);
    assertProtectedNotSelected();
    let presence = authoritativeBatchPresence(ids);
    if (!presence.authoritative) throw new Error('Cannot finalize a batch with an unverified Library table.');
    if (selectedNativeIds().some(id => !presence.present.includes(id))) throw new Error('Foreign selection during batch recovery.');
    const stop = state.stopRequested;
    try { await clearSelectionByIds(state.adapter, presence.presentSelected, false); }
    finally { state.stopRequested = stop; }
    await verifyProtectedSet(state.adapter);
    validateDocumentsView();
    assertProtectedNotSelected();
    presence = authoritativeBatchPresence(ids);
    if (!presence.authoritative || confirmationInspection().kind !== 'NONE' || selectedNativeIds().length > 0) {
      throw new Error('Batch recovery did not finish with a verified table and no selection.');
    }
    assertSelectedRowsBelowCurrentBoundary(presence.present);
    for (const id of presence.absent) state.deletedIds.add(id);
    state.confirmedDeletedCount = state.deletedIds.size;
    const remaining = new Set(presence.present);
    for (const record of records) {
      if (!remaining.has(record.itemId) || state.deferredIds.has(record.itemId)) continue;
      state.deferredIds.add(record.itemId);
      state.deferredRecords.push({...record, status: 'UNRESOLVED_NOT_DELETED',
        reason: state.stopRequested ? 'STOP_REQUESTED' : 'BOUNDED_ATTEMPTS_EXHAUSTED',
        attempts: attemptCount, batchNumber: state.processedBatchCount + 1, at: new Date().toISOString()});
    }
    state.processedBatchCount += 1;
    if (presence.present.length === 0) {
      state.completedBatchCount += 1;
      state.firstBatchVerified = true;
    } else state.partialBatchCount += 1;
    state.consecutiveNoProgressBatches = presence.absent.length > 0 ? 0 : state.consecutiveNoProgressBatches + 1;
    state.currentBatchRecords = [];
    state.currentBatchDeleteInvoked = false;
    return {deleted: presence.absent.length, deferred: presence.present.length};
  }

  function nativeMoveSurfaces() {
    const modalSelector = 'dialog, [role="dialog"], [role="alertdialog"], [aria-modal="true"]';
    const surfaces = deepQueryAll(document,
      `${modalSelector}, [aria-labelledby], [aria-label="Move to..."], [aria-label="Move to…"]`)
      .filter(element => {
        if (!element.isConnected || composedContains(host, element)) return false;
        // A labelled container is not a generic dialog substitute: both its
        // accessible name and its own descendant heading must identify Move.
        const heading = element.querySelector('h1, h2, h3, [role="heading"]');
        if (!element.matches(modalSelector) &&
            (!/^Move to(?:\.{3}|…)$/i.test(accessibleName(element)) ||
             !/^Move to(?:\.{3}|…)$/i.test(normalizeSpace(heading?.textContent)))) return false;
        for (let parent = element; parent; parent = composedParent(parent)) {
          const style = getComputedStyle(parent);
          if (parent.getAttribute('aria-hidden') === 'true' || parent.hasAttribute('inert') ||
              style.display === 'none' || style.visibility === 'hidden' || style.opacity === '0') return false;
        }
        // display:contents wrappers have no rectangle, even when their contents
        // are visible. Do not require a container to be an enabled button.
        return isVisibleEnabledControl(element) ||
          (getComputedStyle(element).display === 'contents' && heading && isVisibleEnabledControl(heading));
      });
    // A labelled inner/outer wrapper of an explicit modal is the same surface.
    // Distinct explicit modals remain ambiguous, including nested ones.
    return surfaces.filter(element => element.matches(modalSelector) ||
      !surfaces.some(other => other !== element &&
        (other.matches(modalSelector) ?
          (composedContains(other, element) || composedContains(element, other)) :
          composedContains(element, other))));
  }

  function moveChooserInspection({allowMounting = false} = {}) {
    const dialogs = nativeMoveSurfaces();
    if (dialogs.length === 0) return null;
    if (dialogs.length !== 1) throw new Error('Move requires one unambiguous native dialog.');
    const dialog = dialogs[0];
    const heading = normalizeSpace(dialog.querySelector('h1, h2, h3, [role="heading"]')?.textContent);
    const nav = dialog.querySelector('nav[aria-label="Move destination"]');
    const list = nav?.querySelector('ol, ul');
    if (!/^Move to(?:\.{3}|…)$/i.test(heading)) throw new Error('The native Move chooser could not be identified.');
    if (!list) {
      if (allowMounting) return null;
      throw new Error('The native Move chooser is incomplete; it is not closed.');
    }
    if (dialog.querySelectorAll('nav[aria-label="Move destination"]').length !== 1 ||
        dialog.querySelectorAll('h1, h2, h3, [role="heading"]').length !== 1) throw new Error('Move structure is ambiguous.');
    const path = Array.from(list.children, item => normalizeSpace(item.textContent).replace(/\/$/, '').trim());
    const controls = Array.from(dialog.querySelectorAll('button, [role="button"]'));
    const named = label => controls.filter(control => accessibleName(control) === label && control.isConnected);
    const cancels = named('Cancel');
    const submits = named('Move here');
    if (cancels.length > 1 || submits.length > 1) throw new Error('Move controls are ambiguous.');
    if (cancels.length !== 1 || submits.length !== 1) {
      if (allowMounting) return null;
      throw new Error('The native Move controls are incomplete; the chooser is not closed.');
    }
    return {dialog, path, controls, cancelButton: cancels[0], submitButton: submits[0],
      busy: dialog.getAttribute('aria-busy') === 'true' || Boolean(dialog.querySelector('[aria-busy="true"], [role="progressbar"]'))};
  }

  function moveDestinationMatches(chooser) {
    return Boolean(chooser && chooser.path.length === 2 && chooser.path[0] === 'Library' &&
      chooser.path[1] === CONFIG.failureFolderName);
  }

  function assertMoveSelection(ids) {
    validateDocumentsView();
    assertProtectedNotSelected();
    const presence = authoritativeBatchPresence(ids);
    if (!presence.authoritative || presence.absent.length || !sameIdSet(selectedNativeIds(), ids) ||
        ids.some(id => !state.deferredIds.has(id) || state.deletedIds.has(id) || state.protectedIds.has(id))) {
      throw new Error('Move selection must contain only the exact verified unresolved identities.');
    }
    assertSelectedRowsBelowCurrentBoundary(ids);
  }

  async function waitForMoveControl(probe, description) {
    const started = performance.now();
    while (performance.now() - started < CONFIG.recoverySettleTimeoutMs) {
      assertNotStopped();
      validateDocumentsView();
      assertProtectedNotSelected();
      const result = probe();
      if (result) return result;
      await sleep(150);
    }
    throw new Error(`Native Move did not provide ${description} within its bounded wait.`);
  }

  async function cancelOwnedMoveChooser() {
    const chooser = moveChooserInspection();
    if (!chooser || chooser.dialog !== state.currentMoveDialog || chooser.busy ||
        !isVisibleEnabledControl(chooser.cancelButton)) throw new Error('The owned Move dialog cannot be safely cancelled.');
    // Never use a page-wide Cancel or a spatially associated control.
    chooser.cancelButton.click();
    await waitForMoveControl(() => !moveChooserInspection() && {closed: true}, 'a closed chooser');
  }

  async function settleMoveResult(ids) {
    const started = performance.now();
    let prior = null, stable = 0, readySince = null, readySignature = null, transition = false;
    while (performance.now() - started < CONFIG.deleteAttemptTimeoutMs) {
      validateDocumentsView();
      assertProtectedNotSelected();
      const chooser = moveChooserInspection();
      const presence = authoritativeBatchPresence(ids);
      if (selectedNativeIds().some(id => !ids.includes(id))) throw new Error('Foreign selection during Move.');
      if (!chooser && presence.authoritative && confirmationInspection().kind === 'NONE') {
        const signature = [...presence.present].sort().join('\n');
        stable = prior === signature ? stable + 1 : 1;
        prior = signature;
        if (stable >= 3) return presence;
      } else { prior = null; stable = 0; }
      if (chooser) {
        if (chooser.dialog !== state.currentMoveDialog || !moveDestinationMatches(chooser)) throw new Error('Move destination or dialog changed after submission.');
        if (chooser.busy || !isVisibleEnabledControl(chooser.submitButton)) transition = true;
        const ready = presence.authoritative && !chooser.busy && isVisibleEnabledControl(chooser.submitButton) &&
          isVisibleEnabledControl(chooser.cancelButton) && (transition || presence.absent.length > 0);
        const signature = ready ? [...presence.present].sort().join('\n') : null;
        if (ready && signature === readySignature) {
          if (performance.now() - readySince >= CONFIG.residualReadyStableMs) {
            await cancelOwnedMoveChooser();
            readySignature = null;
          }
        } else { readySignature = signature; readySince = ready ? performance.now() : null; }
      }
      await sleep(500);
    }
    throw new Error('Move did not reach a safely settled state. Its outcome remains unresolved; no repeat Move will be issued.');
  }

  async function moveDeferredBatch(records) {
    const pending = records.filter(record => state.deferredIds.has(record.itemId) && !state.movedIds.has(record.itemId));
    if (!pending.length || state.stopRequested) return 0;
    const ids = pending.map(record => record.itemId);
    state.phase = 'MOVING_UNRESOLVED';
    state.currentBatchRecords = pending;
    state.currentBatchMoveActive = true;
    state.currentMoveSubmitted = false;
    state.currentMoveDialog = null;
    await writeRecoveryJournal();
    await verifyProtectedSet(state.adapter);
    await ensureIdsSelected(state.adapter, ids);
    assertNotStopped();
    assertMoveSelection(ids);
    if (moveChooserInspection() || confirmationInspection().kind !== 'NONE') throw new Error('A dialog was already open before Move.');
    const moreCandidates = nativeToolbarControls().filter(({element}) =>
      element.getAttribute('aria-label') === 'More bulk actions');
    if (moreCandidates.length === 0) {
      await clearSelectionByIds(state.adapter, ids, false);
    } else {
      if (moreCandidates.length !== 1) throw new Error('Native More bulk actions is ambiguous.');
      const moreButton = moreCandidates[0].element;
      if (!moreButton.isConnected || !moreButton.id || moreButton.getAttribute('aria-haspopup') !== 'menu' ||
          moreButton.getAttribute('aria-expanded') !== 'false') throw new Error('The native bulk menu trigger is not closed and unambiguous.');
      // The observed native dropdown opens on keyboard/pointer activation;
      // An ordinary programmatic click does not open it. Arrow Down opens only this menu.
      moreButton.dispatchEvent(new KeyboardEvent('keydown', {
        key: 'ArrowDown', code: 'ArrowDown', bubbles: true, cancelable: true
      }));
      const moveMenuButton = await waitForMoveControl(() => {
        const menus = deepQueryAll(document, '[role="menu"]').filter(menu => isVisibleEnabledControl(menu));
        if (menus.length > 1) throw new Error('The native bulk menu is ambiguous.');
        if (menus.length !== 1 || !(menus[0].getAttribute('aria-labelledby') || '').split(/\s+/).includes(moreButton.id)) return null;
        const items = Array.from(menus[0].querySelectorAll('[role="menuitem"]'))
          .filter(item => accessibleName(item) === 'Move' && isVisibleEnabledControl(item));
        if (items.length > 1) throw new Error('The native Move menu action is ambiguous.');
        return items[0] || null;
      }, 'the exact bulk Move action');
      assertMoveSelection(ids);
      assertNotStopped();
      moveMenuButton.click();
      let chooser = await waitForMoveControl(() => {
        const current = moveChooserInspection({allowMounting: true});
        return current && !current.busy ? current : null;
      }, 'the destination chooser');
      state.currentMoveDialog = chooser.dialog;
      if (chooser.path.length !== 1 || chooser.path[0] !== 'Library' || chooser.busy) throw new Error('Move must begin at the Library root.');
      const folders = chooser.controls.filter(control => accessibleName(control) === CONFIG.failureFolderName && isVisibleEnabledControl(control));
      if (folders.length !== 1) {
        await cancelOwnedMoveChooser();
      } else {
        const folderButton = folders[0];
        assertMoveSelection(ids);
        assertNotStopped();
        folderButton.click();
        chooser = await waitForMoveControl(() => {
          const current = moveChooserInspection({allowMounting: true});
          return moveDestinationMatches(current) && !current.busy && isVisibleEnabledControl(current.submitButton) ? current : null;
        }, 'the exact Deletion failures destination');
        state.currentMoveDialog = chooser.dialog;
        await verifyProtectedSet(state.adapter);
        await writeRecoveryJournal();
        assertNotStopped();
        assertMoveSelection(ids);
        const fresh = moveChooserInspection();
        if (!fresh || fresh.dialog !== chooser.dialog || fresh.submitButton !== chooser.submitButton ||
            !moveDestinationMatches(fresh) || fresh.busy || !isVisibleEnabledControl(fresh.submitButton)) throw new Error('Move destination changed before submission.');
        state.currentMoveSubmitted = true;
        chooser.submitButton.click();
        await settleMoveResult(ids);
      }
    }
    validateDocumentsView();
    if (moveChooserInspection() || confirmationInspection().kind !== 'NONE') throw new Error('Move left a native dialog active.');
    await verifyProtectedSet(state.adapter);
    let presence = authoritativeBatchPresence(ids);
    if (!presence.authoritative || selectedNativeIds().some(id => !presence.present.includes(id))) throw new Error('Move returned an unverified selection or table.');
    await clearSelectionByIds(state.adapter, presence.presentSelected, false);
    await verifyProtectedSet(state.adapter);
    validateDocumentsView();
    assertProtectedNotSelected();
    presence = authoritativeBatchPresence(ids);
    if (!presence.authoritative || selectedNativeIds().length || moveChooserInspection() || confirmationInspection().kind !== 'NONE') throw new Error('Move could not be reconciled safely.');
    // Absence after Move is NEVER deletion evidence. Without a submitted Move,
    // even an absent ID remains unresolved rather than being claimed as moved.
    const moved = state.currentMoveSubmitted ? new Set(presence.absent) : new Set();
    for (const record of state.deferredRecords) {
      if (!ids.includes(record.itemId)) continue;
      record.moveAttempted = state.currentMoveSubmitted;
      record.moveDestination = CONFIG.failureFolderName;
      record.moveOutcome = moved.has(record.itemId) ? 'SOURCE_ABSENCE_AFTER_NATIVE_MOVE' : 'UNRESOLVED_OR_UNAVAILABLE';
      if (moved.has(record.itemId)) {
        state.movedIds.add(record.itemId);
        record.status = 'MOVED_FROM_CURRENT_VIEW_NOT_DELETED';
      }
    }
    state.currentBatchMoveActive = false;
    state.currentMoveSubmitted = false;
    state.currentMoveDialog = null;
    state.currentBatchRecords = [];
    await writeRecoveryJournal();
    return moved.size;
  }

  async function deleteSelectedBatch(records) {
    const originalIds = records.map((record) => record.itemId);
    const initial = authoritativeBatchPresence(originalIds);
    if (!initial.authoritative || initial.absent.length > 0) throw new Error('Selected batch changed before deletion.');
    let residual = initial.present;
    let attemptCount = 0;
    state.currentBatchDestructiveStarted = true;
    state.currentBatchDeleteInvoked = false;
    try {
      for (let attempt = 1; attempt <= CONFIG.deleteMaxAttempts && residual.length > 0; attempt += 1) {
        if (state.stopRequested) break;
        state.phase = 'DELETING';
        if (!state.currentBatchDeleteInvoked) {
          await reconcilePreparedSelection(state.adapter, residual);
        } else {
          await verifyProtectedSet(state.adapter);
          await ensureIdsSelected(state.adapter, residual);
        }
        assertProtectedNotSelected();
        if (state.stopRequested) break;
        attemptCount = attempt;
        const invocationResult = await invokeNativeDelete(residual, attempt);
        const progressResult = await waitForDeletionProgress(
          residual, attempt, invocationResult.clickedConfirmations, invocationResult.retryContext
        );
        const result = progressResult.presence;
        if (!result.authoritative) throw new Error('Native deletion returned non-authoritative results.');
        state.deleteAttemptLog.push({
          ...invocationResult.invocation,
          lateConfirmations: progressResult.lateConfirmations,
          nativeErrorRetries: progressResult.nativeErrorRetries,
          tableUnavailableSeen: progressResult.tableUnavailableSeen,
          residualDialogDismissed: progressResult.residualDialogDismissed === true,
          startedWith: residual.length,
          absentAfterAttempt: result.absent.length,
          residualSelectedAfterAttempt: result.presentSelected.length,
          residualUnselectedAfterAttempt: result.presentUnselected.length,
          residualIds: result.present
        });
        residual = result.present;
        await refreshReport();
        if (residual.length > 0 && attempt < CONFIG.deleteMaxAttempts && !state.stopRequested) {
          const pause = Math.min(30000, 2000 * 2 ** (attempt - 1));
          setStatus(`${residual.length} unresolved file(s). Waiting ${pause / 1000}s before retrying only these identities…`);
          await sleep(pause);
        }
      }
      const outcome = await finalizeSettledBatch(records, attemptCount);
      await writeRecoveryJournal();
      outcome.moved = await moveDeferredBatch(records);
      return outcome;
    } finally {
      state.currentBatchDestructiveStarted = false;
    }
  }


  function scrubSensitiveString(value) {
    return String(value ?? '').replace(/libfile_[A-Za-z0-9_-]+/g, 'libfile_[REDACTED]');
  }

  function redactedReportValue(value, key = '') {
    const sensitiveArrayKeys = new Set([
      'protected', 'records', 'protectedEnvelopeRecords', 'additionalProtectedRecords', 'currentBatchIds', 'currentSelectedNativeIds',
      'residualIds', 'preparingBatchIds', 'deferredRecords', 'absent', 'present', 'presentSelected', 'presentUnselected'
    ]);
    const sensitiveScalarKeys = new Set([
      'itemId', 'filename', 'actionTestId', 'selectionTestId'
    ]);

    if (value === null || value === undefined) return value;
    if (typeof value === 'string') {
      if (sensitiveScalarKeys.has(key)) return '[REDACTED]';
      return scrubSensitiveString(value);
    }
    if (typeof value !== 'object') return value;
    if (Array.isArray(value)) {
      if (key === 'metadata') return { redacted: true, count: value.length };
      if (sensitiveArrayKeys.has(key)) return { redacted: true, count: value.length };
      return value.map((entry) => redactedReportValue(entry, key));
    }

    const output = {};
    for (const [childKey, childValue] of Object.entries(value)) {
      output[childKey] = redactedReportValue(childValue, childKey);
    }
    return output;
  }

  function reportForDownload(report) {
    const cloned = JSON.parse(JSON.stringify(report));
    cloned.downloadReportDetail = CONFIG.reportDetail;
    if (CONFIG.reportDetail === 'FULL') return cloned;
    return redactedReportValue(cloned);
  }

  function updateDownload(report) {
    if (state.downloadUrl) URL.revokeObjectURL(state.downloadUrl);
    const payload = JSON.stringify(reportForDownload(report), null, 2);
    state.downloadUrl = URL.createObjectURL(new Blob([payload], { type: 'application/json' }));
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    ui.download.href = state.downloadUrl;
    ui.download.download = `chatgpt-library-configurable-delete-${CONFIG.reportDetail.toLowerCase()}-${stamp}.json`;
    ui.download.setAttribute('aria-disabled', 'false');
  }

  function terminalPhase(phase) {
    return new Set([
      'AUTO_FREEZE_COMPLETE',
      'COMPLETE',
      'COMPLETE_NO_OLDER_DOCUMENTS',
      'COMPLETE_ONE_BATCH',
      'COMPLETE_WITH_EXCEPTIONS',
      'STOPPED_SERVICE_FAILURE',
      'COMPLETE_BATCH_LIMIT',
      'STOPPED',
      'STOPPED_AFTER_BATCH',
      'ERROR'
    ]).has(phase);
  }

  function maybeAutoDownloadFinalReport() {
    if (
      !CONFIG.autoDownloadFinalReport ||
      state.autoDownloadTriggered ||
      !state.report ||
      !terminalPhase(state.phase) ||
      ui.download.getAttribute('aria-disabled') === 'true'
    ) return;
    state.autoDownloadTriggered = true;
    window.setTimeout(() => {
      if (host.isConnected) ui.download.click();
    }, 0);
  }

  function renderReport() {
    const report = state.report;
    if (!report) return;
    const sortSummary = report.sortEvidence?.machineDetected
      ? report.sortEvidence.headers.filter((entry) => entry.active !== false).map((entry) => `${entry.text || '(unnamed)'}: ${entry.direction || entry.ariaSort || 'unverified'}`).join('; ')
      : 'User-confirmed; not machine-verified';
    const filterSummary = report.documentFilterEvidence?.machineDetectedActive
      ? 'ACTIVE state detected'
      : 'User-confirmed; not machine-verified';
    const currentIds = state.currentBatchRecords.map((record) => record.itemId);
    const currentPresence = authoritativeBatchPresence(currentIds);
    const residual = currentIds.length === 0
      ? '0'
      : currentPresence.authoritative
        ? String(currentPresence.present.length)
        : 'UNKNOWN — TABLE RECOVERING';
    const keepGate = state.keepTargetSatisfied
      ? 'SATISFIED'
      : state.allAvailableBelowKeepCount
        ? `ALL AVAILABLE (<${CONFIG.keepCount} TOTAL)`
        : 'NOT SATISFIED';
    const continuationGate = state.recoveryRequired
      ? 'BLOCKED — RELOAD AND REFREEZE'
      : state.freezeComplete && state.keepTargetSatisfied && state.protectedSetStable
        ? 'AUTHORIZED'
        : 'NOT AUTHORIZED';
    const freezeStatus = state.recoveryRequired && state.freezeComplete
      ? 'COMPLETE — RECOVERY REQUIRED'
      : state.freezeComplete
        ? 'COMPLETE'
        : 'INCOMPLETE';
    const entries = [
      ['Freeze status', freezeStatus],
      ['Protected files', `${state.protectedRecords.length} / ${CONFIG.keepCount}`],
      [`Exact keep-${CONFIG.keepCount} gate`, keepGate],
      ['Continuation gate', continuationGate],
      ['Frozen snapshot intact', currentPresence.authoritative && report.protectedSetStable ? 'YES' : 'NOT CURRENTLY VERIFIED'],
      ['Snapshot still current top set', state.snapshotTopMatch ? 'YES' : 'NO — newer/late rows protected'],
      ['Additional protected rows (current)', String(state.currentAdditionalProtectedCount)],
      ['Additional protected rows (cumulative)', String(state.cumulativeAdditionalProtectedCount)],
      ['Concurrent-row policy', settingsApi.arrivalPolicyLabel(CONFIG.arrivalPolicy)],
      ['Batch size', String(CONFIG.batchSize)],
      ['Attempts per batch', String(CONFIG.deleteMaxAttempts)],
      ['Native Try again retries', String(CONFIG.nativeErrorRetryMaxAttempts)],
      ['Native Try again invocations', String(state.nativeErrorRetryInvocations)],
      ['Prepared row recoveries', String(state.preparedSelectionReconciliations.filter(entry => entry.rounds.some(round => round.missingBefore || round.unselectedBefore)).length)],
      ['Run batch cap', CONFIG.maxBatchesPerRun === 0 ? 'UNLIMITED' : String(CONFIG.maxBatchesPerRun)],
      ['Batches in this run', String(state.runBatchCount)],
      ['Deletion batches complete', String(state.completedBatchCount)],
      ['Files confirmed deleted', String(state.confirmedDeletedCount)],
      ['Batches processed', String(state.processedBatchCount)],
      ['Unresolved files skipped', String(state.deferredIds.size)],
      ['Current batch size', String(currentIds.length)],
      ['Current residual', residual],
      ['Current table authoritative', currentPresence.authoritative ? 'YES' : `NO — ${currentPresence.tableHealth.reason}`],
      ['At least one batch completed', state.firstBatchVerified ? 'YES' : 'NO'],
      ['Configured auto-start', AUTO_START_LABEL],
      ['Run mode', state.runMode ?? '—'],
      ['Phase', state.phase],
      ['Toolbar Delete invocations', String(state.toolbarDeleteInvocations)],
      ['Confirmation Delete invocations', String(state.confirmationDeleteInvocations)],
      ['All older files in this scope removed', state.completionReached ? 'YES' : 'NO'],
      ['Run limit reached', state.runLimitReached ? 'YES' : 'NO'],
      ['Report detail', CONFIG.reportDetail],
      ['Scroll root', report.domDiagnostics?.scrollProbe?.verified ? 'VERIFIED' : 'NO POSITIVE RANGE'],
      ['Library scope', CONFIG.scopeLabel],
      ['Scope evidence', filterSummary],
      ['Sort evidence', sortSummary],
      ['Protected fingerprint', report.protectedFingerprint ?? '—']
    ];

    ui.summary.replaceChildren();
    for (const [label, value] of entries) {
      const dt = document.createElement('dt');
      const dd = document.createElement('dd');
      dt.textContent = label;
      dd.textContent = value;
      ui.summary.append(dt, dd);
    }
    ui.summary.classList.remove('hidden');

    if (CONFIG.showProtectedList && state.protectedRecords.length > 0) {
      ui.protectedHeading.textContent = state.keepTargetSatisfied
        ? `Protected newest ${CONFIG.keepCount} file identities`
        : `Protected all ${state.protectedRecords.length} available file identities`;
      ui.protectedList.replaceChildren();
      for (const record of state.protectedRecords) {
        const item = document.createElement('li');
        const name = document.createElement('div');
        const meta = document.createElement('div');
        name.className = 'file-name';
        meta.className = 'file-meta';
        name.textContent = record.filename;
        meta.textContent = [`#${record.ordinal}`, record.itemId, ...record.metadata].filter(Boolean).join(' · ');
        item.append(name, meta);
        ui.protectedList.appendChild(item);
      }
      ui.protected.classList.remove('hidden');
    } else {
      ui.protected.classList.add('hidden');
      ui.protectedList.replaceChildren();
    }
    ui.deleteSection.classList.remove('hidden');
  }

  async function writeRecoveryJournal() {
    // Evidence only. Never persist an authorization phrase, declaration, launch
    // payload, or runnable command. Reading this journal cannot start deletion.
    const journal = {
      schema: 'lclt-recovery-journal/v1', extensionVersion: '0.5.0',
      updatedAt: new Date().toISOString(), libraryScope: CONFIG.libraryScope,
      keepCount: CONFIG.keepCount, phase: state.phase,
      processedBatchCount: state.processedBatchCount,
      completedBatchCount: state.completedBatchCount,
      confirmedDeletedCount: state.confirmedDeletedCount,
      deferredCount: state.deferredIds.size,
      deferredRecords: state.deferredRecords.map(record => ({itemId: record.itemId, filename: record.filename,
        status: record.status, reason: record.reason, attempts: record.attempts, batchNumber: record.batchNumber,
        at: record.at, moveAttempted: record.moveAttempted, moveDestination: record.moveDestination, moveOutcome: record.moveOutcome})),
      movedFromCurrentViewCount: state.movedIds.size,
      currentBatchIds: state.currentBatchRecords.map(record => record.itemId),
      preparingBatchIds: state.preparingBatchIds,
      libraryLoadRetryLog: state.libraryLoadRetryLog,
      preparedSelectionReconciliations: state.preparedSelectionReconciliations,
      currentBatchDeleteInvoked: state.currentBatchDeleteInvoked,
      currentBatchMoveActive: state.currentBatchMoveActive,
      currentMoveSubmitted: state.currentMoveSubmitted,
      activeBatchOutcome: state.currentBatchRecords.length ? 'UNRESOLVED_OPERATION_MAY_HAVE_STARTED' : 'SETTLED',
      recoveryRequired: state.recoveryRequired, completionReached: state.completionReached,
      lastError: state.lastError, resumeAuthority: false
    };
    await settingsApi.saveRecoveryJournal(journal);
  }

  async function refreshReport() {
    if (!state.report) return;
    const currentIds = state.currentBatchRecords.map((record) => record.itemId);
    const currentPresence = authoritativeBatchPresence(currentIds);
    state.report.generatedAt = new Date().toISOString();
    state.report.extensionVersion = '0.5.0';
    // activeSearchValues is retained as freeze-time evidence for compatibility.
    state.report.currentActiveSearchValueCount = activeSearchValues().length;
    state.report.configuration = USER_SETTINGS;
    state.report.launch = {
      launchAction: launchContext?.launchAction ?? 'OPEN_ONLY',
      autoStartMode: CONFIG.autoStartMode,
      autoStartAuthorized: launchContext?.autoStartAuthorized === true,
      launchedAt: launchContext?.launchedAt ?? null
    };
    state.report.reportDetail = CONFIG.reportDetail;
    state.report.deleteControlInvocationPresent = state.toolbarDeleteInvocations > 0;
    state.report.finalDeletionConfirmationInvocationPresent = state.confirmationDeleteInvocations > 0;
    state.report.nativeErrorRetryInvocationPresent = state.nativeErrorRetryInvocations > 0;
    state.report.protectedSetStable = state.protectedSetStable;
    state.report.snapshotTopMatch = state.snapshotTopMatch;
    state.report.concurrentAdditionsDetected = state.concurrentAdditionsDetected;
    state.report.currentAdditionalProtectedCount = state.currentAdditionalProtectedCount;
    state.report.cumulativeAdditionalProtectedCount = state.cumulativeAdditionalProtectedCount;
    state.report.protectedBoundaryId = state.protectedBoundaryId;
    state.report.protectedEnvelopeRecords = state.protectedEnvelopeRecords;
    state.report.additionalProtectedRecords = state.additionalProtectedRecords;
    state.report.keepTargetSatisfied = state.keepTargetSatisfied;
    state.report.recoveryRequired = state.recoveryRequired;
    state.report.allAvailableBelowKeepCount = state.allAvailableBelowKeepCount;
    state.report.freezeCollectionEvidence = state.freezeCollectionEvidence;
    state.report.lastProtectedRecheckEvidence = state.lastProtectedRecheckEvidence;
    state.report.protectedCountTarget = CONFIG.keepCount;
    state.report.protectedCountActual = state.protectedRecords.length;
    state.report.deletionRun = {
      batchSize: CONFIG.batchSize,
      maxDeleteAttempts: CONFIG.deleteMaxAttempts,
      nativeErrorRetryMaxAttempts: CONFIG.nativeErrorRetryMaxAttempts,
      nativeErrorRetryPauseMs: CONFIG.nativeErrorRetryPauseMs,
      clearMaxPasses: CONFIG.clearMaxPasses,
      maxBatchesPerRun: CONFIG.maxBatchesPerRun,
      repeatBatchPauseMs: CONFIG.repeatBatchPauseMs,
      runBatchCount: state.runBatchCount,
      runLimitReached: state.runLimitReached,
      keepTargetSatisfied: state.keepTargetSatisfied,
      recoveryRequired: state.recoveryRequired,
      protectedCount: state.protectedRecords.length,
      runMode: state.runMode,
      phase: state.phase,
      completedBatchCount: state.completedBatchCount,
      processedBatchCount: state.processedBatchCount,
      partialBatchCount: state.partialBatchCount,
      deferredCount: state.deferredIds.size,
      deferredRecords: state.deferredRecords,
      movedFromCurrentViewCount: state.movedIds.size,
      unresolvedInCurrentViewCount: state.deferredIds.size - state.movedIds.size,
      failureFolderName: CONFIG.failureFolderName,
      eligibleExhausted: state.eligibleExhausted,
      consecutiveNoProgressBatches: state.consecutiveNoProgressBatches,
      recoveryDismissals: state.recoveryDismissals,
      failurePolicy: 'RETRY_THEN_ONE_NATIVE_MOVE_THEN_SKIP_WITH_REPORT',
      deferredScope: 'CURRENT_PANEL_INSTANCE_ONLY',
      maxConsecutiveNoProgressBatches: CONFIG.maxConsecutiveNoProgressBatches,
      confirmedDeletedCount: state.confirmedDeletedCount,
      firstBatchVerified: state.firstBatchVerified,
      repeatedDeletionPermitted: state.keepTargetSatisfied && state.protectedRecords.length === CONFIG.keepCount && state.protectedSetStable && !state.recoveryRequired,
      arrivalPolicy: CONFIG.arrivalPolicy,
      snapshotTopMatch: state.snapshotTopMatch,
      currentAdditionalProtectedCount: state.currentAdditionalProtectedCount,
      cumulativeAdditionalProtectedCount: state.cumulativeAdditionalProtectedCount,
      completionReached: state.completionReached,
      currentBatchNumber: currentIds.length > 0 ? state.processedBatchCount + 1 : null,
      currentBatchCount: currentIds.length,
      currentBatchIds: currentIds,
      currentBatchFingerprint: await sha256Hex(currentIds.join('\n')),
      currentBatchPresence: currentPresence,
      currentBatchDestructiveStarted: state.currentBatchDestructiveStarted,
      preparingBatchIds: state.preparingBatchIds,
      libraryLoadRetryLog: state.libraryLoadRetryLog,
      preparedSelectionReconciliations: state.preparedSelectionReconciliations,
      currentBatchDeleteInvoked: state.currentBatchDeleteInvoked,
      currentBatchMoveActive: state.currentBatchMoveActive,
      currentMoveSubmitted: state.currentMoveSubmitted,
      toolbarDeleteInvocations: state.toolbarDeleteInvocations,
      confirmationDeleteInvocations: state.confirmationDeleteInvocations,
      nativeErrorRetryInvocations: state.nativeErrorRetryInvocations,
      nativeErrorRetryLog: state.nativeErrorRetryLog,
      directDeleteWithoutDialogCount: state.directDeleteWithoutDialogCount,
      deleteControlEvidence: state.deleteControlEvidence,
      deleteAttemptLog: state.deleteAttemptLog,
      stopRequested: state.stopRequested,
      lastError: state.lastError
    };
    state.report.domDiagnostics ??= {};
    state.report.domDiagnostics.final = captureDomDiagnostics(state.adapter?.element ?? null);
    state.report.currentSelectedNativeIds = selectedNativeIds();
    state.report.visibleDialogDiagnostics = visibleDialogDiagnostics();
    updateDownload(state.report);
    renderReport();
    maybeAutoDownloadFinalReport();
  }

  async function runFreeze(autoMode = null) {
    if (state.running) return;
    const requestedAutoMode = ['FREEZE', 'ONE', 'REPEAT'].includes(autoMode) ? autoMode : null;
    let autoModeToRun = null;

    state.running = true;
    state.stopRequested = false;
    state.phase = 'FREEZING';
    state.runMode = requestedAutoMode === 'FREEZE' ? 'FREEZE' : null;
    state.runBatchCount = 0;
    state.runLimitReached = false;
    state.autoDownloadTriggered = false;
    state.lastError = null;
    state.recoveryRequired = false;
    ui.progress.value = 0;
    updateControls();

    let adapter = null;
    let originalTop = 0;
    try {
      validateDocumentsView();
      const preflightDeclarations = declarations();
      if (!Object.values(preflightDeclarations).every(Boolean)) throw new Error('All three scope declarations are required.');
      if (requestedAutoMode && settingsApi.destructiveAutoStart(requestedAutoMode) && !destructiveConfirmationValid()) {
        throw new Error(`Automatic deletion requires the exact phrase ${CONFIG.confirmationPhrase}.`);
      }
      const searches = activeSearchValues();
      if (searches.length > 0) throw new Error(`Active search text detected: ${searches.join(' | ')}. Clear it before freezing the protected set.`);
      const preselected = selectedNativeIds();
      if (preselected.length > 0) throw new Error(`Existing native selection detected (${preselected.length} row(s)). Use Clear selected rows or reload before freezing.`);

      const documentFilterEvidence = getDocumentFilterEvidence();
      const sortEvidence = getSortEvidence();
      setStatus('Waiting for the Library list…');
      const surface = await waitForLibrarySurface();
      adapter = createScrollAdapter(surface.scrollElement);
      originalTop = adapter.top;
      setStatus('Checking the Library scroll area…');
      const scrollProbe = await verifyScrollAdapter(adapter);

      const stableFreeze = await collectStableTopN(adapter, CONFIG.keepCount);
      const protectedInitial = stableFreeze.records;
      const keepTargetSatisfied = stableFreeze.keepTargetSatisfied;
      const allAvailableBelowKeepCount = stableFreeze.allAvailableBelowKeepCount;
      if (!keepTargetSatisfied && !allAvailableBelowKeepCount) {
        throw new Error(
          `Only ${protectedInitial.length} of the required ${CONFIG.keepCount} newest identities were loaded before a stable Library bottom was proven. ` +
          'Destructive controls remain disabled.'
        );
      }
      const freezeCollection = stableFreeze.observations[0];
      const recheckCollection = stableFreeze.observations.at(-1);
      const protectedSetStable = keepTargetSatisfied
        ? stableFreeze.stableRounds >= CONFIG.freezeStabilityRounds
        : allAvailableBelowKeepCount;

      state.adapter = adapter;
      state.originalTop = originalTop;
      state.freezeComplete = true;
      state.keepTargetSatisfied = keepTargetSatisfied;
      state.recoveryRequired = false;
      state.allAvailableBelowKeepCount = allAvailableBelowKeepCount;
      state.freezeCollectionEvidence = { initial: freezeCollection, recheck: recheckCollection, stableFreeze };
      state.lastProtectedRecheckEvidence = recheckCollection;
      state.protectedSetStable = protectedSetStable;
      state.protectedRecords = protectedInitial;
      state.snapshotProtectedIds = new Set(protectedInitial.map((record) => record.itemId));
      state.protectedIds = new Set(state.snapshotProtectedIds);
      state.protectedBoundaryId = protectedInitial.at(-1)?.itemId ?? null;
      state.protectedEnvelopeRecords = protectedInitial;
      state.additionalProtectedRecords = [];
      state.additionalProtectedIds = new Set();
      state.currentAdditionalProtectedCount = 0;
      state.cumulativeAdditionalProtectedCount = 0;
      state.concurrentAdditionsDetected = false;
      state.snapshotTopMatch = true;
      state.deletedIds = new Set();
      state.completedBatchCount = 0;
      state.processedBatchCount = 0;
      state.partialBatchCount = 0;
      state.deferredIds = new Set();
      state.deferredRecords = [];
      state.movedIds = new Set();
      state.currentBatchMoveActive = false;
      state.currentMoveSubmitted = false;
      state.currentMoveDialog = null;
      state.consecutiveNoProgressBatches = 0;
      state.recoveryDismissals = [];
      state.eligibleExhausted = false;
      state.confirmedDeletedCount = 0;
      state.runBatchCount = 0;
      state.currentBatchRecords = [];
      state.currentBatchDestructiveStarted = false;
      state.currentBatchDeleteInvoked = false;
      state.deleteControlEvidence = [];
      state.deleteAttemptLog = [];
      state.toolbarDeleteInvocations = 0;
      state.confirmationDeleteInvocations = 0;
      state.nativeErrorRetryInvocations = 0;
      state.nativeErrorRetryLog = [];
      state.directDeleteWithoutDialogCount = 0;
      state.firstBatchVerified = false;
      state.completionReached = allAvailableBelowKeepCount;
      state.runLimitReached = false;
      state.runMode = requestedAutoMode === 'FREEZE' ? 'FREEZE' : null;
      state.phase = allAvailableBelowKeepCount
        ? 'COMPLETE_NO_OLDER_DOCUMENTS'
        : requestedAutoMode === 'FREEZE'
          ? 'AUTO_FREEZE_COMPLETE'
          : 'READY';

      if (keepTargetSatisfied) await verifyProtectedSet(adapter);

      const protectedFingerprint = await sha256Hex(protectedInitial.map((record) => record.itemId).join('\n'));
      state.report = {
        schema: 'local-chatgpt-library-trimmer-configurable-delete-report/v0.4.4',
        generatedAt: new Date().toISOString(),
        page: { origin: location.origin, pathname: location.pathname, tab: new URL(location.href).searchParams.get('tab') },
        declaredScope: CONFIG.scopeLabel,
        libraryScope: CONFIG.libraryScope,
        sortRequired: 'Modified descending; shortest time since modification first',
        foldersExcluded: true,
        scopeAuthority: 'URL_AND_NATIVE_VIEW_SCOPE_WITH_USER_CONFIRMATION',
        keepRule: `freeze a stable newest-${CONFIG.keepCount} snapshot; preserve that snapshot plus any rows later appearing above its boundary`,
        preflightDeclarations,
        documentFilterEvidence,
        sortEvidence,
        activeSearchValues: searches,
        configuration: USER_SETTINGS,
        launch: {
          launchAction: launchContext?.launchAction ?? 'OPEN_ONLY',
          autoStartMode: CONFIG.autoStartMode,
          autoStartAuthorized: launchContext?.autoStartAuthorized === true,
          launchedAt: launchContext?.launchedAt ?? null
        },
        deletionCodePresent: true,
        nativeUiDeletionPresent: true,
        directOpenAIRequestCodePresent: false,
        transientRowSelectionPresent: true,
        deleteControlInvocationPresent: false,
        finalDeletionConfirmationInvocationPresent: false,
        nativeErrorRetryInvocationPresent: false,
        permanentDeletionCodePresent: false,
        deleteForeverInvocationPresent: false,
        destructiveConfirmationPhraseRequired: CONFIG.confirmationPhrase,
        freezeComplete: true,
        keepTargetSatisfied,
        recoveryRequired: false,
        allAvailableBelowKeepCount,
        protectedSetStable: state.protectedSetStable,
        snapshotTopMatch: state.snapshotTopMatch,
        concurrentAdditionsDetected: state.concurrentAdditionsDetected,
        currentAdditionalProtectedCount: state.currentAdditionalProtectedCount,
        cumulativeAdditionalProtectedCount: state.cumulativeAdditionalProtectedCount,
        protectedBoundaryId: state.protectedBoundaryId,
        protectedEnvelopeRecords: state.protectedEnvelopeRecords,
        additionalProtectedRecords: state.additionalProtectedRecords,
        protectedCountTarget: CONFIG.keepCount,
        protectedCountActual: protectedInitial.length,
        freezeCollection,
        recheckCollection,
        stableFreeze,
        protected: protectedInitial,
        protectedFingerprint,
        domDiagnostics: { initial: surface.diagnostics, scrollProbe, final: captureDomDiagnostics(surface.scrollElement) },
        selectorContract: {
          row: CONFIG.rowSelector,
          explicitScrollRoot: CONFIG.explicitScrollRootSelector,
          tableScrollSurface: CONFIG.tableScrollSurfaceSelector,
          protectionIdentityRelationship: 'data-page-table-selection-id starts with libfile_',
          exactKeepGate: `destructive controls require exactly ${CONFIG.keepCount} frozen snapshot identities`,
          protectedBoundaryRule: 'all current rows through the last frozen snapshot identity are protected',
          concurrentArrivalPolicy: CONFIG.arrivalPolicy,
          selectionTestIdRelationship: 'artifact-checkbox-bridge-${data-page-table-selection-id}',
          selectedState: 'row aria-selected=true',
          toolbarDeleteRelationship: 'Observed page-table toolbar or floating selection controls; exact accessible name Delete',
          confirmationDeleteRelationship: 'unique exact Delete control associated by composed descendant, bounded modal container, or dialog spatial region',
          nativeRetryRelationship: 'unique exact Try again control in the same recoverable Recently deleted or 30-day Trash dialog; bounded by nativeErrorRetryMaxAttempts'
        }
      };

      await refreshReport();
      ui.progress.value = 100;
      if (keepTargetSatisfied) {
        if (requestedAutoMode === 'ONE' || requestedAutoMode === 'REPEAT') {
          autoModeToRun = requestedAutoMode;
          setStatus(
            `Protected snapshot frozen: exactly ${CONFIG.keepCount} newest file identities.\n` +
            `Starting the authorized ${requestedAutoMode === 'ONE' ? 'one-batch' : 'repeated'} deletion run…`
          );
        } else if (requestedAutoMode === 'FREEZE') {
          setStatus(`Automatic freeze complete: exactly ${CONFIG.keepCount} snapshot identities are protected. Rows later appearing above the boundary will follow the configured concurrent-row policy. No deletion was started.`);
        } else {
          setStatus(
            `Protected snapshot frozen: exactly ${CONFIG.keepCount} newest file identities.\n` +
            `Type ${CONFIG.confirmationPhrase}, then choose one batch or delete all older files in this scope.`
          );
        }
      } else {
        setStatus(`Stable bottom reached with only ${protectedInitial.length} files in this scope total. All are protected; no deletion is needed or enabled.`);
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      state.freezeComplete = false;
      state.keepTargetSatisfied = false;
      state.recoveryRequired = false;
      state.allAvailableBelowKeepCount = false;
      state.freezeCollectionEvidence = null;
      state.lastProtectedRecheckEvidence = null;
      state.protectedSetStable = false;
      state.protectedRecords = [];
      state.snapshotProtectedIds = new Set();
      state.protectedIds = new Set();
      state.protectedBoundaryId = null;
      state.protectedEnvelopeRecords = [];
      state.additionalProtectedRecords = [];
      state.additionalProtectedIds = new Set();
      state.currentAdditionalProtectedCount = 0;
      state.cumulativeAdditionalProtectedCount = 0;
      state.concurrentAdditionsDetected = false;
      state.snapshotTopMatch = true;
      state.phase = 'ERROR';
      state.lastError = message;
      state.report = {
        schema: 'local-chatgpt-library-trimmer-configurable-delete-failure/v0.4.4',
        generatedAt: new Date().toISOString(),
        page: { origin: location.origin, pathname: location.pathname, tab: new URL(location.href).searchParams.get('tab') },
        configuration: USER_SETTINGS,
        launch: {
          launchAction: launchContext?.launchAction ?? 'OPEN_ONLY',
          autoStartMode: CONFIG.autoStartMode,
          autoStartAuthorized: launchContext?.autoStartAuthorized === true,
          launchedAt: launchContext?.launchedAt ?? null
        },
        deletionCodePresent: true,
        directOpenAIRequestCodePresent: false,
        permanentDeletionCodePresent: false,
        stoppedByUser: error?.name === 'OperationStoppedError',
        error: message,
        domDiagnostics: captureDomDiagnostics(adapter?.element ?? null)
      };
      await refreshReport();
      setStatus(error?.name === 'OperationStoppedError' ? 'Freeze stopped before deletion.' : `Freeze failed: ${message}`, 'error');
    } finally {
      if (adapter) adapter.top = originalTop;
      state.running = false;
      state.stopRequested = false;
      updateControls();
      if (autoModeToRun && host.isConnected) {
        window.setTimeout(() => runDeletion(autoModeToRun), 250);
      }
    }
  }

  async function runDeletion(mode) {
    if (
      state.running ||
      !['ONE', 'REPEAT'].includes(mode) ||
      !state.freezeComplete ||
      !state.keepTargetSatisfied ||
      !state.protectedSetStable ||
      state.protectedRecords.length !== CONFIG.keepCount ||
      state.recoveryRequired ||
      !destructiveConfirmationValid()
    ) return;
    state.running = true;
    state.stopRequested = false;
    state.runMode = mode;
    state.runBatchCount = 0;
    state.runLimitReached = false;
    state.autoDownloadTriggered = false;
    state.completionReached = false;
    state.eligibleExhausted = false;
    state.consecutiveNoProgressBatches = 0;
    state.lastError = null;
    ui.progress.value = 0;
    updateControls();

    try {
      validateRoute();
      if (activeSearchValues().length > 0) throw new Error('Search text became active. Clear it before deleting.');
      if (!state.adapter) throw new Error(`The Library scroll adapter is unavailable. Freeze the newest ${CONFIG.keepCount} again.`);
      if (state.recoveryRequired) {
        throw new Error('This page requires reload and a fresh protected snapshot before another destructive action.');
      }
      if (!state.keepTargetSatisfied || !state.protectedSetStable || state.protectedRecords.length !== CONFIG.keepCount) {
        throw new Error(`Deletion requires exactly ${CONFIG.keepCount} frozen protected identities.`);
      }
      if (selectedNativeIds().length > 0) throw new Error('Existing native selection detected. Clear it before starting deletion.');
      await writeRecoveryJournal(); // Verify storage before selecting any files.

      while (true) {
        state.currentBatchDeleteInvoked = false;
        const batch = await prepareBatchWithListingRecovery();
        state.currentBatchRecords = batch;
        await refreshReport();
        if (batch.length === 0) {
          state.eligibleExhausted = true;
          state.completionReached = state.deferredIds.size === 0;
          state.phase = state.completionReached ? 'COMPLETE' : 'COMPLETE_WITH_EXCEPTIONS';
          setStatus(state.completionReached
            ? `No older file rows in this scope remain at the stable bottom. The frozen newest-${CONFIG.keepCount} snapshot and all protected additions remain intact.`
            : `Sweep finished: ${state.confirmedDeletedCount} files verified deleted; ${state.deferredIds.size} deletion exceptions skipped, including ${state.movedIds.size} moved out of this view. All are listed separately in the report. Your protected files remain intact.`);
          await refreshReport();
          break;
        }

        assertNotStopped();
        setStatus(`Batch ${state.processedBatchCount + 1} selected: ${batch.length} older document rows. Invoking native Delete…`);
        const outcome = await deleteSelectedBatch(batch);
        state.runBatchCount += 1;
        await writeRecoveryJournal();

        if (mode === 'ONE') {
          state.phase = 'COMPLETE_ONE_BATCH';
          setStatus(`One batch processed: ${outcome.deleted} files verified deleted; ${outcome.deferred} deletion exceptions (${outcome.moved || 0} moved out of this view). The frozen snapshot boundary was rechecked.`);
          await refreshReport();
          break;
        }
        if (state.stopRequested) {
          state.phase = 'STOPPED_AFTER_BATCH';
          setStatus(`Stopped after completing batch ${state.completedBatchCount}. No new batch was selected.`);
          await refreshReport();
          break;
        }
        if (state.consecutiveNoProgressBatches >= CONFIG.maxConsecutiveNoProgressBatches) {
          state.phase = 'STOPPED_SERVICE_FAILURE';
          setStatus(`${state.consecutiveNoProgressBatches} consecutive batches made no deletion progress. Stopped to avoid repeated failing requests. ${state.deferredIds.size} deletion exceptions were recorded (${state.movedIds.size} moved out of this view); download the report.`, 'error');
          await refreshReport();
          break;
        }
        if (CONFIG.maxBatchesPerRun > 0 && state.runBatchCount >= CONFIG.maxBatchesPerRun) {
          state.runLimitReached = true;
          state.phase = 'COMPLETE_BATCH_LIMIT';
          setStatus(
            `Configured run limit reached after ${state.runBatchCount} batch(es). ` +
            'No new batch was selected. Start another run to continue.'
          );
          await refreshReport();
          break;
        }

        state.phase = 'BETWEEN_BATCHES';
        setStatus(`Batch ${state.processedBatchCount} processed: ${outcome.deleted} deleted, ${outcome.deferred} deletion exceptions (${outcome.moved || 0} moved). Preparing the next eligible batch…`);
        await refreshReport();
        await sleep(CONFIG.repeatBatchPauseMs);
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      state.lastError = message;
      const deletionAlreadyInvoked = state.currentBatchDeleteInvoked || state.currentBatchMoveActive;
      if (!deletionAlreadyInvoked && state.currentBatchRecords.length > 0) {
        const priorStop = state.stopRequested;
        state.stopRequested = false;
        try {
          await clearSelectionByIds(state.adapter, state.currentBatchRecords.map((record) => record.itemId), false);
          state.currentBatchRecords = [];
        } catch (_) {
          // Preserve residual state in the report.
        }
        state.stopRequested = priorStop;
      }
      if (deletionAlreadyInvoked || !state.protectedSetStable) {
        state.recoveryRequired = true;
      }
      state.phase = error?.name === 'OperationStoppedError' ? 'STOPPED' : 'ERROR';
      await refreshReport();
      const priorDeletionCompleted = state.completedBatchCount > 0 || state.toolbarDeleteInvocations > 0;
      setStatus(
        error?.name === 'OperationStoppedError'
          ? 'Stopped before the next destructive invocation. Any partial selection was cleared where reachable.'
          : deletionAlreadyInvoked
            ? `Deletion stopped while the current native Delete or Move step was active: ${message}
If a native dialog remains, use Back or Cancel when available; otherwise reload the Library directly. Then freeze the configured newest set again. Do not use Clear while recovery is required. Download the JSON report first.`
            : priorDeletionCompleted
              ? `Deletion stopped after ${state.completedBatchCount} completed batch(es): ${message}
No new native Delete was issued for the unfinished batch. A partial selection may remain; clear it after the Library table recovers. Download the JSON report before refreezing or continuing.`
              : `Deletion stopped closed before native Delete: ${message}
Download the JSON report before retrying.`,
        'error'
      );
    } finally {
      try { await writeRecoveryJournal(); }
      catch (error) { setStatus(`Recovery log could not be saved: ${error.message}. Download the page JSON report.`, 'error'); }
      state.running = false;
      state.stopRequested = false;
      updateControls();
      maybeAutoDownloadFinalReport();
    }
  }

  async function clearCurrentNativeSelection() {
    if (state.running || state.recoveryRequired) return;
    state.running = true;
    state.stopRequested = false;
    state.phase = 'CLEARING_SELECTION';
    updateControls();
    try {
      validateRoute();
      const surface = state.adapter
        ? { scrollElement: state.adapter.element }
        : await waitForLibrarySurface();
      const adapter = state.adapter ?? createScrollAdapter(surface.scrollElement);
      state.adapter = adapter;
      const ids = selectedNativeIds();
      if (ids.length === 0) {
        setStatus('No document rows are selected.');
      } else {
        setStatus(`Clearing ${ids.length} selected row(s) and rechecking the selection…`);
        await clearSelectionByIds(adapter, ids, true);
        state.currentBatchRecords = [];
        setStatus(`Cleared ${ids.length} selected row(s).`);
      }
      state.phase = state.freezeComplete ? 'READY' : 'IDLE';
      await refreshReport();
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      state.phase = 'ERROR';
      state.lastError = message;
      if (state.report) await refreshReport();
      setStatus(`Selection clear stopped: ${message}`, 'error');
    } finally {
      state.running = false;
      state.stopRequested = false;
      updateControls();
    }
  }

  function applyLaunchContext(context) {
    if (!context || context.launchAction !== 'START_CONFIGURED') return;
    if (!context.autoStartAuthorized) {
      setStatus('The one-time automatic launch authorization was invalid or expired. Open the extension popup and authorize a new run.', 'error');
      return;
    }
    if (state.running || selectedNativeIds().length > 0) {
      setStatus('Automatic launch was blocked because an operation is running or native rows are selected.', 'error');
      return;
    }

    ui.confirmDocuments.checked = context.declarations.scopeConfirmed;
    ui.confirmSort.checked = context.declarations.newestFirstConfirmed;
    ui.confirmStable.checked = context.declarations.stableTableAndNoSelectionConfirmed;
    if (settingsApi.destructiveAutoStart(CONFIG.autoStartMode)) {
      ui.phrase.value = CONFIG.confirmationPhrase;
    }
    updateControls(false);

    const delaySeconds = CONFIG.autoStartDelayMs / 1000;
    setStatus(
      `One-time automatic action authorized: ${AUTO_START_LABEL}.\n` +
      `Starting in ${delaySeconds} second${delaySeconds === 1 ? '' : 's'}…`
    );
    window.setTimeout(() => {
      if (host.isConnected && !state.running) runFreeze(CONFIG.autoStartMode);
    }, CONFIG.autoStartDelayMs);
  }

  host.addEventListener('lclt-relaunch-blocked-v0-4-4', (event) => {
    setStatus(event.detail?.reason || 'The current panel could not apply a new configuration.', 'error');
  });

  for (const checkbox of [ui.confirmDocuments, ui.confirmSort, ui.confirmStable]) {
    checkbox.addEventListener('change', () => updateControls(true));
  }
  ui.phrase.addEventListener('input', () => updateControls(false));
  ui.freeze.addEventListener('click', () => runFreeze(null));
  ui.clear.addEventListener('click', clearCurrentNativeSelection);
  ui.deleteOne.addEventListener('click', () => runDeletion('ONE'));
  ui.deleteAll.addEventListener('click', () => runDeletion('REPEAT'));
  ui.stop.addEventListener('click', () => {
    state.stopRequested = true;
    ui.stop.disabled = true;
    setStatus(
      state.currentBatchDestructiveStarted
        ? 'Stop requested. The current deletion batch will finish or fail before the run stops.'
        : 'Stopping before the next destructive invocation…'
    );
  });
  ui.close.addEventListener('click', () => {
    if (state.running) {
      state.stopRequested = true;
      setStatus('Stop requested. The panel will remain open until the current operation reaches a safe boundary.', 'error');
      return;
    }
    if (selectedNativeIds().length > 0) {
      setStatus('Clear the current native selection before closing the panel.', 'error');
      return;
    }
    if (state.downloadUrl) URL.revokeObjectURL(state.downloadUrl);
    host.remove();
  });

  updateControls(true);
  applyLaunchContext(launchContext);
})();
