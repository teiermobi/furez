import Foundation

/// The pictures a camera hands out by itself after they were taken, one after the other. That is another conversation than
/// looking at the card (`PhotoGallery`): there is no list, the picture on offer is always number 1, and the camera ticks it
/// off once it has given its last byte away. Read from the firmware of an X-E5 1.12, and not tried on a camera yet.
///
/// Two of its questions are never asked here. 0x9056 ticks a picture off although nothing of it has arrived, and 0x9060
/// takes it off the list. So does asking for bytes behind the end of a file. Whatever goes wrong, the connection is
/// dropped without a word: then the camera keeps the picture and offers it again.
actor PhotoQueue {
    /// A picture that is ready.
    struct Offer: Equatable, Sendable {
        var name: String
        var size: Int64
        /// How many still wait, this one included. Nothing if the camera has not said so.
        var waiting: Int?
        /// The camera takes it back then, however much of it has arrived.
        var until: ContinuousClock.Instant
    }

    private enum Property {
        static let ready: UInt32 = 0xD220
        static let state: UInt32 = 0xDF00
        static let mode: UInt32 = 0xDF01
        static let waiting: UInt32 = 0xDF41
    }

    /// "Hand out new pictures", as mode and, once it is reached, as state.
    private static let handingOut: UInt16 = 18
    private static let onOffer: UInt32 = 1
    private static let busyAnswers = 5
    /// Cameras read at full speed only from multiples of this.
    private static let block: Int64 = 512

    private let connection: PhotoConnection
    private let timing: PhotoArrivals.Timing
    private var state: UInt32 = 0
    private var waiting: Int?

    init(connection: PhotoConnection, timing: PhotoArrivals.Timing) {
        self.connection = connection
        self.timing = timing
    }

    /// Nothing else is set: the camera refuses what belongs to looking at the card.
    func open() async throws {
        var writer = ByteWriter()
        writer.u16(Self.handingOut)
        let reply = try await ask(.setDevicePropValue, [Property.mode], dataOut: writer.data)
        guard reply.isOK else { throw BridgeError.ptp(operation: .setDevicePropValue, response: reply.response) }
    }

    /// The next picture as soon as the camera has it ready. Nothing if it offers none for so long, or says goodbye.
    func next(within limit: Duration) async throws -> Offer? {
        let end = ContinuousClock.now + limit
        do {
            while try await !isReady() {
                guard ContinuousClock.now < end else { return nil }
                try await Task.sleep(for: timing.look)
            }
        } catch is CameraGoodbye {
            return nil
        }
        let offered = ContinuousClock.now
        let reply = try await ask(.getObjectInfo, [Self.onOffer])
        guard reply.isOK else { throw BridgeError.ptp(operation: .getObjectInfo, response: reply.response) }
        guard let info = PhotoInfo(reply.data), info.size > 0 else { throw BridgeError.malformed("Bild ohne Namen oder Größe") }
        let isRaw = info.name.lowercased().hasSuffix(".raf")
        return Offer(name: info.name, size: info.size, waiting: waiting, until: offered + (isRaw ? timing.raw : timing.picture))
    }

    /// Asking empties the camera's list of changes, so what it says once has to be kept.
    private func isReady() async throws -> Bool {
        let reply = try await ask(.getDevicePropValue, [CameraEvents.property])
        guard reply.isOK else { return false }
        let changes = CameraEvents.numbers(in: reply.data)
        if let state = changes[Property.state] { self.state = state }
        if let waiting = changes[Property.waiting] { self.waiting = Int(waiting) }
        return changes[Property.ready] == 1 && state == UInt32(Self.handingOut)
    }

    /// Hands the picture over piece by piece, without a gap. Between two pieces the camera must not be asked anything else,
    /// or the picture is gone. The last piece is a small one, and it is only asked for once `secure` has returned: with
    /// it the camera takes the whole picture for delivered.
    func fetch(
        _ offer: Offer,
        arrived: @escaping @Sendable (Int64) -> Void,
        take: @Sendable (Data) async throws -> Void,
        secure: @Sendable () async throws -> Void
    ) async throws {
        let last = max(0, (offer.size - Int64(timing.lastPiece)) / Self.block * Self.block)
        var received: Int64 = 0
        while received < offer.size {
            let isLast = received >= last
            if isLast { try await secure() }
            let left = offer.until - .now
            guard left > .zero else { throw incomplete(received, offer) }
            let length = min(Int64(timing.piece), (isLast ? offer.size : last) - received)
            let start = received
            let reply = try await connection.send(
                .getPartialObject, [Self.onOffer, UInt32(start), UInt32(length), 0], within: min(left, timing.answer)
            ) { arrived(start + Int64($0)) }
            guard reply.isOK else { throw BridgeError.ptp(operation: .getPartialObject, response: reply.response) }
            guard !reply.data.isEmpty, reply.data.count <= length else { throw incomplete(received, offer) }
            try await take(reply.data)
            received += Int64(reply.data.count)
            arrived(received)
        }
    }

    /// After the last picture the camera says goodbye and waits for the same.
    func farewell() async -> Bool { await connection.farewell(within: timing.farewell) }

    /// Without a word: the camera keeps what it has not ticked off.
    func drop() async { await connection.drop() }

    private func incomplete(_ received: Int64, _ offer: Offer) -> BridgeError {
        .photoIncomplete(received: Int(received), expected: Int(offer.size))
    }

    /// Asks again while the camera is busy. Never for a piece of a picture.
    private func ask(_ operation: PTPOperationCode, _ parameters: [UInt32], dataOut: Data? = nil) async throws -> PTPReply {
        for _ in 1..<Self.busyAnswers {
            let reply = try await connection.send(operation, parameters, dataOut: dataOut)
            guard reply.response == .deviceBusy else { return reply }
            try await Task.sleep(for: timing.look)
        }
        return try await connection.send(operation, parameters, dataOut: dataOut)
    }
}
