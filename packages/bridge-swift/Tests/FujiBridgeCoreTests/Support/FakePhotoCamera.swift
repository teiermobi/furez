import Foundation
@testable import FujiBridgeCore

/// The camera's side of its Wi-Fi, written from the description of the protocol and not from the code under test. Like
/// the real one it answers strictly in order, wants to be asked about a file before it hands it out, and falls silent
/// for good after anything it does not expect.
actor FakePhotoCamera: CameraNetworkAccess {
    struct File: Sendable {
        var name: String
        var data: Data
        var date = ""
        var thumb = Data([0xFF, 0xD8, 0xFF, 0xD9])
        /// What the camera hands out once it was told to give small copies.
        var small = Data([0xFF, 0xD8]) + Data(repeating: 5, count: 1_300_000)
    }

    /// By handle.
    var files: [UInt32: File] = [:]
    var listsNewestFirst = true
    /// D212 questions answered with "waiting for OK".
    var looksBeforeOK = 0
    /// Lists that come back empty before the real one.
    var emptyLists = 0
    var hasList = true
    var refusesGreetings = 0
    var busyAnswers = 0
    var refusesTrueSizes = false
    var refusesSmallCopies = false
    var refusesJoin = false
    /// So often it does not want to show its card.
    var refusesMode = 0
    var unreachable = 0
    /// Attempts at a time when the system still asks for permission.
    var notPermitted = 0
    /// Says nothing more from this kind of question on.
    var silentAt: String?
    /// Sends at most this many bytes of a file at once.
    var largestPiece = Int.max
    /// Hands files out in sections: no piece reaches from one into the next. This is the size on an X-E5 1.12.
    var section = 12_582_880
    var tellsSection = true
    /// Ends every file here.
    var endsAt: Int?
    var breaksAtPiece: Int?
    var version: UInt32 = 3
    /// Whether somebody looks at the app.
    var isAttended = true

    private(set) var joined: [CameraNetwork] = []
    private(set) var left = 0
    private(set) var sockets = 0
    private(set) var greeting = Data()
    private(set) var values: [UInt32: UInt16] = [:]
    private(set) var questions: [String] = []
    private(set) var isClosed = false
    private(set) var pieces = 0
    private(set) var failure: String?
    private var out = Data()
    private var asked: UInt32?
    private var next: UInt32 = 1
    private var hasSession = false

    func configure(_ change: @Sendable (isolated FakePhotoCamera) -> Void) { change(self) }

    func join(_ network: CameraNetwork) async throws {
        if refusesJoin { throw BridgeError.networkJoinFailed("macOS findet es nicht") }
        joined.append(network)
    }

    func leave(_ network: CameraNetwork) async { left += 1 }

    func socket(within limit: Duration) async throws -> any CameraSocket {
        sockets += 1
        if notPermitted > 0 {
            notPermitted -= 1
            throw BridgeError.localNetworkDenied
        }
        if unreachable > 0 {
            unreachable -= 1
            throw LinkError.timeout
        }
        isClosed = false
        hasSession = false
        next = 1
        out = Data()
        return FakeSocket(camera: self, number: sockets)
    }

    /// Without a number: the network goes away.
    func close(_ socket: Int? = nil) {
        if socket == nil || socket == sockets { isClosed = true }
    }

    func give(_ count: Int, to socket: Int) throws -> Data {
        guard !isClosed, socket == sockets else { throw LinkError.closed }
        guard out.count >= count else { throw LinkError.timeout }
        defer { out = Data(out.dropFirst(count)) }
        return Data(out.prefix(count))
    }

    func take(_ data: Data, from socket: Int) throws {
        guard !isClosed, socket == sockets else { throw LinkError.closed }
        guard failure == nil else { return }
        guard hasSession || data.count != 82 else { return greet(data) }
        var rest = data
        var command: (code: UInt16, id: UInt32, parameters: [UInt32])?
        var payload: Data?
        while rest.count >= 12 {
            let length = Int(Self.u32(rest, 0))
            if length == 8 { break }
            guard length >= 12, length <= rest.count else { return fail("length \(length) of \(rest.count)") }
            let packet = Data(rest.prefix(length))
            rest = Data(rest.dropFirst(length))
            let (code, id) = (Self.u16(packet, 6), Self.u32(packet, 8))
            if Self.u16(packet, 4) == 1 {
                command = (code, id, stride(from: 12, to: length, by: 4).map { Self.u32(packet, $0) })
            } else {
                guard code == command?.code, id == command?.id else { return fail("data for another command") }
                payload = Data(packet.dropFirst(12))
            }
        }
        guard let command else { return fail("no command") }
        guard command.id == next else { return fail("number \(command.id) instead of \(next)") }
        next += 1
        answer(command.code, command.id, command.parameters, payload)
    }

    private func greet(_ data: Data) {
        greeting = data
        if refusesGreetings > 0 {
            refusesGreetings -= 1
            out += Self.le(12) + Self.le(5) + Self.le(0x2019)
            return
        }
        let mark = Data([0x08, 0x70, 0xB0, 0x61, 0x0A, 0x8B, 0x45, 0x93, 0xB2, 0xE7, 0x93, 0x57, 0xDD, 0x36, 0xE0, 0x50])
        let name = Data("X-E5".utf8.flatMap { [$0, 0] })
        out += Self.le(68) + Self.le(2) + Self.le(0) + mark + name + Data(count: 68 - 28 - name.count)
    }

    private func answer(_ code: UInt16, _ id: UInt32, _ parameters: [UInt32], _ payload: Data?) {
        questions.append(([code].map { String(format: "%04X", $0) } + parameters.map { String(format: "%X", $0) }).joined(separator: " "))
        let first = parameters.first ?? 0
        if let silentAt, questions.last?.hasPrefix(silentAt) == true { return fail("silent") }
        if code == 0x1002 {
            hasSession = true
            return reply(0x2001, id)
        }
        guard hasSession else { return fail("no session") }
        if busyAnswers > 0, code != 0x1015 || first != 0xD212 {
            busyAnswers -= 1
            return reply(0x2019, id)
        }
        switch (code, first) {
        case (0x1015, 0xD212):
            let isWaiting = looksBeforeOK > 0
            if isWaiting { looksBeforeOK -= 1 }
            let state = isWaiting ? 0 : UInt32(values[0xDF01] ?? 6)
            reply(0x2001, id, code, Self.le16(2) + Self.le16(0xD222) + Self.le(UInt32(files.count)) + Self.le16(0xDF00) + Self.le(state))
        case (0x1015, 0xD235): tellsSection ? reply(0x2001, id, code, Self.le(UInt32(section))) : reply(0x200A, id)
        case (0x1015, 0xDF28): reply(0x2001, id, code, Self.le(version))
        case (0x1015, 0xD621):
            if !hasList { return reply(0x200A, id) }
            if emptyLists > 0 {
                emptyLists -= 1
                return reply(0x2001, id, code, Self.le(0))
            }
            reply(0x2001, id, code, list())
        case (0x1015, _): reply(0x2001, id, code, Self.le(1))
        case (0x1016, 0xD226) where Self.u16(payload ?? Data([0, 0]), 0) == 1 && refusesSmallCopies: reply(0x200A, id)
        case (0x1016, 0xD227) where refusesTrueSizes: reply(0x200A, id)
        case (0x1016, 0xDF01) where refusesMode > 0:
            refusesMode -= 1
            reply(0x2005, id)
        case (0x1016, _):
            guard let payload else { return fail("nothing to set") }
            values[first] = Self.u16(payload, 0)
            reply(0x2001, id)
        case (0x1007, _): reply(0x2001, id, code, list())
        case (0x1008, _):
            guard let file = files[first] else { return reply(0x2009, id) }
            asked = first
            reply(0x2001, id, code, info(file))
        case (0x100A, _):
            guard asked == first, let file = files[first] else { return fail("thumbnail without asking") }
            reply(0x2001, id, code, file.thumb)
        case (0x101B, _):
            guard asked == first, let file = files[first] else { return fail("bytes without asking") }
            pieces += 1
            if breaksAtPiece == pieces { isClosed = true; return }
            let content = values[0xD226] == 2 ? file.data : file.small
            let whole = content.prefix(endsAt ?? content.count)
            let start = min(Int(parameters[1]), whole.count)
            reply(0x2001, id, code, Data(whole.dropFirst(start).prefix(min(Int(parameters[2]), largestPiece, section - start % section))))
        case (0x9050...0x9055, _): reply(0x2009, id)
        case (0x1003, _): reply(0x2001, id)
        default: fail("unexpected \(String(code, radix: 16))")
        }
    }

    private func list() -> Data {
        let handles = files.keys.sorted { listsNewestFirst ? $0 > $1 : $0 < $1 }
        return Self.le(UInt32(handles.count)) + handles.map(Self.le).reduce(Data(), +)
    }

    /// The first 52 bytes with format, size and pixels, then name and date.
    private func info(_ file: File) -> Data {
        var head = Data(count: 52)
        head.replaceSubrange(4..<6, with: Self.le16(0x3801))
        head.replaceSubrange(8..<12, with: Self.le(values[0xD227] == 1 ? UInt32(file.data.count) : 100_000))
        head.replaceSubrange(26..<34, with: Self.le(7728) + Self.le(5152))
        return head + Self.string(file.name) + Self.string(file.date) + Self.string("")
    }

    private func reply(_ response: UInt16, _ id: UInt32, _ operation: UInt16 = 0, _ data: Data? = nil) {
        if let data { out += Self.le(UInt32(data.count + 12)) + Self.le16(2) + Self.le16(operation) + Self.le(id) + data }
        out += Self.le(12) + Self.le16(3) + Self.le16(response) + Self.le(id)
    }

    private func fail(_ why: String) { failure = why }

    private static func string(_ text: String) -> Data {
        text.isEmpty ? Data([0]) : Data([UInt8(text.utf16.count + 1)]) + Data(text.utf16.flatMap { [UInt8($0 & 0xFF), UInt8($0 >> 8)] }) + Data([0, 0])
    }

    private static func le16(_ value: UInt16) -> Data { Data([UInt8(value & 0xFF), UInt8(value >> 8)]) }
    private static func le(_ value: UInt32) -> Data { Data((0..<4).map { UInt8(truncatingIfNeeded: value >> ($0 * 8)) }) }
    private static func u16(_ data: Data, _ at: Int) -> UInt16 { UInt16(data[data.startIndex + at]) | UInt16(data[data.startIndex + at + 1]) << 8 }
    private static func u32(_ data: Data, _ at: Int) -> UInt32 { UInt32(u16(data, at)) | UInt32(u16(data, at + 2)) << 16 }
}

struct FakeSocket: CameraSocket {
    let camera: FakePhotoCamera
    let number: Int

    func send(_ data: Data, within limit: Duration) async throws { try await camera.take(data, from: number) }
    func receive(_ count: Int, within limit: Duration) async throws -> Data { try await camera.give(count, to: number) }
    func close() async { await camera.close(number) }
    var ownAddress: UInt32 { 0xC0A8_0002 }
}

/// A JPEG head with one EXIF block that says when the picture was taken.
enum Exif {
    static func head(taken: String, bigEndian: Bool = false) -> Data {
        func number(_ value: Int, _ bytes: Int) -> [UInt8] {
            let little = (0..<bytes).map { UInt8(value >> ($0 * 8) & 0xFF) }
            return bigEndian ? little.reversed() : little
        }
        var tiff: [UInt8] = bigEndian ? [0x4D, 0x4D] : [0x49, 0x49]
        tiff += number(42, 2) + number(8, 4)
        tiff += number(1, 2) + number(0x8769, 2) + number(4, 2) + number(1, 4) + number(26, 4) + number(0, 4)
        tiff += number(1, 2) + number(0x9003, 2) + number(2, 2) + number(20, 4) + number(44, 4) + number(0, 4)
        tiff += Array(taken.utf8) + [0]
        return Data([0xFF, 0xD8, 0xFF, 0xE1, 0, 0]) + Data("Exif\0\0".utf8) + Data(tiff)
    }
}
