import CoreGraphics
import Foundation

/// Pure editing operations on a `Schematic`.
enum Ops {
    // MARK: Transforming a selection

    /// Moves/rotates/mirrors the items in `ids` with the point map `map`, applies `orient` to each
    /// selected element, and stretches wires that were attached to them.
    static func transform(_ original: Schematic, ids: Set<UUID>,
                          map: (CGPoint) -> CGPoint,
                          vector: (CGPoint) -> CGPoint,
                          orient: (inout Element) -> Void) -> Schematic {
        var doc = original
        let s = original.settings
        var moved: [PointKey: CGPoint] = [:]
        var movedSegs: [(CGPoint, CGPoint)] = []
        // Moving connection points: (old, new). Used to bridge contacts that would otherwise break.
        var contacts: [(CGPoint, CGPoint)] = []

        for i in doc.elements.indices where ids.contains(doc.elements[i].id) {
            let old = doc.elements[i]
            let oldPins = elementGeometry(old, s).pins
            var e = old
            e.pos = map(old.pos).cleaned
            orient(&e)
            e.labelOffset = vector(old.labelOffset).cleaned
            let newPins = elementGeometry(e, s).pins
            for (a, b) in zip(oldPins, newPins) {
                // A symmetric part (block, resistor…) may land a different pin on the same spot.
                if newPins.contains(where: { $0.isClose(a) }) { continue }
                moved[a.key] = b - a
                contacts.append((a, b))
            }
            doc.elements[i] = e
        }
        for i in doc.wires.indices where ids.contains(doc.wires[i].id) {
            let pts = doc.wires[i].points
            for p in pts { moved[p.key] = map(p).cleaned - p }
            for k in 0..<max(0, pts.count - 1) { movedSegs.append((pts[k], pts[k + 1])) }
            if let f = pts.first, let l = pts.last {
                contacts.append((f, map(f).cleaned))
                contacts.append((l, map(l).cleaned))
            }
            doc.wires[i].points = pts.map { map($0).cleaned }
        }
        // Wire ends shared with a part that stays put stay with that part (a bridge joins the moved pin).
        var stayPins = Set<PointKey>()
        for e in original.elements where !ids.contains(e.id) && e.kind != .text {
            for pin in elementGeometry(e, s).pins { stayPins.insert(pin.key) }
        }
        rubberBand(&doc, original: original, skip: ids) { p in
            if stayPins.contains(p.key) { return nil }
            if let d = moved[p.key] { return d }
            for (a, b) in movedSegs where isInterior(p, a, b) { return map(p).cleaned - p }
            return nil
        }
        // A pin that touched something staying put (another pin, or the middle of a wire) gets a
        // short wire so the connection survives the move.
        for e in original.elements where !ids.contains(e.id) && e.kind != .text {
            for pin in elementGeometry(e, s).pins {
                let onMoved = movedSegs.contains { isInterior(pin, $0.0, $0.1) || $0.0.isClose(pin) || $0.1.isClose(pin) }
                if onMoved { contacts.append((pin, map(pin).cleaned)) }
            }
        }
        var bridged = Set<PointKey>()
        for (a, b) in contacts where !a.isClose(b) && !bridged.contains(a.key) {
            if isStationaryAnchor(a, in: original, excluding: ids) {
                bridged.insert(a.key)
                doc.wires.append(Wire(points: bridge(from: a, to: b)))
            }
        }
        return doc
    }

    /// True when `p` is a pin of an element not in `ids`, or lies inside (not at the ends of) a wire not in `ids`.
    static func isStationaryAnchor(_ p: CGPoint, in doc: Schematic, excluding ids: Set<UUID>) -> Bool {
        for e in doc.elements where !ids.contains(e.id) && e.kind != .text {
            if elementGeometry(e, doc.settings).pins.contains(where: { $0.isClose(p) }) { return true }
        }
        for w in doc.wires where !ids.contains(w.id) && w.points.count >= 2 {
            if w.points.dropFirst().dropLast().contains(where: { $0.isClose(p) }) { return true }
            for k in 0..<(w.points.count - 1) where isInterior(p, w.points[k], w.points[k + 1]) { return true }
        }
        return false
    }

    static func bridge(from a: CGPoint, to b: CGPoint) -> [CGPoint] {
        if abs(a.x - b.x) < 0.01 || abs(a.y - b.y) < 0.01 { return [a, b] }
        return [a, P(a.x, b.y), b]
    }

    static func move(_ original: Schematic, ids: Set<UUID>, by d: CGPoint) -> Schematic {
        transform(original, ids: ids, map: { $0 + d }, vector: { $0 }, orient: { _ in })
    }

    /// Center of the selection, snapped to the grid, used as the pivot for rotate / mirror.
    static func pivot(_ doc: Schematic, ids: Set<UUID>) -> CGPoint {
        var r = CGRect.null
        for e in doc.elements where ids.contains(e.id) { r = r.union(CGRect(origin: e.pos, size: .zero)) }
        for w in doc.wires where ids.contains(w.id) {
            for p in w.points { r = r.union(CGRect(origin: p, size: .zero)) }
        }
        if r.isNull { return .zero }
        return P(r.midX, r.midY).snapped(grid)
    }

    static func rotate(_ doc: Schematic, ids: Set<UUID>) -> Schematic {
        let c = pivot(doc, ids: ids)
        return transform(doc, ids: ids,
                         map: { p in c + P(-(p.y - c.y), p.x - c.x) },
                         vector: { v in P(-v.y, v.x) },
                         orient: { $0.rotateOrientation() })
    }

    static func mirror(_ doc: Schematic, ids: Set<UUID>, horizontal: Bool) -> Schematic {
        let c = pivot(doc, ids: ids)
        return transform(doc, ids: ids,
                         map: { p in horizontal ? P(2 * c.x - p.x, p.y) : P(p.x, 2 * c.y - p.y) },
                         vector: { v in horizontal ? P(-v.x, v.y) : P(v.x, -v.y) },
                         orient: { $0.mirrorOrientation(horizontal: horizontal) })
    }

    // MARK: Rubber-banding

    /// For each wire not in `skip`, moves endpoints whose original position has a delta, bending the
    /// adjacent segment so horizontal/vertical runs stay horizontal/vertical.
    static func rubberBand(_ doc: inout Schematic, original: Schematic, skip: Set<UUID>,
                           delta: (CGPoint) -> CGPoint?) {
        for wi in doc.wires.indices where !skip.contains(doc.wires[wi].id) {
            var pts = original.wires[wi].points
            guard pts.count >= 2 else { continue }
            let d0 = delta(pts[0])
            let d1 = delta(pts[pts.count - 1])
            if d0 == nil && d1 == nil { continue }
            if let d0, let d1, d0.isClose(d1), !hasTap(on: pts, in: original, wire: original.wires[wi].id, whole: true) {
                pts = pts.map { $0 + d0 }
            } else {
                let id = original.wires[wi].id
                let n = pts.count
                let keep0 = hasTap(pts[0], pts[1], includeB: n >= 3, in: original, wire: id)
                let keep1 = hasTap(pts[n - 1], pts[n - 2], includeB: n >= 3, in: original, wire: id)
                if let d0 { moveEnd(&pts, atStart: true, by: d0, keepPath: keep0) }
                if let d1 { moveEnd(&pts, atStart: false, by: d1, keepPath: keep1) }
            }
            doc.wires[wi].points = pts
        }
    }

    /// True when another wire's end or an element pin touches segment a–b (strictly inside, or at b).
    static func hasTap(_ a: CGPoint, _ b: CGPoint, includeB: Bool, in doc: Schematic, wire: UUID) -> Bool {
        func on(_ p: CGPoint) -> Bool { isInterior(p, a, b) || (includeB && p.isClose(b)) }
        for e in doc.elements where e.kind != .text {
            if elementGeometry(e, doc.settings).pins.contains(where: on) { return true }
        }
        for w in doc.wires where w.id != wire {
            if let f = w.points.first, let l = w.points.last, on(f) || on(l) { return true }
        }
        return false
    }

    /// True when anything touches the inside of the wire (any segment interior or inner vertex).
    static func hasTap(on pts: [CGPoint], in doc: Schematic, wire: UUID, whole: Bool) -> Bool {
        for k in 0..<(pts.count - 1) where hasTap(pts[k], pts[k + 1], includeB: k + 1 < pts.count - 1, in: doc, wire: wire) {
            return true
        }
        return false
    }

    static func moveEnd(_ pts: inout [CGPoint], atStart: Bool, by d: CGPoint, keepPath: Bool = false) {
        if d.isClose(.zero) { return }
        let i = atStart ? 0 : pts.count - 1
        let j = atStart ? 1 : pts.count - 2
        let p = pts[i], q = pts[j]
        if keepPath {
            // Leave the existing path alone and add a jog from the new end to the old one.
            let conn = bridge(from: p + d, to: p)
            if atStart { pts = Array(conn.dropLast()) + pts } else { pts += Array(conn.reversed().dropFirst()) }
            return
        }
        let horiz = abs(p.y - q.y) < 0.01 && abs(p.x - q.x) > 0.01
        let vert = abs(p.x - q.x) < 0.01 && abs(p.y - q.y) > 0.01
        let np = p + d
        if pts.count == 2 {
            if horiz && abs(d.y) > 0.01 {
                let mx = ((np.x + q.x) / 2).snappedToGrid
                pts = atStart ? [np, P(mx, np.y), P(mx, q.y), q] : [q, P(mx, q.y), P(mx, np.y), np]
            } else if vert && abs(d.x) > 0.01 {
                let my = ((np.y + q.y) / 2).snappedToGrid
                pts = atStart ? [np, P(np.x, my), P(q.x, my), q] : [q, P(q.x, my), P(np.x, my), np]
            } else {
                pts[i] = np
            }
            return
        }
        pts[i] = np
        if horiz { pts[j].y += d.y } else if vert { pts[j].x += d.x }
    }

    // MARK: Wire editing

    /// Drags segment `index` of a wire. Horizontal/vertical segments move perpendicular to themselves;
    /// ends that are connected to something stay put (a new bend is inserted).
    static func dragSegment(_ original: Schematic, wire id: UUID, index: Int, by delta: CGPoint,
                            isConnected: (CGPoint) -> Bool) -> Schematic {
        var doc = original
        guard let wi = doc.wireIndex(id) else { return original }
        var pts = doc.wires[wi].points
        guard index >= 0, index < pts.count - 1 else { return original }
        var i = index
        let a = pts[i], b = pts[i + 1]
        let horiz = abs(a.y - b.y) < 0.01
        let vert = abs(a.x - b.x) < 0.01
        var d = delta
        if horiz && !vert { d.x = 0 } else if vert && !horiz { d.y = 0 }
        if d.isClose(.zero) { return original }

        var anchoredA = false, anchoredB = false
        do {
            if i == 0 && isConnected(a) {
                pts.insert(a, at: 0)
                i += 1
                anchoredA = true
            }
            if i + 1 == pts.count - 1 && isConnected(pts[i + 1]) {
                pts.append(pts[i + 1])
                anchoredB = true
            }
        }
        let oldA = pts[i], oldB = pts[i + 1]
        pts[i] = oldA + d
        pts[i + 1] = oldB + d
        doc.wires[wi].points = pts
        func follows(_ p: CGPoint) -> Bool {
            if p.isClose(oldA) { return !anchoredA }
            if p.isClose(oldB) { return !anchoredB }
            return isInterior(p, oldA, oldB)
        }
        rubberBand(&doc, original: original, skip: [id]) { follows($0) ? d : nil }
        // Element pins sitting on the moved segment stay put; join them to its new position.
        var bridged = Set<PointKey>()
        for e in original.elements where e.kind != .text {
            for pin in elementGeometry(e, original.settings).pins where follows(pin) && !bridged.contains(pin.key) {
                bridged.insert(pin.key)
                doc.wires.append(Wire(points: [pin, pin + d]))
            }
        }
        return doc
    }

    static func dragVertex(_ original: Schematic, wire id: UUID, index: Int, to p: CGPoint) -> Schematic {
        var doc = original
        guard let wi = doc.wireIndex(id), index < doc.wires[wi].points.count else { return original }
        doc.wires[wi].points[index] = p
        return doc
    }

    // MARK: Cleanup

    /// Removes duplicate points and redundant points in the middle of straight runs.
    static func normalize(_ input: [CGPoint]) -> [CGPoint] {
        var pts: [CGPoint] = []
        for p in input where !(pts.last?.isClose(p) ?? false) { pts.append(p) }
        var changed = true
        while changed && pts.count > 2 {
            changed = false
            for k in 1..<(pts.count - 1) {
                let a = pts[k - 1], b = pts[k], c = pts[k + 1]
                let u = b - a, v = c - b
                let cross = u.x * v.y - u.y * v.x
                let dot = u.x * v.x + u.y * v.y
                if abs(cross) < 0.01 && dot > 0 {
                    pts.remove(at: k)
                    changed = true
                    break
                }
            }
        }
        return pts
    }

    static func normalizeWires(_ doc: inout Schematic) {
        for i in doc.wires.indices { doc.wires[i].points = normalize(doc.wires[i].points) }
        doc.wires.removeAll { $0.points.count < 2 }
    }
}

extension CGFloat {
    var snappedToGrid: CGFloat { (self / grid).rounded() * grid }
}
