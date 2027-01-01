import Foundation
import XCTest
@testable import FujiBridgeCore

final class FSMapTests: XCTestCase {
    func testTheRepositoryMapLoadsAndIsConsistent() throws {
        let map = try Fixtures.xe5Map()
        XCTAssertEqual(map.model, "X-E5")
        XCTAssertEqual(map.fileSize, 70_524)
        XCTAssertEqual(map.slots, ["FS1", "FS2", "FS3"])
        XCTAssertEqual(map.checksum.offset, SettingsFile.checksumOffset)
        XCTAssertEqual(Set(map.fields.map(\.key)).count, map.fields.count, "keys are unique")
    }

    func testNoTwoFieldsOverlap() throws {
        let map = try Fixtures.xe5Map()
        var owner: [Int: String] = [:]
        for field in map.fields {
            for slot in map.slots.indices {
                for byte in 0..<field.size {
                    let offset = field.offset(slot: slot) + byte
                    XCTAssertNil(owner[offset], "\(field.key) overlaps \(owner[offset] ?? "")")
                    owner[offset] = field.key
                }
            }
        }
    }

    func testSharpnessFS3IsWhereTheSourceTestedIt() throws {
        // fuji-recipes ADR 0004: FS3 Sharpness 0 → +1 changed the byte at 34760 by −1.
        let map = try Fixtures.xe5Map()
        XCTAssertEqual(try map.edits(slot: "FS3", key: "sharpness", value: "+1"), [ByteEdit(offset: 34760, value: 3)])
        XCTAssertEqual(try map.edits(slot: "fs3", key: "sharpness", value: "0"), [ByteEdit(offset: 34760, value: 4)])
    }

    func testDecodesLabelsAndLinearValues() throws {
        let map = try Fixtures.xe5Map()
        var bytes = [UInt8](Fixtures.settingsFile())
        bytes[1991] = 16      // FS1 Classic Neg.
        bytes[34764] = 5      // FS1 highlight +0.5
        bytes[34770] = 2      // FS1 shadow −1
        bytes[34704] = 0x7C   // FS1 5500 K, little-endian
        bytes[34705] = 0x15
        let fs1 = try map.read(Data(bytes))[0]
        func display(_ key: String) -> String? { fs1.fields.first { $0.key == key }?.display }
        XCTAssertEqual(display("filmSimulation"), "classicNeg")
        XCTAssertEqual(display("highlight"), "+0.5")
        XCTAssertEqual(display("shadow"), "-1")
        XCTAssertEqual(display("whiteBalanceKelvin"), "5500")
    }

    func testEncodesLabelsAndTwoByteValues() throws {
        let map = try Fixtures.xe5Map()
        XCTAssertEqual(try map.edits(slot: "FS2", key: "filmSimulation", value: "classicchrome"), [ByteEdit(offset: 1994, value: 15)])
        XCTAssertEqual(try map.edits(slot: "FS2", key: "whiteBalanceKelvin", value: "5500"),
                       [ByteEdit(offset: 34706, value: 0x7C), ByteEdit(offset: 34707, value: 0x15)])
        XCTAssertEqual(try map.edits(slot: "FS1", key: "highlight", value: "1,5"), [ByteEdit(offset: 34764, value: 7)])
    }

    func testColorFollowsTheCamerasOwnOrder() throws {
        let map = try Fixtures.xe5Map()
        XCTAssertEqual(try map.edits(slot: "FS1", key: "color", value: "0"), [ByteEdit(offset: 34752, value: 0)])
        XCTAssertEqual(try map.edits(slot: "FS1", key: "color", value: "-1"), [ByteEdit(offset: 34752, value: 8)])
        XCTAssertEqual(try map.edits(slot: "FS1", key: "color", value: "+4"), [ByteEdit(offset: 34752, value: 3)])
        XCTAssertThrowsError(try map.edits(slot: "FS1", key: "color", value: "+5"))
        var bytes = [UInt8](Fixtures.settingsFile())
        bytes[34752] = 7
        XCTAssertEqual(try map.read(Data(bytes))[0].fields.first { $0.key == "color" }?.display, "-2")
    }

    func testEveryWhiteBalanceKeepsItsOwnShift() throws {
        let map = try Fixtures.xe5Map()
        var bytes = [UInt8](Fixtures.settingsFile())
        bytes[34717] = 3      // FS2 daylight
        bytes[34877] = 5      // its red shift, +4
        bytes[34793] = 9      // the red shift of auto, 0
        let file = Data(bytes)
        XCTAssertEqual(try map.read(file)[1].fields.first { $0.key == "whiteBalanceShiftRed" }?.display, "+4")
        XCTAssertEqual(try map.edits(slot: "FS2", key: "whiteBalanceShiftBlue", value: "-5", in: file),
                       [ByteEdit(offset: 34883, value: 14)])
        XCTAssertThrowsError(try map.edits(slot: "FS2", key: "whiteBalanceShiftBlue", value: "-5"))
        XCTAssertEqual(map.locate(34883)?.slot, "FS2")
    }

    func testRefusesValuesTheFieldCannotHold() throws {
        let map = try Fixtures.xe5Map()
        XCTAssertThrowsError(try map.edits(slot: "FS1", key: "highlight", value: "+0.25"))
        XCTAssertThrowsError(try map.edits(slot: "FS1", key: "filmSimulation", value: "Kodachrome"))
        XCTAssertThrowsError(try map.edits(slot: "FS4", key: "sharpness", value: "0"))
        XCTAssertThrowsError(try map.edits(slot: "FS1", key: "sharpness", value: "+9"))
    }

    func testLocatesOffsetsAndVolatileBytes() throws {
        let map = try Fixtures.xe5Map()
        XCTAssertEqual(map.locate(34760)?.field.key, "sharpness")
        XCTAssertEqual(map.locate(34760)?.slot, "FS3")
        XCTAssertEqual(map.locate(34707)?.field.key, "whiteBalanceKelvin")
        XCTAssertNil(map.locate(10))
        XCTAssertTrue(map.isVolatile(0xF6C3))
        XCTAssertFalse(map.isVolatile(34760))
    }

    func testRejectsAFileOfAnotherModelOrSize() throws {
        let map = try Fixtures.xe5Map()
        XCTAssertThrowsError(try map.read(Fixtures.settingsFile(model: "X-T50")))
        XCTAssertThrowsError(try map.read(Fixtures.settingsFile(size: 70_000)))
    }
}
