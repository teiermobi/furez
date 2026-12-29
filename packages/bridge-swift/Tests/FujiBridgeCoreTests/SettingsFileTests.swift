import Foundation
import XCTest
@testable import FujiBridgeCore

final class SettingsFileTests: XCTestCase {
    func testHeaderFields() throws {
        let file = Fixtures.settingsFile()
        XCTAssertNoThrow(try SettingsFile.validate(file))
        XCTAssertEqual(SettingsFile.model(in: file), "X-E5")
        XCTAssertEqual(SettingsFile.serialNumber(in: file), "12345678ABCD")
    }

    func testModelsMatchLoosely() {
        XCTAssertTrue(SettingsFile.modelsMatch("X-E5", "FUJIFILM X-E5"))
        XCTAssertTrue(SettingsFile.modelsMatch("XE5", "x-e5"))
        XCTAssertFalse(SettingsFile.modelsMatch("X-E5", "X-E4"))
        XCTAssertFalse(SettingsFile.modelsMatch("", ""))
    }

    func testDifferencesListEveryChangedByte() {
        let old = Data([1, 2, 3, 4]), new = Data([1, 9, 3, 4, 5])
        XCTAssertEqual(SettingsFile.differences(old, new), [
            ByteChange(offset: 1, old: 2, new: 9),
            ByteChange(offset: 4, old: nil, new: 5),
        ])
    }

    func testApplyingMovesTheChecksumByTheByteDelta() throws {
        let file = Fixtures.settingsFile()
        let stored = Int(try XCTUnwrap(SettingsFile.storedChecksum(file)))
        let patched = try SettingsFile.applying([ByteEdit(offset: 34760, value: file[34760] &+ 5)], to: file)
        XCTAssertEqual(Int(try XCTUnwrap(SettingsFile.storedChecksum(patched))), (stored + 5) % 0x1_0000)
        XCTAssertEqual(SettingsFile.differences(file, patched).map(\.offset), [0x120, 34760].sorted())
    }

    func testApplyingKeepsAByteSumChecksumValid() throws {
        let file = Fixtures.settingsFile()
        let patched = try SettingsFile.applying([ByteEdit(offset: 2000, value: 200), ByteEdit(offset: 40000, value: 0)], to: file)
        let candidate = try XCTUnwrap(SettingsFile.checksumCandidates(patched).first { $0.range == "0x122…Ende" })
        XCTAssertTrue(candidate.matchesExactly)
    }

    func testChecksumWrapsAroundBelowZero() throws {
        var bytes = [UInt8](Fixtures.settingsFile())
        bytes[0x120] = 0
        bytes[0x121] = 0
        bytes[5000] = 10
        let patched = try SettingsFile.applying([ByteEdit(offset: 5000, value: 9)], to: Data(bytes))
        XCTAssertEqual(SettingsFile.storedChecksum(patched), 0xFFFF)
    }

    func testEditingTheChecksumItselfIsRefused() {
        XCTAssertThrowsError(try SettingsFile.applying([ByteEdit(offset: 0x121, value: 1)], to: Fixtures.settingsFile()))
    }

    func testChecksumCandidatesFindTheSyntheticRange() {
        let exact = SettingsFile.checksumCandidates(Fixtures.settingsFile()).filter(\.matchesExactly).map(\.range)
        XCTAssertTrue(exact.contains("0x122…Ende"))
    }
}
