import AppKit
import SwiftUI

struct CanvasRepresentable: NSViewRepresentable {
    let doc: DocumentModel
    let revision: Int
    let selection: Set<UUID>
    let palette: CanvasPalette
    let tool: Tool
    let showGrid: Bool

    func makeNSView(context: Context) -> CanvasView {
        let v = CanvasView()
        AppModel.shared.canvas = v
        return v
    }

    static func dismantleNSView(_ v: CanvasView, coordinator: ()) { v.saveViewState() }

    func updateNSView(_ v: CanvasView, context: Context) {
        v.palette = palette
        if v.model !== doc { v.model = doc }
        v.needsDisplay = true
    }
}

final class ClosureMenuItem: NSMenuItem {
    private let handler: () -> Void
    init(_ title: String, key: String = "", state: Bool? = nil, _ handler: @escaping () -> Void) {
        self.handler = handler
        super.init(title: title, action: #selector(run), keyEquivalent: key)
        target = self
        if let state { self.state = state ? .on : .off }
    }
    required init(coder: NSCoder) { fatalError() }
    @objc private func run() { handler() }
}

final class CanvasView: NSView, ZoomableCanvas {
    enum Drag {
        case none
        case moving(start: CGPoint, original: Schematic, ids: Set<UUID>, last: CGPoint)
        case segment(start: CGPoint, original: Schematic, wire: UUID, index: Int, conn: Connectivity, last: CGPoint)
        case vertex(original: Schematic, wire: UUID, index: Int, last: CGPoint)
        case label(start: CGPoint, original: Schematic, element: UUID, offset: CGPoint)
        case resize(original: Schematic, element: UUID)
        case band(start: CGPoint, current: CGPoint, base: Set<UUID>)
        case frame(start: CGPoint, current: CGPoint)
        case pan(startView: CGPoint, startOffset: CGPoint)
    }

    var model: DocumentModel? {
        didSet {
            guard oldValue !== model else { return }
            oldValue?.viewZoom = zoom
            oldValue?.viewOffset = offset
            draft = []
            drag = .none
            if let m = model, let o = m.viewOffset {
                zoom = m.viewZoom
                offset = o
                publishZoom()
            } else {
                pendingFit = true
            }
            needsDisplay = true
        }
    }
    var palette: CanvasPalette = Theme.darkModern.canvas
    private var app: AppModel { AppModel.shared }

    private(set) var zoom: CGFloat = 2
    private var offset: CGPoint = .zero
    private var pendingFit = true
    private var drag: Drag = .none
    private var didChange = false
    private var mouseWorld: CGPoint?
    private var draft: [CGPoint] = []
    private var bendFlip = false
    private var tracking: NSTrackingArea?

    override var isFlipped: Bool { true }
    // Since macOS 14 views no longer clip drawing to their bounds by default; without this the
    // schematic paints over the sidebars when it is panned past the canvas edge.
    override var clipsToBounds: Bool {
        get { true }
        set {}
    }
    override var acceptsFirstResponder: Bool { true }
    override func acceptsFirstMouse(for event: NSEvent?) -> Bool { true }

    override func updateTrackingAreas() {
        super.updateTrackingAreas()
        if let tracking { removeTrackingArea(tracking) }
        let t = NSTrackingArea(rect: bounds, options: [.mouseMoved, .mouseEnteredAndExited, .activeInKeyWindow, .inVisibleRect],
                               owner: self, userInfo: nil)
        addTrackingArea(t)
        tracking = t
    }

    // MARK: Coordinates

    func toWorld(_ v: CGPoint) -> CGPoint { P((v.x - offset.x) / zoom, (v.y - offset.y) / zoom) }
    func toView(_ w: CGPoint) -> CGPoint { P(w.x * zoom + offset.x, w.y * zoom + offset.y) }

    private func snap(_ w: CGPoint, _ event: NSEvent? = nil) -> CGPoint {
        let fine = event?.modifierFlags.contains(.option) ?? false
        return w.snapped(fine ? grid / 2 : grid)
    }

    private func snapDelta(_ d: CGPoint, _ event: NSEvent) -> CGPoint {
        d.snapped(event.modifierFlags.contains(.option) ? grid / 2 : grid)
    }

    func saveViewState() {
        model?.viewZoom = zoom
        model?.viewOffset = offset
    }

    private func publishZoom() {
        if app.zoom != zoom { app.zoom = zoom }
    }

    // MARK: Zoom

    func zoom(by factor: CGFloat, around v: CGPoint? = nil) {
        let c = v ?? P(bounds.midX, bounds.midY)
        let w = toWorld(c)
        zoom = max(0.25, min(16, zoom * factor))
        offset = P(c.x - w.x * zoom, c.y - w.y * zoom)
        publishZoom()
        needsDisplay = true
    }

    func zoomToFit() {
        guard let m = model, bounds.width > 20, bounds.height > 20 else { return }
        let b = itemsBounds(sceneItems(m.doc), m.doc.settings)
        if b.isNull {
            zoom = 2
            offset = P(bounds.midX, bounds.midY)
        } else {
            let pad: CGFloat = 60
            zoom = min((bounds.width - 2 * pad) / max(b.width, 1), (bounds.height - 2 * pad) / max(b.height, 1))
            zoom = max(0.25, min(4, zoom))
            offset = P(bounds.midX - b.midX * zoom, bounds.midY - b.midY * zoom)
        }
        publishZoom()
        needsDisplay = true
    }

    func actualSize() {
        zoom(by: 1 / zoom)
    }

    func zoomStep(_ factor: CGFloat) { zoom(by: factor) }

    func toolChanged() {
        if !draft.isEmpty && !app.tool.isWire { finishWire() }
        window?.makeFirstResponder(self)
        updateCursor()
        needsDisplay = true
    }

    private func updateCursor() {
        switch app.tool {
        case .select: NSCursor.arrow.set()
        default: NSCursor.crosshair.set()
        }
    }

    // MARK: Drawing

    override func draw(_ dirtyRect: NSRect) {
        guard let ctx = NSGraphicsContext.current?.cgContext else { return }
        ctx.clip(to: bounds)
        if pendingFit, bounds.width > 20 {
            pendingFit = false
            zoomToFit()
        }
        ctx.setFillColor(palette.bg)
        ctx.fill(bounds)
        guard let m = model else { return }
        if app.showGrid { drawGrid(ctx, dirtyRect) }

        let doc = m.doc
        let s = doc.settings
        var geos: [UUID: ElementGeometry] = [:]
        for e in doc.elements { geos[e.id] = elementGeometry(e, s) }
        let conn = analyzeConnectivity(doc, geos)

        ctx.saveGState()
        ctx.translateBy(x: offset.x, y: offset.y)
        ctx.scaleBy(x: zoom, y: zoom)

        let hops = s.wireJumps ? wireHops(doc.wires) : [:]
        for w in doc.wires {
            let sel = m.selection.contains(w.id)
            Render.draw(wireItems(w, s, hops: hops[w.id]), in: ctx, settings: s, fg: sel ? palette.selection : palette.ink, bg: palette.bg)
        }
        for e in doc.elements {
            guard let g = geos[e.id] else { continue }
            let sel = m.selection.contains(e.id)
            Render.draw(g.allItems, in: ctx, settings: s, fg: sel ? palette.selection : palette.ink, bg: palette.bg)
        }
        Render.draw(junctionItems(conn, s), in: ctx, settings: s, fg: palette.ink, bg: palette.bg)

        // Unconnected pins: small hollow markers (screen only).
        let pr = max(1.6, 3 / zoom)
        ctx.setStrokeColor(palette.openPin)
        ctx.setLineWidth(max(0.6, 1.2 / zoom))
        ctx.setLineDash(phase: 0, lengths: [])
        for p in conn.openPins {
            ctx.strokeEllipse(in: CGRect(x: p.x - pr, y: p.y - pr, width: 2 * pr, height: 2 * pr))
        }

        drawHandles(ctx, m, geos)
        drawToolPreview(ctx, m)
        ctx.restoreGState()

        if case .band(let a, let b, _) = drag {
            let r = CGRect(x: min(a.x, b.x), y: min(a.y, b.y), width: abs(a.x - b.x), height: abs(a.y - b.y))
            let vr = CGRect(origin: toView(r.origin), size: CGSize(width: r.width * zoom, height: r.height * zoom))
            ctx.setFillColor(palette.bandFill)
            ctx.fill(vr)
            ctx.setStrokeColor(palette.bandStroke)
            ctx.setLineWidth(1)
            ctx.stroke(vr.insetBy(dx: 0.5, dy: 0.5))
        }
    }

    private func drawGrid(_ ctx: CGContext, _ dirty: CGRect) {
        var step = grid
        while step * zoom < 7 { step *= 5 }
        let a = toWorld(dirty.origin), b = toWorld(P(dirty.maxX, dirty.maxY))
        let x0 = floor(a.x / step) * step, y0 = floor(a.y / step) * step
        let d: CGFloat = zoom >= 3 ? 1.6 : 1.2
        var minor: [CGRect] = []
        var major: [CGRect] = []
        var y = y0
        while y <= b.y {
            var x = x0
            let majorRow = Int((y / step).rounded()) % 5 == 0
            while x <= b.x {
                let v = toView(P(x, y))
                let r = CGRect(x: v.x.rounded() - d / 2, y: v.y.rounded() - d / 2, width: d, height: d)
                if majorRow && Int((x / step).rounded()) % 5 == 0 { major.append(r) } else { minor.append(r) }
                x += step
            }
            y += step
        }
        ctx.setFillColor(palette.gridDot)
        ctx.fill(minor)
        ctx.setFillColor(palette.gridMajor)
        ctx.fill(major)
    }

    private func handleRect(_ p: CGPoint) -> CGRect {
        let h = 3.5 / zoom
        return CGRect(x: p.x - h, y: p.y - h, width: 2 * h, height: 2 * h)
    }

    private func drawHandles(_ ctx: CGContext, _ m: DocumentModel, _ geos: [UUID: ElementGeometry]) {
        ctx.setLineWidth(1.2 / zoom)
        ctx.setLineDash(phase: 0, lengths: [])
        for w in m.doc.wires where m.selection.contains(w.id) && m.selection.count <= 3 {
            for p in w.points {
                let r = handleRect(p)
                ctx.setFillColor(palette.bg)
                ctx.fill(r)
                ctx.setStrokeColor(palette.selection)
                ctx.stroke(r)
            }
        }
        if let r = resizeHandle(m) {
            let hr = handleRect(r.point)
            ctx.setFillColor(palette.selection)
            ctx.fill(hr)
        }
        // Light frame around selected labels and text so they read as selected.
        ctx.setStrokeColor(palette.frame)
        for e in m.doc.elements where m.selection.contains(e.id) {
            if let lb = geos[e.id]?.labelBounds {
                ctx.setStrokeColor(palette.bandStroke.copy(alpha: 0.35) ?? palette.frame)
                ctx.setLineDash(phase: 0, lengths: [2 / zoom, 2 / zoom])
                ctx.stroke(lb.insetBy(dx: -1.5, dy: -0.5))
                ctx.setLineDash(phase: 0, lengths: [])
            }
        }
    }

    private func drawToolPreview(_ ctx: CGContext, _ m: DocumentModel) {
        let s = m.doc.settings
        switch app.tool {
        case .wire, .diagWire:
            guard let mw = mouseWorld else { return }
            let c = snap(mw, NSApp.currentEvent)
            if let last = draft.last {
                var pts = draft
                pts += leg(from: last, to: c, constrain: NSApp.currentEvent?.modifierFlags.contains(.shift) ?? false)
                let p = CGMutablePath()
                p.addLines(between: pts)
                Render.draw([.stroke(p, width: s.lineWidth, dashed: false)], in: ctx, settings: s, fg: palette.ghost, bg: palette.bg)
            }
            drawCrosshair(ctx, c)
        case .place("frame"):
            if case .frame(let a, let b) = drag, let e = frameElement(a, b) {
                Render.draw(elementGeometry(e, s).allItems, in: ctx, settings: s, fg: palette.ghost, bg: palette.bg)
            } else if let mw = mouseWorld {
                drawCrosshair(ctx, snap(mw, NSApp.currentEvent))
            }
        case .place(let id):
            guard let mw = mouseWorld, let item = Palette.item(id) else { return }
            let c = snap(mw, NSApp.currentEvent)
            let e = item.makeElement(in: m.doc, at: c, rot: app.placeRot, flip: app.placeFlip)
            Render.draw(elementGeometry(e, s).allItems, in: ctx, settings: s, fg: palette.ghost, bg: palette.bg)
        case .select:
            break
        }
    }

    private func drawCrosshair(_ ctx: CGContext, _ c: CGPoint) {
        let r = 5 / zoom
        ctx.setStrokeColor(palette.ghost)
        ctx.setLineWidth(1 / zoom)
        ctx.setLineDash(phase: 0, lengths: [])
        ctx.move(to: P(c.x - r, c.y)); ctx.addLine(to: P(c.x + r, c.y))
        ctx.move(to: P(c.x, c.y - r)); ctx.addLine(to: P(c.x, c.y + r))
        ctx.strokePath()
    }

    // MARK: Hit testing

    private func geometries(_ m: DocumentModel) -> [UUID: ElementGeometry] {
        var g: [UUID: ElementGeometry] = [:]
        for e in m.doc.elements { g[e.id] = elementGeometry(e, m.doc.settings) }
        return g
    }

    private func hitElement(_ w: CGPoint, _ m: DocumentModel) -> UUID? {
        let tol = 3 / zoom
        var best: (UUID, CGFloat)?
        for e in m.doc.elements.reversed() {
            let g = elementGeometry(e, m.doc.settings)
            let r = g.body.insetBy(dx: -tol, dy: -tol)
            guard r.contains(w) else { continue }
            // A dashed box is grabbed by its outline, so the parts inside stay clickable.
            if e.kind == .frame {
                let inner = g.body.insetBy(dx: 2 * tol, dy: 2 * tol)
                if inner.width > 0, inner.height > 0, inner.contains(w) { continue }
                return e.id
            }
            let area = r.width * r.height
            if best == nil || area < best!.1 { best = (e.id, area) }
        }
        return best?.0
    }

    private func hitLabel(_ w: CGPoint, _ m: DocumentModel) -> UUID? {
        for e in m.doc.elements.reversed() {
            if let lb = elementGeometry(e, m.doc.settings).labelBounds, lb.insetBy(dx: -2, dy: -1).contains(w) { return e.id }
        }
        return nil
    }

    private func hitWire(_ w: CGPoint, _ m: DocumentModel) -> (id: UUID, index: Int, dist: CGFloat)? {
        let tol = 5 / zoom
        var best: (UUID, Int, CGFloat)?
        for wire in m.doc.wires.reversed() where wire.points.count >= 2 {
            for i in 0..<(wire.points.count - 1) {
                let d = distanceToSegment(w, wire.points[i], wire.points[i + 1])
                if d <= tol && (best == nil || d < best!.2) { best = (wire.id, i, d) }
            }
        }
        return best.map { ($0.0, $0.1, $0.2) }
    }

    private func hitVertex(_ w: CGPoint, _ m: DocumentModel) -> (UUID, Int)? {
        guard m.selection.count <= 3 else { return nil }
        for wire in m.doc.wires where m.selection.contains(wire.id) {
            for (i, p) in wire.points.enumerated() where handleRect(p).insetBy(dx: -2 / zoom, dy: -2 / zoom).contains(w) {
                return (wire.id, i)
            }
        }
        return nil
    }

    private func resizeHandle(_ m: DocumentModel) -> (id: UUID, point: CGPoint)? {
        guard m.selection.count == 1, let id = m.selection.first, let i = m.doc.elementIndex(id) else { return nil }
        let e = m.doc.elements[i]
        guard e.kind.isResizable else { return nil }
        // A straight current arrow is resized from its head.
        if e.kind == .currentArrow && !e.bent { return (id, P(e.width / 2, 0).applying(e.transform)) }
        if e.kind == .voltageMarker { return (id, P(0, e.height / 2).applying(e.transform)) }
        return (id, P(e.width / 2, e.height / 2).applying(e.transform))
    }

    private func isConnectionPoint(_ p: CGPoint, _ m: DocumentModel) -> Bool {
        for e in m.doc.elements where elementGeometry(e, m.doc.settings).pins.contains(where: { $0.isClose(p) }) { return true }
        for w in m.doc.wires {
            if w.points.contains(where: { $0.isClose(p) }) { return true }
            for i in 0..<max(0, w.points.count - 1) where isInterior(p, w.points[i], w.points[i + 1]) { return true }
        }
        return false
    }

    // MARK: Mouse

    override func mouseMoved(with event: NSEvent) {
        let v = convert(event.locationInWindow, from: nil)
        let w = toWorld(v)
        mouseWorld = w
        let s = snap(w, event)
        if app.cursor != s { app.cursor = s }
        updateCursor()
        if app.tool != .select { needsDisplay = true }
    }

    override func mouseExited(with event: NSEvent) {
        mouseWorld = nil
        app.cursor = nil
        needsDisplay = true
    }

    override func mouseDown(with event: NSEvent) {
        window?.makeFirstResponder(self)
        app.focusHandled = app.focusToken      // a new click cancels any unused focus request
        guard let m = model else { return }
        let v = convert(event.locationInWindow, from: nil)
        let w = toWorld(v)
        mouseWorld = w
        didChange = false

        switch app.tool {
        case .wire, .diagWire:
            wireClick(snap(w, event), event, m)
            return
        case .place("frame"):
            let p = snap(w, event)
            drag = .frame(start: p, current: p)
            needsDisplay = true
            return
        case .place(let id):
            guard let item = Palette.item(id) else { return }
            let e = item.makeElement(in: m.doc, at: snap(w, event), rot: app.placeRot, flip: app.placeFlip)
            m.add(e, select: item.kind == .text)
            if item.kind == .text {
                app.setTool(.select)
                app.focusToken += 1
            }
            needsDisplay = true
            return
        case .select:
            break
        }

        let shift = event.modifierFlags.contains(.shift) || event.modifierFlags.contains(.command)

        if event.clickCount == 2 {
            if let id = hitLabel(w, m) ?? hitElement(w, m) {
                m.select([id])
                app.showInspector = true
                app.focusToken += 1
                return
            }
        }
        if let (wid, idx) = hitVertex(w, m) {
            drag = .vertex(original: m.doc, wire: wid, index: idx, last: m.doc.wires[m.doc.wireIndex(wid)!].points[idx])
            return
        }
        if let rh = resizeHandle(m), handleRect(rh.point).insetBy(dx: -2 / zoom, dy: -2 / zoom).contains(w) {
            drag = .resize(original: m.doc, element: rh.id)
            return
        }
        if let id = hitLabel(w, m) {
            if !m.selection.contains(id) { m.select(shift ? m.selection.union([id]) : [id]) }
            let e = m.doc.elements[m.doc.elementIndex(id)!]
            drag = .label(start: w, original: m.doc, element: id, offset: e.labelOffset)
            return
        }
        let wireHit = hitWire(w, m)
        let elHit = hitElement(w, m)
        // Tiny parts (terminals, dots) sit on wire ends; let them win the click.
        let smallPart = elHit.flatMap { id in m.doc.elementIndex(id) }.map { i -> Bool in
            let b = elementGeometry(m.doc.elements[i], m.doc.settings).body
            return max(b.width, b.height) <= 14
        } ?? false
        if let wh = wireHit, elHit == nil || (wh.dist < 2.5 / zoom && !smallPart) {
            if shift {
                m.select(m.selection.symmetricDifference([wh.id]))
                drag = .none
            } else if m.selection.contains(wh.id) && m.selection.count > 1 {
                drag = .moving(start: w, original: m.doc, ids: m.selection, last: .zero)
            } else {
                m.select([wh.id])
                let geos = geometries(m)
                drag = .segment(start: w, original: m.doc, wire: wh.id, index: wh.index,
                                conn: analyzeConnectivity(m.doc, geos), last: .zero)
            }
            return
        }
        if let id = elHit {
            if shift {
                m.select(m.selection.symmetricDifference([id]))
                drag = m.selection.contains(id) ? .moving(start: w, original: m.doc, ids: m.selection, last: .zero) : .none
            } else {
                if !m.selection.contains(id) { m.select([id]) }
                drag = .moving(start: w, original: m.doc, ids: m.selection, last: .zero)
            }
            return
        }
        if !shift { m.select([]) }
        drag = .band(start: w, current: w, base: m.selection)
        needsDisplay = true
    }

    private func beginChange(_ original: Schematic, _ m: DocumentModel) {
        if !didChange {
            m.pushUndo(original)
            didChange = true
        }
    }

    override func mouseDragged(with event: NSEvent) {
        guard let m = model else { return }
        let w = toWorld(convert(event.locationInWindow, from: nil))
        mouseWorld = w
        switch drag {
        case .none, .pan:
            break
        case .frame(let start, _):
            drag = .frame(start: start, current: snap(w, event))
            needsDisplay = true
        case .moving(let start, let original, let ids, let last):
            let d = snapDelta(w - start, event)
            guard !d.isClose(last) else { return }
            drag = .moving(start: start, original: original, ids: ids, last: d)
            beginChange(original, m)
            m.setDoc(Ops.move(original, ids: ids, by: d))
        case .segment(let start, let original, let wid, let idx, let conn, let last):
            let d = snapDelta(w - start, event)
            guard !d.isClose(last) else { return }
            drag = .segment(start: start, original: original, wire: wid, index: idx, conn: conn, last: d)
            beginChange(original, m)
            m.setDoc(Ops.dragSegment(original, wire: wid, index: idx, by: d, isConnected: { conn.isConnected($0) }))
        case .vertex(let original, let wid, let idx, let last):
            var p = snap(w, event)
            if event.modifierFlags.contains(.shift), let wi = original.wireIndex(wid) {
                let pts = original.wires[wi].points
                let anchor = idx > 0 ? pts[idx - 1] : (pts.count > 1 ? pts[1] : pts[0])
                p = constrain45(from: anchor, to: p)
            }
            guard !p.isClose(last) else { return }
            drag = .vertex(original: original, wire: wid, index: idx, last: p)
            beginChange(original, m)
            m.setDoc(Ops.dragVertex(original, wire: wid, index: idx, to: p))
        case .label(let start, let original, let id, let offset):
            let d = w - start
            var next = original
            guard let i = next.elementIndex(id) else { return }
            next.elements[i].labelOffset = P((offset.x + d.x).rounded(), (offset.y + d.y).rounded())
            beginChange(original, m)
            m.setDoc(next)
        case .resize(let original, let id):
            guard let i = original.elementIndex(id) else { return }
            var next = original
            let e = original.elements[i]
            if e.kind == .frame {
                // Drag the bottom-right corner; the top-left corner stays put.
                let tl = P(e.pos.x - e.width / 2, e.pos.y - e.height / 2)
                let c = snap(w, event)
                let nw = max(2 * grid, c.x - tl.x), nh = max(2 * grid, c.y - tl.y)
                next.elements[i].width = nw
                next.elements[i].height = nh
                next.elements[i].pos = P(tl.x + nw / 2, tl.y + nh / 2)
                guard next != m.doc else { return }
                beginChange(original, m)
                m.setDoc(next)
                return
            }
            let local = w.applying(e.transform.inverted())
            if e.kind == .voltageMarker {
                next.elements[i].height = max(2 * grid, (abs(local.y) * 2 / (2 * grid)).rounded() * 2 * grid)
                guard next != m.doc else { return }
                beginChange(original, m)
                m.setDoc(next)
                return
            }
            next.elements[i].width = max(2 * grid, (abs(local.x) * 2 / (2 * grid)).rounded() * 2 * grid)
            if !(e.kind == .currentArrow && !e.bent) {
                next.elements[i].height = max(2 * grid, (abs(local.y) * 2 / (2 * grid)).rounded() * 2 * grid)
            }
            guard next != m.doc else { return }
            beginChange(original, m)
            m.setDoc(next)
        case .band(let start, _, let base):
            drag = .band(start: start, current: w, base: base)
            let r = CGRect(x: min(start.x, w.x), y: min(start.y, w.y), width: abs(start.x - w.x), height: abs(start.y - w.y))
            var ids = base
            for e in m.doc.elements {
                let b = elementGeometry(e, m.doc.settings).body
                let inside = e.kind == .frame ? r.contains(b) : r.contains(P(b.midX, b.midY))
                if inside { ids.insert(e.id) }
            }
            for wire in m.doc.wires where !wire.points.isEmpty && wire.points.allSatisfy({ r.contains($0) }) {
                ids.insert(wire.id)
            }
            if ids != m.selection { m.select(ids) }
            needsDisplay = true
        }
    }

    override func mouseUp(with event: NSEvent) {
        guard let m = model else { return }
        if case .frame(let a, let b) = drag {
            drag = .none
            var e = frameElement(a, b) ?? Element.make(.frame)
            if frameElement(a, b) == nil { e.pos = a }   // a plain click places a default-size box
            m.mutate { $0.elements.insert(e, at: 0) }
            m.select([e.id])
            app.setTool(.select)
            needsDisplay = true
            return
        }
        if didChange {
            var d = m.doc
            Ops.normalizeWires(&d)
            m.setDoc(d)
        }
        didChange = false
        drag = .none
        needsDisplay = true
    }

    override func rightMouseDown(with event: NSEvent) {
        if !draft.isEmpty {
            finishWire()
            return
        }
        if app.tool != .select {
            app.setTool(.select)
            return
        }
        super.rightMouseDown(with: event)
    }

    override func otherMouseDown(with event: NSEvent) {
        drag = .pan(startView: convert(event.locationInWindow, from: nil), startOffset: offset)
        NSCursor.closedHand.set()
    }

    override func otherMouseDragged(with event: NSEvent) {
        guard case .pan(let sv, let so) = drag else { return }
        let v = convert(event.locationInWindow, from: nil)
        offset = so + (v - sv)
        needsDisplay = true
    }

    override func otherMouseUp(with event: NSEvent) {
        drag = .none
        updateCursor()
    }

    override func scrollWheel(with event: NSEvent) {
        let v = convert(event.locationInWindow, from: nil)
        if event.modifierFlags.contains(.command) || event.modifierFlags.contains(.control) {
            let dy = event.hasPreciseScrollingDeltas ? event.scrollingDeltaY : event.scrollingDeltaY * 8
            zoom(by: exp(dy * 0.01), around: v)
            return
        }
        var dx = event.scrollingDeltaX, dy = event.scrollingDeltaY
        if !event.hasPreciseScrollingDeltas { dx *= 12; dy *= 12 }
        if event.modifierFlags.contains(.shift) && dx == 0 { dx = dy; dy = 0 }
        offset = offset + P(dx, dy)
        if let mw = mouseWorld { mouseWorld = mw + P(-dx, -dy) * (1 / zoom) }
        needsDisplay = true
    }

    override func magnify(with event: NSEvent) {
        zoom(by: 1 + event.magnification, around: convert(event.locationInWindow, from: nil))
    }

    override func menu(for event: NSEvent) -> NSMenu? {
        guard let m = model, app.tool == .select, draft.isEmpty else { return nil }
        let w = toWorld(convert(event.locationInWindow, from: nil))
        if let id = hitLabel(w, m) ?? hitWire(w, m)?.id ?? hitElement(w, m), !m.selection.contains(id) {
            m.select([id])
        }
        let menu = NSMenu()
        if m.selection.isEmpty {
            menu.addItem(ClosureMenuItem("Paste") { m.paste() })
            menu.addItem(ClosureMenuItem("Select All") { m.selectAll() })
            menu.addItem(.separator())
            menu.addItem(ClosureMenuItem("Zoom to Fit") { [weak self] in self?.zoomToFit() })
            return menu
        }
        menu.addItem(ClosureMenuItem("Enclose in Dashed Box      ⌘G") { m.encloseSelection() })
        menu.addItem(.separator())
        menu.addItem(ClosureMenuItem("Rotate        Space") { m.rotateSelection() })
        menu.addItem(ClosureMenuItem("Mirror Horizontally      X") { m.mirrorSelection(horizontal: true) })
        menu.addItem(ClosureMenuItem("Mirror Vertically          Y") { m.mirrorSelection(horizontal: false) })
        let wires = m.selectedWires
        if !wires.isEmpty {
            menu.addItem(.separator())
            let allEnd = wires.allSatisfy(\.arrowEnd), allStart = wires.allSatisfy(\.arrowStart), allDash = wires.allSatisfy(\.dashed)
            menu.addItem(ClosureMenuItem("Arrow at End", state: allEnd) { m.updateSelected(key: "arrowEnd", wires: { $0.arrowEnd = !allEnd }) })
            menu.addItem(ClosureMenuItem("Arrow at Start", state: allStart) { m.updateSelected(key: "arrowStart", wires: { $0.arrowStart = !allStart }) })
            menu.addItem(ClosureMenuItem("Dashed", state: allDash) { m.updateSelected(key: "dashed", wires: { $0.dashed = !allDash }) })
            menu.addItem(ClosureMenuItem("Reverse Direction") { m.updateSelected(key: "reverse", wires: { $0.points.reverse() }) })
        }
        menu.addItem(.separator())
        menu.addItem(ClosureMenuItem("Cut") { m.cutSelection() })
        menu.addItem(ClosureMenuItem("Copy") { m.copySelection() })
        menu.addItem(ClosureMenuItem("Duplicate") { m.duplicate() })
        menu.addItem(ClosureMenuItem("Delete") { m.deleteSelection() })
        menu.addItem(.separator())
        menu.addItem(ClosureMenuItem("Properties…") { [weak self] in
            self?.app.showInspector = true
            self?.app.focusToken += 1
        })
        return menu
    }

    /// The dashed box spanning two corners, or nil when the drag is too small to mean a box.
    private func frameElement(_ a: CGPoint, _ b: CGPoint) -> Element? {
        let w = abs(b.x - a.x), h = abs(b.y - a.y)
        guard w >= 2 * grid, h >= 2 * grid else { return nil }
        var e = Element.make(.frame)
        e.width = w
        e.height = h
        e.pos = P((a.x + b.x) / 2, (a.y + b.y) / 2)
        return e
    }

    // MARK: Wires

    private func constrain45(from a: CGPoint, to b: CGPoint) -> CGPoint {
        let d = b - a
        let ang = atan2(d.y, d.x)
        let q = (ang / (.pi / 4)).rounded() * (.pi / 4)
        let len = d.length
        if abs(cos(q)) < 0.01 { return P(a.x, a.y + (sin(q) > 0 ? 1 : -1) * abs(d.y)) }
        if abs(sin(q)) < 0.01 { return P(a.x + (cos(q) > 0 ? 1 : -1) * abs(d.x), a.y) }
        let k = max(abs(d.x), abs(d.y))
        _ = len
        return P(a.x + (cos(q) > 0 ? k : -k), a.y + (sin(q) > 0 ? k : -k))
    }

    /// The points to add to reach `b` from `a` with the current wire tool.
    private func leg(from a: CGPoint, to b: CGPoint, constrain: Bool) -> [CGPoint] {
        if a.isClose(b) { return [] }
        if app.tool == .diagWire {
            return [constrain ? constrain45(from: a, to: b) : b]
        }
        if abs(a.x - b.x) < 0.01 || abs(a.y - b.y) < 0.01 { return [b] }
        var horizontalFirst: Bool
        if draft.count >= 2 {
            let p = draft[draft.count - 2]
            horizontalFirst = abs(p.x - a.x) < 0.01  // previous leg vertical → turn horizontal
        } else {
            horizontalFirst = abs(b.x - a.x) >= abs(b.y - a.y)
        }
        if bendFlip { horizontalFirst.toggle() }
        let corner = horizontalFirst ? P(b.x, a.y) : P(a.x, b.y)
        return [corner, b]
    }

    private func wireClick(_ p: CGPoint, _ event: NSEvent, _ m: DocumentModel) {
        guard let last = draft.last else {
            draft = [p]
            bendFlip = false
            needsDisplay = true
            return
        }
        let added = leg(from: last, to: p, constrain: event.modifierFlags.contains(.shift))
        draft += added
        let finish = event.clickCount >= 2 || (added.isEmpty && draft.count > 1) || (!added.isEmpty && isConnectionPoint(added.last!, m))
        if finish { finishWire() }
        bendFlip = false
        needsDisplay = true
    }

    func finishWire() {
        defer {
            draft = []
            needsDisplay = true
        }
        guard let m = model else { return }
        let pts = Ops.normalize(draft)
        guard pts.count >= 2 else { return }
        m.addWire(Wire(points: pts))
    }

    // MARK: Keyboard

    override func keyDown(with event: NSEvent) {
        guard let m = model else { return }
        let flags = event.modifierFlags.intersection(.deviceIndependentFlagsMask)
        if flags.contains(.command) || flags.contains(.control) {
            super.keyDown(with: event)
            return
        }
        let step: CGFloat = flags.contains(.shift) ? grid * 5 : (flags.contains(.option) ? grid / 2 : grid)
        switch event.keyCode {
        case 53:  // esc
            if !draft.isEmpty { finishWire() }
            else if app.tool != .select { app.setTool(.select) }
            else { m.select([]) }
            return
        case 51, 117:  // delete
            if draft.count > 1 { draft.removeLast(); needsDisplay = true } else if !draft.isEmpty { draft = [] ; needsDisplay = true }
            else { m.deleteSelection() }
            return
        case 36, 76:  // return
            if !draft.isEmpty { finishWire() } else if !m.selection.isEmpty { app.showInspector = true; app.focusToken += 1 }
            return
        case 123: m.nudge(P(-step, 0)); return
        case 124: m.nudge(P(step, 0)); return
        case 125: m.nudge(P(0, step)); return
        case 126: m.nudge(P(0, -step)); return
        case 49:  // space
            rotateAction()
            return
        default:
            break
        }
        guard let ch = event.charactersIgnoringModifiers?.lowercased().first else { return }
        switch ch {
        case "x": mirrorAction(horizontal: true)
        case "y": mirrorAction(horizontal: false)
        case "w": app.setTool(.wire)
        case "d": app.setTool(.diagWire)
        case "f": zoomToFit()
        default:
            if let item = Palette.item(forKey: ch) { app.setTool(.place(item.id)) } else { super.keyDown(with: event) }
        }
    }

    func rotateAction() {
        if app.tool.isWire {
            bendFlip.toggle()
            needsDisplay = true
        } else if case .place = app.tool {
            app.placeRot = (app.placeRot + 1) % 4
            needsDisplay = true
        } else {
            model?.rotateSelection()
        }
    }

    func mirrorAction(horizontal: Bool) {
        if case .place = app.tool {
            var e = Element(kind: .resistor)
            e.rot = app.placeRot
            e.flip = app.placeFlip
            e.mirrorOrientation(horizontal: horizontal)
            app.placeRot = e.rot
            app.placeFlip = e.flip
            needsDisplay = true
        } else {
            model?.mirrorSelection(horizontal: horizontal)
        }
    }
}
