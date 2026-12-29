import Foundation

/// What the camera says about one file: the ObjectInfo dataset of ISO 15740, section 5.5.2.
struct PhotoInfo: Equatable, Sendable {
    private static let folder: UInt16 = 0x3001
    private static let sizeOffset = 8
    private static let widthOffset = 26
    private static let nameOffset = 52

    var name: String
    var size: Int64
    var width: Int?
    var height: Int?
    var created: Date?

    /// Nil for folders and for a dataset without a name.
    init?(_ data: Data) {
        do {
            var format = ByteReader(data, offset: 4)
            guard try format.u16() != Self.folder else { return nil }
            var reader = ByteReader(data, offset: Self.sizeOffset)
            size = Int64(try reader.u32())
            var pixels = ByteReader(data, offset: Self.widthOffset)
            let (width, height) = (Int(try pixels.u32()), Int(try pixels.u32()))
            self.width = width > 0 ? width : nil
            self.height = height > 0 ? height : nil
            var text = ByteReader(data, offset: Self.nameOffset)
            name = try text.ptpString()
            created = (try? text.ptpString()).flatMap(PhotoDate.parse)
        } catch {
            return nil
        }
        // The name becomes a file on the Mac or phone.
        guard !name.isEmpty, name.count <= 200, !name.hasPrefix("."), !name.contains("/"), !name.contains(":"),
              !name.contains("\\"), !name.unicodeScalars.contains(where: { $0.value < 0x20 }) else { return nil }
    }

    /// The number of a file belongs to one connection. This is how it is found again in the next.
    func isSame(as file: MediaFile) -> Bool {
        guard name == file.name, size == file.size else { return false }
        guard let created, let known = file.created else { return true }
        return created.formatted(.iso8601) == known
    }
}

enum PhotoDate {
    /// Cameras write the time on their clock without a time zone: "20261229T143012" in PTP, "2026:12:29 14:30:12" in EXIF.
    static func parse(_ text: String) -> Date? {
        let digits = text.prefix(19).filter(\.isNumber)
        guard digits.count == 14 else { return nil }
        let clock = DateFormatter()
        clock.locale = Locale(identifier: "en_US_POSIX")
        clock.calendar = Calendar(identifier: .gregorian)
        clock.dateFormat = "yyyyMMddHHmmss"
        return clock.date(from: String(digits))
    }

    /// When the picture was taken, from the EXIF block near the start of a JPEG, HEIF or RAF file.
    static func taken(in head: Data) -> Date? {
        guard let mark = head.firstRange(of: Data("Exif\0\0".utf8)) else { return nil }
        let block = TIFF(Data(head[mark.upperBound...]))
        guard let details = block?.long(0x8769, at: block?.first),
              let text = block?.text(0x9003, at: details) ?? block?.text(0x9004, at: details) else { return nil }
        return parse(text)
    }

    /// Just enough TIFF to find one entry.
    private struct TIFF {
        let bytes: [UInt8]
        let isLittle: Bool
        var first: Int? { u32(4) }

        init?(_ data: Data) {
            bytes = [UInt8](data)
            switch bytes.prefix(2) {
            case [0x49, 0x49]: isLittle = true
            case [0x4D, 0x4D]: isLittle = false
            default: return nil
            }
        }

        func long(_ tag: Int, at directory: Int?) -> Int? { entry(tag, at: directory).flatMap { u32($0 + 8) } }

        func text(_ tag: Int, at directory: Int?) -> String? {
            guard let entry = entry(tag, at: directory), let count = u32(entry + 4), count > 4, count <= 64,
                  let start = u32(entry + 8), start + count <= bytes.count else { return nil }
            return String(decoding: bytes[start..<start + count].prefix { $0 != 0 }, as: UTF8.self)
        }

        private func entry(_ tag: Int, at directory: Int?) -> Int? {
            guard let directory, let count = u16(directory) else { return nil }
            return (0..<count).lazy.map { directory + 2 + $0 * 12 }.first { u16($0) == tag }
        }

        private func u16(_ at: Int) -> Int? {
            guard at >= 0, at + 2 <= bytes.count else { return nil }
            let (a, b) = (Int(bytes[at]), Int(bytes[at + 1]))
            return isLittle ? a | b << 8 : a << 8 | b
        }

        private func u32(_ at: Int) -> Int? {
            guard let a = u16(at), let b = u16(at + 2) else { return nil }
            return isLittle ? a | b << 16 : a << 16 | b
        }
    }
}
