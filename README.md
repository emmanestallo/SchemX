<p align="center">
  <img src="docs/icon.png" width="96" alt="SchemX icon">
</p>

<h1 align="center">SchemX</h1>

<p align="center">
  A native macOS editor for drawing publication-quality circuit schematics and block diagrams<br>
  for journals, conferences and slides — Razavi-style symbols, VS Code look, black-on-white export.
</p>

<p align="center">
  <img src="docs/screenshot.png" alt="SchemX editing a differential pair" width="900">
</p>

## Features

- **Razavi-style symbols** — NMOS/PMOS with the arrow on the source (no bulk), NPN/PNP, resistors, capacitors with a
  marked bottom plate, varactors, inductors (plain and center-tapped), coupled inductors / transformers (dot
  convention, optional core lines), crystals, diodes, voltage/current/AC/dependent sources, RF ports, switches.
- **Block diagrams** — resizable blocks, amplifiers, single-ended and fully differential op-amps, g_m (transconductor)
  trapezoids (single-ended or differential), comparators (optionally clocked, with a hysteresis mark), oscillators,
  ADC / DAC converters, summers, mixers, text.
- **Digital** — D flip-flop (optional set / reset, active-high or active-low), SR latch, MUX / DEMUX (2, 4 or 8 ways),
  accumulator, and AND / NAND / OR / NOR / XOR / XNOR (2 or 3 inputs), NOT and buffer gates.
- **Annotations** — current arrows (straight or with a 90° bend) and voltage markers (+ / − with a label);
  they never connect to wires.
- **Dashed boxes** — drag a dashed (or solid, optionally rounded) frame around a group of parts, or select them
  and press **⌘G** to enclose them; the box's name becomes its title.
- **Waveform tab** — timing diagrams next to your schematics: clocks, digital levels (0/1/X/Z), buses with values,
  analog sine/triangle/sawtooth/settling or freehand curves, vertical cursors, text, arrows and dimension marks.
- **Pins & supplies** — input, output and inout pins, terminals, GND and VDD.
- **Smart wiring** — horizontal/vertical or diagonal wires; automatic junction dots; hops where wires cross;
  wires stay attached when you move, rotate or mirror parts; drag any wire segment to reposition it.
- **LaTeX labels** — `V_{DD}` subscripts, `\phi` Greek and `\bar{\phi}_1` overlines anywhere; `$…$` for real math:
  `\frac`, `\sqrt`, `\left( \right)`, accents, `\sum`/`\int` with limits, TeX operator spacing — vector in every export.
- **Selectable symbol styles** — MOSFET, resistor, inductor and capacitor variants, switchable per drawing.
  All two-terminal parts share the same 60-unit (3-grid) length, so they line up in parallel branches.
- **Export** — PNG / JPG (up to 8×), SVG (editable text or outlines) and PDF (vector, ideal for LaTeX),
  always black on white. ⌘C pastes straight into PowerPoint, Keynote or Word as a vector picture.
- **VS Code Dark Modern theme** (plus Dark+ and Light Modern) for the editor itself.
- **Linux port** — an Electron build of the editor lives in [`linux/`](linux); see its README for building and the differences from the macOS app.

## Examples

Exported straight from the built-in examples (Examples sidebar → click to open as a new tab).

| Differential pair | LC VCO |
|:---:|:---:|
| <img src="docs/example-diffpair.png" width="380"> | <img src="docs/example-lcvco.png" width="230"> |
| **Switched-capacitor integrator** | **PLL block diagram** |
| <img src="docs/example-scint.png" width="420"> | <img src="docs/example-pll.png" width="420"> |

| **PFD timing diagram (waveform tab)** | |
| <img src="docs/example-timing.png" width="420"> | |

The same drawings are in [`examples/`](examples) as `.schemx` files.

## Requirements

- macOS 15 or later (Apple silicon or Intel)
- Swift 6 toolchain — the Xcode **Command Line Tools** are enough (`xcode-select --install`); Xcode itself is not needed
- Linux: Node.js 20 or later and fontconfig (see [`linux/README.md`](linux/README.md))

## Build & install

```bash
git clone <this repository> SchemX
cd SchemX
./build_app.sh            # builds build/SchemX.app
./build_app.sh --install  # also copies it to ~/Applications
```

The app is ad-hoc signed. If macOS blocks the first launch, right-click the app → **Open**.

## Usage

Pick a part in the **Components** sidebar (or press its key) and click to place it; **Esc** returns to Select.
Double-click a part (or use the **Properties** panel on the right) to edit its name, value or text.

| Key | Part | Key | Part |
|---|---|---|---|
| N / P | NMOS / PMOS | V / I | voltage / current source |
| R | resistor | G / H | GND / VDD |
| C | capacitor | O | terminal |
| B | capacitor with bottom plate | J | junction dot |
| L | inductor | S | switch |
| K | block | A / U | amplifier / op-amp |
| M | summer | T | text |
| 1 / 2 / 3 | input / output / inout pin | E | dashed box |

| Action | How |
|---|---|
| Orthogonal wire | **W**, click to add bends; double-click, Esc or clicking a pin finishes; Space flips the bend |
| Diagonal wire | **D**; Shift snaps to 45° |
| Move | drag; arrow keys nudge (⇧ ×5, ⌥ half grid); ⌥-drag snaps to half grid |
| Reposition a wire | drag a segment (attached ends stay put, bends are added); drag the square handles to move corners/ends |
| Rotate / mirror | Space or ⌘R / X / Y — also while placing |
| Move a label | drag it; reset it in Properties |
| Arrows, dashed wires | select a wire → Properties, or right-click |
| Dashed box | **E** then drag; or select parts and **⌘G**; drag the corner handle to resize; click the outline to select it |
| Zoom / pan | pinch or ⌘-scroll / two-finger scroll; F or ⌘0 zooms to fit |
| Undo / redo | ⌘Z / ⇧⌘Z |

Small red circles on the canvas mark unconnected pins; they never appear in exports.

### Waveforms

**⌥⌘N** (or the waveform button next to **+** in the tab bar) opens a waveform tab. Add rows from the sidebar or with
**1** clock · **2** digital · **3** bus · **4** analog, then:

| Action | How |
|---|---|
| Digital levels | click a cell to toggle 0/1, drag to paint, ⌥-click for X; right-click for Z; or type `0011x.z` in Properties |
| Bus values | click a cell to start or merge a value, ⌥-click for X; type the labels (comma-separated) in Properties |
| Clock | period, duty, delay, inverted and edge arrows in Properties |
| Analog | sine / triangle / sawtooth / settling (with ringing) from parameters, or freehand: click the row to add points, drag them, Delete removes |
| Vertical cursor | **C** then click; drag it along the time axis (snaps to half ticks, ⌥ free); label above or below |
| Annotations | **T** text · **A** arrow (drag from label to target) · **D** dimension (drag between two times or levels) |
| Reorder rows | drag a row's name, or ↑/↓ with the row selected |

Tick lines, tick numbers and the hover highlight are editing aids only; exports and copies are black on white like schematics.

### Label markup

Labels, part names, values and block text all accept LaTeX-style markup.

| Type | Renders as |
|---|---|
| `V_{DD}` or `V_DD` | V with subscript DD |
| `x^2`, `x_1^2` | superscript; subscript and superscript stacked |
| `\phi_1`, `\omega`, `\Delta`, `\mu` … | Greek letters (plus `\infty`, `\pm`, `\approx`, `\leq`, `\to`, `\parallel` …) |
| `\bar{\phi}_1`, `\overline{Q}` | overlines |
| `\frac{g_m}{C_L}`, `\sqrt{LC}`, `\sqrt[3]{x}` | fractions and radicals |
| `\hat{x}` `\tilde{x}` `\dot{x}` `\ddot{x}` `\vec{E}` `\widehat{abc}` | accents |
| `\left( \frac{a}{b} \right)`, `\big[`, `\binom{n}{k}` | delimiters that grow with their content |
| `\sum_{k=0}^{N}`, `\int_0^T`, `\sin`, `\log`, `\max` … | big operators, function names |
| `\text{dB}`, `\mathrm{eff}`, `\mathbf{v}`, `\mathbb{R}` | font styles |
| `\,` `\;` `\quad` | spacing |
| `\_`, `\$` | a literal underscore / dollar sign |

Wrap math in `$…$` to typeset it like TeX: italic variables, upright digits, proper spacing around `=` and `+`,
`-` drawn as a minus sign, spaces ignored and single-token scripts (`$V_DD$` is V<sub>D</sub>D; write `$V_{DD}$`).
For example `$H(s) = \dfrac{A_0}{1 + s/\omega_p}$` or `$\omega_0 = \frac{1}{\sqrt{LC}}$`.
A top-level `\frac` is full size so labels stay legible; nested fractions shrink, and `\tfrac` is always compact.
Outside `$…$` text keeps the drawing's font style and `V_DD` takes the whole word as its subscript.

### Symbol styles

With nothing selected, **Properties → Symbols** changes the style for the whole drawing; pins never move, so wiring
is unaffected. **Use these styles for new drawings** makes the current choice the default.

<img src="docs/style-options.png" alt="Available symbol styles" width="760">

Defaults: 2.25 pt lines, Razavi MOSFET, zigzag resistor, coil-loop inductor, standard capacitor with a curved bottom plate.

## Exporting

**⌘E** opens the export dialog with a live preview:

| Format | Notes |
|---|---|
| PNG / JPG | 1×–8× (4× ≈ 288 dpi); DPI is stored so the image lands at its natural size in documents |
| SVG | text kept as text, or converted to outlines for an identical look without the font |
| PDF | vector, best for LaTeX (`\includegraphics`) |

One drawing unit is 1 pt, so a typical transistor-level circuit fits a single journal column.
**⌘C** copies the selection as both editable parts and a PDF/PNG picture; **⇧⌘C** copies the whole drawing as a picture.

Drawings are saved as `.schemx` (JSON).

## Project layout

```
Sources/SchemX/
  Model/   document format, symbol geometry, wiring operations, text engine, exporter
  Views/   canvas (AppKit), sidebar, properties panel, export dialog (SwiftUI)
Scripts/   app icon generator
examples/  sample drawings
linux/     Electron port for Linux (same file format and look)
```

## Development checks

```bash
swift build --build-system native
.build/debug/SchemX --selftest                              # ~600 edits must never break a connection
.build/debug/SchemX --export out.svg --example diffpair     # headless export (png/jpg/svg/pdf)
.build/debug/SchemX --style-sheet styles.png                # render every symbol style
.build/debug/SchemX --uitest shot.png                       # scripted mouse/keyboard session + screenshot
.build/debug/SchemX --uitest-wave shot.png                  # same for the waveform tab
```
