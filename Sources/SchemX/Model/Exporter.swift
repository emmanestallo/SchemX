import AppKit
import CoreGraphics
import CoreText
import Foundation

enum ExportFormat: String, CaseIterable, Identifiable {
    case png, jpg, svg, pdf
    var id: String { rawValue }
    var title: String { rawValue.uppercased() }
    var isRaster: Bool { self == .png || self == .jpg }
}

struct ExportOptions {
    var format: ExportFormat = .png
    /// Pixels per drawing unit for PNG/JPG (1 unit = 1 pt, so 4× ≈ 288 dpi).
    var scale: CGFloat = 4
    var margin: CGFloat = 10
    var transparent = false
    /// SVG only: convert text to glyph outlines so it looks identical without the font installed.
    var outlineText = false
    var selectionOnly = false
}

enum Exporter {
    static let black = CGColor(srgbRed: 0, green: 0, blue: 0, alpha: 1)
    static let white = CGColor(srgbRed: 1, green: 1, blue: 1, alpha: 1)

    static func prepare(_ doc: Schematic, ids: Set<UUID>?, margin: CGFloat) -> (items: [DrawItem], rect: CGRect)? {
        let items = sceneItems(doc, only: ids)
        let b = itemsBounds(items, doc.settings)
        guard !b.isNull, b.width > 0 || b.height > 0 else { return nil }
        let r = b.insetBy(dx: -margin, dy: -margin)
        // Whole units keep raster edges crisp.
        let rect = CGRect(x: floor(r.minX), y: floor(r.minY), width: ceil(r.maxX) - floor(r.minX), height: ceil(r.maxY) - floor(r.minY))
        return (items, rect)
    }

    static func data(_ doc: Schematic, ids: Set<UUID>?, options o: ExportOptions) -> Data? {
        switch o.format {
        case .png, .jpg: return raster(doc, ids: ids, options: o)
        case .pdf: return pdf(doc, ids: ids, margin: o.margin, transparent: o.transparent)
        case .svg: return svg(doc, ids: ids, margin: o.margin, transparent: o.transparent, outlines: o.outlineText).data(using: .utf8)
        }
    }

    // MARK: Raster

    static func cgImage(_ doc: Schematic, ids: Set<UUID>?, scale: CGFloat, margin: CGFloat, transparent: Bool) -> (CGImage, CGRect)? {
        guard let (items, rect) = prepare(doc, ids: ids, margin: margin) else { return nil }
        let w = Int(ceil(rect.width * scale)), h = Int(ceil(rect.height * scale))
        guard w > 0, h > 0, w * h < 400_000_000,
              let ctx = CGContext(data: nil, width: w, height: h, bitsPerComponent: 8, bytesPerRow: 0,
                                  space: CGColorSpace(name: CGColorSpace.sRGB)!,
                                  bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue) else { return nil }
        if !transparent {
            ctx.setFillColor(white)
            ctx.fill(CGRect(x: 0, y: 0, width: w, height: h))
        }
        ctx.setShouldAntialias(true)
        ctx.interpolationQuality = .high
        ctx.translateBy(x: 0, y: CGFloat(h))
        ctx.scaleBy(x: scale, y: -scale)
        ctx.translateBy(x: -rect.minX, y: -rect.minY)
        Render.draw(items, in: ctx, settings: doc.settings, fg: black, bg: white)
        guard let img = ctx.makeImage() else { return nil }
        return (img, rect)
    }

    static func raster(_ doc: Schematic, ids: Set<UUID>?, options o: ExportOptions) -> Data? {
        let transparent = o.format == .png && o.transparent
        guard let (img, rect) = cgImage(doc, ids: ids, scale: o.scale, margin: o.margin, transparent: transparent) else { return nil }
        let rep = NSBitmapImageRep(cgImage: img)
        rep.size = rect.size  // records 72·scale dpi so the image lands at its natural size in documents
        if o.format == .jpg {
            return rep.representation(using: .jpeg, properties: [.compressionFactor: 0.95])
        }
        return rep.representation(using: .png, properties: [:])
    }

    // MARK: PDF

    static func pdf(_ doc: Schematic, ids: Set<UUID>?, margin: CGFloat, transparent: Bool = false) -> Data? {
        guard let (items, rect) = prepare(doc, ids: ids, margin: margin) else { return nil }
        let data = NSMutableData()
        var box = CGRect(origin: .zero, size: rect.size)
        guard let consumer = CGDataConsumer(data: data as CFMutableData),
              let ctx = CGContext(consumer: consumer, mediaBox: &box, nil) else { return nil }
        ctx.beginPDFPage(nil)
        if !transparent {
            ctx.setFillColor(white)
            ctx.fill(box)
        }
        ctx.translateBy(x: 0, y: rect.height)
        ctx.scaleBy(x: 1, y: -1)
        ctx.translateBy(x: -rect.minX, y: -rect.minY)
        Render.draw(items, in: ctx, settings: doc.settings, fg: black, bg: white)
        ctx.endPDFPage()
        ctx.closePDF()
        return data as Data
    }

    // MARK: SVG

    static func fmt(_ v: CGFloat) -> String {
        let r = (v * 1000).rounded() / 1000
        if r == r.rounded() { return String(Int(r)) }
        var s = String(format: "%.3f", Double(r))
        while s.hasSuffix("0") { s.removeLast() }
        return s
    }

    static func svgPath(_ p: CGPath) -> String {
        var d = ""
        p.applyWithBlock { el in
            let e = el.pointee
            switch e.type {
            case .moveToPoint:
                d += "M\(fmt(e.points[0].x)) \(fmt(e.points[0].y))"
            case .addLineToPoint:
                d += "L\(fmt(e.points[0].x)) \(fmt(e.points[0].y))"
            case .addQuadCurveToPoint:
                d += "Q\(fmt(e.points[0].x)) \(fmt(e.points[0].y)) \(fmt(e.points[1].x)) \(fmt(e.points[1].y))"
            case .addCurveToPoint:
                d += "C\(fmt(e.points[0].x)) \(fmt(e.points[0].y)) \(fmt(e.points[1].x)) \(fmt(e.points[1].y)) \(fmt(e.points[2].x)) \(fmt(e.points[2].y))"
            case .closeSubpath:
                d += "Z"
            @unknown default:
                break
            }
        }
        return d
    }

    static func escape(_ s: String) -> String {
        s.replacingOccurrences(of: "&", with: "&amp;")
            .replacingOccurrences(of: "<", with: "&lt;")
            .replacingOccurrences(of: ">", with: "&gt;")
            .replacingOccurrences(of: "\"", with: "&quot;")
    }

    static func svg(_ doc: Schematic, ids: Set<UUID>?, margin: CGFloat, transparent: Bool, outlines: Bool) -> String {
        guard let (items, rect) = prepare(doc, ids: ids, margin: margin) else {
            return "<svg xmlns=\"http://www.w3.org/2000/svg\" width=\"1\" height=\"1\"/>\n"
        }
        let s = doc.settings
        var out = """
        <?xml version="1.0" encoding="UTF-8"?>
        <svg xmlns="http://www.w3.org/2000/svg" width="\(fmt(rect.width))pt" height="\(fmt(rect.height))pt" \
        viewBox="\(fmt(rect.minX)) \(fmt(rect.minY)) \(fmt(rect.width)) \(fmt(rect.height))">

        """
        if !transparent {
            out += "<rect x=\"\(fmt(rect.minX))\" y=\"\(fmt(rect.minY))\" width=\"\(fmt(rect.width))\" height=\"\(fmt(rect.height))\" fill=\"#ffffff\"/>\n"
        }
        out += "<g fill=\"none\" stroke=\"#000000\" stroke-linecap=\"round\" stroke-linejoin=\"miter\" stroke-miterlimit=\"4\">\n"
        for it in items {
            switch it {
            case .stroke(let p, let w, let dashed):
                var attrs = "stroke-width=\"\(fmt(w))\""
                if dashed {
                    attrs += " stroke-linecap=\"butt\" stroke-dasharray=\"\(Render.dashPattern(w).map(fmt).joined(separator: " "))\""
                }
                out += "<path d=\"\(svgPath(p))\" \(attrs)/>\n"
            case .fill(let p):
                out += "<path d=\"\(svgPath(p))\" fill=\"#000000\" stroke=\"none\"/>\n"
            case .fillBG(let p):
                out += "<path d=\"\(svgPath(p))\" fill=\"#ffffff\" stroke=\"none\"/>\n"
            case .text(let t):
                let lay = TextEngine.layout(t, s)
                if outlines {
                    out += "<path d=\"\(svgPath(TextEngine.outline(lay)))\" fill=\"#000000\" stroke=\"none\"/>\n"
                } else {
                    for r in lay.runs {
                        let family = CTFontCopyFamilyName(r.font) as String
                        let traits = CTFontGetSymbolicTraits(r.font)
                        let italic = traits.contains(.traitItalic) ? " font-style=\"italic\"" : ""
                        let bold = traits.contains(.traitBold) ? " font-weight=\"bold\"" : ""
                        let fallback = family.lowercased().contains("times") || family.lowercased().contains("serif") || family.lowercased().contains("palatino") ? "serif" : "sans-serif"
                        out += "<text x=\"\(fmt(r.origin.x))\" y=\"\(fmt(r.origin.y))\" font-family=\"'\(escape(family))', \(fallback)\" font-size=\"\(fmt(CTFontGetSize(r.font)))\"\(italic)\(bold) fill=\"#000000\" stroke=\"none\" xml:space=\"preserve\">\(escape(r.text))</text>\n"
                    }
                    for st in lay.strokes {
                        let cap = st.cap == .round ? "round" : (st.cap == .square ? "square" : "butt")
                        let join = st.join == .round ? "round" : (st.join == .bevel ? "bevel" : "miter")
                        out += "<path d=\"\(svgPath(st.path))\" stroke-width=\"\(fmt(st.width))\" stroke-linecap=\"\(cap)\" stroke-linejoin=\"\(join)\"/>\n"
                    }
                    for f in lay.fills {
                        out += "<path d=\"\(svgPath(f))\" fill=\"#000000\" stroke=\"none\"/>\n"
                    }
                }
            }
        }
        out += "</g>\n</svg>\n"
        return out
    }

    // MARK: Clipboard

    /// PDF (vector, for Keynote/PowerPoint/Word) and PNG versions of the drawing for the pasteboard.
    static func clipboardImages(_ doc: Schematic, ids: Set<UUID>?) -> [NSPasteboard.PasteboardType: Data] {
        var out: [NSPasteboard.PasteboardType: Data] = [:]
        if let pdf = pdf(doc, ids: ids, margin: 4) { out[.pdf] = pdf }
        var o = ExportOptions()
        o.format = .png
        o.scale = 4
        o.margin = 4
        if let png = raster(doc, ids: ids, options: o) { out[.png] = png }
        return out
    }
}
