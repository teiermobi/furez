import Foundation
import XCTest
@testable import FujiBridgeCore

final class PTPTests: XCTestCase {
    func testCommandEncodesHeaderAndParametersLittleEndian() {
        let command = PTPCommand(operation: .getDevicePropValue, parameters: [0xD18C], transactionID: 7)
        XCTAssertEqual([UInt8](command.encoded()), [
            0x10, 0x00, 0x00, 0x00,  // length 16
            0x01, 0x00,              // command container
            0x15, 0x10,              // GetDevicePropValue
            0x07, 0x00, 0x00, 0x00,  // transaction 7
            0x8C, 0xD1, 0x00, 0x00,  // property 0xD18C
        ])
    }

    func testCommandWithoutParametersIsTwelveBytes() {
        XCTAssertEqual(PTPCommand(operation: .getDeviceInfo, transactionID: 1).encoded().count, 12)
    }

    func testResponseDecodesCodeTransactionAndParameters() throws {
        let response = try PTPResponse.decode(Data([0x10, 0, 0, 0, 0x03, 0, 0x1C, 0x20, 0x05, 0, 0, 0, 0x2A, 0, 0, 0]))
        XCTAssertEqual(response.code, .invalidDevicePropValue)
        XCTAssertEqual(response.transactionID, 5)
        XCTAssertEqual(response.parameters, [42])
    }

    func testTooShortResponseThrows() {
        XCTAssertThrowsError(try PTPResponse.decode(Data([0x0C, 0, 0, 0, 0x03, 0]))) { error in
            XCTAssertEqual((error as? BridgeError)?.kind, "MALFORMED_DATA")
        }
    }

    func testReaderRefusesToReadPastTheEnd() {
        var reader = ByteReader(Data([0x01, 0x02, 0x03]))
        XCTAssertEqual(try reader.u16(), 0x0201)
        XCTAssertThrowsError(try reader.u16())
    }

    func testArrayWithImpossibleCountThrowsInsteadOfAllocating() {
        var reader = ByteReader(Data([0xFF, 0xFF, 0xFF, 0x7F, 0x01, 0x00]))
        XCTAssertThrowsError(try reader.u16Array())
    }

    func testPTPStringRoundTrip() throws {
        XCTAssertEqual(try PTPString.decode(try PTPString.encode("Kodachrome 64")), "Kodachrome 64")
        XCTAssertEqual(try PTPString.decode(try PTPString.encode("Grün")), "Grün")
    }

    func testEmptyNameUsesFujifilmConvention() throws {
        XCTAssertEqual([UInt8](try PTPString.encode("")), [0x01, 0x00, 0x00])
        XCTAssertEqual(try PTPString.decode(Data([0x01, 0x00, 0x00])), "")
        XCTAssertEqual(try PTPString.decode(Data([0x00])), "")
    }

    func testOverlongStringIsRefused() {
        XCTAssertThrowsError(try PTPString.encode(String(repeating: "x", count: 255)))
    }

    func testDeviceInfoRoundTrip() throws {
        let info = DeviceInfo(standardVersion: 100, vendorExtensionID: 0xE, vendorExtensionVersion: 100,
                              vendorExtensionDescription: "fujifilm.co.jp: 1.0;", functionalMode: 0,
                              operationsSupported: [0x1001, 0x1009], eventsSupported: [0x4002],
                              propertiesSupported: [0xD18C], captureFormats: [], imageFormats: [0x3801],
                              manufacturer: "FUJIFILM", model: "X-E5", deviceVersion: "1.12", serialNumber: "ABC")
        let parsed = try DeviceInfo.parse(info.encoded())
        XCTAssertEqual(parsed, info)
        XCTAssertTrue(parsed.advertises(DevicePropertyCode.fujiSlotSelector))
        XCTAssertFalse(parsed.advertises(PTPOperationCode.sendObject))
    }

    func testTruncatedDeviceInfoThrows() {
        XCTAssertThrowsError(try DeviceInfo.parse(Data([0x64, 0x00, 0x0E])))
    }

    func testUSBModeMapping() {
        XCTAssertTrue(FujiUSBMode(raw: 6).allowsSettingsAccess)
        XCTAssertEqual(FujiUSBMode(raw: 5), .tetherShooting)
        XCTAssertEqual(FujiUSBMode(raw: nil), .unavailable)
        XCTAssertFalse(FujiUSBMode(raw: 99).allowsSettingsAccess)
    }

    func testSlotSettingsCoverExactlyTheStoredBlock() {
        let codes = DevicePropertyCode.fujiSlotSettings.map(\.rawValue)
        XCTAssertEqual(codes.first, 0xD18E)
        XCTAssertEqual(codes.last, 0xD1A4)
        XCTAssertEqual(codes.count, 23)
    }
}
