// LaTeX-style label markup: parser and math box layout. Pure module.
//
// Font measurement is injectable (`setTextMeasurer`) because there is no CoreText here:
// the built-in measurer is a deterministic approximation of a neo-grotesque sans so layouts
// work in Node; the Electron renderer installs a canvas-based one.
//
// Anywhere in a label: `V_{DD}` / `V_DD` subscripts, `x^2`, `\phi` Greek, `\bar{\phi}_1`, `\frac{a}{b}`,
// `\sqrt{x}`, `\hat{x}`… Inside `$…$` the text is typeset as TeX math: italic variables, upright digits,
// operator spacing, `-` as a minus sign, spaces ignored, single-token scripts.

import { P, Path, translation, affine, unionRect, insetRect, R } from './geometry.mjs';

// MARK: - Types (plain objects)
//
// TextItem   {lines: string[], anchor: {x,y}, h: 'left'|'center'|'right', v: 'top'|'middle'|'bottom',
//             size: number, italic: boolean|null}
// GlyphRun   {text, origin: {x,y} (baseline start, y-down), family, size, style, width}
// TextStroke {path: Path, width, cap: 'butt'|'round'|'square', join: 'miter'|'round'|'bevel'}
// TextLayout {runs: GlyphRun[], strokes: TextStroke[], fills: Path[], bounds: rect|null}
// style ∈ 'regular' | 'italic' | 'bold' | 'boldItalic'

/** A block of (possibly multi-line) label text placed at `anchor`, always drawn upright. */
export function textItem(lines, anchor, { h = 'center', v = 'middle', size, italic = null } = {}) {
  return { lines, anchor, h, v, size, italic };
}

// MARK: - Measurer

// Advance widths per 1000 em for printable ASCII (32…126) of a classic neo-grotesque sans.
const ASCII_WIDTHS = [
  278, 278, 355, 556, 556, 889, 667, 191, 333, 333, 389, 584, 278, 333, 278, 278,
  556, 556, 556, 556, 556, 556, 556, 556, 556, 556, 278, 278, 584, 584, 584, 556,
  1015, 667, 667, 722, 722, 667, 611, 778, 722, 278, 500, 667, 556, 833, 722, 778,
  667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 278, 278, 278, 469, 556,
  333, 556, 556, 500, 556, 556, 278, 556, 556, 222, 222, 500, 222, 833, 556, 556,
  556, 556, 333, 500, 278, 556, 500, 722, 500, 500, 500, 334, 260, 334, 584,
];

const ASCENDER_LOWER = new Set([...'bdfhklt']);
const DESCENDER = new Set([...'gjpqyβγζημξρφχψϕϱς']);
const ASCENDER_GREEK = new Set([...'βδζθλξϑ']);
const MATH_OPS = new Set([...'+−±∓×÷·=<>≤≥≠≈≡∼≃≅∝∗∘⊕⊖⊗⊙∪∩∧∨¬']);
const ARROWS = new Set([...'→←↔⇒⇐⇔⟹⟺⟶⟵↦↑↓↕']);
const BIG_OPS = new Set([...'∑∏∐∫∬∭∮⋃⋂⨁⨂⋁⋀']);
const DELIMS = new Set([...'()[]{}|‖⟨⟩⌊⌋⌈⌉']);

function charWidthEm(ch) {
  const cp = ch.codePointAt(0);
  if (cp >= 32 && cp <= 126) return ASCII_WIDTHS[cp - 32] / 1000;
  if (cp >= 0x391 && cp <= 0x3a9) return 0.667;             // Greek capitals
  if (cp >= 0x3b1 && cp <= 0x3c9) return 0.556;             // Greek small letters
  if (BIG_OPS.has(ch)) return 0.72;
  if (ARROWS.has(ch)) return ch.length > 1 || cp >= 0x27f5 ? 1.2 : 1.0;
  if (MATH_OPS.has(ch)) return 0.584;
  if (DELIMS.has(ch)) return 0.333;
  if (cp >= 0x0300 && cp <= 0x036f) return 0;               // combining marks
  return 0.6;
}

/** Ink extent of one character above / below the baseline, in em. */
function charInkEm(ch, m) {
  const cap = m.capHeight, xh = m.xHeight;
  if (/\s/u.test(ch)) return null;
  if (ch === '−' || ch === '-') return { top: 0.31, bottom: 0 };
  if (ch === '_') return { top: 0, bottom: 0.15 };
  if ('.,'.includes(ch)) return { top: 0.1, bottom: ch === ',' ? 0.15 : 0 };
  if (BIG_OPS.has(ch)) return { top: 0.76, bottom: 0.24 };
  if (DELIMS.has(ch)) return { top: 0.73, bottom: 0.21 };
  if (MATH_OPS.has(ch) || ARROWS.has(ch)) return { top: 0.5, bottom: 0 };
  if (DESCENDER.has(ch)) return { top: ch === 'j' || ASCENDER_GREEK.has(ch) ? 0.73 : xh, bottom: 0.21 };
  if (ASCENDER_LOWER.has(ch) || ASCENDER_GREEK.has(ch)) return { top: 0.73, bottom: 0 };
  if (/\p{Ll}/u.test(ch)) return { top: ch === 'i' ? 0.72 : xh, bottom: 0 };
  return { top: cap, bottom: 0 };
}

const DEFAULT_METRICS = { ascent: 0.77, descent: 0.23, capHeight: 0.717, xHeight: 0.523 };

/**
 * Deterministic built-in measurer. `width(text, family, size, style)` and
 * `metrics(family, size, style)` → {ascent, descent, capHeight, xHeight, slant}
 * (slant = slant angle in degrees, negative for a right-leaning italic, as CoreText reports it).
 * The optional `ink(text, family, size, style)` → {top, bottom} gives the glyph ink extent above
 * and below the baseline (both ≥ 0) or null for blank text; measurers without it get an
 * estimate from the metrics.
 */
export const defaultMeasurer = {
  width(text, family, size, style) {
    let w = 0;
    for (const ch of text) w += charWidthEm(ch);
    if (style === 'bold' || style === 'boldItalic') w *= 1.06;
    return w * size;
  },
  metrics(family, size, style) {
    const m = DEFAULT_METRICS;
    return {
      ascent: m.ascent * size, descent: m.descent * size, capHeight: m.capHeight * size, xHeight: m.xHeight * size,
      slant: style === 'italic' || style === 'boldItalic' ? -12 : 0,
    };
  },
  ink(text, family, size, style) {
    const m = this.metrics(family, size, style);
    return estimateInk(text, size, m);
  },
};

function estimateInk(text, size, m) {
  const em = { capHeight: m.capHeight / size, xHeight: m.xHeight / size };
  let top = -Infinity, bottom = -Infinity;
  for (const ch of text) {
    const k = charInkEm(ch, em);
    if (!k) continue;
    top = Math.max(top, k.top);
    bottom = Math.max(bottom, k.bottom);
  }
  if (top === -Infinity) return null;
  return { top: Math.max(0, top * size), bottom: Math.max(0, bottom * size) };
}

let measurer = defaultMeasurer;
const boxCache = new Map();
const axisCache = new Map();
const metricsCache = new Map();

/** Installs the font measurer (see `defaultMeasurer`); null restores the built-in one. */
export function setTextMeasurer(m) {
  measurer = m ?? defaultMeasurer;
  boxCache.clear();
  axisCache.clear();
  metricsCache.clear();
}

export function getTextMeasurer() {
  return measurer;
}

function metrics(font) {
  const key = `${font.family}|${font.size}|${font.style}`;
  let m = metricsCache.get(key);
  if (!m) {
    m = measurer.metrics(font.family, font.size, font.style);
    metricsCache.set(key, m);
  }
  return m;
}

function ink(text, font) {
  if (typeof measurer.ink === 'function') return measurer.ink(text, font.family, font.size, font.style);
  return estimateInk(text, font.size, metrics(font));
}

// MARK: - Math boxes

/**
 * A laid-out piece of text. Coordinates are y-down relative to the baseline start;
 * `ascent`/`depth`/`inkTop`/`inkBottom` are distances above/below the baseline.
 */
class MathBox {
  constructor() {
    this.width = 0;
    this.ascent = 0;
    this.depth = 0;
    this.inkTop = 0;
    this.inkBottom = 0;
    this.runs = [];
    this.strokes = [];
    this.fills = [];
    /** Plain text: scripts use fixed offsets (so the classic `V_{DD}` look never changes). */
    this.simple = false;
    /** tan(slant) of a single italic run, for accent skew and italic correction. */
    this.slant = 0;
  }

  add(b, dx, dy) {
    for (const r of b.runs) this.runs.push({ ...r, origin: P(r.origin.x + dx, r.origin.y + dy) });
    if (dx !== 0 || dy !== 0) {
      const t = translation(dx, dy);
      for (const s of b.strokes) this.strokes.push({ ...s, path: s.path.transformed(t) });
      for (const f of b.fills) this.fills.push(f.transformed(t));
    } else {
      this.strokes.push(...b.strokes);
      this.fills.push(...b.fills);
    }
    this.width = Math.max(this.width, dx + b.width);
    this.ascent = Math.max(this.ascent, b.ascent - dy);
    this.depth = Math.max(this.depth, b.depth + dy);
    this.inkTop = Math.max(this.inkTop, b.inkTop - dy);
    this.inkBottom = Math.max(this.inkBottom, b.inkBottom + dy);
  }

  addStroke(p, w, cap = 'butt', join = 'miter') {
    this.strokes.push({ path: p, width: w, cap, join });
    this.cover(insetRect(p.bounds(), -w / 2, -w / 2));
  }

  addFill(p) {
    this.fills.push(p);
    this.cover(p.bounds());
  }

  /** Grows the vertical extent to include `r` (y-down, baseline-relative). Width is left alone. */
  cover(r) {
    if (r == null) return;
    this.ascent = Math.max(this.ascent, -r.y);
    this.depth = Math.max(this.depth, r.y + r.height);
    this.inkTop = Math.max(this.inkTop, -r.y);
    this.inkBottom = Math.max(this.inkBottom, r.y + r.height);
  }
}

// MARK: - Symbols

export const greekLower = {
  alpha: 'α', beta: 'β', gamma: 'γ', delta: 'δ', epsilon: 'ϵ', varepsilon: 'ε', zeta: 'ζ',
  eta: 'η', theta: 'θ', vartheta: 'ϑ', iota: 'ι', kappa: 'κ', lambda: 'λ', mu: 'μ', nu: 'ν',
  xi: 'ξ', pi: 'π', varpi: 'ϖ', rho: 'ρ', varrho: 'ϱ', sigma: 'σ', varsigma: 'ς', tau: 'τ',
  upsilon: 'υ', phi: 'φ', varphi: 'ϕ', chi: 'χ', psi: 'ψ', omega: 'ω',
};
export const greekUpper = {
  Gamma: 'Γ', Delta: 'Δ', Theta: 'Θ', Lambda: 'Λ', Xi: 'Ξ', Pi: 'Π', Sigma: 'Σ',
  Upsilon: 'Υ', Phi: 'Φ', Psi: 'Ψ', Omega: 'Ω',
};
export const binOps = {
  pm: '±', mp: '∓', times: '×', cdot: '·', div: '÷', circ: '∘', ast: '∗', star: '⋆',
  bullet: '•', oplus: '⊕', ominus: '⊖', otimes: '⊗', odot: '⊙', cup: '∪', cap: '∩',
  wedge: '∧', land: '∧', vee: '∨', lor: '∨', setminus: '∖', minus: '−',
};
export const relations = {
  approx: '≈', leq: '≤', le: '≤', geq: '≥', ge: '≥', neq: '≠', ne: '≠', equiv: '≡',
  sim: '∼', simeq: '≃', cong: '≅', propto: '∝', ll: '≪', gg: '≫', to: '→',
  rightarrow: '→', leftarrow: '←', gets: '←', leftrightarrow: '↔', Rightarrow: '⇒',
  Leftarrow: '⇐', Leftrightarrow: '⇔', implies: '⟹', iff: '⟺', longrightarrow: '⟶',
  longleftarrow: '⟵', mapsto: '↦', uparrow: '↑', downarrow: '↓', updownarrow: '↕',
  in: '∈', notin: '∉', ni: '∋', subset: '⊂', supset: '⊃', subseteq: '⊆', supseteq: '⊇',
  parallel: '∥', perp: '⊥', mid: '∣', triangleq: '≜', doteq: '≐', coloneqq: '≔',
};
export const ordSymbols = {
  infty: '∞', partial: '∂', nabla: '∇', ell: 'ℓ', hbar: 'ħ', prime: '′', emptyset: '∅',
  varnothing: '∅', forall: '∀', exists: '∃', neg: '¬', angle: '∠', triangle: '△',
  deg: '°', degree: '°', ldots: '…', dots: '…', cdots: '⋯', vdots: '⋮', ddots: '⋱',
  Re: 'ℜ', Im: 'ℑ', aleph: 'ℵ', therefore: '∴', because: '∵', surd: '√', top: '⊤',
  bot: '⊥', vert: '|', Vert: '‖', backslash: '\\', ohm: 'Ω', micro: 'µ', AA: 'Å',
  dagger: '†', checkmark: '✓', square: '□', diamond: '◇', sharp: '♯', flat: '♭',
  circledR: '®', copyright: '©',
};
export const openSymbols = { langle: '⟨', lbrace: '{', lfloor: '⌊', lceil: '⌈', lbrack: '[' };
export const closeSymbols = { rangle: '⟩', rbrace: '}', rfloor: '⌋', rceil: '⌉', rbrack: ']' };
export const bigOps = {
  sum: '∑', prod: '∏', coprod: '∐', int: '∫', iint: '∬', iiint: '∭', oint: '∮',
  bigcup: '⋃', bigcap: '⋂', bigoplus: '⨁', bigotimes: '⨂', bigvee: '⋁', bigwedge: '⋀',
};
export const functions = new Set([
  'sin', 'cos', 'tan', 'sec', 'csc', 'cot', 'sinh', 'cosh', 'tanh', 'coth', 'arcsin', 'arccos', 'arctan',
  'log', 'ln', 'lg', 'exp', 'lim', 'liminf', 'limsup', 'max', 'min', 'sup', 'inf', 'det', 'arg', 'dim',
  'ker', 'gcd', 'Pr', 'mod', 'bmod', 'sgn', 'sinc', 'erf', 'Tr', 'tr', 'rank',
]);
export const accents = {
  bar: 'bar', overline: 'overline', underline: 'underline', hat: 'hat', widehat: 'widehat',
  check: 'check', tilde: 'tilde', widetilde: 'widetilde', dot: 'dot', ddot: 'ddot', vec: 'vec',
  overrightarrow: 'overrightarrow', overleftarrow: 'overleftarrow',
};
export const spaces = {
  quad: 1, qquad: 2, enspace: 0.5, thinspace: 3.0 / 18, medspace: 4.0 / 18,
  thickspace: 5.0 / 18, negthinspace: -3.0 / 18, space: 0.28,
};
export const doubleStruck = { C: 'ℂ', N: 'ℕ', P: 'ℙ', Q: 'ℚ', R: 'ℝ', Z: 'ℤ', H: 'ℍ', E: '𝔼', 1: '𝟙' };

const has = (o, k) => Object.hasOwn(o, k);

// MARK: - Nodes
//
// {t:'text', s, upright, cls} | {t:'group', list} | {t:'scripts', base, sub, sup}
// {t:'frac', n, d, bar, shrink} (shrink: script levels added; dfrac 0, tfrac 1, frac -1 = auto)
// {t:'sqrt', body, index} | {t:'accent', kind, body} | {t:'delimited', l, list, r}
// {t:'bigDelim', d, scale, cls} | {t:'space', em} | {t:'stack', over, base, under}
// {t:'styled', style, math, list, cls} | {t:'bigOp', g}
// cls ∈ ord op bin rel open close punct; style ∈ auto roman italic bold boldItalic

const text = (s, upright, cls) => ({ t: 'text', s, upright, cls });
const group = (list) => ({ t: 'group', list });
const space = (em) => ({ t: 'space', em });
const styled = (style, math, list, cls) => ({ t: 'styled', style, math, list, cls });

const isLetter = (ch) => ch !== undefined && /^\p{L}/u.test(ch);
const isNumber = (ch) => ch !== undefined && /^\p{N}/u.test(ch);

/** Splits a string into user-perceived characters (Swift `Character`s). */
function characters(s) {
  if (typeof Intl !== 'undefined' && Intl.Segmenter) {
    return Array.from(new Intl.Segmenter(undefined, { granularity: 'grapheme' }).segment(s), (x) => x.segment);
  }
  return Array.from(s);
}

export function mathChar(ch) {
  if (isLetter(ch)) {
    const cp = ch.codePointAt(0);
    const upperGreek = cp >= 0x391 && cp <= 0x3a9;
    return text(ch, upperGreek, 'ord');
  }
  switch (ch) {
    case '-': return text('−', true, 'bin');
    case '*': return text('∗', true, 'bin');
    case "'": return text('′', true, 'ord');
    case '~': return space(0.28);
    default: break;
  }
  if (['+', '±', '∓', '×', '÷', '·', '∘', '⊕', '⊗', '∗', '−', '∪', '∩'].includes(ch)) return text(ch, true, 'bin');
  if (['=', '<', '>', '≤', '≥', '≠', '≈', '≡', '∼', '≃', '≅', '∝', '→', '←', '↔', '⇒', '⇐', '⇔',
    '≪', '≫', '∈', '∉', '⊂', '⊃', '⊆', '⊇', '∥', '⊥', ':', '↦', '≜'].includes(ch)) return text(ch, true, 'rel');
  if (ch === ',' || ch === ';') return text(ch, true, 'punct');
  if (ch === '(' || ch === '[') return text(ch, true, 'open');
  if ([')', ']', '!', '?'].includes(ch)) return text(ch, true, 'close');
  return text(ch, true, 'ord');
}

class Parser {
  constructor(s) {
    this.c = characters(s);
    this.i = 0;
  }

  hasClosingDollar(j) {
    let k = j;
    while (k < this.c.length) {
      if (this.c[k] === '\\') { k += 2; continue; }
      if (this.c[k] === '$') return true;
      k += 1;
    }
    return false;
  }

  skipSpaces() {
    while (this.i < this.c.length && this.c[this.i] === ' ') this.i += 1;
  }

  readName() {
    let name = '';
    while (this.i < this.c.length && isLetter(this.c[this.i])) { name += this.c[this.i]; this.i += 1; }
    return name;
  }

  attach(out, sub, node) {
    const last = out[out.length - 1];
    if (last && last.t === 'scripts' && (sub ? last.sub == null : last.sup == null)) {
      out[out.length - 1] = { t: 'scripts', base: last.base, sub: sub ? node : last.sub, sup: sub ? last.sup : node };
      return;
    }
    const base = out.length ? out.pop() : group([]);
    out.push({ t: 'scripts', base, sub: sub ? node : null, sup: sub ? null : node });
  }

  /** stop ∈ 'end' | 'brace' | 'dollar' | 'right' | 'bracket' */
  parseList(math, stop) {
    const out = [];
    let buf = '';
    const flush = () => {
      if (buf !== '') { out.push(text(buf, true, 'ord')); buf = ''; }
    };
    const emit = (n) => {
      if (!math && n.t === 'text') { buf += n.s; return; }
      flush();
      out.push(n);
    };
    const c = this.c;
    while (this.i < c.length) {
      const ch = c[this.i];
      if (ch === '}') {
        this.i += 1;
        if (stop === 'brace') { flush(); return out; }
      } else if (ch === ']' && stop === 'bracket') {
        this.i += 1;
        flush();
        return out;
      } else if (ch === '$' && stop === 'dollar') {
        this.i += 1;
        flush();
        return out;
      } else if (ch === '$' && !math && this.hasClosingDollar(this.i + 1)) {
        flush();
        this.i += 1;
        out.push(styled(null, true, this.parseList(true, 'dollar'), 'ord'));
      } else if (ch === '{') {
        flush();
        this.i += 1;
        out.push(group(this.parseList(math, 'brace')));
      } else if (ch === '_' || ch === '^') {
        flush();
        this.i += 1;
        const arg = math ? this.parseArg(true) : this.parseTextScript();
        this.attach(out, ch === '_', arg);
      } else if (ch === '\\') {
        this.i += 1;
        if (this.i >= c.length) { emit(text('\\', true, 'ord')); continue; }
        if (isLetter(c[this.i])) {
          const name = this.readName();
          if (name === 'right') {
            if (stop === 'right') { flush(); return out; }
            this.readDelim();
            continue;
          }
          const n = this.command(name, math);
          if (n) {
            emit(n);
            if (!math && n.t === 'text' && this.i < c.length && c[this.i] === ' ') this.i += 1;
          }
        } else {
          emit(this.escape(math));
        }
      } else {
        this.i += 1;
        if (math) {
          if (ch === ' ' || ch === '\t') continue;
          out.push(mathChar(ch));
        } else {
          buf += ch;
        }
      }
    }
    flush();
    return out;
  }

  /** `\` followed by a non-letter (the backslash is already consumed). */
  escape(math) {
    const ch = this.c[this.i];
    this.i += 1;
    switch (ch) {
      case ',': return space(3.0 / 18);
      case ':': case '>': return space(4.0 / 18);
      case ';': return space(5.0 / 18);
      case '!': return space(-3.0 / 18);
      case ' ': return math ? space(0.28) : text(' ', true, 'ord');
      case '{': return text('{', true, 'open');
      case '}': return text('}', true, 'close');
      case '|': return text('‖', true, 'ord');
      default: return text(ch, true, 'ord');
    }
  }

  /** One argument: a {group}, a \command or a single character. */
  parseArg(math) {
    this.skipSpaces();
    if (this.i >= this.c.length) return group([]);
    const ch = this.c[this.i];
    if (ch === '{') {
      this.i += 1;
      return group(this.parseList(math, 'brace'));
    }
    if (ch === '\\') {
      this.i += 1;
      if (this.i >= this.c.length) return text('\\', true, 'ord');
      if (isLetter(this.c[this.i])) return this.command(this.readName(), math) ?? group([]);
      return this.escape(math);
    }
    this.i += 1;
    return math ? mathChar(ch) : text(ch, true, 'ord');
  }

  /** Script argument outside math mode: `V_DD` takes the whole alphanumeric run (classic SchemX markup). */
  parseTextScript() {
    const c = this.c;
    if (this.i >= c.length) return group([]);
    if (c[this.i] === '{' || c[this.i] === '\\') return this.parseArg(false);
    let run = '';
    while (this.i < c.length && (isLetter(c[this.i]) || isNumber(c[this.i]))) { run += c[this.i]; this.i += 1; }
    if (run === '') { run += c[this.i]; this.i += 1; }
    return text(run, true, 'ord');
  }

  readDelim() {
    this.skipSpaces();
    const c = this.c;
    if (this.i >= c.length) return '';
    const ch = c[this.i];
    this.i += 1;
    if (ch === '\\') {
      if (this.i >= c.length) return '';
      if (!isLetter(c[this.i])) {
        const e = c[this.i];
        this.i += 1;
        return e === '|' ? '‖' : e;
      }
      switch (this.readName()) {
        case 'langle': return '⟨';
        case 'rangle': return '⟩';
        case 'lbrace': return '{';
        case 'rbrace': return '}';
        case 'lfloor': return '⌊';
        case 'rfloor': return '⌋';
        case 'lceil': return '⌈';
        case 'rceil': return '⌉';
        case 'vert': case 'lvert': case 'rvert': return '|';
        case 'Vert': case 'lVert': case 'rVert': return '‖';
        default: return '';
      }
    }
    switch (ch) {
      case '.': return '';
      case '<': return '⟨';
      case '>': return '⟩';
      default: return ch;
    }
  }

  list(n) {
    return n.t === 'group' ? n.list : [n];
  }

  command(name, math) {
    switch (name) {
      case 'frac': case 'dfrac': case 'tfrac': case 'cfrac': {
        const n = this.parseArg(math), d = this.parseArg(math);
        return { t: 'frac', n, d, bar: true, shrink: name === 'dfrac' || name === 'cfrac' ? 0 : name === 'tfrac' ? 1 : -1 };
      }
      case 'binom': case 'dbinom': case 'tbinom': {
        const n = this.parseArg(math), d = this.parseArg(math);
        const f = { t: 'frac', n, d, bar: false, shrink: name === 'dbinom' ? 0 : name === 'tbinom' ? 1 : -1 };
        return { t: 'delimited', l: '(', list: [f], r: ')' };
      }
      case 'sqrt': {
        this.skipSpaces();
        let index = null;
        if (this.i < this.c.length && this.c[this.i] === '[') {
          this.i += 1;
          index = group(this.parseList(math, 'bracket'));
        }
        return { t: 'sqrt', body: this.parseArg(math), index };
      }
      case 'left': {
        const l = this.readDelim();
        const body = this.parseList(math, 'right');
        return { t: 'delimited', l, list: body, r: this.readDelim() };
      }
      case 'big': case 'Big': case 'bigg': case 'Bigg': case 'bigl': case 'Bigl': case 'biggl': case 'Biggl':
      case 'bigr': case 'Bigr': case 'biggr': case 'Biggr': case 'bigm': case 'Bigm': case 'biggm': case 'Biggm': {
        const scale = name.startsWith('Bigg') ? 3.0 : name.startsWith('bigg') ? 2.4 : name.startsWith('Big') ? 1.8 : 1.2;
        const d = this.readDelim();
        const cls = name.endsWith('l') ? 'open' : name.endsWith('r') ? 'close' : name.endsWith('m') ? 'rel'
          : (d !== '' && '([{⟨⌊⌈'.includes(d) ? 'open' : d !== '' && ')]}⟩⌋⌉'.includes(d) ? 'close' : 'ord');
        return { t: 'bigDelim', d, scale, cls };
      }
      case 'overset': case 'stackrel': {
        const o = this.parseArg(math);
        return { t: 'stack', over: o, base: this.parseArg(math), under: null };
      }
      case 'underset': {
        const u = this.parseArg(math);
        return { t: 'stack', over: null, base: this.parseArg(math), under: u };
      }
      case 'text': case 'mbox': case 'textnormal': case 'hbox':
        return styled(null, false, this.list(this.parseArg(false)), 'ord');
      case 'textrm': case 'textup':
        return styled('roman', false, this.list(this.parseArg(false)), 'ord');
      case 'textit': case 'emph': case 'textsl':
        return styled('italic', false, this.list(this.parseArg(false)), 'ord');
      case 'textbf':
        return styled('bold', false, this.list(this.parseArg(false)), 'ord');
      case 'mathrm': case 'mathup': case 'mathsf': case 'mathtt': case 'rm':
        return styled('roman', null, this.list(this.parseArg(math)), 'ord');
      case 'mathit': case 'mathcal': case 'mathscr': case 'mathfrak':
        return styled('italic', null, this.list(this.parseArg(math)), 'ord');
      case 'mathbf':
        return styled('bold', null, this.list(this.parseArg(math)), 'ord');
      case 'boldsymbol': case 'bm':
        return styled('boldItalic', null, this.list(this.parseArg(math)), 'ord');
      case 'operatorname':
        return styled('roman', null, this.list(this.parseArg(math)), 'op');
      case 'mathbb': {
        const arg = this.list(this.parseArg(math));
        const mapped = arg.map((n) => {
          if (n.t === 'text' && characters(n.s).length === 1 && has(doubleStruck, n.s)) return text(doubleStruck[n.s], true, n.cls);
          return styled('bold', null, [n], 'ord');
        });
        return styled('roman', null, mapped, 'ord');
      }
      case 'displaystyle': case 'textstyle': case 'scriptstyle': case 'limits': case 'nolimits':
      case 'nonumber': case 'not': case 'middle':
        return null;
      default:
        break;
    }
    if (has(accents, name)) return { t: 'accent', kind: accents[name], body: this.parseArg(math) };
    if (has(spaces, name)) return space(spaces[name]);
    if (has(greekLower, name)) return text(greekLower[name], false, 'ord');
    if (has(greekUpper, name)) return text(greekUpper[name], true, 'ord');
    if (has(binOps, name)) return text(binOps[name], true, 'bin');
    if (has(relations, name)) return text(relations[name], true, 'rel');
    if (has(ordSymbols, name)) return text(ordSymbols[name], true, 'ord');
    if (has(openSymbols, name)) return text(openSymbols[name], true, 'open');
    if (has(closeSymbols, name)) return text(closeSymbols[name], true, 'close');
    if (has(bigOps, name)) return math ? { t: 'bigOp', g: bigOps[name] } : text(bigOps[name], true, 'op');
    if (functions.has(name)) {
      const n = name === 'bmod' ? 'mod' : name;
      return styled('roman', null, [text(n, true, 'ord')], name === 'bmod' ? 'bin' : 'op');
    }
    return text('\\' + name, true, 'ord');
  }
}

/** Parses label markup into a node list. */
export function parse(s) {
  return new Parser(s).parseList(false, 'end');
}

// MARK: - Fonts and environments

const font = (family, size, style) => ({ family, size, style });

function mathEnv(family, base, docItalic) {
  return { family, base, docItalic, level: 0, math: false, style: 'auto', fracDepth: 0 };
}
const envSize = (env) => env.base * Math.pow(0.7, Math.min(env.level, 2));
const script = (env, n = 1) => ({ ...env, level: env.level + n });

function fontFor(env, upright) {
  let st;
  switch (env.style) {
    case 'roman': st = 'regular'; break;
    case 'italic': st = 'italic'; break;
    case 'bold': st = 'bold'; break;
    case 'boldItalic': st = 'boldItalic'; break;
    default: st = env.math ? (upright ? 'regular' : 'italic') : (env.docItalic ? 'italic' : 'regular');
  }
  return font(env.family, envSize(env), st);
}

function xHeight(env) {
  return metrics(font(env.family, envSize(env), 'regular')).xHeight;
}

/** Math axis (centre of the minus sign) above the baseline. */
function axis(env) {
  const size = envSize(env);
  const key = `${env.family}|${size}`;
  if (axisCache.has(key)) return axisCache.get(key);
  const b = textBox('−', font(env.family, size, 'regular'));
  const a = b.inkTop > 0 ? (b.inkTop - b.inkBottom) / 2 : xHeight(env) / 2;
  axisCache.set(key, a);
  return a;
}

// MARK: - Layout of nodes

function textBox(s, f) {
  const b = new MathBox();
  const m = metrics(f);
  b.width = measurer.width(s, f.family, f.size, f.style);
  b.ascent = m.ascent;
  b.depth = m.descent;
  const k = ink(s, f);
  if (k) {
    b.inkTop = Math.max(0, k.top);
    b.inkBottom = Math.max(0, k.bottom);
  }
  b.runs = [{ text: s, origin: P(0, 0), family: f.family, size: f.size, style: f.style, width: b.width }];
  b.simple = true;
  const sl = m.slant ?? 0;
  if (sl !== 0) b.slant = Math.abs(Math.tan((sl * Math.PI) / 180));
  return b;
}

function mclass(n) {
  switch (n.t) {
    case 'text': return n.cls;
    case 'space': return null;
    case 'scripts': return mclass(n.base) ?? 'ord';
    case 'styled': return n.cls;
    case 'bigDelim': return n.cls;
    case 'bigOp': return 'op';
    case 'stack': return mclass(n.base) ?? 'ord';
    default: return 'ord';
  }
}

/** TeX inter-atom spacing in mu (1/18 em). */
function atomGap(l, r, scr) {
  const pair = `${l}|${r}`;
  switch (pair) {
    case 'ord|op': case 'op|ord': case 'op|op': case 'close|op': return 3;
    case 'ord|bin': case 'bin|ord': case 'bin|op': case 'bin|open': case 'close|bin': return scr ? 0 : 4;
    case 'ord|rel': case 'rel|ord': case 'rel|op': case 'rel|open': case 'close|rel': case 'op|rel': return scr ? 0 : 5;
    default: break;
  }
  if (l === 'punct') return scr ? 0 : 3;
  return 0;
}

function layoutList(nodes, env) {
  const boxes = nodes.map((n) => layoutNode(n, env));
  const cls = env.math ? nodes.map(mclass) : nodes.map(() => null);
  if (env.math) {
    const idx = cls.map((c, i) => (c != null ? i : -1)).filter((i) => i >= 0);
    idx.forEach((j, k) => {
      if (cls[j] !== 'bin') return;
      const prev = k > 0 ? cls[idx[k - 1]] : null;
      const next = k + 1 < idx.length ? cls[idx[k + 1]] : null;
      const badPrev = prev != null ? ['bin', 'op', 'rel', 'open', 'punct'].includes(prev) : true;
      const badNext = next != null ? ['rel', 'close', 'punct'].includes(next) : true;
      if (badPrev || badNext) cls[j] = 'ord';
    });
  }
  const box = new MathBox();
  let x = 0;
  let prev = null;
  boxes.forEach((b, k) => {
    const c = cls[k];
    if (c != null) {
      if (prev != null) x += (atomGap(prev, c, env.level > 0) * envSize(env)) / 18;
      prev = c;
    }
    box.add(b, x, 0);
    x += b.width;
  });
  box.width = x;
  if (boxes.length === 1) {
    box.simple = boxes[0].simple;
    box.slant = boxes[0].slant;
  } else if (boxes.length === 0) {
    box.simple = true;
  }
  return box;
}

function layoutNode(node, env) {
  switch (node.t) {
    case 'text':
      return textBox(node.s, fontFor(env, node.upright));
    case 'group':
      return layoutList(node.list, env);
    case 'styled': {
      const e = { ...env };
      if (node.style != null) e.style = node.style;
      if (node.math != null) e.math = node.math;
      return layoutList(node.list, e);
    }
    case 'space': {
      const b = new MathBox();
      b.width = node.em * envSize(env);
      return b;
    }
    case 'scripts':
      return scriptsBox(node.base, node.sub, node.sup, env);
    case 'frac':
      return fracBox(node.n, node.d, node.bar, node.shrink, env);
    case 'sqrt':
      return sqrtBox(node.body, node.index, env);
    case 'accent':
      return accentBox(node.kind, node.body, env);
    case 'delimited': {
      const B = layoutList(node.list, env);
      const a = axis(env), size = envSize(env);
      const e = Math.max(B.inkTop - a, B.inkBottom + a, 0) + 0.1 * size;
      const L = delimBox(node.l, 2 * e, env), Rb = delimBox(node.r, 2 * e, env);
      const b = new MathBox();
      b.add(L, 0, 0);
      b.add(B, L.width, 0);
      b.add(Rb, L.width + B.width, 0);
      b.width = L.width + B.width + Rb.width;
      return b;
    }
    case 'bigDelim':
      return node.d === '' ? new MathBox() : drawDelim(node.d, node.scale * envSize(env), env);
    case 'stack': {
      const B = layoutNode(node.base, env), se = script(env);
      const O = node.over ? layoutNode(node.over, se) : null;
      const U = node.under ? layoutNode(node.under, se) : null;
      const W = Math.max(B.width, O?.width ?? 0, U?.width ?? 0);
      const g = 0.1 * envSize(env);
      const b = new MathBox();
      b.add(B, (W - B.width) / 2, 0);
      if (O) b.add(O, (W - O.width) / 2, -(B.inkTop + g + O.inkBottom));
      if (U) b.add(U, (W - U.width) / 2, B.inkBottom + g + U.inkTop);
      b.width = W;
      return b;
    }
    case 'bigOp': {
      const size = envSize(env);
      const scale = '∫∬∭∮'.includes(node.g) ? 1.6 : 1.3;
      const B = textBox(node.g, font(env.family, size * scale, 'regular'));
      const center = (B.inkTop - B.inkBottom) / 2;
      const b = new MathBox();
      b.add(B, 0, center - axis(env));
      b.width = B.width;
      return b;
    }
    default:
      return new MathBox();
  }
}

function scriptsBox(base, sub, sup, env) {
  const B = layoutNode(base, env);
  const se = script(env);
  const size = envSize(env), xh = xHeight(env);
  const S = sup ? layoutNode(sup, se) : null, D = sub ? layoutNode(sub, se) : null;
  let u = 0.36 * size, v = 0.24 * size;
  if (!B.simple) {
    u = Math.max(u, B.inkTop - 0.3 * envSize(se));
    v = Math.max(v, B.inkBottom + 0.1 * envSize(se));
  }
  if (S) u = Math.max(u, S.inkBottom + xh / 4);
  if (D) v = Math.max(v, D.inkTop - 0.8 * xh);
  if (S && D) {
    const gap = (u - S.inkBottom) - (D.inkTop - v);
    const minGap = 0.2 * size;
    if (gap < minGap) v += minGap - gap;
  }
  const ic = env.math ? B.slant * B.inkTop * 0.4 : 0;
  const out = new MathBox();
  out.add(B, 0, 0);
  if (S) out.add(S, B.width + ic, -u);
  if (D) out.add(D, B.width, v);
  out.width = Math.max(B.width + ic + (S?.width ?? 0), B.width + (D?.width ?? 0));
  if (env.math) out.width += 0.04 * size;
  return out;
}

function fracBox(n, d, bar, shrink, env) {
  const fe = script(env, shrink >= 0 ? shrink : (env.fracDepth === 0 ? 0 : 1));
  fe.fracDepth += 1;
  const N = layoutNode(n, fe), Dn = layoutNode(d, fe);
  const size = envSize(env), a = axis(env);
  const t = bar ? Math.max(0.055 * size, 0.4) : 0;
  const g = (bar ? 0.12 : 0.2) * size;
  const pad = 0.1 * size;
  const W = Math.max(N.width, Dn.width) + 2 * pad;
  const b = new MathBox();
  b.add(N, (W - N.width) / 2, -(a + t / 2 + g + N.inkBottom));
  b.add(Dn, (W - Dn.width) / 2, -a + t / 2 + g + Dn.inkTop);
  if (bar) {
    const p = new Path();
    p.moveTo(P(pad * 0.4, -a));
    p.lineTo(P(W - pad * 0.4, -a));
    b.addStroke(p, t);
  }
  b.width = W;
  return b;
}

function sqrtBox(body, index, env) {
  const B = layoutNode(body, env);
  const size = envSize(env);
  const t = Math.max(0.055 * size, 0.4);
  const capH = metrics(font(env.family, size, 'regular')).capHeight;
  const top = Math.max(B.inkTop, capH) + 0.14 * size;
  const bot = Math.max(B.inkBottom, 0) + 0.06 * size;
  const H = top + bot;
  const rw = Math.min(0.62 * size, 0.38 * size + 0.08 * H);
  const I = index ? layoutNode(index, script(env, 2)) : null;
  const sx = I ? Math.max(0, I.width - rw * 0.5) : 0;
  const tickY = -bot + H * 0.42;
  // y-up geometry, flipped into y-down below.
  const p0 = P(sx, -tickY);
  const p1 = P(sx + 0.22 * rw, -(tickY + 0.07 * size));
  const p2 = P(sx + 0.5 * rw, bot);
  const p3 = P(sx + rw, -top);
  const p4 = P(sx + rw + 0.06 * size + B.width + 0.06 * size, -top);
  const b = new MathBox();
  b.addStroke(new Path().addLines([p0, p1, p2, p3, p4]), t, 'butt', 'round');
  b.addStroke(new Path().addLines([p1, p2]), t * 1.8, 'butt', 'round');
  b.add(B, sx + rw + 0.06 * size, 0);
  if (I) b.add(I, sx + 0.5 * rw - I.width, -(tickY + 0.12 * size + I.inkBottom));
  b.width = p4.x + 0.04 * size;
  return b;
}

function accentBox(k, body, env) {
  const B = layoutNode(body, env);
  const b = new MathBox();
  b.add(B, 0, 0);
  b.width = B.width;
  b.simple = B.simple;
  const size = envSize(env);
  const t = Math.max(0.06 * size, 0.4);
  const a = Math.max(B.inkTop, xHeight(env));
  const skew = B.simple ? B.slant * a * 0.5 : 0;
  const cx = B.width / 2 + skew;
  const g = 0.1 * size;
  const p = new Path();
  switch (k) {
    case 'bar': case 'overline': {
      const inset = k === 'bar' ? B.width * 0.06 : 0;
      const y = -(a + 0.13 * size);
      p.moveTo(P(inset + skew, y));
      p.lineTo(P(B.width - inset + skew, y));
      b.addStroke(p, 0.07 * size);
      break;
    }
    case 'underline': {
      const y = Math.max(B.inkBottom, 0) + 0.12 * size;
      p.moveTo(P(0, y));
      p.lineTo(P(B.width, y));
      b.addStroke(p, 0.07 * size);
      break;
    }
    case 'hat': case 'widehat': case 'check': {
      const w = k === 'widehat' ? Math.max(0.45 * size, B.width * 0.95) : 0.42 * size;
      const h = k === 'widehat' ? Math.min(0.32 * size, 0.16 * size + 0.04 * w) : 0.17 * size;
      const y0 = -(a + g);
      if (k === 'check') p.addLines([P(cx - w / 2, y0 - h), P(cx, y0), P(cx + w / 2, y0 - h)]);
      else p.addLines([P(cx - w / 2, y0), P(cx, y0 - h), P(cx + w / 2, y0)]);
      b.addStroke(p, t);
      break;
    }
    case 'tilde': case 'widetilde': {
      const w = k === 'widetilde' ? Math.max(0.45 * size, B.width * 0.95) : 0.45 * size;
      const h = k === 'widetilde' ? Math.min(0.22 * size, 0.12 * size + 0.03 * w) : 0.12 * size;
      const y0 = -(a + g + h / 2);
      p.moveTo(P(cx - w / 2, y0 + h * 0.25));
      p.curveTo(P(cx - w * 0.15, y0 - h * 1.1), P(cx + w * 0.15, y0 + h * 1.1), P(cx + w / 2, y0 - h * 0.25));
      b.addStroke(p, t * 1.1, 'round', 'round');
      break;
    }
    case 'dot': case 'ddot': {
      const r = 0.065 * size;
      const y = -(a + g + r);
      const xs = k === 'dot' ? [cx] : [cx - 0.12 * size, cx + 0.12 * size];
      for (const x of xs) p.addEllipse(R(x - r, y - r, 2 * r, 2 * r));
      b.addFill(p);
      break;
    }
    case 'vec': case 'overrightarrow': case 'overleftarrow': {
      const y = -(a + g + 0.08 * size);
      const x0 = k === 'vec' ? cx - 0.24 * size : skew;
      const x1 = k === 'vec' ? cx + 0.24 * size : B.width + skew;
      const hl = 0.14 * size, hw = 0.09 * size;
      p.moveTo(P(x0, y));
      p.lineTo(P(x1, y));
      if (k === 'overleftarrow') {
        p.moveTo(P(x0 + hl, y - hw)); p.lineTo(P(x0, y)); p.lineTo(P(x0 + hl, y + hw));
      } else {
        p.moveTo(P(x1 - hl, y - hw)); p.lineTo(P(x1, y)); p.lineTo(P(x1 - hl, y + hw));
      }
      b.addStroke(p, t * 0.9, 'round', 'round');
      break;
    }
    default: break;
  }
  return b;
}

/** A delimiter of total height `H` centred on the math axis; small ones use the font's glyph. */
function delimBox(d, H, env) {
  if (d === '') {
    const b = new MathBox();
    b.width = 0.1 * envSize(env);
    return b;
  }
  if (H <= 1.2 * envSize(env)) {
    const b = textBox(d, font(env.family, envSize(env), 'regular'));
    b.simple = false;
    return b;
  }
  return drawDelim(d, H, env);
}

function drawDelim(d, H, env) {
  const size = envSize(env), a = axis(env);
  const top = -a - H / 2, bot = -a + H / 2, mid = -a;
  const t = Math.max(0.055 * size, 0.4);
  const narrow = d === '|' || d === '‖' || d === '/';
  const w = narrow ? 0.32 * size : Math.min(0.55 * size, 0.28 * size + 0.05 * H);
  let key = d;
  let mirror = false;
  switch (d) {
    case ')': key = '('; mirror = true; break;
    case ']': key = '['; mirror = true; break;
    case '}': key = '{'; mirror = true; break;
    case '⟩': key = '⟨'; mirror = true; break;
    case '⌋': key = '⌊'; mirror = true; break;
    case '⌉': key = '⌈'; mirror = true; break;
    default: break;
  }
  const x0 = 0.18 * w, x1 = 0.85 * w, xm = 0.5 * w;
  const p = new Path();
  let fill = false;
  let sw = t * 1.25;
  let join = 'miter';
  switch (key) {
    case '(': {
      fill = true;
      const th = t * (1.3 + (0.25 * H) / size);
      const xl = 0.15 * w;
      p.moveTo(P(x1, top));
      p.quadTo(P(2 * xl - x1, mid), P(x1, bot));
      p.quadTo(P(2 * (xl + th) - x1, mid), P(x1, top));
      p.close();
      break;
    }
    case '[': p.addLines([P(x1, top), P(x0, top), P(x0, bot), P(x1, bot)]); break;
    case '⌊': p.addLines([P(x0, top), P(x0, bot), P(x1, bot)]); break;
    case '⌈': p.addLines([P(x1, top), P(x0, top), P(x0, bot)]); break;
    case '⟨': p.addLines([P(x1, top), P(x0, mid), P(x1, bot)]); break;
    case '{': {
      const q = Math.min(0.25 * size, H * 0.15);
      p.moveTo(P(x1, top));
      p.quadTo(P(xm, top), P(xm, top + q));
      p.lineTo(P(xm, mid - q));
      p.quadTo(P(xm, mid), P(x0, mid));
      p.quadTo(P(xm, mid), P(xm, mid + q));
      p.lineTo(P(xm, bot - q));
      p.quadTo(P(xm, bot), P(x1, bot));
      sw = t * 1.3;
      join = 'round';
      break;
    }
    case '|':
      p.moveTo(P(xm, top)); p.lineTo(P(xm, bot));
      break;
    case '‖':
      for (const x of [xm - 0.07 * size, xm + 0.07 * size]) { p.moveTo(P(x, top)); p.lineTo(P(x, bot)); }
      break;
    case '/':
      p.moveTo(P(x0, bot)); p.lineTo(P(x1, top));
      break;
    default: {
      const b = textBox(d, font(env.family, envSize(env), 'regular'));
      b.simple = false;
      return b;
    }
  }
  const path = mirror ? p.transformed(affine(-1, 0, 0, 1, w, 0)) : p;
  const b = new MathBox();
  if (fill) b.addFill(path); else b.addStroke(path, sw, 'butt', join);
  b.width = w;
  return b;
}

// MARK: - Layout of labels

/** One label line, typeset with its baseline at y = 0 (cached: labels are re-laid out on every redraw). */
function lineBox(line, family, size, italic) {
  const key = `${family}|${size}|${italic}|${line}`;
  const hit = boxCache.get(key);
  if (hit) return hit;
  const b = layoutList(parse(line), mathEnv(family, size, italic));
  if (boxCache.size > 4000) boxCache.clear();
  boxCache.set(key, b);
  return b;
}

/** Lays out a TextItem with the document's font settings (`fontFamily`, `italic`). */
export function layout(item, s) {
  const lay = { runs: [], strokes: [], fills: [], bounds: null };
  if (item.lines.length === 0) return lay;
  const italic = item.italic ?? s.italic;
  const size = item.size;
  const m = metrics(font(s.fontFamily, size, italic ? 'italic' : 'regular'));
  const capH = m.capHeight, asc = m.ascent, desc = m.descent;
  const lineH = size * 1.22;
  const boxes = item.lines.map((l) => lineBox(l, s.fontFamily, size, italic));
  // Lines taller than plain text with single scripts (fractions, radicals…) get extra room,
  // so ordinary labels keep exactly their classic placement.
  const plainUp = Math.max(asc, 0.36 * size + 0.7 * asc) + 0.01 * size;
  const plainDown = Math.max(desc, 0.24 * size + 0.7 * desc) + 0.01 * size;
  const extraUp = boxes.map((b) => Math.max(0, b.ascent - plainUp));
  const extraDown = boxes.map((b) => Math.max(0, b.depth - plainDown));
  const rel = [];
  let y = 0;
  for (let k = 0; k < boxes.length; k++) {
    if (k > 0) y += lineH + extraDown[k - 1] + extraUp[k];
    rel.push(y);
  }
  let first;
  switch (item.v) {
    case 'top': first = item.anchor.y + capH + extraUp[0]; break;
    case 'bottom': first = item.anchor.y - y - size * 0.2 - extraDown[boxes.length - 1]; break;
    default: first = item.anchor.y - (-capH - extraUp[0] + y + extraDown[boxes.length - 1]) / 2;
  }
  boxes.forEach((box, k) => {
    let x0;
    switch (item.h) {
      case 'left': x0 = item.anchor.x; break;
      case 'right': x0 = item.anchor.x - box.width; break;
      default: x0 = item.anchor.x - box.width / 2;
    }
    const baseline = first + rel[k];
    if (box.runs.length === 0 && box.strokes.length === 0 && box.fills.length === 0) {
      lay.bounds = unionRect(lay.bounds, { x: x0, y: baseline - capH, width: 0, height: capH });
      return;
    }
    const placed = new MathBox();
    placed.add(box, x0, baseline);
    lay.runs.push(...placed.runs);
    lay.strokes.push(...placed.strokes);
    lay.fills.push(...placed.fills);
    lay.bounds = unionRect(lay.bounds, { x: x0, y: baseline - box.ascent, width: box.width, height: box.ascent + box.depth });
    for (const st of placed.strokes) lay.bounds = unionRect(lay.bounds, insetRect(st.path.bounds(), -st.width / 2, -st.width / 2));
    for (const f of placed.fills) lay.bounds = unionRect(lay.bounds, f.bounds());
  });
  return lay;
}

/** Texts of the glyph runs a label produces (self-test helper). */
export function runTexts(s) {
  return layout(textItem([s], P(0, 0), { size: 12 }), { fontFamily: 'Helvetica', italic: false }).runs.map((r) => r.text);
}

// MARK: - Drawing

// The installed family that renders a document family name (e.g. Helvetica → Nimbus Sans), as the
// host's font configuration resolves it. Browsers apply their own, different substitutions to
// unknown names, so the app shell installs the resolution it also uses for glyph outlines.
let familyAliases = new Map();

/** Installs `Map(document family → installed family)`; callers re-install the measurer afterwards. */
export function setFamilyAliases(map) {
  familyAliases = new Map(map ?? []);
}

/** The installed family that draws `family` (the name itself when no alias is installed). */
export function resolvedFamily(family) {
  return familyAliases.get(family) ?? family;
}

/** CSS font shorthand for a run (canvas `ctx.font`). */
export function cssFont(family, size, style) {
  const italic = style === 'italic' || style === 'boldItalic' ? 'italic ' : '';
  const bold = style === 'bold' || style === 'boldItalic' ? 'bold ' : '';
  const generic = /times|serif|palatino/i.test(family) ? 'serif' : 'sans-serif';
  const real = resolvedFamily(family);
  const list = real !== family ? `"${real}", "${family}"` : `"${family}"`;
  return `${italic}${bold}${size}px ${list}, ${generic}`;
}

/** Draws a layout into a Canvas-2D context whose user space is y-down drawing units. */
export function draw(lay, ctx, color) {
  for (const r of lay.runs) {
    ctx.save();
    ctx.fillStyle = color;
    ctx.font = cssFont(r.family, r.size, r.style);
    ctx.textAlign = 'left';
    ctx.textBaseline = 'alphabetic';
    ctx.fillText(r.text, r.origin.x, r.origin.y);
    ctx.restore();
  }
  for (const s of lay.strokes) {
    ctx.save();
    ctx.strokeStyle = color;
    ctx.lineWidth = s.width;
    ctx.lineCap = s.cap;
    ctx.lineJoin = s.join;
    ctx.setLineDash([]);
    ctx.beginPath();
    s.path.toCanvas(ctx);
    ctx.stroke();
    ctx.restore();
  }
  if (lay.fills.length > 0) {
    ctx.save();
    ctx.fillStyle = color;
    ctx.beginPath();
    for (const f of lay.fills) f.toCanvas(ctx);
    ctx.fill();
    ctx.restore();
  }
}

// Glyph outlines need the font files, which only the app shell can read: the exporter's
// `outlineText` option calls a provider installed with `setOutlineProvider` in exporter.mjs.

export const TextEngine = { parse, layout, runTexts, draw, textItem, setTextMeasurer, cssFont, setFamilyAliases, resolvedFamily };
