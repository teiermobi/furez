import Foundation

/// The settings file as it travels: `wire` exactly as the camera packed it, `size` once unpacked.
public struct BluetoothFile: Equatable, Sendable {
    public var wire: Data
    public var size: Int

    public init(wire: Data, size: Int) {
        self.wire = wire
        self.size = size
    }
}

/// Moves the whole settings file over an open link. The camera leads: it reports a state, the Mac answers with one
/// piece. Whatever goes wrong, the camera is told so, and it drops the unfinished file.
struct SettingsTransfer: Sendable {
    /// What the camera reports while a file moves.
    private enum State {
        static let failed: UInt16 = 0
        static let started: UInt16 = 1
        static let running: UInt16 = 2
        static let finished: UInt16 = 3
    }

    private enum Outcome {
        static let failed = Data([0x00, 0x00])
        static let cancelled = Data([0x02, 0x00])
        static let done = Data([0x03, 0x00])
    }

    private struct UnexpectedState: Error {
        var state: UInt16
    }

    let link: any GattLink
    let patience: Duration
    /// What the camera needs between two files.
    let pause: Duration
    /// Lengths and counts only, never what is in the file.
    let note: @Sendable (String) -> Void

    func download() async throws -> BluetoothFile {
        do {
            return try await receive(in: TransferFrames.pieceSize)
        } catch is ChunkAssembler.EmptyPiece {
            note("Bluetooth backup: the last piece came empty, once more in pieces of \(TransferFrames.otherPieceSize)")
            try await link.write(Outcome.cancelled, to: .transferResult)
            try await Task.sleep(for: pause)
        } catch {
            try? await link.write(Outcome.failed, to: .transferResult)
            throw Self.readable(error)
        }
        do {
            return try await receive(in: TransferFrames.otherPieceSize)
        } catch {
            try? await link.write(Outcome.failed, to: .transferResult)
            throw error is ChunkAssembler.EmptyPiece ? BridgeError.transferFailed("letztes Stück leer") : Self.readable(error)
        }
    }

    /// Returns once the camera has taken the whole file. Whether it kept it only a new download shows.
    func upload(_ wire: Data) async throws {
        try await upload(wire, fast: false, mayBeRefused: false, progress: { _, _ in })
    }

    /// The same for a file the camera has to refuse as settings (a part of an update): once every piece is there, a "no"
    /// is as good as a "yes". `fast`: in pieces as large as the connection carries. `progress` counts the bytes the
    /// camera has taken. Returns whether it said yes.
    @discardableResult
    func offer(_ wire: Data, fast: Bool, progress: @Sendable (Int, Int) -> Void) async throws -> Bool {
        try await upload(wire, fast: fast, mayBeRefused: true, progress: progress)
    }

    @discardableResult
    private func upload(
        _ wire: Data,
        fast: Bool,
        mayBeRefused: Bool,
        progress: @Sendable (Int, Int) -> Void
    ) async throws -> Bool {
        let limit = await link.writeLimit
        guard limit >= TransferFrames.largestFrame else {
            throw BridgeError.transferFailed("Die Verbindung trägt nur \(limit) Bytes auf einmal")
        }
        let pieceSize = fast ? TransferFrames.piece(within: limit) : TransferFrames.pieceSize
        let frames = try TransferFrames.frames(for: wire, pieceSize: pieceSize)
        note("Bluetooth sends \(wire.count) bytes in \(frames.count) pieces of \(pieceSize), the connection carries \(limit)")
        do {
            return try await send(wire, frames: frames, pieceSize: pieceSize, mayBeRefused: mayBeRefused, progress: progress)
        } catch {
            let refused = (error as? UnexpectedState)?.state == State.failed
            try? await link.write(refused ? Outcome.failed : Outcome.cancelled, to: .transferResult)
            throw Self.readable(error)
        }
    }

    private func receive(in pieceSize: Int) async throws -> BluetoothFile {
        try await prepare(request: .backupRequest, state: .backupState, pieceSize: pieceSize)
        var assembler = ChunkAssembler()
        do {
            for _ in 0..<(TransferFrames.largestFile / pieceSize) {
                switch try await state() {
                case State.started, State.running:
                    try assembler.add(try await link.read(.chunk))
                case State.finished:
                    guard assembler.isComplete else { throw BridgeError.transferFailed("zu früh zu Ende") }
                    let size = try TransferFrames.size(inInformation: try await link.read(.fileInformation))
                    try await link.write(Outcome.done, to: .transferResult)
                    return BluetoothFile(wire: assembler.file, size: size)
                case let other:
                    throw UnexpectedState(state: other)
                }
            }
            throw BridgeError.transferFailed("Datei zu groß")
        } catch {
            let heads = assembler.heads.enumerated().map { "\($0.offset + 1):\($0.element)" }
            note("Bluetooth pieces, number:sequence/size/received: \(heads.isEmpty ? "none" : heads.suffix(30).joined(separator: " "))")
            throw error
        }
    }

    private func send(
        _ wire: Data,
        frames: [Data],
        pieceSize: Int,
        mayBeRefused: Bool,
        progress: @Sendable (Int, Int) -> Void
    ) async throws -> Bool {
        try await prepare(request: .restoreRequest, state: .restoreState, pieceSize: pieceSize)
        try await link.write(TransferFrames.information(name: "backup.dat", size: wire.count), to: .fileInformation)
        try await expect(State.started)
        // How long the connection takes for a piece, and how long the camera after that.
        var (carrying, taking) = (Duration.zero, Duration.zero)
        defer {
            let (count, clock) = (Double(max(frames.count, 1)), { (time: Duration) in time / .milliseconds(1) })
            note(String(format: "Bluetooth pieces took %.0f ms on the way and %.0f ms in the camera", clock(carrying) / count, clock(taking) / count))
        }
        for (index, frame) in frames.enumerated() {
            do {
                let start = ContinuousClock.now
                try await link.write(frame, to: .chunk)
                let written = ContinuousClock.now
                carrying += written - start
                defer { taking += .now - written }
                try await expect(index == frames.count - 1 ? State.finished : State.running)
                progress(min((index + 1) * pieceSize, wire.count), wire.count)
            } catch let error as UnexpectedState where mayBeRefused && index == frames.count - 1 && error.state == State.failed {
                progress(wire.count, wire.count)
                try await link.write(Outcome.failed, to: .transferResult)
                return false
            } catch {
                note("Bluetooth restore stopped at piece \(index + 1) of \(frames.count), \(frame.count) bytes")
                throw error
            }
        }
        try await link.write(Outcome.done, to: .transferResult)
        return true
    }

    private func prepare(request: FujiCharacteristic, state: FujiCharacteristic, pieceSize: Int) async throws {
        try await link.subscribe(to: .transferState)
        try await link.subscribe(to: state)
        // Whatever came until now belongs to nothing that was asked for.
        await link.forget(.transferState)
        await link.forget(state)
        try await link.write(Data([0x01, 0x00]), to: request)
        guard try Self.word(try await link.next(state, within: patience)) == 1 else { throw BridgeError.bluetoothBusy }
        var size = ByteWriter()
        size.u32(UInt32(pieceSize))
        try await link.write(size.data, to: .chunkSize)
        try await link.write(Data(count: 4), to: .fileIndex)
    }

    private func state() async throws -> UInt16 {
        try Self.word(try await link.next(.transferState, within: patience))
    }

    private func expect(_ wanted: UInt16) async throws {
        let state = try await state()
        guard state == wanted else { throw UnexpectedState(state: state) }
    }

    private static func word(_ data: Data) throws -> UInt16 {
        var reader = ByteReader(data)
        return try reader.u16()
    }

    private static func readable(_ error: any Error) -> any Error {
        guard let unexpected = error as? UnexpectedState else { return error }
        return BridgeError.transferFailed("Die Kamera meldet Zustand \(unexpected.state)")
    }
}
