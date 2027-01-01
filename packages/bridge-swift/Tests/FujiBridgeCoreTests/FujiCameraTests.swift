import Foundation
import XCTest
@testable import FujiBridgeCore

final class FujiCameraTests: XCTestCase {
    private var fake: FakeCamera!
    private var camera: FujiCamera!

    override func setUp() {
        fake = FakeCamera(settingsFile: Fixtures.settingsFile())
        camera = FujiCamera(transport: fake)
    }

    // MARK: status

    func testStatusReportsModelFirmwareAndMode() async throws {
        let status = try await camera.status()
        XCTAssertEqual(status.model, "X-E5")
        XCTAssertEqual(status.firmware, "1.12")
        XCTAssertTrue(status.usbMode.allowsSettingsAccess)
        XCTAssertTrue(status.advertisesSlotSelector)
        XCTAssertTrue(status.advertisesObjectTransfer)
    }

    func testCardReaderModeIsReportedNotThrown() async throws {
        await fake.configure { $0.usbMode = nil }
        let status = try await camera.status()
        XCTAssertFalse(status.usbMode.allowsSettingsAccess)
    }

    // MARK: lens

    /// Made up: lens code, name, serial.
    private static let lensValue = "LX901A,XF23mmF2.8 R WR,98765432"

    private func lensReads() async -> Int {
        await fake.calls.filter { $0.operation == .getDevicePropValue && $0.parameters == [0xD36D] }.count
    }

    func testStatusReadsTheLensNameWhenAdvertisedButNeverItsSerial() async throws {
        let data = try PTPString.encode(Self.lensValue)
        await fake.configure { $0.advertisesLens = true; $0.lensData = data }
        let status = try await camera.status()
        XCTAssertEqual(status.lens, "XF23mmF2.8 R WR")
        XCTAssertEqual(status.advertisedLensProperties, ["0xD36D"])
        let json = String(decoding: try JSONEncoder().encode(status), as: UTF8.self)
        XCTAssertFalse(json.contains("98765432"))
        XCTAssertFalse(json.contains("LX901A"))
        let operations = await fake.operations()
        XCTAssertEqual(operations, [.getDeviceInfo, .getDevicePropValue, .getDevicePropValue], "the lens comes after the existing reads")
    }

    func testStatusSkipsLensPropertiesTheBodyDoesNotAdvertise() async throws {
        let data = try PTPString.encode(Self.lensValue)
        await fake.configure { $0.lensData = data }
        let status = try await camera.status()
        XCTAssertNil(status.lens)
        XCTAssertEqual(status.advertisedLensProperties, [])
        let reads = await lensReads()
        XCTAssertEqual(reads, 0)
    }

    func testRefusedOrOddLensValuesLeaveTheLensEmpty() async throws {
        for data in [nil, Data([0x09, 0x00]), try PTPString.encode("98765432"), try PTPString.encode("")] {
            await fake.configure { $0.advertisesLens = true; $0.lensData = data }
            let status = try await camera.status()
            XCTAssertNil(status.lens)
            XCTAssertEqual(status.model, "X-E5")
        }
    }

    func testAFailedLensReadNeverFailsTheStatusAndIsNotRepeated() async throws {
        await fake.configure { $0.advertisesLens = true; $0.lensReadFails = true }
        let first = try await camera.status()
        let second = try await camera.status()
        XCTAssertNil(first.lens)
        XCTAssertEqual(second.model, "X-E5")
        let reads = await lensReads()
        XCTAssertEqual(reads, 1, "after a failed command the body is not asked again")
    }

    func testRestoreDoesNotReadTheLens() async throws {
        let data = try PTPString.encode(Self.lensValue)
        await fake.configure { $0.advertisesLens = true; $0.lensData = data }
        _ = try await camera.restoreSettingsFile(Fixtures.settingsFile())
        let reads = await lensReads()
        XCTAssertEqual(reads, 0)
    }

    func testLensProbeReadsUnadvertisedCandidatesAndReportsOnlyTheirShape() async throws {
        let data = try PTPString.encode(Self.lensValue)
        await fake.configure { $0.lensData = data }
        let found = try await camera.probeLens()
        XCTAssertEqual(found, [LensProbe(code: "0xD36D", advertised: false, response: "OK (0x2001)", accepted: true,
                                         fields: 3, name: "XF23mmF2.8 R WR")])

        await fake.configure { $0.lensData = nil }
        let refused = try await camera.probeLens()
        XCTAssertEqual(refused, [LensProbe(code: "0xD36D", advertised: false, response: "DevicePropNotSupported (0x200A)",
                                           accepted: false, fields: nil, name: nil)])
    }

    func testStatusFromAnOlderBridgeStillDecodes() throws {
        let status = CameraStatus(deviceInfo: try DeviceInfo.parse(Self.deviceInfo()), usbMode: .rawConversionBackupRestore)
        var object = try XCTUnwrap(JSONSerialization.jsonObject(with: JSONEncoder().encode(status)) as? [String: Any])
        object["lens"] = nil
        object["advertisedLensProperties"] = nil
        let decoded = try JSONDecoder().decode(CameraStatus.self, from: JSONSerialization.data(withJSONObject: object))
        XCTAssertNil(decoded.lens)
        XCTAssertNil(decoded.advertisedLensProperties)
        XCTAssertEqual(decoded.model, "X-E5")
    }

    private static func deviceInfo() -> Data {
        DeviceInfo(standardVersion: 100, vendorExtensionID: 0xE, vendorExtensionVersion: 100, vendorExtensionDescription: "",
                   functionalMode: 0, operationsSupported: [], eventsSupported: [], propertiesSupported: [0xD36D],
                   captureFormats: [], imageFormats: [], manufacturer: "FUJIFILM", model: "X-E5", deviceVersion: "1.12",
                   serialNumber: "").encoded()
    }

    // MARK: slots

    func testReadsAllSevenSlotsAndPutsTheSelectorBack() async throws {
        let slots = try await camera.readSlots()
        XCTAssertEqual(slots.map(\.index), Array(1...7))
        XCTAssertEqual(slots[0].name, "Classic Neg")
        XCTAssertEqual(slots[1].name, "")
        XCTAssertEqual(slots[0].values.count, 22)
        XCTAssertEqual(slots[0].values["0xD192"], 100 + 0x92)
        XCTAssertEqual(slots[0].refused, ["0xD198": "0x200A"])
        let selector = await fake.selector
        XCTAssertEqual(selector, 3, "the edit pointer must end where it started")
    }

    func testStopsAtTheFirstSlotTheBodyRefuses() async throws {
        await fake.configure { $0.slotCount = 4 }
        let slots = try await camera.readSlots()
        XCTAssertEqual(slots.count, 4)
    }

    func testSlotsUnavailableInCardReaderMode() async {
        await fake.configure { $0.usbMode = nil }
        do {
            _ = try await camera.readSlots()
            XCTFail("expected an error")
        } catch {
            XCTAssertEqual((error as? BridgeError)?.kind, "SLOTS_UNAVAILABLE")
        }
    }

    func testConcurrentSlotReadsDoNotInterleave() async throws {
        let camera: FujiCamera = self.camera
        async let first = camera.readSlots()
        async let second = camera.readSlots()
        let (a, b) = try await (first, second)
        XCTAssertEqual(a, b)
        let selector = await fake.selector
        XCTAssertEqual(selector, 3)
    }

    // MARK: settings file

    func testReadsSettingsFileFromObjectZero() async throws {
        let read = try await camera.readSettingsFile()
        XCTAssertEqual(read.data.count, Fixtures.xe5FileSize)
        XCTAssertEqual(read.announcedSize, Fixtures.xe5FileSize)
        let calls = await fake.calls
        XCTAssertEqual(calls.map(\.operation), [.getObjectInfo, .getObject])
        XCTAssertEqual(calls.map(\.parameters), [[0], [0]])
    }

    func testRejectsAnObjectThatIsNotASettingsFile() async {
        await fake.configure { $0.settingsFile = Data(repeating: 0xAB, count: 500) }
        do {
            _ = try await camera.readSettingsFile()
            XCTFail("expected an error")
        } catch {
            XCTAssertEqual((error as? BridgeError)?.kind, "INVALID_SETTINGS_FILE")
        }
    }

    // MARK: restore

    func testRestoreUsesAFreshSessionAndReadsBack() async throws {
        var file = Fixtures.settingsFile()
        file[34760] = 3
        await fake.configure { $0.bookkeepingAfterRestore = [0xF6C0: 0x42] }

        let report = try await camera.restoreSettingsFile(file)

        let operations = await fake.operations()
        XCTAssertEqual(operations, [.getDeviceInfo, .getDevicePropValue, .getObjectInfo, .getObject,
                                    .sendObjectInfo, .sendObject, .getObjectInfo, .getObject])
        let closures = await fake.sessionClosures
        XCTAssertEqual(closures, 2, "fresh session before the restore and before the read-back")
        XCTAssertEqual(report.before, Fixtures.settingsFile())
        XCTAssertEqual(report.sent, file)
        XCTAssertEqual(report.differingOffsets, [0xF6C0], "only the camera's own bookkeeping differs")
    }

    func testRestoreAnnouncesFormat5000AndTheExactSize() async throws {
        _ = try await camera.restoreSettingsFile(Fixtures.settingsFile())
        let calls = await fake.calls
        let info = try XCTUnwrap(calls.first { $0.operation == .sendObjectInfo })
        XCTAssertEqual(info.parameters, [0, 0])
        let dataset = try XCTUnwrap(info.dataOut)
        XCTAssertEqual(dataset.count, 1076)
        var reader = ByteReader(dataset, offset: 4)
        XCTAssertEqual(try reader.u16(), 0x5000)
        XCTAssertEqual(try reader.u16(), 0)
        XCTAssertEqual(try reader.u32(), UInt32(Fixtures.xe5FileSize))
    }

    func testRestoreRefusesAnotherModelWithoutTouchingTheCamera() async {
        await assertRestoreRefused(Fixtures.settingsFile(model: "X-T5"), kind: "MODEL_MISMATCH")
    }

    func testRestoreRefusesAnotherSizeWithoutTouchingTheCamera() async {
        await assertRestoreRefused(Fixtures.settingsFile(size: 70_000), kind: "SIZE_MISMATCH")
    }

    func testRestoreRefusesGarbage() async {
        await assertRestoreRefused(Data(repeating: 0, count: 70_524), kind: "INVALID_SETTINGS_FILE")
    }

    func testReadBackRevealsWhatTheCameraDidNotStore() async throws {
        var file = Fixtures.settingsFile()
        file[34760] = 3
        await fake.configure { $0.corruptRestore = { data in var copy = data; copy[34760] = 9; return copy } }
        let report = try await camera.restoreSettingsFile(file)
        XCTAssertEqual(report.differingOffsets, [34760])
    }

    // MARK: parts of an update

    func testAnOfferIsOverWhenTheCameraRefusesIt() async throws {
        _ = try await camera.readSettingsFile()
        let part = Fixtures.updatePart()
        for refusal in [PTPResponseCode.generalError, .accessDenied, .deviceBusy] {
            await fake.configure { $0.refusal = refusal }
            let taken = try await camera.offerSettingsFile(part)
            XCTAssertFalse(taken)
        }
        let (refused, kept, closures) = (await fake.refusedFiles, await fake.settingsFile, await fake.sessionClosures)
        XCTAssertEqual(refused, [part, part, part])
        XCTAssertEqual(kept, Fixtures.settingsFile())
        XCTAssertEqual(closures, 6, "a fresh session before and after every one")
        let read = try await camera.readSettingsFile()
        XCTAssertEqual(read.data, Fixtures.settingsFile())
    }

    func testAnOfferNeverCarriesRealSettings() async {
        await XCTAssertThrowsAsync(try await self.camera.offerSettingsFile(Fixtures.settingsFile()))
        await XCTAssertThrowsAsync(try await self.camera.offerSettingsFile(Data(repeating: 0, count: 200)))
        let calls = await fake.calls
        XCTAssertTrue(calls.isEmpty)
    }

    // MARK: slot write

    func testWritesInTheGivenOrderNameLastAndReadsBack() async throws {
        let report = try await camera.writeSlot(index: 1, name: "Kodachrome", writes: [
            SlotWrite(code: "0xD192", value: 11), SlotWrite(code: "0xD1A0", value: 0xFFF6),
        ])
        XCTAssertTrue(report.completed)
        XCTAssertEqual(report.results.map(\.code), ["0xD192", "0xD1A0", "0xD18D"])
        XCTAssertEqual(report.after.values["0xD192"], 11)
        XCTAssertEqual(report.after.values["0xD1A0"], 0xFFF6)
        XCTAssertEqual(report.after.name, "Kodachrome")
        let selector = await fake.selector
        XCTAssertEqual(selector, 3)
    }

    /// The camera fills an empty slot with the settings of the moment as soon as it has a name.
    func testAnEmptySlotGetsItsNameFirst() async throws {
        let report = try await camera.writeSlot(index: 2, name: "Kodachrome", writes: [
            SlotWrite(code: "0xD192", value: 11), SlotWrite(code: "0xD1A0", value: 0xFFF6),
        ])
        XCTAssertTrue(report.completed)
        XCTAssertEqual(report.results.map(\.code), ["0xD18D", "0xD192", "0xD1A0"])
        XCTAssertEqual(report.after.values["0xD192"], 11)
        XCTAssertEqual(report.after.values["0xD1A0"], 0xFFF6)
        XCTAssertEqual(report.after.name, "Kodachrome")
    }

    func testStopsAtTheFirstRefusal() async throws {
        await fake.configure { $0.slotValues[1] = [0xD191: 1] }
        let report = try await camera.writeSlot(index: 1, name: "X", writes: [
            SlotWrite(code: "0xD192", value: 17), SlotWrite(code: "0xD19D", value: 10), SlotWrite(code: "0xD1A0", value: 10),
        ])
        XCTAssertFalse(report.completed)
        XCTAssertEqual(report.results.map(\.accepted), [true, false])
        XCTAssertNotEqual(report.after.name, "X", "the name is only written after every value")
    }

    func testRefusesCodesOutsideTheSlotBlockBeforeTouchingTheCamera() async {
        for code in ["0xD1A5", "0xD18C", "0xD001", "D192"] {
            do {
                _ = try await camera.writeSlot(index: 1, name: nil, writes: [SlotWrite(code: code, value: 1)])
                XCTFail("\(code) must be refused")
            } catch {
                XCTAssertEqual((error as? BridgeError)?.kind, "INVALID_PARAMS")
            }
        }
        let calls = await fake.calls
        XCTAssertTrue(calls.isEmpty)
    }

    func testRefusesBadSlotIndexAndNames() async {
        await XCTAssertThrowsAsync(try await self.camera.writeSlot(index: 8, name: nil, writes: []))
        await XCTAssertThrowsAsync(try await self.camera.writeSlot(index: 1, name: "Grün", writes: []))
        await XCTAssertThrowsAsync(try await self.camera.writeSlot(index: 1, name: String(repeating: "a", count: 26), writes: []))
    }

    // MARK: selector probe

    func testProbeReportsRefusalBeyondC7AndPutsTheSelectorBack() async throws {
        let probes = try await camera.probeSelector(values: 7...9)
        XCTAssertEqual(probes.map(\.accepted), [true, false, false])
        let selector = await fake.selector
        XCTAssertEqual(selector, 3)
    }

    private func assertRestoreRefused(_ file: Data, kind: String, line: UInt = #line) async {
        do {
            _ = try await camera.restoreSettingsFile(file)
            XCTFail("expected \(kind)", line: line)
        } catch {
            XCTAssertEqual((error as? BridgeError)?.kind, kind, line: line)
        }
        let operations = await fake.operations()
        XCTAssertFalse(operations.contains(.sendObjectInfo), line: line)
        XCTAssertFalse(operations.contains(.sendObject), line: line)
    }
}

func XCTAssertThrowsAsync<T>(_ expression: @autoclosure () async throws -> T, line: UInt = #line) async {
    do {
        _ = try await expression()
        XCTFail("expected an error", line: line)
    } catch {}
}
