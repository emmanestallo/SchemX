// DOM helpers, icons and the themed controls of the sidebar, the Properties panel and the
// export dialog. Controls read their value through a getter, so `refresh()` re-syncs them with
// the document after any edit without rebuilding the panel (a focused field is left alone).

const SVG_NS = 'http://www.w3.org/2000/svg';

/** Creates an element: `h('div', {className, text, title, onClick, …}, ...children)`. */
export function h(tag, props = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v == null || v === false) continue;
    if (k === 'className') el.className = v;
    else if (k === 'text') el.textContent = v;
    else if (k === 'title') el.title = v;
    else if (k.startsWith('on')) el.addEventListener(k.slice(2).toLowerCase(), v);
    else if (k === 'dataset') Object.assign(el.dataset, v);
    else el.setAttribute(k, v === true ? '' : String(v));
  }
  for (const c of children.flat()) if (c != null && c !== false) el.append(c);
  return el;
}

// Icons: 16×16 line drawings (stroke = currentColor).
const ICONS = {
  select: [['path', 'M4 2.5v10.5l2.8-2.6 1.9 4.1 1.6-.7-1.9-4.1 3.8-.1z', 'fill']],
  components: [['rect', 2, 2, 5, 5], ['rect', 9, 2, 5, 5], ['rect', 2, 9, 5, 5], ['rect', 9, 9, 5, 5]],
  examples: [['path', 'M3.5 2.5h8a1 1 0 0 1 1 1v10h-8a1 1 0 0 1-1-1z'], ['path', 'M3.5 12.5a1 1 0 0 1 1-1h8']],
  gear: [['circle', 8, 8, 2.2], ['path', 'M8 1.5v2M8 12.5v2M1.5 8h2M12.5 8h2M3.4 3.4l1.4 1.4M11.2 11.2l1.4 1.4M3.4 12.6l1.4-1.4M11.2 4.8l1.4-1.4'], ['circle', 8, 8, 4.6]],
  plus: [['path', 'M8 3v10M3 8h10']],
  close: [['path', 'M4 4l8 8M12 4l-8 8']],
  chevronDown: [['path', 'M4 6l4 4 4-4']],
  chevronRight: [['path', 'M6 4l4 4-4 4']],
  chevronUp: [['path', 'M4 10l4-4 4 4']],
  schematic: [['circle', 3.5, 4, 1.5], ['circle', 12.5, 4, 1.5], ['circle', 8, 12, 1.5], ['path', 'M5 4h6M4.3 5.3l2.9 5.4M11.7 5.3l-2.9 5.4']],
  waveform: [['path', 'M1.5 11h3V5h3v6h3V5h4']],
  rotate: [['path', 'M12.5 8a4.5 4.5 0 1 1-1.3-3.2'], ['path', 'M11.5 2v3h-3']],
  mirrorH: [['path', 'M8 2v12', 'dash'], ['path', 'M6 4L2 12h4zM10 4l4 8h-4z']],
  mirrorV: [['path', 'M2 8h12', 'dash'], ['path', 'M4 6L12 2v4zM4 10l8 4v-4z']],
  duplicate: [['rect', 2.5, 5.5, 8, 8], ['path', 'M5.5 3.5v-1h8v8h-1']],
  trash: [['path', 'M3 4.5h10M6.5 4.5V3h3v1.5M4.5 4.5l.7 9h5.6l.7-9']],
  dashedBox: [['rect', 2.5, 3.5, 11, 9, 'dash']],
  check: [['path', 'M3.5 8.5l3 3 6-7']],
  reset: [['path', 'M3.5 8a4.5 4.5 0 1 0 1.3-3.2'], ['path', 'M4.5 2v3h3']],
  clipboard: [['rect', 3.5, 3, 9, 11], ['path', 'M6 3V2h4v1']],
  exportIcon: [['path', 'M8 10V2M5 5l3-3 3 3M3 9v4.5h10V9']],
  seal: [['path', 'M8 1.8l1.6 1.2 2-.2.6 1.9 1.7 1.1-.6 1.9.6 1.9-1.7 1.1-.6 1.9-2-.2L8 14.2l-1.6-1.2-2 .2-.6-1.9-1.7-1.1.6-1.9-.6-1.9 1.7-1.1.6-1.9 2 .2z'], ['path', 'M5.6 8.2l1.6 1.6 3.2-3.4']],
  swap: [['path', 'M2.5 5.5h11M10.5 2.5l3 3-3 3M13.5 10.5h-11M5.5 7.5l-3 3 3 3']],
  doc: [['path', 'M4 1.5h5.5l3 3v10H4z'], ['path', 'M9.5 1.5v3h3M6 8h4.5M6 10.5h4.5']],
  arrowUp: [['path', 'M8 13.5V2.5M3.5 7L8 2.5 12.5 7']],
  arrowDown: [['path', 'M8 2.5v11M3.5 9L8 13.5 12.5 9']],
  scribble: [['path', 'M2 11c2-6 3.5-6 4.5-2s2.5 4 4-1 2.5-4 3.5-1']],
};

export function icon(name, size = 16) {
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('viewBox', '0 0 16 16');
  svg.setAttribute('width', size);
  svg.setAttribute('height', size);
  svg.setAttribute('class', 'icon');
  for (const [tag, ...a] of ICONS[name] ?? []) {
    const el = document.createElementNS(SVG_NS, tag);
    const flag = typeof a[a.length - 1] === 'string' && (a[a.length - 1] === 'fill' || a[a.length - 1] === 'dash') ? a.pop() : null;
    if (tag === 'path') el.setAttribute('d', a[0]);
    if (tag === 'rect') { el.setAttribute('x', a[0]); el.setAttribute('y', a[1]); el.setAttribute('width', a[2]); el.setAttribute('height', a[3]); }
    if (tag === 'circle') { el.setAttribute('cx', a[0]); el.setAttribute('cy', a[1]); el.setAttribute('r', a[2]); }
    if (flag === 'fill') { el.setAttribute('fill', 'currentColor'); el.setAttribute('stroke', 'none'); }
    if (flag === 'dash') el.setAttribute('stroke-dasharray', '2 1.5');
    svg.append(el);
  }
  return svg;
}

/** Keeps mouse clicks on a control from taking keyboard focus away from the drawing. */
function noFocus(el) {
  el.tabIndex = -1;
  el.addEventListener('mousedown', (e) => e.preventDefault());
  return el;
}

export function button(title, { icon: ic = null, primary = false, help = null, onClick, className = '' } = {}) {
  const b = noFocus(h('button', { className: `vs-button ${primary ? 'primary' : ''} ${className}`.trim(), title: help, type: 'button' }));
  if (ic) b.append(icon(ic, 14));
  if (title) b.append(h('span', { text: title }));
  b.addEventListener('click', () => onClick());
  return b;
}

export function iconButton(name, { help, onClick, className = 'icon-button', size = 16 }) {
  const b = noFocus(h('button', { className, title: help, type: 'button' }, icon(name, size)));
  b.addEventListener('click', (e) => { e.stopPropagation(); onClick(e); });
  return b;
}

/**
 * Text input (`multiline` = auto-growing textarea, up to 6 lines). `set` is called on every
 * keystroke; the model coalesces the edits into one undo step.
 */
export function inputBox({ placeholder = '', multiline = false, get, set, mono = false }) {
  const el = h(multiline ? 'textarea' : 'input', { className: `vs-input ${mono ? 'mono' : ''}`.trim(), placeholder, spellcheck: 'false' });
  if (multiline) el.rows = 1;
  const grow = () => {
    if (!multiline) return;
    el.rows = Math.min(6, Math.max(1, el.value.split('\n').length));
  };
  el.addEventListener('input', () => { set(el.value); grow(); });
  el.refresh = () => {
    if (document.activeElement !== el && el.value !== get()) { el.value = get(); grow(); }
  };
  el.value = get();
  grow();
  return el;
}

const fmtNumber = (v) => (v === Math.round(v) ? String(v) : v.toFixed(2));

/** Number field with up/down steppers; commits on Enter or blur and clamps to [min, max]. */
export function numberBox({ get, set, step = 1, min = -100000, max = 100000 }) {
  const input = h('input', { className: 'vs-number-input', spellcheck: 'false' });
  const clamp = (v) => Math.min(max, Math.max(min, v));
  const commit = () => {
    const v = Number(input.value.replace(',', '.'));
    if (input.value.trim() !== '' && Number.isFinite(v)) set(clamp(v));
    input.value = fmtNumber(get());
  };
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { e.preventDefault(); commit(); }
  });
  input.addEventListener('blur', commit);
  const stepper = (dir, name) => {
    const b = noFocus(h('button', { className: 'stepper', type: 'button' }, icon(name, 9)));
    b.addEventListener('click', () => {
      set(clamp(get() + dir * step));
      input.value = fmtNumber(get());
    });
    return b;
  };
  const box = h('div', { className: 'vs-number' }, input,
    h('div', { className: 'steppers' }, stepper(1, 'chevronUp'), stepper(-1, 'chevronDown')));
  box.input = input;
  box.refresh = () => { if (document.activeElement !== input) input.value = fmtNumber(get()); };
  input.value = fmtNumber(get());
  return box;
}

export function checkRow(title, { get, set }) {
  const box = h('span', { className: 'check-box' }, icon('check', 11));
  const row = noFocus(h('button', { className: 'check-row', type: 'button' }, box, h('span', { text: title })));
  row.addEventListener('click', () => set(!get()));
  row.refresh = () => row.classList.toggle('on', !!get());
  row.refresh();
  return row;
}

/** Segmented choice: `options` = [[value, label], …]; values compare with ===. */
export function segmented(options, { get, set }) {
  const el = h('div', { className: 'segmented' });
  const buttons = options.map(([value, label]) => {
    const b = noFocus(h('button', { type: 'button', text: label }));
    b.addEventListener('click', () => set(value));
    el.append(b);
    return [value, b];
  });
  el.refresh = () => { for (const [v, b] of buttons) b.classList.toggle('on', v === get()); };
  el.refresh();
  return el;
}

/** Drop-down: `options` = [[value, label], …] (a native select, styled). */
export function dropdown(options, { get, set }) {
  const sel = h('select', { className: 'vs-select' });
  for (const [value, label] of options) sel.append(h('option', { value, text: label }));
  sel.addEventListener('change', () => { set(sel.value); sel.blur(); });
  sel.refresh = () => {
    const v = get();
    if (![...sel.options].some((o) => o.value === v)) sel.append(h('option', { value: v, text: v }));
    sel.value = v;
  };
  sel.refresh();
  return sel;
}

/** True when keyboard input belongs to a text control rather than the drawing. */
export function isTextField(el) {
  if (!el) return false;
  if (el.isContentEditable) return true;
  if (el.tagName === 'TEXTAREA') return true;
  if (el.tagName === 'SELECT') return true;
  return el.tagName === 'INPUT' && !['checkbox', 'radio', 'button', 'submit', 'range', 'color'].includes(el.type);
}
