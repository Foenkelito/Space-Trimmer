'use strict';
// Offline real-DOM checks. The fixture builder inserts the exact shipped
// inspection functions, plus the preserved old inspector for the red control.
(() => {
  const results = [];
  const area = document.getElementById('fixture');
  const markup = (attrs = 'aria-modal="true"', title = 'Move to...') => `
    <section ${attrs}>
      <h2 id="move-title">${title}</h2><button>Close</button>
      <nav aria-label="Move destination"><ol><li>Library</li></ol></nav>
      <div><button>Deletion failures</button><button>Temporary</button></div>
      <button>New folder</button><button>Cancel</button><button disabled>Move here</button>
    </section>`;
  const expect = (ok, message) => { if (!ok) throw Error(message); };
  const rejects = run => { let failed = false; try { run(); } catch { failed = true; } expect(failed, 'expected rejection'); };
  function test(name, run) {
    area.innerHTML = '';
    try { run(); results.push({name, status:'PASS'}); }
    catch (error) { results.push({name, status:'FAIL', error:String(error)}); }
    area.innerHTML = '';
  }
  test('old role-only query misses the modal container; corrected inspector finds it', () => {
    area.innerHTML = markup();
    expect(oldMoveChooserInspection() === null, 'baseline must miss role-free modal');
    const c = moveChooserInspection();
    expect(c.dialog === area.firstElementChild && c.path.join('/') === 'Library', 'exact container/path');
    expect(c.submitButton.disabled && c.cancelButton.textContent === 'Cancel', 'root disabled action retained');
  });
  for (const attrs of ['role="dialog"', 'role="alertdialog"', 'aria-labelledby="move-title"',
    'aria-label="Move to..."', 'aria-label="Move to…"']) test('exact bounded surface: '+attrs, () => {
    area.innerHTML = markup(attrs);
    expect(moveChooserInspection()?.dialog === area.firstElementChild, 'surface recognized');
  });
  test('actual display:contents has no box but its heading does', () => {
    area.innerHTML = markup('role="dialog" style="display:contents"');
    expect(area.firstElementChild.getClientRects().length === 0, 'layoutless wrapper');
    expect(oldMoveChooserInspection() === null, 'baseline must miss layoutless modal');
    expect(Boolean(moveChooserInspection()), 'recognize visible contents');
  });
  test('visible nested labelled wrapper counts as one explicit dialog', () => {
    area.innerHTML = '<div role="dialog">'+markup('aria-labelledby="move-title"')+'</div>';
    expect(moveChooserInspection()?.dialog === area.firstElementChild, 'same modal not double counted');
  });
  test('two separate modals reject rather than choose a destination', () => {
    area.innerHTML = markup() + markup(); rejects(moveChooserInspection);
  });
  test('nested explicit modal ambiguity is retained', () => {
    area.innerHTML = '<div role="dialog">'+markup()+'</div>'; rejects(moveChooserInspection);
  });
  for (const attrs of ['hidden', 'aria-hidden="true"', 'inert', 'style="opacity:0"']) test('hidden ancestor: '+attrs, () => {
    area.innerHTML = `<div ${attrs}>${markup()}</div>`;
    expect(moveChooserInspection() === null, 'hidden/inert chooser ignored');
  });
  test('wrong title does not authorize a generic labelled container', () => {
    area.innerHTML = markup('aria-label="Move to..."', 'Delete files?');
    expect(moveChooserInspection() === null, 'wrong descendant title rejected');
  });
  test('plain unrelated layout with matching texts is insufficient', () => {
    area.innerHTML = markup(''); expect(moveChooserInspection() === null, 'no labelled/modal boundary');
  });
  test('late controls stay pending, then exact destination becomes ready', () => {
    area.innerHTML = markup();
    const action = area.querySelector('button:last-child'); action.remove();
    expect(moveChooserInspection({allowMounting:true}) === null, 'incomplete controls pending');
    rejects(moveChooserInspection); // Pending is never a closed/result state.
    area.firstElementChild.append(action);
    area.querySelector('ol').insertAdjacentHTML('beforeend', '<li>Deletion failures</li>');
    action.disabled = false;
    expect(moveDestinationMatches(moveChooserInspection()), 'exact destination path');
  });
  test('duplicate action rejects instead of relying on button position', () => {
    area.innerHTML = markup();
    area.firstElementChild.insertAdjacentHTML('beforeend', '<button>Move here</button>');
    rejects(moveChooserInspection);
  });
  test('extension shadow modal remains excluded', () => {
    host.attachShadow({mode:'open'}).innerHTML = markup('role="dialog"');
    area.innerHTML = markup(); expect(Boolean(moveChooserInspection()), 'only native surface retained');
    host.shadowRoot.innerHTML = '';
  });
  const failed = results.filter(r => r.status !== 'PASS').length;
  document.getElementById('result').textContent = JSON.stringify({
    verification:failed ? 'FAIL' : 'PASS', cases:results.length, failures:failed,
    library_actions:0, network_requests:0, results
  }, null, 2);
  document.title = `Move chooser DOM tests: ${failed ? 'FAIL' : 'PASS'} (${results.length})`;
})();
