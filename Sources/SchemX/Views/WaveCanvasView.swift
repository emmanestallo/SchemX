import AppKit
import SwiftUI

enum WaveTool: Equatable {
    case select, cursor, text, arrow, dimension

    var title: String {
        switch self {
        case .select: return "Select"
        case .cursor: return "Vertical Cursor"
        case .text: return "Text"
        case .arrow: return "Arrow"
        case .dimension: return "Dimension"
        }
    }

    var hint: String {
        switch self {
        case .select: return "Click cells to toggle levels (⌥ unknown) · drag to paint · drag names to reorder · click analog rows to add points"
        case .cursor: return "Click to place a vertical cursor (⌥ for free placement)"
        case .text: return "Click to place a text note"
        case .arrow: return "Drag from the label end to the point the arrow should touch"
        case .dimension: return "Drag between two times (or levels) to measure them"
        }
    }
}

@MainActor
protocol ZoomableCanvas: AnyObject {
    func zoomStep(_ factor: CGFloat)
    func zoomToFit()
    func actualSize()
}

struct WaveCanvasRepresentable: NSViewRepresentable {
    let doc: DocumentModel
    let revision: Int
    let selection: Set<UUID>
    let palette: CanvasPalette
    let tool: WaveTool

    func makeNSView(context: Context) -> WaveCanvasView {
        let v = WaveCanvasView()
        AppModel.shared.waveCanvas = v
        return v
    }

    static func dismantleNSView(_ v: WaveCanvasView, coordinator: ()) { v.saveViewState() }

    func updateNSView(_ v: WaveCanvasView, context: Context) {
        v.palette = palette
        if v.model !== doc { v.model = doc }
        AppModel.shared.waveCanvas = v
        v.needsDisplay = true
    }
}

final class WaveCanvasView: NSView, ZoomableCanvas {
    enum Drag {
        case none
        case paint(signal: UUID, value: Character, from: Int, original: Schematic)
        case point(signal: UUID, index: Int, original: Schematic)
        case cursor(id: UUID, original: Schematic)
        case note(id: UUID, handle: Int, start: CGPoint, original: Schematic)
        case row(signal: UUID, original: Schematic)
        case create(kind: NoteKind, start: CGPoint, current: CGPoint)
        case pan(startView: CGPoint, startOffset: CGPoint)
    }

    var model: DocumentModel? {
        didSet {
            guard oldValue !== model else { return }
            oldValue?.viewZoom = zoom
            oldValue?.viewOffset = offset
            drag = .none
            activePoint = nil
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
    /// Selected point of a freehand analog signal (signal, index).
    private var activePoint: (UUID, Int)?
    private var tracking: NSTrackingArea?

    override var isFlipped: Bool { true }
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

    // MARK: Coordinates & zoom

    func toWorld(_ v: CGPoint) -> CGPoint { P((v.x - offset.x) / zoom, (v.y - offset.y) / zoom) }
    func toView(_ w: CGPoint) -> CGPoint { P(w.x * zoom + offset.x, w.y * zoom + offset.y) }

    func saveViewState() {
        model?.viewZoom = zoom
        model?.viewOffset = offset
    }

    private func publishZoom() {
        if app.zoom != zoom { app.zoom = zoom }
    }

    func zoomStep(_ factor: CGFloat) { zoom(by: factor) }

    func zoom(by factor: CGFloat, around v: CGPoint? = nil) {
        let c = v ?? P(bounds.midX, bounds.midY)
        let w = toWorld(c)
        zoom = max(0.25, min(16, zoom * factor))
        offset = P(c.x - w.x * zoom, c.y - w.y * zoom)
        publishZoom()
        needsDisplay = true
    }

    func zoomToFit() {
        guard let m = model, let wave = m.doc.wave, bounds.width > 20, bounds.height > 20 else { return }
        let L = WaveLayout(wave, m.doc.settings)
        var b = itemsBounds(WaveRender.items(wave, m.doc.settings), m.doc.settings)
        b = b.union(CGRect(x: L.x0, y: 0, width: L.x1 - L.x0, height: L.bottom))
        let pad: CGFloat = 50
        zoom = min((bounds.width - 2 * pad) / max(b.width, 1), (bounds.height - 2 * pad) / max(b.height, 1))
        zoom = max(0.25, min(4, zoom))
        offset = P(bounds.midX - b.midX * zoom, bounds.midY - b.midY * zoom)
        publishZoom()
        needsDisplay = true
    }

    func actualSize() { zoom(by: 1 / zoom) }

    func toolChanged() {
        window?.makeFirstResponder(self)
        updateCursor()
        needsDisplay = true
    }

    private func updateCursor() {
        if app.waveTool == .select { NSCursor.arrow.set() } else { NSCursor.crosshair.set() }
    }

    private var layout: WaveLayout? {
        guard let m = model, let w = m.doc.wave else { return nil }
        return WaveLayout(w, m.doc.settings)
    }

    // MARK: Snapping

    private func snapT(_ t: Double, _ step: Double, _ event: NSEvent?) -> Double {
        if event?.modifierFlags.contains(.option) ?? false { return (t * 20).rounded() / 20 }
        return (t / step).rounded() * step
    }

    private func notePoint(_ w: CGPoint, _ L: WaveLayout, _ event: NSEvent?) -> CGPoint {
        P(CGFloat(snapT(L.t(w.x), 0.25, event)), (w.y / 2).rounded() * 2)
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
        guard let m = model, let wave = m.doc.wave else { return }
        let s = m.doc.settings
        let L = WaveLayout(wave, s)

        ctx.saveGState()
        ctx.translateBy(x: offset.x, y: offset.y)
        ctx.scaleBy(x: zoom, y: zoom)

        drawBackdrop(ctx, L, m)
        for item in WaveRender.scene(wave, s) {
            let sel = m.selection.contains(item.id)
            Render.draw(item.items, in: ctx, settings: s, fg: sel ? palette.selection : palette.ink, bg: palette.bg)
        }
        drawHandles(ctx, L, m)
        drawPreview(ctx, L, m)
        ctx.restoreGState()
    }

    /// Screen-only aids: tick lines, tick numbers, row highlight, hovered cell.
    private func drawBackdrop(_ ctx: CGContext, _ L: WaveLayout, _ m: DocumentModel) {
        let d = L.d
        let top = L.cursorTop, bottom = max(L.bottom, d.rowHeight)
        for r in L.rows where m.selection.contains(r.id) {
            ctx.setFillColor(palette.bandFill)
            ctx.fill(CGRect(x: 0, y: r.top - 4, width: L.x1 + 4, height: r.height + 8))
        }
        if d.showTicks {
            ctx.setLineWidth(1 / zoom)
            ctx.setLineDash(phase: 0, lengths: [])
            for i in 0...d.length {
                ctx.setStrokeColor(i % 4 == 0 ? palette.gridMajor : palette.gridDot)
                let x = L.x(Double(i))
                ctx.move(to: P(x, top))
                ctx.addLine(to: P(x, bottom + 4))
                ctx.strokePath()
            }
            let numSize = max(6, 9 / zoom)
            for i in stride(from: 0, through: d.length, by: d.tickWidth * zoom < 18 ? 4 : 1) {
                let lay = TextEngine.layout(TextItem(lines: ["\(i)"], anchor: P(L.x(Double(i)), bottom + 6), h: .center, v: .top,
                                                     size: numSize, italic: false), m.doc.settings)
                TextEngine.draw(lay, in: ctx, color: palette.gridMajor)
            }
        }
        // Hovered cell of a digital or bus row.
        if app.waveTool == .select, case .none = drag, let w = mouseWorld, let r = L.row(at: w.y),
           w.x >= L.x0, w.x < L.x1, let sig = L.d.signals.first(where: { $0.id == r.id }),
           sig.kind == .digital || sig.kind == .bus {
            let i = Int(floor(L.t(w.x)))
            ctx.setFillColor(palette.ghost.copy(alpha: 0.12) ?? palette.bandFill)
            ctx.fill(CGRect(x: L.x(Double(i)), y: r.top - 2, width: d.tickWidth, height: r.height + 4))
        }
    }

    private func handleRect(_ p: CGPoint) -> CGRect {
        let h = 3.5 / zoom
        return CGRect(x: p.x - h, y: p.y - h, width: 2 * h, height: 2 * h)
    }

    private func drawHandles(_ ctx: CGContext, _ L: WaveLayout, _ m: DocumentModel) {
        ctx.setLineWidth(1.2 / zoom)
        ctx.setLineDash(phase: 0, lengths: [])
        func handle(_ p: CGPoint, filled: Bool) {
            let r = handleRect(p)
            ctx.setFillColor(filled ? palette.selection : palette.bg)
            ctx.fill(r)
            ctx.setStrokeColor(palette.selection)
            ctx.stroke(r)
        }
        for sig in L.d.signals where m.selection.contains(sig.id) && sig.kind == .analog && sig.shape == .points {
            guard let r = L.row(sig.id) else { continue }
            for (i, p) in sig.points.enumerated() {
                let active = activePoint.map { $0.0 == sig.id && $0.1 == i } ?? false
                handle(P(L.x(p.t), r.y(p.v)), filled: active)
            }
        }
        for n in L.d.notes where m.selection.contains(n.id) && n.kind != .text {
            handle(L.point(n.a), filled: false)
            handle(L.point(n.b), filled: false)
        }
    }

    private func drawPreview(_ ctx: CGContext, _ L: WaveLayout, _ m: DocumentModel) {
        let s = m.doc.settings
        if case .create(let kind, let a, let b) = drag {
            let n = WaveNote(kind: kind, a: a, b: b)
            Render.draw(WaveRender.noteItems(n, L), in: ctx, settings: s, fg: palette.ghost, bg: palette.bg)
            return
        }
        guard let w = mouseWorld, app.waveTool == .cursor else { return }
        let t = snapT(L.t(w.x), 0.5, NSApp.currentEvent)
        Render.draw(WaveRender.cursorItems(WaveCursor(t: t), L), in: ctx, settings: s, fg: palette.ghost, bg: palette.bg)
    }

    // MARK: Hit testing

    private func hitNote(_ w: CGPoint, _ L: WaveLayout) -> UUID? {
        let tol = 4 / zoom
        for n in L.d.notes.reversed() {
            for it in WaveRender.noteItems(n, L) {
                if case .text(let t) = it, TextEngine.layout(t, L.s).bounds.insetBy(dx: -2, dy: -2).contains(w) { return n.id }
            }
            if n.kind != .text, distanceToSegment(w, L.point(n.a), L.point(n.b)) <= tol { return n.id }
        }
        return nil
    }

    private func hitNoteHandle(_ w: CGPoint, _ L: WaveLayout, _ m: DocumentModel) -> (UUID, Int)? {
        for n in L.d.notes where m.selection.contains(n.id) && n.kind != .text {
            if handleRect(L.point(n.b)).insetBy(dx: -2 / zoom, dy: -2 / zoom).contains(w) { return (n.id, 2) }
            if handleRect(L.point(n.a)).insetBy(dx: -2 / zoom, dy: -2 / zoom).contains(w) { return (n.id, 1) }
        }
        return nil
    }

    private func hitCursor(_ w: CGPoint, _ L: WaveLayout) -> UUID? {
        let tol = 4 / zoom
        for c in L.d.cursors.reversed() {
            let x = L.x(c.t)
            if abs(w.x - x) <= tol && w.y >= L.cursorTop - 18 && w.y <= L.cursorBottom + 18 { return c.id }
        }
        return nil
    }

    private func hitPoint(_ w: CGPoint, _ sig: WaveSignal, _ r: WaveRow, _ L: WaveLayout) -> Int? {
        let tol = 5 / zoom
        var best: (Int, CGFloat)?
        for (i, p) in sig.points.enumerated() {
            let d = (P(L.x(p.t), r.y(p.v)) - w).length
            if d <= tol && (best == nil || d < best!.1) { best = (i, d) }
        }
        return best?.0
    }

    // MARK: Mouse

    override func mouseMoved(with event: NSEvent) {
        let w = toWorld(convert(event.locationInWindow, from: nil))
        mouseWorld = w
        if let L = layout {
            let t = (L.t(w.x) * 100).rounded() / 100
            if app.waveTime != t { app.waveTime = t }
        }
        updateCursor()
        needsDisplay = true
    }

    override func mouseExited(with event: NSEvent) {
        mouseWorld = nil
        app.waveTime = nil
        needsDisplay = true
    }

    override func mouseDown(with event: NSEvent) {
        window?.makeFirstResponder(self)
        guard let m = model, let L = layout else { return }
        let w = toWorld(convert(event.locationInWindow, from: nil))
        mouseWorld = w
        didChange = false
        let shift = event.modifierFlags.contains(.shift) || event.modifierFlags.contains(.command)

        switch app.waveTool {
        case .cursor:
            let t = min(Double(L.d.length), max(0, snapT(L.t(w.x), 0.5, event)))
            var c = WaveCursor(t: t, label: "t_\(L.d.cursors.count + 1)")
            if L.d.cursors.contains(where: { $0.label == c.label }) { c.label = "" }
            m.mutateWave { $0.cursors.append(c) }
            m.select([c.id])
            app.setWaveTool(.select)
            return
        case .text:
            let n = WaveNote(kind: .text, a: notePoint(w, L, event), text: "Text")
            m.mutateWave { $0.notes.append(n) }
            m.select([n.id])
            app.setWaveTool(.select)
            app.showInspector = true
            app.focusToken += 1
            return
        case .arrow, .dimension:
            let p = notePoint(w, L, event)
            drag = .create(kind: app.waveTool == .arrow ? .arrow : .dimension, start: p, current: p)
            return
        case .select:
            break
        }

        activePoint = nil
        if event.clickCount == 2, let id = hitNote(w, L) ?? hitCursor(w, L) ?? L.row(at: w.y)?.id {
            m.select([id])
            app.showInspector = true
            app.focusToken += 1
            return
        }
        if let (id, h) = hitNoteHandle(w, L, m) {
            drag = .note(id: id, handle: h, start: w, original: m.doc)
            return
        }
        if let id = hitNote(w, L) {
            m.select(shift ? m.selection.symmetricDifference([id]) : [id])
            drag = .note(id: id, handle: 0, start: w, original: m.doc)
            return
        }
        if let id = hitCursor(w, L) {
            m.select(shift ? m.selection.symmetricDifference([id]) : [id])
            drag = .cursor(id: id, original: m.doc)
            return
        }
        guard let r = L.row(at: w.y), let sig = L.d.signals.first(where: { $0.id == r.id }) else {
            if !shift { m.select([]) }
            needsDisplay = true
            return
        }
        if shift {
            m.select(m.selection.symmetricDifference([sig.id]))
            return
        }
        m.select([sig.id])
        if w.x < L.x0 {
            drag = .row(signal: sig.id, original: m.doc)
            return
        }
        guard w.x < L.x1 + 2 else { return }
        let cell = min(L.d.length - 1, max(0, Int(floor(L.t(w.x)))))
        switch sig.kind {
        case .digital:
            let cur = sig.resolvedStates(L.d.length)[cell]
            let value: Character = event.modifierFlags.contains(.option) ? "x" : (cur == "1" ? "0" : "1")
            let original = m.doc
            drag = .paint(signal: sig.id, value: value, from: cell, original: original)
            m.pushUndo(original)
            didChange = true
            paint(sig.id, value, from: cell, to: cell, original: original, m)
        case .bus:
            let cur = sig.resolvedStates(L.d.length)[cell]
            m.mutateWave { wave in
                guard let i = wave.signals.firstIndex(where: { $0.id == sig.id }) else { return }
                if event.modifierFlags.contains(.option) {
                    wave.signals[i].setBusState(cell, cur == "x" ? "z" : "x", length: wave.length)
                } else {
                    wave.signals[i].setBusStart(cell, cur != "=", length: wave.length)
                }
            }
        case .analog:
            guard sig.shape == .points else { return }
            if let i = hitPoint(w, sig, r, L) {
                activePoint = (sig.id, i)
                drag = .point(signal: sig.id, index: i, original: m.doc)
            } else {
                let p = WavePoint(t: min(Double(L.d.length), max(0, snapT(L.t(w.x), 0.25, event))),
                                  v: snapV(r.v(w.y), event))
                var idx = 0
                m.mutateWave { wave in
                    guard let k = wave.signals.firstIndex(where: { $0.id == sig.id }) else { return }
                    var pts = wave.signals[k].points
                    pts.removeAll { abs($0.t - p.t) < 1e-6 }
                    pts.append(p)
                    pts.sort { $0.t < $1.t }
                    idx = pts.firstIndex(of: p) ?? 0
                    wave.signals[k].points = pts
                }
                activePoint = (sig.id, idx)
                drag = .point(signal: sig.id, index: idx, original: m.doc)
                didChange = true  // adding the point already recorded the undo step
            }
        case .clock:
            break
        }
        needsDisplay = true
    }

    private func snapV(_ v: Double, _ event: NSEvent?) -> Double {
        if event?.modifierFlags.contains(.option) ?? false { return (v * 100).rounded() / 100 }
        return (v * 20).rounded() / 20
    }

    private func paint(_ id: UUID, _ value: Character, from a: Int, to b: Int, original: Schematic, _ m: DocumentModel) {
        var doc = original
        guard var wave = doc.wave, let i = wave.signals.firstIndex(where: { $0.id == id }) else { return }
        for c in min(a, b)...max(a, b) { wave.signals[i].setLevel(c, value, length: wave.length) }
        doc.wave = wave
        m.setDoc(doc)
    }

    private func beginChange(_ original: Schematic, _ m: DocumentModel) {
        if !didChange {
            m.pushUndo(original)
            didChange = true
        }
    }

    override func mouseDragged(with event: NSEvent) {
        guard let m = model, let L = layout else { return }
        let w = toWorld(convert(event.locationInWindow, from: nil))
        mouseWorld = w
        switch drag {
        case .none, .pan:
            break
        case .paint(let id, let value, let from, let original):
            let cell = min(L.d.length - 1, max(0, Int(floor(L.t(w.x)))))
            paint(id, value, from: from, to: cell, original: original, m)
        case .point(let id, let index, let original):
            guard var wave = original.wave, let k = wave.signals.firstIndex(where: { $0.id == id }),
                  index < wave.signals[k].points.count, let r = L.row(id) else { return }
            var pts = wave.signals[k].points
            let lo = index > 0 ? pts[index - 1].t + 0.01 : 0
            let hi = index + 1 < pts.count ? pts[index + 1].t - 0.01 : Double(L.d.length)
            pts[index] = WavePoint(t: min(hi, max(lo, snapT(L.t(w.x), 0.25, event))), v: snapV(r.v(w.y), event))
            wave.signals[k].points = pts
            var next = original
            next.wave = wave
            guard next != m.doc else { return }
            beginChange(original, m)
            m.setDoc(next)
        case .cursor(let id, let original):
            guard var wave = original.wave, let k = wave.cursors.firstIndex(where: { $0.id == id }) else { return }
            wave.cursors[k].t = min(Double(L.d.length), max(0, snapT(L.t(w.x), 0.5, event)))
            var next = original
            next.wave = wave
            guard next != m.doc else { return }
            beginChange(original, m)
            m.setDoc(next)
        case .note(let id, let handle, let start, let original):
            guard var wave = original.wave, let k = wave.notes.firstIndex(where: { $0.id == id }) else { return }
            var n = wave.notes[k]
            if handle == 0 {
                let d0 = L.notePoint(w) - L.notePoint(start)
                let dt = CGFloat(snapT(Double(d0.x), 0.25, event)), dy = (d0.y / 2).rounded() * 2
                n.a = n.a + P(dt, dy)
                n.b = n.b + P(dt, dy)
            } else {
                var p = notePoint(w, L, event)
                let other = handle == 1 ? n.b : n.a
                if n.kind == .dimension {
                    // Dimensions stay horizontal or vertical.
                    let o = L.point(other), q = L.point(p)
                    if abs(q.x - o.x) >= abs(q.y - o.y) { p.y = other.y } else { p.x = other.x }
                }
                if handle == 1 { n.a = p } else { n.b = p }
            }
            wave.notes[k] = n
            var next = original
            next.wave = wave
            guard next != m.doc else { return }
            beginChange(original, m)
            m.setDoc(next)
        case .row(let id, let original):
            guard var wave = original.wave, let from = wave.signals.firstIndex(where: { $0.id == id }) else { return }
            let origL = WaveLayout(wave, original.settings)
            var to = origL.rows.lastIndex { w.y >= $0.top - wave.rowGap / 2 } ?? 0
            to = min(max(0, to), wave.signals.count - 1)
            guard to != from else {
                if m.doc != original { m.setDoc(original) }
                return
            }
            let s = wave.signals.remove(at: from)
            wave.signals.insert(s, at: to)
            var next = original
            next.wave = wave
            guard next != m.doc else { return }
            beginChange(original, m)
            m.setDoc(next)
        case .create(let kind, let a, _):
            var b = notePoint(w, L, event)
            if kind == .dimension {
                let pa = L.point(a), pb = L.point(b)
                if abs(pb.x - pa.x) >= abs(pb.y - pa.y) { b.y = a.y } else { b.x = a.x }
            }
            drag = .create(kind: kind, start: a, current: b)
        }
        needsDisplay = true
    }

    override func mouseUp(with event: NSEvent) {
        guard let m = model, let L = layout else { return }
        if case .create(let kind, let a, let b) = drag {
            var n: WaveNote
            if (L.point(a) - L.point(b)).length < 6 {
                // A plain click: a sensible default size.
                n = kind == .dimension ? WaveNote(kind: .dimension, a: a, b: a + P(2, 0))
                                       : WaveNote(kind: .arrow, a: a + P(1.5, -16), b: a)
            } else {
                n = WaveNote(kind: kind, a: a, b: b)
            }
            n.text = kind == .dimension ? "T" : ""
            m.mutateWave { $0.notes.append(n) }
            m.select([n.id])
            app.setWaveTool(.select)
            app.showInspector = true
            app.focusToken += 1
        }
        didChange = false
        drag = .none
        needsDisplay = true
    }

    override func otherMouseDown(with event: NSEvent) {
        drag = .pan(startView: convert(event.locationInWindow, from: nil), startOffset: offset)
        NSCursor.closedHand.set()
    }

    override func otherMouseDragged(with event: NSEvent) {
        guard case .pan(let sv, let so) = drag else { return }
        offset = so + (convert(event.locationInWindow, from: nil) - sv)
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

    override func rightMouseDown(with event: NSEvent) {
        if app.waveTool != .select {
            app.setWaveTool(.select)
            return
        }
        super.rightMouseDown(with: event)
    }

    // MARK: Context menu

    override func menu(for event: NSEvent) -> NSMenu? {
        guard let m = model, let L = layout, app.waveTool == .select else { return nil }
        let w = toWorld(convert(event.locationInWindow, from: nil))
        let menu = NSMenu()
        if let id = hitNote(w, L) ?? hitCursor(w, L) {
            if !m.selection.contains(id) { m.select([id]) }
        } else if let r = L.row(at: w.y), let sig = L.d.signals.first(where: { $0.id == r.id }) {
            if !m.selection.contains(sig.id) { m.select([sig.id]) }
            let cell = min(L.d.length - 1, max(0, Int(floor(L.t(w.x)))))
            let inCells = w.x >= L.x0 && w.x < L.x1
            if inCells && sig.kind == .digital {
                for (title, c) in [("High (1)", Character("1")), ("Low (0)", "0"), ("Unknown (X)", "x"), ("High-Z (Z)", "z")] {
                    menu.addItem(ClosureMenuItem(title) {
                        m.mutateWave { wave in
                            guard let i = wave.signals.firstIndex(where: { $0.id == sig.id }) else { return }
                            wave.signals[i].setLevel(cell, c, length: wave.length)
                        }
                    })
                }
                menu.addItem(.separator())
            } else if inCells && sig.kind == .bus {
                menu.addItem(ClosureMenuItem("New Value Starts Here") {
                    m.mutateWave { wave in
                        guard let i = wave.signals.firstIndex(where: { $0.id == sig.id }) else { return }
                        wave.signals[i].setBusStart(cell, true, length: wave.length)
                    }
                })
                menu.addItem(ClosureMenuItem("Continue Previous Value") {
                    m.mutateWave { wave in
                        guard let i = wave.signals.firstIndex(where: { $0.id == sig.id }) else { return }
                        wave.signals[i].setBusStart(cell, false, length: wave.length)
                    }
                })
                for (title, c) in [("Unknown (X)", Character("x")), ("High-Z (Z)", "z")] {
                    menu.addItem(ClosureMenuItem(title) {
                        m.mutateWave { wave in
                            guard let i = wave.signals.firstIndex(where: { $0.id == sig.id }) else { return }
                            wave.signals[i].setBusState(cell, c, length: wave.length)
                        }
                    })
                }
                menu.addItem(.separator())
            }
            menu.addItem(ClosureMenuItem("Move Row Up") { m.moveSignal(sig.id, by: -1) })
            menu.addItem(ClosureMenuItem("Move Row Down") { m.moveSignal(sig.id, by: 1) })
            menu.addItem(.separator())
        } else {
            m.select([])
        }
        let t = min(Double(L.d.length), max(0, snapT(L.t(w.x), 0.5, nil)))
        menu.addItem(ClosureMenuItem("Add Vertical Cursor Here") {
            let c = WaveCursor(t: t, label: "t_\(L.d.cursors.count + 1)")
            m.mutateWave { $0.cursors.append(c) }
            m.select([c.id])
        })
        let add = NSMenu()
        for k in SignalKind.allCases {
            add.addItem(ClosureMenuItem(k.title) { m.addSignal(k) })
        }
        let addItem = NSMenuItem(title: "Add Signal", action: nil, keyEquivalent: "")
        addItem.submenu = add
        menu.addItem(addItem)
        if !m.selection.isEmpty {
            menu.addItem(.separator())
            menu.addItem(ClosureMenuItem("Duplicate") { m.duplicate() })
            menu.addItem(ClosureMenuItem("Delete") { m.deleteSelection() })
            menu.addItem(ClosureMenuItem("Properties…") { [weak self] in
                self?.app.showInspector = true
                self?.app.focusToken += 1
            })
        }
        return menu
    }

    // MARK: Keyboard

    override func keyDown(with event: NSEvent) {
        guard let m = model else { return }
        let flags = event.modifierFlags.intersection(.deviceIndependentFlagsMask)
        if flags.contains(.command) || flags.contains(.control) {
            super.keyDown(with: event)
            return
        }
        let big = flags.contains(.shift), fine = flags.contains(.option)
        switch event.keyCode {
        case 53:  // esc
            if case .create = drag { drag = .none; needsDisplay = true }
            else if app.waveTool != .select { app.setWaveTool(.select) }
            else if activePoint != nil { activePoint = nil; needsDisplay = true }
            else { m.select([]) }
            return
        case 51, 117:  // delete
            if let (id, i) = activePoint {
                m.mutateWave { wave in
                    guard let k = wave.signals.firstIndex(where: { $0.id == id }), i < wave.signals[k].points.count else { return }
                    wave.signals[k].points.remove(at: i)
                }
                activePoint = nil
            } else {
                m.deleteSelection()
            }
            return
        case 36, 76:
            if !m.selection.isEmpty { app.showInspector = true; app.focusToken += 1 }
            return
        case 123, 124:
            let dt = (fine ? 0.05 : (big ? 2 : 0.5)) * (event.keyCode == 123 ? -1 : 1)
            m.nudgeWave(dt: dt, dy: 0)
            return
        case 125, 126:
            let up = event.keyCode == 126
            if let id = m.selection.first, m.selection.count == 1, m.doc.wave?.signals.contains(where: { $0.id == id }) == true {
                m.moveSignal(id, by: up ? -1 : 1)
            } else {
                m.nudgeWave(dt: 0, dy: (fine ? 1 : (big ? 10 : 2)) * (up ? -1 : 1))
            }
            return
        default:
            break
        }
        guard let ch = event.charactersIgnoringModifiers?.lowercased().first else { return }
        switch ch {
        case "c": app.setWaveTool(.cursor)
        case "t": app.setWaveTool(.text)
        case "a": app.setWaveTool(.arrow)
        case "d": app.setWaveTool(.dimension)
        case "f": zoomToFit()
        case "1": m.addSignal(.clock)
        case "2": m.addSignal(.digital)
        case "3": m.addSignal(.bus)
        case "4": m.addSignal(.analog)
        default: super.keyDown(with: event)
        }
    }
}
