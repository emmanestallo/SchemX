// Resolution metadata for exported raster images, so a 4× export (288 dpi) lands at the drawing's
// natural size in documents: a PNG `pHYs` chunk and the JFIF density of a JPEG. Pure module.

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

/** CRC-32 (ISO 3309, as used by PNG) of `bytes`. */
export function crc32(bytes, start = 0, end = bytes.length) {
  let c = 0xFFFFFFFF;
  for (let i = start; i < end; i++) c = CRC_TABLE[(c ^ bytes[i]) & 0xFF] ^ (c >>> 8);
  return (c ^ 0xFFFFFFFF) >>> 0;
}

const PNG_SIGNATURE = [137, 80, 78, 71, 13, 10, 26, 10];
const u32 = (b, i) => ((b[i] << 24) | (b[i + 1] << 16) | (b[i + 2] << 8) | b[i + 3]) >>> 0;
const type = (b, i) => String.fromCharCode(b[i], b[i + 1], b[i + 2], b[i + 3]);

function pngChunks(png) {
  if (png.length < 8 || PNG_SIGNATURE.some((v, i) => png[i] !== v)) throw new Error('not a PNG image');
  const chunks = [];
  let i = 8;
  while (i + 12 <= png.length) {
    const len = u32(png, i);
    const end = i + 12 + len;
    if (end > png.length) throw new Error('truncated PNG chunk');
    chunks.push({ type: type(png, i + 4), start: i, end, data: i + 8, len });
    i = end;
  }
  if (i !== png.length) throw new Error('trailing bytes after the PNG chunks');
  return chunks;
}

/** A copy of `png` whose only `pHYs` chunk states `dpi` (pixels per metre, unit = metre), before the first IDAT. */
export function pngSetDPI(png, dpi) {
  const chunks = pngChunks(png);
  const ppm = Math.round(dpi / 0.0254);
  const phys = new Uint8Array(21);
  const dv = new DataView(phys.buffer);
  dv.setUint32(0, 9);
  phys.set([0x70, 0x48, 0x59, 0x73], 4);          // "pHYs"
  dv.setUint32(8, ppm);
  dv.setUint32(12, ppm);
  phys[16] = 1;                                     // unit: metre
  dv.setUint32(17, crc32(phys, 4, 17));
  const parts = [png.subarray(0, 8)];
  let inserted = false;
  for (const c of chunks) {
    if (c.type === 'pHYs') continue;
    if (c.type === 'IDAT' && !inserted) { parts.push(phys); inserted = true; }
    parts.push(png.subarray(c.start, c.end));
  }
  if (!inserted) throw new Error('PNG has no image data');
  const outBytes = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) { outBytes.set(p, o); o += p.length; }
  return outBytes;
}

/** `{x, y}` in dots per inch from the `pHYs` chunk, or null; throws when the chunk's CRC is wrong. */
export function pngDPI(png) {
  for (const c of pngChunks(png)) {
    if (c.type !== 'pHYs') continue;
    if (crc32(png, c.start + 4, c.end - 4) !== u32(png, c.end - 4)) throw new Error('pHYs chunk has a wrong CRC');
    if (png[c.data + 8] !== 1) return null;
    return { x: u32(png, c.data) * 0.0254, y: u32(png, c.data + 4) * 0.0254 };
  }
  return null;
}

/** `{width, height}` from the PNG header. */
export function pngSize(png) {
  const ihdr = pngChunks(png)[0];
  if (ihdr?.type !== 'IHDR') throw new Error('PNG does not start with IHDR');
  return { width: u32(png, ihdr.data), height: u32(png, ihdr.data + 4) };
}

/** A copy of `jpg` whose JFIF APP0 segment states `dpi` (inserted after SOI when missing). */
export function jpegSetDPI(jpg, dpi) {
  if (jpg[0] !== 0xFF || jpg[1] !== 0xD8) throw new Error('not a JPEG image');
  const d = Math.max(1, Math.min(65535, Math.round(dpi)));
  const isJFIF = jpg[2] === 0xFF && jpg[3] === 0xE0 && type(jpg, 6) === 'JFIF' && jpg[10] === 0;
  if (isJFIF) {
    const outBytes = jpg.slice();
    outBytes[13] = 1;                                // units: dots per inch
    outBytes[14] = d >> 8; outBytes[15] = d & 255;
    outBytes[16] = d >> 8; outBytes[17] = d & 255;
    return outBytes;
  }
  const app0 = [0xFF, 0xE0, 0, 16, 0x4A, 0x46, 0x49, 0x46, 0, 1, 1, 1, d >> 8, d & 255, d >> 8, d & 255, 0, 0];
  const outBytes = new Uint8Array(jpg.length + app0.length);
  outBytes.set(jpg.subarray(0, 2), 0);
  outBytes.set(app0, 2);
  outBytes.set(jpg.subarray(2), 2 + app0.length);
  return outBytes;
}

/** `{units, x, y}` from the JFIF APP0 segment, or null. */
export function jpegDensity(jpg) {
  if (!(jpg[2] === 0xFF && jpg[3] === 0xE0 && type(jpg, 6) === 'JFIF')) return null;
  return { units: jpg[13], x: (jpg[14] << 8) | jpg[15], y: (jpg[16] << 8) | jpg[17] };
}
