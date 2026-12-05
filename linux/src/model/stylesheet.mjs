// Developer helper: every symbol style side by side, drawn by the real renderer. Pure module.

import { P, midX, midY } from './geometry.mjs';
import { newSchematic, newSettings, makeElement, MOS_STYLES, RESISTOR_STYLES, INDUCTOR_STYLES, CAP_STYLES } from './document.mjs';
import { sceneItems, itemsBounds, renderItems } from './symbols.mjs';
import { layout as layoutText, draw as drawText, textItem } from './textengine.mjs';

/** Rows of `[title, [{caption, doc}]]`. */
export function styleSheetCells() {
  const doc = (f, els) => {
    const d = newSchematic();
    f(d.settings);
    d.elements = els;
    return d;
  };
  const el = (k, x, name, plate = 'flat') => {
    const e = makeElement(k);
    e.pos = P(x, 0);
    e.name = name;
    e.plate = plate;
    return e;
  };
  const letters = ['A', 'B', 'C', 'D'];
  const mos = MOS_STYLES.map((st, i) => ({
    caption: `${letters[i]} · ${st.title}`,
    doc: doc((s) => { s.mosStyle = st.id; }, [el('nmos', -30, 'M_1'), el('pmos', 40, 'M_2')]),
  }));
  const res = RESISTOR_STYLES.map((st, i) => ({
    caption: `${letters[i]} · ${st.title}`, doc: doc((s) => { s.resistorStyle = st.id; }, [el('resistor', 0, 'R_1')]),
  }));
  const ind = INDUCTOR_STYLES.map((st, i) => ({
    caption: `${letters[i]} · ${st.title}`, doc: doc((s) => { s.inductorStyle = st.id; }, [el('inductor', 0, 'L_1')]),
  }));
  const capCombos = [['standard', 'curved'], ['standard', 'thick'], ['wide', 'curved'], ['compact', 'curved']];
  const cap = capCombos.map(([cs, plate], i) => ({
    caption: `${letters[i]} · ${CAP_STYLES.find((c) => c.id === cs).title}, ${plate === 'curved' ? 'curved' : 'thick bar'}`,
    doc: doc((s) => { s.capStyle = cs; }, [el('capacitor', -25, 'C_1'), el('capacitor', 35, 'C_2', plate)]),
  }));
  return [['MOSFET', mos], ['Resistor', res], ['Inductor', ind], ['Capacitor', cap]];
}

export const STYLE_SHEET_SIZE = Object.freeze({ cellW: 175, cellH: 125, headW: 95 });

/**
 * Draws the style sheet into a Canvas-2D context in drawing units (the caller scales and fills the
 * background); the sheet is `headW + 4·cellW` by `4·cellH` units.
 */
export function drawStyleSheet(ctx) {
  const rows = styleSheetCells();
  const { cellW, cellH, headW } = STYLE_SHEET_SIZE;
  const W = headW + cellW * 4;
  const grey = 'rgb(140, 140, 140)', rule = 'rgb(224, 224, 224)';
  const textS = newSettings();
  rows.forEach(([title, cells], r) => {
    const y0 = r * cellH;
    if (r > 0) {
      ctx.strokeStyle = rule;
      ctx.lineWidth = 0.6;
      ctx.beginPath(); ctx.moveTo(0, y0); ctx.lineTo(W, y0); ctx.stroke();
    }
    drawText(layoutText(textItem([title], P(12, y0 + cellH / 2), { h: 'left', v: 'middle', size: 13 }), textS), ctx, '#000000');
    cells.forEach((cell, c) => {
      const items = sceneItems(cell.doc);
      const b = itemsBounds(items, cell.doc.settings);
      const cx = headW + c * cellW + cellW / 2, cy = y0 + cellH / 2 - 8;
      ctx.save();
      ctx.translate(cx - midX(b), cy - midY(b));
      renderItems(items, ctx, cell.doc.settings, '#000000', '#ffffff');
      ctx.restore();
      drawText(layoutText(textItem([cell.caption], P(cx, y0 + cellH - 10), { h: 'center', v: 'bottom', size: 9.5 }), textS), ctx, grey);
    });
  });
}
