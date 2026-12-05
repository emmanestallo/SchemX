// Edit controller of one open document: undo/redo with coalescing, selection and edits.
// Pure module; clipboard, windows and files belong to the app shell.

import { P, GRID, unionRect } from './geometry.mjs';
import {
  newSchematic, cloneDoc, docsEqual, waveAllIds, elementIndex, wireIndex, makeElement, newUUID, encodeSchematic,
} from './document.mjs';
import { elementGeometry, itemsBounds, wireItems } from './symbols.mjs';
import * as Ops from './ops.mjs';
import { duplicateWaveItems } from './wavemodel.mjs';

const UNDO_LIMIT = 400;
const COALESCE_SECONDS = 1.5;

/** Base name without directory and extension, for either path separator. */
function baseName(path) {
  const name = path.split(/[\\/]/).pop() ?? path;
  const dot = name.lastIndexOf('.');
  return dot > 0 ? name.slice(0, dot) : name;
}

export class DocumentModel {
  /**
   * @param {object} opts `{doc, path, name, now}`; `now()` returns seconds (injectable for tests).
   */
  constructor({ doc = newSchematic(), path = null, name = 'Untitled', now = () => Date.now() / 1000 } = {}) {
    this.id = newUUID();
    this.doc = doc;
    /** Set of selected element / wire (or waveform item) ids. */
    this.selection = new Set();
    this.path = path;
    this.dirty = false;
    /** Bumped on every change, for views that redraw when it moves. */
    this.revision = 0;
    this.untitledName = name;
    this.viewZoom = 2;
    this.viewOffset = null;
    this._undo = [];
    this._redo = [];
    this._coalesceKey = null;
    this._coalesceTime = -Infinity;
    this._now = now;
    this._listeners = new Set();
  }

  get title() {
    return this.path ? baseName(this.path) : this.untitledName;
  }

  /** Calls `fn(model)` after every change; returns an unsubscribe function. */
  subscribe(fn) {
    this._listeners.add(fn);
    return () => this._listeners.delete(fn);
  }

  _changed() {
    for (const fn of this._listeners) fn(this);
  }

  // MARK: Undo

  get canUndo() { return this._undo.length > 0; }
  get canRedo() { return this._redo.length > 0; }

  /** Records `snapshot` as the state to return to on undo. */
  pushUndo(snapshot) {
    this._undo.push(snapshot);
    if (this._undo.length > UNDO_LIMIT) this._undo.splice(0, this._undo.length - UNDO_LIMIT);
    this._redo = [];
    this._coalesceKey = null;
  }

  /**
   * Applies an edit with undo. `body(doc)` gets a private copy and may mutate it or return a new
   * document object. Edits sharing a `coalesce` key within a short time form one undo step (typing in a
   * text field, repeated nudges). No-op edits leave the undo stack alone.
   */
  mutate(coalesce, body) {
    if (typeof coalesce === 'function') { body = coalesce; coalesce = null; }
    const now = this._now();
    const merge = coalesce != null && coalesce === this._coalesceKey && now - this._coalesceTime < COALESCE_SECONDS;
    let next = cloneDoc(this.doc);
    const r = body(next);
    if (r) next = r;
    if (docsEqual(next, this.doc)) return;
    if (!merge) this.pushUndo(this.doc);
    this._coalesceKey = coalesce;
    this._coalesceTime = now;
    this.doc = next;
    this.touch();
  }

  /** Replaces the document after an interactive drag (undo was pushed when the drag started). */
  setDoc(d) {
    this.doc = d;
    this.touch();
  }

  touch() {
    this.revision += 1;
    this.dirty = true;
    this._changed();
  }

  undo() {
    const last = this._undo.pop();
    if (!last) return;
    this._redo.push(this.doc);
    this.doc = last;
    this._pruneSelection();
    this._coalesceKey = null;
    this.touch();
  }

  redo() {
    const next = this._redo.pop();
    if (!next) return;
    this._undo.push(this.doc);
    this.doc = next;
    this._pruneSelection();
    this._coalesceKey = null;
    this.touch();
  }

  _allIds() {
    return new Set([...this.doc.elements.map((e) => e.id), ...this.doc.wires.map((w) => w.id), ...waveAllIds(this.doc.wave)]);
  }

  _pruneSelection() {
    const ids = this._allIds();
    this.selection = new Set([...this.selection].filter((id) => ids.has(id)));
  }

  // MARK: Selection

  select(ids) {
    this.selection = new Set(ids);
    this.revision += 1;
    this._changed();
  }

  selectAll() {
    this.select(this._allIds());
  }

  get selectedElements() { return this.doc.elements.filter((e) => this.selection.has(e.id)); }
  get selectedWires() { return this.doc.wires.filter((w) => this.selection.has(w.id)); }

  // MARK: Edits

  add(e, select = true) {
    this.mutate((d) => { d.elements.push(e); });
    if (select) this.select([e.id]);
  }

  addWire(w) {
    this.mutate((d) => {
      d.wires.push(w);
      return Ops.normalizeWires(d);
    });
  }

  deleteSelection() {
    if (this.selection.size === 0) return;
    const ids = this.selection;
    this.mutate((d) => {
      d.elements = d.elements.filter((e) => !ids.has(e.id));
      d.wires = d.wires.filter((w) => !ids.has(w.id));
      if (d.wave) {
        for (const k of ['signals', 'cursors', 'notes']) {
          if (Array.isArray(d.wave[k])) d.wave[k] = d.wave[k].filter((x) => !ids.has(x?.id));
        }
      }
    });
    this.select([]);
  }

  /** Draws a dashed box around the selected parts and selects it. */
  encloseSelection(padding = GRID) {
    const r = this.selectionBounds();
    if (!r) return;
    const e = makeElement('frame');
    // Extra room at the top for the box's title.
    const head = Math.ceil((this.doc.settings.fontSize + 8) / GRID) * GRID;
    const x0 = Math.floor((r.x - padding) / GRID) * GRID, y0 = Math.floor((r.y - padding - head) / GRID) * GRID;
    const x1 = Math.ceil((r.x + r.width + padding) / GRID) * GRID, y1 = Math.ceil((r.y + r.height + padding) / GRID) * GRID;
    e.width = x1 - x0;
    e.height = y1 - y0;
    e.pos = P((x0 + x1) / 2, (y0 + y1) / 2);
    // Behind everything else, so the parts inside stay on top.
    this.mutate((d) => { d.elements.unshift(e); });
    this.select([e.id]);
  }

  /** Bounds of the selected parts (with their labels) and wires, or null. */
  selectionBounds() {
    let r = null;
    const s = this.doc.settings;
    for (const e of this.selectedElements) {
      const g = elementGeometry(e, s);
      r = unionRect(r, g.body);
      if (g.labelBounds) r = unionRect(r, g.labelBounds);
    }
    for (const w of this.selectedWires) r = unionRect(r, itemsBounds(wireItems(w, s), s));
    return r;
  }

  rotateSelection() {
    if (this.selection.size === 0) return;
    const ids = this.selection;
    this.mutate((d) => Ops.normalizeWires(Ops.rotate(d, ids)));
  }

  mirrorSelection(horizontal) {
    if (this.selection.size === 0) return;
    const ids = this.selection;
    this.mutate((d) => Ops.normalizeWires(Ops.mirror(d, ids, horizontal)));
  }

  nudge(dv) {
    if (this.selection.size === 0) return;
    const ids = this.selection;
    this.mutate('nudge', (d) => Ops.normalizeWires(Ops.move(d, ids, dv)));
  }

  /** Edits fields of one element that do not move its pins (name, value, text, style flags…). */
  updateElement(id, key, body) {
    this.mutate(`${id}-${key}`, (d) => {
      const i = elementIndex(d, id);
      if (i >= 0) body(d.elements[i]);
    });
  }

  /**
   * Edits an element whose pins may move (block width/height, …): wires and junction dots on the
   * moved pins follow, as for a move (Ops.replaceElement).
   */
  reshapeElement(id, key, body) {
    this.mutate(`${id}-${key}`, (d) => {
      const i = elementIndex(d, id);
      if (i < 0) return undefined;
      const e = { ...d.elements[i] };
      body(e);
      return Ops.normalizeWires(Ops.replaceElement(d, id, e));
    });
  }

  updateWire(id, key, body) {
    this.mutate(`${id}-${key}`, (d) => {
      const i = wireIndex(d, id);
      if (i >= 0) body(d.wires[i]);
    });
  }

  updateSelected(key, { elements = () => {}, wires = () => {} } = {}) {
    const ids = this.selection;
    this.mutate(`sel-${key}`, (d) => {
      for (const e of d.elements) if (ids.has(e.id)) elements(e);
      for (const w of d.wires) if (ids.has(w.id)) wires(w);
    });
  }

  updateSettings(key, body) {
    this.mutate(`settings-${key}`, (d) => { body(d.settings); });
  }

  /** Applies an edit to the waveform with undo; `body(wave)` may mutate its private copy or return a new diagram (wavemodel.mjs wraps this). */
  mutateWave(coalesce, body) {
    if (typeof coalesce === 'function') { body = coalesce; coalesce = null; }
    this.mutate(coalesce, (d) => {
      if (!d.wave) return undefined;
      const r = body(d.wave);
      if (r) d.wave = r;
      return undefined;
    });
  }

  // MARK: Copy / duplicate (the clipboard itself is the app shell's)

  /** The selected parts and wires as a clip `{elements, wires}` (deep copies). */
  selectionClip() {
    return cloneDoc({ elements: this.selectedElements, wires: this.selectedWires });
  }

  /** Inserts a clip with fresh ids, shifted by `offset`, and selects it. */
  insertClip(clip, offset) {
    const newIds = [];
    const els = clip.elements.map((e) => {
      const c = { ...cloneDoc({ e }).e, id: newUUID(), pos: P(e.pos.x + offset.x, e.pos.y + offset.y) };
      newIds.push(c.id);
      return c;
    });
    const ws = clip.wires.map((w) => {
      const c = { ...cloneDoc({ w }).w, id: newUUID(), points: w.points.map((p) => P(p.x + offset.x, p.y + offset.y)) };
      newIds.push(c.id);
      return c;
    });
    this.mutate((d) => {
      d.elements.push(...els);
      d.wires.push(...ws);
    });
    this.select(newIds);
  }

  /** Duplicates the selection: parts and wires 2 grid down-right, waveform items as `duplicateWaveItems` does. */
  duplicate() {
    if (this.selection.size === 0) return;
    if (this.doc.wave) {
      duplicateWaveItems(this);
      return;
    }
    this.insertClip(this.selectionClip(), P(GRID * 2, GRID * 2));
  }

  // MARK: Files

  encoded() {
    return encodeSchematic(this.doc);
  }

  markSaved(path) {
    this.path = path;
    this.dirty = false;
    this.revision += 1;
    this._changed();
  }
}
