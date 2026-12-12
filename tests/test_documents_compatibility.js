'use strict';
// Executes the shipped functions; DOM doubles represent observed page controls.
// No browser session, network request or user file is involved.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const root = path.resolve(__dirname, '..');
const scanner = fs.readFileSync(path.join(root, 'extension/scanner.js'), 'utf8');
const popup = fs.readFileSync(path.join(root, 'extension/popup.js'), 'utf8');
let cases = 0;
function test(name, f) { f(); cases++; }
function sourceFunction(source, name) {
  const match = source.match(new RegExp('^  (?:async )?function ' + name + '\\([^]*?^  }', 'm'));
  assert.ok(match, 'Missing shipped function: ' + name);
  return match[0];
}
const ctx = vm.createContext({ URL, console });
vm.runInContext(fs.readFileSync(path.join(root, 'extension/settings.js'), 'utf8'), ctx);
vm.runInContext(fs.readFileSync(path.join(root, 'extension/space_policy.js'), 'utf8'), ctx);
vm.runInContext("const settingsApi = LCLTSettings; const USER_SETTINGS = settingsApi.DEFAULTS; const PAGE_SCOPE = 'documents';", ctx);
vm.runInContext(scanner.match(/  const CONFIG = Object.freeze\(\{[^]*?^  \}\);/m)[0], ctx);
for (const name of ['validateRoute','validateDocumentsView','activeSearchValues','normalizeSpace',
  'getSortEvidence','getSelectionBridge','isNativeItemId','isRowSelected','parseRow','parseBatchRow',
  'setRowSelection','invokeNativeDelete','confirmationInspection','clickNativeConfirmation']) {
  vm.runInContext(sourceFunction(scanner, name), ctx);
}
vm.runInContext(sourceFunction(popup, 'validateLibraryUrl'), ctx);
const base = 'https://chatgpt.com/library?tab=all&category=documents';
const accepted = ['https://chatgpt.com/library?tab=all', base, base+'#main', 'https://chatgpt.com/library?category=documents&tab=all',
  'https://chatgpt.com:443/library?tab=all&category=documents'];
const rejected = ['', 'garbage', 'http://chatgpt.com/library?tab=all&category=documents',
  'https://chatgpt.com.evil.test/library?tab=all&category=documents',
  'https://user@chatgpt.com/library?tab=all&category=documents',
  'https://chatgpt.com:444/library?tab=all&category=documents',
  'https://chatgpt.com/library/extra?tab=all&category=documents',
  'https://chatgpt.com/library?tab=files',
  'https://chatgpt.com/library?category=documents',
  'https://chatgpt.com/library?tab=all&category=images',
  'https://chatgpt.com/library?tab=trash&category=documents',
  base+'&category=images', base+'&category=documents', base+'&tab=all',
  base+'&search=foo', base+'&folder=123', base+'&sort=name', base+'#trash'];
for (const u of accepted) test('accept exact Documents route', () => assert.equal(ctx.validateLibraryUrl(u), true));
for (const u of rejected) test('reject other or ambiguous scope', () => assert.equal(ctx.validateLibraryUrl(u), false));
const spaceBase = 'https://chatgpt.com/space?tab=all';
const spaceAccepted = [spaceBase, spaceBase+'#main', spaceBase+'&category=documents',
  spaceBase+'&entry_point=settings', spaceBase+'&entry_point=settings&category=documents',
  'https://chatgpt.com/space?category=documents&tab=all', 'https://chatgpt.com:443/space?tab=all'];
const spaceRejected = [base, '', 'garbage', 'http://chatgpt.com/space?tab=all',
  'https://chatgpt.com.evil.test/space?tab=all', 'https://user@chatgpt.com/space?tab=all',
  'https://chatgpt.com:444/space?tab=all', 'https://chatgpt.com/space/folder?tab=all',
  'https://chatgpt.com/space?tab=suggested', 'https://chatgpt.com/space?tab=shared',
  'https://chatgpt.com/space?category=documents', spaceBase+'&category=images',
  spaceBase+'&tab=all', spaceBase+'&category=documents&category=documents',
  spaceBase+'&search=foo', spaceBase+'&folder=123', spaceBase+'&sort=name', spaceBase+'#trash',
  spaceBase+'&entry_point=other', spaceBase+'&entry_point=settings&entry_point=settings'];
for (const u of spaceAccepted) test('accept exact Space Your items route', () => assert.ok(ctx.LCLTSettings.spaceScopeForUrl(u)));
for (const u of spaceRejected) test('reject other or ambiguous Space scope', () => assert.equal(ctx.LCLTSettings.spaceScopeForUrl(u), null));
for (const u of spaceAccepted) test('Space cannot enter legacy scanner route', () => assert.equal(ctx.validateLibraryUrl(u), false));
test('Space Documents is distinct from all files', () => assert.equal(ctx.LCLTSettings.spaceScopeForUrl(spaceBase+'&category=documents'), 'documents'));
const spaceInjections = [];
const spaceWrites = [];
let spaceStored = {};
const spacePopup = vm.createContext({settingsApi: ctx.LCLTSettings, LCLTSettings:ctx.LCLTSettings, spacePolicy: ctx.LCLTSpacePolicy,
  currentSpaceScope:'all', storageSet:async value=>{spaceWrites.push(value);},storageGet:async()=>spaceStored,
  executeScript: async details => { spaceInjections.push(details); }});
vm.runInContext(fs.readFileSync(path.join(root,'extension/shortcut.js'),'utf8'),spacePopup);
for (const name of ['normalizeSpaceSettings','spaceLaunchOptions','openSpacePanel','persistSpaceSettings','readStoredSpaceSettings']) vm.runInContext(sourceFunction(popup, name), spacePopup);
test('Space cleanup has independent keep-newest defaults', () => assert.deepEqual(JSON.parse(JSON.stringify(spacePopup.spaceLaunchOptions('OPEN_ONLY'))),
  {retentionMode:'KEEP_NEWEST',keepCount:50,batchSize:5,pauseMs:1000,maxBatches:1,minimumAgeDays:7}));
test('Space age mode is explicit and separate from the keep policy',()=>assert.equal(spacePopup.normalizeSpaceSettings({retentionMode:'AGE_DAYS'}).retentionMode,'AGE_DAYS'));
test('unknown Space retention mode is rejected',()=>assert.throws(()=>spacePopup.normalizeSpaceSettings({retentionMode:'REPEAT'})));
test('Space keep count is validated by the shared policy',()=>assert.throws(()=>spacePopup.normalizeSpaceSettings({keepCount:0})));
for (const action of ['START_CONFIGURED','REPEAT','ONE','',null]) test('Space rejects automatic launch authority', () => assert.throws(()=>spacePopup.spaceLaunchOptions(action)));
let documents = true, list = true, search = '', sort = 'newest', foreignRows = [];
let searchInputs = null;
const documentChip={getAttribute:()=> 'Clear Documents filter'};
function sortControls(){
  if(sort==='missing')return [];
  return ['Name','Modified','Size'].map(name=>({textContent:name,
    getAttribute:k=>k==='aria-pressed'?String(sort==='name'?name==='Name':sort!=='none'&&name==='Modified'):null,
    querySelector:()=>({classList:{contains:()=>sort==='newest'},querySelector:()=>({getAttribute:()=>sort==='unknown'?'#unknown':'/cdn/assets/sprites-core-c62f0d15.svg#75ee4d'})})}));
}
ctx.location = { href: base };
ctx.document = {
  querySelector(s) {
    if (s === 'button[aria-label="Clear Documents filter"]') return documents ? documentChip : null;
    if (s === 'button[aria-label="List view"][aria-pressed="true"]') return list ? {} : null;
    throw new Error('Unexpected selector: '+s);
  },
  querySelectorAll(s) {
    if (s.startsWith('input[type="search"]')) return searchInputs ?? [{type:'text',value:search}];
    if(s==='[data-page-table-selection-id][aria-selected="true"]')return foreignRows;
    if(s==='button[aria-label]')return documents?[documentChip]:[];
    if(s.startsWith('[data-page-table-list-header='))return sortControls();
    throw new Error('Unexpected selector: '+s);
  }
};
test('observed Documents chip + List view pass', () => ctx.validateDocumentsView());
test('other route stops scanner', () => { ctx.location.href=base.replace('documents','images'); assert.throws(()=>ctx.validateRoute()); ctx.location.href=base; });
test('missing Documents chip stops', () => { documents=false; assert.throws(()=>ctx.validateDocumentsView()); documents=true; });
test('Grid view stops', () => { list=false; assert.throws(()=>ctx.validateDocumentsView()); list=true; });
test('active search stops scanner', () => { search='a file'; assert.throws(()=>ctx.validateRoute()); search=''; });
test('whitespace-only search is empty', () => { search='  '; ctx.validateDocumentsView(); search=''; });
function withSearchInputs(inputs, run) {
  searchInputs=inputs;
  try { run(); } finally { searchInputs=null; }
}
const observedCheckbox={type:'checkbox',value:'on',ariaLabel:'Select 02_SOURCE_OWNER_BOUNDARY_AND_SEARCH_ACCOUNTING.txt'};
test('observed SEARCH filename checkbox does not trigger the search guard',()=>withSearchInputs([
  {type:'text',value:'',ariaLabel:'Search library'},observedCheckbox
],()=>{assert.equal(ctx.activeSearchValues().length,0);ctx.validateDocumentsView();}));
for(const type of ['checkbox','radio','hidden','button','submit','file','number'])
  test('non-text search-labelled input is not a query: '+type,()=>withSearchInputs([{type,value:'on'}],()=>assert.equal(ctx.activeSearchValues().length,0)));
for(const type of ['text','search']) {
  test('real nonempty query still blocks with checkbox present: '+type,()=>withSearchInputs([
    observedCheckbox,{type,value:' real query '}
  ],()=>{assert.deepEqual(Array.from(ctx.activeSearchValues()),['real query']);assert.throws(()=>ctx.validateRoute(),/Clear Library search/);}));
  test('real query is not ignored merely because its field is hidden: '+type,()=>withSearchInputs([
    {type,value:'real query',hidden:true}
  ],()=>assert.throws(()=>ctx.validateRoute(),/Clear Library search/)));
}
test('empty search and text inputs remain accepted',()=>withSearchInputs([{type:'search',value:'  '},{type:'text',value:''}],()=>ctx.validateDocumentsView()));
for(const wrong of ['oldest','name','none','unknown'])test('reject wrong or unverified Modified sort',()=>{sort=wrong;assert.throws(()=>ctx.validateDocumentsView());sort='newest';});
test('missing header blocks new selection',()=>{sort='missing';assert.throws(()=>ctx.validateDocumentsView());sort='newest';});
test('folder selection stops even though it is not a libfile',()=>{foreignRows=[{getAttribute:()=> 'folder_fixture'}];assert.throws(()=>ctx.validateRoute());foreignRows=[];});
const allCtx=vm.createContext({URL,console,settingsApi:ctx.LCLTSettings,CONFIG:{libraryScope:'all',nativeIdPrefix:'libfile_'},document:ctx.document,location:{href:'https://chatgpt.com/library?tab=all'}});
for(const name of ['normalizeSpace','isNativeItemId','getSortEvidence','activeSearchValues','validateRoute','validateDocumentsView'])vm.runInContext(sourceFunction(scanner,name),allCtx);
test('All scope includes no category and no filter',()=>{documents=false;allCtx.validateDocumentsView();documents=true;});
test('All scope rejects leftover Documents chip',()=>assert.throws(()=>allCtx.validateDocumentsView()));
test('All scope cannot reuse a Documents scope snapshot',()=>{allCtx.location.href=base;assert.throws(()=>allCtx.validateRoute());allCtx.location.href='https://chatgpt.com/library?tab=all';});
const api=ctx.LCLTSettings;
const makeLaunch=(scope)=>({schema:api.LAUNCH_SCHEMA,libraryScope:scope,launchedAt:new Date().toISOString(),launchAction:'START_CONFIGURED',settings:{autoStartMode:'REPEAT'},declarations:{scopeConfirmed:true,newestFirstConfirmed:true,stableTableAndNoSelectionConfirmed:true},destructiveArmed:true,confirmationPhrase:api.confirmationPhrase(api.DEFAULTS,scope),nonce:'1234567890abcdef'});
test('All has a distinct FILES confirmation phrase',()=>assert.equal(api.confirmationPhrase(api.DEFAULTS,'all'),'DELETE OLDER FILES KEEP 50'));
for(const scope of ['all','documents'])test('exact scoped auto authorization works',()=>assert.equal(api.normalizeLaunchPayload(makeLaunch(scope)).autoStartAuthorized,true));
test('Documents phrase does not authorize All',()=>{const p=makeLaunch('all');p.confirmationPhrase='DELETE OLDER DOCUMENTS KEEP 50';assert.equal(api.normalizeLaunchPayload(p).autoStartAuthorized,false);});
test('legacy unscoped payload cannot authorize All',()=>{const p=makeLaunch('all');delete p.libraryScope;assert.equal(api.normalizeLaunchPayload(p),null);});
test('scope declaration cannot be inferred from old Documents field',()=>{const p=makeLaunch('all');delete p.declarations.scopeConfirmed;p.declarations.documentsFilterConfirmed=true;assert.equal(api.normalizeLaunchPayload(p).autoStartAuthorized,false);});
const rowId = 'libfile_fixture_one';
function row(id=rowId, bridgeId='artifact-checkbox-bridge-'+rowId) {
  const bridge = {getAttribute:k=>k==='data-testid'?bridgeId:null};
  const name = {getAttribute:k=>k==='aria-label'?'example.txt':null};
  return {getAttribute:k=>({'data-page-table-selection-id':id,'aria-selected':'false'}[k]||null),
    querySelectorAll:s=>s==='button[data-testid]'?[bridge]:s==='button[aria-label]'?[name]:[],
    isConnected:true};
}
test('observed row still parses exact identity and name', () => {
  const record=ctx.parseRow(row());assert.equal(record.kind,'file');assert.equal(record.itemId,rowId);assert.equal(record.filename,'example.txt');
});
test('selection uses exact row-bound bridge', () => assert.ok(ctx.getSelectionBridge(row(),rowId)));
test('wrong bridge cannot authorize a row', () => assert.equal(ctx.parseBatchRow(row(rowId,'artifact-checkbox-bridge-libfile_other')).kind,'ambiguous'));
test('non-file row is excluded', () => assert.equal(ctx.parseRow(row('folder_fixture')).kind,'skip'));
let clicked=0;
const button=(testId=null)=>({getAttribute:k=>k==='data-testid'?testId:null,click(){clicked++;}});
let dialogs=[];
ctx.visibleDeleteDialogs=()=>dialogs;
ctx.dialogControlRecords=d=>d.controls;
ctx.visibleRect=()=>null;
function dialog(text, labels=['Delete'], testId=null) {
  return {innerText:text,textContent:text,tagName:'DIV',getAttribute:k=>k==='role'?'dialog':null,
    querySelector:s=>s.startsWith('h1')?{textContent:text.split('?')[0]+'?'}:null,
    controls:labels.map(label=>({label,control:button(testId),associationMode:'dialog-descendant'}))};
}
test('soft-delete confirmation accepted',()=>{dialogs=[dialog('Delete files? Move to Recently deleted.')];assert.equal(ctx.confirmationInspection().kind,'READY');});
test('count-labelled soft-delete confirmation accepted',()=>{dialogs=[dialog('Delete 10 documents? Move to Recently deleted.',['Delete 10 documents'])];assert.equal(ctx.confirmationInspection().kind,'READY');});
test('unestablished delete semantics cannot confirm',()=>{dialogs=[dialog('Delete files?')];assert.notEqual(ctx.confirmationInspection().kind,'READY');});
test('permanent control cannot confirm',()=>{dialogs=[dialog('Delete from Recently deleted?',['Delete','Delete permanently'])];assert.notEqual(ctx.confirmationInspection().kind,'READY');});
test('bounded retry classification retained',()=>{dialogs=[dialog('Delete failed. Recently deleted.',['Try again'])];assert.equal(ctx.confirmationInspection().kind,'RETRY_READY');});
test('ambiguous confirmation stops',()=>{dialogs=[dialog('Delete? Recently deleted.'),dialog('Delete? Recently deleted.')];assert.throws(()=>ctx.confirmationInspection());});
test('unchanged associated control may click',()=>{dialogs=[dialog('Delete? Recently deleted.')];const inspection=ctx.confirmationInspection();ctx.clickNativeConfirmation(inspection);assert.equal(clicked,1);});
test('replaced control cannot click',()=>{dialogs=[dialog('Delete? Recently deleted.')];const old=ctx.confirmationInspection();dialogs=[dialog('Delete? Recently deleted.')];assert.throws(()=>ctx.clickNativeConfirmation(old));assert.equal(clicked,1);});
test('route change before confirmation cannot click',()=>{const old=ctx.confirmationInspection();ctx.location.href=base.replace('documents','images');assert.throws(()=>ctx.clickNativeConfirmation(old));ctx.location.href=base;assert.equal(clicked,1);});
// Observed September 2026 native dialog: exact recall button plus recoverability.
const recallId='confirm-delete-recall-file-button';
const trashText='Delete 100 files? These files will be moved to Trash and permanently deleted after 30 days.';
test('observed Trash confirmation is recognized',()=>{dialogs=[dialog(trashText,['Cancel','Delete'],recallId)];const r=ctx.confirmationInspection();assert.equal(r.kind,'READY');assert.equal(r.evidence.dataTestId,recallId);assert.equal(r.evidence.containsRecoverableTrashText,true);assert.equal(r.evidence.containsRecentlyDeletedText,false);});
test('diagnostics retain the native count and busy state without full dialog text',()=>{
  dialogs=[dialog(trashText,['Cancel','Delete'],recallId)];
  let d=ctx.confirmationInspection().diagnostics[0];assert.equal(d.deleteHeadingCount,100);assert.equal(d.busy,false);
  const query=dialogs[0].querySelector;dialogs[0].querySelector=s=>s.startsWith('h1')?query(s):{};
  d=ctx.confirmationInspection().diagnostics[0];assert.equal(d.busy,true);
});
test('single-file Trash confirmation is recognized',()=>{dialogs=[dialog('Delete file? This file will be moved to Trash and permanently deleted after 30 days.',['Delete'],recallId)];assert.equal(ctx.confirmationInspection().kind,'READY');});
test('Trash with a generic Delete button remains blocked',()=>{dialogs=[dialog(trashText)];assert.equal(ctx.confirmationInspection().kind,'PENDING');});
test('wrong native confirmation test ID remains blocked',()=>{dialogs=[dialog(trashText,['Delete'],'confirm-delete-permanent-file-button')];assert.equal(ctx.confirmationInspection().kind,'PENDING');});
for(const text of ['Delete 100 files?','Empty Trash?','These files will be permanently deleted now.','Move files to Trash?','Files in Trash are permanently deleted after 30 days.','These files will be moved to Trash and permanently deleted after 3 days.'])
  test('recall test ID alone cannot establish recoverability',()=>{dialogs=[dialog(text,['Delete'],recallId)];assert.equal(ctx.confirmationInspection().kind,'PENDING');});
for(const label of ['Delete permanently','Empty trash'])test('permanent action in Trash dialog blocks confirmation',()=>{dialogs=[dialog(trashText,['Delete',label],recallId)];assert.equal(ctx.confirmationInspection().kind,'PENDING');});
test('two associated recall confirmations are ambiguous',()=>{dialogs=[dialog(trashText,['Delete','Delete'],recallId)];assert.throws(()=>ctx.confirmationInspection());});
test('Trash retry retains explicit recoverability evidence',()=>{dialogs=[dialog(trashText,['Try again'])];const r=ctx.confirmationInspection();assert.equal(r.kind,'RETRY_READY');assert.equal(r.evidence.containsRecoverableTrashText,true);assert.equal(r.evidence.containsRecentlyDeletedText,false);});
test('freshly checked recall control is invoked once',()=>{dialogs=[dialog(trashText,['Delete'],recallId)];const r=ctx.confirmationInspection();const before=clicked;ctx.clickNativeConfirmation(r);assert.equal(clicked,before+1);});
test('changed Trash semantics before invocation stop without a click',()=>{dialogs=[dialog(trashText,['Delete'],recallId)];const old=ctx.confirmationInspection();dialogs[0].innerText='These files will be permanently deleted now.';const before=clicked;assert.throws(()=>ctx.clickNativeConfirmation(old));assert.equal(clicked,before);});
test('replaced recall control stops without a click',()=>{dialogs=[dialog(trashText,['Delete'],recallId)];const old=ctx.confirmationInspection();dialogs=[dialog(trashText,['Delete'],recallId)];const before=clicked;assert.throws(()=>ctx.clickNativeConfirmation(old));assert.equal(clicked,before);});
// Actual shipped toolbar matching against the observed floating selection group.
class ToolbarElement {
  constructor(label, options={}) { this.textContent=label; this.innerText=label; this.tagName='BUTTON'; Object.assign(this,options); }
  getAttribute(k) { return k==='aria-disabled'&&this.ariaDisabled?'true':null; }
  getClientRects() { return this.detached?[]:[{}]; }
}
let toolbarGroups=[];
const toolbarCtx=vm.createContext({
  CONFIG:{toolbarTestId:'page-table-toolbar-shell',floatingToolbarTestId:'artifacts-surface-floating-selection-controls'},
  HTMLElement:ToolbarElement,HTMLInputElement:class {},
  getComputedStyle:e=>({display:e.hidden?'none':'block',visibility:'visible',opacity:'1'}),
  document:{querySelectorAll:selector=>toolbarGroups.filter(g=>selector.includes(`[data-testid="${g.id}"]`))},
  labelledByText:()=>''
});
for(const name of ['normalizeSpace','accessibleName','isVisibleEnabledControl','nativeToolbarControls','findUniqueToolbarDeleteControl','findDeleteControlEvidence'])
  vm.runInContext(sourceFunction(scanner,name),toolbarCtx);
const group=(id,controls)=>({id,querySelectorAll:()=>controls,getAttribute:k=>k==='data-testid'?id:null});
const floating='artifacts-surface-floating-selection-controls';
test('observed floating bulk Delete is recognized',()=>{const b=new ToolbarElement('Delete');toolbarGroups=[group(floating,[b])];assert.equal(toolbarCtx.findUniqueToolbarDeleteControl().toolbarDeleteButton,b);});
test('legacy native toolbar remains supported',()=>{toolbarGroups=[group('page-table-toolbar-shell',[new ToolbarElement('Delete')])];assert.equal(toolbarCtx.findUniqueToolbarDeleteControl().evidence.toolbarTestId,'page-table-toolbar-shell');});
test('unrelated Delete outside supported toolbars is excluded',()=>{toolbarGroups=[group('unrelated-dialog',[new ToolbarElement('Delete')])];assert.equal(toolbarCtx.findUniqueToolbarDeleteControl(),null);});
for(const options of [{disabled:true},{ariaDisabled:true},{hidden:true},{detached:true}])test('unavailable floating Delete is excluded',()=>{toolbarGroups=[group(floating,[new ToolbarElement('Delete',options)])];assert.equal(toolbarCtx.findUniqueToolbarDeleteControl(),null);});
test('permanent Delete label cannot match bulk Delete',()=>{toolbarGroups=[group(floating,[new ToolbarElement('Delete permanently')])];assert.equal(toolbarCtx.findUniqueToolbarDeleteControl(),null);});
test('multiple distinct native Delete controls stop',()=>{toolbarGroups=[group(floating,[new ToolbarElement('Delete')]),group('page-table-toolbar-shell',[new ToolbarElement('Delete')])];assert.throws(()=>toolbarCtx.findUniqueToolbarDeleteControl());});
test('nested supported containers do not double-count the same control',()=>{const b=new ToolbarElement('Delete');toolbarGroups=[group('page-table-toolbar-shell',[b]),group(floating,[b])];assert.equal(toolbarCtx.findUniqueToolbarDeleteControl().toolbarDeleteButton,b);});
test('evidence identifies the observed floating toolbar',()=>{toolbarGroups=[group(floating,[new ToolbarElement('Delete')])];assert.equal(toolbarCtx.findDeleteControlEvidence()[0].toolbarTestId,floating);});
(async()=>{
  await spacePopup.openSpacePanel({id:17,url:spaceBase},'OPEN_ONLY');
  assert.equal(spaceInjections.length,2);
  assert.equal(spaceInjections[0].target.tabId,17);
  assert.deepEqual(Array.from(spaceInjections[0].files),['space_policy.js','space_api.js','space_sweep.js']);
  assert.deepEqual(JSON.parse(JSON.stringify(spaceInjections[1].args)),[{retentionMode:'KEEP_NEWEST',keepCount:50,batchSize:5,pauseMs:1000,maxBatches:1,minimumAgeDays:7}]);
  cases++;
  await spacePopup.openSpacePanel({id:17,url:spaceBase+'&category=documents'},'OPEN_ONLY',{retentionMode:'AGE_DAYS',batchSize:100});
  assert.deepEqual(Array.from(spaceInjections[2].files),['space.js']);
  assert.deepEqual(JSON.parse(JSON.stringify(spaceInjections[3].args)),[{ageDays:7,batchLimit:5}]);
  cases++;
  const priorSpaceInjections=spaceInjections.length;
  await assert.rejects(spacePopup.openSpacePanel({id:17,url:spaceBase},'START_CONFIGURED')); cases++;
  await assert.rejects(spacePopup.openSpacePanel({id:17,url:spaceBase.replace('tab=all','tab=shared')},'OPEN_ONLY')); cases++;
  await assert.rejects(spacePopup.openSpacePanel({id:17,url:spaceBase+'&category=documents'},'OPEN_ONLY')); cases++;
  await assert.rejects(spacePopup.openSpacePanel({id:17,url:spaceBase},'OPEN_ONLY',{retentionMode:'AGE_DAYS'})); cases++;
  assert.equal(spaceInjections.length,priorSpaceInjections);
  await spacePopup.persistSpaceSettings({retentionMode:'KEEP_NEWEST',keepCount:75,batchSize:10,pauseMs:2000,maxBatches:3});
  assert.deepEqual(Object.keys(spaceWrites[0]),['spaceSweepSettings.v1']);
  assert.equal(spaceWrites[0]['spaceSweepSettings.v1'].keepCount,75); cases++;
  spacePopup.currentSpaceScope='documents';
  assert.equal((await spacePopup.readStoredSpaceSettings()).retentionMode,'AGE_DAYS'); cases++;
  spacePopup.currentSpaceScope='all';
  assert.equal((await spacePopup.readStoredSpaceSettings()).retentionMode,'KEEP_NEWEST'); cases++;
  spaceStored={'spaceSweepSettings.v1':{retentionMode:'KEEP_NEWEST',keepCount:123,batchSize:15,pauseMs:500,maxBatches:0}};
  const previousSettings=await spacePopup.readStoredSpaceSettings();
  assert.equal(previousSettings.keepCount,123);
  assert.equal(previousSettings.maxBatches,0);
  assert.equal(previousSettings.minimumAgeDays,7);
  assert.equal(spacePopup.normalizeSpaceSettings({minimumAgeDays:0}).minimumAgeDays,0); cases++;
  assert.ok(!('launchAction' in spaceWrites[0]['spaceSweepSettings.v1'])); cases++;
  const beforeInvalidActions=clicked;
  search='changed during run';
  await assert.rejects(ctx.setRowSelection(row(),true)); cases++;
  await assert.rejects(ctx.invokeNativeDelete([rowId],1)); cases++;
  search=''; list=false;
  await assert.rejects(ctx.setRowSelection(row(),true)); cases++;
  await assert.rejects(ctx.invokeNativeDelete([rowId],1)); cases++;
  assert.equal(clicked,beforeInvalidActions);
  cases += await require('./row_reacquisition_cases.js')(scanner, sourceFunction);
  cases += await require('./unattended_recovery_cases.js')(scanner, sourceFunction);
  cases += await require('./move_recovery_cases.js')(scanner, sourceFunction);
  cases += await require('./journal_rotation_cases.js')();
  cases += await require('./listing_recovery_cases.js')(scanner, sourceFunction);
  cases += await require('./prepared_selection_cases.js')(scanner, sourceFunction);
  console.log(`PASS: ${cases} executable JavaScript compatibility cases; user Library untouched`);
})().catch(e=>{console.error(e);process.exitCode=1;});
