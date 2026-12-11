// Original vector mark, rasterized with macOS AppKit. No third-party packages.
// Run from the repository root: swift tools/render_icons.swift
import AppKit
import Foundation

let output = URL(fileURLWithPath: FileManager.default.currentDirectoryPath)
    .appendingPathComponent("extension/icons", isDirectory: true)
for size in [16, 32, 48, 64, 128, 256, 512, 1024] {
    let bitmap = NSBitmapImageRep(bitmapDataPlanes: nil, pixelsWide: size, pixelsHigh: size,
        bitsPerSample: 8, samplesPerPixel: 4, hasAlpha: true, isPlanar: false,
        colorSpaceName: .deviceRGB, bytesPerRow: 0, bitsPerPixel: 0)!
    NSGraphicsContext.saveGraphicsState()
    NSGraphicsContext.current = NSGraphicsContext(bitmapImageRep: bitmap)
    let scale = CGFloat(size) / 32
    NSColor(red: 15/255, green: 118/255, blue: 110/255, alpha: 1).setFill()
    NSBezierPath(roundedRect: NSRect(x: 0, y: 0, width: size, height: size),
        xRadius: 10*scale, yRadius: 10*scale).fill()
    NSColor(red: 1, green: 254/255, blue: 250/255, alpha: 1).setStroke()
    for (y, length) in [(22.0, 14.0), (16.0, 10.0), (10.0, 6.0)] {
        let line = NSBezierPath()
        line.lineWidth = 2.6*scale
        line.lineCapStyle = .round
        line.move(to: NSPoint(x: 9*scale, y: y*scale))
        line.line(to: NSPoint(x: (9+length)*scale, y: y*scale))
        line.stroke()
    }
    NSGraphicsContext.restoreGraphicsState()
    let destination = size == 1024
        ? URL(fileURLWithPath: FileManager.default.currentDirectoryPath)
            .appendingPathComponent("packaging/macos/icon-1024.png")
        : output.appendingPathComponent("icon-\(size).png")
    try bitmap.representation(using: .png, properties: [:])!.write(to: destination)
}
print("Rendered seven extension icons and the native app icon from original vector geometry.")
