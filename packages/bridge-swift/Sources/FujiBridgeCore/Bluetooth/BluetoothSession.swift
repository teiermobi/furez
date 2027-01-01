import Foundation

/// The camera over Bluetooth: find it, pair with it, fetch its settings file and give one back. One thing at a time.
public actor BluetoothSession {
    public struct Timing: Sendable {
        /// The search ends soon after the first camera; this is how long it goes on without one. Long enough to find
        /// KOPPLUNG in the camera's menu after the search has begun.
        public var scan: Duration = .seconds(35)
        /// How long the camera may take to answer a call that somebody waits for.
        public var call: Duration = .seconds(20)
        /// A camera that is on answers a call within about two seconds. After this it is taken for one that is off.
        public var silence: Duration = .seconds(4)
        /// How often a call without a limit is looked after.
        public var look: Duration = .milliseconds(200)
        /// How long the camera may take for one answer.
        public var answer: Duration = .seconds(10)
        /// How long a person may take to compare the six digits.
        public var pairing: Duration = .seconds(75)
        public var retry: Duration = .seconds(1)
        /// The camera needs a moment after connecting before it hands over settings.
        public var settle: Duration = .seconds(3)
        /// Asked for the next transfer in the same second, the camera answers "busy". `pause` has always been enough.
        /// `moment` is tried first, and no more once it was too short.
        public var moment: Duration = .seconds(1)
        public var pause: Duration = .seconds(3)

        public init() {}
    }

    /// Right after pairing the camera drops the link once and waits for the Mac to come back.
    static let attempts = 4
    static let powerLooks = 15

    private let radio: any BluetoothRadio
    private let timing: Timing
    /// Shown on the camera as the connected device: a Mac and a phone have to be told apart there.
    private let clientName: String
    /// One line for the log. Never a name, an id or a value of the camera.
    private let note: @Sendable (String) -> Void
    /// Pictures that come by themselves: only the phone takes them.
    private let pictures: PictureWatch?
    private let lock = AsyncLock()
    private var link: (any GattLink)?
    private var linkedID: String?
    private var identity: BluetoothIdentity?
    private var step = "opening"
    private var lastTransfer: ContinuousClock.Instant?
    private var needsPause = false
    /// What the camera called this client the last time, to say in the log whether that changed.
    private var lastStatus: Data?
    /// The camera that is called without a limit.
    private var called: (any GattLink)?
    /// Counts how often a call was ended from here. One that began before that no longer counts.
    private var endings = 0
    /// The camera has opened its card over this connection, with its RAW files.
    private var cardWasOpen = false

    public init(
        radio: any BluetoothRadio,
        timing: Timing = Timing(),
        clientName: String = "FUREZ",
        note: @escaping @Sendable (String) -> Void = { _ in },
        pictures: PictureWatch? = nil
    ) {
        self.pictures = pictures
        self.radio = radio
        self.timing = timing
        self.clientName = clientName
        self.note = note
    }

    /// Never waits for a transfer that is running.
    public func state() async -> (power: BluetoothPower, camera: BluetoothIdentity?) {
        let power = await radio.power()
        guard power == .on, let link, await link.isOpen else { return (power, nil) }
        return (power, identity)
    }

    /// The camera connected last, for `connect(to:)` without a search.
    public func known() async -> String? {
        await radio.power() == .on ? await radio.remembered() : nil
    }

    public func scan() async throws -> [BluetoothFinding] {
        try await lock.withLock {
            try await self.requirePower()
            let start = ContinuousClock.now
            let found = try await self.radio.scan(for: self.timing.scan)
            self.note("Bluetooth search: \(found.count) found after \(Self.seconds(since: start))")
            return found.sorted { $0.signal > $1.signal }
        }
    }

    public func connect(to id: String) async throws -> BluetoothIdentity {
        try await lock.withLock { try await self.establish(id) }
    }

    /// Calls a camera that knows this device and waits until it is there, however long that takes: until `disconnect`.
    /// `onSilence` hears that the camera does not answer, and later that it does.
    public func call(_ id: String, onSilence: @escaping @Sendable (Bool) -> Void = { _ in }) async throws -> BluetoothIdentity {
        let began = endings
        return try await lock.withLock {
            // Two may call at the same time, one from the page and one from the background.
            if await self.linkedID == id, let link = await self.link, await link.isOpen, let identity = await self.identity { return identity }
            return try await self.establish(id, waiting: Waiting(began: began, onSilence: onSilence))
        }
    }

    /// The camera from last time, connected now unless it still is. With `onSilence` it waits as `call` does.
    public func reconnect(onSilence: (@Sendable (Bool) -> Void)? = nil) async throws -> BluetoothIdentity {
        let waiting = onSilence.map { Waiting(began: endings, onSilence: $0) }
        return try await lock.withLock {
            if let link = await self.link, await link.isOpen, let identity = await self.identity { return identity }
            try await self.requirePower()
            guard let id = await self.radio.remembered() else { throw BridgeError.notPaired }
            return try await self.establish(id, waiting: waiting)
        }
    }

    /// Has the camera open its Wi-Fi for photos, or finds the one it has opened by itself for new ones.
    func openNetwork(
        within patience: Duration, retry: Duration, endsItsOwn: Bool = false
    ) async throws -> (network: CameraNetwork, isItsOwn: Bool) {
        try await lock.withLock {
            guard let link = await self.link, await link.isOpen else { throw BridgeError.bluetoothLost }
            await self.cardOpens()
            do {
                return try await NetworkLaunch(link: link, patience: patience, retry: retry, endsItsOwn: endsItsOwn, note: self.note).run()
            } catch {
                throw Self.readable(error, whileConnecting: false)
            }
        }
    }

    /// Whether the camera says that its Wi-Fi is up. False as well when it does not say, or is not there.
    func isNetworkOpen() async -> Bool {
        let report = try? await lock.withLock { () -> Data? in
            guard let link = await self.link, await link.isOpen else { return nil }
            return try await link.read(.accessPointState)
        }
        return (report ?? nil).map { NetworkLaunch.State($0).isOpen } ?? false
    }

    /// The camera's Wi-Fi when it opens it by itself. Asks for nothing but how it is called.
    public func network() async throws -> CameraNetwork {
        try await lock.withLock {
            guard let link = await self.link, await link.isOpen else { throw BridgeError.bluetoothLost }
            do {
                return try await NetworkLaunch.network(named: link)
            } catch {
                throw Self.readable(error, whileConnecting: false)
            }
        }
    }

    /// Somebody wants new pictures to come by themselves, or does not any more. A camera that is not there hears of it with
    /// the next connection.
    public func settlePictures() async {
        try? await lock.withLock {
            guard let link = await self.link, await link.isOpen, let id = await self.linkedID else { return }
            await self.pictures?.settle(over: link, of: id)
        }
    }

    func lookAtNetwork() async {
        try? await lock.withLock {
            guard let link = await self.link, await link.isOpen else { return }
            await self.pictures?.lookAtNetwork(over: link)
        }
    }

    /// Waits for a transfer that is running, and ends a call nobody has answered yet.
    public func disconnect() async {
        endings += 1
        await called?.close()
        try? await lock.withLock {
            if await self.cardWasOpen, let link = await self.link, await link.isOpen { await self.pictures?.cardWasOpen(over: link) }
            await self.drop()
        }
    }

    public func backup() async throws -> BluetoothFile {
        try await lock.withLock {
            try await self.transfer("backup") { try await $0.download() }
        }
    }

    public func restore(_ wire: Data) async throws {
        try await lock.withLock {
            try await self.transfer("restore") { try await $0.upload(wire) }
        }
    }

    /// Hands the camera a part of an update for FUREZ, which it refuses as settings. See `SettingsTransfer.offer`.
    @discardableResult
    public func offer(
        _ wire: Data,
        fast: Bool = false,
        progress: @escaping @Sendable (Int, Int) -> Void = { _, _ in }
    ) async throws -> Bool {
        try await lock.withLock {
            try await self.transfer("offer") { try await $0.offer(wire, fast: fast, progress: progress) }
        }
    }

    // MARK: - Steps, always inside the lock

    private func requirePower() async throws {
        // Unknown until Bluetooth has started, which includes the time a person needs for macOS' question.
        for _ in 0..<Self.powerLooks {
            switch await radio.power() {
            case .on: return
            case .denied: throw BridgeError.bluetoothDenied
            case .off, .unsupported: throw BridgeError.bluetoothOff
            case .unknown: continue
            }
        }
        throw BridgeError.bluetoothDenied
    }

    /// A call without a limit.
    private struct Waiting: Sendable {
        /// The endings there were when it was wanted.
        var began: Int
        var onSilence: @Sendable (Bool) -> Void
    }

    private func establish(_ id: String, waiting: Waiting? = nil) async throws -> BluetoothIdentity {
        try await requirePower()
        await drop()
        guard let link = await radio.link(to: id) else { throw BridgeError.bluetoothNotFound }
        called = waiting == nil ? nil : link
        let watch = waiting.map { lookAfter(link, $0.onSilence) }
        defer {
            called = nil
            watch?.cancel()
        }
        var deadline = ContinuousClock.now + timing.pairing
        var refusals = 0
        for attempt in 1... {
            let start = ContinuousClock.now
            step = "opening"
            // Ended while it waited for its turn, or between two attempts.
            if isOver(waiting) { throw BridgeError.bluetoothLost }
            // Somebody may have switched Bluetooth off in the meantime.
            if attempt > 1 {
                try await requirePower()
                if isOver(waiting) { throw BridgeError.bluetoothLost }
            }
            do {
                let isHeld = await link.isHeld
                try await link.open(within: waiting == nil ? timing.call : nil)
                // Nobody compares digits before the camera is there.
                if waiting != nil { deadline = .now + timing.pairing }
                let identity = try await handshake(link, isHeld: isHeld, until: deadline)
                self.link = link
                self.linkedID = id
                self.identity = identity
                await radio.remember(id)
                note("Bluetooth attempt \(attempt): connected after \(Self.seconds(since: start))")
                await pictures?.settle(over: link, of: id)
                return identity
            } catch where isOver(waiting) {
                note("Bluetooth attempt \(attempt): ended from here at \(step) after \(Self.seconds(since: start))")
                await link.close()
                throw BridgeError.bluetoothLost
            } catch let error as LinkError where [.closed, .pairingLost].contains(error) && attempt < Self.attempts {
                // A camera that is just waking up, or has just ended another connection, looks as if it had forgotten this
                // device, and answers the next call.
                if error == .closed, step == "greeting" { refusals += 1 }
                note("Bluetooth attempt \(attempt): \(error) at \(step) after \(Self.seconds(since: start))")
                try await Task.sleep(for: error == .pairingLost ? timing.retry * 2 : timing.retry)
            } catch {
                note("Bluetooth attempt \(attempt): \(Self.word(error)) at \(step) after \(Self.seconds(since: start)), giving up")
                await link.close()
                // Hanging up right after the greeting, again and again, is how a camera turns away a client it does not know.
                if error as? LinkError == .closed, step == "greeting", refusals == attempt - 1 {
                    throw BridgeError.pairingFailed("Die Kamera nimmt diesen Mac noch nicht an. Bitte an der Kamera KOPPLUNG "
                        + "wählen und noch einmal suchen")
                }
                throw Self.readable(error, whileConnecting: true)
            }
        }
        throw BridgeError.bluetoothLost
    }

    private func isOver(_ waiting: Waiting?) -> Bool { waiting.map { $0.began != endings } ?? false }

    /// Says once that the camera does not answer, and once that it does, as often as that changes.
    private func lookAfter(_ link: any GattLink, _ tell: @escaping @Sendable (Bool) -> Void) -> Task<Void, Never> {
        let timing = timing
        return Task {
            var heard = ContinuousClock.now
            var isSilent = false
            while !Task.isCancelled {
                if await link.isHeard {
                    heard = .now
                    if isSilent { tell(false) }
                    isSilent = false
                } else if !isSilent, ContinuousClock.now - heard >= timing.silence {
                    isSilent = true
                    tell(true)
                }
                try? await Task.sleep(for: timing.look)
            }
        }
    }

    /// Reading the first protected value makes macOS and the camera show the six digits. The status has to be read and
    /// sent back marked on every connection; the value itself is the camera's business.
    private func handshake(
        _ link: any GattLink, isHeld: Bool, until deadline: ContinuousClock.Instant
    ) async throws -> BluetoothIdentity {
        try await require([.model, .firmware, .pairingStatus, .clientName], on: link)
        if isHeld { note("Bluetooth: the system has held the connection") } else { try await greet(link, until: deadline) }
        step = "checking"
        try await require([.backupRequest, .backupState, .restoreRequest, .restoreState, .chunkSize, .fileIndex,
                           .fileInformation, .chunk, .transferState, .transferResult], on: link)
        step = "listening"
        try await listen(over: link)
        step = "model"
        let model = try await readProtected(.model, over: link, until: deadline)
        let firmware = try await readProtected(.firmware, over: link, until: deadline)
        step = "settling"
        try await Task.sleep(for: timing.settle)
        guard await link.isOpen else { throw LinkError.closed }
        return BluetoothIdentity(reported: Self.text(model), firmware: Self.text(firmware))
    }

    private func greet(_ link: any GattLink, until deadline: ContinuousClock.Instant) async throws {
        step = "status"
        var status = try await readProtected(.pairingStatus, over: link, until: deadline)
        guard status.count == 4 else { throw BridgeError.pairingFailed("Status mit \(status.count) Bytes") }
        let change = lastStatus.map { $0 == status ? "same as before" : "changed" } ?? "first"
        note("Bluetooth status: \(change), ends in \(status.suffix(2).map { String(format: "%02x", $0) }.joined(separator: " "))")
        lastStatus = status
        status[status.startIndex + 3] = 0x20
        step = "greeting"
        try await link.write(status, to: .pairingStatus)
        step = "name"
        try await link.write(Data(clientName.utf8) + Data([0]), to: .clientName)
    }

    /// A state this camera does not have or does not report is not worth losing the connection for.
    private func listen(over link: any GattLink) async throws {
        var heard = 0
        for state in FujiCharacteristic.listened where await link.has(state) {
            do {
                try await link.subscribe(to: state)
                heard += 1
            } catch LinkError.closed {
                throw LinkError.closed
            } catch {
                continue
            }
        }
        note("Bluetooth states: \(heard) of \(FujiCharacteristic.listened.count)")
    }

    private func require(_ characteristics: [FujiCharacteristic], on link: any GattLink) async throws {
        for needed in characteristics where await !link.has(needed) {
            throw BridgeError.pairingFailed("Diese Kamera bietet Sicherungen über Bluetooth so nicht an")
        }
    }

    /// Letting go of the link while the digits are being compared would cancel the pairing, so this only asks again.
    private func readProtected(
        _ characteristic: FujiCharacteristic,
        over link: any GattLink,
        until deadline: ContinuousClock.Instant
    ) async throws -> Data {
        while true {
            do {
                return try await link.read(characteristic)
            } catch let error as LinkError where error == .notEncrypted || error == .timeout {
                guard ContinuousClock.now < deadline else { throw error }
                try await Task.sleep(for: timing.retry)
            }
        }
    }

    private func transfer<T: Sendable>(
        _ name: String,
        _ move: @Sendable (SettingsTransfer) async throws -> T
    ) async throws -> T {
        try await requirePower()
        let mayBeEarly = lastTransfer != nil && !needsPause
        if let lastTransfer { try await Task.sleep(until: lastTransfer + (needsPause ? timing.pause : timing.moment)) }
        guard let link, await link.isOpen else {
            note("Bluetooth \(name): the link was closed before")
            throw BridgeError.bluetoothLost
        }
        let start = ContinuousClock.now
        defer { lastTransfer = .now }
        do {
            let transfer = SettingsTransfer(link: link, patience: timing.answer, pause: timing.pause, note: note)
            let result: T
            do {
                result = try await move(transfer)
            } catch BridgeError.bluetoothBusy where mayBeEarly {
                // Busy means that nothing has moved. An open menu is another reason for it, and that takes no pause.
                note("Bluetooth \(name): busy, once more after a pause")
                try await Task.sleep(for: timing.pause)
                result = try await move(transfer)
                needsPause = true
            }
            note("Bluetooth \(name): whole after \(Self.seconds(since: start))")
            return result
        } catch {
            note("Bluetooth \(name): \(Self.word(error)) after \(Self.seconds(since: start))")
            throw Self.readable(error, whileConnecting: false)
        }
    }

    private func drop() async {
        await link?.close()
        link = nil
        linkedID = nil
        identity = nil
        cardWasOpen = false
    }

    private func cardOpens() { cardWasOpen = true }

    private static func seconds(since start: ContinuousClock.Instant) -> String {
        let passed = (ContinuousClock.now - start).components
        return String(format: "%.1f s", Double(passed.seconds) + Double(passed.attoseconds) / 1e18)
    }

    private static func word(_ error: any Error) -> String {
        switch error {
        case let error as LinkError: "\(error)"
        // The detail names lengths and counts only.
        case BridgeError.transferFailed(let detail): "TRANSFER_FAILED (\(detail))"
        case let error as BridgeError: error.kind
        default: "\(type(of: error))"
        }
    }

    private static func text(_ data: Data) -> String {
        String(decoding: data.prefix { $0 != 0 }, as: UTF8.self).trimmingCharacters(in: .whitespacesAndNewlines)
    }

    private static func readable(_ error: any Error, whileConnecting: Bool) -> any Error {
        switch error as? LinkError {
        case .notEncrypted:
            return BridgeError.pairingFailed("Die sechs Ziffern wurden nicht bestätigt")
        case .pairingLost:
            return BridgeError.pairingFailed("Kamera und Mac kennen sich nicht mehr. Bitte die Kamera in den "
                + "Bluetooth-Einstellungen des Mac entfernen und neu koppeln")
        case .closed:
            return BridgeError.bluetoothLost
        case .timeout:
            return whileConnecting ? BridgeError.bluetoothNotFound : BridgeError.bluetoothTimeout
        case .failed(let detail):
            return BridgeError.transferFailed(detail)
        case nil:
            return error
        }
    }
}
