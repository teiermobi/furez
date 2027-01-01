import Foundation

/// What has changed on the camera since it was last asked (D212): a count, then a property and its value one after the
/// other. Asking empties the list.
enum CameraEvents {
    static let property: UInt32 = 0xD212
    /// These two carry a PTP string, all others a number of four bytes. Taken for a number, one of them would shift
    /// everything after it. Seen in the answers of an X-E5 1.12.
    private static let texts: Set<UInt16> = [0xD22F, 0xD2B7]

    /// The numbers by their property. A list that ends too early is read as far as it goes.
    static func numbers(in data: Data) -> [UInt32: UInt32] {
        var reader = ByteReader(data)
        var numbers: [UInt32: UInt32] = [:]
        guard let count = try? reader.u16() else { return [:] }
        for _ in 0..<count {
            guard let property = try? reader.u16() else { break }
            if texts.contains(property) {
                guard (try? reader.ptpString()) != nil else { break }
            } else {
                guard let value = try? reader.u32() else { break }
                numbers[UInt32(property)] = value
            }
        }
        return numbers
    }
}
