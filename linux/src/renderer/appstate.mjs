// Application state of the window (port of AppModel): open documents (tabs), the active tools,
// panel visibility, preferences, and the document commands (open, save, close, clipboard).
// Views and panels subscribe with `on(fn)` and re-render; documents live in DocumentModels.

import { DocumentModel } from '../model/docmodel.mjs';
import { newSchematic, decodeSchematic, isEmptyDoc, schematicToJSON } from '../model/document.mjs';
import { Tool, toolsEqual } from '../model/palette.mjs';
import { exampleNamed } from '../model/examples.mjs';
import { newWaveformDocument } from '../model/wavemodel.mjs';
import { P, GRID } from '../model/geometry.mjs';
import { clipboardPNG } from './exportrender.mjs';
import { installFonts } from './measurer.mjs';

const baseName = (p) => p.split('/').pop();

export class App {
  constructor(api, init) {
    this.api = api;
    this.settings = init.settings;
    this.docs = [];
    this.activeId = null;
    this.tool = Tool.select;
    /** Tool of waveform tabs: 'select', 'cursor', 'text', 'arrow' or 'dimension'. */
    this.waveTool = 'select';
    /** Time under the mouse on a waveform canvas, in ticks (null when the mouse is elsewhere). */
    this.waveTime = null;
    this.placeRot = 0;
    this.placeFlip = false;
    this.sidebarMode = init.settings.sidebarMode;
    this.showInspector = init.settings.showInspector;
    this.showGrid = init.settings.showGrid;
    this.wheelZooms = init.settings.wheelZooms;
    this.theme = init.theme ?? init.settings.theme;
    this.cursor = null;
    this.zoom = 2;
    /** Bumped to ask the Properties panel to focus its main text field. */
    this.focusToken = 0;
    /** Last focus request already acted on, so a stale request cannot grab focus later. */
    this.focusHandled = 0;
    this.showExport = false;
    this.untitledCounter = 0;
    /** Pastes since the last copy, per document (each paste lands 2 grid further). */
    this.pasteCounts = new WeakMap();
    /** The active document's view (set by the shell). */
    this.view = null;
    this.listeners = new Set();
    this.unsubscribers = new Map();
    /** Document font family → installed family (shared with the text measurer). */
    this.aliases = init.aliases;
  }

  on(fn) {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  emit(what) {
    for (const fn of this.listeners) fn(what);
  }

  get active() {
    return this.docs.find((d) => d.id === this.activeId) ?? null;
  }

  // MARK: Tools and view state

  setTool(t) {
    if (!toolsEqual(this.tool, t)) {
      this.placeRot = 0;
      this.placeFlip = false;
    }
    this.tool = t;
    this.view?.toolChanged?.();
    this.emit('tool');
  }

  setWaveTool(t) {
    this.waveTool = t;
    this.view?.toolChanged?.();
    this.emit('tool');
  }

  setWaveTime(t) {
    if (t === this.waveTime) return;
    this.waveTime = t;
    this.emit('cursor');
  }

  setPlacement(rot, flip) {
    this.placeRot = rot;
    this.placeFlip = flip;
  }

  setCursor(p) {
    if (p === this.cursor || (p && this.cursor && p.x === this.cursor.x && p.y === this.cursor.y)) return;
    this.cursor = p;
    this.emit('cursor');
  }

  setZoom(z) {
    this.zoom = z;
    this.emit('zoom');
  }

  showProperties() {
    if (!this.showInspector) this.toggleInspector();
  }

  requestFocus() {
    this.focusToken += 1;
    this.emit('focus');
  }

  /** Gives the keyboard back to the drawing (a click on the canvas). */
  claimKeyboard() {
    const a = document.activeElement;
    if (a && a !== document.body && typeof a.blur === 'function') a.blur();
  }

  persist(patch) {
    Object.assign(this.settings, patch);
    this.api.setSettings(patch).catch((e) => console.error(`settings: ${e.message}`));
  }

  setTheme(id) {
    this.theme = id;
    this.persist({ theme: id });
    this.emit('theme');
  }

  toggleGrid() {
    this.showGrid = !this.showGrid;
    this.persist({ showGrid: this.showGrid });
    this.emit('view');
  }

  toggleWheelZoom() {
    this.wheelZooms = !this.wheelZooms;
    this.persist({ wheelZooms: this.wheelZooms });
    this.emit('view');
  }

  setSidebarMode(mode) {
    this.sidebarMode = mode;
    this.persist({ sidebarMode: mode });
    this.emit('layout');
  }

  toggleSidebar() {
    this.setSidebarMode(this.sidebarMode == null ? 'components' : null);
  }

  toggleInspector() {
    this.showInspector = !this.showInspector;
    this.persist({ showInspector: this.showInspector });
    this.emit('layout');
  }

  // MARK: Documents

  /**
   * Resolves the installed substitute of a drawing's font family that fontconfig picks, so canvas,
   * measurement and SVG outlines all use the same face; the view redraws when it changes.
   */
  async ensureFont(family) {
    if (family in this.aliases) return;
    Object.assign(this.aliases, await this.api.resolveFonts([family]));
    installFonts(this.aliases);
    this.emit('view');
  }

  addModel(model) {
    this.ensureFont(model.doc.settings.fontFamily).catch((e) => console.error(`font ${model.doc.settings.fontFamily}: ${e.message}`));
    this.docs.push(model);
    this.unsubscribers.set(model.id, model.subscribe(() => this.emit('doc')));
    this.activate(model.id);
    return model;
  }

  activate(id) {
    this.activeId = id;
    this.emit('active');
  }

  newDocument(doc = newSchematic(), name = null) {
    let title = name;
    if (title == null) {
      this.untitledCounter += 1;
      title = `Untitled-${this.untitledCounter}`;
    }
    return this.addModel(new DocumentModel({ doc, name: title }));
  }

  /** New timing diagram tab "Waveform-N" (the number is shared with the untitled schematics). */
  newWaveform() {
    this.untitledCounter += 1;
    return this.newDocument(newWaveformDocument(), `Waveform-${this.untitledCounter}`);
  }

  openExample(id) {
    const ex = exampleNamed(id);
    if (!ex) return this.api.alert('Unknown example', `There is no example named "${id}".`);
    let doc;
    try {
      doc = ex.build();
    } catch (e) {
      return this.api.alert(`Couldn't open the example “${ex.title}”`, e.message);
    }
    this.newDocument(doc, ex.title);
    return undefined;
  }

  /** Opens files read by the main process: `[{path, text} | {path, error}]`. */
  async openFiles(list) {
    for (const f of list) {
      const existing = this.docs.find((d) => d.path === f.path);
      if (existing) {
        this.activate(existing.id);
        continue;
      }
      if (f.error) {
        await this.api.alert(`Couldn't open ${baseName(f.path)}`, f.error);
        continue;
      }
      let doc;
      try {
        doc = decodeSchematic(f.text);
      } catch (e) {
        await this.api.alert(`Couldn't open ${baseName(f.path)}`, e.message);
        continue;
      }
      // Replace a pristine untitled tab instead of piling up empty ones.
      const a = this.active;
      if (a && a.path == null && !a.dirty && isEmptyDoc(a.doc)) this.removeModel(a);
      this.addModel(new DocumentModel({ doc, path: f.path, name: baseName(f.path) }));
      await this.api.addRecent(f.path);
    }
  }

  async showOpen() {
    await this.openFiles(await this.api.openDialog());
  }

  async openRecent(path) {
    await this.openFiles([await this.api.readFile(path)]);
  }

  async save(model = this.active, saveAs = false) {
    if (!model) return false;
    try {
      const r = await this.api.saveDocument({ path: model.path, text: model.encoded(), saveAs, suggestedName: model.title });
      if (!r) return false;
      model.markSaved(r.path);
      return true;
    } catch (e) {
      await this.api.alert("Couldn't save", errorText(e));
      return false;
    }
  }

  /** Asks about unsaved changes; false when the user cancelled. */
  async confirmClose(model) {
    if (!model.dirty || isEmptyDoc(model.doc)) return true;
    this.activate(model.id);
    switch (await this.api.confirmSave(model.title)) {
      case 'save': return this.save(model);
      case 'discard': return true;
      default: return false;
    }
  }

  removeModel(model) {
    const i = this.docs.indexOf(model);
    if (i < 0) return;
    this.docs.splice(i, 1);
    this.unsubscribers.get(model.id)();
    this.unsubscribers.delete(model.id);
    if (this.activeId === model.id) this.activeId = this.docs.length ? this.docs[Math.min(i, this.docs.length - 1)].id : null;
  }

  async close(model) {
    if (!(await this.confirmClose(model))) return false;
    this.removeModel(model);
    if (this.docs.length === 0) this.newDocument();
    this.emit('active');
    return true;
  }

  async closeActive() {
    if (this.active) await this.close(this.active);
  }

  async confirmQuit() {
    for (const d of [...this.docs]) if (!(await this.confirmClose(d))) return false;
    return true;
  }

  // MARK: Clipboard (the editable clip is kept by the main process, so it works across tabs)

  async copySelection() {
    const m = this.active;
    if (!m) return;
    if (m.doc.wave) { await this.copyAsImage(); return; }
    if (m.selection.size === 0) return;
    const doc = m.doc, ids = new Set(m.selection);
    const clip = m.selectionClip();
    // The clip uses the file format, so pasting validates it with the document decoder.
    await this.api.setClip(JSON.stringify(schematicToJSON({ version: 2, elements: clip.elements, wires: clip.wires, settings: doc.settings, wave: null })));
    this.pasteCounts.set(m, 0);
    const png = await clipboardPNG(doc, ids);
    if (png) await this.api.copyImage(png);
  }

  async cutSelection() {
    const m = this.active;
    if (!m || m.selection.size === 0) return;
    const copied = this.copySelection();
    m.deleteSelection();
    await copied;
  }

  async paste() {
    const m = this.active;
    if (!m || m.doc.wave) return;
    const text = await this.api.getClip();
    if (!text) return;
    let clip;
    try {
      const o = JSON.parse(text);
      clip = decodeSchematic({ version: 2, elements: o.elements, wires: o.wires });
    } catch (e) {
      await this.api.alert("Couldn't paste", e.message);
      return;
    }
    const n = (this.pasteCounts.get(m) ?? 0) + 1;
    this.pasteCounts.set(m, n);
    m.insertClip(clip, P(GRID * 2 * n, GRID * 2 * n));
  }

  duplicate() {
    this.active?.duplicate();
  }

  /** Copies the whole drawing (or the selection) as a picture for other applications. */
  async copyAsImage() {
    const m = this.active;
    if (!m) return;
    const png = await clipboardPNG(m.doc, m.selection.size ? new Set(m.selection) : null);
    if (png) await this.api.copyImage(png);
  }
}

/** The message of an error from an IPC call (without Electron's "Error invoking remote method" prefix). */
export function errorText(e) {
  return String(e?.message ?? e).replace(/^Error invoking remote method '[^']+': (Error: )?/, '');
}
