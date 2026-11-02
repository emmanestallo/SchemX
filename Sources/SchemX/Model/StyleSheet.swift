import AppKit
import CoreGraphics

/// Developer helper (`SchemX --style-sheet out.png`): every symbol style side by side, drawn by the real renderer.
enum StyleSheet {
    struct Cell {
        let caption: String
        let doc: Schematic
    }

    static func cells() -> [(String, [Cell])] {
        func doc(_ f: (inout DocSettings) -> Void, _ els: [Element]) -> Schematic {
            var d = Schematic()
            f(&d.settings)
            d.elements = els
            return d
        }
        func el(_ k: Kind, _ x: CGFloat, _ name: String, plate: PlateStyle = .flat) -> Element {
            var e = Element.make(k)
            e.pos = P(x, 0)
            e.name = name
            e.plate = plate
            return e
        }
        let letters = ["A", "B", "C", "D"]
        let mos = MOSStyle.allCases.enumerated().map { i, st in
            Cell(caption: "\(letters[i]) · \(st.title)",
                 doc: doc({ $0.mosStyle = st }, [el(.nmos, -30, "M_1"), el(.pmos, 40, "M_2")]))
        }
        let res = ResistorStyle.allCases.enumerated().map { i, st in
            Cell(caption: "\(letters[i]) · \(st.title)", doc: doc({ $0.resistorStyle = st }, [el(.resistor, 0, "R_1")]))
        }
        let ind = InductorStyle.allCases.enumerated().map { i, st in
            Cell(caption: "\(letters[i]) · \(st.title)", doc: doc({ $0.inductorStyle = st }, [el(.inductor, 0, "L_1")]))
        }
        let capCombos: [(CapStyle, PlateStyle)] = [(.standard, .curved), (.standard, .thick), (.wide, .curved), (.compact, .curved)]
        let cap = capCombos.enumerated().map { i, combo in
            Cell(caption: "\(letters[i]) · \(combo.0.title), \(combo.1 == .curved ? "curved" : "thick bar")",
                 doc: doc({ $0.capStyle = combo.0 }, [el(.capacitor, -25, "C_1"), el(.capacitor, 35, "C_2", plate: combo.1)]))
        }
        return [("MOSFET", mos), ("Resistor", res), ("Inductor", ind), ("Capacitor", cap)]
    }

    static func render(to path: String) {
        let rows = cells()
        let cellW: CGFloat = 175, cellH: CGFloat = 125, headW: CGFloat = 95, scale: CGFloat = 3
        let W = headW + cellW * 4, H = cellH * CGFloat(rows.count)
        let ctx = CGContext(data: nil, width: Int(W * scale), height: Int(H * scale), bitsPerComponent: 8, bytesPerRow: 0,
                            space: CGColorSpace(name: CGColorSpace.sRGB)!,
                            bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)!
        ctx.setFillColor(Exporter.white)
        ctx.fill(CGRect(x: 0, y: 0, width: W * scale, height: H * scale))
        ctx.translateBy(x: 0, y: H * scale)
        ctx.scaleBy(x: scale, y: -scale)
        let grey = CGColor(srgbRed: 0.55, green: 0.55, blue: 0.55, alpha: 1)
        let rule = CGColor(srgbRed: 0.88, green: 0.88, blue: 0.88, alpha: 1)
        let textS = DocSettings()
        for (r, (title, cells)) in rows.enumerated() {
            let y0 = CGFloat(r) * cellH
            if r > 0 {
                ctx.setStrokeColor(rule)
                ctx.setLineWidth(0.6)
                ctx.move(to: P(0, y0)); ctx.addLine(to: P(W, y0)); ctx.strokePath()
            }
            let head = TextEngine.layout(TextItem(lines: [title], anchor: P(12, y0 + cellH / 2), h: .left, v: .middle, size: 13), textS)
            TextEngine.draw(head, in: ctx, color: Exporter.black)
            for (c, cell) in cells.enumerated() {
                let items = sceneItems(cell.doc)
                let b = itemsBounds(items, cell.doc.settings)
                let cx = headW + CGFloat(c) * cellW + cellW / 2, cy = y0 + cellH / 2 - 8
                ctx.saveGState()
                ctx.translateBy(x: cx - b.midX, y: cy - b.midY)
                Render.draw(items, in: ctx, settings: cell.doc.settings, fg: Exporter.black, bg: Exporter.white)
                ctx.restoreGState()
                let cap = TextEngine.layout(TextItem(lines: [cell.caption], anchor: P(cx, y0 + cellH - 10), h: .center, v: .bottom, size: 9.5), textS)
                TextEngine.draw(cap, in: ctx, color: grey)
            }
        }
        let rep = NSBitmapImageRep(cgImage: ctx.makeImage()!)
        try? rep.representation(using: .png, properties: [:])?.write(to: URL(fileURLWithPath: path))
    }
}
