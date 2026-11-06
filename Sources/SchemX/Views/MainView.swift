import AppKit
import SwiftUI
import UniformTypeIdentifiers

struct MainView: View {
    @Environment(AppModel.self) private var app
    @Environment(\.theme) private var theme
    @AppStorage("sidebarWidth") private var sidebarWidth: Double = 250
    @AppStorage("inspectorWidth") private var inspectorWidth: Double = 280

    var body: some View {
        VStack(spacing: 0) {
            TitleBar()
            HStack(spacing: 0) {
                ActivityBar()
                if app.sidebarMode != nil {
                    SidebarView()
                        .frame(width: sidebarWidth)
                    ResizeDivider(color: theme.border) { dx in
                        sidebarWidth = min(max(sidebarWidth + dx, 190), 480)
                    }
                }
                EditorArea()
                if app.showInspector {
                    ResizeDivider(color: theme.border) { dx in
                        inspectorWidth = min(max(inspectorWidth - dx, 220), 480)
                    }
                    InspectorView()
                        .frame(width: inspectorWidth)
                }
            }
            StatusBar()
        }
        .background(theme.editor)
        .ignoresSafeArea()
        .sheet(isPresented: Binding(get: { app.showExport }, set: { app.showExport = $0 })) {
            ExportSheet()
                .environment(app)
                .environment(\.theme, theme)
        }
        .onDrop(of: [.fileURL], isTargeted: nil) { providers in
            for p in providers {
                _ = p.loadObject(ofClass: URL.self) { url, _ in
                    guard let url, url.pathExtension.lowercased() == "schemx" else { return }
                    DispatchQueue.main.async { MainActor.assumeIsolated { AppModel.shared.open([url]) } }
                }
            }
            return true
        }
    }
}

// MARK: - Title bar

struct TitleBar: View {
    @Environment(AppModel.self) private var app
    @Environment(\.theme) private var theme

    var body: some View {
        ZStack {
            theme.titleBar
            Text(app.active.map { "\($0.title)\($0.dirty ? " ●" : "") — SchemX" } ?? "SchemX")
                .font(.system(size: 12))
                .foregroundStyle(theme.titleFG)
            HStack(spacing: 2) {
                Spacer()
                TitleButton(icon: "arrow.uturn.backward", help: "Undo (⌘Z)") { app.active?.undo() }
                    .disabled(!(app.active?.canUndo ?? false))
                TitleButton(icon: "arrow.uturn.forward", help: "Redo (⇧⌘Z)") { app.active?.redo() }
                    .disabled(!(app.active?.canRedo ?? false))
                Rectangle().fill(theme.border).frame(width: 1, height: 16).padding(.horizontal, 4)
                TitleButton(icon: "arrow.up.left.and.down.right.magnifyingglass", help: "Zoom to Fit (⌘0)") { app.zoomTarget?.zoomToFit() }
                TitleButton(icon: "doc.on.clipboard", help: "Copy as Image (⇧⌘C)") { app.active?.copyAsImage() }
                TitleButton(icon: "square.and.arrow.up", help: "Export PNG / JPG / SVG / PDF (⌘E)") { app.showExport = true }
                Rectangle().fill(theme.border).frame(width: 1, height: 16).padding(.horizontal, 4)
                TitleButton(icon: app.sidebarMode == nil ? "sidebar.left" : "sidebar.squares.left", help: "Toggle Sidebar (⌘B)") {
                    app.sidebarMode = app.sidebarMode == nil ? .components : nil
                }
                TitleButton(icon: app.showInspector ? "sidebar.squares.right" : "sidebar.right", help: "Toggle Properties (⌥⌘B)") {
                    app.showInspector.toggle()
                }
            }
            .padding(.trailing, 8)
        }
        .frame(height: 35)
        .overlay(alignment: .bottom) { Rectangle().fill(theme.border).frame(height: 1) }
        .gesture(WindowDragGesture())
        .simultaneousGesture(TapGesture(count: 2).onEnded { NSApp.keyWindow?.zoom(nil) })
    }
}

struct TitleButton: View {
    let icon: String
    let help: String
    let action: () -> Void
    @Environment(\.theme) private var theme
    @Environment(\.isEnabled) private var enabled
    @ViewState private var hovering = false

    var body: some View {
        Button(action: action) {
            Image(systemName: icon)
                .font(.system(size: 13))
                .foregroundStyle(theme.titleFG.opacity(enabled ? 1 : 0.35))
                .frame(width: 26, height: 24)
                .background(RoundedRectangle(cornerRadius: 5).fill(hovering && enabled ? theme.listHover : .clear))
                .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .onHover { hovering = $0 }
        .help(help)
    }
}

// MARK: - Activity bar

struct ActivityBar: View {
    @Environment(AppModel.self) private var app
    @Environment(\.theme) private var theme
    @AppStorage("themeID") private var themeID = ThemeID.darkModern.rawValue

    var body: some View {
        VStack(spacing: 0) {
            item(.components, icon: "square.grid.2x2", help: "Components")
            item(.examples, icon: "book.closed", help: "Examples")
            Spacer()
            Menu {
                Picker("Color Theme", selection: $themeID) {
                    ForEach(ThemeID.allCases) { Text($0.displayName).tag($0.rawValue) }
                }
                .pickerStyle(.inline)
                Divider()
                Toggle("Show Grid", isOn: Binding(get: { app.showGrid }, set: { app.showGrid = $0 }))
            } label: {
                Image(systemName: "gearshape")
                    .font(.system(size: 20, weight: .light))
                    .foregroundStyle(theme.activityInactiveFG)
                    .frame(width: 48, height: 48)
            }
            .menuStyle(.button)
            .buttonStyle(.plain)
            .menuIndicator(.hidden)
            .frame(width: 48, height: 48)
            .help("Settings")
            .padding(.bottom, 6)
        }
        .frame(width: 48)
        .background(theme.activityBar)
        .overlay(alignment: .trailing) { Rectangle().fill(theme.border).frame(width: 1) }
    }

    private func item(_ mode: SidebarMode, icon: String, help: String) -> some View {
        let active = app.sidebarMode == mode
        return Button {
            app.sidebarMode = active ? nil : mode
        } label: {
            Image(systemName: icon)
                .font(.system(size: 21, weight: .light))
                .foregroundStyle(active ? theme.activityFG : theme.activityInactiveFG)
                .frame(width: 48, height: 48)
                .overlay(alignment: .leading) {
                    if active { Rectangle().fill(theme.activityActiveBorder).frame(width: 2) }
                }
                .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .help(help)
    }
}

// MARK: - Sidebar

struct SidebarView: View {
    @Environment(AppModel.self) private var app
    @Environment(\.theme) private var theme

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            Text(app.sidebarMode == .examples ? "EXAMPLES" : (app.active?.doc.isWave == true ? "WAVEFORM" : "COMPONENTS"))
                .font(.system(size: 11))
                .foregroundStyle(theme.sidebarFG)
                .padding(.horizontal, 20)
                .frame(height: 35)
            ScrollView {
                VStack(alignment: .leading, spacing: 0) {
                    if app.sidebarMode == .examples {
                        ExamplesList()
                    } else if let d = app.active, d.doc.isWave {
                        WavePalette(doc: d)
                    } else {
                        ComponentPalette()
                    }
                }
                .padding(.bottom, 12)
            }
            .scrollIndicators(.automatic)
        }
        .background(theme.sidebar)
    }
}

struct SectionHeader: View {
    let title: String
    @Binding var expanded: Bool
    @Environment(\.theme) private var theme

    var body: some View {
        Button {
            expanded.toggle()
        } label: {
            HStack(spacing: 4) {
                Image(systemName: expanded ? "chevron.down" : "chevron.right")
                    .font(.system(size: 10, weight: .semibold))
                    .frame(width: 12)
                Text(title.uppercased())
                    .font(UI.sectionFont)
                Spacer()
            }
            .foregroundStyle(theme.sectionFG)
            .padding(.horizontal, 6)
            .frame(height: 24)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
    }
}

struct ComponentPalette: View {
    @Environment(AppModel.self) private var app
    @Environment(\.theme) private var theme
    @AppStorage("collapsedSections") private var collapsedRaw = ""

    private var collapsed: Set<String> { Set(collapsedRaw.split(separator: "|").map(String.init)) }

    private func binding(_ title: String) -> Binding<Bool> {
        Binding(get: { !collapsed.contains(title) }, set: { open in
            var c = collapsed
            if open { c.remove(title) } else { c.insert(title) }
            collapsedRaw = c.sorted().joined(separator: "|")
        })
    }

    var body: some View {
        SectionHeader(title: "Tools", expanded: binding("Tools"))
        if binding("Tools").wrappedValue {
            PaletteRow(title: "Select", key: "Esc", selected: app.tool == .select) {
                Image(systemName: "cursorarrow").font(.system(size: 15))
            } action: { app.setTool(.select) }
            PaletteRow(title: "Wire", key: "W", selected: app.tool == .wire) {
                WireIcon(diagonal: false)
            } action: { app.setTool(.wire) }
            PaletteRow(title: "Diagonal Wire", key: "D", selected: app.tool == .diagWire) {
                WireIcon(diagonal: true)
            } action: { app.setTool(.diagWire) }
        }
        ForEach(Palette.sections) { section in
            SectionHeader(title: section.title, expanded: binding(section.title))
            if binding(section.title).wrappedValue {
                ForEach(section.items) { item in
                    PaletteRow(title: item.title, key: item.key.map { String($0).uppercased() },
                               selected: app.tool == .place(item.id)) {
                        SymbolIcon(item: item)
                    } action: {
                        app.setTool(app.tool == .place(item.id) ? .select : .place(item.id))
                    }
                }
            }
        }
    }
}

struct PaletteRow<Icon: View>: View {
    let title: String
    let key: String?
    let selected: Bool
    @ViewBuilder let icon: () -> Icon
    let action: () -> Void
    @Environment(\.theme) private var theme
    @ViewState private var hovering = false

    var body: some View {
        Button(action: action) {
            HStack(spacing: 10) {
                icon()
                    .frame(width: 30, height: 30)
                    .foregroundStyle(theme.fg)
                Text(title)
                    .font(UI.uiFont)
                    .foregroundStyle(selected ? theme.tabActiveFG : theme.sidebarFG)
                    .lineLimit(1)
                Spacer(minLength: 4)
                if let key {
                    Text(key)
                        .font(.system(size: 10, design: .monospaced))
                        .foregroundStyle(theme.dimFG)
                        .padding(.horizontal, 5)
                        .padding(.vertical, 1)
                        .background(RoundedRectangle(cornerRadius: 3).strokeBorder(theme.inputBorder))
                }
            }
            .padding(.leading, 18)
            .padding(.trailing, 12)
            .frame(height: 34)
            .background(selected ? theme.listActiveSelection : (hovering ? theme.listHover : .clear))
            .overlay(alignment: .leading) {
                if selected { Rectangle().fill(theme.focusBorder).frame(width: 1) }
            }
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .onHover { hovering = $0 }
    }
}

/// Renders the actual symbol, scaled to fit.
struct SymbolIcon: View {
    let item: PaletteItem
    @Environment(\.theme) private var theme
    @Environment(AppModel.self) private var app

    var body: some View {
        // Icons follow the active drawing's symbol styles.
        let styles = app.active?.doc.settings ?? DocSettings()
        Canvas { ctx, size in
            var host = Schematic()
            host.settings = styles
            var e = item.makeElement(in: host, at: .zero)
            e.showName = false
            if e.kind == .text { e.text = "Ab" }
            if e.kind == .block { e.text = "H" }
            var s = styles
            let b0 = elementGeometry(e, s).body
            let scale = min((size.width - 2) / max(b0.width, 1), (size.height - 2) / max(b0.height, 1), 0.62)
            s.lineWidth = 1.25 / scale
            s.fontSize = 13 / scale
            let g = elementGeometry(e, s)
            let b = g.body
            let fg = NSColor(theme.fg).cgColor
            let bg = NSColor(theme.sidebar).cgColor
            ctx.withCGContext { cg in
                cg.translateBy(x: size.width / 2, y: size.height / 2)
                cg.scaleBy(x: scale, y: scale)
                cg.translateBy(x: -b.midX, y: -b.midY)
                Render.draw(g.items, in: cg, settings: s, fg: fg, bg: bg)
            }
        }
    }
}

struct WireIcon: View {
    let diagonal: Bool
    @Environment(\.theme) private var theme

    var body: some View {
        Canvas { ctx, size in
            var p = Path()
            if diagonal {
                p.move(to: CGPoint(x: 6, y: size.height - 7))
                p.addLine(to: CGPoint(x: size.width - 6, y: 7))
            } else {
                p.move(to: CGPoint(x: 5, y: size.height - 8))
                p.addLine(to: CGPoint(x: size.width / 2, y: size.height - 8))
                p.addLine(to: CGPoint(x: size.width / 2, y: 8))
                p.addLine(to: CGPoint(x: size.width - 5, y: 8))
            }
            ctx.stroke(p, with: .color(theme.fg), style: StrokeStyle(lineWidth: 1.4, lineCap: .round, lineJoin: .miter))
            for pt in [CGPoint(x: diagonal ? 6 : 5, y: size.height - (diagonal ? 7 : 8)),
                       CGPoint(x: size.width - (diagonal ? 6 : 5), y: diagonal ? 7 : 8)] {
                ctx.fill(Path(ellipseIn: CGRect(x: pt.x - 2, y: pt.y - 2, width: 4, height: 4)), with: .color(theme.fg))
            }
        }
    }
}

struct ExamplesList: View {
    @Environment(AppModel.self) private var app
    @Environment(\.theme) private var theme

    var body: some View {
        ForEach(Examples.all) { ex in
            ExampleRow(example: ex) { app.openExample(ex) }
        }
        Text("Each example opens in a new tab. Use them as starting points.")
            .font(UI.smallFont)
            .foregroundStyle(theme.dimFG)
            .padding(.horizontal, 20)
            .padding(.top, 10)
    }
}

struct ExampleRow: View {
    let example: Example
    let action: () -> Void
    @Environment(\.theme) private var theme
    @ViewState private var hovering = false

    var body: some View {
        Button(action: action) {
            HStack(spacing: 10) {
                Image(systemName: "doc.richtext")
                    .font(.system(size: 14))
                    .foregroundStyle(theme.dimFG)
                    .frame(width: 18)
                VStack(alignment: .leading, spacing: 1) {
                    Text(example.title).font(UI.uiFont).foregroundStyle(theme.sidebarFG)
                    Text(example.subtitle).font(UI.smallFont).foregroundStyle(theme.dimFG)
                }
                Spacer()
            }
            .padding(.horizontal, 18)
            .frame(height: 42)
            .background(hovering ? theme.listHover : .clear)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .onHover { hovering = $0 }
    }
}

// MARK: - Editor

struct EditorArea: View {
    @Environment(AppModel.self) private var app
    @Environment(\.theme) private var theme

    var body: some View {
        VStack(spacing: 0) {
            TabBar()
            if let doc = app.active, doc.doc.isWave {
                WaveCanvasHost(doc: doc)
            } else if let doc = app.active {
                CanvasHost(doc: doc)
            } else {
                theme.editor
            }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
    }
}

struct CanvasHost: View {
    let doc: DocumentModel
    @Environment(AppModel.self) private var app
    @Environment(\.theme) private var theme

    var body: some View {
        CanvasRepresentable(doc: doc, revision: doc.revision, selection: doc.selection,
                            palette: theme.canvas, tool: app.tool, showGrid: app.showGrid)
            .overlay {
                if doc.doc.isEmpty && app.tool == .select {
                    VStack(spacing: 8) {
                        Text("Pick a component on the left, or press its key")
                            .font(.system(size: 14))
                        Text("N  NMOS · P  PMOS · R  resistor · C  capacitor · L  inductor · W  wire")
                            .font(.system(size: 12, design: .monospaced))
                    }
                    .foregroundStyle(theme.dimFG)
                    .allowsHitTesting(false)
                }
            }
    }
}

struct TabBar: View {
    @Environment(AppModel.self) private var app
    @Environment(\.theme) private var theme

    var body: some View {
        HStack(spacing: 0) {
            ScrollView(.horizontal, showsIndicators: false) {
                HStack(spacing: 0) {
                    ForEach(app.docs) { d in
                        TabItem(doc: d, active: d.id == app.activeID)
                    }
                }
            }
            Button {
                app.newDocument()
            } label: {
                Image(systemName: "plus")
                    .font(.system(size: 12))
                    .foregroundStyle(theme.dimFG)
                    .frame(width: 32, height: 35)
                    .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .help("New Schematic (⌘N)")
            Button {
                app.newWaveform()
            } label: {
                Image(systemName: "waveform.path")
                    .font(.system(size: 12))
                    .foregroundStyle(theme.dimFG)
                    .frame(width: 32, height: 35)
                    .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .help("New Waveform (⌥⌘N)")
            Spacer(minLength: 0)
        }
        .frame(height: 35)
        .background(theme.tabBar)
        .overlay(alignment: .bottom) { Rectangle().fill(theme.border).frame(height: 1) }
    }
}

struct TabItem: View {
    let doc: DocumentModel
    let active: Bool
    @Environment(AppModel.self) private var app
    @Environment(\.theme) private var theme
    @ViewState private var hovering = false

    var body: some View {
        HStack(spacing: 6) {
            Image(systemName: doc.doc.isWave ? "waveform.path" : "point.3.connected.trianglepath.dotted")
                .font(.system(size: 11))
                .foregroundStyle(Color(hex: doc.doc.isWave ? 0x89D185 : 0x75BEFF))
            Text(doc.title)
                .font(.system(size: 13))
                .foregroundStyle(active ? theme.tabActiveFG : theme.tabInactiveFG)
                .lineLimit(1)
            ZStack {
                if hovering || (active && !doc.dirty) {
                    Button { app.close(doc) } label: {
                        Image(systemName: "xmark")
                            .font(.system(size: 10, weight: .semibold))
                            .foregroundStyle(theme.fg)
                            .frame(width: 18, height: 18)
                            .contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)
                } else if doc.dirty {
                    Circle().fill(theme.fg).frame(width: 8, height: 8)
                }
            }
            .frame(width: 18, height: 18)
        }
        .padding(.leading, 12)
        .padding(.trailing, 6)
        .frame(height: 35)
        .background(active ? theme.tabActive : theme.tabInactive)
        .overlay(alignment: .top) {
            if active { Rectangle().fill(theme.tabActiveBorder).frame(height: 1) }
        }
        .overlay(alignment: .trailing) { Rectangle().fill(theme.border).frame(width: 1) }
        .contentShape(Rectangle())
        .onTapGesture { app.activeID = doc.id }
        .onHover { hovering = $0 }
    }
}

// MARK: - Status bar

struct StatusBar: View {
    @Environment(AppModel.self) private var app
    @Environment(\.theme) private var theme

    private var isWave: Bool { app.active?.doc.isWave == true }

    private var hint: String {
        if isWave { return app.waveTool.hint }
        switch app.tool {
        case .select: return "Drag to move · drag a wire segment to reposition it · Space rotate · X/Y mirror"
        case .wire: return "Click to add bends · double-click, Esc or click a pin to finish · Space flips the bend"
        case .diagWire: return "Click to add points · Shift snaps to 45° · double-click or Esc to finish"
        case .place("frame"): return "Drag to draw a dashed box around parts · click for a default size · ⌘G encloses the selection"
        case .place: return "Click to place · Space rotate · X/Y mirror · Esc done"
        }
    }

    var body: some View {
        HStack(spacing: 0) {
            HStack(spacing: 5) {
                Image(systemName: isWave ? "waveform.path" : "point.3.connected.trianglepath.dotted").font(.system(size: 11))
                Text(isWave ? app.waveTool.title : app.tool.title)
            }
            .padding(.horizontal, 10)
            .frame(maxHeight: .infinity)
            .background(theme.statusAccent)
            .foregroundStyle(theme.statusAccentFG)
            if let d = app.active, !d.selection.isEmpty {
                Text("\(d.selection.count) selected").padding(.horizontal, 10)
            }
            Text(hint)
                .foregroundStyle(theme.statusFG.opacity(0.75))
                .padding(.horizontal, 10)
                .lineLimit(1)
            Spacer(minLength: 8)
            if isWave {
                if let t = app.waveTime { Text(String(format: "t %.2f", t)).padding(.horizontal, 10) }
            } else if let c = app.cursor {
                Text("X \(Int(c.x))   Y \(Int(c.y))").padding(.horizontal, 10)
            }
            Text("\(Int((app.zoom * 100).rounded()))%")
                .padding(.horizontal, 10)
                .help("Zoom (100% = actual size in exported files)")
            if !isWave { Text("Grid \(Int(grid))").padding(.horizontal, 10) }
        }
        .font(.system(size: 12))
        .foregroundStyle(theme.statusFG)
        .frame(height: 22)
        .background(theme.statusBar)
        .overlay(alignment: .top) { Rectangle().fill(theme.border).frame(height: 1) }
    }
}

// MARK: - Helpers

struct ResizeDivider: View {
    let color: Color
    let onDrag: (CGFloat) -> Void
    @ViewState private var last: CGFloat = 0

    var body: some View {
        Rectangle()
            .fill(color)
            .frame(width: 1)
            .overlay {
                Color.clear
                    .frame(width: 7)
                    .contentShape(Rectangle())
                    .onHover { inside in
                        if inside { NSCursor.resizeLeftRight.push() } else { NSCursor.pop() }
                    }
                    .gesture(
                        DragGesture(minimumDistance: 1, coordinateSpace: .global)
                            .onChanged { v in
                                onDrag(v.translation.width - last)
                                last = v.translation.width
                            }
                            .onEnded { _ in last = 0 }
                    )
            }
            .zIndex(1)
    }
}
