// Waveform model test: file format, rendering hooks, layout invariants, editing helpers and the
// DocumentModel-level edits. Exit code 0 when every check passes.
//   node test/wavetest.mjs [outdir]    (writes the exported SVGs to outdir when given)
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { P } from '../src/model/geometry.mjs';
import { decodeSchematic, encodeSchematic, schematicToJSON, deepEqual, isWave, isEmptyDoc, waveAllIds, setWaveCodec } from '../src/model/document.mjs';
import { sceneItems, setWaveRenderer, itemsBounds } from '../src/model/symbols.mjs';
import { svg } from '../src/model/exporter.mjs';
import { exampleNamed } from '../src/model/examples.mjs';
import { DocumentModel } from '../src/model/docmodel.mjs';
import * as W from '../src/model/waveform.mjs';
import * as WM from '../src/model/wavemodel.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const outDir = process.argv[2] ?? null;
const filePath = join(here, '..', '..', 'examples', 'timing.schemx');

let passed = 0, failed = 0;
const notes = [];
function check(name, ok, detail = '') {
  if (ok) passed += 1;
  else { failed += 1; console.log(`FAIL ${name}${detail ? `: ${detail}` : ''}`); }
}
function section(name) { console.log(`-- ${name}`); }
const json = (v) => JSON.stringify(v);
const near = (a, b, eps = 1e-9) => Math.abs(a - b) <= eps;
const UUID_UPPER = /^[0-9A-F]{8}-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{12}$/;

/** Runs `fn(input)` and checks that `input` is unchanged afterwards (value semantics). */
function pure(name, input, fn) {
  const before = json(input);
  const out = fn(input);
  check(`${name}: input unchanged`, json(input) === before);
  return out;
}

/** decode(toJSON(d)) must give back `d`. */
function survives(name, d) {
  const again = W.decodeWaveDiagram(W.waveDiagramToJSON(d));
  check(`${name}: survives encode → decode`, deepEqual(again, d), json(d).slice(0, 120));
}

/** Every point of a path (end points and control points). */
const pathPoints = (path) => path.cmds.flatMap((c) => c.pts);

/** Diagram JSON with ids removed, for comparisons that ignore ids. */
function stripIds(v) {
  if (Array.isArray(v)) return v.map(stripIds);
  if (v && typeof v === 'object') {
    const o = {};
    for (const k of Object.keys(v)) if (k !== 'id') o[k] = stripIds(v[k]);
    return o;
  }
  return v;
}

/** Paths where two JSON values differ. */
function diffPaths(a, b, path = '', out = []) {
  if (deepEqual(a, b)) return out;
  if (a && b && typeof a === 'object' && typeof b === 'object') {
    for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) diffPaths(a[k], b[k], `${path}.${k}`, out);
  } else {
    out.push(`${path}: ${json(a)} vs ${json(b)}`);
  }
  return out;
}

/** Fake clock for DocumentModel: every call is 10 s later, so edits never coalesce unless intended. */
function steppingClock(step = 10) {
  let t = 0;
  return () => (t += step);
}

const text = readFileSync(filePath, 'utf8');
const orig = JSON.parse(text);

// MARK: - File format

section('file format');
{
  const d = W.decodeWaveDiagram(orig.wave);
  check('timing: signal count', d.signals.length === orig.wave.signals.length && d.signals.length === 6);
  check('timing: cursor count', d.cursors.length === orig.wave.cursors.length && d.cursors.length === 2);
  check('timing: note count', d.notes.length === orig.wave.notes.length && d.notes.length === 2);
  check('timing: kinds', json(d.signals.map((s) => s.kind)) === json(['clock', 'clock', 'digital', 'digital', 'bus', 'analog']));
  check('timing: note points are {x, y}', d.notes[0].a.x === 4 && d.notes[0].a.y === orig.wave.notes[0].a[1]);
  const enc = W.waveDiagramToJSON(d);
  check('timing: encode deep-equals the file', deepEqual(enc, orig.wave), diffPaths(enc, orig.wave).slice(0, 5).join('; '));
  const added = [];
  const walk = (o, e, p) => {
    if (Array.isArray(o)) { o.forEach((x, i) => walk(x, e[i], `${p}[${i}]`)); return; }
    if (o && typeof o === 'object') for (const k of Object.keys(e)) { if (!(k in o)) added.push(`${p}.${k}`); else walk(o[k], e[k], `${p}.${k}`); }
  };
  walk(orig.wave, enc, 'wave');
  check('timing: no keys added (the file was written by the current coder)', added.length === 0, added.join(', '));
  check('decode is idempotent', deepEqual(W.decodeWaveDiagram(d), d));
  check('encode keys are sorted', json(Object.keys(enc)) === json(Object.keys(enc).slice().sort())
    && json(Object.keys(enc.signals[0])) === json(Object.keys(enc.signals[0]).slice().sort()));

  // Whole document: decode with the waveform codec, encode → byte-identical file text.
  const doc = WM.decodeWaveDocument(text);
  check('document: decoded wave', isWave(doc) && deepEqual(doc.wave, d));
  check('document: JSON deep-equals the file', deepEqual(WM.waveDocumentToJSON(doc), orig));
  const reText = WM.encodeWaveDocument(doc);
  check('document: encoded text identical to the file', reText === text || reText === text.trimEnd(),
    `lengths ${reText.length} vs ${text.length}`);
  // The opaque passthrough of document.mjs still round-trips (unchanged behaviour).
  const raw = decodeSchematic(text);
  check('passthrough: raw wave kept and re-encoded', deepEqual(JSON.parse(encodeSchematic(raw)), orig));

  // Defaults for missing / mistyped keys (Swift `c.value(key, fallback)`).
  check('empty object decodes to the defaults', deepEqual(W.decodeWaveDiagram({}), W.newWaveDiagram()));
  check('non-object decodes to null', W.decodeWaveDiagram([]) === null && W.decodeWaveDiagram(3) === null);
  const a = W.decodeWaveDiagram({ signals: [{ kind: 'analog' }] }).signals[0];
  check('missing signal keys: analog defaults', a.heightScale === 2 && a.shape === 'sine' && a.period === 2 && a.amplitude === 0.45
    && a.name === '' && UUID_UPPER.test(a.id));
  const dg = W.decodeWaveDiagram({ signals: [{}] }).signals[0];
  check('missing kind → digital, heightScale 1', dg.kind === 'digital' && dg.heightScale === 1);
  const m = W.decodeWaveDiagram({
    length: 16.5, tickWidth: '30', axis: 'sideways', showTicks: 1, slew: 0.1,
    signals: [{ id: 'b7356e19-e1cc-4d45-9805-41e500c42616', kind: 'bus', values: ['A', 'B'], edgeMarks: 'up', period: null }],
    cursors: [{ t: 3 }], notes: [{ kind: 'arrow', a: [1, 2] }, { a: [1] }],
  });
  check('mistyped diagram keys fall back', m.length === 16 && m.tickWidth === 24 && m.axis === 'none' && m.showTicks === true && m.slew === 0.1);
  check('lower-case id is upper-cased', m.signals[0].id === 'B7356E19-E1CC-4D45-9805-41E500C42616');
  check('mistyped signal keys fall back', m.signals[0].edgeMarks === 'none' && m.signals[0].period === 2 && json(m.signals[0].values) === '["A","B"]');
  check('cursor defaults', m.cursors[0].dashed === true && m.cursors[0].labelBelow === false && m.cursors[0].label === '');
  check('note b defaults to a', deepEqual(m.notes[0].b, P(1, 2)) && m.notes[0].fontSize === 0);
  check('bad note point → (0, 0)', deepEqual(m.notes[1].a, P(0, 0)) && m.notes[1].kind === 'text');
  check('one bad array entry drops the array (Swift)', W.decodeWaveDiagram({ signals: [{ kind: 'clock' }, 5] }).signals.length === 0
    && W.decodeWaveDiagram({ signals: [{ values: ['a', 1] }] }).signals[0].values.length === 0
    && W.decodeWaveDiagram({ signals: [{ points: [{ t: 0, v: 1 }, { t: 1 }] }] }).signals[0].points.length === 0);
  check('invalid JSON text throws a readable error', (() => { try { W.decodeWaveDiagram('{'); return false; } catch (e) { return /invalid JSON/.test(e.message); } })());
}

// MARK: - Rendering hooks and export

section('rendering hooks and export');
{
  setWaveRenderer(null);
  const raw = decodeSchematic(text);
  check('before install: wave draws nothing', sceneItems(raw).length === 0);
  W.installWaveform();
  const rawItems = sceneItems(raw);
  check('sceneItems(raw passthrough doc) non-empty', rawItems.length > 0);
  const doc = WM.decodeWaveDocument(text);
  const decItems = sceneItems(doc);
  check('sceneItems(decoded doc) non-empty and same as raw', decItems.length === rawItems.length && decItems.length > 0);
  const ids = new Set([doc.wave.signals[0].id, doc.wave.cursors[1].id]);
  const sub = sceneItems(doc, ids);
  const L = new W.WaveLayout(doc.wave, doc.settings);
  check('sceneItems(doc, ids) filters by id', sub.length === W.signalItems(doc.wave.signals[0], L.rows[0], L).length
    + W.cursorItems(doc.wave.cursors[1], L).length);

  const checkSVG = (name, s) => {
    const vb = /viewBox="([^"]+)"/.exec(s);
    const nums = vb ? vb[1].split(' ').map(Number) : [];
    const ok = s.startsWith('<?xml') && (s.match(/<svg /g) ?? []).length === 1 && (s.match(/<\/svg>/g) ?? []).length === 1
      && (s.match(/<g /g) ?? []).length === (s.match(/<\/g>/g) ?? []).length && !/NaN|undefined|Infinity/.test(s)
      && nums.length === 4 && nums.every(Number.isFinite) && nums[2] > 0 && nums[3] > 0;
    check(`${name}: well-formed SVG with a finite, non-empty viewBox`, ok, vb ? vb[1] : 'no viewBox');
    if (outDir) { mkdirSync(outDir, { recursive: true }); writeFileSync(join(outDir, `${name}.svg`), s); }
    return nums;
  };
  const vb = checkSVG('wave-timing-file', svg(doc, null, { margin: 10 }));
  checkSVG('wave-timing-raw', svg(raw, null, { margin: 10 }));
  check('raw and decoded docs export the same SVG', svg(raw) === svg(doc));
  notes.push(`timing SVG viewBox ${vb.join(' ')}`);

  // Built-in example builder vs the file.
  const ex = exampleNamed('timing').build();
  checkSVG('wave-timing-example', svg(ex));
  checkSVG('wave-starter', svg(WM.newWaveformDocument()));
  const axisDoc = { ...ex, wave: { ...ex.wave, axis: 'bottom' } };
  checkSVG('wave-timing-axis-bottom', svg(axisDoc));
  checkSVG('wave-timing-axis-rows', svg({ ...ex, wave: { ...ex.wave, axis: 'rows' } }));
  check('example: settings equal the file', deepEqual(schematicToJSON({ ...ex, wave: null }).settings, orig.settings));
  const diffs = diffPaths(stripIds(W.waveDiagramToJSON(ex.wave)), stripIds(orig.wave));
  // The Swift builder puts the dimension at rows[2].top − 7 = 68 − 7 = 61; the file has 63, so the
  // file was saved by an earlier builder. Everything else must match.
  const expected = ['.notes.0.a.1: 61 vs 63', '.notes.0.b.1: 61 vs 63'];
  check('example equals the file except the dimension height (Swift builder: 61, file: 63)', json(diffs) === json(expected), diffs.join('; '));
  notes.push(`timing builder vs file: ${diffs.join('; ') || 'identical'}`);
}

// MARK: - Layout invariants

section('layout invariants');
{
  const doc = WM.decodeWaveDocument(text);
  const d = doc.wave, s = doc.settings;
  const L = new W.WaveLayout(d, s);
  check('one row per signal, in order', L.rows.length === d.signals.length && L.rows.every((r, i) => r.index === i && r.id === d.signals[i].id));
  check('row tops strictly increasing, gap = rowGap', L.rows.every((r, i) => i === 0 || (r.top > L.rows[i - 1].top && near(r.top - L.rows[i - 1].bottom, d.rowGap))));
  check('row heights = rowHeight · heightScale', L.rows.every((r, i) => near(r.height, d.rowHeight * Math.max(0.5, d.signals[i].heightScale))));
  check('first row at y = 0, bottom = last row bottom', L.rows[0].top === 0 && L.bottom === L.rows[5].bottom && L.rows[5].bottom === 5 * 34 + 40);
  check('label column wide enough for the names', L.labelWidth > 12 && Number.isInteger(L.labelWidth));
  const tw = d.tickWidth;
  check('x(t) linear with the tick width (24)', tw === 24 && [0, 0.5, 1, 7.25, 16].every((t) => near(L.x(t), L.labelWidth + t * 24)) && near(L.x(3) - L.x(2), 24));
  check('t(x) inverts x(t)', [0, 1.5, 9.75, 16].every((t) => near(L.t(L.x(t)), t)));
  check('x0 = x(0), x1 = x(length)', L.x0 === L.x(0) && L.x1 === L.x(16));
  check('row v(y) inverts y(v)', L.rows.every((r) => near(r.y(1), r.top) && near(r.y(0), r.bottom) && near(r.v(r.y(0.3)), 0.3)));
  check('rowAt includes half the gap', L.rowAt(L.rows[1].top - 6)?.index === 1 && L.rowAt(L.rows[1].top - 8)?.index === 0 && L.rowAt(-100) === null);

  // Drawn paths (strokes and fills, not labels) stay inside each signal's row band and time span.
  const sc = W.scene(d, s);
  for (const [i, sig] of d.signals.entries()) {
    const r = L.rows[i];
    const pts = sc[i].items.filter((it) => it.type !== 'text').flatMap((it) => pathPoints(it.path));
    const inBand = pts.length > 0 && pts.every((p) => p.y >= r.top - 1e-9 && p.y <= r.bottom + 1e-9 && p.x >= L.x0 - 1e-9 && p.x <= L.x1 + 1e-9);
    check(`row ${sig.name}: drawn path inside its band`, inBand);
  }
  // The same for every kind made by makeSignal and every analog shape, in a tall diagram.
  let g = W.newWaveDiagram();
  for (const k of ['clock', 'digital', 'bus', 'analog']) g = { ...g, signals: [...g.signals, W.makeSignal(g, k)] };
  for (const shape of ['triangle', 'sawtooth', 'settle']) {
    const a = { ...W.makeSignal(g, 'analog'), shape };
    g = { ...g, signals: [...g.signals, a] };
  }
  g = { ...g, signals: [...g.signals, { ...W.makeSignal(g, 'digital'), states: '01xz10zx0011xxzz' }, { ...W.makeSignal(g, 'bus'), states: 'x.z.=..=x=z.=...' }] };
  g = { ...g, slew: 0.2 };
  const gl = new W.WaveLayout(g, s), gs = W.scene(g, s);
  const bandOk = g.signals.every((sig, i) => gs[i].items.filter((it) => it.type !== 'text').flatMap((it) => pathPoints(it.path))
    .every((p) => p.y >= gl.rows[i].top - 1e-9 && p.y <= gl.rows[i].bottom + 1e-9 && p.x >= gl.x0 - 1e-9 && p.x <= gl.x1 + 1e-9));
  check('all kinds and shapes (slew 0.2): drawn paths inside their bands', bandOk);

  // Clock edges: brute-force oracle by sampling the level, and the drawn path's rising transitions.
  let edgesOk = true, drawnOk = true, dividesOk = true;
  for (const per of [1, 2, 3, 4, 5, 8, 2.5]) {
    for (const phase of [0, 0.25, 1.3, -0.7]) {
      for (const inverted of [false, true]) {
        const sig = { ...W.newWaveSignal('clock', 'C'), period: per, phase, inverted, duty: 0.4 };
        const edges = W.clockEdges(sig, 16);
        let rises = 0;
        let prev = W.clockHigh(sig, 0.0001);
        for (let k = 1; k <= 16 * 1000; k++) {
          const t = k / 1000 - 0.0005;
          const h = W.clockHigh(sig, t);
          if (h && !prev) rises += 1;
          prev = h;
        }
        if (edges.filter((e) => e.rising).length !== rises) edgesOk = false;
        const dd = { ...W.newWaveDiagram(), signals: [sig] };
        const ll = new W.WaveLayout(dd, s), row = ll.rows[0];
        const pts = W.clockItems(sig, row, ll)[0].path.cmds.map((c) => c.pts[0]);
        let drawn = 0;
        for (let k = 1; k < pts.length; k++) if (near(pts[k - 1].y, row.bottom) && near(pts[k].y, row.top)) drawn += 1;
        if (drawn !== rises) drawnOk = false;
        if (phase === 0 && !inverted && 16 % per === 0) {
          // Starts high at t = 0, so ⌊L/p⌋ high pulses: one at t = 0 plus ⌊L/p⌋ − 1 interior rising edges.
          if (!(W.clockHigh(sig, 0.0001) && rises === Math.floor(16 / per) - 1)) dividesOk = false;
        }
      }
    }
  }
  check('clock: rising edges = sampled low→high transitions (oracle)', edgesOk);
  check('clock: drawn path has one rising transition per rising edge', drawnOk);
  check('clock of period p | length, phase 0: ⌊length/p⌋ high pulses (start + ⌊length/p⌋−1 edges)', dividesOk);
  const ck = d.signals[0];
  check('timing CK_ref: rising edges at 4, 8, 12, three edge arrows', json(W.clockEdges(ck, 16).filter((e) => e.rising).map((e) => e.t)) === '[4,8,12]'
    && sc[0].items.filter((it) => it.type === 'fill').length === 3);

  // Bus labels: n value changes → n + 1 labels, placed in their segments.
  for (const n of [0, 1, 3, 7]) {
    const states = Array.from({ length: 16 }, (_, i) => (i % Math.floor(16 / (n + 1)) === 0 && i / Math.floor(16 / (n + 1)) <= n ? '=' : '.')).join('');
    const values = Array.from({ length: n + 1 }, (_, i) => `V_${i}`);
    const bus = { ...W.newWaveSignal('bus', 'B'), states, values };
    const dd = { ...W.newWaveDiagram(), signals: [bus] };
    const ll = new W.WaveLayout(dd, s);
    const texts = W.busItems(bus, ll.rows[0], ll).filter((it) => it.type === 'text');
    const changes = (states.match(/=/g) ?? []).length - 1;
    check(`bus with ${changes} value changes draws ${changes + 1} labels`, changes === n && texts.length === n + 1
      && texts.every((t, i) => t.item.lines[0] === values[i]));
  }
  const codeTexts = sc[4].items.filter((it) => it.type === 'text').map((it) => it.item.lines[0]);
  check('timing Code: name + labels N, N+1, N+2', json(codeTexts) === json(['Code', 'N', 'N+1', 'N+2']));
  check('timing Code: hatch for the leading x', sc[4].items.filter((it) => it.type === 'stroke').length === 2);

  // Cursors at x(t).
  for (const [j, c] of d.cursors.entries()) {
    const ln = sc[d.signals.length + j].items[0].path.cmds.map((cmd) => cmd.pts[0]);
    check(`cursor ${c.label} at x(${c.t})`, ln.length === 2 && ln.every((p) => near(p.x, L.x(c.t))) && near(ln[0].y, L.cursorTop) && near(ln[1].y, L.cursorBottom));
  }
  check('cursor label above the line', sc[6].items[1].item.v === 'bottom' && near(sc[6].items[1].item.anchor.y, L.cursorTop - 3));
}

// MARK: - Scene vs items

section('scene vs items');
{
  const doc = exampleNamed('timing').build();
  const s = doc.settings;
  for (const axis of ['none', 'rows', 'bottom']) {
    const d = { ...doc.wave, axis };
    const sc = W.scene(d, s);
    const sceneIds = sc.map((x) => x.id);
    const all = W.waveAllIDs(d);
    const withoutAxis = sceneIds.filter((id) => id !== W.AXIS_ID);
    check(`axis ${axis}: scene ids = allIDs${axis === 'bottom' ? ' + AXIS_ID' : ''}`, json(withoutAxis) === json(all)
      && sceneIds.includes(W.AXIS_ID) === (axis === 'bottom'));
    const flat = sc.flatMap((x) => x.items);
    const its = W.items(d, s);
    const sig = (list) => list.map((it) => (it.type === 'text' ? `T${json(it.item)}` : `${it.type}${it.path.toSVG()}${it.width ?? ''}${it.dashed ?? ''}`)).join('|');
    check(`axis ${axis}: items = scene flattened`, its.length === flat.length && sig(its) === sig(flat));
  }
  notes.push('scene adds AXIS_ID (not selectable) for axis "bottom"; items() is exactly the flattened scene, as in Swift');
  check('waveAllIds (document.mjs) agrees with waveAllIDs', json(waveAllIds(doc.wave)) === json(W.waveAllIDs(doc.wave)));
}

// MARK: - Constructors and queries

section('constructors and queries');
{
  const st = W.starter();
  check('starter: CK + D with the Swift pattern', st.signals.length === 2 && st.signals[0].name === 'CK' && st.signals[0].kind === 'clock'
    && st.signals[1].name === 'D' && st.signals[1].states === '0011110000111100');
  check('starter: no cursors / notes, defaults', st.cursors.length === 0 && st.notes.length === 0 && st.length === 16 && st.tickWidth === 24);
  const doc = WM.newWaveformDocument();
  check('newWaveformDocument: line width 1.5, font size 11', doc.settings.lineWidth === 1.5 && doc.settings.fontSize === 11 && isWave(doc));
  check('newWaveformDocument: not empty; empty diagram is', !isEmptyDoc(doc) && W.waveIsEmpty(W.newWaveDiagram()) && !W.waveIsEmpty(st));
  survives('starter', st);
  const names = [];
  let d = W.newWaveDiagram();
  for (const k of ['clock', 'clock', 'digital', 'digital', 'bus', 'bus', 'analog', 'analog']) {
    const sig = pure(`makeSignal ${k}`, d, (x) => W.makeSignal(x, k));
    names.push(sig.name);
    d = { ...d, signals: [...d.signals, sig] };
  }
  check('makeSignal names', json(names) === json(['CK', 'CK_2', 'D', 'D_2', 'DATA', 'DATA_2', 'V_{out}', 'V_2']));
  const bus = d.signals[4];
  check('makeSignal bus: value every 4 ticks', bus.states === '=...=...=...=...' && json(bus.values) === json(['D_0', 'D_1', 'D_2', 'D_3']));
  check('makeSignal analog: period 8, double height', d.signals[6].period === 8 && d.signals[6].heightScale === 2);
  check('makeSignal digital: all low', d.signals[2].states === '0'.repeat(16));
  check('ids are upper-case UUIDs and unique', new Set(W.waveAllIDs(d)).size === 8 && W.waveAllIDs(d).every((x) => UUID_UPPER.test(x)));
  survives('makeSignal diagram', d);
  check('resolvedStates digital: h/l, repeat, padding', W.resolvedStates({ kind: 'digital', states: 'H.lZq' }, 7).join('') === '110zzzz');
  check('resolvedStates bus: first is a start, . after x repeats x', W.resolvedStates({ kind: 'bus', states: '.x..=.z.' }, 9).join('') === '=xxx=.zzz');
  check('segments bus: value indices', json(W.segments({ kind: 'bus', states: 'x...=...=..' }, 11).map((g) => [g.state, g.t0, g.t1, g.value]))
    === json([['x', 0, 4, -1], ['=', 4, 8, 0], ['=', 8, 11, 1]]));
}

// MARK: - Editing helpers

section('editing helpers');
{
  const len = 16;
  const dig = { ...W.newWaveSignal('digital', 'D'), states: '0011' };
  let r = pure('setLevel', dig, (x) => W.setLevel(x, 5, '1', len));
  check('setLevel: tick set, states resolved to length', r.states === '0011111111111111'.replace(/^(.{5})./, '$11') && r.states.length === 16 && r.states[5] === '1');
  r = W.setLevel(dig, 2, 'x', len);
  check('setLevel x', r.states.startsWith('00x1'));
  check('setLevel out of range: unchanged', W.setLevel(dig, 16, '1', len) === dig && W.setLevel(dig, -1, '1', len) === dig);

  const bus = { ...W.newWaveSignal('bus', 'B'), states: '=...=...', values: ['A', 'B'] };
  r = pure('setBusStart true', bus, (x) => W.setBusStart(x, 2, true, 8));
  check('setBusStart true: new empty value between', r.states === '=.=.=...' && json(r.values) === json(['A', '', 'B']));
  r = pure('setBusStart false', bus, (x) => W.setBusStart(x, 4, false, 8));
  check('setBusStart false: merges, label removed', r.states === '........'.replace(/^./, '=') && json(r.values) === json(['A']));
  check('setBusStart false at tick 0: no merge', W.setBusStart(bus, 0, false, 8).states === '=...=...');
  r = pure('setBusState', bus, (x) => W.setBusState(x, 4, 'x', 8));
  check('setBusState on a start: label moves to the next tick', r.states === '=...x=..' && json(r.values) === json(['A', 'B']));
  r = W.setBusState(bus, 1, 'z', 8);
  check('setBusState inside a value: value resumes after', r.states === '=z=.=...' && json(r.values) === json(['A', 'A', 'B']));
  check('setBusState same state: unchanged', W.setBusState(r, 1, 'z', 8) === r);
  const padded = W.setBusStart({ ...bus, values: [] }, 1, true, 8);
  check('setBusStart pads missing labels', json(padded.values) === json(['', '', '']));
  survives('bus edits', { ...W.newWaveDiagram(), signals: [r, padded] });

  const sine = { ...W.newWaveSignal('analog', 'V'), period: 8 };
  r = pure('convertToPoints', sine, (x) => W.convertToPoints(x, len));
  check('convertToPoints: 33 points every half tick on the sine', r.shape === 'points' && r.smooth && r.points.length === 33
    && r.points.every((p, i) => near(p.t, i * 0.5) && near(p.v, 0.5 + 0.45 * Math.sin((2 * Math.PI * p.t) / 8), 1e-12)));
  check('convertToPoints sawtooth: quarter ticks', W.convertToPoints({ ...sine, shape: 'sawtooth' }, len).points.length === 65);
  check('convertToPoints on points: unchanged', W.convertToPoints(r, len) === r);
  check('invertLevels', W.invertLevels({ ...dig, states: '01xz' }, 6).states === '10xzzz');
  check('allLow', W.allLow(dig, 4).states === '0000');
  const k1 = pure('changeSignalKind', dig, (x) => W.changeSignalKind(x, 'analog', len));
  check('changeSignalKind → analog: double height', k1.kind === 'analog' && k1.heightScale === 2);
  const k2 = W.changeSignalKind({ ...k1, states: '' }, 'bus', len);
  check('changeSignalKind → bus: height 1, pattern', k2.heightScale === 1 && k2.states === '=...=...=...=...');
  check('setBusValuesText / busValuesText', json(W.setBusValuesText(bus, ' a ,\tb,, c ').values) === json(['a', 'b', '', 'c']) && W.busValuesText(bus) === 'A, B');

  // Diagram-level helpers.
  const base = W.timingExample().wave;
  const [ck, , up, , code, vc] = base.signals;
  let d = pure('moveSignalBy', base, (x) => W.moveSignalBy(x, up.id, -1));
  check('moveSignalBy -1', W.signalIndex(d, up.id) === 1);
  check('moveSignalBy clamps', W.signalIndex(W.moveSignalBy(base, up.id, -10), up.id) === 0 && W.signalIndex(W.moveSignalBy(base, up.id, 99), up.id) === 5);
  check('moveSignalBy no-op returns the same diagram', W.moveSignalBy(base, ck.id, -1) === base && W.moveSignalBy(base, 'nope', 1) === base);
  survives('moveSignalBy', d);
  const L = new W.WaveLayout(base, WM.newWaveformDocument().settings);
  check('rowDropIndex', W.rowDropIndex(L, L.rows[3].top) === 3 && W.rowDropIndex(L, -50) === 0 && W.rowDropIndex(L, 1e6) === 5);

  const cIds = new Set([base.cursors[0].id, base.notes[1].id]);
  d = pure('nudgeItems', base, (x) => W.nudgeItems(x, cIds, 20, 4));
  check('nudgeItems: cursor clamped to length, note moved by (dt, dy)', d.cursors[0].t === 16 && d.cursors[1].t === 6
    && near(d.notes[1].a.x, 30.5) && d.notes[1].a.y === base.notes[1].a.y + 4 && d.notes[0] === base.notes[0]);
  check('nudgeItems: cursor clamped to 0', W.nudgeItems(base, cIds, -100, 0).cursors[0].t === 0);
  survives('nudgeItems', d);

  const dupIds = new Set([up.id, vc.id, base.cursors[1].id, base.notes[0].id]);
  const dup = pure('duplicateItems', base, (x) => W.duplicateItems(x, dupIds));
  const dd = dup.diagram;
  check('duplicateItems: copies right below their originals', dd.signals.length === 8 && dd.signals[3].name === 'UP' && dd.signals[7].name === 'V_{ctrl}'
    && dd.signals[3].id !== up.id && deepEqual({ ...dd.signals[3], id: '' }, { ...up, id: '' }));
  check('duplicateItems: cursor +1 tick, note +10 units', dd.cursors[2].t === 7 && dd.notes[2].a.y === base.notes[0].a.y + 10 && dd.notes[2].b.y === base.notes[0].b.y + 10);
  check('duplicateItems: returns the 4 new ids', dup.ids.length === 4 && dup.ids.every((id) => !dupIds.has(id) && W.waveAllIDs(dd).includes(id)));
  check('duplicateItems: cursor copy clamped at length', W.duplicateItems({ ...base, cursors: [{ ...base.cursors[0], t: 15.5 }] }, new Set([base.cursors[0].id])).diagram.cursors[1].t === 16);
  survives('duplicateItems', dd);

  d = pure('deleteItems', base, (x) => W.deleteItems(x, new Set([code.id, base.cursors[0].id, base.notes[1].id])));
  check('deleteItems', d.signals.length === 5 && d.cursors.length === 1 && d.notes.length === 1 && W.signalIndex(d, code.id) < 0);
  survives('deleteItems', d);

  d = pure('paintLevels', base, (x) => W.paintLevels(x, up.id, '1', 7, 3));
  check('paintLevels: range in either order', d.signals[2].states === '1101111111001100');
  survives('paintLevels', d);
  check('cellClickValue: toggles, alt → x', W.cellClickValue(up, 0, len) === '0' && W.cellClickValue(up, 2, len) === '1' && W.cellClickValue(up, 2, len, true) === 'x');
  d = pure('clickBusCell', base, (x) => W.clickBusCell(x, code.id, 6));
  check('clickBusCell: starts a value', d.signals[4].states === 'xxxx=.=.=...=...' && json(d.signals[4].values) === json(['N', '', 'N+1', 'N+2']));
  d = W.clickBusCell(base, code.id, 8);
  check('clickBusCell on a start: merges', d.signals[4].states === 'xxxx=.......=...' && json(d.signals[4].values) === json(['N', 'N+2']));
  d = W.clickBusCell(base, code.id, 1, true);
  check('clickBusCell alt on x: → z', d.signals[4].states.startsWith('xzxx'));
  survives('clickBusCell', d);
  check('cellAt clamps', W.cellAt(L, L.x(3.7)) === 3 && W.cellAt(L, L.x(-2)) === 0 && W.cellAt(L, L.x(40)) === 15);

  const free = { ...W.newWaveSignal('analog', 'F'), shape: 'points', points: [W.wavePoint(0, 0.2), W.wavePoint(4, 0.2), W.wavePoint(8, 0.8)] };
  const fd = { ...base, signals: [...base.signals, free] };
  let ap = pure('addAnalogPoint', fd, (x) => W.addAnalogPoint(x, free.id, W.wavePoint(6, 0.5)));
  check('addAnalogPoint: sorted insert, index', ap.index === 2 && json(ap.diagram.signals[6].points.map((p) => p.t)) === '[0,4,6,8]');
  ap = W.addAnalogPoint(fd, free.id, W.wavePoint(4, 0.9));
  check('addAnalogPoint: replaces a point at the same time', ap.index === 1 && ap.diagram.signals[6].points.length === 3 && ap.diagram.signals[6].points[1].v === 0.9);
  d = pure('moveAnalogPoint', fd, (x) => W.moveAnalogPoint(x, free.id, 1, 10, 0.4));
  check('moveAnalogPoint: clamped before the next point', near(d.signals[6].points[1].t, 7.99) && d.signals[6].points[1].v === 0.4);
  check('moveAnalogPoint: last point clamped to length', W.moveAnalogPoint(fd, free.id, 2, 99, 1).signals[6].points[2].t === 16);
  d = pure('deleteAnalogPoint', fd, (x) => W.deleteAnalogPoint(x, free.id, 0));
  check('deleteAnalogPoint', d.signals[6].points.length === 2 && d.signals[6].points[0].t === 4);
  survives('analog point edits', d);

  const c3 = pure('makeCursor', base, (x) => W.makeCursor(x, 20));
  check('makeCursor: clamped, labelled t_3', c3.t === 16 && c3.label === 't_3');
  const dl = { ...base, cursors: [base.cursors[0], { ...base.cursors[1], label: 't_3' }] };
  check('makeCursor: duplicate label left empty (tool), kept for the menu', W.makeCursor(dl, 2).label === '' && W.makeCursor(dl, 2, { uniqueLabel: false }).label === 't_3');
  d = pure('addCursor', base, (x) => W.addCursor(x, c3));
  check('addCursor', d.cursors.length === 3 && d.cursors[2] === c3);
  d = pure('setCursorTime', base, (x) => W.setCursorTime(x, base.cursors[0].id, -3));
  check('setCursorTime clamps', d.cursors[0].t === 0);
  d = pure('moveNote', base, (x) => W.moveNote(x, base.notes[0].id, 1, -2));
  check('moveNote', d.notes[0].a.x === 5 && d.notes[0].b.x === 7 && d.notes[0].a.y === base.notes[0].a.y - 2);
  d = pure('setNoteHandle', base, (x) => W.setNoteHandle(x, base.notes[0].id, 2, P(9, 70), L));
  check('setNoteHandle: dimension stays horizontal', d.notes[0].b.x === 9 && d.notes[0].b.y === base.notes[0].a.y);
  d = W.setNoteHandle(base, base.notes[1].id, 1, P(2, 3), L);
  check('setNoteHandle: arrow end moves freely', deepEqual(d.notes[1].a, P(2, 3)));
  survives('cursor and note edits', d);
  const click = W.noteFromDrag(L, 'arrow', P(3, 50), P(3, 52));
  check('noteFromDrag click: default arrow', deepEqual(click.a, P(4.5, 34)) && deepEqual(click.b, P(3, 50)) && click.text === '');
  const dim = W.noteFromDrag(L, 'dimension', P(3, 50), P(3.1, 50));
  check('noteFromDrag click: default dimension "T"', deepEqual(dim.b, P(5, 50)) && dim.text === 'T');
  const dragD = W.noteFromDrag(L, 'dimension', P(3, 50), P(8, 50));
  check('noteFromDrag drag', deepEqual(dragD.b, P(8, 50)) && dragD.kind === 'dimension');
  check('constrainDimension: vertical when closer on screen', deepEqual(W.constrainDimension(L, P(3, 0), P(3.1, 40)), P(3, 40)));
  check('snapT / snapV / snapNotePoint', W.snapT(1.26, 0.5) === 1.5 && W.snapT(1.26, 0.5, true) === 1.25 && W.snapV(0.33) === 0.35 && W.snapV(0.333, true) === 0.33
    && deepEqual(W.snapNotePoint(L, P(L.x(2.3), 41)), P(2.25, 42)));

  // Hit testing.
  check('hitCursor at x(t), null away', W.hitCursor(L, P(L.x(6), 50), 2) === base.cursors[1].id && W.hitCursor(L, P(L.x(5), 50), 2) === null
    && W.hitCursor(L, P(L.x(6), L.cursorBottom + 30), 2) === null);
  check('hitNote on the arrow line and the dimension label', W.hitNote(L, L.point(P(9.55, 175)), 3) === base.notes[1].id
    && W.hitNote(L, L.point(P(5, base.notes[0].a.y)), 1) === base.notes[0].id && W.hitNote(L, P(-100, -100), 3) === null);
  check('hitNoteHandle: selected notes only', W.hitNoteHandle(L, L.point(base.notes[0].b), new Set([base.notes[0].id]), 3)?.handle === 2
    && W.hitNoteHandle(L, L.point(base.notes[0].b), new Set(), 3) === null);
  const fl = new W.WaveLayout(fd, WM.newWaveformDocument().settings);
  check('hitPoint: nearest within tolerance', W.hitPoint(fl, free, fl.rows[6], P(fl.x(4) + 1, fl.rows[6].y(0.2)), 3) === 1
    && W.hitPoint(fl, free, fl.rows[6], P(fl.x(2), fl.rows[6].y(0.2)), 3) === -1);
  const wb = W.waveBounds(base, WM.newWaveformDocument().settings);
  check('waveBounds covers the cells and labels', wb.x < L.x0 && wb.x + wb.width >= L.x1 && wb.y < 0 && wb.y + wb.height >= L.bottom);
}

// MARK: - DocumentModel-level edits

section('DocumentModel-level edits');
{
  const m = new DocumentModel({ doc: WM.newWaveformDocument(), now: steppingClock() });
  const history = [m.doc];
  const snap = () => history.push(m.doc);
  const id1 = WM.addSignal(m, 'bus');
  snap();
  check('addSignal without selection: appended at the bottom, selected', m.doc.wave.signals.length === 3 && m.doc.wave.signals[2].id === id1
    && m.selection.size === 1 && m.selection.has(id1) && m.doc.wave.signals[2].name === 'DATA');
  m.select([m.doc.wave.signals[0].id]);
  const id2 = WM.addSignal(m, 'analog', (sg) => { sg.shape = 'triangle'; sg.period = 4; });
  snap();
  check('addSignal below the selected row, configured, selected', m.doc.wave.signals[1].id === id2 && m.doc.wave.signals[1].shape === 'triangle'
    && m.doc.wave.signals[1].period === 4 && m.selection.has(id2) && m.selection.size === 1);
  WM.moveSignal(m, id2, -5);
  snap();
  check('moveSignal clamps to the top', m.doc.wave.signals[0].id === id2);
  const undoDepth = m._undo.length;
  WM.moveSignal(m, id2, -1);
  check('moveSignal at the top: no change, no undo step', m.doc === history[history.length - 1] && m._undo.length === undoDepth);
  WM.moveSignal(m, id2, 99);
  snap();
  check('moveSignal clamps to the bottom', m.doc.wave.signals[3].id === id2);
  const cid = WM.addCursorAt(m, 15);
  snap();
  check('addCursorAt: selected, labelled', m.selection.has(cid) && m.doc.wave.cursors[0].label === 't_1' && m.doc.wave.cursors[0].t === 15);
  const nid = WM.addNoteItem(m, W.newWaveNote('text', P(2, 40), null, 'hello'));
  snap();
  m.select([cid, nid]);
  WM.nudgeWave(m, 5, 3);
  snap();
  check('nudgeWave: cursor clamped to length, note moved', m.doc.wave.cursors[0].t === 16 && deepEqual(m.doc.wave.notes[0].a, P(7, 43)));
  WM.nudgeWave(m, -100, 0);
  snap();
  check('nudgeWave: cursor clamped to 0', m.doc.wave.cursors[0].t === 0);
  m.select([id1, cid, nid]);
  WM.duplicateWaveItems(m);
  snap();
  const w = m.doc.wave;
  check('duplicateWaveItems: copies added and selected', w.signals.length === 5 && w.cursors.length === 2 && w.notes.length === 2
    && m.selection.size === 3 && [...m.selection].every((x) => ![id1, cid, nid].includes(x) && W.waveAllIDs(w).includes(x)));
  WM.updateSignal(m, id2, 'name', (sg) => ({ ...sg, name: 'V_{tri}' }));
  snap();
  check('updateSignal', m.doc.wave.signals.find((x) => x.id === id2).name === 'V_{tri}');
  WM.updateDiagram(m, 'len', (d) => ({ ...d, length: 24 }));
  snap();
  check('updateDiagram', m.doc.wave.length === 24);
  m.select([id1]);
  WM.deleteWaveItems(m);
  snap();
  check('deleteWaveItems', m.doc.wave.signals.every((x) => x.id !== id1) && m.selection.size === 0);
  m.select([cid]);
  m.deleteSelection();
  snap();
  check('DocumentModel.deleteSelection removes wave items', m.doc.wave.cursors.every((x) => x.id !== cid));
  check('history docs survive encode → decode', history.every((doc) => deepEqual(WM.decodeWaveDocument(WM.encodeWaveDocument(doc)), doc)));

  // Undo back to the start, comparing with every recorded state; then redo forward.
  let undoOk = true;
  for (let i = history.length - 2; i >= 0; i--) {
    m.undo();
    if (!deepEqual(m.doc, history[i])) undoOk = false;
  }
  check('undo restores every earlier state exactly', undoOk && !m.canUndo);
  let redoOk = true;
  for (let i = 1; i < history.length; i++) {
    m.redo();
    if (!deepEqual(m.doc, history[i])) redoOk = false;
  }
  check('redo restores every later state exactly', redoOk && !m.canRedo);
  check('undo prunes the selection to existing ids', (() => { m.select([W.waveAllIDs(m.doc.wave)[0]]); m.undo(); return [...m.selection].every((x) => W.waveAllIDs(m.doc.wave).includes(x)); })());

  // Nudges within the coalescing window form one undo step.
  const m2 = new DocumentModel({ doc: WM.newWaveformDocument(), now: steppingClock(0.1) });
  const c2 = WM.addCursorAt(m2, 4);
  const depth = m2._undo.length;
  m2.select([c2]);
  WM.nudgeWave(m2, 0.5, 0);
  WM.nudgeWave(m2, 0.5, 0);
  check('repeated nudges coalesce into one undo step', m2._undo.length === depth + 1 && m2.doc.wave.cursors[0].t === 5);
  m2.undo();
  check('one undo reverts both nudges', m2.doc.wave.cursors[0].t === 4);

  // A model whose wave is still the raw file JSON (document.mjs passthrough) is normalised on edit.
  const m3 = new DocumentModel({ doc: { ...decodeSchematic(text), wave: JSON.parse(text).wave }, now: steppingClock() });
  const id3 = WM.addSignal(m3, 'clock');
  check('raw passthrough doc: addSignal works', m3.doc.wave.signals.length === 7 && m3.doc.wave.signals[6].id === id3 && m3.doc.wave.signals[6].name === 'CK_3');
  check('raw passthrough doc: result encodes to file format', Array.isArray(WM.waveDocumentToJSON(m3.doc).wave.notes[0].a));
  check('schematic doc: addSignal is a no-op', WM.addSignal(new DocumentModel(), 'clock') === null);
}

// MARK: - Codec hook of document.mjs (installed by installWaveform)

section('document codec hook');
{
  W.installWaveform();
  const doc = decodeSchematic(text);
  check('installed codec: decodeSchematic decodes the diagram', deepEqual(doc.wave, W.decodeWaveDiagram(orig.wave)) && doc.wave.notes[0].a.x === 4);
  check('installed codec: file text re-encodes byte-identical', encodeSchematic(doc) === text || encodeSchematic(doc) === text.trimEnd());

  // Edit through the DocumentModel (move the arrow note, add a dimension), save, reopen.
  const m = new DocumentModel({ doc, now: steppingClock() });
  m.select([doc.wave.notes[1].id]);
  WM.nudgeWave(m, 0.5, 2);
  WM.addNoteItem(m, W.newWaveNote('dimension', P(2, 150), P(5, 150), 'T'));
  const saved = m.encoded();
  const file = JSON.parse(saved);
  const pts = file.wave.notes.flatMap((n) => [n.a, n.b]);
  check('edited waveform saves note points as [x, y]', pts.length === 6 && pts.every((p) => Array.isArray(p) && p.length === 2 && p.every(Number.isFinite)),
    json(file.wave.notes[1].a));
  check('edited waveform: moved note written', json(file.wave.notes[1].a) === json([orig.wave.notes[1].a[0] + 0.5, orig.wave.notes[1].a[1] + 2]));
  const reopened = decodeSchematic(saved);
  check('edited waveform re-opens deep-equal', deepEqual(reopened, m.doc) && encodeSchematic(reopened) === saved);
  check('saved JSON matches waveDocumentToJSON', deepEqual(file, WM.waveDocumentToJSON(m.doc)));
  // A wave that is still raw JSON (decoded before the codec was installed) is written correctly too.
  setWaveCodec(null);
  const raw = decodeSchematic(text);
  W.installWaveform();
  check('raw wave encodes through the codec', encodeSchematic(raw) === encodeSchematic(doc));
  const pll = exampleNamed('pll').build();
  check('schematic documents are unaffected by the codec', encodeSchematic(decodeSchematic(encodeSchematic(pll))) === encodeSchematic(pll) && !('wave' in schematicToJSON(pll)));

  // DocumentModel coverage of waveform items (Swift DocumentModel: selectAll, duplicate, delete, undo pruning).
  const m2 = new DocumentModel({ doc: exampleNamed('timing').build(), now: steppingClock() });
  m2.selectAll();
  check('selectAll selects every signal, cursor and note', m2.selection.size === 10 && W.waveAllIDs(m2.doc.wave).every((x) => m2.selection.has(x)));
  const [sig, cur, note] = [m2.doc.wave.signals[2], m2.doc.wave.cursors[0], m2.doc.wave.notes[0]];
  m2.select([sig.id, cur.id, note.id]);
  m2.duplicate();
  const w = m2.doc.wave;
  check('duplicate() on a waveform: signal below, cursor +1 tick, note +10, copies selected',
    w.signals.length === 7 && w.signals[3].name === sig.name && w.signals[3].id !== sig.id
    && w.cursors.length === 3 && w.cursors[2].t === cur.t + 1 && w.notes.length === 3 && w.notes[2].a.y === note.a.y + 10
    && m2.selection.size === 3 && m2.selection.has(w.signals[3].id) && m2.selection.has(w.cursors[2].id) && m2.selection.has(w.notes[2].id));
  m2.deleteSelection();
  check('deleteSelection removes the duplicated items', deepEqual(stripIds(m2.doc.wave), stripIds(exampleNamed('timing').build().wave)) && m2.selection.size === 0);
  m2.undo();
  m2.select(W.waveAllIDs(m2.doc.wave));
  m2.undo();
  check('undo prunes the selection to the items that still exist', m2.selection.size === 10 && [...m2.selection].every((x) => W.waveAllIDs(m2.doc.wave).includes(x)));
}

// MARK: - Summary

for (const n of notes) console.log(`note: ${n}`);
const total = passed + failed;
console.log(`${passed}/${total} checks passed`);
process.exit(failed ? 1 : 0);
