'use strict';
// SchemX main process: window, application menu, dialogs, file I/O, export writing, PDF printing,
// clipboard, settings store, glyph outlines for SVG export, command-line modes and the
// single-instance lock. The renderer never touches the file system: it may only read or write
// paths this process handed out (dialog results, command-line and dropped files, recent files).

const { app, BrowserWindow, Menu, dialog, ipcMain, clipboard, nativeImage, ClipboardItem } = require('electron');
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const { execFile } = require('node:child_process');
const { pathToFileURL } = require('node:url');

const APP_NAME = 'SchemX';
const MAX_RECENT = 12;
const MAX_FILE_BYTES = 64 * 1024 * 1024;
const HEADLESS_TIMEOUT_MS = 120000;
const THEMES = [['darkModern', 'Dark Modern'], ['darkPlus', 'Dark+'], ['lightModern', 'Light Modern']];
const THEME_BG = { darkModern: '#1f1f1f', darkPlus: '#1e1e1e', lightModern: '#ffffff' };
/** Font names of the macOS app's list; those that this machine's font configuration maps to a real substitute are offered. */
const PREFERRED_FONTS = ['Helvetica', 'Helvetica Neue', 'Arial', 'Times New Roman', 'Palatino', 'Georgia',
  'Avenir Next', 'Menlo', 'CMU Serif', 'Latin Modern Roman'];

// MARK: - Command line

/**
 * Arguments after the executable, without the app folder when started as `electron <folder>`.
 * Chromium moves its switches in front of the folder in a second instance's command line, so the
 * folder is the first non-switch argument rather than argv[1].
 */
function userArgs(argv) {
  const rest = argv.slice(1);
  if (!process.defaultApp) return rest;
  const i = rest.findIndex((x) => !x.startsWith('-'));
  return i < 0 ? rest : [...rest.slice(0, i), ...rest.slice(i + 1)];
}

function parseArgs(argv, cwd) {
  const a = {
    mode: null, out: null, files: [], scale: 4, outlines: false, margin: 10, example: null, theme: null,
    saveExample: null, errors: [],
  };
  const next = (i, flag) => {
    if (i + 1 >= argv.length) { a.errors.push(`${flag} needs a value`); return null; }
    return argv[i + 1];
  };
  const number = (v, flag, min, max) => {
    const n = Number(v);
    if (!Number.isFinite(n) || n < min || n > max) { a.errors.push(`${flag} must be a number from ${min} to ${max}`); return null; }
    return n;
  };
  const modeWithOut = {
    '--export': 'export', '--snapshot': 'snapshot', '--uitest': 'uitest', '--uitest-extra': 'uitest-extra',
    '--uitest-wave': 'uitest-wave', '--uitest-wave-extra': 'uitest-wave-extra', '--style-sheet': 'style-sheet',
  };
  for (let i = 0; i < argv.length; i++) {
    const s = argv[i];
    if (modeWithOut[s]) {
      a.mode = modeWithOut[s];
      const v = next(i, s); if (v != null) { a.out = path.resolve(cwd, v); i += 1; }
    } else if (s === '--selftest') {
      a.mode = 'selftest';
    } else if (s === '--save-example') {
      if (i + 2 >= argv.length) { a.errors.push('--save-example needs an example id and an output file'); break; }
      a.saveExample = { id: argv[i + 1], out: path.resolve(cwd, argv[i + 2]) };
      i += 2;
    } else if (s === '--scale') {
      const v = next(i, s); if (v != null) { a.scale = number(v, s, 0.25, 16) ?? a.scale; i += 1; }
    } else if (s === '--margin') {
      const v = next(i, s); if (v != null) { a.margin = number(v, s, 0, 1000) ?? a.margin; i += 1; }
    } else if (s === '--outlines') {
      a.outlines = true;
    } else if (s === '--example') {
      const v = next(i, s); if (v != null) { a.example = v; i += 1; }
    } else if (s === '--theme') {
      const v = next(i, s); if (v != null) { a.theme = v; i += 1; }
    } else if (s.startsWith('-')) {
      // Chromium and Electron switches (--no-sandbox, --ozone-platform=x11, …) are not ours.
    } else {
      a.files.push(path.resolve(cwd, s));
    }
  }
  if (a.theme != null && !THEMES.some(([id]) => id === a.theme)) a.errors.push(`unknown theme "${a.theme}" (${THEMES.map(([id]) => id).join(', ')})`);
  return a;
}

const args = parseArgs(userArgs(process.argv), process.cwd());
const headless = args.mode != null || args.saveExample != null;

// Command-line runs get a private profile so they neither touch the user's settings nor hand
// their files to a running window through the single-instance lock.
let headlessProfile = null;
if (headless) {
  headlessProfile = fs.mkdtempSync(path.join(os.tmpdir(), 'schemx-run-'));
  app.setPath('userData', headlessProfile);
}
app.setName(APP_NAME);

function out(line) { process.stdout.write(line + '\n'); }
function err(line) { process.stderr.write(line + '\n'); }

function finish(code) {
  app.exit(code);
}

// MARK: - Files

/** Writes `data` next to `file` and renames it into place, so a failed write never truncates the old file. */
async function writeAtomic(file, data) {
  const tmp = path.join(path.dirname(file), `.${path.basename(file)}.${process.pid}.${Date.now()}.tmp`);
  try {
    const fh = await fsp.open(tmp, 'wx', 0o644);
    try {
      await fh.writeFile(data);
      await fh.sync();
    } finally {
      await fh.close();
    }
    await fsp.rename(tmp, file);
  } catch (e) {
    await fsp.rm(tmp, { force: true });
    throw e;
  }
}

function writeAtomicSync(file, data) {
  const tmp = path.join(path.dirname(file), `.${path.basename(file)}.${process.pid}.${Date.now()}.tmp`);
  try {
    fs.writeFileSync(tmp, data, { flag: 'wx', mode: 0o644 });
    fs.renameSync(tmp, file);
  } catch (e) {
    fs.rmSync(tmp, { force: true });
    throw e;
  }
}

/** Paths the renderer may read or write. */
const allowedPaths = new Set();
function allow(p) {
  const r = path.resolve(p);
  allowedPaths.add(r);
  return r;
}

async function readDocumentFile(p) {
  const file = path.resolve(p);
  try {
    const st = await fsp.stat(file);
    if (!st.isFile()) return { path: file, error: 'It is not a file.' };
    if (st.size > MAX_FILE_BYTES) return { path: file, error: `It is too large (${Math.round(st.size / 1048576)} MB).` };
    return { path: file, text: await fsp.readFile(file, 'utf8') };
  } catch (e) {
    return { path: file, error: e.code === 'ENOENT' ? 'The file does not exist.' : e.message };
  }
}

// MARK: - Settings

const DEFAULT_SETTINGS = {
  theme: 'darkModern', showGrid: true, wheelZooms: false, sidebarMode: 'components', showInspector: true,
  sidebarWidth: 250, inspectorWidth: 280, collapsedSections: [], collapsedWaveSections: [],
  export: { format: 'png', scale: 4, margin: 10, transparent: false, outlines: false, selectionOnly: false },
  styleDefaults: {}, recentFiles: [], exportDir: null, window: null,
};

const isBool = (v) => typeof v === 'boolean';
const isNum = (v, lo, hi) => typeof v === 'number' && Number.isFinite(v) && v >= lo && v <= hi;
const isStr = (v) => typeof v === 'string' && v.length < 4096;
const SETTINGS_SCHEMA = {
  theme: (v) => THEMES.some(([id]) => id === v),
  showGrid: isBool, wheelZooms: isBool, showInspector: isBool,
  sidebarMode: (v) => v === null || v === 'components' || v === 'examples',
  sidebarWidth: (v) => isNum(v, 120, 1000), inspectorWidth: (v) => isNum(v, 120, 1000),
  collapsedSections: (v) => Array.isArray(v) && v.length < 100 && v.every(isStr),
  collapsedWaveSections: (v) => Array.isArray(v) && v.length < 100 && v.every(isStr),
  export: (v) => v !== null && typeof v === 'object' && ['png', 'jpg', 'svg', 'pdf'].includes(v.format)
    && [1, 2, 4, 8].includes(v.scale) && [0, 5, 10, 20].includes(v.margin)
    && isBool(v.transparent) && isBool(v.outlines) && isBool(v.selectionOnly),
  styleDefaults: (v) => v !== null && typeof v === 'object' && !Array.isArray(v)
    && Object.entries(v).every(([k, x]) => k.startsWith('style.') && (isStr(x) || isBool(x) || isNum(x, -1e6, 1e6))),
};

let settings = structuredClone(DEFAULT_SETTINGS);
let settingsTimer = null;
const settingsFile = () => path.join(app.getPath('userData'), 'settings.json');

function loadSettings() {
  let raw;
  try {
    raw = fs.readFileSync(settingsFile(), 'utf8');
  } catch (e) {
    if (e.code !== 'ENOENT') err(`settings: cannot read ${settingsFile()}: ${e.message}; using defaults`);
    return;
  }
  let o;
  try {
    o = JSON.parse(raw);
  } catch (e) {
    err(`settings: ${settingsFile()} is not valid JSON (${e.message}); using defaults`);
    return;
  }
  for (const [k, check] of Object.entries(SETTINGS_SCHEMA)) if (k in o && check(o[k])) settings[k] = o[k];
  if (Array.isArray(o.recentFiles)) settings.recentFiles = o.recentFiles.filter(isStr).slice(0, MAX_RECENT);
  if (isStr(o.exportDir)) settings.exportDir = o.exportDir;
  const w = o.window;
  if (w && ['x', 'y', 'width', 'height'].every((k) => isNum(w[k], -1e5, 1e5)) && isBool(w.maximized)) settings.window = w;
  for (const p of settings.recentFiles) allow(p);
}

function scheduleSettingsWrite() {
  if (headless) return;
  clearTimeout(settingsTimer);
  settingsTimer = setTimeout(() => {
    settingsTimer = null;
    writeAtomic(settingsFile(), JSON.stringify(settings, null, 2)).catch((e) => err(`settings: cannot write: ${e.message}`));
  }, 300);
}

function flushSettings() {
  if (headless || settingsTimer == null) return;
  clearTimeout(settingsTimer);
  settingsTimer = null;
  writeAtomicSync(settingsFile(), JSON.stringify(settings, null, 2));
}

function addRecent(p) {
  settings.recentFiles = [p, ...settings.recentFiles.filter((x) => x !== p)].slice(0, MAX_RECENT);
  scheduleSettingsWrite();
  rebuildMenu();
}

// MARK: - Fonts (fontconfig)

function run(cmd, argv) {
  return new Promise((resolve, reject) => {
    execFile(cmd, argv, { encoding: 'utf8', timeout: 15000, maxBuffer: 16 * 1024 * 1024 }, (e, stdout, stderr) => {
      if (e) reject(new Error(`${cmd} ${argv.join(' ')} failed: ${(stderr || e.message).trim()}`));
      else resolve(stdout);
    });
  });
}

/** A fontconfig pattern for a family name (its special characters escaped). */
const fcFamily = (name) => name.replace(/[\\\-:,]/g, (c) => '\\' + c);

const familyCache = new Map();
/** The installed family fontconfig uses for `name` (e.g. Helvetica → Nimbus Sans). */
function resolveFamily(name) {
  if (!familyCache.has(name)) {
    familyCache.set(name, run('fc-match', ['-f', '%{family[0]}', fcFamily(name)]).then((s) => s.trim() || name));
  }
  return familyCache.get(name);
}

async function fontInventory() {
  const listed = (await run('fc-list', [':', 'family'])).split('\n')
    .map((l) => l.split(',')[0].trim()).filter((f) => f && !f.startsWith('.'));
  const installed = [...new Set(listed)].sort((x, y) => x.localeCompare(y, 'en'));
  const fallback = await resolveFamily('SchemX No Such Font');
  const preferred = [];
  const aliases = {};
  for (const f of PREFERRED_FONTS) {
    const r = await resolveFamily(f);
    if (installed.includes(f) || r !== fallback) { preferred.push(f); aliases[f] = r; }
  }
  return { fonts: [...preferred, ...installed.filter((f) => !preferred.includes(f))], aliases };
}

let opentype = null;
const fontByPattern = new Map();
const parsedFonts = new Map();

/** {font, synthItalic} for a family/style, optionally the font that covers code point `cp`. */
async function matchFont(family, style, cp) {
  const bold = style === 'bold' || style === 'boldItalic';
  const italic = style === 'italic' || style === 'boldItalic';
  let pattern = fcFamily(family) + (bold ? ':weight=bold' : '') + (italic ? ':slant=italic' : '');
  if (cp != null) pattern += `:charset=${cp.toString(16)}`;
  if (!fontByPattern.has(pattern)) {
    fontByPattern.set(pattern, (async () => {
      const [file, index] = (await run('fc-match', ['-f', '%{file}\n%{index}\n', pattern])).split('\n');
      if (!file) throw new Error(`fontconfig found no font for "${pattern}"`);
      if (Number(index) > 0 || /\.ttc$/i.test(file)) throw new Error(`${file} is a font collection, which outline export does not read`);
      if (!parsedFonts.has(file)) {
        opentype ??= require('opentype.js');
        const buf = await fsp.readFile(file);
        let font;
        try {
          font = opentype.parse(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.length));
        } catch (e) {
          throw new Error(`cannot read glyph outlines from ${file}: ${e.message}`);
        }
        parsedFonts.set(file, font);
      }
      const font = parsedFonts.get(file);
      // A family without an italic face is slanted by the renderer (Skia skews by 1/4).
      const faceItalic = (font.tables.post?.italicAngle ?? 0) !== 0 || ((font.tables.head?.macStyle ?? 0) & 2) !== 0;
      return { font, file, synthItalic: italic && !faceItalic };
    })());
  }
  return fontByPattern.get(pattern);
}

/**
 * Glyph outlines of text runs `{text, family, size, style}`, with the baseline start at (0, 0), y down.
 * Characters the primary font lacks come from the font fontconfig picks for them (as the renderer does).
 * Returns `[{cmds: [[op, ...numbers]], width}]`.
 */
async function glyphOutlines(runs) {
  const results = [];
  for (const r of runs) {
    const family = await resolveFamily(r.family);
    const primary = await matchFont(family, r.style, null);
    const segments = [];
    for (const ch of Array.from(r.text)) {
      const cp = ch.codePointAt(0);
      let f = primary;
      if (!primary.font.hasChar(ch)) f = await matchFont(family, r.style, cp);
      const last = segments[segments.length - 1];
      if (last && last.f === f) last.text += ch; else segments.push({ f, text: ch });
    }
    const cmds = [];
    let x = 0;
    for (const { f, text } of segments) {
      const font = f.font;
      const scale = r.size / font.unitsPerEm;
      const glyphs = font.stringToGlyphs(text);
      const skew = f.synthItalic ? 0.25 : 0;
      glyphs.forEach((g, i) => {
        const p = g.getPath(x, 0, r.size);
        for (const c of p.commands) {
          const pt = (px, py) => [px - py * skew, py];
          switch (c.type) {
            case 'M': cmds.push(['M', ...pt(c.x, c.y)]); break;
            case 'L': cmds.push(['L', ...pt(c.x, c.y)]); break;
            case 'Q': cmds.push(['Q', ...pt(c.x1, c.y1), ...pt(c.x, c.y)]); break;
            case 'C': cmds.push(['C', ...pt(c.x1, c.y1), ...pt(c.x2, c.y2), ...pt(c.x, c.y)]); break;
            case 'Z': cmds.push(['Z']); break;
            default: throw new Error(`unknown glyph path command ${c.type} in ${f.file}`);
          }
        }
        x += (g.advanceWidth ?? 0) * scale;
        if (i + 1 < glyphs.length) x += font.getKerningValue(g, glyphs[i + 1]) * scale;
      });
    }
    results.push({ cmds, width: x });
  }
  return results;
}

// MARK: - PDF

/** Prints an SVG (width × height pt) to a one-page vector PDF of exactly that size. */
async function svgToPdf(svgText, width, height) {
  const body = svgText.replace(/^<\?xml[^>]*\?>\s*/, '');
  const html = '<!doctype html><html><head><meta charset="utf-8"><style>'
    + `@page{size:${width}pt ${height}pt;margin:0}`
    + `html,body{margin:0;padding:0;width:${width}pt;height:${height}pt;overflow:hidden}`
    + 'svg{display:block}</style></head><body>' + body + '</body></html>';
  const win = new BrowserWindow({
    show: false, width: 800, height: 600,
    webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false, javascript: true },
  });
  try {
    await win.loadURL('data:text/html;charset=utf-8;base64,' + Buffer.from(html, 'utf8').toString('base64'));
    await win.webContents.executeJavaScript('document.fonts.ready.then(() => true)');
    const data = await win.webContents.printToPDF({
      pageSize: { width: width / 72, height: height / 72 },
      margins: { top: 0, bottom: 0, left: 0, right: 0 },
      printBackground: true, preferCSSPageSize: true,
    });
    return new Uint8Array(exactPageBox(data, width, height));
  } finally {
    win.destroy();
  }
}

/**
 * The printer rounds the page to whole 1/300 in (272 pt becomes 271.92 pt). The drawing hangs from
 * the top of the page, so the box is extended downwards to the exact size; the byte offsets of the
 * cross-reference table after the edit are shifted to match.
 */
function exactPageBox(pdf, width, height) {
  const text = pdf.toString('latin1');
  const boxes = [...text.matchAll(/\/MediaBox\s*\[\s*([-\d.]+)\s+([-\d.]+)\s+([-\d.]+)\s+([-\d.]+)\s*\]/g)];
  if (boxes.length !== 1) throw new Error(`the printed PDF has ${boxes.length} pages, expected 1`);
  const m = boxes[0];
  const [x0, , , y1] = m.slice(1).map(Number);
  const num = (v) => String(Math.round(v * 1e5) / 1e5);
  const box = `/MediaBox [${num(x0)} ${num(y1 - height)} ${num(x0 + width)} ${num(y1)}]`;
  const at = m.index;
  const delta = box.length - m[0].length;
  let outText = text.slice(0, at) + box + text.slice(at + m[0].length);
  if (delta !== 0) {
    const sx = outText.lastIndexOf('startxref');
    const xrefAt = Number(/startxref\s+(\d+)/.exec(outText.slice(sx))[1]);
    const table = /xref\s+(\d+)\s+(\d+)\s+/y;
    table.lastIndex = xrefAt + delta;
    const head = table.exec(outText);
    if (!head) throw new Error('the printed PDF has no classic cross-reference table');
    let p = table.lastIndex;
    let entries = '';
    for (let i = 0; i < Number(head[2]); i++, p += 20) {
      const e = outText.slice(p, p + 20);
      const off = Number(e.slice(0, 10));
      entries += e[17] === 'n' && off > at ? String(off + delta).padStart(10, '0') + e.slice(10) : e;
    }
    outText = outText.slice(0, table.lastIndex) + entries + outText.slice(p);
    outText = outText.slice(0, sx) + outText.slice(sx).replace(/startxref\s+\d+/, `startxref\n${xrefAt + delta}`);
  }
  return Buffer.from(outText, 'latin1');
}

// MARK: - Window and menu

let win = null;
let quitConfirmed = false;
let menuState = {
  title: APP_NAME, canUndo: false, canRedo: false, hasSelection: false, isWave: false, showGrid: true,
  wheelZooms: false, theme: 'darkModern', examples: [], textFocused: false,
};

function send(channel, ...a) {
  if (win && !win.isDestroyed()) win.webContents.send(channel, ...a);
}

const cmd = (command) => () => send('menu', command);

function rebuildMenu() {
  const s = menuState;
  const schematic = !s.isWave;
  const recent = settings.recentFiles.map((p) => ({ label: path.basename(p), sublabel: p, click: () => send('menu', 'open-recent', p) }));
  const template = [
    { label: '&File', submenu: [
      { label: 'New Schematic', accelerator: 'CmdOrCtrl+N', click: cmd('new') },
      { label: 'New Waveform', accelerator: 'CmdOrCtrl+Alt+N', click: cmd('new-waveform') },
      { label: 'Open…', accelerator: 'CmdOrCtrl+O', click: cmd('open') },
      { label: 'Open Recent', submenu: [...recent, ...(recent.length ? [{ type: 'separator' }] : []),
        { label: 'Clear Recent', enabled: recent.length > 0, click: cmd('clear-recent') }] },
      { label: 'Open Example', submenu: s.examples.map((ex) => ({ label: ex.title, click: () => send('menu', 'open-example', ex.id) })) },
      { type: 'separator' },
      { label: 'Close Tab', accelerator: 'CmdOrCtrl+W', click: cmd('close-tab') },
      { type: 'separator' },
      { label: 'Save', accelerator: 'CmdOrCtrl+S', click: cmd('save') },
      { label: 'Save As…', accelerator: 'CmdOrCtrl+Shift+S', click: cmd('save-as') },
      { type: 'separator' },
      { label: 'Export…', accelerator: 'CmdOrCtrl+E', click: cmd('export') },
      { label: 'Copy Drawing as Image', accelerator: 'CmdOrCtrl+Shift+C', click: cmd('copy-image') },
      { type: 'separator' },
      { label: 'Quit', accelerator: 'CmdOrCtrl+Q', click: () => app.quit() },
    ] },
    { label: '&Edit', submenu: [
      { label: 'Undo', accelerator: 'CmdOrCtrl+Z', enabled: s.canUndo || s.textFocused, click: cmd('undo') },
      { label: 'Redo', accelerator: 'CmdOrCtrl+Shift+Z', enabled: s.canRedo || s.textFocused, click: cmd('redo') },
      { type: 'separator' },
      { label: 'Cut', accelerator: 'CmdOrCtrl+X', click: cmd('cut') },
      { label: 'Copy', accelerator: 'CmdOrCtrl+C', click: cmd('copy') },
      { label: 'Paste', accelerator: 'CmdOrCtrl+V', click: cmd('paste') },
      { label: 'Duplicate', accelerator: 'CmdOrCtrl+D', click: cmd('duplicate') },
      { label: 'Delete', click: cmd('delete') },
      { type: 'separator' },
      { label: 'Select All', accelerator: 'CmdOrCtrl+A', click: cmd('select-all') },
    ] },
    { label: '&Arrange', submenu: [
      { label: 'Rotate 90°  (Space)', accelerator: 'CmdOrCtrl+R', enabled: schematic, click: cmd('rotate') },
      { label: 'Mirror Horizontally  (X)', enabled: schematic, click: cmd('mirror-h') },
      { label: 'Mirror Vertically  (Y)', enabled: schematic, click: cmd('mirror-v') },
      { type: 'separator' },
      { label: 'Enclose in Dashed Box', accelerator: 'CmdOrCtrl+G', enabled: schematic && s.hasSelection, click: cmd('enclose') },
      { type: 'separator' },
      { label: 'Select Tool  (Esc)', enabled: schematic, click: cmd('tool-select') },
      { label: 'Wire Tool  (W)', enabled: schematic, click: cmd('tool-wire') },
      { label: 'Diagonal Wire Tool  (D)', enabled: schematic, click: cmd('tool-diag') },
    ] },
    { label: '&View', submenu: [
      { label: 'Zoom In', accelerator: 'CmdOrCtrl+=', click: cmd('zoom-in') },
      { label: 'Zoom Out', accelerator: 'CmdOrCtrl+-', click: cmd('zoom-out') },
      { label: 'Zoom to Fit', accelerator: 'CmdOrCtrl+0', click: cmd('zoom-fit') },
      { label: 'Actual Size', accelerator: 'CmdOrCtrl+1', click: cmd('zoom-actual') },
      { type: 'separator' },
      { label: 'Show Grid', type: 'checkbox', checked: s.showGrid, accelerator: "CmdOrCtrl+'", click: cmd('toggle-grid') },
      { label: 'Mouse Wheel Zooms', type: 'checkbox', checked: s.wheelZooms, click: cmd('toggle-wheel-zoom') },
      { label: 'Toggle Sidebar', accelerator: 'CmdOrCtrl+B', click: cmd('toggle-sidebar') },
      { label: 'Toggle Properties', accelerator: 'CmdOrCtrl+Alt+B', click: cmd('toggle-inspector') },
      { label: 'Color Theme', submenu: THEMES.map(([id, title]) => ({
        label: title, type: 'radio', checked: s.theme === id, click: () => send('menu', 'theme', id),
      })) },
    ] },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
  if (win && !win.isDestroyed()) win.setTitle(s.title);
}

function createWindow({ show = true } = {}) {
  const b = settings.window;
  win = new BrowserWindow({
    width: b?.width ?? 1440, height: b?.height ?? 900, x: b?.x, y: b?.y,
    minWidth: 900, minHeight: 560, show: false, title: APP_NAME,
    backgroundColor: THEME_BG[args.theme ?? settings.theme] ?? THEME_BG.darkModern,
    icon: path.join(__dirname, 'build', 'icon.png'),
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true, nodeIntegration: false, sandbox: true, spellcheck: false,
    },
  });
  if (headless) win.setContentSize(1440, 900);
  if (b?.maximized && !headless) win.maximize();
  win.webContents.on('will-navigate', (e) => e.preventDefault());
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('render-process-gone', (_e, d) => {
    err(`renderer process gone: ${d.reason}`);
    if (headless) finish(1);
  });
  if (headless) {
    win.webContents.on('console-message', (e) => {
      if (e.level === 'error' || e.level === 'warning') err(`renderer ${e.level}: ${e.message} (${e.sourceId}:${e.lineNumber})`);
    });
  }
  win.once('ready-to-show', () => { if (show) win.show(); });
  win.on('close', (e) => {
    if (!headless) {
      settings.window = { ...win.getNormalBounds(), maximized: win.isMaximized() };
      scheduleSettingsWrite();
    }
    if (headless || quitConfirmed) {
      flushSettings();
      return;
    }
    e.preventDefault();
    send('app:close-request');
  });
  win.on('closed', () => { win = null; });
  win.loadFile(path.join(__dirname, 'src', 'renderer', 'index.html'));
}

// MARK: - Test mode (scripted dialog answers for --uitest-extra and --uitest-wave-extra)

/** Scripted interface tests that drive the real window; the TEST_MODES among them answer dialogs from a script. */
const WINDOW_TESTS = ['uitest', 'uitest-extra', 'uitest-wave', 'uitest-wave-extra'];
const TEST_MODES = ['uitest-extra', 'uitest-wave-extra'];
let testDir = null;
const testAnswers = [];
function takeAnswer(type, message) {
  const a = testAnswers.shift();
  if (!a) throw new Error(`test: no scripted answer for ${type} dialog "${message}"`);
  if (a.type !== type) throw new Error(`test: expected a ${a.type} dialog, got ${type} "${message}"`);
  out(`  dialog ${type}: "${message}" → ${JSON.stringify(a.answer)}`);
  return a.answer;
}

function testPath(p) {
  const r = path.resolve(testDir, p);
  if (path.dirname(r) !== testDir) throw new Error(`test: path ${p} is outside the test folder`);
  return r;
}

// MARK: - IPC

function fromWindow(e) {
  if (!win || e.sender !== win.webContents) throw new Error('IPC from an unknown sender');
}

function handle(channel, fn) {
  ipcMain.handle(channel, async (e, ...a) => {
    fromWindow(e);
    return fn(...a);
  });
}

function expect(cond, what) {
  if (!cond) throw new Error(`invalid argument: ${what}`);
}

const asBytes = (v, what) => {
  expect(v instanceof Uint8Array && v.length < 1024 * 1024 * 1024, what);
  return Buffer.from(v.buffer, v.byteOffset, v.length);
};

async function initialFiles() {
  const list = [];
  for (const f of args.files) list.push(await readDocumentFile(allow(f)));
  return list;
}

let fontInventoryPromise = null;
const fontsReady = () => (fontInventoryPromise ??= fontInventory());

function registerIpc() {
  handle('app:init', async () => {
    const inv = await fontsReady();
    if (TEST_MODES.includes(args.mode)) testDir = fs.mkdtempSync(path.join(os.tmpdir(), 'schemx-test-'));
    return {
      settings, version: app.getVersion(),
      mode: args.mode, example: args.example, theme: args.theme,
      cli: { scale: args.scale, outlines: args.outlines, margin: args.margin, format: args.out ? path.extname(args.out).slice(1).toLowerCase() : null },
      openFiles: await initialFiles(), fonts: inv.fonts, aliases: inv.aliases, testDir,
    };
  });

  handle('settings:set', (patch) => {
    expect(patch && typeof patch === 'object', 'settings patch');
    for (const [k, v] of Object.entries(patch)) {
      expect(SETTINGS_SCHEMA[k] && SETTINGS_SCHEMA[k](v), `setting ${k}`);
      settings[k] = structuredClone(v);
    }
    scheduleSettingsWrite();
  });

  handle('file:open-dialog', async () => {
    let paths;
    if (testDir) paths = takeAnswer('open', 'Open').map(testPath);
    else {
      const r = await dialog.showOpenDialog(win, {
        title: 'Open', properties: ['openFile', 'multiSelections'],
        filters: [{ name: 'SchemX drawing', extensions: ['schemx'] }, { name: 'All files', extensions: ['*'] }],
      });
      if (r.canceled) return [];
      paths = r.filePaths;
    }
    const list = [];
    for (const p of paths) list.push(await readDocumentFile(allow(p)));
    return list;
  });

  handle('file:read', async (p) => {
    expect(isStr(p) && allowedPaths.has(path.resolve(p)), 'file path not handed out by the app');
    return readDocumentFile(p);
  });

  handle('file:dropped', async (paths) => {
    expect(Array.isArray(paths) && paths.every(isStr), 'dropped paths');
    const list = [];
    for (const p of paths) {
      if (!/\.schemx$/i.test(p)) continue;
      list.push(await readDocumentFile(allow(p)));
    }
    return list;
  });

  handle('file:save', async ({ path: p, text, saveAs, suggestedName }) => {
    expect(typeof text === 'string', 'document text');
    expect(p == null || isStr(p), 'document path');
    let target = p != null && allowedPaths.has(path.resolve(p)) ? path.resolve(p) : null;
    if (!target || saveAs) {
      const name = (isStr(suggestedName) ? suggestedName : 'Untitled').replace(/[/\\]/g, '-') + '.schemx';
      let chosen;
      if (testDir) chosen = testPath(takeAnswer('save', `Save ${name}`));
      else {
        const r = await dialog.showSaveDialog(win, {
          title: 'Save', defaultPath: path.join(target ? path.dirname(target) : app.getPath('documents'), name),
          filters: [{ name: 'SchemX drawing', extensions: ['schemx'] }],
        });
        if (r.canceled || !r.filePath) return null;
        chosen = r.filePath;
      }
      target = /\.schemx$/i.test(chosen) ? chosen : chosen + '.schemx';
    }
    await writeAtomic(target, text);
    allow(target);
    addRecent(target);
    return { path: target };
  });

  handle('recent:add', (p) => {
    expect(isStr(p) && allowedPaths.has(path.resolve(p)), 'recent path');
    addRecent(path.resolve(p));
  });

  handle('recent:clear', () => {
    settings.recentFiles = [];
    scheduleSettingsWrite();
    rebuildMenu();
  });

  handle('export:save', async ({ format, data, suggestedName }) => {
    expect(['png', 'jpg', 'svg', 'pdf'].includes(format), 'export format');
    const bytes = typeof data === 'string' ? Buffer.from(data, 'utf8') : asBytes(data, 'export data');
    const name = (isStr(suggestedName) ? suggestedName : 'Untitled').replace(/[/\\]/g, '-') + '.' + format;
    let target;
    if (testDir) target = testPath(takeAnswer('export', `Export ${name}`));
    else {
      const filters = { png: ['PNG image', 'png'], jpg: ['JPEG image', 'jpg', 'jpeg'], svg: ['SVG drawing', 'svg'], pdf: ['PDF document', 'pdf'] }[format];
      const dir = settings.exportDir && fs.existsSync(settings.exportDir) ? settings.exportDir : app.getPath('documents');
      const r = await dialog.showSaveDialog(win, {
        title: 'Export', defaultPath: path.join(dir, name), filters: [{ name: filters[0], extensions: filters.slice(1) }],
      });
      if (r.canceled || !r.filePath) return null;
      target = r.filePath;
    }
    await writeAtomic(target, bytes);
    if (testDir) out(`  exported ${bytes.length} bytes to ${path.basename(target)}`);
    settings.exportDir = path.dirname(target);
    scheduleSettingsWrite();
    return { path: target };
  });

  handle('export:pdf', async ({ svg, width, height }) => {
    expect(typeof svg === 'string' && isNum(width, 0.01, 1e6) && isNum(height, 0.01, 1e6), 'PDF page');
    return svgToPdf(svg, width, height);
  });

  handle('fonts:outlines', async (runs) => {
    expect(Array.isArray(runs) && runs.every((r) => r && isStr(r.text) && isStr(r.family) && isNum(r.size, 0.01, 10000)
      && ['regular', 'italic', 'bold', 'boldItalic'].includes(r.style)), 'text runs');
    return glyphOutlines(runs);
  });

  handle('fonts:resolve', async (families) => {
    expect(Array.isArray(families) && families.every(isStr), 'font families');
    const o = {};
    for (const f of families) o[f] = await resolveFamily(f);
    return o;
  });

  handle('clipboard:image', async (png) => {
    const bytes = asBytes(png, 'PNG data');
    if (nativeImage.createFromBuffer(bytes).isEmpty()) throw new Error('the clipboard image could not be decoded');
    await clipboard.write([new ClipboardItem({ 'image/png': new Blob([bytes], { type: 'image/png' }) })]);
    if (headless) {
      const items = await clipboard.read();
      const blob = items.length && items[0].types.includes('image/png') ? await items[0].getType('image/png') : null;
      const sz = blob ? nativeImage.createFromBuffer(Buffer.from(await blob.arrayBuffer())).getSize() : null;
      out(`  clipboard image ${sz ? `${sz.width}×${sz.height}` : 'missing'}`);
    }
  });

  let clip = null;
  handle('clip:set', (text) => { expect(typeof text === 'string' && text.length < 256 * 1024 * 1024, 'clip'); clip = text; });
  handle('clip:get', () => clip);

  handle('dialog:confirm-save', async (title) => {
    expect(isStr(title), 'document title');
    const message = `Save changes to “${title}”?`;
    if (testDir) return takeAnswer('confirm', message);
    const r = await dialog.showMessageBox(win, {
      type: 'warning', message, detail: "Your changes will be lost if you don't save them.",
      buttons: ['Save', 'Cancel', "Don't Save"], defaultId: 0, cancelId: 1, noLink: true,
    });
    return ['save', 'cancel', 'discard'][r.response];
  });

  handle('dialog:alert', async ({ title, detail, kind }) => {
    expect(isStr(title) && isStr(detail) && ['error', 'info'].includes(kind), 'alert text');
    if (headless) { out(`  alert: ${title} — ${detail}`); return; }
    await dialog.showMessageBox(win, { type: kind, message: title, detail, buttons: ['OK'] });
  });

  handle('menu:popup', (items) => {
    const valid = (list, depth) => Array.isArray(list) && depth < 4
      && list.every((i) => i && (i.type === 'separator' || (isStr(i.label) && (i.submenu == null || valid(i.submenu, depth + 1)))));
    expect(valid(items, 0), 'menu items');
    // Items in submenus are named "Submenu ▸ Item" in the test script.
    const leaves = (list, prefix) => list.flatMap((i) => {
      if (i.type === 'separator') return [];
      return i.submenu ? leaves(i.submenu, `${prefix}${i.label} ▸ `) : [{ path: prefix + i.label, id: i.id }];
    });
    if (testDir) {
      const all = leaves(items, '');
      const label = takeAnswer('menu', all.map((l) => l.path).join(' | '));
      const item = all.find((l) => l.path === label);
      if (!item) throw new Error(`test: the menu has no item "${label}"`);
      return item.id;
    }
    return new Promise((resolve) => {
      let chosen = null;
      const template = (list) => list.map((i) => {
        if (i.type === 'separator') return { type: 'separator' };
        if (i.submenu) return { label: String(i.label), submenu: template(i.submenu) };
        return {
          label: String(i.label), type: i.checked != null ? 'checkbox' : 'normal', checked: !!i.checked,
          accelerator: i.accelerator, registerAccelerator: false, click: () => { chosen = i.id; },
        };
      });
      const m = Menu.buildFromTemplate(template(items));
      m.popup({ window: win, callback: () => setImmediate(() => resolve(chosen)) });
    });
  });

  handle('edit:native', (command) => {
    expect(['undo', 'redo', 'cut', 'copy', 'paste', 'selectAll', 'delete'].includes(command), 'edit command');
    win.webContents[command]();
  });

  handle('menu:state', (s) => {
    expect(s && typeof s === 'object', 'menu state');
    menuState = { ...menuState, ...s };
    rebuildMenu();
  });

  handle('app:quit-confirmed', () => {
    quitConfirmed = true;
    app.quit();
  });

  handle('test:answers', (list) => {
    expect(testDir != null, 'test mode');
    expect(Array.isArray(list), 'answers');
    testAnswers.push(...list);
  });

  handle('cli:log', (line) => { expect(headless && typeof line === 'string', 'log line'); out(line); });

  handle('cli:done', async ({ ok, lines = [], data = null, capture = false }) => {
    expect(headless, 'a command-line mode');
    for (const l of lines) out(l);
    try {
      if (capture) {
        const img = await win.webContents.capturePage();
        await writeAtomic(args.out, img.toPNG());
        const sz = img.getSize();
        out(`wrote ${args.out} (${sz.width}×${sz.height})`);
      } else if (data != null) {
        await writeAtomic(args.out, typeof data === 'string' ? Buffer.from(data, 'utf8') : asBytes(data, 'output'));
        out(`wrote ${args.out}`);
      }
    } catch (e) {
      err(`cannot write ${args.out}: ${e.message}`);
      ok = false;
    }
    setImmediate(() => finish(ok ? 0 : 1));
  });
}

// MARK: - Startup

async function saveExample({ id, out: file }) {
  const ex = await import(pathToFileURL(path.join(__dirname, 'src', 'model', 'examples.mjs')).href);
  const docmod = await import(pathToFileURL(path.join(__dirname, 'src', 'model', 'document.mjs')).href);
  const e = ex.exampleNamed(id);
  if (!e) throw new Error(`unknown example "${id}" (${ex.EXAMPLES.map((x) => x.id).join(', ')})`);
  await writeAtomic(file, docmod.encodeSchematic(e.build()));
  out(`saved ${file}`);
}

async function startHeadless() {
  if (args.errors.length) { for (const e of args.errors) err(e); finish(2); return; }
  if (args.saveExample) {
    try {
      await saveExample(args.saveExample);
    } catch (e) {
      err(`save-example: ${e.message}`);
      finish(1);
      return;
    }
    if (!args.mode) { finish(0); return; }
  }
  if (['export', 'snapshot', ...WINDOW_TESTS, 'style-sheet'].includes(args.mode) && !args.out) {
    err(`--${args.mode} needs an output file`);
    finish(2);
    return;
  }
  if (args.mode === 'export' && !['png', 'jpg', 'jpeg', 'svg', 'pdf'].includes(path.extname(args.out).slice(1).toLowerCase())) {
    err('--export: the output file must end in .png, .jpg, .svg or .pdf');
    finish(2);
    return;
  }
  setTimeout(() => { err(`${args.mode}: timed out after ${HEADLESS_TIMEOUT_MS / 1000} s`); finish(1); }, HEADLESS_TIMEOUT_MS).unref();
  registerIpc();
  rebuildMenu();
  createWindow({ show: ['snapshot', ...WINDOW_TESTS].includes(args.mode) });
}

if (!headless && !app.requestSingleInstanceLock()) {
  app.exit(0);
} else {
  if (!headless) {
    app.on('second-instance', async (_e, argv, cwd) => {
      const a = parseArgs(userArgs(argv), cwd);
      const files = [];
      for (const f of a.files) files.push(await readDocumentFile(allow(f)));
      if (win) {
        if (win.isMinimized()) win.restore();
        win.focus();
        if (files.length) send('open-files', files);
      }
    });
  }
  app.on('window-all-closed', () => app.quit());
  app.on('will-quit', () => {
    if (headlessProfile) fs.rmSync(headlessProfile, { recursive: true, force: true });
    if (testDir) fs.rmSync(testDir, { recursive: true, force: true });
  });
  app.whenReady().then(() => {
    loadSettings();
    if (headless) {
      startHeadless().catch((e) => { err(e.stack || e.message); finish(1); });
      return;
    }
    if (args.errors.length) for (const e of args.errors) err(e);
    registerIpc();
    rebuildMenu();
    createWindow();
  });
}
