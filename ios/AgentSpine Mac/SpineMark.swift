import SwiftUI

/// The Apex brand mark, fitted to a square and tinted by its caller.
struct ApexMark: Shape {
    func path(in rect: CGRect) -> Path {
        Path(Self.outline(in: rect))
    }

    /// Match the 100-unit geometry in the app icon generator and web sidebar.
    nonisolated static func outline(in rect: CGRect) -> CGPath {
        let arch = CGMutablePath()
        arch.move(to: CGPoint(x: 21, y: 78))
        arch.addLine(to: CGPoint(x: 50, y: 22))
        arch.addLine(to: CGPoint(x: 79, y: 78))

        let mark = CGMutablePath()
        mark.addPath(arch.copy(strokingWithWidth: 18, lineCap: .round, lineJoin: .round, miterLimit: 1))
        mark.addEllipse(in: CGRect(x: 41.5, y: 59, width: 17, height: 17))

        let scale = min(rect.width, rect.height) / 100
        var transform = CGAffineTransform(
            a: scale, b: 0, c: 0, d: scale,
            tx: rect.midX - 50 * scale, ty: rect.midY - 50 * scale
        )
        return mark.copy(using: &transform) ?? mark
    }
}
