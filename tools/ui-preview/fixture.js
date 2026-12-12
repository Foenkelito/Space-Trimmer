'use strict';

// This file is outside extension/ and is never packaged. All records are
// synthetic; the preview server's CSP also blocks every network connection.
(() => {
  const database={};
  const storage={
    async get(keys){return Object.fromEntries((Array.isArray(keys)?keys:[keys]).filter(key=>key in database).map(key=>[key,database[key]]));},
    async set(values){Object.assign(database,JSON.parse(JSON.stringify(values)));},
    async remove(key){delete database[key];}
  };
  const browser={storage:{local:storage},runtime:{},tabs:{async query(){return[{id:1,url:'https://chatgpt.com/space?tab=all'}];}},scripting:{async executeScript(){return[{result:{opened:true}}];}}};
  window.browser=browser;
  const names=['Brand exploration.sketch','Launch brief.pdf','Research notes.md','Product roadmap.xlsx','Prototype export.zip','Sprint retrospective.docx','Homepage copy.md','Quarterly planning.pdf','Design system.fig','Workshop notes.txt'];
  const now=Date.now();
  const records=new Map(Array.from({length:1248},(_,index)=>{
    const id='libfile_'+(index+1).toString(16).padStart(32,'0');
    const date=now-(1248-index)*3600000;
    return[id,{id,name:names[index%names.length].replace('.',index>=names.length?` ${Math.floor(index/names.length)+1}.`:'.'),
      type:'file',owned:true,supported:true,sizeBytes:2048+index*31,createdAtMs:date,modifiedAtMs:date,activityAtMs:date}];
  }));
  const scopeKey='synthetic-preview-owned-files';
  const deferredAccountKey='a'.repeat(64);
  const coverage={complete:true,canCleanAll:true,unsupportedCount:0,unsupportedRecords:[]};
  const client={
    async inventory({onProgress}={}){
      onProgress?.({uniqueFileCount:records.size,pages:13});
      const list=[...records.values()];
      return{records:list,witness:{terminal:true,nextCursor:null,scopeKey,pages:[{requestCursor:null,nextCursor:null,terminal:true,ids:list.map(record=>record.id)}]},coverage,deferredAccountKey};
    },
    async refreshIds(ids){const list=ids.filter(id=>records.has(id)).map(id=>records.get(id));return{records:list,witness:{kind:'TARGETED_ID_REFRESH',complete:true,scopeKey,requestedIds:ids,observedIds:list.map(record=>record.id),missingIds:ids.filter(id=>!records.has(id))},coverage,deferredAccountKey};},
    async trashBatch(list){list.forEach(record=>records.delete(record.id));return{succeededIds:list.map(record=>record.id),failedIds:[],unknownIds:[]};},
    dispose(){}
  };
  window.spaceTrimmerPreviewEnvironment={location:{href:'https://chatgpt.com/space?tab=all'},browser,crypto:window.crypto,navigator:window.navigator,LCLTSpaceAPI:{createClient:()=>client}};
  // Open the shadow only in this isolated, synthetic fixture so browser-based
  // accessibility and layout inspection can reach the actual rendered controls.
  if(new URL(document.currentScript.src).searchParams.get('surface')==='panel'){
    Object.defineProperties(window.spaceTrimmerPreviewEnvironment,{
      innerWidth:{get:()=>window.innerWidth},innerHeight:{get:()=>window.innerHeight},
      addEventListener:{value:window.addEventListener.bind(window)},
      requestAnimationFrame:{value:window.requestAnimationFrame.bind(window)}
    });
    const attach=Element.prototype.attachShadow;
    Element.prototype.attachShadow=function(options){return attach.call(this,{...options,mode:'open'});};
  }
})();
