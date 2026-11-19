import CoreGraphics
import Foundation

// MARK: - Model

enum SignalKind: String, Codable, CaseIterable, Identifiable {
    case clock, digital, bus, analog
    var id: String { rawValue }
    var title: String {
        switch self {
        case .clock: return "Clock"
        case .digital: return "Digital"
        case .bus: return "Bus"
        case .analog: return "Analog"
        }
    }
}

enum AnalogShape: String, Codable, CaseIterable, Identifiable {
    case points, sine, triangle, sawtooth, settle
    var id: String { rawValue }
    var title: String {
        switch self {
        case .points: return "Freehand"
        case .sine: return "Sine"
        case .triangle: return "Triangle"
        case .sawtooth: return "Sawtooth"
        case .settle: return "Settling"
        }
    }
}

enum EdgeMarks: String, Codable, CaseIterable, Identifiable {
    case none, rising, falling, both
    var id: String { rawValue }
    var title: String { self == .none ? "None" : rawValue.capitalized }
}

enum WaveAxis: String, Codable, CaseIterable, Identifiable {
    case none, bottom, rows
    var id: String { rawValue }
    var title: String {
        switch self {
        case .none: return "None"
        case .bottom: return "Shared t axis"
        case .rows: return "Axis per row"
        }
    }
}

/// A point on an analog waveform: time in ticks, level 0 (bottom of the row) … 1 (top).
struct WavePoint: Codable, Equatable {
    var t: Double
    var v: Double
}

struct WaveSignal: Codable, Identifiable, Equatable {
    var id = UUID()
    var name = ""
    var kind: SignalKind = .digital
    /// Digital: one of 0 1 x z per tick ("." repeats). Bus: "=" starts a new value, "." holds, x, z.
    var states = ""
    /// Bus: text shown in each "=" segment, in order.
    var values: [String] = []
    // Clock and periodic analog shapes (ticks).
    var period: Double = 2
    var duty: Double = 0.5
    var phase: Double = 0
    var inverted = false
    var edgeMarks: EdgeMarks = .none
    // Analog.
    var shape: AnalogShape = .sine
    var points: [WavePoint] = []
    var smooth = true
    var amplitude: Double = 0.45
    var offset: Double = 0.5
    var t0: Double = 2
    var tau: Double = 1.5
    var v0: Double = 0.15
    var v1: Double = 0.8
    var ringing = true
    /// Row height relative to the diagram's row height.
    var heightScale: Double = 1
    var dashed = false

    init(kind: SignalKind, name: String = "") {
        self.kind = kind
        self.name = name
        if kind == .analog { heightScale = 2 }
    }

    enum CodingKeys: String, CodingKey {
        case id, name, kind, states, values, period, duty, phase, inverted, edgeMarks, shape, points, smooth
        case amplitude, offset, t0, tau, v0, v1, ringing, heightScale, dashed
    }

    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        let k = c.value(.kind, SignalKind.digital)
        let d = WaveSignal(kind: k)
        kind = k
        id = c.value(.id, UUID())
        name = c.value(.name, "")
        states = c.value(.states, "")
        values = c.value(.values, [])
        period = c.value(.period, d.period)
        duty = c.value(.duty, d.duty)
        phase = c.value(.phase, d.phase)
        inverted = c.value(.inverted, false)
        edgeMarks = c.value(.edgeMarks, EdgeMarks.none)
        shape = c.value(.shape, d.shape)
        points = c.value(.points, [])
        smooth = c.value(.smooth, d.smooth)
        amplitude = c.value(.amplitude, d.amplitude)
        offset = c.value(.offset, d.offset)
        t0 = c.value(.t0, d.t0)
        tau = c.value(.tau, d.tau)
        v0 = c.value(.v0, d.v0)
        v1 = c.value(.v1, d.v1)
        ringing = c.value(.ringing, d.ringing)
        heightScale = c.value(.heightScale, d.heightScale)
        dashed = c.value(.dashed, false)
    }

    /// One resolved state per tick ("." expanded, padded/truncated to `length`).
    func resolvedStates(_ length: Int) -> [Character] {
        let chars = Array(states.lowercased())
        var out: [Character] = []
        var prev: Character = kind == .bus ? "x" : "0"
        for i in 0..<length {
            var c: Character = i < chars.count ? chars[i] : "."
            if kind == .digital {
                if c == "h" { c = "1" } else if c == "l" { c = "0" }
                if !"01xz".contains(c) { c = prev }
            } else {
                if !"=.xz".contains(c) { c = "." }
                if c == "." && i == 0 { c = "=" }
                if c == "." && (prev == "x" || prev == "z") { c = prev }
            }
            out.append(c)
            if c != "." { prev = c }
        }
        return out
    }
}

/// A vertical marker line across every row.
struct WaveCursor: Codable, Identifiable, Equatable {
    var id = UUID()
    var t: Double
    var label = ""
    var dashed = true
    var labelBelow = false

    init(t: Double, label: String = "") {
        self.t = t
        self.label = label
    }

    enum CodingKeys: String, CodingKey { case id, t, label, dashed, labelBelow }

    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        id = c.value(.id, UUID())
        t = c.value(.t, 0)
        label = c.value(.label, "")
        dashed = c.value(.dashed, true)
        labelBelow = c.value(.labelBelow, false)
    }
}

enum NoteKind: String, Codable, CaseIterable, Identifiable {
    case text, arrow, dimension
    var id: String { rawValue }
    var title: String {
        switch self {
        case .text: return "Text"
        case .arrow: return "Arrow"
        case .dimension: return "Dimension"
        }
    }
}

/// An annotation. Points are (time in ticks, y in drawing units) so they follow the time scale.
struct WaveNote: Codable, Identifiable, Equatable {
    var id = UUID()
    var kind: NoteKind
    var a: CGPoint
    var b: CGPoint
    var text = ""
    /// 0 = the drawing's font size.
    var fontSize: CGFloat = 0
    var dashed = false

    init(kind: NoteKind, a: CGPoint, b: CGPoint? = nil, text: String = "") {
        self.kind = kind
        self.a = a
        self.b = b ?? a
        self.text = text
    }

    enum CodingKeys: String, CodingKey { case id, kind, a, b, text, fontSize, dashed }

    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        id = c.value(.id, UUID())
        kind = c.value(.kind, NoteKind.text)
        a = c.value(.a, .zero)
        b = c.value(.b, a)
        text = c.value(.text, "")
        fontSize = c.value(.fontSize, 0)
        dashed = c.value(.dashed, false)
    }
}

struct WaveDiagram: Codable, Equatable {
    var signals: [WaveSignal] = []
    var cursors: [WaveCursor] = []
    var notes: [WaveNote] = []
    /// Number of ticks (time cells).
    var length = 16
    var tickWidth: CGFloat = 24
    var rowHeight: CGFloat = 20
    var rowGap: CGFloat = 14
    /// Edge transition time as a fraction of a tick (0 = vertical edges).
    var slew: Double = 0
    var axis: WaveAxis = .none
    /// Faint tick lines on screen (never exported).
    var showTicks = true

    init() {}

    enum CodingKeys: String, CodingKey {
        case signals, cursors, notes, length, tickWidth, rowHeight, rowGap, slew, axis, showTicks
    }

    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        let d = WaveDiagram()
        signals = c.value(.signals, [])
        cursors = c.value(.cursors, [])
        notes = c.value(.notes, [])
        length = c.value(.length, d.length)
        tickWidth = c.value(.tickWidth, d.tickWidth)
        rowHeight = c.value(.rowHeight, d.rowHeight)
        rowGap = c.value(.rowGap, d.rowGap)
        slew = c.value(.slew, d.slew)
        axis = c.value(.axis, d.axis)
        showTicks = c.value(.showTicks, d.showTicks)
    }

    var isEmpty: Bool { signals.isEmpty && cursors.isEmpty && notes.isEmpty }
    var allIDs: [UUID] { signals.map(\.id) + cursors.map(\.id) + notes.map(\.id) }

    /// A new signal of `kind` with a useful starting pattern.
    func makeSignal(_ kind: SignalKind) -> WaveSignal {
        let n = signals.filter { $0.kind == kind }.count + 1
        switch kind {
        case .clock:
            return WaveSignal(kind: .clock, name: n == 1 ? "CK" : "CK_\(n)")
        case .digital:
            var s = WaveSignal(kind: .digital, name: n == 1 ? "D" : "D_\(n)")
            s.states = String(repeating: "0", count: length)
            return s
        case .bus:
            var s = WaveSignal(kind: .bus, name: n == 1 ? "DATA" : "DATA_\(n)")
            s.states = String((0..<length).map { $0 % 4 == 0 ? "=" : "." })
            s.values = (0..<((length + 3) / 4)).map { "D_\($0)" }
            return s
        case .analog:
            var s = WaveSignal(kind: .analog, name: n == 1 ? "V_{out}" : "V_\(n)")
            s.period = 8
            return s
        }
    }

    /// A starter diagram for a new waveform tab.
    static func starter() -> WaveDiagram {
        var d = WaveDiagram()
        d.signals.append(d.makeSignal(.clock))
        var data = d.makeSignal(.digital)
        data.states = "0011110000111100"
        d.signals.append(data)
        return d
    }
}

// MARK: - Layout

struct WaveRow {
    let id: UUID
    let index: Int
    let top: CGFloat
    let height: CGFloat
    var bottom: CGFloat { top + height }
    var mid: CGFloat { top + height / 2 }
    func y(_ v: Double) -> CGFloat { top + height * CGFloat(1 - v) }
    func v(_ y: CGFloat) -> Double { Double(1 - (y - top) / height) }
}

struct WaveLayout {
    let d: WaveDiagram
    let s: DocSettings
    let labelWidth: CGFloat
    let rows: [WaveRow]
    let bottom: CGFloat

    init(_ d: WaveDiagram, _ s: DocSettings) {
        self.d = d
        self.s = s
        var w: CGFloat = 0
        for sig in d.signals where !sig.name.isEmpty {
            let b = TextEngine.layout(TextItem(lines: [sig.name], anchor: .zero, h: .right, size: s.fontSize), s).bounds
            if !b.isNull { w = max(w, b.width) }
        }
        labelWidth = w > 0 ? ceil(w + 12) : 0
        var y: CGFloat = 0
        var rows: [WaveRow] = []
        for (i, sig) in d.signals.enumerated() {
            let h = d.rowHeight * CGFloat(max(0.5, sig.heightScale))
            rows.append(WaveRow(id: sig.id, index: i, top: y, height: h))
            y += h + d.rowGap
        }
        self.rows = rows
        bottom = rows.last?.bottom ?? d.rowHeight
    }

    var x0: CGFloat { labelWidth }
    var x1: CGFloat { x(Double(d.length)) }
    func x(_ t: Double) -> CGFloat { labelWidth + CGFloat(t) * d.tickWidth }
    func t(_ x: CGFloat) -> Double { Double((x - labelWidth) / d.tickWidth) }
    func point(_ p: CGPoint) -> CGPoint { P(x(Double(p.x)), p.y) }
    func notePoint(_ w: CGPoint) -> CGPoint { P(CGFloat(t(w.x)), w.y) }

    /// Row under y (rows include half the gap around them).
    func row(at y: CGFloat) -> WaveRow? {
        rows.first { y >= $0.top - d.rowGap / 2 && y < $0.bottom + d.rowGap / 2 }
    }
    func row(_ id: UUID) -> WaveRow? { rows.first { $0.id == id } }

    /// Where cursor lines start and end.
    var cursorTop: CGFloat { -5 }
    var cursorBottom: CGFloat { bottom + (d.axis == .bottom ? 14 : 5) }
}

// MARK: - Drawing

private func arrowHead(tip: CGPoint, dir: CGPoint, _ s: DocSettings, scale: CGFloat = 1) -> DrawItem {
    let (len0, half0) = arrowSize(s)
    let len = len0 * scale, half = half0 * scale
    let d = dir.normalized
    let n = P(-d.y, d.x)
    let base = tip - d * len
    let p = CGMutablePath()
    p.addLines(between: [tip, base + n * half, base - n * half])
    p.closeSubpath()
    return .fill(p)
}

/// Lines for a hatched (unknown "x") region.
private func hatch(_ r: CGRect, spacing: CGFloat) -> CGMutablePath {
    let p = CGMutablePath()
    guard r.width > 0.5, r.height > 0.5 else { return p }
    var c = r.minX + r.minY + spacing
    while c < r.maxX + r.maxY {
        let xa = max(r.minX, c - r.maxY), xb = min(r.maxX, c - r.minY)
        if xb - xa > 0.3 {
            p.move(to: P(xa, c - xa))
            p.addLine(to: P(xb, c - xb))
        }
        c += spacing
    }
    return p
}

enum WaveRender {
    /// Every drawable part of the diagram, grouped by the item it belongs to (signal, cursor, note).
    static func scene(_ d: WaveDiagram, _ s: DocSettings) -> [SceneItem] {
        let L = WaveLayout(d, s)
        var out: [SceneItem] = []
        for (i, sig) in d.signals.enumerated() {
            out.append(SceneItem(id: sig.id, items: signalItems(sig, L.rows[i], L)))
        }
        if d.axis == .bottom, !d.signals.isEmpty {
            out.append(SceneItem(id: axisID, items: axisItems(y: L.bottom + 8, L)))
        }
        for c in d.cursors { out.append(SceneItem(id: c.id, items: cursorItems(c, L))) }
        for n in d.notes { out.append(SceneItem(id: n.id, items: noteItems(n, L))) }
        return out
    }

    static let axisID = UUID(uuidString: "00000000-0000-0000-0000-00000000A815")!

    static func items(_ d: WaveDiagram, _ s: DocSettings) -> [DrawItem] { scene(d, s).flatMap(\.items) }

    static func axisItems(y: CGFloat, _ L: WaveLayout) -> [DrawItem] {
        let s = L.s
        let p = CGMutablePath()
        let end = L.x1 + 12
        p.move(to: P(L.x0, y))
        p.addLine(to: P(end - 2, y))
        return [.stroke(p, width: s.lineWidth * 0.75, dashed: false),
                arrowHead(tip: P(end, y), dir: P(1, 0), s, scale: 0.8),
                .text(TextItem(lines: ["t"], anchor: P(end + 4, y), h: .left, v: .middle, size: s.fontSize))]
    }

    static func signalItems(_ sig: WaveSignal, _ row: WaveRow, _ L: WaveLayout) -> [DrawItem] {
        let s = L.s
        var items: [DrawItem] = []
        if !sig.name.isEmpty {
            items.append(.text(TextItem(lines: [sig.name], anchor: P(L.x0 - 10, row.mid), h: .right, v: .middle, size: s.fontSize)))
        }
        switch sig.kind {
        case .clock: items += clockItems(sig, row, L)
        case .digital: items += digitalItems(sig, row, L)
        case .bus: items += busItems(sig, row, L)
        case .analog: items += analogItems(sig, row, L)
        }
        if L.d.axis == .rows {
            items += axisItems(y: row.bottom + 4, L)
        }
        return items
    }

    // MARK: Clock

    static func clockEdges(_ sig: WaveSignal, length: Int) -> [(t: Double, rising: Bool)] {
        let P = max(0.05, sig.period), duty = min(0.95, max(0.05, sig.duty))
        var edges: [(Double, Bool)] = []
        var k = floor((0 - sig.phase) / P) - 1
        while true {
            let r = sig.phase + k * P, f = r + duty * P
            if r > Double(length) { break }
            if r > 0.0001 && r < Double(length) - 0.0001 { edges.append((r, !sig.inverted)) }
            if f > 0.0001 && f < Double(length) - 0.0001 { edges.append((f, sig.inverted)) }
            k += 1
        }
        return edges.sorted { $0.0 < $1.0 }
    }

    static func clockHigh(_ sig: WaveSignal, at t: Double) -> Bool {
        let P = max(0.05, sig.period)
        var u = ((t - sig.phase) / P).truncatingRemainder(dividingBy: 1)
        if u < 0 { u += 1 }
        return (u < min(0.95, max(0.05, sig.duty))) != sig.inverted
    }

    static func clockItems(_ sig: WaveSignal, _ row: WaveRow, _ L: WaveLayout) -> [DrawItem] {
        let s = L.s
        let sw = CGFloat(L.d.slew) * L.d.tickWidth
        let edges = clockEdges(sig, length: L.d.length)
        var high = clockHigh(sig, at: 0.0001)
        var pts: [CGPoint] = [P(L.x0, high ? row.top : row.bottom)]
        var marks: [DrawItem] = []
        let half = min(sw / 2, (L.d.tickWidth * CGFloat(max(0.05, sig.period))) / 8)
        for e in edges {
            let x = L.x(e.t)
            let y0 = high ? row.top : row.bottom
            high = e.rising
            let y1 = high ? row.top : row.bottom
            pts.append(P(x - half, y0))
            pts.append(P(x + half, y1))
            let mark = sig.edgeMarks == .both || (sig.edgeMarks == .rising && e.rising) || (sig.edgeMarks == .falling && !e.rising)
            if mark {
                let size = min(row.height * 0.3, 6)
                let tip = P(x, row.mid + (e.rising ? -size / 2 : size / 2))
                marks.append(arrowHead(tip: tip, dir: P(0, e.rising ? -1 : 1), s, scale: 0.9))
            }
        }
        pts.append(P(L.x1, high ? row.top : row.bottom))
        let p = CGMutablePath()
        p.addLines(between: Ops.normalize(pts))
        return [.stroke(p, width: s.lineWidth, dashed: sig.dashed)] + marks
    }

    // MARK: Digital

    struct Segment {
        var state: Character
        var t0: Int
        var t1: Int
        var value: Int
    }

    static func segments(_ sig: WaveSignal, length: Int) -> [Segment] {
        let st = sig.resolvedStates(length)
        var segs: [Segment] = []
        var valueIndex = -1
        for (i, c) in st.enumerated() {
            if sig.kind == .bus {
                if c == "=" {
                    valueIndex += 1
                    segs.append(Segment(state: "=", t0: i, t1: i + 1, value: valueIndex))
                } else if c == ".", !segs.isEmpty {
                    segs[segs.count - 1].t1 = i + 1
                } else if let last = segs.last, last.state == c {
                    segs[segs.count - 1].t1 = i + 1
                } else {
                    segs.append(Segment(state: c, t0: i, t1: i + 1, value: -1))
                }
            } else if let last = segs.last, last.state == c {
                segs[segs.count - 1].t1 = i + 1
            } else {
                segs.append(Segment(state: c, t0: i, t1: i + 1, value: -1))
            }
        }
        return segs
    }

    static func digitalItems(_ sig: WaveSignal, _ row: WaveRow, _ L: WaveLayout) -> [DrawItem] {
        let s = L.s
        let sw = CGFloat(L.d.slew) * L.d.tickWidth
        let segs = segments(sig, length: L.d.length)
        func ys(_ c: Character) -> [CGFloat] {
            switch c {
            case "1": return [row.top]
            case "z": return [row.mid]
            case "x": return [row.top, row.bottom]
            default: return [row.bottom]
            }
        }
        let path = CGMutablePath()
        let hatchPath = CGMutablePath()
        var poly: [CGPoint] = []
        func flush() {
            if poly.count >= 2 { path.addLines(between: Ops.normalize(poly)) }
            poly = []
        }
        func line(_ a: CGPoint, _ b: CGPoint) {
            guard !a.isClose(b) else { return }
            path.move(to: a)
            path.addLine(to: b)
        }
        for (k, seg) in segs.enumerated() {
            let a = L.x(Double(seg.t0)) + (k > 0 ? sw / 2 : 0)
            let b = L.x(Double(seg.t1)) - (k < segs.count - 1 ? sw / 2 : 0)
            let mine = ys(seg.state)
            let next = k + 1 < segs.count ? ys(segs[k + 1].state) : nil
            let nx = L.x(Double(seg.t1)) + sw / 2
            if mine.count == 1 {
                if poly.isEmpty { poly = [P(a, mine[0])] }
                poly.append(P(b, mine[0]))
                if let next {
                    if next.count == 1 {
                        poly.append(P(nx, next[0]))
                    } else {
                        flush()
                        for y in next { line(P(b, mine[0]), P(nx, y)) }
                    }
                }
            } else {
                flush()
                for y in mine { line(P(a, y), P(b, y)) }
                hatchPath.addPath(hatch(CGRect(x: a, y: row.top, width: b - a, height: row.height), spacing: 4))
                if let next, next.count == 1 {
                    for y in mine { line(P(b, y), P(nx, next[0])) }
                    poly = [P(nx, next[0])]
                }
            }
        }
        flush()
        var items: [DrawItem] = [.stroke(path, width: s.lineWidth, dashed: sig.dashed)]
        if !hatchPath.isEmpty { items.append(.stroke(hatchPath, width: s.lineWidth * 0.4, dashed: false)) }
        return items
    }

    // MARK: Bus

    static func busItems(_ sig: WaveSignal, _ row: WaveRow, _ L: WaveLayout) -> [DrawItem] {
        let s = L.s
        let bw = max(CGFloat(L.d.slew) * L.d.tickWidth, min(6, L.d.tickWidth * 0.3))
        let segs = segments(sig, length: L.d.length)
        let path = CGMutablePath()
        let hatchPath = CGMutablePath()
        var texts: [DrawItem] = []
        func ys(_ c: Character) -> [CGFloat] { c == "z" ? [row.mid] : [row.top, row.bottom] }
        func line(_ a: CGPoint, _ b: CGPoint) {
            guard !a.isClose(b) else { return }
            path.move(to: a)
            path.addLine(to: b)
        }
        for (k, seg) in segs.enumerated() {
            let a = L.x(Double(seg.t0)) + (k > 0 ? bw / 2 : 0)
            let b = L.x(Double(seg.t1)) - (k < segs.count - 1 ? bw / 2 : 0)
            let mine = ys(seg.state)
            for y in mine { line(P(a, y), P(b, y)) }
            if seg.state == "x" {
                hatchPath.addPath(hatch(CGRect(x: a, y: row.top, width: b - a, height: row.height), spacing: 4))
            }
            if seg.state == "=", seg.value >= 0, seg.value < sig.values.count, !sig.values[seg.value].isEmpty {
                let size = min(s.fontSize, row.height * 0.72)
                texts.append(.text(TextItem(lines: [sig.values[seg.value]], anchor: P((a + b) / 2, row.mid), size: size)))
            }
            guard k + 1 < segs.count else { continue }
            let next = ys(segs[k + 1].state)
            let nx = L.x(Double(seg.t1)) + bw / 2
            if mine.count == 2 && next.count == 2 {
                line(P(b, row.top), P(nx, row.bottom))
                line(P(b, row.bottom), P(nx, row.top))
            } else {
                for y0 in mine { for y1 in next { line(P(b, y0), P(nx, y1)) } }
            }
        }
        var items: [DrawItem] = [.stroke(path, width: s.lineWidth, dashed: sig.dashed)]
        if !hatchPath.isEmpty { items.append(.stroke(hatchPath, width: s.lineWidth * 0.4, dashed: false)) }
        return items + texts
    }

    // MARK: Analog

    /// Analog samples as (time, level).
    static func analogSamples(_ sig: WaveSignal, length: Int, tickWidth: CGFloat) -> [WavePoint] {
        let T = Double(length)
        let P = max(0.05, sig.period)
        if sig.shape == .points { return sig.points.sorted { $0.t < $1.t } }
        let dt = Double(min(0.25, 1.5 / max(tickWidth, 1)))
        var times = Array(stride(from: 0.0, through: T, by: dt))
        if times.last.map({ $0 < T }) ?? true { times.append(T) }
        if sig.shape == .sawtooth {
            // Exact vertical drops at each period boundary.
            var k = ceil((0 - sig.phase) / P)
            while sig.phase + k * P < T {
                let tb = sig.phase + k * P
                if tb > 0 { times += [tb - 1e-6, tb] }
                k += 1
            }
            times.sort()
        }
        if sig.shape == .settle { times.append(sig.t0); times.sort() }
        func frac(_ t: Double) -> Double {
            var u = ((t - sig.phase) / P).truncatingRemainder(dividingBy: 1)
            if u < 0 { u += 1 }
            return u
        }
        return times.map { t in
            let v: Double
            switch sig.shape {
            case .sine: v = sig.offset + sig.amplitude * sin(2 * .pi * (t - sig.phase) / P)
            case .triangle:
                let u = frac(t)
                v = sig.offset + sig.amplitude * (u < 0.5 ? 4 * u - 1 : 3 - 4 * u)
            case .sawtooth: v = sig.offset + sig.amplitude * (2 * frac(t) - 1)
            case .settle:
                if t <= sig.t0 { v = sig.v0 } else {
                    let x = t - sig.t0
                    let ring = sig.ringing ? cos(2 * .pi * x / P) : 1
                    v = sig.v1 + (sig.v0 - sig.v1) * exp(-x / max(0.05, sig.tau)) * ring
                }
            case .points: v = 0
            }
            return WavePoint(t: t, v: v)
        }
    }

    static func analogPath(_ sig: WaveSignal, _ row: WaveRow, _ L: WaveLayout) -> CGMutablePath {
        let pts = analogSamples(sig, length: L.d.length, tickWidth: L.d.tickWidth).map { P(L.x($0.t), row.y($0.v)) }
        let p = CGMutablePath()
        guard pts.count >= 2 else { return p }
        if sig.shape == .points && sig.smooth && pts.count >= 3 {
            // Catmull-Rom through the points, as cubic Béziers.
            p.move(to: pts[0])
            for i in 0..<(pts.count - 1) {
                let p0 = pts[max(0, i - 1)], p1 = pts[i], p2 = pts[i + 1], p3 = pts[min(pts.count - 1, i + 2)]
                p.addCurve(to: p2, control1: p1 + (p2 - p0) * (1.0 / 6), control2: p2 - (p3 - p1) * (1.0 / 6))
            }
        } else {
            p.addLines(between: pts)
        }
        return p
    }

    static func analogItems(_ sig: WaveSignal, _ row: WaveRow, _ L: WaveLayout) -> [DrawItem] {
        let p = analogPath(sig, row, L)
        guard !p.isEmpty else { return [] }
        return [.stroke(p, width: L.s.lineWidth, dashed: sig.dashed)]
    }

    // MARK: Cursors and notes

    static func cursorItems(_ c: WaveCursor, _ L: WaveLayout) -> [DrawItem] {
        let s = L.s
        let x = L.x(c.t)
        let p = CGMutablePath()
        p.move(to: P(x, L.cursorTop))
        p.addLine(to: P(x, L.cursorBottom))
        var items: [DrawItem] = [.stroke(p, width: s.lineWidth * 0.6, dashed: c.dashed)]
        if !c.label.isEmpty {
            let lines = c.label.components(separatedBy: "\n")
            items.append(.text(c.labelBelow
                ? TextItem(lines: lines, anchor: P(x, L.cursorBottom + 3), h: .center, v: .top, size: s.fontSize)
                : TextItem(lines: lines, anchor: P(x, L.cursorTop - 3), h: .center, v: .bottom, size: s.fontSize)))
        }
        return items
    }

    static func noteItems(_ n: WaveNote, _ L: WaveLayout) -> [DrawItem] {
        let s = L.s
        let size = n.fontSize > 0 ? n.fontSize : s.fontSize
        let a = L.point(n.a), b = L.point(n.b)
        let lines = n.text.components(separatedBy: "\n")
        switch n.kind {
        case .text:
            return [.text(TextItem(lines: lines, anchor: a, size: size))]
        case .arrow:
            guard !a.isClose(b) else { return n.text.isEmpty ? [] : [.text(TextItem(lines: lines, anchor: a, size: size))] }
            let d = (b - a).normalized
            let (len, _) = arrowSize(s)
            let p = CGMutablePath()
            p.move(to: a)
            p.addLine(to: b - d * (len * 0.6))
            var items: [DrawItem] = [.stroke(p, width: s.lineWidth * 0.7, dashed: n.dashed),
                                     arrowHead(tip: b, dir: d, s, scale: 0.85)]
            if !n.text.isEmpty {
                let h: HAlign = d.x > 0.35 ? .right : (d.x < -0.35 ? .left : .center)
                let v: VAlign = d.y > 0.35 ? .bottom : (d.y < -0.35 ? .top : .middle)
                items.append(.text(TextItem(lines: lines, anchor: a - d * 3, h: h, v: v, size: size)))
            }
            return items
        case .dimension:
            guard !a.isClose(b) else { return [] }
            let d = (b - a).normalized
            let nrm = P(-d.y, d.x)
            let (len, _) = arrowSize(s)
            let w = s.lineWidth * 0.6
            // Arrows sit outside the two bars and point inwards; the label goes between the bars.
            let stub = len * 0.75 + 6
            let p = CGMutablePath()
            p.move(to: a - d * stub)
            p.addLine(to: a - d * (len * 0.45))
            p.move(to: b + d * stub)
            p.addLine(to: b + d * (len * 0.45))
            if n.text.isEmpty {
                p.move(to: a)
                p.addLine(to: b)
            }
            let ticks = CGMutablePath()
            for e in [a, b] {
                ticks.move(to: e + nrm * 5)
                ticks.addLine(to: e - nrm * 5)
            }
            var items: [DrawItem] = [.stroke(p, width: w, dashed: n.dashed), .stroke(ticks, width: w, dashed: false),
                                     arrowHead(tip: a, dir: d, s, scale: 0.75), arrowHead(tip: b, dir: d * -1, s, scale: 0.75)]
            if !n.text.isEmpty {
                let m = P((a.x + b.x) / 2, (a.y + b.y) / 2)
                items.append(.text(TextItem(lines: lines, anchor: m, h: .center, v: .middle, size: size)))
            }
            return items
        }
    }
}

// MARK: - Editing helpers

extension WaveSignal {
    /// Digital: sets tick `i` to 0, 1, x or z.
    mutating func setLevel(_ i: Int, _ c: Character, length: Int) {
        var st = resolvedStates(length)
        guard i >= 0, i < st.count else { return }
        st[i] = c
        states = String(st)
    }

    /// Bus: index into `values` of the "=" at tick `i` (counting earlier "="s).
    private func valueSlot(_ st: [Character], _ i: Int) -> Int { st[0..<i].filter { $0 == "=" }.count }

    private mutating func padValues(_ st: [Character]) {
        let n = st.filter { $0 == "=" }.count
        while values.count < n { values.append("") }
    }

    /// Bus: tick `i` starts a new value (true) or continues the one before it (false).
    mutating func setBusStart(_ i: Int, _ start: Bool, length: Int) {
        var st = resolvedStates(length)
        guard i >= 0, i < st.count else { return }
        padValues(st)
        let k = valueSlot(st, i)
        if start, st[i] != "=" {
            st[i] = "="
            values.insert("", at: min(k, values.count))
        } else if !start, st[i] == "=", i > 0 {
            if k < values.count { values.remove(at: k) }
            st[i] = st[i - 1] == "x" || st[i - 1] == "z" ? st[i - 1] : "."
        }
        states = String(st)
    }

    /// Bus: tick `i` becomes unknown (x) or high-Z (z); the rest of its value keeps going after it.
    mutating func setBusState(_ i: Int, _ c: Character, length: Int) {
        var st = resolvedStates(length)
        guard i >= 0, i < st.count, st[i] != c else { return }
        padValues(st)
        let k = valueSlot(st, i)
        var label = ""
        if st[i] == "=" {
            if k < values.count { label = values.remove(at: k) }
        } else if st[i] == "." {
            label = k > 0 && k - 1 < values.count ? values[k - 1] : ""
        }
        let wasData = st[i] == "=" || st[i] == "."
        st[i] = c
        if wasData, i + 1 < st.count, st[i + 1] == "." {
            st[i + 1] = "="
            values.insert(label, at: min(valueSlot(st, i + 1), values.count))
        }
        states = String(st)
    }

    /// Analog: replaces the generated shape by editable points.
    mutating func convertToPoints(length: Int) {
        guard shape != .points else { return }
        let step = shape == .sawtooth ? 0.25 : 0.5
        var pts: [WavePoint] = []
        var t = 0.0
        let s = WaveRender.analogSamples(self, length: length, tickWidth: 24)
        while t <= Double(length) + 1e-9 {
            if let p = s.min(by: { abs($0.t - t) < abs($1.t - t) }) { pts.append(WavePoint(t: t, v: p.v)) }
            t += step
        }
        points = pts
        shape = .points
        smooth = true
    }
}
