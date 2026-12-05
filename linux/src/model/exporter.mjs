// Export preparation and SVG writer. Pure module (raster and PDF export belong to the app shell).

import { fmt, insetRect } from './geometry.mjs';
import { sceneItems, itemsBounds, dashPattern } from './symbols.mjs';
import { layout as layoutText } from './textengine.mjs';

export const EXPORT_FORMATS = ['png', 'jpg', 'svg', 'pdf'];
export const formatIsRaster = (f) => f === 'png' || f === 'jpg';

/** Default export options. */
export function exportOptions() {
  return {
    format: 'png',
    /** Pixels per drawing unit for PNG/JPG (1 unit = 1 pt, so 4× ≈ 288 dpi). */
    scale: 4,
    margin: 10,
    transparent: false,
    /** SVG only: convert text to glyph outlines so it looks identical without the font installed. */
    outlineText: false,
    selectionOnly: false,
  };
}

/** Scene items and the whole-unit page rectangle, or null when there is nothing to draw. */
export function prepare(doc, ids, margin) {
  const items = sceneItems(doc, ids ?? null);
  const b = itemsBounds(items, doc.settings);
  if (b == null || !(b.width > 0 || b.height > 0)) return null;
  const r = insetRect(b, -margin, -margin);
  // Whole units keep raster edges crisp.
  const x0 = Math.floor(r.x), y0 = Math.floor(r.y);
  const rect = { x: x0, y: y0, width: Math.ceil(r.x + r.width) - x0, height: Math.ceil(r.y + r.height) - y0 };
  return { items, rect };
}

export function escapeXML(s) {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

// Text-to-outline conversion needs the font files, which the app shell reads: it installs a provider
// `(layout) → Path` returning the glyph outlines of `layout.runs`, placed on the run origins.
// Rules, radicals and accents of a layout are already vector paths; they are written as such in
// both modes (stroked paths look identical and stay exact without a path stroker).
let outlineProvider = null;

export function setOutlineProvider(fn) {
  outlineProvider = fn;
}

/**
 * SVG text of the drawing (optionally only the ids in the Set `ids`).
 * Options: `{margin = 10, transparent = false, outlineText = false, families = null}`. `outlineText`
 * throws until an outline provider is installed, rather than silently writing text. `families(family)`
 * may return the font-family names to list for a run (default: the run's family), e.g. to put the
 * installed substitute first when the SVG is rendered on this machine.
 */
export function svg(doc, ids = null, { margin = 10, transparent = false, outlineText = false, families = null } = {}) {
  if (outlineText && !outlineProvider) throw new Error('SVG export with text as outlines is not available yet.');
  const prep = prepare(doc, ids, margin);
  if (!prep) return '<svg xmlns="http://www.w3.org/2000/svg" width="1" height="1"/>\n';
  const { items, rect } = prep;
  const s = doc.settings;
  let out = '<?xml version="1.0" encoding="UTF-8"?>\n'
    + `<svg xmlns="http://www.w3.org/2000/svg" width="${fmt(rect.width)}pt" height="${fmt(rect.height)}pt" `
    + `viewBox="${fmt(rect.x)} ${fmt(rect.y)} ${fmt(rect.width)} ${fmt(rect.height)}">\n`;
  if (!transparent) {
    out += `<rect x="${fmt(rect.x)}" y="${fmt(rect.y)}" width="${fmt(rect.width)}" height="${fmt(rect.height)}" fill="#ffffff"/>\n`;
  }
  out += '<g fill="none" stroke="#000000" stroke-linecap="round" stroke-linejoin="miter" stroke-miterlimit="4">\n';
  for (const it of items) {
    switch (it.type) {
      case 'stroke': {
        let attrs = `stroke-width="${fmt(it.width)}"`;
        if (it.dashed) attrs += ` stroke-linecap="butt" stroke-dasharray="${dashPattern(it.width).map(fmt).join(' ')}"`;
        out += `<path d="${it.path.toSVG()}" ${attrs}/>\n`;
        break;
      }
      case 'fill':
        out += `<path d="${it.path.toSVG()}" fill="#000000" stroke="none"/>\n`;
        break;
      case 'fillBG':
        out += `<path d="${it.path.toSVG()}" fill="#ffffff" stroke="none"/>\n`;
        break;
      case 'text': {
        const lay = layoutText(it.item, s);
        if (outlineText) {
          const glyphs = outlineProvider(lay);
          if (!glyphs.isEmpty) out += `<path d="${glyphs.toSVG()}" fill="#000000" stroke="none"/>\n`;
        } else {
          for (const r of lay.runs) {
            const italic = r.style === 'italic' || r.style === 'boldItalic' ? ' font-style="italic"' : '';
            const bold = r.style === 'bold' || r.style === 'boldItalic' ? ' font-weight="bold"' : '';
            const fam = r.family.toLowerCase();
            const fallback = fam.includes('times') || fam.includes('serif') || fam.includes('palatino') ? 'serif' : 'sans-serif';
            const names = (families ? families(r.family) : [r.family]).map((f) => `'${escapeXML(f)}'`).join(', ');
            out += `<text x="${fmt(r.origin.x)}" y="${fmt(r.origin.y)}" font-family="${names}, ${fallback}" `
              + `font-size="${fmt(r.size)}"${italic}${bold} fill="#000000" stroke="none" xml:space="preserve">${escapeXML(r.text)}</text>\n`;
          }
        }
        for (const st of lay.strokes) {
          out += `<path d="${st.path.toSVG()}" stroke-width="${fmt(st.width)}" stroke-linecap="${st.cap}" stroke-linejoin="${st.join}"/>\n`;
        }
        for (const f of lay.fills) out += `<path d="${f.toSVG()}" fill="#000000" stroke="none"/>\n`;
        break;
      }
      default:
        break;
    }
  }
  out += '</g>\n</svg>\n';
  return out;
}

export const Exporter = { prepare, svg, fmt, escape: escapeXML, exportOptions, setOutlineProvider };
