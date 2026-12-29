import Foundation

/// Reads little-endian PTP data with bounds checks: malformed input throws instead of trapping.
public struct ByteReader: Sendable {
    private let bytes: [UInt8]
    public private(set) var offset: Int

    public init(_ data: Data, offset: Int = 0) {
        self.bytes = [UInt8](data)
        self.offset = offset
    }

    public var remaining: Int { bytes.count - offset }

    public mutating func skip(_ count: Int) throws {
        try require(count)
        offset += count
    }

    public mutating func u8() throws -> UInt8 {
        try require(1)
        defer { offset += 1 }
        return bytes[offset]
    }

    public mutating func u16() throws -> UInt16 {
        try require(2)
        defer { offset += 2 }
        return UInt16(bytes[offset]) | UInt16(bytes[offset + 1]) << 8
    }

    public mutating func u32() throws -> UInt32 {
        let low = UInt32(try u16())
        let high = UInt32(try u16())
        return low | high << 16
    }

    /// A PTP array of u16: a u32 element count, then the elements.
    public mutating func u16Array() throws -> [UInt16] {
        let count = Int(try u32())
        try require(count * 2)
        return try (0..<count).map { _ in try u16() }
    }

    /// A PTP array of u32: a u32 element count, then the elements.
    public mutating func u32Array() throws -> [UInt32] {
        let count = Int(try u32())
        guard count <= remaining / 4 else {
            throw BridgeError.malformed("Liste mit \(count) Einträgen, aber nur \(remaining) Bytes")
        }
        return try (0..<count).map { _ in try u32() }
    }

    /// A PTP string: a u8 character count including the terminating NUL, then UCS-2LE. Count 0 is the empty string.
    public mutating func ptpString() throws -> String {
        let count = Int(try u8())
        let units = try (0..<count).map { _ in try u16() }
        return String(decoding: units.prefix { $0 != 0 }, as: UTF16.self)
    }

    private func require(_ count: Int) throws {
        guard count >= 0, remaining >= count else {
            throw BridgeError.malformed("\(count) Bytes ab Offset \(offset) erwartet, nur \(remaining) vorhanden")
        }
    }
}

/// Writes little-endian PTP data.
public struct ByteWriter: Sendable {
    public private(set) var data = Data()

    public init() {}

    public mutating func u8(_ value: UInt8) { data.append(value) }

    public mutating func u16(_ value: UInt16) {
        data.append(UInt8(value & 0xFF))
        data.append(UInt8(value >> 8))
    }

    public mutating func u32(_ value: UInt32) {
        u16(UInt16(value & 0xFFFF))
        u16(UInt16(value >> 16))
    }

    public mutating func u16Array(_ values: [UInt16]) {
        u32(UInt32(values.count))
        values.forEach { u16($0) }
    }

    public mutating func append(_ other: Data) { data.append(other) }
}

extension Data {
    /// Lowercase hex, two characters per byte.
    public var hexString: String { map { String(format: "%02x", $0) }.joined() }
}
