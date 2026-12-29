import XCTest
@testable import FujiBridgeCore

final class DevicePropDescTests: XCTestCase {
    func testReadsAnEnumeratedU16Property() throws {
        let description = DevicePropDesc(code: 0xD16E, dataType: 0x0004, writable: true, factoryDefault: 1, current: 6,
                                         form: .enumeration([1, 5, 6, 8]))
        XCTAssertEqual(try DevicePropDesc.parse(description.encoded()), description)
    }

    func testReadsSignedValuesAndRanges() throws {
        let description = DevicePropDesc(code: 0xD19D, dataType: 0x0003, writable: false, factoryDefault: 0, current: -20,
                                         form: .range(min: -40, max: 80, step: 10))
        let parsed = try DevicePropDesc.parse(description.encoded())
        XCTAssertEqual(parsed, description)
        XCTAssertFalse(parsed.writable)
    }

    func testReadsAPropertyWithoutForm() throws {
        let description = DevicePropDesc(code: 0xD16E, dataType: 0x0002, writable: false, factoryDefault: 0, current: 6, form: .none)
        XCTAssertEqual(try DevicePropDesc.parse(description.encoded()), description)
    }

    func testRefusesStringsAndShortData() {
        var writer = ByteWriter()
        writer.u16(0xD18D)
        writer.u16(0xFFFF)
        XCTAssertThrowsError(try DevicePropDesc.parse(writer.data))
        let description = DevicePropDesc(code: 0xD16E, dataType: 0x0004, writable: true, factoryDefault: 1, current: 6,
                                         form: .enumeration([1, 5, 6]))
        XCTAssertThrowsError(try DevicePropDesc.parse(description.encoded().dropLast()))
    }

    func testTheUSBModeProbeOnlyReads() async throws {
        let fake = FakeCamera(settingsFile: Fixtures.settingsFile())
        let description = DevicePropDesc(code: 0xD16E, dataType: 0x0004, writable: true, factoryDefault: 6, current: 6,
                                         form: .enumeration([5, 6, 8]))
        await fake.configure { $0.usbModeDescription = description }
        let probe = try await FujiCamera(transport: fake).describeProperty()
        XCTAssertEqual(probe.description, description)
        XCTAssertTrue(probe.advertised)
        let operations = await fake.operations()
        XCTAssertFalse(operations.contains(.setDevicePropValue))
        XCTAssertFalse(operations.contains(.sendObject))
    }

    func testABodyWithoutDescriptionsSaysSo() async throws {
        let probe = try await FujiCamera(transport: FakeCamera(settingsFile: Fixtures.settingsFile())).describeProperty()
        XCTAssertNil(probe.description)
        XCTAssertEqual(probe.response, PTPResponseCode.operationNotSupported.description)
    }
}
