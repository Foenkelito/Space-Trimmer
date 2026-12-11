'use strict';
const assert = require('node:assert/strict');
const vm = require('node:vm');
module.exports = async function(scanner, sourceFunction) {
  let cases=0;
  async function test(name,run){try{await run();cases++;}catch(e){e.message=name+': '+e.message;throw e;}}
  function fixture(){
    const f={now:0, failure:true, mounted:[], clear:true, selected:['libfile_old'], events:[], dialogs:[], route:true,
      recoverOnClick:true, clearOnClick:true, journalHook(){}, sleepHook(){}, journals:0, scans:0, verifications:0};
    const p={tagName:'P',textContent:'Failed to load files.'};
    const b={isConnected:true,visible:true,textContent:'Try again',closest(){return f.foreign?{}:null;},
      click(){f.events.push('listing');if(f.recoverOnClick){f.failure=false;f.mounted=['libfile_newest'];}}};
    b.parentElement={children:[p,b]}; f.button=b; f.p=p;
    f.clearButton={isConnected:true,visible:true,textContent:'Clear selection',
      click(){f.events.push('clear');if(f.clearOnClick){f.clear=false;f.selected=[];}}};
    const table={querySelectorAll(){return f.failure?(f.duplicate?[b,b]:[b]):[];}};
    const state={phase:'SELECTING',currentBatchDeleteInvoked:false,currentBatchMoveActive:false,currentBatchDestructiveStarted:false,
      currentBatchRecords:[],recoveryRequired:false,stopRequested:false,protectedSetStable:true,
      processedBatchCount:4,libraryLoadRetryLog:[],preparingBatchIds:['libfile_old'],adapter:{old:true},
      protectedRecords:[{itemId:'libfile_newest'}],deletedIds:new Set(['libfile_deleted']),deferredIds:new Set(['libfile_deferred'])};
    f.state=state;
    const guard=()=>{if(!f.route)throw Error('scope changed');};
    f.ctx=vm.createContext({state,CONFIG:{keepCount:1,libraryLoadRetryMaxAttempts:3,libraryLoadRetryPauseMs:5000,
      libraryLoadRetryTimeoutMs:30000,surfaceReadyPollMs:250,selectionTimeoutMs:5000,selectionPollMs:50},
      host:{},document:{querySelectorAll(s){assert.equal(s,'main [data-testid="page-table-background"]');return f.outside?[]:[table];}},
      deepQueryAll:()=>f.dialogs,composedContains:(host,d)=>!!d.own,
      isVisibleEnabledControl:e=>e.visible!==false,accessibleName:e=>e.textContent,
      validateDocumentsView:guard,
      assertNotStopped(){if(state.stopRequested){const e=Error('stopped');e.name='OperationStoppedError';throw e;}},
      performance:{now:()=>f.now},sleep:async ms=>{f.now+=ms;f.sleepHook();},
      setStatus(){},getMountedRows:()=>f.mounted,selectedNativeIds:()=>f.selected,
      nativeToolbarControls:()=>f.clear?[{element:f.clearButton}]:[],
      waitForLibrarySurface:async()=>({scrollElement:{fresh:true}}),createScrollAdapter:e=>({element:e}),
      writeRecoveryJournal:async()=>{f.journals++;f.events.push('journal');f.journalHook();},
      verifyProtectedSet:async()=>{f.verifications++;f.events.push('verify');if(f.failure)throw Error('listing empty');state.protectedSetStable=true;},
      assertProtectedNotSelected(){if(!state.protectedSetStable)throw Error('unverified');},
      scanAndSelectNextBatch:async()=>{f.scans++;f.events.push('scan');return [{itemId:'libfile_other'}];}
    });
    for(const name of ['normalizeSpace','assertLibraryLoadRecoveryAllowed','libraryLoadFailureInspection','recoverLibraryListing','prepareBatchWithListingRecovery'])
      vm.runInContext(sourceFunction(scanner,name),f.ctx);
    return f;
  }
  await test('exact observed table load error is recognized',async()=>{const f=fixture();assert.equal(f.ctx.libraryLoadFailureInspection(),f.button);});
  for(const option of ['outside','foreign','duplicate'])await test('reject foreign or ambiguous error: '+option,async()=>{
    const f=fixture();f[option]=true;if(option==='duplicate')assert.throws(()=>f.ctx.libraryLoadFailureInspection(),/Ambiguous/);else assert.equal(f.ctx.libraryLoadFailureInspection(),null);
  });
  for(const mutate of [f=>f.p.textContent='Failed to delete file.',f=>f.p.tagName='DIV',f=>f.button.textContent='Retry',
    f=>f.button.isConnected=false,f=>f.button.visible=false,f=>f.button.parentElement.children.push({})])
    await test('wrong native error structure cannot authorize retry',async()=>{const f=fixture();mutate(f);assert.equal(f.ctx.libraryLoadFailureInspection(),null);});
  for(const field of ['currentBatchDeleteInvoked','currentBatchMoveActive','currentBatchDestructiveStarted','recoveryRequired'])
    await test('active or unsafe operation blocks listing retry: '+field,async()=>{const f=fixture();f.state[field]=true;await assert.rejects(f.ctx.recoverLibraryListing(1));assert.equal(f.events.length,0);});
  await test('formed batch blocks listing retry',async()=>{const f=fixture();f.state.currentBatchRecords=[{}];await assert.rejects(f.ctx.recoverLibraryListing(1));assert.equal(f.events.length,0);});
  await test('foreign native dialog blocks retry; own panel excluded',async()=>{
    const f=fixture();f.dialogs=[{isConnected:true,getAttribute:()=>null}];await assert.rejects(f.ctx.recoverLibraryListing(1),/dialog/);
    f.dialogs[0].own=true;await f.ctx.recoverLibraryListing(1);assert.deepEqual(f.events.filter(x=>x==='listing'),['listing']);
  });
  await test('recovery clears off-page native selection and forces original snapshot recheck',async()=>{
    const f=fixture();const protectedRecords=f.state.protectedRecords;const result=await f.ctx.prepareBatchWithListingRecovery();
    assert.equal(result[0].itemId,'libfile_other');assert.equal(f.state.protectedRecords,protectedRecords);
    assert.equal(f.verifications,2);assert.equal(f.scans,1);assert.deepEqual(f.selected,[]);
    assert.deepEqual(f.events,['verify','journal','listing','journal','clear','journal','verify','scan']);
    assert.equal(f.state.libraryLoadRetryLog[0].recovered,true);assert.equal(f.state.libraryLoadRetryLog[0].batchNumber,5);
    assert.equal(f.state.adapter.element.fresh,true);assert.equal(f.state.deletedIds.size,1);assert.equal(f.state.deferredIds.size,1);
  });
  await test('persistent service error has exactly three spaced listing retries and zero selections',async()=>{
    const f=fixture();f.recoverOnClick=false;await assert.rejects(f.ctx.prepareBatchWithListingRecovery(),/exhausted 3/);
    assert.equal(f.events.filter(x=>x==='listing').length,3);assert.equal(f.now,120000);assert.equal(f.scans,0);
  });
  await test('journal failure stops immediately without requests',async()=>{
    const f=fixture();f.journalHook=()=>{throw Error('quota');};await assert.rejects(f.ctx.prepareBatchWithListingRecovery(),/quota/);
    assert.equal(f.journals,1);assert.equal(f.events.includes('listing'),false);
  });
  await test('scope change during storage stops before request',async()=>{
    const f=fixture();f.journalHook=()=>{f.route=false;};await assert.rejects(f.ctx.recoverLibraryListing(1),/scope/);assert.equal(f.events.includes('listing'),false);
  });
  await test('stop during backoff stops before request',async()=>{
    const f=fixture();f.sleepHook=()=>{f.state.stopRequested=true;};await assert.rejects(f.ctx.recoverLibraryListing(1),e=>e.name==='OperationStoppedError');assert.equal(f.events.includes('listing'),false);
  });
  await test('replacement retry is reacquired after storage and backoff',async()=>{
    const f=fixture();f.journalHook=()=>{f.failure=false;f.mounted=['libfile_newest'];};await f.ctx.recoverLibraryListing(1);assert.equal(f.events.includes('listing'),false);
  });
  await test('changed Clear control after journal prevents click',async()=>{
    const f=fixture();f.journalHook=()=>{if(f.journals===2)f.clearButton={...f.clearButton};};await assert.rejects(f.ctx.recoverLibraryListing(1),/cleanup changed/);assert.equal(f.events.includes('clear'),false);
  });
  await test('unfinished selection refuses continuation when native clear does not settle',async()=>{
    const f=fixture();f.clearOnClick=false;await assert.rejects(f.ctx.prepareBatchWithListingRecovery(),/could not be cleared/);assert.equal(f.scans,0);
  });
  await test('missing original protected identities after recovery cannot select',async()=>{
    const f=fixture();f.ctx.verifyProtectedSet=async()=>{throw Error('original snapshot missing');};await assert.rejects(f.ctx.prepareBatchWithListingRecovery(),/original snapshot missing/);assert.equal(f.scans,0);
  });
  await test('ordinary selection error cannot trigger a listing retry',async()=>{
    const f=fixture();f.failure=false;f.ctx.scanAndSelectNextBatch=async()=>{throw Error('wrong row');};await assert.rejects(f.ctx.prepareBatchWithListingRecovery(),/wrong row/);assert.equal(f.events.includes('listing'),false);
  });
  await test('listing error after partial selection is recovered and selection rebuilt once',async()=>{
    const f=fixture();f.failure=false;f.ctx.scanAndSelectNextBatch=async()=>{f.scans++;if(f.scans===1){f.failure=true;throw Error('row timed out');}return [];};
    await f.ctx.prepareBatchWithListingRecovery();assert.equal(f.scans,2);assert.equal(f.events.filter(x=>x==='listing').length,1);assert.equal(f.verifications,2);
  });
  return cases;
};
