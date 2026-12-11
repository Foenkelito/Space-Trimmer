'use strict';

(() => {
  const api = globalThis.browser ?? globalThis.chrome;
  const settingsApi = globalThis.LCLTSettings;
  const spacePolicy = globalThis.LCLTSpacePolicy;
  const bootApi = globalThis.LCLTPopupBoot;
  let currentScope = null;
  let currentSpaceScope = null;
  let launchBusy=false;
  const SPACE_UPGRADE_REVIEW_KEY = 'spaceSweepUpgradeReview.v1';
  let spaceUpgradeReviewLoaded=false,spaceUpgradeReviewRequired=false,spaceUpgradeReviewFailed=false,spaceUpgradeReviewBusy=false;
  let spaceUpgradeStoredSettings=null;

  if (!settingsApi || !spacePolicy) {
    bootApi?.error('The local settings or Space policy module could not be loaded.');
    return;
  }

  const form = document.getElementById('settings-form');
  const saveButton = document.getElementById('save');
  const resetButton = document.getElementById('reset');
  const exportButton = document.getElementById('export');
  const importButton = document.getElementById('import');
  const importFile = document.getElementById('import-file');
  const openPanelButton = document.getElementById('open-panel');
  const openAndStartButton = document.getElementById('open-and-start');
  const statusNode = document.getElementById('status');
  const autoWarning = document.getElementById('auto-warning');
  const destructiveArm = document.getElementById('destructive-arm');
  const requiredPhrase = document.getElementById('required-phrase');
  const confirmationPhrase = document.getElementById('confirmation-phrase');
  const armDestructive = document.getElementById('arm-destructive');
  const runtimeDiagnostic = document.getElementById('runtime-diagnostic');
  const tabButtons = Array.from(document.querySelectorAll('[data-tab-target]'));
  const tabPanels = Array.from(document.querySelectorAll('[data-tab-panel]'));
  const saveSpaceButton = document.getElementById('save-space-settings');
  const spaceUpgradeNotice = document.getElementById('space-upgrade-review');
  const spaceUpgradeSummary = document.getElementById('space-upgrade-summary');
  const spaceUpgradeSafeButton = document.getElementById('space-upgrade-safe');
  const spaceUpgradeKeepButton = document.getElementById('space-upgrade-keep');
  const spaceFields = {
    retentionMode: document.getElementById('space-retention-mode'),
    keepCount: document.getElementById('space-keep-count'),
    batchSize: document.getElementById('space-batch-size'),
    pauseSeconds: document.getElementById('space-pause-seconds'),
    maxBatches: document.getElementById('space-max-batches'),
    minimumAgeDays: document.getElementById('space-minimum-age-days')
  };

  const fields = {
    keepCount: document.getElementById('keep-count'),
    batchSize: document.getElementById('batch-size'),
    deleteMaxAttempts: document.getElementById('delete-retries'),
    nativeErrorRetryMaxAttempts: document.getElementById('native-error-retries'),
    nativeErrorRetryPauseSeconds: document.getElementById('native-error-retry-pause'),
    clearMaxPasses: document.getElementById('clear-passes'),
    maxBatchesPerRun: document.getElementById('max-batches'),
    repeatBatchPauseSeconds: document.getElementById('batch-pause'),
    arrivalPolicy: document.getElementById('arrival-policy'),
    autoStartMode: document.getElementById('auto-start'),
    autoStartDelaySeconds: document.getElementById('auto-start-delay'),
    reportDetail: document.getElementById('report-detail'),
    autoDownloadFinalReport: document.getElementById('auto-download'),
    showProtectedList: document.getElementById('show-protected'),
    rememberSettings: document.getElementById('remember-settings'),
    selectionActionDelayMs: document.getElementById('selection-delay'),
    firstNTimeoutSeconds: document.getElementById('first-n-timeout'),
    deleteNoProgressSeconds: document.getElementById('no-progress-timeout'),
    deleteAttemptTimeoutSeconds: document.getElementById('attempt-timeout'),
    freezeStabilityRounds: document.getElementById('freeze-stability-rounds'),
    freezeStabilityPauseSeconds: document.getElementById('freeze-stability-pause')
  };

  const declarations = {
    scopeConfirmed: document.getElementById('confirm-documents'),
    newestFirstConfirmed: document.getElementById('confirm-sort'),
    stableTableAndNoSelectionConfirmed: document.getElementById('confirm-stable')
  };

  const summary = {
    keep: document.getElementById('summary-keep'),
    batch: document.getElementById('summary-batch'),
    retries: document.getElementById('summary-retries'),
    nativeRetries: document.getElementById('summary-native-retries'),
    start: document.getElementById('summary-start'),
    cap: document.getElementById('summary-cap'),
    arrivals: document.getElementById('summary-arrivals'),
    report: document.getElementById('summary-report')
  };

  function setStatus(message, kind = 'normal') {
    statusNode.textContent = message;
    statusNode.classList.toggle('error', kind === 'error');
    statusNode.classList.toggle('success', kind === 'success');
  }

  function setRuntimeDiagnostic(message, kind = 'normal') {
    if (!runtimeDiagnostic) return;
    runtimeDiagnostic.textContent = message;
    runtimeDiagnostic.classList.toggle('error', kind === 'error');
    runtimeDiagnostic.classList.toggle('success', kind === 'success');
  }

  function activateTab(tabName) {
    for (const button of tabButtons) {
      const active = button.dataset.tabTarget === tabName;
      button.classList.toggle('active', active);
      button.setAttribute('aria-selected', active ? 'true' : 'false');
      button.tabIndex = active ? 0 : -1;
    }
    for (const panel of tabPanels) {
      panel.classList.toggle('hidden', panel.dataset.tabPanel !== tabName);
    }
  }

  function storageGet(key) {
    if (!api?.storage?.local) return Promise.resolve({});
    if (globalThis.browser?.storage?.local) return api.storage.local.get(key);
    return new Promise((resolve, reject) => {
      api.storage.local.get(key, (result) => {
        const error = globalThis.chrome?.runtime?.lastError;
        if (error) reject(new Error(error.message));
        else resolve(result ?? {});
      });
    });
  }

  function storageSet(object) {
    if (!api?.storage?.local) return Promise.reject(new Error('Local extension storage is unavailable.'));
    if (globalThis.browser?.storage?.local) return api.storage.local.set(object);
    return new Promise((resolve, reject) => {
      api.storage.local.set(object, () => {
        const error = globalThis.chrome?.runtime?.lastError;
        if (error) reject(new Error(error.message));
        else resolve();
      });
    });
  }

  function storageRemove(key) {
    if (!api?.storage?.local) return Promise.resolve();
    if (globalThis.browser?.storage?.local) return api.storage.local.remove(key);
    return new Promise((resolve, reject) => {
      api.storage.local.remove(key, () => {
        const error = globalThis.chrome?.runtime?.lastError;
        if (error) reject(new Error(error.message));
        else resolve();
      });
    });
  }

  function tabsQuery(query) {
    if (!api?.tabs?.query) return Promise.reject(new Error('The active-tab API is unavailable.'));
    if (globalThis.browser?.tabs?.query) return api.tabs.query(query);
    return new Promise((resolve, reject) => {
      api.tabs.query(query, (tabs) => {
        const error = globalThis.chrome?.runtime?.lastError;
        if (error) reject(new Error(error.message));
        else resolve(tabs ?? []);
      });
    });
  }

  function executeScript(details) {
    if (!api?.scripting?.executeScript) return Promise.reject(new Error('The script-injection API is unavailable.'));
    if (globalThis.browser?.scripting?.executeScript) return api.scripting.executeScript(details);
    return new Promise((resolve, reject) => {
      api.scripting.executeScript(details, (results) => {
        const error = globalThis.chrome?.runtime?.lastError;
        if (error) reject(new Error(error.message));
        else resolve(results ?? []);
      });
    });
  }

  function validateLibraryUrl(rawUrl) {
    return settingsApi.libraryScopeForUrl(rawUrl) !== null;
  }

  function normalizeSpaceSettings(value, fallbackMode = 'KEEP_NEWEST') {
    const source = value && typeof value === 'object' ? value : {};
    const retentionMode = source.retentionMode ?? fallbackMode;
    if (!['KEEP_NEWEST', 'AGE_DAYS'].includes(retentionMode)) throw new Error('Choose a supported Space retention mode.');
    const { retentionMode: ignoredMode, ...policyOptions } = source;
    return Object.freeze({ retentionMode, ...spacePolicy.normalizeSettings({...spacePolicy.FIRST_RUN_SETTINGS,...policyOptions}) });
  }

  function spaceFormValue() {
    if (Object.entries(spaceFields).some(([key, node]) => key !== 'retentionMode' && node.value.trim() === '')) {
      throw new Error('Enter all Space numeric settings before saving or opening the cleanup panel.');
    }
    return normalizeSpaceSettings({
      retentionMode: spaceFields.retentionMode.value,
      keepCount: Number(spaceFields.keepCount.value),
      batchSize: Number(spaceFields.batchSize.value),
      pauseMs: Number(spaceFields.pauseSeconds.value) * 1000,
      maxBatches: Number(spaceFields.maxBatches.value),
      minimumAgeDays: Number(spaceFields.minimumAgeDays.value)
    });
  }

  function spaceLaunchOptions(launchAction, value) {
    if (launchAction !== 'OPEN_ONLY') throw new Error('Space requires a preview and an explicit deletion action in the page panel.');
    return normalizeSpaceSettings(value);
  }

  async function openSpacePanel(tab, launchAction, value) {
    const scope = settingsApi.spaceScopeForUrl(tab.url);
    if (scope === null) throw new Error('Open Space → All → Your items before opening the cleanup panel.');
    const options = spaceLaunchOptions(launchAction, value);
    if (options.retentionMode === 'KEEP_NEWEST' && scope !== 'all') throw new Error('Open Space → All → Your items to keep the newest files across file types.');
    if (options.retentionMode === 'AGE_DAYS' && scope !== 'documents') throw new Error('Open Space → All → Your items → Documents for the manual 7-day preview.');
    if (options.retentionMode === 'KEEP_NEWEST') {
      await executeScript({ target: { tabId: tab.id }, files: ['space_policy.js', 'space_api.js', 'space_sweep.js'] });
      await executeScript({
        target: { tabId: tab.id },
        func: (cleanupOptions) => {
          if (!globalThis.LocalChatGPTSpaceSweep?.start) throw new Error('The Space cleanup module could not be loaded.');
          globalThis.LocalChatGPTSpaceSweep.start(cleanupOptions);
          return { opened: true };
        },
        args: [options]
      });
      return;
    }
    await executeScript({ target: { tabId: tab.id }, files: ['space.js'] });
    await executeScript({
      target: { tabId: tab.id },
      func: (previewOptions) => {
        if (!globalThis.LocalChatGPTSpaceTrimmer?.start) throw new Error('The Space preview module could not be loaded.');
        globalThis.LocalChatGPTSpaceTrimmer.start(previewOptions);
        return { opened: true };
      },
      args: [{ ageDays: 7, batchLimit: 5 }]
    });
  }

  function populateSpace(settings) {
    const normalized = normalizeSpaceSettings(settings);
    spaceFields.retentionMode.value = normalized.retentionMode;
    spaceFields.keepCount.value = String(normalized.keepCount);
    spaceFields.batchSize.value = String(normalized.batchSize);
    spaceFields.pauseSeconds.value = String(normalized.pauseMs / 1000);
    spaceFields.maxBatches.value = String(normalized.maxBatches);
    spaceFields.minimumAgeDays.value = String(normalized.minimumAgeDays);
    renderSummary();
  }

  async function readStoredSpaceSettings() {
    const fallbackMode = currentSpaceScope === 'documents' ? 'AGE_DAYS' : 'KEEP_NEWEST';
    try {
      const stored = await storageGet(settingsApi.SPACE_SWEEP_STORAGE_KEY);
      return normalizeSpaceSettings(stored?.[settingsApi.SPACE_SWEEP_STORAGE_KEY], fallbackMode);
    } catch (_) {
      return normalizeSpaceSettings({}, fallbackMode);
    }
  }

  async function persistSpaceSettings(value) {
    const normalized = normalizeSpaceSettings(value);
    await storageSet({ [settingsApi.SPACE_SWEEP_STORAGE_KEY]: normalized });
    return normalized;
  }

  function validSpaceUpgradeReview(value) {
    return value?.schema==='space-upgrade-review/v1' && value.version==='0.6.4' && value.acknowledged===true &&
      ['KEEP_SAVED','USE_SAFE_DEFAULTS','SAVE_CURRENT'].includes(value.choice);
  }

  function renderSpaceUpgradeReview() {
    const automatic=currentSpaceScope!==null && spaceFields.retentionMode.value==='KEEP_NEWEST';
    spaceUpgradeNotice.hidden=!automatic || !(spaceUpgradeReviewRequired || spaceUpgradeReviewFailed);
    spaceUpgradeSafeButton.disabled=spaceUpgradeReviewBusy || spaceUpgradeReviewFailed;
    spaceUpgradeKeepButton.disabled=spaceUpgradeReviewBusy || spaceUpgradeReviewFailed || !spaceUpgradeStoredSettings;
    if(spaceUpgradeReviewFailed) {
      spaceUpgradeSummary.textContent='Saved preferences or the upgrade acknowledgement could not be verified. Automatic launch is blocked. Reopen this popup. Saved values were not reset.';
    } else if(spaceUpgradeStoredSettings) {
      const saved=spaceUpgradeStoredSettings;
      spaceUpgradeSummary.textContent=`Saved limits: keep ${saved.keepCount}; ${saved.batchSize} files per batch; ${saved.maxBatches===0?'unlimited batches':saved.maxBatches+' batches maximum'}; ${saved.minimumAgeDays===0?'no extra age protection':saved.minimumAgeDays+' days of age protection'}.`;
    }
  }

  async function readSpaceUpgradeReview() {
    try {
      const stored=await storageGet([settingsApi.SPACE_SWEEP_STORAGE_KEY,SPACE_UPGRADE_REVIEW_KEY]);
      const raw=stored?.[settingsApi.SPACE_SWEEP_STORAGE_KEY];
      const saved=raw && typeof raw==='object' ? normalizeSpaceSettings(raw,'KEEP_NEWEST') : null;
      spaceUpgradeStoredSettings=saved;
      spaceUpgradeReviewRequired=!!saved && saved.retentionMode==='KEEP_NEWEST' &&
        (saved.maxBatches===0 || saved.minimumAgeDays===0) && !validSpaceUpgradeReview(stored?.[SPACE_UPGRADE_REVIEW_KEY]);
      spaceUpgradeReviewFailed=false;spaceUpgradeReviewLoaded=true;renderSummary();
      return !spaceUpgradeReviewRequired;
    } catch (_) {
      spaceUpgradeReviewLoaded=true;spaceUpgradeReviewFailed=true;spaceUpgradeStoredSettings=null;renderSummary();
      return false;
    }
  }

  async function acknowledgeSpaceUpgrade(choice) {
    const previous=await storageGet(SPACE_UPGRADE_REVIEW_KEY);
    if(validSpaceUpgradeReview(previous?.[SPACE_UPGRADE_REVIEW_KEY])) {
      spaceUpgradeReviewLoaded=true;spaceUpgradeReviewRequired=false;spaceUpgradeReviewFailed=false;renderSummary();return;
    }
    const acknowledgement={schema:'space-upgrade-review/v1',version:'0.6.4',acknowledged:true,choice};
    await storageSet({[SPACE_UPGRADE_REVIEW_KEY]:acknowledgement});
    const saved=await storageGet(SPACE_UPGRADE_REVIEW_KEY);
    if(!validSpaceUpgradeReview(saved?.[SPACE_UPGRADE_REVIEW_KEY]) || saved[SPACE_UPGRADE_REVIEW_KEY].choice!==choice) {
      throw new Error('The upgrade acknowledgement could not be verified. No cleanup panel was opened.');
    }
    spaceUpgradeReviewLoaded=true;spaceUpgradeReviewRequired=false;spaceUpgradeReviewFailed=false;renderSummary();
  }

  function formValue() {
    return settingsApi.normalizeSettings({
      keepCount: fields.keepCount.value,
      batchSize: fields.batchSize.value,
      deleteMaxAttempts: fields.deleteMaxAttempts.value,
      nativeErrorRetryMaxAttempts: fields.nativeErrorRetryMaxAttempts.value,
      nativeErrorRetryPauseMs: Math.round(Number(fields.nativeErrorRetryPauseSeconds.value) * 1000),
      clearMaxPasses: fields.clearMaxPasses.value,
      maxBatchesPerRun: fields.maxBatchesPerRun.value,
      repeatBatchPauseMs: Math.round(Number(fields.repeatBatchPauseSeconds.value) * 1000),
      arrivalPolicy: fields.arrivalPolicy.value,
      autoStartMode: fields.autoStartMode.value,
      autoStartDelayMs: Math.round(Number(fields.autoStartDelaySeconds.value) * 1000),
      reportDetail: fields.reportDetail.value,
      autoDownloadFinalReport: fields.autoDownloadFinalReport.checked,
      showProtectedList: fields.showProtectedList.checked,
      rememberSettings: fields.rememberSettings.checked,
      selectionActionDelayMs: fields.selectionActionDelayMs.value,
      firstNTimeoutMs: Math.round(Number(fields.firstNTimeoutSeconds.value) * 1000),
      deleteNoProgressMs: Math.round(Number(fields.deleteNoProgressSeconds.value) * 1000),
      deleteAttemptTimeoutMs: Math.round(Number(fields.deleteAttemptTimeoutSeconds.value) * 1000),
      freezeStabilityRounds: fields.freezeStabilityRounds.value,
      freezeStabilityPauseMs: Math.round(Number(fields.freezeStabilityPauseSeconds.value) * 1000)
    });
  }

  function declarationValue() {
    return Object.fromEntries(
      Object.entries(declarations).map(([key, node]) => [key, Boolean(node.checked)])
    );
  }

  function populate(settings) {
    const normalized = settingsApi.normalizeSettings(settings);
    fields.keepCount.value = String(normalized.keepCount);
    fields.batchSize.value = String(normalized.batchSize);
    fields.deleteMaxAttempts.value = String(normalized.deleteMaxAttempts);
    fields.nativeErrorRetryMaxAttempts.value = String(normalized.nativeErrorRetryMaxAttempts);
    fields.nativeErrorRetryPauseSeconds.value = String(normalized.nativeErrorRetryPauseMs / 1000);
    fields.clearMaxPasses.value = String(normalized.clearMaxPasses);
    fields.maxBatchesPerRun.value = String(normalized.maxBatchesPerRun);
    fields.repeatBatchPauseSeconds.value = String(normalized.repeatBatchPauseMs / 1000);
    fields.arrivalPolicy.value = normalized.arrivalPolicy;
    fields.autoStartMode.value = normalized.autoStartMode;
    fields.autoStartDelaySeconds.value = String(normalized.autoStartDelayMs / 1000);
    fields.reportDetail.value = normalized.reportDetail;
    fields.autoDownloadFinalReport.checked = normalized.autoDownloadFinalReport;
    fields.showProtectedList.checked = normalized.showProtectedList;
    fields.rememberSettings.checked = normalized.rememberSettings;
    fields.selectionActionDelayMs.value = String(normalized.selectionActionDelayMs);
    fields.firstNTimeoutSeconds.value = String(normalized.firstNTimeoutMs / 1000);
    fields.deleteNoProgressSeconds.value = String(normalized.deleteNoProgressMs / 1000);
    fields.deleteAttemptTimeoutSeconds.value = String(normalized.deleteAttemptTimeoutMs / 1000);
    fields.freezeStabilityRounds.value = String(normalized.freezeStabilityRounds);
    fields.freezeStabilityPauseSeconds.value = String(normalized.freezeStabilityPauseMs / 1000);
    renderSummary(normalized);
  }

  function renderSummary(settings = formValue()) {
    const normalized = settingsApi.normalizeSettings(settings);
    const spaceMode = currentSpaceScope !== null;
    document.body.dataset.pageMode = spaceMode ? 'space' : 'library';
    for (const element of Object.values(spaceFields)) element.disabled = !spaceMode || spaceUpgradeReviewBusy || launchBusy;
    saveSpaceButton.disabled = !spaceMode || spaceUpgradeReviewBusy || launchBusy;
    const keepNewest = spaceFields.retentionMode.value !== 'AGE_DAYS';
    document.body.dataset.spaceRetentionMode = keepNewest ? 'KEEP_NEWEST' : 'AGE_DAYS';
    document.getElementById('space-scope-description').textContent = currentSpaceScope === 'documents' ? 'Space → All → Your items → Documents' : 'Space → All → Your items';
    document.getElementById('space-eligibility-description').textContent = keepNewest
      ? currentSpaceScope === 'all'
        ? 'Rank owned files across file types by latest recorded activity. Review and confirm the cleanup plan in the page panel.'
        : 'Open Space → All → Your items to keep the newest files across file types.'
      : currentSpaceScope === 'documents'
        ? 'Manual Documents mode protects files modified within 7 days and files with unknown or boundary dates.'
        : 'Open Space → All → Your items → Documents for the manual 7-day preview.';
    openPanelButton.textContent = spaceMode ? keepNewest ? 'Open cleanup panel' : 'Open 7-day preview' : 'Open Library panel';
    openPanelButton.disabled = spaceMode ? (keepNewest ? currentSpaceScope !== 'all' : currentSpaceScope !== 'documents') : !currentScope;
    if(spaceMode && keepNewest && (!spaceUpgradeReviewLoaded || spaceUpgradeReviewRequired || spaceUpgradeReviewFailed || spaceUpgradeReviewBusy)) openPanelButton.disabled=true;
    if(launchBusy)openPanelButton.disabled=true;
    renderSpaceUpgradeReview();
    const destructive = settingsApi.destructiveAutoStart(normalized.autoStartMode);
    const phrase = currentScope ? settingsApi.confirmationPhrase(normalized, currentScope) : 'Open a supported Library view first';
    document.getElementById('scope-description').textContent = currentScope ? settingsApi.scopeLabel(currentScope) : 'No supported Library view detected';

    summary.keep.textContent = String(normalized.keepCount);
    summary.batch.textContent = String(normalized.batchSize);
    summary.retries.textContent = String(normalized.deleteMaxAttempts);
    summary.nativeRetries.textContent = normalized.nativeErrorRetryMaxAttempts === 0
      ? 'Disabled'
      : `${normalized.nativeErrorRetryMaxAttempts} × ${normalized.nativeErrorRetryPauseMs / 1000}s`;
    summary.start.textContent = settingsApi.autoStartLabel(normalized.autoStartMode);
    summary.cap.textContent = normalized.maxBatchesPerRun === 0
      ? 'Unlimited'
      : `${normalized.maxBatchesPerRun} batch${normalized.maxBatchesPerRun === 1 ? '' : 'es'}`;
    summary.arrivals.textContent = settingsApi.arrivalPolicyLabel(normalized.arrivalPolicy);
    summary.report.textContent = normalized.reportDetail === 'FULL' ? 'Full diagnostics' : 'Redacted';

    requiredPhrase.textContent = phrase;
    destructiveArm.classList.toggle('hidden', !destructive);
    openAndStartButton.disabled = spaceMode || !currentScope || normalized.autoStartMode === 'MANUAL';
    if(launchBusy)openAndStartButton.disabled=true;

    if (normalized.autoStartMode === 'MANUAL') {
      autoWarning.classList.add('hidden');
      autoWarning.textContent = '';
      openAndStartButton.textContent = 'Automatic start is off';
    } else if (normalized.autoStartMode === 'FREEZE') {
      autoWarning.classList.remove('hidden');
      autoWarning.textContent =
        `The one-time automatic launch will wait ${normalized.autoStartDelayMs / 1000}s, then load and freeze the newest ${normalized.keepCount} identities. It will not delete.`;
      openAndStartButton.textContent = 'Open and auto-freeze';
    } else if (normalized.autoStartMode === 'ONE') {
      autoWarning.classList.remove('hidden');
      autoWarning.textContent =
        `The one-time automatic launch will freeze and recheck the newest ${normalized.keepCount}, then delete one batch of up to ${normalized.batchSize}. ` +
        `${settingsApi.arrivalPolicyLabel(normalized.arrivalPolicy)}.`;
      openAndStartButton.textContent = 'Open and delete one batch';
    } else {
      autoWarning.classList.remove('hidden');
      autoWarning.textContent =
        `The one-time automatic launch will freeze and recheck the newest ${normalized.keepCount}, then repeat batches of up to ${normalized.batchSize}` +
        `${normalized.maxBatchesPerRun === 0 ? ' until eligible files are exhausted (unresolved failures are skipped)' : ` for at most ${normalized.maxBatchesPerRun} batches`}. ` +
        `${settingsApi.arrivalPolicyLabel(normalized.arrivalPolicy)}.`;
      openAndStartButton.textContent = 'Open and start automatic deletion';
    }
  }

  async function persistSettings(settings) {
    const normalized = settingsApi.normalizeSettings(settings);
    if (normalized.rememberSettings) {
      await storageSet({ [settingsApi.STORAGE_KEY]: normalized });
    } else {
      await storageRemove(settingsApi.STORAGE_KEY);
    }
    return normalized;
  }

  async function readStoredSettings() {
    try {
      const result = await storageGet(settingsApi.STORAGE_KEY); // String-key form avoids Safari 18 object-default quirks.
      return settingsApi.normalizeSettings(result?.[settingsApi.STORAGE_KEY] ?? settingsApi.DEFAULTS);
    } catch (_) {
      return settingsApi.normalizeSettings(settingsApi.DEFAULTS);
    }
  }

  function makeDownload(filename, object) {
    const url = URL.createObjectURL(new Blob([JSON.stringify(object, null, 2)], { type: 'application/json' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  function randomNonce() {
    if (globalThis.crypto?.randomUUID) return globalThis.crypto.randomUUID();
    const bytes = new Uint8Array(16);
    globalThis.crypto.getRandomValues(bytes);
    return Array.from(bytes, (value) => value.toString(16).padStart(2, '0')).join('');
  }

  async function activeLibraryTab() {
    const tabs = await tabsQuery({ active: true, currentWindow: true });
    const tab = tabs[0];
    if (!tab || typeof tab.id !== 'number' || !tab.url) throw new Error('The active Safari tab could not be read.');
    if (!validateLibraryUrl(tab.url) && settingsApi.spaceScopeForUrl(tab.url) === null) {
      throw new Error(`Open ${settingsApi.SPACE_ALL_URL} for global keep-newest cleanup, or ${settingsApi.SPACE_DOCUMENTS_URL} for manual age-based cleanup. The older Library routes are also supported.`);
    }
    return tab;
  }

  async function installLaunchCarrier(tabId, payload) {
    await executeScript({
      target: { tabId },
      func: (carrierId, serializedPayload) => {
        document.getElementById(carrierId)?.remove();
        const carrier = document.createElement('script');
        carrier.id = carrierId;
        carrier.type = 'application/json';
        carrier.hidden = true;
        carrier.textContent = serializedPayload;
        (document.documentElement || document.body).appendChild(carrier);
      },
      args: [settingsApi.CONFIG_CARRIER_ID, JSON.stringify(payload)]
    });
  }

  async function launch(launchAction) {
    if(launchBusy || spaceUpgradeReviewBusy)return;launchBusy=true;
    const startingAutomatically = launchAction === 'START_CONFIGURED';
    const button = startingAutomatically ? openAndStartButton : openPanelButton;
    button.disabled = true;
    setStatus('Checking settings and the active tab…');

    try {
      const tab = await activeLibraryTab();
      const spaceScope = settingsApi.spaceScopeForUrl(tab.url);
      if (spaceScope !== null) {
        currentSpaceScope = spaceScope;
        currentScope = null;
        const spaceSettings = spaceFormValue();
        spaceLaunchOptions(launchAction, spaceSettings);
        if(spaceSettings.retentionMode==='KEEP_NEWEST' && !(await readSpaceUpgradeReview())) {
          activateTab('run');spaceUpgradeSafeButton.focus();
          throw new Error('Review your saved automatic Space limits above before opening the cleanup panel.');
        }
        await persistSpaceSettings(spaceSettings);
        if(spaceSettings.retentionMode==='KEEP_NEWEST') await acknowledgeSpaceUpgrade('SAVE_CURRENT');
        setStatus('Opening the cleanup panel…');
        await openSpacePanel(tab, launchAction, spaceSettings);
        setStatus('Panel opened. Preview and confirm there to continue.', 'success');
        window.setTimeout(() => window.close(), 350);
        return;
      }
      currentSpaceScope = null;
      if (!form.reportValidity()) throw new Error('Correct the highlighted settings before launching.');
      const settings = await persistSettings(formValue());
      const libraryScope = settingsApi.libraryScopeForUrl(tab.url);
      if (libraryScope !== currentScope) {
        currentScope = libraryScope;
        confirmationPhrase.value = '';
        armDestructive.checked = false;
        for (const node of Object.values(declarations)) node.checked = false;
        renderSummary(settings);
        throw new Error('The Library scope changed. Review the new scope and confirm it again.');
      }
      const declarationSnapshot = declarationValue();

      if (startingAutomatically) {
        if (settings.autoStartMode === 'MANUAL') throw new Error('Choose an automatic start mode first.');
        if (!settingsApi.declarationsComplete(declarationSnapshot)) {
          throw new Error('Complete all three one-time run declarations.');
        }
        if (settingsApi.destructiveAutoStart(settings.autoStartMode)) {
          if (confirmationPhrase.value.trim() !== settingsApi.confirmationPhrase(settings, libraryScope)) {
            throw new Error(`Type the exact phrase ${settingsApi.confirmationPhrase(settings, libraryScope)}.`);
          }
          if (!armDestructive.checked) throw new Error('Check the one-time destructive authorization box.');
        }
      }

      const payload = {
        schema: settingsApi.LAUNCH_SCHEMA,
        launchedAt: new Date().toISOString(),
        launchAction,
        settings,
        libraryScope,
        declarations: startingAutomatically ? declarationSnapshot : {},
        destructiveArmed: startingAutomatically && settingsApi.destructiveAutoStart(settings.autoStartMode) && armDestructive.checked,
        confirmationPhrase: startingAutomatically ? confirmationPhrase.value.trim() : '',
        nonce: randomNonce()
      };

      setStatus('Opening your Library panel…');
      await installLaunchCarrier(tab.id, payload);
      await executeScript({ target: { tabId: tab.id }, files: ['settings.js', 'scanner.js'] });
      setStatus('Library panel opened.', 'success');
      window.setTimeout(() => window.close(), 350);
    } catch (error) {
      launchBusy=false;
      setStatus(error instanceof Error ? error.message : String(error), 'error');
      button.disabled = false;
      renderSummary();
    }
  }

  function assertInterfaceNodes() {
    const namedGroups = { fields, spaceFields, declarations, summary };
    for (const [groupName, group] of Object.entries(namedGroups)) {
      for (const [name, node] of Object.entries(group)) {
        if (!node) throw new Error(`Missing popup element: ${groupName}.${name}`);
      }
    }
    for (const [name, node] of Object.entries({
      form, saveButton, resetButton, exportButton, importButton, importFile,
      openPanelButton, openAndStartButton, statusNode, autoWarning, destructiveArm,
      requiredPhrase, confirmationPhrase, armDestructive, runtimeDiagnostic, saveSpaceButton,
      spaceUpgradeNotice,spaceUpgradeSummary,spaceUpgradeSafeButton,spaceUpgradeKeepButton
    })) {
      if (!node) throw new Error(`Missing popup element: ${name}`);
    }
  }

  assertInterfaceNodes();
  if (tabButtons.length !== 3 || tabPanels.length !== 3) {
    throw new Error('The popup tab interface is incomplete.');
  }

  for (const button of tabButtons) {
    button.addEventListener('click', () => activateTab(button.dataset.tabTarget));
    button.addEventListener('keydown', (event) => {
      const current = tabButtons.indexOf(button);
      let next;
      if (event.key === 'ArrowRight') next = (current + 1) % tabButtons.length;
      else if (event.key === 'ArrowLeft') next = (current + tabButtons.length - 1) % tabButtons.length;
      else if (event.key === 'Home') next = 0;
      else if (event.key === 'End') next = tabButtons.length - 1;
      else return;
      event.preventDefault();
      activateTab(tabButtons[next].dataset.tabTarget);
      tabButtons[next].focus();
    });
  }

  for (const element of Object.values(fields)) {
    element.addEventListener('input', () => renderSummary());
    element.addEventListener('change', () => renderSummary());
  }

  for (const element of Object.values(spaceFields)) {
    element.addEventListener('input', () => renderSummary());
    element.addEventListener('change', () => renderSummary());
  }

  saveSpaceButton.addEventListener('click', async () => {
    if(spaceUpgradeReviewBusy || launchBusy)return;
    spaceUpgradeReviewBusy=true;renderSummary();
    try {
      const saved = await persistSpaceSettings(spaceFormValue());
      if(saved.retentionMode==='KEEP_NEWEST') await acknowledgeSpaceUpgrade('SAVE_CURRENT');
      populateSpace(saved);
      setStatus('Preferences saved on this device.', 'success');
    } catch (error) {
      setStatus(error instanceof Error ? error.message : String(error), 'error');
    } finally {spaceUpgradeReviewBusy=false;renderSummary();}
  });

  for(const [button,choice] of [[spaceUpgradeSafeButton,'USE_SAFE_DEFAULTS'],[spaceUpgradeKeepButton,'KEEP_SAVED']]) {
    button.addEventListener('click',async event=>{
      if(!event.isTrusted || button.disabled || spaceUpgradeReviewBusy)return;
      spaceUpgradeReviewBusy=true;renderSummary();
      try {
        if(!(await readSpaceUpgradeReview()) && spaceUpgradeReviewFailed) throw new Error('Saved preferences could not be verified. Reopen the popup before continuing.');
        const selected=choice==='USE_SAFE_DEFAULTS'
          ? await persistSpaceSettings({retentionMode:'KEEP_NEWEST',...spacePolicy.FIRST_RUN_SETTINGS})
          : spaceUpgradeStoredSettings;
        if(!selected)throw new Error('No saved automatic Space preferences are available to review.');
        await acknowledgeSpaceUpgrade(choice);populateSpace(selected);
        setStatus(choice==='USE_SAFE_DEFAULTS'?'Safer default limits saved. Review them, then open the cleanup panel.':'Saved limits retained. Review them, then open the cleanup panel.','success');
      } catch(error) {
        spaceUpgradeReviewFailed=true;setStatus(error instanceof Error?error.message:String(error),'error');
      } finally {spaceUpgradeReviewBusy=false;renderSummary();}
    });
  }

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    saveButton.disabled = true;
    try {
      if (!form.reportValidity()) throw new Error('Correct the highlighted settings before saving.');
      const saved = await persistSettings(formValue());
      populate(saved);
      setStatus(
        saved.rememberSettings
          ? 'Settings saved in local extension storage. Declarations and confirmation text were not stored.'
          : 'Persistent settings removed. The current form remains available only until this popup closes.',
        'success'
      );
    } catch (error) {
      setStatus(error instanceof Error ? error.message : String(error), 'error');
    } finally {
      saveButton.disabled = false;
    }
  });

  resetButton.addEventListener('click', async () => {
    try {
      const defaults = settingsApi.normalizeSettings(settingsApi.DEFAULTS);
      populate(defaults);
      confirmationPhrase.value = '';
      armDestructive.checked = false;
      for (const node of Object.values(declarations)) node.checked = false;
      await persistSettings(defaults);
      setStatus('Default settings restored. One-time declarations and confirmation text were cleared.', 'success');
    } catch (error) {
      setStatus(error instanceof Error ? error.message : String(error), 'error');
    }
  });

  exportButton.addEventListener('click', () => {
    try {
      const stamp = new Date().toISOString().slice(0, 10);
      makeDownload(`local-chatgpt-library-trimmer-settings-${stamp}.json`, settingsApi.settingsDocument(formValue()));
      setStatus('Settings JSON downloaded.', 'success');
    } catch (error) {
      setStatus(error instanceof Error ? error.message : String(error), 'error');
    }
  });

  document.getElementById('export-recovery').addEventListener('click', async () => {
    try {
      const journal = await settingsApi.readRecoveryJournal();
      if (journal?.schema !== 'lclt-recovery-journal/v1') throw new Error('No saved run log is available yet.');
      makeDownload('chatgpt-library-last-run-log.json', journal);
      setStatus('Run log downloaded. It includes failed-file names and IDs and cannot resume cleanup.', 'success');
    } catch (error) { setStatus(error.message, 'error'); }
  });

  importButton.addEventListener('click', () => importFile.click());
  importFile.addEventListener('change', async () => {
    const file = importFile.files?.[0];
    importFile.value = '';
    if (!file) return;
    try {
      const parsed = JSON.parse(await file.text());
      populate(settingsApi.normalizeSettings(parsed?.settings ?? parsed));
      confirmationPhrase.value = '';
      armDestructive.checked = false;
      setStatus('Settings imported into the form. Save or launch to apply them.', 'success');
    } catch (error) {
      setStatus(`Settings import failed: ${error instanceof Error ? error.message : String(error)}`, 'error');
    }
  });

  openPanelButton.addEventListener('click', () => launch('OPEN_ONLY'));
  openAndStartButton.addEventListener('click', () => launch('START_CONFIGURED'));

  (async () => {
    try {
      activateTab('run');
      const tabs = await tabsQuery({ active: true, currentWindow: true });
      currentScope = settingsApi.libraryScopeForUrl(tabs[0]?.url);
      currentSpaceScope = settingsApi.spaceScopeForUrl(tabs[0]?.url);
      populate(await readStoredSettings());
      populateSpace(await readStoredSpaceSettings());
      await readSpaceUpgradeReview();
      setStatus(currentSpaceScope !== null
        ? 'Ready to preview files.'
        : 'Open Space or Library in the active tab to begin.');
      setRuntimeDiagnostic('Extension loaded. Tab and local storage modules are available.', 'success');
      bootApi?.ready('Space Trimmer is ready.');
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      setStatus(`The popup interface could not initialize: ${message}`, 'error');
      setRuntimeDiagnostic(`JavaScript initialization failed: ${message}`, 'error');
      bootApi?.error(error);
    }
  })();
})();
