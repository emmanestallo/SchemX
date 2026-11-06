import AppKit
import SwiftUI

// MARK: - Canvas host

struct WaveCanvasHost: View {
    let doc: DocumentModel
    @Environment(AppModel.self) private var app
    @Environment(\.theme) private var theme

    var body: some View {
        WaveCanvasRepresentable(doc: doc, revision: doc.revision, selection: doc.selection,
                                palette: theme.canvas, tool: app.waveTool)
            .overlay {
                if doc.doc.wave?.signals.isEmpty ?? true {
                    VStack(spacing: 8) {
                        Text("Add a signal from the sidebar, or press its key")
                            .font(.system(size: 14))
                        Text("1 clock · 2 digital · 3 bus · 4 analog · C cursor · T text · A arrow · D dimension")
                            .font(.system(size: 12, design: .monospaced))
                    }
                    .foregroundStyle(theme.dimFG)
                    .allowsHitTesting(false)
                }
            }
    }
}

// MARK: - Sidebar

/// Small drawing of a waveform type for the sidebar.
struct WaveGlyph: View {
    enum Kind { case clock, digital, bus, sine, triangle, sawtooth, settle, freehand, cursor, text, arrow, dimension }
    let kind: Kind
    @Environment(\.theme) private var theme

    var body: some View {
        Canvas { ctx, size in
            let w = size.width, h = size.height
            let top = h * 0.28, bot = h * 0.72, mid = h / 2
            var p = Path()
            var style = StrokeStyle(lineWidth: 1.4, lineCap: .round, lineJoin: .round)
            switch kind {
            case .clock:
                p.move(to: CGPoint(x: 2, y: bot))
                var x: CGFloat = 2
                var hi = false
                for _ in 0..<4 {
                    let nx = x + (w - 4) / 4
                    p.addLine(to: CGPoint(x: x, y: hi ? top : bot))
                    hi.toggle()
                    p.addLine(to: CGPoint(x: x, y: hi ? top : bot))
                    p.addLine(to: CGPoint(x: nx, y: hi ? top : bot))
                    x = nx
                }
            case .digital:
                p.addLines([CGPoint(x: 2, y: bot), CGPoint(x: w * 0.35, y: bot), CGPoint(x: w * 0.35, y: top),
                            CGPoint(x: w * 0.75, y: top), CGPoint(x: w * 0.75, y: bot), CGPoint(x: w - 2, y: bot)])
            case .bus:
                let a = w * 0.45, d: CGFloat = 3
                p.addLines([CGPoint(x: 2, y: top), CGPoint(x: a - d, y: top), CGPoint(x: a + d, y: bot), CGPoint(x: w - 2, y: bot)])
                p.addLines([CGPoint(x: 2, y: bot), CGPoint(x: a - d, y: bot), CGPoint(x: a + d, y: top), CGPoint(x: w - 2, y: top)])
            case .sine, .triangle, .sawtooth, .settle:
                var pts: [CGPoint] = []
                for i in 0...40 {
                    let u = Double(i) / 40
                    let v: Double
                    switch kind {
                    case .sine: v = sin(u * 4 * .pi)
                    case .triangle:
                        let f = (u * 2).truncatingRemainder(dividingBy: 1)
                        v = f < 0.5 ? 4 * f - 1 : 3 - 4 * f
                    case .sawtooth: v = 2 * (u * 2).truncatingRemainder(dividingBy: 1) - 1
                    default: v = u < 0.15 ? -0.8 : 0.5 - 1.3 * exp(-(u - 0.15) * 6) * cos((u - 0.15) * 18)
                    }
                    pts.append(CGPoint(x: 2 + (w - 4) * u, y: mid - CGFloat(v) * (bot - top) / 2))
                }
                p.addLines(pts)
            case .freehand:
                p.move(to: CGPoint(x: 2, y: bot))
                p.addCurve(to: CGPoint(x: w - 2, y: top + 2), control1: CGPoint(x: w * 0.4, y: bot + 2),
                           control2: CGPoint(x: w * 0.5, y: top - 4))
                for x in [2, w / 2, w - 2] {
                    ctx.fill(Path(ellipseIn: CGRect(x: x - 1.8, y: (x == 2 ? bot : (x == w - 2 ? top + 2 : mid)) - 1.8,
                                                    width: 3.6, height: 3.6)), with: .color(theme.fg))
                }
            case .cursor:
                style.dash = [3, 2.5]
                p.move(to: CGPoint(x: w / 2, y: 3))
                p.addLine(to: CGPoint(x: w / 2, y: h - 3))
                var q = Path()
                q.addLines([CGPoint(x: 3, y: bot), CGPoint(x: w / 2 - 4, y: bot), CGPoint(x: w / 2 - 4, y: top),
                            CGPoint(x: w - 3, y: top)])
                ctx.stroke(q, with: .color(theme.dimFG), style: StrokeStyle(lineWidth: 1.2))
            case .text:
                ctx.draw(Text("Aa").font(.system(size: 14, weight: .medium)).foregroundColor(theme.fg),
                         at: CGPoint(x: w / 2, y: mid))
            case .arrow:
                p.move(to: CGPoint(x: 4, y: h - 6))
                p.addLine(to: CGPoint(x: w - 8, y: 8))
                var head = Path()
                head.addLines([CGPoint(x: w - 4, y: 4), CGPoint(x: w - 12, y: 7), CGPoint(x: w - 7, y: 12)])
                head.closeSubpath()
                ctx.fill(head, with: .color(theme.fg))
            case .dimension:
                p.move(to: CGPoint(x: 6, y: mid))
                p.addLine(to: CGPoint(x: w - 6, y: mid))
                p.move(to: CGPoint(x: 3, y: mid - 6)); p.addLine(to: CGPoint(x: 3, y: mid + 6))
                p.move(to: CGPoint(x: w - 3, y: mid - 6)); p.addLine(to: CGPoint(x: w - 3, y: mid + 6))
                for (x, d) in [(CGFloat(3), CGFloat(1)), (w - 3, -1)] {
                    var a = Path()
                    a.addLines([CGPoint(x: x, y: mid), CGPoint(x: x + 6 * d, y: mid - 3), CGPoint(x: x + 6 * d, y: mid + 3)])
                    a.closeSubpath()
                    ctx.fill(a, with: .color(theme.fg))
                }
            }
            ctx.stroke(p, with: .color(theme.fg), style: style)
        }
    }
}

struct WavePalette: View {
    let doc: DocumentModel
    @Environment(AppModel.self) private var app
    @AppStorage("collapsedWaveSections") private var collapsedRaw = ""

    private var collapsed: Set<String> { Set(collapsedRaw.split(separator: "|").map(String.init)) }

    private func binding(_ title: String) -> Binding<Bool> {
        Binding(get: { !collapsed.contains(title) }, set: { open in
            var c = collapsed
            if open { c.remove(title) } else { c.insert(title) }
            collapsedRaw = c.sorted().joined(separator: "|")
        })
    }

    private func tool(_ t: WaveTool, _ glyph: WaveGlyph.Kind?, _ key: String) -> some View {
        PaletteRow(title: t.title, key: key, selected: app.waveTool == t) {
            if let glyph { WaveGlyph(kind: glyph) } else { Image(systemName: "cursorarrow").font(.system(size: 15)) }
        } action: {
            app.setWaveTool(app.waveTool == t ? .select : t)
        }
    }

    private func add(_ title: String, _ glyph: WaveGlyph.Kind, key: String?, _ kind: SignalKind,
                     _ configure: @escaping (inout WaveSignal) -> Void = { _ in }) -> some View {
        PaletteRow(title: title, key: key, selected: false) {
            WaveGlyph(kind: glyph)
        } action: {
            doc.addSignal(kind, configure: configure)
        }
    }

    var body: some View {
        SectionHeader(title: "Tools", expanded: binding("Tools"))
        if binding("Tools").wrappedValue {
            tool(.select, nil, "Esc")
            tool(.cursor, .cursor, "C")
            tool(.text, .text, "T")
            tool(.arrow, .arrow, "A")
            tool(.dimension, .dimension, "D")
        }
        SectionHeader(title: "Add Signal", expanded: binding("Add Signal"))
        if binding("Add Signal").wrappedValue {
            add("Clock", .clock, key: "1", .clock)
            add("Digital", .digital, key: "2", .digital)
            add("Bus / Data", .bus, key: "3", .bus)
            add("Sine", .sine, key: "4", .analog)
            add("Triangle", .triangle, key: nil, .analog) { $0.shape = .triangle; $0.period = 4 }
            add("Sawtooth", .sawtooth, key: nil, .analog) { $0.shape = .sawtooth; $0.period = 4 }
            add("Settling", .settle, key: nil, .analog) { $0.shape = .settle; $0.name = "V_{ctrl}"; $0.period = 4 }
            add("Freehand", .freehand, key: nil, .analog) {
                $0.shape = .points
                $0.points = [WavePoint(t: 0, v: 0.2), WavePoint(t: 4, v: 0.2), WavePoint(t: 8, v: 0.8), WavePoint(t: 16, v: 0.8)]
            }
        }
    }
}

// MARK: - Inspector

struct WaveInspector: View {
    let doc: DocumentModel
    @Environment(\.theme) private var theme

    var body: some View {
        let wave = doc.doc.wave ?? WaveDiagram()
        let sigs = wave.signals.filter { doc.selection.contains($0.id) }
        let curs = wave.cursors.filter { doc.selection.contains($0.id) }
        let notes = wave.notes.filter { doc.selection.contains($0.id) }
        let total = sigs.count + curs.count + notes.count
        VStack(alignment: .leading, spacing: 0) {
            if total == 1, let s = sigs.first {
                SignalInspector(doc: doc, signal: s, length: wave.length)
            } else if total == 1, let c = curs.first {
                CursorInspector(doc: doc, cursor: c)
            } else if total == 1, let n = notes.first {
                NoteInspector(doc: doc, note: n)
            } else if total > 1 {
                Text("\(total) items selected")
                    .font(.system(size: 13, weight: .semibold))
                    .foregroundStyle(theme.fg)
                    .padding(.horizontal, 16)
                    .padding(.top, 4)
                InspectorGroup(title: "Arrange") {
                    HStack(spacing: 6) {
                        VSButton(title: "Duplicate", icon: "plus.square.on.square") { doc.duplicate() }
                        VSButton(title: "Delete", icon: "trash") { doc.deleteSelection() }
                    }
                }
            } else {
                DiagramInspector(doc: doc, wave: wave)
            }
        }
    }
}

/// Header + delete/duplicate row shared by the item inspectors.
private struct ItemHeader: View {
    let title: String
    @Environment(\.theme) private var theme

    var body: some View {
        Text(title)
            .font(.system(size: 13, weight: .semibold))
            .foregroundStyle(theme.fg)
            .padding(.horizontal, 16)
            .padding(.top, 4)
    }
}

private func cg(_ b: Binding<Double>) -> Binding<CGFloat> {
    Binding(get: { CGFloat(b.wrappedValue) }, set: { b.wrappedValue = Double($0) })
}

private struct Hint: View {
    let text: String
    @Environment(\.theme) private var theme
    init(_ text: String) { self.text = text }

    var body: some View {
        Text(text)
            .font(.system(size: 11))
            .foregroundStyle(theme.dimFG)
            .fixedSize(horizontal: false, vertical: true)
    }
}

struct SignalInspector: View {
    let doc: DocumentModel
    let signal: WaveSignal
    let length: Int
    @Environment(AppModel.self) private var app
    @Environment(\.theme) private var theme
    @FocusState private var nameFocus: Bool

    private func bind<T>(_ kp: WritableKeyPath<WaveSignal, T>, _ key: String) -> Binding<T> {
        let id = signal.id
        let fallback = signal[keyPath: kp]
        return Binding(
            get: { doc.doc.wave?.signals.first { $0.id == id }?[keyPath: kp] ?? fallback },
            set: { v in
                doc.mutateWave("\(id)-\(key)") { w in
                    if let i = w.signals.firstIndex(where: { $0.id == id }) { w.signals[i][keyPath: kp] = v }
                }
            })
    }

    private func edit(_ key: String, _ body: @escaping (inout WaveSignal, Int) -> Void) {
        let id = signal.id
        doc.mutateWave(key) { w in
            if let i = w.signals.firstIndex(where: { $0.id == id }) { body(&w.signals[i], w.length) }
        }
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            ItemHeader(title: "\(signal.kind.title) Signal")
            InspectorGroup(title: "Name") {
                InputBox(placeholder: "e.g. CK_{ref}", text: bind(\.name, "name"), focus: $nameFocus)
                MarkupHelp()
            }
            InspectorGroup(title: "Type") {
                Segmented(options: SignalKind.allCases.map { ($0, $0.title) }, selection: Binding(
                    get: { signal.kind },
                    set: { k in
                        edit("kind") { s, len in
                            s.kind = k
                            if k == .analog && s.heightScale < 1.5 { s.heightScale = 2 }
                            if k != .analog && s.heightScale >= 2 { s.heightScale = 1 }
                            if (k == .digital || k == .bus) && s.states.isEmpty {
                                s.states = k == .bus ? String((0..<len).map { $0 % 4 == 0 ? "=" : "." })
                                                     : String(repeating: "0", count: len)
                            }
                        }
                    }))
            }
            specific
            InspectorGroup(title: "Style") {
                FieldRow(label: "Height") { NumberBox(value: cg(bind(\.heightScale, "height")), step: 0.5, range: 0.5...6) }
                CheckRow(title: "Dashed line", isOn: bind(\.dashed, "dashed"))
            }
            InspectorGroup(title: "Arrange") {
                HStack(spacing: 6) {
                    VSButton(title: "Up", icon: "arrow.up") { doc.moveSignal(signal.id, by: -1) }
                    VSButton(title: "Down", icon: "arrow.down") { doc.moveSignal(signal.id, by: 1) }
                }
                HStack(spacing: 6) {
                    VSButton(title: "Duplicate", icon: "plus.square.on.square") { doc.duplicate() }
                    VSButton(title: "Delete", icon: "trash") { doc.deleteSelection() }
                }
            }
        }
        .onChange(of: app.focusToken) { _, _ in nameFocus = true }
    }

    @ViewBuilder private var specific: some View {
        switch signal.kind {
        case .clock:
            InspectorGroup(title: "Clock") {
                FieldRow(label: "Period") { NumberBox(value: cg(bind(\.period, "period")), step: 0.5, range: 0.25...1000) }
                FieldRow(label: "Duty %") {
                    NumberBox(value: Binding(get: { CGFloat(signal.duty * 100) },
                                             set: { v in edit("duty") { s, _ in s.duty = Double(v) / 100 } }),
                              step: 5, range: 5...95)
                }
                FieldRow(label: "Delay") { NumberBox(value: cg(bind(\.phase, "phase")), step: 0.25, range: -1000...1000) }
                CheckRow(title: "Inverted (starts low)", isOn: bind(\.inverted, "inv"))
                FieldRow(label: "Edge arrows") {
                    Segmented(options: EdgeMarks.allCases.map { ($0, $0.title) }, selection: bind(\.edgeMarks, "marks"))
                }
                Hint("Period and delay are in ticks.")
            }
        case .digital:
            InspectorGroup(title: "Levels") {
                InputBox(placeholder: "e.g. 0011xx10", text: bind(\.states, "states"))
                    .font(.system(size: 13, design: .monospaced))
                Hint("One character per tick: 0 low · 1 high · x unknown · z high-Z · . repeat. On the canvas, click a cell to toggle it, drag to paint, ⌥-click for unknown, right-click for more.")
                HStack(spacing: 6) {
                    VSButton(title: "Invert") {
                        edit("invert") { s, len in
                            s.states = String(s.resolvedStates(len).map { $0 == "1" ? "0" : ($0 == "0" ? "1" : $0) })
                        }
                    }
                    VSButton(title: "All low") { edit("clear") { s, len in s.states = String(repeating: "0", count: len) } }
                }
            }
        case .bus:
            InspectorGroup(title: "Values") {
                InputBox(placeholder: "A, B, C", text: Binding(
                    get: { signal.values.joined(separator: ", ") },
                    set: { v in
                        edit("\(signal.id)-values") { s, _ in
                            s.values = v.split(separator: ",", omittingEmptySubsequences: false)
                                .map { $0.trimmingCharacters(in: .whitespaces) }
                        }
                    }))
                Hint("Labels for each value, separated by commas, in order. Markup works (D_{0}).")
                FieldRow(label: "Pattern") {
                    InputBox(placeholder: "=...=...", text: bind(\.states, "states"))
                        .font(.system(size: 13, design: .monospaced))
                }
                Hint("= starts a new value · . holds · x unknown · z high-Z. On the canvas, click a cell to start or merge a value; ⌥-click marks it unknown.")
            }
        case .analog:
            InspectorGroup(title: "Shape") {
                StyleMenu(options: AnalogShape.allCases.map { ($0, $0.title) }, selection: bind(\.shape, "shape"))
                analogParams
            }
        }
    }

    @ViewBuilder private var analogParams: some View {
        switch signal.shape {
        case .points:
            CheckRow(title: "Smooth curve", isOn: bind(\.smooth, "smooth"))
            Text("\(signal.points.count) points").font(UI.uiFont).foregroundStyle(theme.dimFG)
            Hint("Click the row to add a point, drag points to shape the curve, select one and press Delete to remove it. ⌥ places freely.")
            VSButton(title: "Clear points", icon: "trash") { edit("clearpts") { s, _ in s.points = [] } }
        case .sine, .triangle, .sawtooth:
            FieldRow(label: "Period") { NumberBox(value: cg(bind(\.period, "period")), step: 0.5, range: 0.25...1000) }
            FieldRow(label: "Delay") { NumberBox(value: cg(bind(\.phase, "phase")), step: 0.25, range: -1000...1000) }
            FieldRow(label: "Amplitude") { NumberBox(value: cg(bind(\.amplitude, "amp")), step: 0.05, range: 0...1) }
            FieldRow(label: "Offset") { NumberBox(value: cg(bind(\.offset, "off")), step: 0.05, range: -1...2) }
            Hint("Times in ticks; levels as a fraction of the row height (0 = bottom, 1 = top).")
            VSButton(title: "Convert to freehand points", icon: "scribble") { edit("convert") { s, len in s.convertToPoints(length: len) } }
        case .settle:
            FieldRow(label: "Start") { NumberBox(value: cg(bind(\.t0, "t0")), step: 0.5, range: 0...1000) }
            FieldRow(label: "From") { NumberBox(value: cg(bind(\.v0, "v0")), step: 0.05, range: -1...2) }
            FieldRow(label: "To") { NumberBox(value: cg(bind(\.v1, "v1")), step: 0.05, range: -1...2) }
            FieldRow(label: "Time const.") { NumberBox(value: cg(bind(\.tau, "tau")), step: 0.25, range: 0.05...1000) }
            CheckRow(title: "Ringing", isOn: bind(\.ringing, "ring"))
            if signal.ringing {
                FieldRow(label: "Ring period") { NumberBox(value: cg(bind(\.period, "period")), step: 0.5, range: 0.25...1000) }
            }
            VSButton(title: "Convert to freehand points", icon: "scribble") { edit("convert") { s, len in s.convertToPoints(length: len) } }
        }
    }
}

/// Drop-down for a small list of choices.
struct StyleMenu<T: Hashable>: View {
    let options: [(T, String)]
    @Binding var selection: T
    @Environment(\.theme) private var theme

    var body: some View {
        Menu {
            ForEach(Array(options.enumerated()), id: \.offset) { _, o in
                Button(o.1) { selection = o.0 }
            }
        } label: {
            HStack {
                Text(options.first { $0.0 == selection }?.1 ?? "").font(.system(size: 13)).foregroundStyle(theme.fg)
                Spacer()
                Image(systemName: "chevron.down").font(.system(size: 9)).foregroundStyle(theme.dimFG)
            }
            .padding(.horizontal, 6)
            .frame(height: 24)
            .background(RoundedRectangle(cornerRadius: 2).fill(theme.inputBG))
            .overlay(RoundedRectangle(cornerRadius: 2).strokeBorder(theme.inputBorder))
            .contentShape(Rectangle())
        }
        .menuStyle(.button)
        .buttonStyle(.plain)
        .menuIndicator(.hidden)
    }
}

struct CursorInspector: View {
    let doc: DocumentModel
    let cursor: WaveCursor
    @Environment(AppModel.self) private var app
    @FocusState private var focus: Bool

    private func bind<T>(_ kp: WritableKeyPath<WaveCursor, T>, _ key: String) -> Binding<T> {
        let id = cursor.id
        let fallback = cursor[keyPath: kp]
        return Binding(
            get: { doc.doc.wave?.cursors.first { $0.id == id }?[keyPath: kp] ?? fallback },
            set: { v in
                doc.mutateWave("\(id)-\(key)") { w in
                    if let i = w.cursors.firstIndex(where: { $0.id == id }) { w.cursors[i][keyPath: kp] = v }
                }
            })
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            ItemHeader(title: "Vertical Cursor")
            InspectorGroup(title: "Label") {
                InputBox(placeholder: "e.g. t_1", text: bind(\.label, "label"), focus: $focus)
                MarkupHelp()
                Segmented(options: [(false, "Above"), (true, "Below")], selection: bind(\.labelBelow, "below"))
            }
            InspectorGroup(title: "Position") {
                FieldRow(label: "Time") { NumberBox(value: cg(bind(\.t, "t")), step: 0.5, range: 0...10_000) }
                CheckRow(title: "Dashed line", isOn: bind(\.dashed, "dashed"))
                Hint("Drag the line on the canvas (snaps to half ticks, ⌥ for free) or nudge with ←/→.")
                HStack(spacing: 6) {
                    VSButton(title: "Duplicate", icon: "plus.square.on.square") { doc.duplicate() }
                    VSButton(title: "Delete", icon: "trash") { doc.deleteSelection() }
                }
            }
        }
        .onChange(of: app.focusToken) { _, _ in focus = true }
    }
}

struct NoteInspector: View {
    let doc: DocumentModel
    let note: WaveNote
    @Environment(AppModel.self) private var app
    @Environment(\.theme) private var theme
    @FocusState private var focus: Bool

    private func bind<T>(_ kp: WritableKeyPath<WaveNote, T>, _ key: String) -> Binding<T> {
        let id = note.id
        let fallback = note[keyPath: kp]
        return Binding(
            get: { doc.doc.wave?.notes.first { $0.id == id }?[keyPath: kp] ?? fallback },
            set: { v in
                doc.mutateWave("\(id)-\(key)") { w in
                    if let i = w.notes.firstIndex(where: { $0.id == id }) { w.notes[i][keyPath: kp] = v }
                }
            })
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            ItemHeader(title: note.kind == .text ? "Text Note" : (note.kind == .arrow ? "Arrow" : "Dimension"))
            InspectorGroup(title: "Text") {
                InputBox(placeholder: note.kind == .dimension ? "e.g. T_{CK}" : "Text", text: bind(\.text, "text"),
                         multiline: true, focus: $focus)
                FieldRow(label: "Font size") {
                    NumberBox(value: Binding(
                        get: { note.fontSize > 0 ? note.fontSize : doc.doc.settings.fontSize },
                        set: { v in doc.mutateWave("\(note.id)-fs") { w in
                            if let i = w.notes.firstIndex(where: { $0.id == note.id }) { w.notes[i].fontSize = v }
                        } }), step: 1, range: 4...96)
                }
                MarkupHelp()
            }
            if note.kind != .text {
                InspectorGroup(title: "Line") {
                    CheckRow(title: "Dashed", isOn: bind(\.dashed, "dashed"))
                    Hint(note.kind == .arrow
                         ? "The text sits at the tail; drag the square handles to move either end."
                         : "Drag the handles to change what it measures; it stays horizontal or vertical.")
                }
            }
            InspectorGroup(title: "Arrange") {
                HStack(spacing: 6) {
                    VSButton(title: "Duplicate", icon: "plus.square.on.square") { doc.duplicate() }
                    VSButton(title: "Delete", icon: "trash") { doc.deleteSelection() }
                }
            }
        }
        .onChange(of: app.focusToken) { _, _ in focus = true }
    }
}

struct DiagramInspector: View {
    let doc: DocumentModel
    let wave: WaveDiagram
    @Environment(\.theme) private var theme

    private func bind<T>(_ kp: WritableKeyPath<WaveDiagram, T>, _ key: String) -> Binding<T> {
        let fallback = wave[keyPath: kp]
        return Binding(get: { doc.doc.wave?[keyPath: kp] ?? fallback },
                       set: { v in doc.mutateWave("diagram-\(key)") { $0[keyPath: kp] = v } })
    }

    private func sbind<T>(_ kp: WritableKeyPath<DocSettings, T>, _ key: String) -> Binding<T> {
        Binding(get: { doc.doc.settings[keyPath: kp] }, set: { v in doc.updateSettings(key: key) { $0[keyPath: kp] = v } })
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            ItemHeader(title: "Waveform")
            InspectorGroup(title: "Time") {
                FieldRow(label: "Ticks") {
                    NumberBox(value: Binding(get: { CGFloat(wave.length) },
                                             set: { v in doc.mutateWave("diagram-len") { $0.length = max(1, Int(v.rounded())) } }),
                              step: 1, range: 1...512)
                }
                FieldRow(label: "Tick width") { NumberBox(value: bind(\.tickWidth, "tw"), step: 2, range: 4...200) }
                FieldRow(label: "Edge slope") {
                    NumberBox(value: cg(bind(\.slew, "slew")), step: 0.05, range: 0...0.45)
                }
                Hint("Edge slope is the rise/fall time as a fraction of a tick (0 = vertical edges).")
                FieldRow(label: "Axis") {
                    StyleMenu(options: WaveAxis.allCases.map { ($0, $0.title) }, selection: bind(\.axis, "axis"))
                }
                CheckRow(title: "Show tick lines while editing", isOn: bind(\.showTicks, "ticks"))
            }
            InspectorGroup(title: "Rows") {
                FieldRow(label: "Row height") { NumberBox(value: bind(\.rowHeight, "rh"), step: 2, range: 6...200) }
                FieldRow(label: "Row gap") { NumberBox(value: bind(\.rowGap, "gap"), step: 2, range: 0...200) }
            }
            InspectorGroup(title: "Lines & Labels") {
                FieldRow(label: "Line width") { NumberBox(value: sbind(\.lineWidth, "lw"), step: 0.25, range: 0.25...6) }
                FieldRow(label: "Font") {
                    StyleMenu(options: DocumentInspector.fonts.filter { Set(NSFontManager.shared.availableFontFamilies).contains($0) }
                                .map { ($0, $0) }, selection: sbind(\.fontFamily, "font"))
                }
                FieldRow(label: "Size") { NumberBox(value: sbind(\.fontSize, "fs"), step: 1, range: 4...72) }
                CheckRow(title: "Italic labels", isOn: sbind(\.italic, "italic"))
            }
            InspectorGroup(title: "Shortcuts") {
                VStack(alignment: .leading, spacing: 3) {
                    ForEach(Self.shortcuts, id: \.0) { k, v in
                        HStack(alignment: .top) {
                            Text(k).font(.system(size: 11, design: .monospaced)).foregroundStyle(theme.fg)
                                .frame(width: 74, alignment: .leading)
                            Text(v).font(.system(size: 11)).foregroundStyle(theme.dimFG)
                        }
                    }
                }
            }
        }
    }

    static let shortcuts: [(String, String)] = [
        ("1 2 3 4", "Add clock / digital / bus / sine"),
        ("C", "Vertical cursor"),
        ("T / A / D", "Text / arrow / dimension"),
        ("Click cell", "Toggle level (⌥ = unknown)"),
        ("Drag name", "Reorder rows (also ↑/↓)"),
        ("← / →", "Move cursor or note"),
        ("Delete", "Remove selection / point"),
        ("F / ⌘0", "Zoom to fit"),
        ("⌘E", "Export PNG/JPG/SVG/PDF"),
    ]
}
