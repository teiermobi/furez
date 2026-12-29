import Foundation

/// PTP strings: a u8 character count including the terminating NUL, then UCS-2LE.
public enum PTPString {
    /// Longest string PTP can carry: 254 characters plus the NUL in a u8 count.
    public static let maximumLength = 254

    /// Fujifilm writes an empty slot name as `01 00 00` (a lone NUL), not the standard single `00`
    /// (zgrimz docs/03-encodings.md). This encoder follows Fujifilm.
    public static func encode(_ text: String) throws -> Data {
        let units = Array(text.utf16)
        guard units.count <= maximumLength else {
            throw BridgeError.invalidParams("Text mit \(units.count) Zeichen ist zu lang für einen PTP-String")
        }
        var writer = ByteWriter()
        writer.u8(UInt8(units.count + 1))
        units.forEach { writer.u16($0) }
        writer.u16(0)
        return writer.data
    }

    public static func decode(_ data: Data) throws -> String {
        var reader = ByteReader(data)
        return try reader.ptpString()
    }
}
