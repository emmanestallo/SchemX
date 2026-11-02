// Renders the app icon to a 1024×1024 PNG.  Usage: swift make_icon.swift out.png
import AppKit

let size: CGFloat = 1024
let out = CommandLine.arguments.count > 1 ? CommandLine.arguments[1] : "icon.png"
let rep = NSBitmapImageRep(bitmapDataPlanes: nil, pixelsWide: Int(size), pixelsHigh: Int(size),
                           bitsPerSample: 8, samplesPerPixel: 4, hasAlpha: true, isPlanar: false,
                           colorSpaceName: .deviceRGB, bytesPerRow: 0, bitsPerPixel: 0)!
NSGraphicsContext.saveGraphicsState()
NSGraphicsContext.current = NSGraphicsContext(bitmapImageRep: rep)
let ctx = NSGraphicsContext.current!.cgContext
func rgb(_ h: UInt32, _ a: CGFloat = 1) -> CGColor {
    CGColor(red: CGFloat((h >> 16) & 0xFF) / 255, green: CGFloat((h >> 8) & 0xFF) / 255, blue: CGFloat(h & 0xFF) / 255, alpha: a)
}
let inset: CGFloat = 100
let bg = CGRect(x: inset, y: inset, width: size - 2 * inset, height: size - 2 * inset)
let bgPath = CGPath(roundedRect: bg, cornerWidth: 185, cornerHeight: 185, transform: nil)
ctx.saveGState()
ctx.setShadow(offset: CGSize(width: 0, height: -12), blur: 30, color: rgb(0x000000, 0.45))
ctx.addPath(bgPath); ctx.setFillColor(rgb(0x1F1F1F)); ctx.fillPath()
ctx.restoreGState()
ctx.saveGState()
ctx.addPath(bgPath); ctx.clip()
let grad = CGGradient(colorsSpace: CGColorSpaceCreateDeviceRGB(), colors: [rgb(0x2A2D33), rgb(0x16181C)] as CFArray, locations: [0, 1])!
ctx.drawLinearGradient(grad, start: CGPoint(x: 0, y: bg.maxY), end: CGPoint(x: 0, y: bg.minY), options: [])
// Grid dots
ctx.setFillColor(rgb(0xFFFFFF, 0.08))
var gx = bg.minX + 52
while gx < bg.maxX { var gy = bg.minY + 52; while gy < bg.maxY { ctx.fillEllipse(in: CGRect(x: gx - 5, y: gy - 5, width: 10, height: 10)); gy += 82 }; gx += 82 }
// Razavi NMOS (y-up coordinates, scale k around center)
let k: CGFloat = 10.5, cx: CGFloat = 512, cy: CGFloat = 512
func p(_ x: CGFloat, _ y: CGFloat) -> CGPoint { CGPoint(x: cx + x * k, y: cy - y * k) }
ctx.setStrokeColor(rgb(0xD4D4D4)); ctx.setLineWidth(26); ctx.setLineCap(.round); ctx.setLineJoin(.miter)
let lines: [[CGPoint]] = [[p(-30, 0), p(-12, 0)], [p(-12, -13), p(-12, 13)], [p(-6, -15), p(-6, 15)],
                          [p(-6, -15), p(10, -15), p(10, -30)], [p(-6, 15), p(10, 15), p(10, 30)]]
for l in lines { ctx.addLines(between: l) }
ctx.strokePath()
ctx.setFillColor(rgb(0xD4D4D4))
ctx.addLines(between: [p(7, 15), p(0, 18.3), p(0, 11.7)]); ctx.closePath(); ctx.fillPath()
// Accent dots at pins
ctx.setFillColor(rgb(0x4DAAFC))
for q in [p(-30, 0), p(10, -30), p(10, 30)] { ctx.fillEllipse(in: CGRect(x: q.x - 30, y: q.y - 30, width: 60, height: 60)) }
ctx.restoreGState()
NSGraphicsContext.restoreGraphicsState()
try! rep.representation(using: .png, properties: [:])!.write(to: URL(fileURLWithPath: out))
