import CoreGraphics
import Foundation

/// Snap grid, in drawing units (1 unit = 1 pt in exported files).
let grid: CGFloat = 10

enum Kind: String, Codable, CaseIterable {
    case nmos, pmos, npn, pnp
    case resistor, capacitor, varactor, inductor, inductorCT, diode
    case vsource, isource, vac, battery, vcvs, vccs
    case ground, vdd, terminal, dot, sw
    case pinIn, pinOut, pinInOut
    case opamp, opampDiff, amplifier, block, summer, mixer
    case text, frame
    case gm, oscillator, pulser, adc, dac, dff, gate, mux, demux, accumulator
    case currentArrow, voltageMarker, srLatch, coupledInductors, comparator, port, crystal

    var displayName: String {
        switch self {
        case .nmos: return "NMOS Transistor"
        case .pmos: return "PMOS Transistor"
        case .npn: return "NPN Transistor"
        case .pnp: return "PNP Transistor"
        case .resistor: return "Resistor"
        case .capacitor: return "Capacitor"
        case .varactor: return "Varactor"
        case .inductor: return "Inductor"
        case .inductorCT: return "Center-Tapped Inductor"
        case .diode: return "Diode"
        case .vsource: return "Voltage Source"
        case .isource: return "Current Source"
        case .vac: return "AC Source"
        case .battery: return "DC Source (Battery)"
        case .vcvs: return "Dependent Voltage Source"
        case .vccs: return "Dependent Current Source"
        case .ground: return "Ground"
        case .vdd: return "Supply (VDD)"
        case .terminal: return "Terminal"
        case .dot: return "Junction Dot"
        case .sw: return "Switch"
        case .pinIn: return "Input Pin"
        case .pinOut: return "Output Pin"
        case .pinInOut: return "Inout Pin"
        case .opamp: return "Op-Amp"
        case .opampDiff: return "Fully Differential Op-Amp"
        case .amplifier: return "Amplifier / Gain"
        case .block: return "Block"
        case .summer: return "Summer"
        case .mixer: return "Mixer / Multiplier"
        case .text: return "Text"
        case .frame: return "Dashed Box"
        case .gm: return "Transconductor (g_m)"
        case .oscillator: return "Oscillator"
        case .pulser: return "Pulser"
        case .adc: return "ADC"
        case .dac: return "DAC"
        case .dff: return "D Flip-Flop"
        case .gate: return "Logic Gate"
        case .mux: return "Multiplexer (MUX)"
        case .demux: return "Demultiplexer (DEMUX)"
        case .accumulator: return "Accumulator"
        case .currentArrow: return "Current Arrow"
        case .voltageMarker: return "Voltage Marker"
        case .srLatch: return "SR Latch"
        case .coupledInductors: return "Coupled Inductors"
        case .comparator: return "Comparator"
        case .port: return "RF Port"
        case .crystal: return "Crystal"
        }
    }

    /// Prefix used for automatic names such as M_1, R_2.
    var namePrefix: String? {
        switch self {
        case .nmos, .pmos: return "M"
        case .npn, .pnp: return "Q"
        case .resistor: return "R"
        case .capacitor, .varactor: return "C"
        case .inductor, .inductorCT: return "L"
        case .crystal: return "X"
        case .diode: return "D"
        case .vsource, .vac, .battery: return "V"
        case .isource: return "I"
        case .vcvs: return "E"
        case .vccs: return "G"
        case .sw: return "S"
        default: return nil
        }
    }

    var hasText: Bool { [.block, .amplifier, .text, .gm, .adc, .dac, .accumulator, .port].contains(self) }
    var isResizable: Bool { [.block, .frame, .currentArrow, .voltageMarker].contains(self) }
    /// Parts with no pins that never take part in wiring.
    var isAnnotation: Bool { [.text, .frame, .currentArrow, .voltageMarker].contains(self) }
}

enum GateType: String, Codable, CaseIterable, Identifiable {
    case and, nand, or, nor, xor, xnor, not, buffer
    var id: String { rawValue }
    var title: String { self == .buffer ? "Buffer" : rawValue.uppercased() }
    var inverted: Bool { [.nand, .nor, .xnor, .not].contains(self) }
    var singleInput: Bool { self == .not || self == .buffer }
}

enum PlateStyle: String, Codable, CaseIterable, Identifiable {
    case flat, curved, thick
    var id: String { rawValue }
    var title: String {
        switch self {
        case .flat: return "Flat"
        case .curved: return "Curved"
        case .thick: return "Thick"
        }
    }
}

extension KeyedDecodingContainer {
    func value<T: Decodable>(_ key: Key, _ fallback: T) -> T {
        ((try? decodeIfPresent(T.self, forKey: key)) ?? nil) ?? fallback
    }
}

struct Element: Codable, Identifiable, Equatable {
    var id = UUID()
    var kind: Kind
    var pos: CGPoint = .zero
    /// Quarter turns clockwise.
    var rot = 0
    /// Mirrored left↔right before rotation.
    var flip = false
    var name = ""
    var value = ""
    var showName = true
    var showValue = false
    var labelOffset: CGPoint = .zero
    var text = ""
    var width: CGFloat = 60
    var height: CGFloat = 40
    var plate: PlateStyle = .flat
    var dashed = false
    var swapInputs = false
    /// 0 = use the document font size.
    var fontSize: CGFloat = 0
    /// Summer symbol: "+", "Σ" or "".
    var mark = "+"
    /// Dashed box: rounded corners.
    var rounded = false
    /// Dashed box: title above the top-left corner instead of inside it.
    var labelAbove = false
    /// g_m block: differential inputs and outputs.
    var differential = false
    /// Logic gate type and number of inputs (2 or 3); also the MUX / DEMUX way count (2, 4 or 8).
    var gate: GateType = .and
    var inputs = 2
    /// Flip-flop outputs.
    var showQ = true
    var showQbar = true
    /// Current arrow: two legs at 90° (width = first leg, height = second) instead of straight.
    var bent = false
    /// Flip-flop: asynchronous set (top) / reset (bottom) pins. With `activeLow` these and the SR
    /// latch inputs get inversion bubbles.
    var hasSet = false
    var hasReset = false
    var activeLow = false
    /// Coupled inductors: core lines between the coils; polarity dots 0 = none, 1 = same side, 2 = opposite.
    var core = false
    var dots = 1
    /// Comparator: clock input at the bottom; hysteresis mark inside.
    var clocked = false
    var hysteresis = false
    /// RF port: bottom terminal drawn as ground instead of a pin.
    var grounded = false

    init(kind: Kind, pos: CGPoint = .zero) {
        self.kind = kind
        self.pos = pos
    }

    enum CodingKeys: String, CodingKey {
        case id, kind, pos, rot, flip, name, value, showName, showValue, labelOffset
        case text, width, height, plate, dashed, swapInputs, fontSize, mark, rounded, labelAbove
        case differential, gate, inputs, showQ, showQbar, bent
        case hasSet, hasReset, activeLow, core, dots, clocked, hysteresis, grounded
    }

    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        kind = try c.decode(Kind.self, forKey: .kind)
        id = c.value(.id, UUID())
        pos = c.value(.pos, .zero)
        rot = c.value(.rot, 0)
        flip = c.value(.flip, false)
        name = c.value(.name, "")
        value = c.value(.value, "")
        showName = c.value(.showName, true)
        showValue = c.value(.showValue, false)
        labelOffset = c.value(.labelOffset, .zero)
        text = c.value(.text, "")
        width = c.value(.width, 60)
        height = c.value(.height, 40)
        plate = c.value(.plate, .flat)
        dashed = c.value(.dashed, false)
        swapInputs = c.value(.swapInputs, false)
        fontSize = c.value(.fontSize, 0)
        mark = c.value(.mark, "+")
        rounded = c.value(.rounded, false)
        labelAbove = c.value(.labelAbove, false)
        differential = c.value(.differential, false)
        gate = c.value(.gate, GateType.and)
        inputs = c.value(.inputs, 2)
        showQ = c.value(.showQ, true)
        showQbar = c.value(.showQbar, true)
        bent = c.value(.bent, false)
        hasSet = c.value(.hasSet, false)
        hasReset = c.value(.hasReset, false)
        activeLow = c.value(.activeLow, false)
        core = c.value(.core, false)
        dots = c.value(.dots, 1)
        clocked = c.value(.clocked, false)
        hysteresis = c.value(.hysteresis, false)
        grounded = c.value(.grounded, false)
    }

    /// An element of `kind` with sensible defaults.
    static func make(_ kind: Kind) -> Element {
        var e = Element(kind: kind)
        switch kind {
        case .ground, .dot, .opamp, .opampDiff, .summer, .mixer, .text, .block, .amplifier,
             .gm, .oscillator, .pulser, .adc, .dac, .dff, .gate, .mux, .demux, .accumulator,
             .srLatch, .coupledInductors, .comparator, .port:
            e.showName = false
        case .vdd:
            e.name = "V_{DD}"
            e.showName = false
        case .pinIn:
            e.name = "IN"
        case .pinOut:
            e.name = "OUT"
        case .pinInOut:
            e.name = "INOUT"
        case .terminal:
            e.name = "V_{in}"
        case .currentArrow:
            e.name = "I"
        case .voltageMarker:
            e.name = "V"
        default:
            break
        }
        switch kind {
        case .block: e.text = "H(s)"
        case .amplifier: e.text = "A"
        case .text: e.text = "Text"
        case .gm: e.text = "g_m"
        case .adc: e.text = "ADC"
        case .dac: e.text = "DAC"
        case .accumulator: e.text = "ACC"
        case .currentArrow:
            e.width = 40
            e.height = 40
        case .voltageMarker:
            e.height = 40
        case .port:
            e.text = "P_1"
            e.value = "50 Ω"
            e.showValue = true
            e.grounded = true
        case .frame:
            e.width = 120
            e.height = 80
            e.dashed = true
        default: break
        }
        return e
    }

    /// Maps local symbol coordinates to drawing coordinates.
    var transform: CGAffineTransform {
        let r: CGAffineTransform
        switch ((rot % 4) + 4) % 4 {
        case 1: r = CGAffineTransform(a: 0, b: 1, c: -1, d: 0, tx: 0, ty: 0)
        case 2: r = CGAffineTransform(a: -1, b: 0, c: 0, d: -1, tx: 0, ty: 0)
        case 3: r = CGAffineTransform(a: 0, b: -1, c: 1, d: 0, tx: 0, ty: 0)
        default: r = .identity
        }
        let s = flip ? CGAffineTransform(scaleX: -1, y: 1) : .identity
        return s.concatenating(r).concatenating(CGAffineTransform(translationX: pos.x, y: pos.y))
    }

    /// Orientation change for a quarter turn clockwise about the element's own origin.
    mutating func rotateOrientation() {
        // A box is symmetric: a quarter turn just swaps its sides.
        if kind == .frame { swap(&width, &height); return }
        rot = (rot + 1) % 4
    }

    /// Orientation change for a mirror about a vertical (horizontal = true) or horizontal axis.
    mutating func mirrorOrientation(horizontal: Bool) {
        if kind == .frame { return }
        let r = ((rot % 4) + 4) % 4
        rot = horizontal ? (4 - r) % 4 : (6 - r) % 4
        flip.toggle()
    }
}

struct Wire: Codable, Identifiable, Equatable {
    var id = UUID()
    var points: [CGPoint]
    var arrowStart = false
    var arrowEnd = false
    var dashed = false

    init(points: [CGPoint]) { self.points = points }

    enum CodingKeys: String, CodingKey { case id, points, arrowStart, arrowEnd, dashed }

    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        id = c.value(.id, UUID())
        points = c.value(.points, [])
        arrowStart = c.value(.arrowStart, false)
        arrowEnd = c.value(.arrowEnd, false)
        dashed = c.value(.dashed, false)
    }
}

enum MOSStyle: String, Codable, CaseIterable, Identifiable {
    case razavi, thick, leadArrow, compact
    var id: String { rawValue }
    var title: String {
        switch self {
        case .razavi: return "Razavi"
        case .thick: return "Thick channel"
        case .leadArrow: return "Arrow on lead"
        case .compact: return "Compact"
        }
    }
}

enum ResistorStyle: String, Codable, CaseIterable, Identifiable {
    case zigzag, zigzagLong, slim, box
    var id: String { rawValue }
    var title: String {
        switch self {
        case .zigzag: return "Zigzag"
        case .zigzagLong: return "Long zigzag"
        case .slim: return "Slim zigzag"
        case .box: return "Box (IEC)"
        }
    }
}

enum InductorStyle: String, Codable, CaseIterable, Identifiable {
    case humps4, humps3, loops
    var id: String { rawValue }
    var title: String {
        switch self {
        case .humps4: return "4 humps"
        case .humps3: return "3 humps"
        case .loops: return "Coil loops"
        }
    }
}

enum CapStyle: String, Codable, CaseIterable, Identifiable {
    case standard, wide, compact
    var id: String { rawValue }
    var title: String {
        switch self {
        case .standard: return "Standard"
        case .wide: return "Wide"
        case .compact: return "Compact"
        }
    }
    /// Plate half-width and half-gap.
    var plate: (half: CGFloat, gap: CGFloat) {
        switch self {
        case .standard: return (10, 3)
        case .wide: return (12, 3)
        case .compact: return (8, 2.5)
        }
    }
}

/// Symbol styles used for new drawings ("Use as default" in Properties saves them here).
enum StyleDefaults {
    static let builtIn = (mos: MOSStyle.razavi, resistor: ResistorStyle.zigzag, inductor: InductorStyle.loops,
                          cap: CapStyle.standard, bottomPlate: PlateStyle.curved, mosWeight: CGFloat(1),
                          lineWidth: CGFloat(2.25), dotRadius: CGFloat(3))

    static func number(_ key: String, _ fallback: CGFloat) -> CGFloat {
        let v = UserDefaults.standard.double(forKey: "style." + key)
        return v > 0 ? CGFloat(v) : fallback
    }

    static var mosWeight: CGFloat { number("mosWeight", builtIn.mosWeight) }
    static var lineWidth: CGFloat { number("lineWidth", builtIn.lineWidth) }
    static var dotRadius: CGFloat { number("dotRadius", builtIn.dotRadius) }

    static func value<T: RawRepresentable>(_ key: String, _ fallback: T) -> T where T.RawValue == String {
        UserDefaults.standard.string(forKey: "style." + key).flatMap(T.init(rawValue:)) ?? fallback
    }

    static func save(_ s: DocSettings) {
        let d = UserDefaults.standard
        d.set(s.mosStyle.rawValue, forKey: "style.mos")
        d.set(s.resistorStyle.rawValue, forKey: "style.resistor")
        d.set(s.inductorStyle.rawValue, forKey: "style.inductor")
        d.set(s.capStyle.rawValue, forKey: "style.cap")
        d.set(s.bottomPlate.rawValue, forKey: "style.bottomPlate")
        d.set(Double(s.mosWeight), forKey: "style.mosWeight")
        d.set(Double(s.lineWidth), forKey: "style.lineWidth")
        d.set(Double(s.dotRadius), forKey: "style.dotRadius")
        d.set(s.wireJumps, forKey: "style.wireJumps")
    }
}

struct DocSettings: Codable, Equatable {
    var lineWidth = StyleDefaults.lineWidth
    var fontFamily = "Helvetica"
    var fontSize: CGFloat = 12
    var italic = false
    var dotRadius = StyleDefaults.dotRadius
    var mosStyle = StyleDefaults.value("mos", StyleDefaults.builtIn.mos)
    var resistorStyle = StyleDefaults.value("resistor", StyleDefaults.builtIn.resistor)
    var inductorStyle = StyleDefaults.value("inductor", StyleDefaults.builtIn.inductor)
    var capStyle = StyleDefaults.value("cap", StyleDefaults.builtIn.cap)
    /// Marking used by the "Capacitor (bottom plate)" tool.
    var bottomPlate = StyleDefaults.value("bottomPlate", StyleDefaults.builtIn.bottomPlate)
    /// Line and arrow weight of MOSFET symbols relative to the line width.
    var mosWeight = StyleDefaults.mosWeight
    /// Draw a small hop where a wire crosses another without connecting.
    var wireJumps = UserDefaults.standard.object(forKey: "style.wireJumps") as? Bool ?? true

    init() {}

    enum CodingKeys: String, CodingKey {
        case lineWidth, fontFamily, fontSize, italic, dotRadius
        case mosStyle, resistorStyle, inductorStyle, capStyle, bottomPlate, mosWeight, wireJumps
    }

    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        let d = DocSettings()
        lineWidth = c.value(.lineWidth, d.lineWidth)
        fontFamily = c.value(.fontFamily, "Helvetica")
        fontSize = c.value(.fontSize, 12)
        italic = c.value(.italic, false)
        dotRadius = c.value(.dotRadius, d.dotRadius)
        mosStyle = c.value(.mosStyle, d.mosStyle)
        resistorStyle = c.value(.resistorStyle, d.resistorStyle)
        inductorStyle = c.value(.inductorStyle, d.inductorStyle)
        capStyle = c.value(.capStyle, d.capStyle)
        bottomPlate = c.value(.bottomPlate, d.bottomPlate)
        mosWeight = c.value(.mosWeight, d.mosWeight)
        wireJumps = c.value(.wireJumps, d.wireJumps)
    }
}

struct Schematic: Codable, Equatable {
    static let currentVersion = 2
    var version = Schematic.currentVersion
    var elements: [Element] = []
    var wires: [Wire] = []
    var settings = DocSettings()
    /// Set for a waveform (timing diagram) document instead of a schematic.
    var wave: WaveDiagram?

    init() {}

    /// A new waveform document with thinner lines that suit timing diagrams.
    static func waveform(_ d: WaveDiagram = .starter()) -> Schematic {
        var s = Schematic()
        s.wave = d
        s.settings.lineWidth = 1.5
        s.settings.fontSize = 11
        return s
    }

    var isWave: Bool { wave != nil }

    enum CodingKeys: String, CodingKey { case version, elements, wires, settings, wave }

    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        version = c.value(.version, 1)
        elements = c.value(.elements, [])
        wires = c.value(.wires, [])
        settings = c.value(.settings, DocSettings())
        wave = (try? c.decodeIfPresent(WaveDiagram.self, forKey: .wave)) ?? nil
        if version < 2 { migrateTwoTerminalLength() }
        version = Schematic.currentVersion
    }

    /// Version 1 drew capacitors, varactors, diodes and batteries 40 units long (pins at ±20);
    /// they are now 60 like resistors and inductors. Re-attach wires to the moved pins.
    mutating func migrateTwoTerminalLength() {
        let resized: Set<Kind> = [.capacitor, .varactor, .diode, .battery]
        var moves: [(old: CGPoint, new: CGPoint)] = []
        for e in elements where resized.contains(e.kind) {
            let t = e.transform
            moves.append((P(0, -20).applying(t).cleaned, P(0, -30).applying(t).cleaned))
            moves.append((P(0, 20).applying(t).cleaned, P(0, 30).applying(t).cleaned))
        }
        guard !moves.isEmpty else { return }
        // Points shared with another part's pin (or another resized pin) keep their wires; a short
        // wire bridges the old pin spot to the new one instead.
        var count: [PointKey: Int] = [:]
        for m in moves { count[m.old.key, default: 0] += 1 }
        var fixed = Set<PointKey>()
        for e in elements where !resized.contains(e.kind) && e.kind != .text {
            for pin in elementGeometry(e, settings).pins { fixed.insert(pin.key) }
        }
        var delta: [PointKey: CGPoint] = [:]
        var bridges: [Wire] = []
        for m in moves {
            if fixed.contains(m.old.key) || count[m.old.key]! > 1 {
                bridges.append(Wire(points: [m.old, m.new]))
            } else {
                delta[m.old.key] = m.new - m.old
            }
        }
        let original = self
        Ops.rubberBand(&self, original: original, skip: []) { delta[$0.key] }
        wires += bridges
        Ops.normalizeWires(&self)
    }

    var isEmpty: Bool { elements.isEmpty && wires.isEmpty && (wave?.isEmpty ?? true) }

    func elementIndex(_ id: UUID) -> Int? { elements.firstIndex { $0.id == id } }
    func wireIndex(_ id: UUID) -> Int? { wires.firstIndex { $0.id == id } }

    /// Next free automatic name for `kind`, e.g. "M_3".
    func nextName(for kind: Kind) -> String {
        guard let prefix = kind.namePrefix else { return "" }
        var maxN = 0
        for e in elements {
            var n = e.name
            guard n.hasPrefix(prefix + "_") else { continue }
            n.removeFirst(prefix.count + 1)
            n = n.trimmingCharacters(in: CharacterSet(charactersIn: "{}"))
            if let v = Int(n) { maxN = max(maxN, v) }
        }
        return "\(prefix)_\(maxN + 1)"
    }
}

// MARK: - Geometry helpers

func P(_ x: CGFloat, _ y: CGFloat) -> CGPoint { CGPoint(x: x, y: y) }

extension CGPoint {
    static func + (a: CGPoint, b: CGPoint) -> CGPoint { P(a.x + b.x, a.y + b.y) }
    static func - (a: CGPoint, b: CGPoint) -> CGPoint { P(a.x - b.x, a.y - b.y) }
    static func * (a: CGPoint, k: CGFloat) -> CGPoint { P(a.x * k, a.y * k) }
    static func += (a: inout CGPoint, b: CGPoint) { a = a + b }
    var length: CGFloat { hypot(x, y) }
    var normalized: CGPoint {
        let l = length
        return l > 0 ? P(x / l, y / l) : .zero
    }
    func snapped(_ g: CGFloat) -> CGPoint { P((x / g).rounded() * g, (y / g).rounded() * g) }
    var key: PointKey { PointKey(self) }
    func isClose(_ o: CGPoint, _ tol: CGFloat = 0.01) -> Bool { abs(x - o.x) < tol && abs(y - o.y) < tol }
    /// Removes floating-point noise (and negative zero) from transformed coordinates.
    var cleaned: CGPoint { P((x * 1000).rounded() / 1000 + 0, (y * 1000).rounded() / 1000 + 0) }
}

struct PointKey: Hashable {
    let x: Int
    let y: Int
    init(_ p: CGPoint) {
        x = Int((p.x * 100).rounded())
        y = Int((p.y * 100).rounded())
    }
}

func distanceToSegment(_ p: CGPoint, _ a: CGPoint, _ b: CGPoint) -> CGFloat {
    let ab = b - a
    let l2 = ab.x * ab.x + ab.y * ab.y
    if l2 == 0 { return (p - a).length }
    var t = ((p.x - a.x) * ab.x + (p.y - a.y) * ab.y) / l2
    t = max(0, min(1, t))
    return (p - (a + ab * t)).length
}

/// True when `p` lies on segment a–b but not on either end.
func isInterior(_ p: CGPoint, _ a: CGPoint, _ b: CGPoint) -> Bool {
    if p.isClose(a) || p.isClose(b) { return false }
    return distanceToSegment(p, a, b) < 0.01
}

func segmentIntersectsRect(_ a: CGPoint, _ b: CGPoint, _ r: CGRect) -> Bool {
    if r.contains(a) || r.contains(b) { return true }
    let corners = [P(r.minX, r.minY), P(r.maxX, r.minY), P(r.maxX, r.maxY), P(r.minX, r.maxY)]
    for i in 0..<4 where segmentsIntersect(a, b, corners[i], corners[(i + 1) % 4]) { return true }
    return false
}

func segmentsIntersect(_ p1: CGPoint, _ p2: CGPoint, _ p3: CGPoint, _ p4: CGPoint) -> Bool {
    func cross(_ o: CGPoint, _ a: CGPoint, _ b: CGPoint) -> CGFloat { (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x) }
    let d1 = cross(p3, p4, p1), d2 = cross(p3, p4, p2), d3 = cross(p1, p2, p3), d4 = cross(p1, p2, p4)
    return ((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) && ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0))
}
