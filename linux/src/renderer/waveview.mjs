// The waveform canvas (port of the macOS app's WaveCanvasView): the timing diagram with its
// editing aids (tick lines and numbers, row highlight, hovered cell, handles, tool previews), the
// wave tools, hit testing and every mouse and keyboard interaction, on an HTML canvas with pointer
// events. Implements the document-view interface of views.mjs. The DocumentModel stays the only
// source of truth: edits and hit tests use the pure helpers of waveform.mjs and wavemodel.mjs, and
// the view keeps just the transient interaction state (drag, active point, zoom and pan).

import { P, add, sub, mul, length, rounded, midX, midY } from '../model/geometry.mjs';
import { renderItems, textDraw } from '../model/symbols.mjs';
import { textItem } from '../model/textengine.mjs';
import { docsEqual } from '../model/document.mjs';
import * as W from '../model/waveform.mjs';
import * as WM from '../model/wavemodel.mjs';
import { themeById } from './themes.mjs';
import { h } from './dom.mjs';
import { waveSidebar, waveInspector, waveInspectorSignature } from './wavepanels.mjs';

const DOUBLE_CLICK_MS = 500;
const DOUBLE_CLICK_PX = 4;

/** A theme colour `rgba(r, g, b, a)` with its alpha replaced. */
const withAlpha = (rgba, a) => rgba.replace(/,\s*[\d.]+\)$/, `, ${a})`);

export class WaveView {
  constructor(app) {
    this.app = app;
    this.model = null;
    this.zoom = 2;
    this.offset = P(0, 0);
    this.pendingFit = true;
    this.drag = { type: 'none' };
    this.didChange = false;
    this.mouseWorld = null;
    /** Selected point of a freehand analog signal: `{id, index}`. */
    this.activePoint = null;
    this.mods = { shift: false, alt: false, ctrl: false };
    this.leftDown = false;
    this.lastClick = null;
    this.frameRequested = false;
    this.width = 0;
    this.height = 0;
  }

  // MARK: Document-view interface

  mount(container, model) {
    this.model = model;
    this.canvas = h('canvas', { className: 'schematic-canvas' });
    this.hint = h('div', { className: 'canvas-hint' },
      h('div', { text: 'Add a signal from the sidebar, or press its key' }),
      h('div', { className: 'mono', text: '1 clock · 2 digital · 3 bus · 4 analog · C cursor · T text · A arrow · D dimension' }));
    container.append(this.canvas, this.hint);
    this.container = container;
    this.ctx = this.canvas.getContext('2d');
    if (model.viewOffset) {
      this.zoom = model.viewZoom;
      this.offset = model.viewOffset;
      this.pendingFit = false;
    } else {
      this.pendingFit = true;
    }
    const c = this.canvas;
    this.listeners = [
      [c, 'pointerdown', (e) => this.onPointerDown(e)],
      [c, 'pointermove', (e) => this.onPointerMove(e)],
      [c, 'pointerup', (e) => this.onPointerUp(e)],
      [c, 'pointercancel', (e) => this.onPointerUp(e)],
      [c, 'pointerleave', () => this.onPointerLeave()],
      [c, 'wheel', (e) => this.onWheel(e), { passive: false }],
      [c, 'contextmenu', (e) => e.preventDefault()],
      [c, 'dblclick', (e) => e.preventDefault()],
    ];
    for (const [t, type, fn, opt] of this.listeners) t.addEventListener(type, fn, opt);
    this.unsubscribe = model.subscribe(() => this.redraw());
    this.resizeObserver = new ResizeObserver(() => this.resize());
    this.resizeObserver.observe(container);
    this.resize();
  }

  unmount() {
    this.saveViewState();
    for (const [t, type, fn, opt] of this.listeners) t.removeEventListener(type, fn, opt);
    this.unsubscribe();
    this.resizeObserver.disconnect();
    this.canvas.remove();
    this.hint.remove();
    this.app.setWaveTime(null);
    this.model = null;
  }

  saveViewState() {
    if (!this.model) return;
    this.model.viewZoom = this.zoom;
    this.model.viewOffset = this.offset;
  }

  resize() {
    const r = this.container.getBoundingClientRect();
    this.width = r.width;
    this.height = r.height;
    const dpr = window.devicePixelRatio || 1;
    this.canvas.width = Math.max(1, Math.round(r.width * dpr));
    this.canvas.height = Math.max(1, Math.round(r.height * dpr));
    this.canvas.style.width = `${r.width}px`;
    this.canvas.style.height = `${r.height}px`;
    this.draw();
  }

  /** Requests a redraw on the next animation frame. */
  redraw() {
    if (this.frameRequested || !this.model) return;
    this.frameRequested = true;
    requestAnimationFrame(() => {
      this.frameRequested = false;
      if (this.model) this.draw();
    });
  }

  sidebar(container, panel) {
    waveSidebar(this.app, this.model, container, panel);
    return true;
  }

  inspector(container, panel) {
    waveInspector(this.app, this.model, container, panel);
    return true;
  }

  inspectorSignature(model) { return waveInspectorSignature(model); }

  // MARK: Model access

  /** The decoded diagram of the document (cached per diagram object). */
  diagram() { return W.asWaveDiagram(this.model.doc.wave); }

  layout(d = this.diagram()) { return new W.WaveLayout(d, this.model.doc.settings); }

  /** The document `original` with its diagram replaced by `fn(diagram)` (drag previews). */
  edited(original, fn) { return WM.docWithWave(original, fn(W.asWaveDiagram(original.wave))); }

  // MARK: Coordinates

  toWorld(v) { return P((v.x - this.offset.x) / this.zoom, (v.y - this.offset.y) / this.zoom); }
  toView(w) { return P(w.x * this.zoom + this.offset.x, w.y * this.zoom + this.offset.y); }

  local(e) {
    const r = this.canvas.getBoundingClientRect();
    return P(e.clientX - r.left, e.clientY - r.top);
  }

  setMods(e) { this.mods = { shift: e.shiftKey, alt: e.altKey, ctrl: e.ctrlKey || e.metaKey }; }

  // MARK: Zoom

  publishZoom() {
    this.saveViewState();
    if (this.app.zoom !== this.zoom) this.app.setZoom(this.zoom);
  }

  zoomBy(factor, v = null) {
    const c = v ?? P(this.width / 2, this.height / 2);
    const w = this.toWorld(c);
    this.zoom = Math.max(0.25, Math.min(16, this.zoom * factor));
    this.offset = P(c.x - w.x * this.zoom, c.y - w.y * this.zoom);
    this.publishZoom();
    this.redraw();
  }

  zoomStep(factor) { this.zoomBy(factor); }
  actualSize() { this.zoomBy(1 / this.zoom); }

  /** Frames everything drawn plus the cell area (`waveBounds`), 50 px of padding, zoom 0.25…4. */
  zoomToFit() {
    if (!this.model || this.width <= 20 || this.height <= 20) return;
    const d = this.diagram();
    if (!d) return;
    const b = W.waveBounds(d, this.model.doc.settings);
    const pad = 50;
    const z = Math.min((this.width - 2 * pad) / Math.max(b.width, 1), (this.height - 2 * pad) / Math.max(b.height, 1));
    this.zoom = Math.max(0.25, Math.min(4, z));
    this.offset = P(this.width / 2 - midX(b) * this.zoom, this.height / 2 - midY(b) * this.zoom);
    this.publishZoom();
    this.redraw();
  }

  toolChanged() {
    this.updateCursor();
    this.redraw();
  }

  updateCursor() {
    if (!this.canvas) return;
    this.canvas.style.cursor = this.drag.type === 'pan' ? 'grabbing' : (this.app.waveTool === 'select' ? 'default' : 'crosshair');
  }

  // MARK: Drawing

  draw() {
    if (!this.model) return;
    if (this.pendingFit && this.width > 20) {
      this.pendingFit = false;
      this.zoomToFit();
    }
    const ctx = this.ctx;
    const dpr = this.canvas.width / Math.max(1, this.width);
    const pal = themeById(this.app.theme).canvas;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = pal.bg;
    ctx.fillRect(0, 0, this.width, this.height);
    const d = this.diagram();
    this.hint.hidden = d != null && d.signals.length > 0;
    if (!d) return;
    const m = this.model;
    const s = m.doc.settings;
    const L = this.layout(d);
    ctx.save();
    ctx.translate(this.offset.x, this.offset.y);
    ctx.scale(this.zoom, this.zoom);
    this.drawBackdrop(ctx, pal, L);
    for (const item of W.scene(d, s)) renderItems(item.items, ctx, s, m.selection.has(item.id) ? pal.selection : pal.ink, pal.bg);
    this.drawHandles(ctx, pal, L);
    this.drawPreview(ctx, pal, L);
    ctx.restore();
  }

  /** Screen-only aids: selected-row highlight, tick lines, tick numbers, hovered cell. */
  drawBackdrop(ctx, pal, L) {
    const m = this.model;
    const d = L.d;
    const top = L.cursorTop, bottom = Math.max(L.bottom, d.rowHeight);
    ctx.fillStyle = pal.bandFill;
    for (const r of L.rows) if (m.selection.has(r.id)) ctx.fillRect(0, r.top - 4, L.x1 + 4, r.height + 8);
    if (d.showTicks) {
      const major = new Path2D(), minor = new Path2D();
      for (let i = 0; i <= d.length; i++) {
        const p = i % 4 === 0 ? major : minor;
        p.moveTo(L.x(i), top);
        p.lineTo(L.x(i), bottom + 4);
      }
      ctx.lineWidth = 1 / this.zoom;
      ctx.setLineDash([]);
      ctx.strokeStyle = pal.gridMajor;
      ctx.stroke(major);
      ctx.strokeStyle = pal.gridDot;
      ctx.stroke(minor);
      const size = Math.max(6, 9 / this.zoom);
      const step = d.tickWidth * this.zoom < 18 ? 4 : 1;
      const numbers = [];
      for (let i = 0; i <= d.length; i += step) {
        numbers.push(textDraw(textItem([String(i)], P(L.x(i), bottom + 6), { h: 'center', v: 'top', size, italic: false })));
      }
      renderItems(numbers, ctx, m.doc.settings, pal.gridMajor, pal.bg);
    }
    // Hovered cell of a digital or bus row.
    const w = this.mouseWorld;
    if (this.app.waveTool === 'select' && this.drag.type === 'none' && w && w.x >= L.x0 && w.x < L.x1) {
      const r = L.rowAt(w.y);
      const sig = r ? d.signals[r.index] : null;
      if (sig && (sig.kind === 'digital' || sig.kind === 'bus')) {
        ctx.fillStyle = withAlpha(pal.ghost, 0.12);
        ctx.fillRect(L.x(Math.floor(L.t(w.x))), r.top - 2, d.tickWidth, r.height + 4);
      }
    }
  }

  handleRect(p) {
    const hh = 3.5 / this.zoom;
    return { x: p.x - hh, y: p.y - hh, width: 2 * hh, height: 2 * hh };
  }

  /** Square handles: points of selected freehand rows (the active one filled), ends of selected arrows and dimensions. */
  drawHandles(ctx, pal, L) {
    const m = this.model;
    ctx.lineWidth = 1.2 / this.zoom;
    ctx.setLineDash([]);
    const handle = (p, filled) => {
      const r = this.handleRect(p);
      ctx.fillStyle = filled ? pal.selection : pal.bg;
      ctx.fillRect(r.x, r.y, r.width, r.height);
      ctx.strokeStyle = pal.selection;
      ctx.strokeRect(r.x, r.y, r.width, r.height);
    };
    for (const sig of L.d.signals) {
      if (!m.selection.has(sig.id) || sig.kind !== 'analog' || sig.shape !== 'points') continue;
      const r = L.row(sig.id);
      sig.points.forEach((p, i) => {
        const active = this.activePoint != null && this.activePoint.id === sig.id && this.activePoint.index === i;
        handle(P(L.x(p.t), r.y(p.v)), active);
      });
    }
    for (const n of L.d.notes) {
      if (!m.selection.has(n.id) || n.kind === 'text') continue;
      handle(L.point(n.a), false);
      handle(L.point(n.b), false);
    }
  }

  drawPreview(ctx, pal, L) {
    const s = this.model.doc.settings;
    if (this.drag.type === 'create') {
      const n = { kind: this.drag.kind, a: this.drag.start, b: this.drag.current, text: '', fontSize: 0, dashed: false };
      renderItems(W.noteItems(n, L), ctx, s, pal.ghost, pal.bg);
      return;
    }
    const w = this.mouseWorld;
    if (!w || this.app.waveTool !== 'cursor') return;
    const c = { t: W.snapT(L.t(w.x), 0.5, this.mods.alt), label: '', dashed: true, labelBelow: false };
    renderItems(W.cursorItems(c, L), ctx, s, pal.ghost, pal.bg);
  }

  // MARK: Hit testing (tolerances in screen pixels)

  hitNote(L, w) { return W.hitNote(L, w, 4 / this.zoom); }
  hitNoteHandle(L, w) { return W.hitNoteHandle(L, w, this.model.selection, 5.5 / this.zoom); }
  hitCursor(L, w) { return W.hitCursor(L, w, 4 / this.zoom); }
  hitPoint(L, sig, row, w) { return W.hitPoint(L, sig, row, w, 5 / this.zoom); }

  // MARK: Pointer input

  /** Click count of a press: synthetic test events carry it in `detail`, like an NSEvent's clickCount. */
  clickCount(e, v) {
    if (!e.isTrusted) return e.detail || 1;
    const prev = this.lastClick;
    const n = prev && e.timeStamp - prev.time < DOUBLE_CLICK_MS && length(sub(v, prev.v)) <= DOUBLE_CLICK_PX ? prev.n + 1 : 1;
    this.lastClick = { time: e.timeStamp, v, n };
    return n;
  }

  onPointerDown(e) {
    this.setMods(e);
    const v = this.local(e);
    if (e.button === 1) {
      e.preventDefault();
      if (e.isTrusted) this.canvas.setPointerCapture(e.pointerId);
      this.drag = { type: 'pan', startView: v, startOffset: this.offset };
      this.updateCursor();
      return;
    }
    if (e.button === 2) {
      this.rightMouseDown(v);
      return;
    }
    if (e.button !== 0) return;
    if (e.isTrusted) this.canvas.setPointerCapture(e.pointerId);
    this.app.claimKeyboard();
    this.leftDown = true;
    this.mouseDown(v, this.clickCount(e, v));
  }

  onPointerMove(e) {
    this.setMods(e);
    const v = this.local(e);
    if (this.drag.type === 'pan') {
      this.offset = add(this.drag.startOffset, sub(v, this.drag.startView));
      this.saveViewState();
      this.redraw();
      return;
    }
    if (this.leftDown) this.mouseDragged(v);
    else this.mouseMoved(v);
  }

  onPointerUp(e) {
    this.setMods(e);
    if (this.drag.type === 'pan') {
      this.drag = { type: 'none' };
      this.updateCursor();
      return;
    }
    if (!this.leftDown) return;
    this.leftDown = false;
    this.mouseUp();
  }

  onPointerLeave() {
    if (this.leftDown) return;
    this.mouseWorld = null;
    this.app.setWaveTime(null);
    this.redraw();
  }

  mouseMoved(v) {
    const w = this.toWorld(v);
    this.mouseWorld = w;
    const d = this.diagram();
    if (d) this.app.setWaveTime(rounded(this.layout(d).t(w.x) * 100) / 100);
    this.updateCursor();
    this.redraw();
  }

  mouseDown(v, clicks) {
    const app = this.app;
    const m = this.model;
    app.focusHandled = app.focusToken;      // a new click cancels any unused focus request
    const d = this.diagram();
    if (!d) return;
    const L = this.layout(d);
    const w = this.toWorld(v);
    this.mouseWorld = w;
    this.didChange = false;
    const shift = this.mods.shift || this.mods.ctrl;
    const alt = this.mods.alt;

    switch (app.waveTool) {
      case 'cursor':
        WM.addCursorAt(m, W.snapT(L.t(w.x), 0.5, alt));
        app.setWaveTool('select');
        return;
      case 'text':
        WM.addNoteItem(m, W.newWaveNote('text', W.snapNotePoint(L, w, alt), null, 'Text'));
        app.setWaveTool('select');
        app.showProperties();
        app.requestFocus();
        return;
      case 'arrow': case 'dimension': {
        const p = W.snapNotePoint(L, w, alt);
        this.drag = { type: 'create', kind: app.waveTool, start: p, current: p };
        this.redraw();
        return;
      }
      default:
        break;
    }

    this.activePoint = null;
    if (clicks === 2) {
      const id = this.hitNote(L, w) ?? this.hitCursor(L, w) ?? L.rowAt(w.y)?.id;
      if (id) {
        m.select([id]);
        app.showProperties();
        app.requestFocus();
        return;
      }
    }
    const nh = this.hitNoteHandle(L, w);
    if (nh) {
      this.drag = { type: 'note', id: nh.id, handle: nh.handle, start: w, original: m.doc };
      return;
    }
    const nid = this.hitNote(L, w);
    if (nid) {
      m.select(shift ? symmetricDifference(m.selection, [nid]) : [nid]);
      this.drag = { type: 'note', id: nid, handle: 0, start: w, original: m.doc };
      return;
    }
    const cid = this.hitCursor(L, w);
    if (cid) {
      m.select(shift ? symmetricDifference(m.selection, [cid]) : [cid]);
      this.drag = { type: 'cursor', id: cid, original: m.doc };
      return;
    }
    const r = L.rowAt(w.y);
    const sig = r ? d.signals[r.index] : null;
    if (!sig) {
      if (!shift) m.select([]);
      this.redraw();
      return;
    }
    if (shift) {
      m.select(symmetricDifference(m.selection, [sig.id]));
      return;
    }
    m.select([sig.id]);
    if (w.x < L.x0) {
      this.drag = { type: 'row', id: sig.id, original: m.doc };
      return;
    }
    if (!(w.x < L.x1 + 2)) return;
    const cell = W.cellAt(L, w.x);
    switch (sig.kind) {
      case 'digital': {
        const original = m.doc;
        this.drag = { type: 'paint', id: sig.id, value: W.cellClickValue(sig, cell, d.length, alt), from: cell, original };
        m.pushUndo(original);
        this.didChange = true;
        this.paint(cell);
        break;
      }
      case 'bus':
        WM.editWave(m, null, (dd) => W.clickBusCell(dd, sig.id, cell, alt));
        break;
      case 'analog': {
        if (sig.shape !== 'points') return;
        const i = this.hitPoint(L, sig, r, w);
        if (i >= 0) {
          this.activePoint = { id: sig.id, index: i };
          this.drag = { type: 'point', id: sig.id, index: i, original: m.doc };
        } else {
          const p = W.wavePoint(Math.min(d.length, Math.max(0, W.snapT(L.t(w.x), 0.25, alt))), W.snapV(r.v(w.y), alt));
          let index = 0;
          WM.editWave(m, null, (dd) => {
            const res = W.addAnalogPoint(dd, sig.id, p);
            index = res.index;
            return res.diagram;
          });
          this.activePoint = { id: sig.id, index };
          this.drag = { type: 'point', id: sig.id, index, original: m.doc };
          this.didChange = true;           // adding the point already recorded the undo step
        }
        break;
      }
      default:
        break;
    }
    this.redraw();
  }

  /** Digital drag painting: the cells from the press to `to` take the painted level (one undo step). */
  paint(to) {
    const dr = this.drag;
    this.model.setDoc(this.edited(dr.original, (od) => W.paintLevels(od, dr.id, dr.value, dr.from, to)));
  }

  beginChange(original) {
    if (!this.didChange) {
      this.model.pushUndo(original);
      this.didChange = true;
    }
  }

  /** Shows a drag preview `next` (built from the drag's original), recording the undo step on the first change. */
  preview(original, next) {
    if (docsEqual(next, this.model.doc)) return;
    this.beginChange(original);
    this.model.setDoc(next);
  }

  mouseDragged(v) {
    const m = this.model;
    const d = this.diagram();
    if (!d) return;
    const L = this.layout(d);
    const w = this.toWorld(v);
    this.mouseWorld = w;
    const alt = this.mods.alt;
    const dr = this.drag;
    switch (dr.type) {
      case 'paint':
        this.paint(W.cellAt(L, w.x));
        break;
      case 'point': {
        const r = L.row(dr.id);
        if (!r) return;
        this.preview(dr.original, this.edited(dr.original,
          (od) => W.moveAnalogPoint(od, dr.id, dr.index, W.snapT(L.t(w.x), 0.25, alt), W.snapV(r.v(w.y), alt))));
        break;
      }
      case 'cursor':
        this.preview(dr.original, this.edited(dr.original, (od) => W.setCursorTime(od, dr.id, W.snapT(L.t(w.x), 0.5, alt))));
        break;
      case 'note':
        if (dr.handle === 0) {
          const d0 = sub(L.notePoint(w), L.notePoint(dr.start));
          const dt = W.snapT(d0.x, 0.25, alt), dy = rounded(d0.y / 2) * 2;
          this.preview(dr.original, this.edited(dr.original, (od) => W.moveNote(od, dr.id, dt, dy)));
        } else {
          this.preview(dr.original, this.edited(dr.original, (od) => W.setNoteHandle(od, dr.id, dr.handle, W.snapNotePoint(L, w, alt), L)));
        }
        break;
      case 'row': {
        const od = W.asWaveDiagram(dr.original.wave);
        const from = W.signalIndex(od, dr.id);
        if (from < 0) return;
        const to = W.rowDropIndex(new W.WaveLayout(od, dr.original.settings), w.y);
        if (to === from) {
          if (!docsEqual(m.doc, dr.original)) m.setDoc(dr.original);
          return;
        }
        this.preview(dr.original, WM.docWithWave(dr.original, W.moveSignalTo(od, dr.id, to)));
        break;
      }
      case 'create': {
        let b = W.snapNotePoint(L, w, alt);
        if (dr.kind === 'dimension') b = W.constrainDimension(L, dr.start, b);
        dr.current = b;
        break;
      }
      default:
        break;
    }
    this.redraw();
  }

  mouseUp() {
    const m = this.model;
    const app = this.app;
    if (this.drag.type === 'create') {
      const { kind, start, current } = this.drag;
      this.drag = { type: 'none' };
      WM.addNoteItem(m, W.noteFromDrag(this.layout(), kind, start, current));
      app.setWaveTool('select');
      app.showProperties();
      app.requestFocus();
    }
    this.didChange = false;
    this.drag = { type: 'none' };
    this.redraw();
  }

  rightMouseDown(v) {
    if (this.app.waveTool !== 'select') {
      this.app.setWaveTool('select');
      return;
    }
    this.showContextMenu(this.toWorld(v));
  }

  onWheel(e) {
    e.preventDefault();
    this.setMods(e);
    const v = this.local(e);
    const unit = e.deltaMode === 1 ? 16 : (e.deltaMode === 2 ? this.height : 1);
    let dx = -e.deltaX * unit, dy = -e.deltaY * unit;
    const ctrl = e.ctrlKey || e.metaKey;
    const zoomGesture = this.app.wheelZooms ? !(ctrl || e.shiftKey) : ctrl;
    if (zoomGesture) {
      // A wheel notch arrives as one large step, a pinch or touchpad as many small ones.
      const k = Math.abs(dy) >= 50 ? 0.0015 : 0.01;
      this.zoomBy(Math.exp(dy * k), v);
      return;
    }
    if (e.shiftKey && dx === 0) { dx = dy; dy = 0; }
    this.offset = add(this.offset, P(dx, dy));
    this.saveViewState();
    if (this.mouseWorld) this.mouseWorld = add(this.mouseWorld, mul(P(-dx, -dy), 1 / this.zoom));
    this.redraw();
  }

  // MARK: Context menu

  async showContextMenu(w) {
    const m = this.model;
    const app = this.app;
    const d = this.diagram();
    if (!d || app.waveTool !== 'select') return;
    const L = this.layout(d);
    const items = [];
    const actions = new Map();
    const item = (label, fn) => {
      const key = `item${actions.size}`;
      actions.set(key, fn);
      return { id: key, label };
    };
    const add_ = (label, fn) => items.push(item(label, fn));
    const sep = () => items.push({ type: 'separator' });
    const editSignal = (id, fn) => WM.editWave(m, null, (dd) => W.updateSignalIn(dd, id, fn));

    const hit = this.hitNote(L, w) ?? this.hitCursor(L, w);
    const r = hit ? null : L.rowAt(w.y);
    const sig = r ? d.signals[r.index] : null;
    if (hit) {
      if (!m.selection.has(hit)) m.select([hit]);
    } else if (sig) {
      if (!m.selection.has(sig.id)) m.select([sig.id]);
      const cell = W.cellAt(L, w.x);
      const inCells = w.x >= L.x0 && w.x < L.x1;
      if (inCells && sig.kind === 'digital') {
        for (const [title, c] of [['High (1)', '1'], ['Low (0)', '0'], ['Unknown (X)', 'x'], ['High-Z (Z)', 'z']]) {
          add_(title, () => editSignal(sig.id, (s, len) => W.setLevel(s, cell, c, len)));
        }
        sep();
      } else if (inCells && sig.kind === 'bus') {
        add_('New Value Starts Here', () => editSignal(sig.id, (s, len) => W.setBusStart(s, cell, true, len)));
        add_('Continue Previous Value', () => editSignal(sig.id, (s, len) => W.setBusStart(s, cell, false, len)));
        for (const [title, c] of [['Unknown (X)', 'x'], ['High-Z (Z)', 'z']]) {
          add_(title, () => editSignal(sig.id, (s, len) => W.setBusState(s, cell, c, len)));
        }
        sep();
      }
      add_('Move Row Up', () => WM.moveSignal(m, sig.id, -1));
      add_('Move Row Down', () => WM.moveSignal(m, sig.id, 1));
      sep();
    } else {
      m.select([]);
    }
    const t = W.snapT(L.t(w.x), 0.5);
    add_('Add Vertical Cursor Here', () => WM.addCursorAt(m, t, { uniqueLabel: false }));
    items.push({ label: 'Add Signal', submenu: W.SIGNAL_KINDS.map((k) => item(k.title, () => WM.addSignal(m, k.id))) });
    if (m.selection.size > 0) {
      sep();
      add_('Duplicate', () => m.duplicate());
      add_('Delete', () => m.deleteSelection());
      add_('Properties…', () => { app.showProperties(); app.requestFocus(); });
    }
    const chosen = await app.api.popupMenu(items);
    if (chosen != null && actions.has(chosen) && this.model === m) actions.get(chosen)();
  }

  // MARK: Keyboard

  /** Handles a keydown aimed at the drawing; returns true when it was used. */
  handleKey(e) {
    const m = this.model;
    if (!m || e.ctrlKey || e.metaKey) return false;
    this.setMods(e);
    const big = e.shiftKey, fine = e.altKey;
    switch (e.key) {
      case 'Escape':
        if (this.drag.type === 'create') { this.drag = { type: 'none' }; this.redraw(); }
        else if (this.app.waveTool !== 'select') this.app.setWaveTool('select');
        else if (this.activePoint) { this.activePoint = null; this.redraw(); }
        else m.select([]);
        return true;
      case 'Backspace': case 'Delete': {
        const ap = this.activePoint;
        if (ap) {
          WM.editWave(m, null, (dd) => W.deleteAnalogPoint(dd, ap.id, ap.index));
          this.activePoint = null;
          this.redraw();
        } else {
          m.deleteSelection();
        }
        return true;
      }
      case 'Enter':
        if (m.selection.size > 0) { this.app.showProperties(); this.app.requestFocus(); }
        return true;
      case 'ArrowLeft': case 'ArrowRight':
        WM.nudgeWave(m, (fine ? 0.05 : (big ? 2 : 0.5)) * (e.key === 'ArrowLeft' ? -1 : 1), 0);
        return true;
      case 'ArrowUp': case 'ArrowDown': {
        const up = e.key === 'ArrowUp';
        const [only] = m.selection;
        const d = this.diagram();
        if (m.selection.size === 1 && d && W.signalIndex(d, only) >= 0) WM.moveSignal(m, only, up ? -1 : 1);
        else WM.nudgeWave(m, 0, (fine ? 1 : (big ? 10 : 2)) * (up ? -1 : 1));
        return true;
      }
      default:
        break;
    }
    if (e.key.length !== 1) return false;
    switch (e.key.toLowerCase()) {
      case 'c': this.app.setWaveTool('cursor'); return true;
      case 't': this.app.setWaveTool('text'); return true;
      case 'a': this.app.setWaveTool('arrow'); return true;
      case 'd': this.app.setWaveTool('dimension'); return true;
      case 'f': this.zoomToFit(); return true;
      case '1': WM.addSignal(m, 'clock'); return true;
      case '2': WM.addSignal(m, 'digital'); return true;
      case '3': WM.addSignal(m, 'bus'); return true;
      case '4': WM.addSignal(m, 'analog'); return true;
      default: return false;
    }
  }
}

function symmetricDifference(set, ids) {
  const out = new Set(set);
  for (const id of ids) if (out.has(id)) out.delete(id); else out.add(id);
  return out;
}
