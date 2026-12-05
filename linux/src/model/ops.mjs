// Pure editing operations on a schematic document object. Pure module.
//
// Every exported operation treats its input document as immutable and returns a new one:
// the undo stack keeps earlier documents and interactive drags recompute from the drag-start
// document on every mouse move. Functions named `…InPlace` mutate a private working copy and
// are exported only for other model modules.
//
// Junction dots: automatic dots are derived by `analyzeConnectivity` on every draw, so they are
// right as long as wires follow pins. Manual dot elements mark a connection point and travel with
// it. Compared with the Swift app, the port closes these gaps (marked J1–J5 below):
//   J1  rotate/mirror: the riding decision uses the really transformed element (pos mapped and
//       oriented), so a dot on a pin rides when the part's footprint changes.
//   J2  dot elements never count as stationary anchors (riding and bridge decisions), so dots at
//       one point ride together instead of pinning each other in place.
//   J3  segment drag: a dot on the dragged segment moves with it unless a non-dot anchor holds it.
//   J4  vertex drag: a dot alone at the dragged vertex moves with it.
//   J5  replaceElement: pin-moving edits (block resize) rubber-band wires and carry dots like a move.
// Also new: a dot on the inside of a moved wire's segment rides with the wire (with J2 it would
// otherwise be left floating where the Swift app bridged it to its own old spot).

import { GRID, P, ZERO, add, sub, isClose, cleaned, pointKey, isInterior, snappedToGrid, unionRect, midX, midY, snapped } from './geometry.mjs';
import { cloneDoc, newWire, rotateOrientation, mirrorOrientation, elementIndex, wireIndex } from './document.mjs';
import { elementPins } from './symbols.mjs';

const keySet = (pts) => new Set(pts.map(pointKey));

function sameFootprint(a, b) {
  const ka = keySet(a), kb = keySet(b);
  if (ka.size !== kb.size) return false;
  for (const k of ka) if (!kb.has(k)) return false;
  return true;
}

/**
 * True when selected part `e` turns in place (same pin spots, pins swapped) and may leave its
 * wires where they are. Not when a pin touches another selected wire or part: that one turns
 * with `e`, keeping its pin by index, so the wires that stay must follow their pins by index
 * too, or both would meet on one pin (a short) while the other pin is left open.
 */
function turnsInPlace(e, oldPins, newPins, doc, sel) {
  if (!sameFootprint(oldPins, newPins)) return false;
  for (const w of doc.wires) {
    if (sel.has(w.id) && oldPins.some((p) => onPolyline(p, w.points))) return false;
  }
  for (const o of doc.elements) {
    if (o.id === e.id || !sel.has(o.id) || o.kind === 'text' || o.kind === 'dot') continue;
    const pins = elementPins(o, doc.settings);
    if (oldPins.some((p) => pins.some((q) => isClose(p, q)))) return false;
  }
  return true;
}

// MARK: - Anchors and taps

/**
 * True when `p` is a pin of an element not in `ids`, or lies inside (not at the ends of) a wire
 * not in `ids` that does not end at `p`. J2: dot elements are never anchors; they mark a point,
 * they do not hold it.
 */
export function isStationaryAnchor(p, doc, ids) {
  for (const e of doc.elements) {
    if (ids.has(e.id) || e.kind === 'text' || e.kind === 'dot') continue;
    if (elementPins(e, doc.settings).some((q) => isClose(q, p))) return true;
  }
  for (const w of doc.wires) {
    if (ids.has(w.id) || w.points.length < 2) continue;
    // A wire that doubles back over its own end does not hold that spot: the end follows.
    if (isClose(w.points[0], p) || isClose(w.points[w.points.length - 1], p)) continue;
    for (let k = 1; k < w.points.length - 1; k++) if (isClose(w.points[k], p)) return true;
    for (let k = 0; k < w.points.length - 1; k++) if (isInterior(p, w.points[k], w.points[k + 1])) return true;
  }
  return false;
}

export function onPolyline(p, pts) {
  if (pts.some((q) => isClose(q, p))) return true;
  for (let k = 0; k < pts.length - 1; k++) if (isInterior(p, pts[k], pts[k + 1])) return true;
  return false;
}

/** Element pins and other wires' ends that touch `pts` anywhere except at its two ends. */
export function taps(pts, doc, wireId, skip) {
  if (pts.length === 0) return [];
  const first = pts[0], last = pts[pts.length - 1];
  const cands = [];
  for (const e of doc.elements) {
    if (e.kind === 'text' || skip.has(e.id)) continue;
    cands.push(...elementPins(e, doc.settings));
  }
  for (const w of doc.wires) {
    if (w.id === wireId || skip.has(w.id) || w.points.length === 0) continue;
    cands.push(w.points[0], w.points[w.points.length - 1]);
  }
  return cands.filter((c) => !isClose(c, first) && !isClose(c, last) && onPolyline(c, pts));
}

export function bridge(a, b) {
  if (Math.abs(a.x - b.x) < 0.01 || Math.abs(a.y - b.y) < 0.01) return [a, b];
  return [a, P(a.x, b.y), b];
}

/** Short wires joining each point in `points` that no longer touches `pts` to its nearest spot on it. */
export function reattach(points, pts) {
  const out = [];
  const done = new Set();
  for (const p of points) {
    if (onPolyline(p, pts) || done.has(pointKey(p))) continue;
    done.add(pointKey(p));
    let best = pts[0], bestD = Infinity;
    for (let k = 0; k < pts.length - 1; k++) {
      const a = pts[k], b = pts[k + 1], ab = sub(b, a);
      const len2 = ab.x * ab.x + ab.y * ab.y;
      const t = len2 > 0 ? Math.max(0, Math.min(1, ((p.x - a.x) * ab.x + (p.y - a.y) * ab.y) / len2)) : 0;
      const q = cleaned(P(a.x + ab.x * t, a.y + ab.y * t));
      const d = Math.hypot(q.x - p.x, q.y - p.y);
      if (d < bestD) { bestD = d; best = q; }
    }
    out.push(newWire(bridge(p, best)));
  }
  return out;
}

/** True when another wire's end or an element pin touches segment a–b (strictly inside, or at b). */
export function hasTap(a, b, includeB, doc, wireId) {
  const on = (p) => isInterior(p, a, b) || (includeB && isClose(p, b));
  for (const e of doc.elements) {
    if (e.kind === 'text') continue;
    if (elementPins(e, doc.settings).some(on)) return true;
  }
  for (const w of doc.wires) {
    if (w.id === wireId || w.points.length === 0) continue;
    if (on(w.points[0]) || on(w.points[w.points.length - 1])) return true;
  }
  return false;
}

/** True when anything touches the inside of the wire (any segment interior or inner vertex). */
export function hasTapWhole(pts, doc, wireId) {
  for (let k = 0; k < pts.length - 1; k++) {
    if (hasTap(pts[k], pts[k + 1], k + 1 < pts.length - 1, doc, wireId)) return true;
  }
  return false;
}

// MARK: - Rubber-banding

/** Moves one end of a polyline by `d`, bending the adjacent segment to stay horizontal/vertical. Returns new points. */
export function moveEnd(input, atStart, d, keepPath = false) {
  let pts = input.slice();
  if (isClose(d, ZERO)) return pts;
  const i = atStart ? 0 : pts.length - 1;
  const j = atStart ? 1 : pts.length - 2;
  const p = pts[i], q = pts[j];
  if (keepPath) {
    // Leave the existing path alone and add a jog from the new end to the old one.
    const conn = bridge(add(p, d), p);
    if (atStart) pts = [...conn.slice(0, -1), ...pts];
    else pts = [...pts, ...conn.slice().reverse().slice(1)];
    return pts;
  }
  const horiz = Math.abs(p.y - q.y) < 0.01 && Math.abs(p.x - q.x) > 0.01;
  const vert = Math.abs(p.x - q.x) < 0.01 && Math.abs(p.y - q.y) > 0.01;
  const np = add(p, d);
  if (pts.length === 2) {
    if (horiz && Math.abs(d.y) > 0.01) {
      const mx = snappedToGrid((np.x + q.x) / 2);
      return atStart ? [np, P(mx, np.y), P(mx, q.y), q] : [q, P(mx, q.y), P(mx, np.y), np];
    }
    if (vert && Math.abs(d.x) > 0.01) {
      const my = snappedToGrid((np.y + q.y) / 2);
      return atStart ? [np, P(np.x, my), P(q.x, my), q] : [q, P(q.x, my), P(np.x, my), np];
    }
    pts[i] = np;
    return pts;
  }
  pts[i] = np;
  if (horiz) pts[j] = P(pts[j].x, pts[j].y + d.y);
  else if (vert) pts[j] = P(pts[j].x + d.x, pts[j].y);
  return pts;
}

/**
 * For each wire not in `skip`, moves endpoints whose original position has a delta, bending the
 * adjacent segment so horizontal/vertical runs stay horizontal/vertical. `doc` is a working copy
 * whose first wires correspond index by index to `original.wires`; bridges are appended.
 * `held` lists extra points that stay occupied after the edit although they belong to skipped
 * items or have a delta (the old spot where a caller's bridge starts, a pin of a part whose
 * footprint is unchanged); like stationary taps they are re-attached if the wire leaves them.
 */
export function rubberBandInPlace(doc, original, skip, delta, held = []) {
  const bridges = [];
  original.wires.forEach((w, wi) => {
    if (skip.has(w.id)) return;
    let pts = w.points.slice();
    if (pts.length < 2) return;
    const d0 = delta(pts[0]);
    const d1 = delta(pts[pts.length - 1]);
    if (d0 == null && d1 == null) return;
    if (d0 != null && d1 != null && isClose(d0, d1) && !hasTapWhole(pts, original, w.id)) {
      pts = pts.map((p) => add(p, d0));
    } else {
      const n = pts.length;
      const keep0 = hasTap(pts[0], pts[1], n >= 3, original, w.id);
      const keep1 = hasTap(pts[n - 1], pts[n - 2], n >= 3, original, w.id);
      const before = pts;
      if (d0 != null) pts = moveEnd(pts, true, d0, keep0);
      if (d1 != null) pts = moveEnd(pts, false, d1, keep1);
      // Bending the end can shorten a segment further along (e.g. a long move pulls a corner
      // past a T-tap). Anything that stays put and lost the wire gets a short bridge back to it.
      const fixed = taps(before, original, w.id, skip).filter((p) => delta(p) == null);
      const first = before[0], last = before[n - 1];
      for (const p of held) if (!isClose(p, first) && !isClose(p, last) && onPolyline(p, before)) fixed.push(p);
      bridges.push(...reattach(fixed, pts));
    }
    doc.wires[wi] = { ...doc.wires[wi], points: pts };
  });
  doc.wires.push(...bridges);
}

/** `rubberBandInPlace` on a copy of `doc`; returns the new document object. */
export function rubberBand(doc, original, skip, delta) {
  const out = cloneDoc(doc);
  rubberBandInPlace(out, original, skip, delta);
  return out;
}

const endsTouch = (a, b) => [a[0], a[a.length - 1]].some((p) => onPolyline(p, b))
  || [b[0], b[b.length - 1]].some((p) => onPolyline(p, a));
const shareCorner = (a, b) => a.slice(1, -1).some((p) => b.slice(1, -1).some((q) => isClose(p, q)));

/**
 * Two wires whose corners meet are drawn with a junction there, so they are connected, but the
 * rubber-band rules only track pins and wire ends. When two such wires touch nowhere else and
 * an edit pulled them apart, short wires join the old corner back to each of them. `doc` is a
 * working copy whose first wires correspond index by index to `original.wires`.
 * O(V) bucketing of corners by point plus O(|a|·|b|) per wire pair sharing a corner.
 */
function keepSharedCornersInPlace(doc, original) {
  const at = new Map();
  original.wires.forEach((w, i) => {
    for (const v of w.points.slice(1, -1)) {
      const k = pointKey(v);
      if (!at.has(k)) at.set(k, { v, wires: [] });
      const list = at.get(k).wires;
      if (!list.includes(i)) list.push(i);
    }
  });
  const extra = [];
  for (const { v, wires } of at.values()) {
    for (let x = 0; x < wires.length; x++) {
      for (let y = x + 1; y < wires.length; y++) {
        const a0 = original.wires[wires[x]].points, b0 = original.wires[wires[y]].points;
        // Joined at an end as well: the end rules keep that contact.
        if (endsTouch(a0, b0)) continue;
        const a = doc.wires[wires[x]].points, b = doc.wires[wires[y]].points;
        if (endsTouch(a, b) || shareCorner(a, b)) continue;
        if (onPolyline(v, a) && onPolyline(v, b)) {
          // A corner slid along its far segment and now just crosses the other wire at v: a
          // stub ending at v (laid along the crossing segment) makes it a junction again.
          const w = a.slice(1, -1).some((q) => isClose(q, v)) ? b : a;
          const k = w.findIndex((q, i) => i + 1 < w.length && isInterior(v, q, w[i + 1]));
          if (k < 0) continue;
          const near = Math.hypot(v.x - w[k].x, v.y - w[k].y) <= Math.hypot(v.x - w[k + 1].x, v.y - w[k + 1].y) ? w[k] : w[k + 1];
          extra.push(newWire([v, near]));
        } else {
          extra.push(...reattach([v], a), ...reattach([v], b));
        }
      }
    }
  }
  doc.wires.push(...extra);
}

// MARK: - Moving connection points (shared by transform and replaceElement)

/**
 * Junction dots sitting on a connection point that moves (a pin of a changed part, a vertex of a
 * moved wire, or the inside of a moved wire's segment) and that nothing stationary holds in place:
 * they mark that point, so they move with it instead of being left behind with a stub wire.
 * Returns Map dot id → new position.
 *
 * J1: the new pins come from the really updated element (`update`: pos mapped and oriented, or the
 * replacement), so a turn about the part's own centre lets its dots ride unless the footprint
 * (the set of pin positions) is unchanged and nothing else selected is attached to the part
 * (`turnsInPlace`). J2: other dots never hold a dot in place.
 */
function ridingDots(doc, sel, update, map) {
  const s = doc.settings;
  const moving = new Map();
  for (const e of doc.elements) {
    if (!sel.has(e.id) || e.kind === 'text') continue;
    const oldPins = elementPins(e, s);
    const newPins = elementPins(update(e), s);
    if (oldPins.length !== newPins.length) continue;
    if (oldPins.every((p, k) => isClose(p, newPins[k]))) continue;
    // Footprint-preserving turns of symmetric parts leave the wires (and dots) where they are.
    if (turnsInPlace(e, oldPins, newPins, doc, sel)) continue;
    oldPins.forEach((p, k) => { if (!moving.has(pointKey(p))) moving.set(pointKey(p), newPins[k]); });
  }
  const segs = [];
  if (map) {
    for (const w of doc.wires) {
      if (!sel.has(w.id)) continue;
      for (const p of w.points) {
        const q = cleaned(map(p));
        if (!isClose(q, p) && !moving.has(pointKey(p))) moving.set(pointKey(p), q);
      }
      for (let k = 0; k < w.points.length - 1; k++) segs.push([w.points[k], w.points[k + 1]]);
    }
  }
  const out = new Map();
  for (const e of doc.elements) {
    if (e.kind !== 'dot' || sel.has(e.id)) continue;
    let target = moving.get(pointKey(e.pos));
    if (target == null && map && segs.some(([a, b]) => isInterior(e.pos, a, b))) {
      const q = cleaned(map(e.pos));
      if (!isClose(q, e.pos)) target = q;
    }
    if (target == null) continue;
    if (!isStationaryAnchor(e.pos, doc, sel)) out.set(e.id, target);
  }
  return out;
}

/**
 * Applies `update` to the selected elements and `map` to the selected wires, carries riding dots
 * (`ride(dot, target)`), stretches wires attached to moved connection points and bridges contacts
 * with anything that stays put. `map` may be null when no wire is selected (replaceElement).
 */
function relocate(original, sel, update, map, ride) {
  const s = original.settings;
  const riding = ridingDots(original, sel, update, map);
  const ids = new Set([...sel, ...riding.keys()]);
  const doc = cloneDoc(original);
  const moved = new Map();
  const movedSegs = [];
  // Moving connection points: [old, new]. Used to bridge contacts that would otherwise break.
  const contacts = [];
  // Pins that stay where they are although their part is selected (unchanged footprint).
  const kept = [];

  original.elements.forEach((old, i) => {
    if (!ids.has(old.id)) return;
    const e = riding.has(old.id) ? ride(old, riding.get(old.id)) : update(old);
    const oldPins = elementPins(old, s);
    const newPins = elementPins(e, s);
    doc.elements[i] = e;
    // A symmetric part (resistor turned 180°, mirrored op-amp…) may end up with exactly the same
    // pin spots: then the wires stay. Only compare whole footprints — a plain move by one pin
    // pitch also lands a pin on its neighbour's old spot, and that pin must still take its wire.
    const unchanged = oldPins.length === newPins.length && oldPins.every((p, k) => isClose(p, newPins[k]));
    if (unchanged || turnsInPlace(old, oldPins, newPins, original, sel)) {
      if (old.kind !== 'text') kept.push(...oldPins);
      return;
    }
    for (let k = 0; k < Math.min(oldPins.length, newPins.length); k++) {
      moved.set(pointKey(oldPins[k]), sub(newPins[k], oldPins[k]));
      contacts.push([oldPins[k], newPins[k]]);
    }
  });
  if (map) {
    original.wires.forEach((w, i) => {
      if (!ids.has(w.id)) return;
      const pts = w.points;
      for (const p of pts) moved.set(pointKey(p), sub(cleaned(map(p)), p));
      for (let k = 0; k < pts.length - 1; k++) movedSegs.push([pts[k], pts[k + 1]]);
      if (pts.length > 0) {
        const f = pts[0], l = pts[pts.length - 1];
        contacts.push([f, cleaned(map(f))]);
        contacts.push([l, cleaned(map(l))]);
      }
      doc.wires[i] = { ...doc.wires[i], points: pts.map((p) => cleaned(map(p))) };
    });
  }
  // A pin that touched something staying put (another pin, or the middle of a wire) gets a
  // short wire so the connection survives the move.
  if (map) {
    for (const e of original.elements) {
      if (ids.has(e.id) || e.kind === 'text') continue;
      for (const pin of elementPins(e, s)) {
        const onMoved = movedSegs.some(([a, b]) => isInterior(pin, a, b) || isClose(a, pin) || isClose(b, pin));
        if (onMoved) contacts.push([pin, cleaned(map(pin))]);
      }
    }
    // The end of a wire that stays unselected follows a moved wire it touches; if that spot is
    // also held by something staying put (the inside of another wire), it gets a bridge too.
    for (const w of original.wires) {
      if (ids.has(w.id) || w.points.length < 2) continue;
      for (const p of [w.points[0], w.points[w.points.length - 1]]) {
        const onMoved = movedSegs.some(([a, b]) => isInterior(p, a, b) || isClose(a, p) || isClose(b, p));
        if (onMoved) contacts.push([p, cleaned(map(p))]);
      }
    }
  }
  const bridges = [];
  const bridged = new Set();
  for (const [a, b] of contacts) {
    if (isClose(a, b) || bridged.has(pointKey(a))) continue;
    if (isStationaryAnchor(a, original, ids)) {
      bridged.add(pointKey(a));
      bridges.push(newWire(bridge(a, b)));
    }
  }
  // Wires follow the part being moved, so the connection point (and its junction dot) moves
  // with it. A part that stays put and shared that point gets a short bridge instead. Each
  // bridge starts at the old spot, so a stationary wire that held that spot on its inside must
  // still reach it after rubber-banding (bending an end can pull a corner past it): those spots,
  // connection points the transform maps onto themselves (a pin on the mirror axis) and the pins
  // of parts that turned in place are re-attached like stationary taps.
  const held = [...bridges.map((w) => w.points[0]), ...contacts.filter(([a, b]) => isClose(a, b)).map(([a]) => a), ...kept];
  rubberBandInPlace(doc, original, ids, (p) => {
    const d = moved.get(pointKey(p));
    if (d != null) return d;
    for (const [a, b] of movedSegs) if (isInterior(p, a, b)) return sub(cleaned(map(p)), p);
    return null;
  }, held);
  doc.wires.push(...bridges);
  keepSharedCornersInPlace(doc, original);
  return doc;
}

// MARK: - Transforming a selection

/**
 * Moves/rotates/mirrors the items in `ids` with the point map `map`, applies `orient` (which
 * mutates a fresh element copy) to each selected element, and stretches wires that were attached
 * to them. `vector` maps label offsets.
 */
export function transform(original, ids, map, vector, orient) {
  const update = (old) => {
    const e = { ...old, pos: cleaned(map(old.pos)) };
    orient(e);
    e.labelOffset = cleaned(vector(old.labelOffset));
    return e;
  };
  // A riding dot is treated like a selected element (Swift adds it to the selection).
  return relocate(original, new Set(ids), update, map, (dot) => update(dot));
}

export function move(original, ids, d) {
  return transform(original, ids, (p) => add(p, d), (v) => v, () => {});
}

/** Center of the selection, snapped to the grid, used as the pivot for rotate / mirror. */
export function pivot(doc, ids) {
  let r = null;
  for (const e of doc.elements) if (ids.has(e.id)) r = unionRect(r, { x: e.pos.x, y: e.pos.y, width: 0, height: 0 });
  for (const w of doc.wires) {
    if (!ids.has(w.id)) continue;
    for (const p of w.points) r = unionRect(r, { x: p.x, y: p.y, width: 0, height: 0 });
  }
  if (r == null) return P(0, 0);
  return snapped(P(midX(r), midY(r)), GRID);
}

export function rotate(doc, ids) {
  const sel = new Set(ids);
  const c = pivot(doc, sel);
  return transform(doc, sel,
    (p) => add(c, P(-(p.y - c.y), p.x - c.x)),
    (v) => P(-v.y, v.x),
    (e) => rotateOrientation(e));
}

export function mirror(doc, ids, horizontal) {
  const sel = new Set(ids);
  const c = pivot(doc, sel);
  return transform(doc, sel,
    (p) => (horizontal ? P(2 * c.x - p.x, p.y) : P(p.x, 2 * c.y - p.y)),
    (v) => (horizontal ? P(-v.x, v.y) : P(v.x, -v.y)),
    (e) => mirrorOrientation(e, horizontal));
}

/**
 * J5: replaces element `id` with `newElement` (its id is kept). When the pin count is unchanged and
 * the footprint changes (block resize, …), each pin old[k] → new[k] is a moved connection point:
 * wires rubber-band, riding dots follow and stationary contacts get bridges, exactly as for a move.
 * When the pin count changes the element is just replaced (as the Swift app does for every edit).
 */
export function replaceElement(original, id, newElement) {
  const i = elementIndex(original, id);
  if (i < 0) return cloneDoc(original);
  const ne = { ...cloneDoc({ e: newElement }).e, id };
  const s = original.settings;
  if (elementPins(original.elements[i], s).length !== elementPins(ne, s).length) {
    const doc = cloneDoc(original);
    doc.elements[i] = ne;
    return doc;
  }
  return relocate(original, new Set([id]), () => ne, null, (dot, target) => ({ ...dot, pos: target }));
}

// MARK: - Wire editing

/**
 * Drags segment `index` of a wire. Horizontal/vertical segments move perpendicular to themselves;
 * ends that are connected to something stay put (a new bend is inserted).
 */
export function dragSegment(original, id, index, delta, isConnected) {
  const wi = wireIndex(original, id);
  if (wi < 0) return cloneDoc(original);
  const pts = original.wires[wi].points.slice();
  if (!(index >= 0 && index < pts.length - 1)) return cloneDoc(original);
  let i = index;
  const a = pts[i], b = pts[i + 1];
  const horiz = Math.abs(a.y - b.y) < 0.01;
  const vert = Math.abs(a.x - b.x) < 0.01;
  let d = P(delta.x, delta.y);
  if (horiz && !vert) d = P(0, d.y); else if (vert && !horiz) d = P(d.x, 0);
  if (isClose(d, ZERO)) return cloneDoc(original);

  let anchoredA = false, anchoredB = false;
  if (i === 0 && isConnected(a)) {
    pts.splice(i, 0, a);
    i += 1;
    anchoredA = true;
  }
  if (i + 1 === pts.length - 1 && isConnected(pts[i + 1])) {
    pts.splice(i + 2, 0, pts[i + 1]);
    anchoredB = true;
  }
  const oldA = pts[i], oldB = pts[i + 1];
  pts[i] = add(oldA, d);
  pts[i + 1] = add(oldB, d);
  const doc = cloneDoc(original);
  doc.wires[wi] = { ...doc.wires[wi], points: pts };
  const follows = (p) => {
    if (isClose(p, oldA)) return !anchoredA;
    if (isClose(p, oldB)) return !anchoredB;
    return isInterior(p, oldA, oldB);
  };
  // J3: a dot on the moved part of the segment marks that point and moves with it, unless a pin
  // of another part or the inside of another wire holds it (then the stub below keeps it wired).
  const ridingIds = new Set();
  const others = new Set([id]);
  original.elements.forEach((e, k) => {
    if (e.kind !== 'dot' || !follows(e.pos) || isStationaryAnchor(e.pos, original, others)) return;
    ridingIds.add(e.id);
    doc.elements[k] = { ...doc.elements[k], pos: cleaned(add(e.pos, d)) };
  });
  // Element pins sitting on the moved segment stay put; join them to its new position.
  const stubs = [];
  const bridged = new Set();
  for (const e of original.elements) {
    if (e.kind === 'text' || ridingIds.has(e.id)) continue;
    for (const pin of elementPins(e, original.settings)) {
      if (!follows(pin) || bridged.has(pointKey(pin))) continue;
      bridged.add(pointKey(pin));
      stubs.push(newWire([pin, add(pin, d)]));
    }
  }
  // Another wire's end on the moved segment follows it; if the inside of a wire that stays
  // also holds that spot, a stub keeps the two joined.
  for (const w of original.wires) {
    if (w.id === id || w.points.length < 2) continue;
    for (const p of [w.points[0], w.points[w.points.length - 1]]) {
      if (!follows(p) || bridged.has(pointKey(p)) || !isStationaryAnchor(p, original, others)) continue;
      bridged.add(pointKey(p));
      stubs.push(newWire([p, add(p, d)]));
    }
  }
  // A stub starts at the old spot, so the wires that held it are re-attached if they bend away.
  rubberBandInPlace(doc, original, new Set([id]), (p) => (follows(p) ? d : null), stubs.map((w) => w.points[0]));
  doc.wires.push(...stubs);
  // Moving the segment's corners can pull a neighbouring segment away from a T-tap.
  const fixed = taps(original.wires[wi].points, original, id, new Set([id])).filter((p) => !follows(p));
  doc.wires.push(...reattach(fixed, pts));
  keepSharedCornersInPlace(doc, original);
  return doc;
}

/**
 * Moves vertex `index` of a wire to `p`. J4: dots at that vertex move with it when nothing else
 * touches the point (no other wire's vertex, end or segment, no pin of a part).
 */
export function dragVertex(original, id, index, p) {
  const wi = wireIndex(original, id);
  if (wi < 0 || !(index >= 0 && index < original.wires[wi].points.length)) return cloneDoc(original);
  const doc = cloneDoc(original);
  const old = original.wires[wi].points[index];
  const pts = doc.wires[wi].points.slice();
  pts[index] = p;
  doc.wires[wi] = { ...doc.wires[wi], points: pts };
  const touched = original.wires.some((w) => w.id !== id && onPolyline(old, w.points))
    || original.elements.some((e) => e.kind !== 'dot' && e.kind !== 'text'
      && elementPins(e, original.settings).some((q) => isClose(q, old)));
  if (!touched) {
    original.elements.forEach((e, k) => {
      if (e.kind === 'dot' && isClose(e.pos, old)) doc.elements[k] = { ...doc.elements[k], pos: p };
    });
  }
  return doc;
}

// MARK: - Cleanup

/** Removes duplicate points and redundant points in the middle of straight runs. */
export function normalize(input) {
  const pts = [];
  for (const p of input) if (!(pts.length && isClose(pts[pts.length - 1], p))) pts.push(p);
  let changed = true;
  while (changed && pts.length > 2) {
    changed = false;
    for (let k = 1; k < pts.length - 1; k++) {
      const a = pts[k - 1], b = pts[k], c = pts[k + 1];
      const u = sub(b, a), v = sub(c, b);
      const cross = u.x * v.y - u.y * v.x;
      const dot = u.x * v.x + u.y * v.y;
      if (Math.abs(cross) < 0.01 && dot > 0) {
        pts.splice(k, 1);
        changed = true;
        break;
      }
    }
  }
  return pts;
}

export function normalizeWiresInPlace(doc) {
  doc.wires = doc.wires.map((w) => ({ ...w, points: normalize(w.points) })).filter((w) => w.points.length >= 2);
}

/** Normalizes every wire and drops the degenerate ones; returns a new document object. */
export function normalizeWires(doc) {
  const out = cloneDoc(doc);
  normalizeWiresInPlace(out);
  return out;
}

export const Ops = {
  transform, move, rotate, mirror, pivot, replaceElement, dragSegment, dragVertex,
  rubberBand, moveEnd, hasTap, hasTapWhole, taps, reattach, onPolyline, isStationaryAnchor, bridge,
  normalize, normalizeWires,
};
