import AppKit
import Observation

struct Clip: Codable {
    var elements: [Element]
    var wires: [Wire]
}

@MainActor
@Observable
final class DocumentModel: Identifiable {
    let id = UUID()
    var doc: Schematic
    var selection: Set<UUID> = []
    var url: URL?
    var dirty = false
    var revision = 0
    var untitledName: String

    @ObservationIgnored private var undoStack: [Schematic] = []
    @ObservationIgnored private var redoStack: [Schematic] = []
    @ObservationIgnored private var coalesceKey: String?
    @ObservationIgnored private var coalesceTime = Date.distantPast
    @ObservationIgnored var viewZoom: CGFloat = 2
    @ObservationIgnored var viewOffset: CGPoint?
    @ObservationIgnored private var pasteCount = 0

    static let clipType = NSPasteboard.PasteboardType("com.emman.schemx.clip")

    init(doc: Schematic = Schematic(), url: URL? = nil, name: String) {
        self.doc = doc
        self.url = url
        self.untitledName = name
    }

    var title: String { url?.deletingPathExtension().lastPathComponent ?? untitledName }

    // MARK: Undo

    var canUndo: Bool { _ = revision; return !undoStack.isEmpty }
    var canRedo: Bool { _ = revision; return !redoStack.isEmpty }

    /// Records `snapshot` as the state to return to on undo.
    func pushUndo(_ snapshot: Schematic) {
        undoStack.append(snapshot)
        if undoStack.count > 400 { undoStack.removeFirst(undoStack.count - 400) }
        redoStack.removeAll()
        coalesceKey = nil
    }

    /// Applies an edit with undo. Edits sharing a `coalesce` key within a short time form one undo step
    /// (typing in a text field, repeated nudges).
    func mutate(_ coalesce: String? = nil, _ body: (inout Schematic) -> Void) {
        let now = Date()
        let merge = coalesce != nil && coalesce == coalesceKey && now.timeIntervalSince(coalesceTime) < 1.5
        var next = doc
        body(&next)
        guard next != doc else { return }
        if !merge { pushUndo(doc) }
        coalesceKey = coalesce
        coalesceTime = now
        doc = next
        touch()
    }

    /// Replaces the document after an interactive drag (undo was pushed when the drag started).
    func setDoc(_ d: Schematic) {
        doc = d
        touch()
    }

    func touch() {
        revision += 1
        dirty = true
    }

    func undo() {
        guard let last = undoStack.popLast() else { return }
        redoStack.append(doc)
        doc = last
        pruneSelection()
        coalesceKey = nil
        touch()
    }

    func redo() {
        guard let next = redoStack.popLast() else { return }
        undoStack.append(doc)
        doc = next
        pruneSelection()
        coalesceKey = nil
        touch()
    }

    private func pruneSelection() {
        let ids = Set(doc.elements.map(\.id) + doc.wires.map(\.id) + (doc.wave?.allIDs ?? []))
        selection = selection.intersection(ids)
    }

    // MARK: Selection

    func select(_ ids: Set<UUID>) {
        selection = ids
        revision += 1
    }

    func selectAll() { select(Set(doc.elements.map(\.id) + doc.wires.map(\.id) + (doc.wave?.allIDs ?? []))) }

    var selectedElements: [Element] { doc.elements.filter { selection.contains($0.id) } }
    var selectedWires: [Wire] { doc.wires.filter { selection.contains($0.id) } }

    // MARK: Edits

    func add(_ e: Element, select: Bool = true) {
        mutate { $0.elements.append(e) }
        if select { self.select([e.id]) }
    }

    func addWire(_ w: Wire) {
        mutate { doc in
            doc.wires.append(w)
            Ops.normalizeWires(&doc)
        }
    }

    func deleteSelection() {
        guard !selection.isEmpty else { return }
        let ids = selection
        mutate { doc in
            doc.elements.removeAll { ids.contains($0.id) }
            doc.wires.removeAll { ids.contains($0.id) }
            doc.wave?.signals.removeAll { ids.contains($0.id) }
            doc.wave?.cursors.removeAll { ids.contains($0.id) }
            doc.wave?.notes.removeAll { ids.contains($0.id) }
        }
        select([])
    }

    /// Draws a dashed box around the selected parts and selects it.
    func encloseSelection(padding: CGFloat = grid) {
        guard let r = selectionBounds() else { return }
        var e = Element.make(.frame)
        // Extra room at the top for the box's title.
        let head = ceil((doc.settings.fontSize + 8) / grid) * grid
        let x0 = floor((r.minX - padding) / grid) * grid, y0 = floor((r.minY - padding - head) / grid) * grid
        let x1 = ceil((r.maxX + padding) / grid) * grid, y1 = ceil((r.maxY + padding) / grid) * grid
        e.width = x1 - x0
        e.height = y1 - y0
        e.pos = P((x0 + x1) / 2, (y0 + y1) / 2)
        // Behind everything else, so the parts inside stay on top.
        mutate { $0.elements.insert(e, at: 0) }
        select([e.id])
    }

    /// Bounds of the selected parts (with their labels) and wires.
    func selectionBounds() -> CGRect? {
        var r = CGRect.null
        for e in selectedElements {
            let g = elementGeometry(e, doc.settings)
            r = r.union(g.body)
            if let lb = g.labelBounds { r = r.union(lb) }
        }
        for w in selectedWires { r = r.union(itemsBounds(wireItems(w, doc.settings), doc.settings)) }
        return r.isNull ? nil : r
    }

    func rotateSelection() {
        guard !selection.isEmpty else { return }
        let ids = selection
        mutate { doc in
            doc = Ops.rotate(doc, ids: ids)
            Ops.normalizeWires(&doc)
        }
    }

    func mirrorSelection(horizontal: Bool) {
        guard !selection.isEmpty else { return }
        let ids = selection
        mutate { doc in
            doc = Ops.mirror(doc, ids: ids, horizontal: horizontal)
            Ops.normalizeWires(&doc)
        }
    }

    func nudge(_ d: CGPoint) {
        guard !selection.isEmpty else { return }
        let ids = selection
        mutate("nudge") { doc in
            doc = Ops.move(doc, ids: ids, by: d)
            Ops.normalizeWires(&doc)
        }
    }

    func updateElement(_ id: UUID, key: String, _ body: (inout Element) -> Void) {
        mutate("\(id)-\(key)") { doc in
            if let i = doc.elementIndex(id) { body(&doc.elements[i]) }
        }
    }

    func updateWire(_ id: UUID, key: String, _ body: (inout Wire) -> Void) {
        mutate("\(id)-\(key)") { doc in
            if let i = doc.wireIndex(id) { body(&doc.wires[i]) }
        }
    }

    func updateSelected(key: String, elements: (inout Element) -> Void = { _ in }, wires: (inout Wire) -> Void = { _ in }) {
        let ids = selection
        mutate("sel-\(key)") { doc in
            for i in doc.elements.indices where ids.contains(doc.elements[i].id) { elements(&doc.elements[i]) }
            for i in doc.wires.indices where ids.contains(doc.wires[i].id) { wires(&doc.wires[i]) }
        }
    }

    func updateSettings(key: String, _ body: (inout DocSettings) -> Void) {
        mutate("settings-\(key)") { body(&$0.settings) }
    }

    // MARK: Waveform

    /// Applies an edit to the waveform with undo.
    func mutateWave(_ coalesce: String? = nil, _ body: (inout WaveDiagram) -> Void) {
        mutate(coalesce) { doc in
            guard var w = doc.wave else { return }
            body(&w)
            doc.wave = w
        }
    }

    func addSignal(_ kind: SignalKind, configure: (inout WaveSignal) -> Void = { _ in }) {
        guard let w = doc.wave else { return }
        var sig = w.makeSignal(kind)
        configure(&sig)
        // New rows go below the selected one, else at the bottom.
        let after = w.signals.lastIndex { selection.contains($0.id) }
        mutateWave { wave in
            if let after { wave.signals.insert(sig, at: after + 1) } else { wave.signals.append(sig) }
        }
        select([sig.id])
    }

    func moveSignal(_ id: UUID, by step: Int) {
        mutateWave { wave in
            guard let i = wave.signals.firstIndex(where: { $0.id == id }) else { return }
            let j = min(max(0, i + step), wave.signals.count - 1)
            guard i != j else { return }
            let s = wave.signals.remove(at: i)
            wave.signals.insert(s, at: j)
        }
    }

    /// Moves selected cursors (by `dt` ticks) and notes (by `dt` ticks and `dy` units).
    func nudgeWave(dt: Double, dy: CGFloat) {
        let ids = selection
        mutateWave("nudge") { wave in
            for i in wave.cursors.indices where ids.contains(wave.cursors[i].id) {
                wave.cursors[i].t = min(Double(wave.length), max(0, wave.cursors[i].t + dt))
            }
            for i in wave.notes.indices where ids.contains(wave.notes[i].id) {
                let d = P(CGFloat(dt), dy)
                wave.notes[i].a = wave.notes[i].a + d
                wave.notes[i].b = wave.notes[i].b + d
            }
        }
    }

    func duplicateWaveItems() {
        guard let w = doc.wave else { return }
        var newIDs = Set<UUID>()
        mutateWave { w2 in
            for (i, s) in w.signals.enumerated().reversed() where selection.contains(s.id) {
                var c = s
                c.id = UUID()
                newIDs.insert(c.id)
                w2.signals.insert(c, at: i + 1)
            }
            for c in w.cursors where selection.contains(c.id) {
                var n = c
                n.id = UUID()
                n.t = min(Double(w.length), n.t + 1)
                newIDs.insert(n.id)
                w2.cursors.append(n)
            }
            for n in w.notes where selection.contains(n.id) {
                var c = n
                c.id = UUID()
                c.a.y += 10
                c.b.y += 10
                newIDs.insert(c.id)
                w2.notes.append(c)
            }
        }
        select(newIDs)
    }

    // MARK: Clipboard

    func copySelection() {
        if doc.isWave { copyAsImage(); return }
        guard !selection.isEmpty else { return }
        let clip = Clip(elements: selectedElements, wires: selectedWires)
        guard let json = try? JSONEncoder().encode(clip) else { return }
        let images = Exporter.clipboardImages(doc, ids: selection)
        let pb = NSPasteboard.general
        pb.clearContents()
        pb.declareTypes([Self.clipType] + Array(images.keys), owner: nil)
        pb.setData(json, forType: Self.clipType)
        for (t, d) in images { pb.setData(d, forType: t) }
        pasteCount = 0
    }

    func cutSelection() {
        copySelection()
        deleteSelection()
    }

    func paste() {
        guard !doc.isWave, let data = NSPasteboard.general.data(forType: Self.clipType),
              let clip = try? JSONDecoder().decode(Clip.self, from: data) else { return }
        pasteCount += 1
        insert(clip, offset: P(grid * 2, grid * 2) * CGFloat(pasteCount))
    }

    func duplicate() {
        guard !selection.isEmpty else { return }
        if doc.isWave { duplicateWaveItems(); return }
        insert(Clip(elements: selectedElements, wires: selectedWires), offset: P(grid * 2, grid * 2))
    }

    private func insert(_ clip: Clip, offset: CGPoint) {
        var newIDs = Set<UUID>()
        let els = clip.elements.map { e -> Element in
            var e = e
            e.id = UUID()
            e.pos = e.pos + offset
            newIDs.insert(e.id)
            return e
        }
        let ws = clip.wires.map { w -> Wire in
            var w = w
            w.id = UUID()
            w.points = w.points.map { $0 + offset }
            newIDs.insert(w.id)
            return w
        }
        mutate { doc in
            doc.elements += els
            doc.wires += ws
        }
        select(newIDs)
    }

    /// Copies the whole drawing (or the selection) as a picture for other apps.
    func copyAsImage() {
        let ids = selection.isEmpty ? nil : selection
        let images = Exporter.clipboardImages(doc, ids: ids)
        guard !images.isEmpty else { return }
        let pb = NSPasteboard.general
        pb.clearContents()
        pb.declareTypes(Array(images.keys), owner: nil)
        for (t, d) in images { pb.setData(d, forType: t) }
    }

    // MARK: Files

    func encoded() throws -> Data {
        let enc = JSONEncoder()
        enc.outputFormatting = [.prettyPrinted, .sortedKeys]
        return try enc.encode(doc)
    }

    func markSaved(_ url: URL) {
        self.url = url
        dirty = false
        revision += 1
    }
}
