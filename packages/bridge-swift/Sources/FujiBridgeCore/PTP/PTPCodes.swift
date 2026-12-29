import Foundation

/// A PTP operation code. Standard codes from ISO 15740 (PIMA 15740:2000), section 10.4.
public struct PTPOperationCode: RawRepresentable, Hashable, Sendable, CustomStringConvertible {
    public let rawValue: UInt16
    public init(rawValue: UInt16) { self.rawValue = rawValue }

    public static let getDeviceInfo = Self(rawValue: 0x1001)
    public static let openSession = Self(rawValue: 0x1002)
    public static let closeSession = Self(rawValue: 0x1003)
    public static let getObjectHandles = Self(rawValue: 0x1007)
    public static let getObjectInfo = Self(rawValue: 0x1008)
    public static let getObject = Self(rawValue: 0x1009)
    public static let getThumb = Self(rawValue: 0x100A)
    public static let sendObjectInfo = Self(rawValue: 0x100C)
    public static let sendObject = Self(rawValue: 0x100D)
    public static let getDevicePropDesc = Self(rawValue: 0x1014)
    public static let getDevicePropValue = Self(rawValue: 0x1015)
    public static let setDevicePropValue = Self(rawValue: 0x1016)
    public static let getPartialObject = Self(rawValue: 0x101B)

    // Fujifilm's own, used only while the camera shares its photos over Wi-Fi. Source: libfuji lib/fujiptp.h.
    public static let fujiPhotoFolders = Self(rawValue: 0x9050)
    public static let fujiPhotoDates = Self(rawValue: 0x9053)
    public static let fujiCurrentPhotoInfo = Self(rawValue: 0x9054)
    public static let fujiCurrentPhotoThumb = Self(rawValue: 0x9055)

    private static let names: [UInt16: String] = [
        0x1001: "GetDeviceInfo", 0x1002: "OpenSession", 0x1003: "CloseSession", 0x1007: "GetObjectHandles",
        0x1008: "GetObjectInfo", 0x1009: "GetObject", 0x100A: "GetThumb", 0x100C: "SendObjectInfo",
        0x100D: "SendObject", 0x1014: "GetDevicePropDesc", 0x1015: "GetDevicePropValue", 0x1016: "SetDevicePropValue",
        0x101B: "GetPartialObject",
    ]

    public var name: String { Self.names[rawValue] ?? "Operation" }
    public var hex: String { String(format: "0x%04X", rawValue) }
    public var description: String { "\(name) (\(hex))" }
}

/// A PTP response code. Standard codes from ISO 15740, section 11.
public struct PTPResponseCode: RawRepresentable, Hashable, Sendable, CustomStringConvertible {
    public let rawValue: UInt16
    public init(rawValue: UInt16) { self.rawValue = rawValue }

    public static let ok = Self(rawValue: 0x2001)
    public static let generalError = Self(rawValue: 0x2002)
    public static let sessionNotOpen = Self(rawValue: 0x2003)
    public static let operationNotSupported = Self(rawValue: 0x2005)
    public static let invalidObjectHandle = Self(rawValue: 0x2009)
    public static let devicePropNotSupported = Self(rawValue: 0x200A)
    /// The X-E5 answers this to a settings restore in a session that already downloaded the file (fuji-recipes ADR 0004).
    public static let accessDenied = Self(rawValue: 0x200F)
    public static let deviceBusy = Self(rawValue: 0x2019)
    public static let invalidDevicePropValue = Self(rawValue: 0x201C)
    public static let sessionAlreadyOpen = Self(rawValue: 0x201E)

    private static let names: [UInt16: String] = [
        0x2001: "OK", 0x2002: "GeneralError", 0x2003: "SessionNotOpen", 0x2005: "OperationNotSupported",
        0x2009: "InvalidObjectHandle", 0x200A: "DevicePropNotSupported", 0x200F: "AccessDenied",
        0x2019: "DeviceBusy", 0x201C: "InvalidDevicePropValue", 0x201E: "SessionAlreadyOpen",
    ]

    public var name: String { Self.names[rawValue] ?? "Response" }
    public var hex: String { String(format: "0x%04X", rawValue) }
    public var description: String { "\(name) (\(hex))" }
}

/// A PTP device property code, here the Fujifilm vendor properties this bridge touches.
public struct DevicePropertyCode: RawRepresentable, Hashable, Sendable, CustomStringConvertible {
    public let rawValue: UInt16
    public init(rawValue: UInt16) { self.rawValue = rawValue }

    /// USB connection mode. Source: libfuji fuji_usb.c; fuji-recipes Bank.swift.
    public static let fujiUSBMode = Self(rawValue: 0xD16E)
    /// Custom-slot edit pointer (C1 = 1 … C7 = 7). It is not the camera's active bank and persists across sessions.
    /// Source: zgrimz/fujifilm-ptp-reference docs/04-custom-slots.md.
    public static let fujiSlotSelector = Self(rawValue: 0xD18C)
    /// Name of the selected slot, a PTP string. Source: zgrimz docs/03-encodings.md.
    public static let fujiSlotName = Self(rawValue: 0xD18D)

    /// The 23 settings stored per custom slot, 0xD18E…0xD1A4, all u16. Writes must never go past 0xD1A4: 0xD1A5 is
    /// the live (C0) image size. Source: ILFforever/fujifilm-ptp-recipes docs/properties.md.
    public static let fujiSlotSettings: [DevicePropertyCode] = (0xD18E...0xD1A4).map { Self(rawValue: $0) }

    /// The attached lens as one PTP string, "<lens code>,<lens name>,<lens serial>". It holds the lens serial number:
    /// only `LensName.extract` may look at the value. Sources: libgphoto2 camlibs/ptp2/ptp.h
    /// (PTP_DPC_FUJI_LensNameAndSerial 0xD36D), config.c (read as the string "Lens Name"), library.c (adds it to every
    /// Fujifilm property list, "seen on xt3"); libfuji lib/fujiptp.h. The format comes from libgphoto2's camera dumps
    /// (X-T3, X-T4, GFX100S, GFX100 II, all in tether mode). UNVERIFIED on the X-E5 and in USB RAW CONV./BACKUP
    /// RESTORE: in those dumps the X-M5, X-E4 and X-S10 answered 0x200A, and the X100VI's own 61-property list
    /// (USB RAW CONV.) does not name it.
    public static let fujiLensNameAndSerial = Self(rawValue: 0xD36D)

    /// Properties that may name the attached lens, tried in this order, read-only. 0xD36D is the only Fujifilm
    /// property libgphoto2 and libfuji read as a lens name; their other lens properties (0xD14C NonCPULensData,
    /// 0xD170 LensZoomPos, 0xD346 LensISSwitch, 0xD38A LensUnknownData, 0xD38C–0xD38E zoom, aperture and focal-length
    /// lists) are numbers, not names, so they are no candidates.
    public static let fujiLensNameCandidates: [DevicePropertyCode] = [fujiLensNameAndSerial]

    private static let names: [UInt16: String] = [
        0xD16E: "USB-Modus", 0xD18C: "Slot-Wähler", 0xD18D: "Slot-Name", 0xD36D: "Objektivname und -seriennr.",
        0xD18E: "Bildgröße", 0xD18F: "Bildqualität", 0xD190: "Dynamikbereich", 0xD191: "DR-Priorität",
        0xD192: "Filmsimulation", 0xD193: "Monochrom WC", 0xD194: "Monochrom MG", 0xD195: "Körnung",
        0xD196: "Color Chrome", 0xD197: "Color Chrome FX Blau", 0xD198: "Hautglättung", 0xD199: "Weißabgleich",
        0xD19A: "WB-Shift Rot", 0xD19B: "WB-Shift Blau", 0xD19C: "Farbtemperatur", 0xD19D: "Lichter",
        0xD19E: "Schatten", 0xD19F: "Farbe", 0xD1A0: "Schärfe", 0xD1A1: "Rauschunterdrückung",
        0xD1A2: "Klarheit", 0xD1A3: "Objektivmodulation", 0xD1A4: "Farbraum",
    ]

    public var name: String { Self.names[rawValue] ?? "Eigenschaft" }
    public var hex: String { String(format: "0x%04X", rawValue) }
    public var description: String { "\(name) (\(hex))" }
}

/// Fujifilm's USB connection mode as reported by `fujiUSBMode`. Values from libfuji fuji_usb.c.
public enum FujiUSBMode: Equatable, Sendable {
    case rawConversionBackupRestore
    case tetherShooting
    case webcam
    case other(UInt16)
    /// The camera did not answer the property: it is a card reader (no PTP settings access).
    case unavailable

    static let rawConversionBackupRestoreValue: UInt16 = 6
    static let tetherShootingValue: UInt16 = 5
    static let webcamValue: UInt16 = 8

    public init(raw: UInt16?) {
        switch raw {
        case nil: self = .unavailable
        case Self.rawConversionBackupRestoreValue: self = .rawConversionBackupRestore
        case Self.tetherShootingValue: self = .tetherShooting
        case Self.webcamValue: self = .webcam
        case let value?: self = .other(value)
        }
    }

    public var raw: UInt16? {
        switch self {
        case .rawConversionBackupRestore: Self.rawConversionBackupRestoreValue
        case .tetherShooting: Self.tetherShootingValue
        case .webcam: Self.webcamValue
        case .other(let value): value
        case .unavailable: nil
        }
    }

    /// The camera's menu label (X-E5 manual).
    public var label: String {
        switch self {
        case .rawConversionBackupRestore: "USB RAW CONV./BACKUP RESTORE"
        case .tetherShooting: "USB TETHER SHOOTING"
        case .webcam: "USB WEBCAM"
        case .other(let value): "unbekannt (\(value))"
        // Measured on the X-E5 (2026-12-12): in USB-KARTENLESER mode it still speaks PTP (interface class 6) and lists
        // the card, but leaves this property unanswered. So this is most likely the card reader.
        case .unavailable: "nicht USB RAW CONV./BACKUP RESTORE"
        }
    }

    /// Only this mode exposes the settings file and the custom slots (fuji-recipes docs/CONNECT.md).
    public var allowsSettingsAccess: Bool { self == .rawConversionBackupRestore }
}

/// The camera's settings file: PTP object handle 0, what FUJIFILM TETHER APP (formerly X Acquire) saves as backup.
/// Sources: zgrimz docs/01-transport.md ("Settings backup and restore"), libfuji, fuji-recipes Camera.swift.
public enum FujiSettingsObject {
    public static let handle: UInt32 = 0
    /// SendObjectInfo parameters for a restore: storage 0, parent 0.
    public static let sendObjectInfoParameters: [UInt32] = [0, 0]
    public static let objectFormat: UInt16 = 0x5000
    /// Length of the ObjectInfo dataset X Acquire sends (fujicli, grawji; libfuji pads to 1088).
    public static let objectInfoLength = 1076
    /// ObjectInfo field offsets, ISO 15740 section 5.5.2.
    public static let objectFormatOffset = 4
    public static let compressedSizeOffset = 8
}

/// Custom slots C1…C7. The X-E5 refuses selector values of 8 and above (zgrimz docs/04-custom-slots.md).
public enum FujiSlots {
    public static let maximum = 7
}
