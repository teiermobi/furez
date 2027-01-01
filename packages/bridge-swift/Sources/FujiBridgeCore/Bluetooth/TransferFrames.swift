import Foundation

/// How the camera cuts a file into pieces: `u16 sequence | u32 size | data | u16 trailer`, all little-endian. The last
/// piece has sequence 0xFFFF and ends with the byte sum of the whole file.
public enum TransferFrames {
    /// What Fujifilm's app asks for. The firmware refuses a piece that names more, the sum in the last one included.
    public static let pieceSize = 120
    /// For a file that is a whole number of pieces long, see `ChunkAssembler.EmptyPiece`.
    static let otherPieceSize = 119
    /// A FUREZ on the camera can lift that to the 240 bytes that Fujifilm's buffer has room for. This many, with
    /// everything around them, fit into one packet of 247, the most that Bluetooth LE carries at once.
    public static let largestPiece = 234
    public static let lastSequence: UInt16 = 0xFFFF
    public static let informationSize = 44
    /// Header, sum and trailer.
    static let around = 6 + 4
    public static let largestFrame = pieceSize + around
    /// A packed X-E5 settings file has about 1.6 KB; anything near this is not one.
    public static let largestFile = 128 * 1024
    /// The room an X-E5 with firmware 1.12 has for a file it takes. It checks no length, and behind the room lie other
    /// values of its Bluetooth code.
    public static let roomInCamera = 35_264
    static let nameSize = 40

    public static func sum(_ data: Data) -> UInt16 {
        data.reduce(0) { $0 &+ UInt16($1) }
    }

    /// The largest piece a connection carries whole.
    static func piece(within limit: Int) -> Int {
        min(largestPiece, max(pieceSize, limit - around))
    }

    /// The frames that carry `file` to the camera.
    public static func frames(for file: Data, pieceSize: Int = pieceSize) throws -> [Data] {
        guard !file.isEmpty, file.count <= roomInCamera else {
            throw BridgeError.invalidParams("Die Datei hat \(file.count) Bytes")
        }
        let bytes = [UInt8](file)
        let sum = sum(file)
        // Where the sum finds no room behind the last bytes, it gets a piece of its own.
        return stride(from: 0, to: bytes.count + 2, by: pieceSize).enumerated().map { index, start in
            let piece = bytes[min(start, bytes.count)..<min(start + pieceSize, bytes.count)]
            let isLast = start + pieceSize >= bytes.count + 2
            var frame = ByteWriter()
            frame.u16(isLast ? lastSequence : UInt16(index))
            frame.u32(UInt32(piece.count + (isLast ? 2 : 0)))
            frame.append(Data(piece))
            if isLast { frame.u16(sum) }
            frame.u16(isLast ? sum : 0)
            return frame.data
        }
    }

    /// Name (40 bytes, padded with zeros) and size on the wire.
    public static func information(name: String, size: Int) -> Data {
        var data = Data(name.utf8.prefix(nameSize))
        data.append(Data(count: nameSize - data.count))
        var writer = ByteWriter()
        writer.append(data)
        writer.u32(UInt32(size))
        return writer.data
    }

    /// The size a file information names. For a packed file this is the size once unpacked.
    static func size(inInformation data: Data) throws -> Int {
        guard data.count >= informationSize else { throw BridgeError.transferFailed("Dateiangaben mit \(data.count) Bytes") }
        var reader = ByteReader(data, offset: nameSize)
        return Int(try reader.u32())
    }
}

/// Puts the pieces the camera sends back together and refuses anything out of order. What follows a piece is not looked
/// at: an X-E5 fills each one up to 248 bytes, other cameras add a trailer of two or nothing. The sum at the end speaks
/// for the whole file.
struct ChunkAssembler {
    /// What an X-E5 sends in place of the last piece when the file is a whole number of pieces long: it reckons how much
    /// is left and arrives at nothing, so the last bytes never come. Cut another way the same file comes whole.
    struct EmptyPiece: Error {}

    /// A full piece can carry the sum as well.
    private static let largestContent = TransferFrames.pieceSize + 2

    private(set) var file = Data()
    private(set) var isComplete = false
    /// Sequence, size and bytes received of each piece, for the log.
    private(set) var heads: [String] = []
    private var next: UInt16 = 0
    private var last: (sequence: UInt16, content: Data)?

    mutating func add(_ raw: Data) throws {
        guard !isComplete else { throw BridgeError.transferFailed("Daten nach dem letzten Stück") }
        guard raw.count >= 6 else { throw BridgeError.transferFailed("Stück mit \(raw.count) Bytes") }
        var reader = ByteReader(raw)
        let sequence = try reader.u16()
        let size = Int(try reader.u32())
        heads.append("\(sequence)/\(size)/\(raw.count)")
        guard size <= Self.largestContent, raw.count >= 6 + size else {
            throw BridgeError.transferFailed("Stück mit \(raw.count) statt \(6 + size) Bytes")
        }
        let content = Data([UInt8](raw)[6..<(6 + size)])
        if let last, last.sequence == sequence, last.content == content { return }
        guard sequence == TransferFrames.lastSequence else {
            // Counted from 0 or from 1.
            if last == nil, sequence == 1 { next = 1 }
            guard sequence == next else { throw BridgeError.transferFailed("Stück \(sequence) statt \(next)") }
            guard !content.isEmpty else { throw EmptyPiece() }
            next += 1
            last = (sequence, content)
            try append(content)
            return
        }
        guard content.count >= 2 else { throw BridgeError.transferFailed("letztes Stück ohne Summe") }
        try append(content.dropLast(2))
        var tail = ByteReader(Data(content.suffix(2)))
        guard try tail.u16() == TransferFrames.sum(file) else { throw BridgeError.transferFailed("Summe stimmt nicht") }
        isComplete = true
    }

    private mutating func append(_ content: Data) throws {
        guard file.count + content.count <= TransferFrames.largestFile else { throw BridgeError.transferFailed("Datei zu groß") }
        file.append(content)
    }
}
