import Foundation
@testable import FujiBridgeCore

/// The camera's side when it hands out new pictures by itself, written from what the firmware of an X-E5 1.12 does and not
/// from the code under test. It remembers every question that would cost somebody a picture.
actor FakeQueueCamera: CameraNetworkAccess {
    struct Picture: Sendable {
        var name: String
        var data: Data
        var format: UInt16 = 0x3801
    }

    /// Taken, and not yet on the other side.
    var waiting: [Picture] = []
    /// Questions for changes before the next picture is ready.
    var looksBeforeReady = 1
    /// Says how many still wait.
    var counts = true
    /// Ends the session with a word after the last picture.
    var saysGoodbye = true
    /// The network goes away at this piece, counted from the first one.
    var breaksAtPiece: Int?
    /// The camera itself gives up at this piece.
    var givesUpAtPiece: Int?
    /// Answers this piece with nothing in it.
    var emptyPiece: Int?
    var refusesMode = false
    var refusesJoin = false
    /// Somebody takes another picture while the last one is on its way.
    var takesAnother: Picture?

    private(set) var joined = 0
    private(set) var left = 0
    private(set) var ticked: [String] = []
    /// Pictures the camera gave up because of a wrong question, or ticked off although they had not arrived.
    private(set) var mistakes: [String] = []
    private(set) var questions: [String] = []
    private(set) var pieces = 0
    /// How the session ended: with goodbyes from both sides, with one from this side, or without a word.
    private(set) var end: String?
    private var out = Data()
    private var isClosed = true
    private var mode: UInt16 = 0
    private var hasSession = false
    private var looks = 0
    private var isReady = false
    /// The list of changes, empty once it was read.
    private var changes: [(UInt16, Data)] = []
    /// How far the picture on offer has gone. Nothing before its first piece.
    private var sent: Int?
    private var saidGoodbye = false

    func configure(_ change: @Sendable (isolated FakeQueueCamera) -> Void) { change(self) }

    func join(_ network: CameraNetwork) async throws {
        if refusesJoin { throw BridgeError.networkJoinFailed("iOS findet es nicht") }
        joined += 1
    }

    func leave(_ network: CameraNetwork) async { left += 1 }

    func socket(within limit: Duration) async throws -> any CameraSocket {
        (isClosed, hasSession, mode, isReady, sent, saidGoodbye, end) = (false, false, 0, false, nil, false, nil)
        (out, changes, looks) = (Data(), [], 0)
        return QueueSocket(camera: self)
    }

    func close() {
        isClosed = true
        if end == nil { end = "silent" }
    }

    func give(_ count: Int) throws -> Data {
        guard !isClosed else { throw LinkError.closed }
        guard out.count >= count else { throw LinkError.timeout }
        defer { out = Data(out.dropFirst(count)) }
        return Data(out.prefix(count))
    }

    func take(_ data: Data) throws {
        guard !isClosed else { throw LinkError.closed }
        guard data.count != 82 else {
            let mark = Data([0x08, 0x70, 0xB0, 0x61, 0x0A, 0x8B, 0x45, 0x93, 0xB2, 0xE7, 0x93, 0x57, 0xDD, 0x36, 0xE0, 0x50])
            out += Self.le(68) + Self.le(2) + Self.le(0) + mark + Data(count: 40)
            return
        }
        if data == Self.goodbye {
            end = saidGoodbye ? "both" : "odd"
            return
        }
        let (length, code, id) = (Int(Self.u32(data, 0)), Self.u16(data, 6), Self.u32(data, 8))
        let parameters = stride(from: 12, to: length, by: 4).map { Self.u32(data, $0) }
        let rest = Data(data.dropFirst(length))
        if code == 0x1003 { end = rest == Self.goodbye ? "polite" : "odd" }
        answer(code, id, parameters, rest.count > 12 ? Data(rest.dropFirst(12)) : nil)
    }

    private func answer(_ code: UInt16, _ id: UInt32, _ parameters: [UInt32], _ payload: Data?) {
        let first = parameters.first ?? 0
        questions.append(String(format: "%04X", code) + parameters.map { String(format: " %X", $0) }.joined())
        switch (code, first) {
        case (0x1002, _):
            hasSession = true
            reply(0x2001, id)
        case (0x1003, _): reply(0x2001, id)
        case (0x1016, 0xDF01):
            mode = payload.map { Self.u16($0, 0) } ?? 0
            reply(refusesMode ? 0x201C : 0x2001, id)
        // Everything that belongs to looking at the card.
        case (0x1016, _): reply(0x200A, id)
        case (0x1015, 0xD212):
            disturb()
            offer()
            let list = changes.reduce(Self.le16(UInt16(changes.count))) { $0 + Self.le16($1.0) + $1.1 }
            changes = []
            reply(0x2001, id, code, list)
        case (0x1015, _):
            disturb()
            reply(0x2001, id, code, Self.le(0))
        case (0x1008, 1) where isReady && sent == nil: reply(0x2001, id, code, info(waiting[0]))
        case (0x1008, _):
            disturb()
            reply(0x2009, id, code, Data())
        case (0x101B, _): piece(id, parameters)
        case (0x9056, _), (0x9060, _): lose("\(String(code, radix: 16))")
        default: reply(0x2005, id)
        }
    }

    /// A question between two pieces: the picture is gone from this session, and stays on the list.
    private func disturb() {
        if sent != nil { (isReady, sent) = (false, nil) }
    }

    private func offer() {
        guard mode == 18, !isReady, !waiting.isEmpty else { return }
        looks += 1
        guard looks > looksBeforeReady else { return }
        (looks, isReady) = (0, true)
        changes += [(0xD22F, Data([1, 0, 0])), (0xDF00, Self.le(18)), (0xD220, Self.le(1))]
        if counts { changes.append((0xDF41, Self.le(UInt32(waiting.count)))) }
    }

    private func piece(_ id: UInt32, _ parameters: [UInt32]) {
        guard isReady, parameters.count == 4, parameters[0] == 1, parameters[3] == 0 else { return reply(0x2009, id) }
        let (start, length, data) = (Int(parameters[1]), Int(parameters[2]), waiting[0].data)
        pieces += 1
        if breaksAtPiece == pieces {
            isClosed = true
            return
        }
        if givesUpAtPiece == pieces { return reply(0x201F, id, 0x101B, Data()) }
        guard start < data.count, length > 0, length <= 0xBFFFE0 else {
            lose("bytes behind the end")
            return reply(0x201D, id, 0x101B, Data())
        }
        if start != sent ?? 0 { mistakes.append("a gap") }
        if emptyPiece == pieces { return reply(0x2001, id, 0x101B, Data()) }
        let content = data.dropFirst(start).prefix(length)
        sent = start + content.count
        reply(0x2001, id, 0x101B, Data(content))
        guard sent == data.count else { return }
        let last = waiting.count == 1 && takesAnother == nil
        ticked.append(waiting.removeFirst().name)
        if let takesAnother { waiting.append(takesAnother) }
        (isReady, sent, takesAnother) = (false, nil, nil)
        if last, saysGoodbye {
            saidGoodbye = true
            out += Self.goodbye
        }
    }

    private func lose(_ why: String) {
        mistakes.append(why)
        if isReady { waiting.removeFirst() }
        (isReady, sent) = (false, nil)
    }

    private func info(_ picture: Picture) -> Data {
        var head = Data(count: 52)
        head.replaceSubrange(0..<4, with: Self.le(0x1000_0001))
        head.replaceSubrange(4..<6, with: Self.le16(picture.format))
        head.replaceSubrange(8..<12, with: Self.le(UInt32(picture.data.count)))
        return head + Self.string(picture.name) + Self.string("20261231T235900") + Data([0, 0])
    }

    private func reply(_ response: UInt16, _ id: UInt32, _ operation: UInt16 = 0, _ data: Data? = nil) {
        if let data { out += Self.le(UInt32(data.count + 12)) + Self.le16(2) + Self.le16(operation) + Self.le(id) + data }
        out += Self.le(12) + Self.le16(3) + Self.le16(response) + Self.le(id)
    }

    private static let goodbye = Data([8, 0, 0, 0, 0xFF, 0xFF, 0xFF, 0xFF])
    private static func string(_ text: String) -> Data {
        Data([UInt8(text.utf16.count + 1)]) + Data(text.utf16.flatMap { [UInt8($0 & 0xFF), UInt8($0 >> 8)] }) + Data([0, 0])
    }

    private static func le16(_ value: UInt16) -> Data { Data([UInt8(value & 0xFF), UInt8(value >> 8)]) }
    private static func le(_ value: UInt32) -> Data { Data((0..<4).map { UInt8(truncatingIfNeeded: value >> ($0 * 8)) }) }
    private static func u16(_ data: Data, _ at: Int) -> UInt16 { UInt16(data[data.startIndex + at]) | UInt16(data[data.startIndex + at + 1]) << 8 }
    private static func u32(_ data: Data, _ at: Int) -> UInt32 { UInt32(u16(data, at)) | UInt32(u16(data, at + 2)) << 16 }
}

private struct QueueSocket: CameraSocket {
    let camera: FakeQueueCamera

    func send(_ data: Data, within limit: Duration) async throws { try await camera.take(data) }
    func receive(_ count: Int, within limit: Duration) async throws -> Data { try await camera.give(count) }
    func close() async { await camera.close() }
    var ownAddress: UInt32 { 0xC0A8_0002 }
}

/// What has to outlive the app, here for one test.
final class FakePictureMemory: PictureMemory, @unchecked Sendable {
    private let lock = NSLock()
    private var values: (isWanted: Bool, told: [String: UInt8], isWaiting: Bool)

    init(isWanted: Bool) { values = (isWanted, [:], false) }

    var isWanted: Bool {
        get { lock.withLock { values.isWanted } }
        set { lock.withLock { values.isWanted = newValue } }
    }
    var told: [String: UInt8] {
        get { lock.withLock { values.told } }
        set { lock.withLock { values.told = newValue } }
    }
    var isWaiting: Bool {
        get { lock.withLock { values.isWaiting } }
        set { lock.withLock { values.isWaiting = newValue } }
    }
}
