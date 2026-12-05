// Waveform tab panels (port of the macOS app's WaveViews): the wave tools, the sidebar with the
// tool list and the "add signal" rows (small drawings of each waveform type), and the Properties
// panels of the diagram, a signal, a cursor and a note. Every edit goes through wavemodel.mjs, with
// coalesced undo for typing.

import { rounded } from '../model/geometry.mjs';
import * as W from '../model/waveform.mjs';
import * as WM from '../model/wavemodel.mjs';
import { themeById } from './themes.mjs';
import { h, icon, button, inputBox, numberBox, checkRow, segmented, dropdown } from './dom.mjs';

/** Wave tools: status-bar title, hint and shortcut key. */
export const WAVE_TOOLS = Object.freeze({
  select: { title: 'Select', key: 'Esc', hint: 'Click cells to toggle levels (Alt unknown) · drag to paint · drag names to reorder · click analog rows to add points' },
  cursor: { title: 'Vertical Cursor', key: 'C', hint: 'Click to place a vertical cursor (Alt for free placement)' },
  text: { title: 'Text', key: 'T', hint: 'Click to place a text note' },
  arrow: { title: 'Arrow', key: 'A', hint: 'Drag from the label end to the point the arrow should touch' },
  dimension: { title: 'Dimension', key: 'D', hint: 'Drag between two times (or levels) to measure them' },
});

const MARKUP_HELP = 'V_{DD} subscript · x^2 superscript · \\phi, \\omega, \\Delta Greek · \\bar{\\phi}_1 overline';

const SHORTCUTS = [
  ['1 2 3 4', 'Add clock / digital / bus / sine'],
  ['C', 'Vertical cursor'],
  ['T / A / D', 'Text / arrow / dimension'],
  ['Click cell', 'Toggle level (Alt = unknown)'],
  ['Drag name', 'Reorder rows (also ↑/↓)'],
  ['← / →', 'Move cursor or note'],
  ['Delete', 'Remove selection / point'],
  ['F / Ctrl+0', 'Zoom to fit'],
  ['Ctrl+E', 'Export PNG/JPG/SVG/PDF'],
];

// MARK: - Sidebar

const GLYPH = 30;

/** Draws the small picture of a waveform type or tool (Swift `WaveGlyph`) into a 30 × 30 canvas. */
export function drawWaveGlyph(canvas, kind, fg, dim) {
  const dpr = window.devicePixelRatio || 1;
  canvas.width = GLYPH * dpr;
  canvas.height = GLYPH * dpr;
  canvas.style.width = `${GLYPH}px`;
  canvas.style.height = `${GLYPH}px`;
  const ctx = canvas.getContext('2d');
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, GLYPH, GLYPH);
  const w = GLYPH, hh = GLYPH;
  const top = hh * 0.28, bot = hh * 0.72, mid = hh / 2;
  ctx.lineWidth = 1.4;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.strokeStyle = fg;
  ctx.fillStyle = fg;
  ctx.setLineDash([]);
  const poly = (pts) => { ctx.moveTo(pts[0][0], pts[0][1]); for (const [x, y] of pts.slice(1)) ctx.lineTo(x, y); };
  const filled = (pts) => { ctx.beginPath(); poly(pts); ctx.closePath(); ctx.fill(); };
  ctx.beginPath();
  switch (kind) {
    case 'clock': {
      ctx.moveTo(2, bot);
      let x = 2, hi = false;
      for (let i = 0; i < 4; i++) {
        const nx = x + (w - 4) / 4;
        ctx.lineTo(x, hi ? top : bot);
        hi = !hi;
        ctx.lineTo(x, hi ? top : bot);
        ctx.lineTo(nx, hi ? top : bot);
        x = nx;
      }
      break;
    }
    case 'digital':
      poly([[2, bot], [w * 0.35, bot], [w * 0.35, top], [w * 0.75, top], [w * 0.75, bot], [w - 2, bot]]);
      break;
    case 'bus': {
      const a = w * 0.45, d = 3;
      poly([[2, top], [a - d, top], [a + d, bot], [w - 2, bot]]);
      poly([[2, bot], [a - d, bot], [a + d, top], [w - 2, top]]);
      break;
    }
    case 'sine': case 'triangle': case 'sawtooth': case 'settle': {
      const pts = [];
      for (let i = 0; i <= 40; i++) {
        const u = i / 40;
        let v;
        if (kind === 'sine') v = Math.sin(u * 4 * Math.PI);
        else if (kind === 'triangle') { const f = (u * 2) % 1; v = f < 0.5 ? 4 * f - 1 : 3 - 4 * f; }
        else if (kind === 'sawtooth') v = 2 * ((u * 2) % 1) - 1;
        else v = u < 0.15 ? -0.8 : 0.5 - 1.3 * Math.exp(-(u - 0.15) * 6) * Math.cos((u - 0.15) * 18);
        pts.push([2 + (w - 4) * u, mid - (v * (bot - top)) / 2]);
      }
      poly(pts);
      break;
    }
    case 'freehand':
      ctx.moveTo(2, bot);
      ctx.bezierCurveTo(w * 0.4, bot + 2, w * 0.5, top - 4, w - 2, top + 2);
      ctx.stroke();
      for (const [x, y] of [[2, bot], [w / 2, mid], [w - 2, top + 2]]) {
        ctx.beginPath();
        ctx.arc(x, y, 1.8, 0, 2 * Math.PI);
        ctx.fill();
      }
      return;
    case 'cursor':
      ctx.save();
      ctx.strokeStyle = dim;
      ctx.lineWidth = 1.2;
      ctx.lineCap = 'butt';
      ctx.lineJoin = 'miter';
      poly([[3, bot], [w / 2 - 4, bot], [w / 2 - 4, top], [w - 3, top]]);
      ctx.stroke();
      ctx.restore();
      ctx.beginPath();
      ctx.setLineDash([3, 2.5]);
      ctx.moveTo(w / 2, 3);
      ctx.lineTo(w / 2, hh - 3);
      break;
    case 'text':
      ctx.font = '500 14px system-ui, "Noto Sans", sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('Aa', w / 2, mid);
      return;
    case 'arrow':
      ctx.moveTo(4, hh - 6);
      ctx.lineTo(w - 8, 8);
      ctx.stroke();
      filled([[w - 4, 4], [w - 12, 7], [w - 7, 12]]);
      return;
    case 'dimension':
      ctx.moveTo(6, mid); ctx.lineTo(w - 6, mid);
      ctx.moveTo(3, mid - 6); ctx.lineTo(3, mid + 6);
      ctx.moveTo(w - 3, mid - 6); ctx.lineTo(w - 3, mid + 6);
      ctx.stroke();
      for (const [x, d] of [[3, 1], [w - 3, -1]]) filled([[x, mid], [x + 6 * d, mid - 3], [x + 6 * d, mid + 3]]);
      return;
    default:
      throw new Error(`unknown waveform glyph "${kind}"`);
  }
  ctx.stroke();
}

/** The "add signal" rows: title, glyph, key and how the new signal is set up. */
const ADD_ROWS = [
  ['Clock', 'clock', '1', 'clock', null],
  ['Digital', 'digital', '2', 'digital', null],
  ['Bus / Data', 'bus', '3', 'bus', null],
  ['Sine', 'sine', '4', 'analog', null],
  ['Triangle', 'triangle', null, 'analog', (s) => ({ ...s, shape: 'triangle', period: 4 })],
  ['Sawtooth', 'sawtooth', null, 'analog', (s) => ({ ...s, shape: 'sawtooth', period: 4 })],
  ['Settling', 'settle', null, 'analog', (s) => ({ ...s, shape: 'settle', name: 'V_{ctrl}', period: 4 })],
  ['Freehand', 'freehand', null, 'analog', (s) => ({
    ...s, shape: 'points', points: [W.wavePoint(0, 0.2), W.wavePoint(4, 0.2), W.wavePoint(8, 0.8), W.wavePoint(16, 0.8)],
  })],
];

/** Fills the sidebar of a waveform tab (Swift `WavePalette`); `panel` is the Sidebar (sections, rows). */
export function waveSidebar(app, model, container, panel) {
  const theme = themeById(app.theme);
  const glyph = (kind) => {
    const c = h('canvas', { className: 'symbol-icon' });
    drawWaveGlyph(c, kind, theme.fg, theme.dimFG);
    return c;
  };
  const store = 'collapsedWaveSections';
  panel.section(container, 'Tools', () => {
    for (const [id, kind] of [['select', null], ['cursor', 'cursor'], ['text', 'text'], ['arrow', 'arrow'], ['dimension', 'dimension']]) {
      const t = WAVE_TOOLS[id];
      panel.row(container, t.title, t.key, kind ? glyph(kind) : icon('select', 16), () => app.waveTool === id,
        () => app.setWaveTool(app.waveTool === id ? 'select' : id));
    }
  }, store);
  panel.section(container, 'Add Signal', () => {
    for (const [title, kind, key, signalKind, configure] of ADD_ROWS) {
      panel.row(container, title, key, glyph(kind), null, () => WM.addSignal(model, signalKind, configure));
    }
  }, store);
}

// MARK: - Properties

/** Layout key of the waveform Properties panel: it is rebuilt when this changes, refreshed otherwise. */
export function waveInspectorSignature(model) {
  const d = W.asWaveDiagram(model.doc.wave);
  if (!d) return `wave:${model.id}`;
  const sel = model.selection;
  const sigs = d.signals.filter((x) => sel.has(x.id));
  const curs = d.cursors.filter((x) => sel.has(x.id));
  const notes = d.notes.filter((x) => sel.has(x.id));
  const total = sigs.length + curs.length + notes.length;
  if (total === 1 && sigs.length) return `signal:${sigs[0].id}:${sigs[0].kind}:${sigs[0].shape}:${sigs[0].ringing}`;
  if (total === 1 && curs.length) return `cursor:${curs[0].id}`;
  if (total === 1) return `note:${notes[0].id}:${notes[0].kind}`;
  if (total > 1) return `multi:${total}`;
  return `diagram:${model.id}`;
}

/** Fills the Properties panel of a waveform tab (Swift `WaveInspector`); `panel` is the Inspector. */
export function waveInspector(app, model, root, panel) {
  const d = W.asWaveDiagram(model.doc.wave);
  if (!d) return;
  const sel = model.selection;
  const sigs = d.signals.filter((x) => sel.has(x.id));
  const curs = d.cursors.filter((x) => sel.has(x.id));
  const notes = d.notes.filter((x) => sel.has(x.id));
  const total = sigs.length + curs.length + notes.length;
  if (total === 1 && sigs.length) signalPanel(model, sigs[0], root, panel);
  else if (total === 1 && curs.length) cursorPanel(model, curs[0], root, panel);
  else if (total === 1) notePanel(model, notes[0], root, panel);
  else if (total > 1) {
    root.append(h('div', { className: 'inspector-title', text: `${total} items selected` }));
    panel.group(root, 'Arrange', arrangeButtons(model));
  } else {
    diagramPanel(app, model, root, panel);
  }
}

const arrangeButtons = (m) => h('div', { className: 'button-row' },
  button('Duplicate', { icon: 'duplicate', onClick: () => m.duplicate() }),
  button('Delete', { icon: 'trash', onClick: () => m.deleteSelection() }));

/** Live view of one item of the current diagram (the last known copy once it is gone). */
function liveItem(model, list, id, initial) {
  let last = initial;
  return () => {
    const d = W.asWaveDiagram(model.doc.wave);
    const x = d?.[list].find((it) => it.id === id);
    if (x) last = x;
    return last;
  };
}

function signalPanel(m, signal, root, panel) {
  const id = signal.id;
  const cur = liveItem(m, 'signals', id, signal);
  const edit = (key, fn) => WM.updateSignal(m, id, key, fn);
  const bind = (key, code = key) => ({ get: () => cur()[key], set: (v) => edit(code, (s) => ({ ...s, [key]: v })) });
  const num = (label, key, code, step, min, max) => panel.field(label, panel.track(numberBox({ ...bind(key, code), step, min, max })));

  root.append(h('div', { className: 'inspector-title', text: `${W.choiceTitle(W.SIGNAL_KINDS, signal.kind)} Signal` }));
  const name = panel.track(inputBox({ placeholder: 'e.g. CK_{ref}', ...bind('name') }));
  panel.mainField = name;
  panel.group(root, 'Name', name, panel.help(MARKUP_HELP));
  panel.group(root, 'Type', panel.track(segmented(W.SIGNAL_KINDS.map((k) => [k.id, k.title]), {
    get: () => cur().kind,
    set: (k) => edit('kind', (s, len) => W.changeSignalKind(s, k, len)),
  })));

  switch (signal.kind) {
    case 'clock':
      panel.group(root, 'Clock',
        num('Period', 'period', 'period', 0.5, 0.25, 1000),
        panel.field('Duty %', panel.track(numberBox({
          get: () => cur().duty * 100, set: (v) => edit('duty', (s) => ({ ...s, duty: v / 100 })), step: 5, min: 5, max: 95,
        }))),
        num('Delay', 'phase', 'phase', 0.25, -1000, 1000),
        panel.track(checkRow('Inverted (starts low)', bind('inverted', 'inv'))),
        panel.field('Edge arrows', panel.track(segmented(W.EDGE_MARKS.map((k) => [k.id, k.title]), bind('edgeMarks', 'marks')))),
        panel.help('Period and delay are in ticks.'));
      break;
    case 'digital':
      panel.group(root, 'Levels',
        panel.track(inputBox({ placeholder: 'e.g. 0011xx10', mono: true, ...bind('states') })),
        panel.help('One character per tick: 0 low · 1 high · x unknown · z high-Z · . repeat. On the canvas, click a cell to toggle it, drag to paint, Alt-click for unknown, right-click for more.'),
        h('div', { className: 'button-row' },
          button('Invert', { onClick: () => edit('invert', (s, len) => W.invertLevels(s, len)) }),
          button('All low', { onClick: () => edit('clear', (s, len) => W.allLow(s, len)) })));
      break;
    case 'bus':
      panel.group(root, 'Values',
        panel.track(inputBox({ placeholder: 'A, B, C', get: () => W.busValuesText(cur()), set: (v) => edit('values', (s) => W.setBusValuesText(s, v)) })),
        panel.help('Labels for each value, separated by commas, in order. Markup works (D_{0}).'),
        panel.field('Pattern', panel.track(inputBox({ placeholder: '=...=...', mono: true, ...bind('states') }))),
        panel.help('= starts a new value · . holds · x unknown · z high-Z. On the canvas, click a cell to start or merge a value; Alt-click marks it unknown.'));
      break;
    default: {
      const convert = () => button('Convert to freehand points', { icon: 'scribble', onClick: () => edit('convert', (s, len) => W.convertToPoints(s, len)) });
      const rows = [panel.track(dropdown(W.ANALOG_SHAPES.map((k) => [k.id, k.title]), bind('shape')))];
      switch (signal.shape) {
        case 'points': {
          const count = h('div', { className: 'dim' });
          count.refresh = () => { count.textContent = `${cur().points.length} points`; };
          count.refresh();
          rows.push(panel.track(checkRow('Smooth curve', bind('smooth'))), panel.track(count),
            panel.help('Click the row to add a point, drag points to shape the curve, select one and press Delete to remove it. Alt places freely.'),
            button('Clear points', { icon: 'trash', onClick: () => edit('clearpts', (s) => ({ ...s, points: [] })) }));
          break;
        }
        case 'settle':
          rows.push(num('Start', 't0', 't0', 0.5, 0, 1000), num('From', 'v0', 'v0', 0.05, -1, 2), num('To', 'v1', 'v1', 0.05, -1, 2),
            num('Time const.', 'tau', 'tau', 0.25, 0.05, 1000), panel.track(checkRow('Ringing', bind('ringing', 'ring'))));
          if (signal.ringing) rows.push(num('Ring period', 'period', 'period', 0.5, 0.25, 1000));
          rows.push(convert());
          break;
        default:
          rows.push(num('Period', 'period', 'period', 0.5, 0.25, 1000), num('Delay', 'phase', 'phase', 0.25, -1000, 1000),
            num('Amplitude', 'amplitude', 'amp', 0.05, 0, 1), num('Offset', 'offset', 'off', 0.05, -1, 2),
            panel.help('Times in ticks; levels as a fraction of the row height (0 = bottom, 1 = top).'), convert());
          break;
      }
      panel.group(root, 'Shape', ...rows);
      break;
    }
  }

  panel.group(root, 'Style', num('Height', 'heightScale', 'height', 0.5, 0.5, 6), panel.track(checkRow('Dashed line', bind('dashed'))));
  panel.group(root, 'Arrange',
    h('div', { className: 'button-row' },
      button('Up', { icon: 'arrowUp', onClick: () => WM.moveSignal(m, id, -1) }),
      button('Down', { icon: 'arrowDown', onClick: () => WM.moveSignal(m, id, 1) })),
    arrangeButtons(m));
}

function cursorPanel(m, cursor, root, panel) {
  const id = cursor.id;
  const cur = liveItem(m, 'cursors', id, cursor);
  const bind = (key) => ({ get: () => cur()[key], set: (v) => WM.updateCursor(m, id, key === 'labelBelow' ? 'below' : key, (c) => ({ ...c, [key]: v })) });
  root.append(h('div', { className: 'inspector-title', text: 'Vertical Cursor' }));
  const label = panel.track(inputBox({ placeholder: 'e.g. t_1', ...bind('label') }));
  panel.mainField = label;
  panel.group(root, 'Label', label, panel.help(MARKUP_HELP),
    panel.track(segmented([[false, 'Above'], [true, 'Below']], bind('labelBelow'))));
  panel.group(root, 'Position',
    panel.field('Time', panel.track(numberBox({ ...bind('t'), step: 0.5, min: 0, max: 10000 }))),
    panel.track(checkRow('Dashed line', bind('dashed'))),
    panel.help('Drag the line on the canvas (snaps to half ticks, Alt for free) or nudge with ←/→.'),
    arrangeButtons(m));
}

function notePanel(m, note, root, panel) {
  const id = note.id;
  const cur = liveItem(m, 'notes', id, note);
  const bind = (key) => ({ get: () => cur()[key], set: (v) => WM.updateNote(m, id, key, (n) => ({ ...n, [key]: v })) });
  const title = note.kind === 'text' ? 'Text Note' : (note.kind === 'arrow' ? 'Arrow' : 'Dimension');
  root.append(h('div', { className: 'inspector-title', text: title }));
  const text = panel.track(inputBox({ placeholder: note.kind === 'dimension' ? 'e.g. T_{CK}' : 'Text', multiline: true, ...bind('text') }));
  panel.mainField = text;
  panel.group(root, 'Text', text,
    panel.field('Font size', panel.track(numberBox({
      get: () => (cur().fontSize > 0 ? cur().fontSize : m.doc.settings.fontSize),
      set: (v) => WM.updateNote(m, id, 'fs', (n) => ({ ...n, fontSize: v })), step: 1, min: 4, max: 96,
    }))),
    panel.help(MARKUP_HELP));
  if (note.kind !== 'text') {
    panel.group(root, 'Line', panel.track(checkRow('Dashed', bind('dashed'))),
      panel.help(note.kind === 'arrow'
        ? 'The text sits at the tail; drag the square handles to move either end.'
        : 'Drag the handles to change what it measures; it stays horizontal or vertical.'));
  }
  panel.group(root, 'Arrange', arrangeButtons(m));
}

function diagramPanel(app, m, root, panel) {
  const wave = () => W.asWaveDiagram(m.doc.wave);
  const bind = (key, code) => ({ get: () => wave()[key], set: (v) => WM.updateDiagram(m, code, (d) => ({ ...d, [key]: v })) });
  const sbind = (key, code) => ({ get: () => m.doc.settings[key], set: (v) => m.updateSettings(code, (s) => { s[key] = v; }) });
  const num = (label, b, step, min, max) => panel.field(label, panel.track(numberBox({ ...b, step, min, max })));
  root.append(h('div', { className: 'inspector-title', text: 'Waveform' }));
  panel.group(root, 'Time',
    num('Ticks', { get: () => wave().length, set: (v) => WM.updateDiagram(m, 'len', (d) => ({ ...d, length: Math.max(1, rounded(v)) })) }, 1, 1, 512),
    num('Tick width', bind('tickWidth', 'tw'), 2, 4, 200),
    num('Edge slope', bind('slew', 'slew'), 0.05, 0, 0.45),
    panel.help('Edge slope is the rise/fall time as a fraction of a tick (0 = vertical edges).'),
    panel.field('Axis', panel.track(dropdown(W.WAVE_AXES.map((k) => [k.id, k.title]), bind('axis', 'axis')))),
    panel.track(checkRow('Show tick lines while editing', bind('showTicks', 'ticks'))));
  panel.group(root, 'Rows',
    num('Row height', bind('rowHeight', 'rh'), 2, 6, 200),
    num('Row gap', bind('rowGap', 'gap'), 2, 0, 200));
  panel.group(root, 'Lines & Labels',
    num('Line width', sbind('lineWidth', 'lw'), 0.25, 0.25, 6),
    panel.field('Font', panel.track(dropdown(app.fonts.map((f) => [f, f]), {
      get: () => m.doc.settings.fontFamily,
      set: (v) => {
        m.updateSettings('font', (s) => { s.fontFamily = v; });
        app.ensureFont(v).catch((e) => console.error(`font ${v}: ${e.message}`));
      },
    }))),
    num('Size', sbind('fontSize', 'fs'), 1, 4, 72),
    panel.track(checkRow('Italic labels', sbind('italic', 'italic'))));
  panel.group(root, 'Shortcuts', h('div', { className: 'shortcuts' },
    ...SHORTCUTS.map(([k, v]) => h('div', { className: 'shortcut' }, h('span', { className: 'key', text: k }), h('span', { className: 'what', text: v })))));
}
