'use strict';
const assert = require('node:assert/strict');
const vm = require('node:vm');
module.exports = async function(scanner, sourceFunction) {
  let cases=0;
  async function test(name,run){try{await run();cases++;}catch(e){e.message=name+': '+e.message;throw e;}}
  function fixture(){
    const f={now:0,clicks:[],route:true,dialogs:[],load:true,checks:0,afterSleep(){},afterVerify(){}};
    f.row=(id,selected=false)=>{
      const row={id,selected,isConnected:true,getAttribute(k){return k==='data-page-table-selection-id'?id:k==='aria-selected'?String(this.selected):null;},
        contains(b){return b===this.bridge;},querySelectorAll(s){return s==='button[data-testid]'?[this.bridge]:[];}};
      row.bridge={isConnected:true,disabled:false,getAttribute:k=>k==='data-testid'?'artifact-checkbox-bridge-'+id:null,
        click(){f.clicks.push(id);row.selected=!row.selected;}};return row;
    };
    f.frozen=Array.from({length:500},(_,i)=>f.row('libfile_p'+i));
    f.arrivals=Array.from({length:17},(_,i)=>f.row('libfile_new'+i));
    f.targets=Array.from({length:100},(_,i)=>f.row('libfile_target'+i,true));
    f.all=[...f.arrivals,...f.frozen,...f.targets];f.mounted=f.all.slice(0,577);
    f.ids=f.targets.map(r=>r.id);
    f.adapter={top:0,clientHeight:100,scrollHeight:1100,maxTop:1000};
    const state={phase:'SELECTING',preparingBatchIds:[...f.ids],currentBatchRecords:[],
      currentBatchDeleteInvoked:false,currentBatchMoveActive:false,recoveryRequired:false,stopRequested:false,
      protectedIds:new Set([...f.arrivals,...f.frozen].map(r=>r.id)),snapshotProtectedIds:new Set(f.frozen.map(r=>r.id)),
      protectedRecords:f.frozen.map(r=>({itemId:r.id})),additionalProtectedRecords:f.arrivals.map(r=>({itemId:r.id})),
      deletedIds:new Set(),deferredIds:new Set(),preparedSelectionReconciliations:[],processedBatchCount:27,
      confirmedDeletedCount:2700,protectedSetStable:true};
    f.state=state;
    const guard=()=>{if(!f.route)throw Error('scope changed');};
    f.ctx=vm.createContext({state,host:{},CONFIG:{batchSize:100,preparedSelectionMaxPasses:3,preparedSelectionStableMs:500,
      nativeIdPrefix:'libfile_',selectionTestIdPrefix:'artifact-checkbox-bridge-',actionTestIdPrefix:'file-row-actions-',
      selectionTimeoutMs:5000,selectionPollMs:60,selectionLateGraceMs:1600,selectionActionDelayMs:0,
      operationTimeoutMs:10000,bottomPauseMs:100,bottomStableRounds:2,minimumStepPx:200,stepFraction:1,
      rowSelector:'rows',arrivalPolicy:'PROTECT_AND_CONTINUE'},
      performance:{now:()=>f.now},sleep:async ms=>{f.now+=ms;f.afterSleep();},
      validateRoute:guard,validateDocumentsView:guard,
      verifyProtectedSet:async()=>{f.checks++;f.afterVerify();},
      waitForSettle:async()=>{f.now+=100;if(f.adapter.top>0&&f.load)f.mounted=[...f.all];},
      getMountedRows:()=>f.mounted.filter(r=>r.isConnected),
      orderedNativeRecords:()=>f.mounted.filter(r=>r.isConnected).map(r=>({itemId:r.id})),
      document:{querySelectorAll:()=>f.mounted.filter(r=>r.isConnected)},
      deepQueryAll:()=>f.dialogs,composedContains:(_,d)=>!!d.own,isVisibleEnabledControl:d=>d.visible!==false,
      setStatus(){},ui:{progress:{}},libraryLoadFailureInspection:()=>null,clearSelectionByIds:async()=>{}
    });
    for(const name of ['normalizeSpace','isNativeItemId','sameIdSet','isRowSelected','getSelectionBridge','parseRow','parseBatchRow',
      'findRowById','selectedNativeIds','batchPresence','analyzeProtectedEnvelope','commitProtectedEnvelope',
      'assertSelectedRowsBelowCurrentBoundary','assertProtectedNotSelected','assertNotStopped','waitForSelectionState',
      'setRowSelection','scanForKnownIds','assertPreparedSelectionSafe','reconcilePreparedSelection','scanAndSelectNextBatch'])
      vm.runInContext(sourceFunction(scanner,name),f.ctx);
    return f;
  }
  await test('reported 517 protected + 60 mounted selection reloads exact missing 40 without toggles',async()=>{
    const f=fixture();await f.ctx.reconcilePreparedSelection(f.adapter,f.ids);
    assert.equal(f.mounted.length,617);assert.equal(f.ctx.selectedNativeIds().length,100);assert.equal(f.clicks.length,0);
    const e=f.state.preparedSelectionReconciliations[0];assert.equal(e.rounds[0].missingBefore,40);assert.equal(e.complete,true);
    assert.equal(f.state.protectedIds.size,517);assert.equal(f.state.confirmedDeletedCount,2700);
  });
  await test('all 100 mounted but 40 truly unchecked reselects only those 40',async()=>{
    const f=fixture();f.mounted=[...f.all];f.targets.slice(60).forEach(r=>r.selected=false);
    await f.ctx.reconcilePreparedSelection(f.adapter,f.ids);assert.deepEqual(f.clicks,f.ids.slice(60));
    assert.equal(f.ctx.selectedNativeIds().length,100);
  });
  await test('remounted rows with lost selection are each toggled once',async()=>{
    const f=fixture();f.targets.slice(60).forEach(r=>r.selected=false);await f.ctx.reconcilePreparedSelection(f.adapter,f.ids);
    assert.deepEqual(f.clicks,f.ids.slice(60));
  });
  await test('real scanner survives top recheck unloading 40 selected rows',async()=>{
    const f=fixture();f.mounted=[...f.all];f.targets.forEach(r=>r.selected=false);
    f.afterVerify=()=>{f.mounted=f.all.slice(0,577);f.adapter.top=0;};
    const batch=await f.ctx.scanAndSelectNextBatch(f.adapter);
    assert.deepEqual(Array.from(batch,r=>r.itemId),f.ids);assert.equal(f.clicks.length,100);
    assert.equal(f.state.preparingBatchIds.length,0);assert.equal(f.state.preparedSelectionReconciliations[0].complete,true);
  });
  await test('permanently missing targets cannot be replaced or counted deleted',async()=>{
    const f=fixture();f.load=false;await assert.rejects(f.ctx.reconcilePreparedSelection(f.adapter,f.ids),/Could not reload 40/);
    assert.equal(f.clicks.length,0);assert.equal(f.state.confirmedDeletedCount,2700);
  });
  await test('unknown selected identity is a hard stop even when count is correct',async()=>{
    const f=fixture();f.targets[0].selected=false;f.mounted.push(f.row('libfile_foreign',true));
    await assert.rejects(f.ctx.reconcilePreparedSelection(f.adapter,f.ids),/unexpected native selection/);assert.equal(f.clicks.length,0);
  });
  for(const kind of ['protected','deleted','deferred'])await test('excluded target cannot be recovered: '+kind,async()=>{
    const f=fixture();f.state[kind==='protected'?'protectedIds':kind==='deleted'?'deletedIds':'deferredIds'].add(f.ids[0]);
    await assert.rejects(f.ctx.reconcilePreparedSelection(f.adapter,f.ids),/protected, already deleted, or deferred/);assert.equal(f.clicks.length,0);
  });
  for(const field of ['currentBatchDeleteInvoked','currentBatchMoveActive','recoveryRequired'])
    await test('unsafe operation forbids reconciliation: '+field,async()=>{
      const f=fixture();f.state[field]=true;await assert.rejects(f.ctx.reconcilePreparedSelection(f.adapter,f.ids),/only permitted/);assert.equal(f.clicks.length,0);
    });
  await test('foreign dialog blocks; own extension panel does not',async()=>{
    const f=fixture();const d={isConnected:true,getAttribute:()=>null};f.dialogs=[d];
    await assert.rejects(f.ctx.reconcilePreparedSelection(f.adapter,f.ids),/native dialog/);d.own=true;
    await f.ctx.reconcilePreparedSelection(f.adapter,f.ids);assert.equal(f.clicks.length,0);
  });
  for(const ids of [[],['libfile_target0','libfile_target0'],['folder_x'],['libfile_not_owned']])
    await test('unbound or duplicate batch identity rejected: '+JSON.stringify(ids),async()=>{
      const f=fixture();await assert.rejects(f.ctx.reconcilePreparedSelection(f.adapter,ids),/not bound/);assert.equal(f.clicks.length,0);
    });
  await test('first Delete preflight uses formed batch authority instead of preparation list',async()=>{
    const f=fixture();f.state.phase='DELETING';f.state.preparingBatchIds=[];f.state.currentBatchRecords=f.ids.map(itemId=>({itemId}));
    await f.ctx.reconcilePreparedSelection(f.adapter,f.ids);assert.equal(f.ctx.selectedNativeIds().length,100);
  });
  await test('target crossing the protected boundary during remount stops without toggles',async()=>{
    const f=fixture();const r=f.targets[60];r.selected=false;f.all=f.all.filter(x=>x!==r);f.all.splice(100,0,r);
    await assert.rejects(f.ctx.reconcilePreparedSelection(f.adapter,f.ids),/protected boundary/);assert.equal(f.clicks.length,0);
  });
  await test('scope change during settle prevents success',async()=>{
    const f=fixture();f.mounted=[...f.all];f.afterSleep=()=>{f.route=false;};
    await assert.rejects(f.ctx.reconcilePreparedSelection(f.adapter,f.ids),/scope changed/);assert.equal(f.clicks.length,0);
  });
  await test('stop during settle prevents success',async()=>{
    const f=fixture();f.mounted=[...f.all];f.afterSleep=()=>{f.state.stopRequested=true;};
    await assert.rejects(f.ctx.reconcilePreparedSelection(f.adapter,f.ids),e=>e.name==='OperationStoppedError');
  });
  await test('repeated selection loss is bounded to three passes',async()=>{
    const f=fixture();f.mounted=[...f.all];f.afterSleep=()=>{f.targets[99].selected=false;};
    await assert.rejects(f.ctx.reconcilePreparedSelection(f.adapter,f.ids),/stabilize within 3/);
    assert.equal(f.checks,3);assert.equal(f.clicks.length,2);
  });
  await test('complete remount cannot replace exact IDs with equally many strangers',async()=>{
    const f=fixture();f.all=f.all.slice(0,577).concat(Array.from({length:40},(_,i)=>f.row('libfile_other'+i)));
    await assert.rejects(f.ctx.reconcilePreparedSelection(f.adapter,f.ids),/Could not reload 40/);assert.equal(f.clicks.length,0);
  });
  await test('a second mounted row with a protected identity cannot be selected',async()=>{
    const f=fixture();f.mounted.push(f.row(f.frozen[0].id,true));
    assert.throws(()=>f.ctx.assertProtectedNotSelected(),/Protected row became selected/);
  });
  await test('missing original protected identity prevents reconciliation',async()=>{
    const f=fixture();f.mounted=f.mounted.filter(r=>r!==f.frozen[0]);
    await assert.rejects(f.ctx.reconcilePreparedSelection(f.adapter,f.ids),/complete frozen boundary/);assert.equal(f.clicks.length,0);
  });
  await test('first Delete refuses a partially mounted batch before any toolbar action',async()=>{
    const f=fixture();f.state.phase='DELETING';vm.runInContext(sourceFunction(scanner,'invokeNativeDelete'),f.ctx);
    await assert.rejects(f.ctx.invokeNativeDelete(f.ids,1),/unmounted before the first Delete/);assert.equal(f.clicks.length,0);
  });
  return cases;
};
