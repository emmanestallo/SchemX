// Developer check: edits must never change which pins are connected, and junction dots must
// travel with the connection points they mark. Pure module; `run()` reports through `log`.

import { P, add, isClose, pointKey, keyPoint, isInterior, distanceToSegment } from './geometry.mjs';
import {
  newSchematic, makeElement, newWire, decodeSchematic, encodeSchematic, docsEqual, cloneDoc, CURRENT_VERSION,
} from './document.mjs';
import { elementPins, geometries, analyzeConnectivity, sceneItems } from './symbols.mjs';
import { runTexts, layout as layoutText, textItem } from './textengine.mjs';
import * as Ops from './ops.mjs';
import { EXAMPLES } from './examples.mjs';

const fmtP = (p) => `(${p.x},${p.y})`;
const fmtPts = (pts) => `[${pts.map(fmtP).join(' ')}]`;

// MARK: - Nets

/** Groups element pins into nets; returns the partition as sorted arrays of pin ids. */
export function netGroups(doc, positional = false) {
  const parent = new Map();
  const find = (k) => {
    let p;
    while ((p = parent.get(k)) !== undefined && p !== k) k = p;
    return k;
  };
  const union = (a, b) => {
    const ra = find(pointKey(a)), rb = find(pointKey(b));
    parent.set(ra, ra);
    parent.set(rb, ra);
  };
  const ensure = (p) => { if (!parent.has(pointKey(p))) parent.set(pointKey(p), pointKey(p)); };
  const pins = [];
  for (const e of doc.elements) {
    if (e.kind === 'text') continue;
    elementPins(e, doc.settings).forEach((p, k) => {
      pins.push([positional ? `${e.id}@${pointKey(p)}` : `${e.id}#${k}`, p]);
      ensure(p);
    });
  }
  const wires = doc.wires.filter((w) => w.points.length > 0);
  for (const w of wires) {
    for (const p of w.points) ensure(p);
    for (const p of w.points) union(w.points[0], p);
  }
  const probes = [...pins.map((x) => x[1]), ...wires.flatMap((w) => [w.points[0], w.points[w.points.length - 1]])];
  for (const c of probes) {
    for (const w of doc.wires) {
      if (w.points.length < 2) continue;
      for (let i = 0; i < w.points.length - 1; i++) if (isInterior(c, w.points[i], w.points[i + 1])) union(w.points[0], c);
    }
  }
  const groups = new Map();
  for (const [id, p] of pins) {
    const r = find(pointKey(p));
    if (!groups.has(r)) groups.set(r, new Set());
    groups.get(r).add(id);
  }
  return [...groups.values()].map((g) => [...g].sort()).sort((a, b) => (a.join('|') < b.join('|') ? -1 : 1));
}

/** Canonical description of the partition (Swift `nets`): a Set of joined group strings. */
export function nets(doc, positional = false) {
  return new Set(netGroups(doc, positional).map((g) => g.join('|')));
}

const setsEqual = (a, b) => a.size === b.size && [...a].every((x) => b.has(x));

/** True when some net of `before` is no longer inside one net of `after` (a broken wire). */
function splits(before, after) {
  const na = after.map((g) => new Set(g));
  return before.some((g) => !na.some((s) => g.every((id) => s.has(id))));
}

// MARK: - Scenarios

/**
 * Small hand-made circuits for wiring situations the examples don't contain:
 * junction dots, T-taps, several wires on one pin, pins sitting on a wire.
 */
export function scenarios() {
  const el = (k, x, y, rot = 0) => {
    const e = makeElement(k);
    e.pos = P(x, y);
    e.rot = rot;
    return e;
  };
  const w = wireOf;
  const out = [];
  let d = newSchematic();
  // Resistor whose right pin carries a manual junction dot where two wires leave.
  d.elements = [el('resistor', 100, 100, 1), el('dot', 130, 100), el('resistor', 260, 100, 1), el('resistor', 130, 190, 0)];
  d.wires = [w([[130, 100], [230, 100]]), w([[130, 100], [130, 160]]), w([[10, 100], [70, 100]])];
  out.push(['dot-on-pin', d]);
  d = newSchematic();
  // Wire from a pin with another wire tapping its middle.
  d.elements = [el('resistor', 100, 100, 1), el('resistor', 170, 190, 0), el('resistor', 280, 100, 1)];
  d.wires = [w([[130, 100], [250, 100]]), w([[170, 100], [170, 160]])];
  out.push(['tap-on-wire', d]);
  d = newSchematic();
  // Junction dot on a wire corner next to a part.
  d.elements = [el('resistor', 100, 100, 1), el('dot', 180, 100), el('resistor', 180, 190, 0), el('resistor', 290, 100, 1)];
  d.wires = [w([[130, 100], [180, 100], [180, 160]]), w([[180, 100], [260, 100]])];
  out.push(['dot-on-corner', d]);
  d = newSchematic();
  // Two wires ending on the same pin; a block between two resistors.
  d.elements = [el('resistor', 100, 100, 1), el('resistor', 230, 60, 1), el('resistor', 230, 140, 1), el('block', 400, 100)];
  d.wires = [w([[130, 100], [170, 100], [170, 60], [200, 60]]), w([[130, 100], [170, 100], [170, 140], [200, 140]]),
    w([[260, 60], [300, 60], [300, 100], [370, 100]]), w([[430, 100], [480, 100]])];
  out.push(['shared-pin', d]);
  d = newSchematic();
  // A part whose pin sits in the middle of a straight wire.
  d.elements = [el('resistor', 40, 100, 1), el('resistor', 280, 100, 1), el('resistor', 150, 130, 0)];
  d.wires = [w([[70, 100], [250, 100]])];
  out.push(['pin-on-wire', d]);
  return out;
}

function wireOf(pts) {
  return newWire(pts.map(([x, y]) => P(x, y)));
}

/** Wire ends that touch nothing (no pin, no other wire). */
export function looseEnds(doc) {
  const conn = analyzeConnectivity(doc, geometries(doc));
  const out = new Set();
  for (const w of doc.wires) {
    if (w.points.length < 2) continue;
    for (const p of [w.points[0], w.points[w.points.length - 1]]) if ((conn.degree.get(pointKey(p)) ?? 0) <= 1) out.add(pointKey(p));
  }
  return out;
}

// MARK: - Independent oracles (written without the Ops code)

/** Dots of `doc` that touch a wire or another pin: degree ≥ 2 counting their own pin. */
function touchingDots(doc) {
  const conn = analyzeConnectivity(doc, geometries(doc));
  return new Set(doc.elements.filter((e) => e.kind === 'dot' && (conn.degree.get(pointKey(e.pos)) ?? 0) >= 2).map((e) => e.id));
}

/** True when `p` is held in place in `doc` by something that does not move with `selected`:
 * a pin of another part that is not a dot, or the inside (segment or inner vertex) of a wire. */
function heldByStationary(p, doc, selected) {
  for (const e of doc.elements) {
    if (selected.has(e.id) || e.kind === 'dot' || e.kind === 'text') continue;
    for (const q of elementPins(e, doc.settings)) if (Math.abs(q.x - p.x) < 0.01 && Math.abs(q.y - p.y) < 0.01) return true;
  }
  for (const w of doc.wires) {
    if (selected.has(w.id)) continue;
    const pts = w.points;
    for (let k = 1; k < pts.length - 1; k++) if (Math.abs(pts[k].x - p.x) < 0.01 && Math.abs(pts[k].y - p.y) < 0.01) return true;
    for (let k = 0; k + 1 < pts.length; k++) {
      const a = pts[k], b = pts[k + 1];
      const atEnd = (Math.abs(a.x - p.x) < 0.01 && Math.abs(a.y - p.y) < 0.01) || (Math.abs(b.x - p.x) < 0.01 && Math.abs(b.y - p.y) < 0.01);
      if (!atEnd && distanceToSegment(p, a, b) < 0.01) return true;
    }
  }
  return false;
}

/** True when `p` lies on some wire vertex or segment. */
function onAnyWire(p, doc) {
  return doc.wires.some((w) => w.points.some((q) => isClose(q, p))
    || w.points.some((q, k) => k + 1 < w.points.length && distanceToSegment(p, q, w.points[k + 1]) < 0.01));
}

/** JSON of `out` with ids that do not exist in `input` replaced by NEW#n in order of appearance. */
function canonical(input, out) {
  const known = new Set([...input.elements.map((e) => e.id), ...input.wires.map((w) => w.id)]);
  const fresh = new Map();
  const rename = (id) => {
    if (known.has(id)) return id;
    if (!fresh.has(id)) fresh.set(id, `NEW#${fresh.size}`);
    return fresh.get(id);
  };
  const c = cloneDoc(out);
  for (const e of c.elements) e.id = rename(e.id);
  for (const w of c.wires) w.id = rename(w.id);
  return JSON.stringify(c);
}

// MARK: - Run

/**
 * Runs every check; logs failures and a summary line "N/N checks passed". Returns true when all pass.
 * `log` defaults to console.log.
 */
export function run({ log = (s) => console.log(s) } = {}) {
  let failures = 0, checks = 0, merges = 0;
  const fail = (msg) => { failures += 1; log(`  ✗ ${msg}`); };
  // Includes whole pin pitches (60 = two-terminal length, block width), where a pin lands on its neighbour's spot.
  const deltas = [P(20, 10), P(-20, 0), P(0, 30), P(-10, -20), P(60, 0), P(-60, 0), P(0, 60), P(30, 0)];

  // Every edit goes through `edit`, which checks that the input document is left unchanged.
  let edits = 0;
  const mutatedInputs = [];
  const edit = (name, doc, fn) => {
    const before = JSON.stringify(doc);
    const out = fn(doc);
    edits += 1;
    if (JSON.stringify(doc) !== before) mutatedInputs.push(name);
    return out;
  };

  const check = (name, before, after, positional = false) => {
    const a = Ops.normalizeWires(after);
    checks += 1;
    let gb = netGroups(before), ga = netGroups(a);
    let nb = nets(before), na = nets(a);
    if (positional && !setsEqual(nb, na)) {
      // A mirror may swap pins in place (drain ↔ source); compare by position then.
      const pb = nets(before, true), pa = nets(a, true);
      if (setsEqual(pb, pa)) { nb = pb; na = pa; gb = netGroups(before, true); ga = netGroups(a, true); }
    }
    if (!setsEqual(nb, na)) {
      // Merges can be legitimate (the part landed on another net); splits mean a broken wire.
      if (splits(gb, ga)) fail(`split: ${name}`);
      else merges += 1;
    }
    sceneItems(a);   // must render
    // A move must not leave debris behind: no new loose wire ends or stranded junction dots.
    const loose = looseEnds(a);
    if (loose.size > looseEnds(before).size) {
      fail(`loose wire end left at ${[...loose].map((k) => fmtP(keyPoint(k))).join(' ')}: ${name}`);
    }
    const touchedAfter = touchingDots(a);
    for (const id of touchingDots(before)) {
      const dot = a.elements.find((e) => e.id === id);
      if (dot && !touchedAfter.has(id)) fail(`stranded junction dot at ${fmtP(dot.pos)}: ${name}`);
    }
    return a;
  };

  const docs = [...EXAMPLES.filter((x) => !x.wave).map((x) => [x.id, x.build()]), ...scenarios()];
  for (const [exID, doc] of docs) {
    for (const e of doc.elements) {
      const label = `${exID} ${e.kind} ${e.name}`;
      for (const d of deltas) check(`${label} move by ${fmtP(d)}`, doc, edit('move', doc, (x) => Ops.move(x, new Set([e.id]), d)));
      check(`${label} rotate`, doc, edit('rotate', doc, (x) => Ops.rotate(x, new Set([e.id]))));
      check(`${label} mirrorH`, doc, edit('mirror', doc, (x) => Ops.mirror(x, new Set([e.id]), true)), true);
      check(`${label} mirrorV`, doc, edit('mirror', doc, (x) => Ops.mirror(x, new Set([e.id]), false)), true);
    }
    const conn = analyzeConnectivity(doc, geometries(doc));
    for (const w of doc.wires) {
      for (let i = 0; i < w.points.length - 1; i++) {
        for (const d of deltas) {
          const after = edit('dragSegment', doc, (x) => Ops.dragSegment(x, w.id, i, d, conn.isConnected));
          check(`${exID} drag seg ${i} of ${fmtPts(w.points)} by ${fmtP(d)}`, doc, after);
        }
      }
      for (const d of deltas) check(`${exID} move wire ${fmtPts(w.points)} by ${fmtP(d)}`, doc, edit('move', doc, (x) => Ops.move(x, new Set([w.id]), d)));
    }
    // Pin-moving edits (J5): resizing every block re-attaches its wires.
    for (const e of doc.elements.filter((x) => x.kind === 'block')) {
      for (const [w, h] of [[100, 40], [40, 40], [60, 80], [120, 20]]) {
        const after = edit('replaceElement', doc, (x) => Ops.replaceElement(x, e.id, { ...e, width: w, height: h }));
        check(`${exID} resize block ${e.text} to ${w}×${h}`, doc, after);
      }
    }
    const all = new Set([...doc.elements.map((x) => x.id), ...doc.wires.map((x) => x.id)]);
    check(`${exID} move all`, doc, edit('move', doc, (x) => Ops.move(x, all, P(30, -40))));
    check(`${exID} rotate all`, doc, edit('rotate', doc, (x) => Ops.rotate(x, all)));
    // Save/load round trip.
    checks += 1;
    let back = null;
    try { back = decodeSchematic(encodeSchematic(doc)); } catch (err) { fail(`${exID} JSON round trip threw: ${err.message}`); }
    if (back && !docsEqual(back, doc)) fail(`${exID} JSON round trip`);
  }

  // A junction dot on a moved pin travels with it (no dot + stub wire left at the old spot);
  // a dot that also marks a stationary wire's T stays and is bridged.
  {
    const [, sc] = scenarios().find((x) => x[0] === 'dot-on-pin');
    const r = sc.elements[0], dot = sc.elements[1];
    const after = Ops.normalizeWires(Ops.move(sc, new Set([r.id]), P(0, 40)));
    checks += 1;
    const moved = after.elements.find((e) => e.id === dot.id);
    if (!isClose(moved.pos, add(dot.pos, P(0, 40))) || after.wires.length !== sc.wires.length) {
      fail(`junction dot left behind at ${fmtP(moved.pos)} with ${after.wires.length - sc.wires.length} extra wire(s)`);
    }
  }
  {
    const [, sc] = scenarios().find((x) => x[0] === 'pin-on-wire');
    const withDot = cloneDoc(sc);
    const d = makeElement('dot');
    d.pos = P(150, 100);
    withDot.elements.push(d);
    const after = Ops.move(withDot, new Set([sc.elements[2].id]), P(0, 40));
    checks += 1;
    if (!isClose(after.elements.find((e) => e.id === d.id).pos, P(150, 100))) fail('junction dot on a stationary wire followed the part');
  }

  // Upgrading a version-1 file (40-unit capacitors) keeps every capacitor pin wired.
  const v1 = `
    {"version":1,"elements":[
      {"kind":"capacitor","pos":[300,100],"rot":1},
      {"kind":"capacitor","pos":[100,100]},
      {"kind":"diode","pos":[200,100]},
      {"kind":"resistor","pos":[100,50]},
      {"kind":"capacitor","pos":[100,140]}],
     "wires":[{"points":[[260,100],[280,100]]},{"points":[[320,100],[340,100],[340,150]]},
              {"points":[[100,120],[150,120],[150,80],[200,80]]},{"points":[[200,120],[200,160]]},
              {"points":[[100,20],[100,10]]},{"points":[[100,160],[100,190]]}]}`;
  checks += 1;
  try {
    const up = decodeSchematic(v1);
    const conn = analyzeConnectivity(up, geometries(up));
    if (conn.openPins.length > 0 || up.version !== CURRENT_VERSION) fail(`v1 upgrade left open pins at ${fmtPts(conn.openPins)}`);
  } catch (err) {
    fail(`v1 file failed to decode: ${err.message}`);
  }
  // An unknown part kind is an error that names the kind.
  checks += 1;
  try {
    decodeSchematic('{"version":2,"elements":[{"kind":"flux-capacitor","pos":[0,0]}]}');
    fail('unknown kind decoded without an error');
  } catch (err) {
    if (!/flux-capacitor/.test(err.message)) fail(`unknown kind error does not name the kind: ${err.message}`);
  }

  // Markup parser.
  const cases = [
    ['V_{DD}', ['V', 'DD']], ['M_1', ['M', '1']], ['\\bar{\\phi}_1', ['φ', '1']],
    ['g_m r_o', ['g', 'm', ' r', 'o']], ['x^2+1', ['x', '2', '+1']], ['a\\_b', ['a_b']],
    ['\\Delta V', ['ΔV']], ['\\$5', ['$5']], ['cost $5', ['cost $5']],
    ['$a-b=c$', ['a', '−', 'b', '=', 'c']], ['$V_DD$', ['V', 'D', 'D']], ['$x_1^2$', ['x', '2', '1']],
    ['$\\frac{g_m}{C_L}$', ['g', 'm', 'C', 'L']], ['$\\sqrt{LC}$', ['L', 'C']],
    ['$\\omega_0 = \\frac{1}{\\sqrt{L C}}$', ['ω', '0', '=', '1', 'L', 'C']],
    ['$\\left(1+\\frac{s}{\\omega_p}\\right)$', ['1', '+', 's', 'ω', 'p']],
    ['$\\sin\\omega t$', ['sin', 'ω', 't']], ['$\\text{out}_{n}$', ['out', 'n']],
  ];
  for (const [s, expect] of cases) {
    checks += 1;
    const got = runTexts(s);
    if (JSON.stringify(got) !== JSON.stringify(expect)) fail(`markup ${s} → ${JSON.stringify(got)}`);
  }
  // Structural pieces: fraction rule, radical, stretched delimiters, accents; tall lines get extra room.
  const s12 = { fontFamily: 'Helvetica', italic: false };
  const lay = (t) => layoutText(textItem([t], P(0, 0), { size: 12 }), s12);
  const structural = [
    ['$\\frac{a}{b}$', () => lay('$\\frac{a}{b}$').strokes.length === 1],
    ['$\\sqrt{x}$', () => lay('$\\sqrt{x}$').strokes.length === 2],
    ['$\\left(\\frac{a}{b}\\right)$', () => lay('$\\left(\\frac{a}{b}\\right)$').fills.length === 2],
    ['$\\hat{x}\\dot{y}$', () => lay('$\\hat{x}\\dot{y}$').strokes.length === 1 && lay('$\\hat{x}\\dot{y}$').fills.length === 1],
    ['classic subscript offset', () => { const r = lay('V_{DD}').runs; return r.length === 2 && Math.abs(r[1].origin.y - r[0].origin.y - 12 * 0.24) < 0.001; }],
    ['classic superscript offset', () => { const r = lay('x^2').runs; return r.length === 2 && Math.abs(r[0].origin.y - r[1].origin.y - 12 * 0.36) < 0.001; }],
    ['frac taller', () => lay('$\\dfrac{a}{b}$').bounds.height > lay('ab').bounds.height * 1.6],
  ];
  for (const [name, ok] of structural) {
    checks += 1;
    if (!ok()) fail(`layout ${name}`);
  }

  // MARK: Junction dots (J1–J5)
  const dotChecks = runDotChecks({ docs, deltas, check, edit, fail });
  checks += dotChecks;

  // MARK: Multi-selection fuzz
  checks += runMultiFuzz({ docs, deltas, edit, fail });

  // Value semantics: no edit may change the document it was given.
  checks += 1;
  if (mutatedInputs.length > 0) fail(`${mutatedInputs.length} of ${edits} edits changed their input (${[...new Set(mutatedInputs)].join(', ')})`);

  log(`${checks - failures}/${checks} checks passed (${merges} moves touched another net, allowed; ${edits} edits checked for unchanged input)`);
  return failures === 0;
}

/** The junction-dot checks; returns how many checks it counted (failures go through `fail`). */
function runDotChecks({ docs, deltas, check, edit, fail }) {
  let checks = 0;
  const addDot = (doc, p) => {
    const d = cloneDoc(doc);
    const dot = makeElement('dot');
    dot.pos = P(p.x, p.y);
    d.elements.push(dot);
    return [d, dot];
  };
  const find = (doc, id) => doc.elements.find((e) => e.id === id);

  // 1. Oracle: a dot on a pin of a moved / rotated / mirrored part either sits on that pin's new
  //    position, or stayed because a stationary anchor holds the old spot or the footprint is unchanged.
  for (const [exID, doc] of docs) {
    for (const part of doc.elements) {
      if (part.kind === 'dot') continue;
      const pins = elementPins(part, doc.settings);
      pins.forEach((pin, k) => {
        if (doc.elements.some((e) => e.kind === 'dot' && isClose(e.pos, pin))) return;
        const [d, dot] = addDot(doc, pin);
        const sel = new Set([part.id]);
        const ops = [
          ...deltas.map((dv) => [`move by ${fmtP(dv)}`, (x) => Ops.move(x, sel, dv), false]),
          ['rotate', (x) => Ops.rotate(x, sel), false],
          ['mirrorH', (x) => Ops.mirror(x, sel, true), true],
          ['mirrorV', (x) => Ops.mirror(x, sel, false), true],
        ];
        for (const [opName, fn, positional] of ops) {
          const name = `${exID} dot on pin ${k} of ${part.kind} ${part.name} ${fmtP(pin)}, ${opName}`;
          const after = check(name, d, edit(opName, d, fn), positional);
          checks += 1;
          const newPins = elementPins(find(after, part.id), after.settings);
          const at = find(after, dot.id).pos;
          const onNewPin = isClose(at, newPins[k]);
          const stayed = isClose(at, pin);
          const oldKeys = new Set(pins.map(pointKey)), newKeys = new Set(newPins.map(pointKey));
          const preserved = oldKeys.size === newKeys.size && [...oldKeys].every((x) => newKeys.has(x));
          const held = heldByStationary(pin, d, sel);
          if (!(onNewPin || (stayed && (preserved || held)))) {
            fail(`dot ended at ${fmtP(at)}, pin moved to ${fmtP(newPins[k])}: ${name}`);
          } else if (held && !stayed) {
            fail(`dot rode away from a stationary anchor to ${fmtP(at)}: ${name}`);
          }
        }
      });
    }
  }

  // 1b. Same oracle for dots on a moved wire: at each vertex, at each T (another wire's end or a pin
  //     on its inside) and at each segment midpoint. A dot ends at p + d, or stayed because a
  //     stationary anchor holds p.
  for (const [exID, doc] of docs) {
    for (const w of doc.wires) {
      const spots = [...w.points];
      for (let k = 0; k + 1 < w.points.length; k++) {
        const a = w.points[k], b = w.points[k + 1];
        spots.push(P((a.x + b.x) / 2, (a.y + b.y) / 2));
        for (const o of doc.wires) {
          if (o.id === w.id || o.points.length === 0) continue;
          for (const q of [o.points[0], o.points[o.points.length - 1]]) if (isInterior(q, a, b)) spots.push(q);
        }
        for (const e of doc.elements) for (const q of elementPins(e, doc.settings)) if (isInterior(q, a, b)) spots.push(q);
      }
      const seen = new Set();
      for (const p of spots) {
        if (seen.has(pointKey(p)) || doc.elements.some((e) => e.kind === 'dot' && isClose(e.pos, p))) continue;
        seen.add(pointKey(p));
        const [d, dot] = addDot(doc, p);
        const sel = new Set([w.id]);
        for (const dv of deltas) {
          const name = `${exID} dot at ${fmtP(p)} on wire ${fmtPts(w.points)}, move by ${fmtP(dv)}`;
          const after = check(name, d, edit('move', d, (x) => Ops.move(x, sel, dv)));
          checks += 1;
          const at = find(after, dot.id).pos;
          const held = heldByStationary(p, d, sel);
          if (!(isClose(at, add(p, dv)) || (isClose(at, p) && held))) fail(`dot ended at ${fmtP(at)}: ${name}`);
          else if (held && !isClose(at, p)) fail(`dot rode away from a stationary anchor to ${fmtP(at)}: ${name}`);
        }
      }
    }
  }

  // 1c. Dots inside a dragged horizontal/vertical segment (midpoint or T) move with it by the
  //     perpendicular part of the drag, or stay because a stationary anchor holds them.
  for (const [exID, doc] of docs) {
    for (const w of doc.wires) {
      for (let k = 0; k + 1 < w.points.length; k++) {
        const a = w.points[k], b = w.points[k + 1];
        const horiz = Math.abs(a.y - b.y) < 0.01, vert = Math.abs(a.x - b.x) < 0.01;
        if (horiz === vert) continue;
        const spots = [P((a.x + b.x) / 2, (a.y + b.y) / 2)];
        for (const o of doc.wires) {
          if (o.id !== w.id && o.points.length) for (const q of [o.points[0], o.points[o.points.length - 1]]) if (isInterior(q, a, b)) spots.push(q);
        }
        for (const p of spots) {
          if (doc.elements.some((e) => e.kind === 'dot' && isClose(e.pos, p))) continue;
          const [d, dot] = addDot(doc, p);
          const conn = analyzeConnectivity(d, geometries(d));
          for (const dv of deltas) {
            const dp = horiz ? P(0, dv.y) : P(dv.x, 0);
            if (isClose(dp, P(0, 0))) continue;
            const name = `${exID} dot at ${fmtP(p)} on dragged seg ${k} of ${fmtPts(w.points)} by ${fmtP(dv)}`;
            const after = check(name, d, edit('dragSegment', d, (x) => Ops.dragSegment(x, w.id, k, dv, conn.isConnected)));
            checks += 1;
            const at = find(after, dot.id).pos;
            const held = heldByStationary(p, d, new Set([w.id]));
            if (!(isClose(at, add(p, dp)) || (isClose(at, p) && held))) fail(`dot ended at ${fmtP(at)}: ${name}`);
            else if (held && !isClose(at, p)) fail(`dot rode away from a stationary anchor to ${fmtP(at)}: ${name}`);
          }
        }
      }
    }
  }

  // 3. Regression cases with exact coordinates.
  const sc = Object.fromEntries(scenarios());
  const expectAt = (name, doc, id, p) => {
    checks += 1;
    const e = find(doc, id);
    if (!isClose(e.pos, p)) fail(`${name}: dot at ${fmtP(e.pos)}, expected ${fmtP(p)}`);
  };
  const expect = (name, ok, detail = '') => {
    checks += 1;
    if (!ok) fail(`${name}${detail ? ': ' + detail : ''}`);
  };
  const touches = (doc, p) => doc.wires.some((w) => w.points.some((q) => isClose(q, p)));
  {
    // (i) Rotating the resistor under the dot of `dot-on-pin`: the dot rides to the turned pin and
    // the wires only rubber-band (no stub at the old spot).
    const doc = sc['dot-on-pin'];
    const r = doc.elements[0], dot = doc.elements[1];
    const after = check('(i) rotate resistor with dot', doc, Ops.rotate(doc, new Set([r.id])));
    expectAt('(i) rotate resistor with dot', after, dot.id, P(100, 130));
    expect('(i) rotate resistor with dot: wire count', after.wires.length === doc.wires.length, `${after.wires.length} wires`);
    expect('(i) rotate resistor with dot: nothing left at the old pin', !touches(after, P(130, 100)));
    expect('(i) first wire follows the pin', isClose(after.wires[0].points[0], P(100, 130)), fmtPts(after.wires[0].points));
  }
  {
    // (ii) Mirroring an NMOS whose gate carries a wire and a dot.
    const doc = newSchematic();
    const m = makeElement('nmos'); m.pos = P(100, 100);
    const t = makeElement('terminal'); t.pos = P(20, 100);
    const dot = makeElement('dot'); dot.pos = P(70, 100);
    doc.elements = [m, t, dot];
    doc.wires = [wireOf([[70, 100], [20, 100]])];
    const after = check('(ii) mirrorH NMOS with gate dot', doc, Ops.mirror(doc, new Set([m.id]), true), true);
    expectAt('(ii) mirrorH NMOS with gate dot', after, dot.id, P(130, 100));
    expect('(ii) mirrorH NMOS: wire count', after.wires.length === 1, `${after.wires.length} wires`);
    expect('(ii) mirrorH NMOS: gate wire follows', after.wires[0].points.some((q) => isClose(q, P(130, 100))), fmtPts(after.wires[0].points));
  }
  {
    // (iii) Two dots on the same pin both ride (dots never anchor each other).
    const [doc, second] = addDot(sc['dot-on-pin'], P(130, 100));
    const r = doc.elements[0], first = doc.elements[1];
    let after = check('(iii) two dots, move', doc, Ops.move(doc, new Set([r.id]), P(0, 40)));
    expectAt('(iii) two dots, move: first', after, first.id, P(130, 140));
    expectAt('(iii) two dots, move: second', after, second.id, P(130, 140));
    after = check('(iii) two dots, rotate', doc, Ops.rotate(doc, new Set([r.id])));
    expectAt('(iii) two dots, rotate: first', after, first.id, P(100, 130));
    expectAt('(iii) two dots, rotate: second', after, second.id, P(100, 130));
  }
  {
    // (iv) A dot on the T of a dragged segment rides with it; no stub.
    const [doc, dot] = addDot(sc['tap-on-wire'], P(170, 100));
    const conn = analyzeConnectivity(doc, geometries(doc));
    const after = check('(iv) drag segment with T dot', doc, Ops.dragSegment(doc, doc.wires[0].id, 0, P(0, -20), conn.isConnected));
    expectAt('(iv) drag segment with T dot', after, dot.id, P(170, 80));
    expect('(iv) drag segment: no stub', after.wires.length === doc.wires.length, `${after.wires.length} wires`);
    expect('(iv) tapping wire follows', isClose(after.wires[1].points[0], P(170, 80)), fmtPts(after.wires[1].points));
  }
  {
    // (v) A dot at a crossing held by another wire's inside stays (segment drag and wire move).
    const doc = newSchematic();
    const el = (k, x, y, rot) => { const e = makeElement(k); e.pos = P(x, y); e.rot = rot; return e; };
    const dot = el('dot', 200, 100, 0);
    doc.elements = [el('resistor', 70, 100, 1), el('resistor', 330, 100, 1), el('resistor', 200, 20, 0), el('resistor', 200, 180, 0), dot];
    doc.wires = [wireOf([[100, 100], [300, 100]]), wireOf([[200, 50], [200, 150]])];
    const conn = analyzeConnectivity(doc, geometries(doc));
    let after = check('(v) drag held segment', doc, Ops.dragSegment(doc, doc.wires[0].id, 0, P(0, 20), conn.isConnected));
    expectAt('(v) drag held segment', after, dot.id, P(200, 100));
    expect('(v) drag held segment: stub to the moved segment',
      after.wires.some((w) => w.points.length === 2 && isClose(w.points[0], P(200, 100)) && isClose(w.points[1], P(200, 120))));
    after = check('(v) move crossing wire', doc, Ops.move(doc, new Set([doc.wires[1].id]), P(20, 0)));
    expectAt('(v) move crossing wire', after, dot.id, P(200, 100));
  }
  {
    // (vi) Resizing a block keeps its wires on the new pins and carries the dot on the right pin.
    const doc = newSchematic();
    const el = (k, x, y, rot) => { const e = makeElement(k); e.pos = P(x, y); e.rot = rot; return e; };
    const blk = el('block', 400, 100, 0);
    const dot = el('dot', 430, 100, 0);
    doc.elements = [el('resistor', 270, 100, 1), blk, el('resistor', 530, 100, 1), dot];
    doc.wires = [wireOf([[300, 100], [370, 100]]), wireOf([[430, 100], [500, 100]])];
    const after = check('(vi) resize block 60→100', doc, edit('replaceElement', doc, (x) => Ops.replaceElement(x, blk.id, { ...blk, width: 100 })));
    expectAt('(vi) resize block 60→100', after, dot.id, P(450, 100));
    expect('(vi) left wire on the new left pin', isClose(after.wires[0].points[1], P(350, 100)), fmtPts(after.wires[0].points));
    expect('(vi) right wire on the new right pin', isClose(after.wires[1].points[0], P(450, 100)), fmtPts(after.wires[1].points));
    expect('(vi) nets unchanged', setsEqual(nets(doc), nets(after)));
  }
  {
    // (vii) A lone dot at a free wire end follows dragVertex; a dot on a pin end does not.
    const doc = newSchematic();
    const r = makeElement('resistor'); r.pos = P(70, 100); r.rot = 1;
    const free = makeElement('dot'); free.pos = P(200, 100);
    const onPin = makeElement('dot'); onPin.pos = P(100, 100);
    doc.elements = [r, free, onPin];
    doc.wires = [wireOf([[100, 100], [200, 100]])];
    let after = edit('dragVertex', doc, (x) => Ops.dragVertex(x, doc.wires[0].id, 1, P(200, 140)));
    expectAt('(vii) dragVertex free end', after, free.id, P(200, 140));
    after = edit('dragVertex', doc, (x) => Ops.dragVertex(x, doc.wires[0].id, 0, P(100, 60)));
    expectAt('(vii) dragVertex pin end', after, onPin.id, P(100, 100));
  }

  // 4. Automatic junctions follow: after a move every junction lies on a wire.
  for (const [exID, doc] of docs.filter(([id]) => id === 'tap-on-wire' || EXAMPLES.some((x) => x.id === id))) {
    checks += 1;
    const bad = [];
    for (const e of doc.elements) {
      for (const d of deltas) {
        const after = Ops.normalizeWires(Ops.move(doc, new Set([e.id]), d));
        for (const j of analyzeConnectivity(after, geometries(after)).junctions) {
          if (!onAnyWire(j, after)) bad.push(`${e.kind} ${e.name} by ${fmtP(d)}: ${fmtP(j)}`);
        }
      }
    }
    if (bad.length) fail(`${exID} junction off every wire after ${bad.slice(0, 3).join('; ')}`);
  }

  // 5. Determinism: the same edit twice gives the same document (ignoring new bridge-wire ids).
  for (const [exID, doc] of docs) {
    checks += 1;
    const conn = analyzeConnectivity(doc, geometries(doc));
    const ops = [];
    for (const e of doc.elements) {
      const sel = new Set([e.id]);
      ops.push([`move ${e.kind}`, (x) => Ops.move(x, sel, P(20, 10))], [`rotate ${e.kind}`, (x) => Ops.rotate(x, sel)],
        [`mirror ${e.kind}`, (x) => Ops.mirror(x, sel, true)]);
      if (e.kind === 'block') ops.push(['resize block', (x) => Ops.replaceElement(x, e.id, { ...e, width: 100 })]);
    }
    for (const w of doc.wires) {
      ops.push(['drag segment', (x) => Ops.dragSegment(x, w.id, 0, P(0, 30), conn.isConnected)],
        ['drag segment', (x) => Ops.dragSegment(x, w.id, 0, P(20, 0), conn.isConnected)]);
    }
    const differ = ops.filter(([, fn]) => canonical(doc, fn(doc)) !== canonical(doc, fn(doc))).map(([n]) => n);
    if (differ.length) fail(`${exID} non-deterministic: ${[...new Set(differ)].join(', ')}`);
  }
  return checks;
}

// MARK: - Wiring oracle per attachment (written without the Ops code)

const near = (p, q) => Math.abs(p.x - q.x) < 0.01 && Math.abs(p.y - q.y) < 0.01;
const onPts = (p, pts) => (pts.length === 1 ? near(p, pts[0])
  : pts.some((q, k) => k + 1 < pts.length && distanceToSegment(p, q, pts[k + 1]) < 0.01));
const ends = (pts) => [pts[0], pts[pts.length - 1]];

/**
 * Every contact of `doc` as [item, item, kind]. Items are pins 'E:<id>#<k>' (dots included,
 * text excluded) and wires 'W:<id>'. Contacts: two pins on one spot; a pin on a wire (vertex or
 * segment); a wire end on another wire (vertex or segment); two wires sharing a corner (drawn
 * as a junction). A one-point wire (collapsed by an edit) only joins pins and wire ends at its
 * point, as if it had been dropped. O(P² + W·(P + W)·S).
 */
export function wireContacts(doc) {
  const pins = [];
  for (const e of doc.elements) {
    if (e.kind === 'text') continue;
    elementPins(e, doc.settings).forEach((p, k) => pins.push({ id: `E:${e.id}#${k}`, el: e, k, p }));
  }
  const wires = doc.wires.filter((w) => w.points.length > 0);
  const pairs = [];
  for (let i = 0; i < pins.length; i++) {
    for (let j = i + 1; j < pins.length; j++) if (near(pins[i].p, pins[j].p)) pairs.push([pins[i].id, pins[j].id, 'pin']);
  }
  const point = (w) => w.points.every((q) => near(q, w.points[0]));
  const inner = (w) => (point(w) ? [] : w.points.slice(1, -1));
  for (const w of wires) {
    for (const pin of pins) if (onPts(pin.p, w.points)) pairs.push([pin.id, `W:${w.id}`, 'pin']);
    for (const v of wires) {
      if (v === w) continue;
      const hit = point(v) ? ends(w.points).some((q) => near(q, v.points[0])) : ends(v.points).some((q) => onPts(q, w.points));
      if (hit) pairs.push([`W:${v.id}`, `W:${w.id}`, 'end']);
      else if (inner(v).some((q) => inner(w).some((r) => near(q, r)))) pairs.push([`W:${v.id}`, `W:${w.id}`, 'corner']);
    }
  }
  return { pairs, pins };
}

/**
 * Contacts of `before` whose two items are no longer in one net of `after` (a broken wire).
 * `after` must keep the one-point wires that normalizing drops (see `oracleView`). A selected
 * part whose pin spots are unchanged but swapped (drain ↔ source) has an ambiguous pin identity:
 * it is labelled as a whole either by pin index or by pin position, and the edit passes when
 * some labelling of such parts breaks nothing (2^k labellings, k ≤ 6).
 */
export function brokenWiring(before, after, sel) {
  const { pairs: old, pins: pb } = wireContacts(before);
  const parent = new Map();
  const find = (x) => {
    if (!parent.has(x)) parent.set(x, x);
    while (parent.get(x) !== x) { parent.set(x, parent.get(parent.get(x))); x = parent.get(x); }
    return x;
  };
  for (const [a, b] of wireContacts(after).pairs) { const ra = find(a), rb = find(b); if (ra !== rb) parent.set(ra, rb); }
  const pinOf = new Map(pb.map((x) => [x.id, x]));
  const afterEl = new Map(after.elements.map((e) => [e.id, e]));
  const swapped = new Map();
  for (const e of before.elements) {
    const f = afterEl.get(e.id);
    if (!sel.has(e.id) || e.kind === 'text' || !f) continue;
    const ka = elementPins(e, before.settings).map(pointKey), kb = elementPins(f, after.settings).map(pointKey);
    if (ka.length !== kb.length || ka.every((k, i) => k === kb[i])) continue;
    if ([...new Set(ka)].sort().join(';') !== [...new Set(kb)].sort().join(';')) continue;
    swapped.set(e.id, ka.map((k) => kb.indexOf(k)));
  }
  const ids = [...swapped.keys()].slice(0, 6);
  let best = null;
  for (let mask = 0; mask < (1 << ids.length); mask++) {
    const byPos = new Set(ids.filter((_, i) => mask & (1 << i)));
    const label = (item) => {
      const pin = pinOf.get(item);
      return pin && byPos.has(pin.el.id) ? `E:${pin.el.id}#${swapped.get(pin.el.id)[pin.k]}` : item;
    };
    const broken = old.filter(([a, b]) => find(label(a)) !== find(label(b))).map(([a, b, kind]) => `${a} ~ ${b} (${kind})`);
    if (best == null || broken.length < best.length) best = broken;
    if (broken.length === 0) break;
  }
  return best;
}

/** The edited document as the oracle sees it: wires normalized, but one-point wires kept. */
function oracleView(raw) {
  return { ...raw, wires: raw.wires.map((w) => ({ ...w, points: Ops.normalize(w.points) })) };
}

/**
 * Wire ends touching no part's pin and no other wire, as "wireIndex:end". Geometric (tolerance,
 * not point keys) and ignoring a wire's contact with itself: after a long edit chain a wire may
 * double back over its own end, which the degree count of `analyzeConnectivity` takes for a T.
 */
function danglingEnds(doc) {
  // A manual dot does not hold a wire end: a stub left behind at a dot still dangles.
  const pins = doc.elements.filter((e) => e.kind !== 'text' && e.kind !== 'dot').flatMap((e) => elementPins(e, doc.settings));
  const out = new Set();
  doc.wires.forEach((w, i) => {
    if (w.points.length < 2) return;
    ends(w.points).forEach((p, k) => {
      if (pins.some((q) => near(p, q)) || doc.wires.some((v, j) => j !== i && v.points.length && onPts(p, v.points))) return;
      out.add(`${i}:${k}`);
    });
  });
  return out;
}

/** Ids of dots that touch a wire (vertex or segment) or a pin of a part. */
function dotsOnSomething(doc) {
  const pins = doc.elements.filter((e) => e.kind !== 'text' && e.kind !== 'dot').flatMap((e) => elementPins(e, doc.settings));
  return new Set(doc.elements.filter((e) => e.kind === 'dot'
    && (pins.some((q) => near(q, e.pos)) || doc.wires.some((w) => w.points.length && onPts(e.pos, w.points)))).map((e) => e.id));
}

/** Deterministic generator in [0, 1) (C library `rand` constants); no Math.random. */
function lcg(seed) {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1103515245) + 12345) & 0x7fffffff;
    return s / 0x80000000;
  };
}

/**
 * Random multi-selections (2–4 parts, sometimes plus a wire) moved / rotated / mirrored from the
 * clean drawings, and chains of 4–6 random edits including segment drags, with and without
 * manual dots sprinkled on pins and wire corners. Each edit must keep every old contact inside
 * one net (`brokenWiring`), leave no touching dot touching nothing, put every automatic junction
 * on a wire and add no dangling wire end. Returns the number of checks.
 */
function runMultiFuzz({ docs, deltas, edit, fail }) {
  const SELECTIONS = 200, CHAINS = 40;
  const rnd = lcg(20261206);
  const pick = (a) => a[Math.floor(rnd() * a.length)];
  const fmtSel = (doc, sel) => [
    ...doc.elements.filter((e) => sel.has(e.id)).map((e) => `${e.kind}@${fmtP(e.pos)}`),
    ...doc.wires.filter((w) => sel.has(w.id)).map((w) => `wire${fmtPts(w.points)}`)].join(' ');
  let checks = 0;
  const problems = [];
  const verify = (label, before, raw, sel) => {
    checks += 1;
    const after = Ops.normalizeWires(raw);
    const msgs = [];
    const broken = brokenWiring(before, oracleView(raw), sel);
    if (broken.length) {
      // Readable names for the items of the first broken contact.
      const name = (item) => {
        const [, id, k] = /^[EW]:([^#]+)#?(\d*)/.exec(item);
        const w = before.wires.find((x) => x.id === id);
        if (w) return `wire${fmtPts(w.points)}`;
        const e = before.elements.find((x) => x.id === id);
        return `${e.kind}@${fmtP(e.pos)} pin ${k} ${fmtP(elementPins(e, before.settings)[Number(k)])}`;
      };
      const [a, b, kind] = broken[0].split(/ ~ | /);
      msgs.push(`split (${broken.length} contact(s), e.g. ${name(a)} ~ ${name(b)} ${kind})`);
    }
    const on = dotsOnSomething(after);
    for (const id of dotsOnSomething(before)) if (!on.has(id)) msgs.push(`dot left touching nothing at ${fmtP(after.elements.find((e) => e.id === id).pos)}`);
    const off = analyzeConnectivity(after, geometries(after)).junctions.filter((j) => !onAnyWire(j, after));
    if (off.length) msgs.push(`automatic junction off every wire at ${fmtPts(off)}`);
    if (danglingEnds(after).size > danglingEnds(before).size) msgs.push('new dangling wire end');
    if (msgs.length) problems.push(`multi-selection fuzz: ${msgs.join('; ')}: ${label}`);
    return after;
  };
  const sprinkle = (doc) => {
    const d = cloneDoc(doc);
    const spots = [...d.elements.filter((e) => e.kind !== 'text' && e.kind !== 'dot').flatMap((e) => elementPins(e, d.settings)),
      ...d.wires.flatMap((w) => w.points)];
    const used = new Set(d.elements.filter((e) => e.kind === 'dot').map((e) => pointKey(e.pos)));
    for (let k = 0; k < 3; k++) {
      const p = pick(spots);
      if (used.has(pointKey(p))) continue;
      used.add(pointKey(p));
      const dot = makeElement('dot');
      dot.pos = P(p.x, p.y);
      d.elements.push(dot);
    }
    return d;
  };
  const selection = (doc) => {
    const parts = doc.elements.filter((e) => e.kind !== 'text' && e.kind !== 'dot');
    const want = Math.min(parts.length, 2 + Math.floor(rnd() * 3));
    const sel = new Set();
    while (sel.size < want) sel.add(pick(parts).id);
    if (rnd() < 0.3 && doc.wires.length) sel.add(pick(doc.wires).id);
    return sel;
  };
  const transforms = [
    ...deltas.map((dv) => [`move by ${fmtP(dv)}`, (x, sel) => Ops.move(x, sel, dv)]),
    ['rotate', (x, sel) => Ops.rotate(x, sel)],
    ['mirrorH', (x, sel) => Ops.mirror(x, sel, true)],
    ['mirrorV', (x, sel) => Ops.mirror(x, sel, false)],
  ];
  for (const [exID, clean] of docs) {
    // 1. Every transform of random multi-selections from the clean drawing (dots on every other one).
    for (let t = 0; t < SELECTIONS; t++) {
      const doc = t % 2 ? sprinkle(clean) : clean;
      const sel = selection(doc);
      for (const [opName, fn] of transforms) {
        verify(`${exID} ${opName} of ${fmtSel(doc, sel)}`, doc, edit(opName, doc, (x) => fn(x, sel)), sel);
      }
    }
    // 2. Chains of 4–6 random edits, segment drags included.
    for (let c = 0; c < CHAINS; c++) {
      let doc = c % 2 ? sprinkle(clean) : clean;
      const steps = 4 + Math.floor(rnd() * 3);
      const history = [];
      for (let s = 0; s < steps; s++) {
        let sel, opName, fn;
        if (rnd() < 0.2 && doc.wires.length) {
          const w = pick(doc.wires);
          const k = Math.floor(rnd() * (w.points.length - 1));
          const dv = pick(deltas);
          const conn = analyzeConnectivity(doc, geometries(doc));
          sel = new Set([w.id]);
          opName = `drag seg ${k} of wire${fmtPts(w.points)} by ${fmtP(dv)}`;
          fn = (x) => Ops.dragSegment(x, w.id, k, dv, conn.isConnected);
        } else {
          sel = selection(doc);
          const [name, tf] = pick(transforms);
          opName = `${name} of ${fmtSel(doc, sel)}`;
          fn = (x) => tf(x, sel);
        }
        history.push(opName);
        doc = verify(`${exID} chain ${c} step ${s}: ${history.join(' → ')}`, doc, edit('chain', doc, fn), sel);
      }
    }
  }
  // 3. Minimal reproductions of failure modes found by longer runs of this fuzz.
  const el = (k, x, y, rot = 0, flip = false) => {
    const e = makeElement(k);
    e.pos = P(x, y);
    e.rot = rot;
    e.flip = flip;
    return e;
  };
  {
    // The current source's pin sits inside the tail wire, whose end follows M2: bending that end
    // must not pull the wire off the spot where the current source's bridge starts.
    const doc = docs.find(([id]) => id === 'diffpair')[1];
    const sel = new Set([...doc.elements.filter((e) => ['M_2', 'I_{SS}', 'V_{in2}'].includes(e.name)).map((e) => e.id),
      doc.wires.find((w) => isClose(w.points[0], P(110, 110))).id]);
    verify(`diffpair rotate of ${fmtSel(doc, sel)}`, doc, edit('rotate', doc, (x) => Ops.rotate(x, sel)), sel);
  }
  {
    // Two wires joined only by a shared corner; moving the part at one wire's end slides the
    // corner along its far segment (away from it, and towards it).
    const doc = newSchematic();
    const r = el('resistor', 260, 190);
    doc.elements = [el('resistor', 170, 100, 1), r, el('resistor', 260, 10), el('resistor', 350, 100, 1)];
    doc.wires = [wireOf([[200, 100], [260, 100], [260, 160]]), wireOf([[260, 40], [260, 100], [320, 100]])];
    for (const dv of [P(20, 0), P(-20, 0), P(-30, 20)]) {
      const sel = new Set([r.id]);
      verify(`shared corner, move resistor@(260,190) by ${fmtP(dv)}`, doc, edit('move', doc, (x) => Ops.move(x, sel, dv)), sel);
    }
  }
  {
    // A wire end on a dragged segment that also sits inside a wire that stays.
    const doc = newSchematic();
    doc.elements = [el('resistor', 70, 100, 1), el('resistor', 330, 100, 1), el('resistor', 290, 190)];
    doc.wires = [wireOf([[100, 100], [300, 100]]), wireOf([[200, 40], [200, 110]]), wireOf([[200, 100], [290, 160]])];
    const conn = analyzeConnectivity(doc, geometries(doc));
    const sel = new Set([doc.wires[0].id]);
    verify('end on a dragged segment held by another wire', doc,
      edit('dragSegment', doc, (x) => Ops.dragSegment(x, doc.wires[0].id, 0, P(0, 20), conn.isConnected)), sel);
  }
  for (const p of problems.slice(0, 10)) fail(p);
  if (problems.length > 10) fail(`multi-selection fuzz: ${problems.length - 10} more failing edits`);
  return checks;
}

export const SelfTest = { nets, netGroups, scenarios, looseEnds, wireContacts, brokenWiring, run };
