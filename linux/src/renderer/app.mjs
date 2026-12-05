// Renderer entry: installs the text measurer, builds the window (activity bar, sidebar, tabs,
// canvas, Properties panel, status bar), routes menu commands and keys, and starts the
// command-line modes.

import { setDefaultsStore } from '../model/document.mjs';
import { Tool } from '../model/palette.mjs';
import { EXAMPLES } from '../model/examples.mjs';
import { installWaveform } from '../model/waveform.mjs';
import { installFonts } from './measurer.mjs';
import { App } from './appstate.mjs';
import { applyTheme } from './themes.mjs';
import { createDocumentView } from './views.mjs';
import { ActivityBar, Sidebar } from './sidebar.mjs';
import { TabBar, StatusBar } from './chrome.mjs';
import { Inspector } from './inspector.mjs';
import { ExportDialog } from './exportdialog.mjs';
import { isTextField } from './dom.mjs';
import { runHeadless, HEADLESS_MODES, WAVE_TEST_MODES } from './cli.mjs';

const api = window.schemx;

/** Input and textarea elements take the edit menu commands (a select box does not). */
const editsText = (el) => !!el && (el.tagName === 'TEXTAREA' || (el.tagName === 'INPUT' && isTextField(el)));

class Shell {
  constructor(app) {
    this.app = app;
    this.el = {
      activity: document.getElementById('activity'),
      sidebar: document.getElementById('sidebar'),
      leftDivider: document.getElementById('divider-left'),
      tabs: document.getElementById('tabs'),
      host: document.getElementById('canvas-host'),
      rightDivider: document.getElementById('divider-right'),
      inspector: document.getElementById('inspector'),
      inspectorBody: document.getElementById('inspector-body'),
      status: document.getElementById('status'),
      overlay: document.getElementById('overlay'),
    };
    this.activity = new ActivityBar(app, this.el.activity);
    this.sidebar = new Sidebar(app, this.el.sidebar);
    this.tabs = new TabBar(app, this.el.tabs);
    this.status = new StatusBar(app, this.el.status);
    this.inspector = new Inspector(app, this.el.inspectorBody);
    this.exportDialog = new ExportDialog(app, this.el.overlay);
    this.view = null;
    this.frame = false;
    this.pending = new Set();
    this.lastMenu = '';
    this.closing = false;
    app.on((what) => this.changed(what));
    this.dividers();
    this.applyLayout();
    applyTheme(app.theme);
  }

  changed(what) {
    if (what === 'active') this.syncView();
    if (what === 'theme') { applyTheme(this.app.theme); this.view?.redraw(); }
    if (what === 'view') this.view?.redraw();
    if (what === 'layout') this.applyLayout();
    this.schedule(what);
  }

  schedule(what = 'all') {
    this.pending.add(what);
    if (this.frame) return;
    this.frame = true;
    requestAnimationFrame(() => {
      this.frame = false;
      this.render();
    });
  }

  /** Mounts the view of the active document (one view at a time). */
  syncView() {
    const m = this.app.active;
    if (this.view && this.view.model === m) return;
    if (this.view) this.view.unmount();
    this.view = null;
    this.app.view = null;
    if (!m) return;
    this.view = createDocumentView(this.app, m);
    this.app.view = this.view;
    this.view.mount(this.el.host, m);
    this.app.setZoom(this.view.zoom);
  }

  render() {
    const app = this.app;
    const kinds = this.pending;
    this.pending = new Set();
    // Pointer moves and zooming only change the status bar.
    if ([...kinds].every((k) => k === 'cursor' || k === 'zoom')) {
      this.status.render();
      return;
    }
    this.activity.render();
    if (app.sidebarMode != null) this.sidebar.render();
    this.tabs.render();
    if (app.showInspector) this.inspector.render();
    this.status.render();
    if (this.exportDialog.open) this.exportDialog.update();
    this.pushMenuState();
  }

  /** Renders everything now (the command-line modes capture right after). */
  renderNow() {
    this.render();
    this.view?.draw?.();
  }

  pushMenuState() {
    const app = this.app;
    const m = app.active;
    const state = {
      title: m ? `${m.title}${m.dirty ? ' ●' : ''} — SchemX` : 'SchemX',
      canUndo: !!m?.canUndo, canRedo: !!m?.canRedo, hasSelection: (m?.selection.size ?? 0) > 0,
      isWave: !!m?.doc.wave, showGrid: app.showGrid, wheelZooms: app.wheelZooms, theme: app.theme,
      textFocused: editsText(document.activeElement),
      examples: EXAMPLES.map((e) => ({ id: e.id, title: e.title })),
    };
    const key = JSON.stringify(state);
    if (key === this.lastMenu) return;
    this.lastMenu = key;
    api.setMenuState(state).catch((e) => console.error(`menu state: ${e.message}`));
  }

  applyLayout() {
    const app = this.app;
    const sb = app.sidebarMode != null;
    this.el.sidebar.hidden = !sb;
    this.el.leftDivider.hidden = !sb;
    this.el.inspector.hidden = !app.showInspector;
    this.el.rightDivider.hidden = !app.showInspector;
    this.el.sidebar.style.width = `${app.settings.sidebarWidth}px`;
    this.el.inspector.style.width = `${app.settings.inspectorWidth}px`;
    this.sidebar.signature = null;
    this.inspector.signature = null;
  }

  dividers() {
    const drag = (divider, key, sign, min, max, target) => {
      divider.addEventListener('pointerdown', (e) => {
        if (e.button !== 0) return;
        divider.setPointerCapture(e.pointerId);
        const x0 = e.clientX, w0 = this.app.settings[key];
        const move = (ev) => {
          const w = Math.min(max, Math.max(min, w0 + sign * (ev.clientX - x0)));
          this.app.settings[key] = w;
          target.style.width = `${w}px`;
        };
        const up = () => {
          divider.removeEventListener('pointermove', move);
          divider.removeEventListener('pointerup', up);
          this.app.persist({ [key]: this.app.settings[key] });
        };
        divider.addEventListener('pointermove', move);
        divider.addEventListener('pointerup', up);
      });
    };
    drag(this.el.leftDivider, 'sidebarWidth', 1, 190, 480, this.el.sidebar);
    drag(this.el.rightDivider, 'inspectorWidth', -1, 220, 480, this.el.inspector);
  }

  // MARK: Commands

  async command(cmd, arg) {
    const app = this.app;
    const m = app.active;
    const v = this.view;
    const text = editsText(document.activeElement);
    const always = ['theme', 'toggle-grid', 'toggle-wheel-zoom', 'toggle-sidebar', 'toggle-inspector'];
    if (this.exportDialog.open && !always.includes(cmd)) return;
    switch (cmd) {
      case 'new': app.newDocument(); break;
      case 'new-waveform': app.newWaveform(); break;
      case 'open': await app.showOpen(); break;
      case 'open-recent': await app.openRecent(arg); break;
      case 'clear-recent': await api.clearRecent(); break;
      case 'open-example': app.openExample(arg); break;
      case 'close-tab': await app.closeActive(); break;
      case 'save': await app.save(m, false); break;
      case 'save-as': await app.save(m, true); break;
      case 'export': this.exportDialog.show(); break;
      case 'copy-image': await app.copyAsImage(); break;
      case 'undo': if (text) await api.editNative('undo'); else m?.undo(); break;
      case 'redo': if (text) await api.editNative('redo'); else m?.redo(); break;
      case 'cut': if (text) await api.editNative('cut'); else await app.cutSelection(); break;
      case 'copy': if (text) await api.editNative('copy'); else await app.copySelection(); break;
      case 'paste': if (text) await api.editNative('paste'); else await app.paste(); break;
      case 'duplicate': app.duplicate(); break;
      case 'delete': if (!text) m?.deleteSelection(); break;
      case 'select-all': if (text) await api.editNative('selectAll'); else m?.selectAll(); break;
      case 'rotate': v?.rotateAction?.(); break;
      case 'mirror-h': v?.mirrorAction?.(true); break;
      case 'mirror-v': v?.mirrorAction?.(false); break;
      case 'enclose': m?.encloseSelection(); break;
      case 'tool-select': app.setTool(Tool.select); break;
      case 'tool-wire': app.setTool(Tool.wire); break;
      case 'tool-diag': app.setTool(Tool.diagWire); break;
      case 'zoom-in': v?.zoomStep(1.25); break;
      case 'zoom-out': v?.zoomStep(0.8); break;
      case 'zoom-fit': v?.zoomToFit(); break;
      case 'zoom-actual': v?.actualSize(); break;
      case 'toggle-grid': app.toggleGrid(); break;
      case 'toggle-wheel-zoom': app.toggleWheelZoom(); break;
      case 'toggle-sidebar': app.toggleSidebar(); break;
      case 'toggle-inspector': app.toggleInspector(); break;
      case 'theme': app.setTheme(arg); break;
      default: console.error(`unknown menu command ${cmd}`);
    }
  }

  /** Keys go to the drawing unless a text field has focus (Delete included, as in the macOS app). */
  onKeyDown(e) {
    if (this.exportDialog.open) {
      if (!isTextField(document.activeElement) || e.key === 'Escape') {
        if (this.exportDialog.handleKey(e)) e.preventDefault();
      }
      return;
    }
    const active = document.activeElement;
    if (isTextField(active)) {
      if (e.key === 'Escape') { active.blur(); e.preventDefault(); }
      else if (e.ctrlKey && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 'y' && editsText(active)) {
        api.editNative('redo');
        e.preventDefault();
      }
      return;
    }
    if (e.ctrlKey && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 'y') {
      this.app.active?.redo();
      e.preventDefault();
      return;
    }
    if (this.view?.handleKey(e)) e.preventDefault();
  }

  install() {
    window.addEventListener('keydown', (e) => this.onKeyDown(e));
    document.addEventListener('focusin', () => this.schedule('focus'));
    document.addEventListener('focusout', () => this.schedule('focus'));
    window.addEventListener('dragover', (e) => {
      e.preventDefault();
      e.dataTransfer.dropEffect = 'copy';
    });
    window.addEventListener('drop', async (e) => {
      e.preventDefault();
      if (e.dataTransfer.files.length === 0) return;
      await this.app.openFiles(await api.openDropped(e.dataTransfer.files));
    });
    api.onMenu((cmd, arg) => {
      this.command(cmd, arg).catch((err) => console.error(`${cmd}: ${err.stack ?? err.message}`));
    });
    api.onOpenFiles((list) => {
      this.app.openFiles(list).catch((err) => console.error(`open: ${err.message}`));
    });
    api.onCloseRequest(async () => {
      if (this.closing) return;
      this.closing = true;
      try {
        if (await this.app.confirmQuit()) await api.quitConfirmed();
      } finally {
        this.closing = false;
      }
    });
  }
}

async function main() {
  installWaveform();
  const init = await api.init();
  setDefaultsStore({
    get: (k) => init.settings.styleDefaults[k],
    set: (k, v) => {
      init.settings.styleDefaults = { ...init.settings.styleDefaults, [k]: v };
      api.setSettings({ styleDefaults: init.settings.styleDefaults }).catch((e) => console.error(`settings: ${e.message}`));
    },
  });
  installFonts(init.aliases);
  const app = new App(api, init);
  app.fonts = init.fonts;

  if (HEADLESS_MODES.includes(init.mode)) {
    await runHeadless(api, init, app, null);
    return;
  }
  const shell = new Shell(app);
  shell.install();
  if (init.example) app.openExample(init.example);
  await app.openFiles(init.openFiles);
  if (app.docs.length === 0) {
    if (WAVE_TEST_MODES.includes(init.mode)) app.newWaveform(); else app.newDocument();
  }
  shell.renderNow();
  if (init.mode) await runHeadless(api, init, app, shell);
}

main().catch((e) => {
  console.error(e.stack ?? e.message);
  // Command-line runs must end with a result; in the window the error is shown instead.
  api.cli.done({ ok: false, lines: [`error: ${e.stack ?? e.message}`] })
    .catch(() => api.alert('SchemX could not start', e.message));
});
