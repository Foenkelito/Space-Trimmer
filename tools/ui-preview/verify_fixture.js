'use strict';
// Exercise the shipped runner and UI helper against the isolated fixture.
// No browser, authentication, fetch, real records or extension storage is used.
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const project=path.resolve(__dirname,'../..');
const context=vm.createContext({URL,Date,AbortController,setTimeout,clearTimeout,
  crypto:{randomUUID:()=> 'synthetic-capped-preview'},navigator:{},
  document:{currentScript:{src:'http://127.0.0.1:8766/fixture.js?surface=test'}},
  location:{href:'https://chatgpt.com/space?tab=all'}});
context.window=context;
vm.runInContext(fs.readFileSync(path.join(__dirname,'fixture.js'),'utf8'),context);
const environment=context.spaceTrimmerPreviewEnvironment;
context.LCLTSpaceAPI=environment.LCLTSpaceAPI;
for(const name of ['space_policy.js','space_sweep.js']) {
  vm.runInContext(fs.readFileSync(path.join(project,'extension',name),'utf8'),context);
}
const uiSource=fs.readFileSync(path.join(project,'extension/space_sweep.js'),'utf8');
const uiStart=uiSource.indexOf('    function runPresentation(');
const uiEnd=uiSource.indexOf('    function visualPhase(',uiStart);
assert(uiStart>0 && uiEnd>uiStart);
const presentation=vm.runInNewContext(uiSource.slice(uiStart,uiEnd)+';runPresentation;');
(async()=>{
  let saved=null;
  const client=environment.LCLTSpaceAPI.createClient();
  const initial=await client.inventory({bindDeferredAccount:true});
  assert.match(initial.deferredAccountKey,/^[a-f0-9]{64}$/);
  const runner=context.LocalChatGPTSpaceSweep.createRunner({client,
    journal:{async read(){return saved;},async write(value){saved=JSON.parse(JSON.stringify(value));}},
    settings:{keepCount:50,batchSize:25,pauseMs:1000,maxBatches:6,minimumAgeDays:0},wait:async()=>{}});
  const plan=await runner.preview();
  assert.equal(plan.inventoryCount,1248);assert.equal(plan.targets.length,1198);assert.equal(plan.protectedIds.length,50);
  assert.equal(saved,null,'opening a preview must not save execution authority');
  const preview=presentation(plan,runner.report(),'PREVIEW');
  assert.equal(preview.eligible,1198);assert.equal(preview.runMaximum,150);assert.equal(preview.percent,0);
  const report=await runner.run();
  assert.equal(report.phase,'BATCH_LIMIT');assert.equal(report.succeededIds.length,150);assert.equal(report.batches,6);
  assert.equal(report.failedIds.length,0);assert.equal(report.pendingIds.length,0);assert.equal(report.resumeAuthority,false);
  assert.equal(report.completionVerified,false,'a batch cap must not claim full retention completion');
  assert.equal(presentation(plan,report,report.phase).percent,100);
  const remaining=await client.inventory({bindDeferredAccount:true});
  assert.equal(remaining.records.length,1098);
  assert.equal(remaining.deferredAccountKey,initial.deferredAccountKey);
  assert.equal((await client.refreshIds(plan.protectedIds)).records.length,50);
  assert.equal(runner.isRunning(),false);
  console.log('PASS: synthetic capped fixture: 1,198 eligible; 150 confirmed moves in 6 batches; 100% run-capacity display; 50 protected; no account or network');
})().catch(error=>{console.error(error);process.exitCode=1;});
