// Waveform (timing diagram) model: diagram data and its `.schemx` coding, layout, drawing items
// and pure editing helpers. Port of `Model/Waveform.swift` plus the AppKit-free editing logic of
// the waveform canvas and inspector. Pure module (no Node or DOM imports).
//
// A diagram is a plain object (the value of `doc.wave`):
//   { signals: Signal[], cursors: Cursor[], notes: Note[], length, tickWidth, rowHeight, rowGap,
//     slew, axis, showTicks }
//   Signal {id, name, kind, states, values: string[], period, duty, phase, inverted, edgeMarks,
//           shape, points: {t, v}[], smooth, amplitude, offset, t0, tau, v0, v1, ringing,
//           heightScale, dashed}
//   Cursor {id, t, label, dashed, labelBelow}
//   Note   {id, kind, a: {x, y}, b: {x, y}, text, fontSize, dashed}   (x in ticks, y in drawing units)
// Times are in ticks (time cells), analog levels run 0 (bottom of the row) … 1 (top).
// Value semantics: no function here mutates its arguments; editing helpers return new objects
// (unchanged parts are shared, which is safe because nothing mutates them).
// In the file, note points are `[x, y]` arrays; in memory they are `{x, y}` like every other
// model point. `decodeWaveDiagram` / `waveDiagramToJSON` convert between the two.

import {
  P, add, sub, mul, length as vlen, normalized, isClose, R, rounded, Path, unionRect, distanceToSegment, rectContainsPoint, insetRect,
} from './geometry.mjs';
import { newUUID, waveformSchematic, stringifySorted, setWaveCodec } from './document.mjs';
import { layout as layoutText, textItem } from './textengine.mjs';
import { stroke, fill, textDraw, arrowSize, setWaveRenderer, itemsBounds } from './symbols.mjs';
import { normalize } from './ops.mjs';
import { registerExampleBuilder } from './examples.mjs';

// MARK: - Enumerations

const choices = (list) => Object.freeze(list.map(([id, title]) => Object.freeze({ id, title })));

/** Signal kinds in the Swift declaration order, with their display titles. */
export const SIGNAL_KINDS = choices([['clock', 'Clock'], ['digital', 'Digital'], ['bus', 'Bus'], ['analog', 'Analog']]);
/** Generated analog shapes ('points' is a freehand curve through `points`). */
export const ANALOG_SHAPES = choices([
  ['points', 'Freehand'], ['sine', 'Sine'], ['triangle', 'Triangle'], ['sawtooth', 'Sawtooth'], ['settle', 'Settling'],
]);
/** Arrowheads drawn on clock edges. */
export const EDGE_MARKS = choices([['none', 'None'], ['rising', 'Rising'], ['falling', 'Falling'], ['both', 'Both']]);
/** Time axis: none, one below the diagram, or one below every row. */
export const WAVE_AXES = choices([['none', 'None'], ['bottom', 'Shared t axis'], ['rows', 'Axis per row']]);
/** Annotation kinds. */
export const NOTE_KINDS = choices([['text', 'Text'], ['arrow', 'Arrow'], ['dimension', 'Dimension']]);

/** Display title of a choice id in one of the lists above (the id itself when unknown). */
export function choiceTitle(list, id) {
  return list.find((c) => c.id === id)?.title ?? id;
}

const idsOf = (list) => list.map((c) => c.id);

/** Scene id of the shared time axis (not selectable, not in `waveAllIDs`). */
export const AXIS_ID = '00000000-0000-0000-0000-00000000A815';

// MARK: - Constructors (Swift initialisers with every coded default)

function signalDefaults(kind) {
  return {
    name: '', kind, states: '', values: [], period: 2, duty: 0.5, phase: 0, inverted: false, edgeMarks: 'none',
    shape: 'sine', points: [], smooth: true, amplitude: 0.45, offset: 0.5, t0: 2, tau: 1.5, v0: 0.15, v1: 0.8,
    ringing: true, heightScale: kind === 'analog' ? 2 : 1, dashed: false,
  };
}

/** A signal of `kind` (Swift `WaveSignal(kind:name:)`); analog rows are twice as tall. */
export function newWaveSignal(kind = 'digital', name = '') {
  return { id: newUUID(), ...signalDefaults(kind), name };
}

/** A vertical cursor at time `t` (ticks), dashed, label above. */
export function newWaveCursor(t = 0, label = '') {
  return { id: newUUID(), t, label, dashed: true, labelBelow: false };
}

/** An annotation from `a` to `b` (b defaults to a); points are (time in ticks, y in drawing units). */
export function newWaveNote(kind = 'text', a = P(0, 0), b = null, text = '') {
  return { id: newUUID(), kind, a, b: b ?? a, text, fontSize: 0, dashed: false };
}

/** An empty diagram with the Swift defaults (16 ticks of 24 units, rows 20 high, 14 apart). */
export function newWaveDiagram() {
  return { signals: [], cursors: [], notes: [], length: 16, tickWidth: 24, rowHeight: 20, rowGap: 14, slew: 0, axis: 'none', showTicks: true };
}

/** An analog point: time in ticks, level 0…1. */
export const wavePoint = (t, v) => ({ t, v });

// MARK: - Queries

export const waveIsEmpty = (d) => d.signals.length === 0 && d.cursors.length === 0 && d.notes.length === 0;

/** Ids of every selectable item: signals, then cursors, then notes. */
export const waveAllIDs = (d) => [...d.signals.map((x) => x.id), ...d.cursors.map((x) => x.id), ...d.notes.map((x) => x.id)];

export const signalIndex = (d, id) => d.signals.findIndex((x) => x.id === id);
export const cursorIndex = (d, id) => d.cursors.findIndex((x) => x.id === id);
export const noteIndex = (d, id) => d.notes.findIndex((x) => x.id === id);

/** A new signal of `kind` with a useful starting pattern and the next free name (CK, CK_2, …). */
export function makeSignal(d, kind) {
  const n = d.signals.filter((x) => x.kind === kind).length + 1;
  switch (kind) {
    case 'clock':
      return newWaveSignal('clock', n === 1 ? 'CK' : `CK_${n}`);
    case 'digital': {
      const s = newWaveSignal('digital', n === 1 ? 'D' : `D_${n}`);
      s.states = '0'.repeat(Math.max(0, d.length));
      return s;
    }
    case 'bus': {
      const s = newWaveSignal('bus', n === 1 ? 'DATA' : `DATA_${n}`);
      s.states = busPattern(d.length);
      s.values = Array.from({ length: Math.max(0, Math.trunc((d.length + 3) / 4)) }, (_, i) => `D_${i}`);
      return s;
    }
    default: {
      const s = newWaveSignal('analog', n === 1 ? 'V_{out}' : `V_${n}`);
      s.period = 8;
      return s;
    }
  }
}

/** "=..." pattern with a new bus value every 4 ticks. */
function busPattern(length) {
  let out = '';
  for (let i = 0; i < length; i++) out += i % 4 === 0 ? '=' : '.';
  return out;
}

/** The starter diagram of a new waveform tab: a clock and a data signal. */
export function starter() {
  let d = newWaveDiagram();
  d = { ...d, signals: [...d.signals, makeSignal(d, 'clock')] };
  const data = makeSignal(d, 'digital');
  data.states = '0011110000111100';
  return { ...d, signals: [...d.signals, data] };
}

// MARK: - JSON decoding (Swift `c.value(key, fallback)` semantics)

const UUID_RE = /^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/;
const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
const rNum = (o, k, f) => (isNum(o[k]) ? o[k] : f);
const rInt = (o, k, f) => (Number.isInteger(o[k]) ? o[k] : f);
const rBool = (o, k, f) => (typeof o[k] === 'boolean' ? o[k] : f);
const rStr = (o, k, f) => (typeof o[k] === 'string' ? o[k] : f);
const rEnum = (o, k, f, list) => (typeof o[k] === 'string' && idsOf(list).includes(o[k]) ? o[k] : f);
const rId = (o) => (typeof o.id === 'string' && UUID_RE.test(o.id) ? o.id.toUpperCase() : newUUID());

/** `[x, y]` as in the file; `{x, y}` is accepted too so that decoding a decoded diagram is a no-op. */
function asPoint(v) {
  if (Array.isArray(v) && v.length >= 2 && isNum(v[0]) && isNum(v[1])) return P(v[0], v[1]);
  if (isObj(v) && isNum(v.x) && isNum(v.y)) return P(v.x, v.y);
  return null;
}

/** Swift decodes an array whole or not at all: one bad entry makes the key fall back to []. */
function rList(o, k, decodeOne) {
  if (!Array.isArray(o[k])) return [];
  const out = [];
  for (const x of o[k]) {
    const v = decodeOne(x);
    if (v === null) return [];
    out.push(v);
  }
  return out;
}

const decodeString = (x) => (typeof x === 'string' ? x : null);
const decodePoint = (x) => (isObj(x) && isNum(x.t) && isNum(x.v) ? wavePoint(x.t, x.v) : null);

function decodeSignal(o) {
  if (!isObj(o)) return null;
  const kind = rEnum(o, 'kind', 'digital', SIGNAL_KINDS);
  const d = signalDefaults(kind);
  return {
    id: rId(o),
    name: rStr(o, 'name', ''),
    kind,
    states: rStr(o, 'states', ''),
    values: rList(o, 'values', decodeString),
    period: rNum(o, 'period', d.period),
    duty: rNum(o, 'duty', d.duty),
    phase: rNum(o, 'phase', d.phase),
    inverted: rBool(o, 'inverted', false),
    edgeMarks: rEnum(o, 'edgeMarks', 'none', EDGE_MARKS),
    shape: rEnum(o, 'shape', d.shape, ANALOG_SHAPES),
    points: rList(o, 'points', decodePoint),
    smooth: rBool(o, 'smooth', d.smooth),
    amplitude: rNum(o, 'amplitude', d.amplitude),
    offset: rNum(o, 'offset', d.offset),
    t0: rNum(o, 't0', d.t0),
    tau: rNum(o, 'tau', d.tau),
    v0: rNum(o, 'v0', d.v0),
    v1: rNum(o, 'v1', d.v1),
    ringing: rBool(o, 'ringing', d.ringing),
    heightScale: rNum(o, 'heightScale', d.heightScale),
    dashed: rBool(o, 'dashed', false),
  };
}

function decodeCursor(o) {
  if (!isObj(o)) return null;
  return {
    id: rId(o),
    t: rNum(o, 't', 0),
    label: rStr(o, 'label', ''),
    dashed: rBool(o, 'dashed', true),
    labelBelow: rBool(o, 'labelBelow', false),
  };
}

function decodeNote(o) {
  if (!isObj(o)) return null;
  const a = asPoint(o.a) ?? P(0, 0);
  return {
    id: rId(o),
    kind: rEnum(o, 'kind', 'text', NOTE_KINDS),
    a,
    b: asPoint(o.b) ?? a,
    text: rStr(o, 'text', ''),
    fontSize: rNum(o, 'fontSize', 0),
    dashed: rBool(o, 'dashed', false),
  };
}

/**
 * Decodes a diagram from its JSON value (or JSON text). Missing, null or mistyped keys take their
 * defaults, ids are upper-cased (missing ones are generated). Returns null when the value is not an
 * object, as the Swift document decoder does for a broken `wave` key. Idempotent on decoded diagrams.
 */
export function decodeWaveDiagram(input) {
  let o = input;
  if (typeof input === 'string') {
    try {
      o = JSON.parse(input);
    } catch (err) {
      throw new Error(`Not a waveform (invalid JSON: ${err.message}).`);
    }
  }
  if (!isObj(o)) return null;
  const d = newWaveDiagram();
  return {
    signals: rList(o, 'signals', decodeSignal),
    cursors: rList(o, 'cursors', decodeCursor),
    notes: rList(o, 'notes', decodeNote),
    length: rInt(o, 'length', d.length),
    tickWidth: rNum(o, 'tickWidth', d.tickWidth),
    rowHeight: rNum(o, 'rowHeight', d.rowHeight),
    rowGap: rNum(o, 'rowGap', d.rowGap),
    slew: rNum(o, 'slew', d.slew),
    axis: rEnum(o, 'axis', d.axis, WAVE_AXES),
    showTicks: rBool(o, 'showTicks', d.showTicks),
  };
}

// MARK: - JSON encoding

const SIGNAL_KEYS = [
  'id', 'name', 'kind', 'states', 'values', 'period', 'duty', 'phase', 'inverted', 'edgeMarks', 'shape', 'points', 'smooth',
  'amplitude', 'offset', 't0', 'tau', 'v0', 'v1', 'ringing', 'heightScale', 'dashed',
];
const CURSOR_KEYS = ['id', 't', 'label', 'dashed', 'labelBelow'];
const NOTE_KEYS = ['id', 'kind', 'a', 'b', 'text', 'fontSize', 'dashed'];
const DIAGRAM_KEYS = ['signals', 'cursors', 'notes', 'length', 'tickWidth', 'rowHeight', 'rowGap', 'slew', 'axis', 'showTicks'];
/** Coding keys of every waveform record, in the Swift declaration order. */
export const WAVE_CODING_KEYS = Object.freeze({ signal: SIGNAL_KEYS, cursor: CURSOR_KEYS, note: NOTE_KEYS, diagram: DIAGRAM_KEYS });

/** Object with the given keys in sorted order (the order `JSONEncoder .sortedKeys` writes). */
function sortedRecord(keys, value) {
  const o = {};
  for (const k of keys.slice().sort()) o[k] = value(k);
  return o;
}

function signalToJSON(s) {
  return sortedRecord(SIGNAL_KEYS, (k) => {
    if (k === 'values') return s.values.slice();
    if (k === 'points') return s.points.map((p) => ({ t: p.t, v: p.v }));
    return s[k];
  });
}

const cursorToJSON = (c) => sortedRecord(CURSOR_KEYS, (k) => c[k]);
const noteToJSON = (n) => sortedRecord(NOTE_KEYS, (k) => (k === 'a' || k === 'b' ? [n[k].x, n[k].y] : n[k]));

/** The JSON value of a diagram with every coded key present (note points as `[x, y]`). */
export function waveDiagramToJSON(d) {
  return sortedRecord(DIAGRAM_KEYS, (k) => {
    switch (k) {
      case 'signals': return d.signals.map(signalToJSON);
      case 'cursors': return d.cursors.map(cursorToJSON);
      case 'notes': return d.notes.map(noteToJSON);
      default: return d[k];
    }
  });
}

/** Pretty-printed sorted JSON text of a diagram, laid out like the macOS app writes it. */
export function encodeWaveDiagram(d) {
  return stringifySorted(waveDiagramToJSON(d));
}

// MARK: - Layout

/** One signal row: `top`, `height`, and the mapping between level v (0 bottom … 1 top) and y. */
export class WaveRow {
  constructor(id, index, top, height) {
    this.id = id;
    this.index = index;
    this.top = top;
    this.height = height;
  }

  get bottom() { return this.top + this.height; }
  get mid() { return this.top + this.height / 2; }
  /** y of level `v`. */
  y(v) { return this.top + this.height * (1 - v); }
  /** Level at `y`. */
  v(y) { return 1 - (y - this.top) / this.height; }
}

/**
 * Geometry of a diagram for given document settings: the label column, the rows (stacked from
 * y = 0 down, `rowGap` apart) and the time → x mapping `x(t) = labelWidth + t · tickWidth`.
 */
export class WaveLayout {
  constructor(d, s) {
    this.d = d;
    this.s = s;
    let w = 0;
    for (const sig of d.signals) {
      if (sig.name === '') continue;
      const b = layoutText(textItem([sig.name], P(0, 0), { h: 'right', size: s.fontSize }), s).bounds;
      if (b) w = Math.max(w, b.width);
    }
    /** Width of the name column left of t = 0. */
    this.labelWidth = w > 0 ? Math.ceil(w + 12) : 0;
    let y = 0;
    this.rows = d.signals.map((sig, i) => {
      const h = d.rowHeight * Math.max(0.5, sig.heightScale);
      const r = new WaveRow(sig.id, i, y, h);
      y += h + d.rowGap;
      return r;
    });
    /** Bottom of the last row (one row height when there are no rows). */
    this.bottom = this.rows.length ? this.rows[this.rows.length - 1].bottom : d.rowHeight;
  }

  get x0() { return this.labelWidth; }
  get x1() { return this.x(this.d.length); }
  x(t) { return this.labelWidth + t * this.d.tickWidth; }
  t(x) { return (x - this.labelWidth) / this.d.tickWidth; }
  /** Drawing position of a note point (time in ticks, y). */
  point(p) { return P(this.x(p.x), p.y); }
  /** Note point (time in ticks, y) of a drawing position. */
  notePoint(w) { return P(this.t(w.x), w.y); }

  /** Row under y (rows include half the gap around them), or null. */
  rowAt(y) {
    const g = this.d.rowGap / 2;
    return this.rows.find((r) => y >= r.top - g && y < r.bottom + g) ?? null;
  }

  /** Row of signal `id`, or null. */
  row(id) { return this.rows.find((r) => r.id === id) ?? null; }

  /** Where cursor lines start and end. */
  get cursorTop() { return -5; }
  get cursorBottom() { return this.bottom + (this.d.axis === 'bottom' ? 14 : 5); }
}

export const waveLayout = (d, s) => new WaveLayout(d, s);

// MARK: - Signal states

/** Splits a string into user-perceived characters (Swift `Character`s). */
function characters(s) {
  if (typeof Intl !== 'undefined' && Intl.Segmenter) {
    return Array.from(new Intl.Segmenter(undefined, { granularity: 'grapheme' }).segment(s), (x) => x.segment);
  }
  return Array.from(s);
}

/**
 * One resolved state per tick, padded/truncated to `length`. Digital: '0' '1' 'x' 'z' ("h"/"l"
 * accepted, anything else repeats the previous level). Bus: '=' starts a value, '.' holds it,
 * 'x'/'z' (a '.' after them repeats them; the first tick is always a start).
 */
export function resolvedStates(sig, length) {
  const chars = characters(sig.states.toLowerCase());
  const out = [];
  let prev = sig.kind === 'bus' ? 'x' : '0';
  for (let i = 0; i < length; i++) {
    let c = i < chars.length ? chars[i] : '.';
    if (sig.kind === 'digital') {
      if (c === 'h') c = '1'; else if (c === 'l') c = '0';
      if (!['0', '1', 'x', 'z'].includes(c)) c = prev;
    } else {
      if (!['=', '.', 'x', 'z'].includes(c)) c = '.';
      if (c === '.' && i === 0) c = '=';
      if (c === '.' && (prev === 'x' || prev === 'z')) c = prev;
    }
    out.push(c);
    if (c !== '.') prev = c;
  }
  return out;
}

/**
 * Runs of equal state `{state, t0, t1, value}` (ticks [t0, t1)). Bus '=' runs carry the index of
 * their label in `values` (-1 for x/z runs).
 */
export function segments(sig, length) {
  const segs = [];
  let valueIndex = -1;
  resolvedStates(sig, length).forEach((c, i) => {
    const last = segs.length ? segs[segs.length - 1] : null;
    if (sig.kind === 'bus') {
      if (c === '=') {
        valueIndex += 1;
        segs.push({ state: '=', t0: i, t1: i + 1, value: valueIndex });
      } else if (c === '.' && last) {
        last.t1 = i + 1;
      } else if (last && last.state === c) {
        last.t1 = i + 1;
      } else {
        segs.push({ state: c, t0: i, t1: i + 1, value: -1 });
      }
    } else if (last && last.state === c) {
      last.t1 = i + 1;
    } else {
      segs.push({ state: c, t0: i, t1: i + 1, value: -1 });
    }
  });
  return segs;
}

// MARK: - Clock and analog waveforms

const clampedPeriod = (sig) => Math.max(0.05, sig.period);
const clampedDuty = (sig) => Math.min(0.95, Math.max(0.05, sig.duty));

/** Clock edges strictly inside (0, length): `[{t, rising}]` sorted by time. */
export function clockEdges(sig, length) {
  const per = clampedPeriod(sig), duty = clampedDuty(sig);
  // Guard (not in Swift): non-finite parameters would never end the loop.
  if (!Number.isFinite(per) || !Number.isFinite(sig.phase) || !Number.isFinite(length)) return [];
  const edges = [];
  let k = Math.floor((0 - sig.phase) / per) - 1;
  for (;;) {
    const r = sig.phase + k * per, f = r + duty * per;
    if (r > length) break;
    if (r > 0.0001 && r < length - 0.0001) edges.push({ t: r, rising: !sig.inverted });
    if (f > 0.0001 && f < length - 0.0001) edges.push({ t: f, rising: sig.inverted });
    k += 1;
  }
  return edges.sort((a, b) => a.t - b.t);
}

/** Whether a clock is high at time `t`. */
export function clockHigh(sig, t) {
  const per = clampedPeriod(sig);
  let u = ((t - sig.phase) / per) % 1;
  if (u < 0) u += 1;
  return (u < clampedDuty(sig)) !== sig.inverted;
}

/** Analog samples `{t, v}` over [0, length] (the sorted points for a freehand signal). */
export function analogSamples(sig, length, tickWidth) {
  const T = length;
  const per = clampedPeriod(sig);
  if (sig.shape === 'points') return sig.points.slice().sort((a, b) => a.t - b.t);
  const dt = Math.min(0.25, 1.5 / Math.max(tickWidth, 1));
  // Swift `stride(from: 0, through: T, by: dt)` computes i · dt (no accumulated error).
  let times = [];
  for (let i = 0; i * dt <= T; i++) times.push(i * dt);
  if (times.length === 0 || times[times.length - 1] < T) times.push(T);
  if (sig.shape === 'sawtooth') {
    // Exact vertical drops at each period boundary.
    let k = Math.ceil((0 - sig.phase) / per);
    while (sig.phase + k * per < T) {
      const tb = sig.phase + k * per;
      if (tb > 0) times.push(tb - 1e-6, tb);
      k += 1;
    }
    times = times.sort((a, b) => a - b);
  }
  if (sig.shape === 'settle') {
    times.push(sig.t0);
    times = times.sort((a, b) => a - b);
  }
  const frac = (t) => {
    let u = ((t - sig.phase) / per) % 1;
    if (u < 0) u += 1;
    return u;
  };
  return times.map((t) => {
    let v;
    switch (sig.shape) {
      case 'sine': v = sig.offset + sig.amplitude * Math.sin((2 * Math.PI * (t - sig.phase)) / per); break;
      case 'triangle': {
        const u = frac(t);
        v = sig.offset + sig.amplitude * (u < 0.5 ? 4 * u - 1 : 3 - 4 * u);
        break;
      }
      case 'sawtooth': v = sig.offset + sig.amplitude * (2 * frac(t) - 1); break;
      case 'settle':
        if (t <= sig.t0) {
          v = sig.v0;
        } else {
          const x = t - sig.t0;
          const ring = sig.ringing ? Math.cos((2 * Math.PI * x) / per) : 1;
          v = sig.v1 + (sig.v0 - sig.v1) * Math.exp(-x / Math.max(0.05, sig.tau)) * ring;
        }
        break;
      default: v = 0;
    }
    return wavePoint(t, v);
  });
}

// MARK: - Drawing

function arrowHead(tip, dir, s, scale = 1) {
  const { len: len0, half: half0 } = arrowSize(s);
  const len = len0 * scale, half = half0 * scale;
  const d = normalized(dir);
  const n = P(-d.y, d.x);
  const base = sub(tip, mul(d, len));
  return fill(new Path().addLines([tip, add(base, mul(n, half)), sub(base, mul(n, half))]).close());
}

/** Lines for a hatched (unknown "x") region `r`. */
function hatch(r, spacing) {
  const p = new Path();
  if (!(r.width > 0.5 && r.height > 0.5)) return p;
  const x0 = r.x, y0 = r.y, x1 = r.x + r.width, y1 = r.y + r.height;
  for (let c = x0 + y0 + spacing; c < x1 + y1; c += spacing) {
    const xa = Math.max(x0, c - y1), xb = Math.min(x1, c - y0);
    if (xb - xa > 0.3) {
      p.moveTo(P(xa, c - xa));
      p.lineTo(P(xb, c - xb));
    }
  }
  return p;
}

/**
 * Every drawable part of the diagram grouped by the item it belongs to: `[{id, items}]` with one
 * entry per signal, then the shared axis (`AXIS_ID`, only for axis 'bottom' with signals), then one
 * per cursor and per note.
 */
export function scene(d, s) {
  const L = new WaveLayout(d, s);
  const out = d.signals.map((sig, i) => ({ id: sig.id, items: signalItems(sig, L.rows[i], L) }));
  if (d.axis === 'bottom' && d.signals.length > 0) out.push({ id: AXIS_ID, items: axisItems(L.bottom + 8, L) });
  for (const c of d.cursors) out.push({ id: c.id, items: cursorItems(c, L) });
  for (const n of d.notes) out.push({ id: n.id, items: noteItems(n, L) });
  return out;
}

/** All DrawItems of the diagram (the scene flattened, so exactly the same primitives). */
export function items(d, s) {
  return scene(d, s).flatMap((x) => x.items);
}

/** A time axis at height `y` from t = 0 to just past the end, with an arrowhead and "t". */
export function axisItems(y, L) {
  const s = L.s;
  const end = L.x1 + 12;
  const p = new Path().moveTo(P(L.x0, y)).lineTo(P(end - 2, y));
  return [
    stroke(p, s.lineWidth * 0.75, false),
    arrowHead(P(end, y), P(1, 0), s, 0.8),
    textDraw(textItem(['t'], P(end + 4, y), { h: 'left', v: 'middle', size: s.fontSize })),
  ];
}

/** Name label, waveform and (axis 'rows') the row's own axis. */
export function signalItems(sig, row, L) {
  const s = L.s;
  const out = [];
  if (sig.name !== '') {
    out.push(textDraw(textItem([sig.name], P(L.x0 - 10, row.mid), { h: 'right', v: 'middle', size: s.fontSize })));
  }
  switch (sig.kind) {
    case 'clock': out.push(...clockItems(sig, row, L)); break;
    case 'digital': out.push(...digitalItems(sig, row, L)); break;
    case 'bus': out.push(...busItems(sig, row, L)); break;
    default: out.push(...analogItems(sig, row, L)); break;
  }
  if (L.d.axis === 'rows') out.push(...axisItems(row.bottom + 4, L));
  return out;
}

export function clockItems(sig, row, L) {
  const s = L.s;
  const sw = L.d.slew * L.d.tickWidth;
  const edges = clockEdges(sig, L.d.length);
  let high = clockHigh(sig, 0.0001);
  const pts = [P(L.x0, high ? row.top : row.bottom)];
  const marks = [];
  const half = Math.min(sw / 2, (L.d.tickWidth * clampedPeriod(sig)) / 8);
  for (const e of edges) {
    const x = L.x(e.t);
    const y0 = high ? row.top : row.bottom;
    high = e.rising;
    const y1 = high ? row.top : row.bottom;
    pts.push(P(x - half, y0), P(x + half, y1));
    const mark = sig.edgeMarks === 'both' || (sig.edgeMarks === 'rising' && e.rising) || (sig.edgeMarks === 'falling' && !e.rising);
    if (mark) {
      const size = Math.min(row.height * 0.3, 6);
      const tip = P(x, row.mid + (e.rising ? -size / 2 : size / 2));
      marks.push(arrowHead(tip, P(0, e.rising ? -1 : 1), s, 0.9));
    }
  }
  pts.push(P(L.x1, high ? row.top : row.bottom));
  return [stroke(new Path().addLines(normalize(pts)), s.lineWidth, sig.dashed), ...marks];
}

export function digitalItems(sig, row, L) {
  const s = L.s;
  const sw = L.d.slew * L.d.tickWidth;
  const segs = segments(sig, L.d.length);
  const ys = (c) => {
    switch (c) {
      case '1': return [row.top];
      case 'z': return [row.mid];
      case 'x': return [row.top, row.bottom];
      default: return [row.bottom];
    }
  };
  const path = new Path();
  const hatchPath = new Path();
  let poly = [];
  const flush = () => {
    if (poly.length >= 2) path.addLines(normalize(poly));
    poly = [];
  };
  const line = (a, b) => {
    if (isClose(a, b)) return;
    path.moveTo(a);
    path.lineTo(b);
  };
  segs.forEach((seg, k) => {
    const a = L.x(seg.t0) + (k > 0 ? sw / 2 : 0);
    const b = L.x(seg.t1) - (k < segs.length - 1 ? sw / 2 : 0);
    const mine = ys(seg.state);
    const next = k + 1 < segs.length ? ys(segs[k + 1].state) : null;
    const nx = L.x(seg.t1) + sw / 2;
    if (mine.length === 1) {
      if (poly.length === 0) poly = [P(a, mine[0])];
      poly.push(P(b, mine[0]));
      if (next) {
        if (next.length === 1) {
          poly.push(P(nx, next[0]));
        } else {
          flush();
          for (const y of next) line(P(b, mine[0]), P(nx, y));
        }
      }
    } else {
      flush();
      for (const y of mine) line(P(a, y), P(b, y));
      hatchPath.addPath(hatch(R(a, row.top, b - a, row.height), 4));
      if (next && next.length === 1) {
        for (const y of mine) line(P(b, y), P(nx, next[0]));
        poly = [P(nx, next[0])];
      }
    }
  });
  flush();
  const out = [stroke(path, s.lineWidth, sig.dashed)];
  if (!hatchPath.isEmpty) out.push(stroke(hatchPath, s.lineWidth * 0.4, false));
  return out;
}

export function busItems(sig, row, L) {
  const s = L.s;
  const bw = Math.max(L.d.slew * L.d.tickWidth, Math.min(6, L.d.tickWidth * 0.3));
  const segs = segments(sig, L.d.length);
  const path = new Path();
  const hatchPath = new Path();
  const texts = [];
  const ys = (c) => (c === 'z' ? [row.mid] : [row.top, row.bottom]);
  const line = (a, b) => {
    if (isClose(a, b)) return;
    path.moveTo(a);
    path.lineTo(b);
  };
  segs.forEach((seg, k) => {
    const a = L.x(seg.t0) + (k > 0 ? bw / 2 : 0);
    const b = L.x(seg.t1) - (k < segs.length - 1 ? bw / 2 : 0);
    const mine = ys(seg.state);
    for (const y of mine) line(P(a, y), P(b, y));
    if (seg.state === 'x') hatchPath.addPath(hatch(R(a, row.top, b - a, row.height), 4));
    if (seg.state === '=' && seg.value >= 0 && seg.value < sig.values.length && sig.values[seg.value] !== '') {
      const size = Math.min(s.fontSize, row.height * 0.72);
      texts.push(textDraw(textItem([sig.values[seg.value]], P((a + b) / 2, row.mid), { size })));
    }
    if (k + 1 >= segs.length) return;
    const next = ys(segs[k + 1].state);
    const nx = L.x(seg.t1) + bw / 2;
    if (mine.length === 2 && next.length === 2) {
      line(P(b, row.top), P(nx, row.bottom));
      line(P(b, row.bottom), P(nx, row.top));
    } else {
      for (const y0 of mine) for (const y1 of next) line(P(b, y0), P(nx, y1));
    }
  });
  const out = [stroke(path, s.lineWidth, sig.dashed)];
  if (!hatchPath.isEmpty) out.push(stroke(hatchPath, s.lineWidth * 0.4, false));
  return [...out, ...texts];
}

/** Path of an analog signal: straight segments, or Catmull-Rom cubics through freehand points. */
export function analogPath(sig, row, L) {
  const pts = analogSamples(sig, L.d.length, L.d.tickWidth).map((q) => P(L.x(q.t), row.y(q.v)));
  const p = new Path();
  if (pts.length < 2) return p;
  if (sig.shape === 'points' && sig.smooth && pts.length >= 3) {
    p.moveTo(pts[0]);
    for (let i = 0; i < pts.length - 1; i++) {
      const p0 = pts[Math.max(0, i - 1)], p1 = pts[i], p2 = pts[i + 1], p3 = pts[Math.min(pts.length - 1, i + 2)];
      p.curveTo(add(p1, mul(sub(p2, p0), 1 / 6)), sub(p2, mul(sub(p3, p1), 1 / 6)), p2);
    }
  } else {
    p.addLines(pts);
  }
  return p;
}

export function analogItems(sig, row, L) {
  const p = analogPath(sig, row, L);
  if (p.isEmpty) return [];
  return [stroke(p, L.s.lineWidth, sig.dashed)];
}

/** Cursor line from `cursorTop` to `cursorBottom` at x(t), label above (or below). */
export function cursorItems(c, L) {
  const s = L.s;
  const x = L.x(c.t);
  const p = new Path().moveTo(P(x, L.cursorTop)).lineTo(P(x, L.cursorBottom));
  const out = [stroke(p, s.lineWidth * 0.6, c.dashed)];
  if (c.label !== '') {
    const lines = c.label.split('\n');
    out.push(textDraw(c.labelBelow
      ? textItem(lines, P(x, L.cursorBottom + 3), { h: 'center', v: 'top', size: s.fontSize })
      : textItem(lines, P(x, L.cursorTop - 3), { h: 'center', v: 'bottom', size: s.fontSize })));
  }
  return out;
}

export function noteItems(n, L) {
  const s = L.s;
  const size = n.fontSize > 0 ? n.fontSize : s.fontSize;
  const a = L.point(n.a), b = L.point(n.b);
  const lines = n.text.split('\n');
  switch (n.kind) {
    case 'arrow': {
      if (isClose(a, b)) return n.text === '' ? [] : [textDraw(textItem(lines, a, { size }))];
      const d = normalized(sub(b, a));
      const { len } = arrowSize(s);
      const p = new Path().moveTo(a).lineTo(sub(b, mul(d, len * 0.6)));
      const out = [stroke(p, s.lineWidth * 0.7, n.dashed), arrowHead(b, d, s, 0.85)];
      if (n.text !== '') {
        const h = d.x > 0.35 ? 'right' : (d.x < -0.35 ? 'left' : 'center');
        const v = d.y > 0.35 ? 'bottom' : (d.y < -0.35 ? 'top' : 'middle');
        out.push(textDraw(textItem(lines, sub(a, mul(d, 3)), { h, v, size })));
      }
      return out;
    }
    case 'dimension': {
      if (isClose(a, b)) return [];
      const d = normalized(sub(b, a));
      const nrm = P(-d.y, d.x);
      const { len } = arrowSize(s);
      const w = s.lineWidth * 0.6;
      // Arrows sit outside the two bars and point inwards; the label goes between the bars.
      const stub = len * 0.75 + 6;
      const p = new Path();
      p.moveTo(sub(a, mul(d, stub)));
      p.lineTo(sub(a, mul(d, len * 0.45)));
      p.moveTo(add(b, mul(d, stub)));
      p.lineTo(add(b, mul(d, len * 0.45)));
      if (n.text === '') {
        p.moveTo(a);
        p.lineTo(b);
      }
      const ticks = new Path();
      for (const e of [a, b]) {
        ticks.moveTo(add(e, mul(nrm, 5)));
        ticks.lineTo(sub(e, mul(nrm, 5)));
      }
      const out = [stroke(p, w, n.dashed), stroke(ticks, w, false), arrowHead(a, d, s, 0.75), arrowHead(b, mul(d, -1), s, 0.75)];
      if (n.text !== '') {
        const m = P((a.x + b.x) / 2, (a.y + b.y) / 2);
        out.push(textDraw(textItem(lines, m, { h: 'center', v: 'middle', size })));
      }
      return out;
    }
    default:
      return [textDraw(textItem(lines, a, { size }))];
  }
}

/** Bounds of everything drawn plus the cell area (what "zoom to fit" frames), or null. */
export function waveBounds(d, s) {
  const L = new WaveLayout(d, s);
  const b = itemsBounds(items(d, s), s);
  return unionRect(b, { x: L.x0, y: 0, width: L.x1 - L.x0, height: L.bottom });
}

// MARK: - Signal editing helpers (pure: they return a new signal)

/** Digital: tick `i` set to '0', '1', 'x' or 'z' (states become one resolved character per tick). */
export function setLevel(sig, i, c, length) {
  const st = resolvedStates(sig, length);
  if (!(i >= 0 && i < st.length)) return sig;
  st[i] = c;
  return { ...sig, states: st.join('') };
}

/** Bus: index into `values` of the "=" at tick `i` (counting earlier "="s). */
const valueSlot = (st, i) => st.slice(0, i).filter((c) => c === '=').length;

/** A copy of `values` padded with "" to one label per "=". */
function paddedValues(values, st) {
  const out = values.slice();
  const n = st.filter((c) => c === '=').length;
  while (out.length < n) out.push('');
  return out;
}

/** Bus: tick `i` starts a new value (true, with an empty label) or continues the one before it (false). */
export function setBusStart(sig, i, start, length) {
  const st = resolvedStates(sig, length);
  if (!(i >= 0 && i < st.length)) return sig;
  const values = paddedValues(sig.values, st);
  const k = valueSlot(st, i);
  if (start && st[i] !== '=') {
    st[i] = '=';
    values.splice(Math.min(k, values.length), 0, '');
  } else if (!start && st[i] === '=' && i > 0) {
    if (k < values.length) values.splice(k, 1);
    st[i] = st[i - 1] === 'x' || st[i - 1] === 'z' ? st[i - 1] : '.';
  }
  return { ...sig, states: st.join(''), values };
}

/** Bus: tick `i` becomes unknown ('x') or high-Z ('z'); the rest of its value keeps going after it. */
export function setBusState(sig, i, c, length) {
  const st = resolvedStates(sig, length);
  if (!(i >= 0 && i < st.length) || st[i] === c) return sig;
  const values = paddedValues(sig.values, st);
  const k = valueSlot(st, i);
  let label = '';
  if (st[i] === '=') {
    if (k < values.length) label = values.splice(k, 1)[0];
  } else if (st[i] === '.') {
    label = k > 0 && k - 1 < values.length ? values[k - 1] : '';
  }
  const wasData = st[i] === '=' || st[i] === '.';
  st[i] = c;
  if (wasData && i + 1 < st.length && st[i + 1] === '.') {
    st[i + 1] = '=';
    values.splice(Math.min(valueSlot(st, i + 1), values.length), 0, label);
  }
  return { ...sig, states: st.join(''), values };
}

/** Analog: the generated shape replaced by editable points (every half tick, quarter for sawtooth). */
export function convertToPoints(sig, length) {
  if (sig.shape === 'points') return sig;
  const step = sig.shape === 'sawtooth' ? 0.25 : 0.5;
  const samples = analogSamples(sig, length, 24);
  const points = [];
  for (let t = 0; t <= length + 1e-9; t += step) {
    let best = null;
    for (const q of samples) if (best === null || Math.abs(q.t - t) < Math.abs(best.t - t)) best = q;
    if (best) points.push(wavePoint(t, best.v));
  }
  return { ...sig, points, shape: 'points', smooth: true };
}

/** Digital: 0 ↔ 1 on every tick (x and z stay). */
export function invertLevels(sig, length) {
  return { ...sig, states: resolvedStates(sig, length).map((c) => (c === '1' ? '0' : (c === '0' ? '1' : c))).join('') };
}

/** Digital: every tick low. */
export function allLow(sig, length) {
  return { ...sig, states: '0'.repeat(Math.max(0, length)) };
}

/** Changes the kind (inspector "Type"): adapts the row height and gives empty digital/bus rows a pattern. */
export function changeSignalKind(sig, kind, length) {
  const out = { ...sig, kind };
  if (kind === 'analog' && out.heightScale < 1.5) out.heightScale = 2;
  if (kind !== 'analog' && out.heightScale >= 2) out.heightScale = 1;
  if ((kind === 'digital' || kind === 'bus') && out.states === '') {
    out.states = kind === 'bus' ? busPattern(length) : '0'.repeat(Math.max(0, length));
  }
  return out;
}

const HSPACE = '[ \\t\\u00A0\\u1680\\u2000-\\u200A\\u202F\\u205F\\u3000]';
const TRIM_RE = new RegExp(`^${HSPACE}+|${HSPACE}+$`, 'g');

/** Bus labels as shown in the inspector: "A, B, C". */
export const busValuesText = (sig) => sig.values.join(', ');

/** Bus labels from "A, B, C" (split at commas, empty entries kept, spaces and tabs trimmed). */
export function setBusValuesText(sig, text) {
  return { ...sig, values: text.split(',').map((v) => v.replace(TRIM_RE, '')) };
}

// MARK: - Diagram editing helpers (pure: they return a new diagram)

/** The diagram with signal `id` replaced by `fn(signal, length)` (unchanged when `id` is unknown). */
export function updateSignalIn(d, id, fn) {
  const i = signalIndex(d, id);
  if (i < 0) return d;
  const signals = d.signals.slice();
  signals[i] = fn(signals[i], d.length);
  return { ...d, signals };
}

export function updateCursorIn(d, id, fn) {
  const i = cursorIndex(d, id);
  if (i < 0) return d;
  const cursors = d.cursors.slice();
  cursors[i] = fn(cursors[i], d);
  return { ...d, cursors };
}

export function updateNoteIn(d, id, fn) {
  const i = noteIndex(d, id);
  if (i < 0) return d;
  const notes = d.notes.slice();
  notes[i] = fn(notes[i], d);
  return { ...d, notes };
}

/** Moves signal `id` by `step` rows, clamped to the first/last row. */
export function moveSignalBy(d, id, step) {
  const i = signalIndex(d, id);
  if (i < 0) return d;
  return moveSignalTo(d, id, i + step);
}

/** Moves signal `id` to row index `to` (clamped). */
export function moveSignalTo(d, id, to) {
  const i = signalIndex(d, id);
  if (i < 0) return d;
  const j = Math.min(Math.max(0, to), d.signals.length - 1);
  if (i === j) return d;
  const signals = d.signals.slice();
  const [s] = signals.splice(i, 1);
  signals.splice(j, 0, s);
  return { ...d, signals };
}

/** Row index a dragged name lands on at height `y` (Swift row drag): last row whose top − gap/2 ≤ y. */
export function rowDropIndex(L, y) {
  let to = 0;
  L.rows.forEach((r, i) => { if (y >= r.top - L.d.rowGap / 2) to = i; });
  return Math.min(Math.max(0, to), L.d.signals.length - 1);
}

/** Moves the cursors in `ids` by `dt` ticks (clamped to [0, length]) and the notes by (dt, dy). */
export function nudgeItems(d, ids, dt, dy) {
  const has = (id) => ids.has(id);
  return {
    ...d,
    cursors: d.cursors.map((c) => (has(c.id) ? { ...c, t: Math.min(d.length, Math.max(0, c.t + dt)) } : c)),
    notes: d.notes.map((n) => (has(n.id) ? { ...n, a: add(n.a, P(dt, dy)), b: add(n.b, P(dt, dy)) } : n)),
  };
}

/**
 * Copies of the items in `ids` with fresh ids: each signal right below its original, cursors one
 * tick later (clamped to `length`), notes 10 units lower. Returns `{diagram, ids}` (new ids in
 * document order).
 */
export function duplicateItems(d, ids) {
  const newIds = [];
  const signals = [];
  for (const s of d.signals) {
    signals.push(s);
    if (ids.has(s.id)) {
      const c = { ...s, id: newUUID() };
      newIds.push(c.id);
      signals.push(c);
    }
  }
  const cursors = d.cursors.slice();
  for (const c of d.cursors) {
    if (!ids.has(c.id)) continue;
    const n = { ...c, id: newUUID(), t: Math.min(d.length, c.t + 1) };
    newIds.push(n.id);
    cursors.push(n);
  }
  const notes = d.notes.slice();
  for (const n of d.notes) {
    if (!ids.has(n.id)) continue;
    const c = { ...n, id: newUUID(), a: P(n.a.x, n.a.y + 10), b: P(n.b.x, n.b.y + 10) };
    newIds.push(c.id);
    notes.push(c);
  }
  return { diagram: { ...d, signals, cursors, notes }, ids: newIds };
}

/** The diagram without the signals, cursors and notes in `ids`. */
export function deleteItems(d, ids) {
  return {
    ...d,
    signals: d.signals.filter((x) => !ids.has(x.id)),
    cursors: d.cursors.filter((x) => !ids.has(x.id)),
    notes: d.notes.filter((x) => !ids.has(x.id)),
  };
}

/** Digital: ticks `from`…`to` (either order) of signal `id` set to `value` (drag painting). */
export function paintLevels(d, id, value, from, to) {
  return updateSignalIn(d, id, (sig, len) => {
    let out = sig;
    for (let c = Math.min(from, to); c <= Math.max(from, to); c++) out = setLevel(out, c, value, len);
    return out;
  });
}

/** Level a click on digital cell `cell` paints: the opposite of the current level, or 'x' with the alternate modifier. */
export function cellClickValue(sig, cell, length, alt = false) {
  if (alt) return 'x';
  return resolvedStates(sig, length)[cell] === '1' ? '0' : '1';
}

/**
 * A click on bus cell `cell`: toggles whether a value starts there, or with the alternate modifier
 * toggles the cell between unknown and high-Z.
 */
export function clickBusCell(d, id, cell, alt = false) {
  return updateSignalIn(d, id, (sig, len) => {
    const cur = resolvedStates(sig, len)[cell];
    return alt ? setBusState(sig, cell, cur === 'x' ? 'z' : 'x', len) : setBusStart(sig, cell, cur !== '=', len);
  });
}

/** Cell (tick index, clamped to the diagram) under drawing x. */
export function cellAt(L, x) {
  return Math.min(L.d.length - 1, Math.max(0, Math.floor(L.t(x))));
}

/**
 * Freehand analog: adds point `p` (replacing a point at the same time), keeps points sorted.
 * Returns `{diagram, index}` with the new point's index.
 */
export function addAnalogPoint(d, id, p) {
  let index = 0;
  const diagram = updateSignalIn(d, id, (sig) => {
    const pts = sig.points.filter((q) => Math.abs(q.t - p.t) >= 1e-6);
    pts.push(p);
    pts.sort((a, b) => a.t - b.t);
    index = Math.max(0, pts.findIndex((q) => q.t === p.t && q.v === p.v));
    return { ...sig, points: pts };
  });
  return { diagram, index };
}

/** Freehand analog: point `index` moved to (t, v), t kept 0.01 inside its neighbours and [0, length]. */
export function moveAnalogPoint(d, id, index, t, v) {
  return updateSignalIn(d, id, (sig, len) => {
    const pts = sig.points.slice();
    if (!(index >= 0 && index < pts.length)) return sig;
    const lo = index > 0 ? pts[index - 1].t + 0.01 : 0;
    const hi = index + 1 < pts.length ? pts[index + 1].t - 0.01 : len;
    pts[index] = wavePoint(Math.min(hi, Math.max(lo, t)), v);
    return { ...sig, points: pts };
  });
}

/** Freehand analog: point `index` removed. */
export function deleteAnalogPoint(d, id, index) {
  return updateSignalIn(d, id, (sig) => {
    if (!(index >= 0 && index < sig.points.length)) return sig;
    return { ...sig, points: sig.points.filter((_, i) => i !== index) };
  });
}

/**
 * A new cursor at `t` (clamped to [0, length]) labelled t_{n+1}; with `uniqueLabel` the label is
 * left empty when another cursor already has it (the cursor tool does this, the context menu not).
 */
export function makeCursor(d, t, { uniqueLabel = true } = {}) {
  const c = newWaveCursor(Math.min(d.length, Math.max(0, t)), `t_${d.cursors.length + 1}`);
  if (uniqueLabel && d.cursors.some((x) => x.label === c.label)) c.label = '';
  return c;
}

export const addCursor = (d, c) => ({ ...d, cursors: [...d.cursors, c] });
export const addNote = (d, n) => ({ ...d, notes: [...d.notes, n] });

/** Cursor `id` moved to time `t`, clamped to [0, length]. */
export function setCursorTime(d, id, t) {
  return updateCursorIn(d, id, (c) => ({ ...c, t: Math.min(d.length, Math.max(0, t)) }));
}

/** Note `id` moved by `dt` ticks and `dy` units. */
export function moveNote(d, id, dt, dy) {
  return updateNoteIn(d, id, (n) => ({ ...n, a: add(n.a, P(dt, dy)), b: add(n.b, P(dt, dy)) }));
}

/** `b` adjusted so that a dimension from `a` stays horizontal or vertical (whichever is closer on screen). */
export function constrainDimension(L, a, b) {
  const pa = L.point(a), pb = L.point(b);
  return Math.abs(pb.x - pa.x) >= Math.abs(pb.y - pa.y) ? P(b.x, a.y) : P(a.x, b.y);
}

/** End `handle` (1 = a, 2 = b) of note `id` moved to note point `p`; dimensions stay horizontal or vertical. */
export function setNoteHandle(d, id, handle, p, L) {
  return updateNoteIn(d, id, (n) => {
    const other = handle === 1 ? n.b : n.a;
    const q = n.kind === 'dimension' ? constrainDimension(L, other, p) : p;
    return handle === 1 ? { ...n, a: q } : { ...n, b: q };
  });
}

/**
 * The note an arrow / dimension drag from `a` to `b` (note points) creates: a click (under 6 units)
 * gives a default size; dimensions are labelled "T", arrows start without text.
 */
export function noteFromDrag(L, kind, a, b) {
  let n;
  if (vlen(sub(L.point(a), L.point(b))) < 6) {
    n = kind === 'dimension' ? newWaveNote('dimension', a, add(a, P(2, 0))) : newWaveNote('arrow', add(a, P(1.5, -16)), a);
  } else {
    n = newWaveNote(kind, a, b);
  }
  n.text = kind === 'dimension' ? 'T' : '';
  return n;
}

// MARK: - Snapping and hit testing (tolerances in drawing units: pass e.g. 4 / zoom)

/** Time snapped to multiples of `step`, or to 1/20 tick with `free`. */
export function snapT(t, step, free = false) {
  return free ? rounded(t * 20) / 20 : rounded(t / step) * step;
}

/** Level snapped to 1/20, or 1/100 with `free`. */
export function snapV(v, free = false) {
  return free ? rounded(v * 100) / 100 : rounded(v * 20) / 20;
}

/** Note point of drawing position `w`: time snapped to quarter ticks, y to 2 units. */
export function snapNotePoint(L, w, free = false) {
  return P(snapT(L.t(w.x), 0.25, free), rounded(w.y / 2) * 2);
}

/** Topmost note whose text (2 units around it) or line (within `tol`) is at `w`, or null. */
export function hitNote(L, w, tol) {
  for (const n of L.d.notes.slice().reverse()) {
    for (const it of noteItems(n, L)) {
      if (it.type === 'text' && rectContainsPoint(insetRect(layoutText(it.item, L.s).bounds, -2, -2), w)) return n.id;
    }
    if (n.kind !== 'text' && distanceToSegment(w, L.point(n.a), L.point(n.b)) <= tol) return n.id;
  }
  return null;
}

/**
 * End handle of a note in `ids` (non-text notes) at `w`: `{id, handle}` (1 = a, 2 = b) or null.
 * `half` is the half size of the hit square (handle half size plus slack, e.g. 5.5 / zoom).
 */
export function hitNoteHandle(L, w, ids, half) {
  // Half-open like `CGRect.contains`.
  const near = (p) => w.x >= p.x - half && w.x < p.x + half && w.y >= p.y - half && w.y < p.y + half;
  for (const n of L.d.notes) {
    if (!ids.has(n.id) || n.kind === 'text') continue;
    if (near(L.point(n.b))) return { id: n.id, handle: 2 };
    if (near(L.point(n.a))) return { id: n.id, handle: 1 };
  }
  return null;
}

/** Topmost cursor whose line is within `tol` of `w` (18 units of slack above and below), or null. */
export function hitCursor(L, w, tol) {
  for (const c of L.d.cursors.slice().reverse()) {
    if (Math.abs(w.x - L.x(c.t)) <= tol && w.y >= L.cursorTop - 18 && w.y <= L.cursorBottom + 18) return c.id;
  }
  return null;
}

/** Index of the freehand point of `sig` (in row `row`) nearest to `w` within `tol`, or -1. */
export function hitPoint(L, sig, row, w, tol) {
  let best = -1, bestD = Infinity;
  sig.points.forEach((p, i) => {
    const dd = vlen(sub(P(L.x(p.t), row.y(p.v)), w));
    if (dd <= tol && dd < bestD) { best = i; bestD = dd; }
  });
  return best;
}

// MARK: - Example and installation

/** The "PFD Timing Diagram" example (Swift `Examples.timing`). */
export function timingExample() {
  const d = newWaveDiagram();
  d.length = 16;
  d.slew = 0.08;
  const ref = newWaveSignal('clock', 'CK_{ref}');
  ref.period = 4;
  ref.edgeMarks = 'rising';
  const div = newWaveSignal('clock', 'CK_{div}');
  div.period = 4;
  div.phase = 2;
  div.edgeMarks = 'rising';
  const up = newWaveSignal('digital', 'UP');
  up.states = '1100110011001100';
  const dn = newWaveSignal('digital', 'DN');
  dn.states = '0000000000000000';
  const code = newWaveSignal('bus', 'Code');
  code.states = 'x...=...=...=...';
  code.values = ['N', 'N+1', 'N+2'];
  const vc = newWaveSignal('analog', 'V_{ctrl}');
  vc.shape = 'settle';
  vc.t0 = 1;
  vc.tau = 2.5;
  vc.period = 5;
  vc.v0 = 0.15;
  vc.v1 = 0.75;
  d.signals = [ref, div, up, dn, code, vc];
  d.cursors = [newWaveCursor(4, 't_1'), newWaveCursor(6, 't_2')];
  const L = new WaveLayout(d, waveformSchematic(d).settings);
  const upRow = L.rows[2];
  d.notes = [
    newWaveNote('dimension', P(4, upRow.top - 7), P(6, upRow.top - 7), '\\Delta\\phi'),
    newWaveNote('arrow', P(10.5, L.rows[5].top - 2), P(8.6, L.rows[5].top + 12), 'settling'),
  ];
  return waveformSchematic(d);
}

// Decoded view of `doc.wave` for the renderer, cached per object: documents are immutable values,
// so identity is a valid key. This lets wave documents whose `wave` is still the raw file JSON
// (the opaque passthrough in document.mjs) draw correctly; decoding a decoded diagram is a no-op.
const decodedCache = new WeakMap();

/** `wave` as a decoded diagram (decoded once per object), or null. */
export function asWaveDiagram(wave) {
  if (wave == null || typeof wave !== 'object') return null;
  let d = decodedCache.get(wave);
  if (d === undefined) {
    d = decodeWaveDiagram(wave);
    decodedCache.set(wave, d);
  }
  return d;
}

/** The renderer object `symbols.setWaveRenderer` expects. */
export const WaveRenderer = Object.freeze({
  items: (wave, s) => { const d = asWaveDiagram(wave); return d ? items(d, s) : []; },
  scene: (wave, s) => { const d = asWaveDiagram(wave); return d ? scene(d, s) : []; },
});

/** The `wave` coder for document.mjs: files hold note points as `[x, y]`, memory as `{x, y}`. */
export const WaveCodec = Object.freeze({
  decode: decodeWaveDiagram,
  encode: (wave) => waveDiagramToJSON(asWaveDiagram(wave)),
});

/**
 * Registers the waveform renderer with symbols.mjs, the `wave` codec with document.mjs and the
 * `timing` example builder (idempotent).
 */
export function installWaveform() {
  setWaveRenderer(WaveRenderer);
  setWaveCodec(WaveCodec);
  registerExampleBuilder('timing', timingExample);
}

export const Waveform = {
  SIGNAL_KINDS, ANALOG_SHAPES, EDGE_MARKS, WAVE_AXES, NOTE_KINDS, AXIS_ID,
  newWaveDiagram, newWaveSignal, newWaveCursor, newWaveNote, wavePoint, makeSignal, starter,
  decode: decodeWaveDiagram, toJSON: waveDiagramToJSON, encode: encodeWaveDiagram,
  isEmpty: waveIsEmpty, allIDs: waveAllIDs, layout: waveLayout, scene, items, install: installWaveform,
};
