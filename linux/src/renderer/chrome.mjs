// Tab bar and status bar.

import { toolTitle } from '../model/palette.mjs';
import { GRID } from '../model/geometry.mjs';
import { h, icon, iconButton } from './dom.mjs';
import { WAVE_TOOLS } from './wavepanels.mjs';

export class TabBar {
  constructor(app, container) {
    this.app = app;
    this.container = container;
    this.signature = null;
  }

  render() {
    const app = this.app;
    const sig = JSON.stringify([app.activeId, app.docs.map((d) => [d.id, d.title, d.dirty, !!d.doc.wave, d.path])]);
    if (sig === this.signature) return;
    this.signature = sig;
    const tabs = h('div', { className: 'tabs' });
    for (const d of app.docs) {
      const active = d.id === app.activeId;
      const wave = !!d.doc.wave;
      const close = iconButton('close', { help: 'Close', size: 14, className: 'tab-close', onClick: () => app.close(d) });
      const tab = h('div', { className: `tab ${active ? 'active' : ''} ${d.dirty ? 'dirty' : ''}`.trim(), title: d.path ?? d.title },
        h('span', { className: `tab-icon ${wave ? 'wave' : 'schematic'}` }, icon(wave ? 'waveform' : 'schematic', 14)),
        h('span', { className: 'tab-title', text: d.title }),
        h('span', { className: 'tab-end' }, close, h('span', { className: 'dirty-dot' })));
      tab.dataset.id = d.id;
      tab.addEventListener('mousedown', (e) => {
        if (e.button === 0 && !e.target.closest('.tab-close')) app.activate(d.id);
      });
      tabs.append(tab);
    }
    this.container.replaceChildren(tabs,
      iconButton('plus', { help: 'New Schematic (Ctrl+N)', className: 'tabbar-button', onClick: () => app.newDocument() }),
      iconButton('waveform', { help: 'New Waveform (Ctrl+Alt+N)', className: 'tabbar-button', onClick: () => app.newWaveform() }),
      h('div', { className: 'spacer' }));
  }
}

function hint(app) {
  const t = app.tool;
  switch (t.type) {
    case 'select': return 'Drag to move · drag a wire segment to reposition it · Space rotate · X/Y mirror';
    case 'wire': return 'Click to add bends · double-click, Esc or click a pin to finish · Space flips the bend';
    case 'diagWire': return 'Click to add points · Shift snaps to 45° · double-click or Esc to finish';
    default:
      return t.id === 'frame'
        ? 'Drag to draw a dashed box around parts · click for a default size · Ctrl+G encloses the selection'
        : 'Click to place · Space rotate · X/Y mirror · Esc done';
  }
}

export class StatusBar {
  constructor(app, container) {
    this.app = app;
    this.container = container;
    this.toolIcon = h('span', { className: 'status-icon' });
    this.toolName = h('span');
    this.selection = h('span', { className: 'status-item' });
    this.hint = h('span', { className: 'status-hint' });
    this.cursor = h('span', { className: 'status-item' });
    this.zoom = h('span', { className: 'status-item', title: 'Zoom (100% = actual size in exported files)' });
    this.grid = h('span', { className: 'status-item', text: `Grid ${GRID}` });
    container.append(h('span', { className: 'status-accent' }, this.toolIcon, this.toolName), this.selection, this.hint,
      h('span', { className: 'spacer' }), this.cursor, this.zoom, this.grid);
  }

  render() {
    const app = this.app;
    const m = app.active;
    const wave = !!m?.doc.wave;
    this.toolIcon.replaceChildren(icon(wave ? 'waveform' : 'schematic', 13));
    this.toolName.textContent = wave ? WAVE_TOOLS[app.waveTool].title : toolTitle(app.tool);
    const n = m?.selection.size ?? 0;
    this.selection.textContent = n > 0 ? `${n} selected` : '';
    this.selection.hidden = n === 0;
    this.hint.textContent = wave ? WAVE_TOOLS[app.waveTool].hint : hint(app);
    if (wave) this.cursor.textContent = app.waveTime != null ? `t ${app.waveTime.toFixed(2)}` : '';
    else this.cursor.textContent = app.cursor ? `X ${Math.trunc(app.cursor.x)}   Y ${Math.trunc(app.cursor.y)}` : '';
    this.cursor.hidden = !this.cursor.textContent;
    this.zoom.textContent = `${Math.round(app.zoom * 100)}%`;
    this.grid.hidden = wave;
  }
}
