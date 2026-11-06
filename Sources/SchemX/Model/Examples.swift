import CoreGraphics
import Foundation

struct Example: Identifiable {
    let id: String
    let title: String
    let subtitle: String
    let build: () -> Schematic
}

private struct Builder {
    var doc = Schematic()

    mutating func add(_ k: Kind, _ x: CGFloat, _ y: CGFloat, rot: Int = 0, flip: Bool = false,
                      name: String? = nil, _ f: (inout Element) -> Void = { _ in }) {
        var e = Element.make(k)
        e.pos = P(x, y)
        e.rot = rot
        e.flip = flip
        if let name { e.name = name } else if k.namePrefix != nil { e.name = doc.nextName(for: k) }
        f(&e)
        doc.elements.append(e)
    }

    mutating func wire(_ pts: [(CGFloat, CGFloat)], arrow: Bool = false) {
        var w = Wire(points: pts.map { P($0.0, $0.1) })
        w.arrowEnd = arrow
        doc.wires.append(w)
    }
}

enum Examples {
    static let all: [Example] = [
        Example(id: "diffpair", title: "Differential Pair", subtitle: "5-transistor OTA with mirror load", build: diffPair),
        Example(id: "lcvco", title: "LC VCO", subtitle: "Cross-coupled NMOS with varactors", build: lcVCO),
        Example(id: "scint", title: "SC Integrator", subtitle: "Switches, bottom-plate sampling cap", build: scIntegrator),
        Example(id: "pll", title: "PLL Block Diagram", subtitle: "PFD, CP, LPF, VCO, divider", build: pll),
        Example(id: "timing", title: "PFD Timing Diagram", subtitle: "Waveforms, cursors, annotations", build: timing),
    ]

    static func named(_ id: String) -> Example? { all.first { $0.id == id } }

    static func diffPair() -> Schematic {
        var b = Builder()
        b.add(.nmos, 100, 200, name: "M_1")
        b.add(.nmos, 220, 200, flip: true, name: "M_2")
        b.add(.pmos, 120, 140, flip: true, name: "M_3")
        b.add(.pmos, 200, 140, name: "M_4")
        b.add(.isource, 160, 280, name: "I_{SS}")
        b.add(.ground, 160, 310)
        b.add(.vdd, 160, 90)
        b.add(.terminal, 50, 200, name: "V_{in1}")
        b.add(.terminal, 270, 200, flip: true, name: "V_{in2}")
        b.add(.terminal, 290, 170, flip: true, name: "V_{out}")
        b.wire([(150, 140), (170, 140)])
        b.wire([(110, 170), (160, 170), (160, 140)])
        b.wire([(110, 230), (110, 250), (210, 250), (210, 230)])
        b.wire([(110, 110), (110, 90), (210, 90), (210, 110)])
        b.wire([(210, 170), (290, 170)])
        b.wire([(50, 200), (70, 200)])
        b.wire([(250, 200), (270, 200)])
        return b.doc
    }

    static func lcVCO() -> Schematic {
        var b = Builder()
        b.add(.nmos, 120, 250, flip: true, name: "M_1")
        b.add(.nmos, 220, 250, name: "M_2")
        b.add(.inductor, 110, 150, flip: true, name: "L_1")
        b.add(.inductor, 230, 150, name: "L_2")
        b.add(.varactor, 140, 190, rot: 1) { $0.showName = false }
        b.add(.varactor, 200, 190, rot: 1) { $0.showName = false }
        b.add(.isource, 170, 330, name: "I_{SS}")
        b.add(.ground, 170, 360)
        b.add(.vdd, 170, 100)
        b.add(.terminal, 170, 170, name: "V_{cont}") { $0.labelOffset = P(6, -10) }
        b.wire([(110, 180), (110, 220)])
        b.wire([(230, 180), (230, 220)])
        b.wire([(150, 250), (230, 210)])
        b.wire([(190, 250), (110, 210)])
        b.wire([(170, 190), (170, 170)])
        b.wire([(110, 280), (110, 300), (230, 300), (230, 280)])
        b.wire([(110, 120), (110, 100), (230, 100), (230, 120)])
        return b.doc
    }

    static func scIntegrator() -> Schematic {
        var b = Builder()
        b.add(.opamp, 300, 150)
        b.add(.ground, 260, 180)
        b.add(.capacitor, 300, 100, rot: 1, name: "C_F")
        b.add(.capacitor, 160, 140, rot: 1, name: "C_S") { $0.plate = .curved }
        b.add(.terminal, 60, 140, name: "V_{in}")
        b.add(.terminal, 370, 150, flip: true, name: "V_{out}")
        b.add(.sw, 100, 140, name: "\\phi_1")
        b.add(.sw, 220, 140, name: "\\phi_2")
        b.add(.sw, 130, 170, rot: 1, name: "\\phi_2")
        b.add(.sw, 190, 170, rot: 1, name: "\\phi_1")
        b.add(.ground, 130, 190)
        b.add(.ground, 190, 190)
        b.wire([(270, 160), (260, 160), (260, 180)])
        b.wire([(270, 140), (260, 140), (260, 100), (270, 100)])
        b.wire([(330, 100), (340, 100), (340, 150)])
        b.wire([(330, 150), (370, 150)])
        b.wire([(60, 140), (80, 140)])
        b.wire([(120, 140), (130, 140)])
        b.wire([(190, 140), (200, 140)])
        b.wire([(240, 140), (260, 140)])
        b.wire([(130, 140), (130, 150)])
        b.wire([(190, 140), (190, 150)])
        return b.doc
    }

    static func pll() -> Schematic {
        var b = Builder()
        b.add(.block, 100, 100) { $0.text = "PFD" }
        b.add(.block, 200, 100) { $0.text = "CP" }
        b.add(.block, 300, 100) { $0.text = "LPF" }
        b.add(.block, 400, 100) { $0.text = "VCO" }
        b.add(.block, 250, 180) { $0.text = "\\div N" }
        b.add(.text, 40, 88) { $0.text = "f_{ref}" }
        b.add(.text, 485, 88) { $0.text = "f_{out}" }
        b.add(.text, 350, 88) { $0.text = "V_{ctrl}" }
        b.wire([(20, 100), (70, 100)], arrow: true)
        b.wire([(130, 100), (170, 100)], arrow: true)
        b.wire([(230, 100), (270, 100)], arrow: true)
        b.wire([(330, 100), (370, 100)], arrow: true)
        b.wire([(430, 100), (510, 100)], arrow: true)
        b.wire([(460, 100), (460, 180), (280, 180)], arrow: true)
        b.wire([(220, 180), (100, 180), (100, 120)], arrow: true)
        return b.doc
    }

    static func timing() -> Schematic {
        var d = WaveDiagram()
        d.length = 16
        d.slew = 0.08
        var ref = WaveSignal(kind: .clock, name: "CK_{ref}")
        ref.period = 4
        ref.edgeMarks = .rising
        var div = WaveSignal(kind: .clock, name: "CK_{div}")
        div.period = 4
        div.phase = 2
        div.edgeMarks = .rising
        var up = WaveSignal(kind: .digital, name: "UP")
        up.states = "1100110011001100"
        var dn = WaveSignal(kind: .digital, name: "DN")
        dn.states = "0000000000000000"
        var code = WaveSignal(kind: .bus, name: "Code")
        code.states = "x...=...=...=..."
        code.values = ["N", "N+1", "N+2"]
        var vc = WaveSignal(kind: .analog, name: "V_{ctrl}")
        vc.shape = .settle
        vc.t0 = 1
        vc.tau = 2.5
        vc.period = 5
        vc.v0 = 0.15
        vc.v1 = 0.75
        d.signals = [ref, div, up, dn, code, vc]
        d.cursors = [WaveCursor(t: 4, label: "t_1"), WaveCursor(t: 6, label: "t_2")]
        let L = WaveLayout(d, Schematic.waveform(d).settings)
        let upRow = L.rows[2]
        d.notes = [
            WaveNote(kind: .dimension, a: P(4, upRow.top - 5), b: P(6, upRow.top - 5), text: "\\Delta\\phi"),
            WaveNote(kind: .arrow, a: P(10.5, L.rows[5].top - 2), b: P(8.6, L.rows[5].top + 12), text: "settling"),
        ]
        return Schematic.waveform(d)
    }
}
