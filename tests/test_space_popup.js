'use strict';
// Execute the actual popup initialization without a browser or file operations.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const root = path.resolve(__dirname, '..');
const html = fs.readFileSync(path.join(root, 'extension/popup.html'), 'utf8');
const source = name => fs.readFileSync(path.join(root, 'extension', name), 'utf8');

async function initialize(url,options={}) {
  const db=JSON.parse(JSON.stringify(options.stored || {}));
  const events = [];
  const node = () => {
    const classes = new Set();
    return {value:'',checked:false,disabled:false,hidden:false,textContent:'',dataset:{},attributes:{},focused:false,
      classList:{toggle(name,enabled){if(enabled)classes.add(name);else classes.delete(name);},add(name){classes.add(name);},remove(name){classes.delete(name);},contains(name){return classes.has(name);}},
      setAttribute(name,value){this.attributes[name]=value;},focus(){this.focused=true;},
      addEventListener(type,callback){events.push({node:this,type,callback});}};
  };
  const ids = new Map([...html.matchAll(/\bid="([^"]+)"/g)].map(match=>[match[1],node()]));
  const tabs = ['run','settings','diagnostics'].map(name=>Object.assign(node(),{dataset:{tabTarget:name}}));
  const panels = ['run','settings','diagnostics'].map(name=>Object.assign(node(),{dataset:{tabPanel:name}}));
  const calls = {injections:0,writes:0,removals:0,queries:0,writeObjects:[]};
  let ready, failed;
  const completed = new Promise((resolve,reject)=>{ready=resolve;failed=reject;});
  const context = vm.createContext({URL,console,window:{setTimeout(){},close(){}},
    document:{body:node(),getElementById:id=>ids.get(id),querySelectorAll:selector=>selector==='[data-tab-target]'?tabs:selector==='[data-tab-panel]'?panels:[]},
    browser:{tabs:{query:async query=>{assert.deepEqual(JSON.parse(JSON.stringify(query)),{active:true,currentWindow:true});calls.queries++;return[{id:31,url}];}},
      storage:{local:{get:async keys=>{
        if(options.failGet?.(keys))throw Error('Synthetic storage read failure');
        if(options.omitReviewReadback && keys==='spaceSweepUpgradeReview.v1')return {};
        return Object.fromEntries((Array.isArray(keys)?keys:[keys]).filter(key=>key in db).map(key=>[key,JSON.parse(JSON.stringify(db[key]))]));
      },set:async value=>{
        calls.writes++;calls.writeObjects.push(JSON.parse(JSON.stringify(value)));
        if(options.failSet?.(value))throw Error('Synthetic storage write failure');
        Object.assign(db,JSON.parse(JSON.stringify(value)));
      },remove:async()=>{calls.removals++;}}},
      scripting:{executeScript:async()=>{calls.injections++;if(!options.allowInjection)throw Error('This popup interaction must not inject a script.');return[{result:{opened:true}}];}}},
    LCLTPopupBoot:{ready,error:failed}
  });
  vm.runInContext(source('settings.js'),context);
  vm.runInContext(source('space_policy.js'),context);
  vm.runInContext(source('shortcut.js'),context);
  vm.runInContext(source('popup.js'),context);
  await completed;
  const click=async(id,trusted=true)=>{
    const handler=events.find(event=>event.node===ids.get(id)&&event.type==='click');assert(handler,'missing '+id+' click handler');
    await handler.callback({isTrusted:trusted});
  };
  return {ids,calls,context,events,tabs,panels,db,click};
}

(async()=>{
  for (const [url,expectedMode] of [
    ['https://chatgpt.com/space?tab=all','KEEP_NEWEST'],
    ['https://chatgpt.com/space?tab=all&entry_point=settings','KEEP_NEWEST'],
    ['https://chatgpt.com/space?tab=all&category=documents','AGE_DAYS']
  ]) {
    const {ids,calls}=await initialize(url);
    assert.equal(calls.injections,0);
    assert.equal(calls.writes,0);
    assert.equal(calls.removals,0);
    assert.equal(ids.get('space-retention-mode').value,expectedMode);
    assert.equal(ids.get('space-keep-count').value,'50');
    assert.equal(ids.get('space-batch-size').value,'5');
    assert.equal(ids.get('space-pause-seconds').value,'1');
    assert.equal(ids.get('space-max-batches').value,'1');
    assert.equal(ids.get('space-minimum-age-days').value,'7');
    assert.equal(ids.get('open-panel').disabled,false);
    assert.equal(ids.get('open-and-start').disabled,true);
    assert.equal(ids.get('open-panel').textContent,expectedMode==='KEEP_NEWEST'?'Open cleanup panel':'Open 7-day preview');
  }
  const legacy=await initialize('https://chatgpt.com/library?tab=all');
  assert.equal(legacy.calls.injections,0);
  assert.equal(legacy.ids.get('space-keep-count').disabled,true);
  assert.equal(legacy.ids.get('open-panel').disabled,false);
  const keyboard=await initialize('https://chatgpt.com/space?tab=all');
  const assertActive=index=>{
    keyboard.tabs.forEach((tab,i)=>{
      assert.equal(tab.tabIndex,i===index?0:-1);
      assert.equal(tab.attributes['aria-selected'],i===index?'true':'false');
      assert.equal(keyboard.panels[i].classList.contains('hidden'),i!==index);
    });
  };
  const press=(index,key)=>{
    let prevented=false;
    const handler=keyboard.events.find(event=>event.node===keyboard.tabs[index]&&event.type==='keydown');
    assert.ok(handler);
    handler.callback({key,preventDefault(){prevented=true;}});
    return prevented;
  };
  assertActive(0);
  assert.equal(press(0,'ArrowRight'),true); assertActive(1); assert.equal(keyboard.tabs[1].focused,true);
  assert.equal(press(1,'End'),true); assertActive(2); assert.equal(keyboard.tabs[2].focused,true);
  assert.equal(press(2,'ArrowRight'),true); assertActive(0);
  assert.equal(press(0,'ArrowLeft'),true); assertActive(2);
  assert.equal(press(2,'Home'),true); assertActive(0);
  assert.equal(press(0,'Enter'),false); assertActive(0);
  const click=keyboard.events.find(event=>event.node===keyboard.tabs[1]&&event.type==='click');
  click.callback(); assertActive(1);
  assert.equal(keyboard.calls.injections,0); assert.equal(keyboard.calls.writes,0);
  let migrationCases=0;
  const key='spaceSweepSettings.v1',ackKey='spaceSweepUpgradeReview.v1';
  const old={retentionMode:'KEEP_NEWEST',keepCount:123,batchSize:25,pauseMs:1000,maxBatches:0,minimumAgeDays:0};
  const url='https://chatgpt.com/space?tab=all';
  const migrated=await initialize(url,{stored:{[key]:old},allowInjection:true});
  assert.equal(migrated.ids.get('space-upgrade-review').hidden,false);assert.equal(migrated.ids.get('open-panel').disabled,true);
  assert(migrated.ids.get('space-upgrade-summary').textContent.includes('unlimited batches'));assert.equal(migrated.calls.writes,0);
  await migrated.click('open-panel');assert.equal(migrated.calls.injections,0);assert.equal(migrated.calls.writes,0);assert.deepEqual(migrated.db[key],old);migrationCases++;
  await migrated.click('space-upgrade-keep',false);assert.equal(migrated.calls.writes,0);assert.equal(migrated.ids.get('open-panel').disabled,true);migrationCases++;
  await migrated.click('space-upgrade-keep');assert.deepEqual(migrated.db[key],old);
  assert.equal(migrated.calls.writes,1);assert.deepEqual(Object.keys(migrated.calls.writeObjects[0]),[ackKey]);
  assert.equal(migrated.db[ackKey].choice,'KEEP_SAVED');assert.equal(migrated.ids.get('space-upgrade-review').hidden,true);
  assert.equal(migrated.ids.get('open-panel').disabled,false);assert.equal(migrated.calls.injections,0);migrationCases++;
  await migrated.click('open-panel');assert.equal(migrated.calls.injections,2);assert.equal(migrated.db[key].keepCount,123);assert.equal(migrated.db[key].maxBatches,0);
  assert.equal(migrated.db[ackKey].choice,'KEEP_SAVED');migrationCases++;
  const reopened=await initialize(url,{stored:migrated.db});assert.equal(reopened.ids.get('space-upgrade-review').hidden,true);assert.equal(reopened.calls.writes,0);migrationCases++;
  const adopt=await initialize(url,{stored:{[key]:old}});await adopt.click('space-upgrade-safe');
  assert.deepEqual(adopt.db[key],{retentionMode:'KEEP_NEWEST',keepCount:50,batchSize:5,pauseMs:1000,maxBatches:1,minimumAgeDays:7});
  assert.equal(adopt.db[ackKey].choice,'USE_SAFE_DEFAULTS');assert.equal(adopt.ids.get('space-keep-count').value,'50');assert.equal(adopt.calls.injections,0);migrationCases++;
  for(const settings of [{...old,maxBatches:0,minimumAgeDays:7},{...old,maxBatches:1,minimumAgeDays:0},{...old,maxBatches:0,minimumAgeDays:undefined}]) {
    const f=await initialize(url,{stored:{[key]:settings}});assert.equal(f.ids.get('space-upgrade-review').hidden,false);assert.equal(f.calls.writes,0);migrationCases++;
  }
  for(const settings of [{...old,maxBatches:1,minimumAgeDays:7},{...old,maxBatches:1,minimumAgeDays:undefined},{...old,retentionMode:'AGE_DAYS'}]) {
    const f=await initialize(url,{stored:{[key]:settings}});assert.equal(f.ids.get('space-upgrade-review').hidden,true);assert.equal(f.calls.writes,0);migrationCases++;
  }
  const fresh=await initialize(url);fresh.ids.get('space-minimum-age-days').value='0';await Promise.all([fresh.click('save-space-settings'),fresh.click('save-space-settings')]);
  assert.equal(fresh.db[key].minimumAgeDays,0);assert.equal(fresh.db[ackKey].choice,'SAVE_CURRENT');
  assert.equal(fresh.calls.writeObjects.filter(value=>key in value).length,1);
  assert.equal((await initialize(url,{stored:fresh.db})).ids.get('space-upgrade-review').hidden,true);migrationCases++;
  const explicitLaunch=await initialize(url,{allowInjection:true});explicitLaunch.ids.get('space-minimum-age-days').value='0';explicitLaunch.ids.get('space-max-batches').value='0';
  await Promise.all([explicitLaunch.click('open-panel'),explicitLaunch.click('open-panel')]);
  assert.equal(explicitLaunch.calls.injections,2);assert.equal(explicitLaunch.db[ackKey].choice,'SAVE_CURRENT');
  assert.equal((await initialize(url,{stored:explicitLaunch.db})).ids.get('space-upgrade-review').hidden,true);migrationCases++;
  const malformedAck=await initialize(url,{stored:{[key]:old,[ackKey]:{schema:'space-upgrade-review/v1',version:'0.6.3',acknowledged:true,choice:'KEEP_SAVED'}}});
  assert.equal(malformedAck.ids.get('space-upgrade-review').hidden,false);migrationCases++;
  const unreadable=await initialize(url,{stored:{[key]:old},failGet:keys=>Array.isArray(keys),allowInjection:true});
  assert.equal(unreadable.ids.get('open-panel').disabled,true);await unreadable.click('open-panel');assert.equal(unreadable.calls.writes,0);assert.equal(unreadable.calls.injections,0);migrationCases++;
  const failedAck=await initialize(url,{stored:{[key]:old},failSet:value=>ackKey in value});
  await failedAck.click('space-upgrade-keep');assert.deepEqual(failedAck.db[key],old);assert.equal(failedAck.ids.get('open-panel').disabled,true);assert.equal(failedAck.calls.injections,0);migrationCases++;
  const failedReadback=await initialize(url,{stored:{[key]:old},omitReviewReadback:true});
  await failedReadback.click('space-upgrade-keep');assert.deepEqual(failedReadback.db[key],old);assert.equal(failedReadback.ids.get('open-panel').disabled,true);assert.equal(failedReadback.calls.injections,0);migrationCases++;
  for(const value of ['', '-1','not-a-number']) {
    const f=await initialize(url);f.ids.get('space-minimum-age-days').value=value;await f.click('save-space-settings');
    assert.equal(f.calls.writes,0);assert.equal(f.db[ackKey],undefined);migrationCases++;
  }
  console.log(`PASS: 5 popup initialization/tab cases and ${migrationCases} inherited-preference migration cases; no injection or preference writes on open`);
})().catch(error=>{console.error(error);process.exitCode=1;});
