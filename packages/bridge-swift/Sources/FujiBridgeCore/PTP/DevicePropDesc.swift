import Foundation

/// A device property description, the answer to GetDevicePropDesc (ISO 15740, 5.5.2, table 23): the value's type,
/// whether the camera lets it be set, its factory default and current value, and the values it accepts.
/// Only integer properties are decoded; the Fujifilm properties this bridge looks at are all integers.
public struct DevicePropDesc: Equatable, Sendable {
    public enum Form: Equatable, Sendable {
        case none
        case range(min: Int64, max: Int64, step: Int64)
        case enumeration([Int64])
    }

    public var code: UInt16
    public var dataType: UInt16
    /// GetSet: 0x00 read-only, 0x01 read and write.
    public var writable: Bool
    public var factoryDefault: Int64
    public var current: Int64
    public var form: Form

    /// Byte width and signedness per PTP integer data type (ISO 15740, 5.3, table 3).
    private static let integerTypes: [UInt16: (bytes: Int, signed: Bool)] = [
        0x0001: (1, true), 0x0002: (1, false), 0x0003: (2, true), 0x0004: (2, false),
        0x0005: (4, true), 0x0006: (4, false), 0x0007: (8, true), 0x0008: (8, false),
    ]

    public static func parse(_ data: Data) throws -> DevicePropDesc {
        var reader = ByteReader(data)
        let code = try reader.u16()
        let dataType = try reader.u16()
        guard let width = integerTypes[dataType] else {
            throw BridgeError.malformed(String(format: "Datentyp 0x%04X von 0x%04X wird nicht gelesen", dataType, code))
        }
        let getSet = try reader.u8()
        let value = { () throws -> Int64 in try Self.integer(&reader, bytes: width.bytes, signed: width.signed) }
        let factoryDefault = try value()
        let current = try value()
        let form: Form
        switch try reader.u8() {
        case 0x01:
            form = .range(min: try value(), max: try value(), step: try value())
        case 0x02:
            let count = Int(try reader.u16())
            form = .enumeration(try (0..<count).map { _ in try value() })
        default:
            form = .none
        }
        return DevicePropDesc(code: code, dataType: dataType, writable: getSet == 0x01, factoryDefault: factoryDefault,
                              current: current, form: form)
    }

    private static func integer(_ reader: inout ByteReader, bytes: Int, signed: Bool) throws -> Int64 {
        var raw: UInt64 = 0
        for index in 0..<bytes { raw |= UInt64(try reader.u8()) << (8 * UInt64(index)) }
        guard signed, bytes < 8 else { return Int64(bitPattern: raw) }
        let shift = UInt64(64 - 8 * bytes)
        return Int64(bitPattern: raw << shift) >> Int64(shift)
    }

    /// Encodes a description, for tests and fakes.
    public func encoded() -> Data {
        var writer = ByteWriter()
        let width = Self.integerTypes[dataType]?.bytes ?? 2
        func value(_ number: Int64) {
            let bits = UInt64(bitPattern: number)
            for index in 0..<width { writer.u8(UInt8(truncatingIfNeeded: bits >> (8 * UInt64(index)))) }
        }
        writer.u16(code)
        writer.u16(dataType)
        writer.u8(writable ? 0x01 : 0x00)
        value(factoryDefault)
        value(current)
        switch form {
        case .none:
            writer.u8(0x00)
        case let .range(min, max, step):
            writer.u8(0x01)
            value(min)
            value(max)
            value(step)
        case let .enumeration(values):
            writer.u8(0x02)
            writer.u16(UInt16(values.count))
            values.forEach(value)
        }
        return writer.data
    }
}

/// What the camera says about one property (the USB mode by default), for the `usb-modus` diagnosis. Read-only.
/// Measured on the X-E5 in USB RAW CONV./BACKUP RESTORE (2026-12-12): it advertises GetDevicePropDesc but answers
/// GeneralError for every property, the writable slot selector included, so writability cannot be read this way.
public struct PropertyProbe: Equatable, Sendable {
    /// Whether the camera lists GetDevicePropDesc among its operations.
    public var describesProperties: Bool
    /// Whether the camera lists the property among its properties.
    public var advertised: Bool
    /// The camera's answer to GetDevicePropDesc.
    public var response: String
    public var description: DevicePropDesc?
    /// Why a description that came back could not be read.
    public var unreadable: String?
}
