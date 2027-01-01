import Foundation
import XCTest
@testable import FujiBridgeCore

final class PictureWatchTests: XCTestCase {
    private static let id = "11111111-2222-4333-8444-555555555555"

    private struct Setup {
        var session: BluetoothSession
        var watch: PictureWatch
        var camera: FakeBluetoothCamera
        var memory: FakePictureMemory
        var notes: PhotoSessionTests.Notes
        var reports: PhotoSessionTests.Notes
    }

    private func setup(wanted: Bool) async -> Setup {
        let (memory, notes, reports) = (FakePictureMemory(isWanted: wanted), PhotoSessionTests.Notes(), PhotoSessionTests.Notes())
        let watch = PictureWatch(memory: memory, note: { notes.add($0) }, onReport: { reports.add("\($0)") })
        let camera = FakeBluetoothCamera(file: Data())
        await camera.configure {
            $0.remembered = Self.id
            $0.heard = { watch.heard($0, $1) }
        }
        var timing = BluetoothSession.Timing()
        (timing.settle, timing.retry) = (.zero, .milliseconds(1))
        let session = BluetoothSession(radio: FakeRadio(camera: camera), timing: timing, note: { notes.add($0) }, pictures: watch)
        return Setup(session: session, watch: watch, camera: camera, memory: memory, notes: notes, reports: reports)
    }

    private func told(_ camera: FakeBluetoothCamera) async -> [String] {
        await camera.log.filter { $0.hasPrefix("newPictures") || $0.hasPrefix("rawOverNetwork") }
    }

    func testNothingIsChangedOnACameraUntilSomebodyWantsIt() async throws {
        let it = await setup(wanted: false)
        _ = try await it.session.connect(to: Self.id)
        await it.camera.report(.imageState, [1, 0])
        let log = await told(it.camera)
        XCTAssertEqual(log, [])
        XCTAssertEqual(it.reports.all, [])
        XCTAssertFalse(it.watch.isWaiting)
    }

    func testTheOrderComesAfterTheRawFilesAreOff() async throws {
        let it = await setup(wanted: true)
        await it.camera.configure { $0.rawOverNetwork = 1 }
        _ = try await it.session.connect(to: Self.id)
        let log = await told(it.camera)
        XCTAssertEqual(log, ["rawOverNetwork 02", "newPictures 0100"])
        XCTAssertEqual(it.memory.told, [Self.id: 1])
    }

    /// It is a setting of the camera.
    func testACameraThatKnowsTheOrderDoesNotHearItAgain() async throws {
        for shows in [true, false] {
            let it = await setup(wanted: true)
            await it.camera.configure { $0.showsOrder = shows }
            for _ in 1...2 {
                _ = try await it.session.connect(to: Self.id)
                await it.session.disconnect()
            }
            let log = await told(it.camera)
            XCTAssertEqual(log.count, shows ? 1 : 2, "\(log)")
        }
    }

    func testWithoutTheSwitchForRawFilesInPlaceNothingIsOrdered() async throws {
        let it = await setup(wanted: true)
        await it.camera.configure { ($0.rawOverNetwork, $0.refusesRaw) = (1, true) }
        _ = try await it.session.connect(to: Self.id)
        let sends = await it.camera.sendsPictures
        XCTAssertFalse(sends, "every RAW file would come along")
    }

    func testSwitchedOffTheCameraIsAsItWas() async throws {
        let it = await setup(wanted: true)
        await it.camera.configure { $0.rawOverNetwork = 1 }
        _ = try await it.session.connect(to: Self.id)
        it.memory.isWanted = false
        await it.session.settlePictures()
        let (sends, raw) = (await it.camera.sendsPictures, await it.camera.rawOverNetwork)
        XCTAssertFalse(sends)
        XCTAssertEqual(raw, 1)
        XCTAssertEqual(it.memory.told, [:])
        await it.session.settlePictures()
        let log = await told(it.camera)
        XCTAssertEqual(log.count, 4, "once is enough")
    }

    func testACameraOutOfReachHearsOfItWithTheNextConnection() async throws {
        let it = await setup(wanted: true)
        _ = try await it.session.connect(to: Self.id)
        await it.session.disconnect()
        it.memory.isWanted = false
        await it.session.settlePictures()
        XCTAssertEqual(it.memory.told, [Self.id: 0], "it still has the order")
        _ = try await it.session.connect(to: Self.id)
        let sends = await it.camera.sendsPictures
        XCTAssertFalse(sends)
        XCTAssertEqual(it.memory.told, [:])
    }

    func testTheRawFilesAreOffAgainAfterALookAtTheCard() async throws {
        for wanted in [true, false] {
            let it = await setup(wanted: wanted)
            _ = try await it.session.connect(to: Self.id)
            _ = try await it.session.openNetwork(within: .milliseconds(50), retry: .milliseconds(1))
            let open = await it.camera.rawOverNetwork
            XCTAssertEqual(open, 1, "the page with the photos shows RAW files as before")
            await it.session.disconnect()
            let after = await it.camera.rawOverNetwork
            XCTAssertEqual(after, wanted ? 2 : 1)
        }
    }

    /// An X-E5 switches them off with 2 and says no to 0, others know no 2.
    func testRawFilesAreSwitchedOffInTheWordsOfTheCamera() async throws {
        for (choices, off) in [([1, 2, 3], 2), ([0, 1], 0)] as [([UInt8], UInt8)] {
            let it = await setup(wanted: true)
            await it.camera.configure { ($0.rawChoices, $0.rawOverNetwork) = (choices, 1) }
            _ = try await it.session.connect(to: Self.id)
            let (raw, sends) = (await it.camera.rawOverNetwork, await it.camera.sendsPictures)
            XCTAssertEqual(raw, off)
            XCTAssertTrue(sends)
        }
    }

    func testTheValueFromBeforeIsRememberedOnce() async throws {
        let it = await setup(wanted: true)
        await it.camera.configure { $0.rawOverNetwork = 1 }
        for _ in 1...2 {
            _ = try await it.session.connect(to: Self.id)
            await it.session.disconnect()
        }
        XCTAssertEqual(it.memory.told, [Self.id: 1])
    }

    func testHearsWhetherPicturesWait() async throws {
        let it = await setup(wanted: true)
        _ = try await it.session.connect(to: Self.id)
        for report: [UInt8] in [[1, 0], [1, 0x80], [0, 0], [0, 0x80], []] { await it.camera.report(.imageState, report) }
        XCTAssertEqual(it.reports.all, ["true", "true", "false", "false", "false"])
        XCTAssertEqual(it.watch.reports, 2)
        await it.camera.report(.accessPointState, [1, 0x80])
        XCTAssertEqual(it.watch.isNetworkOpen, true)
        await it.camera.report(.accessPointState, [0, 0x80])
        XCTAssertEqual(it.watch.isNetworkOpen, false)
    }

    func testAsksACameraThatShowsItWhatItReportedBefore() async throws {
        let it = await setup(wanted: true)
        await it.camera.configure { $0.imageState = 1 }
        _ = try await it.session.connect(to: Self.id)
        XCTAssertEqual(it.reports.all, ["true"])
        XCTAssertTrue(it.memory.isWaiting)
    }

    func testACameraWithoutTheOrderStaysAsItIs() async throws {
        let it = await setup(wanted: true)
        await it.camera.configure { $0.missing = [.newPictures] }
        _ = try await it.session.connect(to: Self.id)
        let log = await told(it.camera)
        XCTAssertEqual(log, [])
        XCTAssertEqual(it.memory.told, [:])
    }

    /// iOS keeps the connection when it takes the app out of memory, and starts it again when the camera reports something.
    func testAConnectionTheSystemHasHeldIsNotGreetedAgain() async throws {
        let it = await setup(wanted: true)
        await it.camera.configure { $0.isHeld = true }
        _ = try await it.session.connect(to: Self.id)
        let (name, listens, sends) = (await it.camera.clientName, await it.camera.listens, await it.camera.sendsPictures)
        XCTAssertNil(name)
        XCTAssertTrue(listens.contains(.imageState))
        XCTAssertTrue(sends)
        await it.session.disconnect()
        _ = try await it.session.connect(to: Self.id)
        let greeted = await it.camera.clientName
        XCTAssertNotNil(greeted)
    }

    func testTheLogNamesNoCamera() async throws {
        let it = await setup(wanted: true)
        _ = try await it.session.connect(to: Self.id)
        await it.camera.report(.imageState, [1, 0])
        XCTAssertTrue(it.notes.all.contains("New photos: some wait"))
        XCTAssertFalse(it.notes.all.joined().contains(Self.id))
    }
}
