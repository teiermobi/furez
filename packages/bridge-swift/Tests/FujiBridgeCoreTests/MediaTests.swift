import Foundation
import XCTest
@testable import FujiBridgeCore

/// A card with two files, a RAW+JPEG pair, in memory.
actor FakeMedia: MediaSource {
    var contents: [UInt32: Data] = [
        7: Data("RAW-BYTES-0123456789".utf8),
        8: Data("JPEG-BYTES".utf8),
    ]
    private(set) var downloads: [(UInt32, URL, String)] = []

    func files() async throws -> [MediaFile] {
        [
            MediaFile(handle: 7, name: "DSCF0001.RAF", uti: "com.fuji.raw-image", size: 20, created: "2026-12-10T09:30:00Z",
                      width: 7728, height: 5152, raw: true),
            MediaFile(handle: 8, name: "DSCF0001.JPG", uti: "public.jpeg", size: 10, created: "2026-12-10T09:30:00Z",
                      width: 7728, height: 5152, raw: false),
        ]
    }

    func thumbnail(handle: UInt32, maxPixels: Int?) async throws -> Data {
        guard contents[handle] != nil else { throw BridgeError.mediaNotFound(handle: handle) }
        return Data([0xFF, 0xD8, 0xFF, 0xD9])
    }

    func read(handle: UInt32, offset: Int64, length: Int) async throws -> Data {
        guard let data = contents[handle] else { throw BridgeError.mediaNotFound(handle: handle) }
        let start = min(Int(offset), data.count)
        return data.subdata(in: start..<min(data.count, start + length))
    }

    func download(handle: UInt32, to directory: URL, as name: String) async throws -> String {
        downloads.append((handle, directory, name))
        return name
    }
}

final class MediaTests: XCTestCase {
    private func call(_ camera: FujiCamera?, _ json: String) async throws -> [String: Any] {
        let service = BridgeService(provider: FixedProvider(camera: camera), version: "test", cameraWait: .zero)
        let reply = await service.handle(Data(json.utf8))
        let line = try XCTUnwrap(reply)
        return try XCTUnwrap(JSONSerialization.jsonObject(with: line) as? [String: Any])
    }

    private func kind(_ response: [String: Any]) -> String? {
        ((response["error"] as? [String: Any])?["data"] as? [String: Any])?["kind"] as? String
    }

    private func camera(_ media: FakeMedia = FakeMedia()) -> FujiCamera {
        FujiCamera(transport: FakeCamera(settingsFile: Fixtures.settingsFile()), media: media)
    }

    func testListsTheCard() async throws {
        let response = try await call(camera(), #"{"jsonrpc":"2.0","id":1,"method":"media.list"}"#)
        let files = try XCTUnwrap((response["result"] as? [String: Any])?["files"] as? [[String: Any]])
        XCTAssertEqual(files.map { $0["name"] as? String }, ["DSCF0001.RAF", "DSCF0001.JPG"])
        XCTAssertEqual(files.first?["handle"] as? Int, 7)
        XCTAssertEqual(files.first?["raw"] as? Bool, true)
    }

    func testWithoutACatalogTheCardIsUnavailable() async throws {
        let plain = FujiCamera(transport: FakeCamera(settingsFile: Fixtures.settingsFile()))
        let response = try await call(plain, #"{"jsonrpc":"2.0","id":2,"method":"media.list"}"#)
        XCTAssertEqual(kind(response), "MEDIA_UNAVAILABLE")
    }

    func testReadsAPartOfAFile() async throws {
        let response = try await call(camera(), #"{"jsonrpc":"2.0","id":3,"method":"media.read","params":{"handle":7,"offset":4,"length":5}}"#)
        let result = try XCTUnwrap(response["result"] as? [String: Any])
        let data = try XCTUnwrap(Data(base64Encoded: try XCTUnwrap(result["base64"] as? String)))
        XCTAssertEqual(String(decoding: data, as: UTF8.self), "BYTES")
        XCTAssertEqual(result["length"] as? Int, 5)
    }

    func testRefusesReadsTooLargeOrNegative() async throws {
        let tooLarge = try await call(camera(), #"{"jsonrpc":"2.0","id":4,"method":"media.read","params":{"handle":7,"offset":0,"length":\#(MediaLimits.maxRead + 1)}}"#)
        XCTAssertEqual(kind(tooLarge), "INVALID_PARAMS")
        let negative = try await call(camera(), #"{"jsonrpc":"2.0","id":5,"method":"media.read","params":{"handle":7,"offset":-1,"length":4}}"#)
        XCTAssertEqual(kind(negative), "INVALID_PARAMS")
    }

    func testUnknownHandle() async throws {
        let response = try await call(camera(), #"{"jsonrpc":"2.0","id":6,"method":"media.thumbnail","params":{"handle":99}}"#)
        XCTAssertEqual(kind(response), "MEDIA_NOT_FOUND")
    }

    func testDownloadsOnlyUnderAPlainNameIntoAnExistingFolder() async throws {
        let media = FakeMedia()
        let folder = FileManager.default.temporaryDirectory.path
        for name in ["../x.jpg", "a/b.jpg", ".hidden", ""] {
            let response = try await call(camera(media), #"{"jsonrpc":"2.0","id":7,"method":"media.download","params":{"handle":8,"directory":"\#(folder)","name":"\#(name)"}}"#)
            XCTAssertEqual(kind(response), "INVALID_PARAMS", name)
        }
        let relative = try await call(camera(media), #"{"jsonrpc":"2.0","id":8,"method":"media.download","params":{"handle":8,"directory":"tmp","name":"a.jpg"}}"#)
        XCTAssertEqual(kind(relative), "INVALID_PARAMS")
        let missing = try await call(camera(media), #"{"jsonrpc":"2.0","id":9,"method":"media.download","params":{"handle":8,"directory":"/nicht/da","name":"a.jpg"}}"#)
        XCTAssertEqual(kind(missing), "INVALID_PARAMS")
        let downloads = await media.downloads
        XCTAssertTrue(downloads.isEmpty)

        let response = try await call(camera(media), #"{"jsonrpc":"2.0","id":10,"method":"media.download","params":{"handle":8,"directory":"\#(folder)","name":"DSCF0001.JPG"}}"#)
        XCTAssertEqual((response["result"] as? [String: Any])?["name"] as? String, "DSCF0001.JPG")
        let saved = await media.downloads
        XCTAssertEqual(saved.count, 1)
    }

    func testThumbnailSizeIsBounded() async throws {
        let response = try await call(camera(), #"{"jsonrpc":"2.0","id":11,"method":"media.thumbnail","params":{"handle":8,"maxPixels":0}}"#)
        XCTAssertEqual(kind(response), "INVALID_PARAMS")
        let fine = try await call(camera(), #"{"jsonrpc":"2.0","id":12,"method":"media.thumbnail","params":{"handle":8,"maxPixels":1600}}"#)
        XCTAssertEqual((fine["result"] as? [String: Any])?["length"] as? Int, 4)
    }
}
