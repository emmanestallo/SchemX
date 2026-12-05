// Points, point keys, affine transforms, rectangles and a recording path.
// Pure module: no Node or DOM imports, so it loads in the renderer and in Node tests.
//
// Conventions (same as the macOS app): drawing coordinates are y-down, 1 unit = 1 pt.
// Points are plain `{x, y}` objects and are never mutated after creation, so they may be
// shared between documents. Rectangles are `{x, y, width, height}` (standardized) or `null`
// for the null rectangle.

/** Snap grid, in drawing units (1 unit = 1 pt in exported files). */
export const GRID = 10;

/** Rounds half away from zero, like Swift's `rounded()` (Math.round rounds half up). */
export function rounded(v) {
  return v < 0 ? -Math.round(-v) : Math.round(v);
}

export function P(x, y) {
  return { x, y };
}

export const ZERO = Object.freeze({ x: 0, y: 0 });

export const add = (a, b) => P(a.x + b.x, a.y + b.y);
export const sub = (a, b) => P(a.x - b.x, a.y - b.y);
export const mul = (a, k) => P(a.x * k, a.y * k);
export const length = (a) => Math.hypot(a.x, a.y);

export function normalized(a) {
  const l = length(a);
  return l > 0 ? P(a.x / l, a.y / l) : P(0, 0);
}

export function snapped(p, g = GRID) {
  return P(rounded(p.x / g) * g, rounded(p.y / g) * g);
}

export function snappedToGrid(v) {
  return rounded(v / GRID) * GRID;
}

export function isClose(a, b, tol = 0.01) {
  return Math.abs(a.x - b.x) < tol && Math.abs(a.y - b.y) < tol;
}

/** Removes floating-point noise (and negative zero) from transformed coordinates. */
export function cleaned(p) {
  return P(rounded(p.x * 1000) / 1000 + 0, rounded(p.y * 1000) / 1000 + 0);
}

/**
 * Hashable key of a point at 0.01 resolution (Swift `PointKey`): a string usable in Map/Set.
 * `String(-0)` is "0", so negative zero never produces a second key.
 */
export function pointKey(p) {
  return `${rounded(p.x * 100)},${rounded(p.y * 100)}`;
}

/** The point a key stands for (for messages). */
export function keyPoint(k) {
  const [x, y] = k.split(',').map(Number);
  return P(x / 100, y / 100);
}

export function distanceToSegment(p, a, b) {
  const ab = sub(b, a);
  const l2 = ab.x * ab.x + ab.y * ab.y;
  if (l2 === 0) return length(sub(p, a));
  let t = ((p.x - a.x) * ab.x + (p.y - a.y) * ab.y) / l2;
  t = Math.max(0, Math.min(1, t));
  return length(sub(p, add(a, mul(ab, t))));
}

/** True when `p` lies on segment a–b but not on either end. */
export function isInterior(p, a, b) {
  if (isClose(p, a) || isClose(p, b)) return false;
  return distanceToSegment(p, a, b) < 0.01;
}

export function segmentsIntersect(p1, p2, p3, p4) {
  const cross = (o, a, b) => (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);
  const d1 = cross(p3, p4, p1), d2 = cross(p3, p4, p2), d3 = cross(p1, p2, p3), d4 = cross(p1, p2, p4);
  return ((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) && ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0));
}

export function segmentIntersectsRect(a, b, r) {
  if (rectContainsPoint(r, a) || rectContainsPoint(r, b)) return true;
  const c = [P(r.x, r.y), P(r.x + r.width, r.y), P(r.x + r.width, r.y + r.height), P(r.x, r.y + r.height)];
  for (let i = 0; i < 4; i++) if (segmentsIntersect(a, b, c[i], c[(i + 1) % 4])) return true;
  return false;
}

// MARK: - Affine transforms ({a, b, c, d, tx, ty}, same layout as CGAffineTransform)

export const IDENTITY = Object.freeze({ a: 1, b: 0, c: 0, d: 1, tx: 0, ty: 0 });

export const affine = (a, b, c, d, tx, ty) => ({ a, b, c, d, tx, ty });
export const translation = (x, y) => affine(1, 0, 0, 1, x, y);
export const scaling = (sx, sy) => affine(sx, 0, 0, sy, 0, 0);

/** `t1` then `t2` (CGAffineTransform `t1.concatenating(t2)`). */
export function concat(t1, t2) {
  return affine(
    t1.a * t2.a + t1.b * t2.c,
    t1.a * t2.b + t1.b * t2.d,
    t1.c * t2.a + t1.d * t2.c,
    t1.c * t2.b + t1.d * t2.d,
    t1.tx * t2.a + t1.ty * t2.c + t2.tx,
    t1.tx * t2.b + t1.ty * t2.d + t2.ty,
  );
}

export function applyAffine(p, t) {
  return P(t.a * p.x + t.c * p.y + t.tx, t.b * p.x + t.d * p.y + t.ty);
}

export function invertAffine(t) {
  const det = t.a * t.d - t.b * t.c;
  if (det === 0) return t;
  const a = t.d / det, b = -t.b / det, c = -t.c / det, d = t.a / det;
  return affine(a, b, c, d, -(a * t.tx + c * t.ty), -(b * t.tx + d * t.ty));
}

// MARK: - Rectangles (null = CGRect.null)

export function R(x, y, width, height) {
  if (width < 0) { x += width; width = -width; }
  if (height < 0) { y += height; height = -height; }
  return { x, y, width, height };
}

export const minX = (r) => r.x;
export const minY = (r) => r.y;
export const maxX = (r) => r.x + r.width;
export const maxY = (r) => r.y + r.height;
export const midX = (r) => r.x + r.width / 2;
export const midY = (r) => r.y + r.height / 2;

/** Union; a zero-size (but non-null) rectangle still counts, as in Core Graphics. */
export function unionRect(a, b) {
  if (a == null) return b == null ? null : { ...b };
  if (b == null) return { ...a };
  const x0 = Math.min(a.x, b.x), y0 = Math.min(a.y, b.y);
  const x1 = Math.max(maxX(a), maxX(b)), y1 = Math.max(maxY(a), maxY(b));
  return { x: x0, y: y0, width: x1 - x0, height: y1 - y0 };
}

export function insetRect(r, dx, dy) {
  if (r == null) return null;
  const w = r.width - 2 * dx, h = r.height - 2 * dy;
  if (w < 0 || h < 0) return null;
  return { x: r.x + dx, y: r.y + dy, width: w, height: h };
}

/** Half-open containment like `CGRect.contains(_: CGPoint)`. */
export function rectContainsPoint(r, p) {
  if (r == null) return false;
  return p.x >= r.x && p.x < maxX(r) && p.y >= r.y && p.y < maxY(r);
}

export function rectContainsRect(a, b) {
  if (a == null || b == null) return false;
  return b.x >= a.x && b.y >= a.y && maxX(b) <= maxX(a) && maxY(b) <= maxY(a);
}

export function rectIsEmpty(r) {
  return r == null || r.width === 0 || r.height === 0;
}

// MARK: - Number format shared by SVG output

/** Up to three decimals, no trailing zeros, no negative zero (Swift `Exporter.fmt`). */
export function fmt(v) {
  const r = rounded(v * 1000) / 1000;
  if (r === rounded(r)) return String(r + 0);
  let s = r.toFixed(3);
  while (s.endsWith('0')) s = s.slice(0, -1);
  return s;
}

// MARK: - Path

const KAPPA = 0.5522847498307936; // 4/3·(√2 − 1): quarter circle as one cubic

function quadExtrema(p0, p1, p2, out) {
  for (const k of ['x', 'y']) {
    const den = p0[k] - 2 * p1[k] + p2[k];
    if (den === 0) continue;
    const t = (p0[k] - p1[k]) / den;
    if (t > 0 && t < 1) {
      const u = 1 - t;
      out.push(P(u * u * p0.x + 2 * u * t * p1.x + t * t * p2.x, u * u * p0.y + 2 * u * t * p1.y + t * t * p2.y));
    }
  }
}

function cubicAt(p0, p1, p2, p3, t) {
  const u = 1 - t;
  const a = u * u * u, b = 3 * u * u * t, c = 3 * u * t * t, d = t * t * t;
  return P(a * p0.x + b * p1.x + c * p2.x + d * p3.x, a * p0.y + b * p1.y + c * p2.y + d * p3.y);
}

function cubicExtrema(p0, p1, p2, p3, out) {
  for (const k of ['x', 'y']) {
    // Derivative / 3 = a t² + b t + c
    const a = -p0[k] + 3 * p1[k] - 3 * p2[k] + p3[k];
    const b = 2 * (p0[k] - 2 * p1[k] + p2[k]);
    const c = p1[k] - p0[k];
    const roots = [];
    if (Math.abs(a) < 1e-12) {
      if (Math.abs(b) > 1e-12) roots.push(-c / b);
    } else {
      const disc = b * b - 4 * a * c;
      if (disc >= 0) {
        const s = Math.sqrt(disc);
        roots.push((-b + s) / (2 * a), (-b - s) / (2 * a));
      }
    }
    for (const t of roots) if (t > 0 && t < 1) out.push(cubicAt(p0, p1, p2, p3, t));
  }
}

/**
 * A recorded vector path (stand-in for CGMutablePath). Commands are
 * `{op: 'M'|'L'|'Q'|'C'|'Z', pts: [...]}`; for Q the points are [control, end], for C
 * [control1, control2, end] (canvas order). Build it with the mutating methods, then treat
 * it as immutable: `transformed` returns a new path.
 */
export class Path {
  constructor(cmds = []) {
    this.cmds = cmds;
  }

  get isEmpty() {
    return this.cmds.length === 0;
  }

  /** End point of the last command (start of the current subpath after Z). */
  get currentPoint() {
    let start = null, cur = null;
    for (const c of this.cmds) {
      if (c.op === 'Z') { cur = start; continue; }
      cur = c.pts[c.pts.length - 1];
      if (c.op === 'M') start = cur;
    }
    return cur;
  }

  moveTo(p) { this.cmds.push({ op: 'M', pts: [p] }); return this; }
  lineTo(p) { this.cmds.push({ op: 'L', pts: [p] }); return this; }
  quadTo(c, p) { this.cmds.push({ op: 'Q', pts: [c, p] }); return this; }
  curveTo(c1, c2, p) { this.cmds.push({ op: 'C', pts: [c1, c2, p] }); return this; }
  close() { this.cmds.push({ op: 'Z', pts: [] }); return this; }

  /** CGPath `addLines(between:)`: a move to the first point, lines to the rest. */
  addLines(pts) {
    pts.forEach((p, i) => (i === 0 ? this.moveTo(p) : this.lineTo(p)));
    return this;
  }

  addRect(r) {
    this.moveTo(P(r.x, r.y));
    this.lineTo(P(maxX(r), r.y));
    this.lineTo(P(maxX(r), maxY(r)));
    this.lineTo(P(r.x, maxY(r)));
    return this.close();
  }

  /** Ellipse inscribed in `r` as four cubic Béziers, starting at the right middle. */
  addEllipse(r) {
    const cx = midX(r), cy = midY(r), rx = r.width / 2, ry = r.height / 2;
    const kx = KAPPA * rx, ky = KAPPA * ry;
    this.moveTo(P(cx + rx, cy));
    this.curveTo(P(cx + rx, cy + ky), P(cx + kx, cy + ry), P(cx, cy + ry));
    this.curveTo(P(cx - kx, cy + ry), P(cx - rx, cy + ky), P(cx - rx, cy));
    this.curveTo(P(cx - rx, cy - ky), P(cx - kx, cy - ry), P(cx, cy - ry));
    this.curveTo(P(cx + kx, cy - ry), P(cx + rx, cy - ky), P(cx + rx, cy));
    return this.close();
  }

  /** Rectangle with elliptical corners of radii cw × ch. */
  addRoundedRect(r, cw, ch) {
    cw = Math.min(cw, r.width / 2);
    ch = Math.min(ch, r.height / 2);
    const x0 = r.x, y0 = r.y, x1 = maxX(r), y1 = maxY(r);
    const kx = KAPPA * cw, ky = KAPPA * ch;
    this.moveTo(P(x0 + cw, y0));
    this.lineTo(P(x1 - cw, y0));
    this.curveTo(P(x1 - cw + kx, y0), P(x1, y0 + ch - ky), P(x1, y0 + ch));
    this.lineTo(P(x1, y1 - ch));
    this.curveTo(P(x1, y1 - ch + ky), P(x1 - cw + kx, y1), P(x1 - cw, y1));
    this.lineTo(P(x0 + cw, y1));
    this.curveTo(P(x0 + cw - kx, y1), P(x0, y1 - ch + ky), P(x0, y1 - ch));
    this.lineTo(P(x0, y0 + ch));
    this.curveTo(P(x0, y0 + ch - ky), P(x0 + cw - kx, y0), P(x0 + cw, y0));
    return this.close();
  }

  /**
   * Adds a circular arc (angles in degrees, y-down so increasing angle runs clockwise on screen)
   * as cubic Béziers, which keeps SVG output compact and exact.
   */
  addArcCurve(c, r, a0, a1, connect) {
    const rad = Math.PI / 180;
    const start = P(c.x + r * Math.cos(a0 * rad), c.y + r * Math.sin(a0 * rad));
    if (connect && !this.isEmpty) this.lineTo(start); else this.moveTo(start);
    const n = Math.max(1, Math.ceil(Math.abs(a1 - a0) / 90));
    const step = (a1 - a0) / n;
    for (let i = 0; i < n; i++) {
      const t0 = (a0 + step * i) * rad;
      const t1 = t0 + step * rad;
      const k = (4 / 3) * Math.tan((t1 - t0) / 4);
      const p0 = P(c.x + r * Math.cos(t0), c.y + r * Math.sin(t0));
      const p3 = P(c.x + r * Math.cos(t1), c.y + r * Math.sin(t1));
      const c1 = add(p0, mul(P(-Math.sin(t0), Math.cos(t0)), k * r));
      const c2 = sub(p3, mul(P(-Math.sin(t1), Math.cos(t1)), k * r));
      this.curveTo(c1, c2, p3);
    }
    return this;
  }

  addPath(other) {
    for (const c of other.cmds) this.cmds.push({ op: c.op, pts: c.pts });
    return this;
  }

  transformed(t) {
    return new Path(this.cmds.map((c) => ({ op: c.op, pts: c.pts.map((p) => applyAffine(p, t)) })));
  }

  /** Tight bounding box (curve extrema, not control points), like `boundingBoxOfPath`. */
  bounds() {
    const pts = [];
    let cur = null, start = null;
    for (const c of this.cmds) {
      switch (c.op) {
        case 'M': cur = start = c.pts[0]; pts.push(cur); break;
        case 'L': cur = c.pts[0]; pts.push(cur); break;
        case 'Q':
          if (cur) quadExtrema(cur, c.pts[0], c.pts[1], pts);
          cur = c.pts[1]; pts.push(cur); break;
        case 'C':
          if (cur) cubicExtrema(cur, c.pts[0], c.pts[1], c.pts[2], pts);
          cur = c.pts[2]; pts.push(cur); break;
        case 'Z': cur = start; break;
      }
    }
    if (pts.length === 0) return null;
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const p of pts) {
      x0 = Math.min(x0, p.x); y0 = Math.min(y0, p.y);
      x1 = Math.max(x1, p.x); y1 = Math.max(y1, p.y);
    }
    return { x: x0, y: y0, width: x1 - x0, height: y1 - y0 };
  }

  /** SVG path data in the exporter's number format. */
  toSVG() {
    let d = '';
    for (const c of this.cmds) {
      const p = c.pts;
      switch (c.op) {
        case 'M': d += `M${fmt(p[0].x)} ${fmt(p[0].y)}`; break;
        case 'L': d += `L${fmt(p[0].x)} ${fmt(p[0].y)}`; break;
        case 'Q': d += `Q${fmt(p[0].x)} ${fmt(p[0].y)} ${fmt(p[1].x)} ${fmt(p[1].y)}`; break;
        case 'C': d += `C${fmt(p[0].x)} ${fmt(p[0].y)} ${fmt(p[1].x)} ${fmt(p[1].y)} ${fmt(p[2].x)} ${fmt(p[2].y)}`; break;
        case 'Z': d += 'Z'; break;
      }
    }
    return d;
  }

  /** Replays the path on a CanvasRenderingContext2D-like object (caller does beginPath). */
  toCanvas(ctx) {
    for (const c of this.cmds) {
      const p = c.pts;
      switch (c.op) {
        case 'M': ctx.moveTo(p[0].x, p[0].y); break;
        case 'L': ctx.lineTo(p[0].x, p[0].y); break;
        case 'Q': ctx.quadraticCurveTo(p[0].x, p[0].y, p[1].x, p[1].y); break;
        case 'C': ctx.bezierCurveTo(p[0].x, p[0].y, p[1].x, p[1].y, p[2].x, p[2].y); break;
        case 'Z': ctx.closePath(); break;
      }
    }
  }
}

/** A closed polygon / polyline helper: `new Path().addLines(pts)`. */
export function linesPath(pts, closed = false) {
  const p = new Path().addLines(pts);
  if (closed) p.close();
  return p;
}

export function ellipsePath(r) {
  return new Path().addEllipse(r);
}
