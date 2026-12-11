'use strict';
const assert=require('node:assert/strict');
const vm=require('node:vm');
const fs=require('node:fs');
const path=require('node:path');
module.exports=async function(){
  let cases=0;
  async function test(name,run){try{await run();cases++;}catch(e){e.message=name+': '+e.message;throw e;}}
  function fixture(chrome=false){
    const f={db:{},events:[],fail:null,corruptRead:false};
    function operation(method,arg){
      f.events.push([method,arg]);if(f.fail===method)throw new Error('simulated '+method+' failure');
      if(method==='get'){
        const keys=Array.isArray(arg)?arg:[arg];const r={};for(const key of keys)if(f.db[key]!==undefined)r[key]=JSON.parse(JSON.stringify(f.db[key]));
        if(f.corruptRead&&typeof arg==='string'&&r[arg])r[arg].payload='bad';return r;
      }
      if(method==='remove'){delete f.db[arg];return;}
      for(const key of Object.keys(arg)){if(f.db[key]!==undefined)throw new Error('overwrite quota bug');f.db[key]=JSON.parse(JSON.stringify(arg[key]));}
    }
    const api={runtime:{},storage:{local:{}}};
    for(const method of ['get','set','remove'])api.storage.local[method]=chrome?function(arg,cb){
      try{const r=operation(method,arg);api.runtime.lastError=null;cb(r);}catch(e){api.runtime.lastError={message:e.message};cb();api.runtime.lastError=null;}
    }:async function(arg){return operation(method,arg);};
    f.ctx=vm.createContext({URL,console,...(chrome?{chrome:api}:{browser:api})});
    vm.runInContext(fs.readFileSync(path.join(__dirname,'../extension/settings.js'),'utf8'),f.ctx);
    f.api=f.ctx.LCLTSettings;f.legacy=f.api.RECOVERY_STORAGE_KEY;f.keys=f.api.RECOVERY_STORAGE_KEYS;
    f.record=n=>({schema:'lclt-recovery-journal/v1',resumeAuthority:false,confirmedDeletedCount:n,currentBatchIds:['libfile_target']});
    return f;
  }
  for(const chrome of [false,true])await test('rotates 100 records with no in-place overwrite '+chrome,async()=>{
    const f=fixture(chrome);f.db[f.legacy]=f.record(0);f.db.settings={keepCount:500};
    for(let n=1;n<=100;n++){await f.api.saveRecoveryJournal(f.record(n));assert.equal((await f.api.readRecoveryJournal()).confirmedDeletedCount,n);}
    assert.deepEqual(f.db.settings,{keepCount:500});assert.equal(Object.keys(f.db).length,4);
    assert.equal(f.db[f.legacy].confirmedDeletedCount,0);
    assert.ok(f.events.filter(e=>e[0]==='remove').every(e=>f.keys.slice(1).includes(e[1])));
  });
  for(const stage of ['get','set','remove'])await test('failure preserves newest verified record: '+stage,async()=>{
    const f=fixture();await f.api.saveRecoveryJournal(f.record(1));await f.api.saveRecoveryJournal(f.record(2));f.fail=stage;
    await assert.rejects(f.api.saveRecoveryJournal(f.record(3)));f.fail=null;
    assert.equal((await f.api.readRecoveryJournal()).confirmedDeletedCount,2);
  });
  await test('readback mismatch prevents proceeding',async()=>{
    const f=fixture();await f.api.saveRecoveryJournal(f.record(1));f.corruptRead=true;
    await assert.rejects(f.api.saveRecoveryJournal(f.record(2)),/readback/);
    assert.equal(f.db[f.keys[1]].revision,1);
  });
  await test('legacy log remains readable until a new slot is saved',async()=>{
    const f=fixture();f.db[f.legacy]=f.record(77);assert.equal((await f.api.readRecoveryJournal()).confirmedDeletedCount,77);
    await f.api.saveRecoveryJournal(f.record(0));assert.equal((await f.api.readRecoveryJournal()).confirmedDeletedCount,0);
  });
  for(const value of [{schema:'wrong'}, {schema:'lclt-recovery-slot/v1',revision:1,payload:'invalid'},
    {schema:'lclt-recovery-slot/v1',revision:1,payload:JSON.stringify({schema:'lclt-recovery-journal/v1',resumeAuthority:true})}])
    await test('corrupt slot cannot be silently discarded '+JSON.stringify(value),async()=>{
      const f=fixture();f.db[f.keys[1]]=value;await assert.rejects(f.api.saveRecoveryJournal(f.record(1)));
      assert.equal(f.events.some(e=>e[0]!=='get'),false);
    });
  await test('missing storage remains a hard stop',async()=>{
    const f=fixture();delete f.ctx.browser;await assert.rejects(f.api.saveRecoveryJournal(f.record(1)),/unavailable/);
  });
  await test('real Chrome storage errors propagate',async()=>{
    const f=fixture(true);f.fail='set';await assert.rejects(f.api.saveRecoveryJournal(f.record(1)),/set failure/);
  });
  return cases;
};
