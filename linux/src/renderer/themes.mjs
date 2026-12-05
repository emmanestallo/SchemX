// Colour themes of the editor (exports are always black on white). Token names and values are
// those of the macOS app's Theme.swift; the UI reads them as CSS custom properties.

const rgba = (hex, a = 1) => `rgba(${(hex >> 16) & 255}, ${(hex >> 8) & 255}, ${hex & 255}, ${a})`;
const c = (hex) => '#' + hex.toString(16).padStart(6, '0');

export const THEME_LIST = [
  { id: 'darkModern', title: 'Dark Modern' },
  { id: 'darkPlus', title: 'Dark+' },
  { id: 'lightModern', title: 'Light Modern' },
];

const WHITE = '#ffffff';

export const THEMES = {
  darkModern: {
    isDark: true,
    titleBar: c(0x181818), titleFG: c(0xCCCCCC),
    activityBar: c(0x181818), activityFG: c(0xD7D7D7), activityInactiveFG: c(0x868686), activityActiveBorder: c(0x0078D4),
    sidebar: c(0x181818), sidebarFG: c(0xCCCCCC), sectionFG: c(0xCCCCCC),
    editor: c(0x1F1F1F), fg: c(0xCCCCCC), dimFG: c(0x9D9D9D), border: c(0x2B2B2B),
    tabBar: c(0x181818), tabActive: c(0x1F1F1F), tabInactive: c(0x181818),
    tabActiveFG: c(0xFFFFFF), tabInactiveFG: c(0x9D9D9D), tabActiveBorder: c(0x0078D4),
    statusBar: c(0x181818), statusFG: c(0xCCCCCC), statusAccent: c(0x0078D4), statusAccentFG: WHITE,
    listSelection: c(0x37373D), listActiveSelection: c(0x04395E), listHover: c(0x2A2D2E),
    inputBG: c(0x313131), inputBorder: c(0x3C3C3C), focusBorder: c(0x0078D4),
    accent: c(0x0078D4), buttonBG: c(0x0078D4), buttonFG: WHITE,
    buttonSecondaryBG: c(0x313131), buttonSecondaryFG: c(0xCCCCCC), badgeBG: c(0x616161),
    canvas: {
      bg: rgba(0x1F1F1F), ink: rgba(0xD4D4D4),
      gridDot: rgba(0xFFFFFF, 0.09), gridMajor: rgba(0xFFFFFF, 0.2),
      selection: rgba(0x4DAAFC), openPin: rgba(0xF48771, 0.85),
      bandFill: rgba(0x0078D4, 0.12), bandStroke: rgba(0x0078D4, 0.85),
      labelFrame: rgba(0x0078D4, 0.35),
      ghost: rgba(0x4DAAFC, 0.6), frame: rgba(0xFFFFFF, 0.06),
    },
  },
  darkPlus: {
    isDark: true,
    titleBar: c(0x3C3C3C), titleFG: c(0xCCCCCC),
    activityBar: c(0x333333), activityFG: c(0xFFFFFF), activityInactiveFG: c(0x858585), activityActiveBorder: c(0xFFFFFF),
    sidebar: c(0x252526), sidebarFG: c(0xCCCCCC), sectionFG: c(0xBBBBBB),
    editor: c(0x1E1E1E), fg: c(0xD4D4D4), dimFG: c(0x969696), border: c(0x3C3C3C),
    tabBar: c(0x252526), tabActive: c(0x1E1E1E), tabInactive: c(0x2D2D2D),
    tabActiveFG: c(0xFFFFFF), tabInactiveFG: c(0x969696), tabActiveBorder: c(0x1E1E1E),
    statusBar: c(0x007ACC), statusFG: WHITE, statusAccent: c(0x16825D), statusAccentFG: WHITE,
    listSelection: c(0x37373D), listActiveSelection: c(0x094771), listHover: c(0x2A2D2E),
    inputBG: c(0x3C3C3C), inputBorder: c(0x3C3C3C), focusBorder: c(0x007FD4),
    accent: c(0x007ACC), buttonBG: c(0x0E639C), buttonFG: WHITE,
    buttonSecondaryBG: c(0x3A3D41), buttonSecondaryFG: WHITE, badgeBG: c(0x4D4D4D),
    canvas: {
      bg: rgba(0x1E1E1E), ink: rgba(0xD4D4D4),
      gridDot: rgba(0xFFFFFF, 0.09), gridMajor: rgba(0xFFFFFF, 0.2),
      selection: rgba(0x3794FF), openPin: rgba(0xF48771, 0.85),
      bandFill: rgba(0x007ACC, 0.12), bandStroke: rgba(0x007ACC, 0.85),
      labelFrame: rgba(0x007ACC, 0.35),
      ghost: rgba(0x3794FF, 0.6), frame: rgba(0xFFFFFF, 0.06),
    },
  },
  lightModern: {
    isDark: false,
    titleBar: c(0xF8F8F8), titleFG: c(0x1E1E1E),
    activityBar: c(0xF8F8F8), activityFG: c(0x1F1F1F), activityInactiveFG: c(0x616161), activityActiveBorder: c(0x005FB8),
    sidebar: c(0xF8F8F8), sidebarFG: c(0x3B3B3B), sectionFG: c(0x3B3B3B),
    editor: c(0xFFFFFF), fg: c(0x3B3B3B), dimFG: c(0x767676), border: c(0xE5E5E5),
    tabBar: c(0xF8F8F8), tabActive: c(0xFFFFFF), tabInactive: c(0xF8F8F8),
    tabActiveFG: c(0x3B3B3B), tabInactiveFG: c(0x868686), tabActiveBorder: c(0x005FB8),
    statusBar: c(0xF8F8F8), statusFG: c(0x3B3B3B), statusAccent: c(0x005FB8), statusAccentFG: WHITE,
    listSelection: c(0xE4E6F1), listActiveSelection: c(0xE8E8E8), listHover: c(0xF2F2F2),
    inputBG: c(0xFFFFFF), inputBorder: c(0xCECECE), focusBorder: c(0x005FB8),
    accent: c(0x005FB8), buttonBG: c(0x005FB8), buttonFG: WHITE,
    buttonSecondaryBG: c(0xE5E5E5), buttonSecondaryFG: c(0x3B3B3B), badgeBG: c(0xCCCCCC),
    canvas: {
      bg: rgba(0xFFFFFF), ink: rgba(0x1F1F1F),
      gridDot: rgba(0x000000, 0.12), gridMajor: rgba(0x000000, 0.25),
      selection: rgba(0x005FB8), openPin: rgba(0xE51400, 0.8),
      bandFill: rgba(0x005FB8, 0.08), bandStroke: rgba(0x005FB8, 0.8),
      labelFrame: rgba(0x005FB8, 0.35),
      ghost: rgba(0x005FB8, 0.55), frame: rgba(0x000000, 0.05),
    },
  },
};

export const themeById = (id) => THEMES[id] ?? THEMES.darkModern;

/** Publishes a theme's tokens as `--<token>` custom properties on the document root. */
export function applyTheme(id) {
  const t = themeById(id);
  const st = document.documentElement.style;
  for (const [k, v] of Object.entries(t)) if (typeof v === 'string') st.setProperty('--' + k, v);
  document.documentElement.dataset.theme = id;
  document.documentElement.style.colorScheme = t.isDark ? 'dark' : 'light';
}
