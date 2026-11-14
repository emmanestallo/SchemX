import AppKit
import SwiftUI

struct InspectorView: View {
    @Environment(AppModel.self) private var app
    @Environment(\.theme) private var theme

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            Text("PROPERTIES")
                .font(.system(size: 11))
                .foregroundStyle(theme.sidebarFG)
                .padding(.horizontal, 16)
                .frame(height: 35)
            ScrollView {
                if let d = app.active {
                    InspectorContent(doc: d)
                        .padding(.bottom, 16)
                }
            }
        }
        .background(theme.sidebar)
    }
}

struct InspectorContent: View {
    let doc: DocumentModel
    @Environment(\.theme) private var theme

    var body: some View {
        let els = doc.selectedElements
        let wires = doc.selectedWires
        VStack(alignment: .leading, spacing: 0) {
            if doc.doc.isWave {
                WaveInspector(doc: doc)
            } else if els.count == 1 && wires.isEmpty {
                ElementInspector(doc: doc, element: els[0])
            } else if wires.count == 1 && els.isEmpty {
                WireInspector(doc: doc, wire: wires[0])
            } else if !els.isEmpty || !wires.isEmpty {
                MultiInspector(doc: doc, elements: els, wires: wires)
            } else {
                DocumentInspector(doc: doc)
            }
        }
    }
}

// MARK: - Building blocks

struct InspectorGroup<Content: View>: View {
    let title: String
    @ViewBuilder let content: () -> Content
    @Environment(\.theme) private var theme

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            Text(title.uppercased())
                .font(UI.sectionFont)
                .foregroundStyle(theme.sectionFG)
                .padding(.top, 14)
            content()
        }
        .padding(.horizontal, 16)
    }
}

struct FieldRow<Content: View>: View {
    let label: String
    @ViewBuilder let content: () -> Content
    @Environment(\.theme) private var theme

    var body: some View {
        HStack(spacing: 8) {
            Text(label)
                .font(UI.uiFont)
                .foregroundStyle(theme.dimFG)
                .frame(width: 74, alignment: .leading)
            content()
        }
    }
}

/// VS Code-style input box.
struct InputBox: View {
    let placeholder: String
    @Binding var text: String
    var multiline = false
    var focus: FocusState<Bool>.Binding?
    @Environment(\.theme) private var theme
    @FocusState private var localFocus: Bool

    var body: some View {
        let field = TextField(placeholder, text: $text, axis: multiline ? .vertical : .horizontal)
            .textFieldStyle(.plain)
            .font(.system(size: 13))
            .foregroundStyle(theme.fg)
            .lineLimit(multiline ? 1...6 : 1...1)
            .padding(.horizontal, 6)
            .padding(.vertical, 4)
        Group {
            if let focus {
                field.focused(focus)
            } else {
                field.focused($localFocus)
            }
        }
        .background(RoundedRectangle(cornerRadius: 2).fill(theme.inputBG))
        .overlay(RoundedRectangle(cornerRadius: 2).strokeBorder(isFocused ? theme.focusBorder : theme.inputBorder))
    }

    private var isFocused: Bool { focus?.wrappedValue ?? localFocus }
}

struct NumberBox: View {
    @Binding var value: CGFloat
    var step: CGFloat = 1
    var range: ClosedRange<CGFloat> = -100_000...100_000
    @Environment(\.theme) private var theme
    @ViewState private var text = ""
    @FocusState private var focused: Bool

    var body: some View {
        HStack(spacing: 0) {
            TextField("", text: $text)
                .textFieldStyle(.plain)
                .font(.system(size: 13, design: .monospaced))
                .foregroundStyle(theme.fg)
                .focused($focused)
                .onSubmit(commit)
                .onChange(of: focused) { _, f in if !f { commit() } }
                .padding(.horizontal, 6)
                .padding(.vertical, 4)
            VStack(spacing: 0) {
                stepButton("chevron.up", +step)
                stepButton("chevron.down", -step)
            }
            .padding(.trailing, 2)
        }
        .background(RoundedRectangle(cornerRadius: 2).fill(theme.inputBG))
        .overlay(RoundedRectangle(cornerRadius: 2).strokeBorder(focused ? theme.focusBorder : theme.inputBorder))
        .onAppear { text = format(value) }
        .onChange(of: value) { _, v in if !focused { text = format(v) } }
    }

    private func stepButton(_ icon: String, _ d: CGFloat) -> some View {
        Button {
            value = min(range.upperBound, max(range.lowerBound, value + d))
            text = format(value)
        } label: {
            Image(systemName: icon)
                .font(.system(size: 7, weight: .bold))
                .foregroundStyle(theme.dimFG)
                .frame(width: 14, height: 10)
                .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
    }

    private func format(_ v: CGFloat) -> String {
        v == v.rounded() ? String(Int(v)) : String(format: "%.2f", Double(v))
    }

    private func commit() {
        if let v = Double(text.replacingOccurrences(of: ",", with: ".")) {
            value = min(range.upperBound, max(range.lowerBound, CGFloat(v)))
        }
        text = format(value)
    }
}

struct CheckRow: View {
    let title: String
    @Binding var isOn: Bool
    @Environment(\.theme) private var theme

    var body: some View {
        Button {
            isOn.toggle()
        } label: {
            HStack(spacing: 8) {
                ZStack {
                    RoundedRectangle(cornerRadius: 3)
                        .fill(isOn ? theme.buttonBG : theme.inputBG)
                    RoundedRectangle(cornerRadius: 3)
                        .strokeBorder(isOn ? theme.buttonBG : theme.inputBorder)
                    if isOn {
                        Image(systemName: "checkmark")
                            .font(.system(size: 9, weight: .bold))
                            .foregroundStyle(theme.buttonFG)
                    }
                }
                .frame(width: 16, height: 16)
                Text(title)
                    .font(UI.uiFont)
                    .foregroundStyle(theme.fg)
                Spacer(minLength: 0)
            }
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
    }
}

struct VSButton: View {
    let title: String
    var icon: String? = nil
    var primary = false
    let action: () -> Void
    @Environment(\.theme) private var theme
    @ViewState private var hovering = false

    var body: some View {
        Button(action: action) {
            HStack(spacing: 5) {
                if let icon { Image(systemName: icon).font(.system(size: 12)) }
                Text(title).font(.system(size: 12))
            }
            .foregroundStyle(primary ? theme.buttonFG : theme.buttonSecondaryFG)
            .padding(.horizontal, 10)
            .frame(height: 26)
            .frame(maxWidth: .infinity)
            .background(RoundedRectangle(cornerRadius: 2).fill(primary ? theme.buttonBG : theme.buttonSecondaryBG))
            .brightness(hovering ? 0.06 : 0)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .onHover { hovering = $0 }
    }
}

/// VS Code-style segmented choice.
struct Segmented<T: Hashable>: View {
    let options: [(T, String)]
    @Binding var selection: T
    @Environment(\.theme) private var theme

    var body: some View {
        HStack(spacing: 0) {
            ForEach(Array(options.enumerated()), id: \.offset) { _, opt in
                let on = opt.0 == selection
                Button {
                    selection = opt.0
                } label: {
                    Text(opt.1)
                        .font(.system(size: 12))
                        .foregroundStyle(on ? theme.buttonFG : theme.fg)
                        .frame(maxWidth: .infinity)
                        .frame(height: 24)
                        .background(on ? theme.buttonBG : theme.inputBG)
                        .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
            }
        }
        .clipShape(RoundedRectangle(cornerRadius: 2))
        .overlay(RoundedRectangle(cornerRadius: 2).strokeBorder(theme.inputBorder))
    }
}

struct TransformButtons: View {
    let doc: DocumentModel

    var body: some View {
        HStack(spacing: 6) {
            VSButton(title: "Rotate", icon: "rotate.right") { doc.rotateSelection() }
                .help("Rotate 90° (Space)")
            VSButton(title: "", icon: "arrow.left.and.right.righttriangle.left.righttriangle.right") { doc.mirrorSelection(horizontal: true) }
                .help("Mirror horizontally (X)")
                .frame(width: 44)
            VSButton(title: "", icon: "arrow.up.and.down.righttriangle.up.righttriangle.down") { doc.mirrorSelection(horizontal: false) }
                .help("Mirror vertically (Y)")
                .frame(width: 44)
        }
    }
}

struct MarkupHelp: View {
    @Environment(\.theme) private var theme

    var body: some View {
        Text("V_{DD} subscript · x^2 superscript · \\phi, \\omega, \\Delta Greek · \\bar{\\phi}_1 overline")
            .font(.system(size: 11))
            .foregroundStyle(theme.dimFG)
            .fixedSize(horizontal: false, vertical: true)
    }
}

// MARK: - Element

struct ElementInspector: View {
    let doc: DocumentModel
    let element: Element
    @Environment(AppModel.self) private var app
    @Environment(\.theme) private var theme
    @FocusState private var mainFocus: Bool

    private func bind<T>(_ kp: WritableKeyPath<Element, T>, _ key: String) -> Binding<T> {
        let id = element.id
        let fallback = element[keyPath: kp]
        return Binding(
            get: { doc.doc.elementIndex(id).map { doc.doc.elements[$0][keyPath: kp] } ?? fallback },
            set: { v in doc.updateElement(id, key: key) { $0[keyPath: kp] = v } }
        )
    }

    private func posBinding(_ axis: Int) -> Binding<CGFloat> {
        let id = element.id
        return Binding(
            get: { axis == 0 ? element.pos.x : element.pos.y },
            set: { v in
                guard let i = doc.doc.elementIndex(id) else { return }
                let old = doc.doc.elements[i].pos
                let d = axis == 0 ? P(v - old.x, 0) : P(0, v - old.y)
                doc.mutate("\(id)-pos") { $0 = Ops.move($0, ids: [id], by: d) }
            })
    }

    var body: some View {
        let k = element.kind
        VStack(alignment: .leading, spacing: 0) {
            HStack {
                Text(k == .gate ? (element.gate == .buffer ? "Buffer" : "\(element.gate.title) Gate") : k.displayName)
                    .font(.system(size: 13, weight: .semibold))
                    .foregroundStyle(theme.fg)
                Spacer()
            }
            .padding(.horizontal, 16)
            .padding(.top, 4)

            if k.hasText {
                InspectorGroup(title: "Text") {
                    InputBox(placeholder: "Text", text: bind(\.text, "text"), multiline: true, focus: $mainFocus)
                    FieldRow(label: "Font size") {
                        NumberBox(value: Binding(
                            get: { element.fontSize > 0 ? element.fontSize : doc.doc.settings.fontSize },
                            set: { v in doc.updateElement(element.id, key: "fontSize") { $0.fontSize = v } }),
                                  step: 1, range: 4...96)
                    }
                    MarkupHelp()
                }
            }

            if k != .text && k != .dot {
                InspectorGroup(title: "Label") {
                    FieldRow(label: "Name") {
                        if k.hasText {
                            InputBox(placeholder: "e.g. M_1", text: bind(\.name, "name"))
                        } else {
                            InputBox(placeholder: k == .frame ? "e.g. On-chip" : (k == .currentArrow ? "e.g. I_D" : "e.g. M_1"), text: bind(\.name, "name"), focus: $mainFocus)
                        }
                    }
                    FieldRow(label: "Value") {
                        InputBox(placeholder: valuePlaceholder(k), text: bind(\.value, "value"))
                    }
                    HStack(spacing: 16) {
                        CheckRow(title: "Show name", isOn: bind(\.showName, "showName"))
                        CheckRow(title: "Show value", isOn: bind(\.showValue, "showValue"))
                    }
                    if element.labelOffset != .zero {
                        VSButton(title: "Reset label position", icon: "arrow.counterclockwise") {
                            doc.updateElement(element.id, key: "labelOffset") { $0.labelOffset = .zero }
                        }
                    }
                    if !k.hasText { MarkupHelp() }
                }
            }

            specific

            InspectorGroup(title: "Placement") {
                HStack(spacing: 8) {
                    Text("X").font(UI.uiFont).foregroundStyle(theme.dimFG)
                    NumberBox(value: posBinding(0), step: grid)
                    Text("Y").font(UI.uiFont).foregroundStyle(theme.dimFG)
                    NumberBox(value: posBinding(1), step: grid)
                }
                TransformButtons(doc: doc)
                HStack(spacing: 6) {
                    VSButton(title: "Duplicate", icon: "plus.square.on.square") { doc.duplicate() }
                    VSButton(title: "Delete", icon: "trash") { doc.deleteSelection() }
                }
                if k != .frame {
                    VSButton(title: "Enclose in dashed box  (⌘G)", icon: "rectangle.dashed") { doc.encloseSelection() }
                }
            }
        }
        .onChange(of: app.focusToken) { _, new in
            app.focusHandled = new
            mainFocus = true
        }
        .onAppear {
            if app.focusToken > app.focusHandled && doc.selection.count == 1 {
                app.focusHandled = app.focusToken
                DispatchQueue.main.async { mainFocus = true }
            }
        }
    }

    private func valuePlaceholder(_ k: Kind) -> String {
        switch k {
        case .nmos, .pmos: return "e.g. W/L = 10/0.18"
        case .frame: return "Optional"
        case .resistor: return "e.g. 1 kΩ"
        case .capacitor, .varactor: return "e.g. 1 pF"
        case .inductor, .inductorCT: return "e.g. 2 nH"
        case .vsource, .vac, .battery: return "e.g. 1.2 V"
        case .isource, .currentArrow: return "e.g. 100 μA"
        case .crystal: return "e.g. 25 MHz"
        case .coupledInductors: return "e.g. k = 0.8"
        case .port: return "e.g. 50 Ω"
        default: return "Optional"
        }
    }

    @ViewBuilder private var specific: some View {
        switch element.kind {
        case .capacitor:
            InspectorGroup(title: "Bottom plate") {
                Segmented(options: PlateStyle.allCases.map { ($0, $0.title) }, selection: bind(\.plate, "plate"))
                Text("The curved or thick plate marks the bottom plate. Mirror (Y) to put it on the other side.")
                    .font(.system(size: 11))
                    .foregroundStyle(theme.dimFG)
                    .fixedSize(horizontal: false, vertical: true)
            }
        case .block:
            InspectorGroup(title: "Size") {
                HStack(spacing: 8) {
                    Text("W").font(UI.uiFont).foregroundStyle(theme.dimFG)
                    NumberBox(value: bind(\.width, "width"), step: 2 * grid, range: 20...2000)
                    Text("H").font(UI.uiFont).foregroundStyle(theme.dimFG)
                    NumberBox(value: bind(\.height, "height"), step: 2 * grid, range: 20...2000)
                }
                CheckRow(title: "Dashed outline", isOn: bind(\.dashed, "dashed"))
            }
        case .frame:
            InspectorGroup(title: "Box") {
                HStack(spacing: 8) {
                    Text("W").font(UI.uiFont).foregroundStyle(theme.dimFG)
                    NumberBox(value: bind(\.width, "width"), step: grid, range: 20...4000)
                    Text("H").font(UI.uiFont).foregroundStyle(theme.dimFG)
                    NumberBox(value: bind(\.height, "height"), step: grid, range: 20...4000)
                }
                CheckRow(title: "Dashed outline", isOn: bind(\.dashed, "dashed"))
                CheckRow(title: "Rounded corners", isOn: bind(\.rounded, "rounded"))
                FieldRow(label: "Title") {
                    Segmented(options: [(false, "Inside"), (true, "Above")], selection: bind(\.labelAbove, "labelAbove"))
                }
                Text("The name is the box's title, at the top-left corner. Drag the corner handle to resize; click the outline to select.")
                    .font(.system(size: 11))
                    .foregroundStyle(theme.dimFG)
                    .fixedSize(horizontal: false, vertical: true)
            }
        case .gm:
            InspectorGroup(title: "Transconductor") {
                CheckRow(title: "Differential inputs and outputs", isOn: bind(\.differential, "differential"))
                if element.differential {
                    CheckRow(title: "Swap + / − signs", isOn: bind(\.swapInputs, "swap"))
                }
                Text("Switching to differential changes the pins, so reconnect its wires afterwards.")
                    .font(.system(size: 11))
                    .foregroundStyle(theme.dimFG)
                    .fixedSize(horizontal: false, vertical: true)
            }
        case .gate:
            InspectorGroup(title: "Gate") {
                Segmented(options: [(GateType.and, "AND"), (.nand, "NAND"), (.or, "OR"), (.nor, "NOR")],
                          selection: bind(\.gate, "gate"))
                Segmented(options: [(GateType.xor, "XOR"), (.xnor, "XNOR"), (.not, "NOT"), (.buffer, "BUF")],
                          selection: bind(\.gate, "gate"))
                if !element.gate.singleInput {
                    FieldRow(label: "Inputs") {
                        Segmented(options: [(2, "2"), (3, "3")], selection: bind(\.inputs, "inputs"))
                    }
                }
            }
        case .dff, .srLatch:
            if element.kind == .dff {
                InspectorGroup(title: "Set / Reset") {
                    HStack(spacing: 16) {
                        CheckRow(title: "Reset (bottom)", isOn: bind(\.hasReset, "hasReset"))
                        CheckRow(title: "Set (top)", isOn: bind(\.hasSet, "hasSet"))
                    }
                    CheckRow(title: "Active-low (bubbles)", isOn: bind(\.activeLow, "activeLow"))
                }
            } else {
                InspectorGroup(title: "Inputs") {
                    CheckRow(title: "Active-low S / R (bubbles)", isOn: bind(\.activeLow, "activeLow"))
                }
            }
            InspectorGroup(title: "Outputs") {
                HStack(spacing: 16) {
                    CheckRow(title: "Show Q", isOn: bind(\.showQ, "showQ"))
                    CheckRow(title: "Show Q̄", isOn: bind(\.showQbar, "showQbar"))
                }
                Text("A hidden output loses its lead and pin; wires attached to it stay where they are.")
                    .font(.system(size: 11))
                    .foregroundStyle(theme.dimFG)
                    .fixedSize(horizontal: false, vertical: true)
            }
        case .voltageMarker:
            InspectorGroup(title: "Marker") {
                FieldRow(label: "Span") {
                    NumberBox(value: bind(\.height, "height"), step: 2 * grid, range: 20...2000)
                }
                CheckRow(title: "Swap + / −", isOn: bind(\.swapInputs, "swap"))
                Text("Place it beside a part or between two nodes; it never connects to wires. Rotate (Space) for a horizontal marker, drag its handle to change the span, drag the label to move it.")
                    .font(.system(size: 11))
                    .foregroundStyle(theme.dimFG)
                    .fixedSize(horizontal: false, vertical: true)
            }
        case .coupledInductors:
            InspectorGroup(title: "Coupling") {
                FieldRow(label: "Dots") {
                    Segmented(options: [(0, "None"), (1, "Same side"), (2, "Opposite")], selection: bind(\.dots, "dots"))
                }
                CheckRow(title: "Core lines (transformer)", isOn: bind(\.core, "core"))
                Text("Primary on the left, secondary on the right. Put the coupling (e.g. k = 0.8) in the name or value. Coils follow the drawing's inductor style.")
                    .font(.system(size: 11))
                    .foregroundStyle(theme.dimFG)
                    .fixedSize(horizontal: false, vertical: true)
            }
        case .comparator:
            InspectorGroup(title: "Comparator") {
                CheckRow(title: "Swap + / − signs", isOn: bind(\.swapInputs, "swap"))
                CheckRow(title: "Clock input (bottom)", isOn: bind(\.clocked, "clocked"))
                CheckRow(title: "Hysteresis mark", isOn: bind(\.hysteresis, "hysteresis"))
            }
        case .port:
            InspectorGroup(title: "Port") {
                CheckRow(title: "Grounded", isOn: bind(\.grounded, "grounded"))
                Text("Put the port number in the text and the impedance in the value (shown by default). Turn off Grounded for a two-terminal port.")
                    .font(.system(size: 11))
                    .foregroundStyle(theme.dimFG)
                    .fixedSize(horizontal: false, vertical: true)
            }
        case .currentArrow:
            InspectorGroup(title: "Arrow") {
                Segmented(options: [(false, "Straight"), (true, "90° bend")], selection: bind(\.bent, "bent"))
                HStack(spacing: 8) {
                    Text(element.bent ? "Leg 1" : "Length").font(UI.uiFont).foregroundStyle(theme.dimFG)
                    NumberBox(value: bind(\.width, "width"), step: 2 * grid, range: 20...2000)
                    if element.bent {
                        Text("Leg 2").font(UI.uiFont).foregroundStyle(theme.dimFG)
                        NumberBox(value: bind(\.height, "height"), step: 2 * grid, range: 20...2000)
                    }
                }
                Text("Marks current direction; it never connects to wires. Rotate (Space) and mirror (X / Y) to point it any way, or drag its handle to resize.")
                    .font(.system(size: 11))
                    .foregroundStyle(theme.dimFG)
                    .fixedSize(horizontal: false, vertical: true)
            }
        case .mux, .demux:
            InspectorGroup(title: element.kind == .mux ? "Inputs" : "Outputs") {
                Segmented(options: [(2, "2"), (4, "4"), (8, "8")],
                          selection: Binding(get: { element.inputs >= 8 ? 8 : (element.inputs >= 4 ? 4 : 2) },
                                             set: { v in doc.updateElement(element.id, key: "inputs") { $0.inputs = v } }))
                Text(element.kind == .mux
                     ? "Data inputs on the left, output on the right, select at the bottom. Changing the count moves the pins, so reconnect its wires afterwards."
                     : "Input on the left, data outputs on the right, select at the bottom. Changing the count moves the pins, so reconnect its wires afterwards.")
                    .font(.system(size: 11))
                    .foregroundStyle(theme.dimFG)
                    .fixedSize(horizontal: false, vertical: true)
            }
        case .accumulator:
            InspectorGroup(title: "Pins") {
                Text("Two inputs on the left (operand and feedback), output on the right, clock at the bottom. Edit the text to relabel it (e.g. Σ or NCO).")
                    .font(.system(size: 11))
                    .foregroundStyle(theme.dimFG)
                    .fixedSize(horizontal: false, vertical: true)
            }
        case .adc, .dac:
            InspectorGroup(title: "Pins") {
                Text("Input on the left, output on the right, clock at the bottom. Edit the text to rename it (e.g. SAR ADC).")
                    .font(.system(size: 11))
                    .foregroundStyle(theme.dimFG)
                    .fixedSize(horizontal: false, vertical: true)
            }
        case .opamp, .opampDiff:
            InspectorGroup(title: "Inputs") {
                CheckRow(title: "Swap + / − signs", isOn: bind(\.swapInputs, "swap"))
            }
        case .summer:
            InspectorGroup(title: "Symbol") {
                Segmented(options: [("+", "+"), ("Σ", "Σ"), ("", "None")], selection: bind(\.mark, "mark"))
            }
        case .isource, .vccs:
            InspectorGroup(title: "Direction") {
                Text("Mirror vertically (Y) to reverse the arrow.")
                    .font(.system(size: 11))
                    .foregroundStyle(theme.dimFG)
            }
        default:
            EmptyView()
        }
    }
}

// MARK: - Wire

struct WireInspector: View {
    let doc: DocumentModel
    let wire: Wire
    @Environment(\.theme) private var theme

    private func bind(_ kp: WritableKeyPath<Wire, Bool>, _ key: String) -> Binding<Bool> {
        let id = wire.id
        return Binding(
            get: { doc.doc.wireIndex(id).map { doc.doc.wires[$0][keyPath: kp] } ?? false },
            set: { v in doc.updateWire(id, key: key) { $0[keyPath: kp] = v } })
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            Text("Wire")
                .font(.system(size: 13, weight: .semibold))
                .foregroundStyle(theme.fg)
                .padding(.horizontal, 16)
                .padding(.top, 4)
            InspectorGroup(title: "Style") {
                CheckRow(title: "Arrow at end", isOn: bind(\.arrowEnd, "arrowEnd"))
                CheckRow(title: "Arrow at start", isOn: bind(\.arrowStart, "arrowStart"))
                CheckRow(title: "Dashed", isOn: bind(\.dashed, "dashed"))
            }
            InspectorGroup(title: "Shape") {
                Text("\(wire.points.count) points · \(max(0, wire.points.count - 1)) segments")
                    .font(UI.uiFont)
                    .foregroundStyle(theme.dimFG)
                Text("Drag a segment to slide it; connected ends stay attached. Drag the square handles to move corners or ends (Shift = 45°).")
                    .font(.system(size: 11))
                    .foregroundStyle(theme.dimFG)
                    .fixedSize(horizontal: false, vertical: true)
                HStack(spacing: 6) {
                    VSButton(title: "Reverse", icon: "arrow.left.arrow.right") {
                        doc.updateWire(wire.id, key: "reverse") { $0.points.reverse() }
                    }
                    VSButton(title: "Delete", icon: "trash") { doc.deleteSelection() }
                }
                TransformButtons(doc: doc)
            }
        }
    }
}

// MARK: - Multiple

struct MultiInspector: View {
    let doc: DocumentModel
    let elements: [Element]
    let wires: [Wire]
    @Environment(\.theme) private var theme

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            Text("\(elements.count + wires.count) items selected")
                .font(.system(size: 13, weight: .semibold))
                .foregroundStyle(theme.fg)
                .padding(.horizontal, 16)
                .padding(.top, 4)
            InspectorGroup(title: "Arrange") {
                VSButton(title: "Enclose in dashed box  (⌘G)", icon: "rectangle.dashed") { doc.encloseSelection() }
                TransformButtons(doc: doc)
                HStack(spacing: 6) {
                    VSButton(title: "Duplicate", icon: "plus.square.on.square") { doc.duplicate() }
                    VSButton(title: "Delete", icon: "trash") { doc.deleteSelection() }
                }
            }
            if !elements.isEmpty {
                InspectorGroup(title: "Labels") {
                    HStack(spacing: 6) {
                        VSButton(title: "Show names") { doc.updateSelected(key: "showName", elements: { $0.showName = true }) }
                        VSButton(title: "Hide names") { doc.updateSelected(key: "showName", elements: { $0.showName = false }) }
                    }
                }
            }
            if !wires.isEmpty {
                InspectorGroup(title: "Wires") {
                    HStack(spacing: 6) {
                        VSButton(title: "Solid") { doc.updateSelected(key: "dashed", wires: { $0.dashed = false }) }
                        VSButton(title: "Dashed") { doc.updateSelected(key: "dashed", wires: { $0.dashed = true }) }
                    }
                    HStack(spacing: 6) {
                        VSButton(title: "Add arrows") { doc.updateSelected(key: "arrowEnd", wires: { $0.arrowEnd = true }) }
                        VSButton(title: "No arrows") {
                            doc.updateSelected(key: "arrowEnd", wires: { $0.arrowEnd = false; $0.arrowStart = false })
                        }
                    }
                }
            }
        }
    }
}

// MARK: - Document

struct DocumentInspector: View {
    let doc: DocumentModel
    @Environment(AppModel.self) private var app
    @Environment(\.theme) private var theme

    static let fonts = ["Helvetica", "Helvetica Neue", "Arial", "Times New Roman", "Palatino", "Georgia",
                        "Avenir Next", "Menlo", "CMU Serif", "Latin Modern Roman"]

    private var availableFonts: [String] {
        let installed = Set(NSFontManager.shared.availableFontFamilies)
        return Self.fonts.filter { installed.contains($0) }
    }

    private func bind<T>(_ kp: WritableKeyPath<DocSettings, T>, _ key: String) -> Binding<T> {
        Binding(get: { doc.doc.settings[keyPath: kp] }, set: { v in doc.updateSettings(key: key) { $0[keyPath: kp] = v } })
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            Text("Drawing")
                .font(.system(size: 13, weight: .semibold))
                .foregroundStyle(theme.fg)
                .padding(.horizontal, 16)
                .padding(.top, 4)
            InspectorGroup(title: "Lines") {
                FieldRow(label: "Line width") { NumberBox(value: bind(\.lineWidth, "lw"), step: 0.25, range: 0.25...6) }
                FieldRow(label: "Dot radius") { NumberBox(value: bind(\.dotRadius, "dot"), step: 0.25, range: 0.5...8) }
                CheckRow(title: "Hop where wires cross", isOn: bind(\.wireJumps, "jumps"))
            }
            InspectorGroup(title: "Labels") {
                FieldRow(label: "Font") {
                    Menu {
                        ForEach(availableFonts, id: \.self) { f in
                            Button(f) { doc.updateSettings(key: "font") { $0.fontFamily = f } }
                        }
                    } label: {
                        HStack {
                            Text(doc.doc.settings.fontFamily).font(.system(size: 13)).foregroundStyle(theme.fg)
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
                FieldRow(label: "Size") { NumberBox(value: bind(\.fontSize, "fs"), step: 1, range: 4...72) }
                CheckRow(title: "Italic labels", isOn: bind(\.italic, "italic"))
            }
            InspectorGroup(title: "Symbols") {
                FieldRow(label: "MOSFET") { StylePicker(selection: bind(\.mosStyle, "mos")) }
                FieldRow(label: "MOS weight") { NumberBox(value: bind(\.mosWeight, "mosw"), step: 0.25, range: 0.5...3) }
                FieldRow(label: "Resistor") { StylePicker(selection: bind(\.resistorStyle, "res")) }
                FieldRow(label: "Inductor") { StylePicker(selection: bind(\.inductorStyle, "ind")) }
                FieldRow(label: "Capacitor") { StylePicker(selection: bind(\.capStyle, "cap")) }
                FieldRow(label: "Bottom plate") {
                    Segmented(options: [(PlateStyle.curved, "Curved"), (PlateStyle.thick, "Thick bar")],
                              selection: bind(\.bottomPlate, "bp"))
                }
                Text("Applies to this whole drawing; wiring is unaffected. Bottom plate sets what the B tool places.")
                    .font(.system(size: 11))
                    .foregroundStyle(theme.dimFG)
                    .fixedSize(horizontal: false, vertical: true)
                VSButton(title: "Use these styles for new drawings", icon: "checkmark.seal") {
                    StyleDefaults.save(doc.doc.settings)
                }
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
        ("W / D", "Wire / diagonal wire"),
        ("N P R C B L", "NMOS PMOS R C C-bottom L"),
        ("V I G H", "V-src I-src ground VDD"),
        ("K A U M T", "block amp op-amp sum text"),
        ("E / ⌘G", "Dashed box / enclose selection"),
        ("1 2 3", "Input / output / inout pin"),
        ("Space", "Rotate (wire: flip bend)"),
        ("X / Y", "Mirror horiz. / vert."),
        ("Arrows", "Nudge (⇧ ×5, ⌥ half)"),
        ("⌥ drag", "Half-grid snap"),
        ("⌘C", "Copy (also as image)"),
        ("⇧⌘C", "Copy drawing as image"),
        ("⌘E", "Export PNG/JPG/SVG/PDF"),
        ("F / ⌘0", "Zoom to fit"),
    ]
}

/// Drop-down for a symbol style enum.
struct StylePicker<T: CaseIterable & Identifiable & Hashable>: View where T.AllCases: RandomAccessCollection {
    @Binding var selection: T
    @Environment(\.theme) private var theme

    private func title(_ v: T) -> String {
        switch v {
        case let m as MOSStyle: return m.title
        case let r as ResistorStyle: return r.title
        case let l as InductorStyle: return l.title
        case let c as CapStyle: return c.title
        default: return "\(v)"
        }
    }

    var body: some View {
        Menu {
            ForEach(T.allCases) { v in
                Button(title(v)) { selection = v }
            }
        } label: {
            HStack {
                Text(title(selection)).font(.system(size: 13)).foregroundStyle(theme.fg)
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
