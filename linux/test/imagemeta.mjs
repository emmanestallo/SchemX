// Checks the raster resolution metadata writers on hand-built images: a PNG gets exactly one pHYs
// chunk before IDAT with a valid CRC, and a JPEG's JFIF density is set or inserted.
import { deflateSync } from 'node:zlib';
import { crc32, pngSetDPI, pngDPI, pngSize, jpegSetDPI, jpegDensity } from '../src/renderer/imagemeta.mjs';

let failures = 0;
const check = (ok, msg) => { if (!ok) { failures += 1; console.log(`FAIL ${msg}`); } };

function chunk(type, data) {
  const b = new Uint8Array(12 + data.length);
  const dv = new DataView(b.buffer);
  dv.setUint32(0, data.length);
  for (let i = 0; i < 4; i++) b[4 + i] = type.charCodeAt(i);
  b.set(data, 8);
  dv.setUint32(8 + data.length, crc32(b, 4, 8 + data.length));
  return b;
}

function png(w, h, extra = []) {
  const ihdr = new Uint8Array(13);
  const dv = new DataView(ihdr.buffer);
  dv.setUint32(0, w); dv.setUint32(4, h);
  ihdr.set([8, 2, 0, 0, 0], 8);
  const raw = new Uint8Array(h * (1 + 3 * w));
  const parts = [new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), ...extra,
    chunk('IDAT', deflateSync(raw)), chunk('IEND', new Uint8Array(0))];
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
}

// The standard check value of CRC-32.
check(crc32(new TextEncoder().encode('123456789')) === 0xCBF43926, 'crc32 check value');

const base = png(3, 2);
check(pngDPI(base) === null, 'plain PNG has no pHYs');
const tagged = pngSetDPI(base, 288);
const d = pngDPI(tagged);
check(d && Math.abs(d.x - 288) < 0.05 && Math.abs(d.y - 288) < 0.05, `pHYs 288 dpi (got ${JSON.stringify(d)})`);
check(pngSize(tagged).width === 3 && pngSize(tagged).height === 2, 'size kept');
const twice = pngSetDPI(pngSetDPI(base, 72), 576);
check(Math.abs(pngDPI(twice).x - 576) < 0.05, 're-tagging replaces the chunk');
const count = new TextDecoder('latin1').decode(twice).split('pHYs').length - 1;
check(count === 1, `exactly one pHYs chunk (got ${count})`);
const idat = new TextDecoder('latin1').decode(tagged).indexOf('IDAT');
const phys = new TextDecoder('latin1').decode(tagged).indexOf('pHYs');
check(phys > 0 && phys < idat, 'pHYs before IDAT');

const jfif = new Uint8Array([0xFF, 0xD8, 0xFF, 0xE0, 0, 16, 0x4A, 0x46, 0x49, 0x46, 0, 1, 1, 0, 0, 1, 0, 1, 0, 0, 0xFF, 0xD9]);
const j = jpegDensity(jpegSetDPI(jfif, 288));
check(j && j.units === 1 && j.x === 288 && j.y === 288, `JFIF density set (got ${JSON.stringify(j)})`);
const bare = new Uint8Array([0xFF, 0xD8, 0xFF, 0xDB, 0, 2, 0xFF, 0xD9]);
const j2 = jpegDensity(jpegSetDPI(bare, 144));
check(j2 && j2.units === 1 && j2.x === 144, 'JFIF segment inserted');

console.log(failures ? `imagemeta: ${failures} failure(s)` : 'imagemeta: all checks passed');
process.exit(failures ? 1 : 0);
