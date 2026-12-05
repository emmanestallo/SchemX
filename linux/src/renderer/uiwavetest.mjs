// Developer checks of the waveform tab, driving the real window with DOM pointer and keyboard events:
//   --uitest-wave out.png        port of the macOS app's UITest.runWave (same session, same printout);
//   --uitest-wave-extra out.png  every canvas interaction, the sidebar, the Properties panels,
//                                the context menu, clipboard, export dialog, zoom and pan, and a
//                                save/open round trip (dialogs answered by a script).

import { P, add } from '../model/geometry.mjs';
import { docsEqual, encodeSchematic } from '../model/document.mjs';
import * as W from '../model/waveform.mjs';
import * as WM from '../model/wavemodel.mjs';
import { Driver, nextFrame, sleep, f1, cg, swiftArray } from './uitest.mjs';
import { WaveView } from './waveview.mjs';

/** Helpers bound to the active waveform tab: layout, cells and pointer input in drawing coordinates. */
function waveDriver(app, shell) {
  const d = new Driver(shell);
  const L = () => shell.view.layout();
  return {
    d,
    L,
    wave: () => W.asWaveDiagram(app.active.doc.wave),
    /** Middle of tick `t` of row `row`. */
    cell: (row, t) => P(L().x(t + 0.5), L().rows[row].mid),
    click: (p, opts = {}) => d.click(p.x, p.y, 1, opts),
    drag: (a, b, opts = {}) => d.drag(a, b, 6, opts),
  };
}

export async function runWaveTest(api, app, shell) {
  const doc = app.active;
  if (!(shell.view instanceof WaveView) || !doc?.doc.wave) return { ok: false, lines: ['uitest-wave: no wave canvas'] };
  const { d, L, wave, cell, click, drag } = waveDriver(app, shell);
  const out = [];

  // Row 1 is the starter "D" signal: click toggles a cell, drag paints a run, Alt-click marks unknown.
  click(cell(1, 0));
  drag(cell(1, 6), cell(1, 9));
  click(cell(1, 12), { alt: true });
  out.push(`D: ${wave().signals[1].states}`);
  // Bus row: key 3 adds it; a click at tick 2 starts a new value there.
  d.key('3');
  click(cell(2, 2));
  out.push(`bus: ${wave().signals[2].states} ${swiftArray(wave().signals[2].values)}`);
  // Drag the bus row's name above the clock.
  drag(P(L().x0 - 5, L().rows[2].mid), P(L().x0 - 5, L().rows[0].top));
  out.push(`order: ${swiftArray(wave().signals.map((s) => s.name))}`);
  // Freehand analog row: add two points and drag the second.
  doc.select([]);
  WM.addSignal(doc, 'analog', (s) => ({ ...s, shape: 'points', name: 'V_{x}' }));
  const ar = L().rows.length - 1;
  const r = L().rows[ar];
  click(P(L().x(2), r.y(0.2)));
  click(P(L().x(8), r.y(0.9)));
  drag(P(L().x(8), r.y(0.9)), P(L().x(10), r.y(0.6)));
  out.push(`points: ${wave().signals[ar].points.map((p) => `(${f1(p.t)},${f1(p.v)})`).join(' ')}`);
  // Cursor tool, then a dimension between two times and a text note.
  d.key('c'); click(P(L().x(4), L().rows[0].mid));
  d.key('c'); click(P(L().x(8), L().rows[0].mid));
  const cid = wave().cursors[1].id;
  drag(P(L().x(8), L().rows[1].mid), P(L().x(9), L().rows[1].mid));     // drag 2nd cursor to t = 9
  d.key('d'); drag(P(L().x(4), L().bottom + 12), P(L().x(9), L().bottom + 14));
  d.key('t'); click(P(L().x(14), L().rows[0].top - 12));
  const w = wave();
  out.push(`cursors: ${swiftArray(w.cursors.map((c) => `${c.label}@${f1(c.t)}`))} moved: ${f1(w.cursors.find((c) => c.id === cid).t)}`);
  out.push(`notes: ${swiftArray(w.notes.map((n) => `${n.kind} ${cg(n.a)}→${cg(n.b)} '${n.text}'`))}`);
  doc.undo();
  out.push(`after undo notes: ${wave().notes.length}`);
  doc.redo();
  doc.select([]);
  doc.dirty = false;
  shell.view.zoomToFit();
  shell.renderNow();
  await sleep(800);
  shell.renderNow();
  await nextFrame();
  return { ok: true, capture: true, lines: out };
}

// MARK: - Extra interaction checks

export async function runWaveExtraTest(api, init, app, shell) {
  const out = [];
  let failures = 0;
  const log = (s) => { out.push(s); };
  const check = (ok, what) => {
    log(`${ok ? 'ok  ' : 'FAIL'} ${what}`);
    if (!ok) failures += 1;
  };
  const near = (a, b, eps = 1e-9) => Math.abs(a - b) <= eps;
  const answers = (list) => api.cli.testAnswers(list);
  const settle = async () => { shell.renderNow(); await nextFrame(); };
  const { d, L, wave, cell, click, drag } = waveDriver(app, shell);
  const view = () => shell.view;
  let m = app.active;
  const sigId = (name) => wave().signals.find((s) => s.name === name)?.id;
  const states = (name) => W.resolvedStates(wave().signals.find((s) => s.name === name), wave().length).join('');
  const typeInto = (input, steps) => {
    input.focus();
    for (const v of steps) {
      input.value = v;
      input.dispatchEvent(new Event('input', { bubbles: true }));
    }
    input.blur();
  };
  const group = (title) => [...document.querySelectorAll('#inspector-body .inspector-group')].find((g) => g.querySelector('.group-title')?.textContent === title);

  // New waveform tab, status bar, sidebar.
  check(m.title === 'Waveform-1' && view() instanceof WaveView && m.doc.wave.signals.map((s) => s.name).join(',') === 'CK,D'
    && m.doc.settings.lineWidth === 1.5 && m.doc.settings.fontSize === 11,
  `new waveform tab "${m.title}" in ${view().constructor.name} with ${m.doc.wave.signals.map((s) => s.name).join(', ')}`);
  d.move(cell(1, 3).x, cell(1, 3).y);
  await settle();
  const status = (sel) => document.querySelector(`#status ${sel}`);
  const items = [...document.querySelectorAll('#status .status-item')].filter((x) => !x.hidden).map((x) => x.textContent);
  check(status('.status-accent').textContent === 'Select' && status('.status-hint').textContent.startsWith('Click cells to toggle levels (Alt unknown)')
    && items[0] === 't 3.50' && /^\d+%$/.test(items[1]) && items.length === 2,
  `status bar: "${status('.status-accent').textContent}" · ${items.join(' · ')} (time under the mouse, zoom, no grid)`);
  const rows = [...document.querySelectorAll('#sidebar .palette-row')];
  const badges = rows.map((r) => `${r.querySelector('.row-title').textContent}${r.querySelector('.key-badge') ? `[${r.querySelector('.key-badge').textContent}]` : ''}`);
  check(document.querySelector('#sidebar .pane-title').textContent === 'WAVEFORM' && badges.join(' ')
    === 'Select[Esc] Vertical Cursor[C] Text[T] Arrow[A] Dimension[D] Clock[1] Digital[2] Bus / Data[3] Sine[4] Triangle Sawtooth Settling Freehand',
  `sidebar: ${badges.join(' ')}`);
  rows[1].click();
  await settle();
  check(app.waveTool === 'cursor' && document.querySelectorAll('#sidebar .palette-row')[1].classList.contains('selected')
    && status('.status-accent').textContent === 'Vertical Cursor', 'sidebar tool row selects the cursor tool (highlighted, status bar)');
  document.querySelectorAll('#sidebar .palette-row')[1].click();
  check(app.waveTool === 'select', 'clicking the selected tool row returns to Select');

  // Tool keys, right-click and Esc return to Select.
  d.key('a');
  const arrowTool = app.waveTool;
  d.rightClick(100, 100);
  const afterRight = app.waveTool;
  d.key('t'); d.key('Escape');
  check(arrowTool === 'arrow' && afterRight === 'select' && app.waveTool === 'select', 'A selects the arrow tool; right-click and Esc return to Select');

  // Cursor tool: Alt places freely; nudges (0.5, Shift 2, Alt 0.05) coalesce into one undo step.
  d.key('c'); click(P(L().x(3.3), L().rows[0].mid), { alt: true });
  let c0 = wave().cursors[0];
  check(wave().cursors.length === 1 && c0.t === 3.3 && c0.label === 't_1' && m.selection.has(c0.id) && app.waveTool === 'select',
    `cursor tool with Alt: t_1 at ${c0.t} (expected 3.3, not snapped to 3.5), selected, tool back to Select`);
  const depth = m._undo.length;
  d.key('ArrowRight'); d.key('ArrowRight', undefined, { shift: true }); d.key('ArrowLeft', undefined, { alt: true });
  check(near(wave().cursors[0].t, 5.75), `arrow keys nudge the cursor: 3.3 +0.5 +2 −0.05 = ${wave().cursors[0].t}`);
  check(m._undo.length === depth + 1, 'the nudges form one undo step');
  m.undo();
  check(wave().cursors[0].t === 3.3, 'one undo reverts the nudges');
  drag(P(L().x(3.3), L().rows[1].mid), P(L().x(7.2), L().rows[1].mid));
  const snapped = wave().cursors[0].t;
  drag(P(L().x(7), L().rows[1].mid), P(L().x(7.24), L().rows[1].mid), { alt: true });
  check(snapped === 7 && wave().cursors[0].t === 7.25, `cursor drag snaps to half ticks (${snapped}), Alt to 1/20 tick (${wave().cursors[0].t})`);

  // Text note: placed, Properties focused on its text; drag the note (quarter ticks, 2 units).
  d.key('t'); click(P(L().x(12), -12));
  await settle();
  let note = wave().notes[0];
  const focused = document.activeElement;
  check(note?.kind === 'text' && note.text === 'Text' && note.a.x === 12 && note.a.y === -12 && focused?.tagName === 'TEXTAREA' && focused.value === 'Text',
    `text tool: note at ${cg(note.a)}, Properties text focused (${focused?.tagName} "${focused?.value}")`);
  typeInto(focused, ['H', 'He', 'Hel', 'Hello']);
  check(wave().notes[0].text === 'Hello', 'typing in the note text edits it');
  const na = L().point(wave().notes[0].a);
  drag(na, add(na, P(1.1 * wave().tickWidth, 5.2)));
  note = wave().notes[0];
  check(note.a.x === 13 && note.a.y === -6, `note drag by (1.1 ticks, 5.2): moved to ${cg(note.a)} (expected (13.0, -6.0))`);

  // Arrow: drag from the label end to the target; drag its end handle.
  d.key('a'); drag(P(L().x(14), -30), P(L().x(15), 20));
  let arrow = wave().notes[1];
  check(arrow?.kind === 'arrow' && cg(arrow.a) === '(14.0, -30.0)' && cg(arrow.b) === '(15.0, 20.0)' && arrow.text === '' && m.selection.has(arrow.id),
    `arrow tool: ${cg(arrow?.a ?? P(0, 0))}→${cg(arrow?.b ?? P(0, 0))}`);
  drag(L().point(arrow.b), P(L().x(15.5), 26));
  arrow = wave().notes[1];
  check(cg(arrow.b) === '(15.5, 26.0)' && cg(arrow.a) === '(14.0, -30.0)', `arrow end handle drag: end at ${cg(arrow.b)}`);
  // Dimension: a plain click gives the default size; its handle stays horizontal.
  d.key('d'); click(P(L().x(2), 70));
  let dim = wave().notes[2];
  check(dim?.kind === 'dimension' && cg(dim.a) === '(2.0, 70.0)' && cg(dim.b) === '(4.0, 70.0)' && dim.text === 'T', `dimension click: ${cg(dim.a)}→${cg(dim.b)} "T"`);
  drag(L().point(dim.b), P(L().x(6.1), 80));
  dim = wave().notes[2];
  check(cg(dim.b) === '(6.0, 70.0)', `dimension handle drag stays horizontal: end at ${cg(dim.b)}`);

  // Rows: ↑/↓ move the selected row; Alt-drag paints unknown in one undo step.
  click(P(L().x0 - 5, L().rows[1].mid));
  d.key('ArrowUp');
  const upOrder = wave().signals.map((s) => s.name).join(',');
  d.key('ArrowDown');
  check(upOrder === 'D,CK' && wave().signals.map((s) => s.name).join(',') === 'CK,D', `↑/↓ reorder the selected row (${upOrder}, then back)`);
  const before = states('D');
  drag(cell(1, 1), cell(1, 3), { alt: true });
  const painted = states('D');
  m.undo();
  check(painted === `${before[0]}xxx${before.slice(4)}` && states('D') === before, `Alt-drag paints X over ticks 1–3 (${painted}); one undo restores it`);

  // Context menu: a level, a submenu entry, a bus value start.
  await answers([{ type: 'menu', answer: 'High-Z (Z)' }]);
  await view().showContextMenu(cell(1, 5));
  check(states('D')[5] === 'z', `context menu "High-Z (Z)" on D tick 5 → ${states('D')}`);
  await answers([{ type: 'menu', answer: 'Add Signal ▸ Analog' }]);
  await view().showContextMenu(P(L().x(8), L().bottom + 200));
  const added = wave().signals[wave().signals.length - 1];
  check(added.kind === 'analog' && added.name === 'V_{out}' && m.selection.has(added.id) && m.selection.size === 1, `context menu "Add Signal ▸ Analog" adds ${added.name}`);
  d.key('3');
  const busRow = W.signalIndex(wave(), sigId('DATA'));
  await answers([{ type: 'menu', answer: 'New Value Starts Here' }]);
  await view().showContextMenu(cell(busRow, 2));
  check(states('DATA') === '=.=.=...=...=...', `context menu "New Value Starts Here" on DATA tick 2 → ${states('DATA')}`);

  // Freehand row from the sidebar; click a point and Delete removes it; a click adds one.
  [...document.querySelectorAll('#sidebar .palette-row')].find((r) => r.textContent.startsWith('Freehand')).click();
  const fh = wave().signals.find((s) => s.shape === 'points' && s.kind === 'analog');
  const fr = () => L().row(fh.id);
  check(fh && fh.points.length === 4 && m.selection.has(fh.id), 'sidebar "Freehand" adds a freehand row with 4 points');
  click(P(L().x(4), fr().y(0.2)));
  d.key('Delete');
  const left = wave().signals.find((s) => s.id === fh.id);
  check(left && left.points.map((p) => p.t).join(',') === '0,8,16', `click a point, Delete removes it (points at t = ${left?.points.map((p) => p.t).join(', ')})`);
  click(P(L().x(10.1), fr().y(0.52)));
  const pts = wave().signals.find((s) => s.id === fh.id).points;
  check(pts.length === 4 && pts[2].t === 10 && pts[2].v === 0.5, `click on the row adds a point (${pts.map((p) => `(${p.t},${p.v})`).join(' ')})`);

  // Properties: signal name (one undo step), signal type, cursor label, diagram length.
  m.select([sigId('D')]);
  await settle();
  check(document.querySelector('#inspector-body .inspector-title').textContent === 'Digital Signal', 'Properties shows the digital signal panel');
  typeInto(document.querySelector('#inspector-body input.vs-input'), ['D', 'D_', 'D_i', 'D_in']);
  check(wave().signals[1].name === 'D_in', `Properties name field → "${wave().signals[1].name}"`);
  m.undo();
  check(wave().signals[1].name === 'D', `one undo restores the name ("${wave().signals[1].name}")`);
  [...group('TYPE').querySelectorAll('.segmented button')].find((b) => b.textContent === 'Bus').click();
  await settle();
  check(wave().signals[1].kind === 'bus' && document.querySelector('#inspector-body .inspector-title').textContent === 'Bus Signal', 'Type "Bus" switches the kind and the panel');
  m.undo();
  m.select([wave().cursors[0].id]);
  await settle();
  typeInto(document.querySelector('#inspector-body input.vs-input'), ['t', 't_', 't_{a}']);
  check(wave().cursors[0].label === 't_{a}', `cursor label field → "${wave().cursors[0].label}"`);
  m.select([]);
  await settle();
  const ticks = group('TIME').querySelector('.vs-number-input');
  ticks.focus();
  ticks.value = '24';
  ticks.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
  ticks.blur();
  check(wave().length === 24, `diagram Ticks = 24 → length ${wave().length}`);
  m.undo();
  check(wave().length === 16, `undo restores the length (${wave().length})`);

  // Double-click a row name: Properties with the name focused.
  click(P(L().x0 - 5, L().rows[1].mid));
  d.click(L().x0 - 5, L().rows[1].mid, 2);
  await settle();
  const nameField = document.activeElement;
  check(nameField?.matches('#inspector-body input.vs-input') && nameField.value === 'D', `double-click a row focuses its name (focus on ${nameField?.tagName} "${nameField?.value ?? ''}")`);
  nameField.blur();
  // Shift-click adds to and removes from the selection; Enter focuses Properties; Esc clears.
  const cur0 = wave().cursors[0];
  click(P(L().x(cur0.t), L().rows[0].mid));
  click(P(L().x0 - 5, L().rows[1].mid), { shift: true });
  const both = m.selection.size === 2 && m.selection.has(cur0.id) && m.selection.has(sigId('D'));
  click(P(L().x0 - 5, L().rows[1].mid), { shift: true });
  check(both && m.selection.size === 1 && m.selection.has(cur0.id), 'Shift-click adds a row to the selection and removes it again');
  m.select([wave().notes[0].id]);
  d.key('Enter');
  await settle();
  const noteField = document.activeElement;
  check(noteField?.tagName === 'TEXTAREA' && noteField.value === 'Hello', `Enter focuses the selected note's text (${noteField?.tagName} "${noteField?.value ?? ''}")`);
  noteField.blur();
  d.key('Escape');
  check(m.selection.size === 0, 'Esc clears the selection');

  // Edit commands on waveform items.
  await shell.command('select-all');
  const total = W.waveAllIDs(wave()).length;
  check(m.selection.size === total, `Select All selects every signal, cursor and note (${m.selection.size} of ${total})`);
  const counts = () => [wave().signals.length, wave().cursors.length, wave().notes.length];
  const c1 = counts();
  m.select([sigId('D'), wave().cursors[0].id, wave().notes[0].id]);
  await shell.command('duplicate');
  const c2 = counts();
  const copies = new Set(m.selection);
  check(c2[0] === c1[0] + 1 && c2[1] === c1[1] + 1 && c2[2] === c1[2] + 1 && copies.size === 3 && wave().signals[2].name === 'D'
    && wave().cursors[1].t === 8.25 && wave().notes[wave().notes.length - 1].a.y === wave().notes[0].a.y + 10,
  `Duplicate copies a signal (below it), a cursor (+1 tick) and a note (+10): ${c1.join('/')} → ${c2.join('/')}`);
  await shell.command('delete');
  check(counts().join() === c1.join() && m.selection.size === 0 && W.waveAllIDs(wave()).every((x) => !copies.has(x)), `Delete removes them again (${counts().join('/')})`);
  m.select([wave().cursors[0].id]);
  d.key('Delete');
  const noCursor = wave().cursors.length;
  await shell.command('undo');
  const undone = wave().cursors.length;
  await shell.command('redo');
  check(noCursor === 0 && undone === 1 && wave().cursors.length === 0, 'Delete key removes the cursor; Undo and Redo commands work');
  await shell.command('undo');
  const snapshot = m.doc;
  m.select([sigId('D')]);
  await shell.command('rotate');
  await shell.command('mirror-h');
  await shell.command('mirror-v');
  check(m.doc === snapshot && JSON.parse(shell.lastMenu).isWave === true, 'Rotate and mirror do nothing on a waveform tab (menu state isWave)');

  // Clipboard: Copy and Copy Drawing as Image put a picture on the clipboard (lines above).
  await shell.command('copy');
  await shell.command('copy-image');
  check(m.doc === snapshot, 'Copy / Copy Drawing as Image leave the drawing unchanged');

  // Zoom and pan.
  await shell.command('zoom-fit');
  const b = W.waveBounds(wave(), m.doc.settings);
  const v = view();
  const zFit = Math.max(0.25, Math.min(4, Math.min((v.width - 100) / b.width, (v.height - 100) / b.height)));
  check(near(v.zoom, zFit) && near(app.zoom, zFit), `Zoom to Fit frames waveBounds with 50 px padding (zoom ${v.zoom.toFixed(4)}, expected ${zFit.toFixed(4)})`);
  const wheel = (opts) => v.canvas.dispatchEvent(new WheelEvent('wheel', { clientX: 400, clientY: 300, bubbles: true, cancelable: true, ...opts }));
  const z0 = v.zoom;
  wheel({ deltaY: -100, ctrlKey: true });
  check(near(v.zoom / z0, Math.exp(0.15)), `Ctrl+wheel zooms (×${(v.zoom / z0).toFixed(4)})`);
  const o0 = v.offset, z1 = v.zoom;
  wheel({ deltaY: 40 });
  check(v.zoom === z1 && near(v.offset.y, o0.y - 40) && v.offset.x === o0.x, 'the plain wheel pans');
  app.toggleWheelZoom();
  wheel({ deltaY: -100 });
  const zoomed = v.zoom;
  app.toggleWheelZoom();
  check(near(zoomed / z1, Math.exp(0.15)), '"Mouse Wheel Zooms" makes the plain wheel zoom');
  const o1 = v.offset;
  const pa = P(L().x(4), 200);
  d.pointer('pointerdown', pa, { button: 1, buttons: 4 });
  d.pointer('pointermove', add(pa, P(30 / v.zoom, 20 / v.zoom)), { button: -1, buttons: 4 });
  d.pointer('pointerup', add(pa, P(30 / v.zoom, 20 / v.zoom)), { button: 1 });
  check(near(v.offset.x - o1.x, 30, 1e-6) && near(v.offset.y - o1.y, 20, 1e-6), 'middle-button drag pans by the pointer movement');

  // Export dialog on a waveform tab.
  await shell.command('export');
  await settle();
  const dlg = document.querySelector('.export-dialog');
  [...dlg.querySelectorAll('.segmented button')].find((x) => x.textContent === 'SVG').click();
  check(dlg.querySelector('.preview-image') != null, 'export dialog shows a preview of the waveform');
  await answers([{ type: 'export', answer: 'wave.svg' }]);
  await shell.exportDialog.doExport();
  check(!shell.exportDialog.open, 'Export… writes the SVG and closes the dialog');
  app.persist({ export: { ...app.settings.export, format: 'png' } });

  // Save, close, reopen: the file holds note points as [x, y] and reopens equal.
  await answers([{ type: 'save', answer: 'wave.schemx' }]);
  await shell.command('save');
  check(m.path?.endsWith('/wave.schemx') && !m.dirty && m.title === 'wave', `saved as ${m.title}, dirty ${m.dirty}`);
  const saved = m.doc;
  const file = JSON.parse(m.encoded());
  check(file.wave.notes.length === 3 && file.wave.notes.every((n) => [n.a, n.b].every((p) => Array.isArray(p) && p.length === 2)),
    `the file writes note points as [x, y] (${JSON.stringify(file.wave.notes[0].a)})`);
  await shell.command('close-tab');
  await answers([{ type: 'open', answer: ['wave.schemx'] }]);
  await shell.command('open');
  await settle();
  check(app.active.title === 'wave' && docsEqual(app.active.doc, saved) && encodeSchematic(app.active.doc) === encodeSchematic(saved)
    && view() instanceof WaveView, 'reopened waveform equals the saved one and opens in the waveform view');

  // New Waveform shares the untitled counter (Waveform-1, then Untitled-2 after the last tab closed);
  // an empty diagram shows the key hint.
  await shell.command('new-waveform');
  await settle();
  const fresh = app.active;
  const hint = document.querySelector('#canvas-host .canvas-hint');
  const hiddenBefore = hint.hidden;
  fresh.selectAll();
  fresh.deleteSelection();
  view().draw();
  check(fresh.title === 'Waveform-3' && hiddenBefore && !hint.hidden && hint.textContent.startsWith('Add a signal from the sidebar'),
    `New Waveform opens "${fresh.title}"; deleting every row shows the hint`);
  fresh.undo();
  fresh.dirty = false;

  // The timing example opens editable.
  app.openExample('timing');
  await settle();
  m = app.active;
  const upRow = W.signalIndex(wave(), sigId('UP'));
  click(cell(upRow, 2));
  check(view() instanceof WaveView && states('UP') === '1110110011001100', `timing example is editable: click UP tick 2 → ${states('UP')}`);
  m.undo();
  m.select([]);
  m.dirty = false;
  view().zoomToFit();
  await settle();
  await sleep(300);
  shell.renderNow();
  log(`${failures === 0 ? 'all checks passed' : `${failures} check(s) failed`}`);
  return { ok: failures === 0, capture: true, lines: out };
}
