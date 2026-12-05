// Symbol geometry, wires, hops, connectivity / junction dots, the scene list and the
// Canvas-2D renderer. Pure module.
//
// DrawItems are plain objects in y-down drawing units:
//   {type: 'stroke', path: Path, width, dashed} | {type: 'fill', path} |
//   {type: 'fillBG', path}  (filled with the background colour, e.g. inside an open terminal) |
//   {type: 'text', item: TextItem}

import {
  GRID, P, ZERO, add, sub, mul, length, normalized, isClose, cleaned, pointKey, isInterior, segmentsIntersect,
  applyAffine, R, unionRect, insetRect, minX, minY, Path, linesPath, ellipsePath,
} from './geometry.mjs';
import { elementTransform, capPlate, gateSingleInput, gateInverted } from './document.mjs';
import { layout as layoutText, textItem, draw as drawText } from './textengine.mjs';

export const stroke = (path, width, dashed = false) => ({ type: 'stroke', path, width, dashed });
export const fill = (path) => ({ type: 'fill', path });
export const fillBG = (path) => ({ type: 'fillBG', path });
export const textDraw = (item) => ({ type: 'text', item });

/** A DrawItem moved by an affine transform; text keeps its upright orientation (only its anchor moves). */
export function applyItem(it, t) {
  switch (it.type) {
    case 'text': return { type: 'text', item: { ...it.item, anchor: applyAffine(it.item.anchor, t) } };
    default: return { ...it, path: it.path.transformed(t) };
  }
}

// MARK: - Symbol builder

/** Collects a symbol's primitives in local coordinates. */
class SymbolBuilder {
  constructor(lw) {
    this.items = [];
    /** [sign: 'plus'|'minus', centre, size] */
    this.signs = [];
    this.pins = [];
    this.label = null;
    this.lw = lw;
  }

  line(...pts) { this.poly(pts); }
  lineW(w, ...pts) { this.poly(pts, { w }); }

  poly(pts, { closed = false, w = 1, dashed = false } = {}) {
    this.items.push(stroke(linesPath(pts, closed), this.lw * w, dashed));
  }

  stroke(p, w = 1) { this.items.push(stroke(p, this.lw * w, false)); }

  circle(c, r, { fill: filled = false, bg = false } = {}) {
    const p = ellipsePath(R(c.x - r, c.y - r, 2 * r, 2 * r));
    if (bg) this.items.push(fillBG(p));
    this.items.push(filled ? fill(p) : stroke(p, this.lw, false));
  }

  /** Arrow sizes are given for the 1.5 line width and grow with heavier lines (unless `scaled` is false). */
  get arrowScale() { return Math.max(0.7, this.lw / 1.5); }

  arrow(tip, dir, { len = 6, half = 2.7, scaled = true } = {}) {
    const k = scaled ? this.arrowScale : 1;
    len *= k; half *= k;
    const d = normalized(dir);
    const n = P(-d.y, d.x);
    const base = sub(tip, mul(d, len));
    this.items.push(fill(linesPath([tip, add(base, mul(n, half)), sub(base, mul(n, half))], true)));
  }

  text(s, at, size) {
    this.items.push(textDraw(textItem(s.split('\n'), at, { size })));
  }
}

// MARK: - Symbol definitions (local coordinates, y down, origin = element position)

/** Builds a symbol in local coordinates: `{items, signs, pins, label, lw}`. */
export function buildSymbol(e, s) {
  const b = new SymbolBuilder(s.lineWidth);
  const textSize = e.fontSize > 0 ? e.fontSize : s.fontSize;

  switch (e.kind) {
    case 'nmos': case 'pmos': {
      // Gate plate, channel, drain/source legs; arrow on the source, no bulk.
      // Every style keeps the pins at G(-30,0), D/S(10,±30).
      const isN = e.kind === 'nmos';
      const compact = s.mosStyle === 'compact';
      const thick = s.mosStyle === 'thick';
      const leg = compact ? 10 : 15;                     // y of the drain/source legs
      const gateX = compact ? -11 : -12;
      const chX = compact ? -5 : (thick ? -5.5 : -6);
      const gateH = compact ? 10 : (thick ? 15 : 13);
      const mw = Math.max(0.5, s.mosWeight);             // line + arrow weight relative to wires
      b.lineW(mw, P(-30, 0), P(gateX, 0));
      b.lineW(mw, P(gateX, -gateH), P(gateX, gateH));
      b.lineW(mw * (thick ? 2.3 : 1), P(chX, -leg), P(chX, leg));
      b.lineW(mw, P(chX, -leg), P(10, -leg), P(10, -30));
      b.lineW(mw, P(chX, leg), P(10, leg), P(10, 30));
      const len = 6 * mw * b.arrowScale, half = 2.7 * mw * b.arrowScale;
      const mid = (chX + 10) / 2;                        // arrow centered on the source leg
      if (s.mosStyle === 'leadArrow') {
        // Arrow on the vertical source lead, in the direction of conventional current.
        b.arrow(isN ? P(10, (leg + 30) / 2 + len / 2) : P(10, -(leg + 30) / 2 + len / 2), P(0, 1), { len, half, scaled: false });
      } else if (isN) {
        b.arrow(P(mid + len / 2, leg), P(1, 0), { len, half, scaled: false });
      } else {
        b.arrow(P(mid - len / 2, -leg), P(-1, 0), { len, half, scaled: false });
      }
      b.pins = [P(-30, 0), P(10, -30), P(10, 30)];
      b.label = P(16, 0);
      break;
    }

    case 'npn': case 'pnp': {
      b.line(P(-30, 0), P(-10, 0));
      b.line(P(-10, -14), P(-10, 14));
      b.line(P(-10, -6), P(10, -18), P(10, -30));
      b.line(P(-10, 6), P(10, 18), P(10, 30));
      const d = normalized(P(20, 12));
      if (e.kind === 'npn') {
        b.arrow(add(P(-10, 6), mul(d, 19)), d, { len: 6.5, half: 3 });
      } else {
        b.arrow(add(P(10, -18), mul(normalized(P(-20, 12)), 17)), P(-20, 12), { len: 6.5, half: 3 });
      }
      b.pins = [P(-30, 0), P(10, -30), P(10, 30)];
      b.label = P(16, 0);
      break;
    }

    case 'resistor': {
      switch (s.resistorStyle) {
        case 'box':
          b.line(P(0, -30), P(0, -15));
          b.poly([P(-5, -15), P(5, -15), P(5, 15), P(-5, 15)], { closed: true });
          b.line(P(0, 15), P(0, 30));
          b.label = P(11, 0);
          break;
        case 'zigzagLong': {
          const pts = [P(0, -30), P(0, -20)];
          for (let k = 0; k < 8; k++) pts.push(P(k % 2 === 0 ? 5 : -5, -17.5 + 5 * k));
          pts.push(P(0, 20), P(0, 30));
          b.poly(pts);
          b.label = P(11, 0);
          break;
        }
        default: {
          const a = s.resistorStyle === 'slim' ? 4 : 6;
          b.poly([P(0, -30), P(0, -15), P(a, -12.5), P(-a, -7.5), P(a, -2.5), P(-a, 2.5),
            P(a, 7.5), P(-a, 12.5), P(0, 15), P(0, 30)]);
          b.label = P(a + 6, 0);
        }
      }
      b.pins = [P(0, -30), P(0, 30)];
      break;
    }

    case 'capacitor': case 'varactor': {
      const { half: pw, gap } = capPlate(s.capStyle);
      b.line(P(0, -30), P(0, -gap));
      b.line(P(-pw, -gap), P(pw, -gap));
      switch (e.kind === 'varactor' ? 'flat' : e.plate) {
        case 'curved': {
          // Bottom plate: arc through (0, gap) bulging toward the top plate, ends 4 units lower.
          const r = (pw * pw + 16) / 8;
          const c = P(0, gap + r);
          const a0 = (Math.atan2(4 - r, -pw) * 180) / Math.PI, a1 = (Math.atan2(4 - r, pw) * 180) / Math.PI;
          b.stroke(new Path().addArcCurve(c, r, a0, a1, false));
          b.line(P(0, gap), P(0, 30));
          break;
        }
        case 'thick':
          b.items.push(fill(new Path().addRect(R(-pw, gap - 0.8, 2 * pw, 1.6 * s.lineWidth + 1.2))));
          b.line(P(0, gap + 2), P(0, 30));
          break;
        default:
          b.line(P(-pw, gap), P(pw, gap));
          b.line(P(0, gap), P(0, 30));
      }
      if (e.kind === 'varactor') {
        const k = pw / 10;
        b.line(P(-12 * k, 11), P(9.5 * k, -6.5));
        b.arrow(P(12 * k, -9), P(21.5 * k, -17.5), { len: 5.5, half: 2.6 });
      }
      b.pins = [P(0, -30), P(0, 30)];
      b.label = P(pw + (e.kind === 'varactor' ? 7 : 4), 0);
      break;
    }

    case 'inductor': case 'inductorCT': {
      const [p, extent] = coilPath(s, 0, 1);
      b.label = P(extent + (s.inductorStyle === 'loops' ? 6 : 7), 0);
      b.stroke(p);
      b.pins = [P(0, -30), P(0, 30)];
      if (e.kind === 'inductorCT') {
        // Center tap leaves the middle of the coil on the side opposite the turns.
        b.line(P(0, 0), P(-20, 0));
        const r = s.dotRadius * 0.8;
        b.items.push(fill(ellipsePath(R(-r, -r, 2 * r, 2 * r))));
        b.pins.push(P(-20, 0));
      }
      break;
    }

    case 'coupledInductors': {
      // Two coils facing each other (primary left, secondary right), optional core lines
      // between them and dot-convention marks on the outer sides.
      const [l1] = coilPath(s, -20, 1);
      const [l2] = coilPath(s, 20, -1);
      b.stroke(l1);
      b.stroke(l2);
      if (e.core) for (const x of [-2.5, 2.5]) b.line(P(x, -22), P(x, 22));
      const dr = s.dotRadius * 0.8;
      if (e.dots > 0) {
        b.circle(P(-28, -18), dr, { fill: true });
        b.circle(P(28, e.dots === 2 ? 18 : -18), dr, { fill: true });
      }
      b.pins = [P(-20, -30), P(-20, 30), P(20, -30), P(20, 30)];
      b.label = P(0, -30);
      break;
    }

    case 'crystal':
      b.line(P(0, -30), P(0, -11));
      b.line(P(-10, -11), P(10, -11));
      b.poly([P(-6, -7), P(6, -7), P(6, 7), P(-6, 7)], { closed: true });
      b.line(P(-10, 11), P(10, 11));
      b.line(P(0, 11), P(0, 30));
      b.pins = [P(0, -30), P(0, 30)];
      b.label = P(15, 0);
      break;

    case 'port':
      // RF port: circle with the port name inside; bottom side grounded or a second pin.
      b.line(P(0, -30), P(0, -12));
      b.circle(ZERO, 12);
      if (e.text !== '') b.text(e.text, ZERO, textSize * 0.8);
      b.pins = [P(0, -30)];
      if (e.grounded) {
        b.line(P(0, 12), P(0, 22));
        b.line(P(-10, 22), P(10, 22));
        b.line(P(-6, 26), P(6, 26));
        b.line(P(-2.5, 30), P(2.5, 30));
      } else {
        b.line(P(0, 12), P(0, 30));
        b.pins.push(P(0, 30));
      }
      b.label = P(17, 0);
      break;

    case 'voltageMarker': {
      // Annotation only: "+" at the top, "−" at the bottom, label centered between them.
      const h = Math.max(2 * GRID, e.height);
      b.signs.push([e.swapInputs ? 'minus' : 'plus', P(0, -h / 2), 7]);
      b.signs.push([e.swapInputs ? 'plus' : 'minus', P(0, h / 2), 7]);
      b.label = ZERO;
      break;
    }

    case 'diode':
      b.line(P(0, -30), P(0, -6));
      b.poly([P(-8, -6), P(8, -6), P(0, 6)], { closed: true });
      b.line(P(-8, 6), P(8, 6));
      b.line(P(0, 6), P(0, 30));
      b.pins = [P(0, -30), P(0, 30)];
      b.label = P(14, 0);
      break;

    case 'vsource': case 'vac': case 'isource':
      b.line(P(0, -30), P(0, -12));
      b.line(P(0, 12), P(0, 30));
      b.circle(ZERO, 12);
      if (e.kind === 'vsource') {
        b.signs.push(['plus', P(0, -5.5), 6]);
        b.signs.push(['minus', P(0, 6), 6]);
      } else if (e.kind === 'vac') {
        const pts = [];
        for (let i = 0; i <= 32; i++) {
          const x = -7 + (14 * i) / 32;
          pts.push(P(x, -4 * Math.sin((Math.PI * x) / 7)));
        }
        b.poly(pts);
      } else {
        b.line(P(0, -7), P(0, 3));
        b.arrow(P(0, 8), P(0, 1), { len: 6, half: 3.2 });
      }
      b.pins = [P(0, -30), P(0, 30)];
      b.label = P(17, 0);
      break;

    case 'battery':
      b.line(P(0, -30), P(0, -4));
      b.line(P(-11, -4), P(11, -4));
      b.lineW(2.2, P(-5.5, 3), P(5.5, 3));
      b.line(P(0, 3), P(0, 30));
      b.pins = [P(0, -30), P(0, 30)];
      b.label = P(15, 0);
      break;

    case 'vcvs': case 'vccs':
      b.line(P(0, -30), P(0, -14));
      b.line(P(0, 14), P(0, 30));
      b.poly([P(0, -14), P(14, 0), P(0, 14), P(-14, 0)], { closed: true });
      if (e.kind === 'vcvs') {
        b.signs.push(['plus', P(0, -5), 5.5]);
        b.signs.push(['minus', P(0, 5.5), 5.5]);
      } else {
        b.line(P(0, -7), P(0, 2));
        b.arrow(P(0, 7.5), P(0, 1), { len: 6, half: 3 });
      }
      b.pins = [P(0, -30), P(0, 30)];
      b.label = P(18, 0);
      break;

    case 'ground':
      b.line(P(0, 0), P(0, 10));
      b.line(P(-10, 10), P(10, 10));
      b.line(P(-6, 14), P(6, 14));
      b.line(P(-2.5, 18), P(2.5, 18));
      b.pins = [P(0, 0)];
      b.label = P(14, 12);
      break;

    case 'vdd':
      b.line(P(0, 0), P(0, -10));
      b.line(P(-10, -10), P(10, -10));
      b.pins = [P(0, 0)];
      b.label = P(0, -14);
      break;

    case 'terminal':
      b.circle(ZERO, 2.6, { bg: true });
      b.pins = [P(0, 0)];
      b.label = P(-6, 0);
      break;

    case 'pinIn': case 'pinOut': case 'pinInOut': {
      // Port shapes; the connection point is at (0,0) and the wire leaves to the right.
      // Input points into the circuit, output points away from it, inout points both ways.
      const h = 6, tip = 6, len = 20;
      let pts;
      if (e.kind === 'pinIn') {
        pts = [P(-len, -h), P(-tip, -h), P(0, 0), P(-tip, h), P(-len, h)];
        b.label = P(-len - 4, 0);
      } else if (e.kind === 'pinOut') {
        pts = [P(0, -h), P(len - tip, -h), P(len, 0), P(len - tip, h), P(0, h)];
        b.label = P(len + 4, 0);
      } else {
        pts = [P(0, 0), P(tip, -h), P(len - tip, -h), P(len, 0), P(len - tip, h), P(tip, h)];
        b.label = P(len + 4, 0);
      }
      b.items.push(fillBG(linesPath(pts, true)));
      b.poly(pts, { closed: true });
      b.pins = [P(0, 0)];
      break;
    }

    case 'dot':
      b.circle(ZERO, s.dotRadius, { fill: true });
      b.pins = [P(0, 0)];
      break;

    case 'sw':
      b.line(P(-20, 0), P(-10, 0));
      b.line(P(10, 0), P(20, 0));
      b.line(P(-10, 0), P(9, -8));
      b.pins = [P(-20, 0), P(20, 0)];
      b.label = P(0, -13);
      break;

    case 'opamp':
      b.poly([P(-20, -25), P(-20, 25), P(25, 0)], { closed: true });
      b.line(P(-30, -10), P(-20, -10));
      b.line(P(-30, 10), P(-20, 10));
      b.line(P(25, 0), P(30, 0));
      b.signs.push([e.swapInputs ? 'plus' : 'minus', P(-14, -10), 6]);
      b.signs.push([e.swapInputs ? 'minus' : 'plus', P(-14, 10), 6]);
      b.pins = [P(-30, -10), P(-30, 10), P(30, 0)];
      b.label = P(0, -28);
      break;

    case 'opampDiff':
      b.poly([P(-20, -25), P(-20, 25), P(25, 0)], { closed: true });
      b.line(P(-30, -10), P(-20, -10));
      b.line(P(-30, 10), P(-20, 10));
      b.line(P(7, -10), P(30, -10));
      b.line(P(7, 10), P(30, 10));
      b.signs.push([e.swapInputs ? 'minus' : 'plus', P(-14, -10), 6]);
      b.signs.push([e.swapInputs ? 'plus' : 'minus', P(-14, 10), 6]);
      b.signs.push([e.swapInputs ? 'plus' : 'minus', P(19, -16), 5]);
      b.signs.push([e.swapInputs ? 'minus' : 'plus', P(19, 16), 5]);
      b.pins = [P(-30, -10), P(-30, 10), P(30, -10), P(30, 10)];
      b.label = P(0, -28);
      break;

    case 'comparator':
      b.poly([P(-20, -25), P(-20, 25), P(25, 0)], { closed: true });
      b.line(P(-30, -10), P(-20, -10));
      b.line(P(-30, 10), P(-20, 10));
      b.line(P(25, 0), P(30, 0));
      b.signs.push([e.swapInputs ? 'minus' : 'plus', P(-14, -10), 6]);
      b.signs.push([e.swapInputs ? 'plus' : 'minus', P(-14, 10), 6]);
      b.pins = [P(-30, -10), P(-30, 10), P(30, 0)];
      if (e.hysteresis) {
        // Hysteresis loop: two offset steps forming a rectangle with tails.
        b.poly([P(-4, 4), P(4, 4), P(4, -4)], { w: 0.8 });
        b.poly([P(0, 4), P(0, -4), P(8, -4)], { w: 0.8 });
      }
      if (e.clocked) {
        const edge = (x) => 25 - (25 * (x + 20)) / 45;   // bottom edge y at x
        b.line(P(0, edge(0)), P(0, 30));
        b.poly([P(-4, edge(-4)), P(0, edge(0) - 6), P(4, edge(4))]);   // clock marker
        b.pins.push(P(0, 30));
      }
      b.label = P(0, -28);
      break;

    case 'amplifier':
      b.poly([P(-20, -20), P(-20, 20), P(20, 0)], { closed: true });
      b.line(P(-30, 0), P(-20, 0));
      b.line(P(20, 0), P(30, 0));
      if (e.text !== '') b.text(e.text, P(-6, 0), textSize);
      b.pins = [P(-30, 0), P(30, 0)];
      b.label = P(0, -24);
      break;

    case 'block': {
      const w = Math.max(GRID * 2, e.width), h = Math.max(GRID * 2, e.height);
      b.poly([P(-w / 2, -h / 2), P(w / 2, -h / 2), P(w / 2, h / 2), P(-w / 2, h / 2)], { closed: true, dashed: e.dashed });
      if (e.text !== '') b.text(e.text, ZERO, textSize);
      b.pins = [P(-w / 2, 0), P(w / 2, 0), P(0, -h / 2), P(0, h / 2)];
      b.label = P(0, -h / 2 - 5);
      break;
    }

    case 'summer': case 'mixer':
      b.circle(ZERO, 10);
      if (e.kind === 'mixer') {
        const k = 7.07;
        b.line(P(-k, -k), P(k, k));
        b.line(P(-k, k), P(k, -k));
      } else if (e.mark === '+') {
        b.line(P(-6, 0), P(6, 0));
        b.line(P(0, -6), P(0, 6));
      } else if (e.mark !== '') {
        b.text(e.mark, ZERO, textSize);
      }
      b.pins = [P(-10, 0), P(10, 0), P(0, -10), P(0, 10)];
      b.label = P(12, -12);
      break;

    case 'text':
      b.text(e.text, ZERO, textSize);
      break;

    case 'gm':
      // Transconductor: a trapezoid narrowing toward the output.
      b.poly([P(-20, -20), P(20, -14), P(20, 14), P(-20, 20)], { closed: true });
      if (e.differential) {
        for (const y of [-10, 10]) {
          b.line(P(-30, y), P(-20, y));
          b.line(P(20, y), P(30, y));
        }
        b.signs.push([e.swapInputs ? 'minus' : 'plus', P(-14, -10), 6]);
        b.signs.push([e.swapInputs ? 'plus' : 'minus', P(-14, 10), 6]);
        b.signs.push([e.swapInputs ? 'plus' : 'minus', P(14, -9), 5]);
        b.signs.push([e.swapInputs ? 'minus' : 'plus', P(14, 9), 5]);
        if (e.text !== '') b.text(e.text, P(0, 0), textSize * 0.9);
        b.pins = [P(-30, -10), P(-30, 10), P(30, -10), P(30, 10)];
      } else {
        b.line(P(-30, 0), P(-20, 0));
        b.line(P(20, 0), P(30, 0));
        if (e.text !== '') b.text(e.text, P(-1, 0), textSize);
        b.pins = [P(-30, 0), P(30, 0)];
      }
      b.label = P(0, -24);
      break;

    case 'oscillator': {
      b.circle(ZERO, 20);
      const pts = [];
      for (let i = 0; i <= 36; i++) {
        const x = -12 + (24 * i) / 36;
        pts.push(P(x, -7 * Math.sin((Math.PI * x) / 12)));
      }
      b.poly(pts);
      b.pins = [P(-20, 0), P(20, 0), P(0, -20), P(0, 20)];
      b.label = P(17, -17);
      break;
    }

    case 'pulser':
      // Pulse generator: a square box with a single rectangular pulse inside.
      b.poly([P(-20, -20), P(20, -20), P(20, 20), P(-20, 20)], { closed: true });
      b.poly([P(-13, 8), P(-6, 8), P(-6, -8), P(6, -8), P(6, 8), P(13, 8)]);
      b.pins = [P(-20, 0), P(20, 0), P(0, -20), P(0, 20)];
      b.label = P(0, -25);
      break;

    case 'adc': case 'dac': {
      // Converters: the pointed side is the analog side (ADC input, DAC output); each is the
      // other's mirror image. Input on the left, output on the right, clock at the bottom.
      const k = e.kind === 'dac' ? 1 : -1;
      b.poly([P(-30, -20), P(14, -20), P(30, 0), P(14, 20), P(-30, 20)].map((p) => P(p.x * k, p.y)), { closed: true });
      if (e.text !== '') b.text(e.text, P(-6 * k, 0), textSize);
      b.pins = [P(-30, 0), P(30, 0), P(0, 20)];
      b.label = P(0, -24);
      break;
    }

    case 'dff': case 'srLatch': {
      // Set / reset make the box taller so their labels clear D, Q and Q̄.
      const top = e.kind === 'dff' && e.hasSet ? -36 : -30;
      const bottom = e.kind === 'dff' && e.hasReset ? 36 : 30;
      b.poly([P(-20, top), P(20, top), P(20, bottom), P(-20, bottom)], { closed: true });
      const ts = textSize * 0.85;
      if (e.kind === 'dff') {
        for (const y of [-20, 20]) b.line(P(-30, y), P(-20, y));
        b.poly([P(-20, 14), P(-13, 20), P(-20, 26)]);      // clock input marker
        b.text('D', P(-13, -20), ts);
      } else {
        // S and R inputs; bubbles mark an active-low (NAND) latch.
        for (const y of [-20, 20]) {
          if (e.activeLow) {
            b.circle(P(-23, y), 3);
            b.line(P(-30, y), P(-26, y));
          } else {
            b.line(P(-30, y), P(-20, y));
          }
        }
        b.text('S', P(-13, -20), ts);
        b.text('R', P(-13, 20), ts);
      }
      b.pins = [P(-30, -20), P(-30, 20)];
      if (e.showQ) {
        b.line(P(20, -20), P(30, -20));
        b.text('Q', P(13, -20), ts);
        b.pins.push(P(30, -20));
      }
      if (e.showQbar) {
        b.line(P(20, 20), P(30, 20));
        b.text('\\bar{Q}', P(13, 20), ts);
        b.pins.push(P(30, 20));
      }
      // Asynchronous set (top) and reset (bottom) of the flip-flop.
      if (e.kind === 'dff') {
        for (const [on, k, name] of [[e.hasSet, -1, 'S'], [e.hasReset, 1, 'R']]) {
          if (!on) continue;
          if (e.activeLow) {
            b.circle(P(0, 39 * k), 3);
            b.line(P(0, 42 * k), P(0, 50 * k));
          } else {
            b.line(P(0, 36 * k), P(0, 50 * k));
          }
          b.text(name, P(0, 29 * k), ts * 0.85);
          b.pins.push(P(0, 50 * k));
        }
      }
      b.label = e.kind === 'dff' && e.hasSet ? P(6, -46) : P(0, -34);
      break;
    }

    case 'gate':
      buildGate(e, b);
      break;

    case 'mux': case 'demux': {
      // Trapezoid, wide side facing the N data pins (MUX inputs on the left, DEMUX outputs on
      // the right), single pin on the narrow side, select entering the slanted bottom edge.
      const n = e.inputs >= 8 ? 8 : (e.inputs >= 4 ? 4 : 2);
      const k = e.kind === 'mux' ? 1 : -1;               // +1: wide side on the left
      const wide = n * 10 + 10, narrow = wide - 15;
      b.poly([P(-15, -wide), P(15, -narrow), P(15, narrow), P(-15, wide)].map((p) => P(p.x * k, p.y)), { closed: true });
      const ys = Array.from({ length: n }, (_, i) => (2 * i - (n - 1)) * 10);
      const ts = textSize * 0.7;
      ys.forEach((y, i) => {
        b.line(P(-30 * k, y), P(-15 * k, y));
        b.text(String(i), P(-10 * k, y), ts);
      });
      b.line(P(15 * k, 0), P(30 * k, 0));
      b.line(P(0, wide - 7.5), P(0, wide));              // select
      b.pins = [...ys.map((y) => P(-30 * k, y)), P(30 * k, 0), P(0, wide)];
      b.label = P(0, -wide - 4);
      break;
    }

    case 'accumulator': {
      // ALU-style notched trapezoid: two operand inputs on the wide (left) side split by the
      // notch, sum output on the narrow side, clock entering the slanted bottom edge.
      b.poly([P(-20, -30), P(20, -15), P(20, 15), P(-20, 30),
        P(-20, 8), P(-12, 0), P(-20, -8)], { closed: true });
      for (const y of [-20, 20]) b.line(P(-30, y), P(-20, y));
      b.line(P(20, 0), P(30, 0));
      const edge = (x) => 22.5 - 0.375 * x;              // bottom edge y at x
      b.line(P(0, edge(0)), P(0, 30));
      b.poly([P(-5, edge(-5)), P(0, edge(0) - 7), P(5, edge(5))]);   // clock input marker
      if (e.text !== '') b.text(e.text, P(4, -2), textSize * 0.75);
      b.pins = [P(-30, -20), P(-30, 20), P(30, 0), P(0, 30)];
      b.label = P(0, -34);
      break;
    }

    case 'currentArrow': {
      // Annotation only (no pins): a straight arrow along +x, or an L that runs along +x then
      // turns down. Rotate / mirror to point it any way; the head matches wire arrowheads.
      const w = Math.max(GRID, e.width), h = Math.max(GRID, e.height);
      const pts = e.bent ? [P(-w / 2, -h / 2), P(w / 2, -h / 2), P(w / 2, h / 2)] : [P(-w / 2, 0), P(w / 2, 0)];
      const tip = pts[pts.length - 1], dir = e.bent ? P(0, 1) : P(1, 0);
      const { len, half } = arrowSize(s);
      const line = pts.slice();
      line[line.length - 1] = sub(tip, mul(dir, len * 0.6));     // keep the line's end cap inside the head
      b.poly(line);
      b.arrow(tip, dir, { len, half, scaled: false });
      b.label = e.bent ? P(0, -h / 2 - 5) : P(0, -5);
      break;
    }

    case 'frame': {
      // Grouping outline drawn around other parts: no pins, never filled.
      const w = Math.max(GRID * 2, e.width), h = Math.max(GRID * 2, e.height);
      const r = R(-w / 2, -h / 2, w, h);
      const p = e.rounded ? new Path().addRoundedRect(r, 8, 8) : new Path().addRect(r);
      // Lighter than wires so the box reads as a grouping, not a connection.
      b.items.push(stroke(p, b.lw * 0.65, e.dashed));
      b.label = P(-w / 2, -h / 2);
      break;
    }

    default:
      break;
  }
  return b;
}

/**
 * A coil from (x, -30) to (x, 30) whose turns bulge toward `dir` (+1 right, -1 left), drawn in the
 * document's inductor style. Returns [path, how far the turns reach from x].
 */
export function coilPath(s, x, dir) {
  const p = new Path();
  p.moveTo(P(x, -30));
  p.lineTo(P(x, -20));
  let extent;
  if (s.inductorStyle === 'humps4' || s.inductorStyle === 'humps3') {
    const n = s.inductorStyle === 'humps4' ? 4 : 3;
    const r = 20 / n;
    for (let i = 0; i < n; i++) {
      const c = P(x, -20 + r * (2 * i + 1));
      if (dir > 0) p.addArcCurve(c, r, -90, 90, true);
      else p.addArcCurve(c, r, 270, 90, true);
    }
    extent = r;
  } else {
    // Prolate cycloid: a coil drawn as overlapping loops.
    const turns = 4, bulge = 5.5;
    const c = 40 / (2 * Math.PI * turns);
    const steps = 160;
    for (let k = 1; k <= steps; k++) {
      const t = (2 * Math.PI * turns * k) / steps;
      p.lineTo(P(x + dir * bulge * (1 - Math.cos(t)), -20 + c * t - 4.6 * Math.sin(t)));
    }
    extent = 2 * bulge;
  }
  p.lineTo(P(x, 30));
  return [p, extent];
}

/** ANSI logic gate: inputs on the left (10 apart), output at (30, 0). */
function buildGate(e, b) {
  const g = e.gate;
  const ys = gateSingleInput(g) ? [0] : (e.inputs >= 3 ? [-10, 0, 10] : [-10, 10]);
  let tip = 15;
  // x where an input lead meets the body at height y.
  let inputEnd = () => -15;
  const body = new Path();
  switch (g) {
    case 'and': case 'nand':
      body.moveTo(P(-15, -15));
      body.lineTo(P(0, -15));
      body.addArcCurve(ZERO, 15, -90, 90, true);
      body.lineTo(P(-15, 15));
      body.close();
      break;
    case 'or': case 'nor': case 'xor': case 'xnor': {
      // Back edge: quadratic from (-15, 15) through control (-7, 0) to (-15, -15).
      const back = (shift) => (y) => {
        const t = (1 - y / 15) / 2;
        return -15 * (1 - t) * (1 - t) + 2 * (1 - t) * t * -7 - 15 * t * t + shift;
      };
      body.moveTo(P(-15, -15));
      body.curveTo(P(0, -15), P(9, -8), P(15, 0));
      body.curveTo(P(9, 8), P(0, 15), P(-15, 15));
      body.quadTo(P(-7, 0), P(-15, -15));
      body.close();
      inputEnd = back(0);
      if (g === 'xor' || g === 'xnor') {
        const extra = new Path();
        extra.moveTo(P(-20, 15));
        extra.quadTo(P(-12, 0), P(-20, -15));
        b.stroke(extra);
        inputEnd = back(-5);
      }
      break;
    }
    default:
      body.addLines([P(-15, -13), P(-15, 13), P(12, 0)]);
      body.close();
      tip = 12;
  }
  b.stroke(body);
  for (const y of ys) b.line(P(-30, y), P(inputEnd(y), y));
  if (gateInverted(g)) {
    b.circle(P(tip + 3, 0), 3);
    b.line(P(tip + 6, 0), P(30, 0));
  } else {
    b.line(P(tip, 0), P(30, 0));
  }
  b.pins = [...ys.map((y) => P(-30, y)), P(30, 0)];
  b.label = P(0, -20);
}

// MARK: - World geometry

/** Pin positions in drawing coordinates (same as `elementGeometry(e, s).pins`, without the label layout). */
export function elementPins(e, s) {
  const t = elementTransform(e);
  return buildSymbol(e, s).pins.map((p) => cleaned(applyAffine(p, t)));
}

/**
 * World geometry of an element: `{items, pins, label: TextItem|null, body: rect, labelBounds: rect|null}`.
 * `body` is the bounds of the symbol itself (no label).
 */
export function elementGeometry(e, s) {
  const b = buildSymbol(e, s);
  const t = elementTransform(e);
  const items = b.items.map((it) => applyItem(it, t));
  for (const [sign, c, size] of b.signs) {
    const w = applyAffine(c, t);
    const p = new Path();
    p.moveTo(P(w.x - size / 2, w.y));
    p.lineTo(P(w.x + size / 2, w.y));
    if (sign === 'plus') {
      p.moveTo(P(w.x, w.y - size / 2));
      p.lineTo(P(w.x, w.y + size / 2));
    }
    items.push(stroke(p, s.lineWidth * 0.85, false));
  }
  const pins = b.pins.map((p) => cleaned(applyAffine(p, t)));
  let body = itemsBounds(items, s);
  if (body == null) body = R(e.pos.x - 5, e.pos.y - 5, 10, 10);

  let label = null;
  let labelBounds = null;
  if (b.label) {
    const lines = [];
    if (e.showName && e.name !== '') lines.push(e.name);
    if (e.showValue && e.value !== '') lines.push(e.value);
    if (lines.length > 0 && e.kind === 'frame') {
      // Box title sits just inside the top-left corner.
      label = e.labelAbove
        ? textItem(lines, add(P(minX(body), minY(body) - 3), e.labelOffset), { h: 'left', v: 'bottom', size: s.fontSize })
        : textItem(lines, add(P(minX(body) + 6, minY(body) + 5), e.labelOffset), { h: 'left', v: 'top', size: s.fontSize });
      labelBounds = layoutText(label, s).bounds;
    } else if (lines.length > 0) {
      const anchor = add(cleaned(applyAffine(b.label, t)), e.labelOffset);
      const rel = sub(anchor, e.pos);
      const h = rel.x > 3 ? 'left' : (rel.x < -3 ? 'right' : 'center');
      const v = rel.y < -3 ? 'bottom' : (rel.y > 3 ? 'top' : 'middle');
      label = textItem(lines, anchor, { h, v, size: s.fontSize });
      labelBounds = layoutText(label, s).bounds;
    }
  }
  return { items, pins, label, body, labelBounds };
}

/** Symbol items plus the label item. */
export function allItems(g) {
  return g.label ? [...g.items, textDraw(g.label)] : g.items;
}

export function itemsBounds(items, s) {
  let r = null;
  for (const it of items) {
    switch (it.type) {
      case 'stroke': r = unionRect(r, insetRect(it.path.bounds(), -it.width / 2, -it.width / 2)); break;
      case 'fill': case 'fillBG': r = unionRect(r, it.path.bounds()); break;
      case 'text': r = unionRect(r, layoutText(it.item, s).bounds); break;
      default: break;
    }
  }
  return r;
}

/** Geometry of every element of `doc`, by id. */
export function geometries(doc) {
  const m = new Map();
  for (const e of doc.elements) m.set(e.id, elementGeometry(e, doc.settings));
  return m;
}

// MARK: - Wires

export function arrowSize(s) {
  const k = Math.max(0.7, s.lineWidth / 1.5);
  return { len: 8 * k, half: 3.2 * k };
}

/** Radius of the hop drawn where a wire jumps over another. */
export function hopRadius(s) {
  return Math.max(3.5, 2 * s.lineWidth);
}

/**
 * Where each wire hops over another: Map wire id → per-segment crossing points.
 * Solid wires hop over dashed ones, horizontal over vertical/diagonal; otherwise the later wire hops.
 */
export function wireHops(wires) {
  const segs = [];
  wires.forEach((w, wi) => {
    if (w.points.length < 2) return;
    for (let k = 0; k < w.points.length - 1; k++) {
      if (!isClose(w.points[k], w.points[k + 1])) segs.push({ wire: wi, index: k, a: w.points[k], b: w.points[k + 1] });
    }
  });
  const out = new Map();
  const addHop = (seg, c) => {
    const id = wires[seg.wire].id;
    if (!out.has(id)) out.set(id, Array.from({ length: wires[seg.wire].points.length - 1 }, () => []));
    out.get(id)[seg.index].push(c);
  };
  for (let i = 0; i < segs.length; i++) {
    for (let j = i + 1; j < segs.length; j++) {
      const p = segs[i], q = segs[j];
      if (p.wire === q.wire && Math.abs(p.index - q.index) <= 1) continue;
      if (!segmentsIntersect(p.a, p.b, q.a, q.b)) continue;
      const r = sub(p.b, p.a), t = sub(q.b, q.a);
      const den = r.x * t.y - r.y * t.x;
      if (Math.abs(den) <= 1e-9) continue;
      const u = ((q.a.x - p.a.x) * t.y - (q.a.y - p.a.y) * t.x) / den;
      const c = add(p.a, mul(r, u));
      const pH = Math.abs(p.a.y - p.b.y) < 0.01, qH = Math.abs(q.a.y - q.b.y) < 0.01;
      const pV = Math.abs(p.a.x - p.b.x) < 0.01, qV = Math.abs(q.a.x - q.b.x) < 0.01;
      const pDash = wires[p.wire].dashed, qDash = wires[q.wire].dashed;
      if (pDash !== qDash) addHop(pDash ? q : p, c);    // a hop drawn dashed looks broken; the solid wire hops
      else if (pH && qV) addHop(p, c);
      else if (qH && pV) addHop(q, c);
      else if (pH !== qH) addHop(pH ? p : q, c);         // horizontal over diagonal
      else addHop(q, c);
    }
  }
  return out;
}

export function wireItems(w, s, hops = null) {
  const pts = w.points.slice();
  if (pts.length < 2) return [];
  const items = [];
  const { len, half } = arrowSize(s);

  const arrowAt = (tipIndex, step) => {
    const tip = pts[tipIndex];
    let j = tipIndex + step;
    while (j >= 0 && j < pts.length && isClose(pts[j], tip)) j += step;
    if (!(j >= 0 && j < pts.length)) return;
    const d = normalized(sub(tip, pts[j]));
    const n = P(-d.y, d.x);
    const base = sub(tip, mul(d, len));
    items.push(fill(linesPath([tip, add(base, mul(n, half)), sub(base, mul(n, half))], true)));
    // Pull the line back under the arrowhead so its cap doesn't poke past the tip.
    pts[tipIndex] = sub(tip, mul(d, len * 0.6));
  };
  if (w.arrowEnd) arrowAt(pts.length - 1, -1);
  if (w.arrowStart) arrowAt(0, 1);

  const p = new Path();
  if (hops && hops.length === pts.length - 1 && hops.some((h) => h.length > 0)) {
    const r = hopRadius(s);
    p.moveTo(pts[0]);
    for (let k = 0; k < pts.length - 1; k++) {
      const a = pts[k], b = pts[k + 1];
      const d = normalized(sub(b, a));
      const segLen = length(sub(b, a));
      let last = -Infinity;
      const sorted = hops[k].slice().sort((u, v) => length(sub(u, a)) - length(sub(v, a)));
      for (const c of sorted) {
        const t = length(sub(c, a));
        // Skip hops too close to a corner or overlapping the previous hop.
        if (!(t - r > 0.5 && t + r < segLen - 0.5 && t - last > 2 * r + 0.5)) continue;
        last = t;
        // Bulge up for horizontal runs, right for vertical ones.
        let n = P(-d.y, d.x);
        if (n.y > 0.01 || (Math.abs(n.y) <= 0.01 && n.x < 0)) n = mul(n, -1);
        const a0 = (Math.atan2(-d.y, -d.x) * 180) / Math.PI;
        let delta = (Math.atan2(n.y, n.x) * 180) / Math.PI - a0;
        while (delta > 180) delta -= 360;
        while (delta < -180) delta += 360;
        p.addArcCurve(c, r, a0, a0 + (delta > 0 ? 180 : -180), true);
      }
      p.lineTo(b);
    }
  } else {
    p.addLines(pts);
  }
  items.unshift(stroke(p, s.lineWidth, w.dashed));
  return items;
}

// MARK: - Connectivity

/**
 * Junction dots go where three or more wire branches / pins meet.
 * Returns `{junctions: Point[], openPins: Point[], degree: Map<PointKey, number>, isConnected(p)}`.
 * Iteration uses insertion-ordered maps, so the output order is deterministic.
 */
export function analyzeConnectivity(doc, geos) {
  const degree = new Map();
  const wireTouch = new Set();
  const where = new Map();
  const pinKeys = new Map();

  const addDeg = (p, n) => {
    const k = pointKey(p);
    degree.set(k, (degree.get(k) ?? 0) + n);
    where.set(k, p);
  };
  for (const e of doc.elements) {
    if (e.kind === 'text') continue;
    const g = geos.get(e.id);
    if (!g) continue;
    for (const pin of g.pins) {
      addDeg(pin, 1);
      pinKeys.set(pointKey(pin), pin);
    }
  }
  const candidates = [...pinKeys.values()];
  for (const w of doc.wires) {
    if (w.points.length < 2) continue;
    const f = w.points[0], l = w.points[w.points.length - 1];
    addDeg(f, 1);
    addDeg(l, 1);
    wireTouch.add(pointKey(f));
    wireTouch.add(pointKey(l));
    candidates.push(f, l);
    for (let i = 1; i < w.points.length - 1; i++) {
      addDeg(w.points[i], 2);
      wireTouch.add(pointKey(w.points[i]));
    }
  }
  // T-junctions: endpoints or pins lying in the middle of another wire's segment.
  const seen = new Set();
  for (const c of candidates) {
    const ck = pointKey(c);
    if (seen.has(ck)) continue;
    seen.add(ck);
    for (const w of doc.wires) {
      if (w.points.length < 2) continue;
      for (let i = 0; i < w.points.length - 1; i++) {
        if (isInterior(c, w.points[i], w.points[i + 1])) {
          addDeg(c, 2);
          wireTouch.add(ck);
        }
      }
    }
  }
  const junctions = [];
  for (const [k, n] of degree) if (n >= 3 && wireTouch.has(k)) junctions.push(where.get(k));
  const openPins = [];
  for (const [k, p] of pinKeys) if ((degree.get(k) ?? 0) <= 1) openPins.push(p);
  return {
    junctions,
    openPins,
    degree,
    isConnected: (p) => (degree.get(pointKey(p)) ?? 0) >= 2,
  };
}

export function junctionItems(conn, s) {
  const r = s.dotRadius;
  return conn.junctions.map((p) => fill(ellipsePath(R(p.x - r, p.y - r, 2 * r, 2 * r))));
}

// MARK: - Whole-scene drawing list

// Hook for the waveform model: `{items(wave, settings) → DrawItem[], scene(wave, settings) →
// [{id, items}]}`. Until it is installed, waveform documents draw nothing.
let waveRenderer = null;

/** Installs (or with null removes) the waveform renderer used by `sceneItems` for wave documents. */
export function setWaveRenderer(r) {
  waveRenderer = r;
}

/** Builds every primitive of `doc` (optionally only the ids in the Set `ids`), including junction dots. */
export function sceneItems(doc, ids = null) {
  if (doc.wave != null) {
    if (!waveRenderer) return [];
    if (!ids) return waveRenderer.items(doc.wave, doc.settings);
    return waveRenderer.scene(doc.wave, doc.settings).filter((x) => ids.has(x.id)).flatMap((x) => x.items);
  }
  const sub0 = ids
    ? { ...doc, elements: doc.elements.filter((e) => ids.has(e.id)), wires: doc.wires.filter((w) => ids.has(w.id)) }
    : doc;
  const geos = geometries(sub0);
  const items = [];
  const hops = sub0.settings.wireJumps ? wireHops(sub0.wires) : new Map();
  for (const w of sub0.wires) items.push(...wireItems(w, sub0.settings, hops.get(w.id) ?? null));
  for (const e of sub0.elements) items.push(...allItems(geos.get(e.id)));
  items.push(...junctionItems(analyzeConnectivity(sub0, geos), sub0.settings));
  return items;
}

// MARK: - Canvas rendering

export function dashPattern(w) {
  const k = Math.max(1, w / 1.5);
  return [6 * k, 4 * k];
}

/**
 * Draws items into a Canvas-2D context whose user space is y-down drawing units.
 * `fg` and `bg` are CSS colours.
 */
export function renderItems(items, ctx, settings, fg, bg) {
  for (const it of items) {
    switch (it.type) {
      case 'stroke':
        ctx.beginPath();
        it.path.toCanvas(ctx);
        ctx.lineWidth = it.width;
        ctx.strokeStyle = fg;
        ctx.lineJoin = 'miter';
        ctx.miterLimit = 4;
        if (it.dashed) {
          ctx.lineCap = 'butt';
          ctx.setLineDash(dashPattern(it.width));
        } else {
          ctx.lineCap = 'round';
          ctx.setLineDash([]);
        }
        ctx.lineDashOffset = 0;
        ctx.stroke();
        break;
      case 'fill':
      case 'fillBG':
        ctx.beginPath();
        it.path.toCanvas(ctx);
        ctx.fillStyle = it.type === 'fill' ? fg : bg;
        ctx.fill();
        break;
      case 'text':
        drawText(layoutText(it.item, settings), ctx, fg);
        break;
      default:
        break;
    }
  }
}

export const Render = { draw: renderItems, dashPattern };
