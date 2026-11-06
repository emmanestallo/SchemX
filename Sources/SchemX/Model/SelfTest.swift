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

    /// Writes a few edited drawings as PNGs for a visual check.
    static func dump(to dir: String) {
        func save(_ name: String, _ d: Schematic) {
            var d = d
            Ops.normalizeWires(&d)
            var o = ExportOptions()
            o.scale = 2
            try? Exporter.data(d, ids: nil, options: o)?.write(to: URL(fileURLWithPath: dir + "/" + name + ".png"))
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
        let out = dp.wires.first { $0.points == [P(210, 170), P(290, 170)] }!
        save("dp_drag_out", Ops.dragSegment(dp, wire: out.id, index: 0, by: P(0, -40), isConnected: { conn.isConnected($0) }))
    }

    static func run() -> Bool {
        var failures = 0, checks = 0, merges = 0
        let deltas = [P(20, 10), P(-20, 0), P(0, 30), P(-10, -20)]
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
        }
        for ex in Examples.all {
            let doc = ex.build()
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
        ]
        for (s, expect) in cases {
            checks += 1
            let got = TextEngine.parse(s).map(\.text)
            if got != expect { failures += 1; print("  ✗ parse \(s) → \(got)") }
        }
        print("\(checks - failures)/\(checks) checks passed (\(merges) moves touched another net, allowed)")
        return failures == 0
    }
}
