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
        /// A connection has to last this long before another one is opened by itself.
        public var steady: Duration = .seconds(30)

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
    private var returning: (round: Int, task: Task<Result<Void, any Error>, Never>)?
    private var lastReturn: ContinuousClock.Instant?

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
        lastReturn = nil
        do {
            let gallery = try await connect(own)
            goOn(own, with: gallery)
            return await gallery.handles.count
        } catch {
            note("Photos: \(Self.word(error)) at \(stage.rawValue)")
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
        enter(.bluetooth)
        if waits {
            _ = try await bluetooth.reconnect { isSilent in Task { await self.heard(!isSilent, own) } }
        } else {
            _ = try await bluetooth.reconnect()
        }
        try check(own)
        enter(.network)
        let network = try await bluetooth.openNetwork(within: timing.launch, retry: timing.launchRetry)
        try check(own)
        self.network = network
        try await access.join(network)
        // Closed while the system was still joining: nobody else would leave it again.
        if own != round { await access.leave(network) }
        try check(own)
        let connection = try await reach(own)
        guard own == round else {
            await connection.close()
            throw CancellationError()
        }
        enter(.camera)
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
            let passed = max(Self.seconds(since: start), 0.001)
            note(String(format: "Photos: %.1f MB in %.1f s", Double(size) / 1_000_000, passed))
            return name
        } catch {
            try? FileManager.default.removeItem(at: part)
            throw error
        }
    }

    // MARK: - Steps

    /// The camera's network is up before the camera answers on it, and the address may take a moment.
    private func reach(_ own: Int) async throws -> PhotoConnection {
        let start = ContinuousClock.now
        var last: any Error = BridgeError.photosLost
        var attempt = 0
        var limit = timing.reach
        while ContinuousClock.now - start < limit {
            attempt += 1
            do {
                let socket = try await access.socket(within: timing.socket)
                let connection = PhotoConnection(socket: socket, patience: timing.answer, note: note)
                do {
                    try check(own)
                    try await connection.open(as: clientName, busy: timing.busy, settle: timing.settle)
                    note(String(format: "Photos: camera reached at attempt %d after %.1f s", attempt, Self.seconds(since: start)))
                    return connection
                } catch {
                    await connection.close()
                    throw error
                }
            } catch BridgeError.localNetworkDenied {
                // The system says so from the moment it asks, long before anyone has answered.
                last = BridgeError.localNetworkDenied
                if stage != .permit, own == round {
                    note("Photos: the system asks for permission")
                    limit = ContinuousClock.now - start + timing.permit
                    enter(.permit)
                }
            } catch {
                last = error
            }
            try check(own)
            try await Task.sleep(for: timing.retry)
        }
        note("Photos: not reached after \(attempt) attempts, last \(Self.word(last))")
        if case BridgeError.localNetworkDenied = last { throw last }
        throw BridgeError.networkJoinFailed("Die Kamera antwortet dort nicht")
    }

    /// When the connection has ended, it is opened anew, and the question is asked once more.
    private func use<T: Sendable>(_ work: @Sendable (PhotoGallery) async throws -> T) async throws -> T {
        let own = session
        while true {
            guard own == session, let gallery else { throw BridgeError.photosLost }
            if stage == .open, returning == nil {
                do {
                    return try await work(gallery)
                } catch {
                    guard Self.isLost(error) else { throw error }
                    // Several may wait for an answer when it happens; the first one looks for the way back.
                    guard stage == .open, returning == nil, self.gallery === gallery else { continue }
                    note("Photos: lost, \(Self.word(error))")
                }
            }
            let task = returning?.task ?? comeBack(to: gallery)
            // Put to rest on the way: it begins again. Closed: the next turn of the loop says so.
            if case .failure(let error) = await task.value, !(error is CancellationError) { throw Self.readable(error) }
        }
    }

    private func comeBack(to list: PhotoGallery) -> Task<Result<Void, any Error>, Never> {
        round += 1
        let own = round
        let task = Task {
            let result = await wayBack(own, to: list)
            if returning?.round == own { returning = nil }
            return result
        }
        returning = (own, task)
        return task
    }

    /// Starts from the beginning: after a loss an X-E5 gives wrong answers until Bluetooth has woken it anew
    /// (fujikit docs/FUJIFILM-PROTOCOL.md §5.7).
    private func wayBack(_ own: Int, to list: PhotoGallery) async -> Result<Void, any Error> {
        guard let attended else {
            await close()
            return .failure(BridgeError.photosLost)
        }
        let isSudden = stage == .open
        if isSudden {
            note("Photos: Bluetooth is \(await bluetooth.state().camera == nil ? "gone as well" : "still there")")
            await hangUp(list)
        }
        await attended()
        await hangingUp?.value
        do {
            try check(own)
            // What breaks that soon would break again and again.
            if isSudden, let lastReturn, ContinuousClock.now - lastReturn < timing.steady { throw BridgeError.photosLost }
            let start = ContinuousClock.now
            enter(.again)
            let gallery = try await connect(own)
            let isSame = try await gallery.goOn(from: list)
            try check(own)
            guard isSame else {
                note("Photos: other files than before")
                await close()
                return .failure(BridgeError.photosLost)
            }
            goOn(own, with: gallery)
            lastReturn = .now
            note(String(format: "Photos: back after %.1f s", Self.seconds(since: start)))
            return .success(())
        } catch {
            guard own == round else {
                if stage == .resting { await bluetooth.disconnect() }
                return .failure(CancellationError())
            }
            note("Photos: not back, \(Self.word(error)) at \(stage.rawValue)")
            enter(.resting)
            let (half, network) = (opening, network)
            opening = nil
            self.network = nil
            await half?.close()
            await bluetooth.disconnect()
            if let network { await access.leave(network) }
            return .failure(error)
        }
    }

    private func goOn(_ own: Int, with gallery: PhotoGallery) {
        self.gallery = gallery
        opening = nil
        enter(.open)
        let idle = timing.idle
        awake = Task { [weak self] in
            while !Task.isCancelled {
                do { try await Task.sleep(for: idle) } catch { return }
                guard let self, await self.keepAwake(own) else { return }
            }
        }
    }

    /// Nobody waits for an answer here: a loss that shows only now can wait as well.
    private func keepAwake(_ own: Int) async -> Bool {
        guard own == round, let gallery else { return false }
        do { try await gallery.keepAwake(after: timing.idle) } catch {
            guard own == round, Self.isLost(error) else { return own == round }
            note("Photos: lost, \(Self.word(error))")
            await rest()
            return false
        }
        return true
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

    private static func seconds(since start: ContinuousClock.Instant) -> Double {
        let passed = (ContinuousClock.now - start).components
        return Double(passed.seconds) + Double(passed.attoseconds) / 1e18
    }

    private static func word(_ error: any Error) -> String {
        switch error {
        // These details name numbers and reasons only.
        case BridgeError.ptp(let operation, let response): "\(operation.hex) answered \(response.hex)"
        case BridgeError.malformed(let detail), BridgeError.networkJoinFailed(let detail): detail
        case let error as BridgeError: error.kind
        case let error as LinkError: "\(error)"
        default: "\(type(of: error))"
        }
    }

    private static func readable(_ error: any Error) -> any Error {
        switch error {
        case is CancellationError, is LinkError: BridgeError.photosLost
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
