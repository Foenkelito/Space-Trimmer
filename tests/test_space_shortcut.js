'use strict';
// Execute the shipped launcher and worker listener without a browser or account.
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const root=path.resolve(__dirname,'..');
const source=name=>fs.readFileSync(path.join(root,'extension',name),'utf8');
const plain=value=>JSON.parse(JSON.stringify(value));
const command='open-space-cleanup';
const tab={id:31,url:'https://chatgpt.com/space?tab=all'};
let cases=0;
async function test(name,run){try{await run();cases++;}catch(error){error.message=name+': '+error.message;throw error;}}

function fixture({worker=false,failInjection=0}={}) {
  const calls=[],listeners=[],imports=[];
  const context=vm.createContext({URL,console,
    ...(worker?{}:{document:{}}),
    browser:{
      commands:{onCommand:{addListener:listener=>listeners.push(listener)}},
      tabs:{query(){throw Error('A shortcut must never substitute a later active tab.');}},
      storage:{local:{get(){throw Error('A shortcut must not reuse stored cleanup preferences.');},set(){throw Error('Opening a panel must not save cleanup authority.');}}},
      scripting:{executeScript:async details=>{
        calls.push(details);
        if(calls.length===failInjection)throw Error('Synthetic script-loading failure.');
        return [];
      }}
    }
  });
  context.importScripts=(...names)=>{
    imports.push(...names);
    for(const name of names){assert.equal(name,'settings.js');vm.runInContext(source(name),context);}
  };
  if(!worker)vm.runInContext(source('settings.js'),context);
  vm.runInContext(source('shortcut.js'),context);
  return {context,calls,listeners,imports};
}

function checkInjection(calls,expectedTab,options) {
  assert.equal(calls.length,2);
  assert.deepEqual(plain(calls[0]),{target:{tabId:expectedTab.id},files:['space_policy.js','space_api.js','space_sweep.js']});
  assert.deepEqual(Object.keys(calls[1]).sort(),['args','func','target']);
  assert.deepEqual(plain(calls[1].target),{tabId:expectedTab.id});
  assert.deepEqual(plain(calls[1].args),[options]);
  assert.equal(typeof calls[1].func,'function');
}

(async()=>{
  await test('manifest wires the tested custom command and worker without expanding tab permissions',async()=>{
    const manifest=JSON.parse(source('manifest.json'));
    assert.deepEqual(manifest.background,{service_worker:'shortcut.js'});
    assert.deepEqual(Object.keys(manifest.commands),[command]);
    assert.deepEqual(manifest.commands[command].suggested_key,{mac:'Command+Shift+Y'});
    assert.deepEqual(manifest.permissions,['activeTab','scripting','storage']);assert.equal(manifest.host_permissions,undefined);
  });
  await test('popup loading exports the shared opener without registering a worker listener',async()=>{
    const f=fixture();assert.equal(typeof f.context.LCLTSpaceShortcut.open,'function');
    assert(Object.isFrozen(f.context.LCLTSpaceShortcut));assert.equal(f.listeners.length,0);assert.deepEqual(f.imports,[]);assert.deepEqual(f.calls,[]);
  });
  await test('worker imports local settings and registers one listener without injecting on load',async()=>{
    const f=fixture({worker:true});assert.deepEqual(f.imports,['settings.js']);assert.equal(f.listeners.length,1);assert.deepEqual(f.calls,[]);
  });
  await test('shared opener preserves explicit popup settings and exact tab identity',async()=>{
    const f=fixture(),options={retentionMode:'KEEP_NEWEST',keepCount:75,batchSize:3,pauseMs:2000,maxBatches:2,minimumAgeDays:10};
    await f.context.LCLTSpaceShortcut.open(tab,options,details=>f.context.browser.scripting.executeScript(details));
    checkInjection(f.calls,tab,options);
  });
  for(const url of [tab.url,tab.url+'&entry_point=settings',tab.url+'#main',tab.url+'&entry_point=settings#main'])
    await test('shared opener accepts only a supported exact All route '+url,async()=>{
      const f=fixture(),target={id:7,url};await f.context.LCLTSpaceShortcut.open(target,{},details=>f.context.browser.scripting.executeScript(details));
      checkInjection(f.calls,target,{});
    });
  for(const target of [undefined,null,{}, {id:'31',url:tab.url},{id:-1,url:tab.url},{id:1.5,url:tab.url},{id:NaN,url:tab.url},
    {id:31},{id:31,url:'https://chatgpt.com/space'},{id:31,url:'https://chatgpt.com/space/files'},
    {id:31,url:'https://chatgpt.com/library?tab=all'},{id:31,url:tab.url+'&category=documents'},
    {id:31,url:tab.url+'&deleted=true'},{id:31,url:tab.url+'&tab=all'},
    {id:31,url:'https://chatgpt.com/space?tab=shared'},{id:31,url:'https://other.example/space?tab=all'}])
    await test('unsupported or unavailable shortcut target cannot inject case '+cases,async()=>{
      const f=fixture();await assert.rejects(f.context.LCLTSpaceShortcut.open(target,{},details=>f.context.browser.scripting.executeScript(details)));
      assert.equal(f.calls.length,0);
    });
  await test('an unrelated command causes no tab lookup, injection or settings access',async()=>{
    const f=fixture({worker:true});await f.listeners[0]('unrelated-command',tab);assert.equal(f.calls.length,0);
  });
  await test('Safari supplied tab opens only the panel with production default options',async()=>{
    const f=fixture({worker:true}),result=f.listeners[0](command,tab);
    assert.equal(typeof result?.then,'function');await result;checkInjection(f.calls,tab,{});
  });
  for(const target of [undefined,null,{id:31},{id:31,url:tab.url+'&category=documents'}])
    await test('missing or unsupported Safari event tab never falls back to another tab case '+cases,async()=>{
      const f=fixture({worker:true});await f.listeners[0](command,target);assert.equal(f.calls.length,0);
    });
  await test('the provided popup injection wrapper is used instead of the worker browser API',async()=>{
    const f=fixture(),calls=[];f.context.browser.scripting.executeScript=()=>{throw Error('Wrong injection wrapper.');};
    await f.context.LCLTSpaceShortcut.open(tab,{},async details=>{calls.push(details);});checkInjection(calls,tab,{});assert.equal(f.calls.length,0);
  });
  await test('a failed source injection prevents the panel-start injection',async()=>{
    const f=fixture({failInjection:1});
    await assert.rejects(f.context.LCLTSpaceShortcut.open(tab,{},details=>f.context.browser.scripting.executeScript(details)));
    assert.equal(f.calls.length,1);
  });
  await test('worker source-loading failure settles once without automatic retry',async()=>{
    const f=fixture({worker:true,failInjection:1});await f.listeners[0](command,tab);assert.equal(f.calls.length,1);
  });
  await test('the injected function calls only the existing panel opener and returns its result',async()=>{
    const f=fixture({worker:true});await f.listeners[0](command,tab);let starts=0;
    const options={keepCount:50},page=vm.createContext({cleanupOptions:options,LocalChatGPTSpaceSweep:{start(value){starts++;assert.equal(value,options);return {opened:true};},run(){throw Error('Opening the panel must not start cleanup.');}}});
    const result=vm.runInContext('('+f.calls[1].func.toString()+')(cleanupOptions)',page);
    assert.equal(starts,1);assert.deepEqual(plain(result),{opened:true});
    assert.throws(()=>vm.runInContext('('+f.calls[1].func.toString()+')({})',vm.createContext({})),/could not be loaded/);
  });
  console.log(`PASS: ${cases} shared panel and Safari shortcut cases; no browser, network or file deletion`);
})().catch(error=>{console.error(error);process.exitCode=1;});
