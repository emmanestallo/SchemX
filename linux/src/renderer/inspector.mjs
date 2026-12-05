// The Properties panel (port of InspectorView): fields of the selected part, wire or selection,
// or the drawing settings when nothing is selected. The panel is rebuilt only when its layout
// changes (other selection, a switch that adds or removes fields); otherwise its controls are
// refreshed in place, so typing in a field never loses focus. A document view may supply its own
// panels (the waveform tab) with the building blocks below.

import { P, GRID, isClose } from '../model/geometry.mjs';
import {
  elementIndex, wireIndex, kindDisplayName, kindHasText, gateTitle, gateSingleInput, StyleDefaults,
  MOS_STYLES, RESISTOR_STYLES, INDUCTOR_STYLES, CAP_STYLES, PLATE_STYLES,
} from '../model/document.mjs';
import { elementPins } from '../model/symbols.mjs';
import * as Ops from '../model/ops.mjs';
import { h, button, inputBox, numberBox, checkRow, segmented, dropdown } from './dom.mjs';

const SHORTCUTS = [
  ['W / D', 'Wire / diagonal wire'],
  ['N P R C B L', 'NMOS PMOS R C C-bottom L'],
  ['V I G H', 'V-src I-src ground VDD'],
  ['K A U M T', 'block amp op-amp sum text'],
  ['E / Ctrl+G', 'Dashed box / enclose selection'],
  ['1 2 3', 'Input / output / inout pin'],
  ['Space', 'Rotate (wire: flip bend)'],
  ['X / Y', 'Mirror horiz. / vert.'],
  ['Arrows', 'Nudge (Shift ×5, Alt half)'],
  ['Alt drag', 'Half-grid snap'],
  ['Ctrl+C', 'Copy (also as image)'],
  ['Ctrl+Shift+C', 'Copy drawing as image'],
  ['Ctrl+E', 'Export PNG/JPG/SVG/PDF'],
  ['F / Ctrl+0', 'Zoom to fit'],
];

const MARKUP_HELP = 'V_{DD} subscript · x^2 superscript · \\phi, \\omega, \\Delta Greek · \\bar{\\phi}_1 overline';

function valuePlaceholder(k) {
  switch (k) {
    case 'nmos': case 'pmos': return 'e.g. W/L = 10/0.18';
    case 'frame': return 'Optional';
    case 'resistor': return 'e.g. 1 kΩ';
    case 'capacitor': case 'varactor': return 'e.g. 1 pF';
    case 'inductor': case 'inductorCT': return 'e.g. 2 nH';
    case 'vsource': case 'vac': case 'battery': return 'e.g. 1.2 V';
    case 'isource': case 'currentArrow': return 'e.g. 100 μA';
    case 'crystal': return 'e.g. 25 MHz';
    case 'coupledInductors': return 'e.g. k = 0.8';
    case 'port': return 'e.g. 50 Ω';
    default: return 'Optional';
  }
}

const pinsEqual = (a, b) => a.length === b.length && a.every((p, i) => isClose(p, b[i]));

export class Inspector {
  constructor(app, container) {
    this.app = app;
    this.container = container;
    this.signature = null;
    this.refreshers = [];
    this.mainField = null;
  }

  /** Re-syncs the panel with the active document. */
  render() {
    const m = this.app.active;
    const sig = m ? this.layoutSignature(m) : 'none';
    if (sig !== this.signature) {
      this.signature = sig;
      this.build(m);
    } else {
      for (const r of this.refreshers) r();
    }
    this.applyFocusRequest();
  }

  /** Focuses the main field when a double-click, Enter or the text tool asked for it. */
  applyFocusRequest() {
    const app = this.app;
    const m = app.active;
    if (!m || app.focusToken <= app.focusHandled || m.selection.size !== 1 || !this.mainField) return;
    app.focusHandled = app.focusToken;
    this.mainField.focus();
    this.mainField.select();
  }

  layoutSignature(m) {
    if (m.doc.wave) return this.app.view?.inspectorSignature?.(m) ?? `wave:${m.id}`;
    const els = m.selectedElements, wires = m.selectedWires;
    if (els.length === 1 && wires.length === 0) {
      const e = els[0];
      const flags = [e.kind, e.gate, e.differential, e.bent, e.labelOffset.x !== 0 || e.labelOffset.y !== 0];
      return `el:${e.id}:${JSON.stringify(flags)}`;
    }
    if (wires.length === 1 && els.length === 0) return `wire:${wires[0].id}`;
    if (els.length || wires.length) return `multi:${els.length}:${wires.length}`;
    return `doc:${m.id}`;
  }

  build(m) {
    this.refreshers = [];
    this.mainField = null;
    const body = h('div', { className: 'inspector-body' });
    if (m) {
      const view = this.app.view;
      if (view?.inspector && view.inspector(body, this)) {
        // the document view supplied its own panel
      } else {
        const els = m.selectedElements, wires = m.selectedWires;
        if (els.length === 1 && wires.length === 0) this.elementPanel(body, m, els[0]);
        else if (wires.length === 1 && els.length === 0) this.wirePanel(body, m, wires[0]);
        else if (els.length || wires.length) this.multiPanel(body, m, els, wires);
        else this.documentPanel(body, m);
      }
    }
    this.container.replaceChildren(body);
  }

  // MARK: Building blocks

  track(el) {
    if (el.refresh) this.refreshers.push(el.refresh);
    return el;
  }

  group(parent, title, ...children) {
    parent.append(h('div', { className: 'inspector-group' }, h('div', { className: 'group-title', text: title.toUpperCase() }), ...children));
  }

  field(label, control) {
    return h('div', { className: 'field-row' }, h('span', { className: 'field-label', text: label }), control);
  }

  help(text) {
    return h('div', { className: 'help-text', text });
  }

  transformButtons(m) {
    return h('div', { className: 'button-row' },
      button('Rotate', { icon: 'rotate', help: 'Rotate 90° (Space)', onClick: () => m.rotateSelection() }),
      button('', { icon: 'mirrorH', help: 'Mirror horizontally (X)', className: 'narrow', onClick: () => m.mirrorSelection(true) }),
      button('', { icon: 'mirrorV', help: 'Mirror vertically (Y)', className: 'narrow', onClick: () => m.mirrorSelection(false) }));
  }

  // MARK: Element

  elementPanel(root, m, element) {
    const id = element.id;
    const k = element.kind;
    let last = element;
    const current = () => {
      const i = elementIndex(m.doc, id);
      if (i >= 0) last = m.doc.elements[i];
      return last;
    };
    // Edits that move pins (block size, gate type, …) take wires and dots along; the rest edit in place.
    const edit = (key, fn) => {
      const i = elementIndex(m.doc, id);
      if (i < 0) return;
      const old = m.doc.elements[i];
      const ne = { ...old };
      fn(ne);
      const s = m.doc.settings;
      if (pinsEqual(elementPins(old, s), elementPins(ne, s))) m.updateElement(id, key, fn);
      else m.reshapeElement(id, key, fn);
    };
    const bind = (key, codingKey = key) => ({ get: () => current()[key], set: (v) => edit(codingKey, (e) => { e[key] = v; }) });

    const e0 = current();
    const title = k === 'gate' ? (e0.gate === 'buffer' ? 'Buffer' : `${gateTitle(e0.gate)} Gate`) : kindDisplayName(k);
    root.append(h('div', { className: 'inspector-title', text: title }));

    if (kindHasText(k)) {
      const text = this.track(inputBox({ placeholder: 'Text', multiline: true, ...bind('text') }));
      this.mainField = text;
      this.group(root, 'Text', text,
        this.field('Font size', this.track(numberBox({
          get: () => (current().fontSize > 0 ? current().fontSize : m.doc.settings.fontSize),
          set: (v) => edit('fontSize', (e) => { e.fontSize = v; }), step: 1, min: 4, max: 96,
        }))),
        this.help(MARKUP_HELP));
    }

    if (k !== 'text' && k !== 'dot') {
      const placeholder = kindHasText(k) ? 'e.g. M_1' : (k === 'frame' ? 'e.g. On-chip' : (k === 'currentArrow' ? 'e.g. I_D' : 'e.g. M_1'));
      const name = this.track(inputBox({ placeholder, ...bind('name') }));
      if (!kindHasText(k)) this.mainField = name;
      const children = [
        this.field('Name', name),
        this.field('Value', this.track(inputBox({ placeholder: valuePlaceholder(k), ...bind('value') }))),
        h('div', { className: 'check-pair' }, this.track(checkRow('Show name', bind('showName'))), this.track(checkRow('Show value', bind('showValue')))),
      ];
      if (e0.labelOffset.x !== 0 || e0.labelOffset.y !== 0) {
        children.push(button('Reset label position', { icon: 'reset', onClick: () => edit('labelOffset', (e) => { e.labelOffset = P(0, 0); }) }));
      }
      if (!kindHasText(k)) children.push(this.help(MARKUP_HELP));
      this.group(root, 'Label', ...children);
    }

    this.specific(root, m, e0, bind, current);

    const pos = (axis) => ({
      get: () => (axis === 0 ? current().pos.x : current().pos.y),
      set: (v) => {
        const i = elementIndex(m.doc, id);
        if (i < 0) return;
        const old = m.doc.elements[i].pos;
        const d = axis === 0 ? P(v - old.x, 0) : P(0, v - old.y);
        m.mutate(`${id}-pos`, (doc) => Ops.move(doc, new Set([id]), d));
      },
    });
    const placement = [
      h('div', { className: 'xy-row' }, h('span', { className: 'dim', text: 'X' }), this.track(numberBox({ ...pos(0), step: GRID })),
        h('span', { className: 'dim', text: 'Y' }), this.track(numberBox({ ...pos(1), step: GRID }))),
      this.transformButtons(m),
      h('div', { className: 'button-row' },
        button('Duplicate', { icon: 'duplicate', onClick: () => m.duplicate() }),
        button('Delete', { icon: 'trash', onClick: () => m.deleteSelection() })),
    ];
    if (k !== 'frame') placement.push(button('Enclose in dashed box  (Ctrl+G)', { icon: 'dashedBox', onClick: () => m.encloseSelection() }));
    this.group(root, 'Placement', ...placement);
  }

  specific(root, m, e, bind, current) {
    const size = (stepW, maxW, labels = ['W', 'H'], both = true) => h('div', { className: 'xy-row' },
      h('span', { className: 'dim', text: labels[0] }), this.track(numberBox({ ...bind('width'), step: stepW, min: 20, max: maxW })),
      ...(both ? [h('span', { className: 'dim', text: labels[1] }), this.track(numberBox({ ...bind('height'), step: stepW, min: 20, max: maxW }))] : []));
    switch (e.kind) {
      case 'capacitor':
        this.group(root, 'Bottom plate', this.track(segmented(PLATE_STYLES.map((p) => [p.id, p.title]), bind('plate'))),
          this.help('The curved or thick plate marks the bottom plate. Mirror (Y) to put it on the other side.'));
        break;
      case 'block':
        this.group(root, 'Size', size(2 * GRID, 2000), this.track(checkRow('Dashed outline', bind('dashed'))));
        break;
      case 'frame':
        this.group(root, 'Box', size(GRID, 4000),
          this.track(checkRow('Dashed outline', bind('dashed'))),
          this.track(checkRow('Rounded corners', bind('rounded'))),
          this.field('Title', this.track(segmented([[false, 'Inside'], [true, 'Above']], bind('labelAbove')))),
          this.help("The name is the box's title, at the top-left corner. Drag the corner handle to resize; click the outline to select."));
        break;
      case 'gm': {
        const rows = [this.track(checkRow('Differential inputs and outputs', bind('differential')))];
        if (e.differential) rows.push(this.track(checkRow('Swap + / − signs', bind('swapInputs', 'swap'))));
        rows.push(this.help('Switching to differential changes the pins, so reconnect its wires afterwards.'));
        this.group(root, 'Transconductor', ...rows);
        break;
      }
      case 'gate': {
        const rows = [
          this.track(segmented([['and', 'AND'], ['nand', 'NAND'], ['or', 'OR'], ['nor', 'NOR']], bind('gate'))),
          this.track(segmented([['xor', 'XOR'], ['xnor', 'XNOR'], ['not', 'NOT'], ['buffer', 'BUF']], bind('gate'))),
        ];
        if (!gateSingleInput(e.gate)) rows.push(this.field('Inputs', this.track(segmented([[2, '2'], [3, '3']], bind('inputs')))));
        this.group(root, 'Gate', ...rows);
        break;
      }
      case 'dff': case 'srLatch':
        if (e.kind === 'dff') {
          this.group(root, 'Set / Reset',
            h('div', { className: 'check-pair' }, this.track(checkRow('Reset (bottom)', bind('hasReset'))), this.track(checkRow('Set (top)', bind('hasSet')))),
            this.track(checkRow('Active-low (bubbles)', bind('activeLow'))));
        } else {
          this.group(root, 'Inputs', this.track(checkRow('Active-low S / R (bubbles)', bind('activeLow'))));
        }
        this.group(root, 'Outputs',
          h('div', { className: 'check-pair' }, this.track(checkRow('Show Q', bind('showQ'))), this.track(checkRow('Show Q̄', bind('showQbar')))),
          this.help('A hidden output loses its lead and pin; wires attached to it stay where they are.'));
        break;
      case 'voltageMarker':
        this.group(root, 'Marker',
          this.field('Span', this.track(numberBox({ ...bind('height'), step: 2 * GRID, min: 20, max: 2000 }))),
          this.track(checkRow('Swap + / −', bind('swapInputs', 'swap'))),
          this.help('Place it beside a part or between two nodes; it never connects to wires. Rotate (Space) for a horizontal marker, drag its handle to change the span, drag the label to move it.'));
        break;
      case 'coupledInductors':
        this.group(root, 'Coupling',
          this.field('Dots', this.track(segmented([[0, 'None'], [1, 'Same side'], [2, 'Opposite']], bind('dots')))),
          this.track(checkRow('Core lines (transformer)', bind('core'))),
          this.help("Primary on the left, secondary on the right. Put the coupling (e.g. k = 0.8) in the name or value. Coils follow the drawing's inductor style."));
        break;
      case 'comparator':
        this.group(root, 'Comparator',
          this.track(checkRow('Swap + / − signs', bind('swapInputs', 'swap'))),
          this.track(checkRow('Clock input (bottom)', bind('clocked'))),
          this.track(checkRow('Hysteresis mark', bind('hysteresis'))));
        break;
      case 'port':
        this.group(root, 'Port', this.track(checkRow('Grounded', bind('grounded'))),
          this.help('Put the port number in the text and the impedance in the value (shown by default). Turn off Grounded for a two-terminal port.'));
        break;
      case 'currentArrow':
        this.group(root, 'Arrow',
          this.track(segmented([[false, 'Straight'], [true, '90° bend']], bind('bent'))),
          size(2 * GRID, 2000, [e.bent ? 'Leg 1' : 'Length', 'Leg 2'], e.bent),
          this.help('Marks current direction; it never connects to wires. Rotate (Space) and mirror (X / Y) to point it any way, or drag its handle to resize.'));
        break;
      case 'mux': case 'demux': {
        const b = bind('inputs');
        this.group(root, e.kind === 'mux' ? 'Inputs' : 'Outputs',
          this.track(segmented([[2, '2'], [4, '4'], [8, '8']], { get: () => { const n = current().inputs; return n >= 8 ? 8 : (n >= 4 ? 4 : 2); }, set: b.set })),
          this.help(e.kind === 'mux'
            ? 'Data inputs on the left, output on the right, select at the bottom. Changing the count moves the pins, so reconnect its wires afterwards.'
            : 'Input on the left, data outputs on the right, select at the bottom. Changing the count moves the pins, so reconnect its wires afterwards.'));
        break;
      }
      case 'accumulator':
        this.group(root, 'Pins', this.help('Two inputs on the left (operand and feedback), output on the right, clock at the bottom. Edit the text to relabel it (e.g. Σ or NCO).'));
        break;
      case 'adc': case 'dac':
        this.group(root, 'Pins', this.help('Input on the left, output on the right, clock at the bottom. Edit the text to rename it (e.g. SAR ADC).'));
        break;
      case 'opamp': case 'opampDiff':
        this.group(root, 'Inputs', this.track(checkRow('Swap + / − signs', bind('swapInputs', 'swap'))));
        break;
      case 'summer':
        this.group(root, 'Symbol', this.track(segmented([['+', '+'], ['Σ', 'Σ'], ['', 'None']], bind('mark'))));
        break;
      case 'isource': case 'vccs':
        this.group(root, 'Direction', this.help('Mirror vertically (Y) to reverse the arrow.'));
        break;
      default:
        break;
    }
  }

  // MARK: Wire

  wirePanel(root, m, wire) {
    const id = wire.id;
    const bind = (key) => ({
      get: () => { const i = wireIndex(m.doc, id); return i >= 0 ? m.doc.wires[i][key] : false; },
      set: (v) => m.updateWire(id, key, (w) => { w[key] = v; }),
    });
    const count = h('div', { className: 'dim' });
    count.refresh = () => {
      const i = wireIndex(m.doc, id);
      const n = i >= 0 ? m.doc.wires[i].points.length : 0;
      count.textContent = `${n} points · ${Math.max(0, n - 1)} segments`;
    };
    count.refresh();
    root.append(h('div', { className: 'inspector-title', text: 'Wire' }));
    this.group(root, 'Style',
      this.track(checkRow('Arrow at end', bind('arrowEnd'))),
      this.track(checkRow('Arrow at start', bind('arrowStart'))),
      this.track(checkRow('Dashed', bind('dashed'))));
    this.group(root, 'Shape', this.track(count),
      this.help('Drag a segment to slide it; connected ends stay attached. Drag the square handles to move corners or ends (Shift = 45°).'),
      h('div', { className: 'button-row' },
        button('Reverse', { icon: 'swap', onClick: () => m.updateWire(id, 'reverse', (w) => { w.points = w.points.slice().reverse(); }) }),
        button('Delete', { icon: 'trash', onClick: () => m.deleteSelection() })),
      this.transformButtons(m));
  }

  // MARK: Multiple

  multiPanel(root, m, els, wires) {
    root.append(h('div', { className: 'inspector-title', text: `${els.length + wires.length} items selected` }));
    this.group(root, 'Arrange',
      button('Enclose in dashed box  (Ctrl+G)', { icon: 'dashedBox', onClick: () => m.encloseSelection() }),
      this.transformButtons(m),
      h('div', { className: 'button-row' },
        button('Duplicate', { icon: 'duplicate', onClick: () => m.duplicate() }),
        button('Delete', { icon: 'trash', onClick: () => m.deleteSelection() })));
    if (els.length) {
      this.group(root, 'Labels', h('div', { className: 'button-row' },
        button('Show names', { onClick: () => m.updateSelected('showName', { elements: (e) => { e.showName = true; } }) }),
        button('Hide names', { onClick: () => m.updateSelected('showName', { elements: (e) => { e.showName = false; } }) })));
    }
    if (wires.length) {
      this.group(root, 'Wires',
        h('div', { className: 'button-row' },
          button('Solid', { onClick: () => m.updateSelected('dashed', { wires: (w) => { w.dashed = false; } }) }),
          button('Dashed', { onClick: () => m.updateSelected('dashed', { wires: (w) => { w.dashed = true; } }) })),
        h('div', { className: 'button-row' },
          button('Add arrows', { onClick: () => m.updateSelected('arrowEnd', { wires: (w) => { w.arrowEnd = true; } }) }),
          button('No arrows', { onClick: () => m.updateSelected('arrowEnd', { wires: (w) => { w.arrowEnd = false; w.arrowStart = false; } }) })));
    }
  }

  // MARK: Drawing settings

  documentPanel(root, m) {
    const bind = (key, codingKey) => ({ get: () => m.doc.settings[key], set: (v) => m.updateSettings(codingKey, (s) => { s[key] = v; }) });
    const opts = (list) => list.map((x) => [x.id, x.title]);
    root.append(h('div', { className: 'inspector-title', text: 'Drawing' }));
    this.group(root, 'Lines',
      this.field('Line width', this.track(numberBox({ ...bind('lineWidth', 'lw'), step: 0.25, min: 0.25, max: 6 }))),
      this.field('Dot radius', this.track(numberBox({ ...bind('dotRadius', 'dot'), step: 0.25, min: 0.5, max: 8 }))),
      this.track(checkRow('Hop where wires cross', bind('wireJumps', 'jumps'))));
    const fonts = this.app.fonts.map((f) => [f, f]);
    this.group(root, 'Labels',
      this.field('Font', this.track(dropdown(fonts, {
        get: () => m.doc.settings.fontFamily,
        set: (v) => {
          m.updateSettings('font', (s) => { s.fontFamily = v; });
          this.app.ensureFont(v).catch((e) => console.error(`font ${v}: ${e.message}`));
        },
      }))),
      this.field('Size', this.track(numberBox({ ...bind('fontSize', 'fs'), step: 1, min: 4, max: 72 }))),
      this.track(checkRow('Italic labels', bind('italic', 'italic'))));
    this.group(root, 'Symbols',
      this.field('MOSFET', this.track(dropdown(opts(MOS_STYLES), bind('mosStyle', 'mos')))),
      this.field('MOS weight', this.track(numberBox({ ...bind('mosWeight', 'mosw'), step: 0.25, min: 0.5, max: 3 }))),
      this.field('Resistor', this.track(dropdown(opts(RESISTOR_STYLES), bind('resistorStyle', 'res')))),
      this.field('Inductor', this.track(dropdown(opts(INDUCTOR_STYLES), bind('inductorStyle', 'ind')))),
      this.field('Capacitor', this.track(dropdown(opts(CAP_STYLES), bind('capStyle', 'cap')))),
      this.field('Bottom plate', this.track(segmented([['curved', 'Curved'], ['thick', 'Thick bar']], bind('bottomPlate', 'bp')))),
      this.help('Applies to this whole drawing; wiring is unaffected. Bottom plate sets what the B tool places.'),
      button('Use these styles for new drawings', { icon: 'seal', onClick: () => StyleDefaults.save(m.doc.settings) }));
    this.group(root, 'Shortcuts', h('div', { className: 'shortcuts' },
      ...SHORTCUTS.map(([k, v]) => h('div', { className: 'shortcut' }, h('span', { className: 'key', text: k }), h('span', { className: 'what', text: v })))));
  }
}
