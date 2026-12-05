// The schematic canvas: drawing, hit testing and every mouse and keyboard interaction of the
// macOS app's CanvasView, on an HTML canvas with pointer events. Implements the document-view
// interface of views.mjs. The DocumentModel stays the only source of truth: the view keeps just
// the transient interaction state (drag, wire draft, zoom and pan).

import {
  P, GRID, add, sub, mul, isClose, snapped, rounded, length, distanceToSegment, isInterior,
  insetRect, rectContainsPoint, rectContainsRect, invertAffine, applyAffine, midX, midY, linesPath,
} from '../model/geometry.mjs';
import { elementGeometry, allItems, itemsBounds, wireItems, wireHops, analyzeConnectivity, junctionItems, renderItems, sceneItems }
  from '../model/symbols.mjs';
import { makeElement, elementIndex, wireIndex, elementTransform, kindIsResizable, mirrorOrientation, newElement, newWire, isEmptyDoc, docsEqual }
  from '../model/document.mjs';
import { paletteItem, paletteItemForKey, makePaletteElement, Tool, toolIsWire } from '../model/palette.mjs';
import * as Ops from '../model/ops.mjs';
import { themeById } from './themes.mjs';
import { h } from './dom.mjs';

const DOUBLE_CLICK_MS = 500;
const DOUBLE_CLICK_PX = 4;

export class SchematicView {
  constructor(app) {
    this.app = app;
    this.model = null;
    this.zoom = 2;
    this.offset = P(0, 0);
    this.pendingFit = true;
    this.drag = { type: 'none' };
    this.didChange = false;
    this.mouseWorld = null;
    this.draft = [];
    this.bendFlip = false;
    this.mods = { shift: false, alt: false };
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
      h('div', { text: 'Pick a component on the left, or press its key' }),
      h('div', { className: 'mono', text: 'N  NMOS · P  PMOS · R  resistor · C  capacitor · L  inductor · W  wire' }));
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

  // MARK: Coordinates

  toWorld(v) { return P((v.x - this.offset.x) / this.zoom, (v.y - this.offset.y) / this.zoom); }
  toView(w) { return P(w.x * this.zoom + this.offset.x, w.y * this.zoom + this.offset.y); }

  local(e) {
    const r = this.canvas.getBoundingClientRect();
    return P(e.clientX - r.left, e.clientY - r.top);
  }

  snap(w, alt = this.mods.alt) { return snapped(w, alt ? GRID / 2 : GRID); }

  setMods(e) { this.mods = { shift: e.shiftKey, alt: e.altKey }; }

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

  zoomToFit() {
    if (!this.model || this.width <= 20 || this.height <= 20) return;
    const doc = this.model.doc;
    const b = itemsBounds(sceneItems(doc), doc.settings);
    if (b == null) {
      this.zoom = 2;
      this.offset = P(this.width / 2, this.height / 2);
    } else {
      const pad = 60;
      let z = Math.min((this.width - 2 * pad) / Math.max(b.width, 1), (this.height - 2 * pad) / Math.max(b.height, 1));
      z = Math.max(0.25, Math.min(4, z));
      this.zoom = z;
      this.offset = P(this.width / 2 - midX(b) * z, this.height / 2 - midY(b) * z);
    }
    this.publishZoom();
    this.redraw();
  }

  toolChanged() {
    if (this.draft.length > 0 && !toolIsWire(this.app.tool)) this.finishWire();
    this.updateCursor();
    this.redraw();
  }

  updateCursor() {
    if (!this.canvas) return;
    this.canvas.style.cursor = this.drag.type === 'pan' ? 'grabbing' : (this.app.tool.type === 'select' ? 'default' : 'crosshair');
  }

  // MARK: Drawing

  palette() { return themeById(this.app.theme).canvas; }

  draw() {
    if (!this.model) return;
    const ctx = this.ctx;
    const dpr = this.canvas.width / Math.max(1, this.width);
    if (this.pendingFit && this.width > 20) {
      this.pendingFit = false;
      this.zoomToFit();
    }
    const pal = this.palette();
    const m = this.model;
    const doc = m.doc;
    const s = doc.settings;
    this.hint.hidden = !(isEmptyDoc(doc) && this.app.tool.type === 'select');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = pal.bg;
    ctx.fillRect(0, 0, this.width, this.height);
    if (this.app.showGrid) this.drawGrid(ctx, pal);

    const geos = new Map();
    for (const e of doc.elements) geos.set(e.id, elementGeometry(e, s));
    const conn = analyzeConnectivity(doc, geos);

    ctx.save();
    ctx.translate(this.offset.x, this.offset.y);
    ctx.scale(this.zoom, this.zoom);
    const hops = s.wireJumps ? wireHops(doc.wires) : new Map();
    for (const w of doc.wires) {
      renderItems(wireItems(w, s, hops.get(w.id) ?? null), ctx, s, m.selection.has(w.id) ? pal.selection : pal.ink, pal.bg);
    }
    for (const e of doc.elements) {
      renderItems(allItems(geos.get(e.id)), ctx, s, m.selection.has(e.id) ? pal.selection : pal.ink, pal.bg);
    }
    renderItems(junctionItems(conn, s), ctx, s, pal.ink, pal.bg);

    // Unconnected pins: small hollow markers (screen only).
    const pr = Math.max(1.6, 3 / this.zoom);
    ctx.strokeStyle = pal.openPin;
    ctx.lineWidth = Math.max(0.6, 1.2 / this.zoom);
    ctx.setLineDash([]);
    for (const p of conn.openPins) {
      ctx.beginPath();
      ctx.arc(p.x, p.y, pr, 0, 2 * Math.PI);
      ctx.stroke();
    }
    this.drawHandles(ctx, pal, geos);
    this.drawToolPreview(ctx, pal);
    ctx.restore();

    if (this.drag.type === 'band') {
      const a = this.toView(this.drag.start), b = this.toView(this.drag.current);
      const x = Math.min(a.x, b.x), y = Math.min(a.y, b.y), w = Math.abs(a.x - b.x), hgt = Math.abs(a.y - b.y);
      ctx.fillStyle = pal.bandFill;
      ctx.fillRect(x, y, w, hgt);
      ctx.strokeStyle = pal.bandStroke;
      ctx.lineWidth = 1;
      ctx.setLineDash([]);
      ctx.strokeRect(x + 0.5, y + 0.5, Math.max(0, w - 1), Math.max(0, hgt - 1));
    }
  }

  drawGrid(ctx, pal) {
    let step = GRID;
    while (step * this.zoom < 7) step *= 5;
    const a = this.toWorld(P(0, 0)), b = this.toWorld(P(this.width, this.height));
    const x0 = Math.floor(a.x / step) * step, y0 = Math.floor(a.y / step) * step;
    const d = this.zoom >= 3 ? 1.6 : 1.2;
    const minor = new Path2D(), major = new Path2D();
    for (let y = y0; y <= b.y; y += step) {
      const majorRow = rounded(y / step) % 5 === 0;
      for (let x = x0; x <= b.x; x += step) {
        const v = this.toView(P(x, y));
        const target = majorRow && rounded(x / step) % 5 === 0 ? major : minor;
        target.rect(Math.round(v.x) - d / 2, Math.round(v.y) - d / 2, d, d);
      }
    }
    ctx.fillStyle = pal.gridDot;
    ctx.fill(minor);
    ctx.fillStyle = pal.gridMajor;
    ctx.fill(major);
  }

  handleRect(p) {
    const hh = 3.5 / this.zoom;
    return { x: p.x - hh, y: p.y - hh, width: 2 * hh, height: 2 * hh };
  }

  drawHandles(ctx, pal, geos) {
    const m = this.model;
    ctx.lineWidth = 1.2 / this.zoom;
    ctx.setLineDash([]);
    if (m.selection.size <= 3) {
      for (const w of m.doc.wires) {
        if (!m.selection.has(w.id)) continue;
        for (const p of w.points) {
          const r = this.handleRect(p);
          ctx.fillStyle = pal.bg;
          ctx.fillRect(r.x, r.y, r.width, r.height);
          ctx.strokeStyle = pal.selection;
          ctx.strokeRect(r.x, r.y, r.width, r.height);
        }
      }
    }
    const rh = this.resizeHandle();
    if (rh) {
      const r = this.handleRect(rh.point);
      ctx.fillStyle = pal.selection;
      ctx.fillRect(r.x, r.y, r.width, r.height);
    }
    // Light frame around selected labels and text so they read as selected.
    for (const e of m.doc.elements) {
      if (!m.selection.has(e.id)) continue;
      const lb = geos.get(e.id)?.labelBounds;
      if (!lb) continue;
      ctx.strokeStyle = pal.labelFrame;
      ctx.setLineDash([2 / this.zoom, 2 / this.zoom]);
      ctx.strokeRect(lb.x - 1.5, lb.y - 0.5, lb.width + 3, lb.height + 1);
      ctx.setLineDash([]);
    }
  }

  drawToolPreview(ctx, pal) {
    const m = this.model;
    const s = m.doc.settings;
    const t = this.app.tool;
    if (toolIsWire(t)) {
      if (!this.mouseWorld) return;
      const c = this.snap(this.mouseWorld);
      if (this.draft.length > 0) {
        const pts = [...this.draft, ...this.leg(this.draft[this.draft.length - 1], c, this.mods.shift)];
        renderItems([{ type: 'stroke', path: linesPath(pts), width: s.lineWidth, dashed: false }], ctx, s, pal.ghost, pal.bg);
      }
      this.drawCrosshair(ctx, pal, c);
    } else if (t.type === 'place' && t.id === 'frame') {
      const fe = this.drag.type === 'frame' ? this.frameElement(this.drag.start, this.drag.current) : null;
      if (fe) renderItems(allItems(elementGeometry(fe, s)), ctx, s, pal.ghost, pal.bg);
      else if (this.mouseWorld) this.drawCrosshair(ctx, pal, this.snap(this.mouseWorld));
    } else if (t.type === 'place') {
      const item = paletteItem(t.id);
      if (!this.mouseWorld || !item) return;
      const e = makePaletteElement(item, m.doc, this.snap(this.mouseWorld), this.app.placeRot, this.app.placeFlip);
      renderItems(allItems(elementGeometry(e, s)), ctx, s, pal.ghost, pal.bg);
    }
  }

  drawCrosshair(ctx, pal, c) {
    const r = 5 / this.zoom;
    ctx.strokeStyle = pal.ghost;
    ctx.lineWidth = 1 / this.zoom;
    ctx.setLineDash([]);
    ctx.beginPath();
    ctx.moveTo(c.x - r, c.y); ctx.lineTo(c.x + r, c.y);
    ctx.moveTo(c.x, c.y - r); ctx.lineTo(c.x, c.y + r);
    ctx.stroke();
  }

  // MARK: Hit testing

  geometries() {
    const g = new Map();
    for (const e of this.model.doc.elements) g.set(e.id, elementGeometry(e, this.model.doc.settings));
    return g;
  }

  hitElement(w) {
    const tol = 3 / this.zoom;
    const doc = this.model.doc;
    let best = null;
    for (let i = doc.elements.length - 1; i >= 0; i--) {
      const e = doc.elements[i];
      const g = elementGeometry(e, doc.settings);
      const r = insetRect(g.body, -tol, -tol);
      if (!rectContainsPoint(r, w)) continue;
      // A dashed box is grabbed by its outline, so the parts inside stay clickable.
      if (e.kind === 'frame') {
        const inner = insetRect(g.body, 2 * tol, 2 * tol);
        if (inner && inner.width > 0 && inner.height > 0 && rectContainsPoint(inner, w)) continue;
        return e.id;
      }
      const area = r.width * r.height;
      if (best == null || area < best.area) best = { id: e.id, area };
    }
    return best?.id ?? null;
  }

  hitLabel(w) {
    const doc = this.model.doc;
    for (let i = doc.elements.length - 1; i >= 0; i--) {
      const lb = elementGeometry(doc.elements[i], doc.settings).labelBounds;
      if (lb && rectContainsPoint(insetRect(lb, -2, -1), w)) return doc.elements[i].id;
    }
    return null;
  }

  hitWire(w) {
    const tol = 5 / this.zoom;
    const wires = this.model.doc.wires;
    let best = null;
    for (let k = wires.length - 1; k >= 0; k--) {
      const wire = wires[k];
      for (let i = 0; i < wire.points.length - 1; i++) {
        const d = distanceToSegment(w, wire.points[i], wire.points[i + 1]);
        if (d <= tol && (best == null || d < best.dist)) best = { id: wire.id, index: i, dist: d };
      }
    }
    return best;
  }

  hitVertex(w) {
    const m = this.model;
    if (m.selection.size > 3) return null;
    for (const wire of m.doc.wires) {
      if (!m.selection.has(wire.id)) continue;
      for (let i = 0; i < wire.points.length; i++) {
        if (rectContainsPoint(insetRect(this.handleRect(wire.points[i]), -2 / this.zoom, -2 / this.zoom), w)) return { id: wire.id, index: i };
      }
    }
    return null;
  }

  resizeHandle() {
    const m = this.model;
    if (m.selection.size !== 1) return null;
    const [id] = m.selection;
    const i = elementIndex(m.doc, id);
    if (i < 0) return null;
    const e = m.doc.elements[i];
    if (!kindIsResizable(e.kind)) return null;
    const t = elementTransform(e);
    // A straight current arrow is resized from its head.
    if (e.kind === 'currentArrow' && !e.bent) return { id, point: applyAffine(P(e.width / 2, 0), t) };
    if (e.kind === 'voltageMarker') return { id, point: applyAffine(P(0, e.height / 2), t) };
    return { id, point: applyAffine(P(e.width / 2, e.height / 2), t) };
  }

  isConnectionPoint(p) {
    const doc = this.model.doc;
    for (const e of doc.elements) if (elementGeometry(e, doc.settings).pins.some((q) => isClose(q, p))) return true;
    for (const w of doc.wires) {
      if (w.points.some((q) => isClose(q, p))) return true;
      for (let i = 0; i < w.points.length - 1; i++) if (isInterior(p, w.points[i], w.points[i + 1])) return true;
    }
    return false;
  }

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
      this.rightMouseDown(e, v);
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
    this.app.setCursor(null);
    this.redraw();
  }

  mouseMoved(v) {
    const w = this.toWorld(v);
    this.mouseWorld = w;
    this.app.setCursor(this.snap(w));
    this.updateCursor();
    if (this.app.tool.type !== 'select') this.redraw();
  }

  mouseDown(v, clicks) {
    const app = this.app;
    const m = this.model;
    app.focusHandled = app.focusToken;      // a new click cancels any unused focus request
    const w = this.toWorld(v);
    this.mouseWorld = w;
    this.didChange = false;
    const t = app.tool;

    if (toolIsWire(t)) {
      this.wireClick(this.snap(w), clicks);
      return;
    }
    if (t.type === 'place' && t.id === 'frame') {
      const p = this.snap(w);
      this.drag = { type: 'frame', start: p, current: p };
      this.redraw();
      return;
    }
    if (t.type === 'place') {
      const item = paletteItem(t.id);
      if (!item) return;
      const e = makePaletteElement(item, m.doc, this.snap(w), app.placeRot, app.placeFlip);
      m.add(e, item.kind === 'text');
      if (item.kind === 'text') {
        app.setTool(Tool.select);
        app.requestFocus();
      }
      this.redraw();
      return;
    }

    const shift = this.mods.shift;
    if (clicks === 2) {
      const id = this.hitLabel(w) ?? this.hitElement(w);
      if (id) {
        m.select([id]);
        app.showProperties();
        app.requestFocus();
        return;
      }
    }
    const vx = this.hitVertex(w);
    if (vx) {
      const wi = wireIndex(m.doc, vx.id);
      this.drag = { type: 'vertex', original: m.doc, wire: vx.id, index: vx.index, last: m.doc.wires[wi].points[vx.index] };
      return;
    }
    const rh = this.resizeHandle();
    if (rh && rectContainsPoint(insetRect(this.handleRect(rh.point), -2 / this.zoom, -2 / this.zoom), w)) {
      this.drag = { type: 'resize', original: m.doc, element: rh.id };
      return;
    }
    const lid = this.hitLabel(w);
    if (lid) {
      if (!m.selection.has(lid)) m.select(shift ? [...m.selection, lid] : [lid]);
      const e = m.doc.elements[elementIndex(m.doc, lid)];
      this.drag = { type: 'label', start: w, original: m.doc, element: lid, offset: e.labelOffset };
      return;
    }
    const wireHit = this.hitWire(w);
    const elHit = this.hitElement(w);
    // Tiny parts (terminals, dots) sit on wire ends; let them win the click.
    let smallPart = false;
    if (elHit) {
      const b = elementGeometry(m.doc.elements[elementIndex(m.doc, elHit)], m.doc.settings).body;
      smallPart = Math.max(b.width, b.height) <= 14;
    }
    if (wireHit && (elHit == null || (wireHit.dist < 2.5 / this.zoom && !smallPart))) {
      if (shift) {
        m.select(symmetricDifference(m.selection, [wireHit.id]));
        this.drag = { type: 'none' };
      } else if (m.selection.has(wireHit.id) && m.selection.size > 1) {
        this.drag = { type: 'moving', start: w, original: m.doc, ids: new Set(m.selection), last: P(0, 0) };
      } else {
        m.select([wireHit.id]);
        this.drag = {
          type: 'segment', start: w, original: m.doc, wire: wireHit.id, index: wireHit.index,
          conn: analyzeConnectivity(m.doc, this.geometries()), last: P(0, 0),
        };
      }
      return;
    }
    if (elHit) {
      if (shift) {
        m.select(symmetricDifference(m.selection, [elHit]));
        this.drag = m.selection.has(elHit) ? { type: 'moving', start: w, original: m.doc, ids: new Set(m.selection), last: P(0, 0) } : { type: 'none' };
      } else {
        if (!m.selection.has(elHit)) m.select([elHit]);
        this.drag = { type: 'moving', start: w, original: m.doc, ids: new Set(m.selection), last: P(0, 0) };
      }
      return;
    }
    if (!shift) m.select([]);
    this.drag = { type: 'band', start: w, current: w, base: new Set(m.selection) };
    this.redraw();
  }

  beginChange(original) {
    if (!this.didChange) {
      this.model.pushUndo(original);
      this.didChange = true;
    }
  }

  snapDelta(d) { return snapped(d, this.mods.alt ? GRID / 2 : GRID); }

  mouseDragged(v) {
    const m = this.model;
    const w = this.toWorld(v);
    this.mouseWorld = w;
    const dr = this.drag;
    switch (dr.type) {
      case 'frame':
        dr.current = this.snap(w);
        this.redraw();
        break;
      case 'moving': {
        const d = this.snapDelta(sub(w, dr.start));
        if (isClose(d, dr.last)) return;
        dr.last = d;
        this.beginChange(dr.original);
        m.setDoc(Ops.move(dr.original, dr.ids, d));
        break;
      }
      case 'segment': {
        const d = this.snapDelta(sub(w, dr.start));
        if (isClose(d, dr.last)) return;
        dr.last = d;
        this.beginChange(dr.original);
        m.setDoc(Ops.dragSegment(dr.original, dr.wire, dr.index, d, dr.conn.isConnected));
        break;
      }
      case 'vertex': {
        let p = this.snap(w);
        const wi = wireIndex(dr.original, dr.wire);
        if (this.mods.shift && wi >= 0) {
          const pts = dr.original.wires[wi].points;
          const anchor = dr.index > 0 ? pts[dr.index - 1] : (pts.length > 1 ? pts[1] : pts[0]);
          p = constrain45(anchor, p);
        }
        if (isClose(p, dr.last)) return;
        dr.last = p;
        this.beginChange(dr.original);
        m.setDoc(Ops.dragVertex(dr.original, dr.wire, dr.index, p));
        break;
      }
      case 'label': {
        const d = sub(w, dr.start);
        const i = elementIndex(dr.original, dr.element);
        if (i < 0) return;
        const next = { ...dr.original, elements: dr.original.elements.slice() };
        next.elements[i] = { ...next.elements[i], labelOffset: P(rounded(dr.offset.x + d.x), rounded(dr.offset.y + d.y)) };
        this.beginChange(dr.original);
        m.setDoc(next);
        break;
      }
      case 'resize': {
        const next = this.resized(dr.original, dr.element, w);
        if (!next || docsEqual(next, m.doc)) return;
        this.beginChange(dr.original);
        m.setDoc(next);
        break;
      }
      case 'band': {
        dr.current = w;
        const r = { x: Math.min(dr.start.x, w.x), y: Math.min(dr.start.y, w.y), width: Math.abs(dr.start.x - w.x), height: Math.abs(dr.start.y - w.y) };
        const ids = new Set(dr.base);
        for (const e of m.doc.elements) {
          const b = elementGeometry(e, m.doc.settings).body;
          const inside = e.kind === 'frame' ? rectContainsRect(r, b) : rectContainsPoint(r, P(midX(b), midY(b)));
          if (inside) ids.add(e.id);
        }
        for (const wire of m.doc.wires) {
          if (wire.points.length > 0 && wire.points.every((p) => rectContainsPoint(r, p))) ids.add(wire.id);
        }
        if (!setsEqual(ids, m.selection)) m.select(ids);
        this.redraw();
        break;
      }
      default:
        break;
    }
  }

  /**
   * The document with element `id` resized so its handle follows `w`. Pins that move take their
   * wires and junction dots along (Ops.replaceElement), unlike the macOS app, which left them behind.
   */
  resized(original, id, w) {
    const i = elementIndex(original, id);
    if (i < 0) return null;
    const e = original.elements[i];
    const ne = { ...e };
    if (e.kind === 'frame') {
      // Drag the bottom-right corner; the top-left corner stays put.
      const tl = P(e.pos.x - e.width / 2, e.pos.y - e.height / 2);
      const c = this.snap(w);
      ne.width = Math.max(2 * GRID, c.x - tl.x);
      ne.height = Math.max(2 * GRID, c.y - tl.y);
      ne.pos = P(tl.x + ne.width / 2, tl.y + ne.height / 2);
    } else {
      const local = applyAffine(w, invertAffine(elementTransform(e)));
      const step = (v) => Math.max(2 * GRID, rounded((Math.abs(v) * 2) / (2 * GRID)) * 2 * GRID);
      if (e.kind === 'voltageMarker') {
        ne.height = step(local.y);
      } else {
        ne.width = step(local.x);
        if (!(e.kind === 'currentArrow' && !e.bent)) ne.height = step(local.y);
      }
    }
    return Ops.replaceElement(original, id, ne);
  }

  mouseUp() {
    const m = this.model;
    const app = this.app;
    if (this.drag.type === 'frame') {
      const { start, current } = this.drag;
      this.drag = { type: 'none' };
      let e = this.frameElement(start, current);
      if (!e) {
        e = makeElement('frame');
        e.pos = start;      // a plain click places a default-size box
      }
      m.mutate((d) => { d.elements.unshift(e); });
      m.select([e.id]);
      app.setTool(Tool.select);
      this.redraw();
      return;
    }
    if (this.didChange) m.setDoc(Ops.normalizeWires(m.doc));
    this.didChange = false;
    this.drag = { type: 'none' };
    this.redraw();
  }

  rightMouseDown(e, v) {
    if (this.draft.length > 0) {
      this.finishWire();
      return;
    }
    if (this.app.tool.type !== 'select') {
      this.app.setTool(Tool.select);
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
    if (this.draft.length > 0) return;
    const id = this.hitLabel(w) ?? this.hitWire(w)?.id ?? this.hitElement(w);
    if (id && !m.selection.has(id)) m.select([id]);
    const items = [];
    const actions = new Map();
    const add_ = (label, fn, extra = {}) => {
      const key = `item${actions.size}`;
      actions.set(key, fn);
      items.push({ id: key, label, ...extra });
    };
    const sep = () => items.push({ type: 'separator' });
    if (m.selection.size === 0) {
      add_('Paste', () => app.paste());
      add_('Select All', () => m.selectAll());
      sep();
      add_('Zoom to Fit', () => this.zoomToFit());
    } else {
      add_('Enclose in Dashed Box', () => m.encloseSelection(), { accelerator: 'Ctrl+G' });
      sep();
      add_('Rotate', () => m.rotateSelection(), { accelerator: 'Space' });
      add_('Mirror Horizontally', () => m.mirrorSelection(true), { accelerator: 'X' });
      add_('Mirror Vertically', () => m.mirrorSelection(false), { accelerator: 'Y' });
      const wires = m.selectedWires;
      if (wires.length > 0) {
        sep();
        const allEnd = wires.every((x) => x.arrowEnd), allStart = wires.every((x) => x.arrowStart), allDash = wires.every((x) => x.dashed);
        add_('Arrow at End', () => m.updateSelected('arrowEnd', { wires: (x) => { x.arrowEnd = !allEnd; } }), { checked: allEnd });
        add_('Arrow at Start', () => m.updateSelected('arrowStart', { wires: (x) => { x.arrowStart = !allStart; } }), { checked: allStart });
        add_('Dashed', () => m.updateSelected('dashed', { wires: (x) => { x.dashed = !allDash; } }), { checked: allDash });
        add_('Reverse Direction', () => m.updateSelected('reverse', { wires: (x) => { x.points = x.points.slice().reverse(); } }));
      }
      sep();
      add_('Cut', () => app.cutSelection());
      add_('Copy', () => app.copySelection());
      add_('Duplicate', () => m.duplicate());
      add_('Delete', () => m.deleteSelection());
      sep();
      add_('Properties…', () => { app.showProperties(); app.requestFocus(); });
    }
    const chosen = await app.api.popupMenu(items);
    if (chosen != null && actions.has(chosen) && this.model === m) actions.get(chosen)();
  }

  /** The dashed box spanning two corners, or null when the drag is too small to mean a box. */
  frameElement(a, b) {
    const w = Math.abs(b.x - a.x), hh = Math.abs(b.y - a.y);
    if (w < 2 * GRID || hh < 2 * GRID) return null;
    const e = makeElement('frame');
    e.width = w;
    e.height = hh;
    e.pos = P((a.x + b.x) / 2, (a.y + b.y) / 2);
    return e;
  }

  // MARK: Wires

  /** The points to add to reach `b` from `a` with the current wire tool. */
  leg(a, b, constrain) {
    if (isClose(a, b)) return [];
    if (this.app.tool.type === 'diagWire') return [constrain ? constrain45(a, b) : b];
    if (Math.abs(a.x - b.x) < 0.01 || Math.abs(a.y - b.y) < 0.01) return [b];
    let horizontalFirst;
    if (this.draft.length >= 2) {
      const p = this.draft[this.draft.length - 2];
      horizontalFirst = Math.abs(p.x - a.x) < 0.01;     // previous leg vertical → turn horizontal
    } else {
      horizontalFirst = Math.abs(b.x - a.x) >= Math.abs(b.y - a.y);
    }
    if (this.bendFlip) horizontalFirst = !horizontalFirst;
    const corner = horizontalFirst ? P(b.x, a.y) : P(a.x, b.y);
    return [corner, b];
  }

  wireClick(p, clicks) {
    if (this.draft.length === 0) {
      this.draft = [p];
      this.bendFlip = false;
      this.redraw();
      return;
    }
    const added = this.leg(this.draft[this.draft.length - 1], p, this.mods.shift);
    this.draft.push(...added);
    const finish = clicks >= 2 || (added.length === 0 && this.draft.length > 1)
      || (added.length > 0 && this.isConnectionPoint(added[added.length - 1]));
    if (finish) this.finishWire();
    this.bendFlip = false;
    this.redraw();
  }

  finishWire() {
    const pts = Ops.normalize(this.draft);
    this.draft = [];
    this.redraw();
    if (!this.model || pts.length < 2) return;
    this.model.addWire(newWire(pts));
  }

  // MARK: Keyboard

  /** Handles a keydown aimed at the drawing; returns true when it was used. */
  handleKey(e) {
    const m = this.model;
    if (!m || e.ctrlKey || e.metaKey) return false;
    this.setMods(e);
    const step = e.shiftKey ? GRID * 5 : (e.altKey ? GRID / 2 : GRID);
    switch (e.key) {
      case 'Escape':
        if (this.draft.length > 0) this.finishWire();
        else if (this.app.tool.type !== 'select') this.app.setTool(Tool.select);
        else m.select([]);
        return true;
      case 'Backspace': case 'Delete':
        if (this.draft.length > 1) { this.draft.pop(); this.redraw(); }
        else if (this.draft.length > 0) { this.draft = []; this.redraw(); }
        else m.deleteSelection();
        return true;
      case 'Enter':
        if (this.draft.length > 0) this.finishWire();
        else if (m.selection.size > 0) { this.app.showProperties(); this.app.requestFocus(); }
        return true;
      case 'ArrowLeft': m.nudge(P(-step, 0)); return true;
      case 'ArrowRight': m.nudge(P(step, 0)); return true;
      case 'ArrowDown': m.nudge(P(0, step)); return true;
      case 'ArrowUp': m.nudge(P(0, -step)); return true;
      case ' ':
        this.rotateAction();
        return true;
      default:
        break;
    }
    if (e.key.length !== 1) return false;
    const ch = e.key.toLowerCase();
    switch (ch) {
      case 'x': this.mirrorAction(true); return true;
      case 'y': this.mirrorAction(false); return true;
      case 'w': this.app.setTool(Tool.wire); return true;
      case 'd': this.app.setTool(Tool.diagWire); return true;
      case 'f': this.zoomToFit(); return true;
      default: {
        const item = paletteItemForKey(ch);
        if (!item) return false;
        this.app.setTool(Tool.place(item.id));
        return true;
      }
    }
  }

  rotateAction() {
    const app = this.app;
    if (toolIsWire(app.tool)) {
      this.bendFlip = !this.bendFlip;
      this.redraw();
    } else if (app.tool.type === 'place') {
      app.setPlacement((app.placeRot + 1) % 4, app.placeFlip);
      this.redraw();
    } else {
      this.model.rotateSelection();
    }
  }

  mirrorAction(horizontal) {
    const app = this.app;
    if (app.tool.type === 'place') {
      const e = newElement('resistor');
      e.rot = app.placeRot;
      e.flip = app.placeFlip;
      mirrorOrientation(e, horizontal);
      app.setPlacement(e.rot, e.flip);
      this.redraw();
    } else {
      this.model.mirrorSelection(horizontal);
    }
  }
}

function constrain45(a, b) {
  const d = sub(b, a);
  const ang = Math.atan2(d.y, d.x);
  const q = rounded(ang / (Math.PI / 4)) * (Math.PI / 4);
  if (Math.abs(Math.cos(q)) < 0.01) return P(a.x, a.y + (Math.sin(q) > 0 ? 1 : -1) * Math.abs(d.y));
  if (Math.abs(Math.sin(q)) < 0.01) return P(a.x + (Math.cos(q) > 0 ? 1 : -1) * Math.abs(d.x), a.y);
  const k = Math.max(Math.abs(d.x), Math.abs(d.y));
  return P(a.x + (Math.cos(q) > 0 ? k : -k), a.y + (Math.sin(q) > 0 ? k : -k));
}

function symmetricDifference(set, ids) {
  const out = new Set(set);
  for (const id of ids) if (out.has(id)) out.delete(id); else out.add(id);
  return out;
}

function setsEqual(a, b) {
  if (a.size !== b.size) return false;
  for (const x of a) if (!b.has(x)) return false;
  return true;
}

