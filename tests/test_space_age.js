'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const context = vm.createContext({ URL, Date, console, getComputedStyle: () => ({ display: 'block', visibility: 'visible', opacity: '1' }) });
vm.runInContext(fs.readFileSync(path.join(__dirname, '../extension/space.js'), 'utf8'), context);
const api = context.LocalChatGPTSpaceTrimmer;
let cases = 0;
function test(name, run) { try { run(); cases++; } catch (error) { error.message = name + ': ' + error.message; throw error; } }
const now = new Date(2026, 9, 25, 15, 30).getTime();
const cutoff = now - 7 * 24 * 60 * 60 * 1000;
const eligible = (label, hints = []) => api.ageEligibility(api.parseDateEvidence(label, now, hints), cutoff).eligible;
for (const url of ['https://chatgpt.com/space?tab=all', 'https://chatgpt.com/space?category=documents&tab=all', 'https://chatgpt.com/space?tab=all#main'])
  test('supported route ' + url, () => assert.ok(api.scopeForUrl(url)));
for (const url of ['', 'https://chatgpt.com/library?tab=all', 'https://chatgpt.com/space', 'http://chatgpt.com/space?tab=all',
  'https://chatgpt.com.evil.test/space?tab=all', 'https://u@chatgpt.com/space?tab=all', 'https://chatgpt.com:444/space?tab=all',
  'https://chatgpt.com/space?tab=shared', 'https://chatgpt.com/space?tab=all&category=images', 'https://chatgpt.com/space?tab=all&folder=anything',
  'https://chatgpt.com/space?tab=all&tab=all', 'https://chatgpt.com/space?tab=all&category=documents&category=documents', 'https://chatgpt.com/space?tab=all#trash'])
  test('unsupported route ' + url, () => assert.equal(api.scopeForUrl(url), null));
test('displayed older month/day eligible using current year', () => assert.equal(eligible('Oct 13'), true));
test('explicit year eligible', () => assert.equal(eligible('October 13, 2025'), true));
test('ISO calendar day eligible', () => assert.equal(eligible('2026-10-13'), true));
test('whole boundary day protected', () => assert.equal(eligible('Oct 18'), false));
test('prior day eligible', () => assert.equal(eligible('Oct 17'), true));
for (const label of ['Yesterday', 'Today', '10:43 PM', '1w', '7 days ago', 'Feb 30', 'Oct 32', 'Oct 26', 'Dec 2', '', '13/10/2026', 'Something 13'])
  test('recent ambiguous future or invalid stays protected: ' + label, () => assert.equal(eligible(label), false));
test('strict exact cutoff protected', () => assert.equal(eligible('Oct 18', [new Date(cutoff).toISOString()]), false));
test('exact cutoff minus1ms eligible', () => assert.equal(eligible('Oct 18', [new Date(cutoff - 1).toISOString()]), true));
test('exact cutoff plus1ms protected', () => assert.equal(eligible('Oct 18', [new Date(cutoff + 1).toISOString()]), false));
test('conflicting exact hints protected', () => assert.equal(eligible('Oct 13', ['2026-10-13T12:00:00Z', '2026-10-14T12:00:00Z']), false));
test('invalid exact calendar cannot normalize to another day', () => assert.equal(eligible('', ['2026-02-30T12:00:00Z']), false));
test('invalid exact evidence cannot fall back to older displayed text', () => assert.equal(eligible('Oct 13', ['2026-02-30T12:00:00Z']), false));
test('future exact evidence cannot fall back to older displayed text', () => assert.equal(eligible('Oct 13', ['2026-12-30T12:00:00Z']), false));
test('missing timezone is not exact evidence', () => assert.equal(eligible('', ['2026-10-13T12:00:00']), false));
test('missing timezone cannot fall back to old display', () => assert.equal(eligible('Oct 13', ['2026-10-13T12:00:00']), false));
test('invalid provided date attribute cannot fall back to old display', () => assert.equal(eligible('Oct 13', ['unparseable']), false));
for (const label of ['Today', 'Yesterday', 'Oct 25', 'Oct 26', '10:43 PM', '1w'])
  test('stale old exact attribute cannot override displayed ' + label, () => assert.equal(eligible(label, ['2026-10-13T12:00:00Z']), false));
test('matching exact timestamp refines displayed day', () => assert.equal(eligible('Oct 13', ['2026-10-13T12:00:00Z']), true));
test('date-only interval ends at next local midnight minus1ms', () => {
  const evidence = api.parseDateEvidence('Oct 13', now);
  assert.equal(evidence.latestMs, new Date(2026, 9, 14).getTime() - 1);
});
for (const size of ['4.86 KB', '0 B', '12 bytes', '1.2 MiB', '3,2 MB']) test('file size ' + size, () => assert.equal(api.isNumericFileSize(size), true));
for (const size of ['—', '-', '', '4 files', 'folder', 'NaN KB']) test('unknown or folder size ' + size, () => assert.equal(api.isNumericFileSize(size), false));
function fixture() {
  let name = 'old.txt', date = 'Oct 13', size = '4.86 KB', selected = false;
  const checkbox = { isConnected: true, getClientRects: () => [{}], disabled: false, getAttribute: key => ({'aria-label': 'Select ' + name, 'aria-checked': String(selected)}[key] ?? null) };
  const cell = (text, children = []) => ({ get textContent() { return text(); }, getAttribute: () => null, querySelectorAll: () => children });
  const nameButton = { getAttribute: key => key === 'aria-label' ? name : null };
  const cells = { name: cell(() => name, [nameButton]), date: cell(() => date), size: cell(() => size), selection: cell(() => '', [checkbox]) };
  const row = { isConnected: true, getClientRects: () => [{}], getAttribute: key => ({ 'aria-label': name, 'aria-selected': String(selected), 'aria-disabled': 'false' }[key] ?? null),
    querySelectorAll: selector => { const key = selector.match(/data-library-column="(\w+)"/)[1]; return [cells[key]]; } };
  const grid = { contains: element => element === row };
  return { row, grid, checkbox, setSelected: value => { selected = value; }, setName: value => { name = value; }, setDate: value => { date = value; }, setSize: value => { size = value; } };
}
test('row evidence requires exact name and checkbox association', () => { const f = fixture(); const r = api.readRow(f.row, now); assert.equal(r.name, 'old.txt'); assert.equal(r.isFile, true); });
test('unchanged connected exact handle verifies', () => { const f = fixture(); const r = api.readRow(f.row, now); assert.equal(api.verifyRecord(r, f.grid, now, cutoff).row, f.row); });
test('remounted preview row is rejected', () => { const f = fixture(); const r = api.readRow(f.row, now); f.row.isConnected = false; assert.throws(() => api.verifyRecord(r, f.grid, now, cutoff), /remounted/); });
test('same name on replacement handle cannot replace preview authority', () => { const f = fixture(); const r = api.readRow(f.row, now); assert.throws(() => api.verifyRecord(r, {contains: () => false}, now, cutoff), /remounted/); });
test('hidden exact preview row cannot authorize action', () => { const f = fixture(); const r = api.readRow(f.row, now); f.row.getClientRects = () => []; assert.throws(() => api.verifyRecord(r, f.grid, now, cutoff), /visible/); });
test('hidden exact checkbox cannot authorize action', () => { const f = fixture(); const r = api.readRow(f.row, now); r.checkbox.getClientRects = () => []; assert.throws(() => api.verifyRecord(r, f.grid, now, cutoff), /visible/); });
for (const field of ['Name', 'Date', 'Size']) test('changed row ' + field + ' invalidates preview', () => { const f = fixture(); const r = api.readRow(f.row, now); f['set' + field](field === 'Date' ? 'Oct 14' : 'changed'); assert.throws(() => api.verifyRecord(r, f.grid, now, cutoff), /changed/); });
test('native action adapter cannot be replaced through the public API', () => assert.equal(api.setNativeAdapter, undefined));
function surfaceFixture(count = 2) {
  const f = { rows: [], extraCount: 0, dialogs: [], clicks: [], actions: [], mode:'documents', nowMs:new Date(2026,9,25,15,30,15).getTime(), afterClick() {}, afterPause() {}, onToolbarDelete() {}, delaySelection: false, pending: null, labels: ['Download', 'Delete'], route: 'https://chatgpt.com/space?tab=all&category=documents' };
  const element = (label = '') => ({ isConnected: true, textContent: label, getClientRects: () => [{}], getAttribute: () => null });
  for (let i = 0; i < count; i++) {
    const row = fixture(); row.setName(`old${i}.txt`);
    row.checkbox.click = () => { f.clicks.push(row); if (f.delaySelection) f.pending = row; else row.setSelected(true); f.afterClick(row); };
    f.rows.push(row);
  }
  const header = element('Modified');
  const grid = element(); grid.contains = row => f.rows.some(item => item.row === row);
  grid.querySelectorAll = selector => selector.includes('columnheader') ? [header] : f.rows.filter(item => selector.includes('aria-selected="true"') ? item.row.getAttribute('aria-selected') === 'true' : true).map(item => item.row);
  f.grid = grid;
  const toolbar = element();
  Object.defineProperty(toolbar, 'innerText', {get: () => `${f.rows.filter(item => item.row.getAttribute('aria-selected') === 'true').length + f.extraCount} selected\nDownload\nDelete`});
  const buttonCache = new Map();
  toolbar.querySelectorAll = () => f.labels.map(label => {
    if (!buttonCache.has(label)) { const button = element(label); Object.defineProperty(button,'disabled',{get:()=>Boolean(f.disabledToolbar)}); button.click = () => { f.actions.push(label); if (label === 'Delete') f.onToolbarDelete(); }; buttonCache.set(label, button); }
    return buttonCache.get(label);
  });
  const tab = element('Your items');
  const filter = element(); filter.getAttribute = key => key === 'aria-label' ? 'Clear Documents filter' : null;
  const trashGrid = element();
  const trashHeaders = ['Name','Size','Deleted'].map(label => { const h=element(label); h.getAttribute=key=>key==='data-library-column' && label==='Deleted' ? 'date' : null; return h; });
  trashGrid.querySelectorAll = selector => {
    if (selector === '[role="columnheader"]') return trashHeaders;
    if (selector.includes('aria-selected="true"')) return [];
    return f.trashRecords.map(record => ({isConnected:true,getClientRects:()=>record.hidden?[]:[{}],getAttribute:key=>key==='aria-label'?record.name:null,
      querySelectorAll:cellSelector => cellSelector.includes('"name"') ? [{querySelectorAll:()=>[{getAttribute:key=>key==='aria-label'?record.name:null}]}] : [{textContent:cellSelector.includes('"size"')?record.sizeText:record.deletedText}]}));
  };
  const trashButton=element('Trash'); trashButton.click=()=>{f.actions.push('Trash navigation');f.mode='trash';f.route=f.trashRoute || 'https://chatgpt.com/space?tab=all&deleted=true';};
  const nav=element(); nav.querySelectorAll=()=>[trashButton];
  f.document = {
    body:{get innerText(){return f.mode==='trash'?"Restore files you've recently deleted. Files are deleted forever after 30 days.":'';}},
    querySelector: () => element(),
    querySelectorAll: selector => {
      if (selector.startsWith('dialog,')) return f.dialogs;
      if (selector.startsWith('[role="toolbar"]')) return f.extraCount || f.rows.some(item => item.row.getAttribute('aria-selected') === 'true') ? [toolbar] : [];
      if (selector.startsWith('[role="tab"]')) return f.mode==='trash'?[element('Files')]:[tab];
      if (selector.startsWith('[role="grid"]')) return selector.includes('Library files') ? (f.mode==='trash'&&!f.hideTrashGrid?[trashGrid]:[]) : (f.mode==='documents'?[grid]:[]);
      if (selector.startsWith('h1, h2,')) return f.mode==='trash'?[element('Trash')]:[];
      if (selector.startsWith('nav[')) return [nav];
      if (selector === 'button[aria-label]') return [filter];
      if (selector.startsWith('input[')) return [];
      throw new Error('Unexpected surface selector: ' + selector);
    }
  };
  f.install = () => { context.document = f.document; context.location = { get href() { return f.route; } }; };
  f.preview = {scope: 'documents', grid, batch: f.rows.map(item => api.readRow(item.row, now)), nowMs: now, cutoffAtMs: cutoff};
  f.trashRecords=f.preview.batch.map(record=>({name:record.name,sizeText:record.sizeText,deletedText:'3:30 PM'}));
  f.pause = async () => { if (f.pending) { f.pending.setSelected(true); f.pending = null; } f.afterPause(); };
  return f;
}
function confirmationFixture(f, count = f.preview.batch.length, options = {}) {
  const makeButton = (label, type, click = () => {}) => ({ isConnected:true,textContent:label,getClientRects:()=>[{}],
    getAttribute:key => key === 'type' ? type : null, click });
  const phrase = count === 1 ? 'This file will be moved to Trash and permanently deleted after 30 days' : 'These files will be moved to Trash and permanently deleted after 30 days';
  const heading = {textContent:`Delete ${count} ${count === 1 ? 'file' : 'files'}?`};
  const cancel = makeButton('Cancel', 'button');
  const submit = makeButton('Delete', 'submit', () => {
    f.actions.push('Confirm');
    if (!options.staysOpen) { f.dialogs=[]; f.rows.forEach(row => { row.setSelected(false); row.row.isConnected=false; }); f.rows=[]; }
  });
  const buttons = [cancel, submit];
  if (options.permanent) buttons.push(makeButton('Delete permanently', 'submit'));
  const dialog = {isConnected:true,getClientRects:()=>[{}],innerText:`${heading.textContent}\n${options.phrase || phrase}\nCancel\nDelete`,
    getAttribute:key=>({'role':'dialog','aria-modal':'true','data-state':'open'}[key] || null),
    querySelectorAll:selector=>selector.startsWith('h1,') ? [heading] : buttons};
  return {dialog, submit, heading};
}
(async () => {
  async function asyncTest(name, run) { try { await run(); cases++; } catch (error) { error.message = name + ': ' + error.message; throw error; } }
  await asyncTest('guarded selection accepts exact handles and matching native count', async () => {
    const f = surfaceFixture(); f.install(); const toolbar = await api.prepareBatchSelection(f.preview, {pause: f.pause});
    assert.equal(toolbar.count, 2); assert.equal(f.clicks.length, 2);
  });
  await asyncTest('preexisting offscreen native selection blocks before any checkbox', async () => {
    const f = surfaceFixture(); f.extraCount = 1; f.install(); await assert.rejects(api.prepareBatchSelection(f.preview, {pause: f.pause}), /offscreen/); assert.equal(f.clicks.length, 0);
  });
  await asyncTest('selection awaits native checkbox and count updates', async () => {
    const f = surfaceFixture(); f.delaySelection = true; f.install(); await api.prepareBatchSelection(f.preview, {pause: f.pause}); assert.equal(f.clicks.length, 2);
  });
  await asyncTest('offscreen selection added across await stops before next checkbox', async () => {
    const f = surfaceFixture(); f.delaySelection = true; f.afterPause = () => { f.extraCount = 1; }; f.install();
    await assert.rejects(api.prepareBatchSelection(f.preview, {pause: f.pause}), /offscreen/); assert.equal(f.clicks.length, 1);
  });
  await asyncTest('Modified date changed across await stops before next checkbox', async () => {
    const f = surfaceFixture(); f.delaySelection = true; f.afterPause = () => { f.rows[1].setDate('Today'); }; f.install();
    await assert.rejects(api.prepareBatchSelection(f.preview, {pause: f.pause}), /changed/); assert.equal(f.clicks.length, 1);
  });
  await asyncTest('row remounted across await stops before next checkbox', async () => {
    const f = surfaceFixture(); f.delaySelection = true; f.afterPause = () => { f.rows[1].row.isConnected = false; }; f.install();
    await assert.rejects(api.prepareBatchSelection(f.preview, {pause: f.pause}), /remounted/); assert.equal(f.clicks.length, 1);
  });
  await asyncTest('route changed across await stops before next checkbox', async () => {
    const f = surfaceFixture(); f.delaySelection = true; f.afterPause = () => { f.route = 'https://chatgpt.com/space?tab=shared'; }; f.install();
    await assert.rejects(api.prepareBatchSelection(f.preview, {pause: f.pause}), /route/); assert.equal(f.clicks.length, 1);
  });
  await asyncTest('foreign mounted row selected across await stops', async () => {
    const f = surfaceFixture(); f.delaySelection = true; const foreign = fixture(); f.afterPause = () => { foreign.setSelected(true); f.rows.push(foreign); }; f.install();
    await assert.rejects(api.prepareBatchSelection(f.preview, {pause: f.pause}), /unexpected/); assert.equal(f.clicks.length, 1);
  });
  await asyncTest('missing Download bulk-file evidence prevents Delete authority', async () => {
    const f = surfaceFixture(); f.labels = ['Delete']; f.install(); await assert.rejects(api.prepareBatchSelection(f.preview, {pause: f.pause}), /Download/); assert.equal(f.clicks.length, 1);
  });
  await asyncTest('permanent action in selected toolbar blocks authority', async () => {
    const f = surfaceFixture(); f.labels = ['Download', 'Delete', 'Delete permanently']; f.install(); await assert.rejects(api.prepareBatchSelection(f.preview, {pause: f.pause}), /Permanent/);
  });
  await asyncTest('missing native selection count blocks authority', async () => {
    const f = surfaceFixture(); f.rows[0].setSelected(true); f.extraCount = 1; const original = f.document.querySelectorAll;
    f.document.querySelectorAll = selector => selector.startsWith('[role="toolbar"]') ? [{...f.grid, innerText:'Download Delete', querySelectorAll: () => []}] : original(selector);
    f.install(); assert.throws(() => api.nativeToolbarInspection(), /count/);
  });
  await asyncTest('existing native dialog stops before any row action', async () => {
    const f = surfaceFixture(); f.dialogs = [{isConnected:true,getClientRects:()=>[{}]}]; f.install();
    await assert.rejects(api.prepareBatchSelection(f.preview, {pause:f.pause}), /dialog/); assert.equal(f.clicks.length, 0);
  });
  await asyncTest('native dialog appearing across await stops next row action', async () => {
    const f = surfaceFixture(); f.delaySelection = true; f.afterPause = () => { f.dialogs = [{isConnected:true,getClientRects:()=>[{}]}]; }; f.install();
    await assert.rejects(api.prepareBatchSelection(f.preview, {pause:f.pause}), /dialog/); assert.equal(f.clicks.length, 1);
  });
  await asyncTest('observed recoverable dialog is accepted only with exact batch count', async () => {
    const f=surfaceFixture(1); f.dialogs=[confirmationFixture(f).dialog]; f.install(); assert.equal(api.inspectTrashConfirmation(1).count,1);
    assert.throws(()=>api.inspectTrashConfirmation(2),/count/);
  });
  await asyncTest('preexisting dialog handle cannot be claimed', async () => {
    const f=surfaceFixture(1); const dialog=confirmationFixture(f).dialog; f.dialogs=[dialog]; f.install(); assert.throws(()=>api.inspectTrashConfirmation(1,new Set([dialog])),/bound/);
  });
  await asyncTest('permanent confirmation control is rejected', async () => {
    const f=surfaceFixture(1); f.dialogs=[confirmationFixture(f,1,{permanent:true}).dialog]; f.install(); assert.throws(()=>api.inspectTrashConfirmation(1),/Permanent/);
  });
  await asyncTest('unestablished recoverability is rejected', async () => {
    const f=surfaceFixture(1); f.dialogs=[confirmationFixture(f,1,{phrase:'This file will be deleted immediately'}).dialog]; f.install(); assert.throws(()=>api.inspectTrashConfirmation(1),/recoverable/);
  });
  await asyncTest('extra conflicting permanence wording is rejected', async () => {
    const f=surfaceFixture(1); f.dialogs=[confirmationFixture(f,1,{phrase:'This file will be moved to Trash and permanently deleted after 30 days or immediately'}).dialog]; f.install(); assert.throws(()=>api.inspectTrashConfirmation(1),/recoverable/);
  });
  await asyncTest('native batch confirms once and verifies fresh matching Trash UI entries', async () => {
    const f=surfaceFixture(2); f.onToolbarDelete=()=>{f.dialogs=[confirmationFixture(f).dialog];}; f.install();
    const result=await api.submitNativeBatch(f.preview,{pause:f.pause,now:()=>f.nowMs});
    assert.equal(result.submittedCount,2); assert.equal(result.outcome,'TRASH_MATCHES_OBSERVED'); assert.equal(result.completionVerified,false); assert.equal(result.matchedCount,2); assert.equal(result.recoveryRequired,true); assert.deepEqual(f.actions,['Delete','Confirm','Trash navigation']);
  });
  await asyncTest('date change after toolbar action stops before confirmation', async () => {
    const f=surfaceFixture(2); f.onToolbarDelete=()=>{f.dialogs=[confirmationFixture(f).dialog];f.rows[1].setDate('Today');}; f.install();
    await assert.rejects(api.submitNativeBatch(f.preview,{pause:f.pause}),error=>error.recoveryRequired && /changed/.test(error.message)); assert.deepEqual(f.actions,['Delete']);
  });
  await asyncTest('wrong confirmation count never receives a confirm click', async () => {
    const f=surfaceFixture(2); f.onToolbarDelete=()=>{f.dialogs=[confirmationFixture(f,1).dialog];}; f.install();
    await assert.rejects(api.submitNativeBatch(f.preview,{pause:f.pause}),/count/); assert.deepEqual(f.actions,['Delete']);
  });
  await asyncTest('missing confirmation is bounded and never retries toolbar action', async () => {
    const f=surfaceFixture(1); f.install(); await assert.rejects(api.submitNativeBatch(f.preview,{pause:f.pause}),/eight seconds/); assert.deepEqual(f.actions,['Delete']);
  });
  await asyncTest('unsettled submitted dialog never receives a second confirmation', async () => {
    const f=surfaceFixture(1); f.onToolbarDelete=()=>{f.dialogs=[confirmationFixture(f,1,{staysOpen:true}).dialog];}; f.install();
    await assert.rejects(api.submitNativeBatch(f.preview,{pause:f.pause}),error=>error.confirmationInvoked && /twenty seconds/.test(error.message)); assert.deepEqual(f.actions,['Delete','Confirm']);
  });
  await asyncTest('offscreen selection appearing while waiting for dialog stops confirmation', async () => {
    const f=surfaceFixture(1); f.afterPause=()=>{f.extraCount=1;}; f.install();
    await assert.rejects(api.submitNativeBatch(f.preview,{pause:f.pause}),/offscreen/); assert.deepEqual(f.actions,['Delete']);
  });
  await asyncTest('row disappearance alone never counts as verified deletion', async () => {
    const f=surfaceFixture(1);f.trashRecords=[];f.onToolbarDelete=()=>{f.dialogs=[confirmationFixture(f).dialog];};f.install();
    const result=await api.submitNativeBatch(f.preview,{pause:f.pause,now:()=>f.nowMs});assert.equal(result.outcome,'SUBMITTED_UNVERIFIED');assert.equal(result.matchedCount,0);assert.equal(result.submittedCount,1);
  });
  await asyncTest('partial native failure remains partial UI evidence', async () => {
    const f=surfaceFixture(2);f.trashRecords=f.trashRecords.slice(0,1);f.onToolbarDelete=()=>{f.dialogs=[confirmationFixture(f).dialog];};f.install();
    const result=await api.submitNativeBatch(f.preview,{pause:f.pause,now:()=>f.nowMs});assert.equal(result.outcome,'SUBMITTED_UNVERIFIED');assert.equal(result.matchedCount,1);assert.equal(result.submittedCount,2);
  });
  await asyncTest('stale Deleted minute cannot verify disappearance', async () => {
    const f=surfaceFixture(1);f.trashRecords[0].deletedText='3:29 PM';f.onToolbarDelete=()=>{f.dialogs=[confirmationFixture(f).dialog];};f.install();
    const result=await api.submitNativeBatch(f.preview,{pause:f.pause,now:()=>f.nowMs});assert.equal(result.outcome,'SUBMITTED_UNVERIFIED');assert.equal(result.matchedCount,0);
  });
  await asyncTest('wrong Trash route leaves submission unverified', async () => {
    const f=surfaceFixture(1);f.trashRoute='https://chatgpt.com/space?tab=all&deleted=true&folder=other';f.onToolbarDelete=()=>{f.dialogs=[confirmationFixture(f).dialog];};f.install();
    await assert.rejects(api.submitNativeBatch(f.preview,{pause:f.pause,now:()=>f.nowMs}),error=>error.confirmationInvoked && /route/.test(error.message));assert.deepEqual(f.actions,['Delete','Confirm','Trash navigation']);
  });
  test('Trash route excludes permanent or other filter scopes',()=>{
    assert.equal(api.isTrashUrl('https://chatgpt.com/space?tab=all&deleted=true'),true);
    for(const url of ['https://chatgpt.com/space?tab=all&deleted=false','https://chatgpt.com/space?tab=all&deleted=true&category=documents','https://chatgpt.com/space?tab=all&deleted=true&deleted=true','https://chatgpt.com/space?tab=all'])assert.equal(api.isTrashUrl(url),false);
  });
  test('matching duplicate names require matching multiplicity',()=>{
    const stamp=new Date(2026,9,25,15,30,15).getTime(),expected=[{name:'same.txt',sizeText:'1 KB'},{name:'same.txt',sizeText:'1 KB'}];
    const actual=[{name:'same.txt',sizeText:'1 KB',deletedText:'3:30 PM'},{name:'same.txt',sizeText:'1 KB',deletedText:'3:30 PM'}];
    assert.equal(api.matchFreshTrashEntries(expected,actual,stamp,stamp+1000).allMatched,true);
    assert.equal(api.matchFreshTrashEntries(expected,actual.slice(0,1),stamp,stamp+1000).allMatched,false);
  });
  test('extra indistinguishable fresh entries are ambiguous',()=>{
    const stamp=new Date(2026,9,25,15,30,15).getTime(),expected=[{name:'same.txt',sizeText:'1 KB'}],actual=Array.from({length:2},()=>({name:'same.txt',sizeText:'1 KB',deletedText:'3:30 PM'}));
    const result=api.matchFreshTrashEntries(expected,actual,stamp,stamp+1000);assert.equal(result.allMatched,false);assert.equal(result.ambiguousGroups,1);assert.equal(result.matchedCount,0);
  });
  test('fresh Deleted time must overlap the actual submission window',()=>{
    const stamp=new Date(2026,9,25,15,30,15).getTime();assert.ok(api.deletedMinuteEvidence('3:30 PM',stamp,stamp+1000));
    for(const label of ['3:29 PM','3:31 PM','Oct 25','Yesterday','25:30'])assert.equal(api.deletedMinuteEvidence(label,stamp,stamp+1000),null);
  });
  await asyncTest('one matching Trash snapshot followed by unavailable list is never a completed match',async()=>{
    const f=surfaceFixture(1);f.afterPause=()=>{f.hideTrashGrid=true;};f.install();
    const result=await api.verifyBatchInTrash(f.preview,f.nowMs,{pause:f.pause,now:()=>f.nowMs});assert.equal(result.allMatched,false);assert.equal(result.matchedCount,0);
  });
  await asyncTest('leaving Trash after one matching snapshot stops verification',async()=>{
    const f=surfaceFixture(1);f.afterPause=()=>{f.route='https://chatgpt.com/space?tab=all&category=documents';};f.install();
    await assert.rejects(api.verifyBatchInTrash(f.preview,f.nowMs,{pause:f.pause,now:()=>f.nowMs}),/route/);
  });
  await asyncTest('hidden matching Trash row does not count as observed UI evidence',async()=>{
    const f=surfaceFixture(1);f.trashRecords[0].hidden=true;f.install();
    const result=await api.verifyBatchInTrash(f.preview,f.nowMs,{pause:f.pause,now:()=>f.nowMs});assert.equal(result.allMatched,false);assert.equal(result.matchedCount,0);
  });
  await asyncTest('disabled background toolbar behind owned modal remains readable for guards',async()=>{
    const f=surfaceFixture(1);f.onToolbarDelete=()=>{f.dialogs=[confirmationFixture(f).dialog];f.disabledToolbar=true;};f.install();
    const result=await api.submitNativeBatch(f.preview,{pause:f.pause,now:()=>f.nowMs});assert.equal(result.outcome,'TRASH_MATCHES_OBSERVED');assert.deepEqual(f.actions,['Delete','Confirm','Trash navigation']);
  });
  await asyncTest('mutation after selection promise resolves blocks toolbar action',async()=>{
    const f=surfaceFixture(1);f.afterClick=()=>{queueMicrotask(()=>f.rows[0].setDate('Today'));};f.install();
    await assert.rejects(api.submitNativeBatch(f.preview,{pause:f.pause,now:()=>f.nowMs}),/changed/);assert.deepEqual(f.actions,[]);
  });
  await asyncTest('Modified mutation across dialog wait blocks confirmation',async()=>{
    const f=surfaceFixture(1);f.afterPause=()=>{f.rows[0].setDate('Today');};f.install();
    await assert.rejects(api.submitNativeBatch(f.preview,{pause:f.pause,now:()=>f.nowMs}),/changed/);assert.deepEqual(f.actions,['Delete']);
  });
  console.log(`PASS: ${cases} Space age, exact row-handle and asynchronous selection cases; no live Library accessed`);
})().catch(error => { console.error(error); process.exitCode = 1; });
