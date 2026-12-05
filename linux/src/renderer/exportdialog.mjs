// Export dialog (Ctrl+E): live preview, format, resolution, margin and options; writes through the
// main process's save dialog, which remembers the folder.

import { prepare, formatIsRaster } from '../model/exporter.mjs';
import { rasterCanvas, exportData, clipboardPNG } from './exportrender.mjs';
import { errorText } from './appstate.mjs';
import { h, button, checkRow, segmented } from './dom.mjs';

export class ExportDialog {
  constructor(app, overlay) {
    this.app = app;
    this.overlay = overlay;
    this.open = false;
    this.busy = false;
  }

  get options() { return this.app.settings.export; }

  setOption(key, value) {
    this.app.persist({ export: { ...this.options, [key]: value } });
    this.update();
  }

  ids() {
    const m = this.app.active;
    return m && this.options.selectionOnly && m.selection.size > 0 ? new Set(m.selection) : null;
  }

  show() {
    if (this.open || !this.app.active) return;
    this.open = true;
    const o = (key) => ({ get: () => this.options[key], set: (v) => this.setOption(key, v) });
    this.preview = h('div', { className: 'export-preview' });
    this.sizeText = h('div', { className: 'help-text export-size' });
    this.format = segmented([['png', 'PNG'], ['jpg', 'JPG'], ['svg', 'SVG'], ['pdf', 'PDF']], o('format'));
    this.scaleRow = h('div', { className: 'field-row' }, h('span', { className: 'field-label', text: 'Resolution' }),
      this.scale = segmented([[1, '1×'], [2, '2×'], [4, '4×'], [8, '8×']], o('scale')));
    this.margin = segmented([[0, '0'], [5, '5'], [10, '10'], [20, '20']], o('margin'));
    this.transparent = checkRow('Transparent background', o('transparent'));
    this.outlines = checkRow('Convert text to outlines (exact look without the font)', o('outlines'));
    this.selection = checkRow('Selection only', o('selectionOnly'));
    this.exportButton = button('Export…', { primary: true, onClick: () => this.doExport() });
    this.box = h('div', { className: 'dialog export-dialog', role: 'dialog' },
      h('div', { className: 'dialog-title', text: 'Export' }),
      this.preview,
      h('div', { className: 'field-row' }, h('span', { className: 'field-label', text: 'Format' }), this.format),
      this.scaleRow, this.sizeText,
      h('div', { className: 'field-row' }, h('span', { className: 'field-label', text: 'Margin' }), this.margin),
      h('div', { className: 'dialog-checks' }, this.transparent, this.outlines, this.selection),
      h('div', { className: 'button-row dialog-buttons' },
        button('Cancel', { onClick: () => this.close() }),
        button('Copy to Clipboard', { icon: 'clipboard', onClick: () => this.copy() }),
        this.exportButton));
    this.overlay.replaceChildren(this.box);
    this.overlay.hidden = false;
    this.unsubscribe = this.app.active.subscribe(() => this.update());
    this.update();
  }

  close() {
    if (!this.open) return;
    this.open = false;
    this.unsubscribe();
    this.overlay.hidden = true;
    this.overlay.replaceChildren();
  }

  /** Esc cancels, Enter exports (the dialog is modal: other keys are swallowed). */
  handleKey(e) {
    if (e.key === 'Escape') this.close();
    else if (e.key === 'Enter') this.doExport();
    return true;
  }

  update() {
    if (!this.open) return;
    const m = this.app.active;
    const o = this.options;
    for (const c of [this.format, this.scale, this.margin, this.transparent, this.outlines, this.selection]) c.refresh();
    const raster = formatIsRaster(o.format);
    this.scaleRow.hidden = !raster;
    this.sizeText.hidden = !raster;
    this.transparent.hidden = o.format === 'jpg';
    this.outlines.hidden = o.format !== 'svg';
    const noSel = m.selection.size === 0;
    this.selection.disabled = noSel;
    this.selection.classList.toggle('disabled', noSel);
    const ids = this.ids();
    const prep = prepare(m.doc, ids, o.margin);
    this.sizeText.textContent = prep
      ? `${Math.ceil(prep.rect.width * o.scale)} × ${Math.ceil(prep.rect.height * o.scale)} px · ${72 * o.scale} dpi at ${Math.trunc(prep.rect.width)} × ${Math.trunc(prep.rect.height)} pt`
      : '';
    let r = null;
    try {
      r = rasterCanvas(m.doc, ids, { scale: 2, margin: o.margin, transparent: false });
    } catch (e) {
      this.preview.replaceChildren(h('span', { className: 'empty', text: errorText(e) }));
      return;
    }
    if (r) {
      r.canvas.className = 'preview-image';
      this.preview.replaceChildren(r.canvas);
    } else {
      this.preview.replaceChildren(h('span', { className: 'empty', text: 'Nothing to export yet' }));
    }
  }

  async copy() {
    const m = this.app.active;
    try {
      const png = await clipboardPNG(m.doc, this.ids());
      if (png) await this.app.api.copyImage(png);
    } catch (e) {
      await this.app.api.alert("Couldn't copy", errorText(e));
      return;
    }
    this.close();
  }

  async doExport() {
    if (this.busy) return;
    const m = this.app.active;
    const o = this.options;
    const options = { format: o.format, scale: o.scale, margin: o.margin, transparent: o.transparent && o.format !== 'jpg', outlineText: o.outlines };
    this.busy = true;
    try {
      const r = await exportData(this.app.api, m.doc, this.ids(), options);
      if (!r) {
        await this.app.api.alert('Nothing to export', 'Draw something first.');
        return;
      }
      const saved = await this.app.api.exportSave({ format: o.format, data: r.data, suggestedName: m.title });
      if (saved) this.close();
    } catch (e) {
      await this.app.api.alert("Couldn't export", errorText(e));
    } finally {
      this.busy = false;
    }
  }
}
