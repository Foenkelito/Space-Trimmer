'use strict';

(() => {
  const DAY_MS = 24 * 60 * 60 * 1000;
  const PANEL_ID = 'local-chatgpt-space-age-trimmer';
  const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
  const NATIVE_TRASH_ENABLED = true;
  let activeController = null;
  let nativeAdapter = null;

  function normalizeSpace(value) {
    return String(value ?? '').replace(/\s+/g, ' ').trim();
  }

  function scopeForUrl(rawUrl) {
    try {
      const url = new URL(rawUrl);
      if (url.protocol !== 'https:' || url.hostname !== 'chatgpt.com' || url.port || url.username || url.password ||
          url.pathname !== '/space' || url.searchParams.getAll('tab').length !== 1 || url.searchParams.get('tab') !== 'all' ||
          url.searchParams.getAll('category').length > 1 ||
          (url.searchParams.has('category') && url.searchParams.get('category') !== 'documents') ||
          [...url.searchParams.keys()].some(key => !['tab', 'category'].includes(key)) ||
          !['', '#main'].includes(url.hash)) return null;
      return url.searchParams.has('category') ? 'documents' : 'all';
    } catch (_) { return null; }
  }

  function isTrashUrl(rawUrl) {
    try {
      const url = new URL(rawUrl);
      return url.protocol === 'https:' && url.hostname === 'chatgpt.com' && !url.port && !url.username && !url.password &&
        url.pathname === '/space' && url.searchParams.getAll('tab').length === 1 && url.searchParams.get('tab') === 'all' &&
        url.searchParams.getAll('deleted').length === 1 && url.searchParams.get('deleted') === 'true' &&
        [...url.searchParams.keys()].every(key => ['tab','deleted'].includes(key)) && ['', '#main'].includes(url.hash);
    } catch (_) { return false; }
  }

  function localDayEvidence(year, month, day, source) {
    const start = new Date(year, month, day);
    if (start.getFullYear() !== year || start.getMonth() !== month || start.getDate() !== day) return null;
    const next = new Date(year, month, day + 1);
    return { earliestMs: start.getTime(), latestMs: next.getTime() - 1, precision: 'local-calendar-day', source };
  }

  function parseDateEvidence(displayed, nowMs, exactHints = []) {
    if (!Number.isFinite(nowMs)) return null;
    const exact = [];
    for (const raw of exactHints) {
      const value = normalizeSpace(raw);
      // Date.parse alone accepts guessed formats and silently normalizes invalid dates.
      const match = value.match(/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{1,3}))?)?(Z|[+-]\d{2}:\d{2})$/);
      if (!match) return null;
      const calendar = localDayEvidence(Number(match[1]), Number(match[2]) - 1, Number(match[3]), value);
      const ms = Date.parse(value);
      if (!calendar || Number(match[4]) > 23 || Number(match[5]) > 59 || Number(match[6] || 0) > 59 ||
          !Number.isFinite(ms) || ms > nowMs) return null;
      exact.push(ms);
    }
    if (exact.some(ms => ms !== exact[0])) return null;
    const text = normalizeSpace(displayed);
    const now = new Date(nowMs);
    let evidence = null;
    let match = text.match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (match) evidence = localDayEvidence(Number(match[1]), Number(match[2]) - 1, Number(match[3]), text);
    if (!evidence) {
      match = text.match(/^([A-Za-z]+)\s+(\d{1,2})(?:,?\s+(\d{4}))?$/);
      if (match) {
        const month = MONTHS.indexOf(match[1].slice(0, 3).toLowerCase());
        const knownMonth = /^(Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:tember)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)$/i.test(match[1]);
        if (month >= 0 && knownMonth) evidence = localDayEvidence(Number(match[3] || now.getFullYear()), month, Number(match[2]), text);
      }
    }
    if (!evidence && /^(today|yesterday)$/i.test(text)) {
      const day = new Date(now.getFullYear(), now.getMonth(), now.getDate() - (/^yesterday$/i.test(text) ? 1 : 0));
      evidence = localDayEvidence(day.getFullYear(), day.getMonth(), day.getDate(), text);
    }
    if (!evidence && /^(?:0?[1-9]|1[0-2]):[0-5]\d\s*[AP]M$/i.test(text)) {
      evidence = localDayEvidence(now.getFullYear(), now.getMonth(), now.getDate(), text);
    }
    if (exact.length) {
      // A stale tooltip/attribute must never override a newer displayed Modified day.
      if (text && (!evidence || exact[0] < evidence.earliestMs || exact[0] > evidence.latestMs)) return null;
      return { earliestMs: exact[0], latestMs: exact[0], precision: 'exact-timestamp', source: 'date-cell-exact-attribute' };
    }
    // Rounded relative labels cannot authorize deletion.
    if (!evidence || evidence.earliestMs > nowMs) return null;
    return evidence;
  }

  function ageEligibility(evidence, cutoffAtMs) {
    if (!evidence || !Number.isFinite(evidence.latestMs) || !Number.isFinite(cutoffAtMs)) {
      return { eligible: false, reason: 'unknown-or-ambiguous-modified-date' };
    }
    return evidence.latestMs < cutoffAtMs
      ? { eligible: true, reason: 'entire-modified-date-range-is-older-than-cutoff' }
      : { eligible: false, reason: 'recent-or-boundary-date-protected' };
  }

  function isNumericFileSize(text) {
    return /^\d+(?:[.,]\d+)?\s*(?:bytes?|[KMGT]?B|[KMGT]iB)$/i.test(normalizeSpace(text));
  }

  function deletedMinuteEvidence(text, submittedAtMs, nowMs) {
    if (!Number.isFinite(submittedAtMs) || !Number.isFinite(nowMs) || nowMs < submittedAtMs || nowMs - submittedAtMs > 10 * 60 * 1000) return null;
    const submitted = new Date(submittedAtMs), now = new Date(nowMs);
    if (submitted.getTimezoneOffset() !== now.getTimezoneOffset()) return null;
    const match = normalizeSpace(text).match(/^(0?[1-9]|1[0-2]):([0-5]\d)\s*([AP]M)$/i);
    if (!match) return null;
    const hour = Number(match[1]) % 12 + (/^pm$/i.test(match[3]) ? 12 : 0), minute = Number(match[2]);
    const candidates = new Map();
    for (const day of [submitted, now]) {
      const start = new Date(day.getFullYear(), day.getMonth(), day.getDate(), hour, minute).getTime();
      const end = start + 60000 - 1;
      if (end >= submittedAtMs && start <= nowMs) candidates.set(start, {earliestMs:start,latestMs:end});
    }
    return candidates.size === 1 ? [...candidates.values()][0] : null;
  }

  function matchFreshTrashEntries(expectedRecords, trashRecords, submittedAtMs, nowMs) {
    const key = record => JSON.stringify([normalizeSpace(record.name), normalizeSpace(record.sizeText).replace(/\s+/g,'').toLowerCase()]);
    const expected = new Map(), observed = new Map();
    for (const record of expectedRecords) expected.set(key(record), (expected.get(key(record)) || 0) + 1);
    for (const record of trashRecords) {
      if (!expected.has(key(record)) || !deletedMinuteEvidence(record.deletedText, submittedAtMs, nowMs)) continue;
      observed.set(key(record), (observed.get(key(record)) || 0) + 1);
    }
    let matchedCount = 0, ambiguousGroups = 0;
    for (const [identity, count] of expected) {
      const found = observed.get(identity) || 0;
      if (found > count) ambiguousGroups++;
      else matchedCount += found;
    }
    return {matchedCount, expectedCount:expectedRecords.length, allMatched:matchedCount === expectedRecords.length && ambiguousGroups === 0,
      ambiguousGroups, evidence:'NATIVE_TRASH_FILENAME_SIZE_AND_FRESH_DELETED_MINUTE'};
  }

  function isVisible(element) {
    if (!element?.isConnected || !element.getClientRects().length) return false;
    const style = getComputedStyle(element);
    return style.display !== 'none' && style.visibility !== 'hidden' && style.opacity !== '0';
  }

  function validateSurface(expectedScope) {
    const scope = scopeForUrl(location.href);
    if (!scope || scope !== expectedScope) throw new Error('The Space route or file scope changed. Preview again on Your items.');
    const tabs = [...document.querySelectorAll('[role="tab"][aria-selected="true"]')]
      .filter(tab => normalizeSpace(tab.textContent) === 'Your items' && isVisible(tab));
    if (tabs.length !== 1) throw new Error('Use Your items. Suggested and shared views are unsupported.');
    if (!document.querySelector('button[aria-label="List view"][aria-pressed="true"]')) throw new Error('Switch Your items to List view.');
    const grids = [...document.querySelectorAll('[role="grid"][aria-label="Your items"]')].filter(isVisible);
    if (grids.length !== 1) throw new Error('One visible Your items list is required.');
    const grid = grids[0];
    const dates = [...grid.querySelectorAll('[role="columnheader"][data-library-column="date"]')];
    if (dates.length !== 1 || normalizeSpace(dates[0].textContent) !== 'Modified') throw new Error('The file date column must be Modified.');
    const filters = [...document.querySelectorAll('button[aria-label]')]
      .filter(button => /^Clear .+ filter$/i.test(button.getAttribute('aria-label') || '') && isVisible(button));
    if (filters.length !== (scope === 'documents' ? 1 : 0) ||
        (scope === 'documents' && filters[0].getAttribute('aria-label') !== 'Clear Documents filter')) {
      throw new Error('Clear other filters before previewing this file scope.');
    }
    const queries = [...document.querySelectorAll('input[type="search"], input[placeholder*="search" i], input[aria-label*="search" i]')]
      .filter(input => ['search', 'text'].includes(input.type) && normalizeSpace(input.value));
    if (queries.length) throw new Error('Clear search before continuing.');
    return grid;
  }

  function readRow(row, nowMs) {
    const name = normalizeSpace(row.getAttribute('aria-label'));
    const cells = key => [...row.querySelectorAll(`[data-library-column="${key}"]`)];
    const names = cells('name'), dates = cells('date'), sizes = cells('size'), selections = cells('selection');
    if (!name || names.length !== 1 || dates.length !== 1 || sizes.length !== 1 || selections.length !== 1) return null;
    const dateText = normalizeSpace(dates[0].textContent);
    const sizeText = normalizeSpace(sizes[0].textContent);
    const namesBound = [...names[0].querySelectorAll('button[aria-label]')]
      .filter(button => normalizeSpace(button.getAttribute('aria-label')) === name);
    const checkboxes = [...selections[0].querySelectorAll('button[role="checkbox"][aria-label]')]
      .filter(button => normalizeSpace(button.getAttribute('aria-label')) === `Select ${name}`);
    if (namesBound.length !== 1 || checkboxes.length !== 1) return null;
    const exactHints = [dates[0], ...dates[0].querySelectorAll('[datetime], [title], [data-timestamp]')]
      .flatMap(element => ['datetime', 'title', 'data-timestamp'].map(attribute => element.getAttribute(attribute)).filter(Boolean));
    const evidence = parseDateEvidence(dateText, nowMs, exactHints);
    const selected = row.getAttribute('aria-selected');
    const checked = checkboxes[0].getAttribute('aria-checked');
    if (!['true', 'false'].includes(selected) || !['true', 'false'].includes(checked) || selected !== checked) return null;
    return Object.freeze({ row, checkbox: checkboxes[0], name, dateText, sizeText, evidence,
      isFile: isNumericFileSize(sizeText), selected: selected === 'true',
      enabled: row.getAttribute('aria-disabled') !== 'true' && !checkboxes[0].disabled,
      fingerprint: JSON.stringify([name, dateText, sizeText, exactHints]) });
  }

  function verifyRecord(record, grid, nowMs, cutoffAtMs) {
    if (!record.row.isConnected || !grid.contains(record.row)) throw new Error('A previewed row was remounted. Preview again.');
    if (!isVisible(record.row) || !isVisible(record.checkbox)) throw new Error('A previewed row or checkbox is not visible.');
    const fresh = readRow(record.row, nowMs);
    if (!fresh || fresh.fingerprint !== record.fingerprint || fresh.checkbox !== record.checkbox) throw new Error('A previewed row changed. Preview again.');
    if (!fresh.enabled || !fresh.isFile || !ageEligibility(fresh.evidence, cutoffAtMs).eligible) throw new Error('A selected file is no longer verified older than the cutoff.');
    return fresh;
  }

  function selectedRows(grid) {
    return [...grid.querySelectorAll('[role="row"][aria-selected="true"]')];
  }

  function nativeDialogSurfaces() {
    return [...document.querySelectorAll('dialog, [role="dialog"], [role="alertdialog"], [aria-modal="true"]')].filter(isVisible);
  }

  function nativeToolbarInspection(options = {}) {
    const toolbars = [...document.querySelectorAll('[role="toolbar"][aria-label="Selected item actions"]')].filter(isVisible);
    if (!toolbars.length) return { count: 0, toolbar: null, deleteButton: null, downloadButton: null };
    if (toolbars.length !== 1) throw new Error('More than one selected-item toolbar is visible.');
    const toolbar = toolbars[0];
    const counts = [...String(toolbar.innerText || toolbar.textContent || '').matchAll(/\b(\d+)\s+selected\b/g)];
    if (counts.length !== 1 || !Number.isSafeInteger(Number(counts[0][1])) || Number(counts[0][1]) < 1) {
      throw new Error('The native selected-file count could not be verified.');
    }
    const buttons = [...toolbar.querySelectorAll('button, [role="button"]')].filter(isVisible)
      .filter(button => options.allowDisabled || (!button.disabled && button.getAttribute('aria-disabled') !== 'true'));
    const named = label => buttons.filter(button => normalizeSpace(button.getAttribute('aria-label') || button.textContent) === label);
    const deletes = named('Delete'), downloads = named('Download');
    if (deletes.length !== 1 || downloads.length !== 1) throw new Error('The native file toolbar requires exactly one Download and Delete action.');
    if (buttons.some(button => /delete permanently|permanently delete|delete forever|empty trash/i.test(normalizeSpace(button.getAttribute('aria-label') || button.textContent)))) {
      throw new Error('Permanent deletion controls are unsupported.');
    }
    return { count: Number(counts[0][1]), toolbar, deleteButton: deletes[0], downloadButton: downloads[0] };
  }

  function assertBatchSelection(preview, expectedRecords, options = {}) {
    if (!options.allowOwnedDialog && nativeDialogSurfaces().length) throw new Error('Close the existing native dialog before preparing a batch.');
    const grid = validateSurface(preview.scope);
    if (grid !== preview.grid) throw new Error('The previewed list was replaced. Preview again.');
    for (const record of preview.batch) verifyRecord(record, grid, preview.nowMs, preview.cutoffAtMs);
    const actual = selectedRows(grid), expected = new Set(expectedRecords.map(record => record.row));
    if (actual.length !== expected.size || actual.some(row => !expected.has(row))) throw new Error('The exact native row selection changed.');
    const toolbar = nativeToolbarInspection({allowDisabled: Boolean(options.allowOwnedDialog)});
    if (toolbar.count !== expected.size) throw new Error('The native selection count includes an unverified or offscreen selection.');
    return toolbar;
  }

  async function prepareBatchSelection(preview, options = {}) {
    if (preview.scope !== 'documents' || preview.batch.length < 1 || preview.batch.length > 5) throw new Error('Only one bounded Documents batch is supported.');
    const pause = options.pause || (milliseconds => new Promise(resolve => setTimeout(resolve, milliseconds)));
    const completed = [];
    assertBatchSelection(preview, completed);
    for (const record of preview.batch) {
      assertBatchSelection(preview, completed);
      record.checkbox.click();
      const expectedRecords = [...completed, record], allowedRows = new Set(expectedRecords.map(item => item.row));
      let settled = false;
      for (let poll = 0; poll < 80; poll++) {
        if (nativeDialogSurfaces().length) throw new Error('A native dialog appeared during selection.');
        const grid = validateSurface(preview.scope);
        if (grid !== preview.grid) throw new Error('The previewed list was replaced during selection.');
        for (const item of preview.batch) verifyRecord(item, grid, preview.nowMs, preview.cutoffAtMs);
        const actual = selectedRows(grid);
        if (actual.some(row => !allowedRows.has(row))) throw new Error('An unexpected native row became selected.');
        const toolbar = nativeToolbarInspection();
        if (toolbar.count < completed.length || toolbar.count > expectedRecords.length) throw new Error('The native selection count includes an unverified or offscreen selection.');
        if (actual.length === expectedRecords.length && toolbar.count === expectedRecords.length) { settled = true; break; }
        await pause(50);
      }
      if (!settled) throw new Error('A file selection did not settle within four seconds.');
      completed.push(record);
      assertBatchSelection(preview, completed);
    }
    return assertBatchSelection(preview, preview.batch);
  }

  function inspectTrashConfirmation(expectedCount, priorDialogs = new Set()) {
    const dialogs = nativeDialogSurfaces();
    if (!dialogs.length) return null;
    if (dialogs.length !== 1 || priorDialogs.has(dialogs[0])) throw new Error('The native confirmation cannot be bound to this batch.');
    const dialog = dialogs[0];
    if (dialog.getAttribute('role') !== 'dialog' || dialog.getAttribute('aria-modal') !== 'true' || dialog.getAttribute('data-state') !== 'open') {
      throw new Error('The native Trash confirmation structure changed.');
    }
    const headings = [...dialog.querySelectorAll('h1, h2, h3, [role="heading"]')];
    if (headings.length !== 1 || normalizeSpace(headings[0].textContent) !== `Delete ${expectedCount} ${expectedCount === 1 ? 'file' : 'files'}?`) {
      throw new Error('The native confirmation file count does not match the exact selected batch.');
    }
    const text = normalizeSpace(dialog.innerText || dialog.textContent);
    const recoveryPhrase = expectedCount === 1
      ? 'This file will be moved to Trash and permanently deleted after 30 days'
      : 'These files will be moved to Trash and permanently deleted after 30 days';
    const headingText = normalizeSpace(headings[0].textContent);
    if (![`${headingText} ${recoveryPhrase} Cancel Delete`, `${headingText} ${recoveryPhrase}. Cancel Delete`].includes(text)) {
      throw new Error('The native confirmation does not establish the exact recoverable 30-day Trash semantics.');
    }
    const buttons = [...dialog.querySelectorAll('button, [role="button"], input[type="submit"]')].filter(isVisible)
      .filter(button => !button.disabled && button.getAttribute('aria-disabled') !== 'true');
    const name = button => normalizeSpace(button.getAttribute('aria-label') || button.textContent || button.value);
    if (buttons.some(button => /delete permanently|permanently delete|delete forever|empty trash/i.test(name(button)))) throw new Error('Permanent deletion is unsupported.');
    const deletes = buttons.filter(button => name(button) === 'Delete' && button.getAttribute('type') === 'submit');
    const cancels = buttons.filter(button => name(button) === 'Cancel' && button.getAttribute('type') === 'button');
    if (deletes.length !== 1 || cancels.length !== 1) throw new Error('The native confirmation controls are ambiguous or unavailable.');
    return {dialog, deleteButton:deletes[0], cancelButton:cancels[0], count:expectedCount};
  }

  function inspectTrashSurface() {
    if (!isTrashUrl(location.href)) throw new Error('The route is not the exact native Trash Files view.');
    if (nativeDialogSurfaces().length) throw new Error('A native dialog is open in Trash.');
    const notReady = message => { const error = new Error(message); error.code='SPACE_TRASH_NOT_READY'; return error; };
    const headings = [...document.querySelectorAll('h1, h2, [role="heading"]')].filter(element => isVisible(element) && normalizeSpace(element.textContent) === 'Trash');
    if (headings.length !== 1) throw notReady('Waiting for the native Trash heading.');
    const tabs = [...document.querySelectorAll('[role="tab"][aria-selected="true"]')].filter(element => isVisible(element) && ['Files','Pages'].includes(normalizeSpace(element.textContent)));
    if (tabs.length !== 1 || normalizeSpace(tabs[0].textContent) !== 'Files') throw notReady('Waiting for the native Trash Files tab.');
    if (!normalizeSpace(document.body.innerText).includes("Restore files you've recently deleted. Files are deleted forever after 30 days.")) throw notReady('Waiting for the native recoverable Trash notice.');
    const grids = [...document.querySelectorAll('[role="grid"][aria-label="Library files"]')].filter(isVisible);
    if (grids.length !== 1) throw notReady('Waiting for the native Trash file list.');
    const grid = grids[0];
    const headers = [...grid.querySelectorAll('[role="columnheader"]')];
    if (!['Name','Size','Deleted'].every(label => headers.some(header => normalizeSpace(header.textContent) === label)) ||
        headers.filter(header => header.getAttribute('data-library-column') === 'date' && normalizeSpace(header.textContent) === 'Deleted').length !== 1) {
      throw notReady('Waiting for verified Name, Size and Deleted columns.');
    }
    if (selectedRows(grid).length || nativeToolbarInspection().count) throw new Error('Unexpected native selection in Trash.');
    const records = [];
    for (const row of grid.querySelectorAll('[role="row"][aria-label]')) {
      if (!isVisible(row)) continue;
      const name = normalizeSpace(row.getAttribute('aria-label'));
      const sizes = [...row.querySelectorAll('[data-library-column="size"]')], dates = [...row.querySelectorAll('[data-library-column="date"]')];
      const names = [...row.querySelectorAll('[data-library-column="name"]')];
      if (!name || names.length !== 1 || sizes.length !== 1 || dates.length !== 1 || !isNumericFileSize(sizes[0].textContent)) continue;
      if ([...names[0].querySelectorAll('button[aria-label]')].filter(button => normalizeSpace(button.getAttribute('aria-label')) === name).length !== 1) continue;
      records.push({name,sizeText:normalizeSpace(sizes[0].textContent),deletedText:normalizeSpace(dates[0].textContent)});
    }
    return {grid,records};
  }

  async function verifyBatchInTrash(preview, submittedAtMs, options = {}) {
    const pause = options.pause || (milliseconds => new Promise(resolve => setTimeout(resolve, milliseconds)));
    const now = options.now || (() => Date.now());
    const grid = validateSurface(preview.scope);
    if (grid !== preview.grid || nativeDialogSurfaces().length || selectedRows(grid).length || nativeToolbarInspection().count) throw new Error('The submitted batch has not settled before Trash verification.');
    const navs = [...document.querySelectorAll('nav[aria-label="Space navigation"]')].filter(isVisible);
    if (navs.length !== 1) throw new Error('The Space navigation could not be uniquely identified.');
    const buttons = [...navs[0].querySelectorAll('button')].filter(button => isVisible(button) && normalizeSpace(button.textContent) === 'Trash' && !button.disabled);
    if (buttons.length !== 1) throw new Error('The native Trash navigation button is ambiguous or unavailable.');
    buttons[0].click();
    const emptyResult = () => ({matchedCount:0,expectedCount:preview.batch.length,allMatched:false,ambiguousGroups:0});
    let result = emptyResult(), stable = 0, enteredTrash = false;
    for (let poll = 0; poll < 100; poll++) {
      if (isTrashUrl(location.href)) {
        enteredTrash = true;
        try {
          const surface = inspectTrashSurface();
          result = matchFreshTrashEntries(preview.batch,surface.records,submittedAtMs,now());
          stable = result.allMatched ? stable + 1 : 0;
          if (stable >= 2) return {...result,inTrash:true};
        } catch (error) { if (error.code !== 'SPACE_TRASH_NOT_READY') throw error; stable=0; result=emptyResult(); }
      } else {
        stable=0; result=emptyResult();
        if (enteredTrash || scopeForUrl(location.href) !== preview.scope) throw new Error('The route changed unexpectedly during Trash verification.');
      }
      await pause(200);
    }
    return {...result,allMatched:false,inTrash:isTrashUrl(location.href)};
  }

  async function submitNativeBatch(preview, options = {}) {
    const pause = options.pause || (milliseconds => new Promise(resolve => setTimeout(resolve, milliseconds)));
    const now = options.now || (() => Date.now());
    const status = options.status || (() => {});
    const priorDialogs = new Set(nativeDialogSurfaces());
    if (priorDialogs.size) throw new Error('Close existing native dialogs before starting a batch.');
    await prepareBatchSelection(preview, {pause});
    const toolbar = assertBatchSelection(preview, preview.batch);
    let toolbarInvoked = false, confirmationInvoked = false;
    try {
      // No await occurs between this final exact-handle/count check and Delete.
      if (nativeToolbarInspection().deleteButton !== toolbar.deleteButton) throw new Error('The native Delete control changed.');
      toolbarInvoked = true;
      toolbar.deleteButton.click();
      status('Waiting for the native recoverable Trash confirmation.');
      let confirmation = null;
      for (let poll = 0; poll < 160; poll++) {
        assertBatchSelection(preview, preview.batch, {allowOwnedDialog:true});
        confirmation = inspectTrashConfirmation(preview.batch.length, priorDialogs);
        if (confirmation) break;
        await pause(50);
      }
      if (!confirmation) throw new Error('The owned recoverable Trash confirmation did not appear within eight seconds.');
      assertBatchSelection(preview, preview.batch, {allowOwnedDialog:true});
      const fresh = inspectTrashConfirmation(preview.batch.length, priorDialogs);
      if (!fresh || fresh.dialog !== confirmation.dialog || fresh.deleteButton !== confirmation.deleteButton) throw new Error('The native confirmation changed before submission.');
      confirmationInvoked = true;
      const submittedAtMs = now();
      confirmation.deleteButton.click();
      status('The native Trash request was submitted once. Waiting for its interface to settle; deletion is not yet verified.');
      let stable = 0;
      for (let poll = 0; poll < 200; poll++) {
        const grid = validateSurface(preview.scope);
        if (grid !== preview.grid) throw new Error('The list was replaced after submission. Its result is unverified.');
        const dialogs = nativeDialogSurfaces();
        if (dialogs.some(dialog => dialog !== confirmation.dialog)) throw new Error('Another native dialog appeared after submission.');
        const settled = dialogs.length === 0 && selectedRows(grid).length === 0 && nativeToolbarInspection().count === 0;
        stable = settled ? stable + 1 : 0;
        if (stable >= 3) {
          status('The native confirmation settled. Checking matching entries in Trash.');
          const verification = await verifyBatchInTrash(preview,submittedAtMs,{pause,now});
          return {submittedCount:preview.batch.length,matchingTrashCount:verification.matchedCount,outcome:verification.allMatched?'TRASH_MATCHES_OBSERVED':'SUBMITTED_UNVERIFIED',completionVerified:false,recoveryRequired:true,...verification,
            message:verification.allMatched
              ? `Submitted ${preview.batch.length} older file${preview.batch.length === 1 ? '' : 's'}; found ${verification.matchedCount} matching entr${verification.matchedCount === 1 ? 'y' : 'ies'} in Trash. Review these entries before another batch. Earlier entries from the same minute cannot be excluded.`
              : `Submitted ${preview.batch.length} file${preview.batch.length === 1 ? '' : 's'}; ${verification.matchedCount} matching fresh Trash entr${verification.matchedCount === 1 ? 'y' : 'ies'} observed. The full batch remains unverified. Check Trash manually before another run.`};
        }
        await pause(100);
      }
      throw new Error('The submitted Trash request did not settle within twenty seconds. Its result is unverified.');
    } catch (error) {
      error.recoveryRequired = toolbarInvoked;
      error.confirmationInvoked = confirmationInvoked;
      throw error;
    }
  }

  async function deleteNativeBatch(context) {
    if (!NATIVE_TRASH_ENABLED) throw new Error('Native Trash submission is awaiting final interface verification.');
    return submitNativeBatch(context.preview, {status:context.status});
  }

  function scan(scope, nowMs, cutoffAtMs) {
    const grid = validateSurface(scope);
    if (nativeDialogSurfaces().length) throw new Error('Close native dialogs before previewing.');
    if (selectedRows(grid).length || nativeToolbarInspection().count) throw new Error('Clear native file selections before previewing.');
    const rows = [...grid.querySelectorAll('[role="row"][aria-label]')];
    const records = [], protectedRows = [];
    for (const row of rows) {
      const record = readRow(row, nowMs);
      if (!record || !isVisible(row) || !isVisible(record.checkbox) || !record.enabled || !record.isFile || scope !== 'documents' || !ageEligibility(record.evidence, cutoffAtMs).eligible) {
        protectedRows.push({ name: normalizeSpace(row.getAttribute('aria-label')), reason: !record ? 'unverified-row' : !record.isFile ? 'folder-or-unknown-type' : scope !== 'documents' ? 'file-type-requires-documents-scope' : ageEligibility(record.evidence, cutoffAtMs).reason });
      } else records.push(record);
    }
    records.sort((left, right) => left.evidence.latestMs - right.evidence.latestMs);
    return { grid, records, protectedRows, mountedRowCount: rows.length };
  }

  function start(options = {}) {
    if (activeController?.host.isConnected) return { opened: true, alreadyOpen: true };
    if (document.getElementById(PANEL_ID)) throw new Error('Close the existing Space trimmer panel before opening another.');
    const scope = scopeForUrl(location.href);
    if (!scope) throw new Error('Open Your items at https://chatgpt.com/space?tab=all first.');
    const requestedDays = Number(options.ageDays ?? 7);
    if (!Number.isFinite(requestedDays) || requestedDays < 7) throw new Error('This mode only permits files older than at least seven days.');
    const ageDays = Math.max(7, Math.ceil(requestedDays));
    let batchLimit = Math.min(5, Math.max(1, Math.floor(Number(options.batchLimit) || 5)));
    const host = document.createElement('section');
    host.id = PANEL_ID;
    host.style.cssText = 'position:fixed;right:16px;bottom:16px;z-index:2147483647;width:min(480px,calc(100vw - 32px));';
    host.setAttribute('aria-label', 'Local Space age trimmer');
    const shadow = host.attachShadow({mode:'open'});
    shadow.innerHTML = `<style>:host{font:14px/1.4 system-ui;color:#17202a;color-scheme:light}.panel{background:#fff;border:1px solid #aab4bf;border-radius:14px;box-shadow:0 6px 30px #0003;padding:18px}h2{font-size:17px;margin:0 0 10px}p{margin:8px 0}.small{font-size:12px;color:#475568}button{font:inherit;color:#17202a;border:1px solid #aab4bf;border-radius:7px;padding:8px 12px;background:#f3f6fa;cursor:pointer}input[type="number"]{color:#17202a;background:#fff;border:1px solid #aab4bf}button:disabled{opacity:.5;cursor:default}.danger{background:#b72727;color:white;border-color:#b72727}.actions{display:flex;gap:8px;flex-wrap:wrap}ul{max-height:180px;overflow:auto;padding-left:20px}li{overflow-wrap:anywhere}#status{white-space:pre-wrap}label{display:block;margin:12px 0}</style><div class="panel"><h2>Your items · files older than ${ageDays} days</h2><p>Moves eligible files to native Trash. Recent files, folders and unknown dates stay protected.</p><p class="small">Uses Modified dates. A date without a time must be entirely older than the cutoff. Preview covers currently loaded rows; no full-library scan is claimed.</p><p id="status">Choose Preview to inspect a bounded batch.</p><ul id="items"></ul><label><input id="confirm" type="checkbox"> I authorize this previewed batch to move to Trash.</label><div class="actions"><button id="preview">Preview</button><button id="load">Load older files</button><button id="delete" class="danger" disabled>Move previewed batch to Trash</button><button id="close">Close</button></div></div>`;
    document.documentElement.appendChild(host);
    const reportButton = document.createElement('button');
    reportButton.type = 'button'; reportButton.textContent = 'Download report'; reportButton.disabled = true;
    shadow.querySelector('.actions').appendChild(reportButton);
    const batchLabel = document.createElement('label');
    batchLabel.textContent = 'Files per batch (1–5): ';
    const batchInput = document.createElement('input');
    batchInput.type='number';batchInput.min='1';batchInput.max='5';batchInput.step='1';batchInput.value=String(batchLimit);
    batchInput.style.width='60px';batchLabel.appendChild(batchInput);
    shadow.querySelector('.actions').before(batchLabel);
    const returnLink = document.createElement('a');
    returnLink.href = 'https://chatgpt.com/space?tab=all&category=documents';
    returnLink.textContent = 'Return to Your items · Documents';
    returnLink.hidden = true;
    shadow.querySelector('.panel').appendChild(returnLink);
    const ui = Object.fromEntries(['status','items','confirm','preview','load','delete','close'].map(id => [id,shadow.getElementById(id)]));
    let preview = null, running = false, recoveryRequired = false, lastReport = null;
    const status = message => { ui.status.textContent = message; };
    if (NATIVE_TRASH_ENABLED) nativeAdapter = {deleteBatch:deleteNativeBatch};
    const update = () => { ui.delete.disabled = running || recoveryRequired || !preview?.batch.length || !ui.confirm.checked || !nativeAdapter; ui.preview.disabled = running || recoveryRequired; ui.load.disabled = running || recoveryRequired; ui.close.disabled = running; reportButton.disabled = running || !lastReport; batchInput.disabled = running || recoveryRequired; };
    batchInput.addEventListener('input',()=>{
      preview=null;ui.confirm.checked=false;ui.items.replaceChildren();
      status('Batch size changed. Choose Preview again before authorizing any files.');update();
    });
    reportButton.addEventListener('click', () => {
      if (running || !lastReport) return;
      const url = URL.createObjectURL(new Blob([JSON.stringify(lastReport,null,2)],{type:'application/json'}));
      const anchor = document.createElement('a'); anchor.href=url; anchor.download=`chatgpt-space-age-report-${new Date().toISOString().replace(/[:.]/g,'-')}.json`; anchor.click();
      setTimeout(()=>URL.revokeObjectURL(url),1000);
    });
    ui.confirm.addEventListener('change', update);
    const previewNow = () => {
      try {
        const requestedBatch = Number(batchInput.value);
        if (!Number.isInteger(requestedBatch) || requestedBatch < 1 || requestedBatch > 5) throw new Error('Choose a whole batch size from 1 to 5.');
        batchLimit=requestedBatch;
        const nowMs = Date.now();
        const cutoffAtMs = nowMs - ageDays * DAY_MS;
        const result = scan(scope, nowMs, cutoffAtMs);
        const batch = result.records.slice(0, batchLimit);
        preview = { ...result, batch, nowMs, cutoffAtMs, scope };
        lastReport = {schema:'space-age-trimmer-report/v1',stage:'PREVIEW',generatedAt:new Date().toISOString(),scope,ageDays,batchLimit,
          cutoffAt:new Date(cutoffAtMs).toISOString(),mountedRowCount:result.mountedRowCount,protectedRowCount:result.protectedRows.length,
          targets:batch.map(record=>({name:record.name,size:record.sizeText,modified:record.dateText,modifiedDateEvidence:record.evidence})),
          submittedCount:0,matchingTrashCount:0,completionVerified:false,
          verificationLimit:'Trash matching uses filename, size and fresh Deleted minute. Earlier same-minute duplicates cannot be excluded; no durable file IDs or server receipt are available. Reports grant no resume authority.'};
        ui.confirm.checked = false;
        ui.items.replaceChildren();
        for (const record of batch) {
          const item = document.createElement('li');
          item.textContent = `${record.name} · Modified ${record.dateText} · ${record.sizeText}`;
          ui.items.appendChild(item);
        }
        status(`${result.mountedRowCount} currently loaded rows inspected. ${result.records.length} eligible; ${result.protectedRows.length} protected.\nBatch: ${batch.length}/${batchLimit}. Cutoff: ${new Date(cutoffAtMs).toLocaleString()}.${scope === 'documents' ? '' : '\nChoose the Documents filter for verified file-only deletion. All remains protected.'}${nativeAdapter ? '' : '\nNative deletion is awaiting verified interface support.'}`);
      } catch (error) { preview = null; status(error.message || String(error)); }
      update();
    };
    ui.preview.addEventListener('click', previewNow);
    ui.load.addEventListener('click', async () => {
      if (running) return;
      preview = null; ui.confirm.checked = false; running = true; update();
      try {
        const grid = validateSurface(scope);
        if (selectedRows(grid).length || nativeToolbarInspection().count) throw new Error('Clear native selection before loading older rows.');
        const root = grid.closest('[data-new-slate-layout="true"]');
        if (!root?.isConnected || root.scrollHeight <= root.clientHeight + 2) throw new Error('Scroll the Your items list to load older files, then choose Preview.');
        grid.focus({ preventScroll: true });
        root.scrollTop = Math.min(root.scrollHeight - root.clientHeight, root.scrollTop + Math.max(200, Math.floor(root.clientHeight * 0.85)));
        status('Loading the next section of Your items. No files are being moved.');
        await new Promise(resolve => setTimeout(resolve, 900));
        validateSurface(scope);
        previewNow();
      } catch (error) { status(error.message || String(error)); }
      finally { running = false; update(); }
    });
    ui.delete.addEventListener('click', async () => {
      if (running || recoveryRequired || !preview?.batch.length || !ui.confirm.checked || !nativeAdapter) return;
      running = true; update();
      try {
        lastReport = {...lastReport,stage:'SUBMITTING',startedAt:new Date().toISOString()};
        if (Number(batchInput.value) !== batchLimit) throw new Error('The batch size changed. Preview again.');
        const grid = validateSurface(scope);
        if (grid !== preview.grid || selectedRows(grid).length) throw new Error('The list or native selection changed. Preview again.');
        preview.batch.forEach(record => verifyRecord(record, grid, preview.nowMs, preview.cutoffAtMs));
        const result = await nativeAdapter.deleteBatch({ preview, status, validateSurface, readRow, verifyRecord, selectedRows });
        recoveryRequired = Boolean(result?.recoveryRequired);
        lastReport = {...lastReport,stage:'FINISHED',finishedAt:new Date().toISOString(),outcome:result.outcome,
          submittedCount:result.submittedCount,matchingTrashCount:result.matchingTrashCount,completionVerified:false,
          ambiguousGroups:result.ambiguousGroups || 0,inTrash:Boolean(result.inTrash)};
        returnLink.hidden = !result?.inTrash;
        status(result?.message || 'The native operation finished. Preview again before another batch.');
      } catch (error) { recoveryRequired = Boolean(error.recoveryRequired); returnLink.hidden = !isTrashUrl(location.href);
        lastReport = {...lastReport,stage:'STOPPED',finishedAt:new Date().toISOString(),outcome:error.confirmationInvoked?'SUBMITTED_UNVERIFIED':'STOPPED_BEFORE_CONFIRMATION',
          submittedCount:error.confirmationInvoked?preview.batch.length:0,matchingTrashCount:0,completionVerified:false,error:String(error.message || error)};
        status(`Stopped: ${error.message || String(error)}${recoveryRequired ? '\nCheck the native selection, dialog and Trash, then reload before another batch.' : '\nIf any file checkboxes remain selected, clear them manually before previewing again.'}`); }
      finally { preview = null; ui.confirm.checked = false; running = false; update(); }
    });
    ui.close.addEventListener('click', () => { if (!running) { host.remove(); activeController = null; } });
    activeController = { host, preview: () => ui.preview.click() };
    return { opened: true, schema: 'space-age-trimmer/v1' };
  }

  globalThis.LocalChatGPTSpaceTrimmer = Object.freeze({ schema: 'space-age-trimmer/v1', version: '0.5.0',
    normalizeSpace, scopeForUrl, parseDateEvidence, ageEligibility, isNumericFileSize,
    readRow, verifyRecord, nativeToolbarInspection, assertBatchSelection, prepareBatchSelection,
    isTrashUrl, deletedMinuteEvidence, matchFreshTrashEntries, inspectTrashSurface, verifyBatchInTrash,
    inspectTrashConfirmation, submitNativeBatch, start });
})();
