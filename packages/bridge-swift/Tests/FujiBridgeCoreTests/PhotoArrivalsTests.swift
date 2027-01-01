import Foundation
import XCTest
@testable import FujiBridgeCore

final class PhotoArrivalsTests: XCTestCase {
    private static let id = "11111111-2222-4333-8444-555555555555"

    private struct Setup {
        var arrivals: PhotoArrivals
        var camera: FakeQueueCamera
        var bluetooth: FakeBluetoothCamera
        var watch: PictureWatch
        var session: BluetoothSession
        var folder: URL
        var came: PhotoSessionTests.Notes
        var notes: PhotoSessionTests.Notes
        var stages: PhotoSessionTests.Notes
        var progress: PhotoSessionTests.Notes

        func fetch() async throws -> Int {
            let came = came
            return try await arrivals.fetch(into: folder) { file in
                let size = (try? Data(contentsOf: file))?.count ?? -1
                came.add("\(file.lastPathComponent) \(size)")
            }
        }
    }

    private static func picture(_ number: Int, _ size: Int) -> FakeQueueCamera.Picture {
        .init(name: "DSCF000\(number).JPG", data: Data((0..<size).map { UInt8(truncatingIfNeeded: $0 * (number * 4 + 3)) }))
    }

    private func setup(
        _ pictures: [FakeQueueCamera.Picture] = [picture(1, 150_000), picture(2, 40_000)],
        connected: Bool = true,
        access: (any CameraNetworkAccess)? = nil,
        change: (inout PhotoArrivals.Timing) -> Void = { _ in }
    ) async throws -> Setup {
        let (notes, stages, progress) = (PhotoSessionTests.Notes(), PhotoSessionTests.Notes(), PhotoSessionTests.Notes())
        let memory = FakePictureMemory(isWanted: true)
        let watch = PictureWatch(memory: memory, note: { notes.add($0) })
        let bluetooth = FakeBluetoothCamera(file: Data())
        await bluetooth.configure {
            $0.remembered = Self.id
            $0.heard = { watch.heard($0, $1) }
        }
        var link = BluetoothSession.Timing()
        (link.settle, link.retry) = (.zero, .milliseconds(1))
        let session = BluetoothSession(radio: FakeRadio(camera: bluetooth), timing: link, pictures: watch)
        if connected {
            _ = try await session.connect(to: Self.id)
            // As an X-E5 does it: the network first, then the pictures.
            await bluetooth.report(.accessPointState, [3, 0x80])
            await bluetooth.report(.imageState, [1, 0])
        }
        let camera = FakeQueueCamera()
        await camera.configure { $0.waiting = pictures }
        var timing = PhotoArrivals.Timing()
        (timing.launch, timing.look, timing.ready, timing.farewell) = (.milliseconds(30), .milliseconds(1), .milliseconds(60), .milliseconds(20))
        (timing.way.settle, timing.way.busy, timing.way.retry) = (.zero, .milliseconds(1), .milliseconds(1))
        timing.way.reach = .milliseconds(100)
        (timing.piece, timing.lastPiece) = (64 * 1024, 4096)
        change(&timing)
        let folder = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString, isDirectory: true)
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        addTeardownBlock { try? FileManager.default.removeItem(at: folder) }
        let arrivals = PhotoArrivals(
            bluetooth: session, watch: watch, access: access ?? camera, timing: timing, note: { notes.add($0) },
            onStage: { stages.add($0.rawValue) },
            onProgress: { progress.add("\($0.at)/\($0.count) \($0.received)/\($0.size)") }
        )
        return Setup(arrivals: arrivals, camera: camera, bluetooth: bluetooth, watch: watch, session: session, folder: folder,
                     came: PhotoSessionTests.Notes(), notes: notes, stages: stages, progress: progress)
    }

    private func kind(_ work: () async throws -> some Any) async -> String {
        do {
            _ = try await work()
            return "ok"
        } catch {
            return (error as? BridgeError)?.kind ?? "\(error)"
        }
    }

    /// Nothing that would cost somebody a picture, and no half file on this device.
    private func assertSafe(_ it: Setup, file: StaticString = #filePath, line: UInt = #line) async {
        let (mistakes, questions, joined, left) = await (it.camera.mistakes, it.camera.questions, it.camera.joined, it.camera.left)
        XCTAssertEqual(mistakes, [], file: file, line: line)
        XCTAssertEqual(joined, left, "back to the usual network", file: file, line: line)
        XCTAssertFalse(questions.contains { $0.hasPrefix("9") }, file: file, line: line)
        let parts = FileManager.default.enumerator(atPath: it.folder.path)?.compactMap { $0 as? String } ?? []
        XCTAssertFalse(parts.contains { $0.hasSuffix(".part") }, file: file, line: line)
    }

    // MARK: - Everything goes well

    func testBringsEverythingThatWaits() async throws {
        let it = try await setup()
        let count = try await it.fetch()
        XCTAssertEqual(count, 2)
        XCTAssertEqual(it.came.all, ["DSCF0001.JPG 150000", "DSCF0002.JPG 40000"])
        XCTAssertEqual(it.stages.all, ["network", "pictures", "closed"])
        let (ticked, end) = await (it.camera.ticked, it.camera.end)
        XCTAssertEqual(ticked, ["DSCF0001.JPG", "DSCF0002.JPG"])
        XCTAssertEqual(end, "both", "the camera says goodbye and hears the same")
        XCTAssertFalse(it.watch.isWaiting)
        await assertSafe(it)
    }

    func testThePicturesAreTheVeryBytes() async throws {
        let pictures = [Self.picture(1, 150_001), .init(name: "DSCF0002.HEIC", data: Data(repeating: 9, count: 3000), format: 0x3812)]
        let it = try await setup(pictures)
        let kept = PhotoSessionTests.Notes()
        _ = try await it.arrivals.fetch(into: it.folder) { kept.add((try? Data(contentsOf: $0).base64EncodedString()) ?? "") }
        XCTAssertEqual(kept.all, pictures.map { $0.data.base64EncodedString() })
    }

    func testNothingIsAskedInTheMiddleOfAPicture() async throws {
        let it = try await setup([Self.picture(1, 150_000)])
        _ = try await it.fetch()
        let questions = await it.camera.questions
        // Whole pieces first, and a small one at the end that starts at a multiple of 512.
        XCTAssertEqual(questions.suffix(5), ["1008 1", "101B 1 0 10000 0", "101B 1 10000 10000 0", "101B 1 20000 3800 0", "101B 1 23800 11F0 0"])
        XCTAssertEqual(questions.first, "1002 1")
        XCTAssertEqual(questions.dropFirst().first, "1016 DF01")
        XCTAssertFalse(questions.contains { $0.hasPrefix("1016 D") && $0 != "1016 DF01" })
    }

    func testTellsHowFarItIs() async throws {
        let it = try await setup()
        _ = try await it.fetch()
        XCTAssertEqual(it.progress.all.first, "1/2 65536/150000")
        XCTAssertEqual(it.progress.all.last, "2/2 40000/40000")
    }

    func testAPictureTakenInTheMeantimeComesAlong() async throws {
        let it = try await setup([Self.picture(1, 5000), Self.picture(2, 5000)])
        await it.camera.configure { $0.takesAnother = Self.picture(3, 5000) }
        let count = try await it.fetch()
        XCTAssertEqual(count, 3)
        XCTAssertEqual(it.came.all.last, "DSCF0003.JPG 5000")
    }

    /// The camera has counted only the one. It reports the next one over Bluetooth, and that is not forgotten.
    func testAReportDuringTheLastPictureCounts() async throws {
        let it = try await setup([Self.picture(1, 5000)])
        let bluetooth = it.bluetooth
        _ = try await it.arrivals.fetch(into: it.folder) { _ in await bluetooth.report(.imageState, [1, 0]) }
        XCTAssertTrue(it.watch.isWaiting)
    }

    func testACameraThatSaysNoGoodbyeIsLeftPolitely() async throws {
        let it = try await setup()
        await it.camera.configure { $0.saysGoodbye = false }
        let count = try await it.fetch()
        let end = await it.camera.end
        XCTAssertEqual(count, 2)
        XCTAssertEqual(end, "polite")
        XCTAssertFalse(it.watch.isWaiting)
    }

    func testACameraThatDoesNotCountIsAskedUntilNothingComes() async throws {
        for saysGoodbye in [false, true] {
            let it = try await setup()
            await it.camera.configure { ($0.counts, $0.saysGoodbye) = (false, saysGoodbye) }
            let count = try await it.fetch()
            let end = await it.camera.end
            XCTAssertEqual(count, 2)
            XCTAssertEqual(end, saysGoodbye ? "both" : "polite")
            XCTAssertEqual(it.notes.all.contains("New photos: the camera says goodbye"), saysGoodbye)
            XCTAssertFalse(it.watch.isWaiting)
        }
    }

    func testWithNothingOnOfferItEndsQuietly() async throws {
        let it = try await setup([])
        let count = try await it.fetch()
        XCTAssertEqual(count, 0)
        XCTAssertFalse(it.watch.isWaiting, "or it would try again and again")
        await assertSafe(it)
    }

    // MARK: - Something goes wrong

    func testALostNetworkLeavesThePictureWithTheCamera() async throws {
        let it = try await setup()
        await it.camera.configure { $0.breaksAtPiece = 3 }
        let failed = await kind { try await it.fetch() }
        XCTAssertEqual(failed, "DISCONNECTED")
        var (ticked, end) = await (it.camera.ticked, it.camera.end)
        XCTAssertEqual(ticked, [])
        XCTAssertEqual(end, "silent")
        XCTAssertTrue(it.watch.isWaiting)
        await assertSafe(it)
        // And the next time it is all there.
        let count = try await it.fetch()
        XCTAssertEqual(count, 2)
        (ticked, end) = await (it.camera.ticked, it.camera.end)
        XCTAssertEqual(ticked.count, 2)
        await assertSafe(it)
    }

    func testWhatCameBeforeTheLossIsThere() async throws {
        let it = try await setup()
        await it.camera.configure { $0.breaksAtPiece = 5 }
        let count = try await it.fetch()
        XCTAssertEqual(count, 1)
        XCTAssertEqual(it.came.all, ["DSCF0001.JPG 150000"])
        XCTAssertTrue(it.watch.isWaiting, "one is still on the camera")
    }

    func testACameraThatGivesUpIsAskedNoMore() async throws {
        for isEmpty in [false, true] {
            let it = try await setup()
            await it.camera.configure { if isEmpty { $0.emptyPiece = 2 } else { $0.givesUpAtPiece = 2 } }
            let failed = await kind { try await it.fetch() }
            XCTAssertTrue(["PTP_ERROR", "TRANSFER_FAILED"].contains(failed), failed)
            let (pieces, end) = await (it.camera.pieces, it.camera.end)
            XCTAssertEqual(pieces, 2)
            XCTAssertEqual(end, "silent")
            await assertSafe(it)
        }
    }

    func testAPictureThatTakesTooLongIsNotFinished() async throws {
        let it = try await setup { $0.picture = .zero }
        let failed = await kind { try await it.fetch() }
        let pieces = await it.camera.pieces
        XCTAssertEqual(failed, "TRANSFER_FAILED")
        XCTAssertEqual(pieces, 0)
        await assertSafe(it)
    }

    func testACameraThatDoesNotHandOutPictures() async throws {
        let it = try await setup()
        await it.camera.configure { $0.refusesMode = true }
        let failed = await kind { try await it.fetch() }
        XCTAssertEqual(failed, "PTP_ERROR")
        await assertSafe(it)
    }

    func testANetworkThatCannotBeJoined() async throws {
        let it = try await setup()
        await it.camera.configure { $0.refusesJoin = true }
        let failed = await kind { try await it.fetch() }
        XCTAssertEqual(failed, "NETWORK_FAILED")
        XCTAssertEqual(it.stages.all, ["network", "closed"])
    }

    func testWithoutBluetoothNothingBegins() async throws {
        let it = try await setup(connected: false)
        let failed = await kind { try await it.fetch() }
        let joined = await it.camera.joined
        XCTAssertEqual(failed, "DISCONNECTED")
        XCTAssertEqual(joined, 0)
    }

    /// iOS would show a message of its own about a network it does not find.
    func testAClosedNetworkIsNotJoined() async throws {
        let it = try await setup()
        await it.bluetooth.report(.accessPointState, [0, 0x80])
        let before = await it.bluetooth.opens
        let failed = await kind { try await it.fetch() }
        let (joined, opens) = await (it.camera.joined, it.bluetooth.opens)
        XCTAssertEqual(failed, "CAMERA_BUSY")
        XCTAssertEqual(joined, 0)
        XCTAssertEqual(opens, before + 1)
    }

    /// An X-E5 opens its network for a device that connects while pictures wait.
    func testConnectingOnceMoreHasTheCameraOpenItsNetwork() async throws {
        let it = try await setup()
        await it.bluetooth.report(.accessPointState, [0, 0x80])
        await it.bluetooth.configure { $0.opensForPictures = true }
        let count = try await it.fetch()
        XCTAssertEqual(count, 2)
        await assertSafe(it)
    }

    func testWhoeverStopsItLeavesThePicturesThere() async throws {
        let it = try await setup()
        let (arrivals, camera) = (it.arrivals, it.camera)
        let count = try await arrivals.fetch(into: it.folder) { _ in await arrivals.stop() }
        let waiting = await camera.waiting.count
        XCTAssertEqual(count, 1)
        XCTAssertEqual(waiting, 1)
        await assertSafe(it)
    }

    func testSomebodyElseGetsTheCameraAfterThePictureThatIsOnItsWay() async throws {
        let it = try await setup()
        let arrivals = it.arrivals
        let count = try await it.arrivals.fetch(into: it.folder) { _ in await arrivals.enough() }
        XCTAssertEqual(count, 1)
        XCTAssertTrue(it.watch.isWaiting, "the other one is still there")
        let (ticked, offered) = await (it.camera.ticked, it.camera.waiting)
        XCTAssertEqual(ticked, ["DSCF0001.JPG"])
        XCTAssertEqual(offered.map(\.name), ["DSCF0002.JPG"])
        await assertSafe(it)
        let rest = try await it.fetch()
        XCTAssertEqual(rest, 1)
        XCTAssertFalse(it.watch.isWaiting)
    }

    /// What the camera reports can get lost. What it says when it is asked counts as well.
    func testAsksForTheNetworkWhenNoReportArrives() async throws {
        let it = try await setup { $0.launch = .seconds(30) }
        await it.bluetooth.report(.accessPointState, [0, 0x80])
        await it.bluetooth.configure { $0.accessPoint = 0x8003 }
        let before = await it.bluetooth.log.count
        let count = try await it.fetch()
        let after = await it.bluetooth.log.count
        XCTAssertEqual(count, 2)
        XCTAssertEqual(after, before, "nothing has to be said again")
    }

    func testOnTheWayThereNobodyHasToWait() async throws {
        let it = try await setup { $0.launch = .seconds(30) }
        await it.bluetooth.report(.accessPointState, [0, 0])
        let arrivals = it.arrivals
        Task {
            try await Task.sleep(for: .milliseconds(20))
            await arrivals.enough()
        }
        let how = await kind { try await it.fetch() }
        XCTAssertEqual(how, "DISCONNECTED")
        XCTAssertTrue(it.watch.isWaiting)
        await assertSafe(it)
    }

    func testOnlyOneAtATime() async throws {
        let it = try await setup()
        let arrivals = it.arrivals
        let inner = PhotoSessionTests.Notes()
        let folder = it.folder
        _ = try await arrivals.fetch(into: folder) { _ in
            do { _ = try await arrivals.fetch(into: folder) { _ in } } catch { inner.add((error as? BridgeError)?.kind ?? "") }
        }
        XCTAssertEqual(inner.all, ["CAMERA_BUSY", "CAMERA_BUSY"])
    }

    func testFindsWhatAnEarlierRunLeft() async throws {
        let it = try await setup()
        _ = try await it.fetch()
        let half = it.folder.appendingPathComponent("half", isDirectory: true)
        try FileManager.default.createDirectory(at: half, withIntermediateDirectories: true)
        try Data([1]).write(to: half.appendingPathComponent(".part"))
        XCTAssertEqual(PhotoArrivals.left(in: it.folder).map(\.lastPathComponent).sorted(), ["DSCF0001.JPG", "DSCF0002.JPG"])
        XCTAssertFalse(FileManager.default.fileExists(atPath: half.path))
    }

    func testTheLogSaysHowItWentAndNamesNothing() async throws {
        let it = try await setup()
        _ = try await it.fetch()
        let text = it.notes.all.joined(separator: "\n")
        for part in ["some wait", "joined the camera's Wi-Fi after", "1 of 2, 0.1 MB in", "2 of 2", "goodbye", "done, 2 in"] {
            XCTAssertTrue(text.contains(part), "\(part) in \(text)")
        }
        for secret in ["FAKE-NETWORK", "not-a-real", "DSCF", Self.id] { XCTAssertFalse(text.contains(secret), text) }
    }

    // MARK: - Against the bytes of the firmware

    /// The PTP part of an X-E5 1.12 ran by itself and answered these questions, with made-up pictures. What is asked here has
    /// to be the same, byte for byte.
    func testSpeaksLikeTheFirmwareWants() async throws {
        let recording = Recording()
        let it = try await setup(access: recording) { ($0.piece, $0.lastPiece) = (2048, 1904) }
        let kept = PhotoSessionTests.Notes()
        let count = try await it.arrivals.fetch(into: it.folder) {
            kept.add($0.lastPathComponent + " " + ((try? Data(contentsOf: $0).base64EncodedString()) ?? ""))
        }
        let (odd, left) = await (recording.odd, recording.left)
        XCTAssertEqual(odd, [])
        XCTAssertEqual(left, 0)
        XCTAssertEqual(count, 2)
        XCTAssertEqual(kept.all, ["DSCF0001.JPG " + Recording.first.base64EncodedString(), "DSCF0002.JPG " + Recording.second.base64EncodedString()])
    }
}

/// A conversation with the real PTP code of the camera, question by question.
private actor Recording: CameraNetworkAccess {
    static let first = Data([0xFF, 0xD8] + (0..<5996).map { UInt8(truncatingIfNeeded: $0 * 7) } + [0xFF, 0xD9])
    static let second = Data([0xFF, 0xD8] + (0..<1496).map { UInt8(truncatingIfNeeded: $0 * 11) } + [0xFF, 0xD9])
    private static let nothing = String(repeating: "00", count: 40)

    private static func info(_ size: String, _ number: String) -> String {
        "0100001001380000" + size + nothing + "0d440053004300460030003000300" + number
            + "002e004a005000470000001032003000350031003000310030003100540030003000300030003000300000000000"
    }

    private static func piece(_ id: String, _ length: String, _ data: Data) -> [String] {
        [hex(UInt32(data.count + 12)) + "02001b10" + id + data.hexString, "1000000003000120" + id + length]
    }

    private static func hex(_ value: UInt32) -> String {
        var writer = ByteWriter()
        writer.u32(value)
        return writer.data.hexString
    }

    private var steps: [(asked: String, answers: [String])] = [
        ("10000000010002100100000001000000", ["0c0000000300012001000000"]),
        ("10000000010016100200000001df0000" + "0e00000002001610020000001200", ["0c0000000300012002000000"]),
        ("10000000010015100300000012d20000", ["13000000020015100300000001002fd2010000", "0c0000000300012003000000"]),
        ("10000000010015100400000012d20000",
         ["200000000200151004000000030000df1200000020d20100000041df02000000", "0c0000000300012004000000"]),
        ("10000000010008100500000001000000", ["7e0000000200081005000000" + info("70170000", "031"), "0c0000000300012005000000"]),
        ("1c00000001001b100600000001000000000000000008000000000000", piece("06000000", "00080000", first[0..<2048])),
        ("1c00000001001b100700000001000000000800000008000000000000", piece("07000000", "00080000", first[2048..<4096])),
        ("1c00000001001b100800000001000000001000007007000000000000", piece("08000000", "70070000", first[4096...])),
        ("10000000010015100900000012d20000", ["0e00000002001510090000000000", "0c0000000300012009000000"]),
        ("10000000010015100a00000012d20000",
         ["20000000020015100a000000030000df1200000020d20100000041df01000000", "0c000000030001200a000000"]),
        ("10000000010008100b00000001000000", ["7e000000020008100b000000" + info("dc050000", "032"), "0c000000030001200b000000"]),
        // The goodbye is only read from the code of the camera, it was not part of what ran.
        ("1c00000001001b100c0000000100000000000000dc05000000000000", piece("0c000000", "dc050000", second) + ["08000000ffffffff"]),
        ("08000000ffffffff", []),
    ]
    private(set) var odd: [String] = []
    private var out = Data()
    var left: Int { steps.count }

    func join(_ network: CameraNetwork) async throws {}
    func leave(_ network: CameraNetwork) async {}
    func socket(within limit: Duration) async throws -> any CameraSocket { RecordedSocket(recording: self) }

    func take(_ data: Data) {
        if data.count == 82 {
            var writer = ByteWriter()
            [68, 2, 0].forEach { writer.u32($0) }
            out += writer.data
                + Data([0x08, 0x70, 0xB0, 0x61, 0x0A, 0x8B, 0x45, 0x93, 0xB2, 0xE7, 0x93, 0x57, 0xDD, 0x36, 0xE0, 0x50]) + Data(count: 40)
            return
        }
        guard let step = steps.first, step.asked == data.hexString else { return odd.append(data.prefix(28).hexString) }
        steps.removeFirst()
        for answer in step.answers { out += Self.bytes(answer) }
    }

    func give(_ count: Int) throws -> Data {
        guard out.count >= count else { throw LinkError.timeout }
        defer { out = Data(out.dropFirst(count)) }
        return Data(out.prefix(count))
    }

    private static func bytes(_ hex: String) -> Data {
        let digits = Array(hex.utf8)
        func value(_ digit: UInt8) -> UInt8 { digit < 0x3A ? digit - 0x30 : digit - 0x57 }
        return Data(stride(from: 0, to: digits.count - 1, by: 2).map { value(digits[$0]) << 4 | value(digits[$0 + 1]) })
    }
}

private struct RecordedSocket: CameraSocket {
    let recording: Recording

    func send(_ data: Data, within limit: Duration) async throws { await recording.take(data) }
    func receive(_ count: Int, within limit: Duration) async throws -> Data { try await recording.give(count) }
    func close() async {}
    var ownAddress: UInt32 { 0xC0A8_0002 }
}
