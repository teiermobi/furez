import XCTest
@testable import FujiBridgeCore

final class MediaHandlesTests: XCTestCase {
    /// The X-E5 in USB-KARTENLESER mode (measured 2026-12-22): 40 files, and ImageCaptureCore's ptpObjectHandle was 0
    /// for every one of them, so a list keyed by it held one file.
    private let card = (670...689).flatMap { ["DCIM/101_FUJI/DSCF0\($0).JPG", "DCIM/101_FUJI/DSCF0\($0).RAF"] }

    func testEveryFileOnTheCardGetsAHandleOfItsOwn() {
        var handles = MediaHandles()
        let given = card.map { handles.handle(for: $0) }
        XCTAssertEqual(Set(given).count, 40)
        XCTAssertFalse(given.contains(0))
        for (path, handle) in zip(card, given) {
            XCTAssertEqual(handles.path(for: handle), path)
        }
    }

    func testAFileKeepsItsHandleWhenTheCardIsListedAgainWithNewFiles() {
        var handles = MediaHandles()
        let first = card.map { handles.handle(for: $0) }
        let newer = ["DCIM/101_FUJI/DSCF0704.JPG", "DCIM/101_FUJI/DSCF0704.RAF"]
        let again = (newer + card).map { handles.handle(for: $0) }
        XCTAssertEqual(Array(again.dropFirst(2)), first)
        XCTAssertTrue(Set(first).isDisjoint(with: again.prefix(2)))
    }

    func testTheSameNameInAnotherFolderIsAnotherFile() {
        var handles = MediaHandles()
        XCTAssertNotEqual(handles.handle(for: "DCIM/100_FUJI/DSCF0001.JPG"), handles.handle(for: "DCIM/101_FUJI/DSCF0001.JPG"))
    }

    func testAHandleNeverGivenOutNamesNoFile() {
        var handles = MediaHandles()
        _ = handles.handle(for: card[0])
        XCTAssertNil(handles.path(for: 0))
        XCTAssertNil(handles.path(for: 99))
    }
}
