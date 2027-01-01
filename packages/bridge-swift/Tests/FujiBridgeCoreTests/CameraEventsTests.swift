import Foundation
import XCTest
@testable import FujiBridgeCore

final class CameraEventsTests: XCTestCase {
    private func numbers(_ hex: String) -> [UInt32: UInt32] {
        let digits = Array(hex.filter { $0 != " " })
        return CameraEvents.numbers(in: Data(stride(from: 0, to: digits.count, by: 2).map { UInt8(String(digits[$0...($0 + 1)]), radix: 16)! }))
    }

    /// Answers of the PTP part of an X-E5 1.12.
    func testReadsTheListsOfAnXE5() {
        XCTAssertEqual(numbers("0300 00df12000000 20d201000000 41df02000000"), [0xDF00: 18, 0xD220: 1, 0xDF41: 2])
        XCTAssertEqual(numbers("0000"), [:])
        XCTAssertEqual(numbers("0100 2fd2 01 0000"), [:], "a text, and an empty one")
    }

    func testATextDoesNotShiftWhatComesAfterIt() {
        XCTAssertEqual(numbers("0300 2fd2 03 410042000000 b7d2 00 00df14000000"), [0xDF00: 20])
        XCTAssertEqual(numbers("0400 00df12000000 2fd2 01 0000 20d201000000 41df02000000"), [0xDF00: 18, 0xD220: 1, 0xDF41: 2])
    }

    func testAListThatEndsTooEarlyIsReadAsFarAsItGoes() {
        XCTAssertEqual(numbers("0300 00df12000000 20d20100"), [0xDF00: 18])
        XCTAssertEqual(numbers("0200 2fd2 09 4100"), [:])
        XCTAssertEqual(numbers(""), [:])
    }
}
