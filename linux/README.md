# SchemX for Linux

SchemX for Linux is the Electron port of the SchemX editor for publication-quality circuit schematics,
block diagrams and timing diagrams. It uses the same `.schemx` file format, symbols, label markup and
black-on-white export as the macOS application.

## Summary

- **Editor:** schematic and waveform (timing diagram) documents in tabs, component palette, Properties panel,
  three editor themes (Dark Modern, Dark+, Light Modern), undo and redo
- **Waveform tab:** clocks, digital levels (0/1/X/Z), buses with values, analog sine, triangle, sawtooth,
  settling or freehand curves, vertical cursors, text, arrows and dimension marks
- **Export:** PNG and JPG (1×–8×, resolution stored in the file), SVG (text or glyph outlines) and vector PDF
- **Command-line modes:** headless export, self-test, scripted interface tests and screenshots

## Requirements

| Item | Version |
|---|---|
| Linux desktop (X11 or Wayland) | Ubuntu 24.04 or later tested |
| Node.js with npm | 20 or later (`~/eda/tools/node/bin` is used when present) |
| fontconfig (`fc-match`, `fc-list`) | system package |
| Electron, electron-builder, opentype.js | installed by `npm install` (versions pinned in `package.json`) |

## Build, Run and Install

```bash
./run.sh [file.schemx ...]      # start from source; installs the npm dependencies on first use
./build_app.sh                  # build dist/linux-unpacked
./build_app.sh --install        # build and install for this user (no root)
./build_app.sh --package        # also build .deb and .tar.gz packages in dist/
./build_app.sh --uninstall      # remove the user installation
```

`--install` places the application in `~/.local/opt/schemx`, a launcher in `~/.local/bin/schemx`, a desktop
entry and icon in `~/.local/share`, and registers the `application/x-schemx` file type for `*.schemx` with
SchemX as its default application. The launcher adds `--no-sandbox` unless `chrome-sandbox` is owned by
root with mode 4755.

Files given on the command line, opened from the file manager or dropped on the window open in tabs.
A second launch passes its files to the running window.

## Differences from the macOS Application

| Topic | Linux port |
|---|---|
| Shortcuts | **Cmd** becomes **Ctrl** and **Option** becomes **Alt** (Ctrl+G encloses, Alt-drag snaps to half grid); Ctrl+Y also redoes |
| Mouse wheel | Wheel pans (Shift: horizontal), Ctrl+wheel and pinch zoom; the preference **View → Mouse Wheel Zooms** makes the plain wheel zoom and Shift/Ctrl+wheel pan |
| Block resize | Resizing a block (handle or W/H fields) moves its pins with their wires and junction dots, as a move does; the macOS application leaves them behind |
| Pin-moving edits | Properties edits that move pins without changing their number (for example the gate type) also keep wires attached |
| Fonts | Family names resolve through fontconfig (Helvetica → Nimbus Sans, Arial → Liberation Sans, Times New Roman → Liberation Serif, Palatino → P052); the font list adds every installed family |
| SVG outlines | Glyph outlines come from the font files that fontconfig selects (opentype.js), including per-character fallback fonts; rules, radicals and accents stay vector paths |
| PDF | The text SVG is printed to a vector PDF with text kept as text; the page is exactly the drawing size (1 unit = 1 pt) |
| Clipboard | Copy puts a 4× PNG on the system clipboard; the editable copy of the parts is kept by the application and pastes into any tab |
| Window | Native window frame and application menu instead of the integrated title bar |

## Waveform Tab

**Ctrl+Alt+N** (**File → New Waveform**, or the waveform button next to **+** in the tab bar) opens a waveform
tab named Waveform-N. Add rows from the sidebar or with the keys below; the Properties panel edits the selected
signal, cursor or note, or the diagram (ticks, tick width, edge slope, axis, row height and gap, line width and
font) when nothing is selected.

| Key or action | Effect |
|---|---|
| 1 / 2 / 3 / 4 | Add a clock / digital / bus / sine row (below the selected row) |
| C · T · A · D | Vertical cursor · text · arrow · dimension tool; Esc or right-click returns to Select |
| Click a cell | Digital: toggle 0/1 (Alt-click: X), drag to paint; bus: start or merge a value (Alt-click: X/Z) |
| Right-click | Levels, bus values, move row, add cursor, add signal, duplicate, delete, Properties |
| Analog freehand row | Click to add a point, drag a point to move it, select it and press Delete to remove it |
| Drag a row name | Reorder rows (also ↑/↓ with one row selected) |
| Drag a cursor or note | Cursors snap to half ticks, notes to quarter ticks (Alt: free) |
| ← / → | Move the selected cursors and notes by 0.5 tick (Shift 2, Alt 0.05); ↑/↓ move notes |
| Delete | Remove the selection (or the selected analog point) |
| Enter / double-click | Properties with the name or text field focused |
| Ctrl+D / Ctrl+A | Duplicate / select every row, cursor and note |
| F / Ctrl+0 | Zoom to fit |
| Ctrl+C | Copy the drawing (or the selection) as a picture |

Tick lines, tick numbers and the hover highlight are editing aids only; exports and copies are black on white.

## Command-Line Modes

Command-line modes run without touching the user's settings. Under a desktop session they open no window
except for the screenshot modes; on a server use `env -u WAYLAND_DISPLAY xvfb-run -a` in front of the command.

```bash
schemx --export out.png [--scale 4] [--margin 10] (file.schemx | --example diffpair)   # also .jpg .svg .pdf
schemx --export out.svg --outlines --example pll        # SVG with text as glyph outlines
schemx --save-example scint out.schemx                  # write a built-in example
schemx --snapshot shot.png [--example lcvco | file.schemx] [--theme lightModern]
schemx --style-sheet styles.png                         # every symbol style, 3×
```

Built-in examples: `diffpair`, `lcvco`, `scint`, `pll`, `timing` (the timing diagram opens editable).
Waveform files export like schematics, for example `schemx --export timing.pdf ../examples/timing.schemx`.

## Development Checks

```bash
npm test                                  # model self-test, file round trip, image metadata, waveform model
X="env -u WAYLAND_DISPLAY xvfb-run -a npx electron . --no-sandbox --ozone-platform=x11"
$X --selftest                             # model self-test with the real canvas text measurer
$X --uitest shot.png                      # scripted session of the macOS app's UI test, plus a block-resize check
$X --uitest-extra shot.png                # label/vertex drags, context menu, Properties, export dialog,
                                          # clipboard, tab close, save/open round trip, drop, error dialogs
$X --uitest-wave shot.png                 # scripted session of the macOS app's waveform UI test
$X --uitest-wave-extra shot.png           # every waveform interaction, sidebar, Properties, context menu,
                                          # clipboard, export dialog, zoom and pan, save/open round trip
```

## Project Layout

```
main.js            main process: window, menu, dialogs, files, settings, export writing, PDF, outlines, CLI
preload.js         the renderer's API (window.schemx)
src/model/         document format, symbols, wiring operations, text engine, exporter (shared with the tests)
src/renderer/      window: schematic and waveform views, sidebar, Properties panel, tabs, export dialog, themes
build/             application icon and its generator (make_icon.js)
test/              Node tests of the model
```
