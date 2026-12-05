// Waveform edits at the DocumentModel level (Swift `DocumentModel` waveform section): each
// function takes the DocumentModel instance, applies one undoable edit through
// `model.mutateWave` and updates the selection like the macOS app. Pure module.
//
// `model.doc.wave` is read through `decodeWaveDiagram`, which is a no-op on a decoded diagram and
// normalises a wave that is still the raw file JSON (document.mjs keeps `wave` opaque until its
// decoder calls the waveform codec). The file helpers at the end write note points as [x, y].

import { waveformSchematic, decodeSchematic, schematicToJSON, encodeSchematic, stringifySorted } from './document.mjs';
import {
  starter, makeSignal, decodeWaveDiagram, waveDiagramToJSON, moveSignalBy, nudgeItems, duplicateItems, deleteItems,
  updateSignalIn, updateCursorIn, updateNoteIn, makeCursor, addCursor, addNote,
} from './waveform.mjs';

/** A new waveform document (Swift `Schematic.waveform(_:)`): the starter diagram, line width 1.5, font size 11. */
export function newWaveformDocument(d = starter()) {
  return waveformSchematic(d);
}

/** The document with its diagram replaced (for drag previews through `model.setDoc`). */
export function docWithWave(doc, wave) {
  return { ...doc, wave };
}

/** The decoded diagram of the model's document, or null for a schematic. */
export function waveOf(model) {
  return model.doc.wave == null ? null : decodeWaveDiagram(model.doc.wave);
}

/** One undoable diagram edit: `fn(diagram)` returns the new diagram (it must not mutate its argument). */
export function editWave(model, coalesce, fn) {
  model.mutateWave(coalesce, (raw) => fn(decodeWaveDiagram(raw)) ?? undefined);
}

/**
 * Adds a signal of `kind` (with its starting pattern) below the last selected row, else at the
 * bottom, and selects it. `configure(signal)` may adjust the fresh signal in place or return a
 * replacement. Returns the new signal's id (null for a schematic document).
 */
export function addSignal(model, kind, configure = null) {
  const w = waveOf(model);
  if (!w) return null;
  let sig = makeSignal(w, kind);
  if (configure) sig = configure(sig) ?? sig;
  let after = -1;
  w.signals.forEach((s, i) => { if (model.selection.has(s.id)) after = i; });
  editWave(model, null, (d) => {
    const signals = d.signals.slice();
    if (after >= 0) signals.splice(after + 1, 0, sig); else signals.push(sig);
    return { ...d, signals };
  });
  model.select([sig.id]);
  return sig.id;
}

/** Moves signal `id` up (step < 0) or down by `step` rows, clamped; no undo step when nothing moves. */
export function moveSignal(model, id, step) {
  editWave(model, null, (d) => moveSignalBy(d, id, step));
}

/** Moves the selected cursors by `dt` ticks (clamped to [0, length]) and notes by (dt, dy); repeated nudges coalesce. */
export function nudgeWave(model, dt, dy) {
  const ids = model.selection;
  editWave(model, 'nudge', (d) => nudgeItems(d, ids, dt, dy));
}

/** Duplicates the selected signals, cursors and notes (see `duplicateItems`) and selects the copies. */
export function duplicateWaveItems(model) {
  if (model.doc.wave == null) return;
  let newIds = [];
  const ids = model.selection;
  editWave(model, null, (d) => {
    const r = duplicateItems(d, ids);
    newIds = r.ids;
    return r.diagram;
  });
  model.select(newIds);
}

/** Deletes the selected waveform items and clears the selection. */
export function deleteWaveItems(model) {
  if (model.selection.size === 0) return;
  const ids = model.selection;
  editWave(model, null, (d) => deleteItems(d, ids));
  model.select([]);
}

/** Inspector edit of signal `id`: `fn(signal, length)` returns the new signal; coalesces per `${id}-${key}`. */
export function updateSignal(model, id, key, fn) {
  editWave(model, `${id}-${key}`, (d) => updateSignalIn(d, id, fn));
}

/** Inspector edit of cursor `id`: `fn(cursor, diagram)` returns the new cursor. */
export function updateCursor(model, id, key, fn) {
  editWave(model, `${id}-${key}`, (d) => updateCursorIn(d, id, fn));
}

/** Inspector edit of note `id`: `fn(note, diagram)` returns the new note. */
export function updateNote(model, id, key, fn) {
  editWave(model, `${id}-${key}`, (d) => updateNoteIn(d, id, fn));
}

/** Inspector edit of diagram-wide fields: `fn(diagram)` returns the new diagram; coalesces per `diagram-${key}`. */
export function updateDiagram(model, key, fn) {
  editWave(model, `diagram-${key}`, fn);
}

/** Places a cursor at `t` (clamped, labelled t_n; see `makeCursor`), selects it and returns its id. */
export function addCursorAt(model, t, opts = {}) {
  const w = waveOf(model);
  if (!w) return null;
  const c = makeCursor(w, t, opts);
  editWave(model, null, (d) => addCursor(d, c));
  model.select([c.id]);
  return c.id;
}

/** Appends note `n`, selects it and returns its id. */
export function addNoteItem(model, n) {
  if (model.doc.wave == null) return null;
  editWave(model, null, (d) => addNote(d, n));
  model.select([n.id]);
  return n.id;
}

// MARK: - Files (what document.mjs does once its wave codec hook is installed)

/** Decodes a `.schemx` text and the diagram in it (`wave` decoded with defaults, or null). */
export function decodeWaveDocument(input) {
  const doc = decodeSchematic(input);
  return doc.wave == null ? doc : { ...doc, wave: decodeWaveDiagram(doc.wave) };
}

/** JSON value of a document whose `wave` is a decoded diagram (note points written as [x, y]). */
export function waveDocumentToJSON(doc) {
  const o = schematicToJSON({ ...doc, wave: null });
  if (doc.wave != null) o.wave = waveDiagramToJSON(decodeWaveDiagram(doc.wave));
  return o;
}

/** File text of a document whose `wave` is a decoded diagram. */
export function encodeWaveDocument(doc) {
  return doc.wave == null ? encodeSchematic(doc) : stringifySorted(waveDocumentToJSON(doc));
}
