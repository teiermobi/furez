import Foundation

/// PTP as a Fujifilm camera speaks it on its own Wi-Fi: a greeting of Fujifilm's, then the same containers as over USB.
/// One question at a time; after a failure the connection is done for. Sources: libfuji lib/fuji.c and lib/fujiptp.h,
/// fujikit docs/FUJIFILM-PROTOCOL.md §5.3 (both MIT).
actor PhotoConnection {
    private static let greetingLength = 82
    private static let nameOffset = 28
    /// The camera's half of the greeting carries this mark. Anything else on that address is not a camera.
    private static let cameraMark = Data([0x08, 0x70, 0xB0, 0x61, 0x0A, 0x8B, 0x45, 0x93, 0xB2, 0xE7, 0x93, 0x57, 0xDD, 0x36, 0xE0, 0x50])
    private static let clientMark: [UInt32] = [0x8F53_E4F2, 0x5D48_A5AD, 0x0B7F_B287, 0xD0DE_D5D3]
    private static let goodbye = Data([0x08, 0x00, 0x00, 0x00, 0xFF, 0xFF, 0xFF, 0xFF])
    /// More than one window of a file with its header; a longer announcement is no container.
    private static let largestPacket = 16 * 1024 * 1024
    /// Received at once: the time limit counts from one to the next, and someone who waits sees it move.
    private static let slice = 512 * 1024
    private static let busyAnswers = 5
    private static let trailLength = 12

    private let socket: any CameraSocket
    private let patience: Duration
    private let note: @Sendable (String) -> Void
    private let lock = AsyncLock()
    private var transaction: UInt32 = 0
    private var hasSession = false
    private var isBroken = false
    private var hasTakenLeave = false
    private(set) var lastAnswer = ContinuousClock.now
    /// The latest questions and how long each took, for the log: a camera that falls silent does not say why.
    private var trail: [String] = []

    init(socket: any CameraSocket, patience: Duration, note: @escaping @Sendable (String) -> Void = { _ in }) {
        self.socket = socket
        self.patience = patience
        self.note = note
    }

    /// Greets the camera and opens the session. `busy` waits between two greetings the camera turned away.
    func open(as name: String, busy: Duration, settle: Duration) async throws {
        let greeting = Self.greeting(name: name, address: await socket.ownAddress)
        for _ in 1...Self.busyAnswers {
            try await socket.send(greeting, within: patience)
            let answer = try await packet(within: patience)
            switch try Self.kind(of: answer) {
            case 2 where answer.count >= Self.nameOffset && answer.dropFirst(12).starts(with: Self.cameraMark):
                // A session asked for in the same moment gets no answer.
                try await Task.sleep(for: settle)
                let reply = try await send(.openSession, [1])
                guard reply.isOK || reply.response == .sessionAlreadyOpen else {
                    throw BridgeError.ptp(operation: .openSession, response: reply.response)
                }
                hasSession = true
                return
            case 5:
                // 0x2019: busy, or it expects another name. 0x201E: somebody else is connected.
                note("Photos: greeting turned away\(Self.reason(in: answer))")
                try await Task.sleep(for: busy)
            case let kind:
                throw BridgeError.malformed("Gruß der Art \(kind)")
            }
        }
        throw BridgeError.networkBusy
    }

    /// `arrived` hears how many bytes of a long answer are here.
    func send(
        _ operation: PTPOperationCode,
        _ parameters: [UInt32] = [],
        dataOut: Data? = nil,
        within limit: Duration? = nil,
        arrived: (@Sendable (Int) -> Void)? = nil
    ) async throws -> PTPReply {
        try await lock.withLock { try await self.exchange(operation, parameters, dataOut, limit, arrived) }
    }

    /// Lets go without a word. What the camera was handing out stays undone for it, and it offers that again.
    func drop() async {
        isBroken = true
        await socket.close()
    }

    /// Waits until the camera says goodbye, answers with the same, and lets go. False if it has said nothing.
    func farewell(within limit: Duration) async -> Bool {
        if hasTakenLeave { return true }
        guard !isBroken, (try? await packet(within: limit)) == Self.goodbye else {
            await close()
            return false
        }
        await takeLeave()
        return true
    }

    private func takeLeave() async {
        (isBroken, hasTakenLeave) = (true, true)
        try? await socket.send(Self.goodbye, within: .seconds(1))
        await socket.close()
    }

    /// Says goodbye when nothing is under way, and lets go in any case.
    func close() async {
        let isPolite = hasSession && !isBroken
        isBroken = true
        if isPolite {
            transaction += 1
            let end = PTPCommand(operation: .closeSession, transactionID: transaction).encoded()
            try? await socket.send(end + Self.goodbye, within: .seconds(1))
        }
        await socket.close()
    }

    // MARK: - Steps

    private func exchange(
        _ operation: PTPOperationCode, _ parameters: [UInt32], _ dataOut: Data?, _ limit: Duration?, _ arrived: (@Sendable (Int) -> Void)?
    ) async throws -> PTPReply {
        guard !isBroken else { throw BridgeError.photosLost }
        transaction += 1
        let own = transaction
        let asked = ContinuousClock.now
        var out = PTPCommand(operation: operation, parameters: parameters, transactionID: own).encoded()
        if let dataOut { out.append(Self.container(.data, operation.rawValue, own, dataOut)) }
        do {
            try await socket.send(out, within: limit ?? patience)
            var data = Data()
            while true {
                let answer = try await packet(within: limit ?? patience, arrived: arrived)
                if answer == Self.goodbye {
                    await takeLeave()
                    throw CameraGoodbye()
                }
                var reader = ByteReader(answer.prefix(PTPCommand.headerLength), offset: 4)
                let kind = PTPContainerType(rawValue: try reader.u16())
                _ = try reader.u16()
                let transaction = try reader.u32()
                if kind == .event { continue }
                guard transaction == own else { throw BridgeError.malformed("Antwort auf eine andere Frage") }
                if kind == .data {
                    data.append(answer.dropFirst(PTPCommand.headerLength))
                    continue
                }
                guard kind == .response else { throw BridgeError.malformed("Container der Art \(kind.map(\.rawValue) ?? 0)") }
                lastAnswer = .now
                let reply = PTPReply(response: try PTPResponse.decode(answer).code, data: data)
                keep(Self.name(operation, parameters) + (reply.isOK ? "" : " \(reply.response.hex)"), since: asked)
                return reply
            }
        } catch {
            keep(Self.name(operation, parameters) + " unanswered", since: asked)
            note("Photos: last questions " + trail.joined(separator: ", "))
            // What the camera says next could belong to this question.
            isBroken = true
            await socket.close()
            throw error
        }
    }

    private func keep(_ question: String, since asked: ContinuousClock.Instant) {
        trail.append(String(format: "%@ %.0f ms", question, (ContinuousClock.now - asked) / .milliseconds(1)))
        if trail.count > Self.trailLength { trail.removeFirst() }
    }

    /// Properties by their number. Which file, or what was set, stays out.
    private static func name(_ operation: PTPOperationCode, _ parameters: [UInt32]) -> String {
        guard operation == .getDevicePropValue || operation == .setDevicePropValue, let property = parameters.first else {
            return operation.hex
        }
        return operation.hex + String(format: "(%04X)", property)
    }

    private func packet(within limit: Duration, arrived: (@Sendable (Int) -> Void)? = nil) async throws -> Data {
        let head = try await socket.receive(4, within: limit)
        var reader = ByteReader(head)
        let length = Int(try reader.u32())
        guard (8...Self.largestPacket).contains(length) else { throw BridgeError.malformed("Paket mit \(length) Bytes") }
        var packet = head
        packet.reserveCapacity(length)
        while packet.count < length {
            packet.append(try await socket.receive(min(Self.slice, length - packet.count), within: limit))
            if length > Self.slice { arrived?(packet.count - PTPCommand.headerLength) }
        }
        return packet
    }

    private static func reason(in packet: Data) -> String {
        var reader = ByteReader(packet, offset: 8)
        return (try? reader.u32()).map { String(format: ", 0x%04X", $0) } ?? ""
    }

    private static func kind(of packet: Data) throws -> UInt32 {
        var reader = ByteReader(packet, offset: 4)
        return try reader.u32()
    }

    static func container(_ type: PTPContainerType, _ code: UInt16, _ transaction: UInt32, _ payload: Data) -> Data {
        var writer = ByteWriter()
        writer.u32(UInt32(PTPCommand.headerLength + payload.count))
        writer.u16(type.rawValue)
        writer.u16(code)
        writer.u32(transaction)
        writer.append(payload)
        return writer.data
    }

    /// The name should be the one given over Bluetooth: the camera shows it when it asks for permission.
    static func greeting(name: String, address: UInt32) -> Data {
        var writer = ByteWriter()
        writer.u32(UInt32(greetingLength))
        writer.u32(1)
        clientMark.forEach { writer.u32($0) }
        writer.u32(address)
        for unit in name.utf16.prefix((greetingLength - nameOffset) / 2 - 1) { writer.u16(unit) }
        return writer.data + Data(count: greetingLength - writer.data.count)
    }
}

/// The camera has ended the connection by itself, with a word.
struct CameraGoodbye: Error {}
