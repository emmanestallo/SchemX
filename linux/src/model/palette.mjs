// Component palette and editing tools. Pure module.

import { makeElement, namePrefix, nextName, GATE_TYPES, gateTitle } from './document.mjs';

/** Tools: {type: 'select'} | {type: 'wire'} | {type: 'diagWire'} | {type: 'place', id}. */
export const Tool = {
  select: Object.freeze({ type: 'select' }),
  wire: Object.freeze({ type: 'wire' }),
  diagWire: Object.freeze({ type: 'diagWire' }),
  place: (id) => ({ type: 'place', id }),
};

export function toolTitle(t) {
  switch (t.type) {
    case 'select': return 'Select';
    case 'wire': return 'Wire';
    case 'diagWire': return 'Diagonal Wire';
    default: return paletteItem(t.id)?.title ?? 'Place';
  }
}

export const toolIsWire = (t) => t.type === 'wire' || t.type === 'diagWire';
export const toolsEqual = (a, b) => a.type === b.type && (a.type !== 'place' || a.id === b.id);

/**
 * Palette entry `{id, title, kind, key, plate, setup}`; `setup(e)` adjusts variants that share a
 * kind (e.g. gate types) by mutating the new element.
 */
function item(id, title, kind, key, { plate = 'flat', setup = null } = {}) {
  return { id, title, kind, key, plate, setup };
}

/** A new element for palette item `it` placed at `p` in `doc`. */
export function makePaletteElement(it, doc, p, rot = 0, flip = false) {
  const e = makeElement(it.kind);
  e.plate = it.plate === 'flat' ? 'flat' : doc.settings.bottomPlate;
  e.pos = p;
  e.rot = rot;
  e.flip = flip;
  if (namePrefix(it.kind) != null) e.name = nextName(doc, it.kind);
  if (it.setup) it.setup(e);
  return e;
}

export const PALETTE_SECTIONS = [
  { title: 'Transistors', items: [
    item('nmos', 'NMOS', 'nmos', 'n'),
    item('pmos', 'PMOS', 'pmos', 'p'),
    item('npn', 'NPN', 'npn', null),
    item('pnp', 'PNP', 'pnp', null),
  ] },
  { title: 'Passives', items: [
    item('resistor', 'Resistor', 'resistor', 'r'),
    item('capacitor', 'Capacitor', 'capacitor', 'c'),
    item('capbottom', 'Capacitor (bottom plate)', 'capacitor', 'b', { plate: 'curved' }),
    item('varactor', 'Varactor', 'varactor', null),
    item('inductor', 'Inductor', 'inductor', 'l'),
    item('inductorct', 'Inductor (center tap)', 'inductorCT', null),
    item('coupled', 'Coupled Inductors', 'coupledInductors', null),
    item('transformer', 'Transformer (with core)', 'coupledInductors', null, { setup: (e) => { e.core = true; } }),
    item('crystal', 'Crystal', 'crystal', null),
    item('diode', 'Diode', 'diode', null),
  ] },
  { title: 'Sources', items: [
    item('vsource', 'Voltage Source', 'vsource', 'v'),
    item('isource', 'Current Source', 'isource', 'i'),
    item('vac', 'AC Source', 'vac', null),
    item('battery', 'DC Source (Battery)', 'battery', null),
    item('vcvs', 'Dependent V Source', 'vcvs', null),
    item('vccs', 'Dependent I Source', 'vccs', null),
  ] },
  { title: 'Pins & Supplies', items: [
    item('pinin', 'Input Pin', 'pinIn', '1'),
    item('pinout', 'Output Pin', 'pinOut', '2'),
    item('pininout', 'Inout Pin', 'pinInOut', '3'),
    item('ground', 'GND', 'ground', 'g'),
    item('vdd', 'VDD', 'vdd', 'h'),
    item('terminal', 'Terminal', 'terminal', 'o'),
    item('port', 'RF Port', 'port', null),
    item('dot', 'Junction Dot', 'dot', 'j'),
    item('switch', 'Switch', 'sw', 's'),
  ] },
  { title: 'Block Diagram', items: [
    item('block', 'Block', 'block', 'k'),
    item('amplifier', 'Amplifier', 'amplifier', 'a'),
    item('opamp', 'Op-Amp', 'opamp', 'u'),
    item('opampdiff', 'Fully Diff. Op-Amp', 'opampDiff', null),
    item('comparator', 'Comparator', 'comparator', null),
    item('comparatorclk', 'Clocked Comparator', 'comparator', null, { setup: (e) => { e.clocked = true; } }),
    item('summer', 'Summer', 'summer', 'm'),
    item('mixer', 'Mixer', 'mixer', null),
    item('gm', 'Transconductor (g_m)', 'gm', null),
    item('oscillator', 'Oscillator', 'oscillator', null),
    item('pulser', 'Pulser', 'pulser', null),
    item('adc', 'ADC', 'adc', null),
    item('dac', 'DAC', 'dac', null),
    item('text', 'Text', 'text', 't'),
    item('frame', 'Dashed Box', 'frame', 'e'),
    item('currentarrow', 'Current Arrow', 'currentArrow', null),
    item('currentarrowbent', 'Current Arrow (90° bend)', 'currentArrow', null, { setup: (e) => { e.bent = true; } }),
    item('voltagemarker', 'Voltage Marker (+ / −)', 'voltageMarker', null),
  ] },
  { title: 'Digital', items: [
    item('dff', 'D Flip-Flop', 'dff', null),
    item('dffreset', 'D Flip-Flop (reset)', 'dff', null, { setup: (e) => { e.hasReset = true; } }),
    item('srlatch', 'SR Latch', 'srLatch', null),
    item('mux', 'MUX', 'mux', null),
    item('demux', 'DEMUX', 'demux', null),
    item('accumulator', 'Accumulator', 'accumulator', null),
    ...GATE_TYPES.map((g) => item('gate-' + g, g === 'buffer' ? 'Buffer' : `${gateTitle(g)} Gate`, 'gate', null,
      { setup: (e) => { e.gate = g; } })),
  ] },
];

export const PALETTE_ITEMS = PALETTE_SECTIONS.flatMap((s) => s.items);

export function paletteItem(id) {
  return PALETTE_ITEMS.find((x) => x.id === id) ?? null;
}

export function paletteItemForKey(k) {
  return PALETTE_ITEMS.find((x) => x.key === k) ?? null;
}

export const Palette = { sections: PALETTE_SECTIONS, all: PALETTE_ITEMS, item: paletteItem, itemForKey: paletteItemForKey, makeElement: makePaletteElement };
