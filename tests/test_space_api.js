'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const {webcrypto} = require('node:crypto');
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

function fixture(responses = [], route = null, timer = setTimeout) {
  const calls = [], headerReads=[],jsonReads=[],location = {href:'https://chatgpt.com/space?tab=all'};
  const context = vm.createContext({URL, URLSearchParams, Date, AbortController, setTimeout:timer, clearTimeout, location, TextEncoder, crypto:webcrypto,
    atob:value=>Buffer.from(value,'base64').toString('binary')});
  vm.runInContext(source, context);
  vm.runInContext(fs.readFileSync(path.join(__dirname,'../extension/space_policy.js'),'utf8'),context);
  const session = {accessToken:SECRET, sessionToken:SESSION_SECRET, account:{id:'account-fixture'}, user:{id:'user-fixture'}, expires:'2026-10-27T10:00:00Z'};
  const fetchImpl = async (url, options) => {
    calls.push({url, options});
    const next = responses.shift();
    if (typeof next === 'function') return next(url, options);
    if (next instanceof Error) throw next;
    const routed = !next && route ? await route(url, options, session) : null;
    const entry = next || routed || (url.endsWith('/api/auth/session') ? {body:session} : null);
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
const failureFolderName='Space Trimmer — Failed Trash Moves';
const rootDirectoryId='c'.repeat(32),failureDirectoryId='libdir_'+ 'd'.repeat(32);
function folder(changes={}) {
  return {id:failureDirectoryId,kind:'directory',name:failureFolderName,access_kind:'owned',
    is_shared:false,parent_directory_id:null,...changes};
}
function privateAccess(userId='user-fixture') {
  const principal={principal_type:'user',principal_id:userId};
  const resource={resource_type:'library_folder',resource_id:failureDirectoryId};
  return {state:{resource,owner:{principal},viewer:{principal},link_access:'collaborators_only'},
    shares:{resource,owner:principal,shares:[],next_cursor:null},
    effective:{resource,owner:principal,complete:true,collaborators:[{principal}]}};
}
function folderFixture({pages,files,fastPauses=false,rootItems,lineageItems,nodeBody,destinationPages,destinationResponse,createBody,moveBody,moveResponse,detailBody,detailResponse,nodeDetailBody,nodeDetailResponse,postMoveInventoryResponse,badgeBody,sharingStateBody,sharesPages,effectiveAccessBody,onRequest}={}) {
  const verificationDelays=[];
  const state={pages:pages || [[folder()]],rootItems:rootItems || [{id:rootDirectoryId,is_root:true}],
    active:file(1),files:files ? new Map(files.map(record=>[record.id,record])) : null,fastPauses,lineageItems,nodeBody,destinationPages,destinationResponse,destinationReads:0,destinationPage:0,createBody,moveBody,moveResponse,detailBody,detailResponse,nodeDetailBody,nodeDetailResponse,postMoveInventoryResponse,badgeBody,sharingStateBody,sharesPages,effectiveAccessBody,onRequest,creates:0,moves:0};
  const f=fixture([],async(url,options,session)=>{
    await state.onRequest?.(url,options,session,state);
    const parsed=new URL(url),pathname=parsed.pathname;
    if(pathname==='/api/auth/session')return {body:session};
    if(pathname==='/backend-api/files/library/directories/path')return {body:{items:parsed.searchParams.has('directory_id')
      ? state.lineageItems ?? [state.rootItems[0],folder()] : state.rootItems}};
    if(pathname==='/backend-api/files/library/nodes'){
      if(parsed.searchParams.get('parent_directory_id')===failureDirectoryId && parsed.searchParams.get('include_files')==='true'){
        state.destinationPage=parsed.searchParams.has('cursor') ? state.destinationPage+1 : 0;state.destinationReads++;
        return state.destinationResponse===undefined ? {body:state.destinationPages?.[state.destinationPage] ?? {items:[],cursor:null}} : state.destinationResponse;
      }
      if(state.creates && state.postCreateMissingReads>0){state.postCreateMissingReads--;return {body:{items:[],cursor:null}};}
      if(state.nodeBody!==undefined)return {body:state.nodeBody};
      const cursor=parsed.searchParams.get('cursor'),index=cursor ? Number(cursor.replace('folder-cursor-','')) : 0;
      return {body:{items:state.pages[index] || [],cursor:index+1<state.pages.length?'folder-cursor-'+(index+1):null}};
    }
    if(pathname==='/backend-api/files/library/sharing-badges' && options.method==='POST'){
      return {body:state.badgeBody===undefined ? {items:[{kind:'directory',id:failureDirectoryId,is_shared:false}]} : state.badgeBody};
    }
    const privatePrefix=`/backend-api/files/library/directories/${failureDirectoryId}`;
    if(pathname===`${privatePrefix}/sharing-state` && options.method==='GET')return {body:state.sharingStateBody===undefined ? privateAccess(session.user.id).state : state.sharingStateBody};
    if(pathname===`${privatePrefix}/shares` && options.method==='GET'){
      const cursor=parsed.searchParams.get('cursor'),index=cursor ? Number(cursor.replace('privacy-cursor-','')) : 0;
      return {body:state.sharesPages===undefined ? privateAccess(session.user.id).shares : state.sharesPages[index]};
    }
    if(pathname===`${privatePrefix}/effective-access` && options.method==='GET')return {body:state.effectiveAccessBody===undefined ? privateAccess(session.user.id).effective : state.effectiveAccessBody};
    if(pathname==='/backend-api/files/library/directories' && options.method==='POST'){
      state.creates++;
      const body=state.createBody===undefined ? folder() : state.createBody;
      if(body?.id)state.pages=state.afterCreatePages || [[body]];
      return {body};
    }
    if(pathname==='/backend-api/files/library'){
      const requested=JSON.parse(options.body).allowlist_ids;
      return state.moves && state.postMoveInventoryResponse!==undefined ? state.postMoveInventoryResponse
        : {body:{items:state.files ? [...state.files.values()].filter(record=>!requested || requested.includes(record.id)) : [state.active],cursor:null}};
    }
    const fileRoute=/^\/backend-api\/files\/library\/files\/(libfile_[0-9a-f]{32})(\/node|\/move)?$/.exec(pathname);
    if(fileRoute && !fileRoute[2] && options.method==='GET'){
      return state.detailResponse===undefined ? {body:state.detailBody===undefined ? state.files?.get(fileRoute[1]) ?? state.active : state.detailBody} : state.detailResponse;
    }
    if(fileRoute?.[2]==='/node' && options.method==='GET'){
      return state.nodeDetailResponse===undefined ? state.nodeDetailBody===undefined ? {status:404,body:{}} : {body:state.nodeDetailBody} : state.nodeDetailResponse;
    }
    if(fileRoute?.[2]==='/move' && options.method==='PATCH'){
      state.moves++;
      if(state.moveResponse!==undefined)return state.moveResponse;
      const body=state.moveBody===undefined ? {success:true} : state.moveBody;
      if(body?.success===true){
        if(state.files)state.files.set(fileRoute[1],{...state.files.get(fileRoute[1]),directory_id:failureDirectoryId});
        else state.active={...state.active,directory_id:failureDirectoryId};
      }
      return {body};
    }
    throw new Error('Unexpected folder fixture request');
  },(callback,delay)=>{
    if((state.fastPauses && delay===100) || (state.fireBatchDeadline && delay===120000))return setTimeout(callback,0);
    if(delay<=100 || delay===45000 || delay===120000)return setTimeout(callback,delay);
    verificationDelays.push(delay);
    return setTimeout(callback,0);
  });
  return {...f,state,verificationDelays};
}
function folderMutations(f) { return f.calls.filter(call=>['POST','PATCH'].includes(call.options.method) &&
  (new URL(call.url).pathname==='/backend-api/files/library/directories' || new URL(call.url).pathname.endsWith('/move'))); }
function badgeCalls(f) { return f.calls.filter(call=>new URL(call.url).pathname==='/backend-api/files/library/sharing-badges'); }
function lineageCalls(f) { return f.calls.filter(call=>new URL(call.url).pathname==='/backend-api/files/library/directories/path' && new URL(call.url).searchParams.has('directory_id')); }
function privateAccessCalls(f) { return f.calls.filter(call=>/\/(sharing-state|shares|effective-access)$/.test(new URL(call.url).pathname)); }
function exactFileCalls(f) { return f.calls.filter(call=>new URL(call.url).pathname===`/backend-api/files/library/files/${id(1)}` && call.options.method==='GET'); }
function exactNodeCalls(f) { return f.calls.filter(call=>new URL(call.url).pathname===`/backend-api/files/library/files/${id(1)}/node` && call.options.method==='GET'); }
function destinationCalls(f) { return f.calls.filter(call=>new URL(call.url).pathname==='/backend-api/files/library/nodes' && new URL(call.url).searchParams.get('include_files')==='true'); }
function destinationFile(index,changes={}) {
  return {id:id(index),kind:'file',file_id:fileId(index),name:file(index).file_name,file_size_bytes:1234,
    parent_directory_id:failureDirectoryId,access_kind:'owned',trashed_at:null,state:'ready',provider:'native',...changes};
}
async function acceptedFolderFixture({count=2,...options}={}) {
  const files=Array.from({length:count},(_,index)=>file(index+1));
  const f=folderFixture({files,fastPauses:true,detailResponse:{status:404,body:{}},nodeDetailResponse:{status:404,body:{}},...options});
  const records=(await f.client.refreshIds(files.map(record=>record.id))).records;
  await f.client.findFailureFolder();
  for(const record of records)assert.equal(await f.client.moveFailedFile(record,{deferVerification:true}),'accepted');
  return {...f,records};
}
function showAccepted(f,records=f.records) {
  f.state.destinationResponse=undefined;
  f.state.destinationPages=[{items:records.map(record=>({id:record.id,kind:'file',file_id:record.fileId,
    name:record.fileName,file_size_bytes:record.sizeBytes,parent_directory_id:failureDirectoryId,
    access_kind:'owned',trashed_at:null,state:'ready',provider:'native'})),cursor:null}];
}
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
  await test('deferred list binding is local to both account and user', async () => {
    async function binding({account,user}={}) {
      const f=fixture();
      if (account) f.session.account.id=account;
      if (user) f.session.user.id=user;
      f.responses.push(f.sessionResponse(),f.page([]));
      const result=await f.client.inventory({bindDeferredAccount:true});
      assert.match(result.deferredAccountKey,/^[0-9a-f]{64}$/);
      assert.ok(!JSON.stringify(result).includes(f.session.account.id));
      assert.ok(!JSON.stringify(result).includes(f.session.user.id));
      noSecrets(result);
      assert.equal(f.calls.length,2,'binding must not add network requests');
      return result.deferredAccountKey;
    }
    const original=await binding();
    assert.equal(await binding(),original);
    assert.notEqual(await binding({account:'different-account'}),original);
    assert.notEqual(await binding({user:'different-user'}),original);
    const f=fixture();f.responses.push(f.sessionResponse(),f.page([]));
    assert.equal((await f.client.inventory()).deferredAccountKey,undefined);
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
  await test('failure-folder discovery follows every native node cursor and accepts one exact private owned root child',async()=>{
    const f=folderFixture({pages:[[folder({id:'libdir_'+ 'e'.repeat(32),name:'Other fixture folder'})],[folder({parent_directory_id:rootDirectoryId})]]});
    assert.equal(await f.client.findFailureFolder(),failureDirectoryId);
    const calls=f.calls.filter(call=>new URL(call.url).pathname==='/backend-api/files/library/nodes');
    assert.equal(calls.length,2);
    assert.equal(new URL(calls[1].url).searchParams.get('cursor'),'folder-cursor-1');
    for(const call of calls){
      assert.equal(call.options.method,'GET');
      const query=new URL(call.url).searchParams;
      assert.equal(query.get('entry_surface'),'spaces');assert.equal(query.get('include_hidden_files'),'false');assert.equal(query.get('include_files'),'false');
    }
    assert.equal(folderMutations(f).length,0);
    assert(f.calls.some(call=>new URL(call.url).pathname==='/backend-api/files/library/directories/path'));
  });
  await test('a complete empty folder discovery returns null without creating anything',async()=>{
    const f=folderFixture({pages:[[],[]]});
    assert.equal(await f.client.findFailureFolder(),null);assert.equal(folderMutations(f).length,0);
    assert.equal(f.calls.filter(call=>new URL(call.url).pathname.endsWith('/nodes')).length,2);
  });
  await test('same-name directory ambiguity across pages cannot choose a destination',async()=>{
    const f=folderFixture({pages:[[folder()],[folder({id:'libdir_'+ 'e'.repeat(32)})]]});
    await assert.rejects(f.client.findFailureFolder());assert.equal(folderMutations(f).length,0);
  });
  for(const [label,changes] of [
    ['missing ownership',{access_kind:undefined}],['null ownership',{access_kind:null}],
    ['missing parent',{parent_directory_id:undefined}],['missing ownership and parent',{access_kind:undefined,parent_directory_id:undefined}]
  ])await test('an exact root-to-folder path can supply '+label,async()=>{
    const f=folderFixture({pages:[[folder(changes)]]});
    assert.equal(await f.client.findFailureFolder(),failureDirectoryId);
    const calls=lineageCalls(f);assert.equal(calls.length,1);assert.equal(calls[0].options.method,'GET');
    assert.deepEqual([...new URL(calls[0].url).searchParams.entries()],[['directory_id',failureDirectoryId]]);
    assert.equal(calls[0].options.body,undefined);assert.equal(folderMutations(f).length,0);
  });
  await test('complete list metadata does not require a separate directory lineage read',async()=>{
    const f=folderFixture();assert.equal(await f.client.findFailureFolder(),failureDirectoryId);assert.equal(lineageCalls(f).length,0);
  });
  await test('ownership lineage does not replace missing exact privacy evidence',async()=>{
    const f=folderFixture({pages:[[folder({access_kind:null,parent_directory_id:undefined,is_shared:null})]]});
    assert.equal(await f.client.findFailureFolder(),failureDirectoryId);
    assert.equal(lineageCalls(f).length,1);assert.equal(badgeCalls(f).length,1);assert.equal(folderMutations(f).length,0);
  });
  const nativeRoot={id:rootDirectoryId,is_root:true};
  for(const [label,items] of [
    ['empty',[]],['one item',[folder()]],['nested',[nativeRoot,{id:'e'.repeat(32),is_root:false},folder()]],
    ['different root',[{id:'e'.repeat(32),is_root:true},folder()]],['unverified root flag',[{id:rootDirectoryId,is_root:false},folder()]],
    ['different leaf',[nativeRoot,folder({id:'libdir_'+ 'e'.repeat(32)})]],['leaf is root',[nativeRoot,folder({is_root:true})]],
    ['root as leaf',[nativeRoot,{...nativeRoot,access_kind:'owned'}]],['malformed leaf',[nativeRoot,null]],
    ['missing leaf ownership',[nativeRoot,folder({access_kind:undefined})]],['null leaf ownership',[nativeRoot,folder({access_kind:null})]],
    ['shared leaf',[nativeRoot,folder({access_kind:'shared'})]],['mounted leaf',[nativeRoot,folder({access_kind:'mounted'})]],
    ['different leaf parent',[nativeRoot,folder({parent_directory_id:'e'.repeat(32)})]],
    ['shared leaf badge',[nativeRoot,folder({is_shared:true})]],['directly shared leaf',[nativeRoot,folder({direct_share_id:'synthetic-share'})]],
    ['shared leaf attribution',[nativeRoot,folder({shared_by:{id:'synthetic-owner'}})]]
  ])await test('directory lineage cannot repair unsafe or incomplete evidence: '+label,async()=>{
    const f=folderFixture({pages:[[folder({access_kind:undefined,parent_directory_id:undefined})]],lineageItems:items});
    await assert.rejects(f.client.findFailureFolder());await assert.rejects(f.client.createFailureFolder());
    assert.equal(lineageCalls(f).length,1);assert.equal(folderMutations(f).length,0);
  });
  for(const body of [{items:[folder()]},{items:[folder()],has_more:false},{items:[folder()],cursor:null},{items:[folder()],cursor:null,has_more:false}])
  await test('native nodes may omit a terminal cursor only without a more-pages claim: '+JSON.stringify(body),async()=>{
    const f=folderFixture({nodeBody:body});assert.equal(await f.client.findFailureFolder(),failureDirectoryId);
    assert.equal(folderMutations(f).length,0);
  });
  await test('an omitted terminal nodes cursor can prove complete absence without creating anything',async()=>{
    const f=folderFixture({nodeBody:{items:[],has_more:false}});assert.equal(await f.client.findFailureFolder(),null);assert.equal(folderMutations(f).length,0);
  });
  for(const body of [
    {items:[],has_more:true},{items:[],cursor:null,has_more:true},{items:[],has_more:'false'},{items:[],cursor:null,has_more:null},
    {items:[],cursor:'',has_more:false}
  ])await test('incomplete or invalid nodes pagination still blocks absence: '+JSON.stringify(body),async()=>{
    const f=folderFixture({nodeBody:body});await assert.rejects(f.client.findFailureFolder());await assert.rejects(f.client.createFailureFolder());assert.equal(folderMutations(f).length,0);
  });
  await test('terminal cursor tolerance for nodes does not relax file inventory coverage',async()=>{
    const f=fixture();f.responses.push(f.sessionResponse(),{body:{items:[file(1)],has_more:false}});
    await assert.rejects(f.client.inventory());assert.equal(mutationCalls(f).length,0);
  });
  for(const value of [undefined,null])await test('missing directory privacy badge requires an exact explicit-false hydration: '+String(value),async()=>{
    const f=folderFixture({pages:[[folder({is_shared:value})]]});
    assert.equal(await f.client.findFailureFolder(),failureDirectoryId);
    const calls=badgeCalls(f);assert.equal(calls.length,1);assert.equal(calls[0].options.method,'POST');
    assert.deepEqual(JSON.parse(calls[0].options.body),{items:[{kind:'directory',id:failureDirectoryId}]});
    assert.equal(new URL(calls[0].url).search,'');assert.equal(folderMutations(f).length,0);
  });
  await test('an explicit private directory badge needs no extra hydration request',async()=>{
    const f=folderFixture();assert.equal(await f.client.findFailureFolder(),failureDirectoryId);assert.equal(badgeCalls(f).length,0);
  });
  for(const badgeValue of [undefined,null])await test('null or missing badge privacy needs complete owner-only access evidence: '+String(badgeValue),async()=>{
    const f=folderFixture({pages:[[folder({is_shared:null})]],badgeBody:{items:[{kind:'directory',id:failureDirectoryId,is_shared:badgeValue}]}});
    f.session.user.id='current-synthetic-session-user';
    assert.equal(await f.client.findFailureFolder(),failureDirectoryId);
    const calls=privateAccessCalls(f);
    assert.deepEqual(calls.map(call=>new URL(call.url).pathname.split('/').at(-1)),['sharing-state','shares','effective-access']);
    for(const call of calls){assert.equal(call.options.method,'GET');assert.equal(call.options.body,undefined);assert.equal(new URL(call.url).search,'');}
    assert.equal(folderMutations(f).length,0);
  });
  await test('an explicit shared list flag cannot be overruled by otherwise owner-only access',async()=>{
    const f=folderFixture({pages:[[folder({is_shared:true})]]});
    await assert.rejects(f.client.findFailureFolder());assert.equal(badgeCalls(f).length,0);assert.equal(privateAccessCalls(f).length,0);assert.equal(folderMutations(f).length,0);
  });
  const proof=privateAccess(),otherPrincipal={principal_type:'user',principal_id:'different-synthetic-user'},groupPrincipal={principal_type:'group',principal_id:'synthetic-group'};
  for(const [label,body] of [
    ['missing state',null],['different resource',{...proof.state,resource:{...proof.state.resource,resource_id:'libdir_'+ 'e'.repeat(32)}}],
    ['file resource',{...proof.state,resource:{...proof.state.resource,resource_type:'library_file'}}],
    ['different owner',{...proof.state,owner:{principal:otherPrincipal}}],['different viewer',{...proof.state,viewer:{principal:otherPrincipal}}],
    ['same foreign owner and viewer',{...proof.state,owner:{principal:otherPrincipal},viewer:{principal:otherPrincipal}}],
    ['group owner',{...proof.state,owner:{principal:groupPrincipal}}],['group viewer',{...proof.state,viewer:{principal:groupPrincipal}}],
    ['missing owner',{...proof.state,owner:null}],['missing viewer',{...proof.state,viewer:null}],
    ['workspace link',{...proof.state,link_access:'workspace'}],['missing link mode',{...proof.state,link_access:undefined}]
  ])await test('privacy fallback rejects unbound sharing-state evidence: '+label,async()=>{
    const f=folderFixture({pages:[[folder({is_shared:null})]],badgeBody:{items:[{kind:'directory',id:failureDirectoryId,is_shared:null}]},sharingStateBody:body});
    await assert.rejects(f.client.findFailureFolder());assert.equal(privateAccessCalls(f).length,1);assert.equal(folderMutations(f).length,0);
  });
  for(const [label,body] of [
    ['missing shares envelope',null],['different resource',{...proof.shares,resource:{...proof.shares.resource,resource_id:'libdir_'+ 'e'.repeat(32)}}],
    ['different owner',{...proof.shares,owner:otherPrincipal}],['group owner',{...proof.shares,owner:groupPrincipal}],
    ['missing shares',{...proof.shares,shares:undefined}],['invalid shares',{...proof.shares,shares:null}],
    ['nonempty shares',{...proof.shares,shares:[{principal:otherPrincipal}]}],['empty cursor',{...proof.shares,next_cursor:''}],
    ['non-string cursor',{...proof.shares,next_cursor:true}]
  ])await test('privacy fallback rejects shared or incomplete direct-share evidence: '+label,async()=>{
    const f=folderFixture({pages:[[folder({is_shared:null})]],badgeBody:{items:[{kind:'directory',id:failureDirectoryId}]},sharesPages:[body]});
    await assert.rejects(f.client.findFailureFolder());assert.equal(privateAccessCalls(f).length,2);assert.equal(folderMutations(f).length,0);
  });
  await test('privacy fallback follows every direct-share cursor before effective-access verification',async()=>{
    const f=folderFixture({pages:[[folder({is_shared:null})]],badgeBody:{items:[{kind:'directory',id:failureDirectoryId}]},
      sharesPages:[{...proof.shares,next_cursor:'privacy-cursor-1'},proof.shares]});
    assert.equal(await f.client.findFailureFolder(),failureDirectoryId);
    const calls=privateAccessCalls(f);assert.equal(calls.length,4);
    assert.equal(new URL(calls[2].url).searchParams.get('cursor'),'privacy-cursor-1');
    assert.deepEqual([...new URL(calls[2].url).searchParams.keys()],['cursor']);assert.equal(folderMutations(f).length,0);
  });
  await test('repeated direct-share cursor blocks privacy instead of pretending the list ended',async()=>{
    const f=folderFixture({pages:[[folder({is_shared:null})]],badgeBody:{items:[{kind:'directory',id:failureDirectoryId}]},
      sharesPages:[{...proof.shares,next_cursor:'privacy-cursor-1'},{...proof.shares,next_cursor:'privacy-cursor-1'}]});
    await assert.rejects(f.client.findFailureFolder());assert.equal(privateAccessCalls(f).length,3);assert.equal(folderMutations(f).length,0);
  });
  for(const [label,body] of [
    ['missing effective access',null],['different resource',{...proof.effective,resource:{...proof.effective.resource,resource_id:'libdir_'+ 'e'.repeat(32)}}],
    ['different owner',{...proof.effective,owner:otherPrincipal}],['group owner',{...proof.effective,owner:groupPrincipal}],
    ['incomplete',{...proof.effective,complete:false}],['missing completeness',{...proof.effective,complete:undefined}],
    ['nonboolean completeness',{...proof.effective,complete:'true'}],['missing collaborators',{...proof.effective,collaborators:undefined}],
    ['invalid collaborators',{...proof.effective,collaborators:null}],['other collaborator',{...proof.effective,collaborators:[{principal:otherPrincipal}]}],
    ['group collaborator',{...proof.effective,collaborators:[{principal:groupPrincipal}]}],['missing collaborator identity',{...proof.effective,collaborators:[{}]}]
  ])await test('privacy fallback needs complete owner-only effective access: '+label,async()=>{
    const f=folderFixture({pages:[[folder({is_shared:null})]],badgeBody:{items:[{kind:'directory',id:failureDirectoryId,is_shared:null}]},effectiveAccessBody:body});
    await assert.rejects(f.client.findFailureFolder());assert.equal(privateAccessCalls(f).length,3);assert.equal(folderMutations(f).length,0);
  });
  for(const [label,body] of [
    ['shared',{items:[{kind:'directory',id:failureDirectoryId,is_shared:true}]}],
    ['empty',{items:[]}],['missing items',{}],['invalid items',{items:null}],
    ['string result',{items:[{kind:'directory',id:failureDirectoryId,is_shared:'false'}]}],
    ['different identity',{items:[{kind:'directory',id:'libdir_'+ 'e'.repeat(32),is_shared:false}]}],
    ['different kind',{items:[{kind:'file',id:failureDirectoryId,is_shared:false}]}],
    ['duplicate result',{items:[{kind:'directory',id:failureDirectoryId,is_shared:false},{kind:'directory',id:failureDirectoryId,is_shared:false}]}],
    ['conflicting result',{items:[{kind:'directory',id:failureDirectoryId,is_shared:false},{kind:'directory',id:failureDirectoryId,is_shared:true}]}]
  ])await test('unverified directory badge hydration blocks the destination: '+label,async()=>{
    const f=folderFixture({pages:[[folder({is_shared:null})]],badgeBody:body});
    await assert.rejects(f.client.findFailureFolder());await assert.rejects(f.client.createFailureFolder());
    assert.equal(badgeCalls(f).length,1);assert.equal(folderMutations(f).length,0);
    assert.equal(privateAccessCalls(f).length,0,'unsafe or malformed badge evidence must not enter the fallback');
  });
  for(const [label,changes] of [
    ['external identity',{id:'external-fixture-folder'}],['unrecognized native identity',{id:'../fixture-folder'}],
    ['shared access',{access_kind:'shared'}],['mounted access',{access_kind:'mounted'}],
    ['missing ownership',{access_kind:undefined}],['non-private flag',{is_shared:true}],
    ['different parent',{parent_directory_id:'libdir_'+ 'e'.repeat(32)}],
    ['missing owner with contradictory parent',{access_kind:undefined,parent_directory_id:'libdir_'+ 'e'.repeat(32)}],
    ['missing parent with shared access',{access_kind:'shared',parent_directory_id:undefined}],
    ['shared membership',{has_opened_shared_membership:true}],['direct share',{direct_share_id:'synthetic-share'}],
    ['shared attribution',{shared_by:{id:'synthetic-owner'}}],['external provider',{provider:'google_drive'}],
    ['root identity',{id:rootDirectoryId}],['root flag',{is_root:true}],['saved entity',{saved_entity:{}}],
    ['case-only name collision',{name:failureFolderName.toLowerCase()}],['whitespace name collision',{name:' '+failureFolderName+' '}]
  ])await test('failure-folder lookup rejects '+label,async()=>{
    const f=folderFixture({pages:[[folder(changes)]],...(label==='missing ownership'
      ? {lineageItems:[{id:rootDirectoryId,is_root:true},folder(changes)]} : {})});
    await assert.rejects(f.client.findFailureFolder());assert.equal(folderMutations(f).length,0);
  });
  for(const roots of [[],[{id:rootDirectoryId,is_root:false}],[{id:rootDirectoryId,is_root:true},{id:'e'.repeat(32),is_root:true}]])
  await test('folder discovery needs one unambiguous native root: '+roots.length,async()=>{
    const f=folderFixture({rootItems:roots});await assert.rejects(f.client.findFailureFolder());assert.equal(folderMutations(f).length,0);
  });
  await test('a pre-aborted folder discovery sends no native reads or mutations',async()=>{
    const f=folderFixture(),controller=new AbortController();controller.abort();
    await assert.rejects(f.client.findFailureFolder({signal:controller.signal}));assert.equal(f.calls.length,0);
  });
  for(const item of [null,{},'synthetic-invalid-row',{node:folder()},folder({name:undefined}),folder({id:undefined})])
  await test('malformed folder rows cannot establish verified absence: '+JSON.stringify(item),async()=>{
    const f=folderFixture({pages:[[item]]});
    await assert.rejects(f.client.findFailureFolder());
    await assert.rejects(f.client.createFailureFolder());assert.equal(folderMutations(f).length,0);
  });
  for(const body of [{items:null,cursor:null},{items:[],cursor:''}])
  await test('incomplete node response cannot establish verified absence: '+JSON.stringify(body),async()=>{
    const f=folderFixture();f.responses.push(f.sessionResponse(),{body:{items:[{id:rootDirectoryId,is_root:true}]}},{body});
    await assert.rejects(f.client.findFailureFolder());await assert.rejects(f.client.createFailureFolder());assert.equal(folderMutations(f).length,0);
  });
  await test('node cursor cycles cannot authorize folder creation',async()=>{
    const f=folderFixture();f.responses.push(f.sessionResponse(),{body:{items:[{id:rootDirectoryId,is_root:true}]}},
      {body:{items:[],cursor:'repeated-cursor'}},{body:{items:[],cursor:'repeated-cursor'}});
    await assert.rejects(f.client.findFailureFolder());await assert.rejects(f.client.createFailureFolder());assert.equal(folderMutations(f).length,0);
  });
  await test('folder creation requires prior verified absence and creates only the dedicated root folder',async()=>{
    const f=folderFixture({pages:[[]]});
    await assert.rejects(f.client.createFailureFolder());assert.equal(folderMutations(f).length,0);
    assert.equal(await f.client.findFailureFolder(),null);
    assert.equal(await f.client.createFailureFolder(),failureDirectoryId);
    const calls=folderMutations(f);assert.equal(calls.length,1);
    assert.equal(new URL(calls[0].url).pathname,'/backend-api/files/library/directories');assert.equal(calls[0].options.method,'POST');
    assert.deepEqual(JSON.parse(calls[0].options.body),{name:failureFolderName,parent_directory_id:null});
    assert.equal(await f.client.findFailureFolder(),failureDirectoryId);
  });
  await test('an existing verified folder cannot authorize a duplicate creation',async()=>{
    const f=folderFixture();assert.equal(await f.client.findFailureFolder(),failureDirectoryId);
    await assert.rejects(f.client.createFailureFolder());assert.equal(folderMutations(f).length,0);
  });
  await test('temporary post-create absence allows bounded reads without a second creation',async()=>{
    const f=folderFixture({pages:[[]]});assert.equal(await f.client.findFailureFolder(),null);
    f.state.postCreateMissingReads=1;
    assert.equal(await f.client.createFailureFolder(),failureDirectoryId);
    assert.equal(f.state.creates,1);
    assert.equal(f.calls.filter(call=>new URL(call.url).pathname.endsWith('/nodes')).length,3);
  });
  await test('a folder-creation 409 race is reconciled by reads without repeating the POST',async()=>{
    const f=folderFixture({pages:[[]]});assert.equal(await f.client.findFailureFolder(),null);
    f.state.pages=[[folder()]];f.responses.push(f.sessionResponse(),{status:409,body:{error:SECRET}});
    assert.equal(await f.client.createFailureFolder(),failureDirectoryId);
    assert.equal(folderMutations(f).length,1);assert.equal(folderMutations(f)[0].options.method,'POST');
  });
  await test('uncertain creation errors invalidate absence and cannot automatically resubmit',async()=>{
    for(const status of [429,500]){
      const f=folderFixture({pages:[[]]});assert.equal(await f.client.findFailureFolder(),null);
      f.responses.push(f.sessionResponse(),{status,body:{error:SECRET}});
      await assert.rejects(f.client.createFailureFolder(),error=>{noSecrets(error);assert(!error.message.includes(SECRET));return true;});
      await assert.rejects(f.client.createFailureFolder());assert.equal(folderMutations(f).length,1);
    }
  });
  await test('folder creation is not trusted until the returned exact identity is rediscovered',async()=>{
    const f=folderFixture({pages:[[]],createBody:folder({id:'libdir_'+ 'e'.repeat(32)})});
    assert.equal(await f.client.findFailureFolder(),null);
    // The creation response may claim an identity that the authoritative re-read cannot find.
    f.state.afterCreatePages=[[folder()]];
    await assert.rejects(f.client.createFailureFolder());assert.equal(f.state.creates,1);
  });
  await test('Stop and an account change prevent folder creation after a prior empty discovery',async()=>{
    for(const reason of ['stop','account']){
      const f=folderFixture({pages:[[]]});assert.equal(await f.client.findFailureFolder(),null);
      if(reason==='account')f.session.user={id:'another-fixture-user'};
      await assert.rejects(f.client.createFailureFolder({shouldStop:()=>reason==='stop'}));
      assert.equal(folderMutations(f).length,0);
    }
  });
  await test('Stop during final folder-creation authentication blocks the POST',async()=>{
    const f=folderFixture({pages:[[]]});assert.equal(await f.client.findFailureFolder(),null);let stop=false;
    f.state.onRequest=url=>{if(new URL(url).pathname==='/api/auth/session')stop=true;};
    await assert.rejects(f.client.createFailureFolder({shouldStop:()=>stop}));assert.equal(folderMutations(f).length,0);
  });
  await test('an exact failed file move requires a true native receipt and independent destination verification',async()=>{
    const f=folderFixture();const record=(await f.client.refreshIds([id(1)])).records[0];
    assert.equal(await f.client.findFailureFolder(),failureDirectoryId);
    assert.equal(await f.client.moveFailedFile(record),'moved');
    const calls=folderMutations(f);assert.equal(calls.length,1);assert.equal(calls[0].options.method,'PATCH');
    assert.equal(new URL(calls[0].url).pathname,`/backend-api/files/library/files/${id(1)}/move`);
    assert.deepEqual(JSON.parse(calls[0].options.body),{directory_id:failureDirectoryId});
    assert.equal(f.state.active.directory_id,failureDirectoryId);
    assert.equal(readCalls(f).length,2,'only the initial record and pre-submission refresh use the filtered inventory');
    for(const call of readCalls(f))assert.deepEqual(JSON.parse(call.options.body).allowlist_ids,[id(1)]);
    const [detail]=exactFileCalls(f);assert.equal(exactFileCalls(f).length,1);
    assert.equal(detail.options.body,undefined);assert.equal(detail.options.redirect,'error');
    assert.equal(detail.options.headers.Authorization,calls[0].options.headers.Authorization);
    assert.equal(detail.options.headers['ChatGPT-Account-Id'],calls[0].options.headers['ChatGPT-Account-Id']);
    assert(f.calls.indexOf(detail)>f.calls.indexOf(calls[0]),'exact metadata must be read after the Move receipt');
    noSecrets(await f.client.refreshIds([id(1)]));
  });
  await test('file already in the verified failure folder does not need another PATCH',async()=>{
    const f=folderFixture();f.state.active={...f.state.active,directory_id:failureDirectoryId};
    const record=(await f.client.refreshIds([id(1)])).records[0];await f.client.findFailureFolder();
    const priorFolderReads=f.calls.filter(call=>new URL(call.url).pathname.endsWith('/nodes')).length;
    assert.equal(await f.client.moveFailedFile(record),'already-in-folder');assert.equal(folderMutations(f).length,0);
    assert.equal(f.calls.filter(call=>new URL(call.url).pathname.endsWith('/nodes')).length,priorFolderReads);
  });
  for(const [label,pages] of [
    ['became shared',[[folder({is_shared:true})]]],['changed exact identity',[[folder({id:'libdir_'+ 'e'.repeat(32)})]]],
    ['became ambiguous',[[folder(),folder({id:'libdir_'+ 'e'.repeat(32)})]]],['disappeared',[[]]]
  ])await test('fresh destination verification blocks a Move when the folder '+label,async()=>{
    const f=folderFixture(),record=(await f.client.refreshIds([id(1)])).records[0];await f.client.findFailureFolder();
    f.state.pages=pages;
    await assert.rejects(f.client.moveFailedFile(record));assert.equal(folderMutations(f).length,0);
  });
  for(const receipt of [{success:false},{success:'true'},{},null])await test('non-true native Move receipt never becomes success: '+JSON.stringify(receipt),async()=>{
    const f=folderFixture({moveBody:receipt}),record=(await f.client.refreshIds([id(1)])).records[0];await f.client.findFailureFolder();
    await assert.rejects(f.client.moveFailedFile(record));assert.equal(f.state.moves,1);assert.equal(exactFileCalls(f).length,0);
  });
  for(const [stage,options,status,confirmed] of [
    ['PATCH',{moveResponse:{status:404,body:{}}},404,false],
    ['PATCH',{moveBody:{success:false}},null,false],
    ['POST_MOVE_AUTH',{onRequest:(url,request,session,state)=>{
      if(state.moves && new URL(url).pathname==='/api/auth/session')throw Object.assign(Error('Synthetic auth failure'),{name:'SpaceAPIError',code:'SPACE_API_HTTP',status:401});
    }},401,true],
    ['FILE_DETAIL',{detailResponse:{status:403,body:{}}},403,true],
    ['NODE_DETAIL',{detailResponse:{status:404,body:{}},nodeDetailResponse:{status:404,body:{}}},404,true],
    ['LOCATION_VALIDATION',{detailBody:file(1,{directory_id:null})},null,true],
    ['LOCATION_VALIDATION',{detailResponse:{status:404,body:{}},nodeDetailBody:{...file(1),kind:'directory'}},null,true]
  ])await test('folder error exports only its local stage, bounded HTTP status and receipt: '+stage+' '+status,async()=>{
    const f=folderFixture(options),record=(await f.client.refreshIds([id(1)])).records[0];await f.client.findFailureFolder();
    await assert.rejects(f.client.moveFailedFile(record),error=>{
      assert.equal(error.failureStage,stage);assert.equal(error.httpStatus,status);assert.equal(error.receiptConfirmed,confirmed);
      assert.equal(error.folderMoveUncertain,true);noSecrets({failureStage:error.failureStage,httpStatus:error.httpStatus,receiptConfirmed:error.receiptConfirmed});return true;
    });
    assert.equal(f.state.moves,1,'diagnostics cannot authorize another PATCH');
  });
  for(const status of [0,99,600,'403'])await test('folder diagnostics never expose invalid HTTP status '+status,async()=>{
    const f=folderFixture({detailResponse:{status,body:{}}}),record=(await f.client.refreshIds([id(1)])).records[0];await f.client.findFailureFolder();
    await assert.rejects(f.client.moveFailedFile(record),error=>error.failureStage==='FILE_DETAIL' && error.httpStatus===null && error.receiptConfirmed===true && error.folderMoveUncertain===true);
    assert.equal(f.state.moves,1);
  });
  for(const [label,response] of [
    ['stale root location',{body:{items:[file(1)],cursor:null}}],
    ['omitted target',{body:{items:[],cursor:null}}],
    ['rejected filtered list',{status:403,body:{}}]
  ])await test('exact post-Move metadata verifies the destination despite a '+label,async()=>{
    const f=folderFixture({postMoveInventoryResponse:response}),record=(await f.client.refreshIds([id(1)])).records[0];
    await f.client.findFailureFolder();assert.equal(await f.client.moveFailedFile(record),'moved');
    assert.equal(f.state.moves,1);assert.equal(readCalls(f).length,2);assert.equal(exactFileCalls(f).length,1);
  });
  for(const [label,changes] of [
    ['parent location only',{directory_id:undefined,parent_directory_id:failureDirectoryId}],
    ['matching parent and directory locations',{parent_directory_id:failureDirectoryId}]
  ])await test('exact post-Move metadata accepts the substantiated '+label,async()=>{
    const f=folderFixture(),record=(await f.client.refreshIds([id(1)])).records[0];await f.client.findFailureFolder();
    f.state.onRequest=(url,options,session,state)=>{if(state.moves && options.method==='GET' && new URL(url).pathname===`/backend-api/files/library/files/${id(1)}`)state.detailBody={...state.active,...changes};};
    assert.equal(await f.client.moveFailedFile(record),'moved');assert.equal(f.state.moves,1);assert.equal(exactFileCalls(f).length,1);
  });
  for(const [label,changes] of [
    ['wrong exact identity',{id:id(2)}],['different backing file',{file_id:fileId(2)}],
    ['changed name',{file_name:'Changed synthetic file.zip'}],['changed size',{file_size_bytes:4321}],
    ['missing destination',{directory_id:null}],['different destination',{directory_id:'libdir_'+ 'e'.repeat(32)}],
    ['conflicting parent',{parent_directory_id:'libdir_'+ 'e'.repeat(32)}],
    ['null parent contradicting directory',{parent_directory_id:null}],
    ['hidden file',{hide_from_file_search:true}],['hidden name',{file_name:'.synthetic.zip'}],
    ['trashed file',{trashed_at:stamp}],['shared access',{access_kind:'shared'}],
    ['ownership absent',{access_kind:undefined}],['missing backing metadata',{file_id:undefined}],
    ['missing size metadata',{file_size_bytes:undefined}],['malformed activity metadata',{updated_at:'not-a-date'}],
    ['non-file node',{kind:'directory'}]
  ])await test('post-Move '+label+' cannot claim success or repeat the PATCH',async()=>{
      const f=folderFixture(),record=(await f.client.refreshIds([id(1)])).records[0];await f.client.findFailureFolder();
      f.state.onRequest=(url,options,session,state)=>{if(state.moves && options.method==='GET' && new URL(url).pathname===`/backend-api/files/library/files/${id(1)}`)state.detailBody={...state.active,...changes};};
      await assert.rejects(f.client.moveFailedFile(record),error=>error.folderMoveUncertain===true);
      assert.equal(f.state.moves,1);assert.equal(exactFileCalls(f).length,1);assert.equal(readCalls(f).length,2);
      assert.equal(exactNodeCalls(f).length,0,'invalid primary metadata must not trigger the 404-only fallback');
  });
  for(const [label,response] of [
    ['forbidden',{status:403,body:{}}],['rate limited',{status:429,headers:{'Retry-After':'60'},body:{}}],
    ['redirected',{redirected:true,body:file(1,{directory_id:failureDirectoryId})}],
    ['unexpected response origin',{url:'https://example.invalid/file',body:file(1,{directory_id:failureDirectoryId})}],
    ['malformed body',{body:null}],['unexpected wrapper',{body:{node:file(1,{directory_id:failureDirectoryId})}}],
    ['JSON failure',{jsonError:true}]
  ])await test('post-Move exact metadata '+label+' remains uncertain and never resends',async()=>{
    const f=folderFixture({detailResponse:response}),record=(await f.client.refreshIds([id(1)])).records[0];await f.client.findFailureFolder();
    await assert.rejects(f.client.moveFailedFile(record),error=>error.folderMoveUncertain===true);
    assert.equal(f.state.moves,1);assert.equal(exactFileCalls(f).length,1);assert.equal(readCalls(f).length,2);
    assert.equal(f.calls.some(call=>new URL(call.url).pathname.endsWith('/node')),false,'an error must not trigger an unreviewed alternate read or another mutation');
  });
  for(const [label,changes] of [
    ['native name and parent location',{file_name:undefined,name:file(1).file_name,directory_id:undefined,parent_directory_id:failureDirectoryId}],
    ['file name and directory location',{}],
    ['matching name aliases',{name:file(1).file_name}],
    ['matching location aliases',{parent_directory_id:failureDirectoryId}]
  ])await test('post-Move primary404 resolves the same exact native node with '+label,async()=>{
    const node={...file(1),kind:'file',directory_id:failureDirectoryId,...changes};
    const f=folderFixture({detailResponse:{status:404,body:{}},nodeDetailBody:node}),record=(await f.client.refreshIds([id(1)])).records[0];
    await f.client.findFailureFolder();assert.equal(await f.client.moveFailedFile(record),'moved');
    assert.equal(f.state.moves,1);assert.equal(readCalls(f).length,2);assert.equal(exactFileCalls(f).length,1);assert.equal(exactNodeCalls(f).length,1);
    const primary=exactFileCalls(f)[0],fallback=exactNodeCalls(f)[0];assert(f.calls.indexOf(fallback)>f.calls.indexOf(primary));
    assert.equal(fallback.options.method,'GET');assert.equal(fallback.options.body,undefined);assert.equal(fallback.options.redirect,'error');
    assert.equal(fallback.options.headers.Authorization,primary.options.headers.Authorization);
    assert.equal(fallback.options.headers['ChatGPT-Account-Id'],primary.options.headers['ChatGPT-Account-Id']);
    noSecrets(node);
  });
  for(const [label,changes] of [
    ['wrong exact identity',{id:id(2)}],['different backing file',{file_id:fileId(2)}],
    ['missing file kind',{kind:undefined}],['directory kind',{kind:'directory'}],
    ['conflicting names',{name:'Different synthetic file.zip'}],['missing both names',{file_name:undefined}],
    ['changed name',{file_name:'Changed synthetic file.zip'}],['changed size',{file_size_bytes:4321}],
    ['missing both locations',{directory_id:undefined}],['different destination',{directory_id:'libdir_'+ 'e'.repeat(32)}],
    ['conflicting location aliases',{parent_directory_id:'libdir_'+ 'e'.repeat(32)}],
    ['missing explicit active marker',{trashed_at:undefined}],['trashed file',{trashed_at:stamp}],
    ['hidden file',{hide_from_file_search:true}],['hidden name',{file_name:'.synthetic.zip'}],
    ['shared access',{access_kind:'shared'}],['ownership absent',{access_kind:undefined}],
    ['missing backing metadata',{file_id:undefined}],['missing size metadata',{file_size_bytes:undefined}],
    ['malformed activity metadata',{updated_at:'not-a-date'}]
  ])await test('post-Move404 fallback rejects '+label+' without resending the Move',async()=>{
    const node={...file(1),kind:'file',directory_id:failureDirectoryId,...changes};
    const f=folderFixture({detailResponse:{status:404,body:{}},nodeDetailBody:node}),record=(await f.client.refreshIds([id(1)])).records[0];
    await f.client.findFailureFolder();await assert.rejects(f.client.moveFailedFile(record),error=>error.folderMoveUncertain===true);
    assert.equal(f.state.moves,1);assert.equal(readCalls(f).length,2);assert.equal(exactFileCalls(f).length,1);assert.equal(exactNodeCalls(f).length,1);
  });
  for(const [label,response] of [
    ['forbidden',{status:403,body:{}}],
    ['rate limited',{status:429,headers:{'Retry-After':'60'},body:{}}],['redirected',{redirected:true,body:{}}],
    ['malformed body',{body:null}],['wrapped body',{body:{node:{...file(1),kind:'file',directory_id:failureDirectoryId}}}]
  ])await test('post-Move native-node fallback '+label+' remains uncertain with one attempt',async()=>{
    const f=folderFixture({detailResponse:{status:404,body:{}},nodeDetailResponse:response}),record=(await f.client.refreshIds([id(1)])).records[0];
    await f.client.findFailureFolder();await assert.rejects(f.client.moveFailedFile(record),error=>error.folderMoveUncertain===true);
    assert.equal(f.state.moves,1);assert.equal(exactFileCalls(f).length,1);assert.equal(exactNodeCalls(f).length,1);assert.equal(readCalls(f).length,2);
  });
  await test('confirmed Move waits for delayed visibility using only bounded exact metadata reads',async()=>{
    const f=folderFixture({detailResponse:{status:404,body:{}},nodeDetailResponse:{status:404,body:{}}});
    const record=(await f.client.refreshIds([id(1)])).records[0];await f.client.findFailureFolder();
    let nodeReads=0;
    f.state.onRequest=(url,options,session,state)=>{
      if(new URL(url).pathname.endsWith('/node') && ++nodeReads===4){
        state.nodeDetailResponse={body:{...state.active,kind:'file'}};
      }
    };
    assert.equal(await f.client.moveFailedFile(record),'moved');
    assert.equal(f.state.moves,1);assert.equal(readCalls(f).length,2);
    assert.equal(exactFileCalls(f).length,4);assert.equal(exactNodeCalls(f).length,4);
    assert.deepEqual(f.verificationDelays,[1000,3000,7000]);
  });
  await test('accepted folder verification can be deferred and only read for the same in-memory Move',async()=>{
    const f=folderFixture({detailResponse:{status:404,body:{}},nodeDetailResponse:{status:404,body:{}}});
    const record=(await f.client.refreshIds([id(1)])).records[0];await f.client.findFailureFolder();
    await assert.rejects(f.client.verifyFailedFileMove(record));
    assert.equal(exactFileCalls(f).length,0);
    assert.equal(await f.client.moveFailedFile(record,{deferVerification:true}),'accepted');
    assert.equal(await f.client.verifyFailedFileMove(record),false);
    await assert.rejects(f.client.verifyFailedFileMove({...record}));
    await assert.rejects(f.client.moveFailedFile(record,{deferVerification:true}));
    assert.equal(f.state.moves,1);assert.deepEqual(f.verificationDelays,[]);
    f.state.nodeDetailResponse={body:{...f.state.active,kind:'file'}};
    assert.equal(await f.client.verifyFailedFileMove(record),true);
    await assert.rejects(f.client.verifyFailedFileMove(record));
    assert.equal(f.state.moves,1);
  });
  await test('accepted Moves use one scoped destination listing and no invented activity metadata',async()=>{
    const f=await acceptedFolderFixture();showAccepted(f);
    const before=f.calls.length,moveCount=f.state.moves;
    const result=await f.client.verifyAcceptedFolderMoves([...f.records].reverse());
    assert.deepEqual(plain(result),[id(2),id(1)]);assert.equal(Object.isFrozen(result),true);
    const calls=f.calls.slice(before),listing=destinationCalls(f);
    assert.equal(listing.length,1);assert.equal(f.state.moves,moveCount);
    assert(calls.every(call=>call.options.method==='GET'),'batch verification is GET-only');
    assert.equal(calls.filter(call=>new URL(call.url).pathname.endsWith('/sharing-state')).length,1);
    assert.equal(calls.filter(call=>new URL(call.url).pathname.endsWith('/shares')).length,1);
    assert.equal(calls.filter(call=>new URL(call.url).pathname.endsWith('/effective-access')).length,1);
    assert.equal(calls.filter(call=>new URL(call.url).pathname==='/api/auth/session').length,2);
    assert.equal(calls.some(call=>/\/files\/libfile_/.test(new URL(call.url).pathname)),false,'no per-file read loop');
    assert.deepEqual(Object.fromEntries(new URL(listing[0].url).searchParams),{
      entry_surface:'spaces',parent_directory_id:failureDirectoryId,include_files:'true',include_hidden_files:'false',
      include_saved_entities:'true',include_provider_roots:'false',include_sites:'false',include_folder_counts:'false',
      include_onedrive:'false',hydrate_folder_thumbnails:'false',defer_sharing_badges:'true'});
    assert.equal(listing[0].options.body,undefined);assert.equal(listing[0].options.redirect,'error');
    assert.equal(listing[0].options.credentials,'include');noSecrets(result);
    await assert.rejects(f.client.verifyAcceptedFolderMoves(f.records),'verified entries are consumed');
  });
  await test('a complete partial-visibility scan returns only confirmed IDs and retains invisible accepted Moves',async()=>{
    const f=await acceptedFolderFixture();showAccepted(f,[f.records[0]]);
    assert.deepEqual(plain(await f.client.verifyAcceptedFolderMoves(f.records)),[id(1)]);
    await assert.rejects(f.client.verifyAcceptedFolderMoves([f.records[0]]));
    showAccepted(f,[f.records[1]]);
    assert.deepEqual(plain(await f.client.verifyAcceptedFolderMoves([f.records[1]])),[id(2)]);
    assert.equal(f.state.moves,2);
  });
  await test('a valid empty destination returns no confirmed IDs and leaves accepted records verifiable',async()=>{
    const f=await acceptedFolderFixture();
    assert.deepEqual(plain(await f.client.verifyAcceptedFolderMoves(f.records)),[]);
    showAccepted(f);assert.deepEqual(plain(await f.client.verifyAcceptedFolderMoves(f.records)),[id(1),id(2)]);
  });
  await test('one destination cursor chain finds accepted files across pages without unrelated IDs escaping',async()=>{
    const f=await acceptedFolderFixture();
    f.state.destinationPages=[{items:[destinationFile(2),{id:'unrelated-native-node'}],cursor:'opaque-next',has_more:true},
      {items:[destinationFile(1)],cursor:null,has_more:false}];
    assert.deepEqual(plain(await f.client.verifyAcceptedFolderMoves(f.records)),[id(1),id(2)]);
    const calls=destinationCalls(f);assert.equal(calls.length,2);
    assert.equal(new URL(calls[0].url).searchParams.has('cursor'),false);
    assert.equal(new URL(calls[1].url).searchParams.get('cursor'),'opaque-next');
  });
  for(const [label,changes] of [
    ['directory alias',{parent_directory_id:undefined,directory_id:failureDirectoryId}],
    ['equal location aliases',{directory_id:failureDirectoryId}],
    ['file-name alias',{name:undefined,file_name:file(1).file_name}],
    ['equal name aliases',{file_name:file(1).file_name}],
    ['pending processing with valid native identity',{state:'created'}],
    ['failed processing with valid native identity',{state:'failed'}]
  ])await test('batched membership accepts native '+label,async()=>{
    const f=await acceptedFolderFixture({count:1});f.state.destinationPages=[{items:[destinationFile(1,changes)],cursor:null}];
    assert.deepEqual(plain(await f.client.verifyAcceptedFolderMoves(f.records)),[id(1)]);
  });
  for(const value of [null,{},'records',Array(10001).fill(null)])await test('invalid accepted Move collection makes no request: '+(Array.isArray(value)?'over-bound':typeof value),async()=>{
    const f=folderFixture(),before=f.calls.length;
    await assert.rejects(f.client.verifyAcceptedFolderMoves(value));assert.equal(f.calls.length,before);
  });
  await test('empty accepted Move collection is a no-op',async()=>{
    const f=folderFixture();assert.deepEqual(plain(await f.client.verifyAcceptedFolderMoves([])),[]);assert.equal(f.calls.length,0);
  });
  await test('unaccepted, copied, duplicate, other-client and already-verified records cannot authorize a folder scan',async()=>{
    const f=await acceptedFolderFixture(),other=await acceptedFolderFixture({count:1});
    for(const records of [[{...f.records[0]}],[f.records[0],f.records[0]],[other.records[0]]]){
      const before=f.calls.length;await assert.rejects(f.client.verifyAcceptedFolderMoves(records));assert.equal(f.calls.length,before);
    }
    const untouched=folderFixture(),record=(await untouched.client.refreshIds([id(1)])).records[0];await untouched.client.findFailureFolder();
    await assert.rejects(untouched.client.verifyAcceptedFolderMoves([record]));assert.equal(destinationCalls(untouched).length,0);
    f.state.detailResponse=undefined;f.state.nodeDetailResponse=undefined;
    assert.equal(await f.client.verifyFailedFileMove(f.records[0]),true);
    await assert.rejects(f.client.verifyAcceptedFolderMoves([f.records[0]]));assert.equal(destinationCalls(f).length,0);
  });
  await test('changed folder authority prevents an accepted Move scan',async()=>{
    const f=await acceptedFolderFixture();f.state.pages=[[folder({id:'libdir_'+ 'e'.repeat(32)})]];await f.client.findFailureFolder();
    const before=f.calls.length;await assert.rejects(f.client.verifyAcceptedFolderMoves(f.records));assert.equal(f.calls.length,before);
  });
  for(const [label,changes] of [
    ['backing mismatch',{file_id:fileId(3)}],['missing backing',{file_id:undefined}],['wrong kind',{kind:'directory'}],
    ['missing kind',{kind:undefined}],['name mismatch',{name:'Different synthetic file'}],['size mismatch',{file_size_bytes:999}],
    ['missing size',{file_size_bytes:undefined}],['name conflict',{file_name:'Different synthetic file'}],
    ['missing name',{name:undefined}],['wrong parent',{parent_directory_id:'libdir_'+ 'e'.repeat(32)}],
    ['no explicit parent',{parent_directory_id:undefined}],['conflicting parents',{directory_id:null}],
    ['shared access',{access_kind:'shared'}],['missing ownership',{access_kind:undefined}],
    ['Trash state',{trashed_at:stamp}],['missing active marker',{trashed_at:undefined}],
    ['hidden file',{hide_from_file_search:true}],['invalid hidden flag',{hide_from_file_search:'false'}],
    ['dot-prefixed name',{name:'.synthetic'}],['shared-by marker',{shared_by:{}}],['direct share',{direct_share_id:'synthetic-share'}],
    ['shared membership',{has_opened_shared_membership:true}],['explicit sharing',{is_shared:true}],
    ['external provider',{provider:'box'}],['external library provider',{library_provider:'box'}],
    ['unknown processing state',{state:'unknown'}],['missing processing state',{state:undefined}],
    ['non-file artifact',{library_artifact_type:'page'}],['saved entity',{saved_entity:{}}],['root marker',{is_root:true}]
  ])await test('conflicting batched member evidence is atomic: '+label,async()=>{
    const f=await acceptedFolderFixture();f.state.destinationPages=[{items:[destinationFile(2),destinationFile(1,changes)],cursor:null}];
    await assert.rejects(f.client.verifyAcceptedFolderMoves(f.records),error=>error.folderMoveUncertain && error.receiptConfirmed);
    showAccepted(f);assert.deepEqual(plain(await f.client.verifyAcceptedFolderMoves(f.records)),[id(1),id(2)],'an earlier positive row must not have been consumed');
    assert.equal(f.state.moves,2);
  });
  for(const [label,body] of [
    ['invalid item shape',{items:[destinationFile(1),null],cursor:null}],
    ['invalid unrelated identity',{items:[destinationFile(1),{id:''}],cursor:null}],
    ['non-array items',{items:{},cursor:null}],['explicit empty cursor',{items:[],cursor:''}],
    ['invalid cursor type',{items:[],cursor:1}],['overlong cursor',{items:[],cursor:'x'.repeat(4097)}],
    ['contradictory terminal has_more',{items:[destinationFile(1)],cursor:null,has_more:true}],
    ['contradictory continuation has_more',{items:[destinationFile(1)],cursor:'next',has_more:false}],
    ['invalid has_more',{items:[],cursor:null,has_more:'false'}],
    ['partial result',{items:[destinationFile(1)],cursor:null,partial:true}],
    ['hidden partial result',{items:[destinationFile(1)],cursor:null,hiddenPartial:true}],
    ['partial search result',{items:[destinationFile(1)],cursor:null,partial_results:true}],
    ['incomplete result',{items:[destinationFile(1)],cursor:null,complete:false}]
  ])await test('invalid destination listing preserves every pending accepted Move: '+label,async()=>{
    const f=await acceptedFolderFixture();f.state.destinationPages=[body];await assert.rejects(f.client.verifyAcceptedFolderMoves(f.records));
    showAccepted(f);assert.deepEqual(plain(await f.client.verifyAcceptedFolderMoves(f.records)),[id(1),id(2)]);
  });
  for(const [label,pages] of [
    ['same-page duplicate',[{items:[destinationFile(1),destinationFile(1)],cursor:null}]],
    ['cross-page duplicate',[{items:[destinationFile(1)],cursor:'next'},{items:[destinationFile(1)],cursor:null}]],
    ['repeated cursor',[{items:[destinationFile(1)],cursor:'next'},{items:[],cursor:'next'}]],
    ['page bound',Array.from({length:100},(_,i)=>({items:i===0?[destinationFile(1)]:[],cursor:'next-'+i}))],
    ['node bound',[{items:[destinationFile(1),...Array.from({length:10000},(_,i)=>({id:'unrelated-'+i}))],cursor:null}]]
  ])await test('bounded batched folder scan rejects '+label+' without partial consumption',async()=>{
    const f=await acceptedFolderFixture();f.state.destinationPages=pages;await assert.rejects(f.client.verifyAcceptedFolderMoves(f.records));
    assert(f.state.destinationReads<=100);showAccepted(f);assert.deepEqual(plain(await f.client.verifyAcceptedFolderMoves(f.records)),[id(1),id(2)]);
  });
  for(const [label,pages] of [
    ['100 terminal pages',Array.from({length:100},(_,i)=>({items:i===99?[destinationFile(1)]:[],cursor:i===99?null:'next-'+i}))],
    ['10000 nodes',[{items:[destinationFile(1),...Array.from({length:9999},(_,i)=>({id:'unrelated-'+i}))],cursor:null}]],
    ['absent terminal cursor',[{items:[destinationFile(1)],has_more:false}]]
  ])await test('batched destination scan accepts the proven finite boundary: '+label,async()=>{
    const f=await acceptedFolderFixture({count:1});f.state.destinationPages=pages;
    assert.deepEqual(plain(await f.client.verifyAcceptedFolderMoves(f.records)),[id(1)]);
  });
  for(const [label,response] of [
    ['network failure',new Error(SECRET)],['forbidden',{status:403,body:{}}],['rate limit',{status:429,headers:{'Retry-After':'60'},body:{}}],
    ['server failure',{status:503,body:{}}],['redirect',{redirected:true,body:{}}],['JSON failure',{jsonError:true}]
  ])await test('destination read '+label+' never mutates or consumes accepted Moves',async()=>{
    const f=await acceptedFolderFixture();
    if(response instanceof Error)f.state.onRequest=url=>{if(new URL(url).searchParams.get('include_files')==='true')throw response;};
    else f.state.destinationResponse=response;
    await assert.rejects(f.client.verifyAcceptedFolderMoves(f.records),error=>{noSecrets({code:error.code,message:error.message});return error.folderMoveUncertain===true;});
    assert.equal(f.state.moves,2);f.state.onRequest=null;showAccepted(f);
    assert.deepEqual(plain(await f.client.verifyAcceptedFolderMoves(f.records)),[id(1),id(2)]);
  });
  await test('fresh private-folder ownership is required before each batched destination scan',async()=>{
    const f=await acceptedFolderFixture();f.state.sharingStateBody={...privateAccess().state,link_access:'workspace'};
    await assert.rejects(f.client.verifyAcceptedFolderMoves(f.records));assert.equal(destinationCalls(f).length,0);
    f.state.sharingStateBody=undefined;showAccepted(f);assert.deepEqual(plain(await f.client.verifyAcceptedFolderMoves(f.records)),[id(1),id(2)]);
  });
  for(const afterListing of [false,true])await test('same-account binding blocks batched verification '+(afterListing?'after':'before')+' the listing',async()=>{
    const f=await acceptedFolderFixture();showAccepted(f);
    if(afterListing)f.state.onRequest=(url,options,session)=>{if(new URL(url).searchParams.get('include_files')==='true')session.account={id:'changed-fixture-account'};};
    else f.session.account={id:'changed-fixture-account'};
    await assert.rejects(f.client.verifyAcceptedFolderMoves(f.records),error=>error.code==='SPACE_API_ACCOUNT_CHANGED');
    assert.equal(destinationCalls(f).length,afterListing?1:0);f.state.onRequest=null;f.session.account={id:'account-fixture'};
    assert.deepEqual(plain(await f.client.verifyAcceptedFolderMoves(f.records)),[id(1),id(2)]);
  });
  for(const stage of ['before','listing','deadline'])await test('batched verification '+stage+' cancellation retains accepted records',async()=>{
    const f=await acceptedFolderFixture(),controller=new AbortController();showAccepted(f);
    if(stage==='before')controller.abort();
    if(stage==='listing')f.state.onRequest=url=>{if(new URL(url).searchParams.get('include_files')==='true')controller.abort();};
    if(stage==='deadline'){
      f.state.fireBatchDeadline=true;
      f.state.onRequest=async url=>{if(new URL(url).searchParams.get('include_files')==='true')await new Promise(resolve=>setTimeout(resolve,10));};
    }
    await assert.rejects(f.client.verifyAcceptedFolderMoves(f.records,{signal:controller.signal}),error=>error.code==='SPACE_API_ABORTED');
    f.state.onRequest=null;f.state.fireBatchDeadline=false;
    assert.deepEqual(plain(await f.client.verifyAcceptedFolderMoves(f.records)),[id(1),id(2)]);assert.equal(f.state.moves,2);
  });
  await test('Stop during an issued Move cancels its read but retains the accepted identity for later batch verification',async()=>{
    const f=folderFixture(),controller=new AbortController();
    const record=(await f.client.refreshIds([id(1)])).records[0];await f.client.findFailureFolder();
    f.state.onRequest=(url,options)=>{if(options.method==='PATCH' && new URL(url).pathname.endsWith('/move'))controller.abort();};
    await assert.rejects(f.client.moveFailedFile(record,{signal:controller.signal,deferVerification:true}),error=>
      error.code==='SPACE_API_ABORTED' && error.folderMoveUncertain && error.receiptConfirmed && error.failureStage==='POST_MOVE_AUTH');
    assert.equal(f.state.moves,1);assert.equal(exactFileCalls(f).length,0,'cancelled post-Move reads must not start');
    f.state.onRequest=null;showAccepted(f,[record]);
    assert.deepEqual(plain(await f.client.verifyAcceptedFolderMoves([record])),[id(1)]);assert.equal(f.state.moves,1);
  });
  await test('persistent exact 404s exhaust the fixed read schedule without resending the Move',async()=>{
    const f=folderFixture({detailResponse:{status:404,body:{}},nodeDetailResponse:{status:404,body:{}}});
    const record=(await f.client.refreshIds([id(1)])).records[0];await f.client.findFailureFolder();
    await assert.rejects(f.client.moveFailedFile(record),e=>e.folderMoveUncertain && e.receiptConfirmed && e.failureStage==='NODE_DETAIL' && e.httpStatus===404);
    assert.equal(f.state.moves,1);assert.equal(readCalls(f).length,2);
    assert.equal(exactFileCalls(f).length,7);assert.equal(exactNodeCalls(f).length,7);
    assert.deepEqual(f.verificationDelays,[1000,3000,7000,15000,30000,60000]);
  });
  await test('Stop cancels a delayed folder verification without losing the pending Move',async()=>{
    const f=folderFixture({detailResponse:{status:404,body:{}},nodeDetailResponse:{status:404,body:{}}});
    const record=(await f.client.refreshIds([id(1)])).records[0];await f.client.findFailureFolder();
    const ctrl=new AbortController();
    f.state.onRequest=url=>{if(new URL(url).pathname.endsWith('/node'))setTimeout(()=>ctrl.abort(),0);};
    await assert.rejects(f.client.moveFailedFile(record,{signal:ctrl.signal}),e=>e.code==='SPACE_API_ABORTED' && e.folderMoveUncertain && e.receiptConfirmed);
    assert.equal(f.state.moves,1);assert.equal(exactNodeCalls(f).length,1);assert.deepEqual(f.verificationDelays,[1000]);
  });
  await test('changed target metadata blocks a native Move before submission',async()=>{
    const f=folderFixture(),record=(await f.client.refreshIds([id(1)])).records[0];await f.client.findFailureFolder();
    f.state.active={...f.state.active,file_name:'Changed synthetic file.zip'};
    await assert.rejects(f.client.moveFailedFile(record));assert.equal(folderMutations(f).length,0);
  });
  await test('Stop before Move or during final authentication never sends its PATCH',async()=>{
    for(const duringAuth of [false,true]){
      const f=folderFixture(),record=(await f.client.refreshIds([id(1)])).records[0];await f.client.findFailureFolder();let stop=!duringAuth;
      f.state.onRequest=(url)=>{if(duringAuth && new URL(url).pathname==='/api/auth/session' && readCalls(f).length>=2)stop=true;};
      await assert.rejects(f.client.moveFailedFile(record,{shouldStop:()=>stop}));assert.equal(folderMutations(f).length,0);
    }
  });
  await test('a switched account cannot Move a previously refreshed file to a previously verified folder',async()=>{
    const f=folderFixture(),record=(await f.client.refreshIds([id(1)])).records[0];await f.client.findFailureFolder();f.session.account={id:'another-fixture-account'};
    await assert.rejects(f.client.moveFailedFile(record));assert.equal(folderMutations(f).length,0);
  });
  await test('Stop during an issued Move preserves its verified receipt and never resends',async()=>{
    const f=folderFixture(),record=(await f.client.refreshIds([id(1)])).records[0];await f.client.findFailureFolder();let stop=false;
    f.state.onRequest=(url,options)=>{if(options.method==='PATCH' && new URL(url).pathname.endsWith('/move'))stop=true;};
    assert.equal(await f.client.moveFailedFile(record,{shouldStop:()=>stop}),'moved');assert.equal(f.state.moves,1);
  });
  console.log(`PASS: ${cases} Space API contract, inventory and per-ID soft-delete receipt cases; no live service accessed`);
})().catch(error=>{console.error(error);process.exitCode=1;});
