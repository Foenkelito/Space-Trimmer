'use strict';

(() => {
  const ORIGIN = 'https://chatgpt.com';
  const SESSION_PATH = '/api/auth/session';
  const LIST_PATH = '/backend-api/files/library';
  const TRASH_PATH = '/backend-api/files/library/files/delete-batch';
  const FOLDER_PATH = '/backend-api/files/library/directories/path';
  const FOLDER_LIST_PATH = '/backend-api/files/library/nodes';
  const FOLDER_CREATE_PATH = '/backend-api/files/library/directories';
  const FOLDER_SHARING_PATH = '/backend-api/files/library/sharing-badges';
  const ALLOWED = new Map([[SESSION_PATH, 'GET'], [LIST_PATH, 'POST'], [TRASH_PATH, 'POST'],
    [FOLDER_PATH, 'GET'], [FOLDER_LIST_PATH, 'GET'], [FOLDER_CREATE_PATH, 'POST'], [FOLDER_SHARING_PATH, 'POST']]);
  const FAILURE_FOLDER_NAME = 'Space Trimmer — Failed Trash Moves';
  const FOLDER_VERIFICATION_DELAYS_MS = [0,1000,3000,7000,15000,30000,60000];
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
    let failureFolder; // undefined until verified, null after a complete lookup found none
    const acceptedFolderMoves=new Map();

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

    async function request(path, method, body, token, signal, accountHeader = null, query = '') {
      assertOrigin();
      const allowedMove = method === 'PATCH' && /^\/backend-api\/files\/library\/files\/libfile_[0-9a-f]{32}\/move$/.test(path);
      const shareRead = method === 'GET' && /^\/backend-api\/files\/library\/directories\/(?:libdir_)?[a-f0-9]{32}\/(sharing-state|shares|effective-access)$/i.exec(path);
      const fileRead = method === 'GET' && /^\/backend-api\/files\/library\/files\/libfile_[0-9a-f]{32}(?:\/node)?$/.test(path);
      if (ALLOWED.get(path) !== method && !allowedMove && !shareRead && !fileRead) throw failure('SPACE_API_PATH', 'An unsupported file-service request was blocked.');
      const shareCursor = shareRead && shareRead[1] === 'shares' && /^cursor=[^&=]{1,12288}$/.test(query);
      if (query && (method !== 'GET' || (path !== FOLDER_LIST_PATH && !shareCursor && !(path === FOLDER_PATH && /^directory_id=(?:libdir_)?[a-f0-9]{32}$/i.test(query))))) {
        throw failure('SPACE_API_PATH', 'Unexpected file-service query.');
      }
      if (signal?.aborted) throw failure('SPACE_API_ABORTED', 'The file-service operation was stopped.');
      const controller = new AbortController();
      const abort = () => controller.abort();
      signal?.addEventListener('abort', abort, {once:true});
      const timeout = setTimeout(abort, 45000);
      const url = ORIGIN + path + (query ? `?${query}` : '');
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
      auth = {token:session.accessToken, accountHeader, userId, expiresAtMs:strictTimestamp(session.expires)};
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

    async function pause(signal, delayMs=100) {
      if (signal?.aborted) throw failure('SPACE_API_ABORTED', 'The file-service operation was stopped.');
      await new Promise((resolve, reject) => {
        const abort = () => { clearTimeout(timer); reject(failure('SPACE_API_ABORTED', 'The file-service operation was stopped.')); };
        const timer = setTimeout(() => { signal?.removeEventListener('abort', abort); resolve(); }, delayMs);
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

    async function inventory({signal, onProgress, trashedOnly = false, bindDeferredAccount = false} = {}) {
      const result = await collect({signal, onProgress, trashedOnly});
      if (bindDeferredAccount) {
        // Local partition key only. Never return the raw account/user pair or the token.
        const material = new TextEncoder().encode('space-trimmer/deferred-account/v1\0' + expectedIdentity);
        const digest = new Uint8Array(await globalThis.crypto.subtle.digest('SHA-256', material));
        result.deferredAccountKey = Array.from(digest, byte => byte.toString(16).padStart(2, '0')).join('');
      }
      return result;
    }

    async function refreshIds(ids, {signal, onProgress} = {}) {
      if (!Array.isArray(ids) || ids.some(id => typeof id !== 'string' || !LIBRARY_ID.test(id)) || new Set(ids).size !== ids.length) {
        throw failure('SPACE_API_ALLOWLIST', 'A freshness check requires unique native file identities.');
      }
      return collect({signal, onProgress, requestedIds:[...ids]});
    }

    async function verifyPrivateFolder(folderId, current, signal) {
      const prefix=`/backend-api/files/library/directories/${folderId}`;
      const matchesResource=resource=>resource?.resource_type==='library_folder' && resource.resource_id===folderId;
      const isUser=principal=>principal?.principal_type==='user' && principal.principal_id===current.userId;
      const sharingError=()=>failure('SPACE_API_FAILURE_FOLDER_SHARING', 'Space did not confirm owner-only access to the failed-file folder.');
      const state=await request(`${prefix}/sharing-state`,'GET',undefined,current.token,signal,current.accountHeader);
      if (!matchesResource(state?.resource) || !isUser(state.owner?.principal) ||
          !isUser(state.viewer?.principal) || state.link_access!=='collaborators_only') throw sharingError();
      let cursor=null;
      const seen=new Set();
      for (let page=0;page<20;page++) {
        const query=cursor===null ? '' : new URLSearchParams({cursor}).toString();
        const shares=await request(`${prefix}/shares`,'GET',undefined,current.token,signal,current.accountHeader,query);
        if (!matchesResource(shares?.resource) || !isUser(shares.owner) || !Array.isArray(shares.shares) || shares.shares.length!==0) throw sharingError();
        if (shares.next_cursor==null) {
          const effective=await request(`${prefix}/effective-access`,'GET',undefined,current.token,signal,current.accountHeader);
          if (!matchesResource(effective?.resource) || !isUser(effective.owner) || effective.complete!==true ||
              !Array.isArray(effective.collaborators) || !effective.collaborators.every(entry=>isUser(entry?.principal))) throw sharingError();
          return;
        }
        cursor=shares.next_cursor;
        if (typeof cursor!=='string' || !cursor.length || cursor.length>4096 || seen.has(cursor)) break;
        seen.add(cursor);
        await pause(signal);
      }
      throw sharingError();
    }

    async function findFailureFolder({signal} = {}) {
      failureFolder=undefined;
      const current=await getAuth(signal,true);
      const root=await request(FOLDER_PATH,'GET',undefined,current.token,signal,current.accountHeader);
      const roots=Array.isArray(root?.items) ? root.items.filter(item=>item?.is_root===true) : [];
      if (roots.length!==1 || !DIRECTORY_ID.test(roots[0].id || '')) {
        throw failure('SPACE_API_FAILURE_FOLDER_ROOT', 'Could not verify the root of your Space.');
      }
      const rootId=roots[0].id, candidates=[], seen=new Set();
      let cursor=null;
      for (let page=0;page<100;page++) {
        const query=new URLSearchParams({entry_surface:'spaces',include_hidden_files:'false',include_files:'false',
          include_provider_roots:'false',include_sites:'false',defer_sharing_badges:'false'});
        if (cursor!==null) query.set('cursor',cursor);
        const result=await request(FOLDER_LIST_PATH,'GET',undefined,current.token,signal,current.accountHeader,query.toString());
        if (!Array.isArray(result?.items) || !(result.cursor==null ||
            typeof result.cursor==='string' && result.cursor.length>0 && result.cursor.length<=4096) ||
            (result.cursor==null && result.has_more!==undefined && result.has_more!==false)) {
          throw failure('SPACE_API_FAILURE_FOLDER_LIST', 'Could not verify the Space folder list.');
        }
        for (const item of result.items) {
          if (!object(item) || !['file','directory'].includes(item.kind) || typeof item.id!=='string' || typeof item.name!=='string') {
            throw failure('SPACE_API_FAILURE_FOLDER_LIST', 'Could not verify an item in the Space folder list.');
          }
          if (item.name.trim().toLowerCase()===FAILURE_FOLDER_NAME.toLowerCase()) candidates.push(item);
        }
        if (result.cursor==null) {
          if (!candidates.length) { failureFolder=null;return null; }
          const [folder]=candidates;
          if (candidates.length!==1 || folder.name!==FAILURE_FOLDER_NAME || folder.kind!=='directory' ||
              !DIRECTORY_ID.test(folder.id || '') || folder.id===rootId || folder.is_root===true ||
              (folder.parent_directory_id!=null && folder.parent_directory_id!==rootId) ||
              (folder.access_kind!=null && folder.access_kind!=='owned') || folder.shared_by!=null ||
              folder.direct_share_id!=null || folder.has_opened_shared_membership===true ||
              (folder.library_provider!=null && folder.library_provider!=='native') ||
              (folder.provider!=null && folder.provider!=='native') || folder.trashed_at!=null || folder.saved_entity!=null) {
            throw failure('SPACE_API_FAILURE_FOLDER_IDENTITY', 'The failed-file folder is ambiguous or outside your private Space root.');
          }
          if (folder.access_kind==null || folder.parent_directory_id===undefined) {
            // The folder listing can omit ownership or parent metadata. Ask for the exact path.
            const pathQuery=new URLSearchParams({directory_id:folder.id});
            const lineage=await request(FOLDER_PATH,'GET',undefined,current.token,signal,current.accountHeader,pathQuery.toString());
            const pathItems=lineage?.items;
            const leaf=pathItems?.[1];
            if (!Array.isArray(pathItems) || pathItems.length!==2 ||
                pathItems[0]?.id!==rootId || pathItems[0]?.is_root!==true ||
                leaf?.id!==folder.id || leaf.is_root===true || leaf.access_kind!=='owned' ||
                (leaf.parent_directory_id!=null && leaf.parent_directory_id!==rootId) ||
                (leaf.name!==undefined && leaf.name!==FAILURE_FOLDER_NAME) ||
                leaf.shared_by!=null || leaf.direct_share_id!=null || leaf.has_opened_shared_membership===true ||
                (leaf.is_shared!=null && leaf.is_shared!==false) || leaf.trashed_at!=null ||
                (leaf.library_provider!=null && leaf.library_provider!=='native') ||
                (leaf.provider!=null && leaf.provider!=='native') || leaf.saved_entity!=null) {
              throw failure('SPACE_API_FAILURE_FOLDER_PATH', 'Could not verify the exact failed-file folder as an owned child of your Space root.');
            }
          }
          let isShared=folder.is_shared;
          if (isShared==null) {
            // Space can defer sharing metadata in the folder listing.
            const badges=await request(FOLDER_SHARING_PATH,'POST',{items:[{kind:'directory',id:folder.id}]},
              current.token,signal,current.accountHeader);
            const items=badges?.items;
            if (!Array.isArray(items) || items.length!==1 || items[0]?.kind!=='directory' || items[0]?.id!==folder.id) {
              throw failure('SPACE_API_FAILURE_FOLDER_SHARING', 'Could not verify sharing for the exact failed-file folder.');
            }
            isShared=items[0].is_shared;
          }
          if (isShared==null) {
            // Some listings and badges do not provide a Boolean. Require positive access evidence.
            await verifyPrivateFolder(folder.id,current,signal);
          } else if (isShared!==false) {
            throw failure('SPACE_API_FAILURE_FOLDER_SHARED', 'Space marked the failed-file folder as shared or returned an invalid sharing status.');
          }
          failureFolder=folder.id;
          return failureFolder;
        }
        if (seen.has(result.cursor)) break;
        seen.add(result.cursor);cursor=result.cursor;await pause(signal);
      }
      throw failure('SPACE_API_FAILURE_FOLDER_LIST', 'The Space folder list did not finish.');
    }

    function checkFolderStop(shouldStop) {
      if (shouldStop()!==false) throw failure('SPACE_API_ABORTED', 'Stopped before sending another folder request.');
    }

    async function createFailureFolder({shouldStop=()=>false} = {}) {
      if (failureFolder!==null) throw failure('SPACE_API_FAILURE_FOLDER', 'Verify that the dedicated folder is absent before creating it.');
      checkFolderStop(shouldStop);
      const current=await getAuth(undefined,true);
      checkFolderStop(shouldStop);
      failureFolder=undefined;
      let created;
      try {
        created=await request(FOLDER_CREATE_PATH,'POST',{name:FAILURE_FOLDER_NAME,parent_directory_id:null},current.token,undefined,current.accountHeader);
      } catch (error) {
        if (error.status!==409) {
          error.folderCreateUncertain=error.requestStarted===true;
          throw error;
        }
      }
      try {
        if (created!==undefined && (!object(created) || typeof created.id!=='string' || !DIRECTORY_ID.test(created.id))) {
          throw failure('SPACE_API_FAILURE_FOLDER', 'Space did not return a valid identity for the new folder.');
        }
        let folderId=await findFailureFolder();
        // A successful creation can precede its appearance in the root listing.
        for (let reread=0;created!==undefined && folderId===null && reread<2;reread++) {
          checkFolderStop(shouldStop);
          await pause();
          checkFolderStop(shouldStop);
          folderId=await findFailureFolder();
        }
        if (!folderId || (created!==undefined && created.id!==folderId)) {
          throw failure('SPACE_API_FAILURE_FOLDER', 'Space did not confirm the dedicated folder.');
        }
        return folderId;
      } catch (error) {
        failureFolder=undefined;
        error.folderCreateUncertain=created!==undefined;
        throw error;
      }
    }

    function folderMoveError(error,failureStage,receiptConfirmed) {
      error.folderMoveUncertain=true;
      error.failureStage=failureStage;
      error.httpStatus=Number.isInteger(error.status) && error.status>=100 && error.status<=599 ? error.status : null;
      error.receiptConfirmed=receiptConfirmed;
      return error;
    }

    async function verifyFailedFileMove(record,{signal} = {}) {
      const accepted=acceptedFolderMoves.get(record?.id);
      if (!accepted || accepted.record!==record || accepted.destination!==failureFolder) {
        throw failure('SPACE_API_FAILURE_FOLDER', 'Only a Move accepted in this run can be verified.');
      }
      const {destination}=accepted;
      let failureStage='POST_MOVE_AUTH';
      try {
        const verification=await getAuth(signal,true);
        let detail;
        failureStage='FILE_DETAIL';
        try {
          detail=await request(`/backend-api/files/library/files/${record.id}`,'GET',undefined,verification.token,signal,verification.accountHeader);
        } catch (error) {
          if (error.status!==404) throw error;
          // Space can temporarily return 404 from both exact readers just after a confirmed Move.
          failureStage='NODE_DETAIL';
          let node;
          try {
            node=await request(`/backend-api/files/library/files/${record.id}/node`,'GET',undefined,verification.token,signal,verification.accountHeader);
          } catch (nodeError) {
            if (nodeError.status===404) return false;
            throw nodeError;
          }
          failureStage='LOCATION_VALIDATION';
          if (node?.kind!=='file' || node.trashed_at!==null ||
              (node.file_name!==undefined && node.name!==undefined && node.file_name!==node.name)) {
            throw failure('SPACE_API_FOLDER_MOVE_DESTINATION', 'Space did not return a matching active file record.');
          }
          detail={...node,file_name:node.file_name===undefined ? node.name : node.file_name};
        }
        failureStage='LOCATION_VALIDATION';
        if (detail?.parent_directory_id!==undefined && detail.directory_id!==undefined &&
            detail.parent_directory_id!==detail.directory_id) {
          throw failure('SPACE_API_FOLDER_MOVE_DESTINATION', 'Space returned conflicting locations for the moved file.');
        }
        const {record:after}=normalizeItem(detail?.parent_directory_id===undefined ? detail
          : {...detail,directory_id:detail.parent_directory_id},false);
        if (!after?.supported || after.id!==record.id || after.fileId!==record.fileId ||
            after.fileName!==record.fileName || after.sizeBytes!==record.sizeBytes || after.directoryId!==destination) {
          throw failure('SPACE_API_FOLDER_MOVE_DESTINATION', 'Could not verify the exact file in the destination folder.');
        }
        acceptedFolderMoves.delete(record.id);
        return true;
      } catch (error) {
        throw folderMoveError(error,failureStage,true);
      }
    }

    async function verifyAcceptedFolderMoves(records,{signal} = {}) {
      if (!Array.isArray(records) || records.length>10000) {
        throw failure('SPACE_API_FAILURE_FOLDER', 'Choose at most 10000 accepted folder moves to verify.');
      }
      if (!records.length) return Object.freeze([]);
      const destination=failureFolder,accepted=new Map();
      for (const record of records) {
        const entry=acceptedFolderMoves.get(record?.id);
        if (!destination || !entry || entry.record!==record || entry.destination!==destination || accepted.has(record.id)) {
          throw failure('SPACE_API_FAILURE_FOLDER', 'Only exact Moves accepted in this run and destination can be verified.');
        }
        deleteFields(record);
        accepted.set(record.id,entry);
      }
      const matched=new Set(),observed=new Set(),cursors=new Set();
      const controller=new AbortController(),abort=()=>controller.abort();
      signal?.addEventListener('abort',abort,{once:true});
      if (signal?.aborted) controller.abort();
      const timeout=setTimeout(abort,120000),readSignal=controller.signal;
      let failureStage='POST_MOVE_AUTH';
      try {
        const current=await getAuth(readSignal,true);
        failureStage='FOLDER_PRIVACY';
        await verifyPrivateFolder(destination,current,readSignal);
        let cursor=null,nodes=0,terminal=false;
        failureStage='FOLDER_NODES';
        for (let page=0;page<100;page++) {
          const query=new URLSearchParams({entry_surface:'spaces',parent_directory_id:destination,include_files:'true',include_hidden_files:'false',
            include_saved_entities:'true',include_provider_roots:'false',include_sites:'false',include_folder_counts:'false',include_onedrive:'false',hydrate_folder_thumbnails:'false',defer_sharing_badges:'true'});
          if (cursor!==null) query.set('cursor',cursor);
          const data=await request(FOLDER_LIST_PATH,'GET',undefined,current.token,readSignal,current.accountHeader,query.toString());
          if (!object(data) || !Array.isArray(data.items) || !(data.cursor==null ||
              typeof data.cursor==='string' && data.cursor.length>0 && data.cursor.length<=4096) ||
              (data.has_more!==undefined && (typeof data.has_more!=='boolean' || data.has_more!==(data.cursor!=null))) ||
              ['partial','hiddenPartial','partial_results'].some(key=>data[key]!==undefined && data[key]!==false) ||
              (data.complete!==undefined && data.complete!==true)) {
            throw failure('SPACE_API_FAILURE_FOLDER_LIST', 'Could not verify a complete destination-folder listing.');
          }
          nodes+=data.items.length;
          if (nodes>10000) throw failure('SPACE_API_LIMIT', 'The destination-folder listing exceeded its bounded node limit.');
          for (const row of data.items) {
            if (!object(row) || typeof row.id!=='string' || !row.id || row.id.length>256) {
              throw failure('SPACE_API_FAILURE_FOLDER_LIST', 'Space returned an invalid item in the destination folder.');
            }
            const entry=accepted.get(row.id);
            if (!entry) continue;
            if (observed.has(row.id)) throw failure('SPACE_API_CONFLICT', 'The destination listing repeated an accepted file identity.');
            observed.add(row.id);
            const record=entry.record;
            const hasDirectory=Object.prototype.hasOwnProperty.call(row,'directory_id') && row.directory_id!==undefined;
            const hasParent=Object.prototype.hasOwnProperty.call(row,'parent_directory_id') && row.parent_directory_id!==undefined;
            const name=row.file_name===undefined ? row.name : row.file_name;
            const parent=hasDirectory ? row.directory_id : row.parent_directory_id;
            // Folder membership needs exact identity and location, not invented activity dates.
            if (row.kind!=='file' || row.id!==record.id || !nativeFileId(row.file_id) || row.file_id!==record.fileId ||
                typeof name!=='string' || name!==record.fileName || name.startsWith('.') || row.file_size_bytes!==record.sizeBytes ||
                (row.file_name!==undefined && row.name!==undefined && row.file_name!==row.name) ||
                (!hasDirectory && !hasParent) || (hasDirectory && hasParent && row.directory_id!==row.parent_directory_id) || parent!==destination ||
                row.access_kind!=='owned' || row.trashed_at!==null || row.is_root===true ||
                row.hide_from_file_search===true || (row.hide_from_file_search!=null && typeof row.hide_from_file_search!=='boolean') ||
                row.shared_by!=null || row.direct_share_id!=null || row.has_opened_shared_membership===true ||
                (row.is_shared!=null && row.is_shared!==false) || (row.provider!=null && row.provider!=='native') ||
                (row.library_provider!=null && row.library_provider!=='native') || !['ready','created','failed'].includes(row.state) ||
                NON_FILE_TYPES.has(row.library_artifact_type) || row.saved_entity!=null) {
              throw failure('SPACE_API_FOLDER_MOVE_DESTINATION', 'Space returned conflicting evidence for an accepted file in the destination folder.');
            }
            matched.add(row.id);
          }
          if (data.cursor==null) { terminal=true;break; }
          if (cursors.has(data.cursor)) throw failure('SPACE_API_CONFLICT', 'The destination-folder cursor chain repeated.');
          cursors.add(data.cursor);cursor=data.cursor;
          await pause(readSignal);
        }
        if (!terminal) throw failure('SPACE_API_LIMIT', 'The destination-folder listing exceeded its bounded page limit.');
        failureStage='POST_MOVE_AUTH';
        await getAuth(readSignal,true);
        if (failureFolder!==destination || [...accepted].some(([id,entry])=>acceptedFolderMoves.get(id)!==entry)) {
          throw failure('SPACE_API_FAILURE_FOLDER', 'The accepted folder-move evidence changed while it was being verified.');
        }
        const confirmed=records.filter(record=>matched.has(record.id)).map(record=>record.id);
        for (const id of confirmed) acceptedFolderMoves.delete(id);
        return Object.freeze(confirmed);
      } catch (error) {
        throw folderMoveError(error,failureStage,true);
      } finally {
        clearTimeout(timeout);signal?.removeEventListener('abort',abort);
      }
    }

    async function moveFailedFile(record,{shouldStop=()=>false,signal,deferVerification=false} = {}) {
      const destination=failureFolder;
      if (!destination) throw failure('SPACE_API_FAILURE_FOLDER', 'Verify the dedicated folder before moving files.');
      deleteFields(record); // Same exact owned, visible, active file requirements as Trash.
      if (acceptedFolderMoves.has(record.id)) throw failure('SPACE_API_FAILURE_FOLDER', 'This Move is already awaiting verification.');
      checkFolderStop(shouldStop);
      const refreshed=await refreshIds([record.id],{signal});
      const [before]=refreshed.records;
      if (!before?.supported || before.id!==record.id || before.metadataFingerprint!==record.metadataFingerprint) {
        throw failure('SPACE_API_TARGET_CHANGED', 'The failed file changed before its folder move.');
      }
      if (before.directoryId===destination) return 'already-in-folder';
      checkFolderStop(shouldStop);
      if (await findFailureFolder({signal})!==destination) throw failure('SPACE_API_FAILURE_FOLDER', 'The dedicated folder changed before the move.');
      checkFolderStop(shouldStop);
      const current=await getAuth(signal,true);
      checkFolderStop(shouldStop);
      try {
        const response=await request(`/backend-api/files/library/files/${record.id}/move`,'PATCH',
          {directory_id:destination},current.token,undefined,current.accountHeader);
        if (response?.success!==true) throw failure('SPACE_API_FOLDER_MOVE_RECEIPT', 'Space did not confirm the folder move.');
      } catch (error) {
        throw folderMoveError(error,'PATCH',false);
      }
      acceptedFolderMoves.set(record.id,{record,destination});
      // A confirmed Move stays pending if Stop cancels its read-only verification.
      if (await verifyFailedFileMove(record,{signal})) return 'moved';
      if (deferVerification) return 'accepted';
      try {
        for (const delayMs of FOLDER_VERIFICATION_DELAYS_MS.slice(1)) {
          checkFolderStop(shouldStop);
          await pause(signal,delayMs);
          checkFolderStop(shouldStop);
          if (await verifyFailedFileMove(record,{signal})) return 'moved';
        }
        throw failure('SPACE_API_HTTP', 'Space has not made the moved file visible for verification.',404);
      } catch (error) {
        if (error.folderMoveUncertain) throw error;
        throw folderMoveError(error,'NODE_DETAIL',true);
      }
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

    function dispose() { acceptedFolderMoves.clear(); auth = null; expectedIdentity = null; disposed = true; }
    return Object.freeze({inventory, refreshIds, trashBatch, findFailureFolder, createFailureFolder, verifyFailedFileMove, verifyAcceptedFolderMoves, moveFailedFile, dispose});
  }

  globalThis.LCLTSpaceAPI = Object.freeze({schema:'space-api-client/v1', version:'0.6.5', createClient});
})();
