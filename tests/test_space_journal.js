'use strict';
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const source=fs.readFileSync(path.join(__dirname,'../extension/space_sweep.js'),'utf8');
const BASE='spaceSweepJournal.v1',A=BASE+'.a',B=BASE+'.b';
const clone=value=>value===undefined?undefined:JSON.parse(JSON.stringify(value));
const report=(n,extra={})=>({schema:'space-retention-run/v1',resumeAuthority:false,phase:'RUNNING',succeededIds:Array.from({length:n},(_,i)=>'libfile_'+i),pendingIds:[],...extra});
const slot=(revision,value)=>({schema:'space-retention-slot/v1',revision,payload:JSON.stringify(value)});
let cases=0;
async function test(name,run){try{await run();cases++;}catch(error){error.message=name+': '+error.message;throw error;}}
function fixture(chrome=false){
  const f={db:{},events:[],failMethod:null,failSet:false,corruptReadback:false,reorderReadback:false};
  function operation(method,arg){
    f.events.push({method,arg:clone(arg)});
    if(f.failMethod===method)throw Error('simulated '+method+' failure');
    if(method==='get'){
      const keys=Array.isArray(arg)?arg:[arg],result={};
      for(const key of keys)if(Object.hasOwn(f.db,key))result[key]=clone(f.db[key]);
      if(f.reorderReadback)for(const key of Object.keys(result))if(result[key] && typeof result[key]==='object' && !Array.isArray(result[key]))result[key]=Object.fromEntries(Object.entries(result[key]).reverse());
      if(f.corruptReadback && typeof arg==='string' && result[arg])result[arg].payload+='corrupt';
      return result;
    }
    if(method==='remove'){delete f.db[arg];return;}
    if(method==='set'){
      if(f.failSet)throw Error('simulated set failure');
      for(const [key,value]of Object.entries(arg)){
        if(Object.hasOwn(f.db,key))throw Error('simulated Safari overwrite quota bug');
        f.db[key]=clone(value);
      }
      return;
    }
    throw Error('Unexpected storage operation');
  }
  const api={runtime:{},storage:{local:{}}};
  for(const method of ['get','set','remove'])api.storage.local[method]=chrome?function(arg,callback){
    try{const value=operation(method,arg);api.runtime.lastError=null;callback(value);}
    catch(error){api.runtime.lastError={message:error.message};callback();api.runtime.lastError=null;}
  }:async arg=>operation(method,arg);
  const context=vm.createContext(chrome?{chrome:api}:{browser:api});
  vm.runInContext(source,context);f.journal=context.LocalChatGPTSpaceSweep.createJournal();
  return f;
}
(async()=>{
  for(const chrome of [false,true]){
    await test('deferred list rotates independently and retains account and holds '+chrome,async()=>{
      const {journal,db}=fixture(chrome),first='a'.repeat(64),other='b'.repeat(64);
      const id='libfile_'+'1'.repeat(32),otherId='libfile_'+'2'.repeat(32);
      await journal.write(report(1));
      const deferred=journal.deferredStore;
      await deferred.update(first,{failedIds:[id]});
      await deferred.update(other,{failedIds:[otherId]});
      await deferred.update(first,{holdIds:[id]});
      assert.deepEqual(clone(await deferred.read(first)),[{id,unresolved:true}]);
      await deferred.update(first,{releaseIds:[id]});
      assert.deepEqual(clone(await deferred.read(first)),[{id}]);
      await deferred.update(first,{succeededIds:[id]});
      assert.deepEqual(clone(await deferred.read(first)),[]);
      assert.deepEqual(clone(await deferred.read(other)),[{id:otherId}]);
      assert.deepEqual(clone(await journal.read()),report(1));
      assert.equal(Object.keys(db).filter(key=>key.startsWith('spaceSweepDeferred.')).length,3);
    });
    await test('failed deferred write preserves prior unresolved state '+chrome,async()=>{
      const f=fixture(chrome),account='a'.repeat(64),id='libfile_'+'1'.repeat(32),deferred=f.journal.deferredStore;
      await deferred.update(account,{failedIds:[id]});
      await deferred.update(account,{holdIds:[id]});
      f.failSet=true;
      await assert.rejects(()=>deferred.update(account,{succeededIds:[id]}));
      assert.deepEqual(clone(await deferred.read(account)),[{id,unresolved:true}]);
    });
    await test('empty journal returns null '+chrome,async()=>{const f=fixture(chrome);assert.equal(await f.journal.read(),null);assert.equal(f.events.length,1);});
    await test('cooldowns preserve the furthest verified deadline independently of pending IDs '+chrome,async()=>{
      const f=fixture(chrome);const duration=1000;
      const cooldown=notBeforeMs=>({notBeforeMs,retryAfterMs:duration,source:'DELTA_SECONDS'});
      await f.journal.write(report(0,{phase:'SUBMITTING',pendingIds:['libfile_pending']}));
      assert.equal(await f.journal.readCooldown(),null);
      for(const until of [1000,2000,1500,3000]){
        const saved=await f.journal.writeCooldown(cooldown(until));
        assert.equal(saved.notBeforeMs,until===1500?2000:until);
      }
      f.failSet=true;await assert.rejects(()=>f.journal.writeCooldown(cooldown(4000)));
      assert.equal((await f.journal.readCooldown()).notBeforeMs,3000);
      assert.deepEqual(clone((await f.journal.read()).pendingIds),['libfile_pending']);
    });
    await test('100 writes rotate without any in-place Safari overwrite '+chrome,async()=>{
      const f=fixture(chrome);f.db.settings={keepCount:50};
      for(let n=0;n<100;n++){await f.journal.write(report(n));assert.equal((await f.journal.read()).succeededIds.length,n);}
      assert.deepEqual(f.db.settings,{keepCount:50});assert.equal(f.db[BASE],undefined);assert.ok(f.db[A]);assert.ok(f.db[B]);
      assert(f.events.filter(event=>event.method==='remove').every(event=>event.arg===A || event.arg===B));
      assert.deepEqual(Object.keys(f.db).sort(),[A,B,'settings'].sort());
    });
    await test('Safari dictionary key reordering cannot break envelope readback verification '+chrome,async()=>{
      const f=fixture(chrome);f.reorderReadback=true;
      for(let n=0;n<20;n++){await f.journal.write(report(n));assert.equal((await f.journal.read()).succeededIds.length,n);}
      const current=f.db[A].revision>f.db[B].revision?f.db[A]:f.db[B];assert.equal(current.revision,20);
    });
    await test('legacy single-key log stays readable and unchanged during migration '+chrome,async()=>{
      const f=fixture(chrome),legacy=report(3,{phase:'SUBMITTING',pendingIds:['libfile_pending']});f.db[BASE]=clone(legacy);
      assert.deepEqual(clone(await f.journal.read()),legacy);
      await f.journal.write(report(4));await f.journal.write(report(5));await f.journal.write(report(6));
      assert.deepEqual(f.db[BASE],legacy);assert.equal((await f.journal.read()).succeededIds.length,6);
      assert(f.events.filter(event=>event.method==='remove').every(event=>event.arg!==BASE));
    });
    await test('interrupted mutation keeps exact pending IDs without resume authority '+chrome,async()=>{
      const f=fixture(chrome);await f.journal.write(report(0));const pending=report(0,{phase:'SUBMITTING',pendingIds:['libfile_one','libfile_two']});
      await f.journal.write(pending);const saved=await f.journal.read();assert.deepEqual(clone(saved.pendingIds),pending.pendingIds);assert.equal(saved.phase,'SUBMITTING');assert.equal(saved.resumeAuthority,false);
    });
    await test('inactive removal failure preserves newest pending record '+chrome,async()=>{
      const f=fixture(chrome);await f.journal.write(report(0));await f.journal.write(report(1,{phase:'SUBMITTING',pendingIds:['libfile_pending']}));
      const before=clone(f.db[B]);f.failMethod='remove';await assert.rejects(()=>f.journal.write(report(2)));assert.deepEqual(f.db[B],before);f.failMethod=null;
      assert.deepEqual(clone((await f.journal.read()).pendingIds),['libfile_pending']);
    });
    await test('set failure after removing inactive slot preserves newest verified record '+chrome,async()=>{
      const f=fixture(chrome);await f.journal.write(report(0));await f.journal.write(report(1));const before=clone(f.db[B]);f.failSet=true;
      await assert.rejects(()=>f.journal.write(report(2)));assert.equal(f.db[A],undefined);assert.deepEqual(f.db[B],before);f.failSet=false;assert.equal((await f.journal.read()).succeededIds.length,1);
    });
    await test('exact readback corruption rejects write while prior record remains '+chrome,async()=>{
      const f=fixture(chrome);await f.journal.write(report(1));const before=clone(f.db[A]);f.corruptReadback=true;await assert.rejects(()=>f.journal.write(report(2)),/readback/);assert.deepEqual(f.db[A],before);
    });
    await test('get failure prevents every mutation '+chrome,async()=>{
      const f=fixture(chrome);f.failMethod='get';await assert.rejects(()=>f.journal.write(report(1)));assert.deepEqual(f.events.map(event=>event.method),['get']);
    });
  }
  for(const invalid of [{schema:'wrong',resumeAuthority:false},{schema:'space-retention-run/v1',resumeAuthority:true},null,[],{schema:'space-retention-run/v1'}])
    await test('invalid write format cannot touch stored logs '+cases,async()=>{const f=fixture();await assert.rejects(()=>f.journal.write(invalid));assert.equal(f.events.length,0);});
  for(const [key,value]of [[BASE,{schema:'wrong'}],[A,{schema:'unknown',revision:1,payload:'{}'}],[B,{schema:'space-retention-slot/v1',revision:0,payload:'{}'}],
    [A,{schema:'space-retention-slot/v1',revision:1,payload:'not-json'}],[B,slot(2,{schema:'space-retention-run/v1',resumeAuthority:true})]])
    await test('unknown or corrupt key blocks read/write and preserves everything '+cases,async()=>{
      const f=fixture();f.db[key]=clone(value);f.db.preferences={keep:50};const before=clone(f.db);
      await assert.rejects(()=>f.journal.read());await assert.rejects(()=>f.journal.write(report(3)));assert.deepEqual(f.db,before);assert(f.events.every(event=>event.method==='get'));
    });
  await test('equal revisions with different payloads are rejected as ambiguous',async()=>{
    const f=fixture();f.db[A]=slot(4,report(1));f.db[B]=slot(4,report(2));const before=clone(f.db);await assert.rejects(()=>f.journal.read(),/ambiguous/);await assert.rejects(()=>f.journal.write(report(3)),/ambiguous/);assert.deepEqual(f.db,before);
  });
  await test('identical equal-revision records remain readable and advance safely',async()=>{
    const f=fixture();f.db[A]=slot(4,report(1));f.db[B]=slot(4,report(1));assert.equal((await f.journal.read()).succeededIds.length,1);await f.journal.write(report(2));assert.equal((await f.journal.read()).succeededIds.length,2);
  });
  await test('revision overflow fails before removing either slot',async()=>{
    const f=fixture();f.db[A]=slot(Number.MAX_SAFE_INTEGER,report(1));await assert.rejects(()=>f.journal.write(report(2)),/revision limit/);assert(f.events.every(event=>event.method==='get'));
  });
  await test('interruption after writing a pending envelope grants no resume authority',async()=>{
    const f=fixture();f.db[A]=slot(1,report(0));f.db[B]=slot(2,report(0,{phase:'SUBMITTING',pendingIds:['libfile_uncertain']}));
    const saved=await f.journal.read();assert.equal(saved.phase,'SUBMITTING');assert.deepEqual(clone(saved.pendingIds),['libfile_uncertain']);assert.equal(saved.resumeAuthority,false);
  });
  console.log(`PASS: ${cases} Space rotating-journal cases; local fake storage only`);
})().catch(error=>{console.error(error);process.exitCode=1;});
