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

    private func setup(
        known: Bool = true, returns: Bool = false, waits: Bool = false, files: [UInt32: FakePhotoCamera.File] = PhotoSessionTests.files,
        idle: Duration = .seconds(60), steady: Duration = .seconds(30)
    ) async -> Setup {
        let bluetooth = FakeBluetoothCamera(file: Data())
        if known { await bluetooth.configure { $0.remembered = Self.id } }
        let camera = FakePhotoCamera()
        await camera.configure { $0.files = files }
        var link = BluetoothSession.Timing()
        (link.answer, link.settle, link.retry, link.pause) = (.milliseconds(20), .zero, .milliseconds(1), .zero)
        if waits { link.settle = .milliseconds(20) }
        (link.silence, link.look) = (.milliseconds(20), .milliseconds(1))
        var timing = PhotoSession.Timing()
        (timing.launch, timing.launchRetry, timing.reach) = (.milliseconds(50), .milliseconds(1), .milliseconds(200))
        timing.near = .milliseconds(50)
        (timing.retry, timing.settle, timing.busy, timing.look) = (.milliseconds(1), .zero, .milliseconds(1), .milliseconds(1))
        (timing.permission, timing.permit, timing.idle) = (.milliseconds(200), .milliseconds(200), idle)
        timing.steady = steady
        timing.answer = .milliseconds(20)
        let (notes, stages, progress) = (Notes(), Notes(), Notes())
        let attended: @Sendable () async -> Void = {
            while await !camera.isAttended { try? await Task.sleep(for: .milliseconds(1)) }
        }
        let session = PhotoSession(
            bluetooth: BluetoothSession(radio: FakeRadio(camera: bluetooth), timing: link, note: { notes.add($0) }),
            access: camera, timing: timing, note: { notes.add($0) }, onStage: { stages.add($0.rawValue) },
            onProgress: { progress.add("\($0.handle) \($0.received)/\($0.size)") },
            attended: returns ? attended : nil, waits: waits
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

    private func until(_ isTrue: () async -> Bool) async throws {
        while await !isTrue() { try await Task.sleep(for: .milliseconds(1)) }
    }

    func testWaitsForACameraThatIsOffAndGoesOnByItself() async throws {
        let it = await setup(waits: true)
        await it.bluetooth.configure { $0.isAway = true }
        let session = it.session
        let way = Task { try await session.open() }
        try await until { it.stages.all.last == "away" }
        await it.bluetooth.comeIntoReach()
        let total = try await way.value
        XCTAssertEqual(total, 3)
        XCTAssertEqual(it.stages.all, ["bluetooth", "away", "bluetooth", "network", "camera", "open"])
    }

    func testWhoeverLeavesEndsTheWait() async throws {
        let it = await setup(returns: true, waits: true)
        await it.bluetooth.configure { $0.isAway = true }
        let session = it.session
        for leave in [session.close, session.rest] {
            let way = Task { try await session.open() }
            try await until { it.stages.all.last == "away" }
            await leave()
            await assertFails(.photosLost) { try await way.value }
            XCTAssertEqual(it.stages.all.last, "closed")
            let isCalled = await it.bluetooth.isCalled
            XCTAssertFalse(isCalled)
        }
        let left = await it.camera.left
        XCTAssertEqual(left, 0, "it never joined")
    }

    func testTheWayBackWaitsForTheCameraAsWell() async throws {
        let it = await setup(returns: true, waits: true)
        _ = try await it.session.open()
        _ = try await it.session.files(from: 0, count: 2)
        await it.bluetooth.configure { ($0.isAway, $0.accessPoint) = (true, 0x8000) }
        await it.camera.close()
        let session = it.session
        let answer = Task { try await session.preview(handle: 9).count }
        try await until { it.stages.all.last == "away" }
        await it.bluetooth.comeIntoReach()
        let count = try await answer.value
        XCTAssertEqual(count, 1_300_002)
        XCTAssertEqual(it.stages.all.suffix(4), ["again", "away", "again", "open"])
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

    private func launches(_ it: Setup) async -> Int { await it.bluetooth.log.filter { $0.hasPrefix("launch") }.count }

    /// Whoever joins it finds it gone.
    func testTheNetworkFromBeforeHasToCloseFirst() async throws {
        for state: UInt16 in [0x8001, 0x8002] {
            let it = await setup()
            await it.bluetooth.configure { ($0.accessPoint, $0.closesAfterLooks) = (state, 2) }
            _ = try await it.session.open()
            let count = await launches(it)
            XCTAssertEqual(count, 1)
            XCTAssertTrue(it.notes.all.contains { $0.hasPrefix("Photos: the network from before has closed") }, "\(it.notes.all)")
        }
    }

    /// While its own network for new pictures is open, a launch only has an X-E5 close it. Seen on 1 January 2027: 22 seconds
    /// without a word, and then a network that was not there.
    func testTheCardIsLookedAtOverTheNetworkTheCameraHasOpenedByItself() async throws {
        let it = await setup()
        await it.bluetooth.configure { $0.accessPoint = 0x8003 }
        let total = try await it.session.open()
        let count = await launches(it)
        XCTAssertEqual(total, 3)
        XCTAssertEqual(count, 0)
    }

    func testACameraThatHidesItsCardThereOpensAnotherNetwork() async throws {
        let it = await setup()
        await it.bluetooth.configure { $0.accessPoint = 0x8003 }
        await it.camera.configure { $0.refusesMode = 1 }
        let total = try await it.session.open()
        let count = await launches(it)
        XCTAssertEqual(total, 3)
        XCTAssertEqual(count, 2, "one ends the camera's own network, the other opens one for the card")
        XCTAssertEqual(it.stages.all.last, "open")
    }

    /// It counts its new pictures anew when RAW files are asked for, and opens its own network in that moment.
    func testANetworkTheCameraOpensMeanwhileIsNotShutAgain() async throws {
        let it = await setup()
        await it.bluetooth.configure { ($0.sendsPictures, $0.opensWhenRawChanges) = (true, true) }
        _ = try await it.session.open()
        let count = await launches(it)
        XCTAssertEqual(count, 0)
    }

    func testAReportThatGetsLostCostsNoTime() async throws {
        let it = await setup()
        await it.bluetooth.configure { $0.losesReports = true }
        _ = try await it.session.open()
        XCTAssertFalse(it.notes.all.contains { $0.contains("no word") })
        XCTAssertTrue(it.notes.all.contains("Photos: network open at attempt 1"))
    }

    func testACameraThatSaysNothingAboutItsNetworkIsTakenForOpen() async throws {
        let it = await setup()
        await it.bluetooth.configure { ($0.accessPoint, $0.networkReports) = (nil, [[]]) }
        let total = try await it.session.open()
        XCTAssertEqual(total, 3)
        XCTAssertTrue(it.notes.all.contains { $0.contains("no word") })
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

    // MARK: - Coming back

    /// The camera misses the phone for a moment and hangs up, but its network is still there.
    func testComesBackAtOnceWhileTheNetworkIsThere() async throws {
        let it = await setup(returns: true)
        _ = try await it.session.open()
        _ = try await it.session.files(from: 0, count: 2)
        await it.camera.close()
        let count = try await it.session.preview(handle: 9).count
        XCTAssertEqual(count, 1_300_002)
        XCTAssertEqual(it.stages.all.suffix(3), ["open", "again", "open"])
        let (launches, opens, left) = (await launches(it), await it.bluetooth.opens, await it.camera.left)
        XCTAssertEqual([launches, opens, left], [1, 1, 0])
        XCTAssertTrue(it.notes.all.contains { $0.hasSuffix("the network was still there") }, "\(it.notes.all)")
    }

    func testComesBackByItselfWhileTheNetworkIsThere() async throws {
        let it = await setup(returns: true, idle: .milliseconds(5))
        _ = try await it.session.open()
        _ = try await it.session.files(from: 0, count: 2)
        await it.camera.close()
        try await until { it.stages.all.count > 5 }
        XCTAssertEqual(it.stages.all, ["bluetooth", "network", "camera", "open", "again", "open"])
        let opens = await it.bluetooth.opens
        XCTAssertEqual(opens, 1)
    }

    /// Nobody waits for a picture: the camera is not woken anew for that.
    func testRestsByItselfWhenTheNetworkIsGone() async throws {
        let it = await setup(returns: true, idle: .milliseconds(5))
        _ = try await it.session.open()
        _ = try await it.session.files(from: 0, count: 2)
        for (isThere, stages) in [(false, ["open", "resting"]), (true, ["again", "resting"])] {
            await it.bluetooth.configure { $0.accessPoint = isThere ? 0x8001 : 0x8000 }
            await it.camera.configure { $0.unreachable = .max }
            await it.camera.close()
            try await until { it.stages.all.last == "resting" }
            XCTAssertEqual(it.stages.all.suffix(2), stages)
            let bluetooth = it.bluetooth
            try await until { await !bluetooth.isOpen }
            await it.camera.configure { $0.unreachable = 0 }
            let count = try await it.session.preview(handle: 9).count
            XCTAssertEqual(count, 1_300_002)
        }
    }

    func testComesBackWhenTheNetworkGoesAway() async throws {
        let it = await setup(returns: true)
        _ = try await it.session.open()
        let before = try await it.session.files(from: 0, count: 2)
        await it.bluetooth.configure { $0.accessPoint = 0x8000 }
        await it.camera.close()
        // Several questions are on their way when it happens.
        async let first = it.session.preview(handle: 9)
        async let second = it.session.thumbnail(handle: 5)
        async let rest = it.session.files(from: 2, count: 1)
        let answers = try await (first.count, second.count, rest.files.map(\.handle))
        XCTAssertEqual([answers.0, answers.1], [1_300_002, 4])
        XCTAssertEqual(answers.2, [3])
        XCTAssertEqual(before.files.map(\.handle), [9, 5])
        XCTAssertEqual(it.stages.all, ["bluetooth", "network", "camera", "open", "again", "open"])
        let (joined, left, launches) = (await it.camera.joined, await it.camera.left, await it.bluetooth.log.filter { $0.hasPrefix("launch") })
        XCTAssertEqual(joined.count, 2)
        XCTAssertEqual(left, 0)
        XCTAssertEqual(launches.count, 2, "woken anew by Bluetooth")
        let failure = await it.camera.failure
        XCTAssertNil(failure)
    }

    /// Somebody shares a picture with another app, stays there for a while, and comes back.
    func testRestsWhileNobodyLooksAndGoesOnWithTheNextQuestion() async throws {
        let it = await setup(returns: true)
        _ = try await it.session.open()
        _ = try await it.session.files(from: 0, count: 2)
        await it.camera.configure { $0.isAttended = false }
        await it.session.rest()
        await it.session.rest()
        XCTAssertEqual(it.stages.all.suffix(2), ["open", "resting"])
        let (isClosed, left, launches) = (await it.camera.isClosed, await it.camera.left, await it.bluetooth.log.filter { $0.hasPrefix("launch") })
        XCTAssertTrue(isClosed)
        XCTAssertEqual(left, 0, "iOS would ask again whether to join")
        XCTAssertEqual(launches.count, 1)
        // A question that is still open waits until somebody looks.
        let session = it.session
        let answer = Task { try await session.files(from: 0, count: 3) }
        try await Task.sleep(for: .milliseconds(20))
        XCTAssertEqual(it.stages.all.last, "resting")
        await it.camera.configure { $0.isAttended = true }
        let page = try await answer.value
        XCTAssertEqual(page.files.map(\.handle), [9, 5, 3])
        XCTAssertEqual(it.stages.all.suffix(3), ["resting", "again", "open"])
        await session.close()
        let end = (await it.camera.left, await session.currentStage)
        XCTAssertEqual(end.0, 1)
        XCTAssertEqual(end.1, .closed)
    }

    func testRestingCutsAWayBackShortAndItBeginsAgain() async throws {
        let it = await setup(returns: true)
        _ = try await it.session.open()
        _ = try await it.session.files(from: 0, count: 1)
        await it.camera.configure { $0.unreachable = .max }
        await it.camera.close()
        let session = it.session
        let answer = Task { try await session.preview(handle: 9) }
        while !it.stages.all.contains("again") { try await Task.sleep(for: .milliseconds(1)) }
        await it.camera.configure { ($0.isAttended, $0.unreachable) = (false, 0) }
        await session.rest()
        try await Task.sleep(for: .milliseconds(20))
        XCTAssertEqual(it.stages.all.last, "resting")
        await it.camera.configure { $0.isAttended = true }
        let count = try await answer.value.count
        XCTAssertEqual(count, 1_300_002)
        XCTAssertEqual(it.stages.all.last, "open")
    }

    /// Somebody goes to the page that needs the camera for itself, while the way back is open or under way.
    func testWhoeverNeedsTheCameraGetsItAtOnce() async throws {
        let it = await setup(returns: true)
        _ = try await it.session.open()
        _ = try await it.session.files(from: 0, count: 1)
        await it.camera.configure { $0.unreachable = .max }
        await it.camera.close()
        let session = it.session
        let answer = Task { try await session.preview(handle: 9) }
        while !it.stages.all.contains("again") { try await Task.sleep(for: .milliseconds(1)) }
        await session.giveWay()
        await assertFails(.photosLost) { try await answer.value }
        try await Task.sleep(for: .milliseconds(30))
        XCTAssertEqual(it.stages.all.last, "resting")
        let isConnected = await it.bluetooth.isOpen
        XCTAssertFalse(isConnected)
        await it.camera.configure { $0.unreachable = 0 }
        let count = try await session.preview(handle: 9).count
        XCTAssertEqual(count, 1_300_002)
        XCTAssertEqual(it.stages.all.last, "open")
    }

    /// The app was left with a question open, and is opened again for something else: the question does not get in its way.
    func testWhoeverWaitsToComeBackStopsWaitingWhenTheCameraIsGivenAway() async throws {
        let it = await setup(returns: true)
        _ = try await it.session.open()
        _ = try await it.session.files(from: 0, count: 1)
        await it.session.rest()
        let session = it.session
        await it.camera.configure { $0.isAttended = false }
        let before = await it.bluetooth.opens
        let answer = Task { try await session.preview(handle: 9) }
        try await Task.sleep(for: .milliseconds(20))
        await session.giveWay()
        await it.camera.configure { $0.isAttended = true }
        await assertFails(.photosLost) { try await answer.value }
        XCTAssertEqual(it.stages.all.last, "resting")
        let after = await it.bluetooth.opens
        XCTAssertEqual(after, before)
    }

    func testWhatIsNotOpenYetDoesNotRest() async throws {
        let it = await setup(returns: true)
        await it.camera.configure { $0.looksBeforeOK = .max }
        let session = it.session
        let answer = Task { try await session.open() }
        while !it.stages.all.contains("confirm") { try await Task.sleep(for: .milliseconds(1)) }
        await session.rest()
        await assertFails(.photosLost) { try await answer.value }
        XCTAssertEqual(it.stages.all.last, "closed")
        let left = await it.camera.left
        XCTAssertEqual(left, 1)
    }

    func testAFileThatWasUnderWayIsStillWhole() async throws {
        let it = await setup(returns: true)
        await it.camera.configure { $0.section = 1_048_544 }
        _ = try await it.session.open()
        _ = try await it.session.files(from: 0, count: 3)
        await it.camera.configure { $0.breaksAtPiece = $0.pieces + 2 }
        let folder = try folder()
        let name = try await it.session.download(handle: 3, to: folder, as: "a.JPG")
        XCTAssertEqual(try Data(contentsOf: folder.appendingPathComponent(name)), Self.files[3]?.data)
        XCTAssertEqual(it.stages.all.suffix(2), ["again", "open"])
    }

    /// The camera is off. Whoever switches it on again finds everything as it was.
    func testTheListStaysWhenThereIsNoWayBack() async throws {
        let it = await setup(returns: true)
        _ = try await it.session.open()
        _ = try await it.session.files(from: 0, count: 2)
        await it.session.rest()
        await it.camera.configure { $0.unreachable = .max }
        await assertFails(.networkJoinFailed("Die Kamera antwortet dort nicht")) { try await it.session.preview(handle: 9) }
        XCTAssertEqual(it.stages.all.suffix(2), ["again", "resting"])
        let left = await it.camera.left
        XCTAssertEqual(left, 1)
        await it.camera.configure { $0.unreachable = 0 }
        let total = try await it.session.open()
        XCTAssertEqual(total, 3)
        let page = try await it.session.files(from: 0, count: 3)
        XCTAssertEqual(page.files.map(\.handle), [9, 5, 3])
        XCTAssertEqual(it.stages.all.suffix(3), ["resting", "again", "open"])
    }

    func testDoesNotComeBackAgainAndAgain() async throws {
        let it = await setup(returns: true)
        _ = try await it.session.open()
        for start in 0..<2 {
            await it.camera.close()
            _ = try await it.session.files(from: start, count: 1)
        }
        await it.camera.close()
        await assertFails(.photosLost) { try await it.session.preview(handle: 9) }
        XCTAssertEqual(it.stages.all.suffix(3), ["again", "open", "resting"])
        // Whoever asks for it by hand gets it.
        _ = try await it.session.open()
        XCTAssertEqual(it.stages.all.suffix(3), ["resting", "again", "open"])
    }

    /// An evening with the pictures, and the phone leaves the camera's network now and then.
    func testComesBackAsOftenAsItTakesWhenTheConnectionsLast() async throws {
        let it = await setup(returns: true, steady: .milliseconds(5))
        _ = try await it.session.open()
        _ = try await it.session.files(from: 0, count: 3)
        for _ in 0..<6 {
            try await Task.sleep(for: .milliseconds(10))
            await it.camera.close()
            let count = try await it.session.preview(handle: 9).count
            XCTAssertEqual(count, 1_300_002)
        }
        XCTAssertEqual(it.stages.all.filter { $0 == "again" }.count, 6)
        XCTAssertFalse(it.stages.all.contains("resting"))
    }

    /// After the phone has left its network, a camera may take longer than one try until it answers somebody again.
    func testTriesOnceMoreWhenTheCameraDoesNotAnswerAtOnce() async throws {
        let it = await setup(returns: true)
        _ = try await it.session.open()
        _ = try await it.session.files(from: 0, count: 1)
        await it.camera.configure { $0.unreachable = .max }
        await it.camera.close()
        let session = it.session
        let answer = Task { try await session.preview(handle: 9) }
        while await it.bluetooth.log.filter({ $0.hasPrefix("launch") }).count < 3 { try await Task.sleep(for: .milliseconds(1)) }
        await it.camera.configure { $0.unreachable = 0 }
        let count = try await answer.value.count
        XCTAssertEqual(count, 1_300_002)
        XCTAssertFalse(it.stages.all.contains("resting"))
        let left = await it.camera.left
        XCTAssertEqual(left, 0, "iOS would ask again whether to join")
    }

    func testAsksNobodyTwiceWhoHasSaidNo() async throws {
        let it = await setup(returns: true)
        _ = try await it.session.open()
        _ = try await it.session.files(from: 0, count: 1)
        await it.camera.configure { $0.refusesJoin = true }
        await it.camera.close()
        await assertFails(.networkJoinFailed("macOS findet es nicht")) { try await it.session.preview(handle: 9) }
        let launches = await it.bluetooth.log.filter { $0.hasPrefix("launch") }.count
        XCTAssertEqual(launches, 2)
    }

    /// Nobody asks for anything when it happens. It is noticed all the same, and whoever looks can have it opened anew.
    func testNoticesALossWhileNobodyAsks() async throws {
        let it = await setup(returns: true, idle: .milliseconds(10))
        _ = try await it.session.open()
        _ = try await it.session.files(from: 0, count: 2)
        await it.bluetooth.configure { $0.accessPoint = 0x8000 }
        await it.camera.close()
        for _ in 0..<1000 where it.stages.all.last != "resting" { try await Task.sleep(for: .milliseconds(1)) }
        XCTAssertEqual(it.stages.all.last, "resting")
        XCTAssertTrue(it.notes.all.contains { $0.hasPrefix("Photos: lost after 0 s, ") })
        let total = try await it.session.open()
        XCTAssertEqual(total, 3)
        XCTAssertEqual(it.stages.all.suffix(3), ["resting", "again", "open"])
    }

    /// Pictures were taken while the connection was at rest.
    func testNewPicturesComeInFrontOfTheList() async throws {
        let it = await setup(returns: true, files: Self.many)
        _ = try await it.session.open()
        let before = try await it.session.files(from: 0, count: 3)
        await it.session.rest()
        await it.camera.configure { camera in
            camera.files[118] = .init(name: "DSCF0009.JPG", data: Data([1]), date: "20261228T100000")
            camera.files[120] = .init(name: "DSCF0010.JPG", data: Data([2]), date: "20261228T110000")
        }
        let total = try await it.session.open()
        XCTAssertEqual(total, 10)
        let after = try await it.session.files(from: 0, count: 10)
        XCTAssertEqual(after.files.map(\.name).prefix(3), ["DSCF0010.JPG", "DSCF0009.JPG", "DSCF0008.JPG"])
        XCTAssertEqual(after.files.dropFirst(2).prefix(3), before.files.prefix(3))
        XCTAssertEqual(after.files.count, 10)
        XCTAssertEqual(Set(after.files.map(\.handle)).count, 10)
        // And once more, with the newest one deleted.
        await it.session.rest()
        await it.camera.configure { camera in
            camera.files[120] = nil
            camera.files[122] = .init(name: "DSCF0011.JPG", data: Data([3]), date: "20261228T120000")
        }
        let later = try await it.session.open()
        XCTAssertEqual(later, 11)
        let newest = try await it.session.files(from: 0, count: 1)
        XCTAssertEqual(newest.files.map(\.name), ["DSCF0011.JPG"])
        let folder = try folder()
        for file in newest.files + after.files where file.name != "DSCF0010.JPG" {
            let name = try await it.session.download(handle: file.handle, to: folder, as: file.name)
            XCTAssertEqual(try Data(contentsOf: folder.appendingPathComponent(name)).count, Int(file.size), file.name)
        }
        let failure = await it.camera.failure
        XCTAssertNil(failure)
    }

    /// Every number stands for another file now, one file is gone and two are new.
    func testFindsTheFilesByNameSizeAndTime() async throws {
        let it = await setup(returns: true, files: Self.many)
        _ = try await it.session.open()
        let before = try await it.session.files(from: 0, count: 6)
        XCTAssertEqual(before.files.map(\.name), ["DSCF0008.JPG", "DSCF0007.JPG", "DSCF0006.JPG", "DSCF0005.JPG", "DSCF0004.JPG", "DSCF0003.JPG"])
        await it.session.rest()
        await it.camera.configure { camera in
            var files = Self.many.filter { $0.value.name != "DSCF0006.JPG" }.sorted { $0.key < $1.key }.map(\.value)
            files += [.init(name: "DSCF0009.JPG", data: Data([1]), date: "20261228T100000"),
                      // The camera has begun to count from the front again: the same name, another picture.
                      .init(name: "DSCF0008.JPG", data: Data([1]), date: "20261228T110000")]
            camera.files = Dictionary(uniqueKeysWithValues: files.enumerated().map { (UInt32($0.offset + 1), $0.element) })
        }
        let folder = try folder()
        for file in before.files where file.name != "DSCF0006.JPG" {
            let name = try await it.session.download(handle: file.handle, to: folder, as: file.name)
            XCTAssertEqual(try Data(contentsOf: folder.appendingPathComponent(name)), Self.many[file.handle]?.data, file.name)
        }
        let gone = try XCTUnwrap(before.files.first { $0.name == "DSCF0006.JPG" })
        await assertFails(.mediaNotFound(handle: gone.handle)) { try await it.session.preview(handle: gone.handle) }
        // The new ones are in front, and the rest of the list follows without a picture twice.
        let newer = try await it.session.files(from: 0, count: 2)
        XCTAssertEqual(newer.files.map(\.name), ["DSCF0008.JPG", "DSCF0009.JPG"])
        XCTAssertTrue(Set(newer.files.map(\.handle)).isDisjoint(with: before.files.map(\.handle)))
        let after = try await it.session.files(from: 8, count: 10)
        XCTAssertEqual(after.files.map(\.name), ["DSCF0002.JPG", "DSCF0001.JPG"])
        XCTAssertEqual(after.total, 10)
    }

    /// Eight pictures, each with a content of its own.
    private static let many = Dictionary(uniqueKeysWithValues: (1...8).map { number in
        (UInt32(100 + number * 2), FakePhotoCamera.File(
            name: "DSCF000\(number).JPG", data: Data(repeating: UInt8(number), count: 2000), date: "202612\(10 + number)T120000"
        ))
    })

    func testAnotherCardEndsTheSession() async throws {
        let it = await setup(returns: true)
        _ = try await it.session.open()
        _ = try await it.session.files(from: 0, count: 2)
        await it.session.rest()
        await it.camera.configure { $0.files = [9: .init(name: "DSCF0001.JPG", data: Data([1]))] }
        await assertFails(.photosLost) { try await it.session.preview(handle: 9) }
        XCTAssertEqual(it.stages.all.last, "closed")
        let left = await it.camera.left
        XCTAssertEqual(left, 1)
    }

    func testClosingWinsOverComingBack() async throws {
        let it = await setup(returns: true)
        _ = try await it.session.open()
        await it.camera.configure { $0.unreachable = .max }
        await it.camera.close()
        let session = it.session
        let answer = Task { try await session.preview(handle: 9) }
        while !it.stages.all.contains("again") { try await Task.sleep(for: .milliseconds(1)) }
        await session.close()
        await assertFails(.photosLost) { try await answer.value }
        XCTAssertEqual(it.stages.all.last, "closed")
        let left = await it.camera.left
        XCTAssertGreaterThanOrEqual(left, 1)
    }

    /// The camera describes a file once, and hands its picture out right after that. Nothing comes in between, whatever else
    /// is asked for at the same time.
    func testAPictureComesWithTheDescriptionOfItsFile() async throws {
        let it = await setup(files: Self.many)
        _ = try await it.session.open()
        let begin = await it.camera.questions.count
        async let list = it.session.files(from: 0, count: 8)
        async let large = it.session.preview(handle: 104)
        async let small = it.session.thumbnail(handle: 102)
        let handles = try await list.files.map(\.handle)
        _ = try await (large, small)
        for handle in handles {
            let picture = try await it.session.thumbnail(handle: handle)
            XCTAssertEqual(picture.count, 4)
        }
        let asked = await Array(it.camera.questions.dropFirst(begin))
        for (index, question) in asked.enumerated() where question.hasPrefix("100A") {
            XCTAssertEqual(asked[index - 1], question.replacingOccurrences(of: "100A", with: "1008"))
        }
        XCTAssertEqual(asked.filter { $0.hasPrefix("1008") }.count, 8 + 2, "one for each file, one for each picture asked for out of turn")
        let failure = await it.camera.failure
        XCTAssertNil(failure)
    }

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
