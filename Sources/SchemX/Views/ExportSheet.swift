import AppKit
import SwiftUI

struct ExportSheet: View {
    @Environment(AppModel.self) private var app
    @Environment(\.theme) private var theme
    @AppStorage("exportFormat") private var formatRaw = ExportFormat.png.rawValue
    @AppStorage("exportScale") private var scale: Double = 4
    @AppStorage("exportMargin") private var margin: Double = 10
    @AppStorage("exportTransparent") private var transparent = false
    @AppStorage("exportOutlines") private var outlines = false
    @AppStorage("exportSelection") private var selectionOnly = false

    private var format: ExportFormat { ExportFormat(rawValue: formatRaw) ?? .png }

    private var options: ExportOptions {
        var o = ExportOptions()
        o.format = format
        o.scale = CGFloat(scale)
        o.margin = CGFloat(margin)
        o.transparent = transparent && format != .jpg
        o.outlineText = outlines
        o.selectionOnly = selectionOnly
        return o
    }

    private var ids: Set<UUID>? {
        guard let d = app.active, selectionOnly, !d.selection.isEmpty else { return nil }
        return d.selection
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 14) {
            Text("Export")
                .font(.system(size: 15, weight: .semibold))
                .foregroundStyle(theme.fg)

            preview

            FieldRow(label: "Format") {
                Segmented(options: ExportFormat.allCases.map { ($0.rawValue, $0.title) }, selection: $formatRaw)
            }
            if format.isRaster {
                FieldRow(label: "Resolution") {
                    Segmented(options: [(1.0, "1×"), (2.0, "2×"), (4.0, "4×"), (8.0, "8×")], selection: $scale)
                }
                Text(sizeText)
                    .font(.system(size: 11))
                    .foregroundStyle(theme.dimFG)
                    .padding(.leading, 82)
            }
            FieldRow(label: "Margin") {
                Segmented(options: [(0.0, "0"), (5.0, "5"), (10.0, "10"), (20.0, "20")], selection: $margin)
            }
            VStack(alignment: .leading, spacing: 8) {
                if format != .jpg {
                    CheckRow(title: "Transparent background", isOn: $transparent)
                }
                if format == .svg {
                    CheckRow(title: "Convert text to outlines (exact look without the font)", isOn: $outlines)
                }
                CheckRow(title: "Selection only", isOn: $selectionOnly)
                    .disabled(app.active?.selection.isEmpty ?? true)
                    .opacity(app.active?.selection.isEmpty ?? true ? 0.5 : 1)
            }
            .padding(.leading, 82)

            HStack(spacing: 8) {
                VSButton(title: "Cancel") { app.showExport = false }
                    .keyboardShortcut(.cancelAction)
                VSButton(title: "Copy to Clipboard", icon: "doc.on.clipboard") {
                    if let d = app.active {
                        let images = Exporter.clipboardImages(d.doc, ids: ids)
                        let pb = NSPasteboard.general
                        pb.clearContents()
                        pb.declareTypes(Array(images.keys), owner: nil)
                        for (t, data) in images { pb.setData(data, forType: t) }
                    }
                    app.showExport = false
                }
                VSButton(title: "Export…", primary: true) { app.export(options: options) }
                    .keyboardShortcut(.defaultAction)
            }
            .padding(.top, 4)
        }
        .padding(20)
        .frame(width: 480)
        .background(theme.sidebar)
    }

    private var sizeText: String {
        guard let d = app.active, let (_, rect) = Exporter.prepare(d.doc, ids: ids, margin: CGFloat(margin)) else { return "" }
        let w = Int(ceil(rect.width * scale)), h = Int(ceil(rect.height * scale))
        return "\(w) × \(h) px · \(Int(72 * scale)) dpi at \(Int(rect.width)) × \(Int(rect.height)) pt"
    }

    @ViewBuilder private var preview: some View {
        let img: NSImage? = {
            guard let d = app.active,
                  let (cg, _) = Exporter.cgImage(d.doc, ids: ids, scale: 2, margin: CGFloat(margin), transparent: false)
            else { return nil }
            return NSImage(cgImage: cg, size: NSSize(width: cg.width, height: cg.height))
        }()
        ZStack {
            RoundedRectangle(cornerRadius: 4).fill(Color.white)
            if let img {
                Image(nsImage: img)
                    .resizable()
                    .interpolation(.high)
                    .aspectRatio(contentMode: .fit)
                    .padding(8)
            } else {
                Text("Nothing to export yet").foregroundStyle(.gray)
            }
        }
        .frame(height: 220)
        .overlay(RoundedRectangle(cornerRadius: 4).strokeBorder(theme.inputBorder))
    }
}
