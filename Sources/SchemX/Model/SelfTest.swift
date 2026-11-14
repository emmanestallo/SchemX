import CoreGraphics
import Foundation

/// Developer check (`SchemX --selftest`): edits must never change which pins are connected.
enum SelfTest {
    /// Groups element pins into nets; returns a canonical description of the partition.
    static func nets(_ doc: Schematic, positional: Bool = false) -> Set<Set<String>> {
        var parent: [PointKey: PointKey] = [:]
        func find(_ k: PointKey) -> PointKey {
            var k = k
            while let p = parent[k], p != k { k = p }
            return k
        }
        func union(_ a: CGPoint, _ b: CGPoint) {
            let ra = find(a.key), rb = find(b.key)
            parent[ra] = ra
            parent[rb] = ra
        }
        var pins: [(String, CGPoint)] = []
        for e in doc.elements where e.kind != .text {
            for (k, p) in elementGeometry(e, doc.settings).pins.enumerated() {
                pins.append((positional ? "\(e.id)@\(p.key.x),\(p.key.y)" : "\(e.id)#\(k)", p))
                parent[p.key] = parent[p.key] ?? p.key
            }
        }
        for w in doc.wires where !w.points.isEmpty {
            for p in w.points { parent[p.key] = parent[p.key] ?? p.key }
            for p in w.points { union(w.points[0], p) }
        }
        let probes = pins.map(\.1) + doc.wires.flatMap { [$0.points.first!, $0.points.last!] }
        for c in probes {
            for w in doc.wires where w.points.count >= 2 {
                for i in 0..<(w.points.count - 1) where isInterior(c, w.points[i], w.points[i + 1]) {
                    union(w.points[0], c)
                }
            }
        }
        var groups: [PointKey: Set<String>] = [:]
        for (id, p) in pins { groups[find(p.key), default: []].insert(id) }
        return Set(groups.values)
    }

    /// Small hand-made circuits for wiring situations the examples don't contain:
    /// junction dots, T-taps, several wires on one pin, pins sitting on a wire.
    static func scenarios() -> [(String, Schematic)] {
        func el(_ k: Kind, _ x: CGFloat, _ y: CGFloat, rot: Int = 0) -> Element {
            var e = Element.make(k)
            e.pos = P(x, y)
            e.rot = rot
            return e
        }
        func w(_ p: [(CGFloat, CGFloat)]) -> Wire { Wire(points: p.map { P($0.0, $0.1) }) }
        var out: [(String, Schematic)] = []
        var d = Schematic()
        // Resistor whose right pin carries a manual junction dot where two wires leave.
        d.elements = [el(.resistor, 100, 100, rot: 1), el(.dot, 130, 100), el(.resistor, 260, 100, rot: 1), el(.resistor, 130, 190, rot: 0)]
        d.wires = [w([(130, 100), (230, 100)]), w([(130, 100), (130, 160)]), w([(10, 100), (70, 100)])]
        out.append(("dot-on-pin", d))
        d = Schematic()
        // Wire from a pin with another wire tapping its middle.
        d.elements = [el(.resistor, 100, 100, rot: 1), el(.resistor, 170, 190, rot: 0), el(.resistor, 280, 100, rot: 1)]
        d.wires = [w([(130, 100), (250, 100)]), w([(170, 100), (170, 160)])]
        out.append(("tap-on-wire", d))
        d = Schematic()
        // Junction dot on a wire corner next to a part.
        d.elements = [el(.resistor, 100, 100, rot: 1), el(.dot, 180, 100), el(.resistor, 180, 190, rot: 0), el(.resistor, 290, 100, rot: 1)]
        d.wires = [w([(130, 100), (180, 100), (180, 160)]), w([(180, 100), (260, 100)])]
        out.append(("dot-on-corner", d))
        d = Schematic()
        // Two wires ending on the same pin; a block between two resistors.
        d.elements = [el(.resistor, 100, 100, rot: 1), el(.resistor, 230, 60, rot: 1), el(.resistor, 230, 140, rot: 1), el(.block, 400, 100)]
        d.wires = [w([(130, 100), (170, 100), (170, 60), (200, 60)]), w([(130, 100), (170, 100), (170, 140), (200, 140)]),
                   w([(260, 60), (300, 60), (300, 100), (370, 100)]), w([(430, 100), (480, 100)])]
        out.append(("shared-pin", d))
        d = Schematic()
        // A part whose pin sits in the middle of a straight wire.
        d.elements = [el(.resistor, 40, 100, rot: 1), el(.resistor, 280, 100, rot: 1), el(.resistor, 150, 130, rot: 0)]
        d.wires = [w([(70, 100), (250, 100)])]
        out.append(("pin-on-wire", d))
        return out
    }

    /// Wire ends that touch nothing (no pin, no other wire).
    static func looseEnds(_ doc: Schematic) -> Set<PointKey> {
        var geos: [UUID: ElementGeometry] = [:]
        for e in doc.elements { geos[e.id] = elementGeometry(e, doc.settings) }
        let conn = analyzeConnectivity(doc, geos)
        var out = Set<PointKey>()
        for w in doc.wires where w.points.count >= 2 {
            for p in [w.points.first!, w.points.last!] where (conn.degree[p.key] ?? 0) <= 1 { out.insert(p.key) }
        }
        return out
    }

    /// Writes a few edited drawings as PNGs for a visual check.
    static func dump(to dir: String) {
        func save(_ name: String, _ d: Schematic) {
            var d = d
            Ops.normalizeWires(&d)
            var o = ExportOptions()
            o.scale = 2
            try? Exporter.data(d, ids: nil, options: o)?.write(to: URL(fileURLWithPath: dir + "/" + name + ".png"))
        }
        for (name, doc) in scenarios() {
            save("sc_\(name)_0", doc)
            let parts = doc.elements.filter { $0.kind == .resistor || $0.kind == .block }
            for (k, e) in parts.enumerated() {
                save("sc_\(name)_\(k)_down", Ops.move(doc, ids: [e.id], by: P(0, 40)))
                save("sc_\(name)_\(k)_right60", Ops.move(doc, ids: [e.id], by: P(60, 0)))
            }
        }
        let vco = Examples.lcVCO()
        let m2 = vco.elements.first { $0.name == "M_2" }!
        save("vco_move_M2", Ops.move(vco, ids: [m2.id], by: P(40, 20)))
        let dp = Examples.diffPair()
        let tail = dp.wires.first { $0.points.count == 4 && $0.points[0] == P(110, 230) }!
        var g: [UUID: ElementGeometry] = [:]
        for e in dp.elements { g[e.id] = elementGeometry(e, dp.settings) }
        let conn = analyzeConnectivity(dp, g)
        save("dp_drag_tail", Ops.dragSegment(dp, wire: tail.id, index: 1, by: P(0, 30), isConnected: { conn.isConnected($0) }))
        let m1 = dp.elements.first { $0.name == "M_1" }!
        save("dp_move_M1", Ops.move(dp, ids: [m1.id], by: P(-30, 20)))
        save("dp", dp)
        save("dp_move_M1_60", Ops.move(dp, ids: [m1.id], by: P(60, 0)))
        save("dp_drag_tail_60", Ops.dragSegment(dp, wire: tail.id, index: 0, by: P(60, 0), isConnected: { conn.isConnected($0) }))
        let out = dp.wires.first { $0.points == [P(210, 170), P(290, 170)] }!
        save("dp_drag_out", Ops.dragSegment(dp, wire: out.id, index: 0, by: P(0, -40), isConnected: { conn.isConnected($0) }))
    }

    static func run() -> Bool {
        var failures = 0, checks = 0, merges = 0
        // Includes whole pin pitches (60 = two-terminal length, block width), where a pin lands on its neighbour's spot.
        let deltas = [P(20, 10), P(-20, 0), P(0, 30), P(-10, -20), P(60, 0), P(-60, 0), P(0, 60), P(30, 0)]
        func check(_ name: String, _ before: Schematic, _ after: Schematic, positional: Bool = false) {
            var a = after
            Ops.normalizeWires(&a)
            checks += 1
            var nb = nets(before), na = nets(a)
            if positional && nb != na {
                // A mirror may swap pins in place (drain ↔ source); compare by position then.
                let pb = nets(before, positional: true), pa = nets(a, positional: true)
                if pb == pa { nb = pb; na = pa }
            }
            if nb != na {
                // Merges can be legitimate (the part landed on another net); splits mean a broken wire.
                let split = nb.contains { g in !na.contains { g.isSubset(of: $0) } }
                if split {
                    failures += 1
                    print("  ✗ split: \(name)")
                } else {
                    merges += 1
                }
            }
            _ = sceneItems(a)  // must render
            // A move must not leave debris behind: no new loose wire ends or stranded junction dots.
            let loose = looseEnds(a)
            if loose.count > looseEnds(before).count {
                failures += 1
                print("  ✗ loose wire end left at \(loose.map { "(\(Double($0.x) / 100),\(Double($0.y) / 100))" }.joined(separator: " ")): \(name)")
            }
        }
        let docs = Examples.all.map { ($0.id, $0.build()) } + scenarios()
        for (exID, doc) in docs {
            let ex = (id: exID, ())
            for e in doc.elements {
                for d in deltas { check("\(ex.id) move \(e.kind) \(e.name) by \(d)", doc, Ops.move(doc, ids: [e.id], by: d)) }
                check("\(ex.id) rotate \(e.kind) \(e.name)", doc, Ops.rotate(doc, ids: [e.id]))
                check("\(ex.id) mirrorH \(e.kind) \(e.name)", doc, Ops.mirror(doc, ids: [e.id], horizontal: true), positional: true)
                check("\(ex.id) mirrorV \(e.kind) \(e.name)", doc, Ops.mirror(doc, ids: [e.id], horizontal: false), positional: true)
            }
            var geos: [UUID: ElementGeometry] = [:]
            for e in doc.elements { geos[e.id] = elementGeometry(e, doc.settings) }
            let conn = analyzeConnectivity(doc, geos)
            for w in doc.wires {
                for i in 0..<(w.points.count - 1) {
                    for d in deltas {
                        let after = Ops.dragSegment(doc, wire: w.id, index: i, by: d, isConnected: { conn.isConnected($0) })
                        check("\(ex.id) drag seg \(i) of \(w.points) by \(d)", doc, after)
                    }
                }
                for d in deltas { check("\(ex.id) move wire \(w.points)", doc, Ops.move(doc, ids: [w.id], by: d)) }
            }
            let all = Set(doc.elements.map(\.id) + doc.wires.map(\.id))
            check("\(ex.id) move all", doc, Ops.move(doc, ids: all, by: P(30, -40)))
            check("\(ex.id) rotate all", doc, Ops.rotate(doc, ids: all))
            // Save/load round trip.
            let data = try! JSONEncoder().encode(doc)
            let back = try! JSONDecoder().decode(Schematic.self, from: data)
            checks += 1
            if back != doc { failures += 1; print("  ✗ \(ex.id) JSON round trip") }
        }
        // A junction dot on a moved pin travels with it (no dot + stub wire left at the old spot);
        // a dot that also marks a stationary wire's T stays and is bridged.
        if let (_, sc) = scenarios().first(where: { $0.0 == "dot-on-pin" }) {
            let r = sc.elements[0], dot = sc.elements[1]
            var after = Ops.move(sc, ids: [r.id], by: P(0, 40))
            Ops.normalizeWires(&after)
            checks += 1
            let movedDot = after.elements.first { $0.id == dot.id }!
            if !movedDot.pos.isClose(dot.pos + P(0, 40)) || after.wires.count != sc.wires.count {
                failures += 1
                print("  ✗ junction dot left behind at \(movedDot.pos) with \(after.wires.count - sc.wires.count) extra wire(s)")
            }
        }
        if let (_, sc) = scenarios().first(where: { $0.0 == "pin-on-wire" }) {
            var withDot = sc
            var d = Element.make(.dot)
            d.pos = P(150, 100)
            withDot.elements.append(d)
            let after = Ops.move(withDot, ids: [sc.elements[2].id], by: P(0, 40))
            checks += 1
            if !after.elements.first(where: { $0.id == d.id })!.pos.isClose(P(150, 100)) {
                failures += 1
                print("  ✗ junction dot on a stationary wire followed the part")
            }
        }
        // Upgrading a version-1 file (40-unit capacitors) keeps every capacitor pin wired.
        let v1 = """
        {"version":1,"elements":[
          {"kind":"capacitor","pos":[300,100],"rot":1},
          {"kind":"capacitor","pos":[100,100]},
          {"kind":"diode","pos":[200,100]},
          {"kind":"resistor","pos":[100,50]},
          {"kind":"capacitor","pos":[100,140]}],
         "wires":[{"points":[[260,100],[280,100]]},{"points":[[320,100],[340,100],[340,150]]},
                  {"points":[[100,120],[150,120],[150,80],[200,80]]},{"points":[[200,120],[200,160]]},
                  {"points":[[100,20],[100,10]]},{"points":[[100,160],[100,190]]}]}
        """
        if let up = try? JSONDecoder().decode(Schematic.self, from: v1.data(using: .utf8)!) {
            var g: [UUID: ElementGeometry] = [:]
            for e in up.elements { g[e.id] = elementGeometry(e, up.settings) }
            let conn = analyzeConnectivity(up, g)
            checks += 1
            if !conn.openPins.isEmpty || up.version != Schematic.currentVersion {
                failures += 1
                print("  ✗ v1 upgrade left open pins at \(conn.openPins)")
            }
        } else {
            failures += 1
            print("  ✗ v1 file failed to decode")
        }
        // Markup parser.
        let cases: [(String, [String])] = [
            ("V_{DD}", ["V", "DD"]), ("M_1", ["M", "1"]), ("\\bar{\\phi}_1", ["φ", "1"]),
            ("g_m r_o", ["g", "m", " r", "o"]), ("x^2+1", ["x", "2", "+1"]), ("a\\_b", ["a_b"]),
            ("\\Delta V", ["ΔV"]), ("\\$5", ["$5"]), ("cost $5", ["cost $5"]),
            ("$a-b=c$", ["a", "−", "b", "=", "c"]), ("$V_DD$", ["V", "D", "D"]), ("$x_1^2$", ["x", "2", "1"]),
            ("$\\frac{g_m}{C_L}$", ["g", "m", "C", "L"]), ("$\\sqrt{LC}$", ["L", "C"]),
            ("$\\omega_0 = \\frac{1}{\\sqrt{L C}}$", ["ω", "0", "=", "1", "L", "C"]),
            ("$\\left(1+\\frac{s}{\\omega_p}\\right)$", ["1", "+", "s", "ω", "p"]),
            ("$\\sin\\omega t$", ["sin", "ω", "t"]), ("$\\text{out}_{n}$", ["out", "n"]),
        ]
        for (s, expect) in cases {
            checks += 1
            let got = TextEngine.runTexts(s)
            if got != expect { failures += 1; print("  ✗ markup \(s) → \(got)") }
        }
        // Structural pieces: fraction rule, radical, stretched delimiters, accents; tall lines get extra room.
        let s12 = DocSettings()
        func lay(_ t: String) -> TextLayout { TextEngine.layout(TextItem(lines: [t], anchor: .zero, size: 12), s12) }
        let structural: [(String, Bool)] = [
            ("$\\frac{a}{b}$", lay("$\\frac{a}{b}$").strokes.count == 1),
            ("$\\sqrt{x}$", lay("$\\sqrt{x}$").strokes.count == 2),
            ("$\\left(\\frac{a}{b}\\right)$", lay("$\\left(\\frac{a}{b}\\right)$").fills.count == 2),
            ("$\\hat{x}\\dot{y}$", lay("$\\hat{x}\\dot{y}$").strokes.count == 1 && lay("$\\hat{x}\\dot{y}$").fills.count == 1),
            ("classic subscript offset", { let r = lay("V_{DD}").runs; return r.count == 2 && abs(r[1].origin.y - r[0].origin.y - 12 * 0.24) < 0.001 }()),
            ("classic superscript offset", { let r = lay("x^2").runs; return r.count == 2 && abs(r[0].origin.y - r[1].origin.y - 12 * 0.36) < 0.001 }()),
            ("frac taller", lay("$\\dfrac{a}{b}$").bounds.height > lay("ab").bounds.height * 1.6),
        ]
        for (name, ok) in structural {
            checks += 1
            if !ok { failures += 1; print("  ✗ layout \(name)") }
        }
        print("\(checks - failures)/\(checks) checks passed (\(merges) moves touched another net, allowed)")
        return failures == 0
    }
}
