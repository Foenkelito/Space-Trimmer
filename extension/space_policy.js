'use strict';

(() => {
  // Pure retention decisions only. The adapter supplies complete owned-file
  // inventories and normalizes every available event into the timestamp fields.
  // The executor must latch returned protectedIds as additionalProtectedIds on
  // later assessments; journals/receipts never authorize a resumed operation.
  const VERSION = '0.6.0';
  const SCHEMA = 'space-retention-plan/v1';
  const TIME_FIELDS = Object.freeze(['createdAtMs', 'modifiedAtMs', 'activityAtMs']);
  const DEFAULTS = Object.freeze({keepCount:50,batchSize:25,pauseMs:1000,maxBatches:0,minimumAgeDays:0});
  const FIRST_RUN_SETTINGS = Object.freeze({...DEFAULTS,batchSize:5,maxBatches:1,minimumAgeDays:7});

  function immutable(value) {
    if (value && typeof value === 'object' && !Object.isFrozen(value)) {
      for (const child of Object.values(value)) immutable(child);
      Object.freeze(value);
    }
    return value;
  }

  function object(value, label) {
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error(`${label} must be an object.`);
    return value;
  }

  function integer(value, minimum, maximum, label) {
    if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < minimum || value > maximum) {
      throw new Error(`${label} must be an integer from ${minimum} through ${maximum}.`);
    }
    return value;
  }

  function timestamp(value, label) {
    if (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || value > 8640000000000000) {
      throw new Error(`${label} must be a finite nonnegative Unix timestamp in milliseconds.`);
    }
    return value;
  }

  function fileId(value) {
    if (typeof value !== 'string' || !/^libfile_[A-Za-z0-9][A-Za-z0-9_-]{0,255}$/.test(value)) throw new Error('An exact supported libfile_ identity is required.');
    return value;
  }

  function exactIds(values, label, maximum = 1000000) {
    if (!Array.isArray(values) || values.length > maximum) throw new Error(`${label} must be an array of at most ${maximum} exact file IDs.`);
    const seen = new Set();
    for (const value of values) {
      fileId(value);
      if (seen.has(value)) throw new Error(`${label} contains a duplicate exact file ID.`);
      seen.add(value);
    }
    return [...values];
  }

  function normalizeSettings(value = {}) {
    object(value,'Settings');
    if (Object.keys(value).some(key => !Object.hasOwn(DEFAULTS,key))) throw new Error('Settings contain an unsupported option.');
    const settings = {...DEFAULTS,...value};
    integer(settings.keepCount,1,1000000,'keepCount');
    integer(settings.batchSize,1,100,'batchSize');
    integer(settings.pauseMs,0,60000,'pauseMs');
    integer(settings.maxBatches,0,1000000,'maxBatches');
    if (typeof settings.minimumAgeDays !== 'number' || !Number.isFinite(settings.minimumAgeDays) || settings.minimumAgeDays < 0 || settings.minimumAgeDays > 365000) {
      throw new Error('minimumAgeDays must be a finite number from 0 through 365000.');
    }
    return immutable(settings);
  }

  function latestActivity(record) {
    object(record,'File record');
    const values = [];
    for (const field of TIME_FIELDS) {
      if (record[field] !== undefined && record[field] !== null) values.push(timestamp(record[field],field));
    }
    if (!values.length) throw new Error('A file needs at least one available valid timestamp.');
    return Math.max(...values);
  }

  function normalizeRecord(record) {
    object(record,'File record');
    fileId(record.id);
    if (record.type !== 'file' || (record.owned !== undefined && record.owned !== true) || (record.supported !== undefined && record.supported !== true)) {
      throw new Error('Only adapter-verified owned, supported file records may enter a retention inventory.');
    }
    if (record.name !== undefined && typeof record.name !== 'string') throw new Error('File display name must be text when provided.');
    if (record.sizeBytes !== undefined && record.sizeBytes !== null) integer(record.sizeBytes,0,Number.MAX_SAFE_INTEGER,'sizeBytes');
    const result = {id:record.id,name:record.name ?? '',type:'file',sizeBytes:record.sizeBytes ?? null};
    for (const field of TIME_FIELDS) result[field] = record[field] ?? null;
    result.latestActivityMs = latestActivity(result);
    return immutable(result);
  }

  function normalizeRecords(records) {
    if (!Array.isArray(records)) throw new Error('Inventory records must be an array.');
    const byId = new Map();
    for (const raw of records) {
      const record = normalizeRecord(raw), previous = byId.get(record.id);
      if (previous && JSON.stringify(previous) !== JSON.stringify(record)) throw new Error(`Inconsistent duplicate inventory identity: ${record.id}`);
      if (!previous) byId.set(record.id,record);
    }
    return immutable([...byId.values()]);
  }

  function compareNewest(left,right) {
    const activity = right.latestActivityMs - left.latestActivityMs;
    if (activity) return activity;
    return left.id < right.id ? -1 : left.id > right.id ? 1 : 0;
  }

  function compareOldest(left,right) {
    const activity = left.latestActivityMs - right.latestActivityMs;
    if (activity) return activity;
    return left.id < right.id ? -1 : left.id > right.id ? 1 : 0;
  }

  function cursor(value,label) {
    if (value !== null && (typeof value !== 'string' || value.length === 0)) throw new Error(`${label} must be an explicit opaque cursor or null.`);
    return value;
  }

  function validateInventory(records,witness) {
    const normalized = normalizeRecords(records);
    object(witness,'Inventory coverage witness');
    if ((witness.hasMore !== undefined && witness.hasMore !== false) ||
        ['partial','hiddenPartial'].some(key=>witness[key] !== undefined && witness[key] !== false) ||
        witness.complete !== undefined && witness.complete !== true) throw new Error('Inventory coverage flags must explicitly describe a complete terminal result.');
    if (witness.terminal !== true || witness.nextCursor !== null || witness.partial === true || witness.hiddenPartial === true || witness.complete === false || witness.hasMore === true) {
      throw new Error('Full inventory requires an explicit terminal cursor and no partial-coverage state.');
    }
    if (!Array.isArray(witness.pages) || !witness.pages.length) throw new Error('Full inventory requires a nonempty observed cursor-page chain.');
    if (witness.scopeKey !== undefined && (typeof witness.scopeKey !== 'string' || !witness.scopeKey)) throw new Error('Inventory scopeKey must be nonempty text.');
    if (witness.snapshotId !== undefined && (typeof witness.snapshotId !== 'string' || !witness.snapshotId)) throw new Error('Inventory snapshotId must be nonempty text.');
    const observed = new Set(), requested = new Set(), pages = [];
    let expectedCursor = null;
    for (let index=0;index<witness.pages.length;index++) {
      const page = object(witness.pages[index],'Inventory page');
      if (['partial','hiddenPartial'].some(key=>page[key] !== undefined && page[key] !== false) ||
          page.complete !== undefined && page.complete !== true) throw new Error('Inventory page coverage flags are invalid or partial.');
      const requestCursor = cursor(page.requestCursor,'requestCursor'), nextCursor = cursor(page.nextCursor,'nextCursor');
      if (requestCursor !== expectedCursor || requested.has(requestCursor)) throw new Error('Inventory cursor chain has a gap, cycle or repeated request.');
      requested.add(requestCursor);
      if (nextCursor !== null && requested.has(nextCursor)) throw new Error('Inventory cursor chain cycles to an earlier page.');
      const last = index === witness.pages.length-1;
      if ((last && (page.terminal !== true || nextCursor !== null)) || (!last && (page.terminal !== false || nextCursor === null))) {
        throw new Error('Only the final inventory page may explicitly terminate the cursor chain.');
      }
      if (page.partial === true || page.hiddenPartial === true || page.complete === false || page.hasMore === true && last) throw new Error('A partial inventory page cannot establish full coverage.');
      if (page.hasMore !== undefined && (typeof page.hasMore !== 'boolean' || page.hasMore === last)) throw new Error('Inventory page hasMore contradicts its cursor termination.');
      if (page.scopeKey !== undefined && page.scopeKey !== witness.scopeKey) throw new Error('Inventory pages changed scope.');
      if (page.snapshotId !== undefined && page.snapshotId !== witness.snapshotId) throw new Error('Inventory pages changed snapshot.');
      const ids = exactIds(page.ids,'Inventory page IDs');
      ids.forEach(id=>observed.add(id));
      pages.push({requestCursor,nextCursor,terminal:last,ids});
      expectedCursor=nextCursor;
    }
    const ids = new Set(normalized.map(record=>record.id));
    if (observed.size !== ids.size || [...observed].some(id=>!ids.has(id))) throw new Error('Inventory records do not match complete observed page-ID coverage.');
    if (witness.authoritativeTotal !== undefined && integer(witness.authoritativeTotal,0,1000000,'authoritativeTotal') !== normalized.length) {
      throw new Error('Authoritative total does not match the unique full-inventory file count.');
    }
    if (witness.pageCount !== undefined && integer(witness.pageCount,1,1000000,'pageCount') !== pages.length) throw new Error('Inventory pageCount does not match the page chain.');
    const normalizedWitness = {terminal:true,nextCursor:null,pages};
    if (witness.scopeKey !== undefined) normalizedWitness.scopeKey=witness.scopeKey;
    if (witness.snapshotId !== undefined) normalizedWitness.snapshotId=witness.snapshotId;
    if (witness.authoritativeTotal !== undefined) normalizedWitness.authoritativeTotal=witness.authoritativeTotal;
    return immutable({records:normalized,fileCount:normalized.length,coverage:{terminal:true,pageCount:pages.length,
      authoritativeTotal:witness.authoritativeTotal ?? null,scopeKey:witness.scopeKey ?? null,snapshotId:witness.snapshotId ?? null},
      witness:normalizedWitness});
  }

  function runTargets(targets, settings) {
    return settings.maxBatches ? targets.slice(0,settings.batchSize*settings.maxBatches) : targets;
  }

  function planRetention({records,witness,settings={},nowMs=Date.now(),deferredFiles=[],includeDeferred=false}) {
    const inventory = validateInventory(records,witness), configuration = normalizeSettings(settings);
    timestamp(nowMs,'nowMs');
    if (typeof includeDeferred!=='boolean') throw new Error('includeDeferred must be a Boolean.');
    if (!Array.isArray(deferredFiles) || deferredFiles.length>1000000) throw new Error('Deferred files must be an array of at most 1000000 entries.');
    const inventoryIds=new Set(inventory.records.map(record=>record.id)),deferredById=new Map();
    for (const entry of deferredFiles) {
      object(entry,'Deferred file');
      if (Object.keys(entry).some(key=>!['id','unresolved'].includes(key))) throw new Error('Deferred files contain an unsupported field.');
      if (entry.unresolved!==undefined && typeof entry.unresolved!=='boolean') throw new Error('Deferred unresolved state must be a Boolean.');
      const id=fileId(entry.id);
      if (deferredById.has(id) || !inventoryIds.has(id)) throw new Error('Deferred files must have unique exact identities in the active inventory.');
      deferredById.set(id,{id,unresolved:entry.unresolved===true});
    }
    const ordered = [...inventory.records].sort(compareNewest);
    const protectedRecords = ordered.slice(0,configuration.keepCount), protectedSet = new Set(protectedRecords.map(record=>record.id));
    const cutoffAtMs = configuration.minimumAgeDays > 0 ? nowMs-configuration.minimumAgeDays*86400000 : null;
    const ageProtected = ordered.filter(record=>!protectedSet.has(record.id) && cutoffAtMs !== null && record.latestActivityMs >= cutoffAtMs);
    const deferredRecords=ordered.filter(record=>{
      const entry=deferredById.get(record.id);
      return entry && (entry.unresolved || !includeDeferred);
    });
    const deferredIds=deferredRecords.map(record=>record.id),withheld=new Set(deferredIds);
    const targets = ordered.filter(record=>!protectedSet.has(record.id) && !withheld.has(record.id) && (cutoffAtMs === null || record.latestActivityMs < cutoffAtMs)).sort(compareOldest);
    const plan = {schema:SCHEMA,version:VERSION,createdAtMs:nowMs,settings:configuration,coverage:inventory.coverage,
      inventoryRecords:inventory.records,inventoryCount:ordered.length,protectedIds:protectedRecords.map(record=>record.id),protectedRecords,
      ageProtectedIds:ageProtected.map(record=>record.id),eligibleTargets:targets,eligibleTargetIds:targets.map(record=>record.id),cutoffAtMs,
      deferredFiles:[...deferredById.values()],deferredIds,deferredRecords,includeDeferred};
    return withTargets(plan,[],targets);
  }

  function withTargets(plan, excludedRecords, targets) {
    const authorized=runTargets(targets,plan.settings);
    return immutable({...plan,excludedIds:excludedRecords.map(record=>record.id),excludedRecords,
      targets,targetIds:targets.map(record=>record.id),runTargets:authorized,runTargetIds:authorized.map(record=>record.id),
      noTargets:authorized.length===0});
  }

  function withExclusions(plan, ids) {
    object(plan,'Frozen retention plan');
    if (plan.schema!==SCHEMA || !Object.isFrozen(plan) || !Object.isFrozen(plan.eligibleTargetIds)) throw new Error('An immutable reviewable plan is required.');
    const excluded=exactIds(ids,'Excluded IDs'),allowed=new Set(plan.eligibleTargetIds),excludedSet=new Set(excluded);
    if (excluded.some(id=>!allowed.has(id))) throw new Error('Exclusions must belong to this frozen plan’s original eligible targets.');
    const excludedRecords=plan.eligibleTargets.filter(record=>excludedSet.has(record.id));
    const targets=plan.eligibleTargets.filter(record=>!excludedSet.has(record.id));
    return withTargets(plan,excludedRecords,targets);
  }

  function reviewRecord(plan, record, newest, excluded, authorized, deferred, deferredById) {
    const reasons=[];
    if (newest.has(record.id)) reasons.push('NEWEST_N');
    if (plan.cutoffAtMs!==null && record.latestActivityMs>=plan.cutoffAtMs) reasons.push('AGE_WINDOW');
    if (excluded.has(record.id)) reasons.push('USER_EXCLUDED');
    if (deferred.has(record.id)) reasons.push('DEFERRED_FAILURE');
    const runOrder=authorized.get(record.id) ?? null;
    return {...record,role:excluded.has(record.id)?'excluded':reasons.length?'protected':'candidate',
      reasons:reasons.length?reasons:['ELIGIBLE_OLDER'],runOrder,
      previouslyFailed:deferredById.has(record.id),retryUnresolved:deferredById.get(record.id)?.unresolved ?? false};
  }

  function reviewPlan(plan,{query='',role='all',page=1,pageSize=25}={}) {
    object(plan,'Frozen retention plan');
    if (plan.schema!==SCHEMA || !Object.isFrozen(plan)) throw new Error('An immutable plan is required for review.');
    if (typeof query!=='string' || query.length>1024 || !['all','run','other','candidate','protected','excluded','deferred'].includes(role)) throw new Error('Invalid local review filter.');
    integer(page,1,1000000,'Review page');integer(pageSize,1,100,'Review page size');
    const newest=new Set(plan.protectedIds),excluded=new Set(plan.excludedIds),needle=query.trim().toLowerCase();
    const authorized=new Map(plan.runTargetIds.map((id,index)=>[id,index+1]));
    const deferred=new Set(plan.deferredIds || []),deferredById=new Map((plan.deferredFiles || []).map(entry=>[entry.id,entry]));
    const counts={candidate:plan.targets.length,run:plan.runTargets.length,other:plan.targets.length-plan.runTargets.length,
      protected:new Set([...plan.protectedIds,...plan.ageProtectedIds,...deferred]).size,excluded:plan.excludedIds.length,deferred:deferredById.size};
    const source=role==='run'?plan.runTargets:['other','candidate'].includes(role)?plan.targets:plan.inventoryRecords;
    const matches=[];
    for (const record of source) {
      const row=reviewRecord(plan,record,newest,excluded,authorized,deferred,deferredById);
      if (role==='deferred' && !deferredById.has(record.id)) continue;
      if (role==='other' && row.runOrder!==null) continue;
      if (['protected','excluded'].includes(role) && row.role!==role) continue;
      if (!needle || record.id.toLowerCase().includes(needle) || record.name.toLowerCase().includes(needle)) matches.push(row);
    }
    const pageCount=Math.max(1,Math.ceil(matches.length/pageSize)),currentPage=Math.min(page,pageCount);
    return immutable({records:matches.slice((currentPage-1)*pageSize,currentPage*pageSize),
      total:plan.inventoryCount,matchedCount:matches.length,page:currentPage,pageCount,pageSize,counts});
  }

  function exportPlan(plan) {
    object(plan,'Frozen retention plan');
    if(plan.schema!==SCHEMA || !Object.isFrozen(plan)) throw new Error('An immutable plan is required for export.');
    // Full filenames and metadata are an explicit local download, outside the run journal.
    const newest=new Set(plan.protectedIds),excluded=new Set(plan.excludedIds);
    const authorized=new Map(plan.runTargetIds.map((id,index)=>[id,index+1]));
    const deferred=new Set(plan.deferredIds || []),deferredById=new Map((plan.deferredFiles || []).map(entry=>[entry.id,entry]));
    const records=plan.inventoryRecords.map(record=>reviewRecord(plan,record,newest,excluded,authorized,deferred,deferredById));
    return immutable({schema:'space-retention-review/v1',createdAt:new Date(plan.createdAtMs).toISOString(),
      settings:plan.settings,scopeKey:plan.coverage.scopeKey,cutoffAtMs:plan.cutoffAtMs,
      inventoryCount:plan.inventoryCount,eligibleTargetIds:plan.eligibleTargetIds,targetIds:plan.targetIds,runTargetIds:plan.runTargetIds,
      protectedIds:plan.protectedIds,ageProtectedIds:plan.ageProtectedIds,excludedIds:plan.excludedIds,
      deferredFiles:plan.deferredFiles || [],deferredIds:plan.deferredIds || [],includeDeferred:plan.includeDeferred ?? false,
      records,resumeAuthority:false,permanentDeletion:false});
  }

  function validateBatch({plan,currentRecords,currentWitness,batchIds=[],completedIds=[],deferredIds=[],additionalProtectedIds=[]}) {
    object(plan,'Frozen retention plan');
    if (plan.schema !== SCHEMA || !Object.isFrozen(plan) || !Object.isFrozen(plan.protectedIds) || !Object.isFrozen(plan.targetIds)) throw new Error('An immutable retention plan is required.');
    const current = validateInventory(currentRecords,currentWitness);
    if (current.coverage.scopeKey !== plan.coverage.scopeKey) throw new Error('Current inventory changed the frozen plan scope.');
    const batch = exactIds(batchIds,'Batch IDs',plan.settings.batchSize), completed = exactIds(completedIds,'Completed IDs'), deferred = exactIds(deferredIds,'Deferred IDs');
    const latchedProtection = exactIds(additionalProtectedIds,'Additional protected IDs');
    const original = new Map(plan.inventoryRecords.map(record=>[record.id,record])), currentById = new Map(current.records.map(record=>[record.id,record]));
    const targets = new Set(plan.targetIds), completedSet = new Set(completed), deferredSet = new Set(deferred);
    if ([...completed,...deferred].some(id=>!targets.has(id)) || completed.some(id=>deferredSet.has(id))) throw new Error('Completed/deferred identities must be disjoint exact planned targets.');
    const top = [...current.records].sort(compareNewest).slice(0,plan.settings.keepCount).map(record=>record.id);
    const frozenProtection = new Set([...plan.protectedIds,...plan.ageProtectedIds,...(plan.excludedIds || []),...(plan.deferredIds || []),...latchedProtection]);
    const protectedSet = new Set([...frozenProtection,...top]);
    const arrivals = current.records.filter(record=>!original.has(record.id)).map(record=>record.id);
    arrivals.forEach(id=>protectedSet.add(id));
    const exceptions = [], changed = [];
    for (const record of current.records) {
      const before = original.get(record.id);
      if (!before || completedSet.has(record.id) || !targets.has(record.id)) continue;
      if (record.latestActivityMs !== before.latestActivityMs || TIME_FIELDS.some(field=>record[field]!==before[field])) {
        protectedSet.add(record.id);changed.push(record.id);exceptions.push({id:record.id,reason:'ACTIVITY_CHANGED_PROTECTED'});
      } else if (record.name !== before.name || record.sizeBytes !== before.sizeBytes) {
        protectedSet.add(record.id);changed.push(record.id);exceptions.push({id:record.id,reason:'METADATA_CHANGED_PROTECTED'});
      }
    }
    const missingProtected = [...frozenProtection].filter(id=>!currentById.has(id));
    const missingTargets = plan.targetIds.filter(id=>!completedSet.has(id) && !deferredSet.has(id) && !currentById.has(id));
    const completedStillPresent = completed.filter(id=>currentById.has(id));
    missingProtected.forEach(id=>exceptions.push({id,reason:'FROZEN_PROTECTED_ID_MISSING'}));
    missingTargets.forEach(id=>exceptions.push({id,reason:'MISSING_WITHOUT_EXACT_RECEIPT'}));
    completedStillPresent.forEach(id=>exceptions.push({id,reason:'COMPLETED_ID_STILL_PRESENT'}));
    deferred.forEach(id=>exceptions.push({id,reason:'DEFERRED'}));
    (plan.excludedIds || []).forEach(id=>exceptions.push({id,reason:'USER_EXCLUDED'}));
    (plan.deferredIds || []).forEach(id=>exceptions.push({id,reason:'DEFERRED_FAILURE'}));
    const remaining = plan.targets.filter(record=>currentById.has(record.id) && !completedSet.has(record.id) && !deferredSet.has(record.id) && !protectedSet.has(record.id));
    const remainingSet = new Set(remaining.map(record=>record.id));
    const invalidBatchIds = batch.filter(id=>!remainingSet.has(id));
    const preservedPlannedTargetIds = plan.targetIds.filter(id=>protectedSet.has(id) && !completedSet.has(id));
    const exceptionIds = [...new Set(exceptions.map(entry=>entry.id))];
    return immutable({valid:missingProtected.length===0 && missingTargets.length===0 && completedStillPresent.length===0 && invalidBatchIds.length===0,
      batchIds:batch,invalidBatchIds,excludedIds:plan.excludedIds || [],protectedIds:[...protectedSet],currentTopNIds:top,newArrivalIds:arrivals,changedIds:changed,
      missingProtectedIds:missingProtected,missingTargetIds:missingTargets,completedStillPresentIds:completedStillPresent,completedIds:completed,deferredIds:deferred,
      remainingIds:remaining.map(record=>record.id),remainingRecords:remaining,remainingCount:remaining.length,
      preservedPlannedTargetIds,exceptions,exceptionIds,exceptionCount:exceptionIds.length,
      requiresReconciliation:missingProtected.length>0 || missingTargets.length>0 || completedStillPresent.length>0,
      finished:remaining.length===0 && missingProtected.length===0 && missingTargets.length===0 && completedStillPresent.length===0 && deferred.length===0,
      finishedWithExtraProtection:remaining.length===0 && preservedPlannedTargetIds.length>0});
  }

  function reconcileReceipt({submittedIds,receipt={}}) {
    const submitted = exactIds(submittedIds,'Submitted IDs',100);
    if (!submitted.length) throw new Error('A batch receipt needs at least one submitted exact ID.');
    object(receipt,'Normalized batch receipt');
    const succeeded = exactIds(receipt.succeededIds ?? [],'Succeeded IDs',100), failed = exactIds(receipt.failedIds ?? [],'Failed IDs',100);
    const reportedUnknown = exactIds(receipt.unknownIds ?? [],'Unknown IDs',100);
    const notAttempted = exactIds(receipt.notAttemptedIds ?? [],'Not attempted IDs',100);
    const submittedSet = new Set(submitted), reported = new Set();
    for (const id of [...succeeded,...failed,...reportedUnknown,...notAttempted]) {
      if (!submittedSet.has(id) || reported.has(id)) throw new Error('Batch receipt contains foreign or contradictory exact identities.');
      reported.add(id);
    }
    const unknown = submitted.filter(id=>reportedUnknown.includes(id) || !reported.has(id));
    return immutable({submittedIds:submitted,succeededIds:succeeded,failedIds:failed,unknownIds:unknown,notAttemptedIds:notAttempted,
      submittedCount:submitted.length-notAttempted.length,succeededCount:succeeded.length,failedCount:failed.length,unknownCount:unknown.length,
      complete:succeeded.length===submitted.length,settled:unknown.length===0,canContinue:unknown.length===0 && notAttempted.length===0,
      outcome:unknown.length?'UNKNOWN':notAttempted.length?'NOT_ATTEMPTED':failed.length?'SETTLED_WITH_FAILURES':'SUCCEEDED'});
  }

  function targetRefreshContext({plan,batchIds=[],additionalProtectedRecords=[]}) {
    object(plan,'Frozen retention plan');
    if (plan.schema !== SCHEMA || !Object.isFrozen(plan) || !Object.isFrozen(plan.protectedRecords)) throw new Error('An immutable retention plan is required.');
    const batch = exactIds(batchIds,'Target-refresh batch IDs',plan.settings.batchSize);
    const initialTargets = new Set(plan.runTargetIds);
    if (batch.some(id=>!initialTargets.has(id))) throw new Error('Target refresh may queue only exact initial planned targets.');
    const frozenById = new Map([...plan.protectedRecords,...(plan.excludedRecords || [])].map(record=>[record.id,record]));
    const protection = new Map(frozenById);
    for (const record of normalizeRecords(additionalProtectedRecords)) {
      const frozen = frozenById.get(record.id);
      if (frozen && record.latestActivityMs < frozen.latestActivityMs) throw new Error('Latched protection cannot lower a frozen protected activity baseline.');
      protection.set(record.id,record);
    }
    return {batch,protection,requestedIds:[...new Set([...protection.keys(),...batch])]};
  }

  function targetRefreshIds(options) {
    return immutable(targetRefreshContext(options).requestedIds);
  }

  function validateTargetRefresh({plan,batchIds=[],records,witness,additionalProtectedRecords=[]}) {
    const context = targetRefreshContext({plan,batchIds,additionalProtectedRecords});
    const normalized = normalizeRecords(records);
    object(witness,'Targeted refresh witness');
    if (!['TARGETED_ID_REFRESH','allowlist'].includes(witness.kind) || witness.complete !== true ||
        ['terminal','authoritativeTotal','pages'].some(key=>Object.hasOwn(witness,key)) ||
        ['partial','hiddenPartial'].some(key=>witness[key] !== undefined && witness[key] !== false)) {
      throw new Error('An explicit complete targeted-ID witness is required; it cannot claim a global census.');
    }
    if ((witness.scopeKey ?? null) !== plan.coverage.scopeKey) throw new Error('Targeted refresh changed the frozen plan scope.');
    const requested = exactIds(witness.requestedIds,'Witness requested IDs');
    const observed = exactIds(witness.observedIds,'Witness observed IDs');
    const missing = exactIds(witness.missingIds,'Witness missing IDs');
    const sameSet = (left,right) => {
      if (left.length !== right.length) return false;
      const rightSet = new Set(right);
      return left.every(id=>rightSet.has(id));
    };
    if (!sameSet(requested,context.requestedIds)) throw new Error('Targeted request does not match frozen protection plus exact candidates.');
    const requestedSet = new Set(requested), observedSet = new Set(observed), missingSet = new Set(missing);
    if (observed.some(id=>!requestedSet.has(id) || missingSet.has(id)) || missing.some(id=>!requestedSet.has(id)) ||
        observed.length+missing.length !== requested.length || !sameSet(observed,normalized.map(record=>record.id))) {
      throw new Error('Observed and missing IDs must exactly partition the targeted request and returned records.');
    }
    const currentById = new Map(normalized.map(record=>[record.id,record]));
    const missingProtectedIds = [...context.protection.keys()].filter(id=>!observedSet.has(id));
    const missingCandidateIds = context.batch.filter(id=>!observedSet.has(id));
    const activityRegressions = [], protection = new Map(context.protection);
    for (const [id,baseline] of context.protection) {
      const current = currentById.get(id);
      if (!current) continue;
      if (current.latestActivityMs < baseline.latestActivityMs) {
        activityRegressions.push({id,baselineLatestActivityMs:baseline.latestActivityMs,currentLatestActivityMs:current.latestActivityMs});
      } else protection.set(id,current);
    }
    const original = new Map(plan.inventoryRecords.map(record=>[record.id,record]));
    const newlyProtectedRecords = [], changed = [], safeBatchIds = [], rejectedBatchIds = [];
    for (const id of context.batch) {
      const current = currentById.get(id), before = original.get(id);
      if (!current) { rejectedBatchIds.push(id); continue; }
      if (protection.has(id)) { rejectedBatchIds.push(id); continue; }
      const activityChanged = current.latestActivityMs !== before.latestActivityMs || TIME_FIELDS.some(field=>current[field]!==before[field]);
      const metadataChanged = current.name !== before.name || current.sizeBytes !== before.sizeBytes;
      if (activityChanged || metadataChanged) {
        protection.set(id,current);newlyProtectedRecords.push(current);rejectedBatchIds.push(id);
        changed.push({id,reason:activityChanged?'ACTIVITY_CHANGED_PROTECTED':'METADATA_CHANGED_PROTECTED'});
      } else safeBatchIds.push(id);
    }
    const errors = [];
    if (missingProtectedIds.length) errors.push({code:'PROTECTED_ID_MISSING',ids:missingProtectedIds});
    if (missingCandidateIds.length) errors.push({code:'CANDIDATE_ID_MISSING_WITHOUT_RECEIPT',ids:missingCandidateIds});
    if (activityRegressions.length) errors.push({code:'PROTECTED_ACTIVITY_REGRESSED',ids:activityRegressions.map(record=>record.id)});
    const valid = errors.length===0;
    return immutable({kind:'TARGETED_RETENTION_ASSESSMENT',globalInventoryVerified:false,valid,canSubmit:valid && safeBatchIds.length>0,
      requestedIds:requested,observedIds:observed,missingIds:missing,requestedBatchIds:context.batch,safeBatchIds,rejectedBatchIds,
      protectedIds:[...new Set([...protection.keys(),...plan.ageProtectedIds,...(plan.deferredIds || [])])],protectedRecords:[...protection.values()],
      requiredProtectedIds:[...context.protection.keys()],newlyProtectedIds:newlyProtectedRecords.map(record=>record.id),newlyProtectedRecords,
      changed,changedIds:changed.map(record=>record.id),missingProtectedIds,missingCandidateIds,activityRegressions,requiresReconciliation:!valid,errors,records:normalized});
  }

  globalThis.LCLTSpacePolicy = Object.freeze({version:VERSION,DEFAULTS,FIRST_RUN_SETTINGS,normalizeSettings,fileId,latestActivity,
    normalizeRecord,normalizeRecords,compareNewest,compareOldest,validateInventory,planRetention,planImmutable:planRetention,withExclusions,reviewPlan,exportPlan,
    validateBatch,reconcileReceipt,targetRefreshIds,validateTargetRefresh});
})();
