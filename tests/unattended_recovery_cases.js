'use strict';
// Execute shipped recovery/scanning functions. No network or user Library is used.
const assert = require('node:assert/strict');
const vm = require('node:vm');
module.exports = async function(scanner, sourceFunction) {
  let cases=0;
  async function test(name, run) { try { await run(); cases++; } catch(e) {e.message=name+': '+e.message; throw e;} }
  function fixture() {
    const f={now:0,present:new Set(['libfile_a','libfile_b']),selected:new Set(),kind:'READY',healthy:true,
      route:true,busy:false,count:2,cancels:0,confirms:0,checks:0,foreignDialogs:0,step(){},afterCheck(){},cancelWorks:true};
    f.state={currentBatchDeleteInvoked:true,protectedIds:new Set(['libfile_p']),protectedRecords:[{itemId:'libfile_p'}],
      processedBatchCount:0,completedBatchCount:0,partialBatchCount:0,confirmedDeletedCount:0,deletedIds:new Set(),
      deferredIds:new Set(),movedIds:new Set(),deferredRecords:[],recoveryDismissals:[],consecutiveNoProgressBatches:0,
      currentBatchRecords:[{itemId:'libfile_a'},{itemId:'libfile_b'}],stopRequested:false,deleteAttemptLog:[],
      currentBatchDestructiveStarted:true,confirmationDeleteInvocations:1,firstBatchVerified:false,protectedSetStable:true};
    f.confirm={isConnected:true,getAttribute:k=>k==='data-testid'?f.testid||'confirm-delete-recall-file-button':null};
    f.cancel={isConnected:true,enabled:true,click(){f.cancels++;if(f.cancelWorks)f.kind='NONE';}};
    f.dialog={isConnected:true,getAttribute:k=>k==='aria-busy'&&f.busy?'true':null,querySelector:s=>
      s.startsWith('h1')?{textContent:f.heading??`Delete ${f.count} files?`}:f.busy?{}:null};
    const presence=ids=>({authoritative:f.healthy,tableHealth:{healthy:f.healthy,reason:f.healthy?null:'lost boundary'},
      present:ids.filter(id=>f.present.has(id)), absent:ids.filter(id=>!f.present.has(id)),
      presentSelected:ids.filter(id=>f.present.has(id)&&f.selected.has(id)),
      presentUnselected:ids.filter(id=>f.present.has(id)&&!f.selected.has(id))});
    f.inspection=()=>({kind:f.kind,dialog:f.dialog,confirmationDeleteButton:f.confirm,
      evidence:{containsRecoverableTrashText:f.recoverable!==false},diagnostics:[]});
    const guard=()=>{if(!f.route)throw new Error('scope changed');};
    f.ctx=vm.createContext({console,Date,Set,Map,WeakSet,JSON,
      state:f.state, CONFIG:{deleteMaxAttempts:2,deleteAttemptTimeoutMs:10000,deleteNoProgressMs:2000,
        deleteProgressPollMs:250,residualReadyStableMs:1000,recoverySettleTimeoutMs:3000,
        keepCount:1,libraryScope:'all',maxConsecutiveNoProgressBatches:3,batchSize:2,
        operationTimeoutMs:10000,bottomPauseMs:100,bottomStableRounds:2,repeatBatchPauseMs:100,maxBatchesPerRun:0},
      performance:{now:()=>f.now},sleep:async ms=>{f.now+=ms;f.step();},
      validateRoute:guard,validateDocumentsView:guard,
      assertProtectedNotSelected:()=>{if([...f.selected].some(id=>f.state.protectedIds.has(id)))throw new Error('protected selected');},
      assertSelectedRowsBelowCurrentBoundary:ids=>{if(!f.healthy||ids.some(id=>f.state.protectedIds.has(id)))throw new Error('unsafe boundary');},
      verifyProtectedSet:async()=>{guard();f.checks++;f.afterCheck();if(!f.healthy)throw new Error('lost boundary');},
      authoritativeBatchPresence:presence,batchPresence:presence,confirmationInspection:f.inspection,
      visibleDeleteDialogs:()=>f.kind==='NONE'?[]:Array(1+f.foreignDialogs).fill(f.dialog),
      dialogControlRecords:()=>f.controls??[{control:f.cancel,label:'Cancel',associationMode:'dialog-descendant'}],
      composedContains:(dialog,control)=>dialog===f.dialog&&(control===f.confirm||control===f.cancel)&&!f.notContained,
      isVisibleEnabledControl:c=>c.isConnected&&c.enabled!==false,
      selectedNativeIds:()=>[...f.selected],
      clearSelectionByIds:async(_,ids)=>{if(f.clearFails)throw new Error('clear failed');ids.forEach(id=>f.selected.delete(id));},
      ensureIdsSelected:async(_,ids)=>ids.forEach(id=>f.selected.add(id)),
      reconcilePreparedSelection:async(_,ids)=>ids.forEach(id=>f.selected.add(id)),
      clickNativeConfirmation:()=>{f.confirms++;},clickBoundedNativeRetry:async()=>{throw new Error('unimplemented native retry fixture');},
      writeRecoveryJournal:async()=>{},moveDeferredBatch:async()=>0,setStatus:()=>{},ui:{progress:{}},refreshReport:async()=>{},visibleDialogDiagnostics:()=>[]});
    for(const name of ['normalizeSpace','sameIdSet','createNativeRetryContext','inspectResidualDismissal',
      'dismissSettledResidualDialog','waitForDeletionProgress','finalizeSettledBatch','deleteSelectedBatch',
      'analyzeProtectedEnvelope','redactedReportValue','scrubSensitiveString','terminalPhase'])
      vm.runInContext(sourceFunction(scanner,name),f.ctx);
    f.ids=['libfile_a','libfile_b'];
    f.candidate=()=>f.ctx.inspectResidualDismissal(f.ids,f.inspection(),presence(f.ids));
    f.wait=()=>f.ctx.waitForDeletionProgress(f.ids,1,new WeakSet([f.confirm]),{confirmationIssued:true,evidence:[]});
    return f;
  }
  await test('exact idle residual dialog offers only its own Cancel',()=>{const f=fixture();assert.equal(f.candidate().button,f.cancel);});
  for(const variant of ['wrongCount','foreignSelection','protectedResidual','busy','wrongTestId','unrecoverable','twoDialogs','detached','unowned','notContained','noCancel','spatialCancel','duplicateCancel','noHeading','unknownTable']) {
    await test('do not dismiss unsafe residual: '+variant,()=>{
      const f=fixture();
      if(variant==='wrongCount')f.count=3;
      if(variant==='foreignSelection')f.selected.add('libfile_foreign');
      if(variant==='protectedResidual')f.state.protectedIds.add('libfile_a');
      if(variant==='busy')f.busy=true;
      if(variant==='wrongTestId')f.testid='unrelated-delete';
      if(variant==='unrecoverable')f.recoverable=false;
      if(variant==='twoDialogs')f.foreignDialogs=1;
      if(variant==='detached')f.dialog.isConnected=false;
      if(variant==='unowned')f.state.currentBatchDeleteInvoked=false;
      if(variant==='notContained')f.notContained=true;
      if(variant==='noCancel')f.controls=[];
      if(variant==='spatialCancel')f.controls=[{control:f.cancel,label:'Cancel',associationMode:'dialog-spatial-region'}];
      if(variant==='duplicateCancel')f.controls=Array(2).fill({control:f.cancel,label:'Cancel',associationMode:'dialog-descendant'});
      if(variant==='noHeading')f.heading='Delete everything forever';
      if(variant==='unknownTable')f.healthy=false;
      assert.equal(f.candidate(),null); assert.equal(f.cancels,0);
    });
  }
  await test('partial result with repeated ready button cancels once without another Delete',async()=>{
    const f=fixture();f.present.delete('libfile_a');f.count=1;
    const r=await f.wait();assert.equal(f.cancels,1);assert.equal(f.confirms,0);assert.equal(r.residualDialogDismissed,true);assert.deepEqual(Array.from(r.presence.present),['libfile_b']);
  });
  await test('partial result whose heading retains the submitted count recovers without another Delete',async()=>{
    const f=fixture();f.present.delete('libfile_a');
    const r=await f.wait();assert.equal(f.cancels,1);assert.equal(f.confirms,0);
    assert.equal(r.residualDialogDismissed,true);assert.equal(r.presence.present.length,1);
  });
  await test('reported 100 submitted 25 absent 75 residual case settles with original-count heading',async()=>{
    const f=fixture();f.ids=Array.from({length:100},(_,i)=>'libfile_target_'+i);
    f.state.currentBatchRecords=f.ids.map(itemId=>({itemId}));
    f.state.protectedIds=new Set(Array.from({length:520},(_,i)=>'libfile_protected_'+i));
    f.present=new Set(f.ids.slice(25));f.count=100;
    const r=await f.wait();assert.equal(r.presence.absent.length,25);assert.equal(r.presence.present.length,75);
    assert.equal(f.cancels,1);assert.equal(f.confirms,0);assert.equal(f.state.confirmedDeletedCount,0);
    assert.equal(f.state.recoveryDismissals[0].displayedCount,100);
    assert.equal(f.state.recoveryDismissals[0].submittedCount,100);
    assert.equal(f.state.recoveryDismissals[0].residualCount,75);
  });
  for(const variant of ['unownedSubmittedId','duplicateSubmittedId','protectedAbsentId','staleEarlierAttemptCount','intermediateCount','busyOriginalCount','disabledCancel']) {
    await test('original-count recovery still rejects '+variant,()=>{
      const f=fixture();f.present.delete('libfile_a');
      if(variant==='unownedSubmittedId')f.state.currentBatchRecords=[{itemId:'libfile_b'}];
      if(variant==='duplicateSubmittedId')f.ids=['libfile_a','libfile_b','libfile_b'];
      if(variant==='protectedAbsentId')f.state.protectedIds.add('libfile_a');
      if(variant==='staleEarlierAttemptCount')f.ids=['libfile_b'];
      if(variant==='intermediateCount'){
        f.ids.push('libfile_c');f.state.currentBatchRecords.push({itemId:'libfile_c'});
      }
      if(variant==='busyOriginalCount')f.busy=true;
      if(variant==='disabledCancel')f.cancel.enabled=false;
      assert.equal(f.candidate(),null);assert.equal(f.cancels,0);
    });
  }
  await test('partial presence alone cannot recover before our confirmation',async()=>{
    const f=fixture();f.present.delete('libfile_a');
    await assert.rejects(f.ctx.waitForDeletionProgress(f.ids,1,new WeakSet([f.confirm]),{confirmationIssued:false,evidence:[]}),/settled state/);
    assert.equal(f.cancels,0);assert.equal(f.confirms,0);
  });
  await test('original-count partial dialog waits until its busy state clears',async()=>{
    const f=fixture();f.present.delete('libfile_a');f.busy=true;
    f.step=()=>{if(f.now>=1500)f.busy=false;};
    await f.wait();assert.ok(f.now>=3500);assert.equal(f.cancels,1);assert.equal(f.confirms,0);
  });
  await test('heading change from submitted to residual resets the stable timer',async()=>{
    const f=fixture();f.present.delete('libfile_a');
    f.step=()=>{if(f.now>=750)f.count=1;};
    await f.wait();assert.ok(f.now>=2750);assert.equal(f.cancels,1);
  });
  await test('even an otherwise allowed heading change during recheck prevents Cancel',async()=>{
    const f=fixture();f.present.delete('libfile_a');const c=f.candidate();
    f.afterCheck=()=>{f.count=1;};
    await assert.rejects(f.ctx.dismissSettledResidualDialog(f.ids,c),/changed/);assert.equal(f.cancels,0);
  });
  await test('full failure requires an observed post-confirmation transition',async()=>{
    const f=fixture();await assert.rejects(f.wait(),/settled state/);assert.equal(f.cancels,0);assert.equal(f.confirms,0);
  });
  await test('full failure can recover after busy returns to exact idle dialog',async()=>{
    const f=fixture();f.kind='PENDING';f.step=()=>{if(f.now>=500&&f.cancels===0)f.kind='READY';};
    const r=await f.wait();assert.equal(r.presence.present.length,2);assert.equal(f.cancels,1);assert.equal(f.confirms,0);
  });
  await test('replacement confirm button cannot authorize repeated Delete',async()=>{
    const f=fixture();f.present.delete('libfile_a');f.count=1;
    await f.ctx.waitForDeletionProgress(f.ids,1,new WeakSet(),{confirmationIssued:true,evidence:[]});
    assert.equal(f.confirms,0);assert.equal(f.cancels,1);
  });
  await test('changing residual resets the stable readiness timer',async()=>{
    const f=fixture();f.ids.push('libfile_c');f.present.add('libfile_c');f.present.delete('libfile_a');
    f.state.currentBatchRecords.push({itemId:'libfile_c'});
    let changed=false;f.step=()=>{if(f.now>=750&&!changed){changed=true;f.present.delete('libfile_b');f.count=1;}};
    await f.wait();assert.ok(f.now>=2750);assert.equal(f.cancels,1);
  });
  await test('a changed dialog during boundary verification is not cancelled',async()=>{
    const f=fixture(),c=f.candidate();f.afterCheck=()=>{f.count=99;};
    await assert.rejects(f.ctx.dismissSettledResidualDialog(f.ids,c),/changed/);assert.equal(f.cancels,0);
  });
  await test('ineffective Cancel is a bounded hard stop',async()=>{
    const f=fixture();f.cancelWorks=false;
    await assert.rejects(f.ctx.dismissSettledResidualDialog(f.ids,f.candidate()),/did not restore/);assert.equal(f.cancels,1);
  });
  await test('lost protection during recovery prevents cancellation',async()=>{
    const f=fixture(),c=f.candidate();f.afterCheck=()=>{f.healthy=false;};
    await assert.rejects(f.ctx.dismissSettledResidualDialog(f.ids,c),/lost boundary/);assert.equal(f.cancels,0);
  });
  await test('temporary unmount does not prove deletion and can recover inside deadline',async()=>{
    const f=fixture();f.healthy=false;f.kind='NONE';f.step=()=>{if(f.now>=1000){f.healthy=true;f.present.clear();}};
    const r=await f.wait();assert.equal(r.presence.absent.length,2);assert.equal(f.cancels,0);
  });
  await test('an unmounted table through the deadline stops without accounting',async()=>{
    const f=fixture();f.healthy=false;f.present.clear();f.kind='NONE';
    await assert.rejects(f.wait(),/settled state/);assert.equal(f.state.confirmedDeletedCount,0);
  });
  await test('partial batch counts only verified absence and retains failures separately',async()=>{
    const f=fixture();f.kind='NONE';f.present.delete('libfile_a');f.selected.add('libfile_b');
    const r=await f.ctx.finalizeSettledBatch(f.state.currentBatchRecords,2);
    assert.equal(r.deleted,1);assert.equal(r.deferred,1);assert.equal(f.state.confirmedDeletedCount,1);
    assert.equal(f.state.completedBatchCount,0);assert.equal(f.state.processedBatchCount,1);
    assert.equal(f.state.deferredIds.has('libfile_b'),true);assert.equal(f.state.deletedIds.has('libfile_b'),false);
    assert.equal(f.selected.size,0);assert.equal(f.state.currentBatchDeleteInvoked,false);
  });
  for(const failure of ['dialog','lostBoundary','foreignSelection','clearFailure']) await test('unsafe finalization never advances counts: '+failure,async()=>{
    const f=fixture();f.kind='NONE';f.present.delete('libfile_a');f.selected.add('libfile_b');
    if(failure==='dialog')f.kind='READY';if(failure==='lostBoundary')f.healthy=false;
    if(failure==='foreignSelection')f.selected.add('libfile_other');if(failure==='clearFailure')f.clearFails=true;
    await assert.rejects(f.ctx.finalizeSettledBatch(f.state.currentBatchRecords,2));
    assert.equal(f.state.confirmedDeletedCount,0);assert.equal(f.state.deferredIds.size,0);assert.equal(f.state.currentBatchDeleteInvoked,true);
  });
  await test('residual retries target only the remaining IDs and then defer',async()=>{
    const f=fixture();f.kind='NONE';const submitted=[];
    f.ctx.invokeNativeDelete=async(ids,attempt)=>{submitted.push([...ids]);f.state.currentBatchDeleteInvoked=true;
      f.selected.clear();if(attempt===1)f.present.delete('libfile_a');
      return {invocation:{attemptNumber:attempt},clickedConfirmations:new WeakSet(),retryContext:{confirmationIssued:true,evidence:[]}};};
    const r=await f.ctx.deleteSelectedBatch(f.state.currentBatchRecords);
    assert.deepEqual(submitted,[['libfile_a','libfile_b'],['libfile_b']]);assert.equal(r.deleted,1);assert.equal(r.deferred,1);
    assert.equal(f.state.deleteAttemptLog.length,2);assert.equal(f.state.currentBatchDestructiveStarted,false);
  });
  await test('Stop prevents another native retry after current response settles',async()=>{
    const f=fixture();f.kind='NONE';let invocations=0;
    f.ctx.invokeNativeDelete=async()=>{invocations++;f.state.currentBatchDeleteInvoked=true;f.state.stopRequested=true;f.selected.clear();
      return {invocation:{},clickedConfirmations:new WeakSet(),retryContext:{confirmationIssued:true,evidence:[]}};};
    await f.ctx.deleteSelectedBatch(f.state.currentBatchRecords);assert.equal(invocations,1);assert.equal(f.state.stopRequested,true);
  });
  await test('exclusions do not make a protected or deferred row eligible in the scanner',async()=>{
    const f=fixture();f.kind='NONE';f.state.deferredIds.add('libfile_a');
    const rows=['libfile_p','libfile_a','libfile_b','libfile_c'].map(itemId=>({itemId,kind:'file',getAttribute:()=>itemId}));
    Object.assign(f.ctx,{getMountedRows:()=>rows,orderedNativeRecords:()=>rows,
      commitProtectedEnvelope:()=>{},waitForSettle:async()=>{},assertNotStopped:()=>{},
      isNativeItemId:id=>id.startsWith('libfile_'),isRowSelected:r=>f.selected.has(r.itemId),
      parseBatchRow:r=>r,setRowSelection:async(r,value)=>{if(value)f.selected.add(r.itemId);else f.selected.delete(r.itemId);}});
    vm.runInContext(sourceFunction(scanner,'scanAndSelectNextBatch'),f.ctx);
    const adapter={top:0,clientHeight:1000,scrollHeight:1000,maxTop:0};
    const batch=await f.ctx.scanAndSelectNextBatch(adapter);
    assert.deepEqual(Array.from(batch,r=>r.itemId),['libfile_b','libfile_c']);
    assert.equal(f.selected.has('libfile_p'),false);assert.equal(f.selected.has('libfile_a'),false);
  });
  await test('all protected permutations protect every original ID and intervening arrival',()=>{
    const f=fixture();const records=ids=>ids.map(itemId=>({itemId}));
    for(const ids of [['p1','p2','p3'],['p3','p1','p2'],['p2','p3','p1'],['new','p2','old','p1','p3']]) {
      const a=f.ctx.analyzeProtectedEnvelope(records([...ids,'eligible']),records(['p1','p2','p3']));
      assert.equal(a.complete,true);assert.equal(a.envelope.some(r=>r.itemId==='eligible'),false);
      for(const id of ['p1','p2','p3'])assert.equal(a.envelope.some(r=>r.itemId===id),true);
    }
    const a=f.ctx.analyzeProtectedEnvelope(records(['p2','older','p1']),records(['p1','p2','p3']));assert.equal(a.complete,false);
  });
  await test('duplicate protected identities fail rather than shorten the boundary',()=>{
    const f=fixture();const a=f.ctx.analyzeProtectedEnvelope([{itemId:'p'},{itemId:'p'}],[{itemId:'p'},{itemId:'p'}]);assert.equal(a.complete,false);
  });
  await test('exception reports redact filenames and identities',()=>{
    const f=fixture();const r=f.ctx.redactedReportValue({deferredRecords:[{itemId:'libfile_secret',filename:'secret.txt'}],deferredCount:1});
    assert.equal(r.deferredRecords.count,1);assert.equal(JSON.stringify(r).includes('secret'),false);
    assert.equal(f.ctx.terminalPhase('COMPLETE_WITH_EXCEPTIONS'),true);assert.equal(f.ctx.terminalPhase('STOPPED_SERVICE_FAILURE'),true);
  });
  // Run the shipped scheduler across multiple batches, so exceptions cannot turn
  // into completion or cause the configured cap/circuit breaker to be bypassed.
  async function scheduler(outcomes,cap=0) {
    const f=fixture();const s=f.state;Object.assign(s,{running:false,freezeComplete:true,keepTargetSatisfied:true,recoveryRequired:false,currentBatchRecords:[],adapter:{}});
    Object.assign(f.ctx,{destructiveConfirmationValid:()=>true,updateControls:()=>{},maybeAutoDownloadFinalReport:()=>{},
      activeSearchValues:()=>[],assertNotStopped:()=>{},host:{},clearSelectionByIds:async()=>{}});
    f.kind='NONE';f.ctx.CONFIG.maxBatchesPerRun=cap;let next=0;
    f.ctx.scanAndSelectNextBatch=async()=>next<outcomes.length?[{itemId:'libfile_batch_'+next}]:[];
    f.ctx.deleteSelectedBatch=async()=>{const o=outcomes[next++];s.processedBatchCount++;s.currentBatchRecords=[];s.currentBatchDeleteInvoked=false;
      s.confirmedDeletedCount+=o.deleted;if(o.deferred)s.deferredIds.add('libfile_deferred_'+next);else s.completedBatchCount++;
      s.consecutiveNoProgressBatches=o.deleted?0:s.consecutiveNoProgressBatches+1;return o;};
    vm.runInContext(sourceFunction(scanner,'prepareBatchWithListingRecovery'),f.ctx);
    vm.runInContext(sourceFunction(scanner,'runDeletion'),f.ctx);
    await f.ctx.runDeletion('REPEAT');return {s,next};
  }
  await test('partial failure does not stall later batches or claim complete deletion',async()=>{
    const {s,next}=await scheduler([{deleted:78,deferred:22},{deleted:100,deferred:0}]);
    assert.equal(next,2);assert.equal(s.confirmedDeletedCount,178);assert.equal(s.phase,'COMPLETE_WITH_EXCEPTIONS');assert.equal(s.completionReached,false);
  });
  await test('three zero-progress batches stop a service-wide failure',async()=>{
    const {s,next}=await scheduler(Array(6).fill({deleted:0,deferred:100}));assert.equal(next,3);assert.equal(s.phase,'STOPPED_SERVICE_FAILURE');
  });
  await test('partial batches consume the configured batch cap',async()=>{
    const {s,next}=await scheduler(Array(4).fill({deleted:78,deferred:22}),2);assert.equal(next,2);assert.equal(s.phase,'COMPLETE_BATCH_LIMIT');assert.equal(s.runLimitReached,true);
  });
  await test('a clean sweep alone claims all eligible files deleted',async()=>{
    const {s}=await scheduler([{deleted:100,deferred:0}]);assert.equal(s.phase,'COMPLETE');assert.equal(s.completionReached,true);
  });
  await test('a long sweep continues through intermittent failures without claiming full deletion',async()=>{
    const outcomes=Array.from({length:50},(_,i)=>i%5===0?{deleted:78,deferred:22}:{deleted:100,deferred:0});
    const {s,next}=await scheduler(outcomes);
    assert.equal(next,50);assert.equal(s.processedBatchCount,50);assert.equal(s.confirmedDeletedCount,4780);
    assert.equal(s.phase,'COMPLETE_WITH_EXCEPTIONS');assert.equal(s.completionReached,false);
  });
  return cases;
};
