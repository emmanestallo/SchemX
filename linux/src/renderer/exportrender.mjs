// Export in the renderer: PNG/JPG drawn by the real renderer on an offscreen canvas (with the
// resolution stored in the file), SVG from the model's writer (glyph outlines fetched from the
// main process, which reads the font files), and PDF printed by the main process from the SVG.
// Always black on white.

import { prepare, svg as svgText, setOutlineProvider } from '../model/exporter.mjs';
import { renderItems } from '../model/symbols.mjs';
import { layout as layoutText, resolvedFamily } from '../model/textengine.mjs';
import { Path, P } from '../model/geometry.mjs';
import { pngSetDPI, jpegSetDPI } from './imagemeta.mjs';

/** Same pixel budget as the macOS app; the canvas itself is limited to 32767 px per side. */
const MAX_PIXELS = 400_000_000;
const MAX_SIDE = 32767;

export class ExportError extends Error {}

/** `{canvas, rect}` with the drawing at `scale` px per unit, or null when there is nothing to draw. */
export function rasterCanvas(doc, ids, { scale, margin, transparent }) {
  const prep = prepare(doc, ids, margin);
  if (!prep) return null;
  const { items, rect } = prep;
  const w = Math.ceil(rect.width * scale), h = Math.ceil(rect.height * scale);
  if (!(w > 0 && h > 0)) return null;
  if (w * h >= MAX_PIXELS || w > MAX_SIDE || h > MAX_SIDE) {
    throw new ExportError(`The image would be ${w} × ${h} px, which is too large; choose a lower resolution.`);
  }
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new ExportError(`Cannot create a ${w} × ${h} px image.`);
  if (!transparent) {
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, w, h);
  }
  ctx.setTransform(scale, 0, 0, scale, -rect.x * scale, -rect.y * scale);
  renderItems(items, ctx, doc.settings, '#000000', '#ffffff');
  return { canvas, rect };
}

function canvasBytes(canvas, type, quality) {
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (!blob) { reject(new ExportError(`The ${type} encoder failed.`)); return; }
      blob.arrayBuffer().then((b) => resolve(new Uint8Array(b)), reject);
    }, type, quality);
  });
}

/** PNG or JPG bytes tagged with 72·scale dpi (1 unit = 1 pt), or null when there is nothing to draw. */
export async function rasterBytes(doc, ids, { format, scale, margin, transparent }) {
  const r = rasterCanvas(doc, ids, { scale, margin, transparent: format === 'png' && transparent });
  if (!r) return null;
  const dpi = 72 * scale;
  if (format === 'jpg') return { data: jpegSetDPI(await canvasBytes(r.canvas, 'image/jpeg', 0.95), dpi), rect: r.rect };
  return { data: pngSetDPI(await canvasBytes(r.canvas, 'image/png'), dpi), rect: r.rect };
}

/** The 4× PNG (margin 4) that copies put on the system clipboard. */
export async function clipboardPNG(doc, ids) {
  const r = await rasterBytes(doc, ids, { format: 'png', scale: 4, margin: 4, transparent: false });
  return r?.data ?? null;
}

const runKey = (r) => `${r.family}\u0000${r.style}\u0000${r.size}\u0000${r.text}`;

/** Fetches the glyph outlines of every text run of the drawing and installs them as the outline provider. */
async function installOutlines(api, doc, items) {
  const runs = new Map();
  for (const it of items) {
    if (it.type !== 'text') continue;
    for (const r of layoutText(it.item, doc.settings).runs) {
      runs.set(runKey(r), { text: r.text, family: r.family, size: r.size, style: r.style });
    }
  }
  const list = [...runs.values()];
  const outlines = list.length ? await api.glyphOutlines(list) : [];
  const byKey = new Map(list.map((r, i) => [runKey(r), outlines[i]]));
  setOutlineProvider((lay) => {
    const p = new Path();
    for (const r of lay.runs) {
      const o = byKey.get(runKey(r));
      if (!o) throw new ExportError(`No glyph outlines for "${r.text}".`);
      const at = (x, y) => P(r.origin.x + x, r.origin.y + y);
      for (const [op, ...n] of o.cmds) {
        if (op === 'M') p.moveTo(at(n[0], n[1]));
        else if (op === 'L') p.lineTo(at(n[0], n[1]));
        else if (op === 'Q') p.quadTo(at(n[0], n[1]), at(n[2], n[3]));
        else if (op === 'C') p.curveTo(at(n[0], n[1]), at(n[2], n[3]), at(n[4], n[5]));
        else p.close();
      }
    }
    return p;
  });
}

/** SVG text; with `outlines` the glyphs are paths taken from the installed font files. */
export async function svgExport(api, doc, ids, { margin, transparent, outlines }) {
  const prep = prepare(doc, ids, margin);
  if (!prep) return null;
  if (!outlines) return { data: svgText(doc, ids, { margin, transparent }), rect: prep.rect };
  await installOutlines(api, doc, prep.items);
  try {
    return { data: svgText(doc, ids, { margin, transparent, outlineText: true }), rect: prep.rect };
  } finally {
    setOutlineProvider(null);
  }
}

/** Vector PDF, one page of exactly the drawing's size (1 unit = 1 pt), text kept as text. */
export async function pdfExport(api, doc, ids, { margin, transparent }) {
  const prep = prepare(doc, ids, margin);
  if (!prep) return null;
  // The substitute this machine draws the family with comes first, as on the canvas.
  const families = (f) => (resolvedFamily(f) !== f ? [resolvedFamily(f), f] : [f]);
  const text = svgText(doc, ids, { margin, transparent, families });
  const data = await api.printPDF({ svg: text, width: prep.rect.width, height: prep.rect.height });
  return { data, rect: prep.rect };
}

/** `{data, rect}` for export options `{format, scale, margin, transparent, outlineText}`, or null when empty. */
export function exportData(api, doc, ids, o) {
  switch (o.format) {
    case 'png': case 'jpg': return rasterBytes(doc, ids, o);
    case 'svg': return svgExport(api, doc, ids, { margin: o.margin, transparent: o.transparent, outlines: o.outlineText });
    case 'pdf': return pdfExport(api, doc, ids, { margin: o.margin, transparent: o.transparent });
    default: throw new ExportError(`Unknown export format "${o.format}".`);
  }
}
