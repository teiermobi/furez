// Draws the FUREZ app icon: the italic f of the camera interface on a black tile of the macOS icon grid, nothing else.
// The f is that of Newsreader Italic (SIL Open Font License 1.1), the same outline as FurezMark in the app.
//
//   swift scripts/make-icon.swift <out.png> [size]
//
// The tile follows Apple's grid: 824 of 1024 px, a superellipse with continuous corners.
// scripts/make-icon.sh turns it into resources/icon.icns (packaged app) and resources/icon.png (dev Dock).
import AppKit
import CoreGraphics

let args = CommandLine.arguments
let out = args.count > 1 ? args[1] : "icon.png"
let size = args.count > 2 ? Double(args[2]) ?? 1024 : 1024

func rgb(_ hex: UInt32, _ alpha: Double = 1) -> CGColor {
  CGColor(
    srgbRed: Double((hex >> 16) & 0xff) / 255, green: Double((hex >> 8) & 0xff) / 255,
    blue: Double(hex & 0xff) / 255, alpha: alpha)
}

/// Apple's icon tile: a superellipse (n = 5) inside the given square.
func tile(_ rect: CGRect) -> CGPath {
  let path = CGMutablePath()
  let n = 5.0
  let a = rect.width / 2, b = rect.height / 2
  let cx = rect.midX, cy = rect.midY
  let steps = 720
  for i in 0...steps {
    let t = Double(i) / Double(steps) * 2 * .pi
    let c = cos(t), s = sin(t)
    let x = cx + a * (c < 0 ? -1 : 1) * pow(abs(c), 2 / n)
    let y = cy + b * (s < 0 ? -1 : 1) * pow(abs(s), 2 / n)
    if i == 0 { path.move(to: CGPoint(x: x, y: y)) } else { path.addLine(to: CGPoint(x: x, y: y)) }
  }
  path.closeSubpath()
  return path
}

let px = Int(size)
let space = CGColorSpace(name: CGColorSpace.sRGB)!
let ctx = CGContext(
  data: nil, width: px, height: px, bitsPerComponent: 8, bytesPerRow: 0, space: space,
  bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)!
ctx.scaleBy(x: size / 1024, y: size / 1024)
// Work top-down like the design grid.
ctx.translateBy(x: 0, y: 1024)
ctx.scaleBy(x: 1, y: -1)

let body = CGRect(x: 100, y: 100, width: 824, height: 824)
let shape = tile(body)

// Black, with one fine line so that the tile keeps its shape on a dark Dock.
ctx.addPath(shape)
ctx.setFillColor(rgb(0x000000))
ctx.fillPath()
ctx.saveGState()
ctx.addPath(shape)
ctx.clip()
ctx.addPath(shape)
ctx.setStrokeColor(rgb(0x35312a))
ctx.setLineWidth(8)
ctx.strokePath()
ctx.restoreGState()

/// The outline of the f, 280 × 400 with y downwards, in the notation of an SVG path (M, L, C, Z).
let outline =
  "M97 105L99 94L220 94L218 105L97 105ZM132 256C119 308 103 345 85 367C67 390 48 400 30 400C11 400 0 390 0 375C0 369 2 364 5 359C9 355 14 352 21 352C31 352 35 357 32 372C30 380 30 385 31 387C32 389 34 390 38 390C47 390 57 385 67 369C77 354 86 328 95 288L137 103C143 80 151 61 162 45C174 30 186 19 201 11C216 4 230 0 245 0C270 0 280 10 280 24C280 32 277 39 272 44C267 49 260 51 252 51C242 51 239 44 242 29C245 14 242 8 233 8C219 8 204 18 191 42C185 53 179 69 174 88L132 256Z"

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

let height = 452.0
let scale = height / 400
ctx.translateBy(x: 512 - 280 * scale / 2, y: 512 - height / 2)
ctx.scaleBy(x: scale, y: scale)
ctx.addPath(path(outline))
ctx.setFillColor(rgb(0xf3ead6))
ctx.fillPath()

let image = ctx.makeImage()!
let rep = NSBitmapImageRep(cgImage: image)
try! rep.representation(using: .png, properties: [:])!.write(to: URL(fileURLWithPath: out))
