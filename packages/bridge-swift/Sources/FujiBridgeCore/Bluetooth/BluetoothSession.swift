import Foundation

/// The camera over Bluetooth: find it, pair with it, fetch its settings file and give one back. One thing at a time.
public actor BluetoothSession {
    public struct Timing: Sendable {
        public var scan: Duration = .seconds(6)
        /// How long the camera may take for one answer.
        public var answer: Duration = .seconds(10)
        /// How long a person may take to compare the six digits.
        public var pairing: Duration = .seconds(75)
        public var retry: Duration = .seconds(1)
        /// The camera needs a moment after connecting before it hands over settings.
        public var settle: Duration = .seconds(3)

        public init() {}
    }

    /// Shown on the camera as the connected device.
    static let clientName = "FUREZ"
    /// Right after pairing the camera drops the link once and waits for the Mac to come back.
    static let attempts = 4
    static let powerLooks = 15

    private let radio: any BluetoothRadio
    private let timing: Timing
    private let lock = AsyncLock()
    private var link: (any GattLink)?
    private var identity: BluetoothIdentity?

    public init(radio: any BluetoothRadio, timing: Timing = Timing()) {
        self.radio = radio
        self.timing = timing
    }

    /// Never waits for a transfer that is running.
    public func state() async -> (power: BluetoothPower, camera: BluetoothIdentity?) {
        let power = await radio.power()
        guard power == .on, let link, await link.isOpen else { return (power, nil) }
        return (power, identity)
    }

    public func scan() async throws -> [BluetoothFinding] {
        try await lock.withLock {
            try await self.requirePower()
            return try await self.radio.scan(for: self.timing.scan).sorted { $0.signal > $1.signal }
        }
    }

    public func connect(to id: String) async throws -> BluetoothIdentity {
        try await lock.withLock { try await self.establish(id) }
    }

    public func disconnect() async {
        try? await lock.withLock { await self.drop() }
    }

    public func backup() async throws -> BluetoothFile {
        try await lock.withLock {
            try await self.transfer { try await $0.download() }
        }
    }

    public func restore(_ wire: Data) async throws {
        try await lock.withLock {
            try await self.transfer { try await $0.upload(wire) }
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

    private func establish(_ id: String) async throws -> BluetoothIdentity {
        try await requirePower()
        await drop()
        guard let link = await radio.link(to: id) else { throw BridgeError.bluetoothNotFound }
        let deadline = ContinuousClock.now + timing.pairing
        for attempt in 1... {
            do {
                try await link.open()
                let identity = try await handshake(link, until: deadline)
                self.link = link
                self.identity = identity
                return identity
            } catch LinkError.closed where attempt < Self.attempts {
                try await Task.sleep(for: timing.retry)
            } catch {
                await link.close()
                throw Self.readable(error, whileConnecting: true)
            }
        }
        throw BridgeError.bluetoothLost
    }

    /// Reading the first protected value makes macOS and the camera show the six digits. The status has to be read and
    /// sent back marked on every connection; the value itself is the camera's business.
    private func handshake(_ link: any GattLink, until deadline: ContinuousClock.Instant) async throws -> BluetoothIdentity {
        try await require([.model, .firmware, .pairingStatus, .clientName], on: link)
        var status = try await readProtected(.pairingStatus, over: link, until: deadline)
        guard status.count == 4 else { throw BridgeError.pairingFailed("Status mit \(status.count) Bytes") }
        status[status.startIndex + 3] = 0x20
        try await link.write(status, to: .pairingStatus)
        try await link.write(Data(Self.clientName.utf8) + Data([0]), to: .clientName)
        try await require([.backupRequest, .backupState, .restoreRequest, .restoreState, .chunkSize, .fileIndex,
                           .fileInformation, .chunk, .transferState, .transferResult], on: link)
        let model = try await readProtected(.model, over: link, until: deadline)
        let firmware = try await readProtected(.firmware, over: link, until: deadline)
        try await Task.sleep(for: timing.settle)
        guard await link.isOpen else { throw LinkError.closed }
        return BluetoothIdentity(reported: Self.text(model), firmware: Self.text(firmware))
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

    private func transfer<T: Sendable>(_ move: @Sendable (SettingsTransfer) async throws -> T) async throws -> T {
        try await requirePower()
        guard let link, await link.isOpen else { throw BridgeError.bluetoothLost }
        do {
            return try await move(SettingsTransfer(link: link, patience: timing.answer))
        } catch {
            throw Self.readable(error, whileConnecting: false)
        }
    }

    private func drop() async {
        await link?.close()
        link = nil
        identity = nil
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
