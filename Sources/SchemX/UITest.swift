import AppKit

/// Developer check (`SchemX --uitest out.png`): drives the canvas with synthetic mouse and key
/// events, prints the resulting drawing, and snapshots the window.
@MainActor
enum UITest {
    static func run(snapshot: String) {
        setvbuf(stdout, nil, _IONBF, 0)
        let app = AppModel.shared
        guard let canvas = app.canvas, let window = canvas.window, let doc = app.active else {
            print("uitest: no canvas \(app.canvas == nil) \(app.canvas?.window == nil) \(app.active == nil)")
            NSApp.terminate(nil)
            return
        }
        func win(_ w: CGPoint) -> CGPoint { canvas.convert(canvas.toView(w), to: nil) }
        func mouse(_ type: NSEvent.EventType, _ w: CGPoint, clicks: Int = 1, flags: NSEvent.ModifierFlags = []) -> NSEvent {
            NSEvent.mouseEvent(with: type, location: win(w), modifierFlags: flags, timestamp: 0,
                               windowNumber: window.windowNumber, context: nil, eventNumber: 0,
                               clickCount: clicks, pressure: 1)!
        }
        func click(_ x: CGFloat, _ y: CGFloat, clicks: Int = 1) {
            canvas.mouseMoved(with: mouse(.mouseMoved, P(x, y)))
            canvas.mouseDown(with: mouse(.leftMouseDown, P(x, y), clicks: clicks))
            canvas.mouseUp(with: mouse(.leftMouseUp, P(x, y), clicks: clicks))
        }
        func drag(from a: CGPoint, to b: CGPoint) {
            canvas.mouseDown(with: mouse(.leftMouseDown, a))
            for k in 1...5 {
                let t = CGFloat(k) / 5
                canvas.mouseDragged(with: mouse(.leftMouseDragged, a + (b - a) * t))
            }
            canvas.mouseUp(with: mouse(.leftMouseUp, b))
        }
        func key(_ ch: String, _ code: UInt16) {
            let e = NSEvent.keyEvent(with: .keyDown, location: .zero, modifierFlags: [], timestamp: 0,
                                     windowNumber: window.windowNumber, context: nil, characters: ch,
                                     charactersIgnoringModifiers: ch, isARepeat: false, keyCode: code)!
            canvas.keyDown(with: e)
        }

        key("n", 45); click(100, 100)                      // NMOS: G(70,100) D(110,70) S(110,130)
        key("r", 15); click(110, 40)                       // resistor (110,10)-(110,70)
        key("h", 4); click(110, 10)                        // VDD on top
        key("g", 5); click(110, 170)                       // ground
        key("o", 31); click(30, 100)                       // input terminal
        key("w", 13)
        click(110, 130); click(110, 170)                   // ends on ground pin → auto-finish
        click(30, 100); click(70, 100)                     // ends on gate pin
        click(110, 70); click(160, 70); click(160, 70, clicks: 2)  // output wire, double-click ends
        key("\u{1b}", 53)                                  // Esc → select tool
        print("after drawing: \(doc.doc.elements.count) elements, \(doc.doc.wires.count) wires")

        // Slide the vertical source→ground wire 20 to the right: ends stay attached.
        drag(from: P(110, 150), to: P(130, 150))
        // Move the transistor 10 down; its wires follow.
        drag(from: P(95, 100), to: P(95, 110))
        // Rotate the terminal via Space after selecting it.
        click(30, 100)
        key(" ", 49)
        print("tool: \(app.tool.title), selection: \(doc.selection.count)")
        for w in doc.doc.wires { print("  wire", w.points.map { "(\(Int($0.x)),\(Int($0.y)))" }.joined(separator: " ")) }
        for e in doc.doc.elements { print("  \(e.kind) \(e.name) at (\(Int(e.pos.x)),\(Int(e.pos.y))) rot \(e.rot)") }
        doc.undo(); doc.undo()
        print("after 2× undo: NMOS at", doc.doc.elements.first { $0.kind == .nmos }!.pos)
        doc.redo(); doc.redo()
        // Multi-delete: band-select several parts slowly (so the inspector updates while the band
        // briefly holds a single part), lose keyboard focus, then one Delete must remove them all.
        app.focusToken += 1                                // as after any earlier double-click
        canvas.mouseDown(with: mouse(.leftMouseDown, P(60, 30)))
        for k in 1...8 {
            canvas.mouseDragged(with: mouse(.leftMouseDragged, P(60, 30) + (P(150, 200) - P(60, 30)) * (CGFloat(k) / 8)))
            RunLoop.main.run(until: Date().addingTimeInterval(0.05))
        }
        canvas.mouseUp(with: mouse(.leftMouseUp, P(150, 200)))
        let picked = doc.selection.count
        let before = doc.doc.elements.count + doc.doc.wires.count
        window.makeFirstResponder(nil)
        NSApp.sendEvent(NSEvent.keyEvent(with: .keyDown, location: .zero, modifierFlags: [], timestamp: 0,
                                         windowNumber: window.windowNumber, context: nil, characters: "\u{7f}",
                                         charactersIgnoringModifiers: "\u{7f}", isARepeat: false, keyCode: 51)!)
        print("multi-delete: selected \(picked), removed \(before - doc.doc.elements.count - doc.doc.wires.count)")
        doc.undo()

        // Dashed box: drag one around the circuit; a click inside still picks the part, the outline picks the box.
        key("e", 14)
        drag(from: P(0, -20), to: P(190, 200))
        let frame = doc.doc.elements.first { $0.kind == .frame }
        print("frame:", frame.map { "\($0.width)×\($0.height) at \($0.pos) dashed \($0.dashed)" } ?? "none")
        click(95, 100)
        print("click inside selects:", doc.selectedElements.map { "\($0.kind)" })
        click(190, 100)
        print("click outline selects:", doc.selectedElements.map { "\($0.kind)" })
        // ⌘G: enclose the resistor in its own box.
        doc.select([doc.doc.elements.first { $0.kind == .resistor }!.id])
        doc.encloseSelection()
        let boxes = doc.doc.elements.filter { $0.kind == .frame }
        print("boxes:", boxes.map { "\($0.width)×\($0.height) at \($0.pos)" })
        doc.updateElement(boxes[0].id, key: "name") { $0.name = "Load" }
        doc.updateElement(boxes[1].id, key: "name") { $0.name = "Common-source stage" }
        doc.updateElement(boxes[1].id, key: "labelAbove") { $0.labelAbove = true }
        doc.select([doc.doc.elements.first { $0.kind == .nmos }!.id])
        doc.dirty = false
        canvas.zoomToFit()
        if CommandLine.arguments.contains("--pan-left") {
            canvas.scrollWheel(with: NSEvent(cgEvent: CGEvent(scrollWheelEvent2Source: nil, units: .pixel, wheelCount: 2,
                                                             wheel1: 0, wheel2: -500, wheel3: 0)!)!)
        }
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.8) {
            MainActor.assumeIsolated {
                Snapshot.write(to: snapshot)
                NSApp.terminate(nil)
            }
        }
    }

    /// `SchemX --uitest-wave out.png`: edits a new waveform tab with synthetic events.
    static func runWave(snapshot: String) {
        setvbuf(stdout, nil, _IONBF, 0)
        let app = AppModel.shared
        guard let canvas = app.waveCanvas, let window = canvas.window, let doc = app.active, doc.doc.isWave else {
            print("uitest-wave: no wave canvas")
            NSApp.terminate(nil)
            return
        }
        func L() -> WaveLayout { WaveLayout(doc.doc.wave!, doc.doc.settings) }
        func win(_ w: CGPoint) -> CGPoint { canvas.convert(canvas.toView(w), to: nil) }
        func mouse(_ type: NSEvent.EventType, _ w: CGPoint, clicks: Int = 1, flags: NSEvent.ModifierFlags = []) -> NSEvent {
            NSEvent.mouseEvent(with: type, location: win(w), modifierFlags: flags, timestamp: 0,
                               windowNumber: window.windowNumber, context: nil, eventNumber: 0,
                               clickCount: clicks, pressure: 1)!
        }
        func click(_ p: CGPoint, flags: NSEvent.ModifierFlags = []) {
            canvas.mouseMoved(with: mouse(.mouseMoved, p))
            canvas.mouseDown(with: mouse(.leftMouseDown, p, flags: flags))
            canvas.mouseUp(with: mouse(.leftMouseUp, p, flags: flags))
        }
        func drag(_ a: CGPoint, _ b: CGPoint) {
            canvas.mouseDown(with: mouse(.leftMouseDown, a))
            for k in 1...6 { canvas.mouseDragged(with: mouse(.leftMouseDragged, a + (b - a) * (CGFloat(k) / 6))) }
            canvas.mouseUp(with: mouse(.leftMouseUp, b))
        }
        func key(_ ch: String, _ code: UInt16) {
            canvas.keyDown(with: NSEvent.keyEvent(with: .keyDown, location: .zero, modifierFlags: [], timestamp: 0,
                                                  windowNumber: window.windowNumber, context: nil, characters: ch,
                                                  charactersIgnoringModifiers: ch, isARepeat: false, keyCode: code)!)
        }
        func cell(_ row: Int, _ t: Double) -> CGPoint { P(L().x(t + 0.5), L().rows[row].mid) }

        // Row 1 is the starter "D" signal: click toggles a cell, drag paints a run, ⌥-click marks unknown.
        click(cell(1, 0))
        drag(cell(1, 6), cell(1, 9))
        click(cell(1, 12), flags: .option)
        print("D:", doc.doc.wave!.signals[1].states)
        // Bus row: key 3 adds it; a click at tick 2 starts a new value there.
        key("3", 20)
        click(cell(2, 2))
        print("bus:", doc.doc.wave!.signals[2].states, doc.doc.wave!.signals[2].values)
        // Drag the bus row's name above the clock.
        drag(P(L().x0 - 5, L().rows[2].mid), P(L().x0 - 5, L().rows[0].top))
        print("order:", doc.doc.wave!.signals.map(\.name))
        // Freehand analog row: add two points and drag the second.
        doc.select([])
        doc.addSignal(.analog) { $0.shape = .points; $0.name = "V_{x}" }
        let ar = L().rows.count - 1
        let r = L().rows[ar]
        click(P(L().x(2), r.y(0.2)))
        click(P(L().x(8), r.y(0.9)))
        drag(P(L().x(8), r.y(0.9)), P(L().x(10), r.y(0.6)))
        print("points:", doc.doc.wave!.signals[ar].points.map { "(\($0.t),\($0.v))" }.joined(separator: " "))
        // Cursor tool, then a dimension between two times and a text note.
        key("c", 8); click(P(L().x(4), L().rows[0].mid))
        key("c", 8); click(P(L().x(8), L().rows[0].mid))
        let cid = doc.doc.wave!.cursors[1].id
        drag(P(L().x(8), L().rows[1].mid), P(L().x(9), L().rows[1].mid))   // drag 2nd cursor to t = 9
        key("d", 2); drag(P(L().x(4), L().bottom + 12), P(L().x(9), L().bottom + 14))
        key("t", 17); click(P(L().x(14), L().rows[0].top - 12))
        let w = doc.doc.wave!
        print("cursors:", w.cursors.map { "\($0.label)@\($0.t)" }, "moved:", w.cursors.first { $0.id == cid }!.t)
        print("notes:", w.notes.map { "\($0.kind) \($0.a)→\($0.b) '\($0.text)'" })
        doc.undo()
        print("after undo notes:", doc.doc.wave!.notes.count)
        doc.redo()
        doc.select([])
        doc.dirty = false
        canvas.zoomToFit()
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.8) {
            MainActor.assumeIsolated {
                Snapshot.write(to: snapshot)
                NSApp.terminate(nil)
            }
        }
    }
}
