import Foundation

/// How the camera cuts a file into pieces: `u16 sequence | u32 size | data | u16 trailer`, all little-endian. The last
/// piece has sequence 0xFFFF and ends with the byte sum of the whole file.
public enum TransferFrames {
    public static let pieceSize = 120
    public static let lastSequence: UInt16 = 0xFFFF
    public static let informationSize = 44
    /// Header, a full piece, the sum and the trailer.
    public static let largestFrame = 6 + pieceSize + 4
    /// A packed X-E5 settings file has about 1.6 KB; anything near this is not one.
    public static let largestFile = 128 * 1024
    static let nameSize = 40

    public static func sum(_ data: Data) -> UInt16 {
        data.reduce(0) { $0 &+ UInt16($1) }
    }

    /// The frames that carry `file` to the camera.
    public static func frames(for file: Data) throws -> [Data] {
        guard !file.isEmpty, file.count <= largestFile else {
            throw BridgeError.invalidParams("Die Datei hat \(file.count) Bytes")
        }
        let bytes = [UInt8](file)
        let sum = sum(file)
        return stride(from: 0, to: bytes.count, by: pieceSize).enumerated().map { index, start in
            let piece = bytes[start..<min(start + pieceSize, bytes.count)]
            let isLast = start + pieceSize >= bytes.count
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
        guard data.count == informationSize else { throw BridgeError.transferFailed("Dateiangaben mit \(data.count) Bytes") }
        var reader = ByteReader(data, offset: nameSize)
        return Int(try reader.u32())
    }
}

/// Puts the pieces the camera sends back together and refuses anything out of order.
struct ChunkAssembler {
    private(set) var file = Data()
    private(set) var isComplete = false
    private var next: UInt16 = 0

    mutating func add(_ raw: Data) throws {
        guard !isComplete else { throw BridgeError.transferFailed("Daten nach dem letzten Stück") }
        guard raw.count >= 6 else { throw BridgeError.transferFailed("Stück mit \(raw.count) Bytes") }
        var reader = ByteReader(raw)
        let sequence = try reader.u16()
        let size = Int(try reader.u32())
        // Some cameras add a trailer of two bytes.
        guard raw.count == 6 + size || raw.count == 6 + size + 2 else {
            throw BridgeError.transferFailed("Stück mit \(raw.count) statt \(6 + size) Bytes")
        }
        let content = Data([UInt8](raw)[6..<(6 + size)])
        guard sequence == TransferFrames.lastSequence else {
            guard sequence == next, !content.isEmpty else { throw BridgeError.transferFailed("Stück \(sequence) statt \(next)") }
            next += 1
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
