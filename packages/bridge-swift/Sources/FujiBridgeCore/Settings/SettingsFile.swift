import Foundation

/// Tools for the camera's settings file (PTP object 0). Pure functions on bytes, no camera access.
///
/// Known structure, X-E5 (70,524 bytes): ASCII "FUJIFILM" at 0, model name at 0x14, serial number in cleartext at
/// 0x34 (zgrimz docs/01-transport.md), u16 little-endian checksum at 0x120 that moves by the same amount as the byte
/// sum of a change (grawji research, used by fuji-recipes SettingsFile.swift and tested there on fw 1.12).
public enum SettingsFile {
    public static let magic = Data("FUJIFILM".utf8)
    public static let minimumLength = 0x40
    public static let modelRange = 0x14..<0x34
    public static let serialOffset = 0x34
    public static let serialMaximumLength = 0x20
    public static let checksumOffset = 0x120
    static let checksumModulus = 0x1_0000
    /// Where the settings themselves begin, and what stands there in a part of an update for FUREZ (camera/x-e5/receive.c).
    static let bodyOffset = 0xA8
    static let updateMark = Data("FZP1".utf8)

    public static func validate(_ data: Data) throws {
        guard data.count > minimumLength else {
            throw BridgeError.invalidSettingsFile("nur \(data.count) Bytes")
        }
        guard data.prefix(magic.count) == magic else {
            throw BridgeError.invalidSettingsFile("beginnt nicht mit FUJIFILM")
        }
    }

    /// Whether this only looks like a settings file and carries a part of an update for FUREZ.
    public static func isUpdatePart(_ data: Data) -> Bool {
        data.dropFirst(bodyOffset).prefix(updateMark.count) == updateMark
    }

    /// The model name stored in the header, e.g. "X-E5".
    public static func model(in data: Data) -> String {
        guard data.count >= modelRange.upperBound else { return "" }
        return asciiField(data, range: modelRange)
    }

    /// The serial number stored in the header. It identifies the owner's camera: never log or commit it.
    public static func serialNumber(in data: Data) -> String {
        let end = min(data.count, serialOffset + serialMaximumLength)
        guard end > serialOffset else { return "" }
        return asciiField(data, range: serialOffset..<end)
    }

    /// Compares model names loosely: "FUJIFILM X-E5", "X-E5" and "XE5" are the same model.
    public static func modelsMatch(_ first: String, _ second: String) -> Bool {
        let a = normalizedModel(first), b = normalizedModel(second)
        return !a.isEmpty && a == b
    }

    public static func storedChecksum(_ data: Data) -> UInt16? {
        guard data.count >= checksumOffset + 2 else { return nil }
        var reader = ByteReader(data, offset: checksumOffset)
        return try? reader.u16()
    }

    /// Every byte that differs. Where one file is longer, the extra bytes appear with `nil` on the other side.
    public static func differences(_ old: Data, _ new: Data) -> [ByteChange] {
        let a = [UInt8](old), b = [UInt8](new)
        return (0..<max(a.count, b.count)).compactMap { offset in
            let before = offset < a.count ? a[offset] : nil
            let after = offset < b.count ? b[offset] : nil
            return before == after ? nil : ByteChange(offset: offset, old: before, new: after)
        }
    }

    /// Writes `edits` and moves the checksum at `checksumOffset` by the change in byte sum, so the file stays valid
    /// under the additive-checksum hypothesis. Edits to the checksum bytes themselves are refused.
    public static func applying(_ edits: [ByteEdit], to data: Data, checksumOffset: Int = checksumOffset) throws -> Data {
        try validate(data)
        var bytes = [UInt8](data)
        let checksumBytes = checksumOffset..<(checksumOffset + 4)
        var delta = 0
        for edit in edits {
            guard bytes.indices.contains(edit.offset) else {
                throw BridgeError.invalidParams("Offset \(edit.offset) liegt außerhalb der Datei (\(bytes.count) Bytes)")
            }
            guard !checksumBytes.contains(edit.offset) else {
                throw BridgeError.invalidParams("Offset \(edit.offset) ist die Prüfsumme selbst")
            }
            delta += Int(edit.value) - Int(bytes[edit.offset])
            bytes[edit.offset] = edit.value
        }
        // The camera reads the checksum as u32 LE.
        var updated = checksumBytes.reversed().reduce(UInt32(0)) { $0 << 8 | UInt32(bytes[$1]) }
        updated &+= UInt32(truncatingIfNeeded: delta)
        for offset in checksumBytes {
            bytes[offset] = UInt8(truncatingIfNeeded: updated)
            updated >>= 8
        }
        return Data(bytes)
    }

    /// Byte sums over candidate ranges (checksum bytes excluded), each with `stored − sum`. If the checksum is a byte
    /// sum plus a constant, the right range shows the same constant across different files: compare two backups.
    public static func checksumCandidates(_ data: Data) -> [ChecksumCandidate] {
        guard let stored = storedChecksum(data) else { return [] }
        let bytes = [UInt8](data)
        let starts = [0x00, 0x08, 0x10, 0x14, 0x20, 0x40, 0x100, checksumOffset + 2, 0x200]
        return starts.map { start in
            var sum = 0
            for offset in start..<bytes.count where offset != checksumOffset && offset != checksumOffset + 1 {
                sum += Int(bytes[offset])
            }
            let truncated = sum % checksumModulus
            let constant = ((Int(stored) - truncated) % checksumModulus + checksumModulus) % checksumModulus
            return ChecksumCandidate(
                range: String(format: "0x%X…Ende", start),
                byteSum: UInt16(truncated),
                storedMinusSum: UInt16(constant)
            )
        }
    }

    private static func asciiField(_ data: Data, range: Range<Int>) -> String {
        let field = data[data.startIndex + range.lowerBound..<data.startIndex + range.upperBound]
        let printable = field.prefix { $0 >= 0x20 && $0 < 0x7F }
        return String(decoding: printable, as: UTF8.self).trimmingCharacters(in: .whitespaces)
    }

    private static func normalizedModel(_ model: String) -> String {
        model.uppercased()
            .replacingOccurrences(of: "FUJIFILM", with: "")
            .filter { $0.isLetter || $0.isNumber }
    }
}

public struct ByteChange: Codable, Equatable, Sendable {
    public var offset: Int
    public var old: UInt8?
    public var new: UInt8?
}

public struct ByteEdit: Equatable, Sendable {
    public var offset: Int
    public var value: UInt8

    public init(offset: Int, value: UInt8) {
        self.offset = offset
        self.value = value
    }
}

public struct ChecksumCandidate: Equatable, Sendable {
    public var range: String
    public var byteSum: UInt16
    public var storedMinusSum: UInt16
    public var matchesExactly: Bool { storedMinusSum == 0 }
}
