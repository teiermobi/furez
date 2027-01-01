import Foundation

/// New pictures, brought to this device right after they were taken. The camera has said over Bluetooth that some wait
/// (`PictureWatch`) and has opened its Wi-Fi by itself: this device joins it, takes everything that waits and leaves again.
public actor PhotoArrivals {
    public struct Timing: Sendable {
        /// How long the camera may take to open its network once it has said that pictures wait.
        public var launch: Duration = .seconds(6)
        public var look: Duration = .milliseconds(300)
        /// How long it may take to get a picture ready.
        public var ready: Duration = .seconds(20)
        /// The camera gives a picture 60 seconds and a RAW file ten minutes. Pieces that arrive do not make it more.
        public var picture: Duration = .seconds(55)
        public var raw: Duration = .seconds(590)
        /// From one part of an answer to the next.
        public var answer: Duration = .seconds(15)
        public var farewell: Duration = .seconds(5)
        /// Bytes asked for at once. An X-E5 takes up to 12,582,880.
        public var piece = 8 * 1024 * 1024
        public var lastPiece = 64 * 1024
        /// The way from the network to the camera.
        public var way = PhotoSession.Timing()

        public init() {}
    }

    /// What is going on, for whoever looks at the app.
    public enum Stage: String, Sendable {
        case closed
        /// This device joins the camera's Wi-Fi.
        case network
        /// The system waits for the permission to reach devices on the local network.
        case permit
        case pictures
    }

    public struct Progress: Equatable, Sendable {
        /// Which picture of how many, as far as the camera has said so.
        public var at: Int
        public var count: Int
        public var received: Int64
        public var size: Int64
    }

    private let bluetooth: BluetoothSession
    private let watch: PictureWatch
    private let access: any CameraNetworkAccess
    private let clientName: String
    private let timing: Timing
    /// One line for the log. Never a name, an id or a value of the camera.
    private let note: @Sendable (String) -> Void
    private let onStage: @Sendable (Stage) -> Void
    private let onProgress: @Sendable (Progress) -> Void
    private var isUnderWay = false
    private var isStopped = false
    private var isEnough = false
    private var queue: PhotoQueue?

    public init(
        bluetooth: BluetoothSession,
        watch: PictureWatch,
        access: any CameraNetworkAccess,
        clientName: String = "FUREZ",
        timing: Timing = Timing(),
        note: @escaping @Sendable (String) -> Void = { _ in },
        onStage: @escaping @Sendable (Stage) -> Void = { _ in },
        onProgress: @escaping @Sendable (Progress) -> Void = { _ in }
    ) {
        self.bluetooth = bluetooth
        self.watch = watch
        self.access = access
        self.clientName = clientName
        self.timing = timing
        self.note = note
        self.onStage = onStage
        self.onProgress = onProgress
    }

    /// Brings everything that waits and returns how many pictures came. Each one lies in a folder of its own in `directory`,
    /// under its own name, before `take` is called with it. Throws only if none came: what the camera could not hand out it
    /// offers again, and `PictureWatch.isWaiting` says so.
    public func fetch(into directory: URL, take: @escaping @Sendable (URL) async -> Void) async throws -> Int {
        guard !isUnderWay else { throw BridgeError.networkBusy }
        (isUnderWay, isStopped, isEnough) = (true, false, false)
        defer { isUnderWay = false }
        let start = ContinuousClock.now
        let known = watch.reports
        var came = 0
        do {
            enter(.network)
            let network = try await bluetooth.network()
            try await waitForNetwork()
            try check()
            let asked = ContinuousClock.now
            try await access.join(network)
            note(String(format: "New photos: joined the camera's Wi-Fi after %.1f s", PhotoNote.seconds(since: asked)))
            do {
                let all = try await receive(into: directory, count: &came, take)
                await access.leave(network)
                if all { watch.allCame(since: known) }
            } catch {
                await access.leave(network)
                throw error
            }
            note(String(format: "New photos: done, %d in %.1f s", came, PhotoNote.seconds(since: start)))
        } catch {
            note(String(format: "New photos: ended after %d and %.1f s, %@", came, PhotoNote.seconds(since: start), PhotoNote.word(error)))
            enter(.closed)
            if came == 0 { throw Self.readable(error) }
            return came
        }
        enter(.closed)
        return came
    }

    /// Nobody wants them now. The camera keeps what has not arrived.
    public func stop() async {
        isStopped = true
        await queue?.drop()
    }

    /// Somebody wants the camera for something else. The picture that is on its way still comes, the others wait.
    public func enough() {
        isEnough = true
        if queue == nil { isStopped = true }
    }

    /// What arrived whole in an earlier run of the app and was not taken any more. Halves are thrown away.
    public static func left(in directory: URL) -> [URL] {
        let files = FileManager.default
        let folders = (try? files.contentsOfDirectory(at: directory, includingPropertiesForKeys: nil)) ?? []
        return folders.flatMap { folder -> [URL] in
            let whole = ((try? files.contentsOfDirectory(at: folder, includingPropertiesForKeys: nil)) ?? [])
                .filter { $0.lastPathComponent != part }
            if whole.isEmpty { try? files.removeItem(at: folder) }
            return whole
        }
    }

    // MARK: - Steps

    private static let part = ".part"

    /// The camera opens its network by itself. When it has closed it again, it opens it anew for a device that connects while
    /// pictures wait. One that says nothing may have opened it all the same: joining tells.
    private func waitForNetwork() async throws {
        try await listenForNetwork()
        guard watch.isNetworkOpen == false else { return }
        note("New photos: the camera's Wi-Fi is closed, connected once more")
        await bluetooth.disconnect()
        _ = try await bluetooth.reconnect()
        try await listenForNetwork()
        if watch.isNetworkOpen == false { throw BridgeError.networkBusy }
    }

    private func listenForNetwork() async throws {
        let end = ContinuousClock.now + timing.launch
        await bluetooth.lookAtNetwork()
        while watch.isNetworkOpen != true, ContinuousClock.now < end {
            try check()
            try await Task.sleep(for: timing.look)
            await bluetooth.lookAtNetwork()
        }
    }

    /// True if nothing is left on the camera.
    private func receive(
        into directory: URL, count came: inout Int, _ take: @Sendable (URL) async -> Void
    ) async throws -> Bool {
        let connection = try await CameraReach(
            access: access, clientName: clientName, timing: timing.way, note: note
        ).connection {
            try await self.check()
        } permit: {
            await self.enter(.permit)
        }
        let queue = PhotoQueue(connection: connection, timing: timing)
        self.queue = queue
        defer { self.queue = nil }
        do {
            try check()
            enter(.pictures)
            try await queue.open()
            var waiting: Int?
            while !isEnough, let offer = try await queue.next(within: timing.ready) {
                let total = came + max(1, offer.waiting ?? 1)
                let start = ContinuousClock.now
                let file = try await bring(offer, came + 1, of: total, from: queue, into: directory)
                came += 1
                note(String(format: "New photos: %d of %d, %.1f MB in %.1f s", came, total,
                            Double(offer.size) / 1_000_000, PhotoNote.seconds(since: start)))
                await take(file)
                waiting = offer.waiting.map { $0 - 1 }
                if waiting == 0 { break }
            }
            note("New photos: \(await queue.farewell() ? "the camera says goodbye" : "no goodbye from the camera")")
            return (waiting ?? (isEnough ? 1 : 0)) == 0
        } catch {
            await queue.drop()
            throw error
        }
    }

    private func bring(_ offer: PhotoQueue.Offer, _ at: Int, of count: Int, from queue: PhotoQueue, into directory: URL) async throws -> URL {
        let files = FileManager.default
        let folder = directory.appendingPathComponent(UUID().uuidString, isDirectory: true)
        let (part, whole) = (folder.appendingPathComponent(Self.part), folder.appendingPathComponent(offer.name))
        do {
            try files.createDirectory(at: folder, withIntermediateDirectories: true)
            let room = try? folder.resourceValues(forKeys: [.volumeAvailableCapacityForImportantUsageKey]).volumeAvailableCapacityForImportantUsage
            if let room, room > 0, room < offer.size + Self.reserve { throw BridgeError.noRoom }
            guard files.createFile(atPath: part.path, contents: nil) else {
                throw BridgeError.transport("In diesen Ordner lässt sich nichts schreiben")
            }
            let file = try FileHandle(forWritingTo: part)
            defer { try? file.close() }
            let onProgress = onProgress
            try await queue.fetch(offer) {
                onProgress(Progress(at: at, count: count, received: $0, size: offer.size))
            } take: {
                try file.write(contentsOf: $0)
            } secure: {
                try file.synchronize()
            }
            try file.synchronize()
            try files.moveItem(at: part, to: whole)
            return whole
        } catch {
            try? files.removeItem(at: folder)
            throw error
        }
    }

    /// Room the phone keeps for itself.
    private static let reserve: Int64 = 300_000_000

    private func enter(_ stage: Stage) { onStage(stage) }

    private func check() throws { if isStopped { throw CancellationError() } }

    private static func readable(_ error: any Error) -> any Error {
        switch error {
        case is CancellationError, is LinkError, is CameraGoodbye: BridgeError.photosLost
        default: error
        }
    }
}
