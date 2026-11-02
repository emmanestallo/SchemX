import CoreGraphics
import CoreText
import Foundation

enum HAlign { case left, center, right }
enum VAlign { case top, middle, bottom }

/// A block of (possibly multi-line) label text placed at `anchor`, always drawn upright.
struct TextItem {
    var lines: [String]
    var anchor: CGPoint
    var h: HAlign = .center
    var v: VAlign = .middle
    var size: CGFloat
    var italic: Bool? = nil
}

struct GlyphRun {
    var text: String
    var font: CTFont
    /// Baseline start, in y-down drawing coordinates.
    var origin: CGPoint
    var width: CGFloat
}

struct TextLayout {
    var runs: [GlyphRun] = []
    /// Overline bars: start, end, thickness.
    var bars: [(CGPoint, CGPoint, CGFloat)] = []
    var bounds: CGRect = .null
}

/// Lightweight LaTeX-like markup:
///   `V_{DD}` or `V_DD` subscript · `x^2` superscript · `\phi`, `\omega`, `\Delta` Greek ·
///   `\bar{\phi}_1` overline · `\_` literal underscore.
enum TextEngine {
    struct Segment {
        var text: String
        var level: Int
        var overline: Bool
    }

    static let symbols: [String: String] = [
        "alpha": "α", "beta": "β", "gamma": "γ", "delta": "δ", "epsilon": "ε", "varepsilon": "ε", "zeta": "ζ",
        "eta": "η", "theta": "θ", "kappa": "κ", "lambda": "λ", "mu": "μ", "nu": "ν", "xi": "ξ", "pi": "π",
        "rho": "ρ", "sigma": "σ", "tau": "τ", "phi": "φ", "varphi": "ϕ", "chi": "χ", "psi": "ψ", "omega": "ω",
        "Gamma": "Γ", "Delta": "Δ", "Theta": "Θ", "Lambda": "Λ", "Pi": "Π", "Sigma": "Σ", "Phi": "Φ",
        "Psi": "Ψ", "Omega": "Ω",
        "infty": "∞", "pm": "±", "mp": "∓", "times": "×", "cdot": "·", "div": "÷", "approx": "≈",
        "leq": "≤", "geq": "≥", "neq": "≠", "deg": "°", "circ": "∘", "to": "→", "rightarrow": "→",
        "leftarrow": "←", "sqrt": "√", "parallel": "∥", "propto": "∝", "partial": "∂", "int": "∫",
        "sum": "∑", "nabla": "∇", "minus": "−",
    ]

    nonisolated(unsafe) private static var fontCache: [String: CTFont] = [:]

    static func font(_ family: String, _ size: CGFloat, _ italic: Bool) -> CTFont {
        let key = "\(family)|\(size)|\(italic)"
        if let f = fontCache[key] { return f }
        var f = CTFontCreateWithName(family as CFString, size, nil)
        if italic, let it = CTFontCreateCopyWithSymbolicTraits(f, size, nil, .traitItalic, .traitItalic) {
            f = it
        }
        fontCache[key] = f
        return f
    }

    // MARK: Parsing

    static func parse(_ s: String) -> [Segment] {
        var out: [Segment] = []
        let chars = Array(s)
        var i = 0
        parse(into: &out, chars, &i, level: 0, overline: false, inGroup: false)
        // Merge neighbours with identical style.
        var merged: [Segment] = []
        for seg in out where !seg.text.isEmpty {
            if let last = merged.last, last.level == seg.level, last.overline == seg.overline {
                merged[merged.count - 1].text += seg.text
            } else {
                merged.append(seg)
            }
        }
        return merged
    }

    private static func readCommand(_ c: [Character], _ i: inout Int) -> String {
        var name = ""
        while i < c.count, c[i].isLetter { name.append(c[i]); i += 1 }
        return name
    }

    /// Parses one "atom" after `_`, `^` or `\bar`: a {group}, a \command or an alphanumeric run.
    private static func parseAtom(into out: inout [Segment], _ c: [Character], _ i: inout Int,
                                  level: Int, overline: Bool, wordRun: Bool) {
        guard i < c.count else { return }
        if c[i] == "{" {
            i += 1
            parse(into: &out, c, &i, level: level, overline: overline, inGroup: true)
        } else if c[i] == "\\" {
            i += 1
            let name = readCommand(c, &i)
            if name.isEmpty, i < c.count {
                out.append(Segment(text: String(c[i]), level: level, overline: overline))
                i += 1
            } else {
                out.append(Segment(text: symbols[name] ?? name, level: level, overline: overline))
            }
        } else if wordRun {
            var run = ""
            while i < c.count, c[i].isLetter || c[i].isNumber { run.append(c[i]); i += 1 }
            if run.isEmpty { run.append(c[i]); i += 1 }
            out.append(Segment(text: run, level: level, overline: overline))
        } else {
            out.append(Segment(text: String(c[i]), level: level, overline: overline))
            i += 1
        }
    }

    private static func parse(into out: inout [Segment], _ c: [Character], _ i: inout Int,
                              level: Int, overline: Bool, inGroup: Bool) {
        var buf = ""
        func flush() {
            if !buf.isEmpty { out.append(Segment(text: buf, level: level, overline: overline)); buf = "" }
        }
        while i < c.count {
            let ch = c[i]
            if ch == "}" {
                i += 1
                if inGroup { flush(); return }
                continue
            }
            if ch == "{" {
                flush()
                i += 1
                parse(into: &out, c, &i, level: level, overline: overline, inGroup: true)
                continue
            }
            if ch == "\\" {
                i += 1
                guard i < c.count else { buf.append("\\"); break }
                if c[i].isLetter {
                    let name = readCommand(c, &i)
                    if name == "bar" || name == "overline" {
                        flush()
                        while i < c.count, c[i] == " " { i += 1 }
                        parseAtom(into: &out, c, &i, level: level, overline: true, wordRun: false)
                    } else if let sym = symbols[name] {
                        buf += sym
                        if i < c.count, c[i] == " " { i += 1 }
                    } else {
                        buf += "\\" + name
                    }
                } else {
                    buf.append(c[i])
                    i += 1
                }
                continue
            }
            if ch == "_" || ch == "^" {
                flush()
                i += 1
                let nl = level + (ch == "_" ? -1 : 1)
                parseAtom(into: &out, c, &i, level: max(-2, min(2, nl)), overline: overline, wordRun: true)
                continue
            }
            buf.append(ch)
            i += 1
        }
        flush()
    }

    // MARK: Layout

    static func width(_ text: String, _ font: CTFont) -> CGFloat {
        let line = makeLine(text, font)
        return CGFloat(CTLineGetTypographicBounds(line, nil, nil, nil))
    }

    static func makeLine(_ text: String, _ font: CTFont) -> CTLine {
        let attrs: [NSAttributedString.Key: Any] = [
            NSAttributedString.Key(kCTFontAttributeName as String): font,
            NSAttributedString.Key(kCTForegroundColorFromContextAttributeName as String): true,
        ]
        return CTLineCreateWithAttributedString(NSAttributedString(string: text, attributes: attrs))
    }

    static func layout(_ item: TextItem, _ s: DocSettings) -> TextLayout {
        let italic = item.italic ?? s.italic
        let size = item.size
        let base = font(s.fontFamily, size, italic)
        let capH = CTFontGetCapHeight(base)
        let lineH = size * 1.22
        let n = CGFloat(max(1, item.lines.count))
        let firstBaseline: CGFloat
        switch item.v {
        case .middle: firstBaseline = item.anchor.y - (n - 1) * lineH / 2 + capH / 2
        case .top: firstBaseline = item.anchor.y + capH
        case .bottom: firstBaseline = item.anchor.y - (n - 1) * lineH - size * 0.2
        }
        var lay = TextLayout()
        for (li, line) in item.lines.enumerated() {
            var x: CGFloat = 0
            var runs: [(GlyphRun, Bool)] = []
            for seg in parse(line) {
                let lvl = CGFloat(seg.level)
                let f = font(s.fontFamily, size * pow(0.7, abs(lvl)), italic)
                let shift: CGFloat = lvl < 0 ? size * 0.24 * -lvl : -size * 0.36 * lvl
                let w = width(seg.text, f)
                runs.append((GlyphRun(text: seg.text, font: f, origin: P(x, shift), width: w), seg.overline))
                x += w
            }
            let x0: CGFloat
            switch item.h {
            case .left: x0 = item.anchor.x
            case .center: x0 = item.anchor.x - x / 2
            case .right: x0 = item.anchor.x - x
            }
            let baseline = firstBaseline + CGFloat(li) * lineH
            if runs.isEmpty {
                lay.bounds = lay.bounds.union(CGRect(x: x0, y: baseline - capH, width: 0, height: capH))
            }
            for (var r, over) in runs {
                r.origin = P(x0 + r.origin.x, baseline + r.origin.y)
                let asc = CTFontGetAscent(r.font), desc = CTFontGetDescent(r.font)
                lay.bounds = lay.bounds.union(CGRect(x: r.origin.x, y: r.origin.y - asc, width: r.width, height: asc + desc))
                if over {
                    let y = r.origin.y - CTFontGetCapHeight(r.font) - size * 0.13
                    let inset = r.width * 0.06
                    lay.bars.append((P(r.origin.x + inset, y), P(r.origin.x + r.width - inset, y), size * 0.07))
                }
                lay.runs.append(r)
            }
        }
        return lay
    }

    // MARK: Drawing

    /// Draws into a context whose user space is y-down.
    static func draw(_ lay: TextLayout, in ctx: CGContext, color: CGColor) {
        for r in lay.runs {
            let line = makeLine(r.text, r.font)
            ctx.saveGState()
            ctx.setFillColor(color)
            ctx.textMatrix = .identity
            ctx.translateBy(x: r.origin.x, y: r.origin.y)
            ctx.scaleBy(x: 1, y: -1)
            ctx.textPosition = .zero
            CTLineDraw(line, ctx)
            ctx.restoreGState()
        }
        for (a, b, w) in lay.bars {
            ctx.saveGState()
            ctx.setStrokeColor(color)
            ctx.setLineWidth(w)
            ctx.setLineCap(.butt)
            ctx.setLineDash(phase: 0, lengths: [])
            ctx.move(to: a)
            ctx.addLine(to: b)
            ctx.strokePath()
            ctx.restoreGState()
        }
    }

    /// Glyph outlines of the laid-out text (y-down), for font-independent SVG.
    static func outline(_ lay: TextLayout) -> CGPath {
        let path = CGMutablePath()
        for r in lay.runs {
            let line = makeLine(r.text, r.font)
            guard let runs = CTLineGetGlyphRuns(line) as? [CTRun] else { continue }
            for run in runs {
                let count = CTRunGetGlyphCount(run)
                guard count > 0 else { continue }
                var glyphs = [CGGlyph](repeating: 0, count: count)
                var pos = [CGPoint](repeating: .zero, count: count)
                CTRunGetGlyphs(run, CFRange(location: 0, length: 0), &glyphs)
                CTRunGetPositions(run, CFRange(location: 0, length: 0), &pos)
                var runFont = r.font
                let attrs = CTRunGetAttributes(run) as NSDictionary
                if let f = attrs[kCTFontAttributeName as String] {
                    runFont = f as! CTFont
                }
                for k in 0..<count {
                    var t = CGAffineTransform(a: 1, b: 0, c: 0, d: -1,
                                              tx: r.origin.x + pos[k].x, ty: r.origin.y - pos[k].y)
                    if let gp = CTFontCreatePathForGlyph(runFont, glyphs[k], &t) { path.addPath(gp) }
                }
            }
        }
        for (a, b, w) in lay.bars {
            path.addRect(CGRect(x: a.x, y: a.y - w / 2, width: b.x - a.x, height: w))
        }
        return path
    }
}
