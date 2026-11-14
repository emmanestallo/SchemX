import AppKit
import SwiftUI

@main
struct SchemXApp: App {
    @NSApplicationDelegateAdaptor(AppDelegate.self) private var appDelegate

    // The main window is created by AppDelegate (a SwiftUI `Window` scene does not
    // open when the app is launched by double-clicking a file).
    var body: some Scene {
        Settings {
            ThemedRoot { SettingsView() }
        }
        .commands { AppCommands(model: AppModel.shared) }
    }
}

/// Injects the model and the selected color theme.
struct ThemedRoot<Content: View>: View {
    @ViewBuilder var content: () -> Content
    @AppStorage("themeID") private var themeID = ThemeID.darkModern.rawValue

    var body: some View {
        let theme = (ThemeID(rawValue: themeID) ?? .darkModern).theme
        content()
            .environment(AppModel.shared)
            .environment(\.theme, theme)
            .preferredColorScheme(theme.isDark ? .dark : .light)
    }
}

struct SettingsView: View {
    @AppStorage("themeID") private var themeID = ThemeID.darkModern.rawValue
    @Environment(AppModel.self) private var model

    var body: some View {
        Form {
            Picker("Color theme", selection: $themeID) {
                ForEach(ThemeID.allCases) { Text($0.displayName).tag($0.rawValue) }
            }
            Toggle("Show grid", isOn: Binding(get: { model.showGrid }, set: { model.showGrid = $0 }))
        }
        .formStyle(.grouped)
        .frame(width: 420)
    }
}

/// Sends edit commands to a focused text field when there is one, otherwise to the drawing.
@MainActor
private func textEditor() -> NSTextView? {
    NSApp.keyWindow?.firstResponder as? NSTextView
}

struct AppCommands: Commands {
    let model: AppModel
    @AppStorage("themeID") private var themeID = ThemeID.darkModern.rawValue

    var body: some Commands {
        CommandGroup(replacing: .newItem) {
            Button("New Schematic") { model.newDocument() }
                .keyboardShortcut("n")
            Button("New Waveform") { model.newWaveform() }
                .keyboardShortcut("n", modifiers: [.command, .option])
            Button("Open…") { model.showOpenPanel() }
                .keyboardShortcut("o")
            Menu("Open Recent") {
                ForEach(model.recentFiles, id: \.self) { path in
                    Button((path as NSString).lastPathComponent) { model.open([URL(fileURLWithPath: path)]) }
                }
                Divider()
                Button("Clear Recent") { model.clearRecent() }
            }
            Menu("Open Example") {
                ForEach(Examples.all) { ex in
                    Button(ex.title) { model.openExample(ex) }
                }
            }
            Divider()
            Button("Close Tab") { model.closeActive() }
                .keyboardShortcut("w")
        }
        CommandGroup(replacing: .saveItem) {
            Button("Save") { model.save(model.active) }
                .keyboardShortcut("s")
            Button("Save As…") { model.save(model.active, as: true) }
                .keyboardShortcut("s", modifiers: [.command, .shift])
            Divider()
            Button("Export…") { model.showExport = true }
                .keyboardShortcut("e")
            Button("Copy Drawing as Image") { model.active?.copyAsImage() }
                .keyboardShortcut("c", modifiers: [.command, .shift])
        }
        CommandGroup(replacing: .undoRedo) {
            Button("Undo") {
                if let t = textEditor() { t.undoManager?.undo() } else { model.active?.undo() }
            }
            .keyboardShortcut("z")
            Button("Redo") {
                if let t = textEditor() { t.undoManager?.redo() } else { model.active?.redo() }
            }
            .keyboardShortcut("z", modifiers: [.command, .shift])
        }
        CommandGroup(replacing: .pasteboard) {
            Button("Cut") {
                if let t = textEditor() { t.cut(nil) } else { model.active?.cutSelection() }
            }
            .keyboardShortcut("x")
            Button("Copy") {
                if let t = textEditor() { t.copy(nil) } else { model.active?.copySelection() }
            }
            .keyboardShortcut("c")
            Button("Paste") {
                if let t = textEditor() { t.paste(nil) } else { model.active?.paste() }
            }
            .keyboardShortcut("v")
            Button("Duplicate") { model.active?.duplicate() }
                .keyboardShortcut("d")
            Button("Delete") {
                if textEditor() == nil { model.active?.deleteSelection() }
            }
            Divider()
            Button("Select All") {
                if let t = textEditor() { t.selectAll(nil) } else { model.active?.selectAll() }
            }
            .keyboardShortcut("a")
        }
        CommandMenu("Arrange") {
            Button("Rotate 90°  (Space)") { if model.active?.doc.isWave != true { model.canvas?.rotateAction() } }
                .keyboardShortcut("r")
            Button("Mirror Horizontally  (X)") { if model.active?.doc.isWave != true { model.canvas?.mirrorAction(horizontal: true) } }
            Button("Mirror Vertically  (Y)") { if model.active?.doc.isWave != true { model.canvas?.mirrorAction(horizontal: false) } }
            Divider()
            Button("Enclose in Dashed Box") { model.active?.encloseSelection() }
                .keyboardShortcut("g")
                .disabled(model.active?.selection.isEmpty ?? true)
            Divider()
            Button("Select Tool  (Esc)") { model.setTool(.select) }
            Button("Wire Tool  (W)") { model.setTool(.wire) }
            Button("Diagonal Wire Tool  (D)") { model.setTool(.diagWire) }
        }
        CommandGroup(after: .toolbar) {
            Button("Zoom In") { model.zoomTarget?.zoomStep(1.25) }
                .keyboardShortcut("=")
            Button("Zoom Out") { model.zoomTarget?.zoomStep(0.8) }
                .keyboardShortcut("-")
            Button("Zoom to Fit") { model.zoomTarget?.zoomToFit() }
                .keyboardShortcut("0")
            Button("Actual Size") { model.zoomTarget?.actualSize() }
                .keyboardShortcut("1")
            Divider()
            Toggle("Show Grid", isOn: Binding(get: { model.showGrid }, set: { model.showGrid = $0 }))
                .keyboardShortcut("'")
            Button("Toggle Sidebar") { model.sidebarMode = model.sidebarMode == nil ? .components : nil }
                .keyboardShortcut("b")
            Button("Toggle Properties") { model.showInspector.toggle() }
                .keyboardShortcut("b", modifiers: [.command, .option])
            Picker("Color Theme", selection: $themeID) {
                ForEach(ThemeID.allCases) { Text($0.displayName).tag($0.rawValue) }
            }
            Divider()
        }
    }
}

@MainActor
final class AppDelegate: NSObject, NSApplicationDelegate, NSWindowDelegate {
    private var window: NSWindow?

    func applicationWillFinishLaunching(_ notification: Notification) {
        if CLI.runIfRequested() { exit(0) }
        NSApp.setActivationPolicy(.regular)
    }

    /// Delete / Forward Delete always reach the drawing unless a text field is being edited: if
    /// focus ended up on some other control (or nowhere), the canvas takes it back and deletes.
    private func installDeleteKeyRouting() {
        NSEvent.addLocalMonitorForEvents(matching: .keyDown) { event in
            nonisolated(unsafe) let e = event
            let consumed = MainActor.assumeIsolated { AppDelegate.routeDelete(e) }
            return consumed ? nil : event
        }
    }

    private static func routeDelete(_ event: NSEvent) -> Bool {
        guard event.keyCode == 51 || event.keyCode == 117,
              event.modifierFlags.intersection([.command, .control, .option]).isEmpty,
              let win = event.window, !(win.firstResponder is NSText) else { return false }
        let app = AppModel.shared
        let target: NSView? = app.active?.doc.isWave == true ? app.waveCanvas : app.canvas
        guard let target, target.window === win, win.firstResponder !== target else { return false }
        win.makeFirstResponder(target)
        target.keyDown(with: event)
        return true
    }

    func applicationDidFinishLaunching(_ notification: Notification) {
        var urls: [URL] = []
        var snapshot: String?
        var example: String?
        var args = Array(CommandLine.arguments.dropFirst())
        while !args.isEmpty {
            let a = args.removeFirst()
            if a == "--snapshot", !args.isEmpty { snapshot = args.removeFirst() }
            else if a == "--example", !args.isEmpty { example = args.removeFirst() }
            else if a == "--uitest" || a == "--uitest-wave", !args.isEmpty { _ = args.removeFirst() }
            else if !a.hasPrefix("-"), FileManager.default.fileExists(atPath: a) { urls.append(URL(fileURLWithPath: a)) }
        }
        let app = AppModel.shared
        if app.docs.isEmpty {
            if let example, let ex = Examples.named(example) { app.openExample(ex) }
            else if CommandLine.arguments.contains("--uitest-wave") { app.newWaveform() }
            else if urls.isEmpty { app.newDocument() }
        }
        if !urls.isEmpty { app.open(urls) }
        showMainWindow()
        NSApp.activate()
        installDeleteKeyRouting()

        if let i = CommandLine.arguments.firstIndex(of: "--uitest"), i + 1 < CommandLine.arguments.count {
            let out = CommandLine.arguments[i + 1]
            DispatchQueue.main.asyncAfter(deadline: .now() + 1.5) {
                MainActor.assumeIsolated { UITest.run(snapshot: out) }
            }
            return
        }
        if let i = CommandLine.arguments.firstIndex(of: "--uitest-wave"), i + 1 < CommandLine.arguments.count {
            let out = CommandLine.arguments[i + 1]
            DispatchQueue.main.asyncAfter(deadline: .now() + 1.5) {
                MainActor.assumeIsolated { UITest.runWave(snapshot: out) }
            }
            return
        }
        if let snapshot {
            DispatchQueue.main.asyncAfter(deadline: .now() + 2.5) {
                MainActor.assumeIsolated {
                    Snapshot.write(to: snapshot)
                    NSApp.terminate(nil)
                }
            }
        }
    }

    func showMainWindow() {
        if let window {
            window.makeKeyAndOrderFront(nil)
            return
        }
        let w = NSWindow(
            contentRect: NSRect(x: 0, y: 0, width: 1440, height: 900),
            styleMask: [.titled, .closable, .miniaturizable, .resizable, .fullSizeContentView],
            backing: .buffered, defer: false)
        w.title = "SchemX"
        w.titleVisibility = .hidden
        w.titlebarAppearsTransparent = true
        w.isReleasedWhenClosed = false
        w.minSize = NSSize(width: 900, height: 560)
        w.tabbingMode = .disallowed
        w.contentView = NSHostingView(rootView: ThemedRoot { MainView() })
        w.center()
        w.setFrameAutosaveName("MainWindow")
        w.delegate = self
        w.makeKeyAndOrderFront(nil)
        window = w
    }

    func application(_ application: NSApplication, open urls: [URL]) {
        AppModel.shared.open(urls)
        showMainWindow()
    }

    func applicationShouldHandleReopen(_ sender: NSApplication, hasVisibleWindows flag: Bool) -> Bool {
        if !flag { showMainWindow() }
        return true
    }

    func applicationShouldTerminate(_ sender: NSApplication) -> NSApplication.TerminateReply {
        AppModel.shared.confirmQuit() ? .terminateNow : .terminateCancel
    }

    func windowShouldClose(_ sender: NSWindow) -> Bool {
        NSApp.terminate(nil)
        return false
    }

    func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool { true }
}

/// Developer helper: `SchemX --snapshot out.png [--example id]` renders the window to a PNG.
@MainActor
enum Snapshot {
    static func write(to path: String) {
        guard let window = NSApp.windows.first(where: { $0.isVisible && $0.frame.width > 400 }),
              let view = window.contentView,
              let rep = view.bitmapImageRepForCachingDisplay(in: view.bounds) else {
            FileHandle.standardError.write("snapshot: no window\n".data(using: .utf8)!)
            return
        }
        view.cacheDisplay(in: view.bounds, to: rep)
        try? rep.representation(using: .png, properties: [:])?.write(to: URL(fileURLWithPath: path))
    }
}

/// Headless export: `SchemX --export out.(png|jpg|svg|pdf) [--scale 4] [--outlines] (file.schemx | --example id)`.
/// Also `--save-example id out.schemx`.
enum CLI {
    static func runIfRequested() -> Bool {
        var args = Array(CommandLine.arguments.dropFirst())
        if args.contains("--selftest") { exit(SelfTest.run() ? 0 : 1) }
        if let i = args.firstIndex(of: "--style-sheet"), i + 1 < args.count { StyleSheet.render(to: args[i + 1]); exit(0) }
        if let i = args.firstIndex(of: "--selftest-dump"), i + 1 < args.count { SelfTest.dump(to: args[i + 1]); exit(0) }
        guard args.contains("--export") || args.contains("--save-example") else { return false }
        var out: String?
        var scale: CGFloat = 4
        var outlines = false
        var doc: Schematic?
        var saveExample: (String, String)?
        while !args.isEmpty {
            let a = args.removeFirst()
            switch a {
            case "--export": out = args.isEmpty ? nil : args.removeFirst()
            case "--scale": scale = CGFloat(Double(args.isEmpty ? "4" : args.removeFirst()) ?? 4)
            case "--outlines": outlines = true
            case "--example": doc = Examples.named(args.isEmpty ? "" : args.removeFirst())?.build()
            case "--save-example":
                if args.count >= 2 { saveExample = (args.removeFirst(), args.removeFirst()) }
            default:
                if let data = try? Data(contentsOf: URL(fileURLWithPath: a)) {
                    doc = try? JSONDecoder().decode(Schematic.self, from: data)
                }
            }
        }
        if let (id, path) = saveExample, let ex = Examples.named(id) {
            let enc = JSONEncoder()
            enc.outputFormatting = [.prettyPrinted, .sortedKeys]
            try? enc.encode(ex.build()).write(to: URL(fileURLWithPath: path))
            print("saved \(path)")
        }
        guard let out, let doc else { return saveExample != nil }
        var o = ExportOptions()
        o.format = ExportFormat(rawValue: (out as NSString).pathExtension.lowercased()) ?? .png
        o.scale = scale
        o.outlineText = outlines
        guard let data = Exporter.data(doc, ids: nil, options: o) else {
            FileHandle.standardError.write("export failed\n".data(using: .utf8)!)
            return true
        }
        try? data.write(to: URL(fileURLWithPath: out))
        print("wrote \(out)")
        return true
    }
}
