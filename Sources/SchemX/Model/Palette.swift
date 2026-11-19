import CoreGraphics
import Foundation

enum Tool: Equatable {
    case select
    case wire
    case diagWire
    case place(String)

    var title: String {
        switch self {
        case .select: return "Select"
        case .wire: return "Wire"
        case .diagWire: return "Diagonal Wire"
        case .place(let id): return Palette.item(id)?.title ?? "Place"
        }
    }

    var isWire: Bool { self == .wire || self == .diagWire }
}

struct PaletteItem: Identifiable {
    let id: String
    let title: String
    let kind: Kind
    let key: Character?
    var plate: PlateStyle = .flat
    /// Extra setup for variants that share a kind (e.g. gate types).
    var setup: ((inout Element) -> Void)? = nil

    func makeElement(in doc: Schematic, at p: CGPoint, rot: Int = 0, flip: Bool = false) -> Element {
        var e = Element.make(kind)
        e.plate = plate == .flat ? .flat : doc.settings.bottomPlate
        e.pos = p
        e.rot = rot
        e.flip = flip
        if kind.namePrefix != nil { e.name = doc.nextName(for: kind) }
        setup?(&e)
        return e
    }
}

struct PaletteSection: Identifiable {
    let title: String
    let items: [PaletteItem]
    var id: String { title }
}

enum Palette {
    static let sections: [PaletteSection] = [
        PaletteSection(title: "Transistors", items: [
            PaletteItem(id: "nmos", title: "NMOS", kind: .nmos, key: "n"),
            PaletteItem(id: "pmos", title: "PMOS", kind: .pmos, key: "p"),
            PaletteItem(id: "npn", title: "NPN", kind: .npn, key: nil),
            PaletteItem(id: "pnp", title: "PNP", kind: .pnp, key: nil),
        ]),
        PaletteSection(title: "Passives", items: [
            PaletteItem(id: "resistor", title: "Resistor", kind: .resistor, key: "r"),
            PaletteItem(id: "capacitor", title: "Capacitor", kind: .capacitor, key: "c"),
            PaletteItem(id: "capbottom", title: "Capacitor (bottom plate)", kind: .capacitor, key: "b", plate: .curved),
            PaletteItem(id: "varactor", title: "Varactor", kind: .varactor, key: nil),
            PaletteItem(id: "inductor", title: "Inductor", kind: .inductor, key: "l"),
            PaletteItem(id: "inductorct", title: "Inductor (center tap)", kind: .inductorCT, key: nil),
            PaletteItem(id: "coupled", title: "Coupled Inductors", kind: .coupledInductors, key: nil),
            PaletteItem(id: "transformer", title: "Transformer (with core)", kind: .coupledInductors, key: nil,
                        setup: { $0.core = true }),
            PaletteItem(id: "crystal", title: "Crystal", kind: .crystal, key: nil),
            PaletteItem(id: "diode", title: "Diode", kind: .diode, key: nil),
        ]),
        PaletteSection(title: "Sources", items: [
            PaletteItem(id: "vsource", title: "Voltage Source", kind: .vsource, key: "v"),
            PaletteItem(id: "isource", title: "Current Source", kind: .isource, key: "i"),
            PaletteItem(id: "vac", title: "AC Source", kind: .vac, key: nil),
            PaletteItem(id: "battery", title: "DC Source (Battery)", kind: .battery, key: nil),
            PaletteItem(id: "vcvs", title: "Dependent V Source", kind: .vcvs, key: nil),
            PaletteItem(id: "vccs", title: "Dependent I Source", kind: .vccs, key: nil),
        ]),
        PaletteSection(title: "Pins & Supplies", items: [
            PaletteItem(id: "pinin", title: "Input Pin", kind: .pinIn, key: "1"),
            PaletteItem(id: "pinout", title: "Output Pin", kind: .pinOut, key: "2"),
            PaletteItem(id: "pininout", title: "Inout Pin", kind: .pinInOut, key: "3"),
            PaletteItem(id: "ground", title: "GND", kind: .ground, key: "g"),
            PaletteItem(id: "vdd", title: "VDD", kind: .vdd, key: "h"),
            PaletteItem(id: "terminal", title: "Terminal", kind: .terminal, key: "o"),
            PaletteItem(id: "port", title: "RF Port", kind: .port, key: nil),
            PaletteItem(id: "dot", title: "Junction Dot", kind: .dot, key: "j"),
            PaletteItem(id: "switch", title: "Switch", kind: .sw, key: "s"),
        ]),
        PaletteSection(title: "Block Diagram", items: [
            PaletteItem(id: "block", title: "Block", kind: .block, key: "k"),
            PaletteItem(id: "amplifier", title: "Amplifier", kind: .amplifier, key: "a"),
            PaletteItem(id: "opamp", title: "Op-Amp", kind: .opamp, key: "u"),
            PaletteItem(id: "opampdiff", title: "Fully Diff. Op-Amp", kind: .opampDiff, key: nil),
            PaletteItem(id: "comparator", title: "Comparator", kind: .comparator, key: nil),
            PaletteItem(id: "comparatorclk", title: "Clocked Comparator", kind: .comparator, key: nil,
                        setup: { $0.clocked = true }),
            PaletteItem(id: "summer", title: "Summer", kind: .summer, key: "m"),
            PaletteItem(id: "mixer", title: "Mixer", kind: .mixer, key: nil),
            PaletteItem(id: "gm", title: "Transconductor (g_m)", kind: .gm, key: nil),
            PaletteItem(id: "oscillator", title: "Oscillator", kind: .oscillator, key: nil),
            PaletteItem(id: "pulser", title: "Pulser", kind: .pulser, key: nil),
            PaletteItem(id: "adc", title: "ADC", kind: .adc, key: nil),
            PaletteItem(id: "dac", title: "DAC", kind: .dac, key: nil),
            PaletteItem(id: "text", title: "Text", kind: .text, key: "t"),
            PaletteItem(id: "frame", title: "Dashed Box", kind: .frame, key: "e"),
            PaletteItem(id: "currentarrow", title: "Current Arrow", kind: .currentArrow, key: nil),
            PaletteItem(id: "currentarrowbent", title: "Current Arrow (90° bend)", kind: .currentArrow, key: nil,
                        setup: { $0.bent = true }),
            PaletteItem(id: "voltagemarker", title: "Voltage Marker (+ / −)", kind: .voltageMarker, key: nil),
        ]),
        PaletteSection(title: "Digital", items: [
            PaletteItem(id: "dff", title: "D Flip-Flop", kind: .dff, key: nil),
            PaletteItem(id: "dffreset", title: "D Flip-Flop (reset)", kind: .dff, key: nil,
                        setup: { $0.hasReset = true }),
            PaletteItem(id: "srlatch", title: "SR Latch", kind: .srLatch, key: nil),
            PaletteItem(id: "mux", title: "MUX", kind: .mux, key: nil),
            PaletteItem(id: "demux", title: "DEMUX", kind: .demux, key: nil),
            PaletteItem(id: "accumulator", title: "Accumulator", kind: .accumulator, key: nil),
        ] + GateType.allCases.map { g in
            PaletteItem(id: "gate-" + g.rawValue, title: g == .buffer ? "Buffer" : "\(g.title) Gate", kind: .gate, key: nil,
                        setup: { $0.gate = g })
        }),
    ]

    static let all: [PaletteItem] = sections.flatMap(\.items)

    static func item(_ id: String) -> PaletteItem? { all.first { $0.id == id } }

    static func item(forKey k: Character) -> PaletteItem? { all.first { $0.key == k } }
}
