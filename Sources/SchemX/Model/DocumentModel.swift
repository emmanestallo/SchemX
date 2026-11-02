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
        let ids = Set(doc.elements.map(\.id) + doc.wires.map(\.id))
        selection = selection.intersection(ids)
    }

    // MARK: Selection

    func select(_ ids: Set<UUID>) {
        selection = ids
        revision += 1
    }

    func selectAll() { select(Set(doc.elements.map(\.id) + doc.wires.map(\.id))) }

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
        }
        select([])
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

    // MARK: Clipboard

    func copySelection() {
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
        guard let data = NSPasteboard.general.data(forType: Self.clipType),
              let clip = try? JSONDecoder().decode(Clip.self, from: data) else { return }
        pasteCount += 1
        insert(clip, offset: P(grid * 2, grid * 2) * CGFloat(pasteCount))
    }

    func duplicate() {
        guard !selection.isEmpty else { return }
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
