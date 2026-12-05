// Command-line modes run in the renderer (they need the canvas text measurer): --export,
// --selftest, --style-sheet without a visible UI; --snapshot, --uitest, --uitest-extra,
// --uitest-wave and --uitest-wave-extra in the real window. Results go back to the main process,
// which writes the files and exits.

import { decodeSchematic } from '../model/document.mjs';
import { exampleNamed } from '../model/examples.mjs';
import { resolvedFamily } from '../model/textengine.mjs';
import { run as runSelfTest } from '../model/selftest.mjs';
import { drawStyleSheet, STYLE_SHEET_SIZE } from '../model/stylesheet.mjs';
import { exportData } from './exportrender.mjs';
import { pngSetDPI } from './imagemeta.mjs';
import { applyTheme } from './themes.mjs';
import { runUITest, runExtraTest } from './uitest.mjs';
import { runWaveTest, runWaveExtraTest } from './uiwavetest.mjs';
import { installFonts } from './measurer.mjs';

/** Modes that need no window contents. */
export const HEADLESS_MODES = ['export', 'selftest', 'style-sheet'];
/** Modes that start with a new waveform tab instead of a schematic. */
export const WAVE_TEST_MODES = ['uitest-wave', 'uitest-wave-extra'];

export const nextFrame = () => new Promise((r) => requestAnimationFrame(() => r()));

class CliError extends Error {}

function cliDocument(init) {
  if (init.example) {
    const ex = exampleNamed(init.example);
    if (!ex) throw new CliError(`unknown example "${init.example}"`);
    return ex.build();
  }
  const f = init.openFiles[0];
  if (!f) throw new CliError('give a .schemx file or --example id');
  if (f.error) throw new CliError(`cannot read ${f.path}: ${f.error}`);
  try {
    return decodeSchematic(f.text);
  } catch (e) {
    throw new CliError(`${f.path}: ${e.message}`);
  }
}

/** Makes sure the drawing's font family has its installed substitute resolved before layout. */
async function resolveDocumentFont(api, init, doc) {
  const fam = doc.settings.fontFamily;
  if (resolvedFamily(fam) !== fam || fam in init.aliases) return;
  const r = await api.resolveFonts([fam]);
  Object.assign(init.aliases, r);
  installFonts(init.aliases);
}

async function exportMode(api, init) {
  const doc = cliDocument(init);
  await resolveDocumentFont(api, init, doc);
  const format = init.cli.format === 'jpeg' ? 'jpg' : init.cli.format;
  const o = { format, scale: init.cli.scale, margin: init.cli.margin, transparent: false, outlineText: init.cli.outlines };
  const r = await exportData(api, doc, null, o);
  if (!r) throw new CliError('nothing to export (the drawing is empty)');
  const lines = [`${format}: ${r.rect.width} × ${r.rect.height} pt`];
  if (format === 'png' || format === 'jpg') {
    lines.push(`  ${Math.ceil(r.rect.width * o.scale)} × ${Math.ceil(r.rect.height * o.scale)} px at ${72 * o.scale} dpi`);
  }
  return { ok: true, data: r.data, lines };
}

function selfTestMode() {
  const lines = [];
  const t0 = performance.now();
  const ok = runSelfTest({ log: (s) => lines.push(s) });
  lines.push(`selftest ${ok ? 'passed' : 'FAILED'} in ${((performance.now() - t0) / 1000).toFixed(1)} s (canvas text measurer)`);
  return { ok, lines };
}

async function styleSheetMode() {
  const { cellW, cellH, headW } = STYLE_SHEET_SIZE;
  const scale = 3;
  const W = headW + cellW * 4, H = cellH * 4;
  const canvas = document.createElement('canvas');
  canvas.width = W * scale;
  canvas.height = H * scale;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.scale(scale, scale);
  drawStyleSheet(ctx);
  const blob = await new Promise((r) => canvas.toBlob(r, 'image/png'));
  if (!blob) throw new CliError('PNG encoding failed');
  const data = pngSetDPI(new Uint8Array(await blob.arrayBuffer()), 72 * scale);
  return { ok: true, data, lines: [`style sheet ${canvas.width} × ${canvas.height} px`] };
}

async function snapshotMode(init, app, shell) {
  if (init.theme) app.setTheme(init.theme);
  applyTheme(app.theme);
  await document.fonts.ready;
  shell.renderNow();
  await nextFrame();
  await nextFrame();
  shell.renderNow();
  await new Promise((r) => setTimeout(r, 300));
  return { ok: true, capture: true, lines: [`snapshot of “${app.active?.title}” in ${app.theme}`] };
}

export async function runHeadless(api, init, app, shell) {
  let result;
  try {
    switch (init.mode) {
      case 'export': result = await exportMode(api, init); break;
      case 'selftest': result = selfTestMode(); break;
      case 'style-sheet': result = await styleSheetMode(); break;
      case 'snapshot': result = await snapshotMode(init, app, shell); break;
      case 'uitest': result = await runUITest(api, app, shell); break;
      case 'uitest-extra': result = await runExtraTest(api, init, app, shell); break;
      case 'uitest-wave': result = await runWaveTest(api, app, shell); break;
      case 'uitest-wave-extra': result = await runWaveExtraTest(api, init, app, shell); break;
      default: throw new CliError(`unknown mode ${init.mode}`);
    }
  } catch (e) {
    result = { ok: false, lines: [`${init.mode}: ${e instanceof CliError ? e.message : (e.stack ?? e.message)}`] };
  }
  await api.cli.done(result);
}
