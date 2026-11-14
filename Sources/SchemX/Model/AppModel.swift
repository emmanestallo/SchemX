import AppKit
import Observation
import UniformTypeIdentifiers

enum SidebarMode: String {
    case components, examples
}

@MainActor
@Observable
final class AppModel {
    static let shared = AppModel()

    var docs: [DocumentModel] = []
    var activeID: UUID?
    var tool: Tool = .select
    var waveTool: WaveTool = .select
    /// Time under the mouse on a waveform canvas, in ticks.
    var waveTime: Double?
    var placeRot = 0
    var placeFlip = false
    var sidebarMode: SidebarMode? = .components
    var showInspector = true
    var showExport = false
    var showGrid: Bool { didSet { UserDefaults.standard.set(showGrid, forKey: "showGrid") } }
    /// Bumped to ask the inspector to focus its main text field.
    var focusToken = 0
    /// Last focus request already acted on, so a stale request can't grab focus later (e.g. when a
    /// band selection briefly holds one part) and leave the canvas without the keyboard.
    @ObservationIgnored var focusHandled = 0
    var cursor: CGPoint?
    var zoom: CGFloat = 2
    var recentFiles: [String]

    @ObservationIgnored weak var canvas: CanvasView?
    @ObservationIgnored weak var waveCanvas: WaveCanvasView?

    /// The canvas zoom commands go to (schematic or waveform).
    var zoomTarget: ZoomableCanvas? { active?.doc.isWave == true ? waveCanvas : canvas }
    @ObservationIgnored private var untitledCounter = 0

    static let fileType = UTType(exportedAs: "com.emman.schemx.schematic", conformingTo: .json)

    private init() {
        recentFiles = UserDefaults.standard.stringArray(forKey: "recentFiles") ?? []
        showGrid = UserDefaults.standard.object(forKey: "showGrid") as? Bool ?? true
    }

    var active: DocumentModel? {
        guard let activeID else { return nil }
        return docs.first { $0.id == activeID }
    }

    // MARK: Tools

    func setTool(_ t: Tool) {
        if tool != t {
            placeRot = 0
            placeFlip = false
        }
        tool = t
        canvas?.toolChanged()
    }

    func setWaveTool(_ t: WaveTool) {
        waveTool = t
        waveCanvas?.toolChanged()
    }

    // MARK: Documents

    @discardableResult
    func newDocument(_ schematic: Schematic = Schematic(), name: String? = nil) -> DocumentModel {
        let title: String
        if let name {
            title = name
        } else {
            untitledCounter += 1
            title = "Untitled-\(untitledCounter)"
        }
        let d = DocumentModel(doc: schematic, name: title)
        docs.append(d)
        activeID = d.id
        return d
    }

    @discardableResult
    func newWaveform() -> DocumentModel {
        untitledCounter += 1
        return newDocument(.waveform(), name: "Waveform-\(untitledCounter)")
    }

    func openExample(_ ex: Example) {
        newDocument(ex.build(), name: ex.title)
    }

    func open(_ urls: [URL]) {
        for raw in urls {
            let url = raw.standardizedFileURL
            if let existing = docs.first(where: { $0.url?.path == url.path }) {
                activeID = existing.id
                continue
            }
            do {
                let data = try Data(contentsOf: url)
                let schematic = try JSONDecoder().decode(Schematic.self, from: data)
                // Replace a pristine untitled tab instead of piling up empty ones.
                if let a = active, a.url == nil, !a.dirty, a.doc.isEmpty {
                    docs.removeAll { $0.id == a.id }
                }
                let d = DocumentModel(doc: schematic, url: url, name: url.lastPathComponent)
                docs.append(d)
                activeID = d.id
                addRecent(url.path)
            } catch {
                alert("Couldn't open \(url.lastPathComponent)", error.localizedDescription)
            }
        }
    }

    func showOpenPanel() {
        let panel = NSOpenPanel()
        panel.allowedContentTypes = [Self.fileType]
        panel.allowsOtherFileTypes = true
        panel.allowsMultipleSelection = true
        if panel.runModal() == .OK { open(panel.urls) }
    }

    @discardableResult
    func save(_ d: DocumentModel?, as forceDialog: Bool = false) -> Bool {
        guard let d else { return false }
        var target = d.url
        if target == nil || forceDialog {
            let panel = NSSavePanel()
            panel.allowedContentTypes = [Self.fileType]
            panel.nameFieldStringValue = d.title + ".schemx"
            guard panel.runModal() == .OK, let u = panel.url else { return false }
            target = u
        }
        guard let target else { return false }
        do {
            try d.encoded().write(to: target, options: .atomic)
            d.markSaved(target)
            addRecent(target.path)
            return true
        } catch {
            alert("Couldn't save", error.localizedDescription)
            return false
        }
    }

    /// Asks about unsaved changes. Returns false if the user cancelled.
    func confirmClose(_ d: DocumentModel) -> Bool {
        guard d.dirty, !d.doc.isEmpty else { return true }
        activeID = d.id
        let a = NSAlert()
        a.messageText = "Save changes to “\(d.title)”?"
        a.informativeText = "Your changes will be lost if you don't save them."
        a.addButton(withTitle: "Save")
        a.addButton(withTitle: "Cancel")
        a.addButton(withTitle: "Don't Save")
        switch a.runModal() {
        case .alertFirstButtonReturn: return save(d)
        case .alertThirdButtonReturn: return true
        default: return false
        }
    }

    func close(_ d: DocumentModel) {
        guard confirmClose(d) else { return }
        guard let i = docs.firstIndex(where: { $0.id == d.id }) else { return }
        docs.remove(at: i)
        if activeID == d.id {
            activeID = docs.isEmpty ? nil : docs[min(i, docs.count - 1)].id
        }
        if docs.isEmpty { newDocument() }
    }

    func closeActive() {
        if let a = active { close(a) }
    }

    func confirmQuit() -> Bool {
        for d in docs where !confirmClose(d) { return false }
        return true
    }

    // MARK: Recent

    func addRecent(_ path: String) {
        recentFiles.removeAll { $0 == path }
        recentFiles.insert(path, at: 0)
        if recentFiles.count > 12 { recentFiles.removeLast(recentFiles.count - 12) }
        UserDefaults.standard.set(recentFiles, forKey: "recentFiles")
    }

    func clearRecent() {
        recentFiles = []
        UserDefaults.standard.set(recentFiles, forKey: "recentFiles")
    }

    // MARK: Export

    func export(options: ExportOptions) {
        guard let d = active else { return }
        let ids: Set<UUID>? = options.selectionOnly && !d.selection.isEmpty ? d.selection : nil
        guard let data = Exporter.data(d.doc, ids: ids, options: options) else {
            alert("Nothing to export", "Draw something first.")
            return
        }
        let panel = NSSavePanel()
        let type: UTType
        switch options.format {
        case .png: type = .png
        case .jpg: type = .jpeg
        case .svg: type = .svg
        case .pdf: type = .pdf
        }
        panel.allowedContentTypes = [type]
        panel.nameFieldStringValue = d.title + "." + options.format.rawValue
        if let dir = UserDefaults.standard.string(forKey: "exportDir") {
            panel.directoryURL = URL(fileURLWithPath: dir)
        }
        guard panel.runModal() == .OK, let url = panel.url else { return }
        do {
            try data.write(to: url, options: .atomic)
            UserDefaults.standard.set(url.deletingLastPathComponent().path, forKey: "exportDir")
            showExport = false
        } catch {
            alert("Couldn't export", error.localizedDescription)
        }
    }

    func alert(_ title: String, _ info: String) {
        let a = NSAlert()
        a.messageText = title
        a.informativeText = info
        a.runModal()
    }
}
