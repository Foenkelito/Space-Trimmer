'use strict';
const assert = require('node:assert/strict');
const vm = require('node:vm');
module.exports = async function(scanner, sourceFunction) {
  let cases = 0;
  async function test(name, run) { try { await run(); cases++; } catch (e) { e.message = name + ': ' + e.message; throw e; } }
  function fixture() {
    const f = {now:0, page:'closed', path:['Library'], present:new Set(['libfile_a','libfile_b']), selected:new Set(),
      submitCount:0,cancelCount:0,menuCount:0,folderCount:0,checks:0,writes:0,healthy:true,busy:false,step(){},afterWrite(){},afterCheck(){}};
    f.state = {protectedIds:new Set(['libfile_p']),deferredIds:new Set(['libfile_a','libfile_b']),deletedIds:new Set(['libfile_deleted']),
      movedIds:new Set(), confirmedDeletedCount:1, currentBatchRecords:[],currentBatchDeleteInvoked:false,
      deferredRecords:[{itemId:'libfile_a',filename:'a.txt'},{itemId:'libfile_b',filename:'b.txt'}]};
    function control(label, click) { return {isConnected:true, enabled:true,label,click,
      getAttribute:k=>k==='aria-label'?label:null}; }
    f.cancel = control('Cancel',()=>{f.cancelCount++;if(!f.cancelFails)f.page='closed';});
    f.submit = control('Move here',()=>{f.submitCount++;if(f.onSubmit)f.onSubmit();else {f.present.clear();f.selected.clear();f.page='closed';}});
    f.folder = control('Deletion failures',()=>{f.folderCount++;f.path=['Library',f.wrongDestination?'other':'Deletion failures'];});
    f.controls = [f.cancel,f.submit,f.folder];
    f.headingElement={isConnected:true,get textContent(){return f.heading||'Move to...';}};
    f.nav={querySelector:()=>f.missingList?null:({children:f.path.map(textContent=>({textContent}))})};
    f.dialog = {isConnected:true,enabled:true,label:'Move to...',
      matches:()=>!f.labelledOnly,hasAttribute:()=>false,
      getAttribute:k=>k==='aria-busy'&&f.busy?'true':null,
      querySelector:s=>s.startsWith('h1')?f.headingElement:
        s.startsWith('nav')?(f.missingNav?null:f.nav) : f.busy?{}:null,
      querySelectorAll:s=>s.startsWith('nav')?(f.missingNav?[]:[f.nav,...(f.extraNavs||[])]):
        s.startsWith('h1')?[f.headingElement]:f.controls};
    f.menuItem=control('Move',()=>{f.page='chooser';});
    f.menu={enabled:true,isConnected:true,label:'More bulk actions',getAttribute:k=>k==='aria-labelledby'?(f.menuLabel||'bulk-trigger'):'More bulk actions',querySelectorAll:()=>[f.menuItem]};
    f.more=control('More bulk actions',()=>{throw new Error('click cannot open this native menu');});
    f.more.id='bulk-trigger';f.more.getAttribute=k=>k==='aria-label'?'More bulk actions':k==='aria-haspopup'?'menu':k==='aria-expanded'?'false':null;
    f.more.dispatchEvent=e=>{assert.equal(e.type,'keydown');assert.equal(e.key,'ArrowDown');assert.equal(e.bubbles,true);f.menuCount++;f.page='menu';};
    f.presence=ids=>({authoritative:f.healthy,present:ids.filter(id=>f.present.has(id)),absent:ids.filter(id=>!f.present.has(id)),
      presentSelected:ids.filter(id=>f.present.has(id)&&f.selected.has(id)),presentUnselected:ids.filter(id=>f.present.has(id)&&!f.selected.has(id))});
    f.ctx=vm.createContext({Date,console,Set,Map,JSON,Error,
      KeyboardEvent:class {constructor(type,options){this.type=type;Object.assign(this,options);}},
      CONFIG:{failureFolderName:'Deletion failures',recoverySettleTimeoutMs:1000,deleteAttemptTimeoutMs:6000,residualReadyStableMs:1000},
      state:f.state,document:{},host:{},composedContains:(ancestor,element)=>element===f.ownPanel||element.parent===ancestor,
      composedParent:element=>element.parent||null,
      getComputedStyle:element=>({display:element.display||'block',visibility:element.visibility||'visible',opacity:element.opacity||'1'}),
      performance:{now:()=>f.now},sleep:async ms=>{f.now+=ms;f.step();},
      deepQueryAll:(_,s)=>s.includes('role="menu"')?(f.page==='menu'?[f.menu]:[]):[...(f.ownPanel?[f.ownPanel]:[]),...(f.page==='chooser'?[f.dialog,...(f.extraDialogs||[])]:[])],
      accessibleName:c=>c===f.menu?(f.menuLabel||c.label):c.label,
      isVisibleEnabledControl:c=>c.isConnected&&c.enabled!==false,
      validateDocumentsView:()=>{if(f.routeInvalid)throw new Error('route changed');},
      assertNotStopped:()=>{if(f.state.stopRequested)throw new Error('stop requested');},
      assertProtectedNotSelected:()=>{if([...f.selected].some(id=>f.state.protectedIds.has(id)))throw new Error('protected selected');},
      assertSelectedRowsBelowCurrentBoundary:ids=>{if(!f.healthy||ids.some(id=>f.state.protectedIds.has(id)))throw new Error('unsafe boundary');},
      selectedNativeIds:()=>[...f.selected],authoritativeBatchPresence:f.presence,
      verifyProtectedSet:async()=>{f.checks++;f.afterCheck();if(!f.healthy)throw new Error('lost boundary');},
      writeRecoveryJournal:async()=>{f.writes++;f.afterWrite();},
      ensureIdsSelected:async(_,ids)=>ids.forEach(id=>f.selected.add(id)),
      clearSelectionByIds:async(_,ids)=>{if(f.clearFails)throw new Error('clear failed');ids.forEach(id=>f.selected.delete(id));},
      confirmationInspection:()=>({kind:'NONE'}),nativeToolbarControls:()=>f.noMore?[]:[{element:f.more}]});
    for(const name of ['normalizeSpace','sameIdSet','nativeMoveSurfaces','moveChooserInspection','moveDestinationMatches','assertMoveSelection',
      'waitForMoveControl','cancelOwnedMoveChooser','settleMoveResult','moveDeferredBatch']) vm.runInContext(sourceFunction(scanner,name),f.ctx);
    f.run=()=>f.ctx.moveDeferredBatch(f.state.deferredRecords);
    return f;
  }
  await test('exact destination moves only deferred IDs, once, without increasing deletion count',async()=>{
    const f=fixture();assert.equal(await f.run(),2);assert.equal(f.submitCount,1);assert.equal(f.state.movedIds.size,2);
    assert.equal(f.state.deletedIds.size,1);assert.equal(f.state.confirmedDeletedCount,1);assert.equal(f.state.deferredIds.size,2);
    assert.equal(f.state.deferredRecords[0].status,'MOVED_FROM_CURRENT_VIEW_NOT_DELETED');assert.equal(f.state.currentBatchMoveActive,false);
    assert.equal(f.selected.size,0);assert.equal(f.state.currentBatchRecords.length,0);
    assert.equal(await f.run(),0);assert.equal(f.submitCount,1);
  });
  await test('partial Move separates source absence from residual failure',async()=>{
    const f=fixture();f.onSubmit=()=>{f.present.delete('libfile_a');f.selected.delete('libfile_a');f.page='closed';};
    assert.equal(await f.run(),1);assert.equal(f.state.deferredRecords[1].moveOutcome,'UNRESOLVED_OR_UNAVAILABLE');assert.equal(f.selected.size,0);
  });
  await test('closed failed Move skips without retry',async()=>{
    const f=fixture();f.onSubmit=()=>{f.page='closed';};assert.equal(await f.run(),0);assert.equal(f.submitCount,1);assert.equal(f.state.currentBatchMoveActive,false);
  });
  await test('failed Move returning to idle chooser cancels once after stable readiness',async()=>{
    const f=fixture();f.onSubmit=()=>{f.busy=true;};f.step=()=>{if(f.now>=500)f.busy=false;};
    assert.equal(await f.run(),0);assert.equal(f.submitCount,1);assert.equal(f.cancelCount,1);
  });
  await test('permanently busy Move stops with unresolved active IDs',async()=>{
    const f=fixture();f.onSubmit=()=>{f.busy=true;};await assert.rejects(f.run(),/settled state/);
    assert.equal(f.submitCount,1);assert.equal(f.cancelCount,0);assert.equal(f.state.currentBatchMoveActive,true);assert.equal(f.state.currentBatchRecords.length,2);
  });
  await test('no observed transition cannot cancel a possibly active Move',async()=>{
    const f=fixture();f.onSubmit=()=>{};await assert.rejects(f.run(),/settled state/);assert.equal(f.cancelCount,0);assert.equal(f.submitCount,1);
  });
  for(const variant of ['missingFolder','duplicateFolder','missingMore']) await test(variant+' is recorded and safely skipped',async()=>{
    const f=fixture();if(variant==='missingFolder')f.controls=[f.cancel,f.submit];
    if(variant==='duplicateFolder')f.controls.push({...f.folder});if(variant==='missingMore')f.noMore=true;
    assert.equal(await f.run(),0);assert.equal(f.submitCount,0);assert.equal(f.selected.size,0);assert.equal(f.page,'closed');
  });
  for(const variant of ['protected','absent','foreignSelection','lostBoundary','wrongDestination','wrongMenu','changedSubmit','stop']) await test('no Move submission after '+variant,async()=>{
    const f=fixture();
    if(variant==='protected')f.state.protectedIds.add('libfile_a');
    if(variant==='absent')f.present.delete('libfile_a');
    if(variant==='foreignSelection')f.afterWrite=()=>{if(f.writes===2)f.selected.add('libfile_other');};
    if(variant==='lostBoundary')f.afterWrite=()=>{if(f.writes===2)f.healthy=false;};
    if(variant==='wrongDestination')f.wrongDestination=true;
    if(variant==='wrongMenu')f.menuLabel='different actions';
    if(variant==='changedSubmit')f.afterWrite=()=>{if(f.writes===2)f.controls[1]={...f.submit};};
    if(variant==='stop')f.afterWrite=()=>{if(f.writes===2)f.state.stopRequested=true;};
    await assert.rejects(f.run());assert.equal(f.submitCount,0);assert.equal(f.state.movedIds.size,0);
  });
  for(const variant of ['otherHeading','duplicateDialog','duplicateCancel','wrongRoot','unowned']) await test('reject ambiguous chooser: '+variant,async()=>{
    const f=fixture();f.page='chooser';f.state.currentMoveDialog=f.dialog;
    if(variant==='otherHeading')f.heading='Delete files?';if(variant==='duplicateDialog')f.extraDialogs=[{...f.dialog}];
    if(variant==='duplicateCancel')f.controls.push({...f.cancel});if(variant==='wrongRoot')f.path=['Other','Deletion failures'];
    if(variant==='unowned')f.state.currentMoveDialog={};
    if(variant==='wrongRoot')assert.equal(f.ctx.moveDestinationMatches(f.ctx.moveChooserInspection()),false);
    else await assert.rejects(f.ctx.cancelOwnedMoveChooser());
    assert.equal(f.cancelCount,0);assert.equal(f.submitCount,0);
  });
  await test('ineffective Move Cancel is bounded and preserves unresolved state',async()=>{
    const f=fixture();f.controls=[f.cancel,f.submit];f.cancelFails=true;await assert.rejects(f.run(),/bounded wait/);assert.equal(f.cancelCount,1);
  });
  await test('an unmounted post-Move table never proves success',async()=>{
    const f=fixture();f.onSubmit=()=>{f.page='closed';f.present.clear();f.selected.clear();f.healthy=false;};
    await assert.rejects(f.run(),/settled state/);assert.equal(f.state.movedIds.size,0);
  });
  await test('journal contains evidence but no launch authority',async()=>{
    const f=fixture();let saved;f.ctx.settingsApi={saveRecoveryJournal:async journal=>{saved={recovery:journal};}};
    f.state.currentBatchRecords=[{itemId:'libfile_a'}];f.state.launchContext={confirmationPhrase:'SECRET',autoStartAuthorized:true};
    vm.runInContext(sourceFunction(scanner,'writeRecoveryJournal'),f.ctx);await f.ctx.writeRecoveryJournal();
    assert.equal(saved.recovery.resumeAuthority,false);assert.equal(saved.recovery.activeBatchOutcome,'UNRESOLVED_OPERATION_MAY_HAVE_STARTED');
    assert.equal(JSON.stringify(saved).includes('SECRET'),false);assert.equal(JSON.stringify(saved).includes('autoStartAuthorized'),false);
  });
  for(const variant of ['selection','toolbar','dialog','boundary','storage']) await test('Delete revalidates after async journal: '+variant,async()=>{
    const f=fixture();f.selected.add('libfile_a');f.selected.add('libfile_b');let clicks=0;const button={click(){clicks++;}};
    Object.assign(f.ctx,{batchPresence:f.presence,createNativeRetryContext:()=>({}),
      waitForUniqueToolbarDeleteControl:async()=>({toolbarDeleteButton:button,evidence:{}}),findUniqueToolbarDeleteControl:()=>({toolbarDeleteButton:button}),
      writeRecoveryJournal:async()=>{if(variant==='selection')f.selected.delete('libfile_a');
        if(variant==='toolbar')f.ctx.findUniqueToolbarDeleteControl=()=>null;
        if(variant==='dialog')f.ctx.confirmationInspection=()=>({kind:'READY'});
        if(variant==='boundary')f.healthy=false;if(variant==='storage')throw new Error('quota');}});
    vm.runInContext(sourceFunction(scanner,'invokeNativeDelete'),f.ctx);
    await assert.rejects(f.ctx.invokeNativeDelete(['libfile_a','libfile_b'],1));assert.equal(clicks,0);
  });
  await test('an open extension panel is not a native Move dialog',async()=>{
    const f=fixture();
    f.ownPanel={...f.dialog,querySelector:()=>({textContent:'All files — Configurable Delete'})};
    assert.equal(f.ctx.moveChooserInspection(),null);
    assert.equal(await f.run(),2);assert.equal(f.submitCount,1);
  });
  await test('excluding the extension panel never exempts a foreign native dialog',async()=>{
    const f=fixture();f.ownPanel={...f.dialog};f.page='chooser';f.extraDialogs=[{...f.dialog}];
    assert.throws(()=>f.ctx.moveChooserInspection(),/unambiguous/);assert.equal(f.submitCount,0);
  });
  await test('labelled role-free Move container is recognized with disabled root submit',async()=>{
    const f=fixture();f.labelledOnly=true;f.submit.enabled=false;
    const click=f.folder.click;f.folder.click=()=>{click();f.submit.enabled=true;};
    assert.equal(await f.run(),2);assert.equal(f.folderCount,1);assert.equal(f.submitCount,1);
  });
  await test('layoutless modal wrapper is recognized through visible heading',async()=>{
    const f=fixture();f.dialog.display='contents';f.dialog.enabled=false;
    assert.equal(await f.run(),2);assert.equal(f.submitCount,1);
  });
  await test('nested label wrapper does not duplicate the explicit modal',async()=>{
    const f=fixture();f.page='chooser';f.extraDialogs=[{...f.dialog,matches:()=>false,parent:f.dialog}];
    assert.equal(f.ctx.moveChooserInspection().dialog,f.dialog);
  });
  await test('nested labelled-only wrappers select the inner owned surface',async()=>{
    const f=fixture();f.page='chooser';f.labelledOnly=true;
    const outer={...f.dialog};f.dialog.parent=outer;f.extraDialogs=[outer];
    assert.equal(f.ctx.moveChooserInspection().dialog,f.dialog);
  });
  await test('label alone with wrong descendant heading cannot identify Move',async()=>{
    const f=fixture();f.labelledOnly=true;f.heading='Other action';
    await assert.rejects(f.run(),/bounded wait/);assert.equal(f.submitCount,0);
  });
  await test('exact heading alone with wrong accessible container name is insufficient',async()=>{
    const f=fixture();f.labelledOnly=true;f.dialog.label='Other action';
    await assert.rejects(f.run(),/bounded wait/);assert.equal(f.submitCount,0);
  });
  for(const variant of ['hidden','inert','display','opacity']) await test('invisible ancestor cannot authorize a chooser: '+variant,async()=>{
    const f=fixture();f.dialog.parent={getAttribute:k=>variant==='hidden'&&k==='aria-hidden'?'true':null,
      hasAttribute:k=>variant==='inert'&&k==='inert',display:variant==='display'?'none':'block',opacity:variant==='opacity'?'0':'1'};
    await assert.rejects(f.run(),/bounded wait/);assert.equal(f.submitCount,0);
  });
  for(const variant of ['nav','list','controls','surface']) await test('bounded delayed chooser mounting: '+variant,async()=>{
    const f=fixture();
    if(variant==='nav')f.missingNav=true;
    if(variant==='list')f.missingList=true;
    if(variant==='controls')f.controls=[f.folder];
    if(variant==='surface')f.menuItem.click=()=>{f.page='loading';};
    f.step=()=>{if(f.now>=450){f.missingNav=false;f.missingList=false;f.controls=[f.cancel,f.submit,f.folder];if(f.page==='loading')f.page='chooser';}};
    assert.equal(await f.run(),2);assert.equal(f.menuCount,1);assert.equal(f.submitCount,1);
  });
  await test('duplicate destination navigation fails closed',async()=>{
    const f=fixture();f.extraNavs=[f.nav];await assert.rejects(f.run(),/structure is ambiguous/);assert.equal(f.submitCount,0);
  });
  await test('a permanently incomplete chooser times out without submission',async()=>{
    const f=fixture();f.missingNav=true;await assert.rejects(f.run(),/bounded wait/);
    assert.equal(f.submitCount,0);assert.equal(f.cancelCount,0);assert.equal(f.state.currentBatchMoveActive,true);
  });
  await test('busy initial chooser can settle without a second menu invocation',async()=>{
    const f=fixture();f.busy=true;f.step=()=>{if(f.now>=450)f.busy=false;};
    assert.equal(await f.run(),2);assert.equal(f.menuCount,1);assert.equal(f.submitCount,1);
  });
  await test('post-submission missing controls never imply a closed successful Move',async()=>{
    const f=fixture();f.onSubmit=()=>{f.controls=[f.folder];};
    await assert.rejects(f.run(),/incomplete/);assert.equal(f.submitCount,1);
    assert.equal(f.state.movedIds.size,0);assert.equal(f.state.currentBatchMoveActive,true);
  });
  await test('preexisting incomplete chooser blocks before opening bulk menu',async()=>{
    const f=fixture();f.page='chooser';f.missingNav=true;
    await assert.rejects(f.run(),/incomplete/);assert.equal(f.menuCount,0);assert.equal(f.submitCount,0);
  });
  for(const variant of ['detached','missingId','wrongPopup','alreadyOpen']) await test('refuse unsafe menu trigger: '+variant,async()=>{
    const f=fixture();
    if(variant==='detached')f.more.isConnected=false;
    if(variant==='missingId')f.more.id='';
    if(variant==='wrongPopup')f.more.getAttribute=k=>k==='aria-label'?'More bulk actions':k==='aria-haspopup'?'dialog':'false';
    if(variant==='alreadyOpen')f.more.getAttribute=k=>k==='aria-label'?'More bulk actions':k==='aria-haspopup'?'menu':'true';
    await assert.rejects(f.run(),/trigger/);assert.equal(f.menuCount,0);assert.equal(f.submitCount,0);
  });
  return cases;
};
