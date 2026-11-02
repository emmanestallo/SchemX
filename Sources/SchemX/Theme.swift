import AppKit
import SwiftUI

extension Color {
    init(hex: UInt32, alpha: Double = 1) {
        self.init(.sRGB,
                  red: Double((hex >> 16) & 0xFF) / 255,
                  green: Double((hex >> 8) & 0xFF) / 255,
                  blue: Double(hex & 0xFF) / 255,
                  opacity: alpha)
    }
}

func cgHex(_ hex: UInt32, _ alpha: CGFloat = 1) -> CGColor {
    CGColor(srgbRed: CGFloat((hex >> 16) & 0xFF) / 255,
            green: CGFloat((hex >> 8) & 0xFF) / 255,
            blue: CGFloat(hex & 0xFF) / 255,
            alpha: alpha)
}

enum ThemeID: String, CaseIterable, Identifiable {
    case darkModern, darkPlus, lightModern

    var id: String { rawValue }

    var displayName: String {
        switch self {
        case .darkModern: return "Dark Modern"
        case .darkPlus: return "Dark+"
        case .lightModern: return "Light Modern"
        }
    }

    var theme: Theme {
        switch self {
        case .darkModern: return .darkModern
        case .darkPlus: return .darkPlus
        case .lightModern: return .lightModern
        }
    }
}

/// Colors used by the drawing canvas (the exported files are always black on white).
struct CanvasPalette {
    var bg: CGColor
    var ink: CGColor
    var gridDot: CGColor
    var gridMajor: CGColor
    var selection: CGColor
    var openPin: CGColor
    var bandFill: CGColor
    var bandStroke: CGColor
    var ghost: CGColor
    var frame: CGColor
}

/// Color tokens named after VS Code's theme keys.
struct Theme {
    var isDark: Bool
    var titleBar: Color
    var titleFG: Color
    var activityBar: Color
    var activityFG: Color
    var activityInactiveFG: Color
    var activityActiveBorder: Color
    var sidebar: Color
    var sidebarFG: Color
    var sectionFG: Color
    var editor: Color
    var fg: Color
    var dimFG: Color
    var border: Color
    var tabBar: Color
    var tabActive: Color
    var tabInactive: Color
    var tabActiveFG: Color
    var tabInactiveFG: Color
    var tabActiveBorder: Color
    var statusBar: Color
    var statusFG: Color
    var statusAccent: Color
    var statusAccentFG: Color
    var listSelection: Color
    var listActiveSelection: Color
    var listHover: Color
    var inputBG: Color
    var inputBorder: Color
    var focusBorder: Color
    var accent: Color
    var buttonBG: Color
    var buttonFG: Color
    var buttonSecondaryBG: Color
    var buttonSecondaryFG: Color
    var badgeBG: Color
    var canvas: CanvasPalette

    static let darkModern = Theme(
        isDark: true,
        titleBar: Color(hex: 0x181818), titleFG: Color(hex: 0xCCCCCC),
        activityBar: Color(hex: 0x181818), activityFG: Color(hex: 0xD7D7D7),
        activityInactiveFG: Color(hex: 0x868686), activityActiveBorder: Color(hex: 0x0078D4),
        sidebar: Color(hex: 0x181818), sidebarFG: Color(hex: 0xCCCCCC), sectionFG: Color(hex: 0xCCCCCC),
        editor: Color(hex: 0x1F1F1F), fg: Color(hex: 0xCCCCCC), dimFG: Color(hex: 0x9D9D9D),
        border: Color(hex: 0x2B2B2B),
        tabBar: Color(hex: 0x181818), tabActive: Color(hex: 0x1F1F1F), tabInactive: Color(hex: 0x181818),
        tabActiveFG: Color(hex: 0xFFFFFF), tabInactiveFG: Color(hex: 0x9D9D9D), tabActiveBorder: Color(hex: 0x0078D4),
        statusBar: Color(hex: 0x181818), statusFG: Color(hex: 0xCCCCCC),
        statusAccent: Color(hex: 0x0078D4), statusAccentFG: .white,
        listSelection: Color(hex: 0x37373D), listActiveSelection: Color(hex: 0x04395E), listHover: Color(hex: 0x2A2D2E),
        inputBG: Color(hex: 0x313131), inputBorder: Color(hex: 0x3C3C3C), focusBorder: Color(hex: 0x0078D4),
        accent: Color(hex: 0x0078D4), buttonBG: Color(hex: 0x0078D4), buttonFG: .white,
        buttonSecondaryBG: Color(hex: 0x313131), buttonSecondaryFG: Color(hex: 0xCCCCCC),
        badgeBG: Color(hex: 0x616161),
        canvas: CanvasPalette(
            bg: cgHex(0x1F1F1F), ink: cgHex(0xD4D4D4),
            gridDot: cgHex(0xFFFFFF, 0.09), gridMajor: cgHex(0xFFFFFF, 0.2),
            selection: cgHex(0x4DAAFC), openPin: cgHex(0xF48771, 0.85),
            bandFill: cgHex(0x0078D4, 0.12), bandStroke: cgHex(0x0078D4, 0.85),
            ghost: cgHex(0x4DAAFC, 0.6), frame: cgHex(0xFFFFFF, 0.06))
    )

    static let darkPlus = Theme(
        isDark: true,
        titleBar: Color(hex: 0x3C3C3C), titleFG: Color(hex: 0xCCCCCC),
        activityBar: Color(hex: 0x333333), activityFG: Color(hex: 0xFFFFFF),
        activityInactiveFG: Color(hex: 0x858585), activityActiveBorder: Color(hex: 0xFFFFFF),
        sidebar: Color(hex: 0x252526), sidebarFG: Color(hex: 0xCCCCCC), sectionFG: Color(hex: 0xBBBBBB),
        editor: Color(hex: 0x1E1E1E), fg: Color(hex: 0xD4D4D4), dimFG: Color(hex: 0x969696),
        border: Color(hex: 0x3C3C3C),
        tabBar: Color(hex: 0x252526), tabActive: Color(hex: 0x1E1E1E), tabInactive: Color(hex: 0x2D2D2D),
        tabActiveFG: Color(hex: 0xFFFFFF), tabInactiveFG: Color(hex: 0x969696), tabActiveBorder: Color(hex: 0x1E1E1E),
        statusBar: Color(hex: 0x007ACC), statusFG: .white,
        statusAccent: Color(hex: 0x16825D), statusAccentFG: .white,
        listSelection: Color(hex: 0x37373D), listActiveSelection: Color(hex: 0x094771), listHover: Color(hex: 0x2A2D2E),
        inputBG: Color(hex: 0x3C3C3C), inputBorder: Color(hex: 0x3C3C3C), focusBorder: Color(hex: 0x007FD4),
        accent: Color(hex: 0x007ACC), buttonBG: Color(hex: 0x0E639C), buttonFG: .white,
        buttonSecondaryBG: Color(hex: 0x3A3D41), buttonSecondaryFG: .white,
        badgeBG: Color(hex: 0x4D4D4D),
        canvas: CanvasPalette(
            bg: cgHex(0x1E1E1E), ink: cgHex(0xD4D4D4),
            gridDot: cgHex(0xFFFFFF, 0.09), gridMajor: cgHex(0xFFFFFF, 0.2),
            selection: cgHex(0x3794FF), openPin: cgHex(0xF48771, 0.85),
            bandFill: cgHex(0x007ACC, 0.12), bandStroke: cgHex(0x007ACC, 0.85),
            ghost: cgHex(0x3794FF, 0.6), frame: cgHex(0xFFFFFF, 0.06))
    )

    static let lightModern = Theme(
        isDark: false,
        titleBar: Color(hex: 0xF8F8F8), titleFG: Color(hex: 0x1E1E1E),
        activityBar: Color(hex: 0xF8F8F8), activityFG: Color(hex: 0x1F1F1F),
        activityInactiveFG: Color(hex: 0x616161), activityActiveBorder: Color(hex: 0x005FB8),
        sidebar: Color(hex: 0xF8F8F8), sidebarFG: Color(hex: 0x3B3B3B), sectionFG: Color(hex: 0x3B3B3B),
        editor: Color(hex: 0xFFFFFF), fg: Color(hex: 0x3B3B3B), dimFG: Color(hex: 0x767676),
        border: Color(hex: 0xE5E5E5),
        tabBar: Color(hex: 0xF8F8F8), tabActive: Color(hex: 0xFFFFFF), tabInactive: Color(hex: 0xF8F8F8),
        tabActiveFG: Color(hex: 0x3B3B3B), tabInactiveFG: Color(hex: 0x868686), tabActiveBorder: Color(hex: 0x005FB8),
        statusBar: Color(hex: 0xF8F8F8), statusFG: Color(hex: 0x3B3B3B),
        statusAccent: Color(hex: 0x005FB8), statusAccentFG: .white,
        listSelection: Color(hex: 0xE4E6F1), listActiveSelection: Color(hex: 0xE8E8E8), listHover: Color(hex: 0xF2F2F2),
        inputBG: Color(hex: 0xFFFFFF), inputBorder: Color(hex: 0xCECECE), focusBorder: Color(hex: 0x005FB8),
        accent: Color(hex: 0x005FB8), buttonBG: Color(hex: 0x005FB8), buttonFG: .white,
        buttonSecondaryBG: Color(hex: 0xE5E5E5), buttonSecondaryFG: Color(hex: 0x3B3B3B),
        badgeBG: Color(hex: 0xCCCCCC),
        canvas: CanvasPalette(
            bg: cgHex(0xFFFFFF), ink: cgHex(0x1F1F1F),
            gridDot: cgHex(0x000000, 0.12), gridMajor: cgHex(0x000000, 0.25),
            selection: cgHex(0x005FB8), openPin: cgHex(0xE51400, 0.8),
            bandFill: cgHex(0x005FB8, 0.08), bandStroke: cgHex(0x005FB8, 0.8),
            ghost: cgHex(0x005FB8, 0.55), frame: cgHex(0x000000, 0.05))
    )
}

private struct ThemeKey: EnvironmentKey {
    static let defaultValue: Theme = .darkModern
}

extension EnvironmentValues {
    var theme: Theme {
        get { self[ThemeKey.self] }
        set { self[ThemeKey.self] = newValue }
    }
}

enum UI {
    static let uiFont = Font.system(size: 13)
    static let smallFont = Font.system(size: 11)
    static let sectionFont = Font.system(size: 11, weight: .bold)
    static let mono = Font.system(size: 12, design: .monospaced)
}

/// The macOS 27 SDK declares `@State` as a macro whose plugin ships only with Xcode.
/// Referring to the property wrapper through an alias lets this build with Command Line Tools.
typealias ViewState<Value> = SwiftUI.State<Value>
