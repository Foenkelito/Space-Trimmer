'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const source = fs.readFileSync(path.join(__dirname, '../extension/space_api.js'), 'utf8');
const SECRET = 'fixture-access-token-do-not-report';
const SESSION_SECRET = 'fixture-session-value-do-not-report';
const id = index => 'libfile_' + index.toString(16).padStart(32, '0');
const fileId = index => 'file_' + index.toString(16).padStart(32, '0');
const stamp = '2026-10-25T10:20:30.123456Z';
const nowMs=Date.parse('2026-10-26T10:00:00Z');
let cases = 0;

function file(index, changes = {}) {
  return {id:id(index), file_id:fileId(index), file_name:`file ${index}.zip`, directory_id:null,
    access_kind:'owned', file_size_bytes:1234, state:'ready', updated_at:stamp,
    record_creation_time:'2026-10-23T10:20:30.123456Z', file_upload_time:'2026-10-24T10:20:30.123456Z',
    file_processed_time:null, library_artifact_type:'other', library_file_category:'other',
    content_backing_kind:'sediment', mime_type:'application/zip', trashed_at:null, ...changes};
}

function fixture(responses = []) {
  const calls = [], headerReads=[],jsonReads=[],location = {href:'https://chatgpt.com/space?tab=all'};
  const context = vm.createContext({URL, Date, AbortController, setTimeout, clearTimeout, location,
    atob:value=>Buffer.from(value,'base64').toString('binary')});
  vm.runInContext(source, context);
  vm.runInContext(fs.readFileSync(path.join(__dirname,'../extension/space_policy.js'),'utf8'),context);
  const session = {accessToken:SECRET, sessionToken:SESSION_SECRET, account:{id:'account-fixture'}, user:{id:'user-fixture'}, expires:'2026-10-27T10:00:00Z'};
  const fetchImpl = async (url, options) => {
    calls.push({url, options});
    const next = responses.shift();
    if (typeof next === 'function') return next(url, options);
    if (next instanceof Error) throw next;
    const entry = next || (url.endsWith('/api/auth/session') ? {body:session} : null);
    if (!entry) throw new Error('Unexpected fixture request');
    return {status:entry.status ?? 200, redirected:entry.redirected ?? false, url:entry.url ?? url,
      headers:{get(name){headerReads.push(name);if(entry.headerError)throw Error(SECRET);const key=Object.keys(entry.headers || {}).find(key=>key.toLowerCase()===name.toLowerCase());return key===undefined?null:entry.headers[key];}},
      json:async () => { jsonReads.push(url);if (entry.jsonError) throw new Error(SECRET); return entry.body; }};
  };
  const client = context.LCLTSpaceAPI.createClient({fetchImpl, now:() => nowMs});
  return {client, calls, responses, headerReads,jsonReads,location, session, policy:context.LCLTSpacePolicy, sessionResponse:() => ({body:session}),
    page:(items, cursor = null) => ({body:{items, cursor}})};
}

async function test(name, run) {
  try { await run(); cases++; }
  catch (error) { error.message = `${name}: ${error.message}`; throw error; }
}

function plain(value) { return JSON.parse(JSON.stringify(value)); }
function noSecrets(value) {
  const serialized = JSON.stringify(value);
  assert.equal(serialized.includes(SECRET), false); assert.equal(serialized.includes(SESSION_SECRET), false);
}
function readCalls(f) { return f.calls.filter(call => call.url.endsWith('/backend-api/files/library')); }
function mutationCalls(f) { return f.calls.filter(call => call.url.endsWith('/delete-batch')); }
function exactReceiptPartition(result, records) {
  const groups = ['succeededIds','failedIds','unknownIds','notAttemptedIds'].map(key => plain(result[key]));
  const all = groups.flat();
  assert.equal(new Set(all).size, all.length, 'receipt classifications must be disjoint');
  assert.deepEqual(new Set(all), new Set(records.map(record => record.id)), 'every target needs one classification');
}

(async () => {
  await test('inventory uses native exact paths, wide query and terminal cursor witness', async () => {
    const f=fixture(); f.responses.push(f.sessionResponse(), f.page([file(1,{state:'created'}),file(2,{directory_id:'libdir_'+ 'a'.repeat(32)})]));
    const result=await f.client.inventory();
    assert.equal(result.records.length,2);assert.equal(result.records[0].state,'created');assert.equal(result.records[1].directoryId,'libdir_'+ 'a'.repeat(32));
    assert.equal(result.records[0].type,'file');assert.equal(result.records[0].owned,true);assert.equal(result.records[0].createdAtMs,Date.parse(file(1).record_creation_time));assert.equal(result.records[0].modifiedAtMs,Date.parse(stamp));
    assert.equal(result.coverage.canCleanAll,true);assert.equal(result.witness.complete,true);assert.equal(result.witness.snapshotAtomic,false);
    assert.deepEqual(plain(JSON.parse(readCalls(f)[0].options.body)),{limit:100,cursor:null,q:null,include_hidden_files:false,include_saved_entities:true,include_pages:false,include_sites:false,trashed_only:false});
    for(const call of f.calls){assert.equal(call.options.credentials,'include');assert.equal(call.options.redirect,'error');assert.equal(new URL(call.url).origin,'https://chatgpt.com');}
    noSecrets(result);
  });
  await test('ordinary session GET uses verified target headers and no workspace exchange', async () => {
    const f=fixture(); f.responses.push(f.sessionResponse(),f.page([]));await f.client.inventory();const call=f.calls[0];
    assert.equal(call.url,'https://chatgpt.com/api/auth/session');assert.equal(call.options.method,'GET');assert.equal(call.options.headers['X-OpenAI-Target-Path'],'/api/auth/session');
    assert.equal(call.options.headers['X-OpenAI-Target-Route'],'/api/auth/session');assert.equal(call.options.headers.Authorization,undefined);
  });
  await test('activity uses maximum of four strict dates including microseconds', async () => {
    const f=fixture();f.responses.push(f.sessionResponse(),f.page([file(1,{file_processed_time:'2026-10-25T10:20:31.999999Z'})]));
    const record=(await f.client.inventory()).records[0];assert.equal(record.activityAt,'2026-10-25T10:20:31.999999Z');assert.equal(record.activityAtMs,Date.parse(record.activityAt));
  });
  await test('native last-used activity can protect a file whose modification date is old',async()=>{
    const f=fixture();f.responses.push(f.sessionResponse(),f.page([file(1,{last_used_at:'2026-10-26T09:00:00.123456Z'}),file(2)]));const result=await f.client.inventory();
    const plan=f.policy.planRetention({records:result.records,witness:result.witness,settings:{keepCount:1},nowMs:Date.parse('2026-10-26T10:00:00Z')});assert.equal(result.records[0].lastUsedAt,'2026-10-26T09:00:00.123456Z');assert.deepEqual(plain(plan.protectedIds),[id(1)]);assert.deepEqual(plain(plan.targetIds),[id(2)]);
  });
  await test('API cursor witness is directly accepted by the retention policy across exclusions',async()=>{
    const f=fixture();f.responses.push(f.sessionResponse(),f.page([file(1),file(3,{library_artifact_type:'page'})],'cursor-a'),f.page([file(2)]));const result=await f.client.inventory();const verified=f.policy.validateInventory(result.records,result.witness);assert.equal(verified.fileCount,2);assert.deepEqual(plain(result.witness.pages.map(page=>page.ids)),[[id(1)],[id(2)]]);
  });
  await test('unsupported owned records remain in coverage and cannot be deleted', async () => {
    const f=fixture();f.responses.push(f.sessionResponse(),f.page([file(1,{file_id:null}),file(2,{updated_at:'2026-02-30T10:00:00Z'})]));
    const result=await f.client.inventory();assert.equal(result.records.length,2);assert.equal(result.coverage.unsupportedCount,2);assert.equal(result.coverage.canCleanAll,false);assert.equal(result.coverage.canRankAll,false);
    await assert.rejects(f.client.trashBatch(result.records),error=>error.code==='SPACE_API_TARGET');assert.equal(mutationCalls(f).length,0);
  });
  await test('all live owned categories artifacts and upload states remain eligible',async()=>{
    const f=fixture(),artifacts=['other','report',null,'image','sheet','writing_block','image_gen'];let index=0;
    const items=artifacts.flatMap(artifact=>['created','ready','failed'].map(state=>file(++index,{library_artifact_type:artifact,state,library_file_category:index%2?'image':'text'})));
    f.responses.push(f.sessionResponse(),f.page(items));const result=await f.client.inventory();assert.equal(result.records.length,21);assert.equal(result.coverage.canCleanAll,true);assert.equal(result.coverage.unsupportedCount,0);
  });
  await test('legacy native file IDs and native composites retain exact deletion fields',async()=>{
    const f=fixture();const nativeIds=['file-OldChatGPTFileA12','file_legacy_opaque_123','file_abc#file_def#version'];f.responses.push(f.sessionResponse(),f.page(nativeIds.map((value,index)=>file(index+1,{file_id:value}))));const result=await f.client.inventory();assert.equal(result.coverage.canCleanAll,true);assert.deepEqual(plain(result.records.map(record=>record.nativeDeleteFields.file_id)),nativeIds);
  });
  await test('native legacy folder IDs preserve exact parent fields including case',async()=>{
    const f=fixture(),directories=['00000000000000000000000000000001','ABCDEF0123456789ABCDEF0123456789','libdir_ABCDEF0123456789ABCDEF0123456789'];
    f.responses.push(f.sessionResponse(),f.page(directories.map((directory,index)=>file(index+1,{directory_id:directory}))));const result=await f.client.inventory();assert.equal(result.coverage.canCleanAll,true);
    assert.deepEqual(plain(result.records.map(record=>record.nativeDeleteFields.parent_directory_id)),directories);
    f.responses.push(f.sessionResponse(),{body:{files:result.records.map(record=>({library_file_id:record.id,success:true}))}});const receipt=await f.client.trashBatch(result.records);assert.equal(receipt.succeededIds.length,3);
    assert.deepEqual(JSON.parse(mutationCalls(f)[0].options.body).files.map(record=>record.parent_directory_id),directories);
  });
  await test('foreign and unobserved directory formats cannot become native parent fields',async()=>{
    const directories=['external-gdrive:folder:abc','libdir_fde1_0123456789abcdef','00000000-0000-4000-8000-000000000001','LIBDIR_0123456789abcdef0123456789abcdeg','https://other.example/folder'];
    const f=fixture();f.responses.push(f.sessionResponse(),f.page(directories.map((directory,index)=>file(index+1,{directory_id:directory}))));const result=await f.client.inventory();assert.equal(result.coverage.canCleanAll,false);assert.equal(result.coverage.unsupportedCount,directories.length);assert.equal(result.records.every(record=>record.unsupportedReasons.includes('unsupported-directory-id')),true);
    await assert.rejects(f.client.trashBatch(result.records),error=>error.code==='SPACE_API_TARGET');assert.equal(mutationCalls(f).length,0);
  });
  await test('Pages saved items and external shared records are explicitly excluded', async () => {
    const f=fixture();f.responses.push(f.sessionResponse(),f.page([file(1),file(2,{library_artifact_type:'page'}),file(3,{saved_entity:{}}),file(4,{access_kind:'shared'}),{id:'external-drive:file:1'}]));
    const result=await f.client.inventory();assert.equal(result.records.length,1);assert.equal(result.coverage.excludedCount,4);assert.equal(Object.keys(result.coverage.excludedByReason).length,2);
  });
  await test('every active Trash cursor and allowlist read explicitly excludes hidden files',async()=>{
    const f=fixture();f.responses.push(f.sessionResponse(),f.page([file(1)],'next'),f.page([file(2)]));await f.client.inventory();
    f.responses.push(f.sessionResponse(),f.page([file(3,{trashed_at:stamp})]));await f.client.inventory({trashedOnly:true});
    f.responses.push(f.sessionResponse(),f.page([file(1)]));await f.client.refreshIds([id(1)]);
    for(const call of readCalls(f))assert.equal(JSON.parse(call.options.body).include_hidden_files,false);
    assert.equal(mutationCalls(f).length,0);
  });
  await test('explicit hidden flag and documented dot-prefixed names never enter returned file records',async()=>{
    const f=fixture();f.responses.push(f.sessionResponse(),f.page([file(1),file(2,{hide_from_file_search:true}),file(3,{file_name:'.private.txt'})]));
    const result=await f.client.inventory();assert.deepEqual(plain(result.records.map(record=>record.id)),[id(1)]);
    assert.equal(result.coverage.excludedCount,2);assert.equal(result.coverage.excludedByReason['hidden-file'],2);
    assert.deepEqual(plain(result.witness.pages[0].ids),[id(1)]);assert.equal(result.witness.includeHiddenFiles,false);assert.equal(result.coverage.includeHiddenFiles,false);
    assert(!JSON.stringify(result).includes('.private.txt'));
  });
  for(const flag of [false,null,undefined])await test('known false or absent hidden-search flag preserves visible records: '+String(flag),async()=>{
    const f=fixture();f.responses.push(f.sessionResponse(),f.page([file(1,{hide_from_file_search:flag})]));
    const result=await f.client.inventory();assert.equal(result.records.length,1);assert.equal(result.coverage.canCleanAll,true);
    assert.equal(result.records[0].hiddenFromFileSearch,flag===false?false:null);
  });
  for(const flag of ['false','true',0,1,{},[true],SECRET])await test('unclassified nonboolean visibility flag blocks cleanup: '+typeof flag,async()=>{
    const f=fixture();f.responses.push(f.sessionResponse(),f.page([file(1,{hide_from_file_search:flag})]));const result=await f.client.inventory();
    assert.equal(result.coverage.canCleanAll,false);assert.equal(result.coverage.unsupportedCount,1);
    assert(result.records[0].unsupportedReasons.includes('invalid-hide-from-file-search'));noSecrets(result);
    await assert.rejects(f.client.trashBatch(result.records),error=>error.code==='SPACE_API_TARGET');assert.equal(mutationCalls(f).length,0);
  });
  for(const change of [{hide_from_file_search:true},{file_name:'.private.txt'}])await test('targeted visibility exclusion halts instead of inventing an eligible or missing record',async()=>{
    const f=fixture();f.responses.push(f.sessionResponse(),f.page([file(1,change)]));
    await assert.rejects(f.client.refreshIds([id(1)]),error=>error.code==='SPACE_API_TARGET_CHANGED');assert.equal(mutationCalls(f).length,0);
    assert.equal(JSON.parse(readCalls(f)[0].options.body).include_hidden_files,false);
  });
  await test('server omission in a visible-only targeted read remains exact missing-ID evidence',async()=>{
    const f=fixture();f.responses.push(f.sessionResponse(),f.page([]));const result=await f.client.refreshIds([id(1)]);
    assert.deepEqual(plain(result.witness.requestedIds),[id(1)]);assert.deepEqual(plain(result.witness.missingIds),[id(1)]);
    assert.deepEqual(plain(result.witness.observedIds),[]);assert.equal(result.witness.includeHiddenFiles,false);
  });
  for(const firstHidden of [false,true])await test('visibility classification drift across cursor pages invalidates the census: '+firstHidden,async()=>{
    const f=fixture();f.responses.push(f.sessionResponse(),f.page([file(1,{hide_from_file_search:firstHidden})],'next'),f.page([file(1,{hide_from_file_search:!firstHidden})]));
    await assert.rejects(f.client.inventory(),error=>error.code==='SPACE_API_CONFLICT');
  });
  await test('every cursor page is collected and metadata duplicates are deduplicated explicitly', async () => {
    const f=fixture();f.responses.push(f.sessionResponse(),f.page([file(1)],'cursor-a'),f.page([file(1),file(2)]));let progress=0;
    const result=await f.client.inventory({onProgress:()=>{progress++;}});assert.equal(result.records.length,2);assert.equal(result.witness.pages.length,2);assert.equal(result.witness.duplicateCount,1);assert.equal(progress,2);
    assert.equal(result.witness.terminal,true);assert.equal(result.witness.nextCursor,null);assert.equal(result.witness.pages[0].requestCursor,null);assert.equal(result.witness.pages[0].nextCursor,'cursor-a');assert.equal(result.witness.pages[1].requestCursor,'cursor-a');assert.equal(result.witness.pages[1].terminal,true);
    assert.equal(JSON.parse(readCalls(f)[1].options.body).cursor,'cursor-a');
  });
  await test('conflicting duplicate identities invalidate the census', async () => {
    const f=fixture();f.responses.push(f.sessionResponse(),f.page([file(1)],'cursor-a'),f.page([file(1,{file_name:'renamed.zip'})]));await assert.rejects(f.client.inventory(),error=>error.code==='SPACE_API_CONFLICT');
  });
  await test('cursor cycles cannot masquerade as completion', async () => {
    const f=fixture();f.responses.push(f.sessionResponse(),f.page([file(1)],'cursor-a'),f.page([file(2)],'cursor-a'));await assert.rejects(f.client.inventory(),error=>error.code==='SPACE_API_CURSOR_CYCLE');
  });
  for(const status of [400,409,429,500])await test(`HTTP ${status} page failure is never terminal success`,async()=>{
    const f=fixture();f.responses.push(f.sessionResponse(),f.page([file(1)],'cursor-a'),{status,body:{items:[],cursor:null}});await assert.rejects(f.client.inventory(),error=>error.status===status);
  });
  for(const [header,delay,sourceKind] of [
    ['60',60000,'DELTA_SECONDS'],['0',0,'DELTA_SECONDS'],[' 0005 ',5000,'DELTA_SECONDS'],
    ['Mon, 26 Oct 2026 10:02:00 GMT',120000,'HTTP_DATE'],['Monday, 26-Oct-26 10:02:00 GMT',120000,'HTTP_DATE'],
    ['Mon Oct 26 10:02:00 2026',120000,'HTTP_DATE'],['Sun Nov  1 10:00:00 2026',518400000,'HTTP_DATE'],
    ['Mon, 26 Oct 2026 09:00:00 GMT',0,'HTTP_DATE']
  ])await test('429 read conveys sanitized server cooldown without retry: '+header,async()=>{
    const f=fixture();f.responses.push(f.sessionResponse(),{status:429,headers:{'Retry-After':header,'Set-Cookie':SESSION_SECRET},body:{error:SECRET},jsonError:true});
    await assert.rejects(f.client.inventory(),error=>{
      assert.equal(error.code,'SPACE_API_HTTP');assert.equal(error.status,429);
      assert.deepEqual(plain(error.cooldown),{retryAfterMs:delay,notBeforeMs:nowMs+delay,source:sourceKind});noSecrets(error);
      assert(!error.message.includes(SECRET));return true;
    });
    assert.equal(readCalls(f).length,1);assert.deepEqual(f.headerReads,['Retry-After']);assert.equal(f.jsonReads.length,1);assert.equal(mutationCalls(f).length,0);
  });
  for(const header of [undefined,null,'',' ','-1','1.5','+60','1e3','Infinity','60, 120','9'.repeat(129),SECRET,'60\n','2026-10-26T10:02:00Z','Tue, 26 Oct 2026 10:02:00 GMT','Mon, 31 Feb 2026 10:02:00 GMT','Mon, 26 Oct 2026 25:02:00 GMT','Mon, 26 Oct 2026 10:02:00 UTC','8640000000000'])await test('429 with invalid or unavailable Retry-After still stops without fabricated timing: '+typeof header,async()=>{
    const f=fixture();f.responses.push(f.sessionResponse(),{status:429,headers:{'Retry-After':header},body:{error:SECRET}});
    await assert.rejects(f.client.inventory(),error=>{assert.equal(error.status,429);assert.equal(error.code,'SPACE_API_HTTP');assert.equal(error.cooldown,null);noSecrets(error);return true;});
    assert.equal(readCalls(f).length,1);assert.equal(mutationCalls(f).length,0);
  });
  await test('unreadable Retry-After cannot hide the original 429 or expose raw header errors',async()=>{
    const f=fixture();f.responses.push(f.sessionResponse(),{status:429,headerError:true});
    await assert.rejects(f.client.inventory(),error=>{assert.equal(error.status,429);assert.equal(error.cooldown,null);assert(!error.message.includes(SECRET));return true;});
    assert.equal(readCalls(f).length,1);
  });
  await test('429 during session lookup conveys cooldown before any inventory request',async()=>{
    const f=fixture();f.responses.push({status:429,headers:{'Retry-After':'60'}});
    await assert.rejects(f.client.inventory(),error=>error.status===429 && error.cooldown?.retryAfterMs===60000);
    assert.equal(readCalls(f).length,0);assert.equal(f.calls.length,1);
  });
  await test('429 targeted read never invents a completed missing-ID witness',async()=>{
    const f=fixture();f.responses.push(f.sessionResponse(),{status:429,headers:{'Retry-After':'60'}});
    await assert.rejects(f.client.refreshIds([id(1)]),error=>error.status===429 && error.cooldown?.retryAfterMs===60000);
    assert.equal(readCalls(f).length,1);
  });
  for(const body of [{items:[]},{items:[],cursor:12},{items:{},cursor:null},{items:[{id:'unknown-native'}],cursor:null}])await test('unrecognized inventory schema or identity fails closed '+JSON.stringify(body),async()=>{
    const f=fixture();f.responses.push(f.sessionResponse(),{body});await assert.rejects(f.client.inventory(),error=>['SPACE_API_SCHEMA','SPACE_API_IDENTITY'].includes(error.code));
  });
  await test('401 read refreshes ordinary session once and retries only that read',async()=>{
    const f=fixture();f.responses.push(f.sessionResponse(),{status:401},f.sessionResponse(),f.page([file(1)]));assert.equal((await f.client.inventory()).records.length,1);assert.equal(f.calls.length,4);
  });
  await test('a second401 read stops instead of refreshing indefinitely',async()=>{
    const f=fixture();f.responses.push(f.sessionResponse(),{status:401},f.sessionResponse(),{status:401});await assert.rejects(f.client.inventory(),error=>error.status===401);assert.equal(f.calls.length,4);
  });
  await test('session account changes across read refresh are rejected',async()=>{
    const f=fixture();f.responses.push(f.sessionResponse(),{status:401},{body:{...f.session,account:{id:'different-account'}}});await assert.rejects(f.client.inventory(),error=>error.code==='SPACE_API_ACCOUNT_CHANGED');assert.equal(readCalls(f).length,1);
  });
  await test('account header is attached only after native token claim equivalence',async()=>{
    const f=fixture();const payload=Buffer.from(JSON.stringify({'https://api.openai.com/auth':{chatgpt_account_id:f.session.account.id,user_id:f.session.user.id}})).toString('base64url');
    f.session.accessToken='header.'+payload+'.signature';f.responses.push(f.sessionResponse(),f.page([file(1)]));await f.client.inventory();assert.equal(readCalls(f)[0].options.headers['ChatGPT-Account-Id'],f.session.account.id);
    const g=fixture();g.responses.push(g.sessionResponse(),g.page([]));await g.client.inventory();assert.equal(readCalls(g)[0].options.headers['ChatGPT-Account-Id'],undefined);
  });
  await test('a session account inconsistent with native bearer claims is rejected',async()=>{
    const f=fixture();const payload=Buffer.from(JSON.stringify({'https://api.openai.com/auth':{chatgpt_account_id:'different-account',user_id:f.session.user.id}})).toString('base64url');
    f.session.accessToken='header.'+payload+'.signature';f.responses.push(f.sessionResponse());await assert.rejects(f.client.inventory(),error=>error.code==='SPACE_API_ACCOUNT_CHANGED');assert.equal(readCalls(f).length,0);
  });
  await test('redirected responses and unexpected final URLs are blocked',async()=>{
    for(const response of [{redirected:true},{url:'https://other.example/backend-api/files/library'}]){
      const f=fixture();f.responses.push(f.sessionResponse(),{...f.page([]),...response});await assert.rejects(f.client.inventory(),error=>error.code==='SPACE_API_REDIRECT');
    }
  });
  await test('off-origin execution is blocked before any fetch',async()=>{
    const f=fixture();f.location.href='https://other.example/space';await assert.rejects(f.client.inventory(),error=>error.code==='SPACE_API_ORIGIN');assert.equal(f.calls.length,0);
  });
  await test('only exact All routes allow read operations',async()=>{
    for(const route of ['https://chatgpt.com/space?tab=shared','https://chatgpt.com/space?tab=all&category=documents','https://chatgpt.com/space?tab=all&deleted=true','https://chatgpt.com/space/file/'+id(1)]){
      const f=fixture();f.location.href=route;await assert.rejects(f.client.inventory(),error=>error.code==='SPACE_API_SCOPE');assert.equal(f.calls.length,0);
    }
    const f=fixture();f.location.href='https://chatgpt.com/space?tab=all&entry_point=settings#main';f.responses.push(f.sessionResponse(),f.page([]));assert.equal((await f.client.inventory()).witness.complete,true);
  });
  await test('route change during session lookup blocks before the first deletion request',async()=>{
    const f=fixture();f.responses.push(f.sessionResponse(),f.page([file(1)]));const records=(await f.client.inventory()).records;
    f.responses.push(async(url)=>({status:200,url,redirected:false,json:async()=>{f.location.href='https://chatgpt.com/space?tab=shared';return f.session;}}));
    const result=await f.client.trashBatch(records);assert.equal(mutationCalls(f).length,0);assert.equal(result.errorCode,'SPACE_API_SCOPE');assert.equal(result.unknownIds.length,0);assert.deepEqual(plain(result.notAttemptedIds),[id(1)]);exactReceiptPartition(result,records);
  });
  await test('scope drift after a mutation is sent leaves its outcome unknown and stops later chunks',async()=>{
    const f=fixture();f.responses.push(f.sessionResponse(),f.page(Array.from({length:26},(_,index)=>file(index+1))));const records=(await f.client.inventory()).records;
    f.responses.push(f.sessionResponse(),async(url)=>{f.location.href='https://chatgpt.com/space?tab=all&deleted=true';return {status:200,url,redirected:false,json:async()=>({files:[]})};});
    const result=await f.client.trashBatch(records);assert.equal(mutationCalls(f).length,1);assert.equal(result.errorCode,'SPACE_API_SCOPE');assert.equal(result.unknownIds.length,25);assert.deepEqual(plain(result.notAttemptedIds),[id(26)]);exactReceiptPartition(result,records);
  });
  await test('active and Trash scopes cannot silently mix',async()=>{
    const f=fixture();f.responses.push(f.sessionResponse(),f.page([file(1,{trashed_at:stamp})]));await assert.rejects(f.client.inventory(),error=>error.code==='SPACE_API_SCOPE');
    const g=fixture();g.responses.push(g.sessionResponse(),g.page([file(2,{trashed_at:stamp})]));const result=await g.client.inventory({trashedOnly:true});assert.equal(result.records.length,1);assert.equal(result.witness.trashedOnly,true);
    await assert.rejects(g.client.trashBatch(result.records),error=>error.code==='SPACE_API_TARGET');
  });
  await test('allowlist freshness follows cursors and records missing IDs without global authority',async()=>{
    const f=fixture();f.responses.push(f.sessionResponse(),f.page([file(1)],'allow-cursor'),f.page([file(2)]));const result=await f.client.refreshIds([id(1),id(2),id(3)]);
    assert.equal(result.witness.kind,'TARGETED_ID_REFRESH');assert.equal(result.witness.complete,true);assert.deepEqual(plain(result.witness.requestedIds),[id(1),id(2),id(3)]);assert.deepEqual(plain(result.witness.observedIds),[id(1),id(2)]);assert.deepEqual(plain(result.witness.missingIds),[id(3)]);assert.equal(result.witness.terminal,undefined);assert.equal(result.witness.pages,undefined);
    for(const call of readCalls(f))assert.deepEqual(JSON.parse(call.options.body).allowlist_ids,[id(1),id(2),id(3)]);noSecrets(result);
  });
  await test('allowlist chunks at500 preserve the exact requested identity universe',async()=>{
    const f=fixture(),ids=Array.from({length:501},(_,index)=>id(index+1));f.responses.push(f.sessionResponse(),f.page([file(1)]),f.page([file(501)]));
    const result=await f.client.refreshIds(ids);assert.equal(readCalls(f).length,2);assert.equal(JSON.parse(readCalls(f)[0].options.body).allowlist_ids.length,500);assert.deepEqual(JSON.parse(readCalls(f)[1].options.body).allowlist_ids,[id(501)]);assert.equal(result.witness.missingIds.length,499);
  });
  await test('allowlist never accepts a returned ID outside the exact current chunk',async()=>{
    const f=fixture();f.responses.push(f.sessionResponse(),f.page([file(2)]));await assert.rejects(f.client.refreshIds([id(1)]),error=>error.code==='SPACE_API_ALLOWLIST');
    const g=fixture();await assert.rejects(g.client.refreshIds([id(1),id(1)]),error=>error.code==='SPACE_API_ALLOWLIST');assert.equal(g.calls.length,0);
  });
  await test('allowlist refresh stops on changed ownership instead of relabeling it missing',async()=>{
    const f=fixture();f.responses.push(f.sessionResponse(),f.page([file(1,{access_kind:'shared'})]));await assert.rejects(f.client.refreshIds([id(1)]),error=>error.code==='SPACE_API_TARGET_CHANGED');
  });
  await test('targeted witness is directly accepted by the current retention policy',async()=>{
    const f=fixture();f.responses.push(f.sessionResponse(),f.page([file(1),file(2)]));const initial=await f.client.inventory();const plan=f.policy.planRetention({records:initial.records,witness:initial.witness,settings:{keepCount:1},nowMs:Date.parse('2026-10-26T10:00:00Z')});
    const requested=f.policy.targetRefreshIds({plan,batchIds:[id(2)]});f.responses.push(f.sessionResponse(),f.page([file(1),file(2)]));const current=await f.client.refreshIds(plain(requested));const assessment=f.policy.validateTargetRefresh({plan,batchIds:[id(2)],records:current.records,witness:current.witness});assert.equal(assessment.canSubmit,true);assert.deepEqual(plain(assessment.safeBatchIds),[id(2)]);
  });
  await test('duplicate identities inside one page cannot produce a policy-incompatible witness',async()=>{
    const f=fixture();f.responses.push(f.sessionResponse(),f.page([file(1),file(1)]));await assert.rejects(f.client.inventory(),error=>error.code==='SPACE_API_CONFLICT');
  });
  await test('per-ID success failure and missing receipts remain distinct',async()=>{
    const f=fixture();f.responses.push(f.sessionResponse(),f.page([file(1),file(2),file(3)]));const records=(await f.client.inventory()).records;
    f.responses.push(f.sessionResponse(),{body:{files:[{library_file_id:id(1),success:true},{library_file_id:id(2),success:false}]}});
    const result=await f.client.trashBatch(records);assert.deepEqual(plain(result.succeededIds),[id(1)]);assert.deepEqual(plain(result.failedIds),[id(2)]);assert.deepEqual(plain(result.unknownIds),[id(3)]);assert.equal(result.halted,true);noSecrets(result);
    const call=mutationCalls(f)[0];assert.equal(call.options.method,'POST');const body=JSON.parse(call.options.body);assert.deepEqual(body,plain({files:records.map(record=>record.nativeDeleteFields)}));assert.equal(JSON.stringify(body).includes('soft_delete'),false);assert.equal(result.permanentDeletion,false);
  });
  await test('up to100 targets are chunked into native requests of25',async()=>{
    const f=fixture();f.responses.push(f.sessionResponse(),f.page(Array.from({length:100},(_,index)=>file(index+1))));const records=(await f.client.inventory()).records;
    for(let offset=0;offset<100;offset+=25)f.responses.push(f.sessionResponse(),{body:{files:records.slice(offset,offset+25).map(record=>({library_file_id:record.id,success:true}))}});
    const result=await f.client.trashBatch(records);assert.equal(result.succeededIds.length,100);assert.equal(result.halted,false);assert.equal(mutationCalls(f).length,4);for(const call of mutationCalls(f))assert.equal(JSON.parse(call.options.body).files.length,25);
  });
  for(const receipt of [{files:[{library_file_id:id(99),success:true}]},{files:[{library_file_id:id(1),success:true},{library_file_id:id(1),success:true}]},{files:[{library_file_id:id(1),success:'true'}]},{}])await test('unbound or malformed mutation receipts leave request unknown '+JSON.stringify(receipt),async()=>{
    const f=fixture();f.responses.push(f.sessionResponse(),f.page([file(1)]));const records=(await f.client.inventory()).records;f.responses.push(f.sessionResponse(),{body:receipt});const result=await f.client.trashBatch(records);
    assert.deepEqual(plain(result.unknownIds),[id(1)]);assert.equal(result.succeededIds.length,0);assert.equal(result.halted,true);
  });
  for(const status of [401,409,429,500])await test(`uncertain mutation HTTP ${status} is never automatically retried`,async()=>{
    const f=fixture();f.responses.push(f.sessionResponse(),f.page([file(1)]));const records=(await f.client.inventory()).records;f.responses.push(f.sessionResponse(),{status});const result=await f.client.trashBatch(records);
    assert.equal(mutationCalls(f).length,1);assert.deepEqual(plain(result.unknownIds),[id(1)]);assert.equal(result.halted,true);
  });
  await test('429 mutation keeps exact IDs unknown and returns cooldown without resubmission',async()=>{
    const f=fixture();f.responses.push(f.sessionResponse(),f.page([file(1)]));const records=(await f.client.inventory()).records;
    f.responses.push(f.sessionResponse(),{status:429,headers:{'Retry-After':'60'},body:{error:SECRET},jsonError:true});const result=await f.client.trashBatch(records);
    assert.equal(result.halted,true);assert.equal(result.errorCode,'SPACE_API_HTTP');assert.equal(result.httpStatus,429);
    assert.deepEqual(plain(result.cooldown),{retryAfterMs:60000,notBeforeMs:nowMs+60000,source:'DELTA_SECONDS'});
    assert.deepEqual(plain(result.unknownIds),[id(1)]);assert.equal(result.succeededIds.length,0);assert.equal(mutationCalls(f).length,1);noSecrets(result);
  });
  await test('429 after an earlier successful chunk preserves success and leaves later chunks unattempted',async()=>{
    const f=fixture();f.responses.push(f.sessionResponse(),f.page(Array.from({length:100},(_,n)=>file(n+1))));const records=(await f.client.inventory()).records;
    f.responses.push(f.sessionResponse(),{body:{files:records.slice(0,25).map(record=>({library_file_id:record.id,success:true}))}},f.sessionResponse(),{status:429,headers:{'Retry-After':'120'}});
    const result=await f.client.trashBatch(records);assert.equal(result.httpStatus,429);assert.equal(result.cooldown.retryAfterMs,120000);
    assert.deepEqual(plain(result.succeededIds),plain(records.slice(0,25).map(record=>record.id)));assert.deepEqual(plain(result.unknownIds),plain(records.slice(25,50).map(record=>record.id)));
    assert.deepEqual(plain(result.notAttemptedIds),plain(records.slice(50).map(record=>record.id)));assert.equal(result.failedIds.length,0);assert.equal(mutationCalls(f).length,2);exactReceiptPartition(result,records);
  });
  await test('429 mutation authorization failure reports zero submissions with server cooldown',async()=>{
    const f=fixture();f.responses.push(f.sessionResponse(),f.page([file(1)]));const records=(await f.client.inventory()).records;
    f.responses.push({status:429,headers:{'Retry-After':'60'}});const result=await f.client.trashBatch(records);
    assert.equal(result.httpStatus,429);assert.equal(result.cooldown.retryAfterMs,60000);assert.deepEqual(plain(result.notAttemptedIds),[id(1)]);
    assert.equal(result.unknownIds.length,0);assert.equal(mutationCalls(f).length,0);
    exactReceiptPartition(result,records);
  });
  await test('network failure cannot leak headers and prevents later chunks',async()=>{
    const f=fixture();f.responses.push(f.sessionResponse(),f.page(Array.from({length:26},(_,index)=>file(index+1))));const records=(await f.client.inventory()).records;
    f.responses.push(f.sessionResponse(),new Error('Authorization: Bearer '+SECRET));const result=await f.client.trashBatch(records);assert.equal(result.unknownIds.length,25);assert.deepEqual(plain(result.notAttemptedIds),[id(26)]);assert.equal(mutationCalls(f).length,1);noSecrets(result);exactReceiptPartition(result,records);
  });
  await test('later authentication failure preserves receipts and classifies remaining chunks only as unattempted',async()=>{
    const f=fixture();f.responses.push(f.sessionResponse(),f.page(Array.from({length:51},(_,n)=>file(n+1))));const records=(await f.client.inventory()).records;
    f.responses.push(f.sessionResponse(),{body:{files:records.slice(0,25).map((record,n)=>({library_file_id:record.id,success:n!==3}))}},{body:{...f.session,user:{id:'different-user'}}});
    const result=await f.client.trashBatch(records);assert.equal(mutationCalls(f).length,1);assert.equal(result.errorCode,'SPACE_API_ACCOUNT_CHANGED');
    assert.equal(result.succeededIds.length,24);assert.deepEqual(plain(result.failedIds),[id(4)]);assert.equal(result.notAttemptedIds.length,26);exactReceiptPartition(result,records);
  });
  await test('session switch before mutation prevents sending any deletion',async()=>{
    const f=fixture();f.responses.push(f.sessionResponse(),f.page([file(1)]));const records=(await f.client.inventory()).records;f.responses.push({body:{...f.session,user:{id:'different-user'}}});const result=await f.client.trashBatch(records);
    assert.equal(result.errorCode,'SPACE_API_ACCOUNT_CHANGED');assert.equal(result.unknownIds.length,0);assert.equal(mutationCalls(f).length,0);
  });
  await test('already aborted operation sends no mutation',async()=>{
    const f=fixture();f.responses.push(f.sessionResponse(),f.page([file(1)]));const records=(await f.client.inventory()).records;const controller=new AbortController();controller.abort();const result=await f.client.trashBatch(records,{signal:controller.signal});assert.equal(mutationCalls(f).length,0);assert.equal(result.unknownIds.length,0);assert.deepEqual(plain(result.notAttemptedIds),[id(1)]);
    exactReceiptPartition(result,records);
  });
  await test('Stop before authentication sends no session or Trash request and does not count failures',async()=>{
    const f=fixture();f.responses.push(f.sessionResponse(),f.page([file(1),file(2)]));const records=(await f.client.inventory()).records;
    const priorCalls=f.calls.length;const result=await f.client.trashBatch(records,{shouldStop:()=>true});
    assert.equal(f.calls.length,priorCalls);assert.equal(mutationCalls(f).length,0);assert.equal(result.stopped,true);assert.equal(result.halted,true);
    assert.equal(result.errorCode,'SPACE_API_STOPPED');assert.deepEqual(plain(result.notAttemptedIds),[id(1),id(2)]);assert.equal(result.failedIds.length,0);exactReceiptPartition(result,records);
  });
  await test('Stop while final authentication is awaited blocks the first Trash request',async()=>{
    const f=fixture();f.responses.push(f.sessionResponse(),f.page(Array.from({length:5},(_,n)=>file(n+1))));const records=(await f.client.inventory()).records;
    let stop=false;f.responses.push(async url=>({status:200,url,json:async()=>{stop=true;return f.session;}}));
    const result=await f.client.trashBatch(records,{shouldStop:()=>stop});
    assert.equal(mutationCalls(f).length,0);assert.equal(result.stopped,true);assert.equal(result.notAttemptedIds.length,5);assert.equal(result.failedIds.length,0);exactReceiptPartition(result,records);
  });
  await test('Stop during an issued request lets its mixed receipts settle and blocks all later native chunks',async()=>{
    const f=fixture();f.responses.push(f.sessionResponse(),f.page(Array.from({length:100},(_,n)=>file(n+1))));const records=(await f.client.inventory()).records;
    let stop=false,release,markStarted;const started=new Promise(resolve=>{markStarted=resolve;});
    f.responses.push(f.sessionResponse(),(url,options)=>new Promise(resolve=>{release=()=>resolve({status:200,url,json:async()=>({files:records.slice(0,25).map((record,n)=>({library_file_id:record.id,success:n!==3}))})});markStarted(options.signal);}));
    const pending=f.client.trashBatch(records,{shouldStop:()=>stop});const sentSignal=await started;
    stop=true;assert.equal(sentSignal.aborted,false);release();const result=await pending;
    assert.equal(sentSignal.aborted,false);assert.equal(mutationCalls(f).length,1);assert.equal(result.stopped,true);assert.equal(result.succeededIds.length,24);
    assert.deepEqual(plain(result.failedIds),[id(4)]);assert.deepEqual(plain(result.notAttemptedIds),plain(records.slice(25).map(record=>record.id)));assert.equal(result.unknownIds.length,0);exactReceiptPartition(result,records);
  });
  await test('Stop during authentication for a later chunk preserves prior successes and sends no later Trash request',async()=>{
    const f=fixture();f.responses.push(f.sessionResponse(),f.page(Array.from({length:26},(_,n)=>file(n+1))));const records=(await f.client.inventory()).records;
    let stop=false;f.responses.push(f.sessionResponse(),{body:{files:records.slice(0,25).map(record=>({library_file_id:record.id,success:true}))}},async url=>({status:200,url,json:async()=>{stop=true;return f.session;}}));
    const result=await f.client.trashBatch(records,{shouldStop:()=>stop});
    assert.equal(mutationCalls(f).length,1);assert.equal(result.stopped,true);assert.equal(result.succeededIds.length,25);assert.deepEqual(plain(result.notAttemptedIds),[id(26)]);assert.equal(result.failedIds.length,0);exactReceiptPartition(result,records);
  });
  await test('Stop during the final request keeps its success without aborting or changing it to unknown',async()=>{
    const f=fixture();f.responses.push(f.sessionResponse(),f.page([file(1)]));const records=(await f.client.inventory()).records;
    let stop=false;f.responses.push(f.sessionResponse(),async(url,options)=>{stop=true;assert.equal(options.signal.aborted,false);return{status:200,url,json:async()=>({files:[{library_file_id:id(1),success:true}]})};});
    const result=await f.client.trashBatch(records,{shouldStop:()=>stop});
    assert.equal(mutationCalls(f).length,1);assert.equal(result.stopped,true);assert.deepEqual(plain(result.succeededIds),[id(1)]);assert.deepEqual(plain(result.notAttemptedIds),[]);exactReceiptPartition(result,records);
  });
  await test('Stop during a sent request cannot erase an incomplete receipt or authorize another chunk',async()=>{
    const f=fixture();f.responses.push(f.sessionResponse(),f.page(Array.from({length:26},(_,n)=>file(n+1))));const records=(await f.client.inventory()).records;
    let stop=false;f.responses.push(f.sessionResponse(),async url=>{stop=true;return{status:200,url,json:async()=>({files:records.slice(0,24).map(record=>({library_file_id:record.id,success:true}))})};});
    const result=await f.client.trashBatch(records,{shouldStop:()=>stop});
    assert.equal(mutationCalls(f).length,1);assert.equal(result.errorCode,'SPACE_API_INCOMPLETE_RECEIPT');assert.equal(result.succeededIds.length,24);assert.deepEqual(plain(result.unknownIds),[id(25)]);assert.deepEqual(plain(result.notAttemptedIds),[id(26)]);assert.equal(result.failedIds.length,0);exactReceiptPartition(result,records);
  });
  await test('invalid Stop checks cannot authorize a request or expose their thrown details',async()=>{
    const f=fixture();f.responses.push(f.sessionResponse(),f.page([file(1)]));const records=(await f.client.inventory()).records;
    await assert.rejects(f.client.trashBatch(records,{shouldStop:true}),error=>error.code==='SPACE_API_CONFIG');
    for(const shouldStop of [()=>{throw Error(SECRET);},()=>Promise.resolve(false),()=>undefined]){
      const result=await f.client.trashBatch(records,{shouldStop});assert.equal(result.errorCode,'SPACE_API_STOP_CHECK');assert.equal(result.halted,true);assert.equal(result.failedIds.length,0);exactReceiptPartition(result,records);noSecrets(result);
    }
    assert.equal(mutationCalls(f).length,0);
  });
  await test('abort after mutation begins leaves only unknown receipt and never retries',async()=>{
    const f=fixture();f.responses.push(f.sessionResponse(),f.page([file(1)]));const records=(await f.client.inventory()).records;const controller=new AbortController();f.responses.push(f.sessionResponse(),async()=>{controller.abort();throw new Error(SECRET);});
    const result=await f.client.trashBatch(records,{signal:controller.signal});assert.equal(mutationCalls(f).length,1);assert.deepEqual(plain(result.unknownIds),[id(1)]);noSecrets(result);
  });
  await test('tampered native fields and duplicate targets are blocked before mutation',async()=>{
    const f=fixture();f.responses.push(f.sessionResponse(),f.page([file(1)]));const record=(await f.client.inventory()).records[0];
    await assert.rejects(f.client.trashBatch([{...record,nativeDeleteFields:{...record.nativeDeleteFields,library_file_id:id(2)}}]),error=>error.code==='SPACE_API_TARGET');
    await assert.rejects(f.client.trashBatch([record,record]),error=>error.code==='SPACE_API_TARGET');assert.equal(mutationCalls(f).length,0);
  });
  await test('hidden or dot-prefixed normalized target tampering is blocked before mutation',async()=>{
    const f=fixture();f.responses.push(f.sessionResponse(),f.page([file(1)]));const record=(await f.client.inventory()).records[0];
    for(const hiddenFromFileSearch of [true,'false',1])await assert.rejects(f.client.trashBatch([{...record,hiddenFromFileSearch}]),error=>error.code==='SPACE_API_TARGET');
    await assert.rejects(f.client.trashBatch([{...record,fileName:'.private',nativeDeleteFields:{...record.nativeDeleteFields,file_name:'.private'}}]),error=>error.code==='SPACE_API_TARGET');
    assert.equal(mutationCalls(f).length,0);
  });
  await test('raw thumbnail attribution and session fields never enter reports',async()=>{
    const f=fixture();f.responses.push(f.sessionResponse(),f.page([file(1,{thumbnail_url:'https://other.example/'+SECRET,image_gen_attribution:{value:SESSION_SECRET},sessionToken:SESSION_SECRET})]));const result=await f.client.inventory();noSecrets(result);assert.equal(result.records[0].thumbnail_url,undefined);
  });
  await test('disposed client cannot retain usable auth or perform requests',async()=>{
    const f=fixture();f.client.dispose();await assert.rejects(f.client.inventory(),error=>error.code==='SPACE_API_DISPOSED');assert.equal(f.calls.length,0);
  });
  console.log(`PASS: ${cases} Space API contract, inventory and per-ID soft-delete receipt cases; no live service accessed`);
})().catch(error=>{console.error(error);process.exitCode=1;});
