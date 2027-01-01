import Foundation
import XCTest
@testable import FujiBridgeCore

final class BluetoothTests: XCTestCase {
    private static let id = "11111111-2222-4333-8444-555555555555"

    /// A packed file of `count` bytes; only its head matters here.
    private static func wire(_ count: Int, seed: Int = 7) -> Data {
        Data([0x78, 0x9C] + (2..<count).map { UInt8(truncatingIfNeeded: $0 * seed + $0 / 256) })
    }

    private func session(
        _ camera: FakeBluetoothCamera?,
        power: BluetoothPower = .on,
        pause: Duration = .zero,
        settle: Duration = .zero,
        clientName: String = "FUREZ",
        note: @escaping @Sendable (String) -> Void = { _ in }
    ) -> BluetoothSession {
        var timing = BluetoothSession.Timing()
        timing.retry = .zero
        timing.settle = settle
        timing.scan = .zero
        timing.pairing = .milliseconds(200)
        (timing.silence, timing.look) = (.milliseconds(20), .milliseconds(1))
        timing.pause = pause
        timing.moment = min(pause, .milliseconds(20))
        return BluetoothSession(radio: FakeRadio(state: power, camera: camera), timing: timing, clientName: clientName, note: note)
    }

    private func kind(_ work: () async throws -> some Any) async -> String {
        do {
            _ = try await work()
            return "ok"
        } catch {
            return (error as? BridgeError)?.kind ?? "\(error)"
        }
    }

    // MARK: - Frames

    func testFramesOfTheFileSentOnRealHardware() throws {
        // The published run: 1,463 bytes went as 12 frames of 128 bytes and a last one of 33.
        let frames = try TransferFrames.frames(for: Self.wire(1_463))
        XCTAssertEqual(frames.map(\.count), Array(repeating: 128, count: 12) + [33])
        XCTAssertEqual(Array(frames[1].prefix(6)), [1, 0, 120, 0, 0, 0])
        XCTAssertEqual(Array(frames[12].prefix(6)), [0xFF, 0xFF, 25, 0, 0, 0])
    }

    func testTheSumGetsAPieceOfItsOwnWhereItFindsNoRoom() throws {
        // With the sum, no piece may name more than 120 bytes.
        XCTAssertEqual(try TransferFrames.frames(for: Self.wire(240)).map(\.count), [128, 128, 10])
        XCTAssertEqual(try TransferFrames.frames(for: Self.wire(119)).map(\.count), [127, 10])
        XCTAssertEqual(try TransferFrames.frames(for: Self.wire(118)).map(\.count), [128])
        XCTAssertThrowsError(try TransferFrames.frames(for: Data()))
        XCTAssertNoThrow(try TransferFrames.frames(for: Data(count: TransferFrames.roomInCamera)))
        XCTAssertThrowsError(try TransferFrames.frames(for: Data(count: TransferFrames.roomInCamera + 1)))
    }

    func testSumWrapsAround() {
        XCTAssertEqual(TransferFrames.sum(Data(repeating: 0xFF, count: 300)), UInt16(300 * 255 % 65_536))
    }

    // MARK: - Finding and pairing

    func testFindingsNameTheModelOnly() {
        XCTAssertEqual(BluetoothFinding.model(inAdvertisedName: "12AB3X-E5-12AB3"), "X-E5")
        XCTAssertEqual(BluetoothFinding.model(inAdvertisedName: "X-T50-9876"), "X-T50")
        XCTAssertEqual(BluetoothFinding.model(inAdvertisedName: "Kopfhörer 77"), "Fujifilm-Kamera")
        XCTAssertEqual(BluetoothFinding.model(inAdvertisedName: nil), "Fujifilm-Kamera")
    }

    /// Measured on an X-E5: Device Information holds the number of its type approval, not the name on the camera.
    func testTheTypeNumberOfACameraBecomesItsName() async throws {
        let camera = FakeBluetoothCamera(file: Self.wire(300))
        await camera.configure { $0.model = "FF250001" }
        let subject = session(camera)
        let identity = try await subject.connect(to: Self.id)
        XCTAssertEqual(identity.model, "X-E5")
        let state = await subject.state()
        XCTAssertEqual(state.camera?.model, "X-E5")
        // Another model stays what it says it is, so nothing is written to it.
        XCTAssertEqual(BluetoothIdentity(reported: "FF230003", firmware: "01.12").model, "FF230003")
    }

    func testOnlyCamerasWithTheNewPairingCount() {
        XCTAssertTrue(BluetoothFinding.isCamera(manufacturerData: Data([0xD8, 0x04, 0x01, 0x30]), services: []))
        XCTAssertTrue(BluetoothFinding.isCamera(manufacturerData: nil, services: ["123d8f06-62a1-4935-9322-833c531ee225"]))
        XCTAssertFalse(BluetoothFinding.isCamera(manufacturerData: Data([0xD8, 0x04, 0x02, 0x30]), services: ["180F"]))
        XCTAssertFalse(BluetoothFinding.isCamera(manufacturerData: Data([0xD8]), services: []))
    }

    func testScanPutsTheNearestFirst() async throws {
        let found = try await session(FakeBluetoothCamera(file: Self.wire(300))).scan()
        XCTAssertEqual(found.map(\.model), ["X-E5", "X100VI"])
    }

    func testPairingWaitsForTheDigitsAndComesBackAfterTheDrop() async throws {
        let camera = FakeBluetoothCamera(file: Self.wire(300))
        await camera.configure { $0.unencryptedReads = 3; $0.dropsAfterPairing = 1 }
        let subject = session(camera)
        let identity = try await subject.connect(to: Self.id)
        XCTAssertEqual(identity, BluetoothIdentity(model: "X-E5", firmware: "01.12"))
        let opens = await camera.opens
        XCTAssertEqual(opens, 2)
        // The status goes back as it came, with the last byte marked, on every connection.
        let log = await camera.log
        XCTAssertEqual(log.filter { $0.hasPrefix("pairingStatus") }, Array(repeating: "pairingStatus 07960020", count: 2))
        let name = await camera.clientName
        XCTAssertEqual(name, Data("FUREZ\0".utf8))
        let state = await subject.state()
        XCTAssertEqual(state.camera, identity)
        await subject.disconnect()
        let after = await subject.state()
        XCTAssertNil(after.camera)
    }

    func testTheCameraCanTellClientsApart() async throws {
        let camera = FakeBluetoothCamera(file: Self.wire(300))
        _ = try await session(camera, clientName: "FUREZ iPhone").connect(to: Self.id)
        let name = await camera.clientName
        XCTAssertEqual(name, Data("FUREZ iPhone\0".utf8))
    }

    func testConnectingFailsWithAReason() async throws {
        let cases: [(String, @Sendable (isolated FakeBluetoothCamera) -> Void)] = [
            ("PAIRING_FAILED", { $0.unencryptedReads = .max }),
            ("PAIRING_FAILED", { $0.pairingLost = true }),
            ("PAIRING_FAILED", { $0.missing = [.restoreRequest] }),
            ("PAIRING_FAILED", { $0.status = Data([1, 2]) }),
            ("PAIRING_FAILED", { $0.dropsAfterPairing = .max }),
            ("NO_CAMERA", { $0.answersConnect = false }),
        ]
        for (expected, change) in cases {
            let camera = FakeBluetoothCamera(file: Self.wire(300))
            await camera.configure(change)
            let subject = session(camera)
            let kind = await kind { try await subject.connect(to: Self.id) }
            XCTAssertEqual(kind, expected)
            let (isOpen, remembered) = (await camera.isOpen, await camera.remembered)
            XCTAssertFalse(isOpen)
            XCTAssertNil(remembered)
        }
        let stranger = await kind { try await self.session(nil).connect(to: Self.id) }
        XCTAssertEqual(stranger, "NO_CAMERA")
    }

    // MARK: - A call without a limit

    private func until(_ isTrue: () async -> Bool) async throws {
        while await !isTrue() { try await Task.sleep(for: .milliseconds(1)) }
    }

    func testACallWaitsUntilTheCameraIsSwitchedOn() async throws {
        let camera = FakeBluetoothCamera(file: Self.wire(300))
        // The digits have their time from the moment the camera is there.
        await camera.configure { $0.isAway = true; $0.unencryptedReads = 2 }
        let (id, subject) = (Self.id, session(camera, settle: .milliseconds(20)))
        let heard = PhotoSessionTests.Notes()
        let call = Task { try await subject.call(id) { heard.add($0 ? "silent" : "there") } }
        try await until { heard.all == ["silent"] }
        try await Task.sleep(for: .milliseconds(250))
        await camera.comeIntoReach()
        let identity = try await call.value
        XCTAssertEqual(identity.model, "X-E5")
        XCTAssertEqual(heard.all.prefix(2), ["silent", "there"])
        let opens = await camera.opens
        XCTAssertEqual(opens, 1, "called once, never searched")
        // Over a link that is up nobody has to wait, and nothing is said.
        let again = try await subject.reconnect { _ in XCTFail("silent") }
        XCTAssertEqual(again, identity)
    }

    func testACallEndsWhenNobodyWantsItAnyMore() async throws {
        let camera = FakeBluetoothCamera(file: Self.wire(300))
        await camera.configure { $0.isAway = true; $0.remembered = Self.id }
        let (id, subject) = (Self.id, session(camera))
        let first = Task { try await subject.call(id) }
        try await until { await camera.isCalled }
        // This one still waits for its turn.
        let second = Task { try await subject.reconnect { _ in } }
        try await Task.sleep(for: .milliseconds(20))
        await subject.disconnect()
        let kinds = (await kind { try await first.value }, await kind { try await second.value })
        XCTAssertEqual([kinds.0, kinds.1], ["DISCONNECTED", "DISCONNECTED"])
        let opens = await camera.opens
        XCTAssertEqual(opens, 1)
        // Somebody who waits at the phone hears after some seconds that it is not there, and the next call is a new one.
        let kind = await kind { try await subject.connect(to: Self.id) }
        XCTAssertEqual(kind, "NO_CAMERA")
        let third = Task { try await subject.call(id) }
        try await until { await camera.isCalled }
        await camera.comeIntoReach()
        let identity = try await third.value
        XCTAssertEqual(identity.model, "X-E5")
    }

    func testACallSaysWhenBluetoothIsSwitchedOff() async throws {
        let camera = FakeBluetoothCamera(file: Self.wire(300))
        await camera.configure { $0.isAway = true }
        let (id, subject) = (Self.id, session(camera))
        let call = Task { try await subject.call(id) }
        try await until { await camera.isCalled }
        await camera.configure { $0.isRadioOff = true }
        await camera.close()
        let kind = await kind { try await call.value }
        XCTAssertEqual(kind, "BLUETOOTH_OFF")
    }

    /// Four times on the first day with a camera that was there all the time: the next call was always answered.
    func testACameraThatSeemsToHaveForgottenThisDeviceIsCalledAgain() async throws {
        let camera = FakeBluetoothCamera(file: Self.wire(300))
        let subject = session(camera)
        await camera.configure { $0.forgetsFor = 2 }
        _ = try await subject.connect(to: Self.id)
        await subject.disconnect()
        await camera.configure { $0.forgetsFor = 3 }
        _ = try await subject.call(Self.id)
        let state = await subject.state()
        XCTAssertEqual(state.camera?.model, "X-E5")
    }

    /// The page and the background may call at the same time.
    func testASecondCallKeepsTheConnectionOfTheFirst() async throws {
        let camera = FakeBluetoothCamera(file: Self.wire(300))
        let subject = session(camera)
        async let first = subject.call(Self.id)
        async let second = subject.call(Self.id)
        _ = try await (first, second)
        let opens = await camera.opens
        XCTAssertEqual(opens, 1)
    }

    func testACallGivesUpWhereWaitingWouldNotHelp() async {
        for (expected, power, lost) in [("BLUETOOTH_OFF", BluetoothPower.off, false), ("PAIRING_FAILED", .on, true)] {
            let camera = FakeBluetoothCamera(file: Self.wire(300))
            await camera.configure { $0.pairingLost = lost }
            let subject = session(camera, power: power)
            let kind = await kind { try await subject.call(Self.id) }
            XCTAssertEqual(kind, expected)
        }
    }

    func testBluetoothOffOrForbidden() async {
        for (power, expected) in [(BluetoothPower.off, "BLUETOOTH_OFF"), (.denied, "BLUETOOTH_DENIED"), (.unsupported, "BLUETOOTH_OFF"),
                                  (.unknown, "BLUETOOTH_DENIED")] {
            let subject = session(FakeBluetoothCamera(file: Self.wire(300)), power: power)
            let kind = await kind { try await subject.scan() }
            XCTAssertEqual(kind, expected)
        }
    }

    // MARK: - Backup

    func testBackupBringsTheVeryBytes() async throws {
        for (size, trailer) in [(1_463, false), (120, true), (121, false), (240, true), (1_648, false)] {
            let camera = FakeBluetoothCamera(file: Self.wire(size))
            await camera.configure { $0.hasTrailer = trailer }
            let subject = session(camera)
            _ = try await subject.connect(to: Self.id)
            let file = try await subject.backup()
            XCTAssertEqual(file, BluetoothFile(wire: Self.wire(size), size: 70_524))
            let result = await camera.result
            XCTAssertEqual(result, Data([3, 0]))
        }
    }

    /// An X-E5 sends nothing in place of the last piece when the file is a whole number of pieces long (read in its
    /// firmware, seen twice in a row on 1 January 2027 with 1800 bytes): cut another way the same file comes whole.
    func testAFileThatIsAWholeNumberOfPiecesLongComesWhole() async throws {
        for size in [1_680, 1_800, 1_785] {
            let camera = FakeBluetoothCamera(file: Self.wire(size))
            await camera.configure { $0.paddedTo = 248; $0.sendsSumAlone = true }
            let subject = session(camera)
            _ = try await subject.connect(to: Self.id)
            let file = try await subject.backup()
            XCTAssertEqual(file.wire, Self.wire(size))
            let last = await camera.pieceSize
            XCTAssertEqual(last, size % 120 == 0 ? 119 : 120)
        }
    }

    /// Cameras cut the same file differently: counted from 0 or 1, padded, the sum alone, a piece twice.
    func testBackupTakesEveryKnownWayToCutAFile() async throws {
        let ways: [@Sendable (isolated FakeBluetoothCamera) -> Void] = [
            { $0.firstPiece = 1 },
            { $0.paddedTo = 248 },
            { $0.sendsSumAlone = true },
            { $0.repeatsPiece = 0 },
            { $0.repeatsPiece = 3 },
            { $0.greetsListener = true },
            { $0.firstPiece = 1; $0.paddedTo = 130; $0.sendsSumAlone = true },
        ]
        for (index, way) in ways.enumerated() {
            let camera = FakeBluetoothCamera(file: Self.wire(2_129))
            await camera.configure(way)
            let subject = session(camera)
            _ = try await subject.connect(to: Self.id)
            do {
                let file = try await subject.backup()
                XCTAssertEqual(file.wire, Self.wire(2_129), "way \(index)")
            } catch {
                XCTFail("way \(index): \((error as? BridgeError)?.message ?? "\(error)")")
            }
        }
    }

    /// Without the subscription an X-T50 starts no backup at all.
    func testListensForTheLocationRequestBeforeAnyTransfer() async throws {
        let camera = FakeBluetoothCamera(file: Self.wire(300))
        let subject = session(camera)
        _ = try await subject.connect(to: Self.id)
        _ = try await subject.backup()
        // A camera without this characteristic may do without.
        let plain = FakeBluetoothCamera(file: Self.wire(300))
        await plain.configure { $0.missing = [.locationRequest]; $0.wantsLocationListener = false }
        let other = session(plain)
        _ = try await other.connect(to: Self.id)
        _ = try await other.backup()
    }

    /// What an X-E5 is known to keep a new client for: its name, then every state it can report.
    func testSettlesInCompletelyAndIsRemembered() async throws {
        let camera = FakeBluetoothCamera(file: Self.wire(300))
        let subject = session(camera)
        _ = try await subject.connect(to: Self.id)
        let (listens, remembered) = (await camera.listens, await camera.remembered)
        XCTAssertEqual(listens, FujiCharacteristic.listened)
        XCTAssertEqual(remembered, Self.id)
        // One state less is no reason to give the camera up.
        let other = FakeBluetoothCamera(file: Self.wire(300))
        await other.configure { $0.missing = [.networkName]; $0.refusesListening = [.imageState] }
        let second = session(other)
        _ = try await second.connect(to: Self.id)
        _ = try await second.backup()
        let rest = await other.listens
        XCTAssertEqual(rest.count, FujiCharacteristic.listened.count - 2 + 2)
    }

    /// Without KOPPLUNG on its screen a camera hangs up on a client it does not know, right after the greeting.
    func testSaysWhenTheCameraDoesNotKnowThisMac() async throws {
        let camera = FakeBluetoothCamera(file: Self.wire(300))
        await camera.configure { $0.dropsAfterPairing = .max }
        do {
            _ = try await session(camera).connect(to: Self.id)
            XCTFail("connected")
        } catch let error as BridgeError {
            XCTAssertTrue(error.message.contains("KOPPLUNG"), error.message)
        }
    }

    /// An X-T50 stopped answering its buttons when a client read the status twice.
    func testReadsTheStatusOnceOnAConnection() async throws {
        let camera = FakeBluetoothCamera(file: Self.wire(300))
        let subject = session(camera)
        _ = try await subject.connect(to: Self.id)
        _ = try await subject.backup()
        let reads = await camera.reads
        XCTAssertEqual(reads.filter { $0 == .pairingStatus }.count, 1)
    }

    /// Asked again in the same second, the camera answers "busy". That happens once, then the session knows.
    func testGivesTheCameraABreakBetweenTransfers() async throws {
        let camera = FakeBluetoothCamera(file: Self.wire(300))
        await camera.configure { $0.isBusyAfterTransfer = true }
        let subject = session(camera, pause: .milliseconds(150))
        _ = try await subject.connect(to: Self.id)
        for _ in 0..<4 { _ = try await subject.backup() }
        let asked = await camera.log.filter { $0.hasPrefix("backupRequest") }.count
        XCTAssertEqual(asked, 5)
    }

    // MARK: - Notes for the log

    func testNotesSayWhereAConnectionEnded() async throws {
        let camera = FakeBluetoothCamera(file: Self.wire(300))
        await camera.configure { $0.dropsAfterPairing = 1 }
        let (stream, sink) = AsyncStream.makeStream(of: String.self)
        let subject = session(camera) { sink.yield($0) }
        _ = try await subject.connect(to: Self.id)
        _ = try await subject.backup()
        sink.finish()
        let notes = await stream.reduce(into: [String]()) { $0.append($1) }.joined(separator: "\n")
        XCTAssertTrue(notes.contains("attempt 1: closed at greeting"), notes)
        XCTAssertTrue(notes.contains("attempt 2: connected"), notes)
        XCTAssertTrue(notes.contains("backup: whole"), notes)
        // The status is a number the camera gives out for this client, so only its last byte is named.
        XCTAssertFalse(notes.contains("0796"), notes)
        XCTAssertFalse(notes.contains(Self.id), notes)
    }

    /// The log has to say what the camera sent, because nobody can look over its shoulder.
    func testNotesSayWhatAFailedTransferLookedLike() async throws {
        let camera = FakeBluetoothCamera(file: Self.wire(700))
        await camera.configure { $0.skipsPiece = 2 }
        let (stream, sink) = AsyncStream.makeStream(of: String.self)
        let subject = session(camera) { sink.yield($0) }
        _ = try await subject.connect(to: Self.id)
        _ = await kind { try await subject.backup() }
        await camera.configure { $0.skipsPiece = nil; $0.refusesFrame = 3 }
        _ = await kind { try await subject.restore(Self.wire(1_463)) }
        sink.finish()
        let notes = await stream.reduce(into: [String]()) { $0.append($1) }.joined(separator: "\n")
        XCTAssertTrue(notes.contains("Stück 3 statt 2"), notes)
        XCTAssertTrue(notes.contains("1:0/120/126 2:1/120/126 3:3/120/126"), notes)
        XCTAssertTrue(notes.contains("piece 4 of 13"), notes)
    }

    func testADamagedBackupIsRefusedAndTheCameraToldSo() async throws {
        let cases: [(String, @Sendable (isolated FakeBluetoothCamera) -> Void)] = [
            ("TRANSFER_FAILED", { $0.damagesSum = true }),
            ("TRANSFER_FAILED", { $0.skipsPiece = 2 }),
            ("TRANSFER_FAILED", { $0.endsEarly = true }),
            ("CAMERA_BUSY", { $0.isBusy = true }),
            ("TIMEOUT", { $0.isSilent = true }),
        ]
        for (expected, change) in cases {
            let camera = FakeBluetoothCamera(file: Self.wire(700))
            await camera.configure(change)
            let subject = session(camera)
            _ = try await subject.connect(to: Self.id)
            let kind = await kind { try await subject.backup() }
            XCTAssertEqual(kind, expected)
            let result = await camera.result
            XCTAssertEqual(result, Data([0, 0]))
        }
    }

    func testNothingMovesWithoutALink() async {
        let subject = session(FakeBluetoothCamera(file: Self.wire(300)))
        let backup = await kind { try await subject.backup() }
        let restore = await kind { try await subject.restore(Self.wire(300)) }
        XCTAssertEqual([backup, restore], ["DISCONNECTED", "DISCONNECTED"])
    }

    // MARK: - Restore

    func testRestoreArrivesWhole() async throws {
        for size in [2, 119, 120, 121, 240, 1_463, 1_648] {
            let camera = FakeBluetoothCamera(file: Self.wire(300))
            let subject = session(camera)
            _ = try await subject.connect(to: Self.id)
            let wire = Self.wire(size, seed: 13)
            try await subject.restore(wire)
            let (kept, result) = (await camera.file, await camera.result)
            XCTAssertEqual(kept, wire, "\(size)")
            XCTAssertEqual(result, Data([3, 0]))
        }
    }

    func testARestoreThatBreaksOffLeavesTheCameraAsItWas() async throws {
        let cases: [(String, Data?, @Sendable (isolated FakeBluetoothCamera) -> Void)] = [
            ("TRANSFER_FAILED", Data([0, 0]), { $0.refusesFrame = 3 }),
            ("CAMERA_BUSY", Data([2, 0]), { $0.isBusy = true }),
            ("TIMEOUT", Data([2, 0]), { $0.isSilent = true }),
            ("DISCONNECTED", nil, { $0.closesAtFrame = 4 }),
            ("TRANSFER_FAILED", nil, { $0.writeLimit = 129 }),
        ]
        for (expected, told, change) in cases {
            let camera = FakeBluetoothCamera(file: Self.wire(300))
            await camera.configure(change)
            let subject = session(camera)
            _ = try await subject.connect(to: Self.id)
            let kind = await kind { try await subject.restore(Self.wire(1_463)) }
            XCTAssertEqual(kind, expected)
            let (kept, result) = (await camera.file, await camera.result)
            XCTAssertEqual(kept, Self.wire(300))
            XCTAssertEqual(result, told)
        }
    }

    func testAFileOfAnyLengthArrives() async throws {
        for length in [10, 117, 118, 119, 120, 121, 238, 239, 240, 241] {
            let camera = FakeBluetoothCamera(file: Self.wire(300))
            let subject = session(camera)
            _ = try await subject.connect(to: Self.id)
            try await subject.restore(Self.wire(length))
            let kept = await camera.file
            XCTAssertEqual(kept, Self.wire(length))
        }
    }

    // MARK: - Parts of an update

    func testAnOfferIsOverWhenTheCameraRefusesTheFile() async throws {
        for refuses in [true, false] {
            let camera = FakeBluetoothCamera(file: Self.wire(300))
            await camera.configure { $0.refusesFile = refuses }
            let subject = session(camera)
            _ = try await subject.connect(to: Self.id)
            let (stream, sink) = AsyncStream.makeStream(of: Int.self)
            let taken = try await subject.offer(Self.wire(1_463)) { sent, total in
                XCTAssertEqual(total, 1_463)
                sink.yield(sent)
            }
            sink.finish()
            XCTAssertEqual(taken, !refuses)
            let sent = await stream.reduce(into: [Int]()) { $0.append($1) }
            XCTAssertEqual(sent, (1...12).map { $0 * 120 } + [1_463])
            let (kept, refused, result) = (await camera.file, await camera.refusedFile, await camera.result)
            XCTAssertEqual(kept, refuses ? Self.wire(300) : Self.wire(1_463))
            XCTAssertEqual(refused, refuses ? Self.wire(1_463) : nil)
            XCTAssertEqual(result, Data([refuses ? 0 : 3, 0]))
        }
    }

    /// A packet of 247 bytes has room for 244, and a phone may agree on less with the camera.
    func testAFastOfferFillsWhatTheConnectionCarries() async throws {
        for (limit, piece) in [(512, 234), (244, 234), (182, 172), (130, 120)] {
            let camera = FakeBluetoothCamera(file: Self.wire(300))
            await camera.configure { ($0.refusesFile, $0.writeLimit) = (true, limit) }
            let subject = session(camera)
            _ = try await subject.connect(to: Self.id)
            let taken = try await subject.offer(Self.wire(16_400), fast: true)
            XCTAssertFalse(taken)
            let (told, refused, frames) = (await camera.pieceSize, await camera.refusedFile, await camera.frames)
            XCTAssertEqual(told, piece)
            XCTAssertEqual(refused, Self.wire(16_400))
            XCTAssertEqual(frames.count, (16_400 + piece - 1) / piece)
            XCTAssertLessThanOrEqual(frames.map(\.count).max() ?? 0, limit)
            // Settings go as they always went, also right after it.
            await camera.configure { $0.refusesFile = false }
            try await subject.restore(Self.wire(1_463))
            let after = await camera.pieceSize
            XCTAssertEqual(after, 120)
        }
    }

    func testACameraThatWantsNoLargePiecesSaysSo() async throws {
        let camera = FakeBluetoothCamera(file: Self.wire(300))
        await camera.configure { ($0.refusesFile, $0.largestPiece) = (true, 120) }
        let subject = session(camera)
        _ = try await subject.connect(to: Self.id)
        let kind = await kind { try await subject.offer(Self.wire(1_463), fast: true) }
        XCTAssertEqual(kind, "TRANSFER_FAILED")
        let taken = try await subject.offer(Self.wire(1_463))
        XCTAssertFalse(taken)
        let refused = await camera.refusedFile
        XCTAssertEqual(refused, Self.wire(1_463))
    }

    func testAnOfferThatBreaksOffIsAFailure() async throws {
        let cases: [(String, @Sendable (isolated FakeBluetoothCamera) -> Void)] = [
            ("TRANSFER_FAILED", { $0.refusesFrame = 3 }),
            ("CAMERA_BUSY", { $0.isBusy = true }),
            ("DISCONNECTED", { $0.closesAtFrame = 12 }),
        ]
        for (expected, change) in cases {
            let camera = FakeBluetoothCamera(file: Self.wire(300))
            await camera.configure(change)
            let subject = session(camera)
            _ = try await subject.connect(to: Self.id)
            let kind = await kind { try await subject.offer(Self.wire(1_463)) }
            XCTAssertEqual(kind, expected)
        }
    }

    // MARK: - JSON-RPC

    private func call(_ service: BridgeService, _ json: String) async throws -> [String: Any] {
        let reply = await service.handle(Data(json.utf8))
        return try XCTUnwrap(JSONSerialization.jsonObject(with: try XCTUnwrap(reply)) as? [String: Any])
    }

    private func errorKind(_ response: [String: Any]) -> String? {
        ((response["error"] as? [String: Any])?["data"] as? [String: Any])?["kind"] as? String
    }

    func testMethodsOverJSONRPC() async throws {
        let camera = FakeBluetoothCamera(file: Self.wire(300))
        let service = BridgeService(provider: FixedProvider(camera: nil), version: "test", cameraWait: .zero, bluetooth: session(camera))
        let before = try await call(service, #"{"jsonrpc":"2.0","id":1,"method":"bluetooth.state"}"#)
        XCTAssertEqual((before["result"] as? [String: Any])?["power"] as? String, "on")
        XCTAssertNil((before["result"] as? [String: Any])?["camera"] as? [String: Any])
        let scan = try await call(service, #"{"jsonrpc":"2.0","id":2,"method":"bluetooth.scan"}"#)
        XCTAssertEqual(((scan["result"] as? [String: Any])?["cameras"] as? [[String: Any]])?.count, 2)
        let connect = try await call(service, #"{"jsonrpc":"2.0","id":3,"method":"bluetooth.connect","params":{"id":"\#(Self.id)"}}"#)
        XCTAssertEqual((connect["result"] as? [String: Any])?["model"] as? String, "X-E5")
        let backup = try await call(service, #"{"jsonrpc":"2.0","id":4,"method":"bluetooth.backup"}"#)
        XCTAssertEqual((backup["result"] as? [String: Any])?["base64"] as? String, Self.wire(300).base64EncodedString())

        let wire = Self.wire(500).base64EncodedString()
        let unconfirmed = try await call(service, #"{"jsonrpc":"2.0","id":5,"method":"bluetooth.restore","params":{"base64":"\#(wire)","confirm":false}}"#)
        XCTAssertEqual(errorKind(unconfirmed), "INVALID_PARAMS")
        let unpacked = try await call(service, #"{"jsonrpc":"2.0","id":6,"method":"bluetooth.restore","params":{"base64":"RlVKSQ==","confirm":true}}"#)
        XCTAssertEqual(errorKind(unpacked), "INVALID_PARAMS")
        let untouched = await camera.file
        XCTAssertEqual(untouched, Self.wire(300))
        let restore = try await call(service, #"{"jsonrpc":"2.0","id":7,"method":"bluetooth.restore","params":{"base64":"\#(wire)","confirm":true}}"#)
        XCTAssertNotNil(restore["result"])
        let kept = await camera.file
        XCTAssertEqual(kept, Self.wire(500))
        await camera.configure { $0.refusesFile = true }
        let hasty = try await call(service, #"{"jsonrpc":"2.0","id":9,"method":"bluetooth.offer","params":{"base64":"\#(wire)","confirm":false}}"#)
        XCTAssertEqual(errorKind(hasty), "INVALID_PARAMS")
        let offer = try await call(service, #"{"jsonrpc":"2.0","id":10,"method":"bluetooth.offer","params":{"base64":"\#(wire)","confirm":true}}"#)
        XCTAssertEqual((offer["result"] as? [String: Any])?["taken"] as? Bool, false)
        let gone = try await call(service, #"{"jsonrpc":"2.0","id":8,"method":"bluetooth.connect","params":{"id":"kamera"}}"#)
        XCTAssertEqual(errorKind(gone), "INVALID_PARAMS")
    }

    func testWithoutBluetoothTheServiceSaysSo() async throws {
        let service = BridgeService(provider: FixedProvider(camera: nil), version: "test", cameraWait: .zero)
        let state = try await call(service, #"{"jsonrpc":"2.0","id":1,"method":"bluetooth.state"}"#)
        XCTAssertEqual((state["result"] as? [String: Any])?["power"] as? String, "unsupported")
        let backup = try await call(service, #"{"jsonrpc":"2.0","id":2,"method":"bluetooth.backup"}"#)
        XCTAssertEqual(errorKind(backup), "BLUETOOTH_OFF")
    }
}
