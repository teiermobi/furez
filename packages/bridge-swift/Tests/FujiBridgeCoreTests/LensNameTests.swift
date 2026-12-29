import Foundation
import XCTest
@testable import FujiBridgeCore

/// Every lens code and serial number here is made up. The format follows libgphoto2's camera dumps:
/// "<lens code>,<lens name>,<lens serial>".
final class LensNameTests: XCTestCase {
    private static let names = [
        "XF23mmF2.8 R WR", "XF16-80mmF4 R OIS WR", "XF18-135mmF3.5-5.6R LM OIS WR", "GF110mmF2 R LM WR",
        "XF56mmF1.2 R APD", "XF16-55mmF2.8 R LM WR II", "XF80mmF2.8 R LM OIS WR Macro", "XC15-45mmF3.5-5.6 OIS PZ",
        "GF30mmF5.6 T/S", "XF18mmF2 R", "XC35mmF2", "XF150-600mmF5.6-8 R LM OIS WR", "XF50mmF1.0 R WR",
    ]

    func testExtractsTheNameAndDropsLensCodeAndSerial() {
        XCTAssertEqual(LensName.extract(from: "LX901A,XF23mmF2.8 R WR,98765432"), "XF23mmF2.8 R WR")
        XCTAssertEqual(LensName.extract(from: "LX903C,XF18-135mmF3.5-5.6R LM OIS WR,13579246"), "XF18-135mmF3.5-5.6R LM OIS WR")
        XCTAssertEqual(LensName.extract(from: "LR904D,GF110mmF2 R LM WR,55C01234"), "GF110mmF2 R LM WR")
        XCTAssertEqual(LensName.extract(from: "LX906F,XF16-55mmF2.8 R LM WR II,33334444"), "XF16-55mmF2.8 R LM WR II")
        XCTAssertEqual(LensName.extract(from: "LR909J,GF30mmF5.6 T/S,12121212"), "GF30mmF5.6 T/S")
    }

    func testAcceptsAMaskedSerialSpacesAndAValueWithoutSeparators() {
        XCTAssertEqual(LensName.extract(from: "LX901A,XF18mmF2 R,XXXXXXXX"), "XF18mmF2 R")
        XCTAssertEqual(LensName.extract(from: " LX901A , XF23mmF2.8 R WR , 98765432 \n"), "XF23mmF2.8 R WR")
        XCTAssertEqual(LensName.extract(from: "XF23mmF2.8 R WR"), "XF23mmF2.8 R WR")
    }

    func testEveryKnownStyleOfNameComesThrough() {
        for name in Self.names {
            XCTAssertEqual(LensName.extract(from: "LX900A,\(name),24680135"), name)
        }
    }

    func testNothingConfidentGivesNil() {
        for value in [
            "", ",,", "98765432", "LX901A,,98765432", "LX901A,98765432",
            // The serial glued to the name, or another separator: no field is a whole name.
            "LX901A,XF23mmF2.8 R WR 98765432", "XF23mmF2.8 R WR 98765432", "XF23mmF2.8 R WR SN98765432",
            "LX901A;XF23mmF2.8 R WR;98765432", "LX901A XF23mmF2.8 R WR 98765432",
            // Two names: ambiguous.
            "LX901A,XF23mmF2.8 R WR,XF35mmF2 R WR",
            // Third-party names and accessories this rule does not know.
            "SG901A,18-50mm F2.8 DC DN | C,98765432", "VT901A,AF 23/1.4 XF,98765432",
            "TM901A,17-70mm F2.8 Di III-A VC RXD,98765432", "LX9TCA,XF1.4X TC WR,98765432",
            // Lower case, overlong, other digits.
            "LX901A,xf23mmf2.8 r wr,98765432", "LX901A,XF23mmF2.8\(String(repeating: " R", count: 30)),98765432",
            "LX901A,XF٢٣mmF2.8 R WR,98765432",
        ] {
            XCTAssertNil(LensName.extract(from: value), value)
        }
    }

    func testDecodesOnlyAPTPString() throws {
        XCTAssertEqual(LensName.extract(fromPropertyData: try PTPString.encode("LX901A,XF23mmF2.8 R WR,98765432")), "XF23mmF2.8 R WR")
        XCTAssertNil(LensName.extract(fromPropertyData: Data()))
        XCTAssertNil(LensName.extract(fromPropertyData: Data([0xFF, 0x41, 0x00])), "count larger than the data")
        XCTAssertNil(LensName.extract(fromPropertyData: Data([0x09, 0x00])), "a u16, not a string")
        XCTAssertNil(LensName.extract(fromPropertyData: try PTPString.encode("")))
    }

    /// Whatever serial-like digit run surrounds a name, the digits never come out: either the name alone, or nil.
    func testSerialDigitsNeverComeThrough() {
        var random = SeededGenerator(seed: 0x5EED)
        for round in 0..<2_000 {
            let name = Self.names[Int.random(in: 0..<Self.names.count, using: &random)]
            let serial = Self.serialLike(using: &random)
            let separated = "LX9\(round % 10)A,\(name),\(serial)"
            let glued = [
                "\(name) \(serial)", "\(name)\(serial)", "\(serial) \(name)", "LX901A,\(name) \(serial)",
                "LX901A,\(name)/\(serial)", "\(serial)", "LX901A,\(serial)\(name),\(serial)",
            ][round % 7]
            XCTAssertEqual(LensName.extract(from: separated), name)
            XCTAssertNil(LensName.extract(from: glued), glued)
            for value in [separated, glued] {
                let output = LensName.extract(from: value) ?? ""
                XCTAssertFalse(output.contains(serial), value)
                XCTAssertNil(output.firstMatch(of: /[0-9]{4}/), value)
            }
        }
    }

    /// 6–12 characters, digits and capitals, with a run of at least four digits.
    private static func serialLike(using random: inout SeededGenerator) -> String {
        let digits = (0..<Int.random(in: 4...8, using: &random)).map { _ in String(Int.random(in: 0...9, using: &random)) }
        let letters = (0..<Int.random(in: 0...4, using: &random)).map { _ in String(UnicodeScalar(UInt8.random(in: 65...90, using: &random))) }
        return Bool.random(using: &random) ? (letters + digits).joined() : (digits + letters).joined()
    }
}

/// Deterministic, so a failure reproduces.
struct SeededGenerator: RandomNumberGenerator {
    private var state: UInt64
    init(seed: UInt64) { state = seed }

    mutating func next() -> UInt64 {
        state = state &* 6_364_136_223_846_793_005 &+ 1_442_695_040_888_963_407
        return state
    }
}
