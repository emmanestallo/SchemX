// Text measurer for the text engine, backed by the canvas 2D API so that layout and drawing use
// exactly the same fonts. Everything is measured at a large reference size and scaled: the
// browser rounds font-box metrics to whole pixels at small sizes, while advances scale linearly.

import { cssFont, setTextMeasurer, setFamilyAliases } from '../model/textengine.mjs';

const REF = 1000;
const ITALIC_SLANT = -12;   // degrees; the font files are not read here
const MAX_CACHED = 20000;

export function canvasMeasurer() {
  const ctx = document.createElement('canvas').getContext('2d');
  let current = '';
  const widths = new Map();
  const inks = new Map();
  const faces = new Map();

  const use = (family, style) => {
    const f = cssFont(family, REF, style);
    if (f !== current) {
      ctx.font = f;
      current = f;
    }
  };

  const face = (family, style) => {
    const key = `${family}|${style}`;
    let m = faces.get(key);
    if (!m) {
      use(family, style);
      const h = ctx.measureText('H');
      const x = ctx.measureText('x');
      m = {
        ascent: h.fontBoundingBoxAscent, descent: h.fontBoundingBoxDescent,
        capHeight: h.actualBoundingBoxAscent, xHeight: x.actualBoundingBoxAscent,
      };
      faces.set(key, m);
    }
    return m;
  };

  const cached = (map, key, compute) => {
    let v = map.get(key);
    if (v === undefined) {
      if (map.size > MAX_CACHED) map.clear();
      v = compute();
      map.set(key, v);
    }
    return v;
  };

  return {
    width(text, family, size, style) {
      const w = cached(widths, `${family}|${style}|${text}`, () => {
        use(family, style);
        return ctx.measureText(text).width;
      });
      return (w * size) / REF;
    },
    metrics(family, size, style) {
      const m = face(family, style);
      const k = size / REF;
      return {
        ascent: m.ascent * k, descent: m.descent * k, capHeight: m.capHeight * k, xHeight: m.xHeight * k,
        slant: style === 'italic' || style === 'boldItalic' ? ITALIC_SLANT : 0,
      };
    },
    ink(text, family, size, style) {
      const r = cached(inks, `${family}|${style}|${text}`, () => {
        if (text.trim() === '') return null;
        use(family, style);
        const t = ctx.measureText(text);
        const blank = t.actualBoundingBoxLeft + t.actualBoundingBoxRight === 0
          && t.actualBoundingBoxAscent + t.actualBoundingBoxDescent === 0;
        return blank ? null : { top: t.actualBoundingBoxAscent, bottom: t.actualBoundingBoxDescent };
      });
      return r && { top: (r.top * size) / REF, bottom: (r.bottom * size) / REF };
    },
  };
}

/** Installs the canvas measurer with this machine's font substitutions (`{family: installed family}`). */
export function installFonts(aliases) {
  setFamilyAliases(new Map(Object.entries(aliases)));
  setTextMeasurer(canvasMeasurer());
}
