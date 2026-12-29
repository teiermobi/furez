import Foundation
import XCTest
@testable import FujiBridgeCore

final class PhotoSessionTests: XCTestCase {
    private static let id = "11111111-2222-4333-8444-555555555555"

    private struct Setup {
        var session: PhotoSession
        var camera: FakePhotoCamera
        var bluetooth: FakeBluetoothCamera
        var notes: Notes
        var stages: Notes
        var progress: Notes
    }

    final class Notes: @unchecked Sendable {
        private let lock = NSLock()
        private var lines: [String] = []
        var all: [String] { lock.withLock { lines } }
        func add(_ line: String) { lock.withLock { lines.append(line) } }
    }

    /// Two pictures and a film; the newest has the highest number. Large enough for several pieces.
    private static let files: [UInt32: FakePhotoCamera.File] = [
        3: .init(name: "DSCF0001.JPG", data: Exif.head(taken: "2026:12:24 18:30:00") + Data(repeating: 7, count: 2_500_000)),
        5: .init(name: "DSCF0002.RAF", data: Data("FUJIFILMCCD-RAW ".utf8) + Exif.head(taken: "2026:12:25 09:00:05", bigEndian: true)),
        9: .init(name: "DSCF0003.MOV", data: Data(repeating: 1, count: 900), date: "20261226T120000"),
    ]

    private func setup(known: Bool = true, files: [UInt32: FakePhotoCamera.File] = PhotoSessionTests.files) async -> Setup {
        let bluetooth = FakeBluetoothCamera(file: Data())
        if known { await bluetooth.configure { $0.remembered = Self.id } }
        let camera = FakePhotoCamera()
        await camera.configure { $0.files = files }
        var link = BluetoothSession.Timing()
        (link.answer, link.settle, link.retry, link.pause) = (.milliseconds(20), .zero, .milliseconds(1), .zero)
        var timing = PhotoSession.Timing()
        (timing.launch, timing.launchRetry, timing.reach) = (.milliseconds(50), .milliseconds(1), .milliseconds(200))
        (timing.retry, timing.settle, timing.busy, timing.look) = (.milliseconds(1), .zero, .milliseconds(1), .milliseconds(1))
        (timing.permission, timing.permit, timing.idle) = (.milliseconds(200), .milliseconds(200), .seconds(60))
        timing.answer = .milliseconds(20)
        let (notes, stages, progress) = (Notes(), Notes(), Notes())
        let session = PhotoSession(
            bluetooth: BluetoothSession(radio: FakeRadio(camera: bluetooth), timing: link, note: { notes.add($0) }),
            access: camera, timing: timing, note: { notes.add($0) }, onStage: { stages.add($0.rawValue) },
            onProgress: { progress.add("\($0.handle) \($0.received)/\($0.size)") }
        )
        return Setup(session: session, camera: camera, bluetooth: bluetooth, notes: notes, stages: stages, progress: progress)
    }

    private func assertFails(
        _ expected: BridgeError, file: StaticString = #filePath, line: UInt = #line, _ work: () async throws -> some Any
    ) async {
        do {
            _ = try await work()
            XCTFail("nothing thrown", file: file, line: line)
        } catch {
            XCTAssertEqual(error as? BridgeError, expected, file: file, line: line)
        }
    }

    private func folder() throws -> URL {
        let folder = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString, isDirectory: true)
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        addTeardownBlock { try? FileManager.default.removeItem(at: folder) }
        return folder
    }

    // MARK: - Opening

    func testOpensTheWayStepByStep() async throws {
        let it = await setup()
        let total = try await it.session.open()
        XCTAssertEqual(total, 3)
        XCTAssertEqual(it.stages.all, ["bluetooth", "network", "camera", "open"])
        let (joined, raw, failure, values) = (await it.camera.joined, await it.bluetooth.rawOverNetwork, await it.camera.failure, await it.camera.values)
        XCTAssertEqual(joined, [CameraNetwork(name: "FAKE-NETWORK", passphrase: "not-a-real-passphrase")])
        XCTAssertEqual(raw, 1)
        XCTAssertNil(failure)
        XCTAssertEqual(values[0xDF01], 20)
        XCTAssertEqual(values[0xD226], 2, "originals, not small copies")
        XCTAssertEqual(values[0xD227], 1)
        let launches = await it.bluetooth.log.filter { $0.hasPrefix("launch") }
        XCTAssertEqual(launches, ["launch 0300"])
    }

    func testTheGreetingNamesThisApp() async throws {
        let it = await setup()
        _ = try await it.session.open()
        let greeting = await it.camera.greeting
        XCTAssertEqual(greeting.count, 82)
        XCTAssertEqual(greeting.prefix(28).hexString, "520000000100000" + "0f2e4538fada5485d87b27f0bd3d5ded0" + "0200a8c0")
        XCTAssertEqual(String(decoding: greeting.dropFirst(28).filter { $0 != 0 }, as: UTF8.self), "FUREZ")
    }

    func testNeverNotesNameOrPassphrase() async throws {
        let it = await setup()
        _ = try await it.session.open()
        _ = try await it.session.files(from: 0, count: 3)
        await it.session.close()
        let text = it.notes.all.joined(separator: "\n") + "\(CameraNetwork(name: "FAKE-NETWORK", passphrase: "not-a-real-passphrase"))"
        for secret in ["FAKE-NETWORK", "not-a-real", "DSCF"] { XCTAssertFalse(text.contains(secret), text) }
    }

    func testAnUnknownCameraHasToBePairedFirst() async throws {
        let it = await setup(known: false)
        await assertFails(.notPaired) { try await it.session.open() }
        XCTAssertEqual(it.stages.all, ["bluetooth", "closed"])
    }

    func testKeepsAskingWhileTheCameraIsBusyAndGivesUp() async throws {
        let it = await setup()
        await it.bluetooth.configure { $0.networkReports = [[0x8000], [0x8000], [0x8002, 0x8001]] }
        _ = try await it.session.open()
        await it.session.close()
        await it.bluetooth.configure { $0.networkReports = [[0x8000]] }
        await assertFails(.networkBusy) { try await it.session.open() }
        let stage = await it.session.currentStage
        XCTAssertEqual(stage, .closed)
    }

    func testACameraWithoutRawSwitchStillOpens() async throws {
        let it = await setup()
        await it.bluetooth.configure { $0.refusesRaw = true }
        _ = try await it.session.open()
        await it.session.close()
        await it.bluetooth.configure { $0.missing = [.rawOverNetwork] }
        _ = try await it.session.open()
    }

    func testWaitsForOKOnTheCamera() async throws {
        let it = await setup()
        await it.camera.configure { $0.looksBeforeOK = 3 }
        _ = try await it.session.open()
        XCTAssertEqual(it.stages.all, ["bluetooth", "network", "camera", "confirm", "open"])
        await it.session.close()
        await it.camera.configure { $0.looksBeforeOK = .max }
        await assertFails(.photosNotAllowed) { try await it.session.open() }
        let left = await it.camera.left
        XCTAssertEqual(left, 2, "back to the usual network both times")
    }

    func testTriesAgainUntilTheCameraAnswersOnItsNetwork() async throws {
        let it = await setup()
        await it.camera.configure {
            $0.unreachable = 3
            $0.refusesGreetings = 2
            $0.busyAnswers = 2
            $0.emptyLists = 2
        }
        let total = try await it.session.open()
        let sockets = await it.camera.sockets
        XCTAssertEqual(total, 3)
        XCTAssertEqual(sockets, 4)
    }

    func testWaitsWhileTheSystemAsksForPermission() async throws {
        let it = await setup()
        await it.camera.configure { $0.notPermitted = 3 }
        _ = try await it.session.open()
        XCTAssertEqual(it.stages.all, ["bluetooth", "network", "permit", "camera", "open"])
        await it.session.close()
        await it.camera.configure { $0.notPermitted = .max }
        await assertFails(.localNetworkDenied) { try await it.session.open() }
    }

    func testLeavesTheNetworkWhenTheCameraNeverAnswers() async throws {
        let it = await setup()
        await it.camera.configure { $0.unreachable = .max }
        await assertFails(.networkJoinFailed("Die Kamera antwortet dort nicht")) { try await it.session.open() }
        let left = await it.camera.left
        XCTAssertEqual(left, 1)
    }

    func testANetworkThatCannotBeJoined() async throws {
        let it = await setup()
        await it.camera.configure { $0.refusesJoin = true }
        await assertFails(.networkJoinFailed("macOS findet es nicht")) { try await it.session.open() }
        XCTAssertEqual(it.stages.all.last, "closed")
    }

    func testANewerKindOfTransferIsLeftAlone() async throws {
        let it = await setup()
        await it.camera.configure { $0.version = 4 }
        await assertFails(.networkJoinFailed("Diese Kamera verlangt eine neuere Art der Übertragung (4)")) { try await it.session.open() }
    }

    func testFallsBackToTheGeneralList() async throws {
        let it = await setup()
        await it.camera.configure {
            $0.hasList = false
            $0.listsNewestFirst = false
        }
        let total = try await it.session.open()
        let first = try await it.session.files(from: 0, count: 1).files.first?.name
        XCTAssertEqual(total, 3)
        XCTAssertEqual(first, "DSCF0003.MOV")
    }

    func testClosesOnceAndOpensAgain() async throws {
        let it = await setup()
        _ = try await it.session.open()
        await it.session.close()
        await it.session.close()
        let (left, values) = (await it.camera.left, await it.camera.values)
        XCTAssertEqual(left, 1)
        XCTAssertEqual(values[0xD226], 0)
        XCTAssertEqual(values[0xD227], 0)
        await assertFails(.photosLost) { try await it.session.files(from: 0, count: 1) }
        _ = try await it.session.open()
        let opens = await it.bluetooth.opens
        XCTAssertEqual(opens, 1, "Bluetooth stayed connected")
    }

    // MARK: - Pictures

    func testListsPagesNewestFirst() async throws {
        let it = await setup()
        _ = try await it.session.open()
        let first = try await it.session.files(from: 0, count: 2)
        let rest = try await it.session.files(from: 2, count: 2)
        XCTAssertEqual(first.total, 3)
        XCTAssertEqual(first.files.map(\.name), ["DSCF0003.MOV", "DSCF0002.RAF"])
        XCTAssertEqual(rest.files.map(\.name), ["DSCF0001.JPG"])
        XCTAssertEqual(rest.files.first?.size, 2_500_000 + Int64(Exif.head(taken: "2026:12:24 18:30:00").count))
        XCTAssertEqual(rest.files.first?.width, 7728)
        XCTAssertEqual(first.files.map(\.raw), [false, true])
    }

    func testReadsTheDateFromThePictureWhenTheCameraDoesNotSay() async throws {
        let it = await setup()
        _ = try await it.session.open()
        let files = try await it.session.files(from: 0, count: 3).files
        let clock = DateFormatter()
        clock.locale = Locale(identifier: "en_US_POSIX")
        clock.dateFormat = "yyyy-MM-dd HH:mm:ss"
        let dates = files.map { $0.created.flatMap { ISO8601DateFormatter().date(from: $0) }.map(clock.string) }
        XCTAssertEqual(dates, ["2026-12-26 12:00:00", "2026-12-25 09:00:05", "2026-12-24 18:30:00"])
    }

    func testAFileThatIsGoneIsLeftOut() async throws {
        let it = await setup()
        _ = try await it.session.open()
        await it.camera.configure { $0.files[5] = nil }
        let page = try await it.session.files(from: 0, count: 3)
        XCTAssertEqual(page.files.map(\.handle), [9, 3])
        await assertFails(.mediaNotFound(handle: 5)) { try await it.session.read(handle: 5, offset: 0, length: 10) }
        let stage = await it.session.currentStage
        XCTAssertEqual(stage, .open)
    }

    func testAsksAboutAFileBeforeItTakesAnythingFromIt() async throws {
        let it = await setup()
        _ = try await it.session.open()
        _ = try await it.session.files(from: 0, count: 3)
        let thumb = try await it.session.thumbnail(handle: 5)
        let part = try await it.session.read(handle: 9, offset: 890, length: 100)
        let failure = await it.camera.failure
        XCTAssertEqual(thumb, Data([0xFF, 0xD8, 0xFF, 0xD9]))
        XCTAssertNil(failure ?? (part.count == 10 ? nil : "\(part.count) bytes"))
    }

    func testThumbnailsWhileAFileIsCopied() async throws {
        let it = await setup()
        _ = try await it.session.open()
        _ = try await it.session.files(from: 0, count: 3)
        let (folder, session) = (try folder(), it.session)
        try await withThrowingTaskGroup(of: Void.self) { group in
            group.addTask { _ = try await session.download(handle: 3, to: folder, as: "a.JPG") }
            for handle in [UInt32](repeating: 5, count: 8) + [9, 5, 9] {
                group.addTask { _ = try await session.thumbnail(handle: handle) }
            }
            try await group.waitForAll()
        }
        XCTAssertEqual(try Data(contentsOf: folder.appendingPathComponent("a.JPG")), Self.files[3]?.data)
        let (failure, questions) = (await it.camera.failure, await it.camera.questions)
        XCTAssertNil(failure)
        for (index, question) in questions.enumerated() where question.hasPrefix("100A ") {
            XCTAssertEqual(questions[index - 1], "1008 " + question.dropFirst(5), "asked about right before")
        }
    }

    /// An X-E5 1.12 fell silent for good when small copies of other pictures came between the pieces of a file.
    func testNothingComesBetweenThePiecesOfAFile() async throws {
        let it = await setup()
        _ = try await it.session.open()
        _ = try await it.session.files(from: 0, count: 3)
        await it.camera.configure { $0.section = 1_048_544 }
        let (folder, session) = (try folder(), it.session)
        try await withThrowingTaskGroup(of: Void.self) { group in
            for round in 0..<3 {
                group.addTask { _ = try await session.thumbnail(handle: 9) }
                group.addTask { _ = try await session.download(handle: 3, to: folder, as: "\(round).JPG") }
                group.addTask { _ = try await session.preview(handle: 5) }
                group.addTask { _ = try await session.read(handle: 9, offset: 0, length: 400) }
            }
            try await group.waitForAll()
        }
        let questions = await it.camera.questions
        let starts = questions.indices.filter { questions[$0] == "101B 3 0 FFFE0" }.suffix(3)
        XCTAssertEqual(starts.count, 3)
        for start in starts {
            XCTAssertEqual(questions[(start - 2)..<start], ["1008 3", "1015 D235"])
            XCTAssertEqual(questions[start...].prefix(3).filter { $0.hasPrefix("101B 3 ") }.count, 3)
        }
    }

    func testTheLogNamesTheQuestionThatStayedUnanswered() async throws {
        let it = await setup()
        _ = try await it.session.open()
        await it.camera.configure { $0.silentAt = "100A" }
        await assertFails(.photosLost) { try await it.session.thumbnail(handle: 9) }
        let line = try XCTUnwrap(it.notes.all.first { $0.hasPrefix("Photos: last questions") })
        XCTAssertNotNil(line.range(of: #"0x1016\(D227\) \d+ ms, 0x1008 \d+ ms, 0x100A unanswered \d+ ms$"#, options: .regularExpression), line)
    }

    func testASmallCopyForTheScreenAndTheOriginalAfterIt() async throws {
        let it = await setup()
        _ = try await it.session.open()
        _ = try await it.session.files(from: 0, count: 3)
        let (folder, session) = (try folder(), it.session)
        async let copied = session.download(handle: 3, to: folder, as: "a.JPG")
        async let small = session.preview(handle: 3)
        let (_, preview) = try await (copied, small)
        XCTAssertEqual(preview.count, 1_300_002)
        XCTAssertEqual(try Data(contentsOf: folder.appendingPathComponent("a.JPG")), Self.files[3]?.data)
        await it.camera.configure { $0.files[3]?.small = Data([0xFF, 0xD8]) + Data(count: 510) }
        let even = try await it.session.preview(handle: 3)
        XCTAssertEqual(even.count, 512)
        await it.camera.configure { $0.files[3]?.small = Data([0xFF, 0xD8]) + Data(count: 700) + Data([0xFF, 0xD9]) }
        let before = await it.camera.pieces
        _ = try await it.session.preview(handle: 3)
        let pieces = await it.camera.pieces - before
        XCTAssertEqual(pieces, 1, "the picture says itself where it ends")
        await it.camera.configure { $0.refusesSmallCopies = true }
        await assertFails(.ptp(operation: .setDevicePropValue, response: .devicePropNotSupported)) { try await session.preview(handle: 3) }
        let (stage, failure) = (await it.session.currentStage, await it.camera.failure)
        XCTAssertEqual(stage, .open)
        XCTAssertNil(failure)
    }

    func testCopiesAWholeFile() async throws {
        let it = await setup()
        _ = try await it.session.open()
        _ = try await it.session.files(from: 0, count: 3)
        await it.camera.configure { $0.section = 1_048_544 }
        let folder = try folder()
        let name = try await it.session.download(handle: 3, to: folder, as: "Bild.JPG")
        let copy = try Data(contentsOf: folder.appendingPathComponent("Bild.JPG"))
        XCTAssertEqual(name, "Bild.JPG")
        XCTAssertEqual(copy, Self.files[3]?.data)
        XCTAssertEqual(try FileManager.default.contentsOfDirectory(atPath: folder.path), ["Bild.JPG"])
        let steps = it.progress.all.compactMap { $0.split(separator: "/").first?.split(separator: " ").last.flatMap { Int($0) } }
        XCTAssertEqual(steps, steps.sorted())
        XCTAssertEqual(Set(steps).count, 5, "it moves within a piece as well")
        XCTAssertEqual(it.progress.all.last, "3 \(copy.count)/\(copy.count)")
        let asked = await it.camera.questions.suffix(5)
        XCTAssertEqual(Array(asked), ["1008 3", "1015 D235", "101B 3 0 FFFE0", "101B 3 FFFE0 FFFE0",
                                      "101B 3 1FFFC0 \(String(copy.count - 0x1FFFC0, radix: 16, uppercase: true))"])
        await assertFails(.invalidParams("Es gibt schon eine Datei mit diesem Namen")) {
            try await it.session.download(handle: 3, to: folder, as: "Bild.JPG")
        }
    }

    /// An X-E5 1.12 ended a RAW after 12,582,880 of 45,891,952 bytes: the next question began before that place again.
    func testGoesOnWhereASectionEnds() async throws {
        let it = await setup()
        await it.camera.configure { ($0.section, $0.tellsSection) = (1_048_544, false) }
        _ = try await it.session.open()
        _ = try await it.session.files(from: 0, count: 3)
        let folder = try folder()
        _ = try await it.session.download(handle: 3, to: folder, as: "a.JPG")
        XCTAssertEqual(try Data(contentsOf: folder.appendingPathComponent("a.JPG")), Self.files[3]?.data)
        for start in [1_048_000, 1_048_543, 1_048_544, 1_048_545] {
            let part = try await it.session.read(handle: 3, offset: Int64(start), length: 1_200_000)
            XCTAssertEqual(part, Self.files[3].map { Data($0.data.dropFirst(start).prefix(1_200_000)) }, "from \(start)")
        }
    }

    func testPutsShortPiecesTogether() async throws {
        let it = await setup()
        _ = try await it.session.open()
        _ = try await it.session.files(from: 0, count: 3)
        await it.camera.configure { $0.largestPiece = 300_001 }
        let folder = try folder()
        _ = try await it.session.download(handle: 3, to: folder, as: "a.JPG")
        XCTAssertEqual(try Data(contentsOf: folder.appendingPathComponent("a.JPG")), Self.files[3]?.data)
    }

    func testAShortFileIsNotKept() async throws {
        let it = await setup()
        _ = try await it.session.open()
        _ = try await it.session.files(from: 0, count: 3)
        await it.camera.configure { $0.endsAt = 1_500_000 }
        let folder = try folder()
        let size = Self.files[3]?.data.count ?? 0
        await assertFails(.photoIncomplete(received: 1_500_000, expected: size)) {
            try await it.session.download(handle: 3, to: folder, as: "a.JPG")
        }
        XCTAssertEqual(try FileManager.default.contentsOfDirectory(atPath: folder.path), [])
    }

    func testWithoutTrueSizesTheFileEndsWhereTheCameraEnds() async throws {
        let it = await setup()
        await it.camera.configure { $0.refusesTrueSizes = true }
        _ = try await it.session.open()
        _ = try await it.session.files(from: 0, count: 3)
        let folder = try folder()
        _ = try await it.session.download(handle: 3, to: folder, as: "a.JPG")
        XCTAssertEqual(try Data(contentsOf: folder.appendingPathComponent("a.JPG")), Self.files[3]?.data)
    }

    func testALostConnectionClosesEverything() async throws {
        let it = await setup()
        _ = try await it.session.open()
        _ = try await it.session.files(from: 0, count: 3)
        await it.camera.configure { ($0.section, $0.breaksAtPiece) = (1_048_544, $0.pieces + 2) }
        let folder = try folder()
        await assertFails(.photosLost) { try await it.session.download(handle: 3, to: folder, as: "a.JPG") }
        let left = await it.camera.left
        XCTAssertEqual(it.stages.all.last, "closed")
        XCTAssertEqual(left, 1)
        XCTAssertEqual(try FileManager.default.contentsOfDirectory(atPath: folder.path), [])
    }

    // MARK: - Commands

    func testThePhotoCommands() async throws {
        let it = await setup()
        let service = BridgeService(provider: FixedProvider(camera: nil), version: "test", cameraWait: .zero, photos: it.session)
        func call(_ method: String, _ params: String = "{}") async throws -> [String: Any] {
            let line = await service.handle(Data(#"{"jsonrpc":"2.0","id":1,"method":"\#(method)","params":\#(params)}"#.utf8))
            return try XCTUnwrap(JSONSerialization.jsonObject(with: XCTUnwrap(line)) as? [String: Any])
        }
        let folder = try folder()
        let opened = try await call("photos.open")
        XCTAssertEqual((opened["result"] as? [String: Any])?["total"] as? Int, 3)
        let page = try await call("photos.list", #"{"start":0,"count":3}"#)
        XCTAssertEqual(((page["result"] as? [String: Any])?["files"] as? [Any])?.count, 3)
        let saved = try await call("photos.download", #"{"handle":9,"directory":"\#(folder.path)","name":"Film.MOV"}"#)
        XCTAssertEqual((saved["result"] as? [String: Any])?["name"] as? String, "Film.MOV")
        for (method, params) in [("photos.list", #"{"start":-1,"count":3}"#), ("photos.list", #"{"start":0,"count":0}"#),
                                 ("photos.read", #"{"handle":9,"offset":-1,"length":4}"#),
                                 ("photos.download", #"{"handle":9,"directory":"\#(folder.path)","name":"../x"}"#)] {
            let refused = try await call(method, params)
            let kind = ((refused["error"] as? [String: Any])?["data"] as? [String: Any])?["kind"] as? String
            XCTAssertEqual(kind, "INVALID_PARAMS", method)
        }
        _ = try await call("photos.close")
        let late = try await call("photos.thumbnail", #"{"handle":9}"#)
        XCTAssertEqual(((late["error"] as? [String: Any])?["data"] as? [String: Any])?["kind"] as? String, "DISCONNECTED")
    }
}
