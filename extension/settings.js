'use strict';

(() => {
  const SETTINGS_SCHEMA = 'local-chatgpt-library-trimmer-settings/v1';
  const LAUNCH_SCHEMA = 'local-chatgpt-library-trimmer-launch/v1';
  const STORAGE_KEY = 'localChatGPTLibraryTrimmer.settings.v1';
  const SPACE_SWEEP_STORAGE_KEY = 'spaceSweepSettings.v1';
  const RECOVERY_STORAGE_KEY = 'localChatGPTLibraryTrimmer.recovery.v1';
  const RECOVERY_STORAGE_KEYS = Object.freeze([RECOVERY_STORAGE_KEY, RECOVERY_STORAGE_KEY + '.a', RECOVERY_STORAGE_KEY + '.b']);
  const CONFIG_CARRIER_ID = 'local-chatgpt-library-trimmer-launch-carrier-v1';
  const LAUNCH_MAX_AGE_MS = 2 * 60 * 1000;
  const LIBRARY_DOCUMENTS_URL = 'https://chatgpt.com/library?tab=all&category=documents';
  const LIBRARY_ALL_URL = 'https://chatgpt.com/library?tab=all';
  const SPACE_DOCUMENTS_URL = 'https://chatgpt.com/space?tab=all&category=documents';
  const SPACE_ALL_URL = 'https://chatgpt.com/space?tab=all';

  function spaceScopeForUrl(rawUrl) {
    try {
      const url = new URL(rawUrl);
      const valid = url.protocol === 'https:' &&
        url.hostname === 'chatgpt.com' &&
        url.port === '' && url.username === '' && url.password === '' &&
        url.pathname === '/space' &&
        url.searchParams.getAll('tab').length === 1 &&
        url.searchParams.get('tab') === 'all' &&
        url.searchParams.getAll('category').length <= 1 &&
        (!url.searchParams.has('category') || url.searchParams.get('category') === 'documents') &&
        url.searchParams.getAll('entry_point').length <= 1 &&
        (!url.searchParams.has('entry_point') || url.searchParams.get('entry_point') === 'settings') &&
        [...url.searchParams.keys()].every((key) => key === 'tab' || key === 'category' || key === 'entry_point') &&
        (url.hash === '' || url.hash === '#main');
      return valid ? (url.searchParams.has('category') ? 'documents' : 'all') : null;
    } catch (_) {
      return null;
    }
  }

  function libraryScopeForUrl(rawUrl) {
    try {
      const url = new URL(rawUrl);
      const valid = url.protocol === 'https:' &&
        url.hostname === 'chatgpt.com' &&
        url.port === '' && url.username === '' && url.password === '' &&
        url.pathname === '/library' &&
        url.searchParams.getAll('tab').length === 1 &&
        url.searchParams.get('tab') === 'all' &&
        url.searchParams.getAll('category').length <= 1 &&
        (!url.searchParams.has('category') || url.searchParams.get('category') === 'documents') &&
        [...url.searchParams.keys()].every((key) => key === 'tab' || key === 'category') &&
        (url.hash === '' || url.hash === '#main');
      return valid ? (url.searchParams.has('category') ? 'documents' : 'all') : null;
    } catch (_) {
      return null;
    }
  }

  function isLibraryDocumentsUrl(rawUrl) {
    return libraryScopeForUrl(rawUrl) === 'documents';
  }

  function scopeLabel(scope) {
    return scope === 'all' ? 'All files (folders excluded)' : 'Documents';
  }

  const LIMITS = Object.freeze({
    keepCount: Object.freeze({ min: 1, max: 1000 }),
    batchSize: Object.freeze({ min: 1, max: 100 }),
    deleteMaxAttempts: Object.freeze({ min: 1, max: 10 }),
    nativeErrorRetryMaxAttempts: Object.freeze({ min: 0, max: 10 }),
    nativeErrorRetryPauseMs: Object.freeze({ min: 500, max: 30000 }),
    clearMaxPasses: Object.freeze({ min: 1, max: 10 }),
    maxBatchesPerRun: Object.freeze({ min: 0, max: 10000 }),
    repeatBatchPauseMs: Object.freeze({ min: 0, max: 10000 }),
    autoStartDelayMs: Object.freeze({ min: 0, max: 30000 }),
    selectionActionDelayMs: Object.freeze({ min: 0, max: 1000 }),
    firstNTimeoutMs: Object.freeze({ min: 30000, max: 15 * 60 * 1000 }),
    deleteNoProgressMs: Object.freeze({ min: 10000, max: 5 * 60 * 1000 }),
    deleteAttemptTimeoutMs: Object.freeze({ min: 30000, max: 15 * 60 * 1000 }),
    freezeStabilityRounds: Object.freeze({ min: 1, max: 10 }),
    freezeStabilityPauseMs: Object.freeze({ min: 250, max: 10000 })
  });

  const DEFAULTS = Object.freeze({
    schema: SETTINGS_SCHEMA,
    keepCount: 50,
    batchSize: 100,
    deleteMaxAttempts: 3,
    nativeErrorRetryMaxAttempts: 3,
    nativeErrorRetryPauseMs: 2000,
    clearMaxPasses: 3,
    maxBatchesPerRun: 0,
    repeatBatchPauseMs: 1200,
    autoStartMode: 'MANUAL',
    autoStartDelayMs: 2000,
    reportDetail: 'REDACTED',
    autoDownloadFinalReport: false,
    showProtectedList: true,
    rememberSettings: true,
    selectionActionDelayMs: 0,
    firstNTimeoutMs: 90000,
    deleteNoProgressMs: 45000,
    deleteAttemptTimeoutMs: 180000,
    freezeStabilityRounds: 3,
    freezeStabilityPauseMs: 1000,
    arrivalPolicy: 'PROTECT_AND_CONTINUE'
  });

  const AUTO_START_MODES = Object.freeze(['MANUAL', 'FREEZE', 'ONE', 'REPEAT']);
  const REPORT_DETAILS = Object.freeze(['REDACTED', 'FULL']);
  const ARRIVAL_POLICIES = Object.freeze(['PROTECT_AND_CONTINUE', 'STOP']);

  function finiteNumber(value, fallback) {
    const number = Number(value);
    return Number.isFinite(number) ? number : fallback;
  }

  function clampInteger(value, limits, fallback) {
    const rounded = Math.round(finiteNumber(value, fallback));
    return Math.min(limits.max, Math.max(limits.min, rounded));
  }

  function clampNumber(value, limits, fallback) {
    const number = finiteNumber(value, fallback);
    return Math.min(limits.max, Math.max(limits.min, number));
  }

  function enumValue(value, allowed, fallback) {
    const normalized = String(value ?? '').trim().toUpperCase();
    return allowed.includes(normalized) ? normalized : fallback;
  }

  function normalizeSettings(value) {
    const source = value && typeof value === 'object' ? value : {};
    const normalized = {
      schema: SETTINGS_SCHEMA,
      keepCount: clampInteger(source.keepCount, LIMITS.keepCount, DEFAULTS.keepCount),
      batchSize: clampInteger(source.batchSize, LIMITS.batchSize, DEFAULTS.batchSize),
      deleteMaxAttempts: clampInteger(source.deleteMaxAttempts, LIMITS.deleteMaxAttempts, DEFAULTS.deleteMaxAttempts),
      nativeErrorRetryMaxAttempts: clampInteger(source.nativeErrorRetryMaxAttempts, LIMITS.nativeErrorRetryMaxAttempts, DEFAULTS.nativeErrorRetryMaxAttempts),
      nativeErrorRetryPauseMs: Math.round(clampNumber(source.nativeErrorRetryPauseMs, LIMITS.nativeErrorRetryPauseMs, DEFAULTS.nativeErrorRetryPauseMs)),
      clearMaxPasses: clampInteger(source.clearMaxPasses, LIMITS.clearMaxPasses, DEFAULTS.clearMaxPasses),
      maxBatchesPerRun: clampInteger(source.maxBatchesPerRun, LIMITS.maxBatchesPerRun, DEFAULTS.maxBatchesPerRun),
      repeatBatchPauseMs: Math.round(clampNumber(source.repeatBatchPauseMs, LIMITS.repeatBatchPauseMs, DEFAULTS.repeatBatchPauseMs)),
      autoStartMode: enumValue(source.autoStartMode, AUTO_START_MODES, DEFAULTS.autoStartMode),
      autoStartDelayMs: Math.round(clampNumber(source.autoStartDelayMs, LIMITS.autoStartDelayMs, DEFAULTS.autoStartDelayMs)),
      reportDetail: enumValue(source.reportDetail, REPORT_DETAILS, DEFAULTS.reportDetail),
      autoDownloadFinalReport: Boolean(source.autoDownloadFinalReport),
      showProtectedList: source.showProtectedList === undefined ? DEFAULTS.showProtectedList : Boolean(source.showProtectedList),
      rememberSettings: source.rememberSettings === undefined ? DEFAULTS.rememberSettings : Boolean(source.rememberSettings),
      selectionActionDelayMs: Math.round(clampNumber(source.selectionActionDelayMs, LIMITS.selectionActionDelayMs, DEFAULTS.selectionActionDelayMs)),
      firstNTimeoutMs: Math.round(clampNumber(source.firstNTimeoutMs, LIMITS.firstNTimeoutMs, DEFAULTS.firstNTimeoutMs)),
      deleteNoProgressMs: Math.round(clampNumber(source.deleteNoProgressMs, LIMITS.deleteNoProgressMs, DEFAULTS.deleteNoProgressMs)),
      deleteAttemptTimeoutMs: Math.round(clampNumber(source.deleteAttemptTimeoutMs, LIMITS.deleteAttemptTimeoutMs, DEFAULTS.deleteAttemptTimeoutMs)),
      freezeStabilityRounds: clampInteger(source.freezeStabilityRounds, LIMITS.freezeStabilityRounds, DEFAULTS.freezeStabilityRounds),
      freezeStabilityPauseMs: Math.round(clampNumber(source.freezeStabilityPauseMs, LIMITS.freezeStabilityPauseMs, DEFAULTS.freezeStabilityPauseMs)),
      arrivalPolicy: enumValue(source.arrivalPolicy, ARRIVAL_POLICIES, DEFAULTS.arrivalPolicy)
    };

    // The total attempt window must never be shorter than the no-progress window.
    normalized.deleteAttemptTimeoutMs = Math.max(
      normalized.deleteAttemptTimeoutMs,
      normalized.deleteNoProgressMs + 5000
    );
    return Object.freeze(normalized);
  }

  function confirmationPhrase(settings, scope = 'documents') {
    const normalized = normalizeSettings(settings);
    if (scope === 'all') return `DELETE OLDER FILES KEEP ${normalized.keepCount}`;
    return `DELETE OLDER DOCUMENTS KEEP ${normalized.keepCount}`;
  }

  function destructiveAutoStart(mode) {
    return mode === 'ONE' || mode === 'REPEAT';
  }

  function autoStartLabel(mode) {
    switch (String(mode ?? '').toUpperCase()) {
      case 'FREEZE': return 'Auto-freeze only';
      case 'ONE': return 'Auto-delete one batch';
      case 'REPEAT': return 'Auto-delete all older files in this scope';
      default: return 'Manual';
    }
  }

  function arrivalPolicyLabel(policy) {
    return policy === 'STOP'
      ? 'Stop when rows appear above the frozen boundary'
      : 'Protect new or late rows and continue';
  }

  function normalizeDeclarations(value) {
    const source = value && typeof value === 'object' ? value : {};
    return Object.freeze({
      scopeConfirmed: source.scopeConfirmed === true,
      newestFirstConfirmed: source.newestFirstConfirmed === true,
      stableTableAndNoSelectionConfirmed: source.stableTableAndNoSelectionConfirmed === true
    });
  }

  function declarationsComplete(value) {
    return Object.values(normalizeDeclarations(value)).every(Boolean);
  }

  function normalizeLaunchPayload(value) {
    if (!value || typeof value !== 'object' || value.schema !== LAUNCH_SCHEMA) return null;
    const launchedAtMs = Date.parse(value.launchedAt);
    if (!Number.isFinite(launchedAtMs)) return null;
    const age = Date.now() - launchedAtMs;
    if (age < -5000 || age > LAUNCH_MAX_AGE_MS) return null;

    const settings = normalizeSettings(value.settings);
    if (!['all', 'documents'].includes(value.libraryScope)) return null;
    const libraryScope = value.libraryScope;
    const launchAction = value.launchAction === 'START_CONFIGURED' ? 'START_CONFIGURED' : 'OPEN_ONLY';
    const declarations = normalizeDeclarations(value.declarations);
    const phraseMatches = value.confirmationPhrase === confirmationPhrase(settings, libraryScope);
    const destructiveArmed = value.destructiveArmed === true;
    const nonce = String(value.nonce ?? '');
    if (!/^[a-f0-9-]{16,}$/i.test(nonce)) return null;

    let autoStartAuthorized = false;
    if (launchAction === 'START_CONFIGURED' && settings.autoStartMode !== 'MANUAL') {
      autoStartAuthorized = declarationsComplete(declarations);
      if (destructiveAutoStart(settings.autoStartMode)) {
        autoStartAuthorized = autoStartAuthorized && destructiveArmed && phraseMatches;
      }
    }

    return Object.freeze({
      schema: LAUNCH_SCHEMA,
      launchedAt: new Date(launchedAtMs).toISOString(),
      launchAction,
      settings,
      libraryScope,
      declarations,
      autoStartAuthorized,
      destructiveArmed: destructiveArmed && phraseMatches,
      nonce
    });
  }

  function settingsDocument(settings) {
    return {
      schema: SETTINGS_SCHEMA,
      exportedAt: new Date().toISOString(),
      settings: normalizeSettings(settings)
    };
  }

  async function recoveryStorageCall(method, argument) {
    const api = globalThis.browser ?? globalThis.chrome;
    if (!api?.storage?.local) throw new Error('Local recovery-log storage is unavailable.');
    if (globalThis.browser?.storage?.local) return api.storage.local[method](argument);
    return new Promise((resolve, reject) => api.storage.local[method](argument, result => {
      const error = api.runtime?.lastError;
      if (error) reject(new Error(error.message)); else resolve(result);
    }));
  }

  function recoverySlots(stored) {
    const slots = [];
    for (const key of RECOVERY_STORAGE_KEYS) {
      const value = stored?.[key];
      if (value === undefined) continue;
      if (key === RECOVERY_STORAGE_KEY && value?.schema === 'lclt-recovery-journal/v1') {
        slots.push({key, revision: 0, journal: value});
        continue;
      }
      if (value?.schema !== 'lclt-recovery-slot/v1' || !Number.isSafeInteger(value.revision) || value.revision < 1 ||
          typeof value.payload !== 'string') throw new Error('A recovery-log slot is invalid; preserve it before continuing.');
      const journal = JSON.parse(value.payload);
      if (journal?.schema !== 'lclt-recovery-journal/v1' || journal.resumeAuthority !== false) throw new Error('Recovery-log payload is invalid.');
      slots.push({key, revision: value.revision, journal});
    }
    return slots.sort((left, right) => right.revision - left.revision);
  }

  async function readRecoveryJournal() {
    const slots = recoverySlots(await recoveryStorageCall('get', RECOVERY_STORAGE_KEYS));
    return slots[0]?.journal ?? null;
  }

  async function saveRecoveryJournal(journal) {
    const slots = recoverySlots(await recoveryStorageCall('get', RECOVERY_STORAGE_KEYS));
    const current = slots[0];
    const target = current?.key === RECOVERY_STORAGE_KEYS[1] ? RECOVERY_STORAGE_KEYS[2] : RECOVERY_STORAGE_KEYS[1];
    const revision = (current?.revision ?? 0) + 1;
    if (!Number.isSafeInteger(revision)) throw new Error('Recovery-log revision limit reached.');
    const value = {schema: 'lclt-recovery-slot/v1', revision, payload: JSON.stringify(journal)};
    // Never replace an existing slot in place. Preserve the newest verified
    // record while removing/replacing only the inactive slot. No settings or
    // unrelated storage keys are cleared, and permissions are not expanded.
    if (slots.some(slot => slot.key === target)) await recoveryStorageCall('remove', target);
    await recoveryStorageCall('set', {[target]: value});
    const readback = (await recoveryStorageCall('get', target))?.[target];
    if (readback?.schema !== value.schema || readback.revision !== revision || readback.payload !== value.payload) {
      throw new Error('Recovery-log readback did not match the intended record.');
    }
  }

  globalThis.LCLTSettings = Object.freeze({
    SETTINGS_SCHEMA,
    LAUNCH_SCHEMA,
    STORAGE_KEY,
    SPACE_SWEEP_STORAGE_KEY,
    RECOVERY_STORAGE_KEY,
    RECOVERY_STORAGE_KEYS,
    saveRecoveryJournal,
    readRecoveryJournal,
    CONFIG_CARRIER_ID,
    LAUNCH_MAX_AGE_MS,
    LIBRARY_DOCUMENTS_URL,
    LIBRARY_ALL_URL,
    SPACE_DOCUMENTS_URL,
    SPACE_ALL_URL,
    spaceScopeForUrl,
    libraryScopeForUrl,
    scopeLabel,
    isLibraryDocumentsUrl,
    LIMITS,
    DEFAULTS,
    AUTO_START_MODES,
    REPORT_DETAILS,
    ARRIVAL_POLICIES,
    normalizeSettings,
    confirmationPhrase,
    destructiveAutoStart,
    autoStartLabel,
    arrivalPolicyLabel,
    normalizeDeclarations,
    declarationsComplete,
    normalizeLaunchPayload,
    settingsDocument
  });
})();
