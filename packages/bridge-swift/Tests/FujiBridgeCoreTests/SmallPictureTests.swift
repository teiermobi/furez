import CoreGraphics
import FujiBridgeCore
import ImageIO
import UniformTypeIdentifiers
import XCTest

final class SmallPictureTests: XCTestCase {
    func testCutsTheBarsOff() throws {
        let cut = try image(SmallPicture.withoutBars(try framed(160, 120, picture: 160, 107), width: 7728, height: 5152))
        XCTAssertEqual([cut.width, cut.height], [160, 106])
        XCTAssertGreaterThan(try darkest(cut), 150)
    }

    func testKnowsAPictureThatStandsUprightAlready() throws {
        let cut = try image(SmallPicture.withoutBars(try framed(120, 160, picture: 107, 160), width: 7728, height: 5152))
        XCTAssertEqual([cut.width, cut.height], [106, 160])
        XCTAssertGreaterThan(try darkest(cut), 150)
    }

    func testCutsTheSidesOfASquarePicture() throws {
        let cut = try image(SmallPicture.withoutBars(try framed(160, 120, picture: 120, 120), width: 5152, height: 5152))
        XCTAssertEqual([cut.width, cut.height], [120, 120])
        XCTAssertGreaterThan(try darkest(cut), 150)
    }

    func testCutsMoreOffAWidePicture() throws {
        let cut = try image(SmallPicture.withoutBars(try framed(640, 480, picture: 640, 360), width: 7728, height: 4344))
        XCTAssertEqual([cut.width, cut.height], [640, 359])
        XCTAssertGreaterThan(try darkest(cut), 150)
    }

    /// Only the shape counts, never how dark it is at the edges.
    func testLeavesADarkPictureWhole() throws {
        let night = try framed(640, 480, picture: 40, 30)
        XCTAssertEqual(SmallPicture.withoutBars(night, width: 6864, height: 5152), night)
    }

    func testLeavesAloneWhatHasNoBarsOrCannotBeRead() throws {
        let whole = try framed(160, 120, picture: 160, 120)
        XCTAssertEqual(SmallPicture.withoutBars(whole, width: 4000, height: 3000), whole)
        XCTAssertEqual(SmallPicture.withoutBars(whole, width: nil, height: nil), whole)
        XCTAssertEqual(SmallPicture.withoutBars(Data([1, 2, 3]), width: 3, height: 2), Data([1, 2, 3]))
    }

    /// A light picture in the middle of a black frame, as JPEG.
    private func framed(_ width: Int, _ height: Int, picture wide: Int, _ high: Int) throws -> Data {
        let context = try canvas(width, height)
        context.setFillColor(gray: 0, alpha: 1)
        context.fill(CGRect(x: 0, y: 0, width: width, height: height))
        context.setFillColor(gray: 0.9, alpha: 1)
        context.fill(CGRect(x: Double(width - wide) / 2, y: Double(height - high) / 2, width: Double(wide), height: Double(high)))
        let data = NSMutableData()
        let target = try XCTUnwrap(CGImageDestinationCreateWithData(data, UTType.jpeg.identifier as CFString, 1, nil))
        CGImageDestinationAddImage(target, try XCTUnwrap(context.makeImage()), [kCGImageDestinationLossyCompressionQuality: 1.0] as CFDictionary)
        XCTAssertTrue(CGImageDestinationFinalize(target))
        return data as Data
    }

    private func image(_ data: Data) throws -> CGImage {
        let source = try XCTUnwrap(CGImageSourceCreateWithData(data as CFData, nil))
        return try XCTUnwrap(CGImageSourceCreateImageAtIndex(source, 0, nil))
    }

    private func darkest(_ image: CGImage) throws -> UInt8 {
        let context = try canvas(image.width, image.height)
        context.draw(image, in: CGRect(x: 0, y: 0, width: image.width, height: image.height))
        let bytes = try XCTUnwrap(context.data).assumingMemoryBound(to: UInt8.self)
        return (0..<image.height).flatMap { row in (0..<image.width).map { bytes[row * context.bytesPerRow + $0] } }.min() ?? 0
    }

    private func canvas(_ width: Int, _ height: Int) throws -> CGContext {
        try XCTUnwrap(CGContext(
            data: nil, width: width, height: height, bitsPerComponent: 8, bytesPerRow: 0,
            space: CGColorSpaceCreateDeviceGray(), bitmapInfo: CGImageAlphaInfo.none.rawValue
        ))
    }
}
