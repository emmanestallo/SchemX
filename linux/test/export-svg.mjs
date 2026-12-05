// Writes one SVG per built-in example (schematics and the timing diagram) and per self-test scenario:
//   node test/export-svg.mjs <outdir>
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { EXAMPLES } from '../src/model/examples.mjs';
import { scenarios } from '../src/model/selftest.mjs';
import { svg } from '../src/model/exporter.mjs';
import { installWaveform } from '../src/model/waveform.mjs';

const out = process.argv[2];
if (!out) {
  console.error('usage: node test/export-svg.mjs <outdir>');
  process.exit(2);
}
mkdirSync(out, { recursive: true });
installWaveform();
const jobs = [];
for (const ex of EXAMPLES) jobs.push([`example-${ex.id}`, ex.build()]);
for (const [name, doc] of scenarios()) jobs.push([`scenario-${name}`, doc]);
for (const [name, doc] of jobs) {
  const file = join(out, `${name}.svg`);
  const text = svg(doc);
  writeFileSync(file, text);
  console.log(`wrote ${file} (${text.length} bytes)`);
}
