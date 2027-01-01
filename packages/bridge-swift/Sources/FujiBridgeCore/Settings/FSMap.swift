import Foundation

/// Where FS1–FS3 live in one model's settings file, for given firmware versions. Loaded from
/// `fs-map.<model>.json`, so the offsets are data with sources, not code.
public struct FSMap: Codable, Equatable, Sendable {
    public var schema: Int
    public var model: String
    public var fileSize: Int
    public var slots: [String]
    /// Firmware versions on which a source confirmed the map, and those confirmed on our own camera.
    public var firmware: Firmware
    public var checksum: Checksum
    /// Inclusive byte ranges the camera rewrites by itself on every restore.
    public var volatile: [[Int]]
    public var fields: [Field]
    public var sources: [String]

    public struct Firmware: Codable, Equatable, Sendable {
        public var verifiedBySource: [String]
        public var verifiedHere: [String]
    }

    public struct Checksum: Codable, Equatable, Sendable {
        public var offset: Int
        public var kind: String
    }

    public struct Field: Codable, Equatable, Sendable {
        public var key: String
        public var offset: Int
        /// Distance between FS1 and FS2 (and FS2 and FS3).
        public var step: Int
        /// 1, or 2 for a u16 little-endian value.
        public var size: Int
        /// "source" (confirmed elsewhere), "here" (confirmed on our camera), or "unverified".
        public var evidence: String
        public var decode: Decode
        /// White-balance shifts only: every mode keeps its own pair, this far from `offset`.
        public var modes: [String: Int]?

        public func offset(slot: Int) -> Int { offset + slot * step }
    }

    /// A label table or a number table keyed by raw code, or `value = scale × raw + offset`.
    public struct Decode: Codable, Equatable, Sendable {
        public var labels: [String: String]?
        public var numbers: [String: Double]?
        public var linear: Linear?
    }

    public struct Linear: Codable, Equatable, Sendable {
        public var scale: Double
        public var offset: Double
    }

    public static let unverified = "unverified"

    public static func load(from url: URL) throws -> FSMap {
        let data = try Data(contentsOf: url)
        do {
            let map = try JSONDecoder().decode(FSMap.self, from: data)
            try map.checkConsistency()
            return map
        } catch let error as BridgeError {
            throw error
        } catch {
            throw BridgeError.invalidMap("\(url.lastPathComponent): \(error.localizedDescription)")
        }
    }

    /// Refuses a file of another model or size.
    public func check(file data: Data) throws {
        try SettingsFile.validate(data)
        let fileModel = SettingsFile.model(in: data)
        guard SettingsFile.modelsMatch(fileModel, model) else {
            throw BridgeError.invalidMap("Tabelle gilt für \(model), Datei ist von \(fileModel)")
        }
        guard data.count == fileSize else {
            throw BridgeError.invalidMap("Tabelle erwartet \(fileSize) Bytes, Datei hat \(data.count)")
        }
    }

    public func isVolatile(_ offset: Int) -> Bool {
        volatile.contains { $0.count == 2 && ($0[0]...$0[1]).contains(offset) }
    }

    /// The field and slot an offset belongs to, if any.
    public func locate(_ offset: Int) -> (field: Field, slot: String)? {
        for field in fields {
            for (index, slot) in slots.enumerated() {
                let places = field.modes.map { Array($0.values) } ?? [0]
                let start = field.offset(slot: index)
                if places.contains(where: { (start + $0..<start + $0 + field.size).contains(offset) }) { return (field, slot) }
            }
        }
        return nil
    }

    /// Every mapped field of every slot, raw and decoded.
    public func read(_ data: Data) throws -> [SlotReading] {
        try check(file: data)
        let bytes = [UInt8](data)
        return slots.enumerated().map { index, slot in
            SlotReading(slot: slot, fields: fields.map { field in
                let offset = place(of: field, slot: index, in: bytes)
                let raw = Self.raw(bytes, at: offset, size: field.size)
                return FieldReading(key: field.key, offset: offset, raw: raw,
                                    display: field.decode.display(raw), evidence: field.evidence)
            })
        }
    }

    /// Where `field` lies for a slot: the shifts where the white balance stored in `bytes` keeps them.
    private func place(of field: Field, slot: Int, in bytes: [UInt8]) -> Int {
        guard let modes = field.modes, let balance = fields.first(where: { $0.key == "whiteBalance" }) else {
            return field.offset(slot: slot)
        }
        let mode = balance.decode.display(Self.raw(bytes, at: balance.offset(slot: slot), size: balance.size))
        return field.offset(slot: slot) + (modes[mode] ?? 0)
    }

    /// The byte edits that store `value` (a label, a number, or "raw:N") in `key` of `slot`. A shift needs the file it
    /// is meant for, because every white balance keeps its own.
    public func edits(slot: String, key: String, value: String, in data: Data? = nil) throws -> [ByteEdit] {
        guard let slotIndex = slots.firstIndex(where: { $0.caseInsensitiveCompare(slot) == .orderedSame }) else {
            throw BridgeError.invalidParams("Slot \(slot) gibt es nicht; möglich: \(slots.joined(separator: ", "))")
        }
        guard let field = fields.first(where: { $0.key == key }) else {
            throw BridgeError.invalidParams("Feld \(key) gibt es nicht; möglich: \(fields.map(\.key).joined(separator: ", "))")
        }
        let raw = try field.decode.raw(for: value, size: field.size)
        if field.modes != nil && data == nil {
            throw BridgeError.invalidParams("\(key) hängt vom Weißabgleich in der Datei ab")
        }
        let offset = place(of: field, slot: slotIndex, in: [UInt8](data ?? Data()))
        return (0..<field.size).map { byte in ByteEdit(offset: offset + byte, value: UInt8((raw >> (8 * byte)) & 0xFF)) }
    }

    private static func raw(_ bytes: [UInt8], at offset: Int, size: Int) -> Int {
        (0..<size).reduce(0) { value, byte in value | Int(bytes[offset + byte]) << (8 * byte) }
    }

    private func checkConsistency() throws {
        guard schema == 1 else { throw BridgeError.invalidMap("Schema \(schema) unbekannt") }
        for field in fields {
            guard field.size == 1 || field.size == 2 else { throw BridgeError.invalidMap("\(field.key): size \(field.size)") }
            let kinds = [field.decode.labels != nil, field.decode.numbers != nil, field.decode.linear != nil]
            guard kinds.filter({ $0 }).count == 1 else {
                throw BridgeError.invalidMap("\(field.key): genau eines von labels, numbers oder linear angeben")
            }
            let last = field.offset(slot: slots.count - 1) + (field.modes?.values.max() ?? 0) + field.size
            guard field.offset >= 0, last <= fileSize else { throw BridgeError.invalidMap("\(field.key) liegt außerhalb der Datei") }
        }
    }
}

public struct SlotReading: Equatable, Sendable {
    public var slot: String
    public var fields: [FieldReading]
}

public struct FieldReading: Equatable, Sendable {
    public var key: String
    public var offset: Int
    public var raw: Int
    public var display: String
    public var evidence: String
}

extension FSMap.Decode {
    public func display(_ raw: Int) -> String {
        if let labels { return labels[String(raw)] ?? "?\(raw)" }
        if let numbers { return numbers[String(raw)].map { $0 > 0 ? "+\(Int($0))" : "\(Int($0))" } ?? "?\(raw)" }
        guard let linear else { return "\(raw)" }
        let value = linear.scale * Double(raw) + linear.offset
        // Values centred on zero (tones, colour, shifts) carry a sign; absolute ones (Kelvin) don't.
        let signed = linear.offset != 0
        if value == value.rounded() {
            let whole = Int(value)
            return signed && whole > 0 ? "+\(whole)" : "\(whole)"
        }
        return String(format: "%+.1f", value)
    }

    public func raw(for value: String, size: Int) throws -> Int {
        let maximum = size == 1 ? 0xFF : 0xFFFF
        let text = value.trimmingCharacters(in: .whitespaces)
        if text.lowercased().hasPrefix("raw:") {
            guard let raw = Int(text.dropFirst(4)), (0...maximum).contains(raw) else {
                throw BridgeError.invalidParams("\(text) ist kein gültiger Rohwert (0…\(maximum))")
            }
            return raw
        }
        if let labels {
            guard let match = labels.first(where: { $0.value.caseInsensitiveCompare(text) == .orderedSame }),
                  let raw = Int(match.key) else {
                throw BridgeError.invalidParams("\(text) unbekannt; möglich: \(labels.values.sorted().joined(separator: ", "))")
            }
            return raw
        }
        guard let number = Double(text.replacingOccurrences(of: ",", with: ".")) else {
            throw BridgeError.invalidParams("\(text) ist keine Zahl")
        }
        guard let linear else {
            guard let raw = numbers?.filter({ $0.value == number }).keys.compactMap(Int.init).min() else {
                throw BridgeError.invalidParams("\(text) lässt sich in diesem Feld nicht speichern")
            }
            return raw
        }
        let exact = (number - linear.offset) / linear.scale
        let raw = Int(exact.rounded())
        guard abs(exact - Double(raw)) < 1e-9, (0...maximum).contains(raw) else {
            throw BridgeError.invalidParams("\(text) lässt sich in diesem Feld nicht speichern")
        }
        return raw
    }
}
