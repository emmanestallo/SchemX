// File-format round trip over the example files: decode → encode must reproduce every key and
// value of the original; keys the original lacks may only be coded keys at their default values
// (what the macOS app writes when it re-saves an older file). decode → encode → decode is stable.
import { readFileSync, readdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { decodeSchematic, encodeSchematic, docsEqual, deepEqual, newElement, newWire } from '../src/model/document.mjs';

const dir = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'examples');
const files = readdirSync(dir).filter((f) => f.endsWith('.schemx')).sort();
const elementDefaults = { ...newElement('nmos'), pos: [0, 0], labelOffset: [0, 0] };
const wireDefaults = { ...newWire([]), points: [] };

let failures = 0;
function compareRecord(where, orig, out, defaults, problems) {
  for (const k of Object.keys(orig)) {
    if (!deepEqual(orig[k], out[k])) problems.push(`${where}.${k}: ${JSON.stringify(orig[k])} → ${JSON.stringify(out[k])}`);
  }
  for (const k of Object.keys(out)) {
    if (k in orig) continue;
    if (!(k in defaults) || k === 'id' || !deepEqual(out[k], defaults[k])) problems.push(`${where}.${k}: added with ${JSON.stringify(out[k])}`);
  }
}

for (const f of files) {
  const text = readFileSync(join(dir, f), 'utf8');
  const orig = JSON.parse(text);
  const problems = [];
  let doc, encoded;
  try {
    doc = decodeSchematic(text);
    encoded = encodeSchematic(doc);
  } catch (err) {
    console.log(`FAIL ${f}: ${err.message}`);
    failures += 1;
    continue;
  }
  const out = JSON.parse(encoded);
  const top = new Set([...Object.keys(orig), ...Object.keys(out)]);
  for (const k of top) {
    if (k === 'elements' || k === 'wires') continue;
    if (!deepEqual(orig[k], out[k])) problems.push(`${k}: ${JSON.stringify(orig[k])?.slice(0, 80)} → ${JSON.stringify(out[k])?.slice(0, 80)}`);
  }
  if ((orig.elements ?? []).length !== out.elements.length) problems.push('element count changed');
  (orig.elements ?? []).forEach((e, i) => compareRecord(`elements[${i}]`, e, out.elements[i] ?? {}, elementDefaults, problems));
  if ((orig.wires ?? []).length !== out.wires.length) problems.push('wire count changed');
  (orig.wires ?? []).forEach((w, i) => compareRecord(`wires[${i}]`, w, out.wires[i] ?? {}, wireDefaults, problems));
  const again = decodeSchematic(encoded);
  if (!docsEqual(again, doc)) problems.push('decode → encode → decode differs from decode');
  if (encodeSchematic(again) !== encoded) problems.push('second encode differs from the first');
  const added = new Set();
  for (const e of out.elements) for (const k of Object.keys(e)) if (!(k in (orig.elements?.[0] ?? {}))) added.add(k);
  if (problems.length) {
    failures += 1;
    console.log(`FAIL ${f}`);
    for (const p of problems.slice(0, 10)) console.log(`  ${p}`);
  } else {
    const note = added.size ? ` (+${added.size} coded keys at defaults)` : '';
    console.log(`OK   ${f}: ${out.elements.length} elements, ${out.wires.length} wires${out.wave ? ', waveform kept' : ''}${note}`);
  }
}
process.exit(failures ? 1 : 0);
