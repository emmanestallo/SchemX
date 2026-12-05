// Document model: kinds, elements, wires, settings, the `.schemx` JSON format and its
// version-1 migration. Pure module (no Node or DOM imports).
//
// A document is a plain object:
//   { version, elements: Element[], wires: Wire[], settings: DocSettings, wave: object|null }
// Documents have value semantics by convention: never mutate one that may be referenced
// elsewhere (undo stack, drag start). Use `cloneDoc` to get a private working copy.
// `wave` is coded by the waveform model's codec once it is installed (`setWaveCodec`, done by
// `installWaveform()`); without it the wave JSON is kept as an opaque deep copy.

import { P, cleaned, pointKey, sub, applyAffine, affine, concat, scaling, translation, IDENTITY } from './geometry.mjs';
import { elementPins } from './symbols.mjs';
import { rubberBandInPlace, normalizeWiresInPlace } from './ops.mjs';

export const CURRENT_VERSION = 2;

// MARK: - Kinds

/** Every part kind, in the Swift declaration order, with its display name. */
export const KINDS = [
  ['nmos', 'NMOS Transistor'], ['pmos', 'PMOS Transistor'], ['npn', 'NPN Transistor'], ['pnp', 'PNP Transistor'],
  ['resistor', 'Resistor'], ['capacitor', 'Capacitor'], ['varactor', 'Varactor'], ['inductor', 'Inductor'],
  ['inductorCT', 'Center-Tapped Inductor'], ['diode', 'Diode'],
  ['vsource', 'Voltage Source'], ['isource', 'Current Source'], ['vac', 'AC Source'], ['battery', 'DC Source (Battery)'],
  ['vcvs', 'Dependent Voltage Source'], ['vccs', 'Dependent Current Source'],
  ['ground', 'Ground'], ['vdd', 'Supply (VDD)'], ['terminal', 'Terminal'], ['dot', 'Junction Dot'], ['sw', 'Switch'],
  ['pinIn', 'Input Pin'], ['pinOut', 'Output Pin'], ['pinInOut', 'Inout Pin'],
  ['opamp', 'Op-Amp'], ['opampDiff', 'Fully Differential Op-Amp'], ['amplifier', 'Amplifier / Gain'], ['block', 'Block'],
  ['summer', 'Summer'], ['mixer', 'Mixer / Multiplier'],
  ['text', 'Text'], ['frame', 'Dashed Box'],
  ['gm', 'Transconductor (g_m)'], ['oscillator', 'Oscillator'], ['pulser', 'Pulser'], ['adc', 'ADC'], ['dac', 'DAC'],
  ['dff', 'D Flip-Flop'], ['gate', 'Logic Gate'], ['mux', 'Multiplexer (MUX)'], ['demux', 'Demultiplexer (DEMUX)'],
  ['accumulator', 'Accumulator'],
  ['currentArrow', 'Current Arrow'], ['voltageMarker', 'Voltage Marker'], ['srLatch', 'SR Latch'],
  ['coupledInductors', 'Coupled Inductors'], ['comparator', 'Comparator'], ['port', 'RF Port'], ['crystal', 'Crystal'],
].map(([id, displayName]) => ({ id, displayName }));

export const KIND_IDS = KINDS.map((k) => k.id);
const KIND_SET = new Set(KIND_IDS);

export function isKind(k) {
  return KIND_SET.has(k);
}

export function kindDisplayName(kind) {
  return KINDS.find((k) => k.id === kind)?.displayName ?? kind;
}

/** Prefix used for automatic names such as M_1, R_2 (null when the kind has none). */
export function namePrefix(kind) {
  switch (kind) {
    case 'nmos': case 'pmos': return 'M';
    case 'npn': case 'pnp': return 'Q';
    case 'resistor': return 'R';
    case 'capacitor': case 'varactor': return 'C';
    case 'inductor': case 'inductorCT': return 'L';
    case 'crystal': return 'X';
    case 'diode': return 'D';
    case 'vsource': case 'vac': case 'battery': return 'V';
    case 'isource': return 'I';
    case 'vcvs': return 'E';
    case 'vccs': return 'G';
    case 'sw': return 'S';
    default: return null;
  }
}

const HAS_TEXT = new Set(['block', 'amplifier', 'text', 'gm', 'adc', 'dac', 'accumulator', 'port']);
const RESIZABLE = new Set(['block', 'frame', 'currentArrow', 'voltageMarker']);
const ANNOTATION = new Set(['text', 'frame', 'currentArrow', 'voltageMarker']);

export const kindHasText = (k) => HAS_TEXT.has(k);
export const kindIsResizable = (k) => RESIZABLE.has(k);
/** Parts with no pins that never take part in wiring. */
export const kindIsAnnotation = (k) => ANNOTATION.has(k);

// MARK: - Enumerations

export const GATE_TYPES = ['and', 'nand', 'or', 'nor', 'xor', 'xnor', 'not', 'buffer'];
export const gateTitle = (g) => (g === 'buffer' ? 'Buffer' : g.toUpperCase());
export const gateInverted = (g) => ['nand', 'nor', 'xnor', 'not'].includes(g);
export const gateSingleInput = (g) => g === 'not' || g === 'buffer';

export const PLATE_STYLES = [['flat', 'Flat'], ['curved', 'Curved'], ['thick', 'Thick']].map(([id, title]) => ({ id, title }));
export const MOS_STYLES = [['razavi', 'Razavi'], ['thick', 'Thick channel'], ['leadArrow', 'Arrow on lead'], ['compact', 'Compact']]
  .map(([id, title]) => ({ id, title }));
export const RESISTOR_STYLES = [['zigzag', 'Zigzag'], ['zigzagLong', 'Long zigzag'], ['slim', 'Slim zigzag'], ['box', 'Box (IEC)']]
  .map(([id, title]) => ({ id, title }));
export const INDUCTOR_STYLES = [['humps4', '4 humps'], ['humps3', '3 humps'], ['loops', 'Coil loops']].map(([id, title]) => ({ id, title }));
export const CAP_STYLES = [['standard', 'Standard'], ['wide', 'Wide'], ['compact', 'Compact']].map(([id, title]) => ({ id, title }));

/** Capacitor plate half-width and half-gap for a cap style. */
export function capPlate(style) {
  switch (style) {
    case 'wide': return { half: 12, gap: 3 };
    case 'compact': return { half: 8, gap: 2.5 };
    default: return { half: 10, gap: 3 };
  }
}

const ids = (list) => list.map((x) => (typeof x === 'string' ? x : x.id));

// MARK: - Style defaults (injectable store instead of UserDefaults)

function memoryStore() {
  const m = new Map();
  return { get: (k) => m.get(k), set: (k, v) => { m.set(k, v); } };
}

let defaultsStore = memoryStore();

/** Installs the persistent store for "use as default" symbol styles: `{get(key), set(key, value)}`. */
export function setDefaultsStore(store) {
  defaultsStore = store ?? memoryStore();
}

/** Symbol styles used for new drawings ("Use as default" in Properties saves them here). */
export const StyleDefaults = {
  builtIn: Object.freeze({
    mos: 'razavi', resistor: 'zigzag', inductor: 'loops', cap: 'standard', bottomPlate: 'curved',
    mosWeight: 1, lineWidth: 2.25, dotRadius: 3,
  }),

  number(key, fallback) {
    const v = defaultsStore.get('style.' + key);
    return typeof v === 'number' && v > 0 ? v : fallback;
  },

  get mosWeight() { return this.number('mosWeight', this.builtIn.mosWeight); },
  get lineWidth() { return this.number('lineWidth', this.builtIn.lineWidth); },
  get dotRadius() { return this.number('dotRadius', this.builtIn.dotRadius); },

  value(key, fallback, allowed) {
    const v = defaultsStore.get('style.' + key);
    return typeof v === 'string' && ids(allowed).includes(v) ? v : fallback;
  },

  get wireJumps() {
    const v = defaultsStore.get('style.wireJumps');
    return typeof v === 'boolean' ? v : true;
  },

  save(s) {
    const d = defaultsStore;
    d.set('style.mos', s.mosStyle);
    d.set('style.resistor', s.resistorStyle);
    d.set('style.inductor', s.inductorStyle);
    d.set('style.cap', s.capStyle);
    d.set('style.bottomPlate', s.bottomPlate);
    d.set('style.mosWeight', Number(s.mosWeight));
    d.set('style.lineWidth', Number(s.lineWidth));
    d.set('style.dotRadius', Number(s.dotRadius));
    d.set('style.wireJumps', s.wireJumps);
  },
};

// MARK: - Constructors

export function newUUID() {
  return crypto.randomUUID().toUpperCase();
}

/** Element with every field at its coded default (Swift `Element(kind:pos:)`). */
export function newElement(kind, pos = P(0, 0)) {
  return {
    id: newUUID(), kind, pos, rot: 0, flip: false, name: '', value: '', showName: true, showValue: false,
    labelOffset: P(0, 0), text: '', width: 60, height: 40, plate: 'flat', dashed: false, swapInputs: false,
    fontSize: 0, mark: '+', rounded: false, labelAbove: false, differential: false, gate: 'and', inputs: 2,
    showQ: true, showQbar: true, bent: false, hasSet: false, hasReset: false, activeLow: false,
    core: false, dots: 1, clocked: false, hysteresis: false, grounded: false,
  };
}

/** An element of `kind` with sensible defaults (Swift `Element.make`). */
export function makeElement(kind) {
  const e = newElement(kind);
  switch (kind) {
    case 'ground': case 'dot': case 'opamp': case 'opampDiff': case 'summer': case 'mixer': case 'text':
    case 'block': case 'amplifier': case 'gm': case 'oscillator': case 'pulser': case 'adc': case 'dac':
    case 'dff': case 'gate': case 'mux': case 'demux': case 'accumulator': case 'srLatch':
    case 'coupledInductors': case 'comparator': case 'port':
      e.showName = false; break;
    case 'vdd': e.name = 'V_{DD}'; e.showName = false; break;
    case 'pinIn': e.name = 'IN'; break;
    case 'pinOut': e.name = 'OUT'; break;
    case 'pinInOut': e.name = 'INOUT'; break;
    case 'terminal': e.name = 'V_{in}'; break;
    case 'currentArrow': e.name = 'I'; break;
    case 'voltageMarker': e.name = 'V'; break;
    default: break;
  }
  switch (kind) {
    case 'block': e.text = 'H(s)'; break;
    case 'amplifier': e.text = 'A'; break;
    case 'text': e.text = 'Text'; break;
    case 'gm': e.text = 'g_m'; break;
    case 'adc': e.text = 'ADC'; break;
    case 'dac': e.text = 'DAC'; break;
    case 'accumulator': e.text = 'ACC'; break;
    case 'currentArrow': e.width = 40; e.height = 40; break;
    case 'voltageMarker': e.height = 40; break;
    case 'port': e.text = 'P_1'; e.value = '50 Ω'; e.showValue = true; e.grounded = true; break;
    case 'frame': e.width = 120; e.height = 80; e.dashed = true; break;
    default: break;
  }
  return e;
}

export function newWire(points) {
  return { id: newUUID(), points, arrowStart: false, arrowEnd: false, dashed: false };
}

export function newSettings() {
  const D = StyleDefaults, b = D.builtIn;
  return {
    lineWidth: D.lineWidth,
    fontFamily: 'Helvetica',
    fontSize: 12,
    italic: false,
    dotRadius: D.dotRadius,
    mosStyle: D.value('mos', b.mos, MOS_STYLES),
    resistorStyle: D.value('resistor', b.resistor, RESISTOR_STYLES),
    inductorStyle: D.value('inductor', b.inductor, INDUCTOR_STYLES),
    capStyle: D.value('cap', b.cap, CAP_STYLES),
    /** Marking used by the "Capacitor (bottom plate)" tool. */
    bottomPlate: D.value('bottomPlate', b.bottomPlate, PLATE_STYLES),
    /** Line and arrow weight of MOSFET symbols relative to the line width. */
    mosWeight: D.mosWeight,
    /** Draw a small hop where a wire crosses another without connecting. */
    wireJumps: D.wireJumps,
  };
}

export function newSchematic() {
  return { version: CURRENT_VERSION, elements: [], wires: [], settings: newSettings(), wave: null };
}

/** A waveform document with thinner lines that suit timing diagrams (`wave` is the diagram JSON). */
export function waveformSchematic(wave) {
  const s = newSchematic();
  s.wave = deepClone(wave);
  s.settings.lineWidth = 1.5;
  s.settings.fontSize = 11;
  return s;
}

// MARK: - Element orientation

/** Maps local symbol coordinates to drawing coordinates: flip, then rotate, then translate. */
export function elementTransform(e) {
  let r;
  switch (((e.rot % 4) + 4) % 4) {
    case 1: r = affine(0, 1, -1, 0, 0, 0); break;
    case 2: r = affine(-1, 0, 0, -1, 0, 0); break;
    case 3: r = affine(0, -1, 1, 0, 0, 0); break;
    default: r = IDENTITY;
  }
  const s = e.flip ? scaling(-1, 1) : IDENTITY;
  return concat(concat(s, r), translation(e.pos.x, e.pos.y));
}

/** Orientation change for a quarter turn clockwise about the element's own origin (mutates `e`). */
export function rotateOrientation(e) {
  // A box is symmetric: a quarter turn just swaps its sides.
  if (e.kind === 'frame') { [e.width, e.height] = [e.height, e.width]; return; }
  e.rot = (e.rot + 1) % 4;
}

/** Orientation change for a mirror about a vertical (horizontal = true) or horizontal axis (mutates `e`). */
export function mirrorOrientation(e, horizontal) {
  if (e.kind === 'frame') return;
  const r = ((e.rot % 4) + 4) % 4;
  e.rot = horizontal ? (4 - r) % 4 : (6 - r) % 4;
  e.flip = !e.flip;
}

// MARK: - Document helpers

export function deepClone(v) {
  if (v === null || typeof v !== 'object') return v;
  if (Array.isArray(v)) return v.map(deepClone);
  const out = {};
  for (const k of Object.keys(v)) out[k] = deepClone(v[k]);
  return out;
}

export function deepEqual(a, b) {
  if (a === b) return true;
  if (typeof a !== typeof b || a === null || b === null || typeof a !== 'object') {
    return typeof a === 'number' && typeof b === 'number' && Number.isNaN(a) && Number.isNaN(b);
  }
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  if (Array.isArray(a)) {
    if (a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) if (!deepEqual(a[i], b[i])) return false;
    return true;
  }
  const ka = Object.keys(a), kb = Object.keys(b);
  if (ka.length !== kb.length) return false;
  for (const k of ka) if (!Object.hasOwn(b, k) || !deepEqual(a[k], b[k])) return false;
  return true;
}

export const cloneDoc = (doc) => deepClone(doc);
/** Deep value equality of two documents (Swift `Schematic ==`). */
export const docsEqual = (a, b) => deepEqual(a, b);

export const isWave = (doc) => doc.wave != null;

let waveCodec = null;

/**
 * Installs (or with null removes) the coder of the `wave` key: `{decode(json) → diagram,
 * encode(diagram) → json}`. `decodeSchematic` and `schematicToJSON` use it when set.
 */
export function setWaveCodec(codec) {
  waveCodec = codec ?? null;
}

/** Hooks the waveform model fills in; until then the wave JSON is inspected structurally. */
export function waveAllIds(wave) {
  if (!wave) return [];
  const out = [];
  for (const k of ['signals', 'cursors', 'notes']) {
    if (Array.isArray(wave[k])) for (const x of wave[k]) if (x && typeof x.id === 'string') out.push(x.id);
  }
  return out;
}

function waveIsEmpty(wave) {
  return ['signals', 'cursors', 'notes'].every((k) => !Array.isArray(wave[k]) || wave[k].length === 0);
}

export function isEmptyDoc(doc) {
  return doc.elements.length === 0 && doc.wires.length === 0 && (doc.wave == null || waveIsEmpty(doc.wave));
}

export const elementIndex = (doc, id) => doc.elements.findIndex((e) => e.id === id);
export const wireIndex = (doc, id) => doc.wires.findIndex((w) => w.id === id);

/** Next free automatic name for `kind`, e.g. "M_3" ("" when the kind has no prefix). */
export function nextName(doc, kind) {
  const prefix = namePrefix(kind);
  if (prefix == null) return '';
  let maxN = 0;
  for (const e of doc.elements) {
    let n = e.name;
    if (!n.startsWith(prefix + '_')) continue;
    n = n.slice(prefix.length + 1).replace(/^[{}]+|[{}]+$/g, '');
    if (/^[+-]?\d+$/.test(n)) maxN = Math.max(maxN, parseInt(n, 10));
  }
  return `${prefix}_${maxN + 1}`;
}

// MARK: - JSON decoding

const UUID_RE = /^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/;

// Typed readers with Swift `c.value(key, fallback)` semantics: a missing, null or mistyped
// value decodes to the fallback instead of failing.
const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const rNum = (o, k, f) => (typeof o[k] === 'number' && Number.isFinite(o[k]) ? o[k] : f);
const rInt = (o, k, f) => (Number.isInteger(o[k]) ? o[k] : f);
const rBool = (o, k, f) => (typeof o[k] === 'boolean' ? o[k] : f);
const rStr = (o, k, f) => (typeof o[k] === 'string' ? o[k] : f);
const rEnum = (o, k, f, allowed) => (typeof o[k] === 'string' && ids(allowed).includes(o[k]) ? o[k] : f);
const rId = (o, k) => (typeof o[k] === 'string' && UUID_RE.test(o[k]) ? o[k].toUpperCase() : newUUID());

function asPoint(v) {
  if (Array.isArray(v) && v.length >= 2 && typeof v[0] === 'number' && typeof v[1] === 'number') return P(v[0], v[1]);
  return null;
}
const rPoint = (o, k, f) => asPoint(o[k]) ?? f;

function decodeElement(o, index) {
  if (!isObj(o)) throw new Error(`Element ${index} is not an object.`);
  if (!('kind' in o) || o.kind == null) throw new Error(`Element ${index} has no "kind".`);
  if (typeof o.kind !== 'string' || !isKind(o.kind)) {
    throw new Error(`Element ${index} has an unknown kind "${String(o.kind)}"; this file was written by a newer SchemX or is damaged.`);
  }
  return {
    id: rId(o, 'id'),
    kind: o.kind,
    pos: rPoint(o, 'pos', P(0, 0)),
    rot: rInt(o, 'rot', 0),
    flip: rBool(o, 'flip', false),
    name: rStr(o, 'name', ''),
    value: rStr(o, 'value', ''),
    showName: rBool(o, 'showName', true),
    showValue: rBool(o, 'showValue', false),
    labelOffset: rPoint(o, 'labelOffset', P(0, 0)),
    text: rStr(o, 'text', ''),
    width: rNum(o, 'width', 60),
    height: rNum(o, 'height', 40),
    plate: rEnum(o, 'plate', 'flat', PLATE_STYLES),
    dashed: rBool(o, 'dashed', false),
    swapInputs: rBool(o, 'swapInputs', false),
    fontSize: rNum(o, 'fontSize', 0),
    mark: rStr(o, 'mark', '+'),
    rounded: rBool(o, 'rounded', false),
    labelAbove: rBool(o, 'labelAbove', false),
    differential: rBool(o, 'differential', false),
    gate: rEnum(o, 'gate', 'and', GATE_TYPES),
    inputs: rInt(o, 'inputs', 2),
    showQ: rBool(o, 'showQ', true),
    showQbar: rBool(o, 'showQbar', true),
    bent: rBool(o, 'bent', false),
    hasSet: rBool(o, 'hasSet', false),
    hasReset: rBool(o, 'hasReset', false),
    activeLow: rBool(o, 'activeLow', false),
    core: rBool(o, 'core', false),
    dots: rInt(o, 'dots', 1),
    clocked: rBool(o, 'clocked', false),
    hysteresis: rBool(o, 'hysteresis', false),
    grounded: rBool(o, 'grounded', false),
  };
}

function decodeWire(o, index) {
  if (!isObj(o)) throw new Error(`Wire ${index} is not an object.`);
  // Swift decodes the whole array or falls back to []: one bad point drops the wire's points.
  let points = [];
  if (Array.isArray(o.points)) {
    const pts = o.points.map(asPoint);
    if (pts.every((p) => p !== null)) points = pts;
  }
  return {
    id: rId(o, 'id'),
    points,
    arrowStart: rBool(o, 'arrowStart', false),
    arrowEnd: rBool(o, 'arrowEnd', false),
    dashed: rBool(o, 'dashed', false),
  };
}

function decodeSettings(o) {
  const d = newSettings();
  if (!isObj(o)) return d;
  return {
    lineWidth: rNum(o, 'lineWidth', d.lineWidth),
    fontFamily: rStr(o, 'fontFamily', 'Helvetica'),
    fontSize: rNum(o, 'fontSize', 12),
    italic: rBool(o, 'italic', false),
    dotRadius: rNum(o, 'dotRadius', d.dotRadius),
    mosStyle: rEnum(o, 'mosStyle', d.mosStyle, MOS_STYLES),
    resistorStyle: rEnum(o, 'resistorStyle', d.resistorStyle, RESISTOR_STYLES),
    inductorStyle: rEnum(o, 'inductorStyle', d.inductorStyle, INDUCTOR_STYLES),
    capStyle: rEnum(o, 'capStyle', d.capStyle, CAP_STYLES),
    bottomPlate: rEnum(o, 'bottomPlate', d.bottomPlate, PLATE_STYLES),
    mosWeight: rNum(o, 'mosWeight', d.mosWeight),
    wireJumps: rBool(o, 'wireJumps', d.wireJumps),
  };
}

/**
 * Decodes a `.schemx` document from JSON text or an already parsed object.
 * Throws an Error with a readable message for invalid JSON, an unknown part kind or a
 * structurally broken element/wire list. Version-1 files are migrated.
 */
export function decodeSchematic(input) {
  let o = input;
  if (typeof input === 'string') {
    try {
      o = JSON.parse(input);
    } catch (err) {
      throw new Error(`Not a SchemX file (invalid JSON: ${err.message}).`);
    }
  }
  if (!isObj(o)) throw new Error('Not a SchemX file (the top level is not a JSON object).');
  const doc = {
    version: rInt(o, 'version', 1),
    elements: Array.isArray(o.elements) ? o.elements.map(decodeElement) : [],
    wires: Array.isArray(o.wires) ? o.wires.map(decodeWire) : [],
    settings: decodeSettings(o.settings),
    wave: isObj(o.wave) ? (waveCodec ? waveCodec.decode(o.wave) : deepClone(o.wave)) : null,
  };
  const out = doc.version < 2 ? migrateTwoTerminalLength(doc) : doc;
  out.version = CURRENT_VERSION;
  return out;
}

// MARK: - JSON encoding

const ELEMENT_KEYS = [
  'id', 'kind', 'pos', 'rot', 'flip', 'name', 'value', 'showName', 'showValue', 'labelOffset',
  'text', 'width', 'height', 'plate', 'dashed', 'swapInputs', 'fontSize', 'mark', 'rounded', 'labelAbove',
  'differential', 'gate', 'inputs', 'showQ', 'showQbar', 'bent',
  'hasSet', 'hasReset', 'activeLow', 'core', 'dots', 'clocked', 'hysteresis', 'grounded',
];
const WIRE_KEYS = ['id', 'points', 'arrowStart', 'arrowEnd', 'dashed'];
const SETTINGS_KEYS = [
  'lineWidth', 'fontFamily', 'fontSize', 'italic', 'dotRadius',
  'mosStyle', 'resistorStyle', 'inductorStyle', 'capStyle', 'bottomPlate', 'mosWeight', 'wireJumps',
];
export const CODING_KEYS = Object.freeze({ element: ELEMENT_KEYS, wire: WIRE_KEYS, settings: SETTINGS_KEYS });

const pt = (p) => [p.x, p.y];

function encodeElement(e) {
  const o = {};
  for (const k of ELEMENT_KEYS) o[k] = e[k];
  o.pos = pt(e.pos);
  o.labelOffset = pt(e.labelOffset);
  return o;
}

function encodeWire(w) {
  return { id: w.id, points: w.points.map(pt), arrowStart: w.arrowStart, arrowEnd: w.arrowEnd, dashed: w.dashed };
}

function encodeSettings(s) {
  const o = {};
  for (const k of SETTINGS_KEYS) o[k] = s[k];
  return o;
}

/** The JSON value of a document, with every coded key present (`wave` omitted when absent). */
export function schematicToJSON(doc) {
  const o = {
    version: doc.version,
    elements: doc.elements.map(encodeElement),
    wires: doc.wires.map(encodeWire),
    settings: encodeSettings(doc.settings),
  };
  if (doc.wave != null) o.wave = waveCodec ? waveCodec.encode(doc.wave) : deepClone(doc.wave);
  return o;
}

function jsonString(s) {
  // Foundation's encoder escapes "/" unless told otherwise; matching it keeps files byte-close.
  return JSON.stringify(s).replace(/\//g, '\\/');
}

/** Pretty-printed JSON with sorted keys, laid out like `JSONEncoder [.prettyPrinted, .sortedKeys]`. */
export function stringifySorted(v, indent = '') {
  if (v === null || v === undefined) return 'null';
  if (typeof v === 'number') return Number.isFinite(v) ? JSON.stringify(v) : 'null';
  if (typeof v === 'boolean') return v ? 'true' : 'false';
  if (typeof v === 'string') return jsonString(v);
  const inner = indent + '  ';
  if (Array.isArray(v)) {
    if (v.length === 0) return `[\n\n${indent}]`;
    return `[\n${v.map((x) => inner + stringifySorted(x, inner)).join(',\n')}\n${indent}]`;
  }
  const keys = Object.keys(v).filter((k) => v[k] !== undefined).sort();
  if (keys.length === 0) return `{\n\n${indent}}`;
  return `{\n${keys.map((k) => `${inner}${jsonString(k)} : ${stringifySorted(v[k], inner)}`).join(',\n')}\n${indent}}`;
}

/** File contents (JSON text) of a document object. */
export function encodeSchematic(doc) {
  return stringifySorted(schematicToJSON(doc));
}

// MARK: - Version 1 migration

/**
 * Version 1 drew capacitors, varactors, diodes and batteries 40 units long (pins at ±20);
 * they are now 60 like resistors and inductors. Re-attach wires to the moved pins.
 * Returns a new document object.
 */
export function migrateTwoTerminalLength(input) {
  const original = input;
  const doc = cloneDoc(input);
  const resized = new Set(['capacitor', 'varactor', 'diode', 'battery']);
  const moves = [];
  for (const e of doc.elements) {
    if (!resized.has(e.kind)) continue;
    const t = elementTransform(e);
    moves.push({ old: cleaned(applyAffine(P(0, -20), t)), new: cleaned(applyAffine(P(0, -30), t)) });
    moves.push({ old: cleaned(applyAffine(P(0, 20), t)), new: cleaned(applyAffine(P(0, 30), t)) });
  }
  if (moves.length === 0) return doc;
  // Points shared with another part's pin (or another resized pin) keep their wires; a short
  // wire bridges the old pin spot to the new one instead.
  const count = new Map();
  for (const m of moves) count.set(pointKey(m.old), (count.get(pointKey(m.old)) ?? 0) + 1);
  const fixed = new Set();
  for (const e of doc.elements) {
    if (resized.has(e.kind) || e.kind === 'text') continue;
    for (const pin of elementPins(e, doc.settings)) fixed.add(pointKey(pin));
  }
  const delta = new Map();
  const bridges = [];
  for (const m of moves) {
    const k = pointKey(m.old);
    if (fixed.has(k) || count.get(k) > 1) bridges.push(newWire([m.old, m.new]));
    else delta.set(k, sub(m.new, m.old));
  }
  rubberBandInPlace(doc, original, new Set(), (p) => delta.get(pointKey(p)) ?? null);
  doc.wires.push(...bridges);
  normalizeWiresInPlace(doc);
  return doc;
}
