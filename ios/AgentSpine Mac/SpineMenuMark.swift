import AppKit

/// A template image so macOS can tint Apex for the menu bar and Increase Contrast.
nonisolated enum SpineMenuMark {
    static let image: NSImage = {
        let size = NSSize(width: 18, height: 18)
        let image = NSImage(size: size, flipped: true) { rect in
            guard let context = NSGraphicsContext.current?.cgContext else { return false }
            context.setFillColor(NSColor.black.cgColor)
            context.addPath(ApexMark.outline(in: rect))
            context.fillPath()
            return true
        }
        image.isTemplate = true
        return image
    }()
}
