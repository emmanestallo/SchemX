// Document views: what the tab host shows for the active document.
//
// A document view implements
//   mount(container, model)  build its DOM inside `container` for DocumentModel `model`
//   unmount()                remove it (and save zoom/pan into model.viewZoom / viewOffset)
//   redraw()                 schedule a repaint
//   zoomStep(factor), zoomToFit(), actualSize()   the View menu's zoom commands
//   handleKey(event) → bool  a keydown aimed at the drawing (no text field focused)
//   toolChanged()            optional: the app's tool changed
//   rotateAction(), mirrorAction(horizontal)      optional: Arrange menu
//   sidebar(container, sidebar) → bool, inspector(container, inspector) → bool
//                            optional providers: fill the sidebar / Properties panel (with the
//                            section/row helpers of the Sidebar and the group/field/track helpers
//                            of the Inspector passed in) and return true, or return false to get
//                            the schematic panels
//   inspectorSignature(model) → string
//                            optional: layout key of the own Properties panel (rebuilt when it
//                            changes, refreshed in place otherwise)
// and exposes `zoom` (1 = actual size). Views are registered per document kind: the schematic view
// and the waveform view.

import { isWave } from '../model/document.mjs';
import { SchematicView } from './schematicview.mjs';
import { WaveView } from './waveview.mjs';

const factories = new Map([
  ['schematic', (app) => new SchematicView(app)],
  ['wave', (app) => new WaveView(app)],
]);

/** Installs the view factory `(app) → view` for documents of `kind` ('schematic' or 'wave'). */
export function registerDocumentView(kind, factory) {
  factories.set(kind, factory);
}

export const documentKind = (doc) => (isWave(doc) ? 'wave' : 'schematic');

export function createDocumentView(app, model) {
  return factories.get(documentKind(model.doc))(app);
}
