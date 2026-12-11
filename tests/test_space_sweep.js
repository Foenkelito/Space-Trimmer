'use strict';
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const id=n=>'libfile_'+n.toString(16).padStart(32,'0');
const scope='fixture-owned-files';
const stamp=Date.parse('2026-10-26T00:00:00Z');
let cases=0;
function plain(value){return JSON.parse(JSON.stringify(value));}
function omitRefreshIds(result,missingIds){
  const missing=new Set(missingIds);
  result.records=result.records.filter(record=>!missing.has(record.id));
  result.witness.observedIds=result.records.map(record=>record.id);
  result.witness.missingIds=result.witness.requestedIds.filter(value=>missing.has(value));
  return result;
}
function file(n,changes={}) {return {id:id(n),name:`file ${n}`,type:'file',owned:true,supported:true,sizeBytes:100,
  createdAtMs:stamp-(100-n)*86400000,modifiedAtMs:null,activityAtMs:stamp-(100-n)*86400000,...changes};}
function fixture(options={}) {
  let stored=options.previous || null,mutations=0,refreshes=0,inventories=0,writes=0,reads=0,scopeOK=true;
  const active=new Map((options.files || Array.from({length:12},(_,n)=>file(n+1))).map(record=>[record.id,record]));
  const logs=[],events=[],waits=[],cooldownStore=options.cooldownStore || {value:null};
  const ctx=vm.createContext({URL,Date,AbortController,setTimeout:options.setTimeout || setTimeout,clearTimeout:options.clearTimeout || clearTimeout,crypto:{randomUUID:()=>`run-${mutations}`},location:{href:'https://chatgpt.com/space?tab=all'}});
  for(const name of ['space_policy.js','space_sweep.js']) vm.runInContext(fs.readFileSync(path.join(__dirname,'../extension',name),'utf8'),ctx);
  const client={
    async inventory({onProgress}={}) {
      inventories++;await options.onInventory?.({active,inventories});
      const records=[...active.values()];onProgress?.({pages:1,uniqueFileCount:records.length});
      return {records,witness:{terminal:true,nextCursor:null,scopeKey:scope,pages:[{requestCursor:null,nextCursor:null,terminal:true,ids:records.map(r=>r.id)}]},coverage:{complete:true,canCleanAll:options.unsupported!==true}};
    },
    async refreshIds(ids,{signal}={}) {
      refreshes++;await options.onRefresh?.({active,ids,refreshes,signal});
      const records=ids.filter(value=>active.has(value)).map(value=>active.get(value));
      const result={records,witness:{kind:'TARGETED_ID_REFRESH',complete:true,scopeKey:scope,requestedIds:ids,
        observedIds:records.map(r=>r.id),missingIds:ids.filter(value=>!active.has(value))},coverage:{complete:true,canCleanAll:true}};
      return options.refreshResult ? options.refreshResult({result,refreshes,ids}) : result;
    },
    async trashBatch(records) {
      mutations++;assert.equal(stored.phase,'SUBMITTING');assert.deepEqual(plain(stored.pendingIds),plain(records.map(r=>r.id)));
      assert(records.every(r=>!runner.getPlan().protectedIds.includes(r.id)));
      const custom=await options.onTrash?.({active,records,mutations,runner});
      if(custom)return custom;
      records.forEach(record=>active.delete(record.id));
      return {succeededIds:records.map(r=>r.id),failedIds:[],unknownIds:[]};
    },dispose(){}
  };
  const journal={
    async readCooldown(){return cooldownStore.value;},
    async writeCooldown(value){if(options.failCooldownWrite)throw Error('cooldown write failed');cooldownStore.value=plain(value);return cooldownStore.value;},
    async read(){reads++;await options.onJournalRead?.({reads,runner});return stored;},async write(value){writes++;if(options.failWrite?.({value,writes}))throw Error('storage failed');await options.onJournalWrite?.({value,writes,runner});stored=plain(value);logs.push(stored);}};
  const runner=ctx.LocalChatGPTSpaceSweep.createRunner({client,journal,settings:{keepCount:3,batchSize:2,pauseMs:0,...options.settings},now:options.now || (()=>stamp),idFactory:()=> 'fixture-run',
    assertScope:()=>{if(!scopeOK)throw Error('scope changed');},onChange:event=>{events.push(event);options.onChange?.({event,runner});},wait:async ms=>{waits.push(ms);await options.onWait?.({ms,runner,active});}});
  return {runner,active,logs,events,waits,api:ctx.LocalChatGPTSpaceSweep,get mutations(){return mutations;},get refreshes(){return refreshes;},get inventories(){return inventories;},get stored(){return stored;},setScope:value=>{scopeOK=value;}};
}
async function test(name,callback){try{await callback();cases++;}catch(error){error.message=`${name}: ${error.message}`;throw error;}}
(async()=>{
  await test('preview reads all files without mutation or a saved execution authority',async()=>{
    const f=fixture();const plan=await f.runner.preview();assert.equal(plan.inventoryCount,12);assert.equal(plan.targets.length,9);
    assert.equal(f.mutations,0);assert.equal(f.logs.length,0);assert.equal(f.runner.report().resumeAuthority,false);
  });
  const cooldown={retryAfterMs:60000,notBeforeMs:stamp+60000,source:'DELTA_SECONDS'};
  const tooManyRequests=rate=>Object.assign(new Error('HTTP 429'),{code:'SPACE_API_HTTP',status:429,cooldown:rate});
  await test('a valid Retry-After blocks new previews and already-staged runs until the deadline',async()=>{
    const cooldownStore={value:null};
    const staged=fixture({cooldownStore});await staged.runner.preview();
    const limited=fixture({cooldownStore,onInventory:()=>{throw tooManyRequests(cooldown);}});
    await assert.rejects(()=>limited.runner.preview(),{code:'SPACE_API_RATE_LIMIT'});
    assert.deepEqual(cooldownStore.value,cooldown);
    await assert.rejects(()=>staged.runner.run(),{code:'SPACE_API_RATE_LIMIT'});
    assert.equal(staged.refreshes,0);assert.equal(staged.mutations,0);
    const fresh=fixture({cooldownStore});await assert.rejects(()=>fresh.runner.preview(),{code:'SPACE_API_RATE_LIMIT'});
    assert.equal(fresh.inventories,0);
    const after=fixture({cooldownStore,now:()=>stamp+60000});assert.equal((await after.runner.preview()).inventoryCount,12);
  });
  await test('a saved rate-limited run gates new previews when the separate cooldown write failed',async()=>{
    const f=fixture({failCooldownWrite:true,onRefresh:()=>{throw tooManyRequests(cooldown);}});
    await f.runner.preview();await assert.rejects(()=>f.runner.run(),{code:'SPACE_SWEEP_JOURNAL'});
    assert.deepEqual(f.stored.rateLimit.cooldown,cooldown);
    const fresh=fixture({previous:f.stored});
    await assert.rejects(()=>fresh.runner.preview(),{code:'SPACE_API_RATE_LIMIT'});
    assert.equal(fresh.inventories,0);
  });
  await test('429 without a usable delay stops the current run without a retry',async()=>{
    const f=fixture({onRefresh:()=>{throw tooManyRequests(null);}});await f.runner.preview();
    await assert.rejects(()=>f.runner.run(),/no usable retry time/);
    const result=f.runner.report();assert.equal(result.phase,'BLOCKED');assert.equal(result.errorCode,'SPACE_API_RATE_LIMIT');
    assert.equal(result.rateLimit.cooldown,null); assert.equal(f.refreshes,1);assert.equal(f.mutations,0);
  });
  await test('429 in failure reconciliation stops without a follow-up read and preserves pending IDs',async()=>{
    const f=fixture({onTrash:({active,records})=>{
      active.delete(records[1].id);
      return {succeededIds:[records[1].id],failedIds:[records[0].id],unknownIds:[]};
    },onRefresh:({refreshes})=>{if(refreshes===2)throw tooManyRequests(cooldown);}});
    await f.runner.preview();const result=await f.runner.run();
    assert.equal(result.phase,'UNKNOWN');assert.equal(result.errorCode,'SPACE_API_RATE_LIMIT');
    assert.equal(result.failureRecheck.status,'RATE_LIMITED');assert.equal(f.refreshes,2);assert.equal(f.mutations,1);
    assert.deepEqual(plain(result.succeededIds),[id(2)]);assert.deepEqual(plain(result.pendingIds),[id(1)]);
    assert.deepEqual(plain(result.rateLimit.cooldown),cooldown);
  });
  await test('mutation 429 retains settled results and gates all subsequent requests',async()=>{
    const f=fixture({settings:{batchSize:4},onTrash:({active,records})=>{
      active.delete(records[0].id);
      return {succeededIds:[records[0].id],failedIds:[records[1].id],
        unknownIds:[records[2].id],notAttemptedIds:[records[3].id],halted:true,httpStatus:429,cooldown};
    }});
    await f.runner.preview();const result=await f.runner.run();
    assert.equal(result.phase,'UNKNOWN');assert.equal(result.errorCode,'SPACE_API_RATE_LIMIT');
    assert.equal(f.refreshes,1);assert.equal(f.mutations,1);assert.equal(f.inventories,1);
    assert.deepEqual(plain(result.succeededIds),[id(1)]);assert.deepEqual(plain(result.failedIds),[]);assert.deepEqual(plain(result.notAttemptedIds),[id(4)]);
    assert.deepEqual(plain(result.pendingIds),[id(3),id(2)]);
  });
  await test('complete automatic multi-batch sweep retains exact global newest N and verifies final census',async()=>{
    const f=fixture();await f.runner.preview();const result=await f.runner.run();
    assert.equal(f.mutations,5);assert.equal(f.inventories,2);assert.equal(f.refreshes,5);
    assert.equal(result.phase,'COMPLETED');assert.equal(result.completionVerified,true);assert.equal(result.succeededIds.length,9);
    assert.deepEqual([...f.active.keys()],[id(10),id(11),id(12)]);assert.equal(result.finalActiveCount,3);
  });
  await test('first-run settings keep the newest and recent files and cap actual mutation at five',async()=>{
    const files=Array.from({length:65},(_,n)=>file(n+1));
    files[0]=file(1,{activityAtMs:stamp-86400000});
    const f=fixture({files,settings:{keepCount:50,batchSize:5,pauseMs:1000,maxBatches:1,minimumAgeDays:7}});
    const plan=await f.runner.preview();assert.equal(plan.targets.length,15);
    assert(plan.protectedIds.includes(id(1)));
    const result=await f.runner.run();assert.equal(result.phase,'BATCH_LIMIT');
    assert.equal(result.succeededIds.length,5);assert.equal(f.mutations,1);assert(f.active.has(id(1)));
  });
  await test('a user exclusion is frozen, refreshed and never submitted for Trash',async()=>{
    const checked=[];
    const f=fixture({onRefresh:({ids})=>checked.push([...ids])});
    const original=await f.runner.preview();
    const revised=f.runner.setExclusions([id(1)]);
    assert(original.targetIds.includes(id(1)));assert(!revised.targetIds.includes(id(1)));
    const result=await f.runner.run();assert.equal(result.phase,'COMPLETED_WITH_PROTECTIONS');
    assert.deepEqual(plain(result.excludedIds),[id(1)]);assert.equal(result.succeededIds.length,8);
    assert(f.active.has(id(1)));assert(checked.every(ids=>ids.includes(id(1))));
    assert.throws(()=>f.runner.setExclusions([]),/fresh preview/);
  });
  await test('all 16359 files can be planned and executed without a mounted-row limit',async()=>{
    const f=fixture({files:Array.from({length:16359},(_,n)=>file(n+1,{activityAtMs:stamp+n,createdAtMs:stamp+n})),settings:{keepCount:50,batchSize:100}});
    await f.runner.preview();const result=await f.runner.run();assert.equal(result.phase,'COMPLETED');assert.equal(f.active.size,50);assert.equal(f.mutations,653);assert.equal(result.batches,164);assert.equal(result.nativeRequests,653);
  });
  await test('creation, modification, processing/open activity wins across folder/file types',async()=>{
    const f=fixture({files:[file(1,{activityAtMs:stamp+500}),file(2,{modifiedAtMs:stamp+400}),file(3,{createdAtMs:stamp+300}),file(4)],settings:{keepCount:3}});
    const plan=await f.runner.preview();assert.deepEqual(plain(plan.protectedIds),[id(1),id(2),id(3)]);await f.runner.run();assert(!f.active.has(id(4)));
  });
  await test('new arrivals stay outside frozen queue and final report does not claim exact completion',async()=>{
    const f=fixture({onRefresh:({active,refreshes})=>{if(refreshes===1)active.set(id(99),file(99));}});
    await f.runner.preview();const result=await f.runner.run();assert(f.active.has(id(99)));assert.equal(result.phase,'COMPLETED_WITH_PROTECTIONS');assert.equal(result.completionVerified,false);assert.equal(result.newArrivalIds.length,1);
  });
  await test('candidate activity change protects it permanently and cleanup continues automatically',async()=>{
    const f=fixture({onRefresh:({active,refreshes})=>{if(refreshes===1)active.set(id(1),file(1,{activityAtMs:stamp+1}));}});
    await f.runner.preview();const result=await f.runner.run();assert(f.active.has(id(1)));assert.equal(result.succeededIds.length,8);assert.equal(result.phase,'COMPLETED_WITH_PROTECTIONS');
  });
  await test('native version, parent or state metadata changes latch a candidate even with unchanged dates',async()=>{
    const f=fixture({files:Array.from({length:12},(_,n)=>file(n+1,{metadataFingerprint:'original'})),onRefresh:({active,refreshes})=>{if(refreshes===1)active.set(id(1),file(1,{metadataFingerprint:'moved-or-version-changed'}));}});
    await f.runner.preview();const result=await f.runner.run();assert(f.active.has(id(1)));assert(result.additionalProtectedIds.includes(id(1)));
  });
  await test('a protected file disappearing stops before any submission',async()=>{
    const f=fixture({onRefresh:({active})=>active.delete(id(12))});await f.runner.preview();await assert.rejects(()=>f.runner.run(),/changed or disappeared/);assert.equal(f.mutations,0);
  });
  await test('protected timestamp baseline advances and a later regression stops further deletion',async()=>{
    const f=fixture({onRefresh:({active,refreshes})=>{if(refreshes===1)active.set(id(12),file(12,{activityAtMs:stamp+100}));if(refreshes===2)active.set(id(12),file(12,{activityAtMs:stamp+50}));}});
    await f.runner.preview();await assert.rejects(()=>f.runner.run());assert.equal(f.mutations,1);
  });
  await test('candidate disappears without a receipt: stop, never assume deletion',async()=>{
    const f=fixture({onRefresh:({active})=>active.delete(id(1))});await f.runner.preview();await assert.rejects(()=>f.runner.run());assert.equal(f.mutations,0);assert.equal(f.runner.report().completionVerified,false);
  });
  await test('unknown receipt stops immediately without retry',async()=>{
    const f=fixture({onTrash:({records})=>({succeededIds:[],failedIds:[],unknownIds:records.map(r=>r.id)})});
    await f.runner.preview();const result=await f.runner.run();assert.equal(result.phase,'UNKNOWN');assert.equal(f.mutations,1);assert.equal(result.pendingIds.length,2);
  });
  await test('unexpected mutation exception is uncertain and preserves pending identities',async()=>{
    const f=fixture({onTrash:()=>{throw Error('lost transport');}});await f.runner.preview();const result=await f.runner.run();assert.equal(result.phase,'UNKNOWN');assert.equal(result.pendingIds.length,2);assert.equal(f.mutations,1);
  });
  await test('foreign or contradictory receipt never advances to another batch',async()=>{
    const f=fixture({onTrash:()=>({succeededIds:[id(99)],failedIds:[],unknownIds:[]})});await f.runner.preview();const result=await f.runner.run();assert.equal(result.phase,'UNKNOWN');assert.equal(f.mutations,1);
  });
  await test('known failed IDs are reported and not retried; other batches continue',async()=>{
    const f=fixture({onTrash:({active,records,mutations})=>{if(mutations!==1)return;active.delete(records[1].id);return{succeededIds:[records[1].id],failedIds:[records[0].id],unknownIds:[]};}});
    await f.runner.preview();const result=await f.runner.run();assert.equal(result.phase,'COMPLETED_WITH_PROTECTIONS');assert.deepEqual(plain(result.failedIds),[id(1)]);assert.equal(f.mutations,5);assert.equal(f.refreshes,6);
  });
  await test('native failed ID missing from a fresh active read stops before a second mutation',async()=>{
    const f=fixture({onTrash:({active,records})=>{active.delete(records[0].id);return{succeededIds:[],failedIds:records.map(record=>record.id),unknownIds:[]};}});
    await f.runner.preview();const result=await f.runner.run();
    assert.equal(f.mutations,1);assert.equal(f.refreshes,5);assert.equal(result.phase,'UNKNOWN');assert.equal(result.errorCode,'SPACE_SWEEP_FAILURE_RECHECK');
    assert.deepEqual(plain(result.succeededIds),[]);assert.deepEqual(plain(result.failedIds),[id(2)]);assert.deepEqual(plain(result.pendingIds),[id(1)]);
    assert.deepEqual(plain(result.lastReceipt.unknownIds),[id(1)]);assert.equal(result.completionVerified,false);
    assert.equal(result.failureRecheck.checks,4);assert.equal(f.waits.reduce((sum,value)=>sum+value,0),11000);
  });
  await test('mixed receipt retains confirmed successes while a vanished failed ID becomes pending',async()=>{
    const f=fixture({onTrash:({active,records})=>{records.forEach(record=>active.delete(record.id));return{succeededIds:[records[1].id],failedIds:[records[0].id],unknownIds:[]};}});
    await f.runner.preview();const result=await f.runner.run();
    assert.equal(f.mutations,1);assert.equal(result.phase,'UNKNOWN');assert.deepEqual(plain(result.succeededIds),[id(2)]);
    assert.deepEqual(plain(result.failedIds),[]);assert.deepEqual(plain(result.pendingIds),[id(1)]);assert.equal(result.batches,1);
  });
  await test('whole native twenty-five failure with one vanished ID preserves twenty-four active failures',async()=>{
    const f=fixture({files:Array.from({length:32},(_,n)=>file(n+1)),settings:{batchSize:25},
      onTrash:({active,records})=>{active.delete(records[0].id);return{succeededIds:[],failedIds:records.map(record=>record.id),unknownIds:[]};}});
    await f.runner.preview();const result=await f.runner.run();
    assert.equal(f.mutations,1);assert.equal(result.phase,'UNKNOWN');assert.equal(result.failedIds.length,24);
    assert.deepEqual(plain(result.pendingIds),[id(1)]);assert(result.failedIds.every(value=>f.active.has(value)));
    assert.equal(result.errorCode,'SPACE_SWEEP_FAILURE_RECHECK');assert.equal(f.stored.pendingIds.length,1);
  });
  await test('failure presence recheck has a durable pending log before its asynchronous read',async()=>{
    const f=fixture({onTrash:({active,records,mutations})=>{if(mutations!==1)return;active.delete(records[1].id);return{succeededIds:[records[1].id],failedIds:[records[0].id],unknownIds:[]};},
      onRefresh:({refreshes,ids})=>{if(refreshes!==2)return;assert.equal(f.stored.phase,'REFRESHING');assert.deepEqual(plain(f.stored.pendingIds),[id(1)]);assert.deepEqual(plain(f.stored.succeededIds),[id(2)]);assert.deepEqual(new Set(ids),new Set([id(10),id(11),id(12),id(1)]));}});
    await f.runner.preview();const result=await f.runner.run();assert.equal(result.phase,'COMPLETED_WITH_PROTECTIONS');assert.equal(result.pendingIds.length,0);
  });
  for (const kind of ['read-error','missing-witness','wrong-scope','incomplete','unsupported','protected-missing','protected-regression']) {
    await test('invalid failure recheck protects all native failed IDs: '+kind,async()=>{
      const f=fixture({onTrash:({active,records})=>{active.delete(records[1].id);return{succeededIds:[records[1].id],failedIds:[records[0].id],unknownIds:[]};},
        onRefresh:({active,refreshes})=>{if(refreshes!==2)return;if(kind==='read-error')throw Error('untrusted service detail');if(kind==='protected-missing')active.delete(id(12));if(kind==='protected-regression')active.set(id(12),file(12,{createdAtMs:0,activityAtMs:0}));},
        refreshResult:({result,refreshes})=>{if(refreshes!==2)return result;if(kind==='missing-witness')delete result.witness;if(kind==='wrong-scope')result.witness.scopeKey='another-account';if(kind==='incomplete')result.coverage.complete=false;if(kind==='unsupported')result.coverage.canCleanAll=false;return result;}});
      await f.runner.preview();const result=await f.runner.run();
      assert.equal(f.mutations,1);assert.equal(result.phase,'UNKNOWN');assert.equal(result.errorCode,'SPACE_SWEEP_FAILURE_RECHECK');
      assert.equal(f.refreshes,2);assert.equal(f.waits.length,0);
      assert.deepEqual(plain(result.succeededIds),[id(2)]);assert.deepEqual(plain(result.failedIds),[]);assert.deepEqual(plain(result.pendingIds),[id(1)]);assert(!JSON.stringify(result).includes('untrusted service detail'));
    });
  }
  await test('Stop during failure recheck preserves native failures pending and no further mutation',async()=>{
    const f=fixture({onTrash:({records})=>({succeededIds:[],failedIds:records.map(record=>record.id),unknownIds:[]}),
      onRefresh:({refreshes})=>{if(refreshes===2)f.runner.stop();}});
    await f.runner.preview();const result=await f.runner.run();
    assert.equal(f.mutations,1);assert.equal(result.phase,'UNKNOWN');assert.deepEqual(plain(result.pendingIds),[id(1),id(2)]);
    assert.deepEqual(plain(result.failedIds),[]);assert.equal(result.errorCode,'SPACE_SWEEP_FAILURE_RECHECK');assert.equal(f.runner.isRunning(),false);
  });
  await test('failed receipt recheck cannot start without a verified pending journal',async()=>{
    const f=fixture({onTrash:({active,records})=>{active.delete(records[1].id);return{succeededIds:[records[1].id],failedIds:[records[0].id],unknownIds:[]};},
      failWrite:({value})=>value.succeededIds.length>0&&value.pendingIds.length>0});
    await f.runner.preview();await assert.rejects(()=>f.runner.run(),/Run log/);
    assert.equal(f.mutations,1);assert.equal(f.refreshes,1);assert.equal(f.runner.report().phase,'JOURNAL_FAILED');
    assert.equal(f.stored.phase,'SUBMITTING');assert.deepEqual(plain(f.stored.pendingIds),[id(1),id(2)]);
  });
  await test('transient twenty-five false seven-present eighteen-missing read recovers without mutation retry',async()=>{
    const submitted=[];
    const f=fixture({files:Array.from({length:60},(_,n)=>file(n+1)),settings:{batchSize:25},
      onTrash:({records,mutations})=>{submitted.push(...records.map(record=>record.id));if(mutations===1)return{succeededIds:[],failedIds:records.map(record=>record.id),unknownIds:[]};},
      onRefresh:({ids,refreshes})=>{if(refreshes===2 || refreshes===3){assert.deepEqual(new Set(ids),new Set([...Array.from({length:25},(_,n)=>id(n+1)),id(58),id(59),id(60)]));assert.equal(f.stored.pendingIds.length,25);assert.equal(f.stored.failedIds.length,0);}},
      onWait:()=>{assert.equal(f.mutations,1);assert.equal(f.stored.pendingIds.length,25);},
      refreshResult:({result,refreshes})=>refreshes===2?omitRefreshIds(result,Array.from({length:18},(_,n)=>id(n+8))):result});
    await f.runner.preview();const result=await f.runner.run();
    assert.equal(result.phase,'COMPLETED_WITH_PROTECTIONS');assert.equal(result.failedIds.length,25);assert.equal(result.pendingIds.length,0);
    assert.equal(result.succeededIds.length,32);assert.equal(submitted.length,new Set(submitted).size);assert.equal(f.mutations,3);
    assert.equal(result.failureRecheck.checks,2);assert.equal(result.failureRecheck.normalizedFailedCount,25);assert.equal(result.failureRecheck.normalizedUnknownCount,0);
    assert.equal(result.failureRecheck.status,'CONFIRMED_ACTIVE');assert.equal(f.waits.reduce((sum,value)=>sum+value,0),1000);
    assert(f.events.some(event=>event.failureRecheckDelayMs===1000));
  });
  await test('failure sightings from separate reads never combine into one all-active confirmation',async()=>{
    const f=fixture({onTrash:({records})=>({succeededIds:[],failedIds:records.map(record=>record.id),unknownIds:[]}),
      refreshResult:({result,refreshes})=>refreshes>=2?omitRefreshIds(result,[id(refreshes===2?2:1)]):result});
    await f.runner.preview();const result=await f.runner.run();
    assert.equal(f.mutations,1);assert.equal(f.refreshes,5);assert.equal(result.phase,'UNKNOWN');
    assert.deepEqual(plain(result.failedIds),[id(2)]);assert.deepEqual(plain(result.pendingIds),[id(1)]);assert.equal(result.failureRecheck.checks,4);
  });
  for (const transient of [{code:'SPACE_API_NETWORK'},{code:'SPACE_API_ABORTED'},...[408,500,503,599].map(status=>({code:'SPACE_API_HTTP',status}))]) {
    await test('transient read-only failure retries and confirms active targets: '+JSON.stringify(transient),async()=>{
      const submitted=[];
      const f=fixture({onTrash:({active,records,mutations})=>{submitted.push(...records.map(record=>record.id));if(mutations!==1)return;active.delete(records[1].id);return{succeededIds:[records[1].id],failedIds:[records[0].id],unknownIds:[]};},
        onRefresh:({refreshes})=>{if(refreshes===2)throw Object.assign(Error('untrusted transport detail'),transient);}});
      await f.runner.preview();const result=await f.runner.run();
      assert.equal(result.phase,'COMPLETED_WITH_PROTECTIONS');assert.equal(result.succeededIds.length,8);assert.deepEqual(plain(result.failedIds),[id(1)]);
      assert.equal(result.failureRecheck.checks,2);assert.equal(result.failureRecheck.retryableReadErrors,1);assert.equal(result.pendingIds.length,0);
      assert.equal(submitted.length,new Set(submitted).size);assert.equal(f.waits.reduce((sum,value)=>sum+value,0),1000);
      assert(!JSON.stringify(result).includes('untrusted transport detail'));
    });
  }
  await test('persistent transient read errors exhaust four checks with every failed target pending',async()=>{
    const f=fixture({onTrash:({records})=>({succeededIds:[],failedIds:records.map(record=>record.id),unknownIds:[]}),
      onRefresh:({refreshes})=>{if(refreshes>=2)throw Object.assign(Error('network'),{code:'SPACE_API_NETWORK'});}});
    await f.runner.preview();const result=await f.runner.run();
    assert.equal(f.mutations,1);assert.equal(f.refreshes,5);assert.equal(result.phase,'UNKNOWN');assert.equal(result.errorCode,'SPACE_SWEEP_FAILURE_RECHECK');
    assert.equal(result.failureRecheck.checks,4);assert.equal(result.failureRecheck.retryableReadErrors,4);assert.equal(result.failureRecheck.status,'READ_RETRIES_EXHAUSTED');
    assert.deepEqual(plain(result.failedIds),[]);assert.deepEqual(plain(result.pendingIds),[id(1),id(2)]);assert.equal(f.waits.reduce((sum,value)=>sum+value,0),11000);
  });
  for (const hard of ['SPACE_API_ACCOUNT_CHANGED','SPACE_API_AUTH_IDENTITY','SPACE_API_AUTH','SPACE_API_SCHEMA','SPACE_API_SCOPE','SPACE_API_ALLOWLIST','SPACE_API_TARGET_CHANGED','SPACE_API_CONFLICT','SPACE_API_CURSOR_CYCLE'].map(code=>({code})).concat([{code:'SPACE_API_HTTP',status:401},{code:'SPACE_API_HTTP',status:403},{code:'SPACE_API_HTTP',status:'503'}])) {
    await test('account/schema/scope and nontransient read errors halt without retry: '+JSON.stringify(hard),async()=>{
      const f=fixture({onTrash:({records})=>({succeededIds:[],failedIds:records.map(record=>record.id),unknownIds:[]}),
        onRefresh:({refreshes})=>{if(refreshes===2)throw Object.assign(Error('private error'),hard);}});
      await f.runner.preview();const result=await f.runner.run();
      assert.equal(f.mutations,1);assert.equal(f.refreshes,2);assert.equal(f.waits.length,0);assert.equal(result.phase,'UNKNOWN');
      assert.equal(result.failureRecheck.status,'INVALID_EVIDENCE');assert.deepEqual(plain(result.pendingIds),[id(1),id(2)]);
      assert(!JSON.stringify(result).includes('private error'));
    });
  }
  await test('raw normalized unknown IDs stay pending when false candidates recover after a stale read',async()=>{
    const requested=[];
    const f=fixture({onTrash:()=>({succeededIds:[],failedIds:[id(1)],unknownIds:[id(2)]}),
      onRefresh:({ids,refreshes})=>{if(refreshes>=2)requested.push(...ids);},
      refreshResult:({result,refreshes})=>refreshes===2?omitRefreshIds(result,[id(1)]):result});
    await f.runner.preview();const result=await f.runner.run();
    assert.equal(f.mutations,1);assert.equal(result.phase,'UNKNOWN');assert.deepEqual(plain(result.failedIds),[id(1)]);assert.deepEqual(plain(result.pendingIds),[id(2)]);
    assert(!requested.includes(id(2)));assert.equal(result.failureRecheck.normalizedUnknownCount,1);assert.equal(result.succeededIds.length,0);
  });
  await test('Stop from synchronous CHECKING notification prevents the recheck request itself',async()=>{
    let stopped=false;
    const f=fixture({onTrash:({records})=>({succeededIds:[],failedIds:records.map(record=>record.id),unknownIds:[]}),
      onChange:({event,runner})=>{if(!stopped && event.report.failureRecheck?.status==='CHECKING'){stopped=true;runner.stop();}}});
    await f.runner.preview();const result=await f.runner.run();
    assert.equal(f.mutations,1);assert.equal(f.refreshes,1);assert.equal(result.phase,'UNKNOWN');assert.equal(result.failureRecheck.checks,0);
    assert.deepEqual(plain(result.pendingIds),[id(1),id(2)]);assert.equal(f.runner.isRunning(),false);
  });
  await test('Stop during backoff responds within one 250ms slice and preserves durable pending',async()=>{
    const f=fixture({onTrash:({records})=>({succeededIds:[],failedIds:records.map(record=>record.id),unknownIds:[]}),
      refreshResult:({result,refreshes})=>refreshes===2?omitRefreshIds(result,[id(1)]):result,
      onWait:({runner})=>runner.stop()});
    await f.runner.preview();const result=await f.runner.run();
    assert.equal(f.mutations,1);assert.equal(f.refreshes,2);assert.deepEqual(f.waits,[250]);assert.equal(result.phase,'UNKNOWN');
    assert.deepEqual(plain(result.pendingIds),[id(1),id(2)]);assert.deepEqual(plain(f.stored.pendingIds),[id(1),id(2)]);assert.equal(result.failureRecheck.status,'STOPPED');
  });
  await test('a rejected backoff wait halts without another read or mutation',async()=>{
    const f=fixture({onTrash:({records})=>({succeededIds:[],failedIds:records.map(record=>record.id),unknownIds:[]}),
      refreshResult:({result,refreshes})=>refreshes===2?omitRefreshIds(result,[id(1)]):result,
      onWait:()=>{throw Error('private wait failure');}});
    await f.runner.preview();const result=await f.runner.run();
    assert.equal(f.mutations,1);assert.equal(f.refreshes,2);assert.equal(result.phase,'UNKNOWN');assert.deepEqual(plain(result.pendingIds),[id(1),id(2)]);
    assert(!JSON.stringify(result).includes('private wait failure'));
  });
  await test('overall recheck deadline aborts an outstanding read and never retries a mutation',async()=>{
    let fireDeadline,cleared=0,aborted=false;
    const f=fixture({setTimeout:(callback,ms)=>{assert.equal(ms,30000);fireDeadline=callback;return 7;},clearTimeout:token=>{assert.equal(token,7);cleared++;},
      onTrash:({records})=>({succeededIds:[],failedIds:records.map(record=>record.id),unknownIds:[]}),
      onRefresh:({refreshes,signal})=>{if(refreshes===2)return new Promise((resolve,reject)=>{signal.addEventListener('abort',()=>{aborted=true;reject(Object.assign(Error('aborted'),{code:'SPACE_API_ABORTED'}));},{once:true});fireDeadline();});}});
    await f.runner.preview();const result=await f.runner.run();
    assert.equal(aborted,true);assert.equal(cleared,1);assert.equal(f.mutations,1);assert.equal(f.refreshes,2);assert.equal(f.waits.length,0);
    assert.equal(result.phase,'UNKNOWN');assert.equal(result.failureRecheck.status,'DEADLINE_EXCEEDED');assert.deepEqual(plain(result.pendingIds),[id(1),id(2)]);
  });
  await test('elapsed wall-clock deadline is checked during backoff even before its timer runs',async()=>{
    let clock=stamp;
    const f=fixture({now:()=>clock,onTrash:({records})=>({succeededIds:[],failedIds:records.map(record=>record.id),unknownIds:[]}),
      refreshResult:({result,refreshes})=>refreshes===2?omitRefreshIds(result,[id(1)]):result,onWait:()=>{clock=stamp+30001;}});
    await f.runner.preview();const result=await f.runner.run();
    assert.equal(f.mutations,1);assert.equal(f.refreshes,2);assert.deepEqual(f.waits,[250]);assert.equal(result.failureRecheck.status,'DEADLINE_EXCEEDED');
    assert.deepEqual(plain(result.pendingIds),[id(1),id(2)]);
  });
  await test('protected baselines advance across retries and any later regression halts immediately',async()=>{
    const f=fixture({onTrash:({records})=>({succeededIds:[],failedIds:records.map(record=>record.id),unknownIds:[]}),
      onRefresh:({active,refreshes})=>{if(refreshes===2)active.set(id(12),file(12,{activityAtMs:stamp+100}));if(refreshes===3)active.set(id(12),file(12,{activityAtMs:stamp+50}));},
      refreshResult:({result,refreshes})=>refreshes===2?omitRefreshIds(result,[id(1)]):result});
    await f.runner.preview();const result=await f.runner.run();
    assert.equal(f.mutations,1);assert.equal(f.refreshes,3);assert.equal(result.failureRecheck.status,'INVALID_EVIDENCE');assert.deepEqual(plain(result.failedIds),[]);
    assert.deepEqual(plain(result.pendingIds),[id(1),id(2)]);assert.equal(f.waits.reduce((sum,value)=>sum+value,0),1000);
  });
  await test('new protection from a changed failed candidate is never released by a later omission',async()=>{
    const f=fixture({onTrash:({records})=>({succeededIds:[],failedIds:records.map(record=>record.id),unknownIds:[]}),
      onRefresh:({active,refreshes})=>{if(refreshes===2)active.set(id(1),file(1,{activityAtMs:stamp+100}));},
      refreshResult:({result,refreshes})=>refreshes>=2?omitRefreshIds(result,[id(refreshes===2?2:1)]):result});
    await f.runner.preview();const result=await f.runner.run();
    assert.equal(f.mutations,1);assert.equal(f.refreshes,3);assert.equal(result.failureRecheck.status,'INVALID_EVIDENCE');
    assert(result.additionalProtectedIds.includes(id(1)));assert.deepEqual(plain(result.pendingIds),[id(1),id(2)]);
  });
  await test('stop during mutation settles that receipt and never submits another batch',async()=>{
    const f=fixture({onTrash:({runner})=>{runner.stop();}});await f.runner.preview();const result=await f.runner.run();assert.equal(f.mutations,1);assert.equal(result.succeededIds.length,2);assert.equal(result.phase,'STOPPED');assert.equal(result.pendingIds.length,0);
  });
  await test('Stop during post-receipt journal save settles the report and busy state',async()=>{
    const f=fixture({onJournalWrite:({value,runner})=>{if(value.phase==='RUNNING' && value.succeededIds.length>0)runner.stop();}});
    await f.runner.preview();const result=await f.runner.run();assert.equal(f.mutations,1);assert.equal(result.succeededIds.length,2);
    assert.equal(result.phase,'STOPPED');assert.equal(f.stored.phase,'STOPPED');assert.equal(result.pendingIds.length,0);assert.equal(f.runner.isRunning(),false);
  });
  await test('unverified pre-submission journal prevents deletion',async()=>{
    const f=fixture({failWrite:({value})=>value.phase==='SUBMITTING'});await f.runner.preview();await assert.rejects(()=>f.runner.run());assert.equal(f.mutations,0);assert.equal(f.runner.report().phase,'JOURNAL_FAILED');
  });
  await test('journal failure after receipt prevents subsequent submissions and leaves a pending durable log',async()=>{
    const f=fixture({failWrite:({value})=>value.succeededIds.length>0});await f.runner.preview();await assert.rejects(()=>f.runner.run());assert.equal(f.mutations,1);assert.equal(f.stored.phase,'SUBMITTING');assert.equal(f.stored.pendingIds.length,2);
  });
  await test('interrupted log needs review, but does not authorize resume',async()=>{
    const f=fixture({previous:{schema:'space-retention-run/v1',resumeAuthority:false,phase:'BLOCKED',pendingIds:[id(1)]}});
    await f.runner.preview();assert.equal(f.runner.previousNeedsReview(),true);await assert.rejects(()=>f.runner.run(),/previous interrupted/);assert.equal(f.mutations,0);
    const result=await f.runner.run({acknowledgePrevious:true});assert.equal(result.phase,'COMPLETED');
  });
  await test('batch cap stops the automatic loop at the configured number',async()=>{
    const f=fixture({settings:{maxBatches:2,batchSize:1}});await f.runner.preview();const result=await f.runner.run();assert.equal(f.mutations,2);assert.equal(result.phase,'BATCH_LIMIT');assert.equal(result.completionVerified,false);
  });
  await test('extra seven-day protection never queues recently active files',async()=>{
    const f=fixture({files:[file(1),file(2),file(3),file(4,{activityAtMs:stamp-1000}),file(5,{activityAtMs:stamp})],settings:{keepCount:1,minimumAgeDays:7}});
    const plan=await f.runner.preview();assert.equal(plan.ageProtectedIds.length,1);const result=await f.runner.run();assert(f.active.has(id(4)));assert(f.active.has(id(5)));assert.equal(result.phase,'COMPLETED_WITH_PROTECTIONS');
  });
  await test('unsupported full-inventory record blocks all deletion',async()=>{
    const f=fixture({unsupported:true});await assert.rejects(()=>f.runner.preview(),/could not be validated/);assert.equal(f.mutations,0);
  });
  await test('scope changes between preview and Start stop before submitting',async()=>{
    const f=fixture();await f.runner.preview();f.setScope(false);await assert.rejects(()=>f.runner.run(),/scope changed/);assert.equal(f.mutations,0);
  });
  await test('run is latched before asynchronous journal reads, preventing reentrant starts',async()=>{
    const f=fixture();await f.runner.preview();const first=f.runner.run();await assert.rejects(()=>f.runner.run(),/fresh preview/);await first;assert.equal(f.mutations,5);
  });
  await test('Stop during startup journal await is preserved and releases the busy state',async()=>{
    const f=fixture({onJournalRead:({reads,runner})=>{if(reads===2)runner.stop();}});
    await f.runner.preview();
    try { await f.runner.run(); } catch(error) { assert.equal(error.code,'SPACE_SWEEP_STOPPED'); }
    assert.equal(f.mutations,0);assert.equal(f.refreshes,0);assert.equal(f.logs.length,0);assert.equal(f.runner.isRunning(),false);
    assert.equal(f.runner.report().phase,'STOPPED');assert.equal(f.events.at(-1).phase,'STOPPED');
  });
  await test('Stop during preview journal await prevents starting a census',async()=>{
    const f=fixture({onJournalRead:({runner})=>runner.stop()});
    await assert.rejects(()=>f.runner.preview(),error=>error.code==='SPACE_SWEEP_STOPPED');
    assert.equal(f.inventories,0);assert.equal(f.mutations,0);assert.equal(f.runner.isRunning(),false);assert.equal(f.runner.report().phase,'STOPPED');
  });
  await test('final census failure to remove a positively receipted ID prevents completion claim',async()=>{
    const f=fixture({onInventory:({active,inventories})=>{if(inventories===2)active.set(id(1),file(1));}});await f.runner.preview();const result=await f.runner.run();assert.equal(result.phase,'RECONCILIATION_REQUIRED');assert.equal(result.completionVerified,false);
  });
  await test('protected activity regression seen only in final census prevents exact completion',async()=>{
    const f=fixture({onInventory:({active,inventories})=>{if(inventories===2)active.set(id(12),file(12,{createdAtMs:0,activityAtMs:0}));}});
    await f.runner.preview();const result=await f.runner.run();
    assert.equal(f.mutations,5);assert.equal(result.phase,'RECONCILIATION_REQUIRED');assert.equal(result.completionVerified,false);
    assert(result.verification.protectedActivityRegressions.includes(id(12)));
  });
  await test('only exact global All routes are eligible',async()=>{
    const f=fixture();for(const url of ['https://chatgpt.com/space?tab=all','https://chatgpt.com/space?tab=all&entry_point=settings'])assert.equal(f.api.scopeForUrl(url),true);
    for(const query of ['tab=all&deleted=true','tab=all&category=documents','tab=shared','tab=all&q=secret','tab=all&tab=all','tab=all&entry_point=unknown'])assert.equal(f.api.scopeForUrl('https://chatgpt.com/space?'+query),false);
  });
  console.log(`PASS: Space automatic sweep ${cases} execution cases`);
})().catch(error=>{console.error(error);process.exitCode=1;});
