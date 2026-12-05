'use strict';
// Renders the app icon (the design of the macOS app's Scripts/make_icon.swift) to a PNG with
// Chromium's canvas. Run as an Electron main script, headless:
//   env -u WAYLAND_DISPLAY xvfb-run -a node_modules/electron/dist/electron build/make_icon.js build/icon.png [size]
// The drawing is specified on a 1024-unit square, like the original, and scaled to `size` (default 512).

const { app, BrowserWindow } = require('electron');
const fs = require('node:fs');
const path = require('node:path');

const out = path.resolve(process.argv[2] ?? 'icon.png');
const size = Number(process.argv[3] ?? 512);

// Runs in the page. The original draws in y-up coordinates; here y is down, so every y is mirrored
// (y_down = 1024 − y_up) and the shadow offset points down.
function draw(px) {
  const S = 1024;
  const c = document.createElement('canvas');
  c.width = px;
  c.height = px;
  const ctx = c.getContext('2d');
  ctx.scale(px / S, px / S);
  const rgb = (h, a = 1) => `rgba(${(h >> 16) & 255}, ${(h >> 8) & 255}, ${h & 255}, ${a})`;
  const inset = 100;
  const w = S - 2 * inset;
  const bg = new Path2D();
  bg.roundRect(inset, inset, w, w, 185);
  ctx.save();
  ctx.shadowOffsetY = 12 * (px / S);
  ctx.shadowBlur = 30 * (px / S);
  ctx.shadowColor = rgb(0x000000, 0.45);
  ctx.fillStyle = rgb(0x1F1F1F);
  ctx.fill(bg);
  ctx.restore();
  ctx.save();
  ctx.clip(bg);
  const grad = ctx.createLinearGradient(0, inset, 0, inset + w);
  grad.addColorStop(0, rgb(0x2A2D33));
  grad.addColorStop(1, rgb(0x16181C));
  ctx.fillStyle = grad;
  ctx.fillRect(inset, inset, w, w);
  // Grid dots (laid out from the bottom-left corner, as in the original).
  ctx.fillStyle = rgb(0xFFFFFF, 0.08);
  for (let gx = inset + 52; gx < inset + w; gx += 82) {
    for (let gy = inset + 52; gy < inset + w; gy += 82) {
      ctx.beginPath();
      ctx.arc(gx, S - gy, 5, 0, 2 * Math.PI);
      ctx.fill();
    }
  }
  // NMOS symbol (original y-up symbol coordinates, scale k about the centre).
  const k = 10.5, cx = 512, cy = 512;
  const p = (x, y) => [cx + x * k, S - (cy - y * k)];
  ctx.strokeStyle = rgb(0xD4D4D4);
  ctx.lineWidth = 26;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'miter';
  const lines = [[p(-30, 0), p(-12, 0)], [p(-12, -13), p(-12, 13)], [p(-6, -15), p(-6, 15)],
    [p(-6, -15), p(10, -15), p(10, -30)], [p(-6, 15), p(10, 15), p(10, 30)]];
  ctx.beginPath();
  for (const l of lines) l.forEach(([x, y], i) => (i === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y)));
  ctx.stroke();
  ctx.fillStyle = rgb(0xD4D4D4);
  ctx.beginPath();
  [p(7, 15), p(0, 18.3), p(0, 11.7)].forEach(([x, y], i) => (i === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y)));
  ctx.closePath();
  ctx.fill();
  // Accent dots at the pins.
  ctx.fillStyle = rgb(0x4DAAFC);
  for (const [x, y] of [p(-30, 0), p(10, -30), p(10, 30)]) {
    ctx.beginPath();
    ctx.arc(x, y, 30, 0, 2 * Math.PI);
    ctx.fill();
  }
  ctx.restore();
  return c.toDataURL('image/png');
}

app.whenReady().then(async () => {
  const win = new BrowserWindow({ show: false, webPreferences: { sandbox: true, contextIsolation: true } });
  await win.loadURL('data:text/html,<!doctype html><title>icon</title>');
  const url = await win.webContents.executeJavaScript(`(${draw.toString()})(${size})`);
  fs.writeFileSync(out, Buffer.from(url.slice(url.indexOf(',') + 1), 'base64'));
  process.stdout.write(`wrote ${out} (${size}×${size})\n`);
  app.quit();
});
