import Foundation

/// The camera's photos without a cable. Bluetooth asks the camera to open its Wi-Fi, this device joins it, and the
/// pictures come over that: Bluetooth itself would take many minutes for a single one. While it is open, this device is
/// not on its usual network.
public actor PhotoSession {
    public struct Timing: Sendable {
        /// How long the camera may take to open its network.
        public var launch: Duration = .seconds(20)
        public var launchRetry: Duration = .seconds(1)
        /// How long after joining the camera may take to answer on its network.
        public var reach: Duration = .seconds(30)
        /// The same when it has answered there a moment ago.
        public var near: Duration = .seconds(8)
        public var socket: Duration = .seconds(5)
        public var retry: Duration = .seconds(1)
        public var answer: Duration = .seconds(10)
        /// How long someone may take to answer the system's question about the local network.
        public var permit: Duration = .seconds(60)
        /// How long someone may take to press OK on the camera.
        public var permission: Duration = .seconds(90)
        /// One piece of a file.
        public var piece: Duration = .seconds(30)
        public var settle: Duration = .milliseconds(100)
        public var busy: Duration = .milliseconds(300)
        public var look: Duration = .milliseconds(300)
        public var looks = 12
        /// The camera closes its network when it hears nothing for a while.
        public var idle: Duration = .seconds(3)
        /// One question on the way out.
        public var goodbye: Duration = .seconds(2)
        /// What lasts this long was a good connection. So many in a row that do not, and no other one is opened by itself.
        public var steady: Duration = .seconds(30)
        public var breaks = 3
        /// Once the camera has been found again, it may take more than one try until it answers.
        public var returns = 2

        public init() {}
    }

    /// What is going on, for the person who waits.
    public enum Stage: String, Codable, Sendable {
        case closed
        /// Reaching the camera over Bluetooth.
        case bluetooth
        /// It does not answer: it is off or too far away. The way goes on by itself as soon as it does.
        case away
        /// The camera opens its Wi-Fi, and this device joins it.
        case network
        /// The system waits for the permission to reach devices on the local network.
        case permit
        /// Asking the camera for its list.
        case camera
        /// The camera waits for OK.
        case confirm
        case open
        /// The connection has ended, and the list is still there. The next question opens it anew.
        case resting
        /// It is being opened anew. Whoever asks for a picture waits so long.
        case again
    }

    private let bluetooth: BluetoothSession
    private let access: any CameraNetworkAccess
    private let clientName: String
    private let timing: Timing
    /// One line for the log. Never a name, an id or a value of the camera.
    private let note: @Sendable (String) -> Void
    private let onStage: @Sendable (Stage) -> Void
    private let onProgress: @Sendable (PhotoProgress) -> Void
    /// Waits until somebody looks at the app. Without it a connection that ends by itself closes the session; with it the
    /// list stays, and the connection comes back with the next question.
    private let attended: (@Sendable () async -> Void)?
    /// Waits for a camera that is off, until `close`, instead of giving up after some seconds.
    private let waits: Bool
    private var stage = Stage.closed
    private var gallery: PhotoGallery?
    /// Not yet through with its opening.
    private var opening: PhotoGallery?
    private var network: CameraNetwork?
    private var awake: Task<Void, Never>?
    private var hangingUp: Task<Void, Never>?
    /// Counts the ways opened and closed: what an earlier one still does no longer counts.
    private var round = 0
    /// Counts sessions: a question of an earlier one is not asked in the next.
    private var session = 0
    /// How often the camera was given away. Questions from before that are over.
    private var givenAway = 0
    private var returning: (round: Int, task: Task<Result<Void, any Error>, Never>)?
    private var began: ContinuousClock.Instant?
    /// Connections in a row that did not last.
    private var breaks = 0
    /// The camera did not hang up, it stopped answering. Only Bluetooth wakes it from that.
    private var fellSilent = false
    /// The system has taken this device to the camera's network, or was on it already.
    private var hasJoined = false
    /// The network is the one the camera has opened by itself for new pictures.
    private var isItsOwn = false
    /// Looking at the card over that one did not work with this camera.
    private var endsItsOwn = false

    public init(
        bluetooth: BluetoothSession,
        access: any CameraNetworkAccess,
        clientName: String = "FUREZ",
        timing: Timing = Timing(),
        note: @escaping @Sendable (String) -> Void = { _ in },
        onStage: @escaping @Sendable (Stage) -> Void = { _ in },
        onProgress: @escaping @Sendable (PhotoProgress) -> Void = { _ in },
        attended: (@Sendable () async -> Void)? = nil,
        waits: Bool = false
    ) {
        self.bluetooth = bluetooth
        self.access = access
        self.clientName = clientName
        self.timing = timing
        self.note = note
        self.onStage = onStage
        self.onProgress = onProgress
        self.attended = attended
        self.waits = waits
    }

    public var currentStage: Stage { stage }

    /// Opens the way to the photos and returns how many files the camera lists. A session at rest goes on.
    public func open() async throws -> Int {
        if gallery != nil { return try await use { await $0.handles.count } }
        guard stage == .closed else { throw BridgeError.networkBusy }
        round += 1
        session += 1
        let own = round
        breaks = 0
        do {
            let gallery = try await connect(own)
            goOn(own, with: gallery)
            return await gallery.handles.count
        } catch {
            note("Photos: \(PhotoNote.word(error)) at \(stage.rawValue)")
            // Closed in the meantime, whatever that broke.
            guard own == round else { throw BridgeError.photosLost }
            await letGo()
            throw Self.readable(error)
        }
    }

    public func close() async {
        round += 1
        // Nobody else would end a call without a limit.
        if waits, [.bluetooth, .away, .again].contains(stage) { await bluetooth.disconnect() }
        await letGo()
    }

    /// The camera is wanted for something else. As with `rest` the list stays, but whoever waits for an answer hears that it
    /// does not come: otherwise their question would open the way again at once.
    public func giveWay() async {
        givenAway += 1
        // At rest already, and somebody waits for the way back: not any more.
        if stage == .resting { round += 1 }
        await rest()
    }

    /// Ends the connection while nobody looks, so that the camera can close its network. The list stays, and this device
    /// may still join that network. What was not through yet closes.
    public func rest() async {
        guard stage != .closed, stage != .resting else { return }
        guard let gallery, attended != nil else { return await close() }
        round += 1
        let half = opening
        opening = nil
        enter(.resting)
        let task = Task {
            await half?.close()
            await hangUp(gallery)
        }
        hangingUp = task
        await task.value
    }

    /// From a sleeping camera to its list.
    private func connect(_ own: Int) async throws -> PhotoGallery {
        do {
            return try await connectOnce(own)
        } catch where isItsOwn && !endsItsOwn && own == round && Self.isRefusal(error) {
            note("Photos: no card over the camera's own network, \(PhotoNote.word(error))")
            endsItsOwn = true
            let half = opening
            opening = nil
            await half?.close()
            return try await connectOnce(own)
        }
    }

    /// The camera has answered, and it was a no.
    private static func isRefusal(_ error: any Error) -> Bool {
        switch error {
        case BridgeError.ptp, BridgeError.malformed, is CameraGoodbye: true
        default: false
        }
    }

    private func connectOnce(_ own: Int) async throws -> PhotoGallery {
        enter(.bluetooth)
        hasJoined = false
        if waits {
            _ = try await bluetooth.reconnect { isSilent in Task { await self.heard(!isSilent, own) } }
        } else {
            _ = try await bluetooth.reconnect()
        }
        try check(own)
        enter(.network)
        let network: CameraNetwork
        (network, isItsOwn) = try await bluetooth.openNetwork(
            within: timing.launch, retry: timing.launchRetry, endsItsOwn: endsItsOwn
        )
        try check(own)
        self.network = network
        try await access.join(network)
        hasJoined = true
        // Closed while the system was still joining: nobody else would leave it again.
        if own != round { await access.leave(network) }
        try check(own)
        let connection = try await reach(own)
        guard own == round else {
            await connection.close()
            throw CancellationError()
        }
        enter(.camera)
        return try await list(over: connection, own)
    }

    private func list(over connection: PhotoConnection, _ own: Int) async throws -> PhotoGallery {
        let gallery = PhotoGallery(connection: connection, timing: timing, note: note)
        opening = gallery
        try await gallery.open { await self.enter(.confirm) }
        try check(own)
        return gallery
    }

    /// What the call to the camera brings, as long as nothing else has come of it.
    private func heard(_ answers: Bool, _ own: Int) {
        guard own == round, (answers ? [.away] : [.bluetooth, .again]).contains(stage) else { return }
        // On the way back the page knows only that one.
        enter(!answers ? .away : returning?.round == own ? .again : .bluetooth)
    }

    /// `start` counts from the newest file.
    public func files(from start: Int, count: Int) async throws -> PhotoPage {
        try await use { PhotoPage(files: try await $0.files(from: start, count: count), total: await $0.handles.count) }
    }

    public func thumbnail(handle: UInt32) async throws -> Data {
        try await use { try await $0.thumbnail(handle) }
    }

    /// A small copy for the screen, usually a JPEG of a few hundred kilobytes. Not every kind of file has one.
    public func preview(handle: UInt32) async throws -> Data {
        try await use { try await $0.preview(handle) }
    }

    public func read(handle: UInt32, offset: Int64, length: Int) async throws -> Data {
        try await use { try await $0.read(handle, offset: offset, length: length) }
    }

    /// Copies the file into `directory` under `name`. It has that name only once it is whole; an existing file stays.
    public func download(handle: UInt32, to directory: URL, as name: String) async throws -> String {
        let target = directory.appendingPathComponent(name)
        let part = directory.appendingPathComponent(".\(name).part")
        guard !FileManager.default.fileExists(atPath: target.path) else {
            throw BridgeError.invalidParams("Es gibt schon eine Datei mit diesem Namen")
        }
        guard FileManager.default.createFile(atPath: part.path, contents: nil) else {
            throw BridgeError.transport("In diesen Ordner lässt sich nichts schreiben")
        }
        let start = ContinuousClock.now
        do {
            let file = try FileHandle(forWritingTo: part)
            defer { try? file.close() }
            let onProgress = onProgress
            try await use { gallery in
                // After a loss it begins again.
                try file.truncate(atOffset: 0)
                try await gallery.fetch(handle) { onProgress(PhotoProgress(handle: handle, received: $0, size: $1)) } _: {
                    try file.write(contentsOf: $0)
                }
            }
            let size = try file.offset()
            try FileManager.default.moveItem(at: part, to: target)
            let passed = max(PhotoNote.seconds(since: start), 0.001)
            note(String(format: "Photos: %.1f MB in %.1f s", Double(size) / 1_000_000, passed))
            return name
        } catch {
            try? FileManager.default.removeItem(at: part)
            throw error
        }
    }

    // MARK: - Steps

    private func reach(_ own: Int, within limit: Duration? = nil) async throws -> PhotoConnection {
        var timing = timing
        timing.reach = limit ?? timing.reach
        return try await CameraReach(access: access, clientName: clientName, timing: timing, note: note).connection {
            try await self.check(own)
        } permit: {
            await self.askedForPermission(own)
        }
    }

    private func askedForPermission(_ own: Int) { if own == round { enter(.permit) } }

    /// When the connection has ended, it is opened anew, and the question is asked once more.
    private func use<T: Sendable>(_ work: @Sendable (PhotoGallery) async throws -> T) async throws -> T {
        let (own, given) = (session, givenAway)
        while true {
            guard own == session, given == givenAway, let gallery else { throw BridgeError.photosLost }
            if stage == .open, returning == nil {
                do {
                    return try await work(gallery)
                } catch {
                    guard Self.isLost(error) else { throw error }
                    // Several may wait for an answer when it happens; the first one looks for the way back.
                    guard stage == .open, returning == nil, self.gallery === gallery else { continue }
                    broke(error)
                }
            }
            let task = returning?.task ?? comeBack(to: gallery)
            // Put to rest on the way: it begins again. Closed: the next turn of the loop says so.
            if case .failure(let error) = await task.value, !(error is CancellationError) { throw Self.readable(error) }
        }
    }

    /// `isAwaited`: somebody has asked for a picture. Otherwise only the short way is tried.
    private func comeBack(to list: PhotoGallery, isAwaited: Bool = true) -> Task<Result<Void, any Error>, Never> {
        round += 1
        let own = round
        let task = Task {
            let result = await wayBack(own, to: list, isAwaited)
            if returning?.round == own { returning = nil }
            return result
        }
        returning = (own, task)
        return task
    }

    /// The camera has hung up and kept its network. An X-E5 does so when it misses this device there: it waits another 30 seconds
    /// for it and takes a new greeting (read in its firmware). Then nothing has to be woken anew.
    private func shortWay(_ own: Int, to list: PhotoGallery) async -> Bool {
        awake?.cancel()
        awake = nil
        await list.close()
        guard !fellSilent, breaks < timing.breaks, let network, await bluetooth.isNetworkOpen(), own == round else { return false }
        let start = ContinuousClock.now
        enter(.again)
        do {
            try await access.join(network)
            try check(own)
            let connection = try await reach(own, within: timing.near)
            guard own == round else {
                await connection.close()
                return false
            }
            let gallery = try await self.list(over: connection, own)
            let isSame = try await gallery.goOn(from: list)
            try check(own)
            guard isSame else { throw BridgeError.photosLost }
            goOn(own, with: gallery)
            note(String(format: "Photos: back after %.1f s, the network was still there", PhotoNote.seconds(since: start)))
            return true
        } catch {
            note("Photos: no short way back, \(PhotoNote.word(error))")
            guard own == round else { return false }
            let half = opening
            opening = nil
            await half?.close()
            return false
        }
    }

    /// Where the short way does not lead back it starts from the beginning: after a loss an X-E5 gives wrong answers until
    /// Bluetooth has woken it anew (fujikit docs/FUJIFILM-PROTOCOL.md §5.7).
    private func wayBack(_ own: Int, to list: PhotoGallery, _ isAwaited: Bool) async -> Result<Void, any Error> {
        guard let attended else {
            await close()
            return .failure(BridgeError.photosLost)
        }
        if stage == .open {
            if await shortWay(own, to: list) { return .success(()) }
            guard own == round else { return .failure(CancellationError()) }
            if !isAwaited { enter(.resting) }
            note("Photos: Bluetooth is \(await bluetooth.state().camera == nil ? "gone as well" : "still there")")
            await hangUp(list)
            if !isAwaited { return .failure(CancellationError()) }
        }
        await attended()
        await hangingUp?.value
        let start = ContinuousClock.now
        var hasBegun = false
        for attempt in 1... {
            do {
                try check(own)
                // What breaks that often would break again and again.
                if breaks >= timing.breaks {
                    breaks = 0
                    throw BridgeError.photosLost
                }
                enter(.again)
                hasBegun = true
                let gallery = try await connect(own)
                let isSame = try await gallery.goOn(from: list)
                try check(own)
                guard isSame else {
                    note("Photos: other files than before")
                    await close()
                    return .failure(BridgeError.photosLost)
                }
                goOn(own, with: gallery)
                note(String(format: "Photos: back after %.1f s", PhotoNote.seconds(since: start)))
                return .success(())
            } catch {
                guard own == round else {
                    // What had not begun has no connection, and the one that is there belongs to somebody else.
                    if stage == .resting, hasBegun { await bluetooth.disconnect() }
                    return .failure(CancellationError())
                }
                note("Photos: not back, \(PhotoNote.word(error)) at \(stage.rawValue)")
                let isOver = attempt >= timing.returns || !isWorthAnother(error)
                if isOver { enter(.resting) }
                let (half, network) = (opening, network)
                opening = nil
                await half?.close()
                await bluetooth.disconnect()
                if !isOver { continue }
                self.network = nil
                if let network { await access.leave(network) }
                return .failure(error)
            }
        }
        return .failure(BridgeError.photosLost)
    }

    /// Nobody has to do anything first, and nobody has said no.
    private func isWorthAnother(_ error: any Error) -> Bool {
        switch error {
        case is LinkError, is CameraGoodbye, BridgeError.bluetoothLost: true
        case BridgeError.localNetworkDenied, BridgeError.photosNotAllowed: false
        // The system was on the camera's network, and the camera did not answer there.
        case BridgeError.networkJoinFailed, BridgeError.networkBusy, BridgeError.malformed: hasJoined
        default: false
        }
    }

    /// The connection has ended by itself.
    private func broke(_ error: any Error) {
        let held = began.map { ContinuousClock.now - $0 } ?? .zero
        breaks = held < timing.steady ? breaks + 1 : 0
        fellSilent = if case LinkError.timeout = error { true } else { false }
        note(String(format: "Photos: lost after %.0f s, ", held / .seconds(1)) + PhotoNote.word(error))
    }

    private func goOn(_ own: Int, with gallery: PhotoGallery) {
        self.gallery = gallery
        opening = nil
        began = .now
        enter(.open)
        awake = Task { [weak self, idle = timing.idle] in
            var pause = idle
            while !Task.isCancelled {
                do { try await Task.sleep(for: pause) } catch { return }
                guard let self, let next = await self.keepAwake(own) else { return }
                pause = next
            }
        }
    }

    /// Says when the camera wants to hear something again, or nothing once it is over. Nobody waits for an answer here:
    /// whether the camera is woken anew is up to whoever looks at the pictures.
    private func keepAwake(_ own: Int) async -> Duration? {
        guard own == round, let gallery else { return nil }
        do { return try await gallery.keepAwake(after: timing.idle) } catch {
            guard own == round else { return nil }
            guard Self.isLost(error) else { return timing.idle }
            broke(error)
            if attended == nil { await close() } else { _ = await comeBack(to: gallery, isAwaited: false).value }
            return nil
        }
    }

    private func hangUp(_ gallery: PhotoGallery) async {
        awake?.cancel()
        awake = nil
        await gallery.close()
        await bluetooth.disconnect()
    }

    private func letGo() async {
        awake?.cancel()
        awake = nil
        let (gallery, opening, network) = (gallery, opening, network)
        self.gallery = nil
        self.opening = nil
        self.network = nil
        if stage != .closed { enter(.closed) }
        await opening?.close()
        await gallery?.close()
        if let network { await access.leave(network) }
    }

    private func enter(_ next: Stage) {
        stage = next
        note("Photos: stage \(next.rawValue)")
        // On the way back only what a person has to do is worth a word.
        if returning?.round == round, [.bluetooth, .network, .camera].contains(next) { return }
        onStage(next)
    }

    /// Someone has closed the session in the meantime.
    private func check(_ own: Int) throws {
        guard own == round else { throw CancellationError() }
    }

    /// The camera said no to one question: the connection goes on. Everything else ends it.
    private static func isLost(_ error: any Error) -> Bool {
        switch error {
        case BridgeError.ptp, BridgeError.mediaNotFound, BridgeError.photoIncomplete, BridgeError.invalidParams: false
        case is BridgeError, is LinkError: true
        default: (error as NSError).domain != NSCocoaErrorDomain
        }
    }

    private static func readable(_ error: any Error) -> any Error {
        switch error {
        case is CancellationError, is LinkError, is CameraGoodbye: BridgeError.photosLost
        default: error
        }
    }
}

public struct PhotoPage: Codable, Equatable, Sendable {
    public var files: [MediaFile]
    public var total: Int
}

public struct PhotoProgress: Codable, Equatable, Sendable {
    public var handle: UInt32
    public var received: Int64
    public var size: Int64
}
