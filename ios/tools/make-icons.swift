// Regenerates the Apex app icons for iOS, macOS and the web.
//
//   swiftc -o /tmp/make-icons ios/tools/make-icons.swift && /tmp/make-icons ios web/public
//
import AppKit

/// A colour from a token hex value, tagged sRGB so it is the same colour the app draws.
func srgb(_ hex: Int, _ a: CGFloat = 1) -> CGColor {
    CGColor(colorSpace: CGColorSpace(name: CGColorSpace.sRGB)!,
            components: [CGFloat(hex >> 16 & 255) / 255, CGFloat(hex >> 8 & 255) / 255, CGFloat(hex & 255) / 255, a])!
}

/// Apex on a 100-unit canvas. Match the geometry in the Mac and web sidebars.
func apexPath() -> CGPath {
    let arch = CGMutablePath()
    arch.move(to: CGPoint(x: 21, y: 78))
    arch.addLine(to: CGPoint(x: 50, y: 22))
    arch.addLine(to: CGPoint(x: 79, y: 78))

    let mark = CGMutablePath()
    mark.addPath(arch.copy(strokingWithWidth: 18, lineCap: .round, lineJoin: .round, miterLimit: 1))
    mark.addEllipse(in: CGRect(x: 41.5, y: 59, width: 17, height: 17))
    return mark
}

func master() -> CGImage {
    let n = 1024
    let c = CGContext(data: nil, width: n, height: n, bitsPerComponent: 8, bytesPerRow: 0,
                      space: CGColorSpace(name: CGColorSpace.sRGB)!, bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)!
    let space = CGColorSpace(name: CGColorSpace.sRGB)!
    // Background: the rail's green, sidebarActive at the top to bgSidebar at the bottom (design/tokens.json,
    // light), so the icon is the menu rail the apps open on (2026-11-26 redesign).
    let g = CGGradient(colorsSpace: space, colors: [
        srgb(0x2F5A45),   // sidebarActive, top
        srgb(0x1F4232)] as CFArray, locations: [0, 1])!
    c.drawLinearGradient(g, start: CGPoint(x: 0, y: CGFloat(n)), end: CGPoint(x: 0, y: 0), options: [])
    c.translateBy(x: 0, y: CGFloat(n))
    c.scaleBy(x: CGFloat(n) / 100, y: -CGFloat(n) / 100)
    c.setFillColor(srgb(0xF3EFE6))
    c.addPath(apexPath())
    c.fillPath()
    return c.makeImage()!
}

func write(_ img: CGImage, _ path: String) {
    let rep = NSBitmapImageRep(cgImage: img)
    try! rep.representation(using: .png, properties: [:])!.write(to: URL(fileURLWithPath: path))
}

/// Opaque copy for the iPhone icon, which must have no alpha.
func opaque(_ img: CGImage) -> CGImage {
    let n = img.width
    let c = CGContext(data: nil, width: n, height: n, bitsPerComponent: 8, bytesPerRow: 0,
                      space: CGColorSpace(name: CGColorSpace.sRGB)!, bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue)!
    c.draw(img, in: CGRect(x: 0, y: 0, width: n, height: n))
    return c.makeImage()!
}

/// The standard macOS shape: art in an 824 px rounded square on a 1024 canvas, soft shadow.
func macIcon(_ art: CGImage, size: Int) -> CGImage {
    let c = CGContext(data: nil, width: size, height: size, bitsPerComponent: 8, bytesPerRow: 0,
                      space: CGColorSpace(name: CGColorSpace.sRGB)!, bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)!
    c.interpolationQuality = .high
    let s = CGFloat(size) / 1024
    let rect = CGRect(x: 100 * s, y: 100 * s, width: 824 * s, height: 824 * s)
    let shape = CGPath(roundedRect: rect, cornerWidth: 185 * s, cornerHeight: 185 * s, transform: nil)
    c.saveGState()
    c.setShadow(offset: CGSize(width: 0, height: -10 * s), blur: 24 * s, color: srgb(0x000000, 0.5))
    c.addPath(shape); c.setFillColor(srgb(0x000000)); c.fillPath()
    c.restoreGState()
    c.saveGState()
    c.addPath(shape); c.clip()
    c.draw(art, in: rect)
    c.restoreGState()
    return c.makeImage()!
}

let root = CommandLine.arguments.count > 1 ? CommandLine.arguments[1] : "ios"
let art = master()
write(opaque(art), "\(root)/AgentSpine/Assets.xcassets/AppIcon.appiconset/AppIcon.png")
for n in [16, 32, 64, 128, 256, 512, 1024] {
    write(macIcon(art, size: n), "\(root)/AgentSpine Mac/Assets.xcassets/AppIcon.appiconset/icon_\(n).png")
}

/// The web client's favicon and touch icon: the square art, scaled.
func scaled(_ img: CGImage, to n: Int) -> CGImage {
    let c = CGContext(data: nil, width: n, height: n, bitsPerComponent: 8, bytesPerRow: 0,
                      space: CGColorSpace(name: CGColorSpace.sRGB)!, bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue)!
    c.interpolationQuality = .high
    c.draw(img, in: CGRect(x: 0, y: 0, width: n, height: n))
    return c.makeImage()!
}
let web = CommandLine.arguments.count > 2 ? CommandLine.arguments[2] : "web/public"
try? FileManager.default.createDirectory(atPath: web, withIntermediateDirectories: true)
write(scaled(art, to: 32), "\(web)/favicon.png")
write(scaled(art, to: 180), "\(web)/apple-touch-icon.png")
print("wrote icons")
