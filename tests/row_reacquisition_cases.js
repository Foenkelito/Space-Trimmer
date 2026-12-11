'use strict';
// Execute shipped selection and protected-boundary logic against row replacement.
// The clock and DOM are local doubles; no browser or user files are touched.
const assert = require('node:assert/strict');
const vm = require('node:vm');

module.exports = async function runRowReacquisitionCases(scanner, sourceFunction) {
  let cases = 0;
  async function test(name, run) {
    try { await run(); cases++; }
    catch (error) { error.message = `${name}: ${error.message}`; throw error; }
  }
  function fixture() {
    const f = { now: 0, sleeps: 0, clicks: [], mounted: [], routeValid: true, afterSleep() {}, afterClick: null };
    f.row = (id, options = {}) => {
      const r = { id, isConnected: true, selected: false, ...options };
      const b = {
        isConnected: options.bridgeConnected !== false,
        disabled: Boolean(options.disabled),
        getAttribute: k => k === 'data-testid'
          ? (options.wrongBridge ? 'artifact-checkbox-bridge-libfile_other' : 'artifact-checkbox-bridge-' + id)
          : k === 'aria-disabled' && options.ariaDisabled ? 'true' : null,
        click() { f.clicks.push(r); if (f.afterClick) f.afterClick(r); else r.selected = !r.selected; }
      };
      r.bridge = b;
      r.getAttribute = k => k === 'data-page-table-selection-id' ? r.id : k === 'aria-selected' ? String(r.selected) : null;
      r.querySelectorAll = s => s === 'button[data-testid]' ? [b] : [];
      r.contains = control => control === b && !options.foreignBridge;
      return r;
    };
    f.p1 = f.row('libfile_protected_one');
    f.p2 = f.row('libfile_protected_two');
    f.old = f.row('libfile_target', {isConnected: false});
    f.live = f.row('libfile_target');
    f.mounted = [f.p1, f.p2];
    const state = {
      protectedRecords: [f.p1, f.p2].map(r => ({kind: 'file', itemId: r.id})),
      snapshotProtectedIds: new Set([f.p1.id, f.p2.id]),
      protectedIds: new Set([f.p1.id, f.p2.id]),
      additionalProtectedRecords: [], deletedIds: new Set(), stopRequested: false,
      currentBatchDestructiveStarted: false
    };
    const guard = () => { if (!f.routeValid) throw new Error('Library scope or sort changed'); };
    f.ctx = vm.createContext({
      state,
      CONFIG: {nativeIdPrefix: 'libfile_', rowSelector: 'observed-rows', selectionTestIdPrefix: 'artifact-checkbox-bridge-',
        actionTestIdPrefix: 'file-row-actions-', arrivalPolicy: 'PROTECT_AND_CONTINUE', selectionTimeoutMs: 5000,
        selectionPollMs: 60, selectionLateGraceMs: 1600, selectionActionDelayMs: 0},
      performance: {now: () => f.now},
      sleep: async ms => { f.now += ms; f.sleeps++; f.afterSleep(); },
      document: {querySelectorAll: () => f.mounted.filter(r => r.isConnected)},
      getMountedRows: () => f.mounted.filter(r => r.isConnected),
      validateRoute: guard, validateDocumentsView: guard
    });
    for (const name of ['normalizeSpace','isNativeItemId','isRowSelected','getSelectionBridge','parseRow','findRowById',
      'orderedNativeRecords','analyzeProtectedEnvelope','commitProtectedEnvelope','assertSelectedRowsBelowCurrentBoundary',
      'assertNotStopped','waitForSelectionState','setRowSelection']) {
      vm.runInContext(sourceFunction(scanner, name), f.ctx);
    }
    return f;
  }
  await test('detached captured node is replaced by the exact live identity', async () => {
    const f=fixture(); f.afterSleep=()=>{if(f.sleeps===2) f.mounted.push(f.live);};
    await f.ctx.setRowSelection(f.old,true,false);
    assert.equal(f.sleeps,2); assert.deepEqual(f.clicks,[f.live]); assert.equal(f.old.selected,false);
  });
  await test('already mounted replacement is used immediately', async () => {
    const f=fixture(); f.mounted.push(f.live); await f.ctx.setRowSelection(f.old,true,false);
    assert.equal(f.sleeps,0); assert.deepEqual(f.clicks,[f.live]);
  });
  await test('connected original keeps the normal selection path', async () => {
    const f=fixture(); f.mounted.push(f.live); await f.ctx.setRowSelection(f.live,true,false);
    assert.deepEqual(f.clicks,[f.live]);
  });
  await test('replacement already selected is not toggled off', async () => {
    const f=fixture(); f.live.selected=true; f.afterSleep=()=>{f.mounted=[f.p1,f.p2,f.live];};
    await f.ctx.setRowSelection(f.old,true,false); assert.equal(f.clicks.length,0);
  });
  await test('another identity cannot substitute for the missing file', async () => {
    const f=fixture(); f.mounted.push(f.row('libfile_other'));
    await assert.rejects(f.ctx.setRowSelection(f.old,true,false),/did not reconnect/);
    assert.equal(f.now,5000); assert.equal(f.clicks.length,0);
  });
  await test('even a connected captured object is not authority if absent from the document', async () => {
    const f=fixture(); f.old.isConnected=true;
    await assert.rejects(f.ctx.setRowSelection(f.old,true,false),/did not reconnect/);
    assert.equal(f.now,5000); assert.equal(f.clicks.length,0);
  });
  await test('late replacement cannot extend the wait budget', async () => {
    const f=fixture(); f.afterSleep=()=>{f.now=6000; f.mounted.push(f.live);};
    await assert.rejects(f.ctx.setRowSelection(f.old,true,false),/did not reconnect/); assert.equal(f.clicks.length,0);
  });
  await test('a reappearing file inside the protected prefix is never selected', async () => {
    const f=fixture(); f.afterSleep=()=>{f.mounted=[f.p1,f.live,f.p2];};
    await assert.rejects(f.ctx.setRowSelection(f.old,true,false),/protected boundary/);
    assert.equal(f.clicks.length,0); assert.ok(f.ctx.state.protectedIds.has(f.live.id));
  });
  await test('reordered frozen identities remain protected while an older target can be selected', async () => {
    const f=fixture(); f.afterSleep=()=>{f.mounted=[f.p2,f.p1,f.live];};
    await f.ctx.setRowSelection(f.old,true,false); assert.equal(f.clicks.length,1); assert.equal(f.clicks[0],f.live); assert.equal(f.p1.selected,false); assert.equal(f.p2.selected,false);
  });
  await test('missing protected boundary still stops selection after replacement', async () => {
    const f=fixture(); f.afterSleep=()=>{f.mounted=[f.p1,f.live];};
    await assert.rejects(f.ctx.setRowSelection(f.old,true,false),/complete frozen boundary/); assert.equal(f.clicks.length,0);
  });
  await test('scope change during the wait stops before clicking', async () => {
    const f=fixture(); f.afterSleep=()=>{f.routeValid=false; f.mounted.push(f.live);};
    await assert.rejects(f.ctx.setRowSelection(f.old,true,false),/scope or sort changed/); assert.equal(f.clicks.length,0);
  });
  await test('stop request interrupts the pre-click wait', async () => {
    const f=fixture(); f.afterSleep=()=>{f.ctx.state.stopRequested=true;};
    await assert.rejects(f.ctx.setRowSelection(f.old,true,false),e=>e.name==='OperationStoppedError'); assert.equal(f.clicks.length,0);
  });
  for (const options of [{disabled:true},{ariaDisabled:true},{bridgeConnected:false},{foreignBridge:true},{wrongBridge:true}]) {
    await test('unavailable or wrong replacement bridge cannot be clicked: '+JSON.stringify(options),async()=>{
      const f=fixture(); f.live=f.row('libfile_target',options); f.mounted.push(f.live);
      await assert.rejects(f.ctx.setRowSelection(f.old,true,false),/bridge/); assert.equal(f.clicks.length,0);
    });
  }
  await test('a second replacement after the click is reconciled without clicking again',async()=>{
    const f=fixture(); f.mounted.push(f.live);
    f.afterClick=()=>{f.live.isConnected=false;f.mounted=[f.p1,f.p2,f.row('libfile_target',{selected:true})];};
    await f.ctx.setRowSelection(f.old,true,false); assert.equal(f.clicks.length,1);
  });
  await test('missing post-click acknowledgement never causes a duplicate toggle',async()=>{
    const f=fixture(); f.mounted.push(f.live); f.afterClick=()=>{};
    await assert.rejects(f.ctx.setRowSelection(f.old,true,false),/did not reach aria-selected/); assert.equal(f.clicks.length,1);
  });
  await test('already deleted identity cannot be selected',async()=>{
    const f=fixture(); f.mounted.push(f.live); f.ctx.state.deletedIds.add(f.live.id);
    await assert.rejects(f.ctx.setRowSelection(f.old,true,false),/already deleted identity/); assert.equal(f.clicks.length,0);
  });
  await test('cleanup may accept a missing row without a click',async()=>{
    const f=fixture(); await f.ctx.setRowSelection(f.old,false,true); assert.equal(f.clicks.length,0); assert.equal(f.now,0);
  });
  await test('cleanup may deselect an accidentally selected protected row',async()=>{
    const f=fixture(); f.p1.selected=true; await f.ctx.setRowSelection(f.p1,false,true);
    assert.deepEqual(f.clicks,[f.p1]); assert.equal(f.p1.selected,false);
  });
  return cases;
};
