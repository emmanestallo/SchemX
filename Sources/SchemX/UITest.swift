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
}
