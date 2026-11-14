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

/// A line drawn as part of typeset text (fraction rules, radicals, accents, delimiters).
struct TextStroke {
    var path: CGPath
    var width: CGFloat
    var cap: CGLineCap = .butt
    var join: CGLineJoin = .miter
}

struct TextLayout {
    var runs: [GlyphRun] = []
    var strokes: [TextStroke] = []
    var fills: [CGPath] = []
    var bounds: CGRect = .null
}

// MARK: - Math boxes

/// A laid-out piece of text. Coordinates are y-down relative to the baseline start;
/// `ascent`/`depth`/`inkTop`/`inkBottom` are distances above/below the baseline.
struct MathBox {
    var width: CGFloat = 0
    var ascent: CGFloat = 0
    var depth: CGFloat = 0
    var inkTop: CGFloat = 0
    var inkBottom: CGFloat = 0
    var runs: [GlyphRun] = []
    var strokes: [TextStroke] = []
    var fills: [CGPath] = []
    /// Plain text: scripts use fixed offsets (so the classic `V_{DD}` look never changes).
    var simple = false
    /// tan(slant) of a single italic run, for accent skew and italic correction.
    var slant: CGFloat = 0

    mutating func add(_ b: MathBox, _ dx: CGFloat, _ dy: CGFloat) {
        for var r in b.runs {
            r.origin.x += dx
            r.origin.y += dy
            runs.append(r)
        }
        if dx != 0 || dy != 0 {
            var t = CGAffineTransform(translationX: dx, y: dy)
            for s in b.strokes {
                var s2 = s
                s2.path = s.path.copy(using: &t) ?? s.path
                strokes.append(s2)
            }
            for f in b.fills { fills.append(f.copy(using: &t) ?? f) }
        } else {
            strokes += b.strokes
            fills += b.fills
        }
        width = max(width, dx + b.width)
        ascent = max(ascent, b.ascent - dy)
        depth = max(depth, b.depth + dy)
        inkTop = max(inkTop, b.inkTop - dy)
        inkBottom = max(inkBottom, b.inkBottom + dy)
    }

    mutating func addStroke(_ p: CGPath, _ w: CGFloat, cap: CGLineCap = .butt, join: CGLineJoin = .miter) {
        strokes.append(TextStroke(path: p, width: w, cap: cap, join: join))
        cover(p.boundingBoxOfPath.insetBy(dx: -w / 2, dy: -w / 2))
    }

    mutating func addFill(_ p: CGPath) {
        fills.append(p)
        cover(p.boundingBoxOfPath)
    }

    /// Grows the vertical extent to include `r` (y-down, baseline-relative). Width is left alone.
    mutating func cover(_ r: CGRect) {
        guard !r.isNull else { return }
        ascent = max(ascent, -r.minY)
        depth = max(depth, r.maxY)
        inkTop = max(inkTop, -r.minY)
        inkBottom = max(inkBottom, r.maxY)
    }
}

enum MClass { case ord, op, bin, rel, open, close, punct }
enum StyleOverride { case auto, roman, italic, bold, boldItalic }
enum FontStyle: Hashable { case regular, italic, bold, boldItalic }
enum AccentKind { case bar, overline, underline, hat, widehat, check, tilde, widetilde, dot, ddot, vec, overrightarrow, overleftarrow }

indirect enum MNode {
    case text(String, upright: Bool, cls: MClass)
    case group([MNode])
    case scripts(MNode, sub: MNode?, sup: MNode?)
    /// `shrink`: script levels added to numerator and denominator (\dfrac 0, \tfrac 1, \frac -1 = auto).
    case frac(MNode, MNode, bar: Bool, shrink: Int)
    case sqrt(MNode, index: MNode?)
    case accent(AccentKind, MNode)
    case delimited(String, [MNode], String)
    case bigDelim(String, CGFloat, MClass)
    /// Horizontal space in em (negative allowed).
    case space(CGFloat)
    case stack(over: MNode?, MNode, under: MNode?)
    /// Font style and/or math-mode switch (`$…$`, \text, \mathrm, \operatorname…).
    case styled(StyleOverride?, math: Bool?, [MNode], MClass)
    case bigOp(String)
}

struct MathEnv {
    var family: String
    var base: CGFloat
    var docItalic: Bool
    var level = 0
    var math = false
    var style: StyleOverride = .auto
    /// Fraction nesting: a top-level \frac is full size (labels must stay legible), nested ones shrink.
    var fracDepth = 0
    var size: CGFloat { base * pow(0.7, CGFloat(min(level, 2))) }
    func script(_ n: Int = 1) -> MathEnv {
        var e = self
        e.level += n
        return e
    }
}

/// LaTeX-style label markup.
///
/// Anywhere in a label: `V_{DD}` / `V_DD` subscripts, `x^2`, `\phi` Greek, `\bar{\phi}_1`, `\frac{a}{b}`,
/// `\sqrt{x}`, `\hat{x}`… Inside `$…$` the text is typeset as TeX math: italic variables, upright digits,
/// operator spacing, `-` as a minus sign, spaces ignored, single-token scripts.
enum TextEngine {
    // MARK: Symbols

    static let greekLower: [String: String] = [
        "alpha": "α", "beta": "β", "gamma": "γ", "delta": "δ", "epsilon": "ϵ", "varepsilon": "ε", "zeta": "ζ",
        "eta": "η", "theta": "θ", "vartheta": "ϑ", "iota": "ι", "kappa": "κ", "lambda": "λ", "mu": "μ", "nu": "ν",
        "xi": "ξ", "pi": "π", "varpi": "ϖ", "rho": "ρ", "varrho": "ϱ", "sigma": "σ", "varsigma": "ς", "tau": "τ",
        "upsilon": "υ", "phi": "φ", "varphi": "ϕ", "chi": "χ", "psi": "ψ", "omega": "ω",
    ]
    static let greekUpper: [String: String] = [
        "Gamma": "Γ", "Delta": "Δ", "Theta": "Θ", "Lambda": "Λ", "Xi": "Ξ", "Pi": "Π", "Sigma": "Σ",
        "Upsilon": "Υ", "Phi": "Φ", "Psi": "Ψ", "Omega": "Ω",
    ]
    static let binOps: [String: String] = [
        "pm": "±", "mp": "∓", "times": "×", "cdot": "·", "div": "÷", "circ": "∘", "ast": "∗", "star": "⋆",
        "bullet": "•", "oplus": "⊕", "ominus": "⊖", "otimes": "⊗", "odot": "⊙", "cup": "∪", "cap": "∩",
        "wedge": "∧", "land": "∧", "vee": "∨", "lor": "∨", "setminus": "∖", "minus": "−",
    ]
    static let relations: [String: String] = [
        "approx": "≈", "leq": "≤", "le": "≤", "geq": "≥", "ge": "≥", "neq": "≠", "ne": "≠", "equiv": "≡",
        "sim": "∼", "simeq": "≃", "cong": "≅", "propto": "∝", "ll": "≪", "gg": "≫", "to": "→",
        "rightarrow": "→", "leftarrow": "←", "gets": "←", "leftrightarrow": "↔", "Rightarrow": "⇒",
        "Leftarrow": "⇐", "Leftrightarrow": "⇔", "implies": "⟹", "iff": "⟺", "longrightarrow": "⟶",
        "longleftarrow": "⟵", "mapsto": "↦", "uparrow": "↑", "downarrow": "↓", "updownarrow": "↕",
        "in": "∈", "notin": "∉", "ni": "∋", "subset": "⊂", "supset": "⊃", "subseteq": "⊆", "supseteq": "⊇",
        "parallel": "∥", "perp": "⊥", "mid": "∣", "triangleq": "≜", "doteq": "≐", "coloneqq": "≔",
    ]
    static let ordSymbols: [String: String] = [
        "infty": "∞", "partial": "∂", "nabla": "∇", "ell": "ℓ", "hbar": "ħ", "prime": "′", "emptyset": "∅",
        "varnothing": "∅", "forall": "∀", "exists": "∃", "neg": "¬", "angle": "∠", "triangle": "△",
        "deg": "°", "degree": "°", "ldots": "…", "dots": "…", "cdots": "⋯", "vdots": "⋮", "ddots": "⋱",
        "Re": "ℜ", "Im": "ℑ", "aleph": "ℵ", "therefore": "∴", "because": "∵", "surd": "√", "top": "⊤",
        "bot": "⊥", "vert": "|", "Vert": "‖", "backslash": "\\", "ohm": "Ω", "micro": "µ", "AA": "Å",
        "dagger": "†", "checkmark": "✓", "square": "□", "diamond": "◇", "sharp": "♯", "flat": "♭",
        "circledR": "®", "copyright": "©",
    ]
    static let openSymbols: [String: String] = ["langle": "⟨", "lbrace": "{", "lfloor": "⌊", "lceil": "⌈", "lbrack": "["]
    static let closeSymbols: [String: String] = ["rangle": "⟩", "rbrace": "}", "rfloor": "⌋", "rceil": "⌉", "rbrack": "]"]
    static let bigOps: [String: String] = [
        "sum": "∑", "prod": "∏", "coprod": "∐", "int": "∫", "iint": "∬", "iiint": "∭", "oint": "∮",
        "bigcup": "⋃", "bigcap": "⋂", "bigoplus": "⨁", "bigotimes": "⨂", "bigvee": "⋁", "bigwedge": "⋀",
    ]
    static let functions: Set<String> = [
        "sin", "cos", "tan", "sec", "csc", "cot", "sinh", "cosh", "tanh", "coth", "arcsin", "arccos", "arctan",
        "log", "ln", "lg", "exp", "lim", "liminf", "limsup", "max", "min", "sup", "inf", "det", "arg", "dim",
        "ker", "gcd", "Pr", "mod", "bmod", "sgn", "sinc", "erf", "Tr", "tr", "rank",
    ]
    static let accents: [String: AccentKind] = [
        "bar": .bar, "overline": .overline, "underline": .underline, "hat": .hat, "widehat": .widehat,
        "check": .check, "tilde": .tilde, "widetilde": .widetilde, "dot": .dot, "ddot": .ddot, "vec": .vec,
        "overrightarrow": .overrightarrow, "overleftarrow": .overleftarrow,
    ]
    static let spaces: [String: CGFloat] = [
        "quad": 1, "qquad": 2, "enspace": 0.5, "thinspace": 3.0 / 18, "medspace": 4.0 / 18,
        "thickspace": 5.0 / 18, "negthinspace": -3.0 / 18, "space": 0.28,
    ]
    static let doubleStruck: [Character: String] = [
        "C": "ℂ", "N": "ℕ", "P": "ℙ", "Q": "ℚ", "R": "ℝ", "Z": "ℤ", "H": "ℍ", "E": "𝔼", "1": "𝟙",
    ]

    // MARK: Fonts

    nonisolated(unsafe) private static var fontCache: [String: CTFont] = [:]
    nonisolated(unsafe) private static var boxCache: [String: MathBox] = [:]
    nonisolated(unsafe) private static var axisCache: [String: CGFloat] = [:]

    static func font(_ family: String, _ size: CGFloat, _ italic: Bool) -> CTFont {
        font(family, size, style: italic ? .italic : .regular)
    }

    static func font(_ family: String, _ size: CGFloat, style: FontStyle) -> CTFont {
        let key = "\(family)|\(size)|\(style)"
        if let f = fontCache[key] { return f }
        var f = CTFontCreateWithName(family as CFString, size, nil)
        var traits: CTFontSymbolicTraits = []
        if style == .italic || style == .boldItalic { traits.insert(.traitItalic) }
        if style == .bold || style == .boldItalic { traits.insert(.traitBold) }
        if !traits.isEmpty {
            if let t = CTFontCreateCopyWithSymbolicTraits(f, size, nil, traits, traits) {
                f = t
            } else if style == .boldItalic, let t = CTFontCreateCopyWithSymbolicTraits(f, size, nil, .traitBold, .traitBold) {
                f = t
            }
        }
        fontCache[key] = f
        return f
    }

    static func fontFor(_ env: MathEnv, upright: Bool) -> CTFont {
        let st: FontStyle
        switch env.style {
        case .roman: st = .regular
        case .italic: st = .italic
        case .bold: st = .bold
        case .boldItalic: st = .boldItalic
        case .auto: st = env.math ? (upright ? .regular : .italic) : (env.docItalic ? .italic : .regular)
        }
        return font(env.family, env.size, style: st)
    }

    static func xHeight(_ env: MathEnv) -> CGFloat {
        CTFontGetXHeight(font(env.family, env.size, style: .regular))
    }

    /// Math axis (centre of the minus sign) above the baseline.
    static func axis(_ env: MathEnv) -> CGFloat {
        let key = "\(env.family)|\(env.size)"
        if let a = axisCache[key] { return a }
        let b = textBox("−", font(env.family, env.size, style: .regular))
        let a = b.inkTop > 0 ? (b.inkTop - b.inkBottom) / 2 : xHeight(env) / 2
        axisCache[key] = a
        return a
    }

    static func makeLine(_ text: String, _ font: CTFont) -> CTLine {
        let attrs: [NSAttributedString.Key: Any] = [
            NSAttributedString.Key(kCTFontAttributeName as String): font,
            NSAttributedString.Key(kCTForegroundColorFromContextAttributeName as String): true,
        ]
        return CTLineCreateWithAttributedString(NSAttributedString(string: text, attributes: attrs))
    }

    static func width(_ text: String, _ font: CTFont) -> CGFloat {
        CGFloat(CTLineGetTypographicBounds(makeLine(text, font), nil, nil, nil))
    }

    // MARK: Parsing

    static func parse(_ s: String) -> [MNode] {
        Parser(s).parseList(math: false, stop: .end)
    }

    static func mathChar(_ ch: Character) -> MNode {
        let s = String(ch)
        if ch.isLetter {
            let upperGreek = ("Α"..."Ω").contains(ch)
            return .text(s, upright: upperGreek, cls: .ord)
        }
        switch ch {
        case "-": return .text("−", upright: true, cls: .bin)
        case "*": return .text("∗", upright: true, cls: .bin)
        case "'": return .text("′", upright: true, cls: .ord)
        case "~": return .space(0.28)
        case "+", "±", "∓", "×", "÷", "·", "∘", "⊕", "⊗", "∗", "−", "∪", "∩":
            return .text(s, upright: true, cls: .bin)
        case "=", "<", ">", "≤", "≥", "≠", "≈", "≡", "∼", "≃", "≅", "∝", "→", "←", "↔", "⇒", "⇐", "⇔",
             "≪", "≫", "∈", "∉", "⊂", "⊃", "⊆", "⊇", "∥", "⊥", ":", "↦", "≜":
            return .text(s, upright: true, cls: .rel)
        case ",", ";": return .text(s, upright: true, cls: .punct)
        case "(", "[": return .text(s, upright: true, cls: .open)
        case ")", "]", "!", "?": return .text(s, upright: true, cls: .close)
        default: return .text(s, upright: true, cls: .ord)
        }
    }

    private final class Parser {
        enum Stop { case end, brace, dollar, right, bracket }
        let c: [Character]
        var i = 0

        init(_ s: String) { c = Array(s) }

        func hasClosingDollar(from j: Int) -> Bool {
            var k = j
            while k < c.count {
                if c[k] == "\\" { k += 2; continue }
                if c[k] == "$" { return true }
                k += 1
            }
            return false
        }

        func skipSpaces() {
            while i < c.count, c[i] == " " { i += 1 }
        }

        func readName() -> String {
            var name = ""
            while i < c.count, c[i].isLetter { name.append(c[i]); i += 1 }
            return name
        }

        func attach(_ out: inout [MNode], sub: Bool, _ node: MNode) {
            if case .scripts(let b, let s, let p) = out.last, sub ? s == nil : p == nil {
                out[out.count - 1] = .scripts(b, sub: sub ? node : s, sup: sub ? p : node)
                return
            }
            let base = out.popLast() ?? .group([])
            out.append(.scripts(base, sub: sub ? node : nil, sup: sub ? nil : node))
        }

        func parseList(math: Bool, stop: Stop) -> [MNode] {
            var out: [MNode] = []
            var buf = ""
            func flush() {
                if !buf.isEmpty { out.append(.text(buf, upright: true, cls: .ord)); buf = "" }
            }
            func emit(_ n: MNode) {
                if !math, case .text(let s, _, _) = n { buf += s; return }
                flush()
                out.append(n)
            }
            while i < c.count {
                let ch = c[i]
                switch ch {
                case "}":
                    i += 1
                    if stop == .brace { flush(); return out }
                case "]" where stop == .bracket:
                    i += 1
                    flush()
                    return out
                case "$" where stop == .dollar:
                    i += 1
                    flush()
                    return out
                case "$" where !math && hasClosingDollar(from: i + 1):
                    flush()
                    i += 1
                    out.append(.styled(nil, math: true, parseList(math: true, stop: .dollar), .ord))
                case "{":
                    flush()
                    i += 1
                    out.append(.group(parseList(math: math, stop: .brace)))
                case "_", "^":
                    flush()
                    i += 1
                    let arg = math ? parseArg(math: true) : parseTextScript()
                    attach(&out, sub: ch == "_", arg)
                case "\\":
                    i += 1
                    guard i < c.count else { emit(.text("\\", upright: true, cls: .ord)); break }
                    if c[i].isLetter {
                        let name = readName()
                        if name == "right" {
                            if stop == .right { flush(); return out }
                            _ = readDelim()
                            continue
                        }
                        if let n = command(name, math: math) {
                            emit(n)
                            if !math, case .text = n, i < c.count, c[i] == " " { i += 1 }
                        }
                    } else {
                        emit(escape(math: math))
                    }
                default:
                    i += 1
                    if math {
                        if ch == " " || ch == "\t" { continue }
                        out.append(TextEngine.mathChar(ch))
                    } else {
                        buf.append(ch)
                    }
                }
            }
            flush()
            return out
        }

        /// `\` followed by a non-letter (the backslash is already consumed).
        func escape(math: Bool) -> MNode {
            let ch = c[i]
            i += 1
            switch ch {
            case ",": return .space(3.0 / 18)
            case ":", ">": return .space(4.0 / 18)
            case ";": return .space(5.0 / 18)
            case "!": return .space(-3.0 / 18)
            case " ": return math ? .space(0.28) : .text(" ", upright: true, cls: .ord)
            case "{": return .text("{", upright: true, cls: .open)
            case "}": return .text("}", upright: true, cls: .close)
            case "|": return .text("‖", upright: true, cls: .ord)
            default: return .text(String(ch), upright: true, cls: .ord)
            }
        }

        /// One argument: a {group}, a \command or a single character.
        func parseArg(math: Bool) -> MNode {
            skipSpaces()
            guard i < c.count else { return .group([]) }
            let ch = c[i]
            if ch == "{" {
                i += 1
                return .group(parseList(math: math, stop: .brace))
            }
            if ch == "\\" {
                i += 1
                guard i < c.count else { return .text("\\", upright: true, cls: .ord) }
                if c[i].isLetter { return command(readName(), math: math) ?? .group([]) }
                return escape(math: math)
            }
            i += 1
            return math ? TextEngine.mathChar(ch) : .text(String(ch), upright: true, cls: .ord)
        }

        /// Script argument outside math mode: `V_DD` takes the whole alphanumeric run (classic SchemX markup).
        func parseTextScript() -> MNode {
            guard i < c.count else { return .group([]) }
            if c[i] == "{" || c[i] == "\\" { return parseArg(math: false) }
            var run = ""
            while i < c.count, c[i].isLetter || c[i].isNumber { run.append(c[i]); i += 1 }
            if run.isEmpty { run.append(c[i]); i += 1 }
            return .text(run, upright: true, cls: .ord)
        }

        func readDelim() -> String {
            skipSpaces()
            guard i < c.count else { return "" }
            let ch = c[i]
            i += 1
            if ch == "\\" {
                guard i < c.count else { return "" }
                if !c[i].isLetter {
                    let e = c[i]
                    i += 1
                    return e == "|" ? "‖" : String(e)
                }
                switch readName() {
                case "langle": return "⟨"
                case "rangle": return "⟩"
                case "lbrace": return "{"
                case "rbrace": return "}"
                case "lfloor": return "⌊"
                case "rfloor": return "⌋"
                case "lceil": return "⌈"
                case "rceil": return "⌉"
                case "vert", "lvert", "rvert": return "|"
                case "Vert", "lVert", "rVert": return "‖"
                default: return ""
                }
            }
            switch ch {
            case ".": return ""
            case "<": return "⟨"
            case ">": return "⟩"
            default: return String(ch)
            }
        }

        func list(of n: MNode) -> [MNode] {
            if case .group(let l) = n { return l }
            return [n]
        }

        func command(_ name: String, math: Bool) -> MNode? {
            let T = TextEngine.self
            switch name {
            case "frac", "dfrac", "tfrac", "cfrac":
                let n = parseArg(math: math), d = parseArg(math: math)
                return .frac(n, d, bar: true, shrink: name == "dfrac" || name == "cfrac" ? 0 : name == "tfrac" ? 1 : -1)
            case "binom", "dbinom", "tbinom":
                let n = parseArg(math: math), d = parseArg(math: math)
                return .delimited("(", [.frac(n, d, bar: false, shrink: name == "dbinom" ? 0 : name == "tbinom" ? 1 : -1)], ")")
            case "sqrt":
                skipSpaces()
                var index: MNode?
                if i < c.count, c[i] == "[" {
                    i += 1
                    index = .group(parseList(math: math, stop: .bracket))
                }
                return .sqrt(parseArg(math: math), index: index)
            case "left":
                let l = readDelim()
                let body = parseList(math: math, stop: .right)
                return .delimited(l, body, readDelim())
            case "big", "Big", "bigg", "Bigg", "bigl", "Bigl", "biggl", "Biggl",
                 "bigr", "Bigr", "biggr", "Biggr", "bigm", "Bigm", "biggm", "Biggm":
                let scale: CGFloat = name.hasPrefix("Bigg") ? 3.0 : name.hasPrefix("bigg") ? 2.4 : name.hasPrefix("Big") ? 1.8 : 1.2
                let d = readDelim()
                let cls: MClass = name.hasSuffix("l") ? .open : name.hasSuffix("r") ? .close : name.hasSuffix("m") ? .rel
                    : ("([{⟨⌊⌈".contains(d) ? .open : ")]}⟩⌋⌉".contains(d) ? .close : .ord)
                return .bigDelim(d, scale, cls)
            case "overset", "stackrel":
                let o = parseArg(math: math)
                return .stack(over: o, parseArg(math: math), under: nil)
            case "underset":
                let u = parseArg(math: math)
                return .stack(over: nil, parseArg(math: math), under: u)
            case "text", "mbox", "textnormal", "hbox":
                return .styled(nil, math: false, list(of: parseArg(math: false)), .ord)
            case "textrm", "textup":
                return .styled(.roman, math: false, list(of: parseArg(math: false)), .ord)
            case "textit", "emph", "textsl":
                return .styled(.italic, math: false, list(of: parseArg(math: false)), .ord)
            case "textbf":
                return .styled(.bold, math: false, list(of: parseArg(math: false)), .ord)
            case "mathrm", "mathup", "mathsf", "mathtt", "rm":
                return .styled(.roman, math: nil, list(of: parseArg(math: math)), .ord)
            case "mathit", "mathcal", "mathscr", "mathfrak":
                return .styled(.italic, math: nil, list(of: parseArg(math: math)), .ord)
            case "mathbf":
                return .styled(.bold, math: nil, list(of: parseArg(math: math)), .ord)
            case "boldsymbol", "bm":
                return .styled(.boldItalic, math: nil, list(of: parseArg(math: math)), .ord)
            case "operatorname":
                return .styled(.roman, math: nil, list(of: parseArg(math: math)), .op)
            case "mathbb":
                let arg = list(of: parseArg(math: math))
                let mapped: [MNode] = arg.map { n in
                    if case .text(let s, _, let cl) = n, s.count == 1, let d = T.doubleStruck[s.first!] {
                        return .text(d, upright: true, cls: cl)
                    }
                    return .styled(.bold, math: nil, [n], .ord)
                }
                return .styled(.roman, math: nil, mapped, .ord)
            case "displaystyle", "textstyle", "scriptstyle", "limits", "nolimits", "nonumber", "not", "middle":
                return nil
            default:
                break
            }
            if let k = T.accents[name] { return .accent(k, parseArg(math: math)) }
            if let w = T.spaces[name] { return .space(w) }
            if let g = T.greekLower[name] { return .text(g, upright: false, cls: .ord) }
            if let g = T.greekUpper[name] { return .text(g, upright: true, cls: .ord) }
            if let g = T.binOps[name] { return .text(g, upright: true, cls: .bin) }
            if let g = T.relations[name] { return .text(g, upright: true, cls: .rel) }
            if let g = T.ordSymbols[name] { return .text(g, upright: true, cls: .ord) }
            if let g = T.openSymbols[name] { return .text(g, upright: true, cls: .open) }
            if let g = T.closeSymbols[name] { return .text(g, upright: true, cls: .close) }
            if let g = T.bigOps[name] { return math ? .bigOp(g) : .text(g, upright: true, cls: .op) }
            if T.functions.contains(name) {
                let n = name == "bmod" ? "mod" : name
                return .styled(.roman, math: nil, [.text(n, upright: true, cls: .ord)], name == "bmod" ? .bin : .op)
            }
            return .text("\\" + name, upright: true, cls: .ord)
        }
    }

    // MARK: Layout of nodes

    static func textBox(_ s: String, _ f: CTFont) -> MathBox {
        let line = makeLine(s, f)
        var b = MathBox()
        b.width = CGFloat(CTLineGetTypographicBounds(line, nil, nil, nil))
        b.ascent = CTFontGetAscent(f)
        b.depth = CTFontGetDescent(f)
        let ink = CTLineGetBoundsWithOptions(line, .useGlyphPathBounds)
        if !ink.isNull, !ink.isEmpty {
            b.inkTop = max(0, ink.maxY)
            b.inkBottom = max(0, -ink.minY)
        }
        b.runs = [GlyphRun(text: s, font: f, origin: .zero, width: b.width)]
        b.simple = true
        let sl = CTFontGetSlantAngle(f)
        if sl != 0 { b.slant = abs(tan(sl * .pi / 180)) }
        return b
    }

    static func mclass(_ n: MNode) -> MClass? {
        switch n {
        case .text(_, _, let c): return c
        case .space: return nil
        case .scripts(let b, _, _): return mclass(b) ?? .ord
        case .styled(_, _, _, let c): return c
        case .bigDelim(_, _, let c): return c
        case .bigOp: return .op
        case .stack(_, let b, _): return mclass(b) ?? .ord
        default: return .ord
        }
    }

    /// TeX inter-atom spacing in mu (1/18 em).
    static func atomGap(_ l: MClass, _ r: MClass, script: Bool) -> CGFloat {
        switch (l, r) {
        case (.ord, .op), (.op, .ord), (.op, .op), (.close, .op): return 3
        case (.ord, .bin), (.bin, .ord), (.bin, .op), (.bin, .open), (.close, .bin): return script ? 0 : 4
        case (.ord, .rel), (.rel, .ord), (.rel, .op), (.rel, .open), (.close, .rel), (.op, .rel): return script ? 0 : 5
        case (.punct, _): return script ? 0 : 3
        default: return 0
        }
    }

    static func layoutList(_ nodes: [MNode], _ env: MathEnv) -> MathBox {
        let boxes = nodes.map { layout($0, env) }
        var cls: [MClass?] = env.math ? nodes.map(mclass) : Array(repeating: nil, count: nodes.count)
        if env.math {
            let idx = cls.indices.filter { cls[$0] != nil }
            for (k, j) in idx.enumerated() where cls[j] == .bin {
                let prev = k > 0 ? cls[idx[k - 1]] : nil
                let next = k + 1 < idx.count ? cls[idx[k + 1]] : nil
                let badPrev = prev.map { [.bin, .op, .rel, .open, .punct].contains($0) } ?? true
                let badNext = next.map { [.rel, .close, .punct].contains($0) } ?? true
                if badPrev || badNext { cls[j] = .ord }
            }
        }
        var box = MathBox()
        var x: CGFloat = 0
        var prev: MClass?
        for (k, b) in boxes.enumerated() {
            if let c = cls[k] {
                if let p = prev { x += atomGap(p, c, script: env.level > 0) * env.size / 18 }
                prev = c
            }
            box.add(b, x, 0)
            x += b.width
        }
        box.width = x
        if boxes.count == 1 {
            box.simple = boxes[0].simple
            box.slant = boxes[0].slant
        } else if boxes.isEmpty {
            box.simple = true
        }
        return box
    }

    static func layout(_ node: MNode, _ env: MathEnv) -> MathBox {
        switch node {
        case .text(let s, let upright, _):
            return textBox(s, fontFor(env, upright: upright))
        case .group(let l):
            return layoutList(l, env)
        case .styled(let st, let m, let l, _):
            var e = env
            if let st { e.style = st }
            if let m { e.math = m }
            return layoutList(l, e)
        case .space(let em):
            var b = MathBox()
            b.width = em * env.size
            return b
        case .scripts(let base, let sub, let sup):
            return scriptsBox(base, sub, sup, env)
        case .frac(let n, let d, let bar, let shrink):
            return fracBox(n, d, bar: bar, shrink: shrink, env)
        case .sqrt(let body, let index):
            return sqrtBox(body, index, env)
        case .accent(let k, let body):
            return accentBox(k, body, env)
        case .delimited(let l, let list, let r):
            let B = layoutList(list, env)
            let a = axis(env), size = env.size
            let e = max(B.inkTop - a, B.inkBottom + a, 0) + 0.1 * size
            let L = delimBox(l, 2 * e, env), R = delimBox(r, 2 * e, env)
            var b = MathBox()
            b.add(L, 0, 0)
            b.add(B, L.width, 0)
            b.add(R, L.width + B.width, 0)
            b.width = L.width + B.width + R.width
            return b
        case .bigDelim(let d, let scale, _):
            return d.isEmpty ? MathBox() : drawDelim(d, scale * env.size, env)
        case .stack(let over, let base, let under):
            let B = layout(base, env), se = env.script()
            let O = over.map { layout($0, se) }, U = under.map { layout($0, se) }
            let W = max(B.width, O?.width ?? 0, U?.width ?? 0)
            let g = 0.1 * env.size
            var b = MathBox()
            b.add(B, (W - B.width) / 2, 0)
            if let O { b.add(O, (W - O.width) / 2, -(B.inkTop + g + O.inkBottom)) }
            if let U { b.add(U, (W - U.width) / 2, B.inkBottom + g + U.inkTop) }
            b.width = W
            return b
        case .bigOp(let g):
            let scale: CGFloat = "∫∬∭∮".contains(g) ? 1.6 : 1.3
            let B = textBox(g, font(env.family, env.size * scale, style: .regular))
            let center = (B.inkTop - B.inkBottom) / 2
            var b = MathBox()
            b.add(B, 0, center - axis(env))
            b.width = B.width
            return b
        }
    }

    static func scriptsBox(_ base: MNode, _ sub: MNode?, _ sup: MNode?, _ env: MathEnv) -> MathBox {
        let B = layout(base, env)
        let se = env.script()
        let size = env.size, xh = xHeight(env)
        let S = sup.map { layout($0, se) }, D = sub.map { layout($0, se) }
        var u = 0.36 * size, v = 0.24 * size
        if !B.simple {
            u = max(u, B.inkTop - 0.3 * se.size)
            v = max(v, B.inkBottom + 0.1 * se.size)
        }
        if let S { u = max(u, S.inkBottom + xh / 4) }
        if let D { v = max(v, D.inkTop - 0.8 * xh) }
        if let S, let D {
            let gap = (u - S.inkBottom) - (D.inkTop - v)
            let minGap = 0.2 * size
            if gap < minGap { v += minGap - gap }
        }
        let ic = env.math ? B.slant * B.inkTop * 0.4 : 0
        var out = MathBox()
        out.add(B, 0, 0)
        if let S { out.add(S, B.width + ic, -u) }
        if let D { out.add(D, B.width, v) }
        out.width = max(B.width + ic + (S?.width ?? 0), B.width + (D?.width ?? 0))
        if env.math { out.width += 0.04 * size }
        return out
    }

    static func fracBox(_ n: MNode, _ d: MNode, bar: Bool, shrink: Int, _ env: MathEnv) -> MathBox {
        var fe = env.script(shrink >= 0 ? shrink : (env.fracDepth == 0 ? 0 : 1))
        fe.fracDepth += 1
        let N = layout(n, fe), Dn = layout(d, fe)
        let size = env.size, a = axis(env)
        let t: CGFloat = bar ? max(0.055 * size, 0.4) : 0
        let g = (bar ? 0.12 : 0.2) * size
        let pad = 0.1 * size
        let W = max(N.width, Dn.width) + 2 * pad
        var b = MathBox()
        b.add(N, (W - N.width) / 2, -(a + t / 2 + g + N.inkBottom))
        b.add(Dn, (W - Dn.width) / 2, -a + t / 2 + g + Dn.inkTop)
        if bar {
            let p = CGMutablePath()
            p.move(to: P(pad * 0.4, -a))
            p.addLine(to: P(W - pad * 0.4, -a))
            b.addStroke(p, t)
        }
        b.width = W
        return b
    }

    static func sqrtBox(_ body: MNode, _ index: MNode?, _ env: MathEnv) -> MathBox {
        let B = layout(body, env)
        let size = env.size
        let t = max(0.055 * size, 0.4)
        let capH = CTFontGetCapHeight(font(env.family, size, style: .regular))
        let top = max(B.inkTop, capH) + 0.14 * size
        let bot = max(B.inkBottom, 0) + 0.06 * size
        let H = top + bot
        let rw = min(0.62 * size, 0.38 * size + 0.08 * H)
        let I = index.map { layout($0, env.script(2)) }
        let sx = I.map { max(0, $0.width - rw * 0.5) } ?? 0
        let tickY = -bot + H * 0.42
        // y-up geometry, flipped into y-down below.
        let p0 = P(sx, -tickY)
        let p1 = P(sx + 0.22 * rw, -(tickY + 0.07 * size))
        let p2 = P(sx + 0.5 * rw, bot)
        let p3 = P(sx + rw, -top)
        let p4 = P(sx + rw + 0.06 * size + B.width + 0.06 * size, -top)
        var b = MathBox()
        let main = CGMutablePath()
        main.addLines(between: [p0, p1, p2, p3, p4])
        b.addStroke(main, t, cap: .butt, join: .round)
        let heavy = CGMutablePath()
        heavy.addLines(between: [p1, p2])
        b.addStroke(heavy, t * 1.8, cap: .butt, join: .round)
        b.add(B, sx + rw + 0.06 * size, 0)
        if let I { b.add(I, sx + 0.5 * rw - I.width, -(tickY + 0.12 * size + I.inkBottom)) }
        b.width = p4.x + 0.04 * size
        return b
    }

    static func accentBox(_ k: AccentKind, _ body: MNode, _ env: MathEnv) -> MathBox {
        let B = layout(body, env)
        var b = MathBox()
        b.add(B, 0, 0)
        b.width = B.width
        b.simple = B.simple
        let size = env.size
        let t = max(0.06 * size, 0.4)
        let a = max(B.inkTop, xHeight(env))
        let skew = B.simple ? B.slant * a * 0.5 : 0
        let cx = B.width / 2 + skew
        let g = 0.1 * size
        let p = CGMutablePath()
        switch k {
        case .bar, .overline:
            let inset = k == .bar ? B.width * 0.06 : 0
            let y = -(a + 0.13 * size)
            p.move(to: P(inset + skew, y))
            p.addLine(to: P(B.width - inset + skew, y))
            b.addStroke(p, 0.07 * size)
        case .underline:
            let y = max(B.inkBottom, 0) + 0.12 * size
            p.move(to: P(0, y))
            p.addLine(to: P(B.width, y))
            b.addStroke(p, 0.07 * size)
        case .hat, .widehat, .check:
            let w = k == .widehat ? max(0.45 * size, B.width * 0.95) : 0.42 * size
            let h = k == .widehat ? min(0.32 * size, 0.16 * size + 0.04 * w) : 0.17 * size
            let y0 = -(a + g)
            if k == .check {
                p.addLines(between: [P(cx - w / 2, y0 - h), P(cx, y0), P(cx + w / 2, y0 - h)])
            } else {
                p.addLines(between: [P(cx - w / 2, y0), P(cx, y0 - h), P(cx + w / 2, y0)])
            }
            b.addStroke(p, t)
        case .tilde, .widetilde:
            let w = k == .widetilde ? max(0.45 * size, B.width * 0.95) : 0.45 * size
            let h = k == .widetilde ? min(0.22 * size, 0.12 * size + 0.03 * w) : 0.12 * size
            let y0 = -(a + g + h / 2)
            p.move(to: P(cx - w / 2, y0 + h * 0.25))
            p.addCurve(to: P(cx + w / 2, y0 - h * 0.25),
                       control1: P(cx - w * 0.15, y0 - h * 1.1), control2: P(cx + w * 0.15, y0 + h * 1.1))
            b.addStroke(p, t * 1.1, cap: .round, join: .round)
        case .dot, .ddot:
            let r = 0.065 * size
            let y = -(a + g + r)
            let xs = k == .dot ? [cx] : [cx - 0.12 * size, cx + 0.12 * size]
            for x in xs { p.addEllipse(in: CGRect(x: x - r, y: y - r, width: 2 * r, height: 2 * r)) }
            b.addFill(p)
        case .vec, .overrightarrow, .overleftarrow:
            let y = -(a + g + 0.08 * size)
            let x0 = k == .vec ? cx - 0.24 * size : skew
            let x1 = k == .vec ? cx + 0.24 * size : B.width + skew
            let hl = 0.14 * size, hw = 0.09 * size
            p.move(to: P(x0, y))
            p.addLine(to: P(x1, y))
            if k == .overleftarrow {
                p.move(to: P(x0 + hl, y - hw)); p.addLine(to: P(x0, y)); p.addLine(to: P(x0 + hl, y + hw))
            } else {
                p.move(to: P(x1 - hl, y - hw)); p.addLine(to: P(x1, y)); p.addLine(to: P(x1 - hl, y + hw))
            }
            b.addStroke(p, t * 0.9, cap: .round, join: .round)
        }
        return b
    }

    /// A delimiter of total height `H` centred on the math axis; small ones use the font's glyph.
    static func delimBox(_ d: String, _ H: CGFloat, _ env: MathEnv) -> MathBox {
        if d.isEmpty {
            var b = MathBox()
            b.width = 0.1 * env.size
            return b
        }
        if H <= 1.2 * env.size {
            var b = textBox(d, font(env.family, env.size, style: .regular))
            b.simple = false
            return b
        }
        return drawDelim(d, H, env)
    }

    static func drawDelim(_ d: String, _ H: CGFloat, _ env: MathEnv) -> MathBox {
        let size = env.size, a = axis(env)
        let top = -a - H / 2, bot = -a + H / 2, mid = -a
        let t = max(0.055 * size, 0.4)
        let narrow = d == "|" || d == "‖" || d == "/"
        let w = narrow ? 0.32 * size : min(0.55 * size, 0.28 * size + 0.05 * H)
        var key = d
        var mirror = false
        switch d {
        case ")": key = "("; mirror = true
        case "]": key = "["; mirror = true
        case "}": key = "{"; mirror = true
        case "⟩": key = "⟨"; mirror = true
        case "⌋": key = "⌊"; mirror = true
        case "⌉": key = "⌈"; mirror = true
        default: break
        }
        let x0 = 0.18 * w, x1 = 0.85 * w, xm = 0.5 * w
        let p = CGMutablePath()
        var fill = false
        var sw = t * 1.25
        var join = CGLineJoin.miter
        switch key {
        case "(":
            fill = true
            let th = t * (1.3 + 0.25 * H / size)
            let xl = 0.15 * w
            p.move(to: P(x1, top))
            p.addQuadCurve(to: P(x1, bot), control: P(2 * xl - x1, mid))
            p.addQuadCurve(to: P(x1, top), control: P(2 * (xl + th) - x1, mid))
            p.closeSubpath()
        case "[": p.addLines(between: [P(x1, top), P(x0, top), P(x0, bot), P(x1, bot)])
        case "⌊": p.addLines(between: [P(x0, top), P(x0, bot), P(x1, bot)])
        case "⌈": p.addLines(between: [P(x1, top), P(x0, top), P(x0, bot)])
        case "⟨": p.addLines(between: [P(x1, top), P(x0, mid), P(x1, bot)])
        case "{":
            let q = min(0.25 * size, H * 0.15)
            p.move(to: P(x1, top))
            p.addQuadCurve(to: P(xm, top + q), control: P(xm, top))
            p.addLine(to: P(xm, mid - q))
            p.addQuadCurve(to: P(x0, mid), control: P(xm, mid))
            p.addQuadCurve(to: P(xm, mid + q), control: P(xm, mid))
            p.addLine(to: P(xm, bot - q))
            p.addQuadCurve(to: P(x1, bot), control: P(xm, bot))
            sw = t * 1.3
            join = .round
        case "|":
            p.move(to: P(xm, top)); p.addLine(to: P(xm, bot))
        case "‖":
            for x in [xm - 0.07 * size, xm + 0.07 * size] { p.move(to: P(x, top)); p.addLine(to: P(x, bot)) }
        case "/":
            p.move(to: P(x0, bot)); p.addLine(to: P(x1, top))
        default:
            var b = textBox(d, font(env.family, env.size, style: .regular))
            b.simple = false
            return b
        }
        var path: CGPath = p
        if mirror {
            var m = CGAffineTransform(a: -1, b: 0, c: 0, d: 1, tx: w, ty: 0)
            path = p.copy(using: &m) ?? p
        }
        var b = MathBox()
        if fill { b.addFill(path) } else { b.addStroke(path, sw, cap: .butt, join: join) }
        b.width = w
        return b
    }

    // MARK: Layout of labels

    /// One label line, typeset with its baseline at y = 0 (cached: labels are re-laid out on every redraw).
    static func lineBox(_ line: String, family: String, size: CGFloat, italic: Bool) -> MathBox {
        let key = "\(family)|\(size)|\(italic)|\(line)"
        if let b = boxCache[key] { return b }
        let env = MathEnv(family: family, base: size, docItalic: italic)
        let b = layoutList(parse(line), env)
        if boxCache.count > 4000 { boxCache.removeAll() }
        boxCache[key] = b
        return b
    }

    static func layout(_ item: TextItem, _ s: DocSettings) -> TextLayout {
        var lay = TextLayout()
        guard !item.lines.isEmpty else { return lay }
        let italic = item.italic ?? s.italic
        let size = item.size
        let base = font(s.fontFamily, size, italic)
        let capH = CTFontGetCapHeight(base)
        let asc = CTFontGetAscent(base), desc = CTFontGetDescent(base)
        let lineH = size * 1.22
        let boxes = item.lines.map { lineBox($0, family: s.fontFamily, size: size, italic: italic) }
        // Lines taller than plain text with single scripts (fractions, radicals…) get extra room,
        // so ordinary labels keep exactly their classic placement.
        let plainUp = max(asc, 0.36 * size + 0.7 * asc) + 0.01 * size
        let plainDown = max(desc, 0.24 * size + 0.7 * desc) + 0.01 * size
        let extraUp = boxes.map { max(0, $0.ascent - plainUp) }
        let extraDown = boxes.map { max(0, $0.depth - plainDown) }
        var rel: [CGFloat] = []
        var y: CGFloat = 0
        for k in boxes.indices {
            if k > 0 { y += lineH + extraDown[k - 1] + extraUp[k] }
            rel.append(y)
        }
        let first: CGFloat
        switch item.v {
        case .middle: first = item.anchor.y - (-capH - extraUp[0] + y + extraDown[boxes.count - 1]) / 2
        case .top: first = item.anchor.y + capH + extraUp[0]
        case .bottom: first = item.anchor.y - y - size * 0.2 - extraDown[boxes.count - 1]
        }
        for (k, box) in boxes.enumerated() {
            let x0: CGFloat
            switch item.h {
            case .left: x0 = item.anchor.x
            case .center: x0 = item.anchor.x - box.width / 2
            case .right: x0 = item.anchor.x - box.width
            }
            let baseline = first + rel[k]
            if box.runs.isEmpty && box.strokes.isEmpty && box.fills.isEmpty {
                lay.bounds = lay.bounds.union(CGRect(x: x0, y: baseline - capH, width: 0, height: capH))
                continue
            }
            var placed = MathBox()
            placed.add(box, x0, baseline)
            lay.runs += placed.runs
            lay.strokes += placed.strokes
            lay.fills += placed.fills
            lay.bounds = lay.bounds.union(CGRect(x: x0, y: baseline - box.ascent, width: box.width, height: box.ascent + box.depth))
            for st in placed.strokes {
                lay.bounds = lay.bounds.union(st.path.boundingBoxOfPath.insetBy(dx: -st.width / 2, dy: -st.width / 2))
            }
            for f in placed.fills { lay.bounds = lay.bounds.union(f.boundingBoxOfPath) }
        }
        return lay
    }

    /// Texts of the glyph runs a label produces (self-test helper).
    static func runTexts(_ s: String) -> [String] {
        layout(TextItem(lines: [s], anchor: .zero, size: 12), DocSettings()).runs.map(\.text)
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
        for s in lay.strokes {
            ctx.saveGState()
            ctx.setStrokeColor(color)
            ctx.setLineWidth(s.width)
            ctx.setLineCap(s.cap)
            ctx.setLineJoin(s.join)
            ctx.setLineDash(phase: 0, lengths: [])
            ctx.addPath(s.path)
            ctx.strokePath()
            ctx.restoreGState()
        }
        if !lay.fills.isEmpty {
            ctx.saveGState()
            ctx.setFillColor(color)
            for f in lay.fills { ctx.addPath(f) }
            ctx.fillPath()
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
        for s in lay.strokes {
            path.addPath(s.path.copy(strokingWithWidth: s.width, lineCap: s.cap, lineJoin: s.join, miterLimit: 10))
        }
        for f in lay.fills { path.addPath(f) }
        return path
    }
}
