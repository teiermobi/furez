// Draws the images iOS and Android need before or without the app itself: the icon, the start picture and the icons of
// the bar with the places. All of them come from the drawings in src/ui/Icon.tsx.
//
//   swift scripts/make-images.swift        (in apps/mobile)
import AppKit
import CoreGraphics

let source = try! String(contentsOfFile: "src/ui/Icon.tsx", encoding: .utf8)

/// The path that follows a line in the source.
func drawing(_ after: String) -> String {
  let start = source.range(of: after)!.upperBound
  return String(source[source[start...].firstIndex(of: "'")!...].dropFirst().prefix { $0 != "'" })
}

/// y downwards, in the notation of an SVG path (M, L, C, Z).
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

func draw(_ file: String, size: Int, ground: Bool, _ content: (CGContext) -> Void) {
  let alpha: CGImageAlphaInfo = ground ? .noneSkipLast : .premultipliedLast
  let context = CGContext(
    data: nil, width: size, height: size, bitsPerComponent: 8, bytesPerRow: 0,
    space: CGColorSpace(name: CGColorSpace.sRGB)!, bitmapInfo: alpha.rawValue)!
  if ground {
    context.setFillColor(CGColor(srgbRed: 0, green: 0, blue: 0, alpha: 1))
    context.fill(CGRect(x: 0, y: 0, width: size, height: size))
  }
  let chalk = CGColor(srgbRed: 0xF3 / 255, green: 0xEA / 255, blue: 0xD6 / 255, alpha: 1)
  context.setFillColor(chalk)
  context.setStrokeColor(chalk)
  content(context)
  let image = NSBitmapImageRep(cgImage: context.makeImage()!)
  try! image.representation(using: .png, properties: [:])!.write(to: URL(fileURLWithPath: "assets/\(file)"))
}

/// The italic f of the camera interface, `height` pixels high. Without a ground the picture is transparent around it.
func mark(_ file: String, size: Int, height: Double, ground: Bool) {
  draw(file, size: size, ground: ground) { context in
    let scale = height / 400
    context.translateBy(x: Double(size) / 2 - 140 * scale, y: Double(size) / 2 + height / 2)
    context.scaleBy(x: scale, y: -scale)
    context.addPath(path(drawing("F_OUTLINE =")))
    context.fillPath()
  }
}

/// A line icon at the three densities of the phones, 26 points large on its grid of 48. The system gives it its colour.
func icon(_ file: String, _ name: String) {
  for density in 1...3 {
    let size = 26 * density
    draw(density == 1 ? "\(file).png" : "\(file)@\(density)x.png", size: size, ground: false) { context in
      let scale = Double(size) / 48
      context.translateBy(x: 0, y: Double(size))
      context.scaleBy(x: scale, y: -scale)
      context.addPath(path(drawing("  \(name): [")))
      context.setLineWidth(1.7 * 48 / 26)
      context.setLineCap(.round)
      context.setLineJoin(.round)
      context.strokePath()
    }
  }
}

mark("icon.png", size: 1024, height: 560, ground: true)
// Android cuts its own shape and leaves only the middle two thirds for certain.
mark("icon-android.png", size: 1024, height: 400, ground: false)
mark("start.png", size: 600, height: 560, ground: false)
try! FileManager.default.createDirectory(atPath: "assets/tabs", withIntermediateDirectories: true)
icon("tabs/recipes", "image")
icon("tabs/photos", "pictures")
icon("tabs/camera", "photo")
icon("tabs/settings", "setup")
