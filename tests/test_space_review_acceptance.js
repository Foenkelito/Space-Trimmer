'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const now = Date.parse('2026-12-11T00:00:00Z');
const id = sequence => 'libfile_' + sequence.toString(16).padStart(32, '0');
const library = '/backend-api/files/library';
const trash = library + '/files/delete-batch';
const session = '/api/auth/session';
const sources = ['space_policy.js', 'space_api.js', 'space_sweep.js'].map(name =>
  fs.readFileSync(path.join(__dirname, '..', 'extension', name), 'utf8'));
const plain = value => JSON.parse(JSON.stringify(value));

function setup({count=60,settings={},onAuth,onInventory,onRefresh,onPost,failCooldown=false}={}) {
  const active = new Map(Array.from({length:count}, (_, index) => {
    const sequence=count-index;
    return [id(sequence),{id:id(sequence),file_id:'file_'+sequence,file_name:'synthetic-'+sequence+'.txt',
      access_kind:'owned',file_size_bytes:10,updated_at:new Date(now-20*86400000+sequence*1000).toISOString(),
      trashed_at:null,directory_id:null,hide_from_file_search:false}];
  }));
  const db = {};
  const storage = {
    async get(keys) {
      return structuredClone(Object.fromEntries((Array.isArray(keys)?keys:[keys])
        .filter(key=>Object.hasOwn(db,key)).map(key=>[key,db[key]])));
    },
    async set(value) {
      if (failCooldown && Object.keys(value).some(key=>key.startsWith('spaceSweepCooldown'))) throw new Error('Synthetic storage failure');
      Object.assign(db,structuredClone(value));
    },
    async remove(key) { delete db[key]; }
  };
  const ctx=vm.createContext({URL,AbortController,Date,setTimeout,clearTimeout,location:{href:'https://chatgpt.com/space?tab=all'},
    browser:{storage:{local:storage}}});
  const state={active,db,auths:0,inventoryReads:0,refreshes:0,posts:[],requests:[]};
  const newest = sequence => { active.get(id(sequence)).updated_at=new Date(now).toISOString(); };
  state.newest=newest;
  state.load=()=>sources.forEach(source=>vm.runInContext(source,ctx));
  state.load();
  async function fetchImpl(url, options) {
    const endpoint=new URL(url).pathname;
    state.requests.push(endpoint);
    const response=(body,status=200)=>({url,status,headers:{get:()=>status===429?'120':null},json:async()=>structuredClone(body)});
    const rateLimited=()=>response({},429);
    if (endpoint===session) {
      state.auths++;
      if (await onAuth?.(state)===429) return rateLimited();
      return response({account:{id:'fixture-account'},user:{id:'fixture-user'},accessToken:'synthetic-only'});
    }
    const body=JSON.parse(options.body);
    if (endpoint===library) {
      assert.equal(body.include_hidden_files,false);
      if (body.allowlist_ids) {
        state.refreshes++;
        if (await onRefresh?.(state)===429) return rateLimited();
      } else {
        state.inventoryReads++;
        if (await onInventory?.(state)===429) return rateLimited();
      }
      const records=body.allowlist_ids?body.allowlist_ids.map(key=>active.get(key)).filter(Boolean):[...active.values()];
      const offset=Number(body.cursor??0);
      return response({items:records.slice(offset,offset+100),cursor:offset+100<records.length?String(offset+100):null});
    }
    assert.equal(endpoint,trash);
    const ids=body.files.map(record=>record.library_file_id);
    state.posts.push(ids);
    const custom=await onPost?.(state,ids);
    assert.equal(options.signal.aborted,false,'Stop must let any sent mutation settle');
    if (custom===429) return rateLimited();
    return response(custom ?? {files:ids.map(key=>({library_file_id:key,success:active.delete(key)}))});
  }
  state.open=()=>{
    const api=ctx.LocalChatGPTSpaceSweep;
    state.policy=ctx.LCLTSpacePolicy;
    state.journal=api.createJournal();
    state.runner=api.createRunner({client:ctx.LCLTSpaceAPI.createClient({fetchImpl,now:()=>now}),journal:state.journal,
      settings:{...state.policy.FIRST_RUN_SETTINGS,...settings},now:()=>now,idFactory:()=> 'synthetic-run',wait:async()=>{}});
    return state.runner;
  };
  state.open();
  return state;
}

const interrupted=(runId,pendingId)=>({schema:'space-retention-run/v1',phase:'UNKNOWN',resumeAuthority:false,runId,pendingIds:[pendingId]});

(async()=>{
  {
    const f=setup();
    const plan=await f.runner.preview();
    const shortlist=f.policy.reviewPlan(plan,{role:'run'}).records;
    const ids=[1,2,3,4,5].map(id);
    assert.deepEqual(plain(shortlist.map(record=>record.id)),ids);
    assert.deepEqual(plain(f.policy.exportPlan(plan).runTargetIds),ids);
    assert.deepEqual(plain(f.policy.reviewPlan(plan,{role:'other'}).records.map(record=>record.id)),[6,7,8,9,10].map(id));
    const report=await f.runner.run();
    assert.deepEqual(f.posts,[ids]);
    assert.equal(report.phase,'BATCH_LIMIT');
    assert.equal(report.finalActiveCount,null);
  }
  {
    const f=setup({onRefresh(state){if(state.refreshes===1)for(let sequence=1;sequence<=5;sequence++)state.newest(sequence);}});
    await f.runner.preview();const report=await f.runner.run();
    assert.equal(f.posts.length,0);
    assert.equal(report.phase,'BATCH_LIMIT');
    assert.deepEqual(plain(report.additionalProtectedIds),[1,2,3,4,5].map(id));
  }
  {
    const f=setup({count:101,settings:{keepCount:1,batchSize:100},onPost(state){state.runner.stop();}});
    await f.runner.preview();const report=await f.runner.run();
    assert.deepEqual(f.posts.map(ids=>ids.length),[25]);
    assert.equal(report.succeededIds.length,25);
    assert.equal(report.phase,'STOPPED');
    assert.equal(report.pendingIds.length,0);
  }
  {
    const f=setup({onAuth(state){if(state.auths===3)state.runner.stop();}});
    await f.runner.preview();const report=await f.runner.run();
    assert.equal(f.posts.length,0);
    assert.equal(report.phase,'STOPPED');
    assert.deepEqual(plain(report.notAttemptedIds),[1,2,3,4,5].map(id));
    assert.deepEqual(plain(report.pendingIds),[]);
    assert.deepEqual(plain(report.failedIds),[]);
  }
  {
    const f=setup({count:51,settings:{keepCount:1,batchSize:50},onPost(state){if(state.posts.length===1)state.newest(26);}});
    await f.runner.preview();const report=await f.runner.run();
    assert.equal(f.posts.length,2);
    assert.deepEqual(f.posts.map(ids=>ids.length),[25,24]);
    assert(f.active.has(id(26)));
    assert.equal(f.refreshes,2);
    assert.equal(report.batches,1);
    assert.equal(report.nativeRequests,2);
  }
  for(const [a,b] of [
    [interrupted('a',id(1)),interrupted('b',id(2))],
    [interrupted('a',id(1)),interrupted('a',id(1))],
    [interrupted('a',id(1)),interrupted('a',id(2))],
    [null,interrupted('b',id(2))],
    [interrupted('a',id(1)),null]
  ]) {
    const f=setup();
    if(a)await f.journal.write(a);
    await f.runner.preview();
    if(b)await f.journal.write(b);
    else Object.keys(f.db).forEach(key=>delete f.db[key]);
    const journalBefore=structuredClone(f.db);
    await assert.rejects(()=>f.runner.run({acknowledgePrevious:true}),{code:'SPACE_SWEEP_JOURNAL_CHANGED'});
    assert.deepEqual(f.db,journalBefore);
    assert.equal(f.posts.length,0);
    assert.equal(f.runner.getPlan(),null);
    await assert.rejects(()=>f.runner.run(),/fresh preview/);
  }
  {
    const f=setup({failCooldown:true,onInventory:state=>state.inventoryReads===1?429:undefined});
    await assert.rejects(()=>f.runner.preview(),error=>error.code==='SPACE_SWEEP_JOURNAL' && /after/.test(error.message));
    const requestCount=f.requests.length;
    f.load();f.open();
    await assert.rejects(()=>f.runner.preview(),{code:'SPACE_API_RATE_LIMIT'});
    assert.equal(f.requests.length,requestCount);
  }
  for(const options of [
    {onAuth:state=>state.auths===1?429:undefined},
    {onInventory:state=>state.inventoryReads===1?429:undefined},
    {onRefresh:state=>state.refreshes===1?429:undefined},
    {onAuth:state=>state.auths===3?429:undefined},
    {onPost:()=>429},
    {onPost:(_,ids)=>({files:ids.map(library_file_id=>({library_file_id,success:false}))}),
      onRefresh:state=>state.refreshes===2?429:undefined}
  ]) {
    const f=setup(options);
    try { await f.runner.preview(); await f.runner.run(); }
    catch (error) { assert.equal(error.code,'SPACE_API_RATE_LIMIT'); }
    const report=f.runner.report();
    assert.equal(report.rateLimit.httpStatus,429);
    assert.equal(report.rateLimit.cooldown.notBeforeMs,now+120000);
    const requestCount=f.requests.length;
    f.open();await assert.rejects(()=>f.runner.preview(),{code:'SPACE_API_RATE_LIMIT'});
    assert.equal(f.requests.length,requestCount);
  }
  console.log('PASS: external review acceptance cases through real policy, runner, transport and journal; synthetic service only');
})().catch(error=>{console.error(error);process.exitCode=1;});
