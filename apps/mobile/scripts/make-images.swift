// Draws the images iOS and Android need before the app itself can draw: the icon and the start picture. Both are the
// italic f of the camera interface on black and nothing else. The outline comes from src/ui/Icon.tsx.
//
//   swift scripts/make-images.swift        (in apps/mobile)
import AppKit
import CoreGraphics

let source = try! String(contentsOfFile: "src/ui/Icon.tsx", encoding: .utf8)
let after = source.range(of: "F_OUTLINE =\n  '")!.upperBound
let outline = String(source[after...].prefix { $0 != "'" })

/// 280 × 400 with y downwards, in the notation of an SVG path (M, L, C, Z).
func path(_ text: String) -> CGPath {
  let path = CGMutablePath()
  let scanner = Scanner(string: text)
  scanner.charactersToBeSkipped = CharacterSet(charactersIn: " ,")
  func point() -> CGPoint { CGPoint(x: scanner.scanDouble()!, y: scanner.scanDouble()!) }
  while let command = scanner.scanCharacter() {
    switch command {
    case "M": path.move(to: point())
    case "L": path.addLine(to: point())
    case "C":
      let first = point(), second = point()
      path.addCurve(to: point(), control1: first, control2: second)
    default: path.closeSubpath()
    }
  }
  return path
}

/// `height` is that of the f. Without a ground the picture is transparent around it.
func draw(_ file: String, size: Int, height: Double, ground: Bool) {
  let alpha: CGImageAlphaInfo = ground ? .noneSkipLast : .premultipliedLast
  let context = CGContext(
    data: nil, width: size, height: size, bitsPerComponent: 8, bytesPerRow: 0,
    space: CGColorSpace(name: CGColorSpace.sRGB)!, bitmapInfo: alpha.rawValue)!
  if ground {
    context.setFillColor(CGColor(srgbRed: 0, green: 0, blue: 0, alpha: 1))
    context.fill(CGRect(x: 0, y: 0, width: size, height: size))
  }
  let scale = height / 400
  context.translateBy(x: Double(size) / 2 - 140 * scale, y: Double(size) / 2 + height / 2)
  context.scaleBy(x: scale, y: -scale)
  context.addPath(path(outline))
  context.setFillColor(CGColor(srgbRed: 0xF3 / 255, green: 0xEA / 255, blue: 0xD6 / 255, alpha: 1))
  context.fillPath()
  let image = NSBitmapImageRep(cgImage: context.makeImage()!)
  try! image.representation(using: .png, properties: [:])!.write(to: URL(fileURLWithPath: "assets/\(file)"))
}

draw("icon.png", size: 1024, height: 560, ground: true)
// Android cuts its own shape and leaves only the middle two thirds for certain.
draw("icon-android.png", size: 1024, height: 400, ground: false)
draw("start.png", size: 600, height: 560, ground: false)
