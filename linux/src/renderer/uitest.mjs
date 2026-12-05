// Developer checks that drive the real window with DOM pointer and keyboard events:
//   --uitest out.png        port of the macOS app's UITest.run (same session, same printout),
//                           extended with a block-resize step that checks wires and dots follow;
//   --uitest-extra out.png  label and vertex drags, context menu, Properties edits, export
//                           dialog, clipboard, tab-close confirmation, save/open round trip,
//                           drag-and-drop and error dialogs (dialogs answered by a script).
// The waveform tab has its own checks in uiwavetest.mjs (same Driver).

import { P, add, sub, mul, midX, midY } from '../model/geometry.mjs';
import { elementGeometry, elementPins } from '../model/symbols.mjs';
import { docsEqual, encodeSchematic } from '../model/document.mjs';
import { toolTitle } from '../model/palette.mjs';
import { getTextMeasurer } from '../model/textengine.mjs';

export const nextFrame = () => new Promise((r) => requestAnimationFrame(() => r()));
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const I = (v) => Math.trunc(v);
const pt = (p) => `(${I(p.x)},${I(p.y)})`;
/** Swift's description of a CGFloat / CGPoint ("100.0", "(100.0, 110.0)"). */
export const f1 = (v) => (Number.isInteger(v) ? v.toFixed(1) : String(v));
export const cg = (p) => `(${f1(p.x)}, ${f1(p.y)})`;
export const swiftArray = (a) => `[${a.map((s) => JSON.stringify(s)).join(', ')}]`;

/** Synthetic input on the active document's canvas, in drawing coordinates. */
export class Driver {
  constructor(shell) {
    this.shell = shell;
  }

  get view() { return this.shell.view; }
  get canvas() { return this.view.canvas; }

  client(w) {
    const v = this.view.toView(w);
    const r = this.canvas.getBoundingClientRect();
    return { x: r.left + v.x, y: r.top + v.y };
  }

  pointer(type, w, { button = 0, buttons = 0, detail = 1, shift = false, alt = false } = {}) {
    const c = this.client(w);
    this.canvas.dispatchEvent(new PointerEvent(type, {
      clientX: c.x, clientY: c.y, button, buttons, detail, shiftKey: shift, altKey: alt,
      bubbles: true, cancelable: true, pointerId: 1, pointerType: 'mouse', isPrimary: true,
    }));
  }

  move(x, y, opts = {}) { this.pointer('pointermove', P(x, y), { button: -1, ...opts }); }

  click(x, y, clicks = 1, opts = {}) {
    this.move(x, y, opts);
    this.pointer('pointerdown', P(x, y), { buttons: 1, detail: clicks, ...opts });
    this.pointer('pointerup', P(x, y), { detail: clicks, ...opts });
  }

  rightClick(x, y) {
    this.pointer('pointerdown', P(x, y), { button: 2, buttons: 2 });
    this.pointer('pointerup', P(x, y), { button: 2 });
  }

  drag(a, b, steps = 5, opts = {}) {
    this.pointer('pointerdown', a, { buttons: 1, ...opts });
    for (let k = 1; k <= steps; k++) this.pointer('pointermove', add(a, mul(sub(b, a), k / steps)), { button: -1, buttons: 1, ...opts });
    this.pointer('pointerup', b, opts);
  }

  key(k, target = document.activeElement ?? document.body, { shift = false, alt = false } = {}) {
    target.dispatchEvent(new KeyboardEvent('keydown', { key: k, shiftKey: shift, altKey: alt, bubbles: true, cancelable: true }));
  }
}

function listDrawing(doc, out) {
  for (const w of doc.wires) out.push(`  wire ${w.points.map(pt).join(' ')}`);
  for (const e of doc.elements) out.push(`  ${e.kind} ${e.name} at (${I(e.pos.x)},${I(e.pos.y)}) rot ${e.rot}`);
}

export async function runUITest(api, app, shell) {
  const doc = app.active;
  if (!shell.view?.canvas || !doc) return { ok: false, lines: ['uitest: no canvas'] };
  const d = new Driver(shell);
  const out = [];
  const log = (s) => { out.push(s); };

  d.key('n'); d.click(100, 100);                      // NMOS: G(70,100) D(110,70) S(110,130)
  d.key('r'); d.click(110, 40);                       // resistor (110,10)-(110,70)
  d.key('h'); d.click(110, 10);                       // VDD on top
  d.key('g'); d.click(110, 170);                      // ground
  d.key('o'); d.click(30, 100);                       // input terminal
  d.key('w');
  d.click(110, 130); d.click(110, 170);               // ends on ground pin → auto-finish
  d.click(30, 100); d.click(70, 100);                 // ends on gate pin
  d.click(110, 70); d.click(160, 70); d.click(160, 70, 2);   // output wire, double-click ends
  d.key('Escape');                                    // Esc → select tool
  log(`after drawing: ${doc.doc.elements.length} elements, ${doc.doc.wires.length} wires`);

  // Slide the vertical source→ground wire 20 to the right: ends stay attached.
  d.drag(P(110, 150), P(130, 150));
  // Move the transistor 10 down; its wires follow.
  d.drag(P(95, 100), P(95, 110));
  // Rotate the terminal via Space after selecting it.
  d.click(30, 100);
  d.key(' ');
  log(`tool: ${toolTitle(app.tool)}, selection: ${doc.selection.size}`);
  listDrawing(doc.doc, out);
  doc.undo(); doc.undo();
  log(`after 2× undo: NMOS at ${cg(doc.doc.elements.find((e) => e.kind === 'nmos').pos)}`);
  doc.redo(); doc.redo();

  // Multi-delete: band-select several parts slowly (the Properties panel updates while the band
  // briefly holds a single part), lose keyboard focus to a button, then one Delete removes them all.
  app.focusToken += 1;                                // as after any earlier double-click
  const a = P(60, 30), b = P(150, 200);
  d.pointer('pointerdown', a, { buttons: 1 });
  for (let k = 1; k <= 8; k++) {
    d.pointer('pointermove', add(a, mul(sub(b, a), k / 8)), { button: -1, buttons: 1 });
    await nextFrame();
    await sleep(30);
  }
  d.pointer('pointerup', b);
  const picked = doc.selection.size;
  const before = doc.doc.elements.length + doc.doc.wires.length;
  const focusSink = document.querySelector('.palette-row') ?? document.body;
  focusSink.focus();
  d.key('Delete', focusSink);
  log(`multi-delete: selected ${picked}, removed ${before - doc.doc.elements.length - doc.doc.wires.length}`);
  doc.undo();

  // Dashed box: drag one around the circuit; a click inside still picks the part, the outline picks the box.
  d.key('e');
  d.drag(P(0, -20), P(190, 200));
  const frame = doc.doc.elements.find((e) => e.kind === 'frame');
  log(`frame: ${frame ? `${f1(frame.width)}×${f1(frame.height)} at ${cg(frame.pos)} dashed ${frame.dashed}` : 'none'}`);
  d.click(95, 100);
  log(`click inside selects: ${swiftArray(doc.selectedElements.map((e) => e.kind))}`);
  d.click(190, 100);
  log(`click outline selects: ${swiftArray(doc.selectedElements.map((e) => e.kind))}`);
  // Ctrl+G: enclose the resistor in its own box.
  doc.select([doc.doc.elements.find((e) => e.kind === 'resistor').id]);
  doc.encloseSelection();
  const boxes = doc.doc.elements.filter((e) => e.kind === 'frame');
  log(`boxes: ${swiftArray(boxes.map((x) => `${f1(x.width)}×${f1(x.height)} at ${cg(x.pos)}`))}`);
  doc.updateElement(boxes[0].id, 'name', (e) => { e.name = 'Load'; });
  doc.updateElement(boxes[1].id, 'name', (e) => { e.name = 'Common-source stage'; });
  doc.updateElement(boxes[1].id, 'labelAbove', (e) => { e.labelAbove = true; });

  // Block resize (this port's extension): a block with wires on both side pins and a manual dot on
  // the right pin; dragging the handle must take the wires and the dot along.
  d.key('k'); d.click(300, 100);                      // block 60×40: pins (270,100) (330,100) (300,80) (300,120)
  d.key('w');
  d.click(230, 100); d.click(270, 100);               // ends on the left pin → auto-finish
  d.click(330, 100); d.click(380, 100); d.click(380, 100, 2);
  d.key('j'); d.click(330, 100);                      // junction dot on the right pin
  d.key('Escape');
  const block = doc.doc.elements.find((e) => e.kind === 'block');
  d.click(300, 100);                                  // select the block
  d.drag(P(330, 120), P(350, 130));                   // handle at (pos + (w/2, h/2)) → 100×60
  const blk = doc.doc.elements.find((e) => e.id === block.id);
  log(`block resize: ${blk.width}×${blk.height} at ${pt(blk.pos)}`);
  log(`  pins ${elementPins(blk, doc.doc.settings).map(pt).join(' ')}`);
  for (const w of doc.doc.wires) if (w.points.some((p) => p.x >= 220)) log(`  wire ${w.points.map(pt).join(' ')}`);
  for (const e of doc.doc.elements) if (e.kind === 'dot') log(`  dot at ${pt(e.pos)}`);

  doc.select([doc.doc.elements.find((e) => e.kind === 'nmos').id]);
  doc.dirty = false;
  shell.view.zoomToFit();
  shell.renderNow();
  await sleep(800);
  shell.renderNow();
  await nextFrame();
  return { ok: true, capture: true, lines: out };
}

// MARK: - Extra interaction checks

export async function runExtraTest(api, init, app, shell) {
  const out = [];
  let failures = 0;
  const log = (s) => { out.push(s); };
  const check = (ok, what) => {
    log(`${ok ? 'ok  ' : 'FAIL'} ${what}`);
    if (!ok) failures += 1;
  };
  const answers = (list) => api.cli.testAnswers(list);
  const settle = async () => { shell.renderNow(); await nextFrame(); };
  const d = new Driver(shell);
  let m = app.active;

  // Label drag: drag the resistor's label by (20, 10).
  d.key('r'); d.click(100, 100); d.key('Escape');
  let r = m.doc.elements[0];
  const lb = elementGeometry(r, m.doc.settings).labelBounds;
  const lc = P(midX(lb), midY(lb));
  d.drag(lc, add(lc, P(20, 10)));
  r = m.doc.elements[0];
  check(r.labelOffset.x === 20 && r.labelOffset.y === 10, `label drag: offset ${pt(r.labelOffset)} (expected (20,10))`);

  // Vertex drag: an L wire from the resistor's bottom pin; drag its free end, then Shift-drag (45°).
  d.key('w'); d.click(100, 130); d.click(200, 200); d.click(200, 200, 2); d.key('Escape');
  let wire = m.doc.wires[0];
  check(wire && wire.points.map(pt).join(' ') === '(100,130) (200,130) (200,200)', `wire tool: ${wire?.points.map(pt).join(' ')}`);
  d.click(150, 130);                                  // select the wire
  d.drag(P(200, 200), P(240, 220));
  wire = m.doc.wires[0];
  check(pt(wire.points[2]) === '(240,220)', `vertex drag: end at ${pt(wire.points[2])} (expected (240,220))`);
  d.drag(P(240, 220), P(300, 250), 5, { shift: true });
  wire = m.doc.wires[0];
  check(pt(wire.points[2]) === '(320,250)', `vertex Shift-drag (45°): end at ${pt(wire.points[2])} (expected (320,250))`);

  // Context menu on the wire: choose "Dashed".
  await answers([{ type: 'menu', answer: 'Dashed' }]);
  await d.view.showContextMenu(P(150, 130));
  check(m.doc.wires[0].dashed === true, 'context menu "Dashed" makes the wire dashed');

  // Properties: typing into Name coalesces into one undo step; a checkbox click; block width keeps wires on.
  d.click(100, 100);
  await settle();
  const name = document.querySelector('#inspector-body input.vs-input');
  name.focus();
  for (const v of ['R', 'R_', 'R_l', 'R_lo', 'R_load']) {
    name.value = v;
    name.dispatchEvent(new Event('input', { bubbles: true }));
  }
  check(m.doc.elements[0].name === 'R_load', `Properties name field → "${m.doc.elements[0].name}"`);
  name.blur();
  m.undo();
  check(m.doc.elements[0].name === 'R_1', `one undo restores the name ("${m.doc.elements[0].name}")`);
  m.redo();
  await settle();
  const showValue = [...document.querySelectorAll('#inspector-body .check-row')].find((x) => x.textContent === 'Show value');
  showValue.click();
  check(m.doc.elements[0].showValue === true, 'Show value checkbox');

  // Double-click opens Properties and focuses the main field; edit commands then act on that field.
  m.select([]);
  app.toggleInspector();
  await settle();
  d.click(100, 100);
  d.click(100, 100, 2);
  await settle();
  const focused = document.activeElement;
  check(app.showInspector && focused?.matches('#inspector-body input.vs-input') && focused.value === 'R_load',
    `double-click shows Properties and focuses Name (focus on ${focused?.tagName} "${focused?.value ?? ''}")`);
  focused.setSelectionRange(0, 0);
  await shell.command('select-all');
  await sleep(100);
  check(focused.selectionStart === 0 && focused.selectionEnd === focused.value.length && m.selection.size === 1,
    `Select All with the field focused selects its text (${focused.selectionStart}–${focused.selectionEnd}), not the drawing (${m.selection.size} selected)`);
  focused.blur();
  d.key('k'); d.click(100, 300); d.key('Escape');
  d.key('w'); d.click(130, 300); d.click(180, 300); d.click(180, 300, 2); d.key('Escape');
  d.click(100, 300);
  await settle();
  const sizeRow = [...document.querySelectorAll('#inspector-body .inspector-group')].find((g) => g.querySelector('.group-title')?.textContent === 'SIZE');
  const wField = sizeRow.querySelector('.vs-number-input');
  wField.focus();
  wField.value = '100';
  wField.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
  wField.blur();
  const blk = m.doc.elements.find((e) => e.kind === 'block');
  const bw = m.doc.wires.find((w) => w.points.some((p) => p.y === 300));
  check(blk.width === 100 && bw && pt(bw.points[0]) === '(150,300)',
    `Properties W = 100 moves the right pin and its wire: width ${blk.width}, wire ${bw?.points.map(pt).join(' ')} (expected (150,300) (180,300))`);

  // Export dialog: PNG at 2×, written through the (scripted) save dialog.
  await shell.command('export');
  await settle();
  const dlg = document.querySelector('.export-dialog');
  const seg = (label) => [...dlg.querySelectorAll('.segmented button')].find((b) => b.textContent === label);
  seg('PNG').click();
  seg('2×').click();
  const size = dlg.querySelector('.export-size').textContent;
  check(/ px · 144 dpi at /.test(size), `export dialog size text: "${size}"`);
  check(dlg.querySelector('.preview-image') != null, 'export dialog shows a preview');
  await answers([{ type: 'export', answer: 'dialog.png' }]);
  await shell.exportDialog.doExport();
  check(!shell.exportDialog.open, 'Export… writes the file and closes the dialog');
  app.persist({ export: { ...app.settings.export, scale: 4 } });

  // Clipboard: copy the resistor, paste twice (each paste 2 grid further).
  m.select([m.doc.elements[0].id]);
  await shell.command('copy');
  await shell.command('paste');
  await shell.command('paste');
  const rs = m.doc.elements.filter((e) => e.kind === 'resistor').map((e) => pt(e.pos));
  check(rs.join(' ') === '(100,100) (120,120) (140,140)', `copy + 2× paste: resistors at ${rs.join(' ')}`);
  const tabsBefore = app.docs.length;
  app.newDocument();
  await shell.command('paste');
  check(app.active.doc.elements.length === 1 && pt(app.active.doc.elements[0].pos) === '(120,120)',
    `paste into another tab: ${app.active.doc.elements.map((e) => pt(e.pos)).join(' ')}`);

  // Tab close confirmation: Cancel keeps the tab, Don't Save closes it.
  await answers([{ type: 'confirm', answer: 'cancel' }, { type: 'confirm', answer: 'discard' }]);
  await shell.command('close-tab');
  check(app.docs.length === tabsBefore + 1, `Cancel keeps the tab (${app.docs.length} tabs)`);
  await shell.command('close-tab');
  check(app.docs.length === tabsBefore, `Don't Save closes it (${app.docs.length} tabs)`);

  // Save / open round trip through the main process.
  m = app.active;
  await answers([{ type: 'save', answer: 'roundtrip.schemx' }]);
  await shell.command('save');
  check(m.path?.endsWith('/roundtrip.schemx') && !m.dirty && m.title === 'roundtrip', `saved as ${m.title}, dirty ${m.dirty}`);
  const saved = m.doc;
  await shell.command('close-tab');
  check(app.docs.length === 1 && app.active.path == null, 'closing the last tab leaves a new untitled one');
  await answers([{ type: 'open', answer: ['roundtrip.schemx'] }]);
  await shell.command('open');
  check(app.docs.length === 1 && app.active.title === 'roundtrip', `open replaces the pristine untitled tab (${app.docs.map((x) => x.title).join(', ')})`);
  check(docsEqual(app.active.doc, saved) && encodeSchematic(app.active.doc) === encodeSchematic(saved), 'reopened document equals the saved one');
  await answers([{ type: 'open', answer: ['roundtrip.schemx'] }]);
  await shell.command('open');
  check(app.docs.length === 1, 'opening an already open file re-activates its tab');

  // Error dialog for an invalid file.
  app.newDocument();
  await answers([{ type: 'save', answer: 'bad.schemx' }, { type: 'open', answer: ['bad.schemx'] }]);
  await api.saveDocument({ path: null, text: '{"elements": [{"kind": "flux-capacitor"}]}', saveAs: true, suggestedName: 'bad' });
  const n = app.docs.length;
  await shell.command('open');
  check(app.docs.length === n, 'an invalid file opens no tab (the alert above names the file and the reason)');

  // Drag-and-drop: the drop handler only opens real files (a synthetic File has no path).
  const dt = new DataTransfer();
  dt.items.add(new File(['{}'], 'fake.schemx'));
  window.dispatchEvent(new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true }));
  await sleep(200);
  check(app.docs.length === n, 'a dropped object without a file path opens nothing');

  // The timing example opens in the waveform editor (its checks are in --uitest-wave-extra).
  app.openExample('timing');
  await settle();
  check(app.active.doc.wave != null && shell.view.constructor.name === 'WaveView', `timing example opens in ${shell.view.constructor.name}`);

  // Quit confirmation: a dirty tab and Cancel stops the quit.
  app.newDocument();
  d.key('r'); d.click(100, 100); d.key('Escape');
  await answers([{ type: 'confirm', answer: 'cancel' }]);
  check((await app.confirmQuit()) === false, 'quit with unsaved changes: Cancel keeps the window');
  app.active.dirty = false;

  // Glyph outlines (font files read by the main process) advance like the canvas text they replace.
  const samples = [['Vout', 'regular'], ['AWAy Tofi', 'regular'], ['M_{1} = 10/0.18', 'italic'], ['ΔV φω', 'regular'], ['ISS', 'bold']];
  const runs = samples.map(([text, style]) => ({ text, style, family: 'Helvetica', size: 12 }));
  const outl = await api.glyphOutlines(runs);
  const worst = Math.max(...runs.map((r, i) => Math.abs(outl[i].width - getTextMeasurer().width(r.text, r.family, r.size, r.style))));
  check(worst < 0.05, `glyph outline advances match the canvas measurer within ${worst.toFixed(4)} pt (12 pt text)`);

  app.setTheme('lightModern');
  await settle();
  check(getComputedStyle(document.documentElement).getPropertyValue('--editor').trim() === '#ffffff', 'theme switch applies the Light Modern colours');
  app.openExample('diffpair');
  await settle();
  await sleep(300);
  shell.renderNow();
  log(`${failures === 0 ? 'all checks passed' : `${failures} check(s) failed`}`);
  return { ok: failures === 0, capture: true, lines: out };
}
