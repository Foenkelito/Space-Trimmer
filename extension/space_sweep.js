'use strict';

(() => {
  const VERSION = '0.6.5';
  const PANEL_ID = 'local-chatgpt-space-retention-trimmer';
  const JOURNAL_KEY = 'spaceSweepJournal.v1';
  const COOLDOWN_KEYS = ['spaceSweepCooldown.v1.a','spaceSweepCooldown.v1.b'];
  const OPERATION_LOCK = 'local-chatgpt-space-retention-v1';
  const ACTIVE_PHASES = new Set(['RUNNING','REFRESHING','SUBMITTING','VERIFYING','UNKNOWN','JOURNAL_FAILED']);
  const NATIVE_BATCH_SIZE = 25;
  const DEFERRED_ACCOUNT_PATTERN = /^[0-9a-f]{64}$/;
  const DEFERRED_FILE_PATTERN = /^libfile_[0-9a-f]{32}$/;
  const FOLDER_FAILURE_STAGES = new Set(['PATCH','POST_MOVE_AUTH','FILE_DETAIL','NODE_DETAIL','FOLDER_PRIVACY','FOLDER_NODES','LOCATION_VALIDATION']);
  const FOLDER_VERIFICATION_DELAYS_MS = [0,1000,3000,7000,15000,30000,60000];
  const FOLDER_VERIFICATION_INTERVAL_MS = 60000;
  const FOLDER_VERIFICATION_BUDGET_MS = 30*60*1000;
  // Safari can inject the script again into the same isolated extension world.
  const cooldownStateKey=Symbol.for('local-chatgpt-space-retention.cooldown.v1');
  if (!globalThis[cooldownStateKey]) {
    Object.defineProperty(globalThis,cooldownStateKey,{value:{cooldown:null}});
  }
  const sessionState=globalThis[cooldownStateKey];
  let activePanel = null;

  function scopeForUrl(raw) {
    try {
      const url = new URL(raw);
      return url.origin === 'https://chatgpt.com' && !url.username && !url.password && !url.port &&
        url.pathname === '/space' && url.searchParams.getAll('tab').length === 1 && url.searchParams.get('tab') === 'all' &&
        url.searchParams.getAll('entry_point').length <= 1 &&
        (!url.searchParams.has('entry_point') || url.searchParams.get('entry_point') === 'settings') &&
        [...url.searchParams.keys()].every(key => ['tab','entry_point'].includes(key)) && ['', '#main'].includes(url.hash);
    } catch (_) { return false; }
  }

  function errorCode(error) { return /^[A-Z][A-Z0-9_]{0,80}$/.test(error?.code || '') ? error.code : 'SPACE_SWEEP_ERROR'; }
  function copy(value) { return JSON.parse(JSON.stringify(value)); }
  function randomId() { return globalThis.crypto.randomUUID(); }
  function waitFor(ms,signal) {
    return new Promise(resolve=>{
      if (signal?.aborted) { resolve();return; }
      const finish=()=>{
        clearTimeout(timer);
        signal?.removeEventListener('abort',finish);
        resolve();
      };
      const timer=setTimeout(finish,ms);
      signal?.addEventListener('abort',finish,{once:true});
    });
  }
  function needsReview(value) {
    return !!value && (ACTIVE_PHASES.has(value.phase) || value.pendingIds?.length>0 ||
      ['CREATING','UNCERTAIN'].includes(value.folderMoves?.status) || !!value.folderMoves?.pendingId ||
      value.folderMoves?.awaitingVerificationIds?.length>0);
  }

  function validCooldown(value) {
    return value && Number.isSafeInteger(value.notBeforeMs) && value.notBeforeMs>=0 &&
      value.notBeforeMs<=8640000000000000 && Number.isSafeInteger(value.retryAfterMs) && value.retryAfterMs>=0 &&
      ['DELTA_SECONDS','HTTP_DATE'].includes(value.source);
  }

  function rateLimitError(cooldown) {
    const nextStep=cooldown
      ? `Build a fresh preview after ${new Date(cooldown.notBeforeMs).toLocaleString()}.`
      : 'Wait before building a fresh preview. The service supplied no usable retry time.';
    return Object.assign(new Error(`ChatGPT rate-limited the cleanup. ${nextStep}`),{
      code:'SPACE_API_RATE_LIMIT',status:429,cooldown
    });
  }

  function extensionJournal() {
    const api = globalThis.browser ?? globalThis.chrome;
    const keys = [JOURNAL_KEY,`${JOURNAL_KEY}.a`,`${JOURNAL_KEY}.b`];
    async function call(method, argument) {
      if (typeof api?.storage?.local?.[method] !== 'function') throw new Error('Local extension run-log storage is unavailable.');
      if (globalThis.browser?.storage?.local) return api.storage.local[method](argument);
      return new Promise((resolve,reject) => api.storage.local[method](argument,result => {
        if (api.runtime?.lastError) reject(new Error('The local run log could not be saved.')); else resolve(result);
      }));
    }
    function validateReport(value) {
      if (!value || typeof value !== 'object' || Array.isArray(value) || value.schema !== 'space-retention-run/v1' || value.resumeAuthority !== false) {
        throw new Error('The saved Space run log has an unsupported format; preserve it before continuing.');
      }
      return value;
    }
    function parseSlots(stored) {
      const slots = [];
      for (const key of keys) {
        const value = stored?.[key];
        if (value === undefined) continue;
        if (key === JOURNAL_KEY) {
          const report = validateReport(value);
          slots.push({key,revision:0,payload:JSON.stringify(report),report});
          continue;
        }
        if (!value || value.schema !== 'space-retention-slot/v1' || !Number.isSafeInteger(value.revision) || value.revision < 1 || typeof value.payload !== 'string') {
          throw new Error('A saved Space run-log slot is invalid; preserve it before continuing.');
        }
        let report;
        try { report=validateReport(JSON.parse(value.payload)); }
        catch (_) { throw new Error('A saved Space run-log payload is invalid; preserve it before continuing.'); }
        slots.push({key,revision:value.revision,payload:value.payload,report});
      }
      slots.sort((left,right)=>right.revision-left.revision);
      if (slots.length>1 && slots[0].revision===slots[1].revision && slots[0].payload!==slots[1].payload) {
        throw new Error('Saved Space run logs have an ambiguous equal revision; preserve both before continuing.');
      }
      return slots;
    }
    async function readCooldownSlots() {
      const stored=await call('get',COOLDOWN_KEYS);
      return COOLDOWN_KEYS.flatMap(key=>{
        const value=stored?.[key];
        if (value===undefined) return [];
        if (!validCooldown(value)) throw new Error('The saved Space rate-limit cooldown could not be verified.');
        return [{key,value}];
      }).sort((left,right)=>right.value.notBeforeMs-left.value.notBeforeMs);
    }
    async function readSnapshot() {
      const current=parseSlots(await call('get',keys))[0];
      return current ? {revision:current.revision,payload:current.payload,report:current.report} : null;
    }
    const deferredStore={
      async read(accountKey) { return (await readDeferredSlots(accountKey))[0]?.entries ?? []; },
      async update(accountKey,{failedIds=[],succeededIds=[],holdIds=[],releaseIds=[]}) {
        const [current,inactive]=await readDeferredSlots(accountKey);
        const entries=new Map((current?.entries ?? []).map(entry=>[entry.id,entry]));
        for (const id of holdIds) {
          if (!entries.has(id)) throw new Error('A deferred retry is missing from the local list.');
          entries.set(id,{...entries.get(id),unresolved:true});
        }
        for (const id of releaseIds) {
          if (entries.has(id)) entries.set(id,{id});
        }
        for (const id of failedIds) entries.set(id,{id});
        for (const id of succeededIds) entries.delete(id);
        const payload=JSON.stringify([...entries.values()]);
        if (payload===(current?.payload ?? '[]')) return;
        const [first,second]=deferredKeys(accountKey);
        const target=current?.key===first ? second : first;
        const revision=(current?.revision ?? 0)+1;
        const value={revision,payload};
        validateDeferredSlot(target,value);
        if (inactive) await call('remove',target);
        await call('set',{[target]:value});
        const saved=(await readDeferredSlots(accountKey))[0];
        if (saved?.revision!==revision || saved.payload!==payload) throw new Error('The saved deferred list failed readback.');
      }
    };
    function deferredKeys(accountKey) {
      if (!DEFERRED_ACCOUNT_PATTERN.test(accountKey)) throw new Error('The deferred list could not be bound to the current account.');
      return ['a','b'].map(slot=>`spaceSweepDeferred.v1.${accountKey}.${slot}`);
    }
    function validateDeferredSlot(key,value) {
      if (!Number.isSafeInteger(value?.revision) || value.revision<1 || typeof value.payload!=='string') {
        throw new Error('A saved deferred-list slot is invalid.');
      }
      const entries=JSON.parse(value.payload);
      if (!Array.isArray(entries) || entries.some(entry=>typeof entry?.id!=='string' || !DEFERRED_FILE_PATTERN.test(entry.id) ||
        (entry.unresolved!==undefined && entry.unresolved!==true)) ||
        new Set(entries.map(entry=>entry.id)).size!==entries.length) throw new Error('The saved deferred list is invalid.');
      return {key,revision:value.revision,payload:value.payload,entries};
    }
    async function readDeferredSlots(accountKey) {
      const slots=deferredKeys(accountKey),stored=await call('get',slots);
      const values=slots.filter(key=>stored?.[key]!==undefined).map(key=>validateDeferredSlot(key,stored[key]))
        .sort((left,right)=>right.revision-left.revision);
      if (values.length>1 && values[0].revision===values[1].revision && values[0].payload!==values[1].payload) {
        throw new Error('Saved deferred-list slots have conflicting revisions.');
      }
      return values;
    }
    return {
      readSnapshot,deferredStore,
      async readCooldown() { return (await readCooldownSlots())[0]?.value ?? null; },
      async writeCooldown(value) {
        if (!validCooldown(value)) throw new Error('The Space cooldown has an invalid deadline.');
        const [current,inactive]=await readCooldownSlots();
        if (current?.value.notBeforeMs>=value.notBeforeMs) return current.value;
        const target=current?.key===COOLDOWN_KEYS[0] ? COOLDOWN_KEYS[1] : COOLDOWN_KEYS[0];
        if (inactive) await call('remove',target);
        await call('set',{[target]:value});
        const saved=(await readCooldownSlots())[0]?.value;
        if (!saved || saved.notBeforeMs!==value.notBeforeMs || saved.retryAfterMs!==value.retryAfterMs || saved.source!==value.source) {
          throw new Error('The local Space cooldown failed readback verification.');
        }
        return saved;
      },
      async read() { return (await readSnapshot())?.report ?? null; },
      async write(value) {
        const report = validateReport(copy(value));
        const slots = parseSlots(await call('get',keys)), current = slots[0];
        const target = current?.key===keys[1] ? keys[2] : keys[1];
        const revision = (current?.revision ?? 0)+1;
        if (!Number.isSafeInteger(revision)) throw new Error('The Space run-log revision limit was reached.');
        const envelope = {schema:'space-retention-slot/v1',revision,payload:JSON.stringify(report)};
        // Preserve the newest verified record and the legacy key. Safari can
        // reject in-place replacement far below quota, so replace only the
        // inactive slot after removing it; never clear unrelated storage.
        if (slots.some(slot=>slot.key===target)) await call('remove',target);
        await call('set',{[target]:envelope});
        const saved = (await call('get',target))?.[target];
        if (saved?.schema!==envelope.schema || saved.revision!==revision || saved.payload!==envelope.payload) {
          throw new Error('The local Space run-log slot failed exact readback verification.');
        }
      }
    };
  }

  // The runner never resumes a saved plan. Its authority is a fresh immutable
  // in-memory preview plus an explicit Start in this page's closed shadow panel.
  function createRunner({client,journal,settings,now=()=>Date.now(),idFactory=randomId,
      assertScope=()=>{if (!scopeForUrl(globalThis.location.href)) throw new Error('Return to Space → All → Your items.');},
      onChange=()=>{},wait=waitFor,
      deferredStore=journal?.deferredStore,includeDeferred=false,fileFailuresInSpace=false}) {
    const policy = globalThis.LCLTSpacePolicy;
    if (!policy || !client?.inventory || !client?.refreshIds || !client?.trashBatch || !journal?.read || !journal?.write) {
      throw new Error('The Space cleanup modules are incomplete.');
    }
    const config = policy.normalizeSettings(settings);
    const failureRecheckDelays = [0,1000,3000,7000],failureRecheckBudgetMs=30000;
    let phase='IDLE',plan=null,initial=null,previous=null,runId=null,stopRequested=false,controller=null,running=false;
    let completed=[],failed=[],notAttempted=[],additional=[],batches=0,nativeRequests=0,lastReceipt=null,pending=[],failure=null,finalAssessment=null,failureRecheck=null;
    let previousSnapshot=null,initialById=new Map(),fixedProtection=new Set();
    let deferredAccountKey=null,deferredSnapshot=null,retryTargets=new Set(),deferredFailureCount=0;
    let folderMoves=null,folderVerificationAcknowledged=false;
    const protectedMap = new Map();
    let reviewRevision=0,rateLimit=null;
    function report() {
      return copy({schema:'space-retention-run/v1',version:VERSION,runId,phase,settings:config,
        resumeAuthority:false,permanentDeletion:false,activityRule:'Maximum available creation, upload, modification, processing and last-opened timestamp',
        plannedAt:plan ? new Date(plan.createdAtMs).toISOString() : null,inventoryCount:plan?.inventoryCount ?? null,
        protectedIds:plan?.protectedIds ?? [],ageProtectedCount:plan?.ageProtectedIds.length ?? 0,
        plannedTargetCount:plan?.targets.length ?? null,runTargetCount:plan?.runTargets.length ?? null,
        eligibleTargetCount:plan?.eligibleTargetIds.length ?? null,
        excludedIds:plan?.excludedIds ?? [],reviewRevision,succeededIds:completed,failedIds:failed,
        deferredFailureCount,deferredRetainedCount:plan?.deferredIds.length ?? 0,includeDeferred,fileFailuresInSpace,folderVerificationAcknowledged,folderMoves,
        additionalProtectedIds:additional.filter(record=>!fixedProtection.has(record.id)).map(record=>record.id),
        batches,nativeRequests,pendingIds:pending,notAttemptedIds:notAttempted,lastReceipt,errorCode:failure,
        coverage:initial?.coverage ? {complete:initial.coverage.complete,canCleanAll:initial.coverage.canCleanAll,
          unsupportedCount:initial.coverage.unsupportedCount,unsupportedFiles:initial.coverage.unsupportedRecords?.map(record=>({id:record.id,reasons:record.unsupportedReasons}))} : null,
        completionVerified:phase==='COMPLETED',finalActiveCount:finalAssessment?.activeCount ?? null,
        finalProtectedPresent:finalAssessment?.protectedPresent ?? null,
        remainingPlannedTargets:finalAssessment?.remainingIds ?? null,
        newArrivalIds:finalAssessment?.newArrivalIds ?? [],
        verification:finalAssessment,failureRecheck,rateLimit,updatedAt:new Date(now()).toISOString()});
    }
    function notify(detail={}) { onChange({phase,report:report(),plan,...detail}); }
    function setExclusions(ids) {
      assertScope();
      if (running || phase!=='PREVIEW' || !plan) throw new Error('Exclusions can change only while reviewing a fresh preview.');
      plan=policy.withExclusions(plan,ids);fixedProtection=new Set([...plan.protectedIds,...plan.excludedIds,...plan.deferredIds]);reviewRevision++;notify();
      return plan;
    }
    function setPhase(next,detail={}) { phase=next;notify(detail); }
    function readOptions() { controller=new AbortController(); return {signal:controller.signal,onProgress:progress=>notify({progress})}; }
    function check() { assertScope(); if (stopRequested) { const e=new Error('Stopped.');e.code='SPACE_SWEEP_STOPPED';throw e; } }
    function deferredError(error) {
      return Object.assign(new Error('The local deferred list could not be verified. No further files will be submitted. Build a fresh preview.'),{
        code:'SPACE_SWEEP_DEFERRED_LIST',cause:error
      });
    }
    async function readDeferred() {
      if (!deferredStore) return [];
      try {
        if (!DEFERRED_ACCOUNT_PATTERN.test(deferredAccountKey)) throw new Error('The current account could not be identified.');
        return await deferredStore.read(deferredAccountKey);
      } catch (error) { throw deferredError(error); }
    }
    async function updateDeferred({failedIds=[],succeededIds=[],holdIds=[],releaseIds=[]}={}) {
      if (!deferredStore) return;
      const completedRetries=succeededIds.filter(id=>retryTargets.has(id));
      const unsubmittedRetries=releaseIds.filter(id=>retryTargets.has(id));
      if (!failedIds.length && !completedRetries.length && !holdIds.length && !unsubmittedRetries.length) return;
      try {
        await deferredStore.update(deferredAccountKey,{failedIds,succeededIds:completedRetries,holdIds,releaseIds:unsubmittedRetries});
        deferredFailureCount+=failedIds.length;
      } catch (error) { throw deferredError(error); }
    }
    async function save() {
      try { await journal.write(report()); }
      catch (_) { failure='SPACE_SWEEP_JOURNAL';setPhase('JOURNAL_FAILED');throw Object.assign(new Error('Run log could not be verified. No further files will be submitted.'),{code:'SPACE_SWEEP_JOURNAL'}); }
    }
    async function finish(terminalPhase) {
      setPhase(terminalPhase);await save();
      if (!fileFailuresInSpace || !failed.length || !['BATCH_LIMIT','COMPLETED_WITH_PROTECTIONS'].includes(terminalPhase)) return report();
      const candidates=failed.filter(id=>!protectedMap.has(id));
      if (!candidates.length) return report();
      folderMoves={status:'CHECKING',folderId:null,movedIds:[],alreadyFiledIds:[],pendingId:null,awaitingVerificationIds:[],errorCode:null,
        verificationRounds:0,verificationChecks:0,failureStage:null,httpStatus:null,receiptConfirmed:false};
      try {
        check();notify();
        const found=await client.findFailureFolder(readOptions());controller=null;check();
        if (!found) {
          // Persist creation intent before the request. Saved reports are
          // evidence only and never resume an interrupted folder operation.
          folderMoves.status='CREATING';await save();check();notify();
        }
        folderMoves.folderId=found || await client.createFailureFolder({shouldStop:()=>stopRequested});
        check();
        for (const id of candidates) {
          folderMoves.status='MOVING';folderMoves.pendingId=id;await save();check();notify();
          controller=new AbortController();
          const outcome=await client.moveFailedFile(initialById.get(id),{shouldStop:()=>stopRequested,signal:controller.signal,
            deferVerification:folderVerificationAcknowledged});
          controller=null;
          if (outcome==='moved') folderMoves.movedIds.push(id);
          else if (outcome==='already-in-folder') folderMoves.alreadyFiledIds.push(id);
          else if (outcome==='accepted') {
            if (!folderVerificationAcknowledged || typeof client.verifyAcceptedFolderMoves!=='function') {
              throw Object.assign(new Error('Folder verification continuation was not authorized or is unavailable.'),{
                code:'SPACE_SWEEP_FOLDER_VERIFY_ACK',folderMoveUncertain:true,receiptConfirmed:true});
            }
            folderMoves.awaitingVerificationIds.push(id);folderMoves.receiptConfirmed=true;
            // First preserve the accepted result with its original pending intent.
            // A failed second write must still leave a durable unresolved record.
            await save();
          }
          else throw new Error('Unrecognized folder move result.');
          folderMoves.pendingId=null;
          await save();
          check();
        }
        if (folderMoves.awaitingVerificationIds.length) await verifyAcceptedFolderMoves();
        folderMoves.status='COMPLETED';
      } catch (error) {
        if (phase==='JOURNAL_FAILED') throw error;
        if (error?.status===429) {
          try { await recordRateLimit(error.cooldown); } catch (storageError) { error=storageError; }
        }
        if (!error?.folderMoveUncertain) folderMoves.pendingId=null;
        folderMoves.status=folderMoves.pendingId || folderMoves.awaitingVerificationIds.length || error?.folderCreateUncertain ? 'UNCERTAIN' : stopRequested ? 'STOPPED' : 'BLOCKED';
        folderMoves.errorCode=errorCode(error);
        folderMoves.failureStage=FOLDER_FAILURE_STAGES.has(error?.failureStage) ? error.failureStage : null;
        const status=error?.httpStatus ?? error?.status;
        folderMoves.httpStatus=Number.isInteger(status) && status>=100 && status<=599 ? status : null;
        folderMoves.receiptConfirmed=error?.receiptConfirmed===true ||
          (!folderMoves.pendingId && folderMoves.awaitingVerificationIds.length>0);
      } finally { controller=null; }
      await save();return report();
    }
    async function verifyAcceptedFolderMoves() {
      let expired=false;
      const startedAt=now();
      const verification=new AbortController();
      controller=verification;
      const {signal}=verification;
      const deadline=setTimeout(()=>{expired=true;verification.abort();},FOLDER_VERIFICATION_BUDGET_MS);
      function checkVerification() {
        check();
        if (expired || now()-startedAt>=FOLDER_VERIFICATION_BUDGET_MS) {
          throw Object.assign(new Error('The folder verification deadline was reached.'),{code:'SPACE_SWEEP_FOLDER_VERIFY_TIMEOUT'});
        }
      }
      try {
        while (folderMoves.awaitingVerificationIds.length) {
          checkVerification();
          const round=folderMoves.verificationRounds;
          const delay=Math.min(FOLDER_VERIFICATION_DELAYS_MS[round] ?? FOLDER_VERIFICATION_INTERVAL_MS,
            FOLDER_VERIFICATION_BUDGET_MS-(now()-startedAt));
          if (delay) {
            folderMoves.status='WAITING';await save();checkVerification();notify({folderVerificationDelayMs:delay});
            await wait(delay,signal);
          }
          checkVerification();folderMoves.status='VERIFYING';folderMoves.verificationRounds=round+1;
          await save();checkVerification();notify();checkVerification();
          const awaiting=new Set(folderMoves.awaitingVerificationIds);
          let confirmedIds;
          folderMoves.verificationChecks++;
          try {
            confirmedIds=await client.verifyAcceptedFolderMoves([...awaiting].map(id=>initialById.get(id)),{signal});
          } catch (error) {
            if (error?.status===429) throw error;
            checkVerification();
            if (!transientFailureRead(error)) throw error;
            continue;
          }
          checkVerification();
          if (!Array.isArray(confirmedIds) || confirmedIds.length!==new Set(confirmedIds).size ||
              confirmedIds.some(id=>!awaiting.has(id))) {
            throw Object.assign(new Error('The folder verification result was not recognized.'),{code:'SPACE_SWEEP_FOLDER_VERIFY_RESULT'});
          }
          if (confirmedIds.length) {
            const confirmed=new Set(confirmedIds);
            folderMoves.movedIds.push(...confirmedIds);
            folderMoves.awaitingVerificationIds=folderMoves.awaitingVerificationIds.filter(id=>!confirmed.has(id));
            await save();notify();
          }
        }
      } finally { clearTimeout(deadline);controller=null; }
    }
    function requireCoverage(result) {
      if (result?.coverage?.complete !== true || result.coverage.canCleanAll !== true) {
        const e = new Error('Some stored files could not be validated. Cleanup is blocked; download the report.');
        e.code='SPACE_SWEEP_UNSUPPORTED_FILES';throw e;
      }
    }
    function cooldownFailure(error,cooldown) {
      const details=cooldown ? ` Build a fresh preview after ${new Date(cooldown.notBeforeMs).toLocaleString()}.` : '';
      return Object.assign(new Error(`The local Space cooldown could not be verified. No further files will be submitted.${details}`),{
        code:'SPACE_SWEEP_JOURNAL',cause:error
      });
    }
    async function assertCooldownElapsed(previousReport) {
      let saved;
      try { saved=await journal.readCooldown?.(); } catch (error) { throw cooldownFailure(error,sessionState.cooldown); }
      const latest=previousReport?.rateLimit?.cooldown;
      const cooldown=[saved,latest,sessionState.cooldown,rateLimit?.cooldown].filter(validCooldown)
        .reduce((furthest,value)=>value.notBeforeMs>(furthest?.notBeforeMs ?? 0) ? value : furthest,null);
      if (cooldown?.notBeforeMs>now()) {
        rateLimit={httpStatus:429,cooldown};
        throw rateLimitError(cooldown);
      }
      rateLimit=null;
    }
    async function recordRateLimit(value) {
      let cooldown=validCooldown(value) ? {notBeforeMs:value.notBeforeMs,retryAfterMs:value.retryAfterMs,source:value.source} : null;
      rateLimit={httpStatus:429,cooldown};
      if (cooldown?.notBeforeMs>Math.max(sessionState.cooldown?.notBeforeMs ?? 0,now())) sessionState.cooldown=cooldown;
      if (cooldown?.notBeforeMs>now() && journal.writeCooldown) {
        try {
          cooldown=await journal.writeCooldown(cooldown);
          rateLimit={httpStatus:429,cooldown};
        } catch (error) { throw cooldownFailure(error,cooldown); }
      }
      return rateLimitError(cooldown);
    }
    function transientFailureRead(error) {
      return ['SPACE_API_NETWORK','SPACE_API_ABORTED'].includes(error?.code) ||
        (error?.code==='SPACE_API_HTTP' && Number.isInteger(error.status) && (error.status===408 || error.status>=500 && error.status<=599));
    }
    async function recheckFailedTargets(nativeFailedIds) {
      let confirmedFailedIds=[],uncertainFailedIds=nativeFailedIds,expired=false;
      const startedAt=now();
      const deadline=setTimeout(()=>{expired=true;controller?.abort();},failureRecheckBudgetMs);
      function checkRecheck() {
        check();
        if (expired || now()-startedAt>=failureRecheckBudgetMs) {
          expired=true;throw new Error('Failure recheck deadline reached.');
        }
      }
      try {
        for (let attempt=0;attempt<failureRecheckDelays.length;attempt++) {
          const delay=failureRecheckDelays[attempt];
          if (delay) {
            failureRecheck.status='WAITING';
            notify({failureRecheckDelayMs:delay});
            for (let remaining=delay;remaining>0;) {
              checkRecheck();
              const slice=Math.min(remaining,250);await wait(slice);remaining-=slice;
            }
          }
          checkRecheck();
          failureRecheck.status='CHECKING';notify({failureRecheckAttempt:attempt+1});
          try {
            checkRecheck();failureRecheck.checks++;
            const recheckIds=[...new Set([...protectedMap.keys(),...nativeFailedIds])];
            const rechecked=await client.refreshIds(recheckIds,readOptions());controller=null;checkRecheck();requireCoverage(rechecked);
            const reassessment=policy.validateTargetRefresh({plan,batchIds:nativeFailedIds,records:rechecked.records,
              witness:rechecked.witness,additionalProtectedRecords:[...protectedMap.values()]});
            if (reassessment.errors.some(error=>error.code!=='CANDIDATE_ID_MISSING_WITHOUT_RECEIPT')) {
              throw new Error('Protected file presence could not be verified after a failure receipt.');
            }
            // Classify from one coherent read, never a union of sightings from
            // different passes. Raw native-unknown IDs are not part of this check.
            const missing=new Set(reassessment.missingCandidateIds);
            confirmedFailedIds=nativeFailedIds.filter(id=>!missing.has(id));
            uncertainFailedIds=nativeFailedIds.filter(id=>missing.has(id));
            for (const record of reassessment.protectedRecords) protectedMap.set(record.id,record);
            additional=[...protectedMap.values()];
            failureRecheck.lastMissingCount=uncertainFailedIds.length;
            failureRecheck.status=uncertainFailedIds.length?'EXHAUSTED_MISSING':'CONFIRMED_ACTIVE';
            if (!uncertainFailedIds.length) break;
          } catch (error) {
            controller=null;confirmedFailedIds=[];uncertainFailedIds=nativeFailedIds;
            if (error?.status===429) {
              failureRecheck.status='RATE_LIMITED';
              return {confirmedFailedIds,uncertainFailedIds,rateLimitError:error};
            }
            const retryable=transientFailureRead(error);
            if (retryable) failureRecheck.retryableReadErrors++;
            failureRecheck.status=stopRequested?'STOPPED':expired?'DEADLINE_EXCEEDED':retryable?'READ_RETRIES_EXHAUSTED':'INVALID_EVIDENCE';
            if (stopRequested || expired || !retryable) break;
          } finally { controller=null; }
        }
      } catch (_) {
        confirmedFailedIds=[];uncertainFailedIds=nativeFailedIds;
        failureRecheck.status=stopRequested?'STOPPED':expired?'DEADLINE_EXCEEDED':'RECHECK_ABORTED';
      } finally { clearTimeout(deadline);controller=null; }
      return {confirmedFailedIds,uncertainFailedIds};
    }
    async function readRunSnapshot() {
      if (journal.readSnapshot) return journal.readSnapshot();
      const report=await journal.read();
      return report ? {revision:null,payload:JSON.stringify(report),report} : null;
    }
    async function preview(preservedIds=new Set()) {
      if (running || phase==='SCANNING') throw new Error('An operation is already in progress.');
      assertScope();stopRequested=false;failure=null;plan=null;initial=null;finalAssessment=null;
      runId=null;completed=[];failed=[];notAttempted=[];additional=[];pending=[];batches=0;nativeRequests=0;lastReceipt=null;failureRecheck=null;
      deferredAccountKey=null;deferredSnapshot=null;retryTargets=new Set();deferredFailureCount=0;
      folderMoves=null;folderVerificationAcknowledged=false;
      reviewRevision=0;setPhase('SCANNING');
      try {
        previousSnapshot=await readRunSnapshot();
        previous=previousSnapshot?.report ?? null;
        await assertCooldownElapsed(previous);
        check();
        if (previous && (previous.schema!=='space-retention-run/v1' || previous.resumeAuthority!==false)) throw new Error('The saved run log has an unsupported format.');
        initial=await client.inventory({...readOptions(),bindDeferredAccount:!!deferredStore});check();requireCoverage(initial);
        deferredAccountKey=initial.deferredAccountKey ?? null;
        const savedDeferred=await readDeferred();
        check();deferredSnapshot=JSON.stringify(savedDeferred);
        const activeIds=new Set(initial.records.map(record=>record.id));
        const deferredFiles=savedDeferred.filter(entry=>activeIds.has(entry.id));
        let proposed=policy.planRetention({records:initial.records,witness:initial.witness,settings:config,nowMs:now(),deferredFiles,includeDeferred});
        if (preservedIds.size) {
          const exclusions=proposed.eligibleTargetIds.filter(id=>preservedIds.has(id));
          if (exclusions.length) proposed=policy.withExclusions(proposed,exclusions);
        }
        if (fileFailuresInSpace && !proposed.noTargets) {
          // Catch a folder verification failure before the user authorizes a Trash request.
          await client.findFailureFolder(readOptions());check();
        }
        plan=proposed;
        initialById=new Map(initial.records.map(record=>[record.id,record]));
        fixedProtection=new Set([...plan.protectedIds,...plan.excludedIds,...plan.deferredIds]);
        setPhase('PREVIEW',{previousNeedsReview:needsReview(previous)});
        return plan;
      } catch (error) {
        if (error?.status===429 && error.code!=='SPACE_API_RATE_LIMIT') {
          try { error=await recordRateLimit(error.cooldown); } catch (storageError) { error=storageError; }
        }
        failure=errorCode(error);setPhase(stopRequested?'STOPPED':'BLOCKED');throw error;
      } finally { controller=null; }
    }
    async function run({acknowledgePrevious=false,acknowledgeDeferredFolderVerification=false}={}) {
      if (!plan || plan.noTargets || phase!=='PREVIEW' || running) throw new Error('Build and review a fresh preview first.');
      if (typeof acknowledgeDeferredFolderVerification!=='boolean') throw new Error('Folder verification authorization must be a Boolean.');
      assertScope();
      if (now()-plan.createdAtMs > 15*60*1000) throw new Error('This preview expired. Build a new inventory.');
      running=true;stopRequested=false;notify();
      try {
        const latest=await readRunSnapshot();
        check();
        if (latest?.revision!==previousSnapshot?.revision || latest?.payload!==previousSnapshot?.payload) {
          plan=null;
          failure='SPACE_SWEEP_JOURNAL_CHANGED';
          setPhase('BLOCKED');
          throw Object.assign(new Error('The saved run log changed after preview. Review the latest saved run log, then build and confirm a fresh preview.'),{code:failure});
        }
        await assertCooldownElapsed(latest?.report);
        check();
        const currentDeferred=await readDeferred();
        check();
        if (JSON.stringify(currentDeferred)!==deferredSnapshot) {
          plan=null;failure='SPACE_SWEEP_DEFERRED_LIST_CHANGED';setPhase('BLOCKED');
          throw Object.assign(new Error('The saved deferred list changed after preview. Build and confirm a fresh preview.'),{code:failure});
        }
        if (needsReview(previous) && !acknowledgePrevious) throw new Error('Review the previous interrupted run and acknowledge it before starting a fresh plan.');
        folderVerificationAcknowledged=fileFailuresInSpace && acknowledgeDeferredFolderVerification;
      } catch (error) {
        running=false;
        if (stopRequested) setPhase('STOPPED');
        else if (error?.code==='SPACE_SWEEP_DEFERRED_LIST') { plan=null;failure=errorCode(error);setPhase('BLOCKED'); }
        else if (error?.status===429) { failure=errorCode(error);setPhase('BLOCKED'); }
        else notify();
        throw error;
      }
      runId=idFactory();completed=[];failed=[];notAttempted=[];additional=[];batches=0;nativeRequests=0;pending=[];lastReceipt=null;failure=null;failureRecheck=null;
      let lastSentBatch=-1;
      const trackedIds=new Set(plan.deferredFiles.map(entry=>entry.id));
      retryTargets=new Set(plan.runTargetIds.filter(id=>trackedIds.has(id)));
      protectedMap.clear();[...plan.protectedRecords,...plan.excludedRecords].forEach(record=>protectedMap.set(record.id,record));
      setPhase('RUNNING');
      try {
        await save();
        for (let offset=0;offset<plan.runTargets.length;) {
          check();
          const logicalBatch=Math.floor(offset/config.batchSize);
          const logicalEnd=Math.min(plan.runTargets.length,(logicalBatch+1)*config.batchSize);
          if (config.pauseMs && lastSentBatch>=0 && logicalBatch>lastSentBatch && offset%config.batchSize===0) {
            await wait(config.pauseMs);check();
          }
          // Consume positions from the authorized shortlist. A rejected file
          // never creates a slot for another candidate.
          const end=Math.min(logicalEnd,offset+NATIVE_BATCH_SIZE);
          const candidates=plan.runTargets.slice(offset,end);
          offset=end;
          setPhase('REFRESHING');
          const requestedIds=[...new Set([...protectedMap.keys(),...candidates.map(record=>record.id)])];
          const current=await client.refreshIds(requestedIds,readOptions());controller=null;check();requireCoverage(current);
          const candidateSet=new Set(candidates.map(record=>record.id));
          for (const record of current.records) {
            if (candidateSet.has(record.id) && record.metadataFingerprint!==initialById.get(record.id)?.metadataFingerprint) {
              protectedMap.set(record.id,policy.normalizeRecord(record));
            }
          }
          additional=[...protectedMap.values()];
          const assessment=policy.validateTargetRefresh({plan,batchIds:candidates.map(record=>record.id),records:current.records,
            witness:current.witness,additionalProtectedRecords:additional});
          if (assessment.requiresReconciliation) throw Object.assign(new Error('Files changed or disappeared during cleanup. Review a fresh inventory.'),{code:'SPACE_SWEEP_RECONCILIATION'});
          for (const record of assessment.protectedRecords) protectedMap.set(record.id,record);
          additional=[...protectedMap.values()];
          const safeIds=assessment.safeBatchIds;
          if (!safeIds.length) { notify();continue; }
          const raw=new Map(current.records.map(record=>[record.id,record]));
          const targets=safeIds.map(id=>raw.get(id));
          if (targets.some(record=>!record)) throw new Error('The refreshed batch did not cover every target.');
          check();
          const heldRetries=safeIds.filter(id=>retryTargets.has(id));
          // A tab can close after a request is sent. Persist holds for retried
          // identities before submitting; only exact settled results clear them.
          await updateDeferred({holdIds:heldRetries});
          pending=safeIds;setPhase('SUBMITTING');
          try { await save();check(); }
          catch (error) {
            notAttempted.push(...safeIds);pending=[];
            await updateDeferred({releaseIds:heldRetries});
            throw error;
          }
          // Stop does not abort a sent mutation. The adapter checks again after authentication.
          controller=null;
          let receipt;
          try {
            receipt=await client.trashBatch(targets,{shouldStop:()=>stopRequested});
            lastReceipt=policy.reconcileReceipt({submittedIds:safeIds,receipt});
          } catch (_) {
            failure='SPACE_SWEEP_UNKNOWN_RECEIPT';setPhase('UNKNOWN');await save();return report();
          }
          completed.push(...lastReceipt.succeededIds);
          notAttempted.push(...lastReceipt.notAttemptedIds);
          if (lastReceipt.submittedCount>0) {
            nativeRequests++;
            if (logicalBatch!==lastSentBatch) batches++;
            lastSentBatch=logicalBatch;
          }
          const nativeFailedIds=[...lastReceipt.failedIds],nativeUnknownIds=[...lastReceipt.unknownIds];
          if (receipt.httpStatus===429) {
            pending=[...nativeUnknownIds,...nativeFailedIds];
            lastReceipt=policy.reconcileReceipt({submittedIds:safeIds,receipt:{succeededIds:lastReceipt.succeededIds,
              notAttemptedIds:lastReceipt.notAttemptedIds,unknownIds:pending}});
            failure=errorCode(await recordRateLimit(receipt.cooldown));
            await updateDeferred({succeededIds:lastReceipt.succeededIds,releaseIds:lastReceipt.notAttemptedIds});
            setPhase(pending.length?'UNKNOWN':'BLOCKED');await save();return report();
          }
          pending=[...nativeUnknownIds,...nativeFailedIds];
          await updateDeferred({succeededIds:lastReceipt.succeededIds,releaseIds:lastReceipt.notAttemptedIds});
          if (nativeFailedIds.length) {
            // A native false receipt does not prove that the file stayed active.
            // Keep these identities durably pending until a fresh exact-ID read
            // confirms them; never retry this or any other mutation here.
            failureRecheck={normalizedFailedCount:nativeFailedIds.length,normalizedUnknownCount:nativeUnknownIds.length,
              checks:0,maximumChecks:failureRecheckDelays.length,deadlineMs:failureRecheckBudgetMs,
              retryableReadErrors:0,lastMissingCount:null,status:'PENDING'};
            setPhase('REFRESHING');await save();
            const rechecked=await recheckFailedTargets(nativeFailedIds);
            const {confirmedFailedIds,uncertainFailedIds}=rechecked;
            lastReceipt=policy.reconcileReceipt({submittedIds:safeIds,receipt:{succeededIds:lastReceipt.succeededIds,
              failedIds:confirmedFailedIds,notAttemptedIds:lastReceipt.notAttemptedIds,unknownIds:[...nativeUnknownIds,...uncertainFailedIds]}});
            failed.push(...confirmedFailedIds);pending=lastReceipt.unknownIds;
            await updateDeferred({failedIds:confirmedFailedIds});
            if (uncertainFailedIds.length) {
              failure=rechecked.rateLimitError
                ? errorCode(await recordRateLimit(rechecked.rateLimitError.cooldown))
                : 'SPACE_SWEEP_FAILURE_RECHECK';
              setPhase('UNKNOWN');await save();return report();
            }
          } else pending=lastReceipt.unknownIds;
          if (pending.length || (!receipt.stopped && (!lastReceipt.canContinue || receipt.halted))) {
            failure=receipt.errorCode || 'SPACE_SWEEP_UNKNOWN_RECEIPT';setPhase(pending.length?'UNKNOWN':'BLOCKED');await save();return report();
          }
          setPhase(stopRequested || receipt.stopped?'STOPPED':'RUNNING');await save();
          if (stopRequested || receipt.stopped) {
            if (phase!=='STOPPED') { setPhase('STOPPED');await save(); }
            return report();
          }
        }
        check();
        if (plan.runTargets.length<plan.targets.length) return await finish('BATCH_LIMIT');
        setPhase('VERIFYING');await save();
        const final=await client.inventory(readOptions());controller=null;check();requireCoverage(final);
        const assessment=policy.validateBatch({plan,currentRecords:final.records,currentWitness:final.witness,
          completedIds:completed,deferredIds:failed,additionalProtectedIds:additional.map(record=>record.id)});
        const originalIds=new Set(plan.inventoryRecords.map(record=>record.id));
        const finalIds=new Set(final.records.map(record=>record.id));
        const finalById=new Map(final.records.map(record=>[record.id,record]));
        const protectedActivityRegressions=[...protectedMap.values()].filter(record=>finalById.has(record.id) &&
          policy.latestActivity(finalById.get(record.id))<record.latestActivityMs).map(record=>record.id);
        finalAssessment={activeCount:final.records.length,protectedPresent:assessment.missingProtectedIds.length===0,
          remainingIds:assessment.remainingIds,newArrivalIds:final.records.filter(record=>!originalIds.has(record.id)).map(record=>record.id),
          missingProtectedIds:assessment.missingProtectedIds,completedStillPresentIds:assessment.completedStillPresentIds,
          protectedActivityRegressions,requiresReconciliation:assessment.requiresReconciliation || protectedActivityRegressions.length>0,exceptions:assessment.exceptions,
          exactRetainedCount:final.records.length===Math.min(config.keepCount,plan.inventoryCount)};
        const exact=assessment.finished && !finalAssessment.requiresReconciliation && finalAssessment.exactRetainedCount &&
          failed.length===0 && !additional.some(record=>!plan.protectedIds.includes(record.id)) && finalAssessment.newArrivalIds.length===0;
        return await finish(exact?'COMPLETED':finalAssessment.requiresReconciliation?'RECONCILIATION_REQUIRED':'COMPLETED_WITH_PROTECTIONS');
      } catch (error) {
        if (error?.status===429 && error.code!=='SPACE_API_RATE_LIMIT') {
          try { error=await recordRateLimit(error.cooldown); } catch (storageError) { error=storageError; }
        }
        failure=errorCode(error);
        if (phase!=='JOURNAL_FAILED') setPhase(pending.length?'UNKNOWN':stopRequested?'STOPPED':'BLOCKED');
        try { await save(); } catch (_) { /* Preserve the last verified pending log. */ }
        if (!stopRequested) throw error;
        return report();
      } finally { running=false;controller=null;notify(); }
    }
    function stop() { stopRequested=true;if (phase!=='SUBMITTING') controller?.abort();notify({stopping:true}); }
    function dispose() { if (running || phase==='SCANNING') throw new Error('Stop the current operation before closing.');client.dispose?.(); }
    return Object.freeze({preview,run,stop,dispose,report,setExclusions,getPlan:()=>plan,isRunning:()=>running || phase==='SCANNING',previousNeedsReview:()=>needsReview(previous),previousReport:()=>previous ? copy(previous) : null});
  }

  function start(options={}) {
    if (!scopeForUrl(globalThis.location.href)) throw new Error('Open Space → All → Your items to keep the newest files across folders.');
    if (activePanel || document.getElementById(PANEL_ID) || document.getElementById('local-chatgpt-space-age-trimmer')) throw new Error('Close the existing Space trimmer panel first.');
    const {retentionMode,...input}=options;
    if (retentionMode!==undefined && retentionMode!=='KEEP_NEWEST') throw new Error('Unsupported retention mode.');
    const policy=globalThis.LCLTSpacePolicy;
    const settings=policy.normalizeSettings({...policy.FIRST_RUN_SETTINGS,...input});
    const previousFocus=document.activeElement;
    const host=document.createElement('div');host.id=PANEL_ID;
    host.style.cssText='position:fixed;inset:20px 20px auto auto;z-index:2147483647;width:min(440px,calc(100vw - 32px));max-height:calc(100vh - 40px);color-scheme:light;';
    const root=host.attachShadow({mode:'closed'});
    root.innerHTML=`<style>
      :host{all:initial;color-scheme:light;--paper:#fffefa;--surface:#f6f7f3;--ink:#192b29;--muted:#63716d;--line:#e1e7e0;--teal:#0f766e;--teal-soft:#e9f3ef;--red:#ab4136;--red-soft:#fcf0eb}
      *{box-sizing:border-box}button,input,summary{font:inherit}button,input{-webkit-tap-highlight-color:transparent}button{cursor:pointer}button:disabled{cursor:default}
      .shell{display:grid;grid-template-rows:auto minmax(0,1fr) auto;max-height:calc(100vh - 40px);overflow:hidden;background:var(--paper);color:var(--ink);border:1px solid #d9e2d8;border-radius:20px;box-shadow:0 22px 80px #122d252b,0 3px 14px #122d2514;font:13px/1.5 -apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;text-align:left;-webkit-font-smoothing:antialiased}
      .head{display:flex;align-items:center;gap:11px;padding:18px 20px;border-bottom:1px solid var(--line)}.mark{width:34px;height:34px;flex:none}.brand{font-size:14px;font-weight:700;letter-spacing:-.3px}.brand small{display:block;color:var(--muted);font-size:10px;font-weight:500;letter-spacing:.03em;margin-top:1px}.head-actions{display:flex;align-items:center;gap:10px;margin-left:auto}.badge{display:inline-flex;align-items:center;gap:5px;color:var(--teal);background:var(--teal-soft);border:1px solid #d8e8df;border-radius:20px;padding:3px 8px;font-size:10px;font-weight:650;white-space:nowrap}.badge::before{content:'';width:5px;height:5px;background:currentColor;border-radius:50%}.close{display:grid;place-items:center;width:28px;height:28px;border:0;border-radius:8px;background:transparent;color:var(--muted);padding:0}.close svg{width:15px;height:15px}.close:hover{background:var(--surface);color:var(--ink)}
      .body{overflow-y:auto;overscroll-behavior:contain;padding:20px;scrollbar-gutter:stable}.steps{display:flex;align-items:center;gap:0;list-style:none;margin:0 0 22px;padding:0;font-size:10px;font-weight:600;color:#7a8580}.steps li{display:flex;align-items:center;gap:6px;flex:1;white-space:nowrap}.steps li:not(:last-child)::after{content:'';height:1px;background:var(--line);width:100%;margin:0 9px}.steps span{display:grid;place-items:center;flex:none;width:20px;height:20px;border:1px solid var(--line);border-radius:50%;font-size:10px}.steps [aria-current=step]{color:var(--teal)}.steps [aria-current=step] span{color:#fff;background:var(--teal);border-color:var(--teal)}
      h2{font-size:24px;line-height:1.18;letter-spacing:-.85px;font-weight:650;margin:0 0 9px}p{margin:0;overflow-wrap:anywhere}.lede{color:var(--muted);font-size:12px;line-height:1.65;max-width:340px}.scope{display:flex;align-items:center;gap:5px;margin:14px 0 18px;color:var(--muted);font-size:10px;font-weight:550}.scope svg{width:12px;height:12px;color:var(--teal)}.scope .separator{color:#b7c1b8;margin:0 2px}
      .retention{background:var(--surface);border:1px solid var(--line);border-radius:14px;padding:16px;margin-bottom:12px}.field-label{display:block;font-size:11px;font-weight:650;margin-bottom:9px}.count-row{display:flex;align-items:baseline;gap:10px}.count-row input{width:145px;min-width:0;padding:0;border:0;border-bottom:1px solid #becfc4;border-radius:0;color:var(--ink);background:transparent;font-size:42px;line-height:1.2;font-weight:550;font-variant-numeric:tabular-nums;letter-spacing:-1.8px;appearance:textfield;-moz-appearance:textfield}.count-row input::-webkit-inner-spin-button{appearance:none}.count-row .unit{font-size:14px;color:var(--muted)}.field-help{color:var(--muted);font-size:10px;line-height:1.6;margin-top:10px}
      details{border:1px solid var(--line);border-radius:10px;margin:10px 0;background:var(--paper)}summary{display:flex;align-items:center;list-style:none;padding:11px 12px;font-size:11px;font-weight:600;cursor:pointer;gap:6px}summary::-webkit-details-marker{display:none}summary::after{content:'+';margin-left:auto;font-size:15px;font-weight:400;color:var(--muted)}details[open] summary::after{content:'−'}summary .optional{color:var(--muted);font-size:10px;font-weight:400}.detail-body{padding:0 12px 12px;color:var(--muted);font-size:11px}.age-label{display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin:0 0 7px}.age-label input{width:70px;padding:6px 8px;border:1px solid #bdcbbf;border-radius:7px;background:#fff;color:var(--ink);font-size:12px;font-variant-numeric:tabular-nums}
      .primary,.start{display:flex;align-items:center;justify-content:center;gap:9px;width:100%;min-height:42px;border:1px solid var(--teal);border-radius:10px;background:var(--teal);color:white;padding:10px 14px;font-size:12px;font-weight:650;box-shadow:0 2px 3px #154b3212;transition:background .15s,box-shadow .15s}.primary svg{width:14px;height:14px}.primary:hover:not(:disabled){background:#0a625c;box-shadow:0 3px 9px #154b3220}.primary:disabled{background:#e7ece6;border-color:#dce4db;color:#7e8e83;box-shadow:none}.start{background:var(--red);border-color:var(--red);margin-top:12px}.start:hover:not(:disabled){background:#94362d}.start:disabled{color:#9e8d87;background:#eee6e0;border-color:#e5dad3;box-shadow:none}
      .status{display:flex;gap:10px;align-items:flex-start;background:var(--teal-soft);border:1px solid #dfebe2;border-radius:11px;padding:12px;margin-top:15px}.status-icon{display:grid;place-items:center;width:17px;height:17px;flex:none;margin-top:1px;color:var(--teal)}.status-icon svg{width:17px;height:17px}.status-label{font-size:11px;font-weight:650;margin-bottom:3px}.status p{font-size:11px;color:var(--muted);line-height:1.65}.shell[data-tone=warning] .status{background:#fbf4e5;border-color:#ede1c5}.shell[data-tone=warning] .status-icon{color:#8d6d28}.shell[data-tone=error] .status{background:var(--red-soft);border-color:#efdad0}.shell[data-tone=error] .status-icon{color:var(--red)}.shell[data-tone=warning] .badge{color:#8d6d28;background:#fbf4e5;border-color:#ede1c5}.shell[data-tone=error] .badge{color:var(--red);background:var(--red-soft);border-color:#efdad0}
      .shell[data-busy=true] .status-icon{animation:scan-pulse 1.8s ease-in-out infinite}.metrics{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));border:1px solid var(--line);border-radius:11px;margin-top:14px;overflow:hidden}.metric{padding:12px 10px;background:#fff}.metric+.metric{border-left:1px solid var(--line)}.metric dt{font-size:9px;color:var(--muted);margin-bottom:4px}.metric dd{margin:0;font-size:20px;line-height:1.2;font-weight:600;letter-spacing:-.7px;font-variant-numeric:tabular-nums}.metric.keep dd{color:var(--teal)}.progress{margin:15px 0 0}.progress-copy{display:flex;justify-content:space-between;font-size:10px;color:var(--muted);margin-bottom:7px;gap:8px}.track{background:#e8ede6;border-radius:4px;height:4px;overflow:hidden}.fill{height:100%;width:0;background:var(--teal);transition:width .2s}.progress .failures{color:var(--red)}
      .examples{margin-top:14px}.examples summary{font-size:10px}.examples ul{list-style:none;margin:0;padding:0 12px 5px;max-height:190px;overflow-y:auto}.examples li{display:grid;grid-template-columns:20px minmax(0,1fr);gap:8px;padding:10px 0;border-top:1px solid var(--line)}.file-icon{color:#819388;padding-top:1px}.file-icon svg{width:17px;height:19px}.file-name{display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden;font-size:11px;color:var(--ink);font-weight:500;line-height:1.5;overflow-wrap:anywhere}.file-date{font-size:9px;color:var(--muted);margin-top:3px}.example-note{padding:0 12px 11px;font-size:9px;color:var(--muted)}
      .inspection-tools{padding:0 12px 10px;display:grid;gap:8px}.inspection-tools label{font-size:11px;color:var(--muted)}.inspection-tools input,.inspection-tools select{display:block;width:100%;margin-top:4px;padding:8px;border:1px solid #bdcbbf;border-radius:4px;background:#fff;color:var(--ink);font:12px system-ui}.inspection-tools .text-button{justify-self:start}.examples .review-record{display:block}.review-record code{display:block;overflow-wrap:anywhere;white-space:normal;font:10px/1.5 ui-monospace,monospace;margin:5px 0}.review-record .file-name{display:block;overflow:visible}.review-record .preserve{display:flex;gap:8px;align-items:center;font-size:11px;margin-top:8px}.review-record input{accent-color:var(--teal)}.review-pager{display:flex;align-items:center;gap:8px;padding:8px 12px}.review-pager p{font-size:10px;color:var(--muted);flex:1}.examples ul{max-height:340px}.inspection-note{padding:0 12px 10px;font-size:10px;color:var(--muted)}
      .review-row{display:flex;align-items:flex-start;justify-content:space-between;gap:12px}.review-row h2{font-size:22px;letter-spacing:-.7px;margin-bottom:8px}.review-row .text-button{flex:none;padding:3px 0;min-height:25px;color:var(--teal)}.review-heading .lede{font-size:11px}
      .run-limit-fields{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(88px,100%),1fr));gap:10px}.run-limit-fields label{min-width:0}.run-limit-fields input{display:block;width:100%;margin-top:4px;padding:6px;border:1px solid #bdcbbf;border-radius:7px;background:#fff;color:var(--ink)}.limit-help{margin-top:8px}.limit-edit{padding:0;min-height:26px;color:var(--teal);text-align:left}
      .authority{margin-top:15px;border-top:1px solid var(--line);padding-top:16px}.authority h3{font-size:13px;font-weight:650;letter-spacing:-.2px;margin:0 0 5px}.review-copy{font-size:11px;color:var(--muted);line-height:1.65;margin-bottom:11px}.check{display:flex;align-items:flex-start;gap:8px;padding:10px;border:1px solid var(--line);border-radius:9px;font-size:11px;line-height:1.6;margin:8px 0;background:#fff}.check input{appearance:auto;width:15px;height:15px;margin:2px 0 0;flex:none;accent-color:var(--teal)}.phrase-label{display:block;font-size:10px;color:var(--muted);margin:13px 0 6px}.phrase-label strong{color:var(--ink);font:600 10px ui-monospace,SFMono-Regular,Menlo,monospace;background:var(--surface);padding:2px 5px;border-radius:4px}.phrase{width:100%;border:1px solid #bdcbbf;border-radius:8px;background:#fff;padding:10px 12px;font:12px ui-monospace,SFMono-Regular,Menlo,monospace;color:var(--ink)}
      .foot{border-top:1px solid var(--line);padding:12px 20px 14px;background:var(--paper)}.foot-actions{display:flex;align-items:center;gap:6px}.stop{border:1px solid #d6dfd4;border-radius:7px;background:#fff;color:var(--red);padding:6px 10px;font-size:11px;font-weight:600;min-height:31px}.stop:disabled{color:#9aa59a;background:var(--surface)}.text-button{border:0;border-radius:6px;background:transparent;color:var(--muted);padding:6px 7px;font-size:10px;min-height:31px}.text-button:hover{color:var(--teal);background:var(--teal-soft)}.foot-note{font-size:9px;color:var(--muted);line-height:1.6;margin-top:9px}.version{margin-left:auto;color:#8a968c;font:9px ui-monospace,SFMono-Regular,Menlo,monospace}
      .completion-support{margin-top:14px;padding:12px;border:1px solid var(--line);border-radius:11px;background:var(--surface)}.completion-support h3{margin:0 0 4px;font-size:12px;font-weight:650}.completion-support p{color:var(--muted);font-size:11px;line-height:1.6}.completion-support a{color:var(--teal);text-underline-offset:2px}.completion-support a:focus-visible{outline:2px solid var(--teal);outline-offset:2px}
      .steps{margin-bottom:18px}.status{margin-top:12px}.metrics{margin-top:12px}.metric{padding-top:10px;padding-bottom:10px}.examples{margin-top:12px}.examples summary{padding-top:9px;padding-bottom:9px}.authority{margin-top:12px;padding-top:12px}.review-copy{margin-bottom:9px}
      .shell{height:100%;min-height:0}.body{min-width:0;min-height:0}.resize-handle{position:absolute;z-index:1;display:var(--resize-handle-display,block);margin:0;padding:0;border:0;background:transparent;color:var(--teal);touch-action:none;user-select:none;-webkit-user-select:none}.resize-handle::after{content:'';position:absolute;border-radius:2px;background:#88a89b;opacity:.65}.resize-width{left:-5px;top:24px;bottom:26px;width:10px;cursor:ew-resize}.resize-width::after{left:4px;top:calc(50% - 14px);width:2px;height:28px}.resize-height{left:26px;right:26px;bottom:-5px;height:10px;cursor:ns-resize}.resize-height::after{top:4px;left:calc(50% - 14px);height:2px;width:28px}.resize-both{left:0;bottom:0;width:26px;height:26px;border-radius:0 0 0 20px;cursor:nesw-resize}.resize-both::after{left:8px;bottom:8px;width:8px;height:8px;background:transparent;border-left:2px solid #88a89b;border-bottom:2px solid #88a89b;border-radius:0}.resize-handle:hover::after,.resize-handle:focus-visible::after{opacity:1}.resize-handle:focus-visible{outline:2px solid var(--teal);outline-offset:1px}
      button:focus-visible,summary:focus-visible,input:focus-visible{outline:3px solid #85c5ae;outline-offset:3px}input:disabled{opacity:.6}button:disabled{cursor:default}[hidden]{display:none!important}::selection{background:#cde8db;color:var(--ink)}@keyframes scan-pulse{50%{opacity:.35}}@media(prefers-reduced-motion:reduce){*,*::before,*::after{animation:none!important;transition:none!important}}@media(max-width:480px){.head,.body{padding-left:16px;padding-right:16px}.foot{padding-left:16px;padding-right:16px}.metric{padding-left:8px;padding-right:8px}.metric dd{font-size:18px}}
      </style><section id="shell" class="shell" data-phase="IDLE" data-tone="neutral" data-busy="false" aria-label="Space Trimmer cleanup panel">
      <header class="head"><svg class="mark" viewBox="0 0 32 32" fill="none" aria-hidden="true"><rect width="32" height="32" rx="10" fill="#0f766e"/><path d="M9 10h14M9 16h10M9 22h6" stroke="#fffefa" stroke-width="2.6" stroke-linecap="round"/></svg><div class="brand">Space Trimmer<small>REVIEW FILES BEFORE CLEANUP</small></div><div class="head-actions"><span id="phase-badge" class="badge">Ready</span><button id="close" class="close" aria-label="Close cleanup panel" title="Close cleanup panel"><svg viewBox="0 0 20 20" fill="none" aria-hidden="true"><path d="m5 5 10 10M15 5 5 15" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg></button></div></header>
      <div class="body">
      <ol class="steps" aria-label="Cleanup steps"><li id="step-configure" aria-current="step"><span>1</span>Configure</li><li id="step-review"><span>2</span>Review</li><li id="step-cleanup"><span>3</span>Cleanup</li></ol>
      <div id="configuration"><h2>Keep your latest files.</h2><p class="lede">Choose how many files to keep, review the plan, then move older files to Trash.</p>
      <p class="scope"><svg viewBox="0 0 16 16" fill="none" aria-hidden="true"><path d="M3 4.5h4l1 1h5v7H3z" stroke="currentColor" stroke-width="1.3" stroke-linejoin="round"/></svg>Your items<span class="separator">/</span>All file types · Across folders</p>
      <div class="retention"><label class="field-label" for="keep">Keep latest</label><div class="count-row"><input id="keep" type="number" min="1" max="1000000" step="1" aria-describedby="keep-help"><span class="unit">files</span></div><p id="keep-help" class="field-help">Ranked by each file’s latest available activity.</p></div>
      <details id="protection-options"><summary>Extra protection <span class="optional">Optional</span></summary><div class="detail-body"><label class="age-label" for="age">Also preserve files active within <input id="age" type="number" min="0" max="365000" step="any" required aria-describedby="age-help"> days</label><p id="age-help">Set to 0 to turn off extra age protection. A longer window may preserve additional files.</p><p style="margin-top:8px">Activity includes creation, upload, modification, processing and last-opened dates when available.</p></div></details>
      <details id="deferred-options"><summary>Failed files</summary><div class="detail-body"><label class="check"><input id="include-deferred" type="checkbox" aria-describedby="deferred-help"><span>Include previously failed files</span></label><p id="deferred-help">Confirmed failures stay out of new plans unless you opt in. Retention rules and run limits still apply. Unresolved results stay protected.</p><label class="check"><input id="file-failures" type="checkbox" aria-describedby="folder-help"><span>Move failed files to the Space folder</span></label><p id="folder-help">After cleanup, put confirmed failures from this run in <strong>Space Trimmer — Failed Trash Moves</strong> in your personal Space. Trimmer creates the folder when needed. Accepted moves may await metadata verification while the other reviewed failures are filed. Only verification reads repeat; uncertain requests stop filing. Both choices apply to this preview only.</p></div></details>
      <details id="run-limit-options"><summary>Run limits <span id="run-limit-summary" class="optional"></span></summary><div class="detail-body">
        <div class="run-limit-fields">
          <label>Files per batch<input id="batch-size" type="number" min="1" max="100" step="1" required></label>
          <label>Maximum batches<input id="max-batches" type="number" min="0" max="1000000" step="1" required aria-describedby="batch-limit-help"></label>
          <label>Pause (seconds)<input id="pause-seconds" type="number" min="0" max="60" step="0.001" required></label>
        </div><p id="batch-limit-help" class="limit-help">Set maximum batches to 0 to preview all eligible files for this run.</p>
      </div></details><button id="preview" class="primary"><svg viewBox="0 0 16 16" fill="none" aria-hidden="true"><circle cx="7" cy="7" r="4.5" stroke="currentColor" stroke-width="1.5"/><path d="m10.5 10.5 3 3" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg>Preview cleanup</button></div>
      <div id="review-heading" class="review-heading" hidden><div class="review-row"><h2 id="review-title">Review your cleanup.</h2><button id="adjust" class="text-button">Edit settings</button></div><p id="plan-detail" class="lede"></p><p id="deferred-summary" class="inspection-note" hidden></p><p id="folder-status" class="inspection-note" role="status" hidden></p></div>
      <div class="status"><span class="status-icon" aria-hidden="true"><svg viewBox="0 0 20 20" fill="none"><circle cx="10" cy="10" r="7.5" stroke="currentColor" stroke-width="1.4"/><path d="M10 6.5v4M10 13.5h.01" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg></span><div><div id="status-label" class="status-label">Preview before cleanup.</div><p id="status" role="status" aria-live="polite">Review the inventory and confirm cleanup before files move to Trash.</p></div></div>
      <dl id="summary" class="metrics" hidden><div class="metric"><dt>Files found</dt><dd id="total-count">—</dd></div><div class="metric keep"><dt>Protected</dt><dd id="protected-count">—</dd></div><div class="metric"><dt>This run, up to</dt><dd id="target-count">—</dd><dd><button id="edit-limit" class="text-button limit-edit" type="button">Edit limit</button></dd></div></dl>
      <div id="run-progress" class="progress" hidden><div class="progress-copy"><span id="progress-copy"></span><span id="failed-copy" class="failures"></span></div><div id="progress-meter" class="track" role="progressbar" aria-label="Cleanup progress" aria-valuemin="0" aria-valuemax="100" aria-valuenow="0"><div id="progress-fill" class="fill"></div></div></div>
      <section id="completion-support" class="completion-support" aria-labelledby="support-heading" hidden>
        <h3 id="support-heading">Saved you some time?</h3>
        <p>Space Trimmer is free and independently maintained. If you found it useful, you can <a href="https://ko-fi.com/foenkelito" target="_blank" rel="noopener noreferrer">support my work on Ko-fi</a>.</p>
      </section>
      <details id="examples-wrap" class="examples" hidden open><summary>Inspect the complete frozen plan</summary><div class="inspection-tools"><label>Search filename or exact ID<input id="review-query" type="search" maxlength="1024" autocomplete="off"></label><label>Show<select id="review-role"><option value="run">This run · in submission order</option><option value="other">Other eligible files</option><option value="all">All records</option><option value="protected">Protected files</option><option value="excluded">Preserved by you</option><option value="deferred">Previously failed files</option></select></label><button id="export-plan" class="text-button">Export frozen plan</button></div><p id="review-counts" class="inspection-note"></p><ul id="examples" hidden></ul><div class="review-pager"><button id="review-prev" class="text-button">Previous</button><p id="review-page" role="status" aria-live="polite"></p><button id="review-next" class="text-button">Next</button></div><p class="inspection-note">Search only filters this view. Preserving an eligible file updates the shortlist and clears confirmation. After Start, this run can move fewer files when they change or become protected. Exports stay local and contain filenames and exact IDs.</p></details>
      <div id="authority" class="authority" hidden><h3>Confirm cleanup.</h3><p id="review-copy" class="review-copy">Files move to recoverable Trash. Project links may be removed. Recovery depends on your workspace and may be shorter than 30 days.</p>
      <label class="check"><input id="agree" type="checkbox"><span id="agree-text">I reviewed the exact files under This run and authorize moving them to Trash.</span></label>
      <div id="prior-review" hidden><p id="prior-details" class="review-copy"></p><button id="reviewed-log" class="text-button" type="button">Download the run log from this preview</button>
      <label class="check"><input id="prior" type="checkbox"><span>I reviewed the saved interrupted run shown at preview and authorize a fresh plan.</span></label></div>
      <label class="phrase-label" for="phrase">To confirm, type <strong id="phrase-label"></strong></label><input id="phrase" class="phrase" type="text" autocomplete="off" spellcheck="false" aria-describedby="review-copy">
      <button id="run" class="start" disabled>Start cleanup</button></div>
      </div><footer class="foot"><div class="foot-actions"><button id="stop" class="stop" title="Stop after the current request settles" disabled>Stop</button><button id="download" class="text-button">Current report</button><button id="saved" class="text-button">Saved run log</button><span class="version">v${VERSION}</span></div><p class="foot-note">Keep this tab open. Stop lets the current request finish.</p></footer></section>`;
    const node=id=>root.getElementById(id);
    node('keep').value=String(settings.keepCount);node('age').value=String(settings.minimumAgeDays);node('review-role').value='run';
    node('include-deferred').checked=false;
    node('file-failures').checked=false;
    const batchSizeInput=node('batch-size'),maxBatchesInput=node('max-batches'),pauseInput=node('pause-seconds');
    batchSizeInput.value=String(settings.batchSize);maxBatchesInput.value=String(settings.maxBatches);pauseInput.value=String(settings.pauseMs/1000);
    const settingsInputs=[node('keep'),node('age'),batchSizeInput,maxBatchesInput,pauseInput],preservedIds=new Set();
    node('protection-options').open=settings.minimumAgeDays>0;
    function updateLimitSummary() {
      const batchSize=Number(batchSizeInput.value),maxBatches=Number(maxBatchesInput.value);
      const valid=[batchSizeInput,maxBatchesInput].every(input=>input.value.trim() && input.checkValidity());
      node('run-limit-summary').textContent=valid ? (maxBatches ? `Up to ${(batchSize*maxBatches).toLocaleString()} files` : 'All eligible files') : '';
    }
    updateLimitSummary();
    let runner=null,busy=false,reviewPage=1,reviewPlanRef=null,reviewView=null,reviewKey='';
    function resetConfirmation() { node('agree').checked=false;node('prior').checked=false;node('phrase').value='';authorize(); }
    function renderReview(force=false) {
      const plan=runner?.getPlan();if(!plan)return;
      const report=runner.report(),phase=report.phase;
      const query=node('review-query').value,role=node('review-role').value;
      const filterKey=`${query}\u0000${role}\u0000${reviewPage}`;
      const key=`${filterKey}\u0000${phase}\u0000${report.succeededIds.length}/${report.failedIds.length}/${report.pendingIds.length}/${report.additionalProtectedIds.length}`;
      if (!force && reviewPlanRef===plan && reviewKey===key)return;
      if (!reviewView || reviewPlanRef!==plan || reviewView.filterKey!==filterKey) {
        reviewView={...globalThis.LCLTSpacePolicy.reviewPlan(plan,{query,role,page:reviewPage,pageSize:25}),filterKey};
        reviewPage=reviewView.page;
      }
      reviewPlanRef=plan;reviewKey=key;
      node('examples').replaceChildren();
      const eligible=new Set(plan.eligibleTargetIds),excluded=new Set(plan.excludedIds);
      const moved=new Set(report.succeededIds),failedIds=new Set(report.failedIds),pendingIds=new Set(report.pendingIds),changed=new Set(report.additionalProtectedIds);
      const labels={NEWEST_N:`Newest ${plan.settings.keepCount}`,AGE_WINDOW:`Active within ${plan.settings.minimumAgeDays} days`,USER_EXCLUDED:'Preserved by you for this preview',DEFERRED_FAILURE:'Deferred after a failed attempt',ELIGIBLE_OLDER:'Older eligible file'};
      const deferred=new Set(plan.deferredIds || []);
      for (const file of reviewView.records) {
        const li=document.createElement('li'),name=document.createElement('strong'),identity=document.createElement('code'),detail=document.createElement('p');
        li.className='review-record';name.className='file-name';name.textContent=file.name || '(unnamed file)';identity.textContent=file.id;
        let reason=file.reasons.map(value=>labels[value]).join(' · ');
        if(file.role==='candidate')reason=file.runOrder===null?'Other eligible file · outside this run':`This run · #${file.runOrder.toLocaleString()}`;
        if(moved.has(file.id))reason='Service receipt: moved to Trash';
        else if(pendingIds.has(file.id))reason='Awaiting a settled result; review the run report';
        else if(changed.has(file.id))reason='Additional protection gained during this run';
        else if(failedIds.has(file.id))reason='Known failure · skipped for this run';
        const failureStatus=file.previouslyFailed ? file.retryUnresolved?'Unresolved result · retry blocked':deferred.has(file.id)
          ? 'Previous failure · excluded until you opt in to a new preview'
          : file.role==='candidate'?'Previous failure · included for review':'Previous failure · preserved by this plan' : null;
        detail.className='file-date';detail.textContent=`${reason}. ${failureStatus?`${failureStatus}. `:''}Latest activity: ${new Date(file.latestActivityMs).toISOString()}. Size: ${file.sizeBytes===null?'unknown':file.sizeBytes+' bytes'}.`;
        li.append(name,identity,detail);
        if(eligible.has(file.id)) {
          const label=document.createElement('label'),checkbox=document.createElement('input'),text=document.createElement('span');
          label.className='preserve';checkbox.type='checkbox';checkbox.checked=excluded.has(file.id);checkbox.disabled=busy || phase!=='PREVIEW';
          text.textContent='Preserve this exact file';label.append(checkbox,text);li.append(label);
          checkbox.addEventListener('change',event=>{
            if(!event.isTrusted || busy || runner.report().phase!=='PREVIEW'){renderReview(true);return;}
            try {
              const ids=new Set(runner.getPlan().excludedIds);if(checkbox.checked)ids.add(file.id);else ids.delete(file.id);
              resetConfirmation();runner.setExclusions([...ids]);
              if(checkbox.checked)preservedIds.add(file.id);else preservedIds.delete(file.id);
            } catch(error) { showError(error);renderReview(true); }
          });
        }
        node('examples').append(li);
      }
      node('examples').hidden=false;node('examples-wrap').hidden=false;
      node('review-counts').textContent=`Frozen ${new Date(plan.createdAtMs).toISOString()} · ${reviewView.counts.run.toLocaleString()} in this run · ${reviewView.counts.other.toLocaleString()} other eligible · ${reviewView.counts.protected.toLocaleString()} protected · ${reviewView.counts.excluded.toLocaleString()} preserved by you · ${(reviewView.counts.deferred || 0).toLocaleString()} previously failed.`;
      node('review-page').textContent=`Page ${reviewView.page} of ${reviewView.pageCount} · ${reviewView.matchedCount.toLocaleString()} matching records`;
      node('review-prev').disabled=reviewView.page<=1;node('review-next').disabled=reviewView.page>=reviewView.pageCount;
    }
    // Presentation only: the immutable inventory plan and runner remain unchanged.
    function runPresentation(plan,report,phase) {
      const eligible=plan.targets.length;
      const runMaximum=plan.runTargets.length;
      const limited=runMaximum<eligible;
      const moved=report.succeededIds.length,failed=report.failedIds.length,pending=report.pendingIds.length;
      const unresolved=failed>0 || pending>0 || ['UNKNOWN','JOURNAL_FAILED','BLOCKED','RECONCILIATION_REQUIRED'].includes(phase);
      const settled=moved+failed;
      const processed=limited?settled:settled+report.additionalProtectedIds.length;
      const maximumReached=limited && moved>=runMaximum;
      const finished=['COMPLETED','COMPLETED_WITH_PROTECTIONS'].includes(phase);
      const allowHundred=!unresolved && (maximumReached || finished);
      const percent=runMaximum?Math.min(allowHundred?100:99,Math.floor(Math.min(1,processed/runMaximum)*100)):0;
      return {eligible,runMaximum,limited,percent};
    }
    function visualPhase(phase) {
      const label={IDLE:'Ready',SCANNING:'Scanning',PREVIEW:'Review',RUNNING:'Running',REFRESHING:'Running',SUBMITTING:'Running',VERIFYING:'Verifying',COMPLETED:'Complete',COMPLETED_WITH_PROTECTIONS:'Finished',BATCH_LIMIT:'Limit reached',STOPPED:'Stopped',UNKNOWN:'Needs review',JOURNAL_FAILED:'Needs review',BLOCKED:'Needs review',RECONCILIATION_REQUIRED:'Needs review'};
      node('shell').dataset.phase=phase;
      node('shell').dataset.tone=['UNKNOWN','JOURNAL_FAILED','BLOCKED','RECONCILIATION_REQUIRED'].includes(phase)?'error':['BATCH_LIMIT','STOPPED','COMPLETED_WITH_PROTECTIONS'].includes(phase)?'warning':'neutral';
      node('shell').dataset.busy=String(busy);
      node('phase-badge').textContent=label[phase] || 'Ready';
      const step=phase==='IDLE' || phase==='SCANNING'?'configure':phase==='PREVIEW'?'review':'cleanup';
      for(const name of ['configure','review','cleanup']) {
        if(name===step)node(`step-${name}`).setAttribute('aria-current','step');else node(`step-${name}`).removeAttribute('aria-current');
      }
      node('close').setAttribute('aria-label',busy?'Stop cleanup':'Close cleanup panel');
      node('close').title=busy?'Stop the current operation':'Close cleanup panel';
    }
    function authorize() {
      node('run').disabled=busy || !runner?.getPlan() || runner.getPlan().noTargets || !node('agree').checked ||
        node('phrase').value!==`KEEP ${runner.getPlan().settings.keepCount}` || (runner.previousNeedsReview() && !node('prior').checked);
    }
    function change({phase,report,plan,progress,stopping,failureRecheckDelayMs,failureRecheckAttempt,folderVerificationDelayMs}) {
      const focusedBefore=root.activeElement;
      busy=runner?.isRunning() || ['SCANNING','RUNNING','REFRESHING','SUBMITTING','VERIFYING'].includes(phase);
      // Terminal updates can arrive while the final journal write is still in progress.
      const completed=['COMPLETED','COMPLETED_WITH_PROTECTIONS','BATCH_LIMIT'].includes(phase);
      const settled=!report.failedIds.length && !report.pendingIds.length && !report.notAttemptedIds.length &&
        !report.errorCode && !report.rateLimit;
      const reconciled=phase==='BATCH_LIMIT' || (report.verification?.requiresReconciliation===false &&
        report.remainingPlannedTargets?.length===0);
      const showSupport=!busy && !stopping && completed && report.runId && report.succeededIds.length>0 && settled && reconciled;
      node('completion-support').hidden=!showSupport;
      node('preview').disabled=busy;node('edit-limit').disabled=busy;node('stop').disabled=!busy;
      for (const input of settingsInputs) input.disabled=busy;
      node('include-deferred').disabled=busy || !!plan;
      node('file-failures').disabled=busy || !!plan;
      node('agree-text').textContent=report.fileFailuresInSpace
        ? 'I authorize moving the reviewed files to Trash and filing any confirmed failures from this run in the dedicated Space folder, continuing with the reviewed list while accepted moves await verification.'
        : 'I reviewed the exact files under This run and authorize moving them to Trash.';
      visualPhase(phase);
      node('configuration').hidden=!!plan;
      node('review-heading').hidden=!plan;
      node('adjust').disabled=busy;
      node('adjust').textContent=phase==='PREVIEW'?'Edit settings':'New preview';
      node('authority').hidden=phase!=='PREVIEW' || !plan || plan.noTargets;
      node('prior-review').hidden=phase!=='PREVIEW' || !runner?.previousNeedsReview();
      node('status-label').textContent=({SCANNING:'Scanning files.',PREVIEW:plan?.noTargets?'No files to move.':'Preview ready.',RUNNING:'Cleanup running.',REFRESHING:'Rechecking files.',SUBMITTING:'Moving older files to Trash.',VERIFYING:'Checking the final result.',COMPLETED:'Cleanup verified.',COMPLETED_WITH_PROTECTIONS:'Finished with additional files retained.',BATCH_LIMIT:'Batch limit reached.',STOPPED:'Cleanup stopped.',UNKNOWN:'Uncertain result. Review required.',JOURNAL_FAILED:'Run log needs review.',BLOCKED:'Cleanup blocked.',RECONCILIATION_REQUIRED:'File state changed. Review required.'})[phase] || 'Preview before cleanup.';
      const messages={IDLE:'Review the inventory and confirm cleanup before files move to Trash.',SCANNING:'Scanning the full collection. No files are being moved.',PREVIEW:plan?.noTargets?'This preview has no files to move.':'Review the files below before confirming cleanup.',
        RUNNING:'Automatic cleanup is running.',REFRESHING:'Checking protected files and the next batch…',SUBMITTING:'Moving the next batch to Trash…',VERIFYING:'Verifying the final full inventory…',
        COMPLETED:`${(report.finalActiveCount ?? report.settings.keepCount).toLocaleString()} files remain. Your latest files are protected.`,
        COMPLETED_WITH_PROTECTIONS:'The plan finished with additional files retained because of activity, arrivals, age protection or failed deletions. Review the report.',
        RECONCILIATION_REQUIRED:'Final verification found a change. Review the report and build a fresh inventory.',
        BATCH_LIMIT:`Receipts confirm ${report.succeededIds.length.toLocaleString()} moved to Trash across ${report.batches.toLocaleString()} ${report.batches===1?'batch':'batches'}. The authorized list is finished. The full inventory was not rechecked. Build a fresh preview to continue.`,STOPPED:'Stopped. Submitted batches are recorded in the report.',
        UNKNOWN:'A submitted batch has an uncertain result. Its Trash request was not resent. Review Space and the report before starting again.',
        JOURNAL_FAILED:'The local run log could not be verified. Cleanup stopped.',BLOCKED:'Cleanup stopped. Review the report and build a fresh inventory.'};
      node('status').textContent=stopping?'Stopping after the current operation settles…':messages[phase] || phase;
      if (!stopping && ['SPACE_API_RATE_LIMIT','SPACE_SWEEP_JOURNAL'].includes(report.errorCode) && report.rateLimit) {
        const cooldown=report.rateLimit.cooldown;
        const message=report.errorCode==='SPACE_SWEEP_JOURNAL'
          ? cooldownFailure(null,cooldown).message
          : rateLimitError(cooldown).message;
        node('status').textContent=report.pendingIds.length ? `${message} Review the unsettled files in Space and the report first.` : message;
      } else if (!stopping && phase==='REFRESHING' && report.failureRecheck?.status==='WAITING') {
        node('status').textContent=failureRecheckDelayMs ? `Waiting ${failureRecheckDelayMs/1000}s before checking the failure result again…` : 'Waiting before checking the failure result again…';
      } else if (!stopping && phase==='REFRESHING' && report.failureRecheck?.status==='CHECKING') {
        node('status').textContent=`Checking failed-file status (${failureRecheckAttempt ?? report.failureRecheck.checks} of ${report.failureRecheck.maximumChecks})…`;
      } else if (!stopping && progress) node('status').textContent=progress.targeted ? `Checking ${progress.uniqueFileCount.toLocaleString()} requested files…` : `${progress.uniqueFileCount.toLocaleString()} files found. Still checking the full collection.`;
      if (plan) {
        const view=runPresentation(plan,report,phase);
        node('review-title').textContent=phase==='PREVIEW'?'Review your cleanup.':busy?'Cleanup in progress.':'Your cleanup report.';
        node('plan-detail').textContent=`Keeping the latest ${plan.protectedIds.length.toLocaleString()} files${plan.settings.minimumAgeDays ? `, plus activity within ${plan.settings.minimumAgeDays} days` : ', across every folder'}.${plan.settings.maxBatches ? ` ${view.eligible.toLocaleString()} eligible files · Up to ${view.runMaximum.toLocaleString()} this run · ${plan.settings.maxBatches.toLocaleString()} ${plan.settings.maxBatches===1?'batch':'batches'} maximum.` : ''}`;
        node('summary').hidden=false;
        node('total-count').textContent=plan.inventoryCount.toLocaleString();
        node('protected-count').textContent=new Set([...plan.protectedIds,...plan.ageProtectedIds,...(plan.excludedIds || []),...(plan.deferredIds || []),...report.additionalProtectedIds]).size.toLocaleString();
        node('deferred-summary').hidden=!(plan.deferredFiles?.length);
        node('deferred-summary').textContent=plan.deferredFiles?.length ? `${plan.deferredFiles.length.toLocaleString()} previous ${plan.deferredFiles.length===1?'failure is':'failures are'} tracked locally. ${(plan.deferredIds?.length || 0).toLocaleString()} held out of this preview. Inspect Previously failed files in the plan.` : '';
        const folder=report.folderMoves;
        const uncertainFolderMessage=folder?.errorCode==='SPACE_SWEEP_FOLDER_VERIFY_TIMEOUT'
          ? 'Verification stopped after 30 minutes. Some accepted moves are still unconfirmed. Check the folder in Space.'
          : folder?.httpStatus===429
            ? 'ChatGPT rate-limited the folder check. Review the report and check the folder in Space.'
            : 'A folder operation could not be verified. Check Space before trying again.';
        node('folder-status').hidden=!report.fileFailuresInSpace;
        node('folder-status').textContent=folder
          ? `${folder.movedIds.length} filed in Space · ${folder.alreadyFiledIds.length} already there · ${folder.awaitingVerificationIds?.length ?? 0} awaiting verification. ${({CHECKING:'Checking the destination folder.',CREATING:'Creating the destination folder.',MOVING:'Moving confirmed failures.',WAITING:'Waiting before checking accepted moves again.',VERIFYING:'Checking the destination for accepted moves.',COMPLETED:'Folder moves verified.',STOPPED:'Folder moves stopped.',BLOCKED:'Folder moves blocked. Review the report.',UNCERTAIN:uncertainFolderMessage})[folder.status]}`
          : phase==='PREVIEW' ? 'Confirmed failures from this run will be moved to Space Trimmer — Failed Trash Moves.' : '';
        if (busy && !stopping && folder) {
          const activity={CHECKING:'Checking the destination folder.',CREATING:'Creating the destination folder.',MOVING:'Filing confirmed failures from the reviewed list.',
            WAITING:folderVerificationDelayMs ? `Waiting ${folderVerificationDelayMs/1000}s before checking accepted folder moves…` : 'Waiting before checking accepted folder moves…',
            VERIFYING:'Checking the destination for accepted moves…'}[folder.status];
          if (activity) node('status').textContent=activity;
        }
        node('target-count').textContent=view.runMaximum.toLocaleString();
        node('phrase-label').textContent=`KEEP ${plan.settings.keepCount}`;
        node('phrase').placeholder=`KEEP ${plan.settings.keepCount}`;
        node('review-copy').textContent=`Up to ${view.runMaximum.toLocaleString()}${view.limited ? ` of ${view.eligible.toLocaleString()}` : ''} eligible ${view.runMaximum===1?'file can':'files can'} move to recoverable Trash in this run${plan.settings.maxBatches ? ` (${plan.settings.maxBatches.toLocaleString()} ${plan.settings.maxBatches===1?'batch':'batches'} of up to ${plan.settings.batchSize} ${plan.settings.batchSize===1?'file':'files'})` : ''}. Project links may be removed. Recovery depends on your workspace and may be shorter than 30 days.`;
        node('run-progress').hidden=!report.runId;
        node('progress-copy').textContent=view.limited ? `${report.succeededIds.length.toLocaleString()} of up to ${view.runMaximum.toLocaleString()} moved` : `${report.succeededIds.length.toLocaleString()} moved to Trash`;
        node('failed-copy').textContent=report.failedIds.length?`${report.failedIds.length.toLocaleString()} failed`:'';
        node('progress-meter').setAttribute('aria-label',view.limited?'Progress within this run limit':'Cleanup progress');
        node('progress-meter').setAttribute('aria-valuenow',String(view.percent));
        node('progress-meter').setAttribute('aria-valuetext',`${report.succeededIds.length.toLocaleString()} moved of up to ${view.runMaximum.toLocaleString()}; ${report.failedIds.length.toLocaleString()} failed; ${report.pendingIds.length.toLocaleString()} awaiting confirmation`);
        node('progress-fill').style.width=`${view.percent}%`;
      }
      if(plan)renderReview();authorize();
      if (busy && [node('preview'),node('run')].includes(focusedBefore)) node('stop').focus({preventScroll:true});
      else if (!busy && focusedBefore===node('stop')) (phase==='PREVIEW' && !plan?.noTargets?node('agree'):plan?node('adjust'):node('preview')).focus({preventScroll:true});
    }
    async function showError(error) { node('completion-support').hidden=true;node('shell').dataset.tone='error';node('status-label').textContent='Cleanup blocked.';node('status').textContent=error?.message || 'The cleanup operation failed.';authorize(); }
    function reset() { if (busy) return;runner?.dispose();runner=null;reviewPage=1;reviewPlanRef=null;reviewView=null;reviewKey='';for(const id of ['include-deferred','file-failures']){node(id).checked=false;node(id).disabled=false;}node('configuration').hidden=false;node('review-heading').hidden=true;node('summary').hidden=true;node('run-progress').hidden=true;node('completion-support').hidden=true;node('examples').hidden=true;node('examples-wrap').hidden=true;node('authority').hidden=true;node('agree').checked=false;node('prior').checked=false;node('phrase').value='';node('status-label').textContent='Your settings have changed.';node('status').textContent='Preview again to build a fresh cleanup plan.';visualPhase('IDLE');authorize(); }
    node('adjust').addEventListener('click',event=>{if(!event.isTrusted || busy)return;reset();node('keep').focus({preventScroll:true});});
    node('edit-limit').addEventListener('click',event=>{
      if(!event.isTrusted || busy)return;
      reset();node('run-limit-options').open=true;batchSizeInput.focus();
    });
    for (const input of settingsInputs) input.addEventListener('input',()=>{reset();updateLimitSummary();});
    for (const id of ['include-deferred','file-failures']) node(id).addEventListener('change',event=>{
      if(!event.isTrusted || busy || runner?.getPlan()){node(id).checked=false;return;}
      resetConfirmation();
    });
    for (const id of ['agree','prior','phrase']) node(id).addEventListener('input',authorize);
    for (const [id,eventName] of [['review-query','input'],['review-role','change']]) node(id).addEventListener(eventName,event=>{
      if(!event.isTrusted)return;reviewPage=1;resetConfirmation();try{renderReview();}catch(error){showError(error);}
    });
    for (const [id,delta] of [['review-prev',-1],['review-next',1]]) node(id).addEventListener('click',event=>{
      if(!event.isTrusted || node(id).disabled)return;reviewPage+=delta;resetConfirmation();renderReview();
    });
    node('export-plan').addEventListener('click',event=>{
      if(!event.isTrusted || !runner?.getPlan())return;
      download({...globalThis.LCLTSpacePolicy.exportPlan(runner.getPlan()),fileFailuresInSpace:runner.report().fileFailuresInSpace},'chatgpt-space-frozen-plan');
    });
    node('preview').addEventListener('click',async event=>{
      if (!event.isTrusted || busy) return;
      try {
        const ageInput=node('age'),ageValue=ageInput.value.trim();
        if (!ageValue || !Number.isFinite(Number(ageValue)) || !ageInput.checkValidity()) {
          node('protection-options').open=true;ageInput.reportValidity();ageInput.focus();
          throw new Error('Enter the age protection in days. Use 0 for no age protection.');
        }
        const invalidLimit=[batchSizeInput,maxBatchesInput,pauseInput].find(input=>!input.value.trim() || !input.checkValidity());
        if (invalidLimit) {
          node('run-limit-options').open=true;invalidLimit.reportValidity();invalidLimit.focus();
          throw new Error('Enter valid run limits. Use 0 maximum batches only to include all eligible files.');
        }
        const configured=policy.normalizeSettings({keepCount:Number(node('keep').value),minimumAgeDays:Number(ageValue),
          batchSize:Number(batchSizeInput.value),maxBatches:Number(maxBatchesInput.value),pauseMs:Math.round(Number(pauseInput.value)*1000)});
        const previewExclusions=new Set(preservedIds);
        const includeDeferred=node('include-deferred').checked===true;
        const fileFailuresInSpace=node('file-failures').checked===true;
        node('include-deferred').checked=false;
        node('file-failures').checked=false;
        runner?.dispose();
        reviewPage=1;reviewPlanRef=null;reviewView=null;reviewKey='';node('review-query').value='';node('review-role').value='run';
        node('summary').hidden=true;node('run-progress').hidden=true;node('examples-wrap').hidden=true;node('examples').hidden=true;node('authority').hidden=true;
        node('agree').checked=false;node('prior').checked=false;node('phrase').value='';
        runner=createRunner({client:globalThis.LCLTSpaceAPI.createClient(),journal:extensionJournal(),settings:configured,includeDeferred,fileFailuresInSpace,onChange:change});
        const previewRunner=runner;
        if (globalThis.navigator?.locks?.request) {
          await navigator.locks.request(OPERATION_LOCK,{mode:'exclusive',ifAvailable:true},async lock=>{
            if (!lock) throw new Error('Another Space operation is active. Wait for it to finish before previewing.');
            if (runner===previewRunner) await previewRunner.preview(previewExclusions);
          });
        } else await previewRunner.preview(previewExclusions);
        if (runner!==previewRunner) return;
        node('agree').checked=false;node('prior').checked=false;node('phrase').value='';
        if (runner.previousNeedsReview()) {
          const prior=runner.previousReport();
          const folderReview=prior.folderMoves?.pendingId || prior.folderMoves?.awaitingVerificationIds?.length || ['CREATING','UNCERTAIN'].includes(prior.folderMoves?.status);
          node('prior-details').textContent=`Saved run ${prior.runId ?? 'without a run ID'} · ${prior.phase} · ${(prior.pendingIds?.length ?? 0).toLocaleString()} unresolved Trash results.${folderReview?' Check the unresolved folder operation in Space.':''}`;
        }
        renderReview(true);authorize();
      } catch (error) { await showError(error); }
    });
    node('run').addEventListener('click',async event=>{
      if (!event.isTrusted || node('run').disabled || busy) return;
      const authorizedRunner=runner,authorizedPlan=runner.getPlan();
      try {
        if (!globalThis.navigator?.locks?.request) throw new Error('This Safari version does not provide the tab lock required for automatic cleanup.');
        await navigator.locks.request(OPERATION_LOCK,{mode:'exclusive',ifAvailable:true},async lock=>{
          if (!lock) throw new Error('Another Space cleanup is active. Stop it before starting this tab.');
          if(runner!==authorizedRunner || runner.getPlan()!==authorizedPlan || !node('agree').checked || node('phrase').value!==`KEEP ${authorizedPlan.settings.keepCount}` || (runner.previousNeedsReview() && !node('prior').checked)) throw new Error('The review changed. Confirm the current frozen plan before starting.');
          await runner.run({acknowledgePrevious:node('prior').checked,
            acknowledgeDeferredFolderVerification:authorizedRunner.report().fileFailuresInSpace===true});
        });
      } catch (error) {
        if (['SPACE_SWEEP_JOURNAL_CHANGED','SPACE_SWEEP_DEFERRED_LIST','SPACE_SWEEP_DEFERRED_LIST_CHANGED'].includes(error?.code)) resetConfirmation();
        await showError(error);
      }
    });
    node('stop').addEventListener('click',event=>{if(event.isTrusted)runner?.stop();});
    function download(report,prefix='chatgpt-space-retention') {
      const url=URL.createObjectURL(new Blob([JSON.stringify(report,null,2)],{type:'application/json'}));
      const anchor=document.createElement('a');anchor.href=url;anchor.download=`${prefix}-${new Date().toISOString().replace(/[:.]/g,'-')}.json`;root.append(anchor);anchor.click();anchor.remove();setTimeout(()=>URL.revokeObjectURL(url),1000);
    }
    node('download').addEventListener('click',event=>{
      if (!event.isTrusted) return;
      download(runner?.report() || {schema:'space-retention-run/v1',version:VERSION,phase:'IDLE',resumeAuthority:false});
    });
    node('reviewed-log').addEventListener('click',event=>{
      if(!event.isTrusted || !runner?.previousNeedsReview())return;
      download(runner.previousReport(),'chatgpt-space-reviewed-run');
    });
    node('saved').addEventListener('click',async event=>{
      if (!event.isTrusted) return;
      try {
        const saved=await extensionJournal().read();
        if (!saved || saved.schema!=='space-retention-run/v1' || saved.resumeAuthority!==false) throw new Error('No saved Space run log is available yet.');
        download(saved);
      } catch(error) { await showError(error); }
    });
    node('close').addEventListener('click',event=>{if(!event.isTrusted)return;if(busy){runner?.stop();return;}runner?.dispose();host.remove();activePanel=null;if(previousFocus?.isConnected)previousFocus.focus({preventScroll:true});});
    // Presentation only: resizing never changes settings, a frozen plan or confirmation.
    function installPanelResize() {
      if (typeof host.getBoundingClientRect!=='function' || typeof globalThis.addEventListener!=='function') return;
      const listeners=new AbortController(),handles=[];
      let explicitSize=false,drag=null;
      const limits=()=>{
        const maxWidth=Math.max(1,globalThis.innerWidth-32),maxHeight=Math.max(1,globalThis.innerHeight-40);
        return {minWidth:Math.min(320,maxWidth),maxWidth,minHeight:Math.min(280,maxHeight),maxHeight};
      };
      function describe() {
        const rect=host.getBoundingClientRect(),bounds=limits();
        for (const handle of handles) {
          const width=handle.dataset.axis==='width';
          if (handle.dataset.axis==='both') continue;
          handle.setAttribute('aria-valuemin',String(Math.round(width?bounds.minWidth:bounds.minHeight)));
          handle.setAttribute('aria-valuemax',String(Math.round(width?bounds.maxWidth:bounds.maxHeight)));
          handle.setAttribute('aria-valuenow',String(Math.round(width?rect.width:rect.height)));
          handle.setAttribute('aria-valuetext',`${Math.round(width?rect.width:rect.height)} pixels ${width?'wide':'high'}`);
        }
      }
      function size(width,height) {
        const bounds=limits();
        host.style.width=`${Math.max(bounds.minWidth,Math.min(bounds.maxWidth,width))}px`;
        host.style.height=`${Math.max(bounds.minHeight,Math.min(bounds.maxHeight,height))}px`;
        explicitSize=true;describe();
      }
      function fit() {
        if (!host.isConnected) {listeners.abort();return;}
        const rect=host.getBoundingClientRect();
        if (explicitSize) size(rect.width,rect.height);
        else describe();
      }
      for (const axis of ['width','height','both']) {
        const handle=document.createElement('button');
        handle.type='button';handle.className=`resize-handle resize-${axis}`;handle.dataset.axis=axis;
        const label=axis==='both'?'Resize cleanup panel width and height':`Resize cleanup panel ${axis}`;
        handle.setAttribute('aria-label',label);
        handle.title=`${label}. Use arrow keys, Shift for larger steps, or Home to reset.`;
        if (axis!=='both') {
          handle.setAttribute('role','separator');
          handle.setAttribute('aria-orientation',axis==='width'?'vertical':'horizontal');
        }
        handle.addEventListener('pointerdown',event=>{
          if (event.button!==0) return;
          const rect=host.getBoundingClientRect();
          drag={id:event.pointerId,x:event.clientX,y:event.clientY,width:rect.width,height:rect.height};
          handle.setPointerCapture(event.pointerId);handle.focus({preventScroll:true});event.preventDefault();
        },{signal:listeners.signal});
        handle.addEventListener('pointermove',event=>{
          if (!drag || drag.id!==event.pointerId) return;
          size(drag.width+(axis==='height'?0:drag.x-event.clientX),drag.height+(axis==='width'?0:event.clientY-drag.y));
          event.preventDefault();
        },{signal:listeners.signal});
        const endDrag=event=>{if(drag?.id===event.pointerId)drag=null;};
        for (const event of ['pointerup','pointercancel','lostpointercapture']) handle.addEventListener(event,endDrag,{signal:listeners.signal});
        handle.addEventListener('keydown',event=>{
          if (event.altKey || event.ctrlKey || event.metaKey) return;
          if (event.key==='Home') {
            host.style.width='min(440px,calc(100vw - 32px))';host.style.height='';explicitSize=false;describe();event.preventDefault();return;
          }
          const step=event.shiftKey?50:10,rect=host.getBoundingClientRect();
          let width=rect.width,height=rect.height;
          if (axis!=='height' && event.key==='ArrowLeft') width+=step;
          else if (axis!=='height' && event.key==='ArrowRight') width-=step;
          else if (axis!=='width' && event.key==='ArrowDown') height+=step;
          else if (axis!=='width' && event.key==='ArrowUp') height-=step;
          else return;
          size(width,height);event.preventDefault();
        },{signal:listeners.signal});
        handles.push(handle);root.append(handle);
      }
      globalThis.addEventListener('resize',fit,{signal:listeners.signal});
      node('close').addEventListener('click',()=>{if(!host.isConnected)listeners.abort();});
      globalThis.requestAnimationFrame(fit);
    }
    installPanelResize();
    document.documentElement.append(host);activePanel={host};
    node('preview').focus({preventScroll:true});
    return {version:VERSION,opened:true,mode:'KEEP_NEWEST',settings};
  }

  globalThis.LocalChatGPTSpaceSweep=Object.freeze({version:VERSION,scopeForUrl,createJournal:extensionJournal,createRunner,start});
})();
