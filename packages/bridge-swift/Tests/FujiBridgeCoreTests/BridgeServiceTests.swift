import Foundation
import XCTest
@testable import FujiBridgeCore

final class BridgeServiceTests: XCTestCase {
    private func service(camera: FujiCamera?) -> BridgeService {
        BridgeService(provider: FixedProvider(camera: camera), version: "test", cameraWait: .zero)
    }

    private func call(_ service: BridgeService, _ json: String) async throws -> [String: Any] {
        let line = await service.handle(Data(json.utf8))
        let response = try XCTUnwrap(line)
        return try XCTUnwrap(JSONSerialization.jsonObject(with: response) as? [String: Any])
    }

    private func errorKind(_ response: [String: Any]) -> String? {
        ((response["error"] as? [String: Any])?["data"] as? [String: Any])?["kind"] as? String
    }

    func testHello() async throws {
        let response = try await call(service(camera: nil), #"{"jsonrpc":"2.0","id":1,"method":"bridge.hello"}"#)
        let result = try XCTUnwrap(response["result"] as? [String: Any])
        XCTAssertEqual(response["id"] as? Int, 1)
        XCTAssertEqual(result["protocolVersion"] as? Int, 1)
        XCTAssertEqual(result["name"] as? String, "fuji-bridge")
    }

    func testStringIDsAreEchoed() async throws {
        let response = try await call(service(camera: nil), #"{"jsonrpc":"2.0","id":"a-7","method":"bridge.hello"}"#)
        XCTAssertEqual(response["id"] as? String, "a-7")
    }

    func testStatusWithoutCameraIsNotAnError() async throws {
        let response = try await call(service(camera: nil), #"{"jsonrpc":"2.0","id":2,"method":"camera.status"}"#)
        let result = try XCTUnwrap(response["result"] as? [String: Any])
        XCTAssertEqual(result["connected"] as? Bool, false)
    }

    func testStatusCarriesTheLensNameButNotItsSerial() async throws {
        let fake = FakeCamera(settingsFile: Fixtures.settingsFile())
        let data = try PTPString.encode("LX901A,XF23mmF2.8 R WR,98765432")
        await fake.configure { $0.advertisesLens = true; $0.lensData = data }
        let reply = await service(camera: FujiCamera(transport: fake)).handle(Data(#"{"jsonrpc":"2.0","id":9,"method":"camera.status"}"#.utf8))
        let line = try XCTUnwrap(reply)
        XCTAssertFalse(String(decoding: line, as: UTF8.self).contains("98765432"))
        let response = try XCTUnwrap(JSONSerialization.jsonObject(with: line) as? [String: Any])
        let camera = try XCTUnwrap((response["result"] as? [String: Any])?["camera"] as? [String: Any])
        XCTAssertEqual(camera["lens"] as? String, "XF23mmF2.8 R WR")
        XCTAssertEqual(camera["advertisedLensProperties"] as? [String], ["0xD36D"])
    }

    func testReadSlotsWithoutCameraFailsWithNoCamera() async throws {
        let response = try await call(service(camera: nil), #"{"jsonrpc":"2.0","id":3,"method":"camera.readSlots"}"#)
        XCTAssertEqual(errorKind(response), "NO_CAMERA")
        XCTAssertEqual((response["error"] as? [String: Any])?["code"] as? Int, RPCErrorCode.bridgeError)
    }

    func testReadSlotsReturnsRawValues() async throws {
        let camera = FujiCamera(transport: FakeCamera(settingsFile: Fixtures.settingsFile()))
        let response = try await call(service(camera: camera), #"{"jsonrpc":"2.0","id":4,"method":"camera.readSlots","params":{"settleMs":0}}"#)
        let slots = try XCTUnwrap((response["result"] as? [String: Any])?["slots"] as? [[String: Any]])
        XCTAssertEqual(slots.count, 7)
        XCTAssertEqual((slots[0]["values"] as? [String: Int])?["0xD192"], 100 + 0x92)
    }

    func testReadSettingsFileReturnsBase64AndHash() async throws {
        let camera = FujiCamera(transport: FakeCamera(settingsFile: Fixtures.settingsFile()))
        let response = try await call(service(camera: camera), #"{"jsonrpc":"2.0","id":5,"method":"camera.readSettingsFile"}"#)
        let result = try XCTUnwrap(response["result"] as? [String: Any])
        let data = try XCTUnwrap(Data(base64Encoded: try XCTUnwrap(result["base64"] as? String)))
        XCTAssertEqual(data, Fixtures.settingsFile())
        XCTAssertEqual(result["model"] as? String, "X-E5")
        XCTAssertEqual((result["sha256"] as? String)?.count, 64)
    }

    func testRestoreRequiresExplicitConfirmation() async throws {
        let fake = FakeCamera(settingsFile: Fixtures.settingsFile())
        let base64 = Fixtures.settingsFile().base64EncodedString()
        let response = try await call(service(camera: FujiCamera(transport: fake)),
                                      #"{"jsonrpc":"2.0","id":6,"method":"camera.restoreSettingsFile","params":{"base64":"\#(base64)","confirm":false}}"#)
        XCTAssertEqual(errorKind(response), "INVALID_PARAMS")
        XCTAssertEqual((response["error"] as? [String: Any])?["code"] as? Int, RPCErrorCode.invalidParams)
        let calls = await fake.calls
        XCTAssertTrue(calls.isEmpty)
    }

    func testRestoreRoundTrip() async throws {
        let fake = FakeCamera(settingsFile: Fixtures.settingsFile())
        var file = Fixtures.settingsFile()
        file[34760] = 3
        let response = try await call(service(camera: FujiCamera(transport: fake)),
                                      #"{"jsonrpc":"2.0","id":7,"method":"camera.restoreSettingsFile","params":{"base64":"\#(file.base64EncodedString())","confirm":true}}"#)
        let result = try XCTUnwrap(response["result"] as? [String: Any])
        XCTAssertEqual(result["differingOffsets"] as? [Int], [])
    }

    func testOfferTakesPartsOfAnUpdateOnly() async throws {
        let fake = FakeCamera(settingsFile: Fixtures.settingsFile())
        let service = service(camera: FujiCamera(transport: fake))
        func offer(_ file: Data, confirm: Bool) async throws -> [String: Any] {
            try await call(service, #"{"jsonrpc":"2.0","id":9,"method":"camera.offerSettingsFile","params":{"base64":"\#(file.base64EncodedString())","confirm":\#(confirm)}}"#)
        }
        let hasty = try await offer(Fixtures.updatePart(), confirm: false)
        XCTAssertEqual(errorKind(hasty), "INVALID_PARAMS")
        let settings = try await offer(Fixtures.settingsFile(), confirm: true)
        XCTAssertEqual(errorKind(settings), "INVALID_PARAMS")
        let calls = await fake.calls
        XCTAssertTrue(calls.isEmpty)
        let part = try await offer(Fixtures.updatePart(), confirm: true)
        XCTAssertEqual((part["result"] as? [String: Any])?["taken"] as? Bool, false)
    }

    func testUnknownMethod() async throws {
        let response = try await call(service(camera: nil), #"{"jsonrpc":"2.0","id":8,"method":"camera.selfDestruct"}"#)
        XCTAssertEqual((response["error"] as? [String: Any])?["code"] as? Int, RPCErrorCode.methodNotFound)
    }

    func testParseError() async throws {
        let response = try await call(service(camera: nil), "{nope")
        XCTAssertEqual((response["error"] as? [String: Any])?["code"] as? Int, RPCErrorCode.parseError)
    }

    func testNotificationGetsNoResponse() async {
        let response = await service(camera: nil).handle(Data(#"{"jsonrpc":"2.0","method":"bridge.hello"}"#.utf8))
        XCTAssertNil(response)
    }

    func testNotificationEncoding() throws {
        let line = BridgeService.notification(method: "camera.attached", params: ["name": "X-E5"])
        XCTAssertEqual(String(decoding: line, as: UTF8.self), #"{"jsonrpc":"2.0","method":"camera.attached","params":{"name":"X-E5"}}"#)
    }
}
