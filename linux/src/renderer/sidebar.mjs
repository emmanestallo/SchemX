// Activity bar and sidebar (Components palette with live symbol icons, Examples list). Document
// views may fill the sidebar themselves (the waveform tab) with the section and row helpers here.

import { P, midX, midY } from '../model/geometry.mjs';
import { newSchematic } from '../model/document.mjs';
import { elementGeometry, renderItems } from '../model/symbols.mjs';
import { PALETTE_SECTIONS, makePaletteElement, Tool, toolsEqual } from '../model/palette.mjs';
import { EXAMPLES } from '../model/examples.mjs';
import { themeById, THEME_LIST } from './themes.mjs';
import { h, icon, iconButton } from './dom.mjs';

const ICON_SIZE = 30;

/** Draws a palette item's real symbol, scaled to fit, in the active drawing's symbol styles. */
export function drawSymbolIcon(canvas, item, styles, fg, bg) {
  const dpr = window.devicePixelRatio || 1;
  canvas.width = ICON_SIZE * dpr;
  canvas.height = ICON_SIZE * dpr;
  canvas.style.width = `${ICON_SIZE}px`;
  canvas.style.height = `${ICON_SIZE}px`;
  const host = newSchematic();
  host.settings = { ...styles };
  const e = makePaletteElement(item, host, P(0, 0));
  e.showName = false;
  if (e.kind === 'text') e.text = 'Ab';
  if (e.kind === 'block') e.text = 'H';
  const b0 = elementGeometry(e, styles).body;
  const scale = Math.min((ICON_SIZE - 2) / Math.max(b0.width, 1), (ICON_SIZE - 2) / Math.max(b0.height, 1), 0.62);
  const s = { ...styles, lineWidth: 1.25 / scale, fontSize: 13 / scale };
  const g = elementGeometry(e, s);
  const ctx = canvas.getContext('2d');
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, ICON_SIZE, ICON_SIZE);
  ctx.translate(ICON_SIZE / 2, ICON_SIZE / 2);
  ctx.scale(scale, scale);
  ctx.translate(-midX(g.body), -midY(g.body));
  renderItems(g.items, ctx, s, fg, bg);
}

function wireIcon(diagonal) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 30 30');
  svg.setAttribute('width', 30);
  svg.setAttribute('height', 30);
  svg.setAttribute('class', 'wire-icon');
  const path = document.createElementNS(svg.namespaceURI, 'path');
  path.setAttribute('d', diagonal ? 'M6 23L24 7' : 'M5 22H15V8H25');
  svg.append(path);
  for (const [x, y] of diagonal ? [[6, 23], [24, 7]] : [[5, 22], [25, 8]]) {
    const c = document.createElementNS(svg.namespaceURI, 'circle');
    c.setAttribute('cx', x); c.setAttribute('cy', y); c.setAttribute('r', 2);
    svg.append(c);
  }
  return svg;
}

export class ActivityBar {
  constructor(app, container) {
    this.app = app;
    this.container = container;
    this.items = [
      ['components', 'components', 'Components'],
      ['examples', 'examples', 'Examples'],
    ].map(([mode, ic, help]) => {
      const b = iconButton(ic, { help, size: 24, className: 'activity-item', onClick: () => app.setSidebarMode(app.sidebarMode === mode ? null : mode) });
      b.dataset.mode = mode;
      return b;
    });
    const gear = iconButton('gear', { help: 'Settings', size: 22, className: 'activity-item gear', onClick: () => this.settingsMenu() });
    container.append(...this.items, h('div', { className: 'spacer' }), gear);
  }

  render() {
    for (const b of this.items) b.classList.toggle('active', this.app.sidebarMode === b.dataset.mode);
  }

  async settingsMenu() {
    const app = this.app;
    const items = [
      ...THEME_LIST.map((t) => ({ id: `theme:${t.id}`, label: t.title, checked: app.theme === t.id })),
      { type: 'separator' },
      { id: 'grid', label: 'Show Grid', checked: app.showGrid },
      { id: 'wheel', label: 'Mouse Wheel Zooms', checked: app.wheelZooms },
    ];
    const id = await app.api.popupMenu(items);
    if (id == null) return;
    if (id.startsWith('theme:')) app.setTheme(id.slice(6));
    else if (id === 'grid') app.toggleGrid();
    else if (id === 'wheel') app.toggleWheelZoom();
  }
}

export class Sidebar {
  constructor(app, container) {
    this.app = app;
    this.container = container;
    this.signature = null;
    this.rows = [];
  }

  /** Collapsed section titles kept in setting `store` (`collapsedSections` or `collapsedWaveSections`). */
  collapsed(store = 'collapsedSections') {
    return new Set(this.app.settings[store]);
  }

  toggleSection(title, store = 'collapsedSections') {
    const c = this.collapsed(store);
    if (c.has(title)) c.delete(title); else c.add(title);
    this.app.persist({ [store]: [...c].sort() });
    this.signature = null;
    this.render();
  }

  render() {
    const app = this.app;
    const m = app.active;
    const styles = m ? m.doc.settings : newSchematic().settings;
    const sig = JSON.stringify([app.sidebarMode, app.theme, m?.id ?? null, !!m?.doc.wave, app.settings.collapsedSections, app.settings.collapsedWaveSections,
      [styles.mosStyle, styles.resistorStyle, styles.inductorStyle, styles.capStyle, styles.bottomPlate, styles.mosWeight, styles.fontFamily, styles.italic]]);
    if (sig !== this.signature) {
      this.signature = sig;
      this.build(m, styles);
    }
    for (const [row, isSelected] of this.rows) row.classList.toggle('selected', isSelected());
  }

  build(m, styles) {
    const app = this.app;
    this.rows = [];
    const content = h('div', { className: 'sidebar-content' });
    let title = 'COMPONENTS';
    if (app.sidebarMode === 'examples') {
      title = 'EXAMPLES';
      this.examples(content);
    } else if (m && app.view?.sidebar) {
      title = m.doc.wave ? 'WAVEFORM' : 'COMPONENTS';
      if (!app.view.sidebar(content, this)) this.palette(content, styles);
    } else {
      this.palette(content, styles);
    }
    this.container.replaceChildren(h('div', { className: 'pane-title', text: title }), content);
  }

  /** A collapsible section header; `fill()` adds the rows when it is open. */
  section(parent, title, fill, store = 'collapsedSections') {
    const open = !this.collapsed(store).has(title);
    const head = h('button', { className: 'section-header', type: 'button' }, icon(open ? 'chevronDown' : 'chevronRight', 12), h('span', { text: title.toUpperCase() }));
    head.tabIndex = -1;
    head.addEventListener('mousedown', (e) => e.preventDefault());
    head.addEventListener('click', () => this.toggleSection(title, store));
    parent.append(head);
    if (open) fill();
  }

  /** A palette row with an icon and key badge; `isSelected()` (or null) decides its highlight. */
  row(parent, title, key, iconEl, isSelected, onClick) {
    const r = h('button', { className: 'palette-row', type: 'button', title }, h('span', { className: 'row-icon' }, iconEl),
      h('span', { className: 'row-title', text: title }), key ? h('span', { className: 'key-badge', text: key }) : null);
    r.tabIndex = -1;
    r.addEventListener('mousedown', (e) => e.preventDefault());
    r.addEventListener('click', onClick);
    parent.append(r);
    if (isSelected) this.rows.push([r, isSelected]);
  }

  palette(parent, styles) {
    const app = this.app;
    const theme = themeById(app.theme);
    this.section(parent, 'Tools', () => {
      const isTool = (t) => () => toolsEqual(app.tool, t);
      this.row(parent, 'Select', 'Esc', icon('select', 16), isTool(Tool.select), () => app.setTool(Tool.select));
      this.row(parent, 'Wire', 'W', wireIcon(false), isTool(Tool.wire), () => app.setTool(Tool.wire));
      this.row(parent, 'Diagonal Wire', 'D', wireIcon(true), isTool(Tool.diagWire), () => app.setTool(Tool.diagWire));
    });
    for (const sec of PALETTE_SECTIONS) {
      this.section(parent, sec.title, () => {
        for (const item of sec.items) {
          const c = h('canvas', { className: 'symbol-icon' });
          drawSymbolIcon(c, item, styles, theme.fg, theme.sidebar);
          const tool = Tool.place(item.id);
          this.row(parent, item.title, item.key ? item.key.toUpperCase() : null, c, () => toolsEqual(app.tool, tool),
            () => app.setTool(toolsEqual(app.tool, tool) ? Tool.select : tool));
        }
      });
    }
  }

  examples(parent) {
    for (const ex of EXAMPLES) {
      const r = h('button', { className: 'example-row', type: 'button' }, icon('doc', 16),
        h('span', { className: 'example-text' }, h('span', { className: 'example-title', text: ex.title }), h('span', { className: 'example-sub', text: ex.subtitle })));
      r.tabIndex = -1;
      r.addEventListener('mousedown', (e) => e.preventDefault());
      r.addEventListener('click', () => this.app.openExample(ex.id));
      parent.append(r);
    }
    parent.append(h('div', { className: 'sidebar-note', text: 'Each example opens in a new tab. Use them as starting points.' }));
  }
}
