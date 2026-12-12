'use strict';
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const context=vm.createContext({console,Date});
vm.runInContext(fs.readFileSync(path.join(__dirname,'../extension/space_policy.js'),'utf8'),context);
const policy=context.LCLTSpacePolicy;
let cases=0;
function test(name,run){try{run();cases++;}catch(error){error.message=name+': '+error.message;throw error;}}
const file=(id,time,extra={})=>({id:'libfile_'+id,name:id+'.txt',type:'file',createdAtMs:time,...extra});
function witness(records,extra={}){return {terminal:true,nextCursor:null,pages:[{requestCursor:null,nextCursor:null,terminal:true,ids:[...new Set(records.map(record=>record.id))]}],...extra};}
function plan(records,settings={},extra={}){return policy.planRetention({records,witness:witness(records),settings,nowMs:2000000000,...extra});}
const array=value=>Array.from(value);
test('defaults are explicit and immutable',()=>{const s=policy.normalizeSettings();assert.equal(s.keepCount,50);assert.equal(s.batchSize,25);assert.equal(s.pauseMs,1000);assert.equal(s.maxBatches,0);assert.equal(s.minimumAgeDays,0);assert.ok(Object.isFrozen(s));});
for(const settings of [{keepCount:0},{keepCount:1.5},{keepCount:1000001},{keepCount:'50'},{batchSize:0},{batchSize:101},{pauseMs:-1},{pauseMs:Infinity},{maxBatches:-1},{minimumAgeDays:NaN},{minimumAgeDays:-1},{unknown:1}])
  test('invalid destructive configuration rejects '+JSON.stringify(settings),()=>assert.throws(()=>policy.normalizeSettings(settings)));
test('latest activity takes every available normalized timestamp',()=>assert.equal(policy.latestActivity({createdAtMs:20,modifiedAtMs:30,activityAtMs:50}),50));
test('creation can be latest available event',()=>assert.equal(policy.latestActivity({createdAtMs:70,modifiedAtMs:30,activityAtMs:50}),70));
test('missing timestamps are allowed only when another is valid',()=>assert.equal(policy.latestActivity({createdAtMs:null,activityAtMs:10}),10));
for(const record of [{},{createdAtMs:null},{createdAtMs:NaN},{createdAtMs:Infinity},{createdAtMs:'100'},{createdAtMs:-1},{createdAtMs:10,activityAtMs:NaN}])
  test('invalid or unavailable timestamps reject '+String(record.createdAtMs),()=>assert.throws(()=>policy.latestActivity(record)));
for(const record of [file('x',1,{id:'file_x'}),file('x',1,{type:'page'}),file('x',1,{owned:false}),file('x',1,{supported:false}),file('x',1,{sizeBytes:-1})])
  test('unverified file classification or identity rejects '+record.id,()=>assert.throws(()=>policy.normalizeRecord(record)));
test('identical page overlap deduplicates exact IDs',()=>assert.equal(policy.normalizeRecords([file('x',1),file('x',1)]).length,1));
for(const change of [{createdAtMs:2},{name:'renamed.txt'},{sizeBytes:100},{activityAtMs:10}])
  test('inconsistent duplicate rejects '+JSON.stringify(change),()=>assert.throws(()=>policy.normalizeRecords([file('x',1),file('x',1,change)]),/Inconsistent/));
test('newest N follows maximum activity rather than creation only',()=>{const p=plan([file('old_created_new_activity',1,{activityAtMs:100}),file('new_created',80),file('old',2)],{keepCount:1});assert.deepEqual(array(p.protectedIds),['libfile_old_created_new_activity']);assert.deepEqual(array(p.targetIds),['libfile_old','libfile_new_created']);});
test('ties use deterministic exact ID order independent of input order',()=>{const a=plan([file('b',10),file('a',10),file('c',10)],{keepCount:1}),b=plan([file('c',10),file('b',10),file('a',10)],{keepCount:1});assert.deepEqual(array(a.protectedIds),['libfile_a']);assert.deepEqual(array(a.targetIds),array(b.targetIds));});
test('N at or above inventory count preserves all files',()=>{for(const n of [2,3,1000000]){const p=plan([file('a',1),file('b',2)],{keepCount:n});assert.equal(p.protectedIds.length,2);assert.equal(p.targets.length,0);}});
test('empty explicit terminal inventory is a complete no-target plan',()=>assert.equal(plan([],{keepCount:1}).noTargets,true));
test('plan and target metadata are deeply immutable',()=>{const p=plan([file('a',1),file('b',2)],{keepCount:1});assert.ok(Object.isFrozen(p));assert.ok(Object.isFrozen(p.targets));assert.ok(Object.isFrozen(p.targets[0]));assert.throws(()=>p.protectedIds.push('libfile_other'));assert.throws(()=>{p.targets[0].name='changed';});});
test('minimum age uses frozen strict cutoff as an additional protection',()=>{const now=1000000000,cutoff=now-7*86400000;const records=[file('newest',now),file('boundary',cutoff),file('old',cutoff-1)];const p=policy.planRetention({records,witness:witness(records),settings:{keepCount:1,minimumAgeDays:7},nowMs:now});assert.deepEqual(array(p.targetIds),['libfile_old']);assert.deepEqual(array(p.ageProtectedIds),['libfile_boundary']);});
test('cursor page chain can overlap identical records without inflating total',()=>{const records=[file('a',1),file('b',2),file('b',2),file('c',3)];const w={terminal:true,nextCursor:null,authoritativeTotal:3,pages:[{requestCursor:null,nextCursor:'next',terminal:false,ids:['libfile_a','libfile_b']},{requestCursor:'next',nextCursor:null,terminal:true,ids:['libfile_b','libfile_c']}]};assert.equal(policy.validateInventory(records,w).fileCount,3);});
test('validated normalized witness can be reused without inventing absent scope metadata',()=>{const records=[file('a',1)];const inventory=policy.validateInventory(records,witness(records));assert.equal(policy.validateInventory(inventory.records,inventory.witness).fileCount,1);});
test('nonboolean supplied coverage flags cannot silently erase partial state',()=>{const records=[file('a',1)];for(const extra of [{partial:'true'},{hiddenPartial:'false'},{hasMore:'false'},{complete:1}])assert.throws(()=>policy.validateInventory(records,witness(records,extra)));});
for(const transform of [w=>({...w,terminal:false}),w=>({...w,nextCursor:'more'}),w=>({...w,partial:true}),w=>({...w,hiddenPartial:true}),w=>({...w,authoritativeTotal:9}),w=>({...w,pages:[]}),w=>({...w,pages:[{...w.pages[0],requestCursor:'gap'}]}),w=>({...w,pages:[{...w.pages[0],ids:[]}]}),w=>({...w,pages:[{...w.pages[0],ids:['libfile_a','libfile_a']}]}),w=>({...w,pageCount:2})])
  test('incomplete or contradictory inventory coverage rejects case '+cases,()=>{const records=[file('a',1)];assert.throws(()=>policy.validateInventory(records,transform(witness(records))));});
test('cursor cycles reject even with explicit final marker',()=>{const records=[file('a',1)];const w={terminal:true,nextCursor:null,pages:[{requestCursor:null,nextCursor:'a',terminal:false,ids:['libfile_a']},{requestCursor:'a',nextCursor:'a',terminal:false,ids:[]},{requestCursor:'a',nextCursor:null,terminal:true,ids:[]}]};assert.throws(()=>policy.validateInventory(records,w),/cycle/);});
test('explicit hasMore false cannot accompany a nonterminal cursor',()=>{const records=[file('a',1)];const w={terminal:true,nextCursor:null,pages:[{requestCursor:null,nextCursor:'more',terminal:false,hasMore:false,ids:['libfile_a']},{requestCursor:'more',nextCursor:null,terminal:true,ids:[]}]};assert.throws(()=>policy.validateInventory(records,w),/hasMore/);});
test('page scope changes reject',()=>{const records=[file('a',1)],w=witness(records,{scopeKey:'owned-all'});w.pages[0].scopeKey='shared';assert.throws(()=>policy.validateInventory(records,w),/scope/);});
test('page snapshot changes reject',()=>{const records=[file('a',1)],w=witness(records,{snapshotId:'one'});w.pages[0].snapshotId='two';assert.throws(()=>policy.validateInventory(records,w),/snapshot/);});
const initial=[file('a',10),file('b',20),file('c',30),file('d',40)];
function assess(p,current,batchIds=[],extra={}){return policy.validateBatch({plan:p,currentRecords:current,currentWitness:witness(current),batchIds,...extra});}
test('fresh unchanged exact planned batch validates',()=>{const p=plan(initial,{keepCount:2});const result=assess(p,initial,['libfile_a','libfile_b']);assert.equal(result.valid,true);assert.equal(result.remainingCount,2);});
test('frozen protected identity cannot be selected',()=>{const p=plan(initial,{keepCount:2});const r=assess(p,initial,['libfile_d']);assert.equal(r.valid,false);assert.deepEqual(array(r.invalidBatchIds),['libfile_d']);});
test('new arrivals remain protected without releasing frozen protected IDs',()=>{const p=plan(initial,{keepCount:2}),current=[...initial,file('new',100)];const r=assess(p,current,['libfile_a']);assert.equal(r.valid,true);assert.ok(r.protectedIds.includes('libfile_new'));for(const id of p.protectedIds)assert.ok(r.protectedIds.includes(id));assert.deepEqual(array(r.newArrivalIds),['libfile_new']);});
test('changed activity candidate is protected and cannot be substituted',()=>{const p=plan(initial,{keepCount:2}),current=initial.map(r=>r.id==='libfile_a'?{...r,activityAtMs:200}:r);const r=assess(p,current,['libfile_a']);assert.equal(r.valid,false);assert.ok(r.changedIds.includes('libfile_a'));assert.ok(r.protectedIds.includes('libfile_a'));});
test('timestamp changes that leave maximum equal still protect candidate',()=>{const records=[file('a',10,{activityAtMs:20}),file('b',30)];const p=plan(records,{keepCount:1});const current=[{...records[0],modifiedAtMs:15},records[1]];assert.equal(assess(p,current,['libfile_a']).valid,false);});
test('changed name or size protects candidate despite unchanged clock fields',()=>{for(const change of [{name:'renamed.txt'},{sizeBytes:42}]){const p=plan(initial,{keepCount:2}),current=initial.map(r=>r.id==='libfile_a'?{...r,...change}:r);assert.equal(assess(p,current,['libfile_a']).valid,false);}});
test('missing protected identity stops all batches',()=>{const p=plan(initial,{keepCount:2}),r=assess(p,initial.slice(0,3),['libfile_a']);assert.equal(r.valid,false);assert.equal(r.requiresReconciliation,true);assert.deepEqual(array(r.missingProtectedIds),['libfile_d']);});
test('missing frozen minimum-age protected identity also stops',()=>{const now=1000000000,cutoff=now-7*86400000,records=[file('newest',now),file('ageprotected',cutoff),file('old',cutoff-1)];const p=policy.planRetention({records,witness:witness(records),settings:{keepCount:1,minimumAgeDays:7},nowMs:now});const r=assess(p,[records[0]],[],{completedIds:['libfile_old']});assert.equal(r.valid,false);assert.equal(r.finished,false);assert.deepEqual(array(r.missingProtectedIds),['libfile_ageprotected']);});
test('latched protection survives a later stale activity reversal',()=>{const p=plan(initial,{keepCount:2}),changed=initial.map(r=>r.id==='libfile_a'?{...r,activityAtMs:200}:r);const first=assess(p,changed,[]);const next=assess(p,initial,['libfile_a'],{additionalProtectedIds:array(first.protectedIds)});assert.equal(next.valid,false);assert.ok(next.protectedIds.includes('libfile_a'));});
test('missing latched new-arrival protection requires reconciliation',()=>{const p=plan(initial,{keepCount:2}),first=assess(p,[...initial,file('new',100)],[]);const next=assess(p,initial,['libfile_a'],{additionalProtectedIds:array(first.protectedIds)});assert.equal(next.valid,false);assert.ok(next.missingProtectedIds.includes('libfile_new'));});
test('missing target without receipt is not silently counted completed',()=>{const p=plan(initial,{keepCount:2}),r=assess(p,initial.slice(1),['libfile_b']);assert.equal(r.valid,false);assert.deepEqual(array(r.missingTargetIds),['libfile_a']);assert.equal(r.completedIds.length,0);});
test('exact completed receipt permits remaining original target only',()=>{const p=plan(initial,{keepCount:2}),r=assess(p,initial.slice(1),['libfile_b'],{completedIds:['libfile_a']});assert.equal(r.valid,true);assert.deepEqual(array(r.remainingIds),['libfile_b']);assert.equal(r.finished,false);});
test('claimed completed ID still present requires reconciliation before next batch',()=>{const p=plan(initial,{keepCount:2}),r=assess(p,initial,['libfile_b'],{completedIds:['libfile_a']});assert.equal(r.valid,false);assert.equal(r.requiresReconciliation,true);assert.deepEqual(array(r.completedStillPresentIds),['libfile_a']);assert.equal(r.finished,false);});
test('deferred failures remain accurate exceptions and prevent clean finish',()=>{const p=plan(initial,{keepCount:2}),r=assess(p,initial,[],{completedIds:['libfile_a'],deferredIds:['libfile_b']});assert.equal(r.remainingCount,0);assert.equal(r.finished,false);assert.equal(r.deferredIds.length,1);assert.ok(r.exceptions.some(item=>item.id==='libfile_b'&&item.reason==='DEFERRED'));});
test('foreign or contradictory completion IDs reject',()=>{const p=plan(initial,{keepCount:2});assert.throws(()=>assess(p,initial,[],{completedIds:['libfile_d']}));assert.throws(()=>assess(p,initial,[],{completedIds:['libfile_a'],deferredIds:['libfile_a']}));});
test('batch size over configured limit rejects',()=>{const p=plan(initial,{keepCount:1,batchSize:1});assert.throws(()=>assess(p,initial,['libfile_a','libfile_b']));});
test('exact success receipt accounts for every submitted ID',()=>{const r=policy.reconcileReceipt({submittedIds:['libfile_a','libfile_b'],receipt:{succeededIds:['libfile_b','libfile_a']}});assert.equal(r.complete,true);assert.equal(r.canContinue,true);assert.equal(r.unknownCount,0);});
test('partial receipt never infers missing success from absence',()=>{const r=policy.reconcileReceipt({submittedIds:['libfile_a','libfile_b'],receipt:{succeededIds:['libfile_a']}});assert.equal(r.complete,false);assert.equal(r.canContinue,false);assert.deepEqual(array(r.unknownIds),['libfile_b']);});
test('known failures are settled exceptions rather than success',()=>{const r=policy.reconcileReceipt({submittedIds:['libfile_a','libfile_b'],receipt:{succeededIds:['libfile_a'],failedIds:['libfile_b']}});assert.equal(r.complete,false);assert.equal(r.settled,true);assert.equal(r.failedCount,1);assert.equal(r.outcome,'SETTLED_WITH_FAILURES');});
for(const receipt of [{succeededIds:['libfile_foreign']},{succeededIds:['libfile_a'],failedIds:['libfile_a']},{failedIds:['libfile_a','libfile_a']},{unknownIds:['libfile_a'],succeededIds:['libfile_a']}])
  test('foreign contradictory or duplicated receipt identity rejects case '+cases,()=>assert.throws(()=>policy.reconcileReceipt({submittedIds:['libfile_a'],receipt})));
test('no receipt is entirely unknown',()=>{const r=policy.reconcileReceipt({submittedIds:['libfile_a']});assert.equal(r.unknownCount,1);assert.equal(r.canContinue,false);});
test('large inventory ordering is independent of pagination and preserves exact N',()=>{const records=Array.from({length:16359},(_,i)=>file(String(i).padStart(6,'0'),i,{activityAtMs:i%100===0?100000+i:i}));const p=plan(records,{keepCount:50});assert.equal(p.protectedIds.length,50);assert.equal(p.targets.length,16309);assert.ok(p.targets.every(record=>!p.protectedIds.includes(record.id)));for(let i=1;i<p.targets.length;i++)assert.ok(p.targets[i].latestActivityMs>=p.targets[i-1].latestActivityMs);});
function targeted(p,batch,current,extra={}){
  const additionalProtectedRecords=extra.additionalProtectedRecords || [];
  const requested=policy.targetRefreshIds({plan:p,batchIds:batch,additionalProtectedRecords});
  const records=current.filter(record=>requested.includes(record.id));
  const observed=records.map(record=>record.id),missing=requested.filter(id=>!observed.includes(id));
  return policy.validateTargetRefresh({plan:p,batchIds:batch,records,witness:{kind:'TARGETED_ID_REFRESH',complete:true,requestedIds:array(requested),observedIds:observed,missingIds:array(missing)},...extra});
}
test('targeted refresh requires only frozen N plus exact current candidates',()=>{const p=plan(initial,{keepCount:2});const ids=policy.targetRefreshIds({plan:p,batchIds:['libfile_a']});assert.deepEqual(array(ids),['libfile_d','libfile_c','libfile_a']);const r=targeted(p,['libfile_a'],initial);assert.equal(r.valid,true);assert.equal(r.canSubmit,true);assert.equal(r.globalInventoryVerified,false);assert.deepEqual(array(r.safeBatchIds),['libfile_a']);});
test('minimum-age preserved files remain outside the targeted request and queue',()=>{const now=1000000000,cutoff=now-7*86400000,records=[file('newest',now),file('ageprotected',cutoff),file('old',cutoff-1)];const p=policy.planRetention({records,witness:witness(records),settings:{keepCount:1,minimumAgeDays:7},nowMs:now});const ids=policy.targetRefreshIds({plan:p,batchIds:['libfile_old']});assert.equal(ids.includes('libfile_ageprotected'),false);assert.throws(()=>policy.targetRefreshIds({plan:p,batchIds:['libfile_ageprotected']}));});
test('unknown new arrivals can never enter the initial target queue',()=>{const p=plan(initial,{keepCount:2});assert.throws(()=>policy.targetRefreshIds({plan:p,batchIds:['libfile_new']}),/initial/);});
test('protected maximum activity may increase without blocking unchanged old targets',()=>{const p=plan(initial,{keepCount:2}),current=initial.map(record=>record.id==='libfile_c'?{...record,activityAtMs:200}:record);const r=targeted(p,['libfile_a'],current);assert.equal(r.valid,true);assert.equal(r.protectedRecords.find(record=>record.id==='libfile_c').latestActivityMs,200);});
test('protected maximum activity regression stops an otherwise safe batch',()=>{const p=plan(initial,{keepCount:2}),current=initial.map(record=>record.id==='libfile_c'?{...record,createdAtMs:1}:record);const r=targeted(p,['libfile_a'],current);assert.equal(r.valid,false);assert.equal(r.canSubmit,false);assert.equal(r.requiresReconciliation,true);assert.equal(r.activityRegressions[0].id,'libfile_c');});
test('protected component change is safe when its maximum cannot regress',()=>{const records=[file('a',1),file('b',20,{activityAtMs:100})],p=plan(records,{keepCount:1});const r=targeted(p,['libfile_a'],[records[0],{...records[1],createdAtMs:15}]);assert.equal(r.valid,true);});
test('missing frozen protection stops targeted execution without any deletion inference',()=>{const p=plan(initial,{keepCount:2}),r=targeted(p,['libfile_a'],initial.slice(0,3));assert.equal(r.valid,false);assert.equal(r.canSubmit,false);assert.deepEqual(array(r.missingProtectedIds),['libfile_d']);});
test('missing candidate requires an exact receipt rather than a substitute',()=>{const p=plan(initial,{keepCount:2}),r=targeted(p,['libfile_a'],initial.slice(1));assert.equal(r.valid,false);assert.deepEqual(array(r.missingCandidateIds),['libfile_a']);assert.equal(r.safeBatchIds.length,0);});
for(const change of [{activityAtMs:100},{createdAtMs:2},{name:'changed.txt'},{sizeBytes:90}])
  test('changed candidate is latched protected while unchanged candidates can proceed '+JSON.stringify(change),()=>{const p=plan(initial,{keepCount:2}),current=initial.map(record=>record.id==='libfile_a'?{...record,...change}:record);const r=targeted(p,['libfile_a','libfile_b'],current);assert.equal(r.valid,true);assert.deepEqual(array(r.safeBatchIds),['libfile_b']);assert.deepEqual(array(r.newlyProtectedIds),['libfile_a']);assert.equal(r.protectedRecords.find(record=>record.id==='libfile_a').name,current[0].name);});
test('maximum equality cannot hide a candidate timestamp component change',()=>{const records=[file('a',1,{activityAtMs:10}),file('b',100)],p=plan(records,{keepCount:1});const r=targeted(p,['libfile_a'],[{...records[0],modifiedAtMs:5},records[1]]);assert.equal(r.canSubmit,false);assert.deepEqual(array(r.newlyProtectedIds),['libfile_a']);});
test('latched candidate remains protected on subsequent refreshes',()=>{const p=plan(initial,{keepCount:2}),changed=initial.map(record=>record.id==='libfile_a'?{...record,activityAtMs:100}:record);const first=targeted(p,['libfile_a'],changed);const second=targeted(p,['libfile_a','libfile_b'],changed,{additionalProtectedRecords:array(first.protectedRecords)});assert.deepEqual(array(second.safeBatchIds),['libfile_b']);assert.ok(second.protectedIds.includes('libfile_a'));});
test('latched protected activity regression is detected against its latest baseline',()=>{const p=plan(initial,{keepCount:2}),changed=initial.map(record=>record.id==='libfile_a'?{...record,activityAtMs:100}:record);const first=targeted(p,['libfile_a'],changed);const second=targeted(p,['libfile_b'],initial,{additionalProtectedRecords:array(first.protectedRecords)});assert.equal(second.canSubmit,false);assert.ok(second.activityRegressions.some(record=>record.id==='libfile_a'));});
test('missing additional latched protection stops before new candidate submission',()=>{const p=plan(initial,{keepCount:2}),r=targeted(p,['libfile_a'],initial,{additionalProtectedRecords:[file('latched',300)]});assert.equal(r.valid,false);assert.ok(r.missingProtectedIds.includes('libfile_latched'));});
test('targeted witness must request exactly the expected protected and candidate IDs',()=>{const p=plan(initial,{keepCount:2}),requested=['libfile_d','libfile_c'];assert.throws(()=>policy.validateTargetRefresh({plan:p,batchIds:['libfile_a'],records:initial.slice(2),witness:{kind:'TARGETED_ID_REFRESH',complete:true,requestedIds:requested,observedIds:requested,missingIds:[]}}),/request/);});
test('targeted witness cannot invent global census authority',()=>{const p=plan(initial,{keepCount:2}),requested=['libfile_d','libfile_c','libfile_a'],records=initial.filter(record=>requested.includes(record.id));for(const extra of [{terminal:true},{authoritativeTotal:4},{pages:[]}])assert.throws(()=>policy.validateTargetRefresh({plan:p,batchIds:['libfile_a'],records,witness:{kind:'TARGETED_ID_REFRESH',complete:true,requestedIds:requested,observedIds:requested,missingIds:[],...extra}}),/global/);});
test('targeted observed and missing identities must be an exact disjoint partition',()=>{const p=plan(initial,{keepCount:2}),requested=['libfile_d','libfile_c','libfile_a'],records=initial.filter(record=>requested.includes(record.id));for(const alteration of [{observedIds:requested,missingIds:['libfile_a']},{observedIds:['libfile_d','libfile_c'],missingIds:[]},{observedIds:[...requested,'libfile_other'],missingIds:[]}])assert.throws(()=>policy.validateTargetRefresh({plan:p,batchIds:['libfile_a'],records,witness:{kind:'TARGETED_ID_REFRESH',complete:true,requestedIds:requested,observedIds:requested,missingIds:[],...alteration}}));});
test('allowlist alias retains targeted-only semantics',()=>{const p=plan(initial,{keepCount:2}),requested=policy.targetRefreshIds({plan:p,batchIds:['libfile_a']}),records=initial.filter(record=>requested.includes(record.id));const r=policy.validateTargetRefresh({plan:p,batchIds:['libfile_a'],records,witness:{kind:'allowlist',complete:true,requestedIds:array(requested),observedIds:array(requested),missingIds:[]}});assert.equal(r.valid,true);assert.equal(r.globalInventoryVerified,false);});
test('exclusions retain immutable original boundary and filter executable IDs only',()=>{
  const original=plan(initial,{keepCount:2}),p=policy.withExclusions(original,['libfile_a']);
  assert.deepEqual(array(original.targetIds),['libfile_a','libfile_b']);assert.deepEqual(array(p.eligibleTargetIds),array(original.targetIds));
  assert.deepEqual(array(p.targetIds),['libfile_b']);assert.deepEqual(array(p.excludedIds),['libfile_a']);
  assert.equal(p.createdAtMs,original.createdAtMs);assert.equal(p.coverage,original.coverage);assert.ok(Object.isFrozen(p.excludedRecords[0]));
  assert.deepEqual(array(policy.withExclusions(p,[]).targetIds),array(original.targetIds));
});
for(const ids of [['libfile_other'],['libfile_d'],['libfile_a','libfile_a'],['file_bad']])
  test('exclusions reject foreign/protected/duplicate/unsupported IDs '+JSON.stringify(ids),()=>assert.throws(()=>policy.withExclusions(plan(initial,{keepCount:2}),ids)));
test('exclusion order is normalized to immutable original target order',()=>{
  const p=policy.withExclusions(plan(initial,{keepCount:2}),['libfile_b','libfile_a']);
  assert.deepEqual(array(p.excludedIds),['libfile_a','libfile_b']);assert.equal(p.noTargets,true);
});
test('excluded IDs cannot enter a targeted batch and must be requested as protection',()=>{
  const p=policy.withExclusions(plan(initial,{keepCount:2}),['libfile_a']);
  assert.throws(()=>policy.targetRefreshIds({plan:p,batchIds:['libfile_a']}));
  const requested=array(policy.targetRefreshIds({plan:p,batchIds:['libfile_b']}));assert(requested.includes('libfile_a'));
  const r=targeted(p,['libfile_b'],initial.filter(record=>record.id!=='libfile_a'));
  assert.equal(r.canSubmit,false);assert(r.missingProtectedIds.includes('libfile_a'));
});
test('excluded activity regression is checked against frozen excluded record',()=>{
  const p=policy.withExclusions(plan(initial,{keepCount:2}),['libfile_a']);
  const current=initial.map(record=>record.id==='libfile_a'?{...record,createdAtMs:0}:record);
  const r=targeted(p,['libfile_b'],current);assert.equal(r.valid,false);assert(r.activityRegressions.some(record=>record.id==='libfile_a'));
});
test('final reconciliation requires excluded identity presence and reports its reason',()=>{
  const p=policy.withExclusions(plan(initial,{keepCount:2}),['libfile_a']);
  const r=assess(p,initial.filter(record=>record.id!=='libfile_b'),[],{completedIds:['libfile_b']});
  assert.equal(r.requiresReconciliation,false);assert.deepEqual(array(r.remainingIds),[]);assert(r.exceptions.some(item=>item.id==='libfile_a'&&item.reason==='USER_EXCLUDED'));
  const missing=assess(p,initial.slice(2),[],{completedIds:['libfile_b']});assert.equal(missing.requiresReconciliation,true);assert(missing.missingProtectedIds.includes('libfile_a'));
});
test('review exposes newest age-window exclusion and candidate reasons with exact IDs',()=>{
  const now=1000000000,cutoff=now-7*86400000,records=[file('newest',now),file('age',cutoff),file('excluded',2),file('candidate',1)];
  const p=policy.withExclusions(policy.planRetention({records,witness:witness(records),settings:{keepCount:1,minimumAgeDays:7},nowMs:now}),['libfile_excluded']);
  const rows=policy.reviewPlan(p).records,byId=new Map(rows.map(row=>[row.id,row]));
  assert(byId.get('libfile_newest').reasons.includes('NEWEST_N'));assert(byId.get('libfile_age').reasons.includes('AGE_WINDOW'));
  assert.equal(byId.get('libfile_excluded').role,'excluded');assert(byId.get('libfile_excluded').reasons.includes('USER_EXCLUDED'));
  assert.equal(byId.get('libfile_candidate').role,'candidate');assert.equal(rows.length,4);
});
test('review search and pagination cover every frozen file without changing the plan',()=>{
  const records=Array.from({length:2003},(_,i)=>file('record_'+i,i+1)),p=plan(records,{keepCount:10}),seen=new Set();
  const before=JSON.stringify(p),first=policy.reviewPlan(p,{pageSize:25});
  for(let page=1;page<=first.pageCount;page++){const r=policy.reviewPlan(p,{page,pageSize:25});assert(r.records.length<=25);r.records.forEach(record=>seen.add(record.id));}
  assert.equal(seen.size,2003);assert.equal(policy.reviewPlan(p,{query:'libfile_record_1999'}).matchedCount,1);
  assert.equal(policy.reviewPlan(p,{role:'protected'}).matchedCount,10);assert.equal(policy.reviewPlan(p,{page:9999}).page,first.pageCount);
  assert.equal(JSON.stringify(p),before);assert.throws(()=>policy.reviewPlan(p,{pageSize:101}));
});
test('local plan export covers all metadata and exact sets with no resume authority',()=>{
  const p=policy.withExclusions(plan(initial,{keepCount:2}),['libfile_a']),output=policy.exportPlan(p);
  assert.equal(output.records.length,4);assert.equal(output.resumeAuthority,false);assert.equal(output.permanentDeletion,false);
  assert.deepEqual(array(output.targetIds),['libfile_b']);assert.deepEqual(array(output.excludedIds),['libfile_a']);
  assert(output.records.every(record=>record.name && record.id && record.reasons.length));assert.ok(Object.isFrozen(output));
});
test('tracked failures are withheld by default',()=>{
  const p=plan(initial,{keepCount:1},{deferredFiles:[{id:'libfile_a'},{id:'libfile_b'}]});
  assert.deepEqual(array(p.protectedIds),['libfile_d']);assert.deepEqual(array(p.targetIds),['libfile_c']);
  assert.deepEqual(new Set(p.deferredIds),new Set(['libfile_a','libfile_b']));assert.equal(p.includeDeferred,false);
  assert.deepEqual(new Set(p.deferredRecords.map(record=>record.id)),new Set(p.deferredIds));
});
test('deferred files still participate in global newest ranking without double-counting protection',()=>{
  const p=plan(initial,{keepCount:1},{deferredFiles:[{id:'libfile_d'}]});
  assert.deepEqual(array(p.protectedIds),['libfile_d']);assert.deepEqual(array(p.targetIds),['libfile_a','libfile_b','libfile_c']);
  const view=policy.reviewPlan(p);assert.equal(view.counts.protected,1);assert.equal(view.counts.deferred,1);
});
for(const nowMs of [99,100,101])
  test('explicit deferred opt-in is immediate without a time boundary at '+nowMs,()=>{
    const p=plan(initial,{keepCount:1},{nowMs,includeDeferred:true,deferredFiles:[{id:'libfile_a'}]});
    assert.equal(p.targetIds.includes('libfile_a'),true);assert.equal(p.deferredIds.includes('libfile_a'),false);
  });
test('deferred opt-in never overrides newest or age-window protection',()=>{
  const nowMs=1000000000,cutoff=nowMs-7*86400000;
  const records=[file('newest',nowMs),file('age',cutoff),file('old',1)];
  const p=plan(records,{keepCount:1,minimumAgeDays:7},{nowMs,includeDeferred:true,deferredFiles:records.map(record=>({id:record.id}))});
  assert.deepEqual(array(p.targetIds),['libfile_old']);assert.equal(p.deferredIds.length,0);
  assert.deepEqual(array(p.protectedIds),['libfile_newest']);assert.deepEqual(array(p.ageProtectedIds),['libfile_age']);
});
test('unresolved interrupted retries remain withheld despite explicit opt-in',()=>{
  const p=plan(initial,{keepCount:1},{includeDeferred:true,deferredFiles:[{id:'libfile_a',unresolved:true},{id:'libfile_b',unresolved:false}]});
  assert.deepEqual(array(p.deferredIds),['libfile_a']);assert.deepEqual(array(p.targetIds),['libfile_b','libfile_c']);
  const rows=new Map(policy.reviewPlan(p,{role:'deferred'}).records.map(record=>[record.id,record]));
  assert.equal(rows.get('libfile_a').retryUnresolved,true);assert.equal(rows.get('libfile_b').retryUnresolved,false);
  assert(rows.get('libfile_a').reasons.includes('DEFERRED_FAILURE'));
  const exported=policy.exportPlan(p);assert.equal(exported.deferredFiles.find(entry=>entry.id==='libfile_a').unresolved,true);
  assert.equal(exported.records.find(entry=>entry.id==='libfile_a').retryUnresolved,true);
  assert.throws(()=>policy.targetRefreshIds({plan:p,batchIds:['libfile_a']}));
});
for(const unresolved of [null,0,1,'true'])
  test('unresolved state rejects non-Boolean '+String(unresolved),()=>assert.throws(()=>plan(initial,{keepCount:1},{deferredFiles:[{id:'libfile_a',unresolved}]})));
for(const deferredFiles of [null,{},[null],[{}],[{id:'libfile_a',retryAtMs:0}],[{id:'libfile_a',extra:'untrusted'}],
  [{id:'file_bad'}],[{id:'libfile_foreign'}],[{id:'libfile_a'},{id:'libfile_a',unresolved:true}]])
  test('invalid or out-of-inventory deferred metadata rejects case '+cases,()=>assert.throws(()=>plan(initial,{keepCount:1},{deferredFiles})));
for(const includeDeferred of [null,0,1,'true'])
  test('deferred opt-in must be explicit Boolean '+String(includeDeferred),()=>assert.throws(()=>plan(initial,{keepCount:1},{includeDeferred})));
test('deferred input is copied and frozen without freezing caller objects',()=>{
  const deferredFiles=[{id:'libfile_a'}],p=plan(initial,{keepCount:1},{deferredFiles});
  deferredFiles[0].unresolved=true;deferredFiles.push({id:'libfile_b'});
  assert.equal(p.deferredFiles.length,1);assert.equal(p.deferredFiles[0].retryAtMs,undefined);
  assert.equal(p.deferredFiles[0].unresolved,false);
  assert(Object.isFrozen(p.deferredFiles));assert(Object.isFrozen(p.deferredFiles[0]));assert(Object.isFrozen(p.deferredRecords));
});
test('exclusion edits cannot release a withheld deferred identity or expand its frozen boundary',()=>{
  const original=plan(initial,{keepCount:2},{includeDeferred:true,deferredFiles:[{id:'libfile_a',unresolved:true}]});
  assert.throws(()=>policy.withExclusions(original,['libfile_a']));
  const excluded=policy.withExclusions(original,['libfile_b']),reset=policy.withExclusions(excluded,[]);
  assert.equal(excluded.noTargets,true);assert.deepEqual(array(reset.targetIds),['libfile_b']);
  assert.deepEqual(array(reset.deferredIds),['libfile_a']);assert.equal(reset.createdAtMs,original.createdAtMs);
});
test('withheld failures cannot be submitted and stay outside per-batch targeted requests',()=>{
  const p=plan(initial,{keepCount:2},{deferredFiles:[{id:'libfile_a'}]});
  assert.throws(()=>policy.targetRefreshIds({plan:p,batchIds:['libfile_a']}));
  assert.equal(policy.targetRefreshIds({plan:p,batchIds:['libfile_b']}).includes('libfile_a'),false);
  const valid=targeted(p,['libfile_b'],initial);assert.equal(valid.canSubmit,true);assert(valid.protectedIds.includes('libfile_a'));
  assert.equal(valid.protectedRecords.some(record=>record.id==='libfile_a'),false);
  const missing=targeted(p,['libfile_b'],initial.slice(1));assert.equal(missing.canSubmit,true);assert.equal(missing.globalInventoryVerified,false);
});
test('withheld-only protection is verified by final census rather than adding targeted baseline checks',()=>{
  const p=plan(initial,{keepCount:2},{deferredFiles:[{id:'libfile_a'}]});
  const current=initial.map(record=>record.id==='libfile_a'?{...record,createdAtMs:1}:record),result=targeted(p,['libfile_b'],current);
  assert.equal(result.canSubmit,true);assert.equal(result.activityRegressions.length,0);
});
test('final reconciliation preserves withheld failures and reports exact missing protection',()=>{
  const p=plan(initial,{keepCount:2},{deferredFiles:[{id:'libfile_a'}]});
  const present=assess(p,initial.filter(record=>record.id!=='libfile_b'),[],{completedIds:['libfile_b']});
  assert.equal(present.requiresReconciliation,false);assert.equal(present.remainingCount,0);assert(present.protectedIds.includes('libfile_a'));
  assert(present.exceptions.some(entry=>entry.id==='libfile_a'&&entry.reason==='DEFERRED_FAILURE'));
  const missing=assess(p,initial.slice(2),[],{completedIds:['libfile_b']});
  assert.equal(missing.requiresReconciliation,true);assert(missing.missingProtectedIds.includes('libfile_a'));assert.equal(missing.finished,false);
});
test('deferred review and export expose all tracked rows while preserving candidate and protection roles',()=>{
  const deferredFiles=[{id:'libfile_a'},{id:'libfile_b',unresolved:true},{id:'libfile_d'}];
  const p=plan(initial,{keepCount:1,batchSize:1,maxBatches:1},{includeDeferred:true,deferredFiles});
  const view=policy.reviewPlan(p,{role:'deferred'}),rows=new Map(view.records.map(record=>[record.id,record]));
  assert.equal(view.matchedCount,3);assert.equal(view.counts.deferred,3);assert.equal(view.counts.protected,2);
  assert.equal(rows.get('libfile_a').role,'candidate');assert.equal(rows.get('libfile_a').runOrder,1);
  assert.equal(rows.get('libfile_b').role,'protected');assert(rows.get('libfile_b').reasons.includes('DEFERRED_FAILURE'));
  assert(rows.get('libfile_d').reasons.includes('NEWEST_N'));assert.equal(rows.get('libfile_d').previouslyFailed,true);
  assert.equal(policy.reviewPlan(p,{role:'deferred',query:'libfile_b'}).matchedCount,1);
  assert.equal(policy.reviewPlan(p,{role:'candidate'}).matchedCount,2);assert.equal(policy.reviewPlan(p,{role:'protected'}).matchedCount,2);
  assert.equal(policy.reviewPlan(p,{role:'deferred',pageSize:1,page:3}).records.length,1);
  const output=policy.exportPlan(p);assert.equal(output.includeDeferred,true);assert.equal(output.deferredFiles.length,3);
  assert.deepEqual(array(output.deferredIds),['libfile_b']);assert.equal(output.records.find(record=>record.id==='libfile_a').previouslyFailed,true);
  assert.equal(output.records.find(record=>record.id==='libfile_c').previouslyFailed,false);assert.equal(output.resumeAuthority,false);
  assert.equal(output.records.find(record=>record.id==='libfile_c').retryUnresolved,false);assert.equal(JSON.stringify(output).includes('retryAtMs'),false);
  const excluded=policy.withExclusions(p,['libfile_a']);assert.equal(policy.reviewPlan(excluded,{role:'deferred'}).matchedCount,3);
  assert.equal(policy.reviewPlan(excluded,{role:'deferred',query:'libfile_a'}).records[0].role,'excluded');
});
test('large deferred set is handled without changing retention ranking or run cap',()=>{
  const records=Array.from({length:16000},(_,i)=>file('deferred_'+i,i+1)),deferredFiles=records.map(record=>({id:record.id}));
  const withheld=plan(records,{keepCount:50,batchSize:5,maxBatches:1},{deferredFiles});
  assert.equal(withheld.inventoryCount,16000);assert.equal(withheld.protectedIds.length,50);assert.equal(withheld.deferredIds.length,16000);assert.equal(withheld.targets.length,0);
  assert.equal(policy.targetRefreshIds({plan:withheld,batchIds:[]}).length,50);
  const opted=plan(records,{keepCount:50,batchSize:5,maxBatches:1},{deferredFiles,includeDeferred:true});
  assert.equal(opted.targets.length,15950);assert.equal(opted.runTargets.length,5);assert.equal(policy.reviewPlan(opted,{role:'deferred'}).matchedCount,16000);
});
console.log(`PASS: ${cases} pure Space retention-policy cases; no UI or network accessed`);
