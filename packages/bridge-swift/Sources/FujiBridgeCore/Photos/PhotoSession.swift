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

        public init() {}
    }

    /// What is going on, for the person who waits.
    public enum Stage: String, Codable, Sendable {
        case closed
        /// Reaching the camera over Bluetooth.
        case bluetooth
        /// The camera opens its Wi-Fi, and this device joins it.
        case network
        /// The system waits for the permission to reach devices on the local network.
        case permit
        /// Asking the camera for its list.
        case camera
        /// The camera waits for OK.
        case confirm
        case open
    }

    private let bluetooth: BluetoothSession
    private let access: any CameraNetworkAccess
    private let clientName: String
    private let timing: Timing
    /// One line for the log. Never a name, an id or a value of the camera.
    private let note: @Sendable (String) -> Void
    private let onStage: @Sendable (Stage) -> Void
    private let onProgress: @Sendable (PhotoProgress) -> Void
    private var stage = Stage.closed
    private var gallery: PhotoGallery?
    private var network: CameraNetwork?
    private var awake: Task<Void, Never>?
    /// Counts openings and closings: what an earlier one still does no longer counts.
    private var round = 0

    public init(
        bluetooth: BluetoothSession,
        access: any CameraNetworkAccess,
        clientName: String = "FUREZ",
        timing: Timing = Timing(),
        note: @escaping @Sendable (String) -> Void = { _ in },
        onStage: @escaping @Sendable (Stage) -> Void = { _ in },
        onProgress: @escaping @Sendable (PhotoProgress) -> Void = { _ in }
    ) {
        self.bluetooth = bluetooth
        self.access = access
        self.clientName = clientName
        self.timing = timing
        self.note = note
        self.onStage = onStage
        self.onProgress = onProgress
    }

    public var currentStage: Stage { stage }

    /// Opens the way to the photos and returns how many files the camera lists.
    public func open() async throws -> Int {
        if stage == .open, let gallery { return await gallery.handles.count }
        guard stage == .closed else { throw BridgeError.networkBusy }
        round += 1
        let own = round
        do {
            enter(.bluetooth)
            _ = try await bluetooth.reconnect()
            try check(own)
            enter(.network)
            let network = try await bluetooth.openNetwork(within: timing.launch, retry: timing.launchRetry)
            try check(own)
            self.network = network
            try await access.join(network)
            try check(own)
            let connection = try await reach(own)
            enter(.camera)
            let gallery = PhotoGallery(connection: connection, timing: timing, note: note)
            self.gallery = gallery
            try await gallery.open { await self.enter(.confirm) }
            try check(own)
            enter(.open)
            stayAwake(own)
            return await gallery.handles.count
        } catch {
            note("Photos: \(Self.word(error)) at \(stage.rawValue)")
            if own == round { await letGo() }
            throw Self.readable(error)
        }
    }

    public func close() async {
        round += 1
        await letGo()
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
                try await gallery.fetch(handle) { data, received, size in
                    try file.write(contentsOf: data)
                    onProgress(PhotoProgress(handle: handle, received: received, size: size))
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

    private func use<T: Sendable>(_ work: @Sendable (PhotoGallery) async throws -> T) async throws -> T {
        guard stage == .open, let gallery else { throw BridgeError.photosLost }
        let own = round
        do {
            return try await work(gallery)
        } catch {
            guard Self.isLost(error) else { throw error }
            note("Photos: lost, \(Self.word(error))")
            if own == round { await close() }
            throw BridgeError.photosLost
        }
    }

    private func stayAwake(_ own: Int) {
        let idle = timing.idle
        awake = Task { [weak self] in
            while !Task.isCancelled {
                do { try await Task.sleep(for: idle) } catch { return }
                guard let self, await self.round == own else { return }
                _ = try? await self.use { try await $0.keepAwake(after: idle) }
            }
        }
    }

    private func letGo() async {
        awake?.cancel()
        awake = nil
        let (gallery, network) = (gallery, network)
        self.gallery = nil
        self.network = nil
        if stage != .closed { enter(.closed) }
        await gallery?.close()
        if let network { await access.leave(network) }
    }

    private func enter(_ next: Stage) {
        stage = next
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
