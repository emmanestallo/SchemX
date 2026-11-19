import CoreGraphics
import Foundation

/// Drawing primitive. Coordinates are y-down drawing units.
enum DrawItem {
    case stroke(CGPath, width: CGFloat, dashed: Bool)
    case fill(CGPath)
    /// Filled with the background color (e.g. the inside of an open terminal circle).
    case fillBG(CGPath)
    case text(TextItem)

    func applying(_ t: CGAffineTransform) -> DrawItem {
        var t = t
        switch self {
        case .stroke(let p, let w, let d): return .stroke(p.copy(using: &t) ?? p, width: w, dashed: d)
        case .fill(let p): return .fill(p.copy(using: &t) ?? p)
        case .fillBG(let p): return .fillBG(p.copy(using: &t) ?? p)
        case .text(var ti):
            ti.anchor = ti.anchor.applying(t)
            return .text(ti)
        }
    }
}

enum Sign { case plus, minus }

extension CGMutablePath {
    /// Adds a circular arc (angles in degrees, y-down so increasing angle runs clockwise on screen)
    /// as cubic Béziers, which keeps SVG output compact and exact.
    func addArcCurve(center c: CGPoint, radius r: CGFloat, from a0: CGFloat, to a1: CGFloat, connect: Bool) {
        let rad = CGFloat.pi / 180
        let start = P(c.x + r * cos(a0 * rad), c.y + r * sin(a0 * rad))
        if connect && !isEmpty { addLine(to: start) } else { move(to: start) }
        let n = max(1, Int(ceil(abs(a1 - a0) / 90)))
        let step = (a1 - a0) / CGFloat(n)
        for i in 0..<n {
            let t0 = (a0 + step * CGFloat(i)) * rad
            let t1 = t0 + step * rad
            let k = 4 / 3 * tan((t1 - t0) / 4)
            let p0 = P(c.x + r * cos(t0), c.y + r * sin(t0))
            let p3 = P(c.x + r * cos(t1), c.y + r * sin(t1))
            let c1 = p0 + P(-sin(t0), cos(t0)) * (k * r)
            let c2 = p3 - P(-sin(t1), cos(t1)) * (k * r)
            addCurve(to: p3, control1: c1, control2: c2)
        }
    }
}

/// Collects a symbol's primitives in local coordinates.
struct SymbolBuilder {
    var items: [DrawItem] = []
    var signs: [(Sign, CGPoint, CGFloat)] = []
    var pins: [CGPoint] = []
    var label: CGPoint?
    let lw: CGFloat

    mutating func line(_ pts: CGPoint..., w: CGFloat = 1) { poly(pts, w: w) }

    mutating func poly(_ pts: [CGPoint], closed: Bool = false, w: CGFloat = 1, dashed: Bool = false) {
        let p = CGMutablePath()
        p.addLines(between: pts)
        if closed { p.closeSubpath() }
        items.append(.stroke(p, width: lw * w, dashed: dashed))
    }

    mutating func stroke(_ p: CGPath, w: CGFloat = 1) { items.append(.stroke(p, width: lw * w, dashed: false)) }

    mutating func circle(_ c: CGPoint, _ r: CGFloat, fill: Bool = false, bg: Bool = false) {
        let p = CGPath(ellipseIn: CGRect(x: c.x - r, y: c.y - r, width: 2 * r, height: 2 * r), transform: nil)
        if bg { items.append(.fillBG(p)) }
        items.append(fill ? .fill(p) : .stroke(p, width: lw, dashed: false))
    }

    /// Arrow sizes are given for the 1.5 line width and grow with heavier lines (unless `scaled` is false).
    var arrowScale: CGFloat { max(0.7, lw / 1.5) }

    mutating func arrow(tip: CGPoint, dir: CGPoint, len: CGFloat = 6, half: CGFloat = 2.7, scaled: Bool = true) {
        let k = scaled ? arrowScale : 1
        let len = len * k, half = half * k
        let d = dir.normalized
        let n = P(-d.y, d.x)
        let base = tip - d * len
        let p = CGMutablePath()
        p.addLines(between: [tip, base + n * half, base - n * half])
        p.closeSubpath()
        items.append(.fill(p))
    }

    mutating func text(_ s: String, at p: CGPoint, size: CGFloat) {
        let lines = s.components(separatedBy: "\n")
        items.append(.text(TextItem(lines: lines, anchor: p, size: size)))
    }
}

struct ElementGeometry {
    var items: [DrawItem]
    var pins: [CGPoint]
    var label: TextItem?
    /// World-space bounds of the symbol itself (no label).
    var body: CGRect
    var labelBounds: CGRect?
}

// MARK: - Symbol definitions (local coordinates, y down, origin = element position)

func buildSymbol(_ e: Element, _ s: DocSettings) -> SymbolBuilder {
    var b = SymbolBuilder(lw: s.lineWidth)
    let textSize = e.fontSize > 0 ? e.fontSize : s.fontSize

    switch e.kind {
    case .nmos, .pmos:
        // Gate plate, channel, drain/source legs; arrow on the source, no bulk.
        // Every style keeps the pins at G(-30,0), D/S(10,±30).
        let isN = e.kind == .nmos
        let compact = s.mosStyle == .compact
        let thick = s.mosStyle == .thick
        let leg: CGFloat = compact ? 10 : 15            // y of the drain/source legs
        let gateX: CGFloat = compact ? -11 : -12
        let chX: CGFloat = compact ? -5 : (thick ? -5.5 : -6)
        let gateH: CGFloat = compact ? 10 : (thick ? 15 : 13)
        let mw = max(0.5, s.mosWeight)                  // line + arrow weight relative to wires
        b.line(P(-30, 0), P(gateX, 0), w: mw)
        b.line(P(gateX, -gateH), P(gateX, gateH), w: mw)
        b.line(P(chX, -leg), P(chX, leg), w: mw * (thick ? 2.3 : 1))
        b.line(P(chX, -leg), P(10, -leg), P(10, -30), w: mw)
        b.line(P(chX, leg), P(10, leg), P(10, 30), w: mw)
        let len = 6 * mw * b.arrowScale, half = 2.7 * mw * b.arrowScale
        let mid = (chX + 10) / 2                        // arrow centered on the source leg
        if s.mosStyle == .leadArrow {
            // Arrow on the vertical source lead, in the direction of conventional current.
            b.arrow(tip: isN ? P(10, (leg + 30) / 2 + len / 2) : P(10, -(leg + 30) / 2 + len / 2), dir: P(0, 1), len: len, half: half, scaled: false)
        } else if isN {
            b.arrow(tip: P(mid + len / 2, leg), dir: P(1, 0), len: len, half: half, scaled: false)
        } else {
            b.arrow(tip: P(mid - len / 2, -leg), dir: P(-1, 0), len: len, half: half, scaled: false)
        }
        b.pins = [P(-30, 0), P(10, -30), P(10, 30)]
        b.label = P(16, 0)

    case .npn, .pnp:
        b.line(P(-30, 0), P(-10, 0))
        b.line(P(-10, -14), P(-10, 14))
        b.line(P(-10, -6), P(10, -18), P(10, -30))
        b.line(P(-10, 6), P(10, 18), P(10, 30))
        let d = P(20, 12).normalized
        if e.kind == .npn {
            b.arrow(tip: P(-10, 6) + d * 19, dir: d, len: 6.5, half: 3)
        } else {
            b.arrow(tip: P(10, -18) + P(-20, 12).normalized * 17, dir: P(-20, 12), len: 6.5, half: 3)
        }
        b.pins = [P(-30, 0), P(10, -30), P(10, 30)]
        b.label = P(16, 0)

    case .resistor:
        switch s.resistorStyle {
        case .box:
            b.line(P(0, -30), P(0, -15))
            b.poly([P(-5, -15), P(5, -15), P(5, 15), P(-5, 15)], closed: true)
            b.line(P(0, 15), P(0, 30))
            b.label = P(11, 0)
        case .zigzagLong:
            var pts = [P(0, -30), P(0, -20)]
            for k in 0..<8 { pts.append(P(k % 2 == 0 ? 5 : -5, -17.5 + 5 * CGFloat(k))) }
            pts += [P(0, 20), P(0, 30)]
            b.poly(pts)
            b.label = P(11, 0)
        case .zigzag, .slim:
            let a: CGFloat = s.resistorStyle == .slim ? 4 : 6
            b.poly([P(0, -30), P(0, -15), P(a, -12.5), P(-a, -7.5), P(a, -2.5), P(-a, 2.5),
                    P(a, 7.5), P(-a, 12.5), P(0, 15), P(0, 30)])
            b.label = P(a + 6, 0)
        }
        b.pins = [P(0, -30), P(0, 30)]

    case .capacitor, .varactor:
        let (pw, gap) = s.capStyle.plate
        b.line(P(0, -30), P(0, -gap))
        b.line(P(-pw, -gap), P(pw, -gap))
        switch e.kind == .varactor ? .flat : e.plate {
        case .flat:
            b.line(P(-pw, gap), P(pw, gap))
            b.line(P(0, gap), P(0, 30))
        case .curved:
            // Bottom plate: arc through (0, gap) bulging toward the top plate, ends 4 units lower.
            let r = (pw * pw + 16) / 8
            let c = P(0, gap + r)
            let a0 = atan2(4 - r, -pw) * 180 / .pi, a1 = atan2(4 - r, pw) * 180 / .pi
            let p = CGMutablePath()
            p.addArcCurve(center: c, radius: r, from: a0, to: a1, connect: false)
            b.stroke(p)
            b.line(P(0, gap), P(0, 30))
        case .thick:
            let p = CGMutablePath()
            p.addRect(CGRect(x: -pw, y: gap - 0.8, width: 2 * pw, height: 1.6 * s.lineWidth + 1.2))
            b.items.append(.fill(p))
            b.line(P(0, gap + 2), P(0, 30))
        }
        if e.kind == .varactor {
            let k = pw / 10
            b.line(P(-12 * k, 11), P(9.5 * k, -6.5))
            b.arrow(tip: P(12 * k, -9), dir: P(21.5 * k, -17.5), len: 5.5, half: 2.6)
        }
        b.pins = [P(0, -30), P(0, 30)]
        b.label = P(pw + (e.kind == .varactor ? 7 : 4), 0)

    case .inductor, .inductorCT:
        let (p, extent) = coilPath(s, x: 0, dir: 1)
        b.label = P(extent + (s.inductorStyle == .loops ? 6 : 7), 0)
        b.stroke(p)
        b.pins = [P(0, -30), P(0, 30)]
        if e.kind == .inductorCT {
            // Center tap leaves the middle of the coil on the side opposite the turns.
            b.line(P(0, 0), P(-20, 0))
            b.items.append(.fill(CGPath(ellipseIn: CGRect(x: -s.dotRadius * 0.8, y: -s.dotRadius * 0.8,
                                                           width: s.dotRadius * 1.6, height: s.dotRadius * 1.6), transform: nil)))
            b.pins.append(P(-20, 0))
        }

    case .coupledInductors:
        // Two coils facing each other (primary left, secondary right), optional core lines
        // between them and dot-convention marks on the outer sides.
        let (l1, _) = coilPath(s, x: -20, dir: 1)
        let (l2, _) = coilPath(s, x: 20, dir: -1)
        b.stroke(l1)
        b.stroke(l2)
        if e.core {
            for x: CGFloat in [-2.5, 2.5] { b.line(P(x, -22), P(x, 22)) }
        }
        let dr = s.dotRadius * 0.8
        if e.dots > 0 {
            b.circle(P(-28, -18), dr, fill: true)
            b.circle(P(28, e.dots == 2 ? 18 : -18), dr, fill: true)
        }
        b.pins = [P(-20, -30), P(-20, 30), P(20, -30), P(20, 30)]
        b.label = P(0, -30)

    case .crystal:
        b.line(P(0, -30), P(0, -11))
        b.line(P(-10, -11), P(10, -11))
        b.poly([P(-6, -7), P(6, -7), P(6, 7), P(-6, 7)], closed: true)
        b.line(P(-10, 11), P(10, 11))
        b.line(P(0, 11), P(0, 30))
        b.pins = [P(0, -30), P(0, 30)]
        b.label = P(15, 0)

    case .port:
        // RF port: circle with the port name inside; bottom side grounded or a second pin.
        b.line(P(0, -30), P(0, -12))
        b.circle(.zero, 12)
        if !e.text.isEmpty { b.text(e.text, at: .zero, size: textSize * 0.8) }
        b.pins = [P(0, -30)]
        if e.grounded {
            b.line(P(0, 12), P(0, 22))
            b.line(P(-10, 22), P(10, 22))
            b.line(P(-6, 26), P(6, 26))
            b.line(P(-2.5, 30), P(2.5, 30))
        } else {
            b.line(P(0, 12), P(0, 30))
            b.pins.append(P(0, 30))
        }
        b.label = P(17, 0)

    case .voltageMarker:
        // Annotation only: "+" at the top, "−" at the bottom, label centered between them.
        let h = max(2 * grid, e.height)
        b.signs.append((e.swapInputs ? .minus : .plus, P(0, -h / 2), 7))
        b.signs.append((e.swapInputs ? .plus : .minus, P(0, h / 2), 7))
        b.label = .zero

    case .diode:
        b.line(P(0, -30), P(0, -6))
        b.poly([P(-8, -6), P(8, -6), P(0, 6)], closed: true)
        b.line(P(-8, 6), P(8, 6))
        b.line(P(0, 6), P(0, 30))
        b.pins = [P(0, -30), P(0, 30)]
        b.label = P(14, 0)

    case .vsource, .vac, .isource:
        b.line(P(0, -30), P(0, -12))
        b.line(P(0, 12), P(0, 30))
        b.circle(.zero, 12)
        switch e.kind {
        case .vsource:
            b.signs.append((.plus, P(0, -5.5), 6))
            b.signs.append((.minus, P(0, 6), 6))
        case .vac:
            var pts: [CGPoint] = []
            for i in 0...32 {
                let x = -7 + 14 * CGFloat(i) / 32
                pts.append(P(x, -4 * sin(CGFloat.pi * x / 7)))
            }
            b.poly(pts)
        default:
            b.line(P(0, -7), P(0, 3))
            b.arrow(tip: P(0, 8), dir: P(0, 1), len: 6, half: 3.2)
        }
        b.pins = [P(0, -30), P(0, 30)]
        b.label = P(17, 0)

    case .battery:
        b.line(P(0, -30), P(0, -4))
        b.line(P(-11, -4), P(11, -4))
        b.line(P(-5.5, 3), P(5.5, 3), w: 2.2)
        b.line(P(0, 3), P(0, 30))
        b.pins = [P(0, -30), P(0, 30)]
        b.label = P(15, 0)

    case .vcvs, .vccs:
        b.line(P(0, -30), P(0, -14))
        b.line(P(0, 14), P(0, 30))
        b.poly([P(0, -14), P(14, 0), P(0, 14), P(-14, 0)], closed: true)
        if e.kind == .vcvs {
            b.signs.append((.plus, P(0, -5), 5.5))
            b.signs.append((.minus, P(0, 5.5), 5.5))
        } else {
            b.line(P(0, -7), P(0, 2))
            b.arrow(tip: P(0, 7.5), dir: P(0, 1), len: 6, half: 3)
        }
        b.pins = [P(0, -30), P(0, 30)]
        b.label = P(18, 0)

    case .ground:
        b.line(P(0, 0), P(0, 10))
        b.line(P(-10, 10), P(10, 10))
        b.line(P(-6, 14), P(6, 14))
        b.line(P(-2.5, 18), P(2.5, 18))
        b.pins = [P(0, 0)]
        b.label = P(14, 12)

    case .vdd:
        b.line(P(0, 0), P(0, -10))
        b.line(P(-10, -10), P(10, -10))
        b.pins = [P(0, 0)]
        b.label = P(0, -14)

    case .terminal:
        b.circle(.zero, 2.6, bg: true)
        b.pins = [P(0, 0)]
        b.label = P(-6, 0)

    case .pinIn, .pinOut, .pinInOut:
        // Port shapes; the connection point is at (0,0) and the wire leaves to the right.
        // Input points into the circuit, output points away from it, inout points both ways.
        let h: CGFloat = 6, tip: CGFloat = 6, len: CGFloat = 20
        let pts: [CGPoint]
        switch e.kind {
        case .pinIn:
            pts = [P(-len, -h), P(-tip, -h), P(0, 0), P(-tip, h), P(-len, h)]
            b.label = P(-len - 4, 0)
        case .pinOut:
            pts = [P(0, -h), P(len - tip, -h), P(len, 0), P(len - tip, h), P(0, h)]
            b.label = P(len + 4, 0)
        default:
            pts = [P(0, 0), P(tip, -h), P(len - tip, -h), P(len, 0), P(len - tip, h), P(tip, h)]
            b.label = P(len + 4, 0)
        }
        let path = CGMutablePath()
        path.addLines(between: pts)
        path.closeSubpath()
        b.items.append(.fillBG(path))
        b.poly(pts, closed: true)
        b.pins = [P(0, 0)]

    case .dot:
        b.circle(.zero, s.dotRadius, fill: true)
        b.pins = [P(0, 0)]

    case .sw:
        b.line(P(-20, 0), P(-10, 0))
        b.line(P(10, 0), P(20, 0))
        b.line(P(-10, 0), P(9, -8))
        b.pins = [P(-20, 0), P(20, 0)]
        b.label = P(0, -13)

    case .opamp:
        b.poly([P(-20, -25), P(-20, 25), P(25, 0)], closed: true)
        b.line(P(-30, -10), P(-20, -10))
        b.line(P(-30, 10), P(-20, 10))
        b.line(P(25, 0), P(30, 0))
        b.signs.append((e.swapInputs ? .plus : .minus, P(-14, -10), 6))
        b.signs.append((e.swapInputs ? .minus : .plus, P(-14, 10), 6))
        b.pins = [P(-30, -10), P(-30, 10), P(30, 0)]
        b.label = P(0, -28)

    case .opampDiff:
        b.poly([P(-20, -25), P(-20, 25), P(25, 0)], closed: true)
        b.line(P(-30, -10), P(-20, -10))
        b.line(P(-30, 10), P(-20, 10))
        b.line(P(7, -10), P(30, -10))
        b.line(P(7, 10), P(30, 10))
        b.signs.append((e.swapInputs ? .minus : .plus, P(-14, -10), 6))
        b.signs.append((e.swapInputs ? .plus : .minus, P(-14, 10), 6))
        b.signs.append((e.swapInputs ? .plus : .minus, P(19, -16), 5))
        b.signs.append((e.swapInputs ? .minus : .plus, P(19, 16), 5))
        b.pins = [P(-30, -10), P(-30, 10), P(30, -10), P(30, 10)]
        b.label = P(0, -28)

    case .comparator:
        b.poly([P(-20, -25), P(-20, 25), P(25, 0)], closed: true)
        b.line(P(-30, -10), P(-20, -10))
        b.line(P(-30, 10), P(-20, 10))
        b.line(P(25, 0), P(30, 0))
        b.signs.append((e.swapInputs ? .minus : .plus, P(-14, -10), 6))
        b.signs.append((e.swapInputs ? .plus : .minus, P(-14, 10), 6))
        b.pins = [P(-30, -10), P(-30, 10), P(30, 0)]
        if e.hysteresis {
            // Hysteresis loop: two offset steps forming a rectangle with tails.
            b.poly([P(-4, 4), P(4, 4), P(4, -4)], w: 0.8)
            b.poly([P(0, 4), P(0, -4), P(8, -4)], w: 0.8)
        }
        if e.clocked {
            let edge: (CGFloat) -> CGFloat = { 25 - 25 * ($0 + 20) / 45 }   // bottom edge y at x
            b.line(P(0, edge(0)), P(0, 30))
            b.poly([P(-4, edge(-4)), P(0, edge(0) - 6), P(4, edge(4))])     // clock marker
            b.pins.append(P(0, 30))
        }
        b.label = P(0, -28)

    case .amplifier:
        b.poly([P(-20, -20), P(-20, 20), P(20, 0)], closed: true)
        b.line(P(-30, 0), P(-20, 0))
        b.line(P(20, 0), P(30, 0))
        if !e.text.isEmpty { b.text(e.text, at: P(-6, 0), size: textSize) }
        b.pins = [P(-30, 0), P(30, 0)]
        b.label = P(0, -24)

    case .block:
        let w = max(grid * 2, e.width), h = max(grid * 2, e.height)
        b.poly([P(-w / 2, -h / 2), P(w / 2, -h / 2), P(w / 2, h / 2), P(-w / 2, h / 2)], closed: true, dashed: e.dashed)
        if !e.text.isEmpty { b.text(e.text, at: .zero, size: textSize) }
        b.pins = [P(-w / 2, 0), P(w / 2, 0), P(0, -h / 2), P(0, h / 2)]
        b.label = P(0, -h / 2 - 5)

    case .summer, .mixer:
        b.circle(.zero, 10)
        if e.kind == .mixer {
            let k: CGFloat = 7.07
            b.line(P(-k, -k), P(k, k))
            b.line(P(-k, k), P(k, -k))
        } else if e.mark == "+" {
            b.line(P(-6, 0), P(6, 0))
            b.line(P(0, -6), P(0, 6))
        } else if !e.mark.isEmpty {
            b.text(e.mark, at: .zero, size: textSize)
        }
        b.pins = [P(-10, 0), P(10, 0), P(0, -10), P(0, 10)]
        b.label = P(12, -12)

    case .text:
        b.text(e.text, at: .zero, size: textSize)

    case .gm:
        // Transconductor: a trapezoid narrowing toward the output.
        b.poly([P(-20, -20), P(20, -14), P(20, 14), P(-20, 20)], closed: true)
        if e.differential {
            for y: CGFloat in [-10, 10] {
                b.line(P(-30, y), P(-20, y))
                b.line(P(20, y), P(30, y))
            }
            b.signs.append((e.swapInputs ? .minus : .plus, P(-14, -10), 6))
            b.signs.append((e.swapInputs ? .plus : .minus, P(-14, 10), 6))
            b.signs.append((e.swapInputs ? .plus : .minus, P(14, -9), 5))
            b.signs.append((e.swapInputs ? .minus : .plus, P(14, 9), 5))
            if !e.text.isEmpty { b.text(e.text, at: P(0, 0), size: textSize * 0.9) }
            b.pins = [P(-30, -10), P(-30, 10), P(30, -10), P(30, 10)]
        } else {
            b.line(P(-30, 0), P(-20, 0))
            b.line(P(20, 0), P(30, 0))
            if !e.text.isEmpty { b.text(e.text, at: P(-1, 0), size: textSize) }
            b.pins = [P(-30, 0), P(30, 0)]
        }
        b.label = P(0, -24)

    case .oscillator:
        b.circle(.zero, 20)
        var pts: [CGPoint] = []
        for i in 0...36 {
            let x = -12 + 24 * CGFloat(i) / 36
            pts.append(P(x, -7 * sin(CGFloat.pi * x / 12)))
        }
        b.poly(pts)
        b.pins = [P(-20, 0), P(20, 0), P(0, -20), P(0, 20)]
        b.label = P(17, -17)

    case .pulser:
        // Pulse generator: a square box with a single rectangular pulse inside.
        b.poly([P(-20, -20), P(20, -20), P(20, 20), P(-20, 20)], closed: true)
        b.poly([P(-13, 8), P(-6, 8), P(-6, -8), P(6, -8), P(6, 8), P(13, 8)])
        b.pins = [P(-20, 0), P(20, 0), P(0, -20), P(0, 20)]
        b.label = P(0, -25)

    case .adc, .dac:
        // Converters: the pointed side is the analog side (ADC input, DAC output); each is the
        // other's mirror image. Input on the left, output on the right, clock at the bottom.
        let k: CGFloat = e.kind == .dac ? 1 : -1
        b.poly([P(-30, -20), P(14, -20), P(30, 0), P(14, 20), P(-30, 20)].map { P($0.x * k, $0.y) }, closed: true)
        if !e.text.isEmpty { b.text(e.text, at: P(-6 * k, 0), size: textSize) }
        b.pins = [P(-30, 0), P(30, 0), P(0, 20)]
        b.label = P(0, -24)

    case .dff, .srLatch:
        // Set / reset make the box taller so their labels clear D, Q and Q̄.
        let top: CGFloat = e.kind == .dff && e.hasSet ? -36 : -30
        let bottom: CGFloat = e.kind == .dff && e.hasReset ? 36 : 30
        b.poly([P(-20, top), P(20, top), P(20, bottom), P(-20, bottom)], closed: true)
        let ts = textSize * 0.85
        if e.kind == .dff {
            for y: CGFloat in [-20, 20] { b.line(P(-30, y), P(-20, y)) }
            b.poly([P(-20, 14), P(-13, 20), P(-20, 26)])      // clock input marker
            b.text("D", at: P(-13, -20), size: ts)
        } else {
            // S and R inputs; bubbles mark an active-low (NAND) latch.
            for y: CGFloat in [-20, 20] {
                if e.activeLow {
                    b.circle(P(-23, y), 3)
                    b.line(P(-30, y), P(-26, y))
                } else {
                    b.line(P(-30, y), P(-20, y))
                }
            }
            b.text("S", at: P(-13, -20), size: ts)
            b.text("R", at: P(-13, 20), size: ts)
        }
        b.pins = [P(-30, -20), P(-30, 20)]
        if e.showQ {
            b.line(P(20, -20), P(30, -20))
            b.text("Q", at: P(13, -20), size: ts)
            b.pins.append(P(30, -20))
        }
        if e.showQbar {
            b.line(P(20, 20), P(30, 20))
            b.text("\\bar{Q}", at: P(13, 20), size: ts)
            b.pins.append(P(30, 20))
        }
        // Asynchronous set (top) and reset (bottom) of the flip-flop.
        if e.kind == .dff {
            for (on, k, name) in [(e.hasSet, CGFloat(-1), "S"), (e.hasReset, CGFloat(1), "R")] where on {
                if e.activeLow {
                    b.circle(P(0, 39 * k), 3)
                    b.line(P(0, 42 * k), P(0, 50 * k))
                } else {
                    b.line(P(0, 36 * k), P(0, 50 * k))
                }
                b.text(name, at: P(0, 29 * k), size: ts * 0.85)
                b.pins.append(P(0, 50 * k))
            }
        }
        b.label = e.kind == .dff && e.hasSet ? P(6, -46) : P(0, -34)

    case .gate:
        buildGate(e, &b)

    case .mux, .demux:
        // Trapezoid, wide side facing the N data pins (MUX inputs on the left, DEMUX outputs on
        // the right), single pin on the narrow side, select entering the slanted bottom edge.
        let n = e.inputs >= 8 ? 8 : (e.inputs >= 4 ? 4 : 2)
        let k: CGFloat = e.kind == .mux ? 1 : -1           // +1: wide side on the left
        let wide = CGFloat(n) * 10 + 10, narrow = wide - 15
        b.poly([P(-15, -wide), P(15, -narrow), P(15, narrow), P(-15, wide)].map { P($0.x * k, $0.y) }, closed: true)
        let ys = (0..<n).map { CGFloat(2 * $0 - (n - 1)) * 10 }
        let ts = textSize * 0.7
        for (i, y) in ys.enumerated() {
            b.line(P(-30 * k, y), P(-15 * k, y))
            b.text("\(i)", at: P(-10 * k, y), size: ts)
        }
        b.line(P(15 * k, 0), P(30 * k, 0))
        b.line(P(0, wide - 7.5), P(0, wide))              // select
        b.pins = ys.map { P(-30 * k, $0) } + [P(30 * k, 0), P(0, wide)]
        b.label = P(0, -wide - 4)

    case .accumulator:
        // ALU-style notched trapezoid: two operand inputs on the wide (left) side split by the
        // notch, sum output on the narrow side, clock entering the slanted bottom edge.
        b.poly([P(-20, -30), P(20, -15), P(20, 15), P(-20, 30),
                P(-20, 8), P(-12, 0), P(-20, -8)], closed: true)
        for y: CGFloat in [-20, 20] { b.line(P(-30, y), P(-20, y)) }
        b.line(P(20, 0), P(30, 0))
        let edge: (CGFloat) -> CGFloat = { 22.5 - 0.375 * $0 }   // bottom edge y at x
        b.line(P(0, edge(0)), P(0, 30))
        b.poly([P(-5, edge(-5)), P(0, edge(0) - 7), P(5, edge(5))])   // clock input marker
        if !e.text.isEmpty { b.text(e.text, at: P(4, -2), size: textSize * 0.75) }
        b.pins = [P(-30, -20), P(-30, 20), P(30, 0), P(0, 30)]
        b.label = P(0, -34)

    case .currentArrow:
        // Annotation only (no pins): a straight arrow along +x, or an L that runs along +x then
        // turns down. Rotate / mirror to point it any way; the head matches wire arrowheads.
        let w = max(grid, e.width), h = max(grid, e.height)
        let pts = e.bent ? [P(-w / 2, -h / 2), P(w / 2, -h / 2), P(w / 2, h / 2)] : [P(-w / 2, 0), P(w / 2, 0)]
        let tip = pts[pts.count - 1], dir = e.bent ? P(0, 1) : P(1, 0)
        let (len, half) = arrowSize(s)
        var line = pts
        line[line.count - 1] = tip - dir * (len * 0.6)     // keep the line's end cap inside the head
        b.poly(line)
        b.arrow(tip: tip, dir: dir, len: len, half: half, scaled: false)
        b.label = e.bent ? P(0, -h / 2 - 5) : P(0, -5)

    case .frame:
        // Grouping outline drawn around other parts: no pins, never filled.
        let w = max(grid * 2, e.width), h = max(grid * 2, e.height)
        let r = CGRect(x: -w / 2, y: -h / 2, width: w, height: h)
        let p = e.rounded ? CGPath(roundedRect: r, cornerWidth: 8, cornerHeight: 8, transform: nil)
                          : CGPath(rect: r, transform: nil)
        // Lighter than wires so the box reads as a grouping, not a connection.
        b.items.append(.stroke(p, width: b.lw * 0.65, dashed: e.dashed))
        b.label = P(-w / 2, -h / 2)
    }
    return b
}

/// A coil from (x, -30) to (x, 30) whose turns bulge toward `dir` (+1 right, -1 left), drawn in the
/// document's inductor style. Returns the path and how far the turns reach from x.
func coilPath(_ s: DocSettings, x: CGFloat, dir: CGFloat) -> (CGMutablePath, CGFloat) {
    let p = CGMutablePath()
    p.move(to: P(x, -30))
    p.addLine(to: P(x, -20))
    var extent: CGFloat
    switch s.inductorStyle {
    case .humps4, .humps3:
        let n = s.inductorStyle == .humps4 ? 4 : 3
        let r = 20 / CGFloat(n)
        for i in 0..<n {
            let c = P(x, -20 + r * CGFloat(2 * i + 1))
            if dir > 0 {
                p.addArcCurve(center: c, radius: r, from: -90, to: 90, connect: true)
            } else {
                p.addArcCurve(center: c, radius: r, from: 270, to: 90, connect: true)
            }
        }
        extent = r
    case .loops:
        // Prolate cycloid: a coil drawn as overlapping loops.
        let turns: CGFloat = 4, bulge: CGFloat = 5.5
        let c = 40 / (2 * .pi * turns)
        let steps = 160
        for k in 1...steps {
            let t = 2 * .pi * turns * CGFloat(k) / CGFloat(steps)
            p.addLine(to: P(x + dir * bulge * (1 - cos(t)), -20 + c * t - 4.6 * sin(t)))
        }
        extent = 2 * bulge
    }
    p.addLine(to: P(x, 30))
    return (p, extent)
}

/// ANSI logic gate: inputs on the left (10 apart), output at (30, 0).
private func buildGate(_ e: Element, _ b: inout SymbolBuilder) {
    let g = e.gate
    let ys: [CGFloat] = g.singleInput ? [0] : (e.inputs >= 3 ? [-10, 0, 10] : [-10, 10])
    var tip: CGFloat = 15
    // x where an input lead meets the body at height y.
    var inputEnd: (CGFloat) -> CGFloat = { _ in -15 }
    let body = CGMutablePath()
    switch g {
    case .and, .nand:
        body.move(to: P(-15, -15))
        body.addLine(to: P(0, -15))
        body.addArcCurve(center: .zero, radius: 15, from: -90, to: 90, connect: true)
        body.addLine(to: P(-15, 15))
        body.closeSubpath()
    case .or, .nor, .xor, .xnor:
        // Back edge: quadratic from (-15, 15) through control (-7, 0) to (-15, -15).
        func back(_ shift: CGFloat) -> (CGFloat) -> CGFloat {
            { y in
                let t = (1 - y / 15) / 2
                return -15 * (1 - t) * (1 - t) + 2 * (1 - t) * t * -7 - 15 * t * t + shift
            }
        }
        body.move(to: P(-15, -15))
        body.addCurve(to: P(15, 0), control1: P(0, -15), control2: P(9, -8))
        body.addCurve(to: P(-15, 15), control1: P(9, 8), control2: P(0, 15))
        body.addQuadCurve(to: P(-15, -15), control: P(-7, 0))
        body.closeSubpath()
        inputEnd = back(0)
        if g == .xor || g == .xnor {
            let extra = CGMutablePath()
            extra.move(to: P(-20, 15))
            extra.addQuadCurve(to: P(-20, -15), control: P(-12, 0))
            b.stroke(extra)
            inputEnd = back(-5)
        }
    case .not, .buffer:
        body.addLines(between: [P(-15, -13), P(-15, 13), P(12, 0)])
        body.closeSubpath()
        tip = 12
    }
    b.stroke(body)
    for y in ys { b.line(P(-30, y), P(inputEnd(y), y)) }
    if g.inverted {
        b.circle(P(tip + 3, 0), 3)
        b.line(P(tip + 6, 0), P(30, 0))
    } else {
        b.line(P(tip, 0), P(30, 0))
    }
    b.pins = ys.map { P(-30, $0) } + [P(30, 0)]
    b.label = P(0, -20)
}

// MARK: - World geometry

func elementGeometry(_ e: Element, _ s: DocSettings) -> ElementGeometry {
    let b = buildSymbol(e, s)
    let t = e.transform
    var items = b.items.map { $0.applying(t) }
    for (sign, c, size) in b.signs {
        let w = c.applying(t)
        let p = CGMutablePath()
        p.move(to: P(w.x - size / 2, w.y))
        p.addLine(to: P(w.x + size / 2, w.y))
        if sign == .plus {
            p.move(to: P(w.x, w.y - size / 2))
            p.addLine(to: P(w.x, w.y + size / 2))
        }
        items.append(.stroke(p, width: s.lineWidth * 0.85, dashed: false))
    }
    let pins = b.pins.map { $0.applying(t).cleaned }
    var body = itemsBounds(items, s)
    if body.isNull { body = CGRect(x: e.pos.x - 5, y: e.pos.y - 5, width: 10, height: 10) }

    var label: TextItem?
    var labelBounds: CGRect?
    if let la = b.label {
        var lines: [String] = []
        if e.showName && !e.name.isEmpty { lines.append(e.name) }
        if e.showValue && !e.value.isEmpty { lines.append(e.value) }
        if !lines.isEmpty && e.kind == .frame {
            // Box title sits just inside the top-left corner.
            let item = e.labelAbove
                ? TextItem(lines: lines, anchor: P(body.minX, body.minY - 3) + e.labelOffset, h: .left, v: .bottom, size: s.fontSize)
                : TextItem(lines: lines, anchor: P(body.minX + 6, body.minY + 5) + e.labelOffset, h: .left, v: .top, size: s.fontSize)
            label = item
            labelBounds = TextEngine.layout(item, s).bounds
        } else if !lines.isEmpty {
            let anchor = la.applying(t).cleaned + e.labelOffset
            let rel = anchor - e.pos
            let h: HAlign = rel.x > 3 ? .left : (rel.x < -3 ? .right : .center)
            let v: VAlign = rel.y < -3 ? .bottom : (rel.y > 3 ? .top : .middle)
            let item = TextItem(lines: lines, anchor: anchor, h: h, v: v, size: s.fontSize)
            label = item
            labelBounds = TextEngine.layout(item, s).bounds
        }
    }
    return ElementGeometry(items: items, pins: pins, label: label, body: body, labelBounds: labelBounds)
}

extension ElementGeometry {
    var allItems: [DrawItem] {
        if let label { return items + [.text(label)] }
        return items
    }
}

func itemsBounds(_ items: [DrawItem], _ s: DocSettings) -> CGRect {
    var r = CGRect.null
    for it in items {
        switch it {
        case .stroke(let p, let w, _): r = r.union(p.boundingBoxOfPath.insetBy(dx: -w / 2, dy: -w / 2))
        case .fill(let p), .fillBG(let p): r = r.union(p.boundingBoxOfPath)
        case .text(let t): r = r.union(TextEngine.layout(t, s).bounds)
        }
    }
    return r
}

// MARK: - Wires

func arrowSize(_ s: DocSettings) -> (len: CGFloat, half: CGFloat) {
    let k = max(0.7, s.lineWidth / 1.5)
    return (8 * k, 3.2 * k)
}

/// Radius of the hop drawn where a wire jumps over another.
func hopRadius(_ s: DocSettings) -> CGFloat { max(3.5, 2 * s.lineWidth) }

/// Where each wire hops over another: wire id → per-segment crossing points.
/// Solid wires hop over dashed ones, horizontal over vertical/diagonal; otherwise the later wire hops.
func wireHops(_ wires: [Wire]) -> [UUID: [[CGPoint]]] {
    struct Seg { let wire: Int; let index: Int; let a: CGPoint; let b: CGPoint }
    var segs: [Seg] = []
    for (wi, w) in wires.enumerated() where w.points.count >= 2 {
        for k in 0..<(w.points.count - 1) where !w.points[k].isClose(w.points[k + 1]) {
            segs.append(Seg(wire: wi, index: k, a: w.points[k], b: w.points[k + 1]))
        }
    }
    var out: [UUID: [[CGPoint]]] = [:]
    func add(_ seg: Seg, _ c: CGPoint) {
        let id = wires[seg.wire].id
        if out[id] == nil { out[id] = Array(repeating: [], count: wires[seg.wire].points.count - 1) }
        out[id]![seg.index].append(c)
    }
    for i in 0..<segs.count {
        for j in (i + 1)..<max(i + 1, segs.count) {
            let p = segs[i], q = segs[j]
            if p.wire == q.wire && abs(p.index - q.index) <= 1 { continue }
            guard segmentsIntersect(p.a, p.b, q.a, q.b) else { continue }
            let r = p.b - p.a, t = q.b - q.a
            let den = r.x * t.y - r.y * t.x
            guard abs(den) > 1e-9 else { continue }
            let u = ((q.a.x - p.a.x) * t.y - (q.a.y - p.a.y) * t.x) / den
            let c = p.a + r * u
            let pH = abs(p.a.y - p.b.y) < 0.01, qH = abs(q.a.y - q.b.y) < 0.01
            let pV = abs(p.a.x - p.b.x) < 0.01, qV = abs(q.a.x - q.b.x) < 0.01
            let pDash = wires[p.wire].dashed, qDash = wires[q.wire].dashed
            if pDash != qDash {
                add(pDash ? q : p, c)           // a hop drawn dashed looks broken; the solid wire hops
            } else if pH && qV {
                add(p, c)
            } else if qH && pV {
                add(q, c)
            } else if pH != qH {
                add(pH ? p : q, c)              // horizontal over diagonal
            } else {
                add(q, c)
            }
        }
    }
    return out
}

func wireItems(_ w: Wire, _ s: DocSettings, hops: [[CGPoint]]? = nil) -> [DrawItem] {
    var pts = w.points
    guard pts.count >= 2 else { return [] }
    var items: [DrawItem] = []
    let (len, half) = arrowSize(s)

    func arrowAt(_ tipIndex: Int, _ step: Int) {
        let tip = pts[tipIndex]
        var j = tipIndex + step
        while j >= 0 && j < pts.count && pts[j].isClose(tip) { j += step }
        guard j >= 0 && j < pts.count else { return }
        let d = (tip - pts[j]).normalized
        let n = P(-d.y, d.x)
        let base = tip - d * len
        let p = CGMutablePath()
        p.addLines(between: [tip, base + n * half, base - n * half])
        p.closeSubpath()
        items.append(.fill(p))
        // Pull the line back under the arrowhead so its cap doesn't poke past the tip.
        pts[tipIndex] = tip - d * (len * 0.6)
    }
    if w.arrowEnd { arrowAt(pts.count - 1, -1) }
    if w.arrowStart { arrowAt(0, 1) }

    let p = CGMutablePath()
    if let hops, hops.count == pts.count - 1, hops.contains(where: { !$0.isEmpty }) {
        let r = hopRadius(s)
        p.move(to: pts[0])
        for k in 0..<(pts.count - 1) {
            let a = pts[k], b = pts[k + 1]
            let d = (b - a).normalized
            let segLen = (b - a).length
            var last: CGFloat = -.infinity
            for c in hops[k].sorted(by: { ($0 - a).length < ($1 - a).length }) {
                let t = (c - a).length
                // Skip hops too close to a corner or overlapping the previous hop.
                guard t - r > 0.5, t + r < segLen - 0.5, t - last > 2 * r + 0.5 else { continue }
                last = t
                // Bulge up for horizontal runs, right for vertical ones.
                var n = P(-d.y, d.x)
                if n.y > 0.01 || (abs(n.y) <= 0.01 && n.x < 0) { n = n * -1 }
                let a0 = atan2(-d.y, -d.x) * 180 / .pi
                var delta = (atan2(n.y, n.x) * 180 / .pi) - a0
                while delta > 180 { delta -= 360 }
                while delta < -180 { delta += 360 }
                p.addArcCurve(center: c, radius: r, from: a0, to: a0 + (delta > 0 ? 180 : -180), connect: true)
            }
            p.addLine(to: b)
        }
    } else {
        p.addLines(between: pts)
    }
    items.insert(.stroke(p, width: s.lineWidth, dashed: w.dashed), at: 0)
    return items
}

// MARK: - Connectivity

struct Connectivity {
    var junctions: [CGPoint] = []
    var openPins: [CGPoint] = []
    var degree: [PointKey: Int] = [:]

    func isConnected(_ p: CGPoint) -> Bool { (degree[p.key] ?? 0) >= 2 }
}

/// Junction dots go where three or more wire branches / pins meet.
func analyzeConnectivity(_ doc: Schematic, _ geos: [UUID: ElementGeometry]) -> Connectivity {
    var degree: [PointKey: Int] = [:]
    var wireTouch = Set<PointKey>()
    var where_: [PointKey: CGPoint] = [:]
    var pinKeys: [PointKey: CGPoint] = [:]

    func add(_ p: CGPoint, _ n: Int) {
        degree[p.key, default: 0] += n
        where_[p.key] = p
    }
    for e in doc.elements where e.kind != .text {
        guard let g = geos[e.id] else { continue }
        for pin in g.pins {
            add(pin, 1)
            pinKeys[pin.key] = pin
        }
    }
    var candidates: [CGPoint] = Array(pinKeys.values)
    for w in doc.wires where w.points.count >= 2 {
        add(w.points.first!, 1)
        add(w.points.last!, 1)
        wireTouch.insert(w.points.first!.key)
        wireTouch.insert(w.points.last!.key)
        candidates.append(w.points.first!)
        candidates.append(w.points.last!)
        if w.points.count > 2 {
            for p in w.points[1..<(w.points.count - 1)] {
                add(p, 2)
                wireTouch.insert(p.key)
            }
        }
    }
    // T-junctions: endpoints or pins lying in the middle of another wire's segment.
    var seen = Set<PointKey>()
    for c in candidates where !seen.contains(c.key) {
        seen.insert(c.key)
        for w in doc.wires where w.points.count >= 2 {
            for i in 0..<(w.points.count - 1) where isInterior(c, w.points[i], w.points[i + 1]) {
                add(c, 2)
                wireTouch.insert(c.key)
            }
        }
    }
    var conn = Connectivity()
    conn.degree = degree
    for (k, n) in degree where n >= 3 && wireTouch.contains(k) {
        if let p = where_[k] { conn.junctions.append(p) }
    }
    for (k, p) in pinKeys where (degree[k] ?? 0) <= 1 {
        conn.openPins.append(p)
    }
    return conn
}

func junctionItems(_ conn: Connectivity, _ s: DocSettings) -> [DrawItem] {
    conn.junctions.map { p in
        let r = s.dotRadius
        return .fill(CGPath(ellipseIn: CGRect(x: p.x - r, y: p.y - r, width: 2 * r, height: 2 * r), transform: nil))
    }
}

// MARK: - Whole-scene drawing list

struct SceneItem {
    var id: UUID
    var items: [DrawItem]
}

/// Builds every primitive of `doc` (optionally only the given ids), including junction dots.
func sceneItems(_ doc: Schematic, only ids: Set<UUID>? = nil) -> [DrawItem] {
    if let wave = doc.wave {
        guard let ids else { return WaveRender.items(wave, doc.settings) }
        return WaveRender.scene(wave, doc.settings).filter { ids.contains($0.id) }.flatMap(\.items)
    }
    var sub = doc
    if let ids {
        sub.elements = doc.elements.filter { ids.contains($0.id) }
        sub.wires = doc.wires.filter { ids.contains($0.id) }
    }
    var geos: [UUID: ElementGeometry] = [:]
    for e in sub.elements { geos[e.id] = elementGeometry(e, sub.settings) }
    var items: [DrawItem] = []
    let hops = sub.settings.wireJumps ? wireHops(sub.wires) : [:]
    for w in sub.wires { items += wireItems(w, sub.settings, hops: hops[w.id]) }
    for e in sub.elements { items += geos[e.id]!.allItems }
    items += junctionItems(analyzeConnectivity(sub, geos), sub.settings)
    return items
}

// MARK: - Core Graphics rendering

enum Render {
    static func dashPattern(_ w: CGFloat) -> [CGFloat] {
        let k = max(1, w / 1.5)
        return [6 * k, 4 * k]
    }

    /// Draws into a context whose user space is y-down drawing units.
    static func draw(_ items: [DrawItem], in ctx: CGContext, settings s: DocSettings, fg: CGColor, bg: CGColor) {
        for it in items {
            switch it {
            case .stroke(let p, let w, let dashed):
                ctx.addPath(p)
                ctx.setLineWidth(w)
                ctx.setStrokeColor(fg)
                ctx.setLineJoin(.miter)
                ctx.setMiterLimit(4)
                if dashed {
                    ctx.setLineCap(.butt)
                    ctx.setLineDash(phase: 0, lengths: dashPattern(w))
                } else {
                    ctx.setLineCap(.round)
                    ctx.setLineDash(phase: 0, lengths: [])
                }
                ctx.strokePath()
            case .fill(let p):
                ctx.addPath(p)
                ctx.setFillColor(fg)
                ctx.fillPath()
            case .fillBG(let p):
                ctx.addPath(p)
                ctx.setFillColor(bg)
                ctx.fillPath()
            case .text(let t):
                TextEngine.draw(TextEngine.layout(t, s), in: ctx, color: fg)
            }
        }
    }
}
