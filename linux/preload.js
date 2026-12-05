'use strict';
// The renderer's only door to the system: a small, typed API on `window.schemx`. Every call is an
// IPC request that the main process validates again; file paths are never chosen by the page except
// as paths the main process handed out before.

const { contextBridge, ipcRenderer, webUtils } = require('electron');

const invoke = (channel, ...a) => ipcRenderer.invoke(channel, ...a);

function str(v, what) {
  if (typeof v !== 'string') throw new TypeError(`${what} must be a string`);
  return v;
}

function bytes(v, what) {
  if (!(v instanceof Uint8Array)) throw new TypeError(`${what} must be a Uint8Array`);
  return v;
}

/** Registers the single listener of a main → renderer channel. */
function listen(channel, cb) {
  if (typeof cb !== 'function') throw new TypeError('listener must be a function');
  ipcRenderer.removeAllListeners(channel);
  ipcRenderer.on(channel, (_e, ...a) => cb(...a));
}

contextBridge.exposeInMainWorld('schemx', {
  init: () => invoke('app:init'),
  setSettings: (patch) => invoke('settings:set', patch),

  openDialog: () => invoke('file:open-dialog'),
  readFile: (p) => invoke('file:read', str(p, 'path')),
  /** Reads `.schemx` files dropped on the window (File objects from a drop event). */
  openDropped: (files) => invoke('file:dropped', Array.from(files, (f) => webUtils.getPathForFile(f)).filter((p) => p)),
  saveDocument: ({ path, text, saveAs = false, suggestedName }) =>
    invoke('file:save', { path: path ?? null, text: str(text, 'text'), saveAs: !!saveAs, suggestedName: str(suggestedName, 'name') }),
  addRecent: (p) => invoke('recent:add', str(p, 'path')),
  clearRecent: () => invoke('recent:clear'),

  exportSave: ({ format, data, suggestedName }) => invoke('export:save', {
    format: str(format, 'format'), data: typeof data === 'string' ? data : bytes(data, 'data'), suggestedName: str(suggestedName, 'name'),
  }),
  printPDF: ({ svg, width, height }) => invoke('export:pdf', { svg: str(svg, 'svg'), width: Number(width), height: Number(height) }),
  glyphOutlines: (runs) => invoke('fonts:outlines', runs),
  resolveFonts: (families) => invoke('fonts:resolve', families),

  copyImage: (png) => invoke('clipboard:image', bytes(png, 'PNG data')),
  setClip: (text) => invoke('clip:set', str(text, 'clip')),
  getClip: () => invoke('clip:get'),

  confirmSave: (title) => invoke('dialog:confirm-save', str(title, 'title')),
  alert: (title, detail, kind = 'error') => invoke('dialog:alert', { title: str(title, 'title'), detail: str(detail, 'detail'), kind }),
  popupMenu: (items) => invoke('menu:popup', items),
  editNative: (command) => invoke('edit:native', str(command, 'command')),
  setMenuState: (state) => invoke('menu:state', state),
  quitConfirmed: () => invoke('app:quit-confirmed'),

  onMenu: (cb) => listen('menu', cb),
  onOpenFiles: (cb) => listen('open-files', cb),
  onCloseRequest: (cb) => listen('app:close-request', cb),

  cli: {
    log: (line) => invoke('cli:log', str(line, 'line')),
    done: (result) => invoke('cli:done', result),
    testAnswers: (list) => invoke('test:answers', list),
  },
});
