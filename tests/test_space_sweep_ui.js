'use strict';
// Regression checks for the shipped bounded-run presentation helper.
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const path=require('node:path');
const source=fs.readFileSync(path.join(__dirname,'../extension/space_sweep.js'),'utf8');
const start=source.indexOf('    function runPresentation(');
const end=source.indexOf('    function visualPhase(',start);
assert.ok(start>0 && end>start);
const render=vm.runInNewContext(source.slice(start,end)+';runPresentation;');
function copyFor(settings,batches) {
  const plan={settings,protectedIds:Array(50)},report={batches,succeededIds:Array(24)};
  const context={plan,report,view:{eligible:1198,runMaximum:settings.batchSize*settings.maxBatches,limited:true}};
  const expression=id=>{
    const prefix=`node('${id}').textContent=`;
    const line=source.split('\n').find(value=>value.includes(prefix));
    assert.ok(line,`missing shipped ${id} copy`);
    return line.slice(line.indexOf(prefix)+prefix.length,line.lastIndexOf(';'));
  };
  const limit=source.match(/BATCH_LIMIT:(`[^\n]+`),STOPPED:/);
  assert.ok(limit,'missing shipped batch-limit message');
  return {detail:vm.runInNewContext(expression('plan-detail'),context),
    review:vm.runInNewContext(expression('review-copy'),context),
    limit:vm.runInNewContext(limit[1],context)};
}
const ids=n=>Array.from({length:n},(_,i)=>`id-${i}`);
function view({eligible=16026,batchSize=25,maxBatches=60,moved=0,failed=0,pending=0,additional=0,phase='RUNNING'}={}) {
  const plan={targets:ids(eligible),runTargets:ids(maxBatches?Math.min(eligible,batchSize*maxBatches):eligible),settings:{batchSize,maxBatches}};
  const report={succeededIds:ids(moved),failedIds:ids(failed),pendingIds:ids(pending),additionalProtectedIds:ids(additional)};
  const before=JSON.stringify({plan,report});
  const value=render(plan,report,phase);
  assert.equal(JSON.stringify({plan,report}),before,'presentation must not mutate authority or report');
  return value;
}
let cases=0;
function test(name,fn){fn();cases++;}
test('cap separates eligible from maximum with plural batch copy',()=>{
  const v=view();assert.equal(v.eligible,16026);assert.equal(v.runMaximum,1500);assert.equal(v.limited,true);assert.equal(v.percent,0);
  const copy=copyFor({batchSize:25,maxBatches:60,minimumAgeDays:7},60);
  assert.ok(copy.detail.includes('60 batches maximum.'));
  assert.ok(copy.review.includes('60 batches of up to 25 files'));
  assert.ok(copy.limit.includes('across 60 batches.'));
});
test('75 successes display five percent',()=>assert.equal(view({moved:75}).percent,5));
test('1499 never rounds up early',()=>assert.equal(view({moved:1499}).percent,99));
test('1500 confirmed capped successes reach capacity',()=>assert.equal(view({moved:1500,phase:'BATCH_LIMIT'}).percent,100));
test('failed receipt prevents hundred',()=>assert.equal(view({moved:1499,failed:1,phase:'BATCH_LIMIT'}).percent,99));
test('pending receipt prevents hundred',()=>assert.equal(view({moved:1500,pending:1,phase:'UNKNOWN'}).percent,99));
test('unknown phase never reports hundred',()=>assert.equal(view({moved:1500,phase:'UNKNOWN'}).percent,99));
test('journal failure never reports hundred',()=>assert.equal(view({moved:1500,phase:'JOURNAL_FAILED'}).percent,99));
test('blocked phase never reports hundred',()=>assert.equal(view({moved:1500,phase:'BLOCKED'}).percent,99));
test('reconciliation never reports hundred',()=>assert.equal(view({moved:1500,phase:'RECONCILIATION_REQUIRED'}).percent,99));
test('protection does not consume capped capacity',()=>assert.equal(view({moved:25,additional:500}).percent,1));
test('unlimited retains full-plan denominator',()=>{const v=view({maxBatches:0,moved:1500});assert.equal(v.runMaximum,16026);assert.equal(v.limited,false);assert.equal(v.percent,9);});
test('unlimited full submission waits for verification',()=>assert.equal(view({eligible:1500,maxBatches:0,moved:1500,phase:'VERIFYING'}).percent,99));
test('unlimited verified finish reaches hundred',()=>assert.equal(view({eligible:1500,maxBatches:0,moved:1500,phase:'COMPLETED'}).percent,100));
test('nonbinding cap uses smaller eligible count',()=>{const v=view({eligible:1000,moved:1000,phase:'COMPLETED'});assert.equal(v.runMaximum,1000);assert.equal(v.limited,false);assert.equal(v.percent,100);});
test('empty plan stays zero',()=>assert.equal(view({eligible:0,phase:'PREVIEW'}).percent,0));
test('logical batch size capacity is preserved with singular batch copy',()=>{
  assert.equal(view({batchSize:100,maxBatches:60}).runMaximum,6000);
  const copy=copyFor({batchSize:25,maxBatches:1,minimumAgeDays:7},1);
  assert.ok(copy.detail.includes('1 batch maximum.'));
  assert.ok(copy.review.includes('1 batch of up to 25 files'));
  assert.ok(copy.limit.includes('across 1 batch.'));
  assert.ok(copyFor({batchSize:1,maxBatches:1,minimumAgeDays:0},1).review.includes('1 batch of up to 1 file'));
});
test('failed uncapped finish remains below hundred',()=>assert.equal(view({eligible:1500,maxBatches:0,moved:1499,failed:1,phase:'COMPLETED_WITH_PROTECTIONS'}).percent,99));
function inspectionFixture() {
  const elements=new Map(),downloads=[],storage={};let root,mutations=0,inventories=0,lockCallback,deferLock=false;
  function element(tag='div') {
    return {tagName:tag.toUpperCase(),children:[],handlers:{},style:{},dataset:{},value:'',checked:false,disabled:false,hidden:false,
      append(...items){this.children.push(...items);},replaceChildren(...items){this.children=[...items];},
      addEventListener(name,fn){this.handlers[name]=fn;},setAttribute(name,value){this[name]=value;},removeAttribute(name){delete this[name];},
      focus(){this.focused=true;},remove(){},click(){if(this.tagName==='A')downloads.push({name:this.download,url:this.href});},
      checkValidity(){
        if(this.type!=='number')return true;
        const text=this.value.trim();if(!text)return !this.required;
        if(!/^-?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/.test(text))return false;
        const number=Number(text);if(!Number.isFinite(number))return false;
        if(this.min!==undefined&&number<Number(this.min)||this.max!==undefined&&number>Number(this.max))return false;
        if(this.step==='any')return true;
        const step=Number(this.step||1),offset=(number-Number(this.min||0))/step;
        return Math.abs(offset-Math.round(offset))<1e-7;
      },
      reportValidity(){this.validityReports=(this.validityReports||0)+1;return this.checkValidity();}};
  }
  const document={activeElement:null,getElementById:id=>elements.get(id)||null,
    createElement(tag){const e=element(tag);e.attachShadow=()=>{
      root={nodes:{},getElementById(id){return this.nodes[id];},append(...nodes){this.children=(this.children||[]).concat(nodes);}};
      Object.defineProperty(root,'innerHTML',{set(html){for(const match of html.matchAll(/<([a-z]+)[^>]*\bid="([^"]+)"[^>]*>/g)){
        const e=element(match[1]);
        for(const attribute of ['type','min','max','step']){const value=match[0].match(new RegExp('\\b'+attribute+'="([^"]*)"'));if(value)e[attribute]=value[1];}
        e.required=/\srequired(?:\s|>)/.test(match[0]);root.nodes[match[2]]=e;
      }}});
      return root;
    };return e;},documentElement:{append(host){host.isConnected=true;elements.set(host.id,host);}}};
  const time=Date.now(),records=Array.from({length:31},(_,i)=>({id:'libfile_'+String(i+1).padStart(32,'0'),
    name:i===0?'<img src=private> literal filename':'file '+(i+1),type:'file',owned:true,supported:true,sizeBytes:100,
    createdAtMs:time-(i===30?1:i===29?5:40-i)*86400000,activityAtMs:time-(i===30?1:i===29?5:40-i)*86400000,
    metadataFingerprint:'stable-'+i}));
  const blobs=new Map();let blobId=0;
  class LocalURL extends URL {static createObjectURL(blob){const key='blob:fixture-'+(++blobId);blobs.set(key,blob);return key;}static revokeObjectURL(){}}
  const client={dispose(){},async inventory(){inventories++;return {records,coverage:{complete:true,canCleanAll:true},witness:{terminal:true,nextCursor:null,pages:[{requestCursor:null,nextCursor:null,terminal:true,ids:records.map(r=>r.id)}]}};},
    async refreshIds(){throw Error('Inspection must not refresh mutation targets.');},async trashBatch(){mutations++;throw Error('Inspection must never submit a mutation.');}};
  const context=vm.createContext({URL:LocalURL,Blob,Date,AbortController,setTimeout:(fn,delay)=>{if(delay===1000)fn();return 1;},clearTimeout(){},
    crypto:{randomUUID:()=> 'fixture-run'},document,location:{href:'https://chatgpt.com/space?tab=all'},
    navigator:{locks:{request(name,options,callback){
      assert.equal(name,'local-chatgpt-space-retention-v1');
      if(!deferLock)return Promise.resolve().then(()=>callback({name}));
      return new Promise((resolve,reject)=>{lockCallback=()=>Promise.resolve().then(()=>callback({name})).then(resolve,reject);});
    }}},
    browser:{storage:{local:{async get(keys){return Object.fromEntries((typeof keys==='string'?[keys]:keys).filter(k=>k in storage).map(k=>[k,storage[k]]));},async set(value){Object.assign(storage,value);},async remove(key){delete storage[key];}}}},
    LCLTSpaceAPI:{createClient:()=>client}});
  vm.runInContext(fs.readFileSync(path.join(__dirname,'../extension/space_policy.js'),'utf8'),context);vm.runInContext(source,context);
  context.LocalChatGPTSpaceSweep.start({keepCount:1,batchSize:1,pauseMs:0,maxBatches:1,minimumAgeDays:7});
  const node=id=>root.nodes[id],fire=(id,kind='click',trusted=true)=>node(id).handlers[kind]({isTrusted:trusted});
  const report=async()=>{await fire('download');const download=downloads[downloads.length-1];return JSON.parse(await blobs.get(download.url).text());};
  return {node,fire,report,records,downloads,blobs,journal:context.LocalChatGPTSpaceSweep.createJournal(),get mutations(){return mutations;},get inventories(){return inventories;},
    deferNextLock:()=>{deferLock=true;},releaseLock:()=>lockCallback(),context};
}
let inspectionCompleted=false;
async function inspectionTest(name,fn){try{await fn();cases++;}catch(error){error.message=name+': '+error.message;throw error;}}
(async()=>{
  await inspectionTest('blank age cannot preview and only explicit zero disables age protection',async()=>{
    const f=inspectionFixture();assert.equal(f.node('age').required,true);
    f.node('age').value='';await f.fire('preview');
    assert.equal(f.inventories,0);assert.equal(f.mutations,0);
    assert.equal(f.node('protection-options').open,true);assert.equal(f.node('age').focused,true);
    assert.equal(f.node('age').validityReports,1);assert(f.node('status').textContent.includes('Use 0 for no age protection'));
    f.node('age').value='0';await f.fire('preview');
    assert.equal(f.inventories,1);assert.equal((await f.report()).settings.minimumAgeDays,0);assert.equal(f.mutations,0);
  });
  await inspectionTest('malformed incomplete and out-of-constraint ages stop before inventory',async()=>{
    for(const value of [' ','not-a-number','1e','0x10','-1','365001']){
      const f=inspectionFixture();f.node('age').value=value;await f.fire('preview');
      assert.equal(f.inventories,0,value);assert.equal(f.mutations,0,value);
      assert(f.node('status').textContent.includes('Use 0 for no age protection'),value);
    }
  });
  await inspectionTest('valid fractional age remains an explicit protection value',async()=>{
    for(const value of ['7.25','0.001']){
      const f=inspectionFixture();f.node('age').value=value;await f.fire('preview');
      assert.equal(f.inventories,1);assert.equal((await f.report()).settings.minimumAgeDays,Number(value));assert.equal(f.mutations,0);
    }
  });
  await inspectionTest('editing the run limit clears authorization and rebuilds the exact shortlist with exclusions',async()=>{
    const f=inspectionFixture();await f.fire('preview');
    assert.equal(f.node('target-count').textContent,'1');
    const preserve=f.node('examples').children[0].children[3].children[0];
    preserve.checked=true;preserve.handlers.change({isTrusted:true});
    f.node('agree').checked=true;f.node('phrase').value='KEEP 1';await f.fire('phrase','input');
    assert.equal(f.node('run').disabled,false);
    f.deferNextLock();const oldStart=f.fire('run');
    await f.fire('edit-limit');
    assert.equal(f.node('run-limit-options').open,true);assert.equal(f.node('batch-size').focused,true);
    assert.equal(f.node('summary').hidden,true);assert.equal(f.node('agree').checked,false);
    assert.equal(f.node('phrase').value,'');assert.equal(f.node('run').disabled,true);
    await f.releaseLock();await oldStart;
    assert.equal(f.mutations,0);
    f.node('batch-size').value='3';await f.fire('batch-size','input');
    f.node('max-batches').value='2';await f.fire('max-batches','input');
    f.node('pause-seconds').value='1.001';await f.fire('pause-seconds','input');
    assert.equal(f.node('run-limit-summary').textContent,'Up to 6 files');
    f.deferNextLock();const nextPreview=f.fire('preview');await f.releaseLock();await nextPreview;
    assert.equal(f.node('target-count').textContent,'6');assert.equal(f.node('run').disabled,true);
    const report=await f.report();
    assert.deepEqual(report.settings,{keepCount:1,batchSize:3,pauseMs:1001,maxBatches:2,minimumAgeDays:7});
    await f.fire('export-plan');
    const data=JSON.parse(await f.blobs.get(f.downloads.at(-1).url).text());
    assert.deepEqual(data.runTargetIds,f.records.slice(1,7).map(record=>record.id));
    assert.deepEqual(data.excludedIds,[f.records[0].id]);
    assert.equal(f.inventories,2);assert.equal(f.mutations,0);
  });
  await inspectionTest('run limits reject blank and out-of-range values before inventory',async()=>{
    for (const [field,values] of [['batch-size',['','0','101','2.5']],['max-batches',['','-1','1000001','1.5']],['pause-seconds',['','-1','60.001','0.0001']]]) {
      for (const value of values) {
        const f=inspectionFixture();f.node(field).value=value;await f.fire('preview');
        assert.equal(f.inventories,0,`${field} ${value}`);assert.equal(f.mutations,0);
        assert.equal(f.node('run-limit-options').open,true);assert.equal(f.node(field).validityReports,1);
      }
    }
    const f=inspectionFixture();f.node('max-batches').value='0';f.node('pause-seconds').value='0';
    await f.fire('preview');
    assert.equal(f.node('target-count').textContent,'29');assert.equal((await f.report()).settings.maxBatches,0);
  });
  await inspectionTest('complete frozen inventory is paginated, with exact IDs and literal filenames',async()=>{
    const f=inspectionFixture();assert.equal(f.inventories,0);await f.fire('preview','click',false);assert.equal(f.inventories,0);
    assert.equal(f.node('review-role').value,'run');
    await f.fire('preview');f.node('review-role').value='all';await f.fire('review-role','change');assert.equal(f.node('examples').children.length,25);assert(f.node('review-page').textContent.includes('Page 1 of 2'));
    const first=f.node('examples').children[0];assert.equal(first.children[0].textContent,'<img src=private> literal filename');assert.equal(first.children[1].textContent,f.records[0].id);
    const seen=new Set(f.node('examples').children.map(row=>row.children[1].textContent));
    f.node('agree').checked=true;f.node('phrase').value='KEEP 1';await f.fire('review-next');
    f.node('examples').children.forEach(row=>seen.add(row.children[1].textContent));assert.equal(seen.size,31);assert.equal(f.node('agree').checked,false);assert.equal(f.node('phrase').value,'');
    assert.equal(f.mutations,0);
  });
  await inspectionTest('search and trusted exclusion update exact frozen set and reset confirmation',async()=>{
    const f=inspectionFixture();await f.fire('preview');f.node('review-role').value='all';await f.fire('review-role','change');f.node('review-query').value=f.records[1].id;await f.fire('review-query','input');
    assert.equal(f.node('examples').children.length,1);
    let checkbox=f.node('examples').children[0].children[3].children[0];checkbox.checked=true;checkbox.handlers.change({isTrusted:false});
    assert.equal((await f.report()).excludedIds.length,0);
    checkbox=f.node('examples').children[0].children[3].children[0];f.node('agree').checked=true;f.node('phrase').value='KEEP 1';checkbox.checked=true;checkbox.handlers.change({isTrusted:true});
    const r=await f.report();assert.deepEqual(r.excludedIds,[f.records[1].id]);assert.equal(r.reviewRevision,1);assert.equal(r.eligibleTargetCount-r.plannedTargetCount,1);
    assert.equal(f.node('agree').checked,false);assert.equal(f.node('phrase').value,'');assert.equal(f.mutations,0);
  });
  await inspectionTest('run shortlist and other eligible view stay distinct after exclusions',async()=>{
    const f=inspectionFixture();await f.fire('preview');
    assert.equal(f.node('examples').children.length,1);
    assert.equal(f.node('examples').children[0].children[1].textContent,f.records[0].id);
    assert(f.node('examples').children[0].children[2].textContent.includes('This run · #1'));
    f.node('review-query').value=f.records[1].id;await f.fire('review-query','input');
    assert.equal(f.node('examples').children.length,0);
    f.node('review-query').value='';await f.fire('review-query','input');
    f.node('agree').checked=true;f.node('phrase').value='KEEP 1';await f.fire('phrase','input');
    const box=f.node('examples').children[0].children[3].children[0];
    box.checked=true;box.handlers.change({isTrusted:true});
    assert.equal(f.node('run').disabled,true);
    assert.equal(f.node('examples').children[0].children[1].textContent,f.records[1].id);
    f.node('review-role').value='other';await f.fire('review-role','change');
    assert(f.node('examples').children.every(row=>!row.children[2].textContent.includes('This run · #')));
    assert.equal(f.mutations,0);
  });
  await inspectionTest('changed saved report clears panel confirmation and offers a fresh preview',async()=>{
    const f=inspectionFixture();
    const previous={schema:'space-retention-run/v1',resumeAuthority:false,phase:'UNKNOWN',runId:'previous',pendingIds:[f.records[0].id]};
    await f.journal.write(previous);await f.fire('preview');
    assert.equal(f.node('prior-review').hidden,false);
    await f.fire('reviewed-log');
    const log=f.downloads.at(-1),data=JSON.parse(await f.blobs.get(log.url).text());
    assert.equal(data.runId,'previous');
    f.node('agree').checked=true;f.node('prior').checked=true;f.node('phrase').value='KEEP 1';await f.fire('phrase','input');
    assert.equal(f.node('run').disabled,false);
    await f.journal.write({...previous,runId:'newer',pendingIds:[f.records[1].id]});
    await f.fire('run');
    assert.equal(f.node('run').disabled,true);assert.equal(f.node('agree').checked,false);
    assert.equal(f.node('prior').checked,false);assert.equal(f.node('phrase').value,'');
    assert.equal(f.node('configuration').hidden,false);
    assert(f.node('status').textContent.includes('saved run log changed'));
    assert.equal(f.mutations,0);
    assert.equal((await f.journal.read()).runId,'newer');
  });
  await inspectionTest('full local export includes every record and exclusion reason without mutation',async()=>{
    const f=inspectionFixture();await f.fire('preview');f.node('review-role').value='all';await f.fire('review-role','change');f.node('review-query').value=f.records[0].id;await f.fire('review-query','input');
    const box=f.node('examples').children[0].children[3].children[0];box.checked=true;box.handlers.change({isTrusted:true});
    await f.fire('export-plan');const last=f.downloads[f.downloads.length-1],data=JSON.parse(await f.blobs.get(last.url).text());
    assert(last.name.startsWith('chatgpt-space-frozen-plan-'));assert.equal(data.records.length,31);assert.equal(data.resumeAuthority,false);
    assert(data.records.find(record=>record.id===f.records[0].id).reasons.includes('USER_EXCLUDED'));assert(!data.targetIds.includes(f.records[0].id));assert.deepEqual(data.runTargetIds,[f.records[1].id]);assert.equal(f.mutations,0);
  });
  await inspectionTest('exclusion edit while lock is pending invalidates earlier Start authority',async()=>{
    const f=inspectionFixture();await f.fire('preview');f.node('review-role').value='all';await f.fire('review-role','change');f.node('review-query').value=f.records[1].id;await f.fire('review-query','input');
    f.node('agree').checked=true;f.node('phrase').value='KEEP 1';await f.fire('phrase','input');assert.equal(f.node('run').disabled,false);
    f.deferNextLock();const starting=f.fire('run');const checkbox=f.node('examples').children[0].children[3].children[0];checkbox.checked=true;checkbox.handlers.change({isTrusted:true});
    await f.releaseLock();await starting;assert(f.node('status').textContent.includes('review changed'));assert.equal(f.mutations,0);
  });
  inspectionCompleted=true;
  console.log(`PASS: ${cases} bounded-run and complete-plan inspection UI cases; no browser, API or deletion`);
})().catch(error=>{console.error(error);process.exitCode=1;});
process.on('beforeExit',()=>{
  if (!process.exitCode && !inspectionCompleted) {
    console.error(`UI fixtures exited before completion after ${cases} cases`);
    process.exitCode=1;
  }
});
