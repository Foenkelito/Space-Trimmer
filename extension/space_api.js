'use strict';

(() => {
  const ORIGIN = 'https://chatgpt.com';
  const SESSION_PATH = '/api/auth/session';
  const LIST_PATH = '/backend-api/files/library';
  const TRASH_PATH = '/backend-api/files/library/files/delete-batch';
  const ALLOWED = new Map([[SESSION_PATH, 'GET'], [LIST_PATH, 'POST'], [TRASH_PATH, 'POST']]);
  const LIBRARY_ID = /^libfile_[0-9a-f]{32}$/;
  const FILE_ID = /^file[-_][A-Za-z0-9][A-Za-z0-9_.#-]{0,1023}$/;
  const DIRECTORY_ID = /^(?:libdir_)?[a-f0-9]{32}$/i;
  const NON_FILE_TYPES = new Set(['page', 'site', 'site_preview', 'app_block', 'saved_entity', 'chat_message_snapshot']);
  const DATE_FIELDS = ['updated_at', 'record_creation_time', 'file_upload_time', 'file_processed_time', 'last_used_at'];

  function failure(code, message, status = null) {
    const error = new Error(message);
    error.name = 'SpaceAPIError'; error.code = code;
    if (status !== null) error.status = status;
    return error;
  }

  function object(value) { return value !== null && typeof value === 'object' && !Array.isArray(value); }
  function text(value) { return typeof value === 'string' ? value : null; }
  function nullableText(value) { return value === null || value === undefined ? null : text(value); }
  function nativeFileId(value) {
    return typeof value === 'string' && FILE_ID.test(value) && value.split('#').length <= 3 && value.split('#').every(Boolean);
  }
  function strictTimestamp(value) {
    if (typeof value !== 'string') return null;
    const match = value.match(/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.(\d{1,9}))?(Z|[+-]\d{2}:\d{2})$/);
    if (!match) return null;
    const year = Number(match[1]), month = Number(match[2]), day = Number(match[3]);
    const calendar = new Date(0); calendar.setUTCFullYear(year, month - 1, day); calendar.setUTCHours(0, 0, 0, 0);
    if (calendar.getUTCFullYear() !== year || calendar.getUTCMonth() !== month - 1 || calendar.getUTCDate() !== day ||
        Number(match[4]) > 23 || Number(match[5]) > 59 || Number(match[6]) > 59) return null;
    const ms = Date.parse(value);
    return Number.isFinite(ms) && ms >= 0 ? ms : null;
  }

  function retryAfterCooldown(value, nowMs) {
    if (typeof value !== 'string' || value.length > 128 || /[\r\n]/.test(value) ||
        !Number.isSafeInteger(nowMs) || nowMs < 0 || nowMs > 8640000000000000) return null;
    const header=value.trim();
    let notBeforeMs,source;
    if (/^\d+$/.test(header)) {
      const delayMs=Number(header)*1000;
      if (!Number.isSafeInteger(delayMs)) return null;
      notBeforeMs=nowMs+delayMs;source='DELTA_SECONDS';
    } else {
      // HTTP-date forms only; Date.parse alone also accepts unrelated strings.
      const months=['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
      const weekdays=['Sun','Mon','Tue','Wed','Thu','Fri','Sat'];
      const longWeekdays=['Sunday','Monday','Tuesday','Wednesday','Thursday','Friday','Saturday'];
      const imf=header.match(/^(Sun|Mon|Tue|Wed|Thu|Fri|Sat), (\d{2}) ([A-Z][a-z]{2}) (\d{4}) (\d{2}):(\d{2}):(\d{2}) GMT$/);
      const rfc850=header.match(/^(Sunday|Monday|Tuesday|Wednesday|Thursday|Friday|Saturday), (\d{2})-([A-Z][a-z]{2})-(\d{2}) (\d{2}):(\d{2}):(\d{2}) GMT$/);
      const asctime=header.match(/^(Sun|Mon|Tue|Wed|Thu|Fri|Sat) ([A-Z][a-z]{2}) ( \d|\d{2}) (\d{2}):(\d{2}):(\d{2}) (\d{4})$/);
      let weekday,month,day,year,hour,minute,second;
      if (imf || rfc850) {
        const parts=imf || rfc850;
        weekday=imf?weekdays.indexOf(parts[1]):longWeekdays.indexOf(parts[1]);
        day=Number(parts[2]);month=months.indexOf(parts[3]);year=Number(parts[4]);
        hour=Number(parts[5]);minute=Number(parts[6]);second=Number(parts[7]);
        if (rfc850) year=Math.floor(new Date(nowMs).getUTCFullYear()/100)*100+year;
      } else if (asctime) {
        weekday=weekdays.indexOf(asctime[1]);month=months.indexOf(asctime[2]);day=Number(asctime[3]);
        hour=Number(asctime[4]);minute=Number(asctime[5]);second=Number(asctime[6]);year=Number(asctime[7]);
      } else return null;
      if (month < 0 || hour > 23 || minute > 59 || second > 59) return null;
      const date=new Date(0);date.setUTCFullYear(year,month,day);date.setUTCHours(hour,minute,second,0);
      if (rfc850) {
        const future=new Date(nowMs);future.setUTCFullYear(future.getUTCFullYear()+50);
        if (date.getTime()>future.getTime()) {year-=100;date.setUTCFullYear(year,month,day);}
      }
      if (date.getUTCFullYear()!==year || date.getUTCMonth()!==month || date.getUTCDate()!==day || date.getUTCDay()!==weekday) return null;
      notBeforeMs=Math.max(nowMs,date.getTime());source='HTTP_DATE';
    }
    if (!Number.isSafeInteger(notBeforeMs) || notBeforeMs < 0 || notBeforeMs > 8640000000000000) return null;
    return Object.freeze({retryAfterMs:notBeforeMs-nowMs,notBeforeMs,source});
  }

  function normalizeItem(item, trashedOnly) {
    if (!object(item) || typeof item.id !== 'string' || !item.id || item.id.length > 256) {
      throw failure('SPACE_API_SCHEMA', 'The file service returned an item without a supported identity.');
    }
    const artifact = nullableText(item.library_artifact_type);
    if (NON_FILE_TYPES.has(artifact) || item.saved_entity != null || item.kind === 'directory') {
      return { excluded: 'page-folder-site-or-saved-item', id: item.id };
    }
    if (item.id.startsWith('external-') || item.access_kind === 'mounted' || item.access_kind === 'shared' ||
        item.shared_by != null || item.direct_share_id != null || item.has_opened_shared_membership === true ||
        (typeof item.directory_id === 'string' && item.directory_id.startsWith('library:'))) {
      return { excluded: 'external-mounted-or-shared-file', id: item.id };
    }
    if (!LIBRARY_ID.test(item.id)) throw failure('SPACE_API_IDENTITY', 'The file service returned an unrecognized native file identity.');
    // The public Library UI hides dot-prefixed names. The observed native
    // visibility flag is an additional conservative exclusion, not a way to
    // discover or unlock protected chats.
    if (item.hide_from_file_search === true || (typeof item.file_name === 'string' && item.file_name.startsWith('.'))) {
      return {excluded:'hidden-file',id:item.id};
    }
    const reasons = [];
    if (item.hide_from_file_search !== null && item.hide_from_file_search !== undefined && typeof item.hide_from_file_search !== 'boolean') reasons.push('invalid-hide-from-file-search');
    const fileName = text(item.file_name), fileId = text(item.file_id), directoryId = nullableText(item.directory_id);
    if (!fileName || !fileName.trim()) reasons.push('missing-file-name');
    if (!nativeFileId(fileId)) reasons.push('unsupported-native-file-id');
    if (item.directory_id !== null && item.directory_id !== undefined && !DIRECTORY_ID.test(directoryId || '')) reasons.push('unsupported-directory-id');
    if (item.access_kind !== 'owned') reasons.push('ownership-not-explicitly-owned');
    if (item.trashed_at !== null && item.trashed_at !== undefined && strictTimestamp(item.trashed_at) === null) reasons.push('invalid-trash-date');
    const isTrashed = item.trashed_at !== null && item.trashed_at !== undefined;
    if (isTrashed !== trashedOnly) throw failure('SPACE_API_SCOPE', 'The file service returned a file outside the requested active or Trash scope.');
    const dateValues = {};
    let activityAtMs = null, activityAt = null;
    for (const key of DATE_FIELDS) {
      const value = item[key]; dateValues[key] = nullableText(value);
      if (value === null || value === undefined) continue;
      const ms = strictTimestamp(value);
      if (ms === null) { reasons.push(`invalid-${key}`); continue; }
      if (activityAtMs === null || ms > activityAtMs) { activityAtMs = ms; activityAt = value; }
    }
    if (activityAtMs === null) reasons.push('missing-activity-date');
    const sizeBytes = Number.isSafeInteger(item.file_size_bytes) && item.file_size_bytes >= 0 ? item.file_size_bytes : null;
    if (sizeBytes === null) reasons.push('invalid-file-size');
    const nativeDeleteFields = fileName && nativeFileId(fileId) &&
      (directoryId === null || DIRECTORY_ID.test(directoryId))
      ? Object.freeze({library_file_id:item.id, file_id:fileId, parent_directory_id:directoryId, file_name:fileName}) : null;
    const record = {
      id:item.id, type:'file', owned:item.access_kind === 'owned', fileId, fileName, name:fileName, directoryId, sizeBytes,
      state:nullableText(item.state), accessKind:nullableText(item.access_kind),
      hiddenFromFileSearch:typeof item.hide_from_file_search === 'boolean'?item.hide_from_file_search:null,
      libraryArtifactType:artifact, mimeType:nullableText(item.mime_type), fileExtension:nullableText(item.file_extension),
      category:nullableText(item.library_file_category), contentBackingKind:nullableText(item.content_backing_kind),
      updatedAt:dateValues.updated_at, recordCreationTime:dateValues.record_creation_time,
      fileUploadTime:dateValues.file_upload_time, fileProcessedTime:dateValues.file_processed_time,
      lastUsedAt:dateValues.last_used_at,
      trashedAt:nullableText(item.trashed_at), activityAtMs, activityAt,
      createdAtMs:strictTimestamp(item.record_creation_time) ?? strictTimestamp(item.file_upload_time),
      modifiedAtMs:strictTimestamp(item.updated_at),
      nativeDeleteFields, supported:reasons.length === 0, unsupportedReasons:Object.freeze(reasons)
    };
    record.metadataFingerprint = JSON.stringify(record);
    return {record:Object.freeze(record)};
  }

  function createClient(options = {}) {
    const fetchImpl = options.fetchImpl || globalThis.fetch?.bind(globalThis);
    const now = options.now || (() => Date.now());
    if (typeof fetchImpl !== 'function' || typeof now !== 'function') throw failure('SPACE_API_CONFIG', 'The Space file client is unavailable.');
    let auth = null, expectedIdentity = null, disposed = false;

    function assertOrigin() {
      if (disposed) throw failure('SPACE_API_DISPOSED', 'This file client has been closed.');
      let url;
      try { url = new URL(globalThis.location.href); } catch (_) { throw failure('SPACE_API_ORIGIN', 'Open Space on chatgpt.com before using its file service.'); }
      if (url.origin !== ORIGIN || url.protocol !== 'https:' || url.username || url.password || url.port) {
        throw failure('SPACE_API_ORIGIN', 'The file service is restricted to the current chatgpt.com page.');
      }
      if (url.pathname !== '/space' || url.searchParams.getAll('tab').length !== 1 || url.searchParams.get('tab') !== 'all' ||
          url.searchParams.getAll('entry_point').length > 1 ||
          (url.searchParams.has('entry_point') && url.searchParams.get('entry_point') !== 'settings') ||
          [...url.searchParams.keys()].some(key => !['tab','entry_point'].includes(key)) || !['','#main'].includes(url.hash)) {
        throw failure('SPACE_API_SCOPE', 'Return to Space · Your items · All before continuing this operation.');
      }
    }

    async function request(path, method, body, token, signal, accountHeader = null) {
      assertOrigin();
      if (ALLOWED.get(path) !== method) throw failure('SPACE_API_PATH', 'An unsupported file-service request was blocked.');
      if (signal?.aborted) throw failure('SPACE_API_ABORTED', 'The file-service operation was stopped.');
      const controller = new AbortController();
      const abort = () => controller.abort();
      signal?.addEventListener('abort', abort, {once:true});
      const timeout = setTimeout(abort, 45000);
      const url = ORIGIN + path;
      const headers = token ? {'Authorization':`Bearer ${token}`, 'Content-Type':'application/json', ...(accountHeader ? {'ChatGPT-Account-Id':accountHeader} : {})}
        : {'X-OpenAI-Target-Path':SESSION_PATH, 'X-OpenAI-Target-Route':SESSION_PATH};
      let requestStarted = false;
      try {
        requestStarted = true;
        const response = await fetchImpl(url, {method, credentials:'include', redirect:'error', cache:'no-store',
          headers, signal:controller.signal, ...(body === undefined ? {} : {body:JSON.stringify(body)})});
        if (controller.signal.aborted) throw failure('SPACE_API_ABORTED', 'The file-service request was stopped or timed out.');
        assertOrigin();
        if (!response || !Number.isInteger(response.status) || response.redirected ||
            (response.url && response.url !== url)) throw failure('SPACE_API_REDIRECT', 'An unexpected file-service redirect was blocked.');
        if (response.status < 200 || response.status >= 300) {
          const error=failure('SPACE_API_HTTP', `The file service returned HTTP ${response.status}.`, response.status);
          if (response.status===429) {
            error.cooldown=null;
            try { error.cooldown=retryAfterCooldown(response.headers?.get?.('Retry-After'),now()); } catch (_) { /* Keep the 429 even if header parsing is unavailable. */ }
          }
          throw error;
        }
        let data;
        try { data = await response.json(); } catch (_) { throw failure('SPACE_API_SCHEMA', 'The file service did not return valid JSON.'); }
        if (controller.signal.aborted) throw failure('SPACE_API_ABORTED', 'The file-service request was stopped or timed out.');
        assertOrigin();
        return data;
      } catch (error) {
        let safeError;
        if (error?.name === 'SpaceAPIError') safeError = error;
        else if (controller.signal.aborted || signal?.aborted) safeError = failure('SPACE_API_ABORTED', 'The file-service request was stopped or timed out.');
        // Never propagate a browser/network error that might contain request headers.
        else safeError = failure('SPACE_API_NETWORK', 'The file-service request could not be completed.');
        safeError.requestStarted = requestStarted;
        throw safeError;
      } finally {
        clearTimeout(timeout); signal?.removeEventListener('abort', abort);
      }
    }

    async function getAuth(signal, force = false) {
      assertOrigin();
      if (!force && auth && (auth.expiresAtMs === null || auth.expiresAtMs > now() + 30000)) return auth;
      auth = null;
      const session = await request(SESSION_PATH, 'GET', undefined, null, signal);
      if (!object(session) || typeof session.accessToken !== 'string' || !session.accessToken.trim() || session.error != null) {
        throw failure('SPACE_API_AUTH', 'The current ChatGPT session could not authorize the file service.');
      }
      const accountId = object(session.account) ? text(session.account.id) : null;
      const userId = object(session.user) ? text(session.user.id) : null;
      if (!accountId || !userId) throw failure('SPACE_API_AUTH_IDENTITY', 'The current account and user could not be bound to this operation.');
      let accountHeader = null;
      // Match the public client's native claim names, without exporting or storing the session DTO.
      try {
        const payload = session.accessToken.split('.')[1];
        if (payload && typeof globalThis.atob === 'function') {
          const base64 = payload.replace(/-/g, '+').replace(/_/g, '/');
          const claims = JSON.parse(globalThis.atob(base64 + '='.repeat((4 - base64.length % 4) % 4)));
          const native = claims?.['https://api.openai.com/auth'];
          const tokenAccount = text(native?.chatgpt_account_id ?? native?.account_id);
          const tokenUser = text(native?.user_id ?? native?.chatgpt_user_id);
          if ((tokenAccount && tokenAccount !== accountId) || (tokenUser && tokenUser !== userId)) {
            throw failure('SPACE_API_ACCOUNT_CHANGED', 'The session and authenticated account do not match. Start a new inventory.');
          }
          if (tokenAccount === accountId) accountHeader = accountId;
        }
      } catch (error) { if (error?.name === 'SpaceAPIError') throw error; }
      const identity = JSON.stringify([accountId, userId]);
      if (expectedIdentity !== null && expectedIdentity !== identity) {
        throw failure('SPACE_API_ACCOUNT_CHANGED', 'The ChatGPT account changed. Start a new inventory before deleting files.');
      }
      expectedIdentity = identity;
      auth = {token:session.accessToken, accountHeader, expiresAtMs:strictTimestamp(session.expires)};
      return auth;
    }

    async function read(body, signal) {
      let current = await getAuth(signal);
      try { return await request(LIST_PATH, 'POST', body, current.token, signal, current.accountHeader); }
      catch (error) {
        if (error.status !== 401) throw error;
        current = await getAuth(signal, true);
        return request(LIST_PATH, 'POST', body, current.token, signal, current.accountHeader);
      }
    }

    async function pause(signal) {
      if (signal?.aborted) throw failure('SPACE_API_ABORTED', 'The file-service operation was stopped.');
      await new Promise((resolve, reject) => {
        const abort = () => { clearTimeout(timer); reject(failure('SPACE_API_ABORTED', 'The file-service operation was stopped.')); };
        const timer = setTimeout(() => { signal?.removeEventListener('abort', abort); resolve(); }, 100);
        signal?.addEventListener('abort', abort, {once:true});
      });
    }

    async function collect({signal, onProgress, trashedOnly = false, requestedIds = null} = {}) {
      if (typeof trashedOnly !== 'boolean' || (onProgress !== undefined && typeof onProgress !== 'function')) {
        throw failure('SPACE_API_CONFIG', 'The inventory options are invalid.');
      }
      assertOrigin(); await getAuth(signal, true);
      const startedAt = new Date(now()).toISOString(), records = new Map(), excluded = new Map(), observedIds = new Set(), pages = [];
      let rawItemCount = 0, duplicateCount = 0;
      const groups = requestedIds === null ? [null] : Array.from({length:Math.ceil(requestedIds.length / 500)}, (_, index) => requestedIds.slice(index * 500, index * 500 + 500));
      for (const group of groups) {
        const requested = group === null ? null : new Set(group), cursors = new Set();
        let cursor = null;
        while (true) {
        if (pages.length >= 10000) throw failure('SPACE_API_LIMIT', 'The inventory exceeded its bounded page limit.');
        const data = await read({limit:100, cursor, q:null, include_hidden_files:false, include_saved_entities:true,
          include_pages:false, include_sites:false, trashed_only:trashedOnly, ...(group === null ? {} : {allowlist_ids:group})}, signal);
        if (!object(data) || !Array.isArray(data.items) || !Object.prototype.hasOwnProperty.call(data, 'cursor') ||
            !(data.cursor === null || (typeof data.cursor === 'string' && data.cursor.length > 0 && data.cursor.length <= 65536))) {
          throw failure('SPACE_API_SCHEMA', 'The file-service inventory or cursor format changed.');
        }
        const pageIds = [];
        for (const item of data.items) {
          rawItemCount++;
          if (requested && (!object(item) || !requested.has(item.id))) throw failure('SPACE_API_ALLOWLIST', 'The file service returned an identity outside the requested freshness check.');
          const normalized = normalizeItem(item, trashedOnly);
          observedIds.add(item.id);
          if (normalized.excluded) {
            if (requested) throw failure('SPACE_API_TARGET_CHANGED', 'A requested file changed eligibility, visibility, type or ownership. Build a fresh inventory before continuing.');
            const previous = excluded.get(normalized.id);
            if (previous && previous !== normalized.excluded) throw failure('SPACE_API_CONFLICT', 'A file identity changed classification during inventory.');
            if (records.has(normalized.id)) throw failure('SPACE_API_CONFLICT', 'A file identity changed classification during inventory.');
            excluded.set(normalized.id, normalized.excluded); continue;
          }
          const record = normalized.record;
          if (excluded.has(record.id)) throw failure('SPACE_API_CONFLICT', 'A file identity changed classification during inventory.');
          const previous = records.get(record.id);
          if (previous) {
            if (previous.metadataFingerprint !== record.metadataFingerprint) throw failure('SPACE_API_CONFLICT', 'A file changed while the inventory was being collected.');
            duplicateCount++;
          } else records.set(record.id, record);
          if (pageIds.includes(record.id)) throw failure('SPACE_API_CONFLICT', 'One inventory page repeated the same file identity.');
          pageIds.push(record.id);
        }
        pages.push({requestCursor:cursor,nextCursor:data.cursor,terminal:data.cursor === null,ids:pageIds});
        await onProgress?.({pages:pages.length, rawItemCount, uniqueFileCount:records.size, excludedCount:excluded.size,
          complete:data.cursor === null && group === groups[groups.length - 1], targeted:requestedIds !== null});
        if (data.cursor === null) break;
        if (cursors.has(data.cursor)) throw failure('SPACE_API_CURSOR_CYCLE', 'The file-service cursor repeated before inventory completion.');
        cursors.add(data.cursor); cursor = data.cursor;
        await pause(signal);
        }
      }
      const result = [...records.values()], unsupportedRecords = result.filter(record => !record.supported);
      const excludedByReason = {};
      for (const reason of excluded.values()) excludedByReason[reason] = (excludedByReason[reason] || 0) + 1;
      const scopeKey = `chatgpt.com/space/owned-native-files/${trashedOnly ? 'trash' : 'active'}/v1`;
      const witness = requestedIds === null
        ? {schema:'space-api-inventory-witness/v1', source:'NATIVE_LIBRARY_CURSOR_CHAIN', endpoint:LIST_PATH,
          complete:true, terminal:true, nextCursor:null, terminalCursor:null, pages, pageCount:pages.length,
          rawItemCount, uniqueFileCount:result.length, duplicateCount, scopeKey,
          startedAt, finishedAt:new Date(now()).toISOString(), trashedOnly, snapshotAtomic:false,includeHiddenFiles:false}
        : {kind:'TARGETED_ID_REFRESH', complete:true, requestedIds:[...requestedIds], observedIds:[...observedIds],
          missingIds:requestedIds.filter(id => !observedIds.has(id)), scopeKey, pageCount:pages.length,
          startedAt, finishedAt:new Date(now()).toISOString(),includeHiddenFiles:false};
      return {records:result, witness,
        coverage:{complete:true, nativeOwnedFileCount:result.length, supportedCount:result.length - unsupportedRecords.length,
          unsupportedCount:unsupportedRecords.length, unsupportedRecords, excludedCount:excluded.size, excludedByReason,
          canRankAll:result.every(record => record.activityAtMs !== null && !record.unsupportedReasons.some(reason => reason.startsWith('invalid-') && DATE_FIELDS.some(field => reason === `invalid-${field}`))),
          canCleanAll:unsupportedRecords.length === 0,includeHiddenFiles:false}};
    }

    async function inventory({signal, onProgress, trashedOnly = false} = {}) { return collect({signal, onProgress, trashedOnly}); }

    async function refreshIds(ids, {signal, onProgress} = {}) {
      if (!Array.isArray(ids) || ids.some(id => typeof id !== 'string' || !LIBRARY_ID.test(id)) || new Set(ids).size !== ids.length) {
        throw failure('SPACE_API_ALLOWLIST', 'A freshness check requires unique native file identities.');
      }
      return collect({signal, onProgress, requestedIds:[...ids]});
    }

    function deleteFields(record) {
      const fields = record?.nativeDeleteFields;
      if (!record?.supported || !object(fields) || !LIBRARY_ID.test(record.id || '') ||
          fields.library_file_id !== record.id || !nativeFileId(fields.file_id) || fields.file_id !== record.fileId ||
          fields.file_name !== record.fileName || typeof fields.file_name !== 'string' || !fields.file_name.trim() ||
          fields.parent_directory_id !== record.directoryId ||
          record.fileName.startsWith('.') || record.hiddenFromFileSearch === true ||
          (record.hiddenFromFileSearch !== null && record.hiddenFromFileSearch !== undefined && typeof record.hiddenFromFileSearch !== 'boolean') ||
          !(fields.parent_directory_id === null || DIRECTORY_ID.test(fields.parent_directory_id || '')) || record.trashedAt !== null || record.accessKind !== 'owned') {
        throw failure('SPACE_API_TARGET', 'A deletion target is not a supported owned active native file.');
      }
      return {library_file_id:fields.library_file_id, file_id:fields.file_id,
        parent_directory_id:fields.parent_directory_id, file_name:fields.file_name};
    }

    async function trashBatch(records, {signal, shouldStop = () => false} = {}) {
      assertOrigin();
      if (typeof shouldStop !== 'function') throw failure('SPACE_API_CONFIG', 'The deletion Stop check must be a function.');
      if (!Array.isArray(records) || records.length < 1 || records.length > 100) throw failure('SPACE_API_TARGET', 'Choose between 1 and 100 verified files per batch.');
      const fields = records.map(deleteFields), ids = fields.map(item => item.library_file_id);
      if (new Set(ids).size !== ids.length) throw failure('SPACE_API_TARGET', 'The deletion batch contains duplicate file identities.');
      const succeededIds = [], failedIds = [], unknownIds = [], notAttemptedIds = [];
      let halted = false, stopped = false, errorCode = null,httpStatus=null,cooldown=null;
      function haltBeforeRequest(index) {
        try {
          const value = shouldStop();
          if (typeof value !== 'boolean') throw failure('SPACE_API_CONFIG', 'The deletion Stop check must return a Boolean.');
          if (!value) return false;
          stopped = true; errorCode = 'SPACE_API_STOPPED';
        } catch (_) {
          // A broken cancellation check cannot authorize a new request or expose its error text.
          errorCode = 'SPACE_API_STOP_CHECK';
        }
        notAttemptedIds.push(...ids.slice(index)); halted = true;
        return true;
      }
      for (let index = 0; index < fields.length; index += 25) {
        if (haltBeforeRequest(index)) break;
        const chunk = fields.slice(index, index + 25), chunkIds = chunk.map(item => item.library_file_id);
        let current;
        try { current = await getAuth(signal, true); }
        catch (error) {
          notAttemptedIds.push(...ids.slice(index));
          halted = true; errorCode = error.code || 'SPACE_API_AUTH';httpStatus=Number.isInteger(error.status)?error.status:null;cooldown=error.cooldown || null; break;
        }
        // Authentication can await user/session work. Recheck synchronously at the
        // send boundary; Stop must not abort a request that has already been sent.
        if (haltBeforeRequest(index)) break;
        let data;
        try { data = await request(TRASH_PATH, 'POST', {files:chunk}, current.token, signal, current.accountHeader); }
        catch (error) {
          // The server might have applied this request. Never resend it automatically.
          if (error.requestStarted) {
            unknownIds.push(...chunkIds); notAttemptedIds.push(...ids.slice(index + chunk.length));
          } else { notAttemptedIds.push(...ids.slice(index)); }
          halted = true; errorCode = error.code || 'SPACE_API_NETWORK';httpStatus=Number.isInteger(error.status)?error.status:null;cooldown=error.cooldown || null; break;
        }
        const owned = new Set(chunkIds), receipts = new Map();
        let invalid = !object(data) || !Array.isArray(data.files);
        if (!invalid) for (const receipt of data.files) {
          if (!object(receipt) || !owned.has(receipt.library_file_id) || receipts.has(receipt.library_file_id) || typeof receipt.success !== 'boolean') { invalid = true; break; }
          receipts.set(receipt.library_file_id, receipt.success);
        }
        if (invalid) {
          unknownIds.push(...chunkIds); notAttemptedIds.push(...ids.slice(index + chunk.length));
          halted = true; errorCode = 'SPACE_API_RECEIPT'; break;
        }
        for (const id of chunkIds) {
          if (!receipts.has(id)) unknownIds.push(id);
          else if (receipts.get(id)) succeededIds.push(id);
          else failedIds.push(id);
        }
        if (chunkIds.some(id => !receipts.has(id))) {
          notAttemptedIds.push(...ids.slice(index + chunk.length));
          halted = true; errorCode = 'SPACE_API_INCOMPLETE_RECEIPT'; break;
        }
        if (haltBeforeRequest(index + chunk.length)) break;
      }
      return {succeededIds, failedIds, unknownIds, notAttemptedIds, halted, stopped, errorCode,httpStatus,cooldown,
        evidence:'NATIVE_SOFT_DELETE_PER_ID_RECEIPTS', permanentDeletion:false};
    }

    function dispose() { auth = null; expectedIdentity = null; disposed = true; }
    return Object.freeze({inventory, refreshIds, trashBatch, dispose});
  }

  globalThis.LCLTSpaceAPI = Object.freeze({schema:'space-api-client/v1', version:'0.6.4', createClient});
})();
